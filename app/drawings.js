'use strict';

/**
 * ChartDrawingEngine — TradingView & NinjaTrader 8-style interactive charting &
 * order-flow drawing suite for BrainFootprintChart.
 *
 * Supports:
 *  - Cursor / Select (+ Shift+Drag quick order-flow Ruler)
 *  - Lines & Channels: Trend Line, Ray, Extended Line, Horizontal Line,
 *    Horizontal Ray, Vertical Line, Parallel Channel (3-pt)
 *  - Fibonacci: Fib Retracement (with Golden Pocket), Trend-Based Fib Extension (3-pt)
 *  - OrderFlow & Measure: Fixed Range Volume Profile (FRVP from real footprints),
 *    Anchored VWAP (+ ±1σ / ±2σ bands), Order-Flow Ruler (pts, ticks, %, bars, time, vol, delta)
 *  - Trade Planner: Long Position (Buy) & Short Position (Sell) with independent
 *    Entry / SL / TP / Width handles, NQ ($20/pt) & MNQ ($2/pt) dollar math,
 *    live bar-by-bar outcome evaluation, and one-click Trade Ledger logging
 *  - Shapes & Annotations: Supply/Demand Zone Rectangle, Arrow Marker, Text Callout
 *  - Utilities: OHLC Magnet, Stay in Drawing Mode, Lock All, Hide All,
 *    50-step Undo/Redo, per-session localStorage persistence
 */
