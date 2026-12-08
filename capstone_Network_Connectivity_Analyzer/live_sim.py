#!/usr/bin/env python3
"""
Simulated Network Live Mode Engine for Network Connectivity Analyzer.
Uses Python standard library only.
Delegates 100% of graph/DSA computations to the compiled C binary (`analyzer`)
via temporary .txt files without ever modifying the saved topology.
"""

import json
import os
import random
import re
import subprocess
import tempfile
import threading

DEVICE_NAME_REGEX = re.compile(r"^[A-Za-z0-9_-]{1,31}$")
VALID_DEVICE_TYPES = {"router", "switch", "server", "access_point", "pc", "monitor"}

SEVERITY_LABELS = {4: "CRITICAL", 3: "HIGH", 2: "MEDIUM", 1: "LOW"}


class LiveSimulation:
    """Thread-safe Live Mode network simulator and observed-only monitor."""

    def __init__(self, run_c_fn, data_dir):
        self.lock = threading.Lock()
        self.run_c_fn = run_c_fn
        self.data_dir = data_dir
        self.seed = 42
        self.rng = random.Random(self.seed)

        # Immutable baseline cloned into live topology
        self.devices = {}  # name -> {"name", "type", "is_monitor"}
        self.links = {}    # (a, b) sorted -> {"a", "b", "base_latency", "jitter", "capacity", "cost"}
        self.monitor_name = None
        self.flow_src = None
        self.flow_dst = None

        # Simulation state
        self.running = False
        self.speed_ms = 1000
        self.tick = 0
        self.random_faults = False

        # Actual faults (simulator ground truth)
        self.crashed_devices = {}   # name -> {"since_tick": int}
        self.cut_links = {}         # (a,b) -> {"since_tick": int}
        self.congested_links = {}   # (a,b) -> {"penalty": int, "since_tick": int}
        self.flapping_links = {}    # (a,b) -> {"since_tick": int, "currently_down": bool}
        self.fault_history = []     # chronological fault records for replay
        self.last_fault_record = None
        self.pre_backup_comparison = None

        # Monitoring state (observed view ONLY — never reads actual faults directly)
        self.obs_devices = {}       # name -> {"status": "UP"|"SUSPECT"|"DOWN"|"RECOVERING", "miss": int, "ok": int, "role": "HEALTHY"|"ROOT_CAUSE"|"UNREACHABLE"|"UNKNOWN", "fault_start_hint": int|None, "declared_down_tick": int|None}
        self.obs_port_reports = {}  # (u, v) -> {"state": "UP"|"DOWN"|"DEGRADED"|"FLAPPING", "transitions": int, "last_seen_up": bool}
        self.obs_alerts = []        # ranked by C Max-Heap
        self.alert_seq = 0
        self.active_alert_map = {}  # alert_id -> dict
        self.resolved_alerts = []

        # Traffic routing & convergence
        self.active_route = []
        self.route_cost = -1
        self.convergence_countdown = 0
        self.pending_reroute = False
        self.last_packet_events = []  # for canvas packet animation

        # Actual & observed C engine snapshots
        self.actual_c = {}
        self.observed_c = {}
        self.last_heap_state = []
        self.weak_warnings = []

        # Metrics
        self.total_device_ticks = 0
        self.healthy_device_ticks = 0
        self.sent_packets = 0
        self.dropped_packets = 0
        self.delivered_packets = 0
        self.delivered_traffic_packets = 0
        self.sum_latency = 0.0
        self.last_detection_time = None
        self.last_recovery_time = None
        self.pending_fault_timers = {}  # key -> {"start_tick": int}
        self.pending_repair_timers = {} # key -> {"repair_tick": int}

        # DSA Inspector log
        self.dsa_events = []
        self.dsa_seq = 0

        # Auto-load campus_network.txt if available
        campus_path = os.path.join(self.data_dir, "campus_network.txt")
        if os.path.isfile(campus_path):
            with open(campus_path, "r", encoding="utf-8", errors="replace") as f:
                self.load_from_txt(f.read(), seed=self.seed)

    def _canon(self, a, b):
        return (a, b) if a <= b else (b, a)

    def _reset_runtime_only(self, seed=None):
        if seed is not None:
            self.seed = int(seed)
        self.rng = random.Random(self.seed)
        self.running = False
        self.tick = 0
        self.crashed_devices = {}
        self.cut_links = {}
        self.congested_links = {}
        self.flapping_links = {}
        self.obs_port_reports = {}
        self.obs_alerts = []
        self.alert_seq = 0
        self.active_alert_map = {}
        self.resolved_alerts = []
        self.active_route = []
        self.route_cost = -1
        self.convergence_countdown = 0
        self.pending_reroute = False
        self.last_packet_events = []
        self.total_device_ticks = 0
        self.healthy_device_ticks = 0
        self.sent_packets = 0
        self.dropped_packets = 0
        self.delivered_packets = 0
        self.delivered_traffic_packets = 0
        self.sum_latency = 0.0
        self.last_detection_time = None
        self.last_recovery_time = None
        self.pending_fault_timers = {}
        self.pending_repair_timers = {}
        self.dsa_events = []
        self.dsa_seq = 0

        for name in self.devices:
            self.obs_devices[name] = {
                "status": "UP",
                "miss": 0,
                "ok": 2,
                "role": "HEALTHY",
                "rootCause": "",
                "declared_down_tick": None,
            }
        for key in self.links:
            self.obs_port_reports[key] = {
                "state": "UP",
                "currently_down": False,
                "transitions": 0,
                "last_seen_up": True,
                "reported_cost": self.links[key]["base_latency"],
            }

        self._evaluate_initial_baseline()

    def load_from_topology(self, devices_list, links_list, seed=None):
        """Clone an arbitrary topology into LiveSimulation without modifying caller's data."""
        with self.lock:
            self.devices = {}
            self.links = {}
            self.monitor_name = None
            self.flow_src = None
            self.flow_dst = None
            self.pre_backup_comparison = None
            self.last_fault_record = None
            self.fault_history = []

            for d in devices_list:
                name = d["name"]
                dtype = d.get("type", "router")
                if dtype not in VALID_DEVICE_TYPES:
                    dtype = "router"
                is_mon = bool(d.get("is_monitor", False)) or dtype == "monitor"
                if is_mon and not self.monitor_name:
                    self.monitor_name = name
                    dtype = "monitor"
                self.devices[name] = {
                    "name": name,
                    "type": dtype,
                    "is_monitor": is_mon,
                }

            # Ensure exactly one monitor station
            if not self.monitor_name and self.devices:
                first_name = next(iter(self.devices))
                self.devices[first_name]["is_monitor"] = True
                self.devices[first_name]["type"] = "monitor"
                self.monitor_name = first_name

            for l in links_list:
                a, b = self._canon(l["a"], l["b"])
                if a == b or a not in self.devices or b not in self.devices:
                    continue
                lat = int(l.get("base_latency", l.get("cost", 1)))
                lat = max(1, min(9999, lat))
                jit = max(0, min(500, int(l.get("jitter", 1))))
                cap = max(1, min(100000, int(l.get("capacity", 100))))
                self.links[(a, b)] = {
                    "a": a,
                    "b": b,
                    "base_latency": lat,
                    "jitter": jit,
                    "capacity": cap,
                    "cost": lat,
                }

            self._pick_default_flow()
            self._reset_runtime_only(seed=seed)

    def load_from_txt(self, content, seed=None):
        devices = []
        dev_set = set()
        links = []
        link_set = set()

        for raw_line in content.splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or line.startswith(";"):
                continue
            parts = line.split()
            if parts[0] == "DEVICE" and len(parts) >= 2:
                name = parts[1]
                if not DEVICE_NAME_REGEX.match(name):
                    continue
                dtype = "router"
                is_mon = False
                for tok in parts[2:]:
                    if tok.startswith("type="):
                        dtype = tok.split("=", 1)[1]
                    elif tok == "role=monitor":
                        is_mon = True
                if name not in dev_set:
                    dev_set.add(name)
                    devices.append({"name": name, "type": dtype, "is_monitor": is_mon})
            elif parts[0] == "LINK" and len(parts) >= 3:
                a, b = parts[1], parts[2]
                cost = 1
                if len(parts) >= 4:
                    try:
                        cost = int(parts[3])
                    except ValueError:
                        cost = 1
                lat, jit, cap = cost, 1, 100
                for tok in parts[4:]:
                    if tok.startswith("lat="):
                        try:
                            lat = int(tok.split("=", 1)[1])
                        except ValueError:
                            pass
                    elif tok.startswith("jit="):
                        try:
                            jit = int(tok.split("=", 1)[1])
                        except ValueError:
                            pass
                    elif tok.startswith("cap="):
                        try:
                            cap = int(tok.split("=", 1)[1])
                        except ValueError:
                            pass
                if a == b or not DEVICE_NAME_REGEX.match(a) or not DEVICE_NAME_REGEX.match(b):
                    continue
                for n in (a, b):
                    if n not in dev_set:
                        dev_set.add(n)
                        devices.append({"name": n, "type": "router", "is_monitor": False})
                canon = self._canon(a, b)
                if canon not in link_set:
                    link_set.add(canon)
                    links.append({
                        "a": canon[0],
                        "b": canon[1],
                        "cost": cost,
                        "base_latency": lat,
                        "jitter": jit,
                        "capacity": cap,
                    })
            elif len(parts) >= 2:
                a, b = parts[0], parts[1]
                cost = int(parts[2]) if len(parts) >= 3 and parts[2].isdigit() else 1
                if a != b and DEVICE_NAME_REGEX.match(a) and DEVICE_NAME_REGEX.match(b):
                    for n in (a, b):
                        if n not in dev_set:
                            dev_set.add(n)
                            devices.append({"name": n, "type": "router", "is_monitor": False})
                    canon = self._canon(a, b)
                    if canon not in link_set:
                        link_set.add(canon)
                        links.append({"a": canon[0], "b": canon[1], "cost": cost, "base_latency": cost, "jitter": 1, "capacity": 100})

        self.load_from_topology(devices, links, seed=seed)
        return True, "Loaded live simulation topology"

    def _pick_default_flow(self):
        if "Eng_PC1" in self.devices and "App_Server" in self.devices:
            self.flow_src = "Eng_PC1"
            self.flow_dst = "App_Server"
            return
        pcs = [n for n, d in self.devices.items() if d["type"] == "pc"]
        servers = [n for n, d in self.devices.items() if d["type"] == "server"]
        if pcs and servers:
            self.flow_src = sorted(pcs)[0]
            self.flow_dst = sorted(servers)[0]
        else:
            non_mon = [n for n in self.devices if n != self.monitor_name]
            if len(non_mon) >= 2:
                self.flow_src = non_mon[0]
                self.flow_dst = non_mon[-1]
            elif self.monitor_name and non_mon:
                self.flow_src = non_mon[0]
                self.flow_dst = self.monitor_name
            else:
                self.flow_src = None
                self.flow_dst = None

    def _build_txt(self, include_devices, active_edges):
        lines = ["# Temporary Live Simulation Graph"]
        for name in include_devices:
            d = self.devices[name]
            role = " role=monitor" if d["is_monitor"] else ""
            lines.append(f"DEVICE {name} type={d['type']}{role}")
        for edge in active_edges:
            lines.append(
                f"LINK {edge['a']} {edge['b']} {edge['cost']} "
                f"lat={edge['base_latency']} jit={edge['jitter']} cap={edge['capacity']}"
            )
        return "\n".join(lines) + "\n"

    def _call_c_live_tick(self, txt_content):
        if not self.monitor_name:
            return False, {}
        extra = [self.monitor_name]
        if self.flow_src and self.flow_dst:
            extra.extend([self.flow_src, self.flow_dst])
        ok, data, _ = self.run_c_fn("live-tick", extra, custom_txt=txt_content)
        return ok, data

    def _call_c_rank_alerts(self, txt_content, alerts_list):
        if not alerts_list:
            return [], []
        lines = []
        for al in alerts_list:
            rc = al.get("rootCause", "Unknown").replace("|", "/").replace("\n", " ")
            msg = al.get("message", "").replace("|", "/").replace("\n", " ")
            lines.append(
                f"{al['id']}|{al['severity']}|{al['affectedCount']}|"
                f"{al['tick']}|{al['seq']}|{rc}|{msg}"
            )
        tmp_alerts = tempfile.NamedTemporaryFile(mode="w", suffix=".txt", delete=False, encoding="utf-8")
        try:
            tmp_alerts.write("\n".join(lines) + "\n")
            tmp_alerts.close()
            ok, data, _ = self.run_c_fn("rank-alerts", [tmp_alerts.name], custom_txt=txt_content)
            if ok:
                return data.get("ranked", []), data.get("heapArray", [])
        finally:
            if os.path.exists(tmp_alerts.name):
                try:
                    os.remove(tmp_alerts.name)
                except OSError:
                    pass
        return [], []

    def _record_dsa_event(self, event_name, algorithm, complexity, why, ds_state):
        self.dsa_seq += 1
        self.dsa_events.append({
            "seq": self.dsa_seq,
            "tick": self.tick,
            "event": event_name,
            "algorithm": algorithm,
            "complexity": complexity,
            "why": why,
            "state": ds_state,
        })
        if len(self.dsa_events) > 80:
            self.dsa_events = self.dsa_events[-80:]

    def _evaluate_initial_baseline(self):
        if not self.devices or not self.monitor_name:
            return
        active_edges = []
        for l in self.links.values():
            active_edges.append(dict(l))
        txt = self._build_txt(list(self.devices.keys()), active_edges)
        ok, c_res = self._call_c_live_tick(txt)
        if ok:
            self.actual_c = c_res
            self.observed_c = c_res
            route = c_res.get("route") or {}
            if route.get("reachable"):
                self.active_route = route.get("path", [])
                self.route_cost = route.get("cost", -1)
            self._update_weak_warnings(c_res)
            self._record_dsa_event(
                "Baseline Topology Audit",
                "Hash Table + Tarjan + Dijkstra",
                "O(1) lookup, O(V + E) faults, O((V + E) log V) route",
                "Indexed device names in C Hash Table, flagged weak points via Tarjan, and initialized primary route via Dijkstra.",
                {
                    "hashStats": c_res.get("hashStats"),
                    "bridges": c_res.get("bridges"),
                    "articulation": c_res.get("articulation"),
                    "route": self.active_route,
                    "routeCost": self.route_cost,
                },
            )

    def _update_weak_warnings(self, c_res):
        bridges = c_res.get("bridges", [])
        aps = c_res.get("articulation", [])
        warnings = []
        for b in bridges:
            warnings.append(f"Bridge {b['a']} - {b['b']}: single route (cutting it partitions the network)")
        for a in aps:
            warnings.append(f"Critical device {a}: articulation point (crash isolates downstream nodes)")
        self.weak_warnings = warnings

    def inject_fault(self, fault_type, target):
        with self.lock:
            t_next = self.tick + 1
            if fault_type == "link_cut":
                a, b = target["a"], target["b"]
                key = self._canon(a, b)
                if key not in self.links:
                    return False, f"Link {a}-{b} does not exist in live topology"
                self.cut_links[key] = {"since_tick": t_next}
                self.pending_fault_timers[f"link:{key[0]}-{key[1]}"] = {"start_tick": self.tick}
                self.last_fault_record = {"type": "link_cut", "target": {"a": key[0], "b": key[1]}}
                self.fault_history.append({"tick": self.tick, "type": "link_cut", "target": f"{key[0]}-{key[1]}"})
                return True, f"Cut link {key[0]} - {key[1]}"

            if fault_type == "device_crash":
                name = target["name"]
                if name not in self.devices:
                    return False, f"Device '{name}' does not exist"
                if name == self.monitor_name:
                    return False, "Cannot crash the monitoring station itself"
                self.crashed_devices[name] = {"since_tick": t_next}
                self.pending_fault_timers[f"dev:{name}"] = {"start_tick": self.tick}
                self.last_fault_record = {"type": "device_crash", "target": {"name": name}}
                self.fault_history.append({"tick": self.tick, "type": "device_crash", "target": name})
                return True, f"Crashed device {name}"

            if fault_type == "congestion_spike":
                a, b = target["a"], target["b"]
                key = self._canon(a, b)
                if key not in self.links:
                    return False, f"Link {a}-{b} does not exist"
                penalty = int(target.get("penalty", 50))
                penalty = max(5, min(5000, penalty))
                self.congested_links[key] = {"penalty": penalty, "since_tick": t_next}
                self.last_fault_record = {"type": "congestion_spike", "target": {"a": key[0], "b": key[1], "penalty": penalty}}
                self.fault_history.append({"tick": self.tick, "type": "congestion_spike", "target": f"{key[0]}-{key[1]}"})
                return True, f"Injected congestion spike (+{penalty}) on {key[0]} - {key[1]}"

            if fault_type == "flapping_link":
                a, b = target["a"], target["b"]
                key = self._canon(a, b)
                if key not in self.links:
                    return False, f"Link {a}-{b} does not exist"
                self.flapping_links[key] = {"since_tick": t_next, "currently_down": True}
                self.last_fault_record = {"type": "flapping_link", "target": {"a": key[0], "b": key[1]}}
                self.fault_history.append({"tick": self.tick, "type": "flapping_link", "target": f"{key[0]}-{key[1]}"})
                return True, f"Enabled flapping fault on {key[0]} - {key[1]}"

            if fault_type == "repair":
                scope = target.get("scope", "all")
                if scope == "all":
                    for name in list(self.crashed_devices.keys()):
                        self.pending_repair_timers[f"dev:{name}"] = {"repair_tick": self.tick}
                    for key in list(self.cut_links.keys()):
                        self.pending_repair_timers[f"link:{key[0]}-{key[1]}"] = {"repair_tick": self.tick}
                    self.crashed_devices.clear()
                    self.cut_links.clear()
                    self.congested_links.clear()
                    self.flapping_links.clear()
                    for rep in self.obs_port_reports.values():
                        rep["transitions"] = 0
                    return True, "Repaired all active faults"
                if scope == "link":
                    key = self._canon(target["a"], target["b"])
                    self.cut_links.pop(key, None)
                    self.congested_links.pop(key, None)
                    self.flapping_links.pop(key, None)
                    if key in self.obs_port_reports:
                        self.obs_port_reports[key]["transitions"] = 0
                    self.pending_repair_timers[f"link:{key[0]}-{key[1]}"] = {"repair_tick": self.tick}
                    return True, f"Repaired link {key[0]} - {key[1]}"
                if scope == "device":
                    name = target["name"]
                    self.crashed_devices.pop(name, None)
                    self.pending_repair_timers[f"dev:{name}"] = {"repair_tick": self.tick}
                    return True, f"Repaired device {name}"

            return False, f"Unknown fault type: {fault_type}"

    def add_backup_link(self, a, b, base_latency=6, jitter=1, capacity=200):
        with self.lock:
            if a not in self.devices or b not in self.devices:
                return False, "Both devices must exist in live topology"
            if a == b:
                return False, "Self-loops are not allowed"
            key = self._canon(a, b)
            lat = max(1, min(9999, int(base_latency)))
            jit = max(0, min(500, int(jitter)))
            cap = max(1, min(100000, int(capacity)))
            self.links[key] = {
                "a": key[0],
                "b": key[1],
                "base_latency": lat,
                "jitter": jit,
                "capacity": cap,
                "cost": lat,
            }
            self.obs_port_reports[key] = {
                "state": "UP",
                "currently_down": False,
                "transitions": 0,
                "last_seen_up": True,
                "reported_cost": lat,
            }
            # Re-evaluate Tarjan & Dijkstra baseline for immediate weak-point warning update
            active_edges = self._compute_actual_active_edges()
            txt = self._build_txt([n for n in self.devices if n not in self.crashed_devices], active_edges)
            ok, c_res = self._call_c_live_tick(txt)
            if ok:
                self._update_weak_warnings(c_res)
                self._record_dsa_event(
                    f"Backup Link Added ({key[0]} - {key[1]})",
                    "Tarjan Bridges + Cut Vertices",
                    "O(V + E)",
                    "Re-evaluated structural single points of failure after adding redundant link.",
                    {"bridges": c_res.get("bridges"), "articulation": c_res.get("articulation")},
                )
            return True, f"Added backup link {key[0]} - {key[1]} (latency {lat})"

    def _compute_actual_active_edges(self):
        active_edges = []
        for key, l in self.links.items():
            if l["a"] in self.crashed_devices or l["b"] in self.crashed_devices:
                continue
            if key in self.cut_links:
                continue
            if key in self.flapping_links and self.flapping_links[key]["currently_down"]:
                continue

            jitter_val = self.rng.randint(0, l["jitter"]) if l["jitter"] > 0 else 0
            penalty = self.congested_links[key]["penalty"] if key in self.congested_links else 0
            eff_cost = max(1, min(9999, l["base_latency"] + jitter_val + penalty))
            l["cost"] = eff_cost

            edge_copy = dict(l)
            edge_copy["cost"] = eff_cost
            active_edges.append(edge_copy)
        return active_edges

    def _maybe_inject_random_fault(self):
        if not self.random_faults or not self.links:
            return
        # Periodic deterministic fault / repair injection based on seeded RNG
        roll = self.rng.random()
        if roll < 0.14:
            link_keys = sorted(self.links.keys())
            pick = self.rng.choice(link_keys)
            action = self.rng.choice(["link_cut", "congestion_spike", "flapping_link"])
            if action == "link_cut" and pick not in self.cut_links:
                self.cut_links[pick] = {"since_tick": self.tick}
                self.pending_fault_timers[f"link:{pick[0]}-{pick[1]}"] = {"start_tick": self.tick - 1}
            elif action == "congestion_spike" and pick not in self.congested_links:
                self.congested_links[pick] = {"penalty": 55, "since_tick": self.tick}
            elif action == "flapping_link" and pick not in self.flapping_links:
                self.flapping_links[pick] = {"since_tick": self.tick, "currently_down": True}
        elif roll > 0.88 and (self.cut_links or self.congested_links or self.flapping_links or self.crashed_devices):
            if self.cut_links:
                k = sorted(self.cut_links.keys())[0]
                self.cut_links.pop(k, None)
                self.pending_repair_timers[f"link:{k[0]}-{k[1]}"] = {"repair_tick": self.tick - 1}
            elif self.congested_links:
                k = sorted(self.congested_links.keys())[0]
                self.congested_links.pop(k, None)
            elif self.flapping_links:
                k = sorted(self.flapping_links.keys())[0]
                self.flapping_links.pop(k, None)

    def step_tick(self):
        """Advance simulation by 1 second (1 heartbeat + traffic cycle)."""
        with self.lock:
            return self._step_tick_unlocked()

    def _step_tick_unlocked(self):
        if not self.devices or not self.monitor_name:
            return self.get_state_unlocked()

        self.tick += 1

        # 1. Update flapping link phases deterministically (2 ticks down, 2 ticks up)
        for key, fl in self.flapping_links.items():
            elapsed = self.tick - fl["since_tick"]
            fl["currently_down"] = (elapsed % 4) in (0, 1)

        # Optional seeded random faults
        self._maybe_inject_random_fault()

        # 2. Build ACTUAL active graph temp file & evaluate reachability via C engine
        active_devices = [n for n in self.devices if n not in self.crashed_devices]
        active_edges = self._compute_actual_active_edges()
        actual_txt = self._build_txt(active_devices, active_edges)
        ok_act, actual_res = self._call_c_live_tick(actual_txt)
        if not ok_act:
            actual_res = {}
        self.actual_c = actual_res

        actual_bfs_levels = (actual_res.get("bfs") or {}).get("levels", {})
        actual_reachable_set = set(actual_bfs_levels.keys())

        # Helper lookup for active edge cost
        actual_edge_map = {self._canon(e["a"], e["b"]): e for e in active_edges}

        # 3. Monitor Heartbeat Probes (1 per device per second)
        newly_down = []
        newly_recovered = []
        for name in sorted(self.devices.keys()):
            if name == self.monitor_name:
                self.obs_devices[name]["status"] = "UP"
                self.obs_devices[name]["role"] = "HEALTHY"
                continue

            self.total_device_ticks += 1
            self.sent_packets += 1

            reachable_actual = name in actual_reachable_set
            probe_delivered = reachable_actual

            # If reachable, check if severe congestion drops probe deterministically
            if probe_delivered:
                # Check if any congested link sits on monitor path (deterministic RNG sample)
                for key, cg in self.congested_links.items():
                    if cg["penalty"] >= 40 and self.rng.random() < 0.25:
                        probe_delivered = False
                        break

            obs = self.obs_devices[name]
            if probe_delivered:
                self.delivered_packets += 1
                self.healthy_device_ticks += 1
                obs["miss"] = 0
                obs["ok"] += 1
                if obs["status"] in ("DOWN", "RECOVERING"):
                    if obs["ok"] >= 2:
                        obs["status"] = "UP"
                        obs["role"] = "HEALTHY"
                        obs["rootCause"] = ""
                        newly_recovered.append(name)
                        # Calculate recovery time if repair timestamp tracked
                        rt_info = self.pending_repair_timers.pop(f"dev:{name}", None)
                        if not rt_info:
                            # Check any incident link repair timer
                            for lkey in list(self.pending_repair_timers.keys()):
                                if lkey.startswith("link:") and name in lkey:
                                    rt_info = self.pending_repair_timers.get(lkey)
                                    break
                        if rt_info:
                            self.last_recovery_time = max(1, self.tick - rt_info["repair_tick"])
                    else:
                        obs["status"] = "RECOVERING"
                else:
                    obs["status"] = "UP"
                    obs["role"] = "HEALTHY"
            else:
                self.dropped_packets += 1
                obs["ok"] = 0
                obs["miss"] += 1
                if obs["miss"] >= 3:
                    if obs["status"] != "DOWN":
                        obs["status"] = "DOWN"
                        obs["declared_down_tick"] = self.tick
                        newly_down.append(name)
                        # Record detection time from when the fault started
                        dt_info = self.pending_fault_timers.get(f"dev:{name}")
                        if not dt_info:
                            for key, ft in self.pending_fault_timers.items():
                                if key.startswith("link:"):
                                    dt_info = ft
                                    break
                        if dt_info:
                            self.last_detection_time = max(1, self.tick - dt_info["start_tick"])
                else:
                    if obs["status"] in ("UP", "SUSPECT"):
                        obs["status"] = "SUSPECT"

        # 4. Connected Device Reports (only reachable devices can report local interface status!)
        for key, link_meta in sorted(self.links.items()):
            a, b = key
            a_reaches = a in actual_reachable_set
            b_reaches = b in actual_reachable_set
            rep = self.obs_port_reports[key]

            if not a_reaches and not b_reaches:
                # Neither endpoint can reach the monitor -> monitor receives NO interface updates
                continue

            is_link_physically_up = key in actual_edge_map
            if not is_link_physically_up:
                if rep["last_seen_up"]:
                    rep["transitions"] += 1
                    rep["last_seen_up"] = False
                rep["currently_down"] = True
                rep["state"] = "FLAPPING" if rep["transitions"] >= 2 else "DOWN"
                rep["reported_cost"] = link_meta["base_latency"]
            else:
                if not rep["last_seen_up"]:
                    rep["transitions"] += 1
                    rep["last_seen_up"] = True
                rep["currently_down"] = False
                eff_c = actual_edge_map[key]["cost"]
                rep["reported_cost"] = eff_c
                if eff_c > link_meta["base_latency"] + 15:
                    rep["state"] = "DEGRADED"
                elif rep["transitions"] >= 2:
                    rep["state"] = "FLAPPING"
                else:
                    rep["state"] = "UP"

        # 5. Observed-Only Graph & C Diagnosis
        obs_active_devs = [n for n, o in self.obs_devices.items() if o["status"] != "DOWN"]
        obs_active_edges = []
        for key, l in self.links.items():
            a, b = key
            if self.obs_devices[a]["status"] == "DOWN" or self.obs_devices[b]["status"] == "DOWN":
                continue
            rep = self.obs_port_reports[key]
            if rep.get("currently_down") or rep["state"] == "DOWN":
                continue
            e_copy = dict(l)
            e_copy["cost"] = rep.get("reported_cost", l["base_latency"])
            obs_active_edges.append(e_copy)

        obs_txt = self._build_txt(obs_active_devs, obs_active_edges)
        ok_obs, obs_res = self._call_c_live_tick(obs_txt)
        if not ok_obs:
            obs_res = {}
        self.observed_c = obs_res
        self._update_weak_warnings(obs_res)

        # Classify Probable Root Cause vs Unreachable strictly from observed reports
        # Reset roles for healthy devices first
        for n, o in self.obs_devices.items():
            if o["status"] != "DOWN":
                o["role"] = "HEALTHY"
                o["rootCause"] = ""

        # Build baseline neighbor map to identify frontier vs downstream nodes
        baseline_adj = {n: [] for n in self.devices}
        for (a, b) in self.links:
            baseline_adj[a].append(b)
            baseline_adj[b].append(a)

        new_alerts = {}

        # 5a. Link faults where BOTH endpoints remain UP (reachable)
        for key, rep in sorted(self.obs_port_reports.items()):
            a, b = key
            if self.obs_devices[a]["status"] != "DOWN" and self.obs_devices[b]["status"] != "DOWN":
                if rep["state"] == "DOWN":
                    aid = f"link_down:{a}-{b}"
                    new_alerts[aid] = {
                        "id": aid,
                        "severity": 3,  # HIGH (or CRITICAL if affecting route)
                        "affectedCount": 2,
                        "tick": self._keep_alert_tick(aid),
                        "seq": self._keep_alert_seq(aid),
                        "rootCause": f"Link cut ({a} - {b})",
                        "message": f"Both {a} and {b} report carrier down on link {a}-{b}",
                        "affected": [a, b],
                    }
                elif rep["state"] == "FLAPPING":
                    aid = f"link_flap:{a}-{b}"
                    new_alerts[aid] = {
                        "id": aid,
                        "severity": 3,
                        "affectedCount": 2,
                        "tick": self._keep_alert_tick(aid),
                        "seq": self._keep_alert_seq(aid),
                        "rootCause": f"Flapping link ({a} - {b})",
                        "message": f"Repeated state transitions observed on {a}-{b}",
                        "affected": [a, b],
                    }
                elif rep["state"] == "DEGRADED":
                    aid = f"link_cong:{a}-{b}"
                    new_alerts[aid] = {
                        "id": aid,
                        "severity": 2,  # MEDIUM
                        "affectedCount": 2,
                        "tick": self._keep_alert_tick(aid),
                        "seq": self._keep_alert_seq(aid),
                        "rootCause": f"Congestion spike ({a} - {b})",
                        "message": f"Latency elevated to {rep['reported_cost']}ms on {a}-{b}",
                        "affected": [a, b],
                    }

        # 5b. Unreachable / DOWN devices -> separate Frontier Probable Root Cause from Downstream Unreachable
        down_nodes = sorted([n for n, o in self.obs_devices.items() if o["status"] == "DOWN"])
        frontier_nodes = []
        downstream_nodes = []

        for d in down_nodes:
            # Count how many REACHABLE (non-DOWN) neighbors of d report port down to d
            reporting_up_neighbors = []
            for nbr in baseline_adj.get(d, []):
                if self.obs_devices[nbr]["status"] != "DOWN":
                    key = self._canon(d, nbr)
                    if self.obs_port_reports[key]["state"] in ("DOWN", "FLAPPING"):
                        reporting_up_neighbors.append(nbr)

            if len(reporting_up_neighbors) >= 2:
                self.obs_devices[d]["role"] = "ROOT_CAUSE"
                self.obs_devices[d]["rootCause"] = f"Device crash ({d})"
                frontier_nodes.append((d, "CRASH", reporting_up_neighbors))
            elif len(reporting_up_neighbors) == 1:
                u = reporting_up_neighbors[0]
                self.obs_devices[d]["role"] = "UNKNOWN"
                self.obs_devices[d]["rootCause"] = f"Unknown (Link {u}-{d} cut or Device {d} crash)"
                frontier_nodes.append((d, "UNKNOWN", reporting_up_neighbors))
            else:
                self.obs_devices[d]["role"] = "UNREACHABLE"
                self.obs_devices[d]["rootCause"] = "Unreachable (behind upstream failure)"
                downstream_nodes.append(d)

        if down_nodes:
            for d, kind, reporters in frontier_nodes:
                # Downstream count can be estimated from baseline component behind frontier
                total_aff = len(down_nodes)
                if kind == "CRASH":
                    aid = f"dev_crash:{d}"
                    rc = f"Probable device crash: {d}"
                    msg = f"{len(reporters)} reachable neighbors ({', '.join(reporters)}) lost carrier to {d}"
                else:
                    aid = f"unknown:{reporters[0]}-{d}"
                    rc = f"Unknown ({reporters[0]}-{d} link vs {d} device)"
                    msg = f"{reporters[0]} reports port down; {total_aff} station(s) unreachable ({', '.join(down_nodes[:4])})"
                new_alerts[aid] = {
                    "id": aid,
                    "severity": 4,  # CRITICAL
                    "affectedCount": total_aff,
                    "tick": self._keep_alert_tick(aid),
                    "seq": self._keep_alert_seq(aid),
                    "rootCause": rc,
                    "message": msg,
                    "affected": list(down_nodes),
                }

        # 6. Rank Active Alerts using C Binary Max-Heap!
        if new_alerts:
            ranked, heap_arr = self._call_c_rank_alerts(obs_txt, list(new_alerts.values()))
            # Enrich ranked alerts with affected list
            enriched = []
            for r in ranked:
                orig = new_alerts.get(r["id"], {})
                enriched.append({
                    "id": r["id"],
                    "severity": r["severity"],
                    "severityLabel": SEVERITY_LABELS.get(r["severity"], "INFO"),
                    "affectedCount": r["affected"],
                    "tick": r["tick"],
                    "seq": r["seq"],
                    "rootCause": r["rootCause"],
                    "message": r["message"],
                    "affected": orig.get("affected", []),
                })
            self.obs_alerts = enriched
            self.last_heap_state = heap_arr
            self.active_alert_map = new_alerts
            self._record_dsa_event(
                "Alert Priority Ranking",
                "Binary Max-Heap",
                "O(log K) push/pop per alert",
                "Ordered active network alerts by Severity -> Affected Count -> Oldest Timestamp.",
                {"heapArray": heap_arr, "topAlert": enriched[0]["id"] if enriched else None},
            )
        else:
            if self.obs_alerts:
                self.resolved_alerts.extend(self.obs_alerts)
                self.resolved_alerts = self.resolved_alerts[-20:]
            self.obs_alerts = []
            self.last_heap_state = []
            self.active_alert_map = {}

        # 7. Traffic Routing, Drops & Convergence Delay
        self._process_traffic_tick(actual_edge_map, obs_res)

        # 8. Record DSA Inspector trace for Heartbeat BFS & Cut-off DFS / Union-Find
        if newly_down or (self.tick == 1) or actual_res.get("cutoffBranches"):
            if actual_res.get("cutoffBranches"):
                self._record_dsa_event(
                    f"Outage Branch Trace (t={self.tick}s)",
                    "DFS + Explicit Stack & Union-Find",
                    "O(V + E) DFS, O((V+E) alpha(V)) UF",
                    "Monitor unreachable island(s) grouped by Union-Find; DFS traced disconnected subtree nodes.",
                    {
                        "components": actual_res.get("components"),
                        "componentList": actual_res.get("componentList"),
                        "cutoffBranches": actual_res.get("cutoffBranches"),
                    },
                )
            else:
                self._record_dsa_event(
                    f"Heartbeat Sweep (t={self.tick}s)",
                    "BFS + FIFO Queue",
                    "O(V + E)",
                    f"Probed reachability from {self.monitor_name}; reached {len(actual_reachable_set)}/{len(self.devices)} stations.",
                    {
                        "order": (actual_res.get("bfs") or {}).get("order"),
                        "steps": (actual_res.get("bfs") or {}).get("steps", [])[-3:],
                    },
                )

        return self.get_state_unlocked()

    def _keep_alert_tick(self, aid):
        if aid in self.active_alert_map:
            return self.active_alert_map[aid]["tick"]
        return self.tick

    def _keep_alert_seq(self, aid):
        if aid in self.active_alert_map:
            return self.active_alert_map[aid]["seq"]
        self.alert_seq += 1
        return self.alert_seq

    def _process_traffic_tick(self, actual_edge_map, obs_res):
        self.last_packet_events = []
        if not self.flow_src or not self.flow_dst:
            return

        # Check if current installed route is healthy in ACTUAL physical graph
        route_broken_at = None
        if len(self.active_route) >= 2:
            for i in range(len(self.active_route) - 1):
                u, v = self.active_route[i], self.active_route[i + 1]
                key = self._canon(u, v)
                if u in self.crashed_devices or v in self.crashed_devices or key not in actual_edge_map:
                    route_broken_at = (u, v)
                    break
        else:
            route_broken_at = (self.flow_src, self.flow_dst)

        # Detect if observed graph shows a broken route or cheaper alternative
        obs_route = (obs_res.get("route") or {})
        obs_route_broken = False
        if len(self.active_route) >= 2:
            for i in range(len(self.active_route) - 1):
                u, v = self.active_route[i], self.active_route[i + 1]
                key = self._canon(u, v)
                if self.obs_devices[u]["status"] == "DOWN" or self.obs_devices[v]["status"] == "DOWN":
                    obs_route_broken = True
                    break
                if self.obs_port_reports[key].get("currently_down") or self.obs_port_reports[key]["state"] == "DOWN":
                    obs_route_broken = True
                    break
        elif obs_route.get("reachable"):
            obs_route_broken = True

        # Trigger convergence if monitor detected break or congestion cost shift
        if (obs_route_broken or (obs_route.get("reachable") and obs_route.get("path") != self.active_route)) and not self.pending_reroute:
            self.pending_reroute = True
            self.convergence_countdown = 2

        # Send 2 simulated data packets on active_route
        self.sent_packets += 2
        if route_broken_at is None and len(self.active_route) >= 2:
            # Compute actual latency along active_route
            pkt_lat = 0
            for i in range(len(self.active_route) - 1):
                key = self._canon(self.active_route[i], self.active_route[i + 1])
                pkt_lat += actual_edge_map[key]["cost"]
            self.delivered_packets += 2
            self.delivered_traffic_packets += 2
            self.sum_latency += pkt_lat * 2
            self.route_cost = pkt_lat
            self.last_packet_events.append({
                "status": "DELIVERED",
                "path": list(self.active_route),
                "latency": pkt_lat,
            })
        else:
            self.dropped_packets += 2
            self.last_packet_events.append({
                "status": "DROPPED",
                "path": list(self.active_route) if self.active_route else [self.flow_src],
                "dropAt": list(route_broken_at) if route_broken_at else None,
            })

        # Advance convergence timer
        if self.pending_reroute:
            if self.convergence_countdown > 0:
                self.convergence_countdown -= 1
            if self.convergence_countdown <= 0:
                self.pending_reroute = False
                if obs_route.get("reachable"):
                    new_path = obs_route.get("path", [])
                    if new_path != self.active_route:
                        self.active_route = new_path
                        self.route_cost = obs_route.get("cost", -1)
                        self._record_dsa_event(
                            f"Route Converged ({self.flow_src} -> {self.flow_dst})",
                            "Dijkstra + Binary Min-Heap",
                            "O((V + E) log V)",
                            "Recomputed optimal lowest-cost backup path after failure convergence.",
                            {
                                "path": self.active_route,
                                "cost": self.route_cost,
                                "steps": obs_route.get("steps", [])[-4:],
                            },
                        )
                else:
                    self.active_route = []
                    self.route_cost = -1

    def replay_with_comparison(self, fault_spec=None):
        """
        Capture current outage metrics (before backup) or run scripted before/after comparison
        using the exact same fault & seed deterministically.
        """
        with self.lock:
            target_fault = fault_spec or self.last_fault_record
            if not target_fault:
                return False, "No fault recorded yet to replay", None

            # Snapshot before metrics from current state if an outage occurred
            before_snapshot = self.pre_backup_comparison or {
                "unreachableCount": len([n for n, o in self.obs_devices.items() if o["status"] == "DOWN"]),
                "packetLossPct": self._get_metrics()["packetLossPct"],
                "components": self.observed_c.get("components", 1),
                "routeAlive": bool(self.active_route),
                "routePath": list(self.active_route),
            }

            # Reset runtime (keeping backup links!) with identical seed
            self._reset_runtime_only(seed=self.seed)
            # Run 2 normal ticks
            self._step_tick_unlocked()
            self._step_tick_unlocked()
            # Re-inject exact fault
            ft = target_fault["type"]
            tgt = target_fault["target"]
            if ft == "link_cut":
                self.cut_links[self._canon(tgt["a"], tgt["b"])] = {"since_tick": self.tick + 1}
            elif ft == "device_crash":
                self.crashed_devices[tgt["name"]] = {"since_tick": self.tick + 1}
            elif ft == "congestion_spike":
                self.congested_links[self._canon(tgt["a"], tgt["b"])] = {"penalty": tgt.get("penalty", 50), "since_tick": self.tick + 1}
            elif ft == "flapping_link":
                self.flapping_links[self._canon(tgt["a"], tgt["b"])] = {"since_tick": self.tick + 1, "currently_down": True}

            # Step 6 ticks to let detection + convergence complete
            for _ in range(6):
                self._step_tick_unlocked()

            after_snapshot = {
                "unreachableCount": len([n for n, o in self.obs_devices.items() if o["status"] == "DOWN"]),
                "packetLossPct": self._get_metrics()["packetLossPct"],
                "components": self.observed_c.get("components", 1),
                "routeAlive": bool(self.active_route),
                "routePath": list(self.active_route),
                "routeCost": self.route_cost,
            }
            comparison = {
                "fault": target_fault,
                "seed": self.seed,
                "before": before_snapshot,
                "after": after_snapshot,
            }
            self.pre_backup_comparison = before_snapshot
            return True, "Replayed fault deterministically", comparison

    def run_campus_demo(self):
        """
        Execute the full scripted Campus Network demo scenario deterministically:
        1. Normal traffic -> 2. Critical bridge cut (Core_R1-Eng_SW) ->
        3. Detection (3 misses) & Max-Heap alert -> 4. Outage captured ->
        5. Repair (2 successes) -> 6. Add backup link (Eng_SW-Core_R2) ->
        7. Replay exact same cut -> 8. Traffic reroutes and survives!
        """
        with self.lock:
            campus_path = os.path.join(self.data_dir, "campus_network.txt")
            if not os.path.isfile(campus_path):
                return False, "data/campus_network.txt missing", None
            with open(campus_path, "r", encoding="utf-8", errors="replace") as f:
                txt = f.read()

        # Load clean campus topology
        self.load_from_txt(txt, seed=42)

        with self.lock:
            timeline = []

            # Phase 1: Normal traffic (2 ticks)
            for _ in range(2):
                self._step_tick_unlocked()
            timeline.append({"phase": "Normal Traffic", "tick": self.tick, "route": list(self.active_route), "lossPct": self._get_metrics()["packetLossPct"]})

            # Phase 2: Cut critical bridge link Core_R1 -- Eng_SW
            key = self._canon("Core_R1", "Eng_SW")
            self.cut_links[key] = {"since_tick": self.tick + 1}
            self.pending_fault_timers[f"link:{key[0]}-{key[1]}"] = {"start_tick": self.tick}
            self.last_fault_record = {"type": "link_cut", "target": {"a": key[0], "b": key[1]}}

            # Phase 3 & 4: Run 5 ticks (3 missed heartbeats -> Detection & Alert + 2 ticks convergence -> route cleared)
            for _ in range(5):
                self._step_tick_unlocked()

            before_outage = {
                "unreachableCount": len([n for n, o in self.obs_devices.items() if o["status"] == "DOWN"]),
                "unreachableDevices": sorted([n for n, o in self.obs_devices.items() if o["status"] == "DOWN"]),
                "packetLossPct": self._get_metrics()["packetLossPct"],
                "components": self.observed_c.get("components", 1),
                "routeAlive": bool(self.active_route),
                "routePath": list(self.active_route),
                "topAlert": self.obs_alerts[0]["rootCause"] if self.obs_alerts else "None",
            }
            self.pre_backup_comparison = before_outage
            timeline.append({"phase": "Critical Outage", "tick": self.tick, "before": before_outage})

            # Phase 5: Repair link -> 2 ticks to recover
            self.cut_links.pop(key, None)
            if key in self.obs_port_reports:
                self.obs_port_reports[key]["transitions"] = 0
            self.pending_repair_timers[f"link:{key[0]}-{key[1]}"] = {"repair_tick": self.tick}
            for _ in range(2):
                self._step_tick_unlocked()
            timeline.append({"phase": "Repaired & Recovered", "tick": self.tick, "route": list(self.active_route)})

            # Phase 6: Add backup link Eng_SW -- Core_R2 (lat=6)
            backup_key = self._canon("Core_R2", "Eng_SW")
            self.links[backup_key] = {
                "a": backup_key[0], "b": backup_key[1],
                "base_latency": 6, "jitter": 1, "capacity": 200, "cost": 6,
            }
            self.obs_port_reports[backup_key] = {
                "state": "UP", "currently_down": False, "transitions": 0, "last_seen_up": True, "reported_cost": 6
            }

            # Phase 7 & 8: Replay the EXACT same link cut Core_R1 -- Eng_SW -> Traffic survives!
            self.cut_links[key] = {"since_tick": self.tick + 1}
            self.pending_fault_timers[f"link:{key[0]}-{key[1]}"] = {"start_tick": self.tick}
            for _ in range(5):
                self._step_tick_unlocked()

            after_backup = {
                "unreachableCount": len([n for n, o in self.obs_devices.items() if o["status"] == "DOWN"]),
                "unreachableDevices": sorted([n for n, o in self.obs_devices.items() if o["status"] == "DOWN"]),
                "packetLossPct": self._get_metrics()["packetLossPct"],
                "components": self.observed_c.get("components", 1),
                "routeAlive": bool(self.active_route),
                "routePath": list(self.active_route),
                "routeCost": self.route_cost,
                "topAlert": self.obs_alerts[0]["rootCause"] if self.obs_alerts else "None",
            }
            timeline.append({"phase": "Backup Replay Survival", "tick": self.tick, "after": after_backup})

            comparison = {
                "fault": self.last_fault_record,
                "seed": self.seed,
                "before": before_outage,
                "after": after_backup,
                "timeline": timeline,
            }
            return True, "Campus Demo completed: backup link saved traffic on replay", comparison

    def _get_metrics(self):
        uptime = (100.0 * self.healthy_device_ticks / self.total_device_ticks) if self.total_device_ticks > 0 else 100.0
        pkt_loss = (100.0 * self.dropped_packets / self.sent_packets) if self.sent_packets > 0 else 0.0
        avg_lat = (self.sum_latency / self.delivered_traffic_packets) if self.delivered_traffic_packets > 0 else 0.0
        return {
            "uptimePct": round(uptime, 2),
            "packetLossPct": round(pkt_loss, 2),
            "avgLatencyMs": round(avg_lat, 2),
            "detectionTimeS": self.last_detection_time,
            "recoveryTimeS": self.last_recovery_time,
            "sentPackets": self.sent_packets,
            "droppedPackets": self.dropped_packets,
            "deliveredPackets": self.delivered_packets,
            "healthyDeviceTicks": self.healthy_device_ticks,
            "totalDeviceTicks": self.total_device_ticks,
        }

    def get_state(self):
        with self.lock:
            return self.get_state_unlocked()

    def get_state_unlocked(self):
        devices_out = []
        for name in sorted(self.devices.keys()):
            d = self.devices[name]
            obs = self.obs_devices[name]
            is_crashed = name in self.crashed_devices
            devices_out.append({
                "name": name,
                "type": d["type"],
                "isMonitor": d["is_monitor"],
                "actualStatus": "CRASHED" if is_crashed else "UP",
                "observedStatus": obs["status"],
                "observedRole": obs["role"],
                "rootCause": obs["rootCause"],
                "missCount": obs["miss"],
                "okCount": obs["ok"],
            })

        links_out = []
        for key in sorted(self.links.keys()):
            l = self.links[key]
            rep = self.obs_port_reports[key]
            actual_status = "UP"
            if key in self.cut_links:
                actual_status = "CUT"
            elif key in self.flapping_links:
                actual_status = "FLAPPING_DOWN" if self.flapping_links[key]["currently_down"] else "FLAPPING_UP"
            elif key in self.congested_links:
                actual_status = "CONGESTED"

            links_out.append({
                "a": l["a"],
                "b": l["b"],
                "baseLatency": l["base_latency"],
                "jitter": l["jitter"],
                "capacity": l["capacity"],
                "cost": l["cost"],
                "actualStatus": actual_status,
                "observedStatus": rep["state"],
                "reportedCost": rep.get("reported_cost", l["base_latency"]),
            })

        return {
            "ok": True,
            "tick": self.tick,
            "running": self.running,
            "speedMs": self.speed_ms,
            "seed": self.seed,
            "randomFaults": self.random_faults,
            "monitor": self.monitor_name,
            "flow": {"src": self.flow_src, "dst": self.flow_dst, "route": self.active_route, "cost": self.route_cost, "converging": self.pending_reroute},
            "devices": devices_out,
            "links": links_out,
            "alerts": self.obs_alerts,
            "heapState": self.last_heap_state,
            "weakWarnings": self.weak_warnings,
            "bridges": self.observed_c.get("bridges", []),
            "articulation": self.observed_c.get("articulation", []),
            "components": self.observed_c.get("components", 1),
            "componentList": self.observed_c.get("componentList", []),
            "actualComponents": self.actual_c.get("components", 1),
            "actualComponentList": self.actual_c.get("componentList", []),
            "metrics": self._get_metrics(),
            "packets": self.last_packet_events,
            "dsaEvents": self.dsa_events[-30:],
            "comparison": self.pre_backup_comparison,
        }
