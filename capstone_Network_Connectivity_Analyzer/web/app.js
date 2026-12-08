/**
 * Network Connectivity Analyzer - The 2D Transit Map Frontend Application
 * Fully offline, vanilla JavaScript, native HTML5 2D Canvas engine.
 * Strict textContent-only rendering for user-supplied data (XSS Free).
 */

(function () {
  'use strict';

  // --- Transit Component Color Palettes (Accessible 3:1 Contrast) ---
  const COMPONENT_PALETTES = {
    light: ['#1F5FBF', '#D6342C', '#1E9A5A', '#C47B00', '#7A4FB5', '#0A828B'],
    dark: ['#3D7FE0', '#E24A42', '#2CB36F', '#EBB036', '#9A6ED9', '#1CB5C2']
  };

  // --- State ---
  const state = {
    devices: [],      // [{ id, name, degree, x, y, vx, vy, pinned }]
    links: [],        // [{ a, b, cost }]
    components: 1,
    isolated: [],
    componentList: [],
    componentColorMap: {}, // device name -> color hex

    activeTask: 'build',  // 'build' | 'explore' | 'route' | 'faults' | 'simulation'
    drawerOpen: true,
    selectedElement: null, // { type: 'node' | 'edge', data: ... }
    theme: 'light',

    // Viewport transform (Pan & Zoom)
    zoom: 1,
    panX: 0,
    panY: 0,
    isPanning: false,
    startPanX: 0,
    startPanY: 0,

    // Drag-to-link
    dragLinkSource: null,
    dragLinkTargetPos: null,

    // Node dragging
    draggedNode: null,
    dragMoved: false,

    // Simulation & Physics (Force-directed layout)
    simulationRunning: false,
    alpha: 1.0,

    // Traversal Animation (BFS / DFS)
    traversalTimer: null,
    traversalSteps: [],
    traversalStepIndex: -1,
    traversalType: 'bfs',
    traversalActive: false,
    traversalSpeed: 600,
    currentVisitedNode: null,
    inQueueNodes: [],     // [name, ...]
    queuePositions: {},   // name -> position int

    // Shortest Path (Dijkstra)
    dijkstraTimer: null,
    dijkstraSteps: [],
    dijkstraStepIndex: -1,
    dijkstraActive: false,
    shortestPathResult: null,
    pathCumulativeCosts: {}, // name -> cost int

    // Weak points & simulation states
    bridges: [],          // [{ a, b }]
    articulationPoints: [], // [name, ...]
    simulatedFailure: null, // { type: 'link'|'device', target: ... }

    // Live Mode ("Simulated network")
    liveAvailable: true,
    liveState: null,
    liveViewMode: 'observed', // 'observed' | 'actual'
    livePollTimer: null,
    livePacketAnimId: null,
    livePacketPhase: 0,
    liveGroups: [],           // [{ label, x, y, w, h }]
    liveEdgeGeometry: new Map(), // "a:b" -> { cpX, cpY, costX, costY, tickX, tickY, nx, ny, isCurved }
    liveHovered: null,        // { type: 'node'|'edge', data, sx, sy }
    dsaInspectorPaused: false,
    dsaSelectedSeq: null,
  };

  // --- DOM Elements ---
  const el = {
    // Top Bar & Branding
    statDevices: document.getElementById('stat-devices'),
    statLinks: document.getElementById('stat-links'),
    statComponents: document.getElementById('stat-components'),
    networkSummary: document.getElementById('network-summary'),
    btnOpenReport: document.getElementById('btn-open-report'),
    btnThemeToggle: document.getElementById('btn-theme-toggle'),
    themeIcon: document.getElementById('theme-icon'),

    // Task Rail & Drawer
    taskRail: document.querySelector('.task-rail'),
    railItems: document.querySelectorAll('.rail-item'),
    taskDrawer: document.getElementById('task-drawer'),
    drawerTitle: document.getElementById('drawer-title'),
    drawerContent: document.getElementById('drawer-content'),
    btnCloseDrawer: document.getElementById('btn-close-drawer'),
    taskPanels: document.querySelectorAll('.task-panel'),

    // Build Task Panel
    newDeviceName: document.getElementById('new-device-name'),
    btnAddDevice: document.getElementById('btn-add-device'),
    linkNodeA: document.getElementById('link-node-a'),
    linkNodeB: document.getElementById('link-node-b'),
    linkCost: document.getElementById('link-cost'),
    btnAddLink: document.getElementById('btn-add-link'),
    removeDeviceSelect: document.getElementById('remove-device-select'),
    btnRemoveDevice: document.getElementById('btn-remove-device'),
    removeLinkSelect: document.getElementById('remove-link-select'),
    btnRemoveLink: document.getElementById('btn-remove-link'),
    sampleSelect: document.getElementById('sample-select'),
    btnLoadSample: document.getElementById('btn-load-sample'),
    btnOpenImport: document.getElementById('btn-open-import'),
    btnExport: document.getElementById('btn-export'),
    btnClearNetwork: document.getElementById('btn-clear-network'),

    // Explore Task Panel
    traversalStart: document.getElementById('traversal-start'),
    btnTraversalPlay: document.getElementById('btn-traversal-play'),
    btnTraversalPause: document.getElementById('btn-traversal-pause'),
    btnTraversalStep: document.getElementById('btn-traversal-step'),
    btnTraversalReset: document.getElementById('btn-traversal-reset'),
    traversalSpeed: document.getElementById('traversal-speed'),
    speedLabel: document.getElementById('speed-label'),
    connectX: document.getElementById('connect-x'),
    connectY: document.getElementById('connect-y'),
    btnCheckConnect: document.getElementById('btn-check-connect'),
    btnColorComponents: document.getElementById('btn-color-components'),
    connectivityResultsBox: document.getElementById('connectivity-results-box'),

    // Route Task Panel
    pathSrc: document.getElementById('path-src'),
    pathDst: document.getElementById('path-dst'),
    btnFindPath: document.getElementById('btn-find-path'),
    btnAnimatePath: document.getElementById('btn-animate-path'),

    // Weak Points Task Panel
    btnFindFaults: document.getElementById('btn-find-faults'),

    // What if (Simulation) Task Panel
    simTargetType: document.getElementById('sim-target-type'),
    simLinkGroup: document.getElementById('sim-link-group'),
    simDeviceGroup: document.getElementById('sim-device-group'),
    simLinkSelect: document.getElementById('sim-link-select'),
    simDeviceSelect: document.getElementById('sim-device-select'),
    btnSimulateFailure: document.getElementById('btn-simulate-failure'),
    btnRestoreNetwork: document.getElementById('btn-restore-network'),

    // Canvas & Toolbar
    canvasArea: document.getElementById('canvas-area'),
    canvas: document.getElementById('graph-canvas'),
    ctx: document.getElementById('graph-canvas').getContext('2d'),
    emptyState: document.getElementById('empty-state'),
    btnEmptyLoadSample: document.getElementById('btn-empty-load-sample'),
    loadingOverlay: document.getElementById('loading-overlay'),
    btnZoomIn: document.getElementById('btn-zoom-in'),
    btnZoomOut: document.getElementById('btn-zoom-out'),
    btnFitScreen: document.getElementById('btn-fit-screen'),
    btnRelayout: document.getElementById('btn-relayout'),
    btnResetView: document.getElementById('btn-reset-view'),

    // Floating Inspector
    floatingInspector: document.getElementById('floating-inspector'),
    inspectType: document.getElementById('inspect-type'),
    inspectDetails: document.getElementById('inspect-details'),
    btnCloseInspector: document.getElementById('btn-close-inspector'),
    btnInspectorRemove: document.getElementById('btn-inspector-remove'),

    // Transit Legend
    transitLegend: document.getElementById('transit-legend'),
    btnLegendToggle: document.getElementById('btn-legend-toggle'),

    // Bottom Dock
    bottomDock: document.getElementById('bottom-dock'),
    btnDockToggle: document.getElementById('btn-dock-toggle'),
    tabResults: document.getElementById('tab-results'),
    tabLogs: document.getElementById('tab-logs'),
    contentResults: document.getElementById('content-results'),
    contentLogs: document.getElementById('content-logs'),
    algoIndicatorDot: document.getElementById('algo-indicator-dot'),
    algoStatusText: document.getElementById('algo-status-text'),
    structureTypeLabel: document.getElementById('structure-type-label'),
    structureMetaText: document.getElementById('structure-meta-text'),
    structureItemsContainer: document.getElementById('structure-items-container'),
    cardAlgoResults: document.getElementById('card-algo-results'),
    algoTitle: document.getElementById('algo-title'),
    algoStatusBadge: document.getElementById('algo-status-badge'),
    algoDetailsBody: document.getElementById('algo-details-body'),
    logStream: document.getElementById('log-stream'),
    btnClearLogs: document.getElementById('btn-clear-logs'),

    // Modals & Notifications
    modalReport: document.getElementById('modal-report'),
    reportContent: document.getElementById('report-modal-content'),
    btnCloseReport: document.getElementById('btn-close-report'),
    btnCopyReport: document.getElementById('btn-copy-report'),
    btnDownloadReport: document.getElementById('btn-download-report'),
    modalImport: document.getElementById('modal-import'),
    importTextarea: document.getElementById('import-textarea'),
    btnCloseImport: document.getElementById('btn-close-import'),
    btnCancelImport: document.getElementById('btn-cancel-import'),
    btnSubmitImport: document.getElementById('btn-submit-import'),
    toastContainer: document.getElementById('toast-container'),

    // Live Mode ("Simulated network") & Bottom Dock Tabs
    tabLiveMonitor: document.getElementById('tab-live-monitor'),
    tabDsaInspector: document.getElementById('tab-dsa-inspector'),
    contentLiveMonitor: document.getElementById('content-live-monitor'),
    contentDsaInspector: document.getElementById('content-dsa-inspector'),

    liveTickReadout: document.getElementById('live-tick-readout'),
    liveLocalNotice: document.getElementById('live-local-notice'),
    btnLiveCampusDemo: document.getElementById('btn-live-campus-demo'),
    btnLiveLoadCampus: document.getElementById('btn-live-load-campus'),
    btnLiveUseBuild: document.getElementById('btn-live-use-build'),
    btnLiveResetLayout: document.getElementById('btn-live-reset-layout'),
    liveHoverTooltip: document.getElementById('live-hover-tooltip'),
    legendBodyStatic: document.getElementById('legend-body'),
    legendBodyLive: document.getElementById('legend-body-live'),
    btnLiveStart: document.getElementById('btn-live-start'),
    btnLivePause: document.getElementById('btn-live-pause'),
    btnLiveStep: document.getElementById('btn-live-step'),
    btnLiveReset: document.getElementById('btn-live-reset'),
    liveSeed: document.getElementById('live-seed'),
    liveSpeed: document.getElementById('live-speed'),
    liveSpeedLabel: document.getElementById('live-speed-label'),
    liveRandomFaults: document.getElementById('live-random-faults'),
    liveFlowSrc: document.getElementById('live-flow-src'),
    liveFlowDst: document.getElementById('live-flow-dst'),
    liveFaultType: document.getElementById('live-fault-type'),
    liveFaultLinkWrap: document.getElementById('live-fault-link-wrap'),
    liveFaultDeviceWrap: document.getElementById('live-fault-device-wrap'),
    liveFaultLink: document.getElementById('live-fault-link'),
    liveFaultDevice: document.getElementById('live-fault-device'),
    btnLiveInjectFault: document.getElementById('btn-live-inject-fault'),
    btnLiveRepairAll: document.getElementById('btn-live-repair-all'),
    liveBackupA: document.getElementById('live-backup-a'),
    liveBackupB: document.getElementById('live-backup-b'),
    liveBackupLat: document.getElementById('live-backup-lat'),
    btnLiveAddBackup: document.getElementById('btn-live-add-backup'),
    btnLiveReplay: document.getElementById('btn-live-replay'),
    liveComparisonBox: document.getElementById('live-comparison-box'),
    liveWeakWarnings: document.getElementById('live-weak-warnings'),

    metricUptime: document.getElementById('metric-uptime'),
    metricLoss: document.getElementById('metric-loss'),
    metricLatency: document.getElementById('metric-latency'),
    metricDetect: document.getElementById('metric-detect'),
    metricRecover: document.getElementById('metric-recover'),
    liveRouteSummary: document.getElementById('live-route-summary'),
    liveAlertCount: document.getElementById('live-alert-count'),
    liveAlertsList: document.getElementById('live-alerts-list'),

    dsaEventList: document.getElementById('dsa-event-list'),
    dsaDetailAlgo: document.getElementById('dsa-detail-algo'),
    dsaDetailComplexity: document.getElementById('dsa-detail-complexity'),
    dsaDetailWhy: document.getElementById('dsa-detail-why'),
    dsaDetailState: document.getElementById('dsa-detail-state'),
    btnDsaPause: document.getElementById('btn-dsa-pause'),
    btnDsaPrev: document.getElementById('btn-dsa-prev'),
    btnDsaNext: document.getElementById('btn-dsa-next'),
  };

  // --- Safe DOM Creation (Strict XSS Free) ---
  function safeElem(tag, props = {}, children = []) {
    const el = document.createElement(tag);
    for (const [key, val] of Object.entries(props)) {
      if (key === 'text') {
        el.textContent = val;
      } else if (key === 'className') {
        el.className = val;
      } else if (key.startsWith('on') && typeof val === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), val);
      } else {
        el.setAttribute(key, val);
      }
    }
    for (const child of children) {
      if (typeof child === 'string' || typeof child === 'number') {
        el.appendChild(document.createTextNode(String(child)));
      } else if (child instanceof Node) {
        el.appendChild(child);
      }
    }
    return el;
  }

  // --- Toast Notifications (Single Line Actionable) ---
  function showToast(message, type = 'info') {
    const toast = safeElem('div', { className: `toast ${type === 'error' ? 'toast-error' : ''}` }, [
      safeElem('span', { text: message })
    ]);
    el.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'all 0.25s ease';
      setTimeout(() => toast.remove(), 250);
    }, 3800);
  }

  function logEvent(text, level = 'info') {
    const now = new Date();
    const timeStr = now.toTimeString().split(' ')[0];
    const entry = safeElem('div', { className: `log-entry ${level}` }, [
      safeElem('span', { className: 'log-time', text: `[${timeStr}]` }),
      safeElem('span', { text: text })
    ]);
    el.logStream.appendChild(entry);
    el.logStream.scrollTop = el.logStream.scrollHeight;
  }

  function setLoading(loading) {
    if (loading) {
      el.loadingOverlay.classList.remove('hidden');
    } else {
      el.loadingOverlay.classList.add('hidden');
    }
  }

  // --- API Client ---
  async function apiFetch(endpoint, options = {}) {
    setLoading(true);
    try {
      const resp = await fetch(endpoint, options);
      const contentType = resp.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await resp.json();
        if (!resp.ok || data.ok === false) {
          const errMsg = data.error || `HTTP ${resp.status}: Request failed`;
          showToast(errMsg, 'error');
          logEvent(`Error [${endpoint}]: ${errMsg}`, 'error');
          throw new Error(errMsg);
        }
        return data;
      } else {
        const text = await resp.text();
        if (!resp.ok) {
          showToast(`Error: ${text}`, 'error');
          throw new Error(text);
        }
        return text;
      }
    } catch (err) {
      throw err;
    } finally {
      setLoading(false);
    }
  }

  // --- Color Palette Resolution ---
  function getComponentColor(componentIndex) {
    const palette = COMPONENT_PALETTES[state.theme] || COMPONENT_PALETTES.light;
    return palette[componentIndex % palette.length];
  }

  // --- Load Topology ---
  async function loadNetwork() {
    try {
      const data = await apiFetch('/api/network');
      state.components = data.components || 1;
      state.isolated = data.isolated || [];
      state.componentList = data.componentList || [];

      // Build component coloring map (default mode is Color By Component)
      state.componentColorMap = {};
      state.componentList.forEach((group, idx) => {
        const color = getComponentColor(idx);
        group.forEach(name => {
          state.componentColorMap[name] = color;
        });
      });

      // Preserve existing station positions where possible (finite only)
      const oldPosMap = new Map();
      state.devices.forEach(d => {
        if (Number.isFinite(d.x) && Number.isFinite(d.y)) {
          oldPosMap.set(d.name, { x: d.x, y: d.y, pinned: d.pinned });
        }
      });

      const rect = el.canvasArea.getBoundingClientRect();
      const width = rect.width || 800;
      const height = rect.height || 600;

      state.devices = (data.devices || []).map((d, i) => {
        const prev = oldPosMap.get(d.name);
        const angle = (i / Math.max(1, data.devices.length)) * 2 * Math.PI;
        const radius = Math.min(width, height) * 0.32;
        const initX = prev ? prev.x : width / 2 + radius * Math.cos(angle) + (Math.random() - 0.5) * 20;
        const initY = prev ? prev.y : height / 2 + radius * Math.sin(angle) + (Math.random() - 0.5) * 20;
        return {
          id: d.id,
          name: d.name,
          degree: d.degree,
          x: Number.isFinite(initX) ? initX : width / 2,
          y: Number.isFinite(initY) ? initY : height / 2,
          vx: 0,
          vy: 0,
          pinned: prev ? prev.pinned : false,
        };
      });

      state.links = (data.links || []).map(l => ({
        a: l.a,
        b: l.b,
        cost: l.cost,
      }));

      updateStats();
      populateDropdowns();
      resizeCanvas();

      if (state.devices.length > 0) {
        el.emptyState.style.display = 'none';
        startSimulation();
      } else {
        el.emptyState.style.display = 'block';
        render();
      }

      logEvent(`Loaded network: ${state.devices.length} stations, ${state.links.length} lines, ${state.components} network(s).`);
    } catch (err) {
      logEvent(`Failed to load network: ${err.message}`, 'error');
    }
  }

  function updateStats() {
    el.statDevices.textContent = String(state.devices.length);
    el.statLinks.textContent = String(state.links.length);
    el.statComponents.textContent = String(state.components);
  }

  function populateDropdowns() {
    const devNames = state.devices.map(d => d.name);

    function fillSelect(sel, items, defaultVal = '') {
      if (!sel) return;
      sel.innerHTML = '';
      if (items.length === 0) {
        sel.appendChild(safeElem('option', { value: '', text: 'No options available' }));
        return;
      }
      items.forEach(item => {
        const val = typeof item === 'object' ? item.value : item;
        const txt = typeof item === 'object' ? item.text : item;
        const opt = safeElem('option', { value: val, text: txt });
        if (val === defaultVal) opt.selected = true;
        sel.appendChild(opt);
      });
    }

    fillSelect(el.linkNodeA, devNames);
    fillSelect(el.linkNodeB, devNames);
    if (devNames.length > 1 && el.linkNodeB.options.length > 1) {
      el.linkNodeB.selectedIndex = 1;
    }

    fillSelect(el.removeDeviceSelect, devNames);
    fillSelect(el.traversalStart, devNames);
    fillSelect(el.connectX, devNames);
    fillSelect(el.connectY, devNames);
    if (devNames.length > 1 && el.connectY.options.length > 1) {
      el.connectY.selectedIndex = 1;
    }

    fillSelect(el.pathSrc, devNames);
    fillSelect(el.pathDst, devNames);
    if (devNames.length > 1 && el.pathDst.options.length > 1) {
      el.pathDst.selectedIndex = 1;
    }

    fillSelect(el.simDeviceSelect, devNames);

    // Format links as natural language: "A to B, cost 2"
    const linkItems = state.links.map(l => ({
      value: `${l.a}:${l.b}`,
      text: `${l.a} to ${l.b}, cost ${l.cost}`
    }));
    fillSelect(el.removeLinkSelect, linkItems);
    fillSelect(el.simLinkSelect, linkItems);
  }

  function resetHighlights() {
    clearTimeout(state.traversalTimer);
    clearTimeout(state.dijkstraTimer);
    state.traversalActive = false;
    state.dijkstraActive = false;
    state.simulatedFailure = null;
    state.shortestPathResult = null;
    state.currentVisitedNode = null;
    state.inQueueNodes = [];
    state.queuePositions = {};
    state.pathCumulativeCosts = {};

    el.structureItemsContainer.innerHTML = '';
    el.structureItemsContainer.appendChild(safeElem('span', {
      className: 'empty-ticket-hint',
      text: 'Idle. Run a traversal to view live queue or stack items.'
    }));
    el.structureMetaText.textContent = 'Idle';
    el.algoIndicatorDot.style.backgroundColor = 'var(--accent-success)';
    el.algoStatusText.textContent = 'Ready';

    render();
  }

  // --- Physics & Force-Directed Layout (Hand-Written) ---
  function startSimulation() {
    if (state.activeTask === 'live') return;
    state.alpha = 1.0;
    if (state.simulationRunning) return;
    state.simulationRunning = true;
    requestAnimationFrame(simulationTick);
  }

  function simulationTick() {
    if (state.activeTask === 'live' || !state.simulationRunning || state.alpha < 0.008) {
      state.simulationRunning = false;
      render();
      return;
    }

    const n = state.devices.length;
    if (n === 0) {
      state.simulationRunning = false;
      render();
      return;
    }

    const rect = el.canvasArea.getBoundingClientRect();
    const width = rect.width || 800;
    const height = rect.height || 600;
    const centerX = width / 2;
    const centerY = height / 2;

    const kRepel = n > 50 ? 1200 : (n <= 6 ? 4000 : 2800);
    const kSpring = 0.045;
    const linkLength = n > 50 ? 60 : (n <= 6 ? 140 : 110);
    const centerGravity = 0.02;

    // 1. Node Repulsion (Soft-core clamping prevents force explosion)
    for (let i = 0; i < n; i++) {
      const u = state.devices[i];
      for (let j = i + 1; j < n; j++) {
        const v = state.devices[j];
        let dx = v.x - u.x;
        let dy = v.y - u.y;
        let dist = Math.hypot(dx, dy);
        if (dist < 1) {
          dx = (Math.random() - 0.5) * 4 || 1;
          dy = (Math.random() - 0.5) * 4;
          dist = Math.hypot(dx, dy);
        }
        const effectiveDist = Math.max(30, dist);
        const force = Math.min(30, (kRepel / (effectiveDist * effectiveDist)) * state.alpha);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;

        if (!u.pinned) { u.vx -= fx; u.vy -= fy; }
        if (!v.pinned) { v.vx += fx; v.vy += fy; }
      }
    }

    // 2. Edge Spring Attraction (Corrected hooke attraction pulling nodes together)
    const nodeMap = new Map();
    state.devices.forEach(d => nodeMap.set(d.name, d));

    for (const l of state.links) {
      const u = nodeMap.get(l.a);
      const v = nodeMap.get(l.b);
      if (!u || !v) continue;

      const dx = v.x - u.x;
      const dy = v.y - u.y;
      const dist = Math.hypot(dx, dy) || 1;
      const force = Math.max(-20, Math.min(20, (dist - linkLength) * kSpring * state.alpha));
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;

      // Stretched edge pulls u towards v (+fx) and v towards u (-fx)
      if (!u.pinned) { u.vx += fx; u.vy += fy; }
      if (!v.pinned) { v.vx -= fx; v.vy -= fy; }
    }

    // 3. Centering force, velocity clamping & coordinate verification
    const damping = 0.85;
    const maxSpeed = 12;
    let maxSpeedObserved = 0;

    for (let i = 0; i < n; i++) {
      const d = state.devices[i];
      if (!d.pinned) {
        d.vx += (centerX - d.x) * centerGravity * state.alpha;
        d.vy += (centerY - d.y) * centerGravity * state.alpha;
        d.vx *= damping;
        d.vy *= damping;

        const speed = Math.hypot(d.vx, d.vy);
        if (speed > maxSpeed) {
          d.vx = (d.vx / speed) * maxSpeed;
          d.vy = (d.vy / speed) * maxSpeed;
        }

        d.x += d.vx;
        d.y += d.vy;
        maxSpeedObserved = Math.max(maxSpeedObserved, speed);
      }

      if (!Number.isFinite(d.x) || !Number.isFinite(d.y)) {
        d.x = centerX + (Math.random() - 0.5) * 80;
        d.y = centerY + (Math.random() - 0.5) * 80;
        d.vx = 0;
        d.vy = 0;
      }
    }

    state.alpha *= 0.94; // Smooth, rapid decay
    render();

    // Settle early when system energy is low
    if (maxSpeedObserved < 0.25 || state.alpha < 0.008) {
      state.simulationRunning = false;
      autoFitGraph();
      return;
    }

    requestAnimationFrame(simulationTick);
  }

  // --- HTML5 2D Canvas Engine ---
  function resizeCanvas() {
    const rect = el.canvasArea.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    el.canvas.width = Math.round(rect.width * dpr);
    el.canvas.height = Math.round(rect.height * dpr);
    if (state.activeTask === 'live' && state.liveState && state.devices.length > 0) {
      autoFitGraph();
      return;
    }
    render();
  }
  window.addEventListener('resize', resizeCanvas);

  function worldToScreen(wx, wy) {
    return {
      x: state.panX + wx * state.zoom,
      y: state.panY + wy * state.zoom
    };
  }

  function screenToWorld(sx, sy) {
    return {
      x: (sx - state.panX) / state.zoom,
      y: (sy - state.panY) / state.zoom
    };
  }

  function render() {
    const ctx = el.ctx;
    const canvas = el.canvas;
    const rect = el.canvasArea.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;

    if (canvas.width === 0 || canvas.height === 0 || rect.width === 0 || rect.height === 0) return;

    // Sanitize zoom and pan to prevent degenerate canvas matrices
    if (!Number.isFinite(state.zoom) || state.zoom <= 0) state.zoom = 1.0;
    if (!Number.isFinite(state.panX)) state.panX = 0;
    if (!Number.isFinite(state.panY)) state.panY = 0;

    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.scale(dpr, dpr);

      const isDark = state.theme === 'dark';
      const bgSheet = isDark ? '#16191E' : '#F1F2EE';
      const inkColor = isDark ? '#ECEFF4' : '#14181F';
      const inkMuted = isDark ? '#959CA8' : '#5F6774';
      const ruleHairline = isDark ? '#2D333D' : '#C8CBC4';
      const ruleHalo = isDark ? '#16191E' : '#F1F2EE';
      const gridDotColor = isDark ? '#252A32' : '#CBD0C5';
      const accentDanger = isDark ? '#E24A42' : '#D6342C';
      const accentFocus = isDark ? '#5A99E6' : '#1F5FBF';

      // 1. Draw Drafting Sheet Background
      ctx.fillStyle = bgSheet;
      ctx.fillRect(0, 0, rect.width, rect.height);

      // 2. Draw Subtle Dot Grid
      const gridSize = 24 * state.zoom;
      const offsetX = (state.panX % gridSize + gridSize) % gridSize;
      const offsetY = (state.panY % gridSize + gridSize) % gridSize;

      ctx.fillStyle = gridDotColor;
      for (let x = offsetX; x < rect.width; x += gridSize) {
        for (let y = offsetY; y < rect.height; y += gridSize) {
          ctx.beginPath();
          ctx.arc(x, y, 1, 0, 2 * Math.PI);
          ctx.fill();
        }
      }

      // 3. Apply World Transform (Pan & Zoom)
      ctx.save();
      ctx.translate(state.panX, state.panY);
      ctx.scale(state.zoom, state.zoom);

      const nodeMap = new Map();
      state.devices.forEach(d => nodeMap.set(d.name, d));

      const isLive = state.activeTask === 'live' && state.liveState;
      if (isLive) {
        renderLiveCanvas(ctx, {
          isDark, bgSheet, inkColor, inkMuted, ruleHairline, ruleHalo,
          accentDanger, accentFocus
        }, nodeMap);
      } else {
        const isRouteActive = state.shortestPathResult && state.shortestPathResult.reachable;
        const routeEdgeSet = new Set();
        if (isRouteActive) {
          (state.shortestPathResult.edges || []).forEach(e => {
            routeEdgeSet.add(`${e.a}:${e.b}`);
            routeEdgeSet.add(`${e.b}:${e.a}`);
          });
        }

        // --- Draw Lines (Edges) ---
        state.links.forEach(l => {
          const u = nodeMap.get(l.a);
          const v = nodeMap.get(l.b);
          if (!u || !v || !Number.isFinite(u.x) || !Number.isFinite(u.y) || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return;

          const isRoute = routeEdgeSet.has(`${l.a}:${l.b}`);
          const isFailed = state.simulatedFailure && state.simulatedFailure.type === 'link' &&
            ((state.simulatedFailure.a === l.a && state.simulatedFailure.b === l.b) ||
             (state.simulatedFailure.a === l.b && state.simulatedFailure.b === l.a));
          const isBridge = state.bridges.some(b => (b.a === l.a && b.b === l.b) || (b.a === l.b && b.b === l.a));

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(u.x, u.y);
          ctx.lineTo(v.x, v.y);
          ctx.lineCap = 'round';

          if (isFailed) {
            ctx.strokeStyle = accentDanger;
            ctx.lineWidth = 6;
            ctx.setLineDash([6, 6]);
            ctx.globalAlpha = 0.35;
          } else if (isRoute) {
            ctx.strokeStyle = inkColor;
            ctx.lineWidth = 8;
            ctx.globalAlpha = 1.0;
          } else if (isRouteActive) {
            // Dim non-participating lines
            ctx.strokeStyle = state.componentColorMap[l.a] || getComponentColor(0);
            ctx.lineWidth = 6;
            ctx.globalAlpha = 0.22;
          } else if (isBridge) {
            ctx.strokeStyle = accentDanger;
            ctx.lineWidth = 7;
            ctx.globalAlpha = 1.0;
          } else {
            ctx.strokeStyle = state.componentColorMap[l.a] || getComponentColor(0);
            ctx.lineWidth = 6;
            ctx.globalAlpha = 1.0;
          }
          ctx.stroke();
          ctx.restore();

          // Draw Single Track Bridge Crossbar Tick
          const midX = (u.x + v.x) / 2;
          const midY = (u.y + v.y) / 2;
          const dx = v.x - u.x;
          const dy = v.y - u.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len;
          const ny = dx / len;

          if (isBridge && !isFailed) {
            ctx.save();
            ctx.beginPath();
            const tickLen = 13;
            ctx.moveTo(midX - nx * tickLen, midY - ny * tickLen);
            ctx.lineTo(midX + nx * tickLen, midY + ny * tickLen);
            ctx.strokeStyle = inkColor;
            ctx.lineWidth = 3.5;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.restore();
          }

          // Draw Tabular Cost Numeral with Paper Halo
          const costX = midX - nx * 11;
          const costY = midY - ny * 11;
          ctx.save();
          ctx.font = '600 12px Archivo, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';

          ctx.strokeStyle = ruleHalo;
          ctx.lineWidth = 4;
          ctx.strokeText(String(l.cost), costX, costY);

          ctx.fillStyle = inkColor;
          ctx.fillText(String(l.cost), costX, costY);
          ctx.restore();
        });

        // --- Draw Stations (Nodes) ---
        const routeNodeSet = new Set(isRouteActive ? (state.shortestPathResult.path || []) : []);

        state.devices.forEach(d => {
          if (!Number.isFinite(d.x) || !Number.isFinite(d.y)) return;
          const isSelected = state.selectedElement && state.selectedElement.type === 'node' && state.selectedElement.data.name === d.name;
          const isCritical = state.articulationPoints.includes(d.name);
          const isIsolated = d.degree === 0;
          const isVisited = (state.traversalActive && state.traversalSteps.slice(0, state.traversalStepIndex + 1).some(s => s.visit === d.name)) ||
                            routeNodeSet.has(d.name);
          const isCurrent = state.currentVisitedNode === d.name;
          const isFailed = state.simulatedFailure && state.simulatedFailure.type === 'device' && state.simulatedFailure.name === d.name;

          if (isCritical) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(d.x, d.y, 24, 0, 2 * Math.PI);
            ctx.strokeStyle = inkColor;
            ctx.lineWidth = 2.5;
            ctx.stroke();
            ctx.restore();
          }

          if (isCurrent) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(d.x, d.y, 22, 0, 2 * Math.PI);
            ctx.strokeStyle = accentFocus;
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.restore();
          }

          ctx.save();
          ctx.beginPath();
          ctx.arc(d.x, d.y, 16, 0, 2 * Math.PI);

          if (isFailed) {
            ctx.fillStyle = bgSheet;
            ctx.strokeStyle = accentDanger;
            ctx.lineWidth = 2.5;
            ctx.stroke();
          } else if (isVisited) {
            ctx.fillStyle = inkColor;
            ctx.strokeStyle = inkColor;
            ctx.lineWidth = 3;
            ctx.fill();
            ctx.stroke();
          } else if (isIsolated) {
            ctx.fillStyle = 'transparent';
            ctx.strokeStyle = inkMuted;
            ctx.lineWidth = 2;
            ctx.setLineDash([3, 3]);
            ctx.stroke();
          } else {
            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = isSelected ? accentFocus : inkColor;
            ctx.lineWidth = 3;
            ctx.fill();
            ctx.stroke();
          }
          ctx.restore();

          if (isFailed) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(d.x - 9, d.y - 9);
            ctx.lineTo(d.x + 9, d.y + 9);
            ctx.moveTo(d.x - 9, d.y + 9);
            ctx.lineTo(d.x + 9, d.y - 9);
            ctx.strokeStyle = accentDanger;
            ctx.lineWidth = 2.5;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.restore();
          }

          if (state.queuePositions[d.name] && !isVisited) {
            const badgeX = d.x + 13;
            const badgeY = d.y - 13;
            ctx.save();
            ctx.beginPath();
            ctx.arc(badgeX, badgeY, 7.5, 0, 2 * Math.PI);
            ctx.fillStyle = bgSheet;
            ctx.strokeStyle = inkColor;
            ctx.lineWidth = 1.5;
            ctx.fill();
            ctx.stroke();

            ctx.font = '700 10px Archivo, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = inkColor;
            ctx.fillText(String(state.queuePositions[d.name]), badgeX, badgeY);
            ctx.restore();
          }

          if (isRouteActive && state.pathCumulativeCosts[d.name] !== undefined) {
            const badgeW = 28;
            const badgeH = 15;
            const bx = d.x - badgeW / 2;
            const by = d.y + 18;

            ctx.save();
            ctx.fillStyle = inkColor;
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(bx, by, badgeW, badgeH, 3) : ctx.rect(bx, by, badgeW, badgeH);
            ctx.fill();

            ctx.font = '700 11px Archivo, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = isDark ? '#14181F' : '#FFFFFF';
            ctx.fillText(String(state.pathCumulativeCosts[d.name]), d.x, by + badgeH / 2);
            ctx.restore();
          }

          ctx.save();
          ctx.font = '500 14px Archivo, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';

          const labelX = d.x + 21;
          const labelY = d.y + 5;

          ctx.strokeStyle = ruleHalo;
          ctx.lineWidth = 4;
          ctx.strokeText(d.name, labelX, labelY);

          ctx.fillStyle = isIsolated ? inkMuted : inkColor;
          ctx.fillText(d.name, labelX, labelY);
          ctx.restore();
        });
      }

      // --- Drag-to-Link Preview Line ---
      if (state.dragLinkSource && state.dragLinkTargetPos) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(state.dragLinkSource.x, state.dragLinkSource.y);
        ctx.lineTo(state.dragLinkTargetPos.x, state.dragLinkTargetPos.y);
        ctx.strokeStyle = accentFocus;
        ctx.lineWidth = 3;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore(); // Restore world transform
    } finally {
      ctx.restore(); // Restore root transform
    }

    // Sync floating inspector anchor if active
    if (state.selectedElement) {
      updateInspectorPosition();
    }
  }

  // --- Auto-Fit Layout ---
  function autoFitGraph() {
    if (state.devices.length === 0) return;
    const isLive = state.activeTask === 'live';
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

    state.devices.forEach(d => {
      if (Number.isFinite(d.x) && Number.isFinite(d.y)) {
        const extraX = isLive ? 60 : 30;
        const extraBottom = isLive ? 55 : 25;
        if (d.x - extraX < minX) minX = d.x - extraX;
        if (d.x + extraX > maxX) maxX = d.x + extraX;
        if (d.y - 32 < minY) minY = d.y - 32;
        if (d.y + extraBottom > maxY) maxY = d.y + extraBottom;
      }
    });

    if (isLive && state.liveGroups && state.liveGroups.length > 0) {
      state.liveGroups.forEach(g => {
        if (g.x < minX) minX = g.x;
        if (g.x + g.w > maxX) maxX = g.x + g.w;
        if (g.y < minY) minY = g.y;
        if (g.y + g.h > maxY) maxY = g.y + g.h;
      });
    }

    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || minX > maxX) {
      state.panX = 0;
      state.panY = 0;
      state.zoom = 1.0;
      render();
      return;
    }

    const rect = el.canvasArea.getBoundingClientRect();
    const svgW = rect.width || 800;
    const svgH = rect.height || 600;

    let availLeft = 24, availRight = 24, availTop = 24, availBottom = 24;
    if (isLive) {
      const legendCollapsed = el.transitLegend && el.transitLegend.classList.contains('collapsed');
      const legendRect = (!legendCollapsed && el.transitLegend) ? el.transitLegend.getBoundingClientRect() : null;
      const legendW = legendRect ? legendRect.width : 0;
      availLeft = (legendW > 40 && svgW > legendW + 380) ? (legendW + 28) : 28;
      availRight = 28;
      availTop = 52; // clear top-right floating tools bar
      availBottom = 20;
    } else {
      availLeft = 70; availRight = 70; availTop = 70; availBottom = 70;
    }

    const availW = Math.max(200, svgW - availLeft - availRight);
    const availH = Math.max(200, svgH - availTop - availBottom);
    const bboxW = Math.max(120, (maxX - minX));
    const bboxH = Math.max(120, (maxY - minY));

    const scale = Math.min(isLive ? 1.15 : 1.6, Math.max(0.28, Math.min(availW / bboxW, availH / bboxH)));
    state.zoom = scale;
    state.panX = availLeft + availW / 2 - ((minX + maxX) / 2) * scale;
    state.panY = availTop + availH / 2 - ((minY + maxY) / 2) * scale;
    render();
  }

  // --- Hit Testing for 2D Canvas ---
  function findNodeAt(worldX, worldY) {
    for (let i = state.devices.length - 1; i >= 0; i--) {
      const d = state.devices[i];
      if (Math.hypot(d.x - worldX, d.y - worldY) <= 20) {
        return d;
      }
    }
    return null;
  }

  function evalQuadBezier(p0x, p0y, cpx, cpy, p1x, p1y, t) {
    const u = 1 - t;
    return {
      x: u * u * p0x + 2 * u * t * cpx + t * t * p1x,
      y: u * u * p0y + 2 * u * t * cpy + t * t * p1y,
    };
  }

  function pointToCurveDistance(px, py, x1, y1, cpx, ycp, x2, y2) {
    let minDist = Infinity;
    let prevX = x1, prevY = y1;
    const steps = 16;
    for (let s = 1; s <= steps; s++) {
      const pt = evalQuadBezier(x1, y1, cpx, ycp, x2, y2, s / steps);
      const d = pointToSegmentDistance(px, py, prevX, prevY, pt.x, pt.y);
      if (d < minDist) minDist = d;
      prevX = pt.x;
      prevY = pt.y;
    }
    return minDist;
  }

  function findEdgeAt(worldX, worldY) {
    const nodeMap = new Map();
    state.devices.forEach(d => nodeMap.set(d.name, d));
    const isLive = state.activeTask === 'live';

    for (let i = state.links.length - 1; i >= 0; i--) {
      const l = state.links[i];
      const u = nodeMap.get(l.a);
      const v = nodeMap.get(l.b);
      if (!u || !v) continue;

      const geom = isLive ? (state.liveEdgeGeometry.get(`${l.a}:${l.b}`) || state.liveEdgeGeometry.get(`${l.b}:${l.a}`)) : null;
      const dist = (geom && geom.isCurved)
        ? pointToCurveDistance(worldX, worldY, u.x, u.y, geom.cpX, geom.cpY, v.x, v.y)
        : pointToSegmentDistance(worldX, worldY, u.x, u.y, v.x, v.y);
      if (dist <= 11) {
        return l;
      }
    }
    return null;
  }

  function pointToSegmentDistance(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    const projX = x1 + t * dx;
    const projY = y1 + t * dy;
    return Math.hypot(px - projX, py - projY);
  }

  // --- Canvas Mouse & Gesture Handling ---
  function setupCanvasEvents() {
    el.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const rect = el.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = screenToWorld(sx, sy);

      const clickedNode = findNodeAt(world.x, world.y);
      if (clickedNode) {
        if (e.shiftKey) {
          // Shift + Drag for Drag-to-Link
          state.dragLinkSource = clickedNode;
          state.dragLinkTargetPos = { x: world.x, y: world.y };
          render();
          return;
        }

        state.draggedNode = clickedNode;
        state.dragMoved = false;
        clickedNode.pinned = true;
        state.simulationRunning = false; // Pause physics during manual drag
        return;
      }

      const clickedEdge = findEdgeAt(world.x, world.y);
      if (clickedEdge) {
        selectElement('edge', clickedEdge);
        return;
      }

      // Pan canvas
      state.isPanning = true;
      state.startPanX = e.clientX - state.panX;
      state.startPanY = e.clientY - state.panY;
      deselectElement();
    });

    window.addEventListener('mousemove', (e) => {
      const rect = el.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = screenToWorld(sx, sy);

      if (state.isPanning) {
        state.panX = e.clientX - state.startPanX;
        state.panY = e.clientY - state.startPanY;
        render();
        return;
      }

      if (state.draggedNode) {
        state.dragMoved = true;
        state.draggedNode.x = world.x;
        state.draggedNode.y = world.y;
        state.draggedNode.vx = 0;
        state.draggedNode.vy = 0;
        if (state.activeTask === 'live') {
          computeLiveEdgeGeometry();
        }
        render();
        return;
      }

      if (state.dragLinkSource) {
        state.dragLinkTargetPos = { x: world.x, y: world.y };
        render();
        return;
      }

      // Live Mode Hover Tooltip
      if (state.activeTask === 'live' && state.liveState && sx >= 0 && sx <= rect.width && sy >= 0 && sy <= rect.height) {
        const hoverNode = findNodeAt(world.x, world.y);
        if (hoverNode) {
          showLiveTooltip('node', hoverNode, sx, sy);
        } else {
          const hoverEdge = findEdgeAt(world.x, world.y);
          if (hoverEdge) {
            showLiveTooltip('edge', hoverEdge, sx, sy);
          } else {
            hideLiveTooltip();
          }
        }
      } else {
        hideLiveTooltip();
      }
    });

    el.canvas.addEventListener('mouseleave', () => {
      hideLiveTooltip();
    });

    window.addEventListener('mouseup', (e) => {
      const rect = el.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = screenToWorld(sx, sy);

      state.isPanning = false;

      if (state.draggedNode) {
        if (!state.dragMoved) {
          selectElement('node', state.draggedNode);
        }
        state.draggedNode = null;
      }

      if (state.dragLinkSource) {
        const targetNode = findNodeAt(world.x, world.y);
        if (targetNode && targetNode.name !== state.dragLinkSource.name) {
          promptAddLink(state.dragLinkSource.name, targetNode.name);
        }
        state.dragLinkSource = null;
        state.dragLinkTargetPos = null;
        render();
      }
    });

    // Zoom via Wheel
    el.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const zoomFactor = e.deltaY < 0 ? 1.12 : 0.89;
      const rect = el.canvas.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const newZoom = Math.max(0.2, Math.min(4.0, state.zoom * zoomFactor));
      state.panX = mouseX - (mouseX - state.panX) * (newZoom / state.zoom);
      state.panY = mouseY - (mouseY - state.panY) * (newZoom / state.zoom);
      state.zoom = newZoom;
      render();
    });

    // Double-click to add station
    el.canvas.addEventListener('dblclick', (e) => {
      const rect = el.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = screenToWorld(sx, sy);
      if (!findNodeAt(world.x, world.y)) {
        promptAddDevice(world.x, world.y);
      }
    });

    // Delete / Backspace key
    window.addEventListener('keydown', (e) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedElement) {
        if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
        e.preventDefault();
        deleteSelectedElement();
      }
    });
  }

  // --- Prompts for Canvas Gestures ---
  async function promptAddDevice(wx, wy) {
    const defaultName = `Station_${state.devices.length + 1}`;
    const name = window.prompt('Enter new station name (letters, numbers, _, -):', defaultName);
    if (!name) return;
    try {
      await apiFetch('/api/device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() })
      });
      showToast(`Station '${name.trim()}' added`, 'success');
      await loadNetwork();

      if (wx !== undefined && wy !== undefined) {
        const newNode = state.devices.find(d => d.name === name.trim());
        if (newNode) {
          newNode.x = wx;
          newNode.y = wy;
          newNode.pinned = true;
          render();
        }
      }
    } catch (err) { }
  }

  async function promptAddLink(nodeA, nodeB) {
    const costStr = window.prompt(`Connect station ${nodeA} to ${nodeB}. Enter cost (1 - 9999):`, '1');
    if (!costStr) return;
    const cost = parseInt(costStr, 10);
    if (isNaN(cost) || cost < 1 || cost > 9999) {
      showToast('Line cost must be an integer between 1 and 9999', 'error');
      return;
    }
    try {
      await apiFetch('/api/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ a: nodeA, b: nodeB, cost: cost })
      });
      showToast(`Line connected between ${nodeA} and ${nodeB}`, 'success');
      await loadNetwork();
    } catch (err) { }
  }

  // --- Floating Inspector Management ---
  function selectElement(type, data) {
    deselectElement();
    state.selectedElement = { type, data };

    el.floatingInspector.style.display = 'block';
    const isLive = state.activeTask === 'live' && state.liveState;

    if (isLive) {
      el.btnInspectorRemove.style.display = 'none';
      if (type === 'node') {
        const ld = (state.liveState.devices || []).find(x => x.name === data.name);
        el.inspectType.textContent = `${(ld && ld.type) || 'Device'}`;
        el.inspectDetails.innerHTML = '';
        el.inspectDetails.appendChild(safeElem('div', { className: 'station-name', text: data.name }));
        el.inspectDetails.appendChild(safeElem('div', { className: 'detail-row' }, [
          safeElem('span', { text: 'Observed' }),
          safeElem('span', { text: ld ? `${ld.observedStatus} (${ld.observedRole})` : 'UP' })
        ]));
        el.inspectDetails.appendChild(safeElem('div', { className: 'detail-row' }, [
          safeElem('span', { text: 'Actual' }),
          safeElem('span', { text: ld ? ld.actualStatus : 'UP' })
        ]));
        if (ld && !ld.isMonitor) {
          const actRow = safeElem('div', { className: 'inspector-actions-row' });
          if (ld.actualStatus === 'CRASHED') {
            actRow.appendChild(safeElem('button', {
              className: 'btn btn-secondary btn-xs',
              text: 'Repair device',
              onClick: () => injectLiveFault({ type: 'repair', scope: 'device', name: data.name })
            }));
          } else {
            actRow.appendChild(safeElem('button', {
              className: 'btn btn-danger btn-xs',
              text: 'Crash device',
              onClick: () => injectLiveFault({ type: 'device_crash', name: data.name })
            }));
          }
          el.inspectDetails.appendChild(actRow);
        }
      } else if (type === 'edge') {
        const ll = (state.liveState.links || []).find(x => (x.a === data.a && x.b === data.b) || (x.a === data.b && x.b === data.a));
        el.inspectType.textContent = 'Simulated link';
        el.inspectDetails.innerHTML = '';
        el.inspectDetails.appendChild(safeElem('div', { className: 'station-name', text: `${data.a} ↔ ${data.b}` }));
        el.inspectDetails.appendChild(safeElem('div', { className: 'detail-row' }, [
          safeElem('span', { text: 'Lat / Jit / Cap' }),
          safeElem('span', { text: ll ? `${ll.baseLatency}ms / ${ll.jitter}ms / ${ll.capacity}` : String(data.cost) })
        ]));
        el.inspectDetails.appendChild(safeElem('div', { className: 'detail-row' }, [
          safeElem('span', { text: 'Actual / Obs' }),
          safeElem('span', { text: ll ? `${ll.actualStatus} / ${ll.observedStatus}` : 'UP' })
        ]));
        const actRow = safeElem('div', { className: 'inspector-actions-row' }, [
          safeElem('button', { className: 'btn btn-danger btn-xs', text: 'Cut', onClick: () => injectLiveFault({ type: 'link_cut', a: data.a, b: data.b }) }),
          safeElem('button', { className: 'btn btn-secondary btn-xs', text: 'Congest', onClick: () => injectLiveFault({ type: 'congestion_spike', a: data.a, b: data.b, penalty: 50 }) }),
          safeElem('button', { className: 'btn btn-secondary btn-xs', text: 'Flap', onClick: () => injectLiveFault({ type: 'flapping_link', a: data.a, b: data.b }) }),
          safeElem('button', { className: 'btn btn-secondary btn-xs', text: 'Repair', onClick: () => injectLiveFault({ type: 'repair', scope: 'link', a: data.a, b: data.b }) }),
        ]);
        el.inspectDetails.appendChild(actRow);
      }
      updateInspectorPosition();
      render();
      return;
    }

    el.btnInspectorRemove.style.display = 'inline-block';

    if (type === 'node') {
      el.inspectType.textContent = 'Station';
      el.inspectDetails.innerHTML = '';
      el.inspectDetails.appendChild(safeElem('div', { className: 'station-name', text: data.name }));
      el.inspectDetails.appendChild(safeElem('div', { className: 'detail-row' }, [
        safeElem('span', { text: 'Incident lines' }),
        safeElem('span', { text: String(data.degree) })
      ]));
      el.inspectDetails.appendChild(safeElem('div', { className: 'detail-row' }, [
        safeElem('span', { text: 'Network' }),
        safeElem('span', { text: state.componentColorMap[data.name] ? 'Connected' : 'Isolated' })
      ]));
      el.btnInspectorRemove.textContent = 'Remove station';

    } else if (type === 'edge') {
      const isBridge = state.bridges.some(b => (b.a === data.a && b.b === data.b) || (b.a === data.b && b.b === data.a));

      el.inspectType.textContent = 'Line';
      el.inspectDetails.innerHTML = '';
      el.inspectDetails.appendChild(safeElem('div', { className: 'station-name', text: `${data.a} ↔ ${data.b}` }));
      el.inspectDetails.appendChild(safeElem('div', { className: 'detail-row' }, [
        safeElem('span', { text: 'Cost' }),
        safeElem('span', { text: String(data.cost) })
      ]));
      el.inspectDetails.appendChild(safeElem('div', { className: 'detail-row' }, [
        safeElem('span', { text: 'Single track' }),
        safeElem('span', { text: isBridge ? 'Yes (Bridge)' : 'No' })
      ]));
      el.btnInspectorRemove.textContent = 'Remove line';
    }

    updateInspectorPosition();
    render();
  }

  function updateInspectorPosition() {
    if (!state.selectedElement) return;
    const { type, data } = state.selectedElement;

    let worldX = 0, worldY = 0;
    if (type === 'node') {
      const node = state.devices.find(d => d.name === data.name);
      if (!node) return;
      worldX = node.x;
      worldY = node.y;
    } else {
      const u = state.devices.find(d => d.name === data.a);
      const v = state.devices.find(d => d.name === data.b);
      if (!u || !v) return;
      worldX = (u.x + v.x) / 2;
      worldY = (u.y + v.y) / 2;
    }

    const scr = worldToScreen(worldX, worldY);
    const screenX = scr.x + 24;
    const screenY = scr.y - 20;

    const areaRect = el.canvasArea.getBoundingClientRect();
    const inspW = 210;
    const inspH = 130;

    const clampedX = Math.max(10, Math.min(areaRect.width - inspW - 10, screenX));
    const clampedY = Math.max(10, Math.min(areaRect.height - inspH - 10, screenY));

    el.floatingInspector.style.left = `${clampedX}px`;
    el.floatingInspector.style.top = `${clampedY}px`;
  }

  function deselectElement() {
    state.selectedElement = null;
    el.floatingInspector.style.display = 'none';
    render();
  }

  async function deleteSelectedElement() {
    if (!state.selectedElement) return;
    const { type, data } = state.selectedElement;
    if (type === 'node') {
      try {
        await apiFetch(`/api/device/${encodeURIComponent(data.name)}`, { method: 'DELETE' });
        showToast(`Station '${data.name}' removed`, 'success');
        deselectElement();
        await loadNetwork();
      } catch (err) { }
    } else if (type === 'edge') {
      try {
        await apiFetch('/api/link', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ a: data.a, b: data.b })
        });
        showToast(`Line ${data.a} to ${data.b} removed`, 'success');
        deselectElement();
        await loadNetwork();
      } catch (err) { }
    }
  }

  el.btnCloseInspector.addEventListener('click', deselectElement);
  el.btnInspectorRemove.addEventListener('click', deleteSelectedElement);

  // --- Task Rail & Drawer Accordion Navigation ---
  const taskTitles = {
    build: 'Build network',
    explore: 'Explore traversal & reachability',
    route: 'Route: Shortest path',
    faults: 'Weak points & vulnerability',
    simulation: 'Failure simulation',
    live: 'Simulated network'
  };

  function setActiveTask(taskId) {
    if (state.activeTask === taskId && state.drawerOpen) {
      setDrawerOpen(false);
      return;
    }

    const prevTask = state.activeTask;
    state.activeTask = taskId;
    setDrawerOpen(true);
    el.drawerContent.scrollTop = 0;

    el.railItems.forEach(item => {
      if (item.dataset.task === taskId) {
        item.classList.add('active');
      } else {
        item.classList.remove('active');
      }
    });

    el.drawerTitle.textContent = taskTitles[taskId] || 'Task';

    el.taskPanels.forEach(panel => {
      if (panel.dataset.panel === taskId) {
        panel.classList.add('active');
      } else {
        panel.classList.remove('active');
      }
    });

    if (taskId === 'live') {
      enterLiveMode();
    } else if (prevTask === 'live') {
      leaveLiveMode();
    }
  }

  function setDrawerOpen(open) {
    state.drawerOpen = open;
    if (open) {
      el.taskDrawer.classList.remove('closed');
    } else {
      el.taskDrawer.classList.add('closed');
      el.railItems.forEach(item => item.classList.remove('active'));
    }
    setTimeout(resizeCanvas, 220);
  }

  el.railItems.forEach(item => {
    item.addEventListener('click', () => {
      const taskId = item.dataset.task;
      setActiveTask(taskId);
    });
  });

  el.btnCloseDrawer.addEventListener('click', () => {
    setDrawerOpen(false);
  });

  // --- Bottom Dock Collapse Toggle ---
  el.btnDockToggle.addEventListener('click', () => {
    const isCollapsed = el.bottomDock.classList.toggle('collapsed');
    document.body.classList.toggle('dock-collapsed', isCollapsed);
    setTimeout(resizeCanvas, 220);
  });

  // --- Transit Legend Toggle ---
  el.btnLegendToggle.addEventListener('click', () => {
    el.transitLegend.classList.toggle('collapsed');
  });

  // --- Feature 1: Build Network Actions ---
  el.btnAddDevice.addEventListener('click', async () => {
    const name = el.newDeviceName.value.trim();
    if (!name) {
      showToast('Enter a station name', 'error');
      return;
    }
    try {
      await apiFetch('/api/device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name })
      });
      showToast(`Station '${name}' added`, 'success');
      el.newDeviceName.value = '';
      await loadNetwork();
    } catch (err) { }
  });

  el.btnAddLink.addEventListener('click', async () => {
    const a = el.linkNodeA.value;
    const b = el.linkNodeB.value;
    const cost = parseInt(el.linkCost.value, 10);
    if (!a || !b) {
      showToast('Select both stations to connect', 'error');
      return;
    }
    if (a === b) {
      showToast('Self-loops are not permitted. Connect two distinct stations.', 'error');
      return;
    }
    if (isNaN(cost) || cost < 1 || cost > 9999) {
      showToast('Cost must be an integer between 1 and 9999', 'error');
      return;
    }
    try {
      await apiFetch('/api/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ a, b, cost })
      });
      showToast(`Line connected between ${a} and ${b}`, 'success');
      await loadNetwork();
    } catch (err) { }
  });

  el.btnRemoveDevice.addEventListener('click', async () => {
    const name = el.removeDeviceSelect.value;
    if (!name) return;
    try {
      await apiFetch(`/api/device/${encodeURIComponent(name)}`, { method: 'DELETE' });
      showToast(`Station '${name}' removed`, 'success');
      await loadNetwork();
    } catch (err) { }
  });

  el.btnRemoveLink.addEventListener('click', async () => {
    const val = el.removeLinkSelect.value;
    if (!val) return;
    const [a, b] = val.split(':');
    try {
      await apiFetch('/api/link', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ a, b })
      });
      showToast(`Line ${a} to ${b} removed`, 'success');
      await loadNetwork();
    } catch (err) { }
  });

  el.btnLoadSample.addEventListener('click', async () => {
    const sample = el.sampleSelect.value;
    if (!sample) return;
    try {
      await apiFetch(`/api/load/${encodeURIComponent(sample)}`, { method: 'POST' });
      showToast(`Topology sample '${sample}' loaded`, 'success');
      resetHighlights();
      await loadNetwork();
    } catch (err) { }
  });

  el.btnEmptyLoadSample.addEventListener('click', () => {
    el.sampleSelect.value = 'sample_small.txt';
    el.btnLoadSample.click();
  });

  el.btnClearNetwork.addEventListener('click', async () => {
    if (!window.confirm('Clear all stations and lines from the current network?')) return;
    const names = state.devices.map(d => d.name);
    for (const name of names) {
      try {
        await apiFetch(`/api/device/${encodeURIComponent(name)}`, { method: 'DELETE' });
      } catch (e) { }
    }
    deselectElement();
    resetHighlights();
    showToast('Network cleared', 'info');
    await loadNetwork();
  });

  el.btnExport.addEventListener('click', async () => {
    try {
      const text = await apiFetch('/api/export');
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `network_topology_${Date.now()}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Network topology exported', 'info');
    } catch (err) { }
  });

  el.btnOpenImport.addEventListener('click', () => {
    el.importTextarea.value = '';
    el.modalImport.classList.remove('hidden');
  });

  el.btnCloseImport.addEventListener('click', () => el.modalImport.classList.add('hidden'));
  el.btnCancelImport.addEventListener('click', () => el.modalImport.classList.add('hidden'));

  el.btnSubmitImport.addEventListener('click', async () => {
    const text = el.importTextarea.value.trim();
    if (!text) {
      showToast('Please paste network configuration text', 'error');
      return;
    }
    try {
      await apiFetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: text
      });
      showToast('Network topology imported successfully', 'success');
      el.modalImport.classList.add('hidden');
      resetHighlights();
      await loadNetwork();
    } catch (err) { }
  });

  // --- Feature 2: Traversal Visualiser (BFS / DFS) ---
  el.traversalSpeed.addEventListener('input', (e) => {
    state.traversalSpeed = parseInt(e.target.value, 10);
    el.speedLabel.textContent = `${state.traversalSpeed}ms`;
  });

  async function fetchTraversal(type, start) {
    const endpoint = type === 'bfs' ? '/api/analyze/bfs' : '/api/analyze/dfs';
    return await apiFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ start: start })
    });
  }

  function setTraversalStep(index) {
    if (index < 0 || index >= state.traversalSteps.length) return;
    state.traversalStepIndex = index;
    const step = state.traversalSteps[index];

    state.currentVisitedNode = step.visit;
    const queueOrStack = state.traversalType === 'bfs' ? (step.queue || []) : (step.stack || []);
    state.inQueueNodes = queueOrStack;

    state.queuePositions = {};
    queueOrStack.forEach((name, pos) => {
      state.queuePositions[name] = pos + 1;
    });

    // Render Ticket-style Queue/Stack Row in Dock
    el.structureTypeLabel.textContent = state.traversalType === 'bfs' ? 'Queue (FIFO)' : 'Stack (LIFO)';
    el.structureMetaText.textContent = `Step ${index + 1} of ${state.traversalSteps.length}`;
    el.structureItemsContainer.innerHTML = '';

    if (queueOrStack.length === 0) {
      el.structureItemsContainer.appendChild(safeElem('span', {
        className: 'empty-ticket-hint',
        text: 'Queue / Stack is empty'
      }));
    } else {
      queueOrStack.forEach((item, pos) => {
        const isNextOut = (state.traversalType === 'bfs' && pos === 0) || (state.traversalType === 'dfs' && pos === queueOrStack.length - 1);
        const ticket = safeElem('div', {
          className: `structure-ticket ${isNextOut ? 'next-out' : ''}`,
          text: item
        });
        el.structureItemsContainer.appendChild(ticket);
      });
    }

    render();
    logEvent(`${state.traversalType.toUpperCase()} step ${index + 1}: Visited ${step.visit}${step.from ? ` from ${step.from}` : ' (origin)'}`);
  }

  el.btnTraversalPlay.addEventListener('click', async () => {
    if (!state.traversalActive) {
      const typeRadio = document.querySelector('input[name="traversal-type"]:checked');
      state.traversalType = typeRadio ? typeRadio.value : 'bfs';
      const start = el.traversalStart.value;
      if (!start) {
        showToast('Select a starting station for traversal', 'error');
        return;
      }
      try {
        const res = await fetchTraversal(state.traversalType, start);
        resetHighlights();
        state.traversalActive = true;
        state.traversalSteps = res.steps || [];
        state.traversalStepIndex = -1;
        displayTraversalSummary(state.traversalType, res);
      } catch (err) {
        return;
      }
    }

    function tick() {
      if (!state.traversalActive) return;
      if (state.traversalStepIndex + 1 < state.traversalSteps.length) {
        setTraversalStep(state.traversalStepIndex + 1);
        state.traversalTimer = setTimeout(tick, state.traversalSpeed);
      } else {
        showToast(`${state.traversalType.toUpperCase()} traversal animation completed`, 'success');
        el.algoStatusBadge.textContent = 'Completed';
        el.algoIndicatorDot.style.backgroundColor = 'var(--accent-success)';
        el.algoStatusText.textContent = 'Finished';
      }
    }
    clearTimeout(state.traversalTimer);
    tick();
  });

  el.btnTraversalPause.addEventListener('click', () => {
    clearTimeout(state.traversalTimer);
    el.algoStatusText.textContent = 'Paused';
    logEvent('Traversal animation paused');
  });

  el.btnTraversalStep.addEventListener('click', async () => {
    if (!state.traversalActive) {
      const typeRadio = document.querySelector('input[name="traversal-type"]:checked');
      state.traversalType = typeRadio ? typeRadio.value : 'bfs';
      const start = el.traversalStart.value;
      if (!start) return;
      try {
        const res = await fetchTraversal(state.traversalType, start);
        resetHighlights();
        state.traversalActive = true;
        state.traversalSteps = res.steps || [];
        state.traversalStepIndex = -1;
        displayTraversalSummary(state.traversalType, res);
      } catch (err) { return; }
    }
    clearTimeout(state.traversalTimer);
    if (state.traversalStepIndex + 1 < state.traversalSteps.length) {
      setTraversalStep(state.traversalStepIndex + 1);
    }
  });

  el.btnTraversalReset.addEventListener('click', () => {
    resetHighlights();
    logEvent('Traversal reset');
  });

  function displayTraversalSummary(type, res) {
    el.tabResults.click();
    el.algoTitle.textContent = `${type.toUpperCase()} traversal result`;
    el.algoStatusBadge.textContent = 'In progress';
    el.algoStatusBadge.style.display = 'inline-block';
    el.algoIndicatorDot.style.backgroundColor = 'var(--accent-focus)';
    el.algoStatusText.textContent = 'Animating';

    el.algoDetailsBody.innerHTML = '';
    const visitRow = safeElem('div', { className: 'route-stop-chain' });
    (res.order || []).forEach((name, i) => {
      visitRow.appendChild(safeElem('div', { className: 'route-stop-chip' }, [
        safeElem('span', { text: `${i + 1}. ${name}` })
      ]));
      if (i < res.order.length - 1) {
        visitRow.appendChild(safeElem('span', { style: 'color:var(--color-ink-subtle);', text: '→' }));
      }
    });

    el.algoDetailsBody.appendChild(safeElem('div', {
      style: 'font-size:12px; font-weight:600; margin-bottom:4px;',
      text: `Visit sequence (${(res.order || []).length} stations):`
    }));
    el.algoDetailsBody.appendChild(visitRow);

    if (res.levels) {
      const levelRow = safeElem('div', { className: 'route-stop-chain', style: 'margin-top:8px;' });
      for (const [st, lvl] of Object.entries(res.levels)) {
        levelRow.appendChild(safeElem('div', { className: 'route-stop-chip' }, [
          safeElem('span', { text: st }),
          safeElem('span', { className: 'route-stop-cost', text: `lvl ${lvl}` })
        ]));
      }
      el.algoDetailsBody.appendChild(safeElem('div', {
        style: 'font-size:12px; font-weight:600; margin-top:8px; margin-bottom:4px;',
        text: 'Hop levels:'
      }));
      el.algoDetailsBody.appendChild(levelRow);
    }
  }

  // --- Feature 3: Reachability Verification ---
  el.btnCheckConnect.addEventListener('click', async () => {
    const x = el.connectX.value;
    const y = el.connectY.value;
    if (!x || !y) {
      showToast('Select two stations to check reachability', 'error');
      return;
    }
    try {
      const res = await apiFetch('/api/analyze/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ x, y })
      });

      el.tabResults.click();
      el.algoTitle.textContent = `Reachability: ${x} to ${y}`;
      el.algoStatusBadge.style.display = 'inline-block';

      const isConn = res.bfs;
      el.algoStatusBadge.textContent = isConn ? 'Reachable' : 'Disconnected';
      el.algoIndicatorDot.style.backgroundColor = isConn ? 'var(--accent-success)' : 'var(--accent-danger)';
      el.algoStatusText.textContent = isConn ? 'Connected' : 'Separated';

      el.algoDetailsBody.innerHTML = '';
      const consensusText = isConn
        ? `Stations ${x} and ${y} are in the same network and can reach each other.`
        : `Stations ${x} and ${y} are in separate disconnected networks.`;

      el.algoDetailsBody.appendChild(safeElem('p', {
        style: 'font-size:13px; font-weight:500; margin-bottom:8px;',
        text: consensusText
      }));

      const checkList = safeElem('div', { className: 'route-stop-chain' });
      checkList.appendChild(safeElem('div', { className: 'route-stop-chip' }, [
        safeElem('span', { text: `BFS: ${res.bfs ? 'Connected' : 'Not reachable'}` })
      ]));
      checkList.appendChild(safeElem('div', { className: 'route-stop-chip' }, [
        safeElem('span', { text: `DFS: ${res.dfs ? 'Connected' : 'Not reachable'}` })
      ]));
      checkList.appendChild(safeElem('div', { className: 'route-stop-chip' }, [
        safeElem('span', { text: `Union-Find: ${res.unionfind ? 'Connected' : 'Not reachable'}` })
      ]));
      el.algoDetailsBody.appendChild(checkList);

      logEvent(`Reachability ${x} to ${y}: ${isConn ? 'REACHABLE' : 'UNREACHABLE'} (BFS, DFS, UF all agreed).`);
    } catch (err) { }
  });

  el.btnColorComponents.addEventListener('click', () => {
    resetHighlights();
    showToast('Reset component lines', 'info');
  });

  // --- Feature 4: Shortest Route (Dijkstra) ---
  el.btnFindPath.addEventListener('click', async () => {
    const src = el.pathSrc.value;
    const dst = el.pathDst.value;
    if (!src || !dst) {
      showToast('Select origin and destination stations', 'error');
      return;
    }
    try {
      const res = await apiFetch('/api/analyze/path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ src, dst })
      });

      resetHighlights();
      renderShortestPathResult(src, dst, res);
    } catch (err) { }
  });

  el.btnAnimatePath.addEventListener('click', async () => {
    const src = el.pathSrc.value;
    const dst = el.pathDst.value;
    if (!src || !dst) {
      showToast('Select origin and destination stations', 'error');
      return;
    }
    try {
      const res = await apiFetch('/api/analyze/path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ src, dst })
      });

      resetHighlights();
      state.dijkstraActive = true;
      state.dijkstraSteps = res.steps || [];
      state.dijkstraStepIndex = -1;

      el.tabResults.click();
      el.algoTitle.textContent = `Dijkstra: ${src} to ${dst}`;
      el.algoStatusBadge.textContent = 'Settling stations';
      el.algoStatusBadge.style.display = 'inline-block';
      el.algoIndicatorDot.style.backgroundColor = 'var(--accent-focus)';
      el.algoStatusText.textContent = 'Calculating route';

      function tick() {
        if (!state.dijkstraActive) return;
        if (state.dijkstraStepIndex + 1 < state.dijkstraSteps.length) {
          state.dijkstraStepIndex++;
          const step = state.dijkstraSteps[state.dijkstraStepIndex];
          state.currentVisitedNode = step.settled;
          render();
          state.dijkstraTimer = setTimeout(tick, state.traversalSpeed);
        } else {
          renderShortestPathResult(src, dst, res, false);
          showToast(`Destination reached with total cost ${res.cost}`, 'success');
        }
      }
      tick();
    } catch (err) { }
  });

  function renderShortestPathResult(src, dst, res, reset = true) {
    if (reset) resetHighlights();
    state.shortestPathResult = res;

    el.tabResults.click();
    el.algoTitle.textContent = `Shortest route: ${src} to ${dst}`;
    el.algoStatusBadge.style.display = 'inline-block';

    if (!res.reachable) {
      el.algoStatusBadge.textContent = 'Unreachable';
      el.algoIndicatorDot.style.backgroundColor = 'var(--accent-danger)';
      el.algoStatusText.textContent = 'Unreachable';
      el.algoDetailsBody.innerHTML = '';
      el.algoDetailsBody.appendChild(safeElem('p', {
        style: 'font-size:13px; color:var(--accent-danger);',
        text: `Destination '${dst}' is unreachable from '${src}'. No line exists between their networks.`
      }));
      logEvent(`Route ${src} to ${dst}: UNREACHABLE`, 'warn');
      render();
      return;
    }

    el.algoStatusBadge.textContent = `Cost ${res.cost}`;
    el.algoIndicatorDot.style.backgroundColor = 'var(--accent-success)';
    el.algoStatusText.textContent = 'Route found';

    // Calculate cumulative costs at each stop
    const path = res.path || [];
    let cumCost = 0;
    state.pathCumulativeCosts = {};
    state.pathCumulativeCosts[src] = 0;

    for (let i = 0; i < path.length - 1; i++) {
      const u = path[i];
      const v = path[i + 1];
      const edge = (res.edges || []).find(e => (e.a === u && e.b === v) || (e.a === v && e.b === u));
      cumCost += edge ? edge.cost : 0;
      state.pathCumulativeCosts[v] = cumCost;
    }

    // Show Hero Total Cost (28px) in Dock
    el.algoDetailsBody.innerHTML = '';
    const heroBox = safeElem('div', { className: 'route-hero-total' }, [
      safeElem('span', { className: 'route-hero-num', text: String(res.cost) }),
      safeElem('span', { className: 'route-hero-label', text: `total cost across ${path.length - 1} stops` })
    ]);
    el.algoDetailsBody.appendChild(heroBox);

    // Stop Sequence Chain
    const chainBox = safeElem('div', { className: 'route-stop-chain' });
    path.forEach((name, i) => {
      chainBox.appendChild(safeElem('div', { className: 'route-stop-chip' }, [
        safeElem('span', { text: name }),
        safeElem('span', { className: 'route-stop-cost', text: `(${state.pathCumulativeCosts[name]})` })
      ]));
      if (i < path.length - 1) {
        chainBox.appendChild(safeElem('span', { style: 'color:var(--color-ink-subtle);', text: '→' }));
      }
    });
    el.algoDetailsBody.appendChild(chainBox);

    render();
    logEvent(`Route ${src} to ${dst}: ${path.join(' → ')} (Total cost: ${res.cost})`, 'success');
  }

  // --- Feature 5: Weak Points (Bridges & Articulation Points) ---
  el.btnFindFaults.addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/analyze/faults');
      resetHighlights();

      state.bridges = res.bridges || [];
      state.articulationPoints = res.articulation || [];

      el.tabResults.click();
      el.algoTitle.textContent = 'Weak points detected';
      el.algoStatusBadge.textContent = `${state.bridges.length} bridges, ${state.articulationPoints.length} cut vertices`;
      el.algoStatusBadge.style.display = 'inline-block';
      el.algoIndicatorDot.style.backgroundColor = (state.bridges.length > 0 || state.articulationPoints.length > 0)
        ? 'var(--accent-danger)' : 'var(--accent-success)';
      el.algoStatusText.textContent = 'Vulnerabilities';

      el.algoDetailsBody.innerHTML = '';

      // Bridges list
      el.algoDetailsBody.appendChild(safeElem('div', {
        style: 'font-size:12px; font-weight:600; margin-bottom:4px;',
        text: `Single track bridges (${state.bridges.length}):`
      }));
      const bridgeRow = safeElem('div', { className: 'weak-chip-list' });
      if (state.bridges.length === 0) {
        bridgeRow.appendChild(safeElem('span', { className: 'empty-ticket-hint', text: 'No bridges found (all paths redundant)' }));
      } else {
        state.bridges.forEach(b => {
          bridgeRow.appendChild(safeElem('div', {
            className: 'weak-chip',
            onClick: () => focusLink(b.a, b.b)
          }, [
            safeElem('span', { text: `${b.a} to ${b.b}` })
          ]));
        });
      }
      el.algoDetailsBody.appendChild(bridgeRow);

      // Articulation points list
      el.algoDetailsBody.appendChild(safeElem('div', {
        style: 'font-size:12px; font-weight:600; margin-top:10px; margin-bottom:4px;',
        text: `Interchange critical stations (${state.articulationPoints.length}):`
      }));
      const apRow = safeElem('div', { className: 'weak-chip-list' });
      if (state.articulationPoints.length === 0) {
        apRow.appendChild(safeElem('span', { className: 'empty-ticket-hint', text: 'No critical stations found (biconnected network)' }));
      } else {
        state.articulationPoints.forEach(name => {
          apRow.appendChild(safeElem('div', {
            className: 'weak-chip',
            onClick: () => focusNode(name)
          }, [
            safeElem('span', { text: name })
          ]));
        });
      }
      el.algoDetailsBody.appendChild(apRow);

      render();
      logEvent(`Found ${state.bridges.length} bridge(s) and ${state.articulationPoints.length} critical station(s).`, 'warn');
    } catch (err) { }
  });

  function focusNode(name) {
    const node = state.devices.find(d => d.name === name);
    if (!node) return;
    selectElement('node', node);
    const rect = el.canvasArea.getBoundingClientRect();
    const width = rect.width || 800;
    const height = rect.height || 600;
    state.panX = width / 2 - node.x * state.zoom;
    state.panY = height / 2 - node.y * state.zoom;
    render();
  }

  function focusLink(a, b) {
    const link = state.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a));
    if (!link) return;
    selectElement('edge', link);
    const u = state.devices.find(d => d.name === a);
    const v = state.devices.find(d => d.name === b);
    if (u && v) {
      const midX = (u.x + v.x) / 2;
      const midY = (u.y + v.y) / 2;
      const rect = el.canvasArea.getBoundingClientRect();
      const width = rect.width || 800;
      const height = rect.height || 600;
      state.panX = width / 2 - midX * state.zoom;
      state.panY = height / 2 - midY * state.zoom;
      render();
    }
  }

  // --- Feature 6: Failure Simulation ---
  el.simTargetType.addEventListener('change', () => {
    const val = el.simTargetType.value;
    if (val === 'link') {
      el.simLinkGroup.style.display = 'block';
      el.simDeviceGroup.style.display = 'none';
    } else {
      el.simLinkGroup.style.display = 'none';
      el.simDeviceGroup.style.display = 'block';
    }
  });

  el.btnSimulateFailure.addEventListener('click', async () => {
    const simType = el.simTargetType.value;
    let payload = { type: simType };

    if (simType === 'link') {
      const val = el.simLinkSelect.value;
      if (!val) {
        showToast('Select a line to simulate closure', 'error');
        return;
      }
      const [a, b] = val.split(':');
      payload.a = a;
      payload.b = b;
    } else {
      const name = el.simDeviceSelect.value;
      if (!name) {
        showToast('Select a station to simulate closure', 'error');
        return;
      }
      payload.name = name;
    }

    try {
      const res = await apiFetch('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      resetHighlights();
      state.simulatedFailure = payload;

      // Re-color newly separated subnets with distinct line colors
      const groups = res.disconnected || [];
      groups.forEach((group, idx) => {
        const color = getComponentColor(idx);
        group.forEach(name => {
          state.componentColorMap[name] = color;
        });
      });

      el.tabResults.click();
      el.algoTitle.textContent = `Simulation: ${simType === 'link' ? `Line ${payload.a} to ${payload.b}` : `Station ${payload.name}`}`;
      el.algoStatusBadge.textContent = `${res.componentsBefore} → ${res.componentsAfter} networks`;
      el.algoStatusBadge.style.display = 'inline-block';
      el.algoIndicatorDot.style.backgroundColor = res.componentsAfter > res.componentsBefore
        ? 'var(--accent-danger)' : 'var(--accent-success)';
      el.algoStatusText.textContent = res.componentsAfter > res.componentsBefore ? 'Partitioned' : 'Intact';

      el.algoDetailsBody.innerHTML = '';
      const splitMsg = res.componentsAfter > res.componentsBefore
        ? 'Network partitioned into multiple isolated subnets.'
        : 'Network remains connected via alternate routes.';
      el.algoDetailsBody.appendChild(safeElem('p', {
        style: `font-size:13px; font-weight:600; margin-bottom:8px; color:${res.componentsAfter > res.componentsBefore ? 'var(--accent-danger)' : 'var(--accent-success)'};`,
        text: splitMsg
      }));

      // Render resulting partition subnet chips
      const subnetList = safeElem('div', { className: 'weak-chip-list' });
      groups.forEach((group, idx) => {
        subnetList.appendChild(safeElem('div', { className: 'route-stop-chip' }, [
          safeElem('span', { text: `Network ${idx + 1}: ${group.join(', ')}` })
        ]));
      });
      el.algoDetailsBody.appendChild(subnetList);

      render();
      logEvent(`Failure simulation complete: networks ${res.componentsBefore} → ${res.componentsAfter}.`, 'warn');
    } catch (err) { }
  });

  el.btnRestoreNetwork.addEventListener('click', () => {
    resetHighlights();
    showToast('Network restored to normal operational state', 'info');
    logEvent('Restored failure simulation');
  });

  // --- Feature 7: Plain-Text Report ---
  el.btnOpenReport.addEventListener('click', async () => {
    el.reportContent.textContent = 'Generating comprehensive analysis report...';
    el.modalReport.classList.remove('hidden');
    try {
      const text = await apiFetch('/api/report');
      el.reportContent.textContent = text;
    } catch (err) {
      el.reportContent.textContent = 'Failed to generate report.';
    }
  });

  el.btnCloseReport.addEventListener('click', () => el.modalReport.classList.add('hidden'));

  el.btnCopyReport.addEventListener('click', async () => {
    const text = el.reportContent.textContent;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Report copied to clipboard', 'success');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast('Report copied to clipboard', 'success');
    }
  });

  el.btnDownloadReport.addEventListener('click', () => {
    const text = el.reportContent.textContent;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `network_report_${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Report downloaded', 'info');
  });

  // --- Canvas Floating Tools ---
  el.btnRelayout.addEventListener('click', () => {
    if (state.activeTask === 'live') {
      computeLiveTieredLayout(true);
      autoFitGraph();
      showToast('Tiered layout restored', 'info');
      return;
    }
    const rect = el.canvasArea.getBoundingClientRect();
    const width = rect.width || 800;
    const height = rect.height || 600;
    state.devices.forEach((d, i) => {
      d.pinned = false;
      const angle = (i / Math.max(1, state.devices.length)) * 2 * Math.PI;
      const r = Math.min(width, height) * 0.35;
      d.x = width / 2 + r * Math.cos(angle) + (Math.random() - 0.5) * 40;
      d.y = height / 2 + r * Math.sin(angle) + (Math.random() - 0.5) * 40;
      d.vx = 0;
      d.vy = 0;
    });
    startSimulation();
    showToast('Re-laying out network', 'info');
  });

  el.btnFitScreen.addEventListener('click', autoFitGraph);

  el.btnZoomIn.addEventListener('click', () => {
    state.zoom = Math.min(4.0, state.zoom * 1.25);
    render();
  });

  el.btnZoomOut.addEventListener('click', () => {
    state.zoom = Math.max(0.2, state.zoom * 0.8);
    render();
  });

  el.btnResetView.addEventListener('click', () => {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    render();
  });

  // --- Bottom Dock Tabs (Unified Switcher) ---
  function switchDockTab(tabKey) {
    const tabs = [
      { key: 'results', btn: el.tabResults, panel: el.contentResults },
      { key: 'logs', btn: el.tabLogs, panel: el.contentLogs },
      { key: 'live-monitor', btn: el.tabLiveMonitor, panel: el.contentLiveMonitor },
      { key: 'dsa-inspector', btn: el.tabDsaInspector, panel: el.contentDsaInspector }
    ];
    tabs.forEach(t => {
      if (!t.btn || !t.panel) return;
      const isActive = t.key === tabKey;
      t.btn.classList.toggle('active', isActive);
      t.btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      t.panel.classList.toggle('active', isActive);
      t.panel.classList.toggle('hidden', !isActive);
    });
  }

  el.tabResults.addEventListener('click', () => switchDockTab('results'));
  el.tabLogs.addEventListener('click', () => switchDockTab('logs'));
  el.tabLiveMonitor.addEventListener('click', () => switchDockTab('live-monitor'));
  el.tabDsaInspector.addEventListener('click', () => switchDockTab('dsa-inspector'));

  el.btnClearLogs.addEventListener('click', () => {
    el.logStream.innerHTML = '';
  });

  // --- Feature 8: Live Mode ("Simulated network") ---
  async function liveFetch(endpoint, bodyObj = null) {
    const opts = bodyObj !== null
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyObj) }
      : { method: 'GET' };
    const resp = await fetch(endpoint, opts);
    if (resp.status === 404) {
      state.liveAvailable = false;
      throw new Error('Simulated network runs on local server.py only.');
    }
    const data = await resp.json();
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `Request failed (${resp.status})`);
    }
    return data;
  }

  function startPacketAnimLoop() {
    if (state.livePacketAnimId) return;
    function frame(ts) {
      if (state.activeTask !== 'live') {
        state.livePacketAnimId = null;
        return;
      }
      state.livePacketPhase = (ts % 1300) / 1300;
      render();
      state.livePacketAnimId = requestAnimationFrame(frame);
    }
    state.livePacketAnimId = requestAnimationFrame(frame);
  }

  function stopPacketAnimLoop() {
    if (state.livePacketAnimId) {
      cancelAnimationFrame(state.livePacketAnimId);
      state.livePacketAnimId = null;
    }
  }

  function startLivePolling() {
    stopLivePolling();
    state.livePollTimer = setInterval(async () => {
      if (state.activeTask !== 'live' || !state.liveState || !state.liveState.running) {
        stopLivePolling();
        return;
      }
      try {
        const st = await liveFetch('/api/live/state');
        applyLiveState(st);
      } catch (e) { }
    }, 550);
  }

  function stopLivePolling() {
    if (state.livePollTimer) {
      clearInterval(state.livePollTimer);
      state.livePollTimer = null;
    }
  }

  // --- Live Mode Deterministic Tiered Layout (No Force Simulation) ---
  function showLiveTooltip(kind, item, sx, sy) {
    if (!el.liveHoverTooltip || !state.liveState) return;
    el.liveHoverTooltip.innerHTML = '';

    if (kind === 'node') {
      const ld = (state.liveState.devices || []).find(d => d.name === item.name);
      const dtype = ((ld && ld.type) || item.type || 'router').replace('_', ' ');
      const obsSt = ld ? ld.observedStatus : 'UP';
      const actSt = ld ? ld.actualStatus : 'UP';
      const role = ld && ld.observedRole !== 'HEALTHY' ? ` (${ld.observedRole})` : '';

      el.liveHoverTooltip.appendChild(safeElem('div', { className: 'tip-title', text: `${item.name} — ${dtype}` }));
      el.liveHoverTooltip.appendChild(safeElem('div', { className: 'tip-meta', text: `Observed: ${obsSt}${role}` }));
      el.liveHoverTooltip.appendChild(safeElem('div', { className: 'tip-meta', text: `Actual: ${actSt}` }));
      if (ld && ld.rootCause) {
        el.liveHoverTooltip.appendChild(safeElem('div', { className: 'tip-meta', text: ld.rootCause }));
      }
    } else if (kind === 'edge') {
      const ll = (state.liveState.links || []).find(l => (l.a === item.a && l.b === item.b) || (l.a === item.b && l.b === item.a));
      el.liveHoverTooltip.appendChild(safeElem('div', { className: 'tip-title', text: `${item.a} ↔ ${item.b}` }));
      if (ll) {
        el.liveHoverTooltip.appendChild(safeElem('div', { className: 'tip-meta', text: `Cost: ${ll.cost} | Base: ${ll.baseLatency}ms, Jit: ${ll.jitter}ms, Cap: ${ll.capacity}` }));
        el.liveHoverTooltip.appendChild(safeElem('div', { className: 'tip-meta', text: `Observed: ${ll.observedStatus} | Actual: ${ll.actualStatus}` }));
      }
    }

    const areaRect = el.canvasArea.getBoundingClientRect();
    const tx = Math.max(10, Math.min(areaRect.width - 240, sx + 14));
    const ty = Math.max(10, Math.min(areaRect.height - 86, sy + 14));
    el.liveHoverTooltip.style.left = `${tx}px`;
    el.liveHoverTooltip.style.top = `${ty}px`;
    el.liveHoverTooltip.style.display = 'block';
  }

  function hideLiveTooltip() {
    if (el.liveHoverTooltip) {
      el.liveHoverTooltip.style.display = 'none';
    }
  }

  function computeLiveTieredLayout(forceReset = false) {
    if (state.devices.length === 0) return;

    const H_GAP = 155; // >= 140px horizontal spacing
    const V_GAP = 122; // >= 110px vertical spacing

    const devMap = new Map();
    const adj = new Map();
    state.devices.forEach(d => {
      devMap.set(d.name, d);
      adj.set(d.name, []);
    });
    state.links.forEach(l => {
      if (adj.has(l.a) && adj.has(l.b)) {
        adj.get(l.a).push(l.b);
        adj.get(l.b).push(l.a);
      }
    });

    // 1. Classify tier (1..6) solely from device type and existing links
    const tierOf = new Map();
    state.devices.forEach(d => {
      const nbrs = adj.get(d.name) || [];
      if (d.is_monitor || d.type === 'monitor') {
        tierOf.set(d.name, 1);
      } else if (d.type === 'router') {
        tierOf.set(d.name, 2);
      } else if (d.type === 'server') {
        tierOf.set(d.name, 3);
      } else if (d.type === 'switch') {
        const hasServerNbr = nbrs.some(n => devMap.get(n) && devMap.get(n).type === 'server');
        const hasApOrPcNbr = nbrs.some(n => {
          const nd = devMap.get(n);
          return nd && (nd.type === 'access_point' || nd.type === 'pc');
        });
        const hasSwitchNbr = nbrs.some(n => devMap.get(n) && devMap.get(n).type === 'switch');
        // Distribution switches connect to servers or downstream switches without direct AP/PC edge leaves
        const isDistribution = hasServerNbr || (hasSwitchNbr && !hasApOrPcNbr);
        tierOf.set(d.name, isDistribution ? 3 : 4);
      } else if (d.type === 'access_point') {
        tierOf.set(d.name, 5);
      } else {
        tierOf.set(d.name, 6);
      }
    });

    // 2. Group building branches (each Tier 4 switch owns its downstream AP/PC subtree)
    const tier4Switches = state.devices
      .filter(d => tierOf.get(d.name) === 4)
      .sort((a, b) => a.name.localeCompare(b.name));

    const nodeBuilding = new Map();
    const buildings = []; // [{ label, swName, nodes: [name...] }]

    tier4Switches.forEach(sw => {
      const label = sw.name.includes('_') ? sw.name.split('_')[0] : sw.name;
      const bNodes = [sw.name];
      nodeBuilding.set(sw.name, label);

      // BFS downward strictly across tiers >= 4
      const queue = [sw.name];
      const visited = new Set([sw.name]);
      while (queue.length > 0) {
        const u = queue.shift();
        (adj.get(u) || []).forEach(v => {
          if (!visited.has(v) && tierOf.get(v) >= 4 && !nodeBuilding.has(v)) {
            visited.add(v);
            nodeBuilding.set(v, label);
            bNodes.push(v);
            queue.push(v);
          }
        });
      }
      buildings.push({ label, swName: sw.name, nodes: bNodes });
    });

    // Any orphan Tier 5/6 devices not attached to a Tier 4 switch get an inferred column
    const orphanLeaves = state.devices.filter(d => (tierOf.get(d.name) >= 5) && !nodeBuilding.has(d.name));
    if (orphanLeaves.length > 0) {
      const extraNodes = orphanLeaves.map(d => d.name);
      extraNodes.forEach(n => nodeBuilding.set(n, 'Access'));
      buildings.push({ label: 'Access', swName: null, nodes: extraNodes });
    }

    // Order building columns by upstream anchor affinity (routers left -> dist center -> right) to minimize crossings
    const tier2Routers = state.devices.filter(d => tierOf.get(d.name) === 2).sort((a, b) => a.name.localeCompare(b.name));
    const tier3Switches = state.devices.filter(d => tierOf.get(d.name) === 3 && d.type !== 'server').sort((a, b) => a.name.localeCompare(b.name));
    const servers = state.devices.filter(d => d.type === 'server').sort((a, b) => a.name.localeCompare(b.name));

    // Heuristic: buildings attached directly to earlier router sit left; buildings under Tier 3 dist switch sit center
    buildings.sort((bA, bB) => {
      const score = (b) => {
        if (!b.swName) return 999;
        const nbrs = adj.get(b.swName) || [];
        if (nbrs.some(n => tierOf.get(n) === 2)) return 0; // direct core router feed -> left side
        if (nbrs.some(n => tierOf.get(n) === 3)) return 1; // under distribution switch -> center
        return 2;
      };
      const diff = score(bA) - score(bB);
      return diff !== 0 ? diff : bA.label.localeCompare(bB.label);
    });

    const computedPos = new Map();

    // 3. Place each Building Column horizontally with guaranteed H_GAP & V_GAP
    let cursorX = 0;
    buildings.forEach((b, bIdx) => {
      const t4 = b.nodes.filter(n => tierOf.get(n) === 4).sort();
      const t5 = b.nodes.filter(n => tierOf.get(n) === 5).sort();
      const t6 = b.nodes.filter(n => tierOf.get(n) === 6).sort();

      // Order t6 so children directly connected to t5[k] align under t5[k]
      const orderedT6 = [];
      const usedT6 = new Set();
      t5.forEach(ap => {
        const children = (adj.get(ap) || []).filter(v => tierOf.get(v) === 6 && b.nodes.includes(v)).sort();
        children.forEach(c => {
          if (!usedT6.has(c)) {
            usedT6.add(c);
            orderedT6.push(c);
          }
        });
      });
      t6.forEach(c => { if (!usedT6.has(c)) orderedT6.push(c); });

      const maxCols = Math.max(1, t4.length, t5.length, orderedT6.length);
      const colSpan = (maxCols - 1) * H_GAP;
      const centerColX = cursorX + colSpan / 2;

      const placeRow = (names, tierIdx) => {
        if (names.length === 0) return;
        const rowSpan = (names.length - 1) * H_GAP;
        const startX = centerColX - rowSpan / 2;
        names.forEach((name, idx) => {
          computedPos.set(name, { x: startX + idx * H_GAP, y: (tierIdx - 1) * V_GAP });
        });
      };

      placeRow(t4, 4);
      placeRow(t5, 5);
      placeRow(orderedT6, 6);

      // Align AP directly over its PC if equal count (1:1), and stagger non-AP PCs slightly right
      if (t5.length === 1 && orderedT6.length === 2) {
        // Place AP over first PC so vertical link goes straight down; Tier 4 switch centered between them
        const pc0 = computedPos.get(orderedT6[0]);
        const ap0 = computedPos.get(t5[0]);
        if (pc0 && ap0) ap0.x = pc0.x;
      }

      cursorX += colSpan + (bIdx < buildings.length - 1 ? 230 : 0);
    });

    // 4. Place Tier 3 Distribution switches, then Tier 2 Core routers, then Tier 3 Servers (2-pass crossing minimization!)
    let tier3RightX = -Infinity;
    const distSorted = [...tier3Switches].sort((a, b) => {
      const avgX = (sw) => {
        const kids = (adj.get(sw.name) || []).filter(n => computedPos.has(n));
        if (!kids.length) return 0;
        return kids.reduce((acc, k) => acc + computedPos.get(k).x, 0) / kids.length;
      };
      return avgX(a) - avgX(b);
    });

    distSorted.forEach((sw, idx) => {
      const kids = (adj.get(sw.name) || []).filter(n => computedPos.has(n));
      let x = kids.length ? kids.reduce((acc, k) => acc + computedPos.get(k).x, 0) / kids.length : idx * H_GAP;
      if (idx > 0 && x - tier3RightX < H_GAP) x = tier3RightX + H_GAP;
      computedPos.set(sw.name, { x, y: (3 - 1) * V_GAP });
      tier3RightX = Math.max(tier3RightX, x);
    });

    // 5. Place Tier 2: Core routers side by side ordered by Tier 3/4 switch affinity (left building -> left router)
    const routerScores = tier2Routers.map(r => {
      const linked = (adj.get(r.name) || []).filter(n => computedPos.has(n));
      const bx = linked.length ? linked.reduce((s, n) => s + computedPos.get(n).x, 0) / linked.length : 0;
      return { name: r.name, bx };
    }).sort((a, b) => a.bx - b.bx || a.name.localeCompare(b.name));

    const routerGap = Math.max(H_GAP, 230);
    const coreAnchorX = distSorted.length
      ? computedPos.get(distSorted[0].name).x - 30
      : (buildings.length ? computedPos.get(buildings[0].nodes[0]).x : 0);
    const rStart = coreAnchorX - ((routerScores.length - 1) * routerGap) / 2;
    routerScores.forEach((r, idx) => {
      computedPos.set(r.name, { x: rStart + idx * routerGap, y: (2 - 1) * V_GAP });
    });

    // Order Servers by average X of their connected Tier 2 routers & Dist switches so Core->Server links do not cross
    const serversOrdered = [...servers].sort((a, b) => {
      const parentAvgX = (srv) => {
        const linked = (adj.get(srv.name) || []).filter(n => computedPos.has(n));
        if (!linked.length) return 0;
        return linked.reduce((s, n) => s + computedPos.get(n).x, 0) / linked.length;
      };
      return parentAvgX(a) - parentAvgX(b) || a.name.localeCompare(b.name);
    });

    if (serversOrdered.length > 0) {
      let srvStartX = Number.isFinite(tier3RightX) ? tier3RightX + 195 : 220;
      serversOrdered.forEach((srv, idx) => {
        computedPos.set(srv.name, { x: srvStartX + idx * H_GAP, y: (3 - 1) * V_GAP });
      });
    }

    // 6. Place Tier 1: Monitor(s) centered above Tier 2
    const monitors = state.devices.filter(d => tierOf.get(d.name) === 1).sort((a, b) => a.name.localeCompare(b.name));
    const monCenterX = routerScores.length
      ? routerScores.reduce((s, r) => s + computedPos.get(r.name).x, 0) / routerScores.length
      : 0;
    const mStart = monCenterX - ((monitors.length - 1) * H_GAP) / 2;
    monitors.forEach((m, idx) => {
      computedPos.set(m.name, { x: mStart + idx * H_GAP, y: 0 });
    });

    // Apply computed positions (respecting user-pinned nodes unless forceReset is true)
    state.devices.forEach(d => {
      if (forceReset) d.pinned = false;
      if (!d.pinned || !Number.isFinite(d.x) || !Number.isFinite(d.y)) {
        const p = computedPos.get(d.name) || { x: 0, y: 0 };
        d.x = p.x;
        d.y = p.y;
        d.vx = 0;
        d.vy = 0;
      }
    });

    // 7. Build faint labelled background group boxes (Buildings + Server)
    const devPosByName = new Map();
    state.devices.forEach(d => devPosByName.set(d.name, d));

    const groups = [];
    buildings.forEach(b => {
      const pts = b.nodes.map(n => devPosByName.get(n)).filter(Boolean);
      if (pts.length === 0) return;
      const minX = Math.min(...pts.map(p => p.x));
      const maxX = Math.max(...pts.map(p => p.x));
      const minY = Math.min(...pts.map(p => p.y));
      const maxY = Math.max(...pts.map(p => p.y));
      groups.push({
        label: b.label,
        x: minX - 64,
        y: minY - 36,
        w: (maxX - minX) + 128,
        h: (maxY - minY) + 92
      });
    });

    if (servers.length > 0) {
      const pts = servers.map(s => devPosByName.get(s.name)).filter(Boolean);
      const minX = Math.min(...pts.map(p => p.x));
      const maxX = Math.max(...pts.map(p => p.x));
      const minY = Math.min(...pts.map(p => p.y));
      const maxY = Math.max(...pts.map(p => p.y));
      groups.push({
        label: 'Server',
        x: minX - 64,
        y: minY - 38,
        w: (maxX - minX) + 128,
        h: (maxY - minY) + 92
      });
    }

    state.liveGroups = groups;
    computeLiveEdgeGeometry();
  }

  function computeLiveEdgeGeometry() {
    state.liveEdgeGeometry = new Map();
    const nodeMap = new Map();
    state.devices.forEach(d => nodeMap.set(d.name, d));

    const placedCosts = []; // [{ x, y }] to prevent overlapping cost pills

    state.links.forEach(l => {
      const u = nodeMap.get(l.a);
      const v = nodeMap.get(l.b);
      if (!u || !v) return;

      const dx = v.x - u.x;
      const dy = v.y - u.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const midX = (u.x + v.x) / 2;
      const midY = (u.y + v.y) / 2;

      // Check whether straight segment (u -> v) passes near any unrelated node (or its label)
      let passesNearUnrelated = false;
      for (const w of state.devices) {
        if (w.name === l.a || w.name === l.b) continue;
        const proj = ((w.x - u.x) * dx + (w.y - u.y) * dy) / (len * len);
        if (proj > 0.06 && proj < 0.94) {
          const dist = pointToSegmentDistance(w.x, w.y, u.x, u.y, v.x, v.y);
          if (dist < 46) {
            passesNearUnrelated = true;
            break;
          }
        }
      }

      let isCurved = false;
      let cpX = midX;
      let cpY = midY;

      if (passesNearUnrelated) {
        isCurved = true;
        // Evaluate perpendicular offsets (+ and -) and choose the one with highest minimum clearance from unrelated nodes
        const candidateOffsets = [-64, 64, -92, 92];
        let bestOffset = -64;
        let bestClearance = -1;

        for (const off of candidateOffsets) {
          const testCpX = midX + nx * off;
          const testCpY = midY + ny * off;
          let minClear = Infinity;
          for (let s = 1; s < 8; s++) {
            const pt = evalQuadBezier(u.x, u.y, testCpX, testCpY, v.x, v.y, s / 8);
            for (const w of state.devices) {
              if (w.name === l.a || w.name === l.b) continue;
              const dNode = Math.hypot(pt.x - w.x, pt.y - w.y);
              if (dNode < minClear) minClear = dNode;
            }
          }
          if (minClear > bestClearance) {
            bestClearance = minClear;
            bestOffset = off;
          }
        }
        cpX = midX + nx * bestOffset;
        cpY = midY + ny * bestOffset;
      }

      // Compute bridge tick position at t = 0.32 (separated from cost badge)
      const tickPt = isCurved
        ? evalQuadBezier(u.x, u.y, cpX, cpY, v.x, v.y, 0.32)
        : { x: u.x + dx * 0.32, y: u.y + dy * 0.32 };

      // Compute non-overlapping cost badge position
      const candidateTs = [0.5, 0.4, 0.6, 0.33, 0.67, 0.25, 0.75];
      let chosenCost = isCurved ? evalQuadBezier(u.x, u.y, cpX, cpY, v.x, v.y, 0.5) : { x: midX, y: midY };

      for (const t of candidateTs) {
        const pt = isCurved ? evalQuadBezier(u.x, u.y, cpX, cpY, v.x, v.y, t) : { x: u.x + dx * t, y: u.y + dy * t };
        const hitsNode = state.devices.some(w => Math.hypot(pt.x - w.x, pt.y - w.y) < 38 || (Math.abs(pt.x - w.x) < 44 && pt.y > w.y + 8 && pt.y < w.y + 44));
        const hitsOtherCost = placedCosts.some(c => Math.abs(pt.x - c.x) < 42 && Math.abs(pt.y - c.y) < 22);
        if (!hitsNode && !hitsOtherCost) {
          chosenCost = pt;
          break;
        }
      }
      placedCosts.push(chosenCost);

      const geom = {
        isCurved,
        cpX,
        cpY,
        costX: chosenCost.x,
        costY: chosenCost.y,
        tickX: tickPt.x,
        tickY: tickPt.y,
        nx,
        ny
      };
      state.liveEdgeGeometry.set(`${l.a}:${l.b}`, geom);
      state.liveEdgeGeometry.set(`${l.b}:${l.a}`, geom);
    });
  }

  function drawRoundedPill(ctx, cx, cy, w, h, r, fill, stroke) {
    const x = cx - w / 2;
    const y = cy - h / 2;
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.rect(x, y, w, h);
    }
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  function renderLiveCanvas(ctx, colors, nodeMap) {
    const { isDark, bgSheet, inkColor, inkMuted, ruleHairline, accentDanger, accentFocus } = colors;
    const liveSt = state.liveState;
    const accentWarn = isDark ? '#EBB036' : '#C47B00';
    const accentOk = isDark ? '#2CB36F' : '#1E9A5A';
    const normalEdgeGrey = isDark ? '#6B7380' : '#8A929E';
    const pillBg = isDark ? '#1D2128' : '#FAFAF7';

    const liveLinkMap = new Map();
    const liveDevMap = new Map();
    const liveRouteEdgeSet = new Set();
    (liveSt.links || []).forEach(ll => {
      liveLinkMap.set(`${ll.a}:${ll.b}`, ll);
      liveLinkMap.set(`${ll.b}:${ll.a}`, ll);
    });
    (liveSt.devices || []).forEach(ld => liveDevMap.set(ld.name, ld));
    const lr = (liveSt.flow && liveSt.flow.route) || [];
    for (let i = 0; i < lr.length - 1; i++) {
      liveRouteEdgeSet.add(`${lr[i]}:${lr[i + 1]}`);
      liveRouteEdgeSet.add(`${lr[i + 1]}:${lr[i]}`);
    }

    // PASS 0: Faint labelled group boxes (Buildings + Server)
    (state.liveGroups || []).forEach(grp => {
      ctx.save();
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(grp.x, grp.y, grp.w, grp.h, 8);
      } else {
        ctx.rect(grp.x, grp.y, grp.w, grp.h);
      }
      ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.025)' : 'rgba(20, 24, 31, 0.028)';
      ctx.fill();
      ctx.strokeStyle = ruleHairline;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = '700 11px Archivo, sans-serif';
      ctx.fillStyle = inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(grp.label.toUpperCase(), grp.x + 10, grp.y + 8);
      ctx.restore();
    });

    // PASS 1: Draw Links FIRST (thin grey normal, blue route, amber congested, red dashed failed)
    state.links.forEach(l => {
      const u = nodeMap.get(l.a);
      const v = nodeMap.get(l.b);
      if (!u || !v) return;

      const geom = state.liveEdgeGeometry.get(`${l.a}:${l.b}`) || {
        isCurved: false, cpX: (u.x + v.x) / 2, cpY: (u.y + v.y) / 2,
        costX: (u.x + v.x) / 2, costY: (u.y + v.y) / 2,
        tickX: u.x + (v.x - u.x) * 0.32, tickY: u.y + (v.y - u.y) * 0.32,
        nx: 0, ny: 1
      };

      const ll = liveLinkMap.get(`${l.a}:${l.b}`);
      const liveStatus = ll ? (state.liveViewMode === 'actual' ? ll.actualStatus : ll.observedStatus) : 'UP';
      const isFailed = liveStatus === 'CUT' || liveStatus === 'DOWN' || liveStatus === 'FLAPPING_DOWN';
      const isCongested = liveStatus === 'CONGESTED' || liveStatus === 'DEGRADED' || liveStatus === 'FLAPPING' || liveStatus === 'FLAPPING_UP';
      const isRoute = liveRouteEdgeSet.has(`${l.a}:${l.b}`) && !isFailed;
      const isBridge = state.bridges.some(b => (b.a === l.a && b.b === l.b) || (b.a === l.b && b.b === l.a));

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(u.x, u.y);
      if (geom.isCurved) {
        ctx.quadraticCurveTo(geom.cpX, geom.cpY, v.x, v.y);
      } else {
        ctx.lineTo(v.x, v.y);
      }
      ctx.lineCap = 'round';

      if (isFailed) {
        ctx.strokeStyle = accentDanger;
        ctx.lineWidth = 3;
        ctx.setLineDash([7, 5]);
      } else if (isRoute) {
        ctx.strokeStyle = accentFocus;
        ctx.lineWidth = 4.5;
      } else if (isCongested) {
        ctx.strokeStyle = accentWarn;
        ctx.lineWidth = 3.5;
        if (liveStatus === 'FLAPPING' || liveStatus === 'FLAPPING_UP') {
          ctx.setLineDash([6, 4]);
        }
      } else {
        ctx.strokeStyle = normalEdgeGrey;
        ctx.lineWidth = 2.5;
      }
      ctx.stroke();
      ctx.restore();

      // Subtle bridge single-track perpendicular tick
      if (isBridge && !isFailed) {
        ctx.save();
        ctx.beginPath();
        const tLen = 7;
        ctx.moveTo(geom.tickX - geom.nx * tLen, geom.tickY - geom.ny * tLen);
        ctx.lineTo(geom.tickX + geom.nx * tLen, geom.tickY + geom.ny * tLen);
        ctx.strokeStyle = inkColor;
        ctx.lineWidth = 1.8;
        ctx.globalAlpha = 0.72;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      }
    });

    // Animated packets along route (still underneath node icons & labels)
    if (liveSt.packets && liveSt.packets.length > 0) {
      liveSt.packets.forEach(pkt => {
        const pPath = pkt.path || [];
        if (pPath.length < 2) return;
        if (pkt.status === 'DELIVERED') {
          const segCount = pPath.length - 1;
          const scaled = state.livePacketPhase * segCount;
          const segIdx = Math.min(segCount - 1, Math.floor(scaled));
          const frac = scaled - segIdx;
          const nA = nodeMap.get(pPath[segIdx]);
          const nB = nodeMap.get(pPath[segIdx + 1]);
          if (nA && nB) {
            const geom = state.liveEdgeGeometry.get(`${pPath[segIdx]}:${pPath[segIdx + 1]}`);
            const pt = (geom && geom.isCurved)
              ? evalQuadBezier(nA.x, nA.y, geom.cpX, geom.cpY, nB.x, nB.y, frac)
              : { x: nA.x + (nB.x - nA.x) * frac, y: nA.y + (nB.y - nA.y) * frac };
            ctx.save();
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 5, 0, 2 * Math.PI);
            ctx.fillStyle = accentFocus;
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 2;
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
        } else if (pkt.status === 'DROPPED' && pkt.dropAt && pkt.dropAt.length === 2) {
          const nA = nodeMap.get(pkt.dropAt[0]);
          const nB = nodeMap.get(pkt.dropAt[1]);
          if (nA && nB) {
            const geom = state.liveEdgeGeometry.get(`${pkt.dropAt[0]}:${pkt.dropAt[1]}`);
            const pt = (geom && geom.isCurved)
              ? evalQuadBezier(nA.x, nA.y, geom.cpX, geom.cpY, nB.x, nB.y, 0.5)
              : { x: (nA.x + nB.x) / 2, y: (nA.y + nB.y) / 2 };
            ctx.save();
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 7 + state.livePacketPhase * 6, 0, 2 * Math.PI);
            ctx.strokeStyle = accentDanger;
            ctx.lineWidth = 2;
            ctx.globalAlpha = 1 - state.livePacketPhase * 0.7;
            ctx.stroke();
            ctx.restore();
          }
        }
      });
    }

    // PASS 2: Draw Nodes NEXT (disc, subtle articulation ring, device glyph)
    state.devices.forEach(d => {
      if (!Number.isFinite(d.x) || !Number.isFinite(d.y)) return;
      const ld = liveDevMap.get(d.name);
      const devType = (ld && ld.type) || d.type || 'router';
      const isMon = ld ? ld.isMonitor : Boolean(d.is_monitor);
      const liveDevStatus = ld ? (state.liveViewMode === 'actual' ? ld.actualStatus : ld.observedStatus) : 'UP';
      const isDown = liveDevStatus === 'DOWN' || liveDevStatus === 'CRASHED';
      const isWarn = liveDevStatus === 'SUSPECT' || liveDevStatus === 'RECOVERING';
      const isSelected = state.selectedElement && state.selectedElement.type === 'node' && state.selectedElement.data.name === d.name;
      const isCritical = state.articulationPoints.includes(d.name);

      // Monitor live heartbeat pulse ring
      if (isMon && liveSt.running) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(d.x, d.y, 19 + state.livePacketPhase * 18, 0, 2 * Math.PI);
        ctx.strokeStyle = accentFocus;
        ctx.lineWidth = 1.6;
        ctx.globalAlpha = Math.max(0, 0.7 * (1 - state.livePacketPhase));
        ctx.stroke();
        ctx.restore();
      }

      // Subtle articulation point marker (faint dashed halo ring)
      if (isCritical) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(d.x, d.y, 21, 0, 2 * Math.PI);
        ctx.strokeStyle = inkMuted;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([3, 3]);
        ctx.globalAlpha = 0.55;
        ctx.stroke();
        ctx.restore();
      }

      // Station disc
      ctx.save();
      ctx.beginPath();
      ctx.arc(d.x, d.y, 15, 0, 2 * Math.PI);
      if (isDown) {
        ctx.fillStyle = bgSheet;
        ctx.strokeStyle = accentDanger;
        ctx.lineWidth = 2.8;
      } else if (isWarn) {
        ctx.fillStyle = isDark ? '#2B2518' : '#FFF8E8';
        ctx.strokeStyle = accentWarn;
        ctx.lineWidth = 2.8;
      } else {
        ctx.fillStyle = isDark ? '#232830' : '#FFFFFF';
        ctx.strokeStyle = isSelected ? accentFocus : (isMon ? accentFocus : accentOk);
        ctx.lineWidth = isSelected ? 3.2 : 2.6;
      }
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Device type glyph or crash X
      if (isDown) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(d.x - 6.5, d.y - 6.5); ctx.lineTo(d.x + 6.5, d.y + 6.5);
        ctx.moveTo(d.x - 6.5, d.y + 6.5); ctx.lineTo(d.x + 6.5, d.y - 6.5);
        ctx.strokeStyle = accentDanger;
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.save();
        ctx.strokeStyle = inkColor;
        ctx.lineWidth = 1.5;
        if (isMon) {
          ctx.beginPath();
          ctx.moveTo(d.x, d.y - 6.5); ctx.lineTo(d.x + 6.5, d.y);
          ctx.lineTo(d.x, d.y + 6.5); ctx.lineTo(d.x - 6.5, d.y);
          ctx.closePath();
          ctx.stroke();
        } else if (devType === 'router') {
          ctx.beginPath();
          ctx.moveTo(d.x - 5.5, d.y); ctx.lineTo(d.x + 5.5, d.y);
          ctx.moveTo(d.x, d.y - 5.5); ctx.lineTo(d.x, d.y + 5.5);
          ctx.stroke();
        } else if (devType === 'switch') {
          ctx.strokeRect(d.x - 5, d.y - 5, 10, 10);
        } else if (devType === 'server') {
          ctx.strokeRect(d.x - 5.5, d.y - 5.5, 11, 4.5);
          ctx.strokeRect(d.x - 5.5, d.y + 1, 11, 4.5);
        } else if (devType === 'access_point') {
          ctx.beginPath();
          ctx.moveTo(d.x, d.y - 5.5); ctx.lineTo(d.x + 5.5, d.y + 4.5); ctx.lineTo(d.x - 5.5, d.y + 4.5);
          ctx.closePath();
          ctx.stroke();
        } else {
          ctx.strokeRect(d.x - 5.5, d.y - 4.5, 11, 7);
          ctx.beginPath(); ctx.moveTo(d.x - 3, d.y + 5); ctx.lineTo(d.x + 3, d.y + 5); ctx.stroke();
        }
        ctx.restore();
      }
    });

    // PASS 3: Draw Edge Costs & Centered Node Labels LAST with solid backgrounds
    state.links.forEach(l => {
      const u = nodeMap.get(l.a);
      const v = nodeMap.get(l.b);
      if (!u || !v) return;
      const geom = state.liveEdgeGeometry.get(`${l.a}:${l.b}`);
      if (!geom) return;

      const ll = liveLinkMap.get(`${l.a}:${l.b}`);
      const liveStatus = ll ? (state.liveViewMode === 'actual' ? ll.actualStatus : ll.observedStatus) : 'UP';
      const dispCost = ll ? (state.liveViewMode === 'actual' ? ll.cost : ll.reportedCost) : l.cost;
      const isFailed = liveStatus === 'CUT' || liveStatus === 'DOWN' || liveStatus === 'FLAPPING_DOWN';
      const isCongested = liveStatus === 'CONGESTED' || liveStatus === 'DEGRADED' || liveStatus === 'FLAPPING' || liveStatus === 'FLAPPING_UP';

      let costText = String(dispCost);
      if (isFailed) costText = 'CUT';
      else if (isCongested) costText = `${dispCost}!`;

      ctx.save();
      ctx.font = '600 10.5px Archivo, sans-serif';
      const tw = ctx.measureText(costText).width;
      const pw = tw + 10;
      const ph = 16;
      drawRoundedPill(ctx, geom.costX, geom.costY, pw, ph, 4, pillBg, ruleHairline);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isFailed ? accentDanger : (isCongested ? accentWarn : inkColor);
      ctx.fillText(costText, geom.costX, geom.costY);
      ctx.restore();
    });

    state.devices.forEach(d => {
      if (!Number.isFinite(d.x) || !Number.isFinite(d.y)) return;
      const ld = liveDevMap.get(d.name);
      const liveDevStatus = ld ? (state.liveViewMode === 'actual' ? ld.actualStatus : ld.observedStatus) : 'UP';
      const isDown = liveDevStatus === 'DOWN' || liveDevStatus === 'CRASHED';
      const isWarn = liveDevStatus === 'SUSPECT' || liveDevStatus === 'RECOVERING';

      // 1. Centered name only directly below node, with small solid background
      ctx.save();
      ctx.font = '600 12px Archivo, sans-serif';
      const nw = ctx.measureText(d.name).width;
      const nameY = d.y + 27;
      drawRoundedPill(ctx, d.x, nameY, nw + 10, 17, 4, pillBg, null);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = inkColor;
      ctx.fillText(d.name, d.x, nameY);
      ctx.restore();

      // 2. Show status text directly under name ONLY when it is not UP
      if (liveDevStatus !== 'UP') {
        let statusTag = liveDevStatus;
        if (state.liveViewMode === 'observed' && ld) {
          if (ld.observedStatus === 'SUSPECT') statusTag = `SUSPECT ${ld.missCount}/3`;
          else if (ld.observedStatus === 'RECOVERING') statusTag = `RECOVER ${ld.okCount}/2`;
          else if (ld.observedStatus === 'DOWN') {
            statusTag = ld.observedRole === 'UNREACHABLE' ? 'UNREACHABLE'
              : (ld.observedRole === 'UNKNOWN' ? 'DOWN (UNKNOWN)' : 'DOWN (CRASH)');
          }
        }
        ctx.save();
        ctx.font = '700 9.5px Archivo, sans-serif';
        const sw = ctx.measureText(statusTag).width;
        const statusY = d.y + 44;
        drawRoundedPill(ctx, d.x, statusY, sw + 10, 15, 3, pillBg, isDown ? accentDanger : accentWarn);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isDown ? accentDanger : (isWarn ? accentWarn : inkMuted);
        ctx.fillText(statusTag, d.x, statusY);
        ctx.restore();
      }
    });
  }

  async function enterLiveMode() {
    state.simulationRunning = false;
    switchDockTab('live-monitor');
    if (el.legendBodyStatic) el.legendBodyStatic.style.display = 'none';
    if (el.legendBodyLive) el.legendBodyLive.style.display = 'flex';
    startPacketAnimLoop();
    try {
      const st = await liveFetch('/api/live/state');
      state.liveAvailable = true;
      el.liveLocalNotice.textContent = 'Simulated network (Local server.py only). Saved topology is never modified.';
      applyLiveState(st, true);
      if (st.running) startLivePolling();
    } catch (err) {
      el.liveLocalNotice.textContent = 'Simulated network runs on local server.py only (unavailable on static host).';
      showToast(err.message, 'error');
    }
  }

  function leaveLiveMode() {
    stopLivePolling();
    stopPacketAnimLoop();
    hideLiveTooltip();
    deselectElement();
    if (el.legendBodyStatic) el.legendBodyStatic.style.display = 'flex';
    if (el.legendBodyLive) el.legendBodyLive.style.display = 'none';
    switchDockTab('results');
    loadNetwork();
  }

  function applyLiveState(st, forceLayout = false) {
    state.liveState = st;
    const devs = st.devices || [];
    const lnks = st.links || [];

    const prevMap = new Map();
    state.devices.forEach(d => {
      if (Number.isFinite(d.x) && Number.isFinite(d.y)) {
        prevMap.set(d.name, { x: d.x, y: d.y, pinned: d.pinned });
      }
    });

    const topologyChanged = forceLayout || state.devices.length !== devs.length || state.links.length !== lnks.length;

    state.devices = devs.map((d, i) => {
      const prev = prevMap.get(d.name);
      return {
        id: i,
        name: d.name,
        type: d.type,
        is_monitor: d.isMonitor,
        degree: lnks.filter(l => l.a === d.name || l.b === d.name).length,
        x: prev ? prev.x : 0,
        y: prev ? prev.y : 0,
        vx: 0,
        vy: 0,
        pinned: (!forceLayout && prev) ? prev.pinned : false,
      };
    });

    state.links = lnks.map(l => ({
      a: l.a,
      b: l.b,
      cost: state.liveViewMode === 'actual' ? l.cost : l.reportedCost,
    }));

    state.bridges = st.bridges || [];
    state.articulationPoints = st.articulation || [];
    state.componentList = state.liveViewMode === 'actual' ? (st.actualComponentList || []) : (st.componentList || []);
    state.components = state.liveViewMode === 'actual' ? (st.actualComponents || 1) : (st.components || 1);

    state.componentColorMap = {};
    state.componentList.forEach((grp, idx) => {
      const col = getComponentColor(idx);
      grp.forEach(n => { state.componentColorMap[n] = col; });
    });

    el.statDevices.textContent = String(state.devices.length);
    el.statLinks.textContent = String(state.links.length);
    el.statComponents.textContent = String(state.components);

    if (topologyChanged && state.devices.length > 0) {
      el.emptyState.style.display = 'none';
      computeLiveTieredLayout(forceLayout);
      resizeCanvas();
    } else if (state.devices.length > 0 && state.liveEdgeGeometry.size === 0) {
      computeLiveTieredLayout(false);
    }

    renderLiveUI(st);
    render();
  }

  function populateLiveDropdowns(st) {
    const devNames = (st.devices || []).map(d => d.name);
    const nonMonNames = (st.devices || []).filter(d => !d.isMonitor).map(d => d.name);
    const linkItems = (st.links || []).map(l => ({ value: `${l.a}:${l.b}`, text: `${l.a} to ${l.b} (${l.baseLatency}ms)` }));

    function syncSel(sel, items, chosenVal) {
      if (!sel) return;
      const cur = chosenVal || sel.value;
      sel.innerHTML = '';
      items.forEach(it => {
        const val = typeof it === 'object' ? it.value : it;
        const txt = typeof it === 'object' ? it.text : it;
        const opt = safeElem('option', { value: val, text: txt });
        if (val === cur) opt.selected = true;
        sel.appendChild(opt);
      });
    }

    const flow = st.flow || {};
    syncSel(el.liveFlowSrc, devNames, flow.src);
    syncSel(el.liveFlowDst, devNames, flow.dst);
    syncSel(el.liveFaultDevice, nonMonNames);
    syncSel(el.liveFaultLink, linkItems);
    syncSel(el.liveBackupA, devNames);
    syncSel(el.liveBackupB, devNames);
    if (el.liveBackupB.options.length > 1 && el.liveBackupB.value === el.liveBackupA.value) {
      el.liveBackupB.selectedIndex = 1;
    }
  }

  function renderLiveUI(st) {
    el.liveTickReadout.textContent = `t = ${st.tick}s${st.running ? ' (LIVE)' : ' (PAUSED)'}`;
    el.liveSeed.value = String(st.seed);
    el.liveSpeed.value = String(st.speedMs);
    el.liveSpeedLabel.textContent = String(st.speedMs);
    el.liveRandomFaults.checked = Boolean(st.randomFaults);

    el.algoIndicatorDot.style.backgroundColor = (st.alerts && st.alerts.length > 0)
      ? 'var(--accent-danger)' : 'var(--accent-success)';
    el.algoStatusText.textContent = (st.alerts && st.alerts.length > 0)
      ? `${st.alerts.length} alert(s) active` : `Simulated t=${st.tick}s`;

    populateLiveDropdowns(st);

    // Metrics
    const m = st.metrics || {};
    el.metricUptime.textContent = `${m.uptimePct !== undefined ? m.uptimePct : 100}%`;
    el.metricLoss.textContent = `${m.packetLossPct !== undefined ? m.packetLossPct : 0}%`;
    el.metricLatency.textContent = `${m.avgLatencyMs !== undefined ? m.avgLatencyMs : 0}ms`;
    el.metricDetect.textContent = m.detectionTimeS != null ? `${m.detectionTimeS}s` : '--';
    el.metricRecover.textContent = m.recoveryTimeS != null ? `${m.recoveryTimeS}s` : '--';

    const fl = st.flow || {};
    if (fl.route && fl.route.length > 1) {
      el.liveRouteSummary.textContent = `Route: ${fl.route.join(' -> ')} (cost ${fl.cost}${fl.converging ? ', converging...' : ''})`;
    } else if (fl.src && fl.dst) {
      el.liveRouteSummary.textContent = `Route: ${fl.src} -> ${fl.dst} UNREACHABLE`;
    }

    // Weak-point warnings
    el.liveWeakWarnings.innerHTML = '';
    const warns = st.weakWarnings || [];
    if (warns.length === 0) {
      el.liveWeakWarnings.appendChild(safeElem('span', { className: 'empty-ticket-hint', text: 'No bridges or single points of failure detected.' }));
    } else {
      warns.slice(0, 6).forEach(w => {
        el.liveWeakWarnings.appendChild(safeElem('div', { className: 'weak-warning-item', text: w }));
      });
    }

    // Alerts ranked by C Max-Heap
    const alerts = st.alerts || [];
    el.liveAlertCount.textContent = `${alerts.length} active`;
    el.liveAlertsList.innerHTML = '';
    if (alerts.length === 0) {
      el.liveAlertsList.appendChild(safeElem('span', { className: 'empty-ticket-hint', text: 'No active alerts. Network healthy.' }));
    } else {
      alerts.forEach(a => {
        const row = safeElem('div', { className: `alert-row sev-${a.severity}` }, [
          safeElem('span', { className: 'alert-sev-tag', text: a.severityLabel || `S${a.severity}` }),
          safeElem('span', { className: 'alert-tick', text: `t=${a.tick}s` }),
          safeElem('span', { className: 'alert-msg', text: `${a.rootCause} — ${a.message}` })
        ]);
        el.liveAlertsList.appendChild(row);
      });
    }

    if (st.comparison) {
      renderComparisonCard(st.comparison);
    }

    renderDsaInspector(st);
  }

  function renderComparisonCard(comp) {
    if (!comp || !comp.before || !comp.after) return;
    el.liveComparisonBox.style.display = 'block';
    el.liveComparisonBox.innerHTML = '';
    el.liveComparisonBox.appendChild(safeElem('div', {
      style: 'font-weight:700; margin-bottom:4px;',
      text: `Before vs After Backup (seed ${comp.seed})`
    }));
    el.liveComparisonBox.appendChild(safeElem('div', {
      style: 'color:var(--accent-danger);',
      text: `Before: ${comp.before.unreachableCount} unreachable, ${comp.before.components} island(s), route ${comp.before.routeAlive ? 'UP' : 'BROKEN'}`
    }));
    el.liveComparisonBox.appendChild(safeElem('div', {
      style: 'color:var(--accent-success); margin-top:2px;',
      text: `After: ${comp.after.unreachableCount} unreachable, ${comp.after.components} island(s), route ${comp.after.routeAlive ? (comp.after.routePath || []).join('->') : 'BROKEN'}`
    }));
  }

  function renderDsaInspector(st) {
    const events = st.dsaEvents || [];
    el.dsaEventList.innerHTML = '';
    if (events.length === 0) {
      el.dsaEventList.appendChild(safeElem('span', { className: 'empty-ticket-hint', text: 'No events yet.' }));
      return;
    }

    if (!state.dsaInspectorPaused || state.dsaSelectedSeq === null) {
      state.dsaSelectedSeq = events[events.length - 1].seq;
    }

    let selectedEv = events.find(e => e.seq === state.dsaSelectedSeq) || events[events.length - 1];
    events.slice().reverse().forEach(ev => {
      const btn = safeElem('button', {
        className: `dsa-event-btn ${ev.seq === selectedEv.seq ? 'active' : ''}`,
        onClick: () => {
          state.dsaInspectorPaused = true;
          el.btnDsaPause.textContent = 'Resume';
          state.dsaSelectedSeq = ev.seq;
          renderDsaInspector(state.liveState);
        }
      }, [
        safeElem('span', { text: `[t=${ev.tick}s] ${ev.event}` }),
        safeElem('span', { style: 'color:var(--color-ink-muted);', text: ev.algorithm.split(' ')[0] })
      ]);
      el.dsaEventList.appendChild(btn);
    });

    el.dsaDetailAlgo.textContent = selectedEv.algorithm;
    el.dsaDetailComplexity.textContent = selectedEv.complexity;
    el.dsaDetailWhy.textContent = selectedEv.why;
    el.dsaDetailState.textContent = JSON.stringify(selectedEv.state, null, 2);
  }

  async function injectLiveFault(payload) {
    try {
      const st = await liveFetch('/api/live/fault', payload);
      applyLiveState(st);
      if (st.message) showToast(st.message, 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // Live Mode Event Listeners
  document.querySelectorAll('input[name="live-view-mode"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      state.liveViewMode = e.target.value;
      if (state.liveState) applyLiveState(state.liveState);
    });
  });

  el.btnLiveLoadCampus.addEventListener('click', async () => {
    try {
      const st = await liveFetch('/api/live/init', {
        source: 'campus',
        seed: parseInt(el.liveSeed.value || '42', 10),
        randomFaults: el.liveRandomFaults.checked
      });
      el.liveComparisonBox.style.display = 'none';
      applyLiveState(st, true);
      showToast('Campus network loaded into Simulated network', 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  el.btnLiveUseBuild.addEventListener('click', async () => {
    try {
      const st = await liveFetch('/api/live/init', {
        source: 'current',
        seed: parseInt(el.liveSeed.value || '42', 10),
        randomFaults: el.liveRandomFaults.checked
      });
      el.liveComparisonBox.style.display = 'none';
      applyLiveState(st, true);
      showToast('Cloned Build topology into Simulated network', 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  if (el.btnLiveResetLayout) {
    el.btnLiveResetLayout.addEventListener('click', () => {
      if (state.activeTask !== 'live') return;
      computeLiveTieredLayout(true);
      autoFitGraph();
      showToast('Tiered layout restored', 'info');
    });
  }

  el.btnLiveCampusDemo.addEventListener('click', async () => {
    try {
      const st = await liveFetch('/api/live/campus-demo', {});
      switchDockTab('live-monitor');
      applyLiveState(st, true);
      showToast(st.message || 'Campus demo completed', 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  el.btnLiveStart.addEventListener('click', async () => {
    try {
      const st = await liveFetch('/api/live/control', {
        action: 'start',
        seed: parseInt(el.liveSeed.value || '42', 10),
        speedMs: parseInt(el.liveSpeed.value || '1000', 10),
        randomFaults: el.liveRandomFaults.checked,
        flowSrc: el.liveFlowSrc.value,
        flowDst: el.liveFlowDst.value
      });
      applyLiveState(st);
      startLivePolling();
    } catch (err) { showToast(err.message, 'error'); }
  });

  el.btnLivePause.addEventListener('click', async () => {
    stopLivePolling();
    try {
      const st = await liveFetch('/api/live/control', { action: 'pause' });
      applyLiveState(st);
    } catch (err) { showToast(err.message, 'error'); }
  });

  el.btnLiveStep.addEventListener('click', async () => {
    stopLivePolling();
    try {
      const st = await liveFetch('/api/live/control', {
        action: 'step',
        speedMs: parseInt(el.liveSpeed.value || '1000', 10),
        randomFaults: el.liveRandomFaults.checked,
        flowSrc: el.liveFlowSrc.value,
        flowDst: el.liveFlowDst.value
      });
      applyLiveState(st);
    } catch (err) { showToast(err.message, 'error'); }
  });

  el.btnLiveReset.addEventListener('click', async () => {
    stopLivePolling();
    try {
      const st = await liveFetch('/api/live/control', {
        action: 'reset',
        seed: parseInt(el.liveSeed.value || '42', 10)
      });
      el.liveComparisonBox.style.display = 'none';
      applyLiveState(st);
      showToast('Simulated network reset', 'info');
    } catch (err) { showToast(err.message, 'error'); }
  });

  el.liveSpeed.addEventListener('input', async (e) => {
    const val = parseInt(e.target.value, 10);
    el.liveSpeedLabel.textContent = String(val);
    try {
      await liveFetch('/api/live/control', { action: 'config', speedMs: val });
    } catch (err) { }
  });

  el.liveRandomFaults.addEventListener('change', async () => {
    try {
      const st = await liveFetch('/api/live/control', {
        action: 'config',
        randomFaults: el.liveRandomFaults.checked
      });
      applyLiveState(st);
    } catch (err) { }
  });

  el.liveFlowSrc.addEventListener('change', async () => {
    try {
      const st = await liveFetch('/api/live/control', {
        action: 'config',
        flowSrc: el.liveFlowSrc.value,
        flowDst: el.liveFlowDst.value
      });
      applyLiveState(st);
    } catch (err) { }
  });

  el.liveFlowDst.addEventListener('change', async () => {
    try {
      const st = await liveFetch('/api/live/control', {
        action: 'config',
        flowSrc: el.liveFlowSrc.value,
        flowDst: el.liveFlowDst.value
      });
      applyLiveState(st);
    } catch (err) { }
  });

  el.liveFaultType.addEventListener('change', () => {
    const isDev = el.liveFaultType.value === 'device_crash';
    el.liveFaultDeviceWrap.style.display = isDev ? 'block' : 'none';
    el.liveFaultLinkWrap.style.display = isDev ? 'none' : 'block';
  });

  el.btnLiveInjectFault.addEventListener('click', () => {
    const ftype = el.liveFaultType.value;
    if (ftype === 'device_crash') {
      injectLiveFault({ type: ftype, name: el.liveFaultDevice.value });
    } else {
      const [a, b] = (el.liveFaultLink.value || '').split(':');
      if (a && b) injectLiveFault({ type: ftype, a, b, penalty: 50 });
    }
  });

  el.btnLiveRepairAll.addEventListener('click', () => {
    injectLiveFault({ type: 'repair', scope: 'all' });
  });

  el.btnLiveAddBackup.addEventListener('click', async () => {
    try {
      const st = await liveFetch('/api/live/backup', {
        a: el.liveBackupA.value,
        b: el.liveBackupB.value,
        latency: parseInt(el.liveBackupLat.value || '6', 10)
      });
      applyLiveState(st, true);
      showToast(st.message || 'Backup link added', 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  el.btnLiveReplay.addEventListener('click', async () => {
    try {
      const st = await liveFetch('/api/live/replay', {});
      switchDockTab('live-monitor');
      applyLiveState(st);
      showToast(st.message || 'Fault replayed', 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  el.btnDsaPause.addEventListener('click', () => {
    state.dsaInspectorPaused = !state.dsaInspectorPaused;
    el.btnDsaPause.textContent = state.dsaInspectorPaused ? 'Resume' : 'Pause';
    if (state.liveState) renderDsaInspector(state.liveState);
  });

  el.btnDsaPrev.addEventListener('click', () => {
    if (!state.liveState || !(state.liveState.dsaEvents || []).length) return;
    const events = state.liveState.dsaEvents;
    state.dsaInspectorPaused = true;
    el.btnDsaPause.textContent = 'Resume';
    const idx = events.findIndex(e => e.seq === state.dsaSelectedSeq);
    const prevIdx = idx > 0 ? idx - 1 : 0;
    state.dsaSelectedSeq = events[prevIdx].seq;
    renderDsaInspector(state.liveState);
  });

  el.btnDsaNext.addEventListener('click', () => {
    if (!state.liveState || !(state.liveState.dsaEvents || []).length) return;
    const events = state.liveState.dsaEvents;
    state.dsaInspectorPaused = true;
    el.btnDsaPause.textContent = 'Resume';
    const idx = events.findIndex(e => e.seq === state.dsaSelectedSeq);
    const nextIdx = (idx >= 0 && idx + 1 < events.length) ? idx + 1 : events.length - 1;
    state.dsaSelectedSeq = events[nextIdx].seq;
    renderDsaInspector(state.liveState);
  });

  // --- Light / Dark Theme ---
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);

    if (theme === 'dark') {
      el.themeIcon.innerHTML = `
        <svg class="icon-moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
        </svg>`;
    } else {
      el.themeIcon.innerHTML = `
        <svg class="icon-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <circle cx="12" cy="12" r="5"></circle>
          <line x1="12" y1="1" x2="12" y2="3"></line>
          <line x1="12" y1="21" x2="12" y2="23"></line>
          <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
          <line x1="1" y1="12" x2="3" y2="12"></line>
          <line x1="21" y1="12" x2="23" y2="12"></line>
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
        </svg>`;
    }

    if (state.componentList.length > 0) {
      state.componentColorMap = {};
      state.componentList.forEach((group, idx) => {
        const color = getComponentColor(idx);
        group.forEach(name => {
          state.componentColorMap[name] = color;
        });
      });
    }

    render();
  }

  el.btnThemeToggle.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  // --- App Initialization ---
  function init() {
    applyTheme('light');
    setupCanvasEvents();
    loadNetwork();
    logEvent('Network Connectivity Analyzer 2D initialized.', 'info');
  }

  window.addEventListener('DOMContentLoaded', init);

})();