(function () {
  const TICK_SIZE = 0.25;
  const SNAP_RADIUS_PX = 34;
  const HANDLE_RADIUS = 5;
  const HIT_TOLERANCE_PX = 8;
  const MAX_HISTORY = 50;

  const STORAGE_PREFIX = 'ofb_drawings_v1::';
  const PREFS_KEY = 'ofb_drawPrefs_v1';

  const DEFAULT_COLORS = [
    '#2ea0ff', // Accent blue
    '#26c6a0', // Bull teal
    '#ef5350', // Bear red
    '#f5b942', // Amber / POC / Gold
    '#b088f3', // Purple / Effort
    '#f97316', // Orange
    '#e2ecf7', // Crisp white-slate
    '#8496ad'  // Muted slate
  ];

  const FIB_RETRACE_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
  const FIB_RETRACE_EXT_LEVELS = [-0.272, 0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618];
  const FIB_EXT_LEVELS = [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618, 2.0, 2.618];

  const FIB_LEVEL_COLORS = {
    '-0.272': '#b088f3',
    '0': '#8496ad',
    '0.236': '#64b5f6',
    '0.382': '#26c6a0',
    '0.5': '#f5b942',
    '0.618': '#ffd166',
    '0.786': '#f97316',
    '1': '#8496ad',
    '1.272': '#2ea0ff',
    '1.618': '#b088f3',
    '2': '#ef5350',
    '2.618': '#ff7b78'
  };

  // Crisp 18x18 inline SVGs for the left vertical drawing rail & flyouts
  const ICONS = {
    cursor: '<svg viewBox="0 0 18 18"><path d="M9 2v14M2 9h14" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2.5 2"/><circle cx="9" cy="9" r="1.5" fill="currentColor"/></svg>',
    trendline: '<svg viewBox="0 0 18 18"><line x1="3.5" y1="14.5" x2="14.5" y2="3.5" stroke="currentColor" stroke-width="1.5"/><circle cx="3.5" cy="14.5" r="2" fill="currentColor"/><circle cx="14.5" cy="3.5" r="2" fill="currentColor"/></svg>',
    ray: '<svg viewBox="0 0 18 18"><line x1="3" y1="15" x2="16" y2="2" stroke="currentColor" stroke-width="1.5"/><circle cx="3.5" cy="14.5" r="2" fill="currentColor"/><path d="M12.5 2H16v3.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    extline: '<svg viewBox="0 0 18 18"><line x1="1.5" y1="16.5" x2="16.5" y2="1.5" stroke="currentColor" stroke-width="1.4"/><circle cx="6" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="6" r="1.8" fill="currentColor"/></svg>',
    hline: '<svg viewBox="0 0 18 18"><line x1="2" y1="9" x2="16" y2="9" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2" fill="currentColor"/></svg>',
    hray: '<svg viewBox="0 0 18 18"><line x1="4" y1="9" x2="16" y2="9" stroke="currentColor" stroke-width="1.5"/><circle cx="4" cy="9" r="2" fill="currentColor"/><path d="M13 6.5L16 9l-3 2.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    vline: '<svg viewBox="0 0 18 18"><line x1="9" y1="2" x2="9" y2="16" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2" fill="currentColor"/></svg>',
    channel: '<svg viewBox="0 0 18 18"><line x1="2.5" y1="11.5" x2="13.5" y2="2.5" stroke="currentColor" stroke-width="1.4"/><line x1="4.5" y1="15.5" x2="15.5" y2="6.5" stroke="currentColor" stroke-width="1.4"/><line x1="3.5" y1="13.5" x2="14.5" y2="4.5" stroke="currentColor" stroke-width="1" stroke-dasharray="2 2"/></svg>',
    fibRetrace: '<svg viewBox="0 0 18 18"><line x1="2.5" y1="3.5" x2="15.5" y2="3.5" stroke="currentColor" stroke-width="1.4"/><line x1="2.5" y1="7.2" x2="15.5" y2="7.2" stroke="currentColor" stroke-width="1.2" opacity="0.75"/><line x1="2.5" y1="10.8" x2="15.5" y2="10.8" stroke="currentColor" stroke-width="1.2" opacity="0.75"/><line x1="2.5" y1="14.5" x2="15.5" y2="14.5" stroke="currentColor" stroke-width="1.4"/></svg>',
    fibExt: '<svg viewBox="0 0 18 18"><polyline points="2.5,14 7.5,5.5 11,10.5" fill="none" stroke="currentColor" stroke-width="1.4"/><line x1="11" y1="4" x2="16" y2="4" stroke="currentColor" stroke-width="1.4"/><line x1="11" y1="7.5" x2="16" y2="7.5" stroke="currentColor" stroke-width="1.2"/><line x1="11" y1="11" x2="16" y2="11" stroke="currentColor" stroke-width="1.2"/></svg>',
    frvp: '<svg viewBox="0 0 18 18"><rect x="2.5" y="2.5" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2 1.5"/><rect x="3.5" y="4" width="5" height="2" fill="currentColor" opacity="0.75"/><rect x="3.5" y="7" width="9.5" height="2" fill="#f5b942"/><rect x="3.5" y="10" width="7" height="2" fill="currentColor" opacity="0.75"/><rect x="3.5" y="13" width="4" height="1.6" fill="currentColor" opacity="0.55"/></svg>',
    avwap: '<svg viewBox="0 0 18 18"><circle cx="3.5" cy="13.5" r="2" fill="currentColor"/><path d="M3.5 13.5C6.5 12 9 7.5 15.5 5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 13.5C7 9.5 10 5 15.5 2.5" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="2 2" opacity="0.65"/><path d="M3.5 13.5C7 14 10.5 10.5 15.5 8" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="2 2" opacity="0.65"/></svg>',
    ruler: '<svg viewBox="0 0 18 18"><rect x="2.5" y="6" width="13" height="6" rx="1" transform="rotate(-35 9 9)" fill="none" stroke="currentColor" stroke-width="1.3"/><line x1="6.5" y1="10.2" x2="7.8" y2="12" stroke="currentColor" stroke-width="1.1"/><line x1="9" y1="8.4" x2="10.3" y2="10.2" stroke="currentColor" stroke-width="1.1"/><line x1="11.5" y1="6.6" x2="12.8" y2="8.4" stroke="currentColor" stroke-width="1.1"/></svg>',
    longPos: '<svg viewBox="0 0 18 18"><rect x="3" y="3" width="12" height="6" fill="rgba(38,198,160,0.35)" stroke="#26c6a0" stroke-width="1.2"/><rect x="3" y="9" width="12" height="6" fill="rgba(239,83,80,0.28)" stroke="#ef5350" stroke-width="1.2"/><line x1="2.5" y1="9" x2="15.5" y2="9" stroke="#dce6f2" stroke-width="1.4"/></svg>',
    shortPos: '<svg viewBox="0 0 18 18"><rect x="3" y="3" width="12" height="6" fill="rgba(239,83,80,0.28)" stroke="#ef5350" stroke-width="1.2"/><rect x="3" y="9" width="12" height="6" fill="rgba(38,198,160,0.35)" stroke="#26c6a0" stroke-width="1.2"/><line x1="2.5" y1="9" x2="15.5" y2="9" stroke="#dce6f2" stroke-width="1.4"/></svg>',
    rect: '<svg viewBox="0 0 18 18"><rect x="3" y="4.5" width="12" height="9" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.4"/><line x1="3" y1="9" x2="15" y2="9" stroke="currentColor" stroke-width="1" stroke-dasharray="2 2" opacity="0.7"/></svg>',
    arrow: '<svg viewBox="0 0 18 18"><line x1="3.5" y1="14.5" x2="14" y2="4" stroke="currentColor" stroke-width="1.5"/><polygon points="15,3 9.5,4.2 13.8,8.5" fill="currentColor"/></svg>',
    text: '<svg viewBox="0 0 18 18"><path d="M4 4.5h10M9 4.5v9.5M6.5 14h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    magnet: '<svg viewBox="0 0 18 18"><path d="M5 4v5a4 4 0 0 0 8 0V4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><line x1="4" y1="6.5" x2="6" y2="6.5" stroke="currentColor" stroke-width="1.8"/><line x1="12" y1="6.5" x2="14" y2="6.5" stroke="currentColor" stroke-width="1.8"/></svg>',
    stay: '<svg viewBox="0 0 18 18"><path d="M6.2 9.8a2.6 2.6 0 1 1 0-1.6c1.5 0 3.2 4 5.6 4a2.6 2.6 0 1 0 0-5.2c-2.4 0-4.1 4-5.6 4z" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    lock: '<svg viewBox="0 0 18 18"><rect x="4" y="8" width="10" height="7" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.5 8V6a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    eye: '<svg viewBox="0 0 18 18"><path d="M2 9s2.8-4.5 7-4.5S16 9 16 9s-2.8 4.5-7 4.5S2 9 2 9z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="9" cy="9" r="2" fill="currentColor"/></svg>',
    eyeOff: '<svg viewBox="0 0 18 18"><path d="M2 9s2.8-4.5 7-4.5S16 9 16 9s-2.8 4.5-7 4.5S2 9 2 9z" fill="none" stroke="currentColor" stroke-width="1.3" opacity="0.55"/><line x1="3" y1="15" x2="15" y2="3" stroke="currentColor" stroke-width="1.5"/></svg>',
    undo: '<svg viewBox="0 0 18 18"><path d="M6 7H12a3.5 3.5 0 1 1 0 7H8.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><polyline points="8,4.5 5.5,7 8,9.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    redo: '<svg viewBox="0 0 18 18"><path d="M12 7H6a3.5 3.5 0 1 0 0 7h3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><polyline points="10,4.5 12.5,7 10,9.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    trash: '<svg viewBox="0 0 18 18"><path d="M3.5 5h11M7 5V3.5h4V5M5 5l.7 9.5h6.6L13 5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  const TOOLS = {
    cursor:     { id: 'cursor',     group: 'cursor',    name: 'Cursor / Select',              short: 'Cursor',   shortcut: 'Esc',   anchors: 0, icon: ICONS.cursor },
    trendline:  { id: 'trendline',  group: 'lines',     name: 'Trend Line',                   short: 'Trend',    shortcut: 'Alt+T', anchors: 2, defaultColor: '#2ea0ff', icon: ICONS.trendline },
    ray:        { id: 'ray',        group: 'lines',     name: 'Ray',                          short: 'Ray',      shortcut: '',      anchors: 2, defaultColor: '#2ea0ff', icon: ICONS.ray },
    extline:    { id: 'extline',    group: 'lines',     name: 'Extended Line',                short: 'Ext Line', shortcut: '',      anchors: 2, defaultColor: '#2ea0ff', icon: ICONS.extline },
    hline:      { id: 'hline',      group: 'lines',     name: 'Horizontal Line',              short: 'H-Line',   shortcut: 'Alt+H', anchors: 1, defaultColor: '#f5b942', icon: ICONS.hline },
    hray:       { id: 'hray',       group: 'lines',     name: 'Horizontal Ray',               short: 'H-Ray',    shortcut: '',      anchors: 1, defaultColor: '#f5b942', icon: ICONS.hray },
    vline:      { id: 'vline',      group: 'lines',     name: 'Vertical Line',                short: 'V-Line',   shortcut: '',      anchors: 1, defaultColor: '#8496ad', icon: ICONS.vline },
    channel:    { id: 'channel',    group: 'lines',     name: 'Parallel Channel',             short: 'Channel',  shortcut: '',      anchors: 3, defaultColor: '#2ea0ff', icon: ICONS.channel },
    fibRetrace: { id: 'fibRetrace', group: 'fibs',      name: 'Fib Retracement',              short: 'Fib Ret',  shortcut: 'Alt+F', anchors: 2, defaultColor: '#f5b942', icon: ICONS.fibRetrace },
    fibExt:     { id: 'fibExt',     group: 'fibs',      name: 'Trend-Based Fib Extension',    short: 'Fib Ext',  shortcut: '',      anchors: 3, defaultColor: '#b088f3', icon: ICONS.fibExt },
    frvp:       { id: 'frvp',       group: 'orderflow', name: 'Fixed Range Volume Profile',   short: 'FRVP',     shortcut: 'Alt+V', anchors: 2, defaultColor: '#2ea0ff', icon: ICONS.frvp },
    avwap:      { id: 'avwap',      group: 'orderflow', name: 'Anchored VWAP',                short: 'AVWAP',    shortcut: 'Alt+A', anchors: 1, defaultColor: '#f5b942', icon: ICONS.avwap },
    ruler:      { id: 'ruler',      group: 'orderflow', name: 'Order-Flow Ruler / Measure',   short: 'Ruler',    shortcut: 'Alt+R', anchors: 2, defaultColor: '#2ea0ff', icon: ICONS.ruler },
    longPos:    { id: 'longPos',    group: 'trade',     name: 'Long Position (Buy R:R)',      short: 'Long',     shortcut: 'Alt+L', anchors: 1, defaultColor: '#26c6a0', icon: ICONS.longPos },
    shortPos:   { id: 'shortPos',   group: 'trade',     name: 'Short Position (Sell R:R)',    short: 'Short',    shortcut: 'Alt+S', anchors: 1, defaultColor: '#ef5350', icon: ICONS.shortPos },
    rect:       { id: 'rect',       group: 'shapes',    name: 'Supply / Demand Zone',         short: 'Zone',     shortcut: '',      anchors: 2, defaultColor: '#2ea0ff', icon: ICONS.rect },
    arrow:      { id: 'arrow',      group: 'shapes',    name: 'Arrow Marker',                 short: 'Arrow',    shortcut: '',      anchors: 2, defaultColor: '#f5b942', icon: ICONS.arrow },
    text:       { id: 'text',       group: 'shapes',    name: 'Text / Price Callout',         short: 'Text',     shortcut: '',      anchors: 1, defaultColor: '#dce6f2', icon: ICONS.text }
  };

  const GROUPS = [
    { id: 'cursor',    label: 'Cursor',              tools: ['cursor'] },
    { id: 'lines',     label: 'Lines & Channels',    tools: ['trendline', 'ray', 'extline', 'hline', 'hray', 'vline', 'channel'] },
    { id: 'fibs',      label: 'Fibonacci',           tools: ['fibRetrace', 'fibExt'] },
    { id: 'orderflow', label: 'OrderFlow & Measure', tools: ['frvp', 'avwap', 'ruler'] },
    { id: 'trade',     label: 'Buy / Sell Planner',  tools: ['longPos', 'shortPos'] },
    { id: 'shapes',    label: 'Zones & Notes',       tools: ['rect', 'arrow', 'text'] }
  ];

  function uid() {
    return 'drw_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function snapTick(price) {
    return Math.round(Number(price) / TICK_SIZE) * TICK_SIZE;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function hexToRgba(hex, alpha) {
    if (!hex || typeof hex !== 'string') return `rgba(46,160,255,${alpha})`;
    const clean = hex.replace('#', '').trim();
    if (clean.length === 3) {
      const r = parseInt(clean[0] + clean[0], 16);
      const g = parseInt(clean[1] + clean[1], 16);
      const b = parseInt(clean[2] + clean[2], 16);
      return `rgba(${r},${g},${b},${alpha})`;
    }
    if (clean.length >= 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r},${g},${b},${alpha})`;
      }
    }
    return `rgba(46,160,255,${alpha})`;
  }

  function distPointToSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 <= 1e-6) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / len2;
    t = clamp(t, 0, 1);
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function distPointToLine(px, py, x1, y1, x2, y2, rayOnly = false) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 <= 1e-6) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / len2;
    if (rayOnly && t < 0) t = 0;
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function fmtDuration(ms) {
    const abs = Math.abs(Number(ms) || 0);
    const totalSec = Math.round(abs / 1000);
    if (totalSec < 60) return `${totalSec}s`;
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins < 60) return secs ? `${mins}m ${secs}s` : `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    return `${hrs}h ${String(remM).padStart(2, '0')}m`;
  }

  function fmtCompact(n) {
    const abs = Math.abs(n);
    if (abs >= 1000000) return (n / 1000000).toFixed(2) + 'M';
    if (abs >= 10000) return (n / 1000).toFixed(1) + 'K';
    if (abs >= 1000) return (n / 1000).toFixed(2) + 'K';
    return String(Math.round(n));
  }

  function fmtDollars(val) {
    const sign = val >= 0 ? '+' : '-';
    return `${sign}$${Math.abs(val).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  }

  function applyLineDash(ctx, lineStyle) {
    if (lineStyle === 'dashed') ctx.setLineDash([6, 4]);
    else if (lineStyle === 'dotted') ctx.setLineDash([2, 3]);
    else ctx.setLineDash([]);
  }

  class ChartDrawingEngine {
    constructor(chart, callbacks = {}) {
      this.chart = chart;
      this.cb = callbacks;

      this.sessionKey = null;
      this.drawings = [];
      this.selectedId = null;
      this.hoverId = null;
      this.hoverHandle = null;

      this.activeTool = 'cursor';
      this.draft = null;           // Drawing currently being placed
      this.quickRuler = null;      // Temporary Shift+Drag ruler (not persisted unless Ruler tool used)
      this.dragState = null;       // Active drag of handle or whole drawing
      this.magnetSnap = null;      // Current { x, y, price, barIdx, label } magnet indicator
      this._suppressNextClick = false;

      // Per-session Undo / Redo stacks
      this.undoStack = [];
      this.redoStack = [];

      // Preferences persisted across sessions
      this.prefs = this._loadPrefs();

      // Lightweight memoization for FRVP & AVWAP calculations
      this._calcCache = new Map();
    }

    _loadPrefs() {
      const defaults = {
        magnet: false,
        stayInDrawing: false,
        lockAll: false,
        hideAll: false,
        instrument: 'NQ',
        contracts: 1,
        defaultStopPts: 12,
        defaultTargetPts: 20,
        lastToolByGroup: {
          cursor: 'cursor',
          lines: 'trendline',
          fibs: 'fibRetrace',
          orderflow: 'frvp',
          trade: 'longPos',
          shapes: 'rect'
        }
      };
      try {
        const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
        if (raw && typeof raw === 'object') {
          return {
            ...defaults,
            ...raw,
            lastToolByGroup: { ...defaults.lastToolByGroup, ...(raw.lastToolByGroup || {}) }
          };
        }
      } catch {}
      return defaults;
    }

    _savePrefs() {
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
      } catch {}
    }

    _notify() {
      this.cb.onStateChange?.(this.getUIState());
      this.chart?.requestDraw?.();
    }

    getUIState() {
      const sel = this.getSelected();
      return {
        activeTool: this.activeTool,
        selectedId: this.selectedId,
        selectedDrawing: sel,
        count: this.drawings.length,
        canUndo: this.undoStack.length > 0,
        canRedo: this.redoStack.length > 0,
        prefs: { ...this.prefs, lastToolByGroup: { ...this.prefs.lastToolByGroup } },
        sessionKey: this.sessionKey
      };
    }

    getSelected() {
      if (!this.selectedId) return null;
      return this.drawings.find(d => d.id === this.selectedId) || null;
    }

    setTool(toolId) {
      if (!TOOLS[toolId]) return;
      this.draft = null;
      this.quickRuler = null;
      this.dragState = null;
      this.activeTool = toolId;
      const g = TOOLS[toolId].group;
      if (g && g !== 'cursor') {
        this.prefs.lastToolByGroup[g] = toolId;
        this._savePrefs();
      }
      if (toolId !== 'cursor') this.selectedId = null;
      this._notify();
    }

    cancelDraftOrReset() {
      if (this.draft) {
        this.draft = null;
        this._notify();
        return true;
      }
      if (this.quickRuler) {
        this.quickRuler = null;
        this._notify();
        return true;
      }
      if (this.activeTool !== 'cursor') {
        this.activeTool = 'cursor';
        this._notify();
        return true;
      }
      if (this.selectedId) {
        this.selectedId = null;
        this._notify();
        return true;
      }
      return false;
    }

    togglePref(key) {
      if (!['magnet', 'stayInDrawing', 'lockAll', 'hideAll'].includes(key)) return;
      this.prefs[key] = !this.prefs[key];
      if (key === 'hideAll' && this.prefs.hideAll) {
        this.selectedId = null;
        this.draft = null;
      }
      this._savePrefs();
      this._notify();
    }

    // ==================== PERSISTENCE & HISTORY ====================
    setSession(session) {
      const key = session?.date || 'LIVE';
      if (key !== this.sessionKey) {
        this.sessionKey = key;
        this.selectedId = null;
        this.draft = null;
        this.quickRuler = null;
        this.dragState = null;
        this.undoStack = [];
        this.redoStack = [];
        this.drawings = this._loadSessionDrawings(key);
      }
      this._calcCache.clear();
      this._rebindToSession(session);
      this._notify();
    }

    _loadSessionDrawings(key) {
      if (!key) return [];
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_PREFIX + key) || '[]');
        if (Array.isArray(raw)) return raw.filter(d => d && d.id && TOOLS[d.type] && Array.isArray(d.points));
      } catch {}
      return [];
    }

    _saveSessionDrawings() {
      if (!this.sessionKey) return;
      try {
        localStorage.setItem(STORAGE_PREFIX + this.sessionKey, JSON.stringify(this.drawings));
      } catch {}
    }

    _rebindToSession(session) {
      const frames = session?.frames;
      if (!frames || !frames.length) return;
      for (const d of this.drawings) {
        for (const p of d.points) {
          if (p.epochMs && Number.isFinite(p.epochMs)) {
            const cur = frames[Math.round(p.barIdx)];
            if (!cur || Math.abs((cur.bar?.[0] || 0) - p.epochMs) > 60000) {
              const found = this._findNearestBarByTime(frames, p.epochMs);
              if (found >= 0) p.barIdx = found;
            }
          }
        }
      }
    }

    _findNearestBarByTime(frames, targetMs) {
      let lo = 0, hi = frames.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((frames[mid].bar?.[0] || 0) < targetMs) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0) {
        const d1 = Math.abs((frames[lo].bar?.[0] || 0) - targetMs);
        const d0 = Math.abs((frames[lo - 1].bar?.[0] || 0) - targetMs);
        if (d0 < d1) return lo - 1;
      }
      return lo;
    }

    _pushUndo() {
      this.undoStack.push(JSON.stringify(this.drawings));
      if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
      this.redoStack = [];
    }

    undo() {
      if (!this.undoStack.length) return false;
      this.redoStack.push(JSON.stringify(this.drawings));
      try {
        this.drawings = JSON.parse(this.undoStack.pop());
      } catch {
        this.drawings = [];
      }
      if (this.selectedId && !this.drawings.some(d => d.id === this.selectedId)) {
        this.selectedId = null;
      }
      this._calcCache.clear();
      this._saveSessionDrawings();
      this._notify();
      return true;
    }

    redo() {
      if (!this.redoStack.length) return false;
      this.undoStack.push(JSON.stringify(this.drawings));
      try {
        this.drawings = JSON.parse(this.redoStack.pop());
      } catch {
        this.drawings = [];
      }
      if (this.selectedId && !this.drawings.some(d => d.id === this.selectedId)) {
        this.selectedId = null;
      }
      this._calcCache.clear();
      this._saveSessionDrawings();
      this._notify();
      return true;
    }

    clearAll() {
      if (!this.drawings.length) return;
      this._pushUndo();
      this.drawings = [];
      this.selectedId = null;
      this.draft = null;
      this._calcCache.clear();
      this._saveSessionDrawings();
      this._notify();
    }

    deleteSelected() {
      if (!this.selectedId) return false;
      return this.deleteById(this.selectedId);
    }

    deleteById(id) {
      const idx = this.drawings.findIndex(d => d.id === id);
      if (idx < 0) return false;
      this._pushUndo();
      this.drawings.splice(idx, 1);
      if (this.selectedId === id) this.selectedId = null;
      this._calcCache.clear();
      this._saveSessionDrawings();
      this._notify();
      return true;
    }

    duplicateSelected() {
      const sel = this.getSelected();
      if (!sel) return null;
      this._pushUndo();
      const copy = JSON.parse(JSON.stringify(sel));
      copy.id = uid();
      copy.locked = false;
      const offsetPts = Math.max(1.5, ((this.chart.yMax - this.chart.yMin) || 40) * 0.03);
      for (const p of copy.points) {
        p.barIdx += 3;
        p.price = snapTick(p.price + offsetPts);
      }
      if (copy.trade) {
        copy.trade.entryPrice = snapTick(copy.trade.entryPrice + offsetPts);
        copy.trade.stopPrice = snapTick(copy.trade.stopPrice + offsetPts);
        copy.trade.targetPrice = snapTick(copy.trade.targetPrice + offsetPts);
        copy.trade.endBarIdx += 3;
        copy.trade.loggedTradeId = null;
      }
      this.drawings.push(copy);
      this.selectedId = copy.id;
      this._calcCache.clear();
      this._saveSessionDrawings();
      this._notify();
      return copy;
    }

    updateSelectedStyle(patch) {
      const sel = this.getSelected();
      if (!sel) return;
      this._pushUndo();
      sel.style = { ...(sel.style || {}), ...patch };
      this._calcCache.clear();
      this._saveSessionDrawings();
      this._notify();
    }

    updateSelectedTrade(patch) {
      const sel = this.getSelected();
      if (!sel || !sel.trade) return;
      this._pushUndo();
      sel.trade = { ...sel.trade, ...patch };
      if (patch.instrument) {
        this.prefs.instrument = patch.instrument;
        this._savePrefs();
      }
      if (patch.contracts != null) {
        this.prefs.contracts = Math.max(1, Math.min(50, Math.round(Number(patch.contracts) || 1)));
        sel.trade.contracts = this.prefs.contracts;
        this._savePrefs();
      }
      this._saveSessionDrawings();
      this._notify();
    }

    toggleLockSelected() {
      const sel = this.getSelected();
      if (!sel) return;
      this._pushUndo();
      sel.locked = !sel.locked;
      this._saveSessionDrawings();
      this._notify();
    }

    updateDrawingText(id, text) {
      const d = this.drawings.find(x => x.id === id);
      if (!d) return;
      const clean = String(text ?? '').trim();
      if (!clean) {
        this.deleteById(id);
        return;
      }
      this._pushUndo();
      d.text = clean;
      this._saveSessionDrawings();
      this._notify();
    }

    selectAndFocus(id) {
      const d = this.drawings.find(x => x.id === id);
      if (!d) return false;
      this.selectedId = d.id;
      if (d.points?.[0]) {
        const idx = Math.round(d.points[0].barIdx);
        this.chart.jumpToIndex(idx, false);
      }
      this._notify();
      return true;
    }

    // ==================== COORDINATE CONVERSION & MAGNET ====================
    _helpers() {
      const L = this.chart?._layout;
      if (!L) return null;
      const yMin = this.chart.yMin;
      const yMax = this.chart.yMax;
      const ySpan = Math.max(0.5, yMax - yMin);
      const bw = Math.max(1, this.chart.barWidth || 18);
      const xOf = idx => L.plotRight - (this.chart.rightEdgeIndex - idx + 0.5) * bw;
      const idxOf = mx => this.chart.rightEdgeIndex + 0.5 - (L.plotRight - mx) / bw;
      const yOf = price => L.plotTop + ((yMax - price) / ySpan) * L.plotH;
      const pOf = my => yMax - ((my - L.plotTop) / Math.max(1, L.plotH)) * ySpan;
      return { L, yMin, yMax, ySpan, bw, xOf, idxOf, yOf, pOf };
    }

    screenToWorld(mx, my, useMagnet = true) {
      const h = this._helpers();
      if (!h) return null;
      const frames = this.chart.session?.frames || [];
      const activeIdx = Math.min(frames.length - 1, this.chart.replayIndex ?? frames.length - 1);
      let barIdx = h.idxOf(mx);
      let price = snapTick(h.pOf(my));
      let magnetInfo = null;

      if (useMagnet && this.prefs.magnet && frames.length) {
        const nearIdx = clamp(Math.round(barIdx), 0, Math.max(0, activeIdx));
        const f = frames[nearIdx];
        if (f?.bar) {
          const candidates = [
            { val: f.bar[2], lbl: 'H' },
            { val: f.bar[3], lbl: 'L' },
            { val: f.bar[1], lbl: 'O' },
            { val: f.bar[4], lbl: 'C' }
          ];
          let best = null;
          let bestDist = SNAP_RADIUS_PX;
          for (const c of candidates) {
            const cy = h.yOf(c.val);
            const dist = Math.abs(my - cy);
            if (dist < bestDist) {
              bestDist = dist;
              best = c;
            }
          }
          if (best) {
            barIdx = nearIdx;
            price = snapTick(best.val);
            magnetInfo = { x: h.xOf(nearIdx), y: h.yOf(price), price, barIdx: nearIdx, label: best.lbl };
          }
        }
      }

      const clampedIdx = frames.length ? clamp(Math.round(barIdx), 0, frames.length - 1) : 0;
      const epochMs = frames[clampedIdx]?.bar?.[0] || 0;
      return { point: { barIdx, epochMs, price }, magnetInfo };
    }

    worldToScreen(pt) {
      const h = this._helpers();
      if (!h || !pt) return null;
      return { x: h.xOf(pt.barIdx), y: h.yOf(pt.price) };
    }

    // ==================== CREATION FACTORY ====================
    _createDrawing(type, firstPoint) {
      const tool = TOOLS[type];
      const base = {
        id: uid(),
        type,
        points: [{ ...firstPoint }],
        style: {
          color: tool.defaultColor || '#2ea0ff',
          lineWidth: type === 'avwap' ? 2 : 1.5,
          lineStyle: 'solid',
          fillOpacity: 0.14,
          extendLeft: type === 'extline',
          extendRight: type === 'ray' || type === 'extline' || type === 'hray',
          showLabels: true,
          showMidline: type === 'channel' || type === 'rect',
          showBands: type === 'avwap',
          fibExtended: false
        },
        locked: false,
        hidden: false
      };

      if (type === 'longPos' || type === 'shortPos') {
        const isLong = type === 'longPos';
        const entry = snapTick(firstPoint.price);
        const slDist = Math.max(1, Number(this.prefs.defaultStopPts) || 12);
        const tpDist = Math.max(1, Number(this.prefs.defaultTargetPts) || 20);
        base.trade = {
          entryPrice: entry,
          stopPrice: snapTick(isLong ? entry - slDist : entry + slDist),
          targetPrice: snapTick(isLong ? entry + tpDist : entry - tpDist),
          endBarIdx: Math.round(firstPoint.barIdx) + 18,
          instrument: this.prefs.instrument || 'NQ',
          contracts: Math.max(1, Number(this.prefs.contracts) || 1),
          loggedTradeId: null
        };
      } else if (type === 'text') {
        base.text = 'Note';
      }

      return base;
    }

    // ==================== ORDER-FLOW & FUTURES CALCULATIONS ====================
    computeFRVP(drawing, frames, activeIdx) {
      if (!frames || !frames.length || drawing.points.length < 2) return null;
      const maxIdx = Math.min(frames.length - 1, activeIdx);
      const raw0 = Math.round(Math.min(drawing.points[0].barIdx, drawing.points[1].barIdx));
      const raw1 = Math.round(Math.max(drawing.points[0].barIdx, drawing.points[1].barIdx));
      const i0 = clamp(raw0, 0, maxIdx);
      const i1 = clamp(raw1, 0, maxIdx);
      if (i1 < i0) return null;

      const cacheKey = `frvp:${drawing.id}:${i0}:${i1}:${frames[i1]?.bar?.[5] || 0}`;
      if (this._calcCache.has(cacheKey)) return this._calcCache.get(cacheKey);

      // Map quarter-tick integer -> { bid, ask, total, delta }
      const map = new Map();
      let totalVol = 0;
      let netDelta = 0;
      let minTick = Infinity;
      let maxTick = -Infinity;

      for (let i = i0; i <= i1; i++) {
        const f = frames[i];
        if (!f?.bar) continue;
        const barLow = Number(f.bar[3]);
        const barHigh = Number(f.bar[2]);
        const fp = f.footprint;

        if (Array.isArray(fp) && fp.length > 0) {
          for (let k = 0; k < fp.length; k++) {
            const row = fp[k];
            const tickRaw = row[0];
            const bid = Number(row[1]) || 0;
            const un = Number(row[2]) || 0;
            const ask = Number(row[3]) || 0;
            const tot = bid + un + ask;
            if (tot <= 0) continue;
            const px = tickRaw < 2000 ? barLow + tickRaw * TICK_SIZE : tickRaw * TICK_SIZE;
            const qt = Math.round(px / TICK_SIZE);
            let acc = map.get(qt);
            if (!acc) {
              acc = { qt, price: qt * TICK_SIZE, bid: 0, ask: 0, total: 0, delta: 0 };
              map.set(qt, acc);
            }
            acc.bid += bid;
            acc.ask += ask;
            acc.total += tot;
            acc.delta += (ask - bid);
            totalVol += tot;
            netDelta += (ask - bid);
            if (qt < minTick) minTick = qt;
            if (qt > maxTick) maxTick = qt;
          }
        } else {
          // Graceful fallback when footprint rows are absent (distributes bar vol/delta across bar range)
          const vol = Math.max(1, Number(f.bar[5]) || 0);
          const dlt = Number(f.bar[6]) || 0;
          const qtLo = Math.round(barLow / TICK_SIZE);
          const qtHi = Math.max(qtLo, Math.round(barHigh / TICK_SIZE));
          const steps = qtHi - qtLo + 1;
          const perRowVol = vol / steps;
          const perRowDlt = dlt / steps;
          const perAsk = Math.max(0, (perRowVol + perRowDlt) / 2);
          const perBid = Math.max(0, perRowVol - perAsk);
          for (let qt = qtLo; qt <= qtHi; qt++) {
            let acc = map.get(qt);
            if (!acc) {
              acc = { qt, price: qt * TICK_SIZE, bid: 0, ask: 0, total: 0, delta: 0 };
              map.set(qt, acc);
            }
            acc.bid += perBid;
            acc.ask += perAsk;
            acc.total += perRowVol;
            acc.delta += perRowDlt;
            if (qt < minTick) minTick = qt;
            if (qt > maxTick) maxTick = qt;
          }
          totalVol += vol;
          netDelta += dlt;
        }
      }

      if (!map.size || totalVol <= 0) return null;

      const rows = Array.from(map.values()).sort((a, b) => a.qt - b.qt);
      let pocIdx = 0;
      let maxRowVol = 0;
      for (let r = 0; r < rows.length; r++) {
        if (rows[r].total > maxRowVol) {
          maxRowVol = rows[r].total;
          pocIdx = r;
        }
      }

      // Standard 70% Value Area expansion around POC
      const targetVaVol = totalVol * 0.70;
      let vaVol = rows[pocIdx].total;
      let loIdx = pocIdx;
      let hiIdx = pocIdx;
      while (vaVol < targetVaVol && (loIdx > 0 || hiIdx < rows.length - 1)) {
        const up1 = hiIdx + 1 < rows.length ? rows[hiIdx + 1].total : 0;
        const up2 = hiIdx + 2 < rows.length ? rows[hiIdx + 2].total : 0;
        const dn1 = loIdx - 1 >= 0 ? rows[loIdx - 1].total : 0;
        const dn2 = loIdx - 2 >= 0 ? rows[loIdx - 2].total : 0;
        const upSum = up1 + up2;
        const dnSum = dn1 + dn2;
        if (upSum >= dnSum && hiIdx < rows.length - 1) {
          hiIdx++;
          vaVol += rows[hiIdx].total;
          if (vaVol < targetVaVol && hiIdx < rows.length - 1 && up2 > 0) {
            hiIdx++;
            vaVol += rows[hiIdx].total;
          }
        } else if (loIdx > 0) {
          loIdx--;
          vaVol += rows[loIdx].total;
          if (vaVol < targetVaVol && loIdx > 0 && dn2 > 0) {
            loIdx--;
            vaVol += rows[loIdx].total;
          }
        } else {
          break;
        }
      }

      const result = {
        i0,
        i1,
        bars: i1 - i0 + 1,
        rows,
        totalVol: Math.round(totalVol),
        netDelta: Math.round(netDelta),
        maxRowVol,
        pocPrice: rows[pocIdx].price,
        pocVol: Math.round(rows[pocIdx].total),
        vahPrice: rows[hiIdx].price,
        valPrice: rows[loIdx].price,
        lowPrice: rows[0].price,
        highPrice: rows[rows.length - 1].price
      };

      if (this._calcCache.size > 60) this._calcCache.clear();
      this._calcCache.set(cacheKey, result);
      return result;
    }

    computeAVWAP(drawing, frames, activeIdx) {
      if (!frames || !frames.length || !drawing.points.length) return null;
      const maxIdx = Math.min(frames.length - 1, activeIdx);
      const startIdx = clamp(Math.round(drawing.points[0].barIdx), 0, maxIdx);
      if (startIdx > maxIdx) return null;

      const cacheKey = `avwap:${drawing.id}:${startIdx}:${maxIdx}:${frames[maxIdx]?.bar?.[4] || 0}`;
      if (this._calcCache.has(cacheKey)) return this._calcCache.get(cacheKey);

      let sumV = 0;
      let sumPV = 0;
      let sumP2V = 0;
      const series = [];

      for (let i = startIdx; i <= maxIdx; i++) {
        const b = frames[i]?.bar;
        if (!b) continue;
        const tp = (Number(b[2]) + Number(b[3]) + Number(b[4])) / 3;
        const v = Math.max(1, Number(b[5]) || 1);
        sumV += v;
        sumPV += tp * v;
        sumP2V += tp * tp * v;
        const vwap = sumPV / sumV;
        const variance = Math.max(0, sumP2V / sumV - vwap * vwap);
        const std = Math.sqrt(variance);
        series.push({ i, vwap, std });
      }

      const last = series[series.length - 1] || null;
      const result = { startIdx, endIdx: maxIdx, series, last };
      if (this._calcCache.size > 60) this._calcCache.clear();
      this._calcCache.set(cacheKey, result);
      return result;
    }

    computeRuler(p0, p1, frames, activeIdx) {
      const dPts = p1.price - p0.price;
      const dTicks = Math.round(dPts / TICK_SIZE);
      const pct = p0.price ? (dPts / p0.price) * 100 : 0;
      const maxIdx = frames?.length ? Math.min(frames.length - 1, activeIdx) : 0;
      const i0 = frames?.length ? clamp(Math.round(Math.min(p0.barIdx, p1.barIdx)), 0, maxIdx) : 0;
      const i1 = frames?.length ? clamp(Math.round(Math.max(p0.barIdx, p1.barIdx)), 0, maxIdx) : 0;
      const bars = Math.abs(Math.round(p1.barIdx) - Math.round(p0.barIdx)) + 1;

      let cumVol = 0;
      let cumDelta = 0;
      let durationMs = 0;
      if (frames?.length) {
        for (let i = i0; i <= i1; i++) {
          const b = frames[i]?.bar;
          if (!b) continue;
          cumVol += Number(b[5]) || 0;
          cumDelta += Number(b[6]) || 0;
        }
        const t0 = frames[i0]?.bar?.[0] || 0;
        const t1 = frames[i1]?.bar?.[0] || 0;
        durationMs = Math.abs(t1 - t0);
      }
      return { dPts, dTicks, pct, bars, cumVol, cumDelta, durationMs, i0, i1 };
    }

    computeTradeMetrics(drawing, frames, activeIdx) {
      const tr = drawing.trade;
      if (!tr) return null;
      const isLong = drawing.type === 'longPos';
      const entry = Number(tr.entryPrice);
      const stop = Number(tr.stopPrice);
      const target = Number(tr.targetPrice);
      const instrument = tr.instrument === 'MNQ' ? 'MNQ' : 'NQ';
      const contracts = Math.max(1, Number(tr.contracts) || 1);
      const pointValue = instrument === 'MNQ' ? 2 : 20;

      const riskPts = Math.abs(entry - stop);
      const rewardPts = Math.abs(target - entry);
      const riskTicks = Math.round(riskPts / TICK_SIZE);
      const rewardTicks = Math.round(rewardPts / TICK_SIZE);
      const rr = riskPts > 0 ? rewardPts / riskPts : 0;
      const riskDollars = riskPts * pointValue * contracts;
      const rewardDollars = rewardPts * pointValue * contracts;

      // Forward simulation through active replay/live cursor
      const maxIdx = frames?.length ? Math.min(frames.length - 1, activeIdx) : -1;
      const entryIdx = frames?.length ? clamp(Math.round(drawing.points[0].barIdx), 0, Math.max(0, maxIdx)) : 0;
      const endScanIdx = Math.min(maxIdx, Math.max(entryIdx, Math.round(tr.endBarIdx ?? (entryIdx + 18))));

      let outcome = 'Open';
      let exitPrice = entry;
      let exitIdx = entryIdx;
      let mfe = 0;
      let mae = 0;

      if (frames?.length && maxIdx >= entryIdx) {
        exitPrice = Number(frames[endScanIdx]?.bar?.[4] ?? entry);
        exitIdx = endScanIdx;
        for (let i = entryIdx + 1; i <= maxIdx; i++) {
          const b = frames[i]?.bar;
          if (!b) continue;
          const hi = Number(b[2]);
          const lo = Number(b[3]);
          const fav = isLong ? (hi - entry) : (entry - lo);
          const adv = isLong ? (entry - lo) : (hi - entry);
          if (fav > mfe) mfe = fav;
          if (adv > mae) mae = adv;

          const hitStop = isLong ? lo <= stop : hi >= stop;
          const hitTarget = isLong ? hi >= target : lo <= target;
          if (hitStop) {
            outcome = 'Stop';
            exitPrice = stop;
            exitIdx = i;
            break;
          }
          if (hitTarget) {
            outcome = 'Target';
            exitPrice = target;
            exitIdx = i;
            break;
          }
        }
        if (outcome === 'Open') {
          exitIdx = maxIdx;
          exitPrice = Number(frames[maxIdx]?.bar?.[4] ?? entry);
        }
      }

      const netPts = isLong ? (exitPrice - entry) : (entry - exitPrice);
      const netDollars = netPts * pointValue * contracts;
      const entryTime = frames?.[entryIdx]?.bar?.[0] || drawing.points[0].epochMs || 0;
      const exitTime = frames?.[exitIdx]?.bar?.[0] || entryTime;

      return {
        isLong,
        side: isLong ? 1 : -1,
        instrument,
        contracts,
        pointValue,
        entry,
        stop,
        target,
        riskPts,
        rewardPts,
        riskTicks,
        rewardTicks,
        rr,
        riskDollars,
        rewardDollars,
        outcome,
        exitPrice,
        exitIdx,
        entryIdx,
        entryTime,
        exitTime,
        mfe: Math.max(0, mfe),
        mae: Math.max(0, mae),
        netPts,
        netDollars
      };
    }

    buildLedgerTrade(drawing) {
      if (!drawing || (drawing.type !== 'longPos' && drawing.type !== 'shortPos')) return null;
      const frames = this.chart.session?.frames || [];
      const activeIdx = Math.min(frames.length - 1, this.chart.replayIndex ?? frames.length - 1);
      const m = this.computeTradeMetrics(drawing, frames, activeIdx);
      if (!m) return null;
      const f = frames[m.entryIdx];
      const tradeId = drawing.trade.loggedTradeId || ('man_' + drawing.id);
      drawing.trade.loggedTradeId = tradeId;
      this._saveSessionDrawings();

      return {
        id: tradeId,
        source: 'manual',
        drawingId: drawing.id,
        date: this.sessionKey,
        signalTime: m.entryTime,
        entryTime: m.entryTime,
        exitTime: m.exitTime,
        barIndex: f?.barIndex ?? m.entryIdx,
        localIndex: m.entryIdx,
        side: m.side,
        name: `Manual ${m.isLong ? 'Long' : 'Short'} (${m.instrument} ×${m.contracts})`,
        instrument: m.instrument,
        contracts: m.contracts,
        entryPrice: m.entry,
        stopPrice: m.stop,
        targetPrice: m.target,
        exitPrice: m.exitPrice,
        outcome: m.outcome,
        mfe: Number(m.mfe.toFixed(2)),
        mae: Number(m.mae.toFixed(2)),
        net: Number(m.netPts.toFixed(2)),
        netDollars: Number(m.netDollars.toFixed(2)),
        rr: Number(m.rr.toFixed(2)),
        traceId: `MANUAL-${m.instrument}-${m.contracts}C`
      };
    }

    // ==================== HIT TESTING ====================
    _getHandles(d, h) {
      const handles = [];
      if (d.type === 'longPos' || d.type === 'shortPos') {
        const tr = d.trade;
        const x0 = h.xOf(d.points[0].barIdx);
        const x1 = h.xOf(tr.endBarIdx);
        const midX = (x0 + x1) * 0.5;
        handles.push({ name: 'entry', x: x0, y: h.yOf(tr.entryPrice), cursor: 'move' });
        handles.push({ name: 'tp', x: midX, y: h.yOf(tr.targetPrice), cursor: 'ns-resize' });
        handles.push({ name: 'sl', x: midX, y: h.yOf(tr.stopPrice), cursor: 'ns-resize' });
        handles.push({ name: 'width', x: x1, y: h.yOf(tr.entryPrice), cursor: 'ew-resize' });
        return handles;
      }
      if (d.type === 'hline') {
        const x = clamp(h.xOf(d.points[0].barIdx), h.L.plotLeft + 24, h.L.plotRight - 24);
        handles.push({ name: 'p0', index: 0, x, y: h.yOf(d.points[0].price), cursor: 'ns-resize' });
        return handles;
      }
      if (d.type === 'vline') {
        const y = (h.L.plotTop + h.L.plotBottom) * 0.5;
        handles.push({ name: 'p0', index: 0, x: h.xOf(d.points[0].barIdx), y, cursor: 'ew-resize' });
        return handles;
      }
      for (let i = 0; i < d.points.length; i++) {
        handles.push({
          name: `p${i}`,
          index: i,
          x: h.xOf(d.points[i].barIdx),
          y: h.yOf(d.points[i].price),
          cursor: 'grab'
        });
      }
      return handles;
    }

    _hitTestHandle(mx, my, h) {
      const sel = this.getSelected();
      if (!sel || sel.hidden || this.prefs.hideAll) return null;
      const handles = this._getHandles(sel, h);
      for (const hnd of handles) {
        if (Math.hypot(mx - hnd.x, my - hnd.y) <= HANDLE_RADIUS + 5) {
          return { drawing: sel, handle: hnd };
        }
      }
      return null;
    }

    _hitTestDrawing(mx, my, h) {
      if (this.prefs.hideAll) return null;
      const frames = this.chart.session?.frames || [];
      const activeIdx = Math.min(frames.length - 1, this.chart.replayIndex ?? frames.length - 1);

      // Test topmost (most recently created) first
      for (let k = this.drawings.length - 1; k >= 0; k--) {
        const d = this.drawings[k];
        if (d.hidden) continue;
        const pts = d.points.map(p => ({ x: h.xOf(p.barIdx), y: h.yOf(p.price) }));

        switch (d.type) {
          case 'trendline':
          case 'arrow': {
            if (pts.length < 2) break;
            const dist = d.style?.extendLeft && d.style?.extendRight
              ? distPointToLine(mx, my, pts[0].x, pts[0].y, pts[1].x, pts[1].y, false)
              : d.style?.extendRight
                ? distPointToLine(mx, my, pts[0].x, pts[0].y, pts[1].x, pts[1].y, true)
                : distPointToSeg(mx, my, pts[0].x, pts[0].y, pts[1].x, pts[1].y);
            if (dist <= HIT_TOLERANCE_PX) return d;
            break;
          }
          case 'ray': {
            if (pts.length < 2) break;
            if (distPointToLine(mx, my, pts[0].x, pts[0].y, pts[1].x, pts[1].y, true) <= HIT_TOLERANCE_PX) return d;
            break;
          }
          case 'extline': {
            if (pts.length < 2) break;
            if (distPointToLine(mx, my, pts[0].x, pts[0].y, pts[1].x, pts[1].y, false) <= HIT_TOLERANCE_PX) return d;
            break;
          }
          case 'hline': {
            if (Math.abs(my - pts[0].y) <= HIT_TOLERANCE_PX) return d;
            break;
          }
          case 'hray': {
            if (mx >= pts[0].x - 6 && Math.abs(my - pts[0].y) <= HIT_TOLERANCE_PX) return d;
            break;
          }
          case 'vline': {
            if (Math.abs(mx - pts[0].x) <= HIT_TOLERANCE_PX) return d;
            break;
          }
          case 'channel': {
            if (pts.length < 3) break;
            const dyOff = pts[2].y - pts[0].y;
            const d1 = distPointToSeg(mx, my, pts[0].x, pts[0].y, pts[1].x, pts[1].y);
            const d2 = distPointToSeg(mx, my, pts[0].x, pts[0].y + dyOff, pts[1].x, pts[1].y + dyOff);
            const dMid = distPointToSeg(mx, my, pts[0].x, pts[0].y + dyOff * 0.5, pts[1].x, pts[1].y + dyOff * 0.5);
            if (Math.min(d1, d2, dMid) <= HIT_TOLERANCE_PX) return d;
            break;
          }
          case 'rect':
          case 'ruler': {
            if (pts.length < 2) break;
            const xMin = Math.min(pts[0].x, pts[1].x) - 4;
            const xMax = Math.max(pts[0].x, pts[1].x) + 4;
            const yMin = Math.min(pts[0].y, pts[1].y) - 4;
            const yMax = Math.max(pts[0].y, pts[1].y) + 4;
            if (mx >= xMin && mx <= xMax && my >= yMin && my <= yMax) return d;
            break;
          }
          case 'frvp': {
            if (pts.length < 2) break;
            const xMin = Math.min(pts[0].x, pts[1].x);
            const xMax = Math.max(pts[0].x, pts[1].x);
            const frvp = this.computeFRVP(d, frames, activeIdx);
            const yTop = frvp ? h.yOf(frvp.highPrice) : Math.min(pts[0].y, pts[1].y);
            const yBot = frvp ? h.yOf(frvp.lowPrice) : Math.max(pts[0].y, pts[1].y);
            if (mx >= xMin - 4 && mx <= xMax + 4 && my >= yTop - 18 && my <= yBot + 6) return d;
            break;
          }
          case 'fibRetrace': {
            if (pts.length < 2) break;
            const xMin = Math.min(pts[0].x, pts[1].x);
            const xMax = d.style?.extendRight ? h.L.plotRight : Math.max(pts[0].x, pts[1].x);
            if (mx >= xMin - 6 && mx <= xMax + 6) {
              const levels = d.style?.fibExtended ? FIB_RETRACE_EXT_LEVELS : FIB_RETRACE_LEVELS;
              const p0 = d.points[0].price, p1 = d.points[1].price;
              for (const lv of levels) {
                const ly = h.yOf(p1 + (p0 - p1) * lv);
                if (Math.abs(my - ly) <= HIT_TOLERANCE_PX) return d;
              }
            }
            if (distPointToSeg(mx, my, pts[0].x, pts[0].y, pts[1].x, pts[1].y) <= HIT_TOLERANCE_PX) return d;
            break;
          }
          case 'fibExt': {
            if (pts.length < 3) break;
            if (distPointToSeg(mx, my, pts[0].x, pts[0].y, pts[1].x, pts[1].y) <= HIT_TOLERANCE_PX) return d;
            if (distPointToSeg(mx, my, pts[1].x, pts[1].y, pts[2].x, pts[2].y) <= HIT_TOLERANCE_PX) return d;
            const xStart = pts[2].x;
            const xEnd = d.style?.extendRight ? h.L.plotRight : Math.max(pts[2].x + 90, Math.max(pts[0].x, pts[1].x) + 60);
            if (mx >= xStart - 6 && mx <= xEnd + 6) {
              const diff = d.points[1].price - d.points[0].price;
              for (const lv of FIB_EXT_LEVELS) {
                const ly = h.yOf(d.points[2].price + diff * lv);
                if (Math.abs(my - ly) <= HIT_TOLERANCE_PX) return d;
              }
            }
            break;
          }
          case 'avwap': {
            const av = this.computeAVWAP(d, frames, activeIdx);
            if (av?.series?.length) {
              const step = Math.max(1, Math.floor(av.series.length / 180));
              for (let s = 0; s < av.series.length - step; s += step) {
                const a = av.series[s];
                const b = av.series[Math.min(av.series.length - 1, s + step)];
                if (distPointToSeg(mx, my, h.xOf(a.i), h.yOf(a.vwap), h.xOf(b.i), h.yOf(b.vwap)) <= HIT_TOLERANCE_PX) {
                  return d;
                }
              }
            } else if (Math.hypot(mx - pts[0].x, my - pts[0].y) <= 12) {
              return d;
            }
            break;
          }
          case 'longPos':
          case 'shortPos': {
            const tr = d.trade;
            if (!tr) break;
            const x0 = h.xOf(d.points[0].barIdx);
            const x1 = h.xOf(tr.endBarIdx);
            const xMin = Math.min(x0, x1);
            const xMax = Math.max(x0, x1);
            const yTp = h.yOf(tr.targetPrice);
            const ySl = h.yOf(tr.stopPrice);
            const yMin = Math.min(yTp, ySl);
            const yMax = Math.max(yTp, ySl);
            if (mx >= xMin - 4 && mx <= xMax + 4 && my >= yMin - 6 && my <= yMax + 6) return d;
            break;
          }
          case 'text': {
            const box = this._measureTextBox(d, pts[0].x, pts[0].y);
            if (mx >= box.x && mx <= box.x + box.w && my >= box.y && my <= box.y + box.h) return d;
            break;
          }
        }
      }
      return null;
    }

    _measureTextBox(d, x, y) {
      const lines = String(d.text || 'Note').split('\n');
      const maxLen = Math.max(4, ...lines.map(l => l.length));
      const w = Math.max(64, maxLen * 7.2 + 18);
      const h = lines.length * 16 + 12;
      return { x: x - 4, y: y - h / 2, w, h };
    }

    // ==================== MOUSE & INTERACTION HANDLERS ====================
    _inPlot(mx, my) {
      const L = this.chart?._layout;
      return Boolean(L && mx >= L.plotLeft && mx <= L.plotRight && my >= L.plotTop && my <= L.plotBottom);
    }

    handleMouseDown(mx, my, e) {
      if (!this.chart.layers?.drawings) return false;
      if (e.button !== 0) return false;
      const h = this._helpers();
      if (!h || !this._inPlot(mx, my)) return false;

      // 1. Shift+Drag quick order-flow Ruler in cursor mode
      if (this.activeTool === 'cursor' && e.shiftKey) {
        const w = this.screenToWorld(mx, my, true);
        if (!w) return false;
        this.quickRuler = {
          p0: w.point,
          p1: { ...w.point },
          dragging: true
        };
        this._suppressNextClick = true;
        this.chart.requestDraw();
        return true;
      }

      // 2. Active drawing tool placement
      if (this.activeTool !== 'cursor') {
        const w = this.screenToWorld(mx, my, true);
        if (!w) return false;
        const tool = TOOLS[this.activeTool];
        this._suppressNextClick = true;

        // 1-click tools finish immediately
        if (tool.anchors === 1) {
          this._pushUndo();
          const created = this._createDrawing(this.activeTool, w.point);
          this.drawings.push(created);
          this.selectedId = created.id;
          this._saveSessionDrawings();
          if (!this.prefs.stayInDrawing) this.activeTool = 'cursor';
          this._notify();
          if (created.type === 'text') {
            const scr = this.worldToScreen(created.points[0]);
            this.cb.onEditText?.(created, scr);
          }
          return true;
        }

        // Multi-anchor tools (2-click or 3-click, also supports click-drag for 2-anchor tools)
        if (!this.draft) {
          this.draft = this._createDrawing(this.activeTool, w.point);
          this.draft.points.push({ ...w.point });
          this.draft._stage = 1; // Moving point index 1
          this.draft._downX = mx;
          this.draft._downY = my;
          this.chart.requestDraw();
          return true;
        }

        // Confirm current draft point
        const stg = this.draft._stage;
        this.draft.points[stg] = { ...w.point };
        if (stg + 1 < tool.anchors) {
          this.draft.points.push({ ...w.point });
          this.draft._stage = stg + 1;
          this.chart.requestDraw();
          return true;
        }

        // Complete multi-anchor drawing
        this._commitDraft();
        return true;
      }

      // 3. Cursor mode: clear quick ruler if present
      if (this.quickRuler) {
        this.quickRuler = null;
        this.chart.requestDraw();
      }

      // 4. Hit-test selected drawing handles first
      const hHit = this._hitTestHandle(mx, my, h);
      if (hHit) {
        const d = hHit.drawing;
        this._suppressNextClick = true;
        if (d.locked || this.prefs.lockAll) {
          return true;
        }
        const w = this.screenToWorld(mx, my, false);
        this.dragState = {
          mode: 'handle',
          drawingId: d.id,
          handle: hHit.handle.name,
          handleIndex: hHit.handle.index,
          startWorld: w.point,
          snapshot: JSON.stringify(d),
          moved: false
        };
        return true;
      }

      // 5. Hit-test any drawing body
      const hit = this._hitTestDrawing(mx, my, h);
      if (hit) {
        this._suppressNextClick = true;
        this.selectedId = hit.id;
        if (!hit.locked && !this.prefs.lockAll) {
          const w = this.screenToWorld(mx, my, false);
          this.dragState = {
            mode: 'move',
            drawingId: hit.id,
            startWorld: w.point,
            origPoints: hit.points.map(p => ({ ...p })),
            origTrade: hit.trade ? { ...hit.trade } : null,
            snapshot: JSON.stringify(hit),
            moved: false
          };
        }
        this._notify();
        return true;
      }

      // 6. Clicked empty space -> deselect and let chart pan normally
      if (this.selectedId) {
        this.selectedId = null;
        this._notify();
      }
      return false;
    }

    _commitDraft() {
      if (!this.draft) return;
      const done = this.draft;
      delete done._stage;
      delete done._downX;
      delete done._downY;
      this._pushUndo();
      this.drawings.push(done);
      this.selectedId = done.id;
      this.draft = null;
      this._calcCache.clear();
      this._saveSessionDrawings();
      if (!this.prefs.stayInDrawing) this.activeTool = 'cursor';
      this._notify();
    }

    handleMouseMove(mx, my, e) {
      if (!this.chart.layers?.drawings) return { handled: false };
      const h = this._helpers();
      if (!h) return { handled: false };

      // 1. Shift+Drag quick ruler
      if (this.quickRuler?.dragging) {
        const w = this.screenToWorld(mx, my, true);
        if (w) {
          this.quickRuler.p1 = w.point;
          this.magnetSnap = w.magnetInfo;
          this.chart.requestDraw();
        }
        return { handled: true, cursor: 'crosshair' };
      }

      // 2. Active draft preview
      if (this.draft) {
        const w = this.screenToWorld(mx, my, true);
        if (w) {
          this.draft.points[this.draft._stage] = w.point;
          this.magnetSnap = w.magnetInfo;
          this._calcCache.clear();
          this.chart.requestDraw();
        }
        return { handled: true, cursor: 'crosshair' };
      }

      // 3. Dragging handle or whole drawing
      if (this.dragState) {
        const d = this.drawings.find(x => x.id === this.dragState.drawingId);
        if (!d) {
          this.dragState = null;
          return { handled: false };
        }
        const useMag = this.dragState.mode === 'handle' && this.dragState.handle !== 'width';
        const w = this.screenToWorld(mx, my, useMag);
        if (!w) return { handled: true };
        this.magnetSnap = useMag ? w.magnetInfo : null;

        if (!this.dragState.moved) {
          this._pushUndo();
          this.dragState.moved = true;
        }

        if (this.dragState.mode === 'handle') {
          if (d.type === 'longPos' || d.type === 'shortPos') {
            const isLong = d.type === 'longPos';
            const tr = d.trade;
            if (this.dragState.handle === 'tp') {
              const nextTp = snapTick(w.point.price);
              tr.targetPrice = isLong
                ? Math.max(snapTick(tr.entryPrice + TICK_SIZE), nextTp)
                : Math.min(snapTick(tr.entryPrice - TICK_SIZE), nextTp);
            } else if (this.dragState.handle === 'sl') {
              const nextSl = snapTick(w.point.price);
              tr.stopPrice = isLong
                ? Math.min(snapTick(tr.entryPrice - TICK_SIZE), nextSl)
                : Math.max(snapTick(tr.entryPrice + TICK_SIZE), nextSl);
            } else if (this.dragState.handle === 'width') {
              tr.endBarIdx = Math.max(d.points[0].barIdx + 2, Math.round(w.point.barIdx));
            } else if (this.dragState.handle === 'entry') {
              const dBar = w.point.barIdx - d.points[0].barIdx;
              const dPx = snapTick(w.point.price) - tr.entryPrice;
              d.points[0] = { ...w.point, price: snapTick(w.point.price) };
              tr.entryPrice = snapTick(tr.entryPrice + dPx);
              tr.stopPrice = snapTick(tr.stopPrice + dPx);
              tr.targetPrice = snapTick(tr.targetPrice + dPx);
              tr.endBarIdx = Math.round(tr.endBarIdx + dBar);
            }
          } else {
            const idx = this.dragState.handleIndex ?? 0;
            d.points[idx] = w.point;
          }
        } else if (this.dragState.mode === 'move') {
          const dBar = w.point.barIdx - this.dragState.startWorld.barIdx;
          const dPx = snapTick(w.point.price - this.dragState.startWorld.price);
          const frames = this.chart.session?.frames || [];
          for (let i = 0; i < d.points.length; i++) {
            const orig = this.dragState.origPoints[i];
            const nextBar = orig.barIdx + dBar;
            const cIdx = frames.length ? clamp(Math.round(nextBar), 0, frames.length - 1) : 0;
            d.points[i] = {
              barIdx: nextBar,
              epochMs: frames[cIdx]?.bar?.[0] || orig.epochMs,
              price: snapTick(orig.price + dPx)
            };
          }
          if (d.trade && this.dragState.origTrade) {
            d.trade.entryPrice = snapTick(this.dragState.origTrade.entryPrice + dPx);
            d.trade.stopPrice = snapTick(this.dragState.origTrade.stopPrice + dPx);
            d.trade.targetPrice = snapTick(this.dragState.origTrade.targetPrice + dPx);
            d.trade.endBarIdx = Math.round(this.dragState.origTrade.endBarIdx + dBar);
          }
        }

        this._calcCache.clear();
        this.chart.requestDraw();
        return { handled: true, cursor: this.dragState.mode === 'move' ? 'grabbing' : 'grabbing' };
      }

      // 4. Hover feedback (magnet preview when placing tool, or hover cursor on drawings/handles)
      if (!this._inPlot(mx, my)) {
        this.magnetSnap = null;
        return { handled: false };
      }

      if (this.activeTool !== 'cursor') {
        const w = this.screenToWorld(mx, my, true);
        this.magnetSnap = w?.magnetInfo || null;
        return { handled: false, cursor: 'crosshair' };
      }

      this.magnetSnap = null;
      const hHit = this._hitTestHandle(mx, my, h);
      if (hHit) {
        this.hoverId = hHit.drawing.id;
        this.hoverHandle = hHit.handle.name;
        return { handled: false, cursor: (hHit.drawing.locked || this.prefs.lockAll) ? 'not-allowed' : hHit.handle.cursor };
      }
      const hit = this._hitTestDrawing(mx, my, h);
      this.hoverId = hit ? hit.id : null;
      this.hoverHandle = null;
      if (hit) {
        return { handled: false, cursor: (hit.locked || this.prefs.lockAll) ? 'pointer' : 'move' };
      }
      return { handled: false };
    }

    handleMouseUp(mx, my) {
      if (this.quickRuler?.dragging) {
        this.quickRuler.dragging = false;
        this.magnetSnap = null;
        this.chart.requestDraw();
        return true;
      }

      // Allow click-and-drag completion for 2-anchor tools (if dragged > 14px)
      if (this.draft && this.draft._stage === 1 && TOOLS[this.draft.type].anchors === 2) {
        const dist = Math.hypot(mx - (this.draft._downX ?? mx), my - (this.draft._downY ?? my));
        if (dist > 14) {
          const w = this.screenToWorld(mx, my, true);
          if (w) this.draft.points[1] = w.point;
          this.magnetSnap = null;
          this._commitDraft();
          return true;
        }
      }

      if (this.dragState) {
        const wasMoved = this.dragState.moved;
        this.dragState = null;
        this.magnetSnap = null;
        if (wasMoved) {
          this._saveSessionDrawings();
          this._notify();
        }
        return true;
      }
      return false;
    }

    handleDoubleClick(mx, my) {
      if (!this.chart.layers?.drawings || this.prefs.hideAll) return false;
      const h = this._helpers();
      if (!h || !this._inPlot(mx, my)) return false;
      const hit = this._hitTestDrawing(mx, my, h);
      if (!hit) return false;
      this.selectedId = hit.id;
      this._notify();
      if (hit.type === 'text') {
        const scr = this.worldToScreen(hit.points[0]);
        this.cb.onEditText?.(hit, scr);
      }
      return true;
    }

    consumeSuppressClick() {
      if (this._suppressNextClick) {
        this._suppressNextClick = false;
        return true;
      }
      return false;
    }

    // ==================== CANVAS RENDERING (PLOT CLIPPED) ====================
    render(ctx, layout, helpers) {
      if (!this.chart.layers?.drawings) return;
      const frames = this.chart.session?.frames || [];
      const activeIdx = Math.min(frames.length - 1, this.chart.replayIndex ?? frames.length - 1);
      const h = { L: layout, ...helpers, bw: this.chart.barWidth };

      if (!this.prefs.hideAll) {
        for (const d of this.drawings) {
          if (d.hidden) continue;
          const isSel = d.id === this.selectedId;
          const isHov = d.id === this.hoverId;
          this._renderOne(ctx, d, h, frames, activeIdx, isSel, isHov, false);
        }
      }

      if (this.draft) {
        this._renderOne(ctx, this.draft, h, frames, activeIdx, true, false, true);
      }

      if (this.quickRuler) {
        const fakeRuler = {
          id: '__quick_ruler',
          type: 'ruler',
          points: [this.quickRuler.p0, this.quickRuler.p1],
          style: { color: '#2ea0ff', lineWidth: 1.5, lineStyle: 'solid' }
        };
        this._renderRuler(ctx, fakeRuler, h, frames, activeIdx, true);
      }

      // OHLC Magnet indicator ring
      if (this.magnetSnap) {
        ctx.save();
        ctx.strokeStyle = '#f5b942';
        ctx.fillStyle = 'rgba(245, 185, 66, 0.25)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(this.magnetSnap.x, this.magnetSnap.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f5b942';
        ctx.font = 'bold 9.5px Cascadia Mono, Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.magnetSnap.label, this.magnetSnap.x + 9, this.magnetSnap.y);
        ctx.restore();
      }
    }

    _renderOne(ctx, d, h, frames, activeIdx, isSel, isHov, isDraft) {
      ctx.save();
      switch (d.type) {
        case 'trendline':
        case 'ray':
        case 'extline':
          this._renderLineTool(ctx, d, h, isSel, isHov);
          break;
        case 'hline':
        case 'hray':
          this._renderHorizontal(ctx, d, h, isSel);
          break;
        case 'vline':
          this._renderVertical(ctx, d, h, frames, isSel);
          break;
        case 'channel':
          this._renderChannel(ctx, d, h, isSel);
          break;
        case 'fibRetrace':
          this._renderFibRetrace(ctx, d, h, isSel);
          break;
        case 'fibExt':
          this._renderFibExt(ctx, d, h, isSel);
          break;
        case 'frvp':
          this._renderFRVP(ctx, d, h, frames, activeIdx, isSel);
          break;
        case 'avwap':
          this._renderAVWAP(ctx, d, h, frames, activeIdx, isSel);
          break;
        case 'ruler':
          this._renderRuler(ctx, d, h, frames, activeIdx, isSel);
          break;
        case 'longPos':
        case 'shortPos':
          this._renderTradePlanner(ctx, d, h, frames, activeIdx, isSel);
          break;
        case 'rect':
          this._renderRect(ctx, d, h, isSel);
          break;
        case 'arrow':
          this._renderArrow(ctx, d, h, isSel);
          break;
        case 'text':
          this._renderText(ctx, d, h, isSel);
          break;
      }

      if ((isSel || isHov) && !isDraft) {
        this._renderHandles(ctx, d, h, isSel);
      }
      ctx.restore();
    }

    _renderHandles(ctx, d, h, isSel) {
      const handles = this._getHandles(d, h);
      const locked = d.locked || this.prefs.lockAll;
      for (const hnd of handles) {
        ctx.beginPath();
        ctx.arc(hnd.x, hnd.y, isSel ? HANDLE_RADIUS : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = locked ? '#4a5d73' : '#0c1118';
        ctx.fill();
        ctx.lineWidth = 1.6;
        const tBull = this.chart?.theme?.bull || '#10b981';
        const tBear = this.chart?.theme?.bear || '#f43f5e';
        ctx.strokeStyle = locked ? '#8496ad' : (hnd.name === 'tp' ? tBull : hnd.name === 'sl' ? tBear : '#2ea0ff');
        ctx.stroke();
      }
    }

    _renderLineTool(ctx, d, h, isSel, isHov) {
      if (d.points.length < 2) return;
      const p0 = { x: h.xOf(d.points[0].barIdx), y: h.yOf(d.points[0].price) };
      const p1 = { x: h.xOf(d.points[1].barIdx), y: h.yOf(d.points[1].price) };
      const col = d.style?.color || '#2ea0ff';
      const lw = Number(d.style?.lineWidth) || 1.5;

      let ax = p0.x, ay = p0.y, bx = p1.x, by = p1.y;
      const dx = p1.x - p0.x, dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy);
      const extL = d.type === 'extline' || d.style?.extendLeft;
      const extR = d.type === 'ray' || d.type === 'extline' || d.style?.extendRight;
      if (len > 0.5) {
        const span = Math.max(h.L.plotW, h.L.plotH) * 2.5;
        if (extL) { ax = p0.x - (dx / len) * span; ay = p0.y - (dy / len) * span; }
        if (extR) { bx = p1.x + (dx / len) * span; by = p1.y + (dy / len) * span; }
      }

      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? lw + 0.6 : lw;
      applyLineDash(ctx, d.style?.lineStyle);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.setLineDash([]);

      if ((isSel || isHov || d.style?.showLabels) && d.type === 'trendline' && len > 24) {
        const dPts = d.points[1].price - d.points[0].price;
        const dTicks = Math.round(dPts / TICK_SIZE);
        const bars = Math.abs(Math.round(d.points[1].barIdx - d.points[0].barIdx));
        if (isSel || isHov) {
          const txt = `${dPts >= 0 ? '+' : ''}${dPts.toFixed(2)} pts (${dTicks >= 0 ? '+' : ''}${dTicks}t) · ${bars}b`;
          this._drawInlineTag(ctx, (p0.x + p1.x) * 0.5, (p0.y + p1.y) * 0.5 - 12, txt, col);
        }
      }
    }

    _renderHorizontal(ctx, d, h, isSel) {
      const y = h.yOf(d.points[0].price);
      if (y < h.L.plotTop - 20 || y > h.L.plotBottom + 20) return;
      const x0 = d.type === 'hray' ? h.xOf(d.points[0].barIdx) : h.L.plotLeft;
      const col = d.style?.color || '#f5b942';
      const lw = Number(d.style?.lineWidth) || 1.5;

      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? lw + 0.5 : lw;
      applyLineDash(ctx, d.style?.lineStyle);
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(h.L.plotRight, y);
      ctx.stroke();
      ctx.setLineDash([]);

      if (d.style?.showLabels !== false) {
        ctx.fillStyle = col;
        ctx.font = '10px Cascadia Mono, Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(d.points[0].price.toFixed(2), Math.max(h.L.plotLeft + 6, x0 + 6), y - 3);
      }
    }

    _renderVertical(ctx, d, h, frames, isSel) {
      const x = h.xOf(d.points[0].barIdx);
      if (x < h.L.plotLeft - 20 || x > h.L.plotRight + 20) return;
      const col = d.style?.color || '#8496ad';
      const lw = Number(d.style?.lineWidth) || 1.4;

      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? lw + 0.5 : lw;
      applyLineDash(ctx, d.style?.lineStyle || 'dashed');
      ctx.beginPath();
      ctx.moveTo(x, h.L.plotTop);
      ctx.lineTo(x, h.L.plotBottom);
      ctx.stroke();
      ctx.setLineDash([]);

      const idx = clamp(Math.round(d.points[0].barIdx), 0, Math.max(0, frames.length - 1));
      const ms = frames[idx]?.bar?.[0];
      if (ms && d.style?.showLabels !== false) {
        this._drawInlineTag(ctx, x, h.L.plotTop + 14, this.chart.fmtTime(ms), col);
      }
    }

    _renderChannel(ctx, d, h, isSel) {
      if (d.points.length < 2) return;
      const p0 = { x: h.xOf(d.points[0].barIdx), y: h.yOf(d.points[0].price) };
      const p1 = { x: h.xOf(d.points[1].barIdx), y: h.yOf(d.points[1].price) };
      const col = d.style?.color || '#2ea0ff';
      const lw = Number(d.style?.lineWidth) || 1.5;

      if (d.points.length < 3) {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
        return;
      }

      const p2 = { x: h.xOf(d.points[2].barIdx), y: h.yOf(d.points[2].price) };
      const dyOff = p2.y - p0.y;
      const q0 = { x: p0.x, y: p0.y + dyOff };
      const q1 = { x: p1.x, y: p1.y + dyOff };

      // Fill interior
      ctx.fillStyle = hexToRgba(col, d.style?.fillOpacity ?? 0.11);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(q1.x, q1.y);
      ctx.lineTo(q0.x, q0.y);
      ctx.closePath();
      ctx.fill();

      // Top & bottom parallel borders
      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? lw + 0.5 : lw;
      applyLineDash(ctx, d.style?.lineStyle);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y);
      ctx.moveTo(q0.x, q0.y); ctx.lineTo(q1.x, q1.y);
      ctx.stroke();

      // Midline
      if (d.style?.showMidline !== false) {
        ctx.strokeStyle = hexToRgba(col, 0.65);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y + dyOff * 0.5);
        ctx.lineTo(p1.x, p1.y + dyOff * 0.5);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    _renderFibRetrace(ctx, d, h, isSel) {
      if (d.points.length < 2) return;
      const x0 = h.xOf(d.points[0].barIdx);
      const x1 = h.xOf(d.points[1].barIdx);
      const y0 = h.yOf(d.points[0].price);
      const y1 = h.yOf(d.points[1].price);
      const leftX = Math.min(x0, x1);
      const rightX = d.style?.extendRight ? h.L.plotRight : Math.max(x0, x1);
      const spanX = Math.max(30, rightX - leftX);
      const p0 = d.points[0].price;
      const p1 = d.points[1].price;
      const levels = d.style?.fibExtended ? FIB_RETRACE_EXT_LEVELS : FIB_RETRACE_LEVELS;

      // Golden pocket highlight between 0.5 and 0.618
      const y50 = h.yOf(p1 + (p0 - p1) * 0.5);
      const y618 = h.yOf(p1 + (p0 - p1) * 0.618);
      ctx.fillStyle = 'rgba(245, 185, 66, 0.11)';
      ctx.fillRect(leftX, Math.min(y50, y618), spanX, Math.abs(y618 - y50));

      // Subtle shaded bands between consecutive levels
      for (let i = 0; i < levels.length - 1; i++) {
        const la = levels[i], lb = levels[i + 1];
        if (la === 0.5 && lb === 0.618) continue;
        const ya = h.yOf(p1 + (p0 - p1) * la);
        const yb = h.yOf(p1 + (p0 - p1) * lb);
        const col = FIB_LEVEL_COLORS[String(lb)] || '#2ea0ff';
        ctx.fillStyle = hexToRgba(col, 0.045);
        ctx.fillRect(leftX, Math.min(ya, yb), spanX, Math.abs(yb - ya));
      }

      // Dashed trend guide P0 -> P1
      ctx.strokeStyle = 'rgba(132, 150, 173, 0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.setLineDash([]);

      // Level lines & tabular labels
      ctx.font = '10px Cascadia Mono, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      for (const lv of levels) {
        const px = p1 + (p0 - p1) * lv;
        const yy = h.yOf(px);
        if (yy < h.L.plotTop - 16 || yy > h.L.plotBottom + 16) continue;
        const col = FIB_LEVEL_COLORS[String(lv)] || d.style?.color || '#f5b942';
        ctx.strokeStyle = col;
        ctx.lineWidth = (lv === 0.618 || lv === 0.5) ? (isSel ? 1.8 : 1.5) : 1.1;
        ctx.beginPath(); ctx.moveTo(leftX, yy); ctx.lineTo(leftX + spanX, yy); ctx.stroke();
        if (d.style?.showLabels !== false) {
          ctx.fillStyle = col;
          ctx.fillText(`${lv.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}  (${px.toFixed(2)})`, leftX + 4, yy - 2);
        }
      }
    }

    _renderFibExt(ctx, d, h, isSel) {
      if (d.points.length < 2) return;
      const p0 = { x: h.xOf(d.points[0].barIdx), y: h.yOf(d.points[0].price) };
      const p1 = { x: h.xOf(d.points[1].barIdx), y: h.yOf(d.points[1].price) };

      ctx.strokeStyle = 'rgba(176, 136, 243, 0.7)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      if (d.points.length >= 3) {
        const p2 = { x: h.xOf(d.points[2].barIdx), y: h.yOf(d.points[2].price) };
        ctx.lineTo(p2.x, p2.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      if (d.points.length < 3) return;
      const p2 = { x: h.xOf(d.points[2].barIdx), y: h.yOf(d.points[2].price) };
      const swing = d.points[1].price - d.points[0].price;
      const leftX = p2.x;
      const rightX = d.style?.extendRight ? h.L.plotRight : Math.max(leftX + 110, Math.max(p0.x, p1.x) + 70);

      ctx.font = '10px Cascadia Mono, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      for (const lv of FIB_EXT_LEVELS) {
        const px = d.points[2].price + swing * lv;
        const yy = h.yOf(px);
        if (yy < h.L.plotTop - 16 || yy > h.L.plotBottom + 16) continue;
        const col = FIB_LEVEL_COLORS[String(lv)] || d.style?.color || '#b088f3';
        ctx.strokeStyle = col;
        ctx.lineWidth = (lv === 1 || lv === 1.618) ? (isSel ? 1.8 : 1.5) : 1.1;
        ctx.beginPath(); ctx.moveTo(leftX, yy); ctx.lineTo(rightX, yy); ctx.stroke();
        if (d.style?.showLabels !== false) {
          ctx.fillStyle = col;
          ctx.fillText(`${lv.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}  (${px.toFixed(2)})`, leftX + 4, yy - 2);
        }
      }
    }

    _renderFRVP(ctx, d, h, frames, activeIdx, isSel) {
      if (d.points.length < 2) return;
      const frvp = this.computeFRVP(d, frames, activeIdx);
      const x0 = Math.min(h.xOf(d.points[0].barIdx), h.xOf(d.points[1].barIdx));
      const x1 = Math.max(h.xOf(d.points[0].barIdx), h.xOf(d.points[1].barIdx));
      const boxW = Math.max(16, x1 - x0);
      const col = d.style?.color || '#2ea0ff';

      if (!frvp) {
        const y0 = Math.min(h.yOf(d.points[0].price), h.yOf(d.points[1].price));
        const y1 = Math.max(h.yOf(d.points[0].price), h.yOf(d.points[1].price));
        ctx.strokeStyle = col;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(x0, y0, boxW, Math.max(12, y1 - y0));
        ctx.setLineDash([]);
        return;
      }

      const yTop = h.yOf(frvp.highPrice + TICK_SIZE * 0.5);
      const yBot = h.yOf(frvp.lowPrice - TICK_SIZE * 0.5);
      const boxH = Math.max(12, yBot - yTop);
      const yVah = h.yOf(frvp.vahPrice);
      const yVal = h.yOf(frvp.valPrice);
      const yPoc = h.yOf(frvp.pocPrice);

      // Range container & 70% Value Area shading
      ctx.fillStyle = 'rgba(19, 26, 36, 0.42)';
      ctx.fillRect(x0, yTop, boxW, boxH);
      ctx.fillStyle = hexToRgba(col, 0.08);
      ctx.fillRect(x0, Math.min(yVah, yVal), boxW, Math.abs(yVal - yVah));

      ctx.strokeStyle = isSel ? '#2ea0ff' : 'rgba(132, 150, 173, 0.45)';
      ctx.lineWidth = isSel ? 1.4 : 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x0, yTop, boxW, boxH);
      ctx.setLineDash([]);

      // Horizontal Volume + Delta histogram rows
      const maxBarW = Math.min(Math.max(26, boxW * 0.62), 160);
      const tickPxH = Math.max(1.5, Math.abs(h.yOf(0) - h.yOf(TICK_SIZE)));
      const rowH = Math.max(1.4, tickPxH - 0.6);

      for (const row of frvp.rows) {
        const ry = h.yOf(row.price);
        if (ry < h.L.plotTop - 4 || ry > h.L.plotBottom + 4) continue;
        const wTot = (row.total / Math.max(1, frvp.maxRowVol)) * maxBarW;
        const inVa = row.price >= frvp.valPrice && row.price <= frvp.vahPrice;
        const isPoc = Math.abs(row.price - frvp.pocPrice) < 1e-4;

        // Total volume bar
        ctx.fillStyle = isPoc
          ? 'rgba(245, 185, 66, 0.78)'
          : inVa
            ? hexToRgba(col, 0.44)
            : 'rgba(132, 150, 173, 0.24)';
        ctx.fillRect(x0 + 1, ry - rowH * 0.5, wTot, rowH);

        // Overlaid net delta bar (orderflow imbalance at level)
        const dW = (Math.abs(row.delta) / Math.max(1, frvp.maxRowVol)) * maxBarW;
        if (dW > 1.2) {
          ctx.fillStyle = row.delta >= 0 ? 'rgba(38, 198, 160, 0.65)' : 'rgba(239, 83, 80, 0.65)';
          ctx.fillRect(x0 + 1, ry - rowH * 0.25, dW, Math.max(1, rowH * 0.5));
        }
      }

      // POC, VAH, VAL horizontal lines
      const lineRight = d.style?.extendRight ? h.L.plotRight : x1;
      ctx.strokeStyle = '#f5b942';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(x0, yPoc); ctx.lineTo(lineRight, yPoc); ctx.stroke();

      ctx.strokeStyle = 'rgba(100, 181, 246, 0.72)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x0, yVah); ctx.lineTo(lineRight, yVah);
      ctx.moveTo(x0, yVal); ctx.lineTo(lineRight, yVal);
      ctx.stroke();
      ctx.setLineDash([]);

      // Crisp header readout above box
      if (d.style?.showLabels !== false) {
        const dSign = frvp.netDelta >= 0 ? '+' : '';
        const hdr = `FRVP · V ${fmtCompact(frvp.totalVol)} · Δ ${dSign}${fmtCompact(frvp.netDelta)} · POC ${frvp.pocPrice.toFixed(2)}`;
        this._drawInlineTag(ctx, x0 + boxW * 0.5, Math.max(h.L.plotTop + 12, yTop - 10), hdr, '#f5b942');
      }
    }

    _renderAVWAP(ctx, d, h, frames, activeIdx, isSel) {
      const av = this.computeAVWAP(d, frames, activeIdx);
      const col = d.style?.color || '#f5b942';
      const lw = Number(d.style?.lineWidth) || 2;

      if (!av || !av.series.length) {
        const sx = h.xOf(d.points[0].barIdx);
        const sy = h.yOf(d.points[0].price);
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2); ctx.fill();
        return;
      }

      const series = av.series;

      // Optional ±1σ and ±2σ envelopes
      if (d.style?.showBands !== false && series.length > 1) {
        // Fill ±1σ band
        ctx.fillStyle = hexToRgba(col, 0.08);
        ctx.beginPath();
        for (let k = 0; k < series.length; k++) {
          const x = h.xOf(series[k].i);
          const y = h.yOf(series[k].vwap + series[k].std);
          if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        for (let k = series.length - 1; k >= 0; k--) {
          ctx.lineTo(h.xOf(series[k].i), h.yOf(series[k].vwap - series[k].std));
        }
        ctx.closePath();
        ctx.fill();

        // Stroke ±1σ (dashed) and ±2σ (dotted)
        for (const [mult, dash, alpha] of [[1, [4, 3], 0.58], [-1, [4, 3], 0.58], [2, [2, 3], 0.34], [-2, [2, 3], 0.34]]) {
          ctx.strokeStyle = hexToRgba(col, alpha);
          ctx.lineWidth = 1;
          ctx.setLineDash(dash);
          ctx.beginPath();
          for (let k = 0; k < series.length; k++) {
            const x = h.xOf(series[k].i);
            const y = h.yOf(series[k].vwap + series[k].std * mult);
            if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // Main AVWAP curve
      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? lw + 0.6 : lw;
      applyLineDash(ctx, d.style?.lineStyle);
      ctx.beginPath();
      for (let k = 0; k < series.length; k++) {
        const x = h.xOf(series[k].i);
        const y = h.yOf(series[k].vwap);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Anchor dot
      const first = series[0];
      ctx.fillStyle = col;
      ctx.strokeStyle = '#0c1118';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(h.xOf(first.i), h.yOf(first.vwap), 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (d.style?.showLabels !== false && av.last) {
        const lx = Math.min(h.L.plotRight - 46, h.xOf(av.last.i) + 6);
        const ly = h.yOf(av.last.vwap);
        ctx.fillStyle = col;
        ctx.font = 'bold 10px Cascadia Mono, Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`AVWAP ${av.last.vwap.toFixed(2)}`, lx, ly - 8);
      }
    }

    _renderRuler(ctx, d, h, frames, activeIdx, isSel) {
      if (d.points.length < 2) return;
      const p0 = { x: h.xOf(d.points[0].barIdx), y: h.yOf(d.points[0].price) };
      const p1 = { x: h.xOf(d.points[1].barIdx), y: h.yOf(d.points[1].price) };
      const m = this.computeRuler(d.points[0], d.points[1], frames, activeIdx);
      const isUp = m.dPts >= 0;
      const tBull = this.chart?.theme?.bull || '#10b981';
      const tBear = this.chart?.theme?.bear || '#f43f5e';
      const col = isUp ? tBull : tBear;

      const xMin = Math.min(p0.x, p1.x);
      const yMin = Math.min(p0.y, p1.y);
      const w = Math.abs(p1.x - p0.x);
      const ht = Math.abs(p1.y - p0.y);

      ctx.fillStyle = hexToRgba(col, 0.14);
      ctx.fillRect(xMin, yMin, w, ht);
      ctx.strokeStyle = hexToRgba(col, isSel ? 0.9 : 0.65);
      ctx.lineWidth = 1.1;
      ctx.strokeRect(xMin, yMin, w, ht);

      // Center crosshair arrows inside measurement box
      const midX = (p0.x + p1.x) * 0.5;
      const midY = (p0.y + p1.y) * 0.5;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(midX, p0.y); ctx.lineTo(midX, p1.y);
      ctx.moveTo(p0.x, midY); ctx.lineTo(p1.x, midY);
      ctx.stroke();

      // Compact 2-line tabular measurement card
      const sign = m.dPts >= 0 ? '+' : '';
      const dSign = m.cumDelta >= 0 ? '+' : '';
      const line1 = `${sign}${m.dPts.toFixed(2)} pts (${sign}${m.dTicks}t) · ${sign}${m.pct.toFixed(2)}%`;
      const line2 = `${m.bars} bars · ${fmtDuration(m.durationMs)} · V ${fmtCompact(m.cumVol)} · Δ ${dSign}${fmtCompact(m.cumDelta)}`;

      ctx.font = 'bold 10.5px Cascadia Mono, Consolas, monospace';
      const tw1 = ctx.measureText(line1).width;
      ctx.font = '10px Cascadia Mono, Consolas, monospace';
      const tw2 = ctx.measureText(line2).width;
      const boxW = Math.max(tw1, tw2) + 18;
      const boxH = 36;
      const bx = clamp(midX - boxW * 0.5, h.L.plotLeft + 6, h.L.plotRight - boxW - 6);
      const by = isUp
        ? Math.max(h.L.plotTop + 6, yMin - boxH - 8)
        : Math.min(h.L.plotBottom - boxH - 6, yMin + ht + 8);

      ctx.fillStyle = 'rgba(13, 19, 28, 0.95)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeRect(bx, by, boxW, boxH);

      ctx.fillStyle = col;
      ctx.font = 'bold 10.5px Cascadia Mono, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(line1, bx + boxW * 0.5, by + 5);

      ctx.fillStyle = '#dce6f2';
      ctx.font = '10px Cascadia Mono, Consolas, monospace';
      ctx.fillText(line2, bx + boxW * 0.5, by + 20);
    }

    _renderTradePlanner(ctx, d, h, frames, activeIdx, isSel) {
      const m = this.computeTradeMetrics(d, frames, activeIdx);
      if (!m) return;
      const x0 = h.xOf(d.points[0].barIdx);
      const x1 = Math.max(x0 + 44, h.xOf(d.trade.endBarIdx));
      const boxW = x1 - x0;

      const yEn = h.yOf(m.entry);
      const yTp = h.yOf(m.target);
      const ySl = h.yOf(m.stop);

      const tBull = this.chart?.theme?.bull || '#10b981';
      const tBear = this.chart?.theme?.bear || '#f43f5e';

      // Profit (Target) Zone
      const tpTop = Math.min(yEn, yTp);
      const tpH = Math.abs(yTp - yEn);
      ctx.fillStyle = hexToRgba(tBull, isSel ? 0.22 : 0.14);
      ctx.fillRect(x0, tpTop, boxW, tpH);

      // Loss (Stop) Zone
      const slTop = Math.min(yEn, ySl);
      const slH = Math.abs(ySl - yEn);
      ctx.fillStyle = hexToRgba(tBear, isSel ? 0.22 : 0.14);
      ctx.fillRect(x0, slTop, boxW, slH);

      // Borders & price lines
      ctx.lineWidth = isSel ? 1.8 : 1.3;
      ctx.strokeStyle = tBull;
      ctx.beginPath(); ctx.moveTo(x0, yTp); ctx.lineTo(x1, yTp); ctx.stroke();

      ctx.strokeStyle = tBear;
      ctx.beginPath(); ctx.moveTo(x0, ySl); ctx.lineTo(x1, ySl); ctx.stroke();

      ctx.strokeStyle = '#dce6f2';
      ctx.lineWidth = isSel ? 1.8 : 1.4;
      ctx.beginPath(); ctx.moveTo(x0, yEn); ctx.lineTo(x1, yEn); ctx.stroke();

      // Vertical left/right hairlines
      ctx.strokeStyle = isSel ? 'rgba(220, 230, 242, 0.45)' : 'rgba(132, 150, 173, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, Math.min(yTp, ySl)); ctx.lineTo(x0, Math.max(yTp, ySl));
      ctx.moveTo(x1, Math.min(yTp, ySl)); ctx.lineTo(x1, Math.max(yTp, ySl));
      ctx.stroke();

      // Target readout bar
      const tpTxt = `TP ${m.target.toFixed(2)} · +${m.rewardPts.toFixed(2)} pts (${m.rewardTicks}t) · ${fmtDollars(m.rewardDollars)}`;
      const slTxt = `SL ${m.stop.toFixed(2)} · -${m.riskPts.toFixed(2)} pts (${m.riskTicks}t) · ${fmtDollars(-m.riskDollars)}`;
      const outColor = m.outcome === 'Target' ? tBull : m.outcome === 'Stop' ? tBear : '#f5b942';
      const loggedMark = d.trade.loggedTradeId ? ' · LOGGED' : '';
      const midTxt = `${m.isLong ? 'LONG' : 'SHORT'} ${m.instrument}×${m.contracts} · R:R ${m.rr.toFixed(2)} · ${m.outcome.toUpperCase()} ${m.netPts >= 0 ? '+' : ''}${m.netPts.toFixed(2)} (${fmtDollars(m.netDollars)})${loggedMark}`;

      ctx.font = 'bold 10px Cascadia Mono, Consolas, monospace';
      ctx.textAlign = 'left';

      // TP label
      const tpLblY = m.isLong ? yTp - 14 : yTp + 3;
      this._drawMetricStrip(ctx, x0, tpLblY, tpTxt, tBull, 'rgba(10, 16, 30, 0.92)');

      // SL label
      const slLblY = m.isLong ? ySl + 3 : ySl - 14;
      this._drawMetricStrip(ctx, x0, slLblY, slTxt, tBear, 'rgba(18, 12, 24, 0.92)');

      // Entry / R:R / Outcome summary strip right along entry divider
      this._drawMetricStrip(ctx, x0, yEn - 8, midTxt, outColor, 'rgba(13, 19, 28, 0.94)');
    }

    _drawMetricStrip(ctx, x, y, text, fg, bg) {
      ctx.font = 'bold 10px Cascadia Mono, Consolas, monospace';
      const w = ctx.measureText(text).width + 10;
      const h = 15;
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = hexToRgba(fg, 0.55);
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = fg;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x + 5, y + h * 0.5 + 0.5);
    }

    _renderRect(ctx, d, h, isSel) {
      if (d.points.length < 2) return;
      const x0 = h.xOf(d.points[0].barIdx);
      const y0 = h.yOf(d.points[0].price);
      const x1 = d.style?.extendRight ? h.L.plotRight : h.xOf(d.points[1].barIdx);
      const y1 = h.yOf(d.points[1].price);
      const col = d.style?.color || '#2ea0ff';
      const lw = Number(d.style?.lineWidth) || 1.4;

      const rx = Math.min(x0, x1);
      const ry = Math.min(y0, y1);
      const rw = Math.abs(x1 - x0);
      const rh = Math.abs(y1 - y0);

      ctx.fillStyle = hexToRgba(col, d.style?.fillOpacity ?? 0.14);
      ctx.fillRect(rx, ry, rw, rh);

      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? lw + 0.5 : lw;
      applyLineDash(ctx, d.style?.lineStyle);
      ctx.strokeRect(rx, ry, rw, rh);

      // Optional 50% equilibrium midline
      if (d.style?.showMidline !== false && rh > 10) {
        ctx.strokeStyle = hexToRgba(col, 0.65);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(rx, ry + rh * 0.5);
        ctx.lineTo(rx + rw, ry + rh * 0.5);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    _renderArrow(ctx, d, h, isSel) {
      if (d.points.length < 2) return;
      const p0 = { x: h.xOf(d.points[0].barIdx), y: h.yOf(d.points[0].price) };
      const p1 = { x: h.xOf(d.points[1].barIdx), y: h.yOf(d.points[1].price) };
      const col = d.style?.color || '#f5b942';
      const lw = Number(d.style?.lineWidth) || 1.8;

      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? lw + 0.6 : lw;
      applyLineDash(ctx, d.style?.lineStyle);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      const headLen = 10 + lw * 1.5;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x - headLen * Math.cos(angle - Math.PI / 6), p1.y - headLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(p1.x - headLen * Math.cos(angle + Math.PI / 6), p1.y - headLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    }

    _renderText(ctx, d, h, isSel) {
      const x = h.xOf(d.points[0].barIdx);
      const y = h.yOf(d.points[0].price);
      const col = d.style?.color || '#dce6f2';
      const lines = String(d.text || 'Note').split('\n');

      ctx.font = '600 11.5px Segoe UI, system-ui, sans-serif';
      const maxW = Math.max(40, ...lines.map(l => ctx.measureText(l).width));
      const boxW = maxW + 18;
      const boxH = lines.length * 16 + 10;
      const bx = x - 4;
      const by = y - boxH * 0.5;

      ctx.fillStyle = 'rgba(15, 22, 32, 0.92)';
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = isSel ? '#2ea0ff' : 'rgba(55, 74, 99, 0.9)';
      ctx.lineWidth = isSel ? 1.4 : 1;
      ctx.strokeRect(bx, by, boxW, boxH);

      // Left semantic color bar
      ctx.fillStyle = col;
      ctx.fillRect(bx, by, 3, boxH);

      ctx.fillStyle = col;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], bx + 9, by + 5 + i * 16);
      }
    }

    _drawInlineTag(ctx, cx, cy, text, accentColor) {
      ctx.save();
      ctx.font = 'bold 10px Cascadia Mono, Consolas, monospace';
      const w = ctx.measureText(text).width + 12;
      const h = 16;
      const x = cx - w * 0.5;
      const y = cy - h * 0.5;
      ctx.fillStyle = 'rgba(13, 19, 28, 0.92)';
      ctx.strokeStyle = hexToRgba(accentColor, 0.65);
      ctx.lineWidth = 1;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = '#dce6f2';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx, cy + 0.5);
      ctx.restore();
    }

    // ==================== RIGHT Y-AXIS PRICE TAGS ====================
    renderAxisTags(ctx, layout, helpers) {
      if (!this.chart.layers?.drawings || this.prefs.hideAll) return;
      const frames = this.chart.session?.frames || [];
      const activeIdx = Math.min(frames.length - 1, this.chart.replayIndex ?? frames.length - 1);
      const axisLeft = layout.priceAxisLeft;
      const axisW = layout.W - axisLeft;
      const tags = [];

      for (const d of this.drawings) {
        if (d.hidden) continue;
        const isSel = d.id === this.selectedId;
        if (d.type === 'hline' || d.type === 'hray') {
          tags.push({ price: d.points[0].price, bg: d.style?.color || '#f5b942', fg: '#0c1118' });
        } else if (isSel && (d.type === 'longPos' || d.type === 'shortPos') && d.trade) {
          tags.push({ price: d.trade.targetPrice, bg: '#1a8b6f', fg: '#ffffff' });
          tags.push({ price: d.trade.entryPrice, bg: '#2e5d8c', fg: '#ffffff' });
          tags.push({ price: d.trade.stopPrice, bg: '#b83230', fg: '#ffffff' });
        } else if (isSel && d.type === 'frvp') {
          const frvp = this.computeFRVP(d, frames, activeIdx);
          if (frvp) {
            tags.push({ price: frvp.pocPrice, bg: '#d99b26', fg: '#0c1118' });
            tags.push({ price: frvp.vahPrice, bg: '#274463', fg: '#dce6f2' });
            tags.push({ price: frvp.valPrice, bg: '#274463', fg: '#dce6f2' });
          }
        } else if (d.type === 'avwap') {
          const av = this.computeAVWAP(d, frames, activeIdx);
          if (av?.last) {
            tags.push({ price: av.last.vwap, bg: d.style?.color || '#f5b942', fg: '#0c1118' });
          }
        }
      }

      if (!tags.length) return;
      ctx.save();
      ctx.font = 'bold 10.5px Cascadia Mono, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const t of tags) {
        const yy = helpers.yOf(t.price);
        if (yy < layout.plotTop || yy > layout.plotBottom) continue;
        ctx.fillStyle = t.bg;
        ctx.fillRect(axisLeft + 1, yy - 8, axisW - 2, 16);
        ctx.fillStyle = t.fg;
        ctx.fillText(Number(t.price).toFixed(2), axisLeft + 6, yy + 0.5);
      }
      ctx.restore();
    }
  }

  ChartDrawingEngine.TOOLS = TOOLS;
  ChartDrawingEngine.GROUPS = GROUPS;
  ChartDrawingEngine.ICONS = ICONS;
  ChartDrawingEngine.COLORS = DEFAULT_COLORS;

  window.ChartDrawingEngine = ChartDrawingEngine;
})();
