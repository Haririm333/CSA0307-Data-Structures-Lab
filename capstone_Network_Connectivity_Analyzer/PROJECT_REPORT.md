# Network Connectivity Analyzer — Comprehensive Technical & DSA Report

**Project**: Network Connectivity Analyzer (CSA0307 — Data Structures Capstone)  
**Architecture**: ISO C11 Graph & DSA Engine + Python Standard-Library HTTP Server & Simulator + Vanilla JS High-DPI 2D Canvas GUI  
**Report File**: `PROJECT_REPORT.md`

---

## Table of Contents
1. [Executive Summary](#1-executive-summary)
2. [What This Project Does Exactly](#2-what-this-project-does-exactly)
3. [System Architecture & Tech Stack](#3-system-architecture--tech-stack)
4. [Data Structures & Algorithms (DSA) Deep Dive](#4-data-structures--algorithms-dsa-deep-dive)
5. [Live Mode ("Simulated network") Design & Metrics Formulas](#5-live-mode-simulated-network-design--metrics-formulas)
6. [Real-Life Applications & Practical Value](#6-real-life-applications--practical-value)
7. [DSA-to-Real-World Mapping Matrix](#7-dsa-to-real-world-mapping-matrix)
8. [Verification, Testing & Limitations](#8-verification-testing--limitations)

---

## 1. Executive Summary

The **Network Connectivity Analyzer** is a full-stack network topology engineering, fault-auditing, shortest-path routing, and live monitoring simulation platform. It models infrastructure networks as **weighted undirected graphs** and performs:

- Structural connectivity audits across three independent graph algorithms (**BFS**, **DFS**, **Union-Find**).
- Cost-optimal weighted routing using **Dijkstra's Algorithm with a Binary Min-Heap**.
- Single-Point-of-Failure (SPOF) detection using **Tarjan's Bridges & Articulation Points**.
- **Simulated network (Live Mode)**: A tick-by-tick monitored network simulator (local `server.py` only) featuring heartbeat failure detection (3 consecutive misses → `DOWN`, 2 consecutive successes → `UP`), observed-only diagnosis (`Probable root cause` vs. `Unreachable` vs. `Unknown`), traffic packet drops & rerouting convergence, **Hash Table** $O(1)$ device lookup, **Binary Max-Heap** alert prioritization, and an interactive **DSA Inspector**.

Every graph algorithm and core data structure in local execution runs strictly inside **ISO C11** (`analyzer` / `analyzer.exe`, compiled with `-std=c11 -Wall -Wextra` with **zero warnings**). Python (`server.py` and `live_sim.py`, standard library only) manages the simulation clock, seeded determinism, validation, and temporary `.txt` file exchange without ever modifying the saved topology.

---

## 2. What This Project Does Exactly

### 2.1 Static Analysis & Topology Builder Modes
1. **Build Network (`Build`)**:
   - Add/remove devices (`^[A-Za-z0-9_-]{1,31}$`) and weighted bidirectional links (`1–9999`) via sidebar forms or canvas gestures (double-click canvas to add, `Shift`+drag to connect, drag to reposition/pin, pan & zoom).
   - Load sample topologies (`sample_small.txt`, `sample_dijkstra.txt`, `sample_disconnected.txt`, `campus_network.txt`, `sample_large.txt`) and import/export `.txt` files.
   - Supports extended optional device/link attributes (`DEVICE <name> type=... role=monitor`, `LINK <a> <b> <cost> lat=... jit=... cap=...`) while remaining 100% backward-compatible with legacy `.txt` topologies.
2. **Traversal & Reachability (`Explore`)**:
   - Step-by-step **BFS** and **DFS** animations (Play, Pause, Step forward, Reset, adjustable speed) displaying live **Queue** / **Stack** contents in the bottom dock and node order badges on the canvas.
   - Triple-algorithm reachability check (`connect`) comparing BFS, DFS, and Union-Find.
3. **Shortest Route (`Route`)**:
   - Computes and highlights the lowest-cost path via **Dijkstra**, showing cumulative stop costs (`0, 2, 5, ...`) and animating settled nodes.
4. **Weak Points (`Weak points`)**:
   - Identifies **Bridges** (single-track links whose removal splits the network) and **Articulation Points** (critical interchange devices).
5. **What-If Closure (`What if`)**:
   - Non-destructive single link or device closure impact analysis (`componentsBefore` vs. `componentsAfter`).
6. **Diagnostic Report (`Report`) & Terminal CLI (`src/cli.c`)**:
   - Generates downloadable plain-text health reports (`GET /api/report`) and maintains the interactive C terminal CLI menu.

### 2.2 Live Mode ("Simulated network")
- **Device Roles & Types**: `router`, `switch`, `server`, `access_point`, `pc`, and one designated `monitor` station (`Monitor_NOC` in the Campus demo).
- **Dynamic Link Weights**: Each link tracks `base_latency`, `jitter`, and `capacity`; dynamic edge weight equals `cost = clamp(base_latency + jitter_sample + congestion_penalty, 1, 9999)`.
- **Dual Independent Views**:
  - **Actual View (Truth)**: Ground truth of all injected faults (`link_cut`, `device_crash`, `congestion_spike`, `flapping_link`) and true C-evaluated reachability.
  - **Observed View (Monitor)**: What the monitoring station infers strictly from heartbeat responses and local interface up/down traps reported by reachable devices—never peeking at simulator fault tables.
- **Traffic Drops & Rerouting Convergence**: Routed data packets drop while traversing a broken route until the monitor detects the failure and completes convergence (`CONVERGENCE_DELAY = 2` ticks), after which **Dijkstra** switches traffic to a backup path if one exists.
- **Campus Demo & Backup Replay**: Includes [data/campus_network.txt](file:///d:/CSA0307-DS/capstone/data/campus_network.txt) (one redundant core ring + two SPOF wings) with a one-click scripted demo and **Before vs. After Backup Link** replay comparison.

---

## 3. System Architecture & Tech Stack

```
+-------------------------------------------------------------------------+
|              Frontend UI (web/index.html, style.css, app.js)            |
|  - Vanilla HTML5 / CSS3 / ES6 (Zero npm, Zero CDN, 100% Offline)        |
|  - High-DPI HTML5 2D Canvas: Device glyphs, live packets, status tags   |
|  - Max-Heap Alert Log, Metrics Strip, DSA Inspector (Pause/Step)        |
+-------------------------------------------------------------------------+
                                    │
                   HTTP REST + JSON (/api/* & /api/live/*)
                                    ▼
+-------------------------------------------------------------------------+
|         Middleware & Live Clock (server.py, live_sim.py)                |
|  - Python 3.8+ Standard Library Only (http.server, subprocess,          |
|    tempfile, threading, random, json, os, re)                           |
|  - Clones topology for Live Mode; writes temp .txt files per tick       |
|  - Note: api/index.py provides a Python fallback only for static Vercel |
+-------------------------------------------------------------------------+
                                    │
            Subprocess IPC (5s timeout, no shell, temp .txt files)
         ./analyzer --api <live-tick|rank-alerts|summary|...> <file>
                                    ▼
+-------------------------------------------------------------------------+
|                    ISO C11 Core Engine (src/*.c, src/*.h)               |
|  - Compiled with -std=c11 -Wall -Wextra -O2 -lm (0 warnings)            |
|  - Graph Adjacency List, Separate-Chaining Hash Table, Binary Max-Heap, |
|    BFS Queue, DFS Stack, Union-Find, Dijkstra Min-Heap, Tarjan Faults   |
+-------------------------------------------------------------------------+
```

---

## 4. Data Structures & Algorithms (DSA) Deep Dive

### 4.1 Graph Adjacency List (`src/graph.h`, `src/graph.c`)
- Dynamically resized `Vertex` array (`id`, `name`, `type`, `is_monitor`, `degree`, `active`, `EdgeNode* head`) and symmetric undirected `EdgeNode` linked lists (`to`, `cost`, `base_latency`, `jitter`, `capacity`, `active`).
- `O(V + E)` space for sparse topologies; deterministic neighbor ordering via `graph_sort_edges()`.

### 4.2 Hash Table with Collision Handling (`src/hashtable.h`, `src/hashtable.c`)
- **Structure**: Separate-chaining `HashTable` using **FNV-1a** hashing (`ht_hash`), dynamically rehashed inside `Graph` when load factor reaches $0.75$.
- **Usage**: Replaces linear scans in `graph_find_vertex()` and powers `graph_find_vertex_with_stats()` to report exact bucket indices, collision counts, max chain length, and lookup probe steps to the DSA Inspector.
- **Complexity**: $O(1)$ average lookup/insert/delete, $O(n)$ worst case if all keys collide into one bucket.

### 4.3 BFS with FIFO Queue (`src/bfs.h`, `src/bfs.c`)
- **Structure**: Array-backed FIFO queue (`q_head`, `q_tail`) + `levels[]` + `from[]`.
- **Usage**: Drives every Live Mode heartbeat reachability sweep from `monitor` in actual and observed topologies, capturing queue snapshots for inspection.
- **Complexity**: $O(V + E)$.

### 4.4 DFS with Explicit LIFO Stack (`src/dfs.h`, `src/dfs.c`)
- **Structure**: Explicit `StackFrame { int u; int from; int level; }` LIFO stack.
- **Usage**: Whenever faults split islands away from the monitor (`cutoffBranches` in `cmd_live_tick`), DFS traverses each disconnected branch from its root to enumerate all isolated downstream nodes and expose stack snapshots.
- **Complexity**: $O(V + E)$.

### 4.5 Disjoint Set Union / Union-Find (`src/unionfind.h`, `src/unionfind.c`)
- **Structure**: `parent[]` and `rank[]` arrays with **Path Compression** (`uf_find`) and **Union by Rank** (`uf_union`).
- **Usage**: Groups disconnected islands in both actual and observed network states and counts connected components.
- **Complexity**: $O((V + E) \cdot \alpha(V))$.

### 4.6 Dijkstra with Binary Min-Heap (`src/dijkstra.h`, `src/dijkstra.c`)
- **Structure**: Array-backed `MinHeap` (`HeapNode { int u; int dist; }`) with bubble-up (`heap_push`) and sift-down (`heap_pop`), lazy deletion (`settled[]`), and `parent[]` path reconstruction.
- **Usage**: Computes initial routes and reroutes traffic around cut/congested paths after convergence using dynamic cost = `base_latency + jitter + congestion_penalty`.
- **Complexity**: $O((V + E) \log V)$.

### 4.7 Tarjan's Bridges & Articulation Points (`src/faults.h`, `src/faults.c`)
- **Structure**: Single-pass DFS tracking discovery timestamps (`tin[]`) and lowest ancestor reachable (`low[]`).
- **Conditions**: Bridge iff $low[v] > tin[u]$; Cut vertex iff $(p \neq -1 \land low[v] \ge tin[u])$ or $(p = -1 \land children > 1)$.
- **Usage**: Generates pre-fault weak-point warnings and verifies whether an added backup link eliminates a single point of failure.
- **Complexity**: $O(V + E)$.

### 4.8 Binary Max-Heap for Alert Prioritization (`src/maxheap.h`, `src/maxheap.c`)
- **Structure**: Array-backed binary max-heap storing `AlertItem` structs.
- **Comparator Order (`maxheap_compare`)**:
  1. Higher **Severity** (`CRITICAL=4 > HIGH=3 > MEDIUM=2 > LOW=1`)
  2. Higher **Affected device count**
  3. Older **Timestamp** (`tick ASC`, then sequence `seq ASC`)
- **Usage**: Invoked via `--api rank-alerts`; ranks all active alerts and exports the raw internal heap array (`heapArray`) to the DSA Inspector.
- **Complexity**: $O(\log K)$ per push/pop for $K$ active alerts.

---

## 5. Live Mode ("Simulated network") Design & Metrics Formulas

### 5.1 Observed-Only Diagnosis Rules
The monitor never inspects `actual_faults`:
- **Link Cut / Flap**: Both endpoints `u` and `v` remain reachable (`UP`) and report port `(u, v)` down/flapping → **Probable root cause: `Link cut (u - v)` / `Flapping link (u - v)`**.
- **Device Crash**: Device `d` fails 3 heartbeats (`DOWN`) AND $\ge 2$ reachable neighbors independently report carrier loss toward `d` → **Probable root cause: `Device crash (d)`**.
- **Unknown**: Device `d` fails 3 heartbeats (`DOWN`) AND only **1** reachable neighbor `u` reports port down toward `d` (with no alternate path from `d` back to the monitor) → Evidence cannot distinguish link `(u, d)` cut from device `d` crash → Marked **`Unknown`**!
- **Unreachable**: Devices strictly behind a failed frontier node (`0` reachable neighbors) → Marked **`Unreachable`** (downstream victims, not root cause).

### 5.2 Metrics Calculation Formulas
- **Uptime (%)**: $\frac{\text{healthy\_device\_ticks}}{\text{total\_device\_ticks}} \times 100$ (across all non-monitor devices per simulated second).
- **Packet Loss (%)**: $\frac{\text{dropped\_packets}}{\text{sent\_packets}} \times 100$ (counts both heartbeat probes and active flow packets).
- **Average Latency (ms)**: $\frac{\sum \text{delivered\_traffic\_route\_cost}}{\text{delivered\_traffic\_packets}}$ across successfully delivered routed traffic packets.
- **Detection Time (s)**: $\text{tick}_{\text{declared\_down}} - \text{tick}_{\text{fault\_started}}$ (typically 3 seconds due to the 3-miss threshold).
- **Recovery Time (s)**: $\text{tick}_{\text{declared\_up}} - \text{tick}_{\text{repaired}}$ (typically 2 seconds due to the 2-success recovery threshold).

---

## 6. Real-Life Applications & Practical Value

1. **ISP & Campus Backbone Operations**: Models OSPF-style shortest-path routing (`Dijkstra`), physical fiber cut detection, and single-point-of-failure elimination (`Tarjan`) before outages isolate buildings or customers.
2. **NOC Alert Triage**: Prioritizing flooded telemetry alarms by severity, blast radius (`affected_count`), and incident age (`Max-Heap`) mirrors production network operations center consoles (e.g., Nagios/Zabbix/Prometheus alert triage).
3. **Failure Ambiguity in Real Monitoring**: Accurately demonstrates why real SNMP/ICMP monitors cannot tell whether an access-layer switch crashed or its single uplink cable was cut without redundant paths (`Unknown`).
4. **Cloud & Microservice Resilience**: Pre-deployment chaos testing, blast-radius sizing (`Union-Find` + `DFS`), and before/after backup verification.

---

## 7. DSA-to-Real-World Mapping Matrix

| DSA Concept Implemented | Module | Complexity | Live Mode & Real-World Role |
|---|---|---|---|
| **Adjacency List Graph** | `src/graph.c` | $O(V + E)$ space | Live topology & sparse physical link map |
| **Separate-Chaining Hash Table** | `src/hashtable.c` | $O(1)$ avg lookup | Device name → ID resolution & telemetry lookup |
| **BFS + FIFO Queue** | `src/bfs.c` | $O(V + E)$ | Heartbeat reachability sweep from monitoring station |
| **DFS + LIFO Stack** | `src/dfs.c` | $O(V + E)$ | Tracing cut-off downstream branches during outages |
| **Union-Find (Path Compression + Rank)** | `src/unionfind.c` | $O(\alpha(V))$ per op | Grouping isolated network islands on partition |
| **Dijkstra + Binary Min-Heap** | `src/dijkstra.c` | $O((V + E)\log V)$ | Lowest-latency primary routing & backup convergence |
| **Tarjan's Bridges & Cut Vertices** | `src/faults.c` | $O(V + E)$ | Pre-fault SPOF warnings & backup redundancy checks |
| **Binary Max-Heap** | `src/maxheap.c` | $O(\log K)$ per op | Ranking alerts by severity → affected count → oldest |

---

## 8. Verification, Testing & Limitations

### 8.1 Test Coverage
- **C Core Unit Tests (`tests/test_c_core.c`)**: **94 / 94 assertions passing**, including hash table forced-collision tests, empty table/heap/graph edge cases, max-heap severity/affected/age tie-breaking, BFS/DFS/Dijkstra/Union-Find/Tarjan/simulation tests, compiled under `gcc -std=c11 -Wall -Wextra` with **0 warnings**.
- **Python Integration & Live Mode Tests (`tests/test_api.py`)**: **15 / 15 tests passing**, covering all original REST endpoints, input validation, path traversal checks, heartbeat 3-miss / 2-recovery thresholds, concurrent multi-faults, seeded determinism, observed-only `Unknown` vs. `Unreachable` diagnosis, saved-topology immutability, and the Campus Demo before/after backup survival scenario.
- **CLI Menu Compatibility**: Verified `./analyzer.exe data/campus_network.txt` interactive menu (`summary` + `faults` + `exit`) runs cleanly.

### 8.2 Explicit Limitations
- **Simulated Network Only (No Real Hardware Testing)**: All heartbeats, packet drops, link latencies, jitter, congestion, and carrier traps are generated in a discrete-time software simulation (`live_sim.py` + `analyzer.exe`). No real routers, switches, ICMP sockets, or SNMP agents are queried.
- **Local `server.py` Execution for Live Mode**: Because Live Mode requires continuous server-side simulation state and subprocess execution of the compiled C binary, it runs exclusively on local `server.py` (Vercel serverless deployments in `api/index.py` do not execute Live Mode).
- **Subprocess Per-Tick IPC**: Each simulation tick invokes `analyzer` over temporary `.txt` files for strict memory isolation and clean CLI/API parity; while fast at campus/medium scales (~10–200 nodes), ultra-large graphs (thousands of nodes at sub-second intervals) would benefit from a persistent IPC socket in a production system.
