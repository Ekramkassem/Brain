'use strict';

/**
 * BrainFootprintChart — NinjaTrader 8-style high-performance interactive Volumetric Footprint
 * and OrderFlowContextBrain Canvas renderer.
 */
class BrainFootprintChart {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cb = callbacks;

    this.session = null;
    this.dom = null;
    this.barToLocal = new Map();
    this.eventsByLocal = new Map();
    this.stopCache = { index: -1, ptr: 0, map: new Map() };

    // Navigation & viewport state
    this.replayIndex = 0;       // Active replay cursor (bars > replayIndex are hidden in replay)
    this.rightEdgeIndex = 0;    // Fractional bar index at right edge of plot
    this.rightMarginBars = 6;   // Breathing room (in bars) between last candle and DOM rail
    this.maxRightMarginBars = 80;
    this.barWidth = 18;         // Pixels per bar (4 .. 130)
    this.chartStyle = 'auto';   // 'auto' | 'footprint' | 'candles'
    this.autoY = true;
    this.yMin = 0;
    this.yMax = 100;
    this.cvdPanelH = Number(localStorage.getItem('ofb_cvdPanelH')) || 150;
    this.stripPanelH = Number(localStorage.getItem('ofb_stripPanelH')) || 68;
    this.cvdAutoY = true;
    this.cvdYMin = -100;
    this.cvdYMax = 100;
    this.hoverSplitter = null;

    // Interaction state
    this.hoverX = null;
    this.hoverY = null;
    this.hoverLocalIdx = null;
    this.hoverStrip = null;
    this.selectedFill = null;
    this.dragMode = null; // 'pan' | 'yscale'
    this.dragStart = null;
    this.touchState = null;
    this._lastTapTime = 0;

    // Layer visibility toggles
    this.layers = {
      footprint: true,
      imbalance: true,
      zones: true,
      profiles: true,
      hvn: true,
      pocs: true,
      stopProfile: true,
      dom: true,
      markers: true,
      agreements: true,
      ema: true,
      strip: true,
      cvdPanel: true,
      hud: true,
      customSignals: true
    };
    this.customSignalDefs = [];
    this.customSignalMatches = {};

    this.visualOpts = {
      displayMode: 'Execution',
      showDeltaProfile: true,
      showDevelopingPoc: true,
      showHvnBands: true,
      showHvnHistograms: true,
      showAbsorptionBubbles: true,
      showPersistentZones: true,
      showEffortZones: true,
      showEffortZoneBorders: true,
      showEffortSignals: true,
      showStackedImbalance: true,
      showStackedMilestones: true,
      showAgreementBracket: true,
      showSweepIcons: true,
      showAggSweepChevrons: false,
      showChochBosPills: true,
      showStopRuns: true,
      showIcebergs: true,
      showHeatmapEvents: true,
      showPhaseMarkers: true,
      showTapeGlow: true,
      showLiveDepthShading: true,
      showDomChanges: false,
      renderBehindCandles: true,
      heatmapRangeTicks: 220,
      domMaxWidthPx: 100,
      performanceMode: false,
      hideGraphicsDuringPlayback: false,
      showSessionContext: true,
      deepEffortZoneLimit: 0,
      deepEffortAskColor: '#66CDAA',
      deepEffortBidColor: '#9370DB',
      deepEffortAskBorderColor: '#66CDAA',
      deepEffortBidBorderColor: '#9370DB',
      deepEffortZoneOpacity: 13,
      deepEffortZoneLineWidth: 1,
      deepEffortShowScoreLabel: true,
      deepEffortShowCvdDots: false,
      stackedImbalanceStyle: 'CenterLine',
      stackedImbalanceActiveLimit: 3,
      stackedImbalanceCompletedLimit: 2,
      stackedImbalanceLookbackBars: 80,
      stackedImbalanceOpacity: 60,
      agreementBracketBars: 8,
      enableZoneReactions: true,
      enableAuto50Retest: true,
      useAtasHvn: true,
      useAtasHeavyAbsorption: true,
      useDeepEfforts: true,
      enableTapeSpeed: true
    };
    this.isPlaying = false;
    this.cvdVisualOpts = {
      showZeroLine: true,
      showPriceDots: true,
      showLabels: true,
      bullColor: '#32cd32',
      bearColor: '#dc143c',
      wickColor: '#c0c0c0',
      showAutoPatterns: true,
      patternWickRatio: 2.0,
      patternMinDelta: 15
    };

    this.colors = {
      StackBull: '#18bcbb',
      StackBear: '#f38b4a',
      effort: '#b088f3',
      absorption: '#f3a762',
      retest: '#6c9fff',
      bull: '#26c6a0',
      bear: '#ef5350',
      poc: '#ffd166',
      vwap: '#64b5f6'
    };

    this.markerShapes = {
      Bos: '▲', Choch: '◆', Sweep: '⚡', ZoneReaction: '◇',
      EarlyAbsorption: '●', Retest50Entry: '▽', StopRun: '✖',
      AggressiveSweep: '⌃', Iceberg: '❄', HeatmapWallAbsorb: '▣', HeatmapWallPull: '▢'
    };
    this.markerColors = {
      Bos: '#ffd166', Choch: '#f4a261', Sweep: '#e9c46a', ZoneReaction: '#8ecae6',
      EarlyAbsorption: '#90be6d', Retest50Entry: '#6c9fff', StopRun: '#ef476f',
      AggressiveSweep: '#ff9f1c', Iceberg: '#b088f3', HeatmapWallAbsorb: '#b388eb', HeatmapWallPull: '#8093f1'
    };
    this.stripLabels = ['PRICE', 'CVD', 'TAPE', 'DOM', 'LIQ', 'BRAIN', 'NEXT'];

    this.timeFmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    this.shortTimeFmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit'
    });

    this._raf = null;
    this._layout = null;
    this._cvdCache = null;
    this._bindEvents();
  }

  fmtTime(ms) { return ms ? this.timeFmt.format(new Date(ms)) : '--:--:--'; }
  fmtShortTime(ms) { return ms ? this.shortTimeFmt.format(new Date(ms)) : '--:--'; }

  setSession(session, opts = {}) {
    this.session = session;
    this.barToLocal = new Map((session?.frames || []).map((f, i) => [f.barIndex, i]));
    this.eventsByLocal = new Map();
    for (const ev of session?.drawEvents || []) {
      const i = this.barToLocal.get(ev[0]);
      if (i == null) continue;
      if (!this.eventsByLocal.has(i)) this.eventsByLocal.set(i, []);
      this.eventsByLocal.get(i).push(ev);
    }
    this.stopCache = { index: -1, ptr: 0, map: new Map() };
    this._cvdCache = null;
    this.selectedFill = null;

    const total = session?.frames?.length || 0;
    if (opts.preservePosition && total > 0) {
      this.replayIndex = Math.min(this.replayIndex, total - 1);
      this.rightEdgeIndex = Math.max(0, Math.min(this.rightEdgeIndex, this.replayIndex + this.maxRightMarginBars));
    } else {
      this.replayIndex = Math.max(0, total - 1);
      this.rightEdgeIndex = this.replayIndex + this.rightMarginBars;
      this.autoY = true;
    }
    this.requestDraw();
  }

  _syncRightMargin() {
    if (this.rightEdgeIndex >= this.replayIndex) {
      this.rightMarginBars = Math.max(0, Math.min(this.maxRightMarginBars, this.rightEdgeIndex - this.replayIndex));
    }
  }

  setReplayIndex(idx, follow = true) {
    if (!this.session?.frames?.length) return;
    const clamped = Math.max(0, Math.min(this.session.frames.length - 1, idx));
    this.replayIndex = clamped;
    if (follow) this.rightEdgeIndex = clamped + this.rightMarginBars;
    else if (this.rightEdgeIndex > clamped + this.maxRightMarginBars) this.rightEdgeIndex = clamped + this.maxRightMarginBars;
    this.requestDraw();
    this.cb.onFrameChange?.(clamped, this.session.frames[clamped]);
  }

  jumpToIndex(idx, zoomFootprint = false) {
    if (!this.session?.frames?.length) return;
    const clamped = Math.max(0, Math.min(this.session.frames.length - 1, idx));
    if (clamped > this.replayIndex) this.replayIndex = clamped;
    if (zoomFootprint && this.barWidth < 46) this.barWidth = 54;
    // Place target bar ~70% across the viewport so context before & after is visible
    const visibleBars = this._layout ? Math.max(8, Math.floor((this._layout.plotW) / this.barWidth)) : 40;
    this.rightEdgeIndex = Math.min(this.replayIndex + this.rightMarginBars, clamped + Math.floor(visibleBars * 0.25));
    this.autoY = true;
    this.requestDraw();
    this.cb.onFrameChange?.(clamped, this.session.frames[clamped]);
  }

  /**
   * Updates or appends the live forming 40-Range Volumetric bar in real time without
   * resetting the user's manual zoom/pan (follows the right edge if already at the end).
   */
  updateLiveFormingFrame(formingFrame) {
    if (!formingFrame) return;
    if (!this.session) {
      this.session = { date: 'LIVE', frames: [formingFrame], zones: {}, profiles: [], stopProfile: [], fills: [] };
      this.barToLocal = new Map([[formingFrame.barIndex, 0]]);
      this.replayIndex = 0;
      this.rightEdgeIndex = this.rightMarginBars;
      this.autoY = true;
      this.requestDraw();
      return;
    }
    const frames = this.session.frames;
    const prevLast = frames.length - 1;
    const last = frames[prevLast];
    const wasAtEnd = this.replayIndex >= prevLast && this.rightEdgeIndex >= prevLast - 1.5;
    const margin = wasAtEnd
      ? Math.max(0, Math.min(this.maxRightMarginBars, this.rightEdgeIndex - prevLast))
      : this.rightMarginBars;
    if (last && last.isForming) {
      frames[prevLast] = formingFrame;
    } else {
      frames.push(formingFrame);
      this.barToLocal.set(formingFrame.barIndex, frames.length - 1);
    }
    if (wasAtEnd) {
      this.replayIndex = frames.length - 1;
      this.rightEdgeIndex = this.replayIndex + margin;
      this.rightMarginBars = margin;
    }
    this.requestDraw();
    if (wasAtEnd) this.cb.onFrameChange?.(this.replayIndex, frames[this.replayIndex]);
  }

  /**
   * Immediately commits newly closed 40-Range bars and opens the next forming bar
   * so fast multi-bar moves never skip or jump on the chart.
   */
  appendLiveClosedFrames(closedFrames, formingFrame) {
    if (!Array.isArray(closedFrames) || !closedFrames.length) {
      if (formingFrame) this.updateLiveFormingFrame(formingFrame);
      return;
    }
    if (!this.session) {
      const all = [...closedFrames];
      if (formingFrame) all.push(formingFrame);
      this.session = { date: 'LIVE', frames: all, zones: {}, profiles: [], stopProfile: [], fills: [] };
      this.barToLocal = new Map(all.map((f, i) => [f.barIndex, i]));
      this.replayIndex = all.length - 1;
      this.rightEdgeIndex = this.replayIndex + this.rightMarginBars;
      this.autoY = true;
      this.requestDraw();
      return;
    }

    const frames = this.session.frames;
    const prevLast = frames.length - 1;
    const wasAtEnd = this.replayIndex >= prevLast && this.rightEdgeIndex >= prevLast - 1.5;
    const margin = wasAtEnd
      ? Math.max(0, Math.min(this.maxRightMarginBars, this.rightEdgeIndex - prevLast))
      : this.rightMarginBars;
    if (frames.length && frames[frames.length - 1].isForming) {
      frames.pop();
    }
    for (const cf of closedFrames) {
      const idx = frames.length;
      frames.push(cf);
      this.barToLocal.set(cf.barIndex, idx);
    }
    if (formingFrame) {
      const idx = frames.length;
      frames.push(formingFrame);
      this.barToLocal.set(formingFrame.barIndex, idx);
    }
    if (wasAtEnd && frames.length) {
      this.replayIndex = frames.length - 1;
      this.rightEdgeIndex = this.replayIndex + margin;
      this.rightMarginBars = margin;
    }
    this.requestDraw();
    if (wasAtEnd && frames.length) this.cb.onFrameChange?.(this.replayIndex, frames[this.replayIndex]);
  }

  setChartStyle(style) {
    this.chartStyle = style;
    if (style === 'footprint' && this.barWidth < 46) this.barWidth = 56;
    if (style === 'candles' && this.barWidth > 30) this.barWidth = 14;
    this.requestDraw();
  }

  setLayer(name, enabled) {
    this.layers[name] = Boolean(enabled);
    this.requestDraw();
  }

  setVisualOpt(key, value) {
    this.visualOpts[key] = value;
    this.requestDraw();
  }

  setCvdVisualOpt(key, value) {
    this.cvdVisualOpts[key] = value;
    this.requestDraw();
  }

  setCustomSignals(defs = [], matches = {}) {
    this.customSignalDefs = Array.isArray(defs) ? defs : [];
    this.customSignalMatches = matches || {};
    this.requestDraw();
  }

  syncCvdVisualOpts(settings) {
    if (!settings) return;
    const has = k => Object.prototype.hasOwnProperty.call(settings, k) && settings[k] !== '' && settings[k] != null;
    const boolVal = (k, def) => (has(k) ? String(settings[k]).toLowerCase() === 'true' : def);
    this.cvdVisualOpts.showZeroLine = boolVal('ShowZeroLine', this.cvdVisualOpts.showZeroLine);
    this.cvdVisualOpts.showPriceDots = boolVal('ShowPriceDots', this.cvdVisualOpts.showPriceDots);
    this.cvdVisualOpts.showLabels = boolVal('ShowLabels', this.cvdVisualOpts.showLabels);
    this.cvdVisualOpts.showAutoPatterns = boolVal('ShowAutoPatterns', this.cvdVisualOpts.showAutoPatterns);
    if (has('PatternWickRatio')) this.cvdVisualOpts.patternWickRatio = Math.max(1.0, Number(settings.PatternWickRatio) || 2.0);
    if (has('PatternMinDelta')) this.cvdVisualOpts.patternMinDelta = Math.max(1, Number(settings.PatternMinDelta) || 15);
    if (has('BullCandleBrush')) this.cvdVisualOpts.bullColor = this._normHex(settings.BullCandleBrush, this.cvdVisualOpts.bullColor);
    if (has('BearCandleBrush')) this.cvdVisualOpts.bearColor = this._normHex(settings.BearCandleBrush, this.cvdVisualOpts.bearColor);
    if (has('WickBrush')) this.cvdVisualOpts.wickColor = this._normHex(settings.WickBrush, this.cvdVisualOpts.wickColor);
    this.requestDraw();
  }

  _normHex(c, fallback = '#ffffff') {
    if (!c || typeof c !== 'string') return fallback;
    const s = c.trim();
    if (/^#[0-9a-fA-F]{8}$/.test(s)) return '#' + s.slice(3);
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
    return fallback;
  }

  syncVisualOptsFromSettings(settings) {
    if (!settings) return;
    const has = k => Object.prototype.hasOwnProperty.call(settings, k) && settings[k] !== '' && settings[k] != null;
    const boolVal = (k, def) => (has(k) ? String(settings[k]).toLowerCase() === 'true' : def);
    const numVal = (k, def) => (has(k) && Number.isFinite(Number(settings[k])) ? Number(settings[k]) : def);
    const colVal = (k, def) => (has(k) ? this._normHex(String(settings[k]), def) : def);
    if (has('DisplayMode')) this.visualOpts.displayMode = String(settings.DisplayMode);
    if (has('ShowHud')) this.layers.hud = boolVal('ShowHud', true);
    if (has('ShowBrainDirectionStrip')) this.layers.strip = boolVal('ShowBrainDirectionStrip', true);
    if (has('ShowSessionVolumeProfiles')) this.layers.profiles = boolVal('ShowSessionVolumeProfiles', true);
    if (has('ShowHistoricalLevels')) this.layers.pocs = boolVal('ShowHistoricalLevels', true);
    if (has('ShowStopProfile')) this.layers.stopProfile = boolVal('ShowStopProfile', true);
    if (has('ShowAtasFullDom')) this.layers.dom = boolVal('ShowAtasFullDom', true);
    if (has('ShowAgreementSignal')) this.layers.agreements = boolVal('ShowAgreementSignal', true);
    if (has('DeepEffortShowEma20')) this.layers.ema = boolVal('DeepEffortShowEma20', this.layers.ema);
    this.visualOpts.showDeltaProfile = boolVal('ShowSessionDeltaProfile', this.visualOpts.showDeltaProfile);
    this.visualOpts.showDevelopingPoc = boolVal('ShowDevelopingPoc', this.visualOpts.showDevelopingPoc);
    this.visualOpts.showHvnBands = boolVal('ShowAtasHvnBands', this.visualOpts.showHvnBands);
    this.visualOpts.showHvnHistograms = boolVal('ShowAtasHvnHistograms', this.visualOpts.showHvnHistograms);
    this.visualOpts.showAbsorptionBubbles = boolVal('ShowAtasAbsorptionBubbles', this.visualOpts.showAbsorptionBubbles);
    this.visualOpts.showPersistentZones = boolVal('ShowPersistentZones', this.visualOpts.showPersistentZones);
    this.visualOpts.showEffortZones = boolVal('ShowDeepEffortZones', this.visualOpts.showEffortZones);
    this.visualOpts.showEffortZoneBorders = boolVal('ShowDeepEffortZoneBorders', this.visualOpts.showEffortZoneBorders);
    this.visualOpts.showEffortSignals = boolVal('ShowDeepEffortSignals', this.visualOpts.showEffortSignals);
    this.visualOpts.showStackedImbalance = boolVal('ShowStackedImbalance', this.visualOpts.showStackedImbalance);
    this.visualOpts.showStackedMilestones = boolVal('ShowStackedImbalanceMilestones', this.visualOpts.showStackedMilestones);
    this.visualOpts.showAgreementBracket = boolVal('ShowAgreementBracket', this.visualOpts.showAgreementBracket);
    this.visualOpts.showSweepIcons = boolVal('ShowSweepIcons', this.visualOpts.showSweepIcons);
    this.visualOpts.showAggSweepChevrons = boolVal('ShowAggSweepChevrons', this.visualOpts.showAggSweepChevrons);
    this.visualOpts.showChochBosPills = boolVal('ShowChochBosPills', this.visualOpts.showChochBosPills);
    this.visualOpts.showStopRuns = boolVal('ShowStopRuns', this.visualOpts.showStopRuns);
    this.visualOpts.showIcebergs = boolVal('ShowIcebergs', this.visualOpts.showIcebergs);
    this.visualOpts.showHeatmapEvents = boolVal('ShowHeatmapEvents', this.visualOpts.showHeatmapEvents);
    this.visualOpts.showPhaseMarkers = boolVal('ShowSessionPhaseMarkers', this.visualOpts.showPhaseMarkers);
    this.visualOpts.showTapeGlow = boolVal('ShowTapeSpeedMarkers', this.visualOpts.showTapeGlow);
    this.visualOpts.showLiveDepthShading = boolVal('ShowLiveDepthShading', this.visualOpts.showLiveDepthShading);
    this.visualOpts.showDomChanges = boolVal('ShowDomChanges', this.visualOpts.showDomChanges);
    this.visualOpts.renderBehindCandles = boolVal('RenderBehindCandles', this.visualOpts.renderBehindCandles);
    this.visualOpts.heatmapRangeTicks = numVal('HeatmapRangeTicks', this.visualOpts.heatmapRangeTicks);
    this.visualOpts.domMaxWidthPx = numVal('AtasDomMaxWidthPx', this.visualOpts.domMaxWidthPx);
    this.visualOpts.performanceMode = boolVal('PerformanceMode', this.visualOpts.performanceMode);
    this.visualOpts.hideGraphicsDuringPlayback = boolVal('HideGraphicsDuringPlayback', this.visualOpts.hideGraphicsDuringPlayback);
    this.visualOpts.showSessionContext = boolVal('ShowSessionContext', this.visualOpts.showSessionContext);
    this.visualOpts.deepEffortZoneLimit = numVal('DeepEffortZoneLimit', this.visualOpts.deepEffortZoneLimit);
    this.visualOpts.deepEffortAskColor = colVal('DeepEffortAskColor', this.visualOpts.deepEffortAskColor);
    this.visualOpts.deepEffortBidColor = colVal('DeepEffortBidColor', this.visualOpts.deepEffortBidColor);
    this.visualOpts.deepEffortAskBorderColor = colVal('DeepEffortAskBorderColor', this.visualOpts.deepEffortAskBorderColor);
    this.visualOpts.deepEffortBidBorderColor = colVal('DeepEffortBidBorderColor', this.visualOpts.deepEffortBidBorderColor);
    this.visualOpts.deepEffortZoneOpacity = numVal('DeepEffortZoneOpacity', this.visualOpts.deepEffortZoneOpacity);
    this.visualOpts.deepEffortZoneLineWidth = numVal('DeepEffortZoneLineWidth', this.visualOpts.deepEffortZoneLineWidth);
    this.visualOpts.deepEffortShowScoreLabel = boolVal('DeepEffortShowScoreLabel', this.visualOpts.deepEffortShowScoreLabel);
    this.visualOpts.deepEffortShowCvdDots = boolVal('DeepEffortShowCvdDots', this.visualOpts.deepEffortShowCvdDots);
    if (has('StackedImbalanceStyle')) this.visualOpts.stackedImbalanceStyle = String(settings.StackedImbalanceStyle);
    this.visualOpts.stackedImbalanceActiveLimit = numVal('StackedImbalanceActiveLimit', this.visualOpts.stackedImbalanceActiveLimit);
    this.visualOpts.stackedImbalanceCompletedLimit = numVal('StackedImbalanceCompletedLimit', this.visualOpts.stackedImbalanceCompletedLimit);
    this.visualOpts.stackedImbalanceLookbackBars = numVal('StackedImbalanceLookbackBars', this.visualOpts.stackedImbalanceLookbackBars);
    this.visualOpts.stackedImbalanceOpacity = numVal('StackedImbalanceOpacity', this.visualOpts.stackedImbalanceOpacity);
    this.visualOpts.agreementBracketBars = numVal('AgreementBracketBars', this.visualOpts.agreementBracketBars);
    this.visualOpts.enableZoneReactions = boolVal('EnableZoneReactions', this.visualOpts.enableZoneReactions);
    this.visualOpts.enableAuto50Retest = boolVal('EnableAuto50Retest', this.visualOpts.enableAuto50Retest);
    this.visualOpts.useAtasHvn = boolVal('UseAtasHvn', this.visualOpts.useAtasHvn);
    this.visualOpts.useAtasHeavyAbsorption = boolVal('UseAtasHeavyAbsorption', this.visualOpts.useAtasHeavyAbsorption);
    this.visualOpts.useDeepEfforts = boolVal('UseDeepEfforts', this.visualOpts.useDeepEfforts);
    this.visualOpts.enableTapeSpeed = boolVal('EnableTapeSpeed', this.visualOpts.enableTapeSpeed);
    this.requestDraw();
  }

  setDom(dom) {
    this.dom = dom || null;
    this.requestDraw();
  }

  zoom(factor, anchorX = null) {
    const prevW = this.barWidth;
    const nextW = Math.max(4, Math.min(130, prevW * factor));
    if (Math.abs(nextW - prevW) < 0.01) return;
    if (this._layout && anchorX != null) {
      const distFromRight = this._layout.plotRight - anchorX;
      const barAtAnchor = this.rightEdgeIndex - distFromRight / prevW;
      this.barWidth = nextW;
      this.rightEdgeIndex = Math.max(0, Math.min(this.replayIndex + this.maxRightMarginBars, barAtAnchor + distFromRight / nextW));
      this._syncRightMargin();
    } else {
      this.barWidth = nextW;
    }
    this.requestDraw();
  }

  autoFit() {
    this.autoY = true;
    this.cvdAutoY = true;
    this.requestDraw();
  }

  _hitHdrBtn(mx, my) {
    for (const b of this._layout?.hdrBtns || []) {
      if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) return b;
    }
    return null;
  }

  _hitSplitter(my) {
    const L = this._layout;
    if (!L) return null;
    if (L.cvdH > 0 && Math.abs(my - L.cvdTop) <= 5) return 'cvd';
    if (L.stripH > 0 && Math.abs(my - L.stripTop) <= 5) return 'strip';
    return null;
  }

  requestDraw() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      this.draw();
    });
  }

  _bindEvents() {
    const c = this.canvas;
    window.addEventListener('resize', () => this.requestDraw());

    c.addEventListener('mousedown', e => {
      if (!this._layout) return;
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const hdrBtn = this._hitHdrBtn(mx, my);
      if (hdrBtn) {
        if (hdrBtn.action === 'settings') this.cb.onOpenIndicatorSettings?.(hdrBtn.target);
        else if (hdrBtn.action === 'remove') this.cb.onRemoveIndicator?.(hdrBtn.target);
        return;
      }
      const split = this._hitSplitter(my);
      if (split === 'cvd') {
        this.dragMode = 'resizeCvd';
        this.dragStart = { y: my, h: this.cvdPanelH, totalH: rect.height };
        c.style.cursor = 'ns-resize';
        return;
      }
      if (split === 'strip') {
        this.dragMode = 'resizeStrip';
        this.dragStart = { y: my, h: this.stripPanelH, totalH: rect.height };
        c.style.cursor = 'ns-resize';
        return;
      }
      const inCvd = this._layout.cvdH > 0 && my >= this._layout.cvdTop && my <= this._layout.cvdTop + this._layout.cvdH;
      const axisLeft = this._layout.priceAxisLeft ?? this._layout.plotRight;
      if (inCvd && mx >= axisLeft) {
        this.dragMode = 'cvdYscale';
        this.cvdAutoY = false;
        this.dragStart = { y: my, yMin: this.cvdYMin, yMax: this.cvdYMax };
        c.style.cursor = 'ns-resize';
      } else if (inCvd) {
        this.dragMode = 'cvdPan';
        this.dragStart = { x: mx, y: my, rightEdge: this.rightEdgeIndex, yMin: this.cvdYMin, yMax: this.cvdYMax };
        c.style.cursor = 'grabbing';
      } else if (mx >= axisLeft) {
        this.dragMode = 'yscale';
        this.autoY = false;
        this.dragStart = { y: my, yMin: this.yMin, yMax: this.yMax };
        c.style.cursor = 'ns-resize';
      } else {
        this.dragMode = 'pan';
        this.dragStart = { x: mx, y: my, rightEdge: this.rightEdgeIndex, yMin: this.yMin, yMax: this.yMax };
        c.style.cursor = 'grabbing';
      }
    });

    window.addEventListener('mousemove', e => {
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      if (this.dragMode && this._layout) {
        if (this.dragMode === 'resizeCvd') {
          const dy = my - this.dragStart.y;
          const maxH = Math.max(120, Math.round(this.dragStart.totalH * 0.48));
          this.cvdPanelH = Math.max(70, Math.min(maxH, Math.round(this.dragStart.h - dy)));
          localStorage.setItem('ofb_cvdPanelH', String(this.cvdPanelH));
          this.requestDraw();
        } else if (this.dragMode === 'resizeStrip') {
          const dy = my - this.dragStart.y;
          this.stripPanelH = Math.max(44, Math.min(150, Math.round(this.dragStart.h - dy)));
          localStorage.setItem('ofb_stripPanelH', String(this.stripPanelH));
          this.requestDraw();
        } else if (this.dragMode === 'cvdYscale') {
          const dy = my - this.dragStart.y;
          const mid = (this.dragStart.yMin + this.dragStart.yMax) / 2;
          const half = Math.max(20, (this.dragStart.yMax - this.dragStart.yMin) / 2);
          const scale = Math.max(0.15, Math.min(8, Math.exp(dy * 0.008)));
          this.cvdYMin = mid - half * scale;
          this.cvdYMax = mid + half * scale;
          this.requestDraw();
        } else if (this.dragMode === 'cvdPan') {
          const dx = mx - this.dragStart.x;
          const nextRight = this.dragStart.rightEdge - dx / this.barWidth;
          this.rightEdgeIndex = Math.max(0, Math.min(this.replayIndex + this.maxRightMarginBars, nextRight));
          this._syncRightMargin();
          if (!this.cvdAutoY) {
            const dy = my - this.dragStart.y;
            const span = this.dragStart.yMax - this.dragStart.yMin;
            const valPerPx = span / Math.max(1, this._layout.cvdH);
            this.cvdYMin = this.dragStart.yMin + dy * valPerPx;
            this.cvdYMax = this.dragStart.yMax + dy * valPerPx;
          }
          this.requestDraw();
        } else if (this.dragMode === 'pan') {
          const dx = mx - this.dragStart.x;
          const nextRight = this.dragStart.rightEdge - dx / this.barWidth;
          this.rightEdgeIndex = Math.max(0, Math.min(this.replayIndex + this.maxRightMarginBars, nextRight));
          this._syncRightMargin();
          if (!this.autoY) {
            const dy = my - this.dragStart.y;
            const span = this.dragStart.yMax - this.dragStart.yMin;
            const pricePerPx = span / Math.max(1, this._layout.plotH);
            this.yMin = this.dragStart.yMin + dy * pricePerPx;
            this.yMax = this.dragStart.yMax + dy * pricePerPx;
          }
          this.requestDraw();
        } else if (this.dragMode === 'yscale') {
          const dy = my - this.dragStart.y;
          const mid = (this.dragStart.yMin + this.dragStart.yMax) / 2;
          const half = (this.dragStart.yMax - this.dragStart.yMin) / 2;
          const scale = Math.max(0.15, Math.min(8, Math.exp(dy * 0.008)));
          this.yMin = mid - half * scale;
          this.yMax = mid + half * scale;
          this.requestDraw();
        }
        return;
      }

      if (mx >= 0 && mx <= rect.width && my >= 0 && my <= rect.height) {
        this.hoverX = mx;
        this.hoverY = my;
        const split = this._hitSplitter(my);
        this.hoverSplitter = split;
        if (this._hitHdrBtn(mx, my)) c.style.cursor = 'pointer';
        else if (split || (this._layout && mx >= (this._layout.priceAxisLeft ?? this._layout.plotRight))) c.style.cursor = 'ns-resize';
        else c.style.cursor = 'crosshair';
        this._updateHoverBar();
        this.requestDraw();
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.dragMode) {
        this.dragMode = null;
        c.style.cursor = 'crosshair';
      }
    });

    c.addEventListener('mouseleave', () => {
      if (!this.dragMode) {
        this.hoverX = null;
        this.hoverY = null;
        this.hoverLocalIdx = null;
        this.hoverSplitter = null;
        this.requestDraw();
      }
    });

    c.addEventListener('wheel', e => {
      if (!this._layout) return;
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const axisLeft = this._layout.priceAxisLeft ?? this._layout.plotRight;
      const inCvd = this._layout.cvdH > 0 && my >= this._layout.cvdTop && my <= this._layout.cvdTop + this._layout.cvdH;

      if (inCvd && mx >= axisLeft) {
        this.cvdAutoY = false;
        const mid = (this.cvdYMin + this.cvdYMax) / 2;
        const half = ((this.cvdYMax - this.cvdYMin) / 2) / factor;
        this.cvdYMin = mid - Math.max(25, half);
        this.cvdYMax = mid + Math.max(25, half);
        this.requestDraw();
      } else if (mx >= axisLeft) {
        // Price axis vertical zoom (NinjaTrader style)
        this.autoY = false;
        const mid = (this.yMin + this.yMax) / 2;
        const half = ((this.yMax - this.yMin) / 2) / factor;
        this.yMin = mid - Math.max(2, half);
        this.yMax = mid + Math.max(2, half);
        this.requestDraw();
      } else {
        this.zoom(factor, mx);
      }
    }, { passive: false });

    c.addEventListener('dblclick', e => {
      if (this._layout) {
        const rect = c.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const axisLeft = this._layout.priceAxisLeft ?? this._layout.plotRight;
        const inCvd = this._layout.cvdH > 0 && my >= this._layout.cvdTop && my <= this._layout.cvdTop + this._layout.cvdH;
        if (inCvd && mx >= axisLeft) {
          this.cvdAutoY = true;
          this.requestDraw();
          return;
        }
        const { plotLeft, plotRight, plotTop, plotBottom } = this._layout;
        const frames = this.session?.frames || [];
        if (frames.length && mx >= plotLeft && mx <= plotRight && my >= plotTop && my <= plotBottom) {
          const pitch = Math.max(1, this.barWidth || 18);
          const idx = Math.max(0, Math.min(frames.length - 1, Math.round(this.rightEdgeIndex - (plotRight - mx) / pitch)));
          this.hoverLocalIdx = idx;
          this.requestDraw();
          this.cb.onBarClick?.(idx, frames[idx]);
          this.cb.onBarDoubleClick?.(idx, frames[idx]);
          return;
        }
      }
      this.autoFit();
    });

    c.addEventListener('click', e => {
      if (this.hoverLocalIdx != null && this.session?.frames?.[this.hoverLocalIdx]) {
        this.cb.onBarClick?.(this.hoverLocalIdx, this.session.frames[this.hoverLocalIdx]);
      }
    });

    // ==================== TOUCH NAVIGATION (PAN + X/Y PINCH ZOOM) ====================
    const touchPos = (t, rect) => ({ x: t.clientX - rect.left, y: t.clientY - rect.top });
    const startSingleTouch = (p, rect) => {
      const axisLeft = this._layout.priceAxisLeft ?? this._layout.plotRight;
      if (p.x >= axisLeft) {
        this.autoY = false;
        this.touchState = {
          mode: 'yscale',
          x: p.x, y: p.y, moved: false,
          yMin: this.yMin, yMax: this.yMax
        };
      } else {
        this.touchState = {
          mode: 'pan',
          x: p.x, y: p.y, moved: false, yUnlocked: !this.autoY,
          rightEdge: this.rightEdgeIndex,
          yMin: this.yMin, yMax: this.yMax
        };
      }
    };
    const startPinchTouch = (p0, p1) => {
      const dx = Math.abs(p1.x - p0.x);
      const dy = Math.abs(p1.y - p0.y);
      const dist = Math.hypot(dx, dy);
      this.autoY = false;
      this.touchState = {
        mode: 'pinch',
        midX: (p0.x + p1.x) / 2,
        midY: (p0.y + p1.y) / 2,
        dx, dy, dist,
        barWidth: this.barWidth,
        rightEdge: this.rightEdgeIndex,
        yMin: this.yMin,
        yMax: this.yMax
      };
    };

    c.addEventListener('touchstart', e => {
      if (!this._layout) return;
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      if (e.touches.length === 1) {
        const p = touchPos(e.touches[0], rect);
        this.hoverX = p.x;
        this.hoverY = p.y;
        this._updateHoverBar();
        startSingleTouch(p, rect);
      } else if (e.touches.length >= 2) {
        startPinchTouch(touchPos(e.touches[0], rect), touchPos(e.touches[1], rect));
      }
    }, { passive: false });

    c.addEventListener('touchmove', e => {
      if (!this._layout || !this.touchState) return;
      e.preventDefault();
      const rect = c.getBoundingClientRect();

      if (e.touches.length === 1 && this.touchState.mode === 'pan') {
        const p = touchPos(e.touches[0], rect);
        const dx = p.x - this.touchState.x;
        const dy = p.y - this.touchState.y;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) this.touchState.moved = true;

        this.rightEdgeIndex = Math.max(0, Math.min(this.replayIndex + this.maxRightMarginBars, this.touchState.rightEdge - dx / this.barWidth));
        this._syncRightMargin();

        // Unlock free Y panning smoothly once vertical finger movement > 10px
        if (!this.touchState.yUnlocked && Math.abs(dy) > 10) {
          this.touchState.yUnlocked = true;
          this.autoY = false;
        }
        if (this.touchState.yUnlocked) {
          const span = this.touchState.yMax - this.touchState.yMin;
          const pricePerPx = span / Math.max(1, this._layout.plotH);
          this.yMin = this.touchState.yMin + dy * pricePerPx;
          this.yMax = this.touchState.yMax + dy * pricePerPx;
        }
        this.requestDraw();
      } else if (e.touches.length === 1 && this.touchState.mode === 'yscale') {
        const p = touchPos(e.touches[0], rect);
        const dy = p.y - this.touchState.y;
        if (Math.abs(dy) > 4) this.touchState.moved = true;
        const mid = (this.touchState.yMin + this.touchState.yMax) / 2;
        const half = (this.touchState.yMax - this.touchState.yMin) / 2;
        const scale = Math.max(0.15, Math.min(8, Math.exp(dy * 0.008)));
        this.yMin = mid - half * scale;
        this.yMax = mid + half * scale;
        this.requestDraw();
      } else if (e.touches.length >= 2) {
        const p0 = touchPos(e.touches[0], rect);
        const p1 = touchPos(e.touches[1], rect);
        if (this.touchState.mode !== 'pinch') {
          startPinchTouch(p0, p1);
          return;
        }
        const st = this.touchState;
        const curDx = Math.abs(p1.x - p0.x);
        const curDy = Math.abs(p1.y - p0.y);
        const curDist = Math.hypot(curDx, curDy);
        const curMidX = (p0.x + p1.x) / 2;
        const curMidY = (p0.y + p1.y) / 2;

        // Horizontal zoom (X axis) anchored around initial pinch midpoint
        const rawScaleX = st.dx >= 28 ? (curDx / st.dx) : (curDist / Math.max(20, st.dist));
        const scaleX = Math.max(0.2, Math.min(5, rawScaleX));
        const nextW = Math.max(4, Math.min(130, st.barWidth * scaleX));
        const distFromRightInit = this._layout.plotRight - st.midX;
        const distFromRightCur = this._layout.plotRight - curMidX;
        const anchorBar = st.rightEdge - distFromRightInit / st.barWidth;
        this.barWidth = nextW;
        this.rightEdgeIndex = Math.max(0, Math.min(this.replayIndex + this.maxRightMarginBars, anchorBar + distFromRightCur / nextW));
        this._syncRightMargin();

        // Vertical zoom (Y price axis) anchored around initial pinch midpoint
        const rawScaleY = st.dy >= 28 ? (curDy / st.dy) : (curDist / Math.max(20, st.dist));
        const scaleY = Math.max(0.2, Math.min(5, rawScaleY));
        const plotTop = this._layout.plotTop;
        const plotH = Math.max(1, this._layout.plotH);
        const initRatio = Math.max(0, Math.min(1, (st.midY - plotTop) / plotH));
        const curRatio = Math.max(0, Math.min(1, (curMidY - plotTop) / plotH));
        const initSpan = st.yMax - st.yMin;
        const anchorPrice = st.yMax - initRatio * initSpan;
        const nextSpan = Math.max(2, initSpan / scaleY);
        this.yMax = anchorPrice + curRatio * nextSpan;
        this.yMin = this.yMax - nextSpan;

        this.requestDraw();
      }
    }, { passive: false });

    const endTouch = e => {
      if (!this._layout) return;
      const rect = c.getBoundingClientRect();
      if (e.touches.length === 1) {
        // Lifting one finger from pinch -> transition seamlessly into 1-finger pan
        startSingleTouch(touchPos(e.touches[0], rect), rect);
        return;
      }
      if (e.touches.length === 0) {
        if (this.touchState && !this.touchState.moved && e.changedTouches.length === 1) {
          const now = Date.now();
          if (now - this._lastTapTime < 300) {
            this.autoFit();
            this._lastTapTime = 0;
          } else {
            this._lastTapTime = now;
            if (this.hoverLocalIdx != null && this.session?.frames?.[this.hoverLocalIdx]) {
              this.cb.onBarClick?.(this.hoverLocalIdx, this.session.frames[this.hoverLocalIdx]);
            }
          }
        }
        this.touchState = null;
        this.hoverX = null;
        this.hoverY = null;
        this.hoverLocalIdx = null;
        this.requestDraw();
      }
    };
    c.addEventListener('touchend', endTouch, { passive: false });
    c.addEventListener('touchcancel', endTouch, { passive: false });
  }

  _updateHoverBar() {
    this.hoverStrip = null;
    if (!this._layout || !this.session?.frames?.length || this.hoverX == null) {
      this.hoverLocalIdx = null;
      return;
    }
    if (this.hoverX < this._layout.plotLeft || this.hoverX > this._layout.plotRight) {
      this.hoverLocalIdx = null;
      return;
    }
    const idx = Math.round(this.rightEdgeIndex - (this._layout.plotRight - this.hoverX) / this.barWidth);
    if (idx >= 0 && idx <= this.replayIndex) {
      this.hoverLocalIdx = idx;
      this.cb.onHoverBar?.(idx, this.session.frames[idx]);
      // Check if hovering over the 7-row Brain Direction Strip
      const st = this._layout.stripBox;
      if (st && this.hoverY >= st.top && this.hoverY <= st.top + st.h) {
        const row = Math.floor((this.hoverY - st.top) / st.rowH);
        if (row >= 0 && row < 7) {
          this.hoverStrip = { index: idx, row, px: this.hoverX, py: this.hoverY };
        }
      }
    } else {
      this.hoverLocalIdx = null;
    }
  }

  _lx(globalBar) {
    const i = this.barToLocal.get(globalBar);
    return i == null ? -1 : i;
  }

  _stopProfileAt(target) {
    if (target < this.stopCache.index) {
      this.stopCache = { index: -1, ptr: 0, map: new Map() };
    }
    const changes = this.session?.stopProfile || [];
    while (this.stopCache.ptr < changes.length && changes[this.stopCache.ptr][0] <= target) {
      const [, tick, buy, sell] = changes[this.stopCache.ptr++];
      if (buy || sell) this.stopCache.map.set(tick, [buy, sell]);
      else this.stopCache.map.delete(tick);
    }
    this.stopCache.index = target;
    return this.stopCache.map;
  }

  draw() {
    const c = this.canvas;
    const ctx = this.ctx;
    const rect = c.getBoundingClientRect();
    const W = rect.width, H = rect.height;
    if (!W || !H) return;

    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0c1118';
    ctx.fillRect(0, 0, W, H);

    const frames = this.session?.frames;
    if (!frames || !frames.length) {
      ctx.fillStyle = '#6f849c';
      ctx.font = '14px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Select or import a session to begin.', W / 2, H / 2);
      return;
    }

    const priceAxisW = 76;
    const hasDom = Boolean(this.layers.dom && this.dom && ((this.dom.bids?.length || 0) + (this.dom.asks?.length || 0) > 0));
    const domW = hasDom ? Math.max(44, Math.min(220, Number(this.visualOpts.domMaxWidthPx) || 76)) : 0;
    const timeAxisH = 22;
    const cvdH = this.layers.cvdPanel ? Math.max(70, Math.min(Math.round(H * 0.48), this.cvdPanelH || 150)) : 0;
    const stripH = this.layers.strip ? Math.max(44, Math.min(150, this.stripPanelH || 68)) : 0;
    const footerH = this.barWidth >= 34 ? 28 : 0; // Delta/Vol footer row under footprint bars
    const plotLeft = 6;
    const plotRight = W - priceAxisW - domW;
    const priceAxisLeft = W - priceAxisW;
    const plotW = Math.max(80, plotRight - plotLeft);
    const plotTop = 10;
    const plotBottom = Math.max(100, H - timeAxisH - cvdH - stripH - footerH);
    const plotH = plotBottom - plotTop;
    const stripTop = plotBottom + footerH;
    const cvdTop = stripTop + stripH;

    // Determine visible bar index range
    const visibleCount = Math.ceil(plotW / this.barWidth) + 2;
    const lastIdx = Math.min(this.replayIndex, Math.ceil(this.rightEdgeIndex) + 1);
    const firstIdx = Math.max(0, Math.floor(this.rightEdgeIndex - visibleCount));
    const activeIdx = Math.min(this.replayIndex, Math.max(0, Math.floor(this.rightEdgeIndex)));

    // Compute Y bounds
    if (this.autoY) {
      let lo = Infinity, hi = -Infinity;
      for (let i = firstIdx; i <= lastIdx; i++) {
        const b = frames[i].bar;
        if (b[3] < lo) lo = b[3];
        if (b[2] > hi) hi = b[2];
      }
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = 0; hi = 100; }
      const pad = Math.max(2, (hi - lo) * 0.09);
      this.yMin = lo - pad;
      this.yMax = hi + pad;
    }

    const yMin = this.yMin, yMax = this.yMax;
    const ySpan = Math.max(0.5, yMax - yMin);
    const xOf = i => plotRight - (this.rightEdgeIndex - i + 0.5) * this.barWidth;
    const yOf = p => plotTop + ((yMax - p) / ySpan) * plotH;
    const pOf = y => yMax - ((y - plotTop) / plotH) * ySpan;
    const inRange = p => p >= yMin && p <= yMax;

    this._layout = { W, H, plotLeft, plotRight, priceAxisLeft, domW, plotW, plotTop, plotBottom, plotH, timeAxisH, stripH, stripTop, footerH, cvdH, cvdTop, firstIdx, lastIdx, hdrBtns: [] };
    const cvdState = this.layers.cvdPanel ? this._computeCvdDivergence(frames) : null;

    // 1. Background Grid & Right Price Axis
    this._drawGridAndAxes(ctx, W, H, plotLeft, plotRight, priceAxisLeft, plotTop, plotBottom, timeAxisH, yMin, yMax, yOf, xOf, firstIdx, lastIdx, frames);

    // Clip to main price plot area
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop, plotW, plotH);
    ctx.clip();

    const activeFrame = frames[activeIdx];
    const hideHeavy = Boolean(this.visualOpts.hideGraphicsDuringPlayback && this.isPlaying);
    const showFootprint = this.layers.footprint && (
      this.chartStyle === 'footprint' || (this.chartStyle === 'auto' && this.barWidth >= 38)
    );

    // 2. Session Phase Vertical Dividers & NT8 Radial Fast-Tape Glow Halos
    for (let i = firstIdx; i <= lastIdx; i++) {
      const f = frames[i];
      const cx = xOf(i);
      if (this.visualOpts.enableTapeSpeed && this.visualOpts.showTapeGlow && f.tapeFast && !hideHeavy) {
        const y1 = yOf(Math.min(f.bar[2], yMax));
        const y2 = yOf(Math.max(f.bar[3], yMin));
        const centerX = Math.min(plotRight - 2, cx + this.barWidth * 0.38);
        const centerY = (y1 + y2) * 0.5;
        const radiusX = Math.min(10, Math.max(2.5, this.barWidth * 0.23));
        const radiusY = Math.max(4, (y2 - y1) * 0.65 + 4);
        const extra = Math.max(0, (f.tapeRatio || 1.8) / 1.8 - 1);
        const strength = 0.38 + (0.62 * extra) / (1 + extra);

        if (this.visualOpts.performanceMode) {
          ctx.fillStyle = `rgba(255, 184, 62, ${(strength * 0.26).toFixed(2)})`;
          ctx.fillRect(centerX - radiusX, y1 - 2, radiusX * 2, Math.max(6, y2 - y1 + 4));
        } else {
          ctx.save();
          ctx.globalAlpha = strength;
          ctx.translate(centerX, centerY);
          ctx.scale(radiusX, radiusY);
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
          g.addColorStop(0, 'rgba(255, 207, 107, 1)');
          g.addColorStop(0.27, 'rgba(255, 176, 54, 0.68)');
          g.addColorStop(0.62, 'rgba(255, 156, 36, 0.22)');
          g.addColorStop(1, 'rgba(255, 156, 36, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, 1, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      if (this.visualOpts.showSessionContext && this.visualOpts.showPhaseMarkers && f.phaseStart) {
        ctx.strokeStyle = 'rgba(130, 165, 205, 0.25)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(cx, plotTop); ctx.lineTo(cx, plotBottom); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#8aa4c0';
        ctx.font = '10px Segoe UI, sans-serif';
        ctx.fillText(f.phaseStart, cx + 3, plotTop + 12);
      }
    }

    // 2b. Live Depth Shading lines from live candle to right edge at major L2 walls
    if (hasDom && this.visualOpts.showLiveDepthShading && activeFrame && !this.visualOpts.performanceMode) {
      const shadeLeft = xOf(activeIdx) + 8;
      if (plotRight > shadeLeft) {
        const refClose = activeFrame.bar[4] || 0;
        const maxDistPx = (Math.max(20, Number(this.visualOpts.heatmapRangeTicks) || 220)) * 0.25;
        const allLvls = [...(this.dom.bids || []), ...(this.dom.asks || [])];
        let maxV = 1;
        for (const [px, v] of allLvls) {
          if (refClose > 0 && Math.abs(px - refClose) > maxDistPx) continue;
          if (inRange(px) && v > maxV) maxV = v;
        }
        const wallThr = Math.max(10, maxV * 0.45);
        ctx.fillStyle = 'rgba(192, 202, 218, 0.16)';
        for (const [px, v] of allLvls) {
          if (refClose > 0 && Math.abs(px - refClose) > maxDistPx) continue;
          if (v < wallThr || !inRange(px)) continue;
          const yy = yOf(px);
          if (yy >= plotTop && yy <= plotBottom) {
            ctx.fillRect(shadeLeft, yy - 1, plotRight - shadeLeft, 2);
          }
        }
      }
    }

    // 3. ATAS HVN Bands (stop at touchBar when filled, stay historically visible)
    const activeGlobalBar = activeFrame?.barIndex ?? 0;
    const firstGlobalBar = frames[0]?.barIndex ?? 0;
    if (!hideHeavy && this.layers.hvn && this.visualOpts.useAtasHvn && this.visualOpts.showHvnBands && this.session.hvn?.nodes) {
      for (const n of this.session.hvn.nodes) {
        if (n.startBar > activeGlobalBar) continue;
        if (n.touchBar >= 0 && n.touchBar < firstGlobalBar) continue;
        let s = this._lx(n.startBar);
        if (s < 0) s = 0;
        let e = activeIdx;
        let isFilled = false;
        if (n.touchBar >= 0 && n.touchBar <= activeGlobalBar) {
          const tl = this._lx(n.touchBar);
          if (tl >= 0) { e = Math.min(activeIdx, tl); isFilled = true; }
        }
        if (e < firstIdx || s > lastIdx) continue;
        if (!inRange(n.low) && !inRange(n.high)) continue;
        const x0 = Math.max(plotLeft, xOf(Math.max(firstIdx, s)));
        const x1 = Math.min(plotRight, xOf(Math.min(lastIdx, e)) + this.barWidth / 2);
        if (x1 <= x0) continue;
        ctx.fillStyle = n.isPoc
          ? (isFilled ? 'rgba(255, 165, 0, 0.09)' : 'rgba(255, 165, 0, 0.18)')
          : (isFilled ? 'rgba(100, 149, 237, 0.07)' : 'rgba(100, 149, 237, 0.15)');
        const yTop = yOf(n.high), yBot = yOf(n.low);
        const hBand = Math.max(2, yBot - yTop);
        ctx.fillRect(x0, yTop, x1 - x0, hBand);

        if (n.isPoc && n.poc > 0 && inRange(n.poc)) {
          const yPoc = yOf(n.poc);
          ctx.strokeStyle = 'rgba(255, 180, 62, 0.72)';
          ctx.lineWidth = 1.1;
          ctx.beginPath(); ctx.moveTo(x0, yPoc); ctx.lineTo(x1, yPoc); ctx.stroke();
        }

        const totalVol = (n.ask || 0) + (n.bid || 0);
        if (totalVol > 0 && (x1 - x0) >= 86 && hBand >= 11) {
          const askDom = (n.ask || 0) >= (n.bid || 0);
          const pct = Math.round((Math.max(n.ask || 0, n.bid || 0) / totalVol) * 100);
          const lblY = yTop + hBand * 0.5;
          ctx.font = 'bold 10px Cascadia Mono, Consolas, monospace';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'right';
          ctx.fillStyle = '#eff2f9';
          ctx.fillText(Math.round(n.peak).toLocaleString('en-US'), x1 - 40, lblY);
          ctx.fillStyle = askDom ? '#4de082' : '#ff6c73';
          ctx.fillText(`| ${pct}%`, x1 - 4, lblY);
        }
      }
    }

    // 3b. ATAS HVN Histograms (supports both session.hvnHistograms and session.hvn.histograms)
    const hvnHists = this.session.hvnHistograms || this.session.hvn?.histograms || [];
    if (!hideHeavy && this.layers.hvn && this.visualOpts.useAtasHvn && this.visualOpts.showHvnHistograms && hvnHists.length) {
      for (const h of hvnHists) {
        const s = this._lx(h.first), e = this._lx(h.last);
        if (s < 0 || s > activeIdx || (e >= 0 && e < firstIdx)) continue;
        const origin = Math.max(plotLeft, xOf(Math.max(firstIdx, s)));
        const endX = Math.min(plotRight, xOf(Math.min(activeIdx, e >= 0 ? e : activeIdx)));
        const w = Math.min(72, (endX - origin) * 0.48);
        if (w < 2) continue;
        for (const [p, v] of h.volume || []) {
          if (!inRange(p)) continue;
          const rw = (w * v) / Math.max(1, h.peak);
          if (rw <= 0) continue;
          ctx.fillStyle = Math.abs(p - (h.poc ?? p)) < 0.13 ? 'rgba(255,165,0,0.35)' : 'rgba(100,149,237,0.14)';
          ctx.fillRect(origin, yOf(p + 0.125), rw, Math.max(1, yOf(p - 0.125) - yOf(p + 0.125)));
        }
      }
    }

    // 4. Session Volume & Delta Profile Histogram (crisp NT8 left-rail rendering)
    if (this.layers.profiles) {
      const profList = [];
      if (this.session.profile?.rows?.length) profList.push(this.session.profile);
      if (Array.isArray(this.session.profiles)) profList.push(...this.session.profiles);
      for (const prof of profList) {
        if (!prof?.rows?.length) continue;
        const ps = this._lx(prof.startBar);
        const pe = prof.endBar >= 0 ? this._lx(prof.endBar) : activeIdx;
        if (ps > lastIdx || (pe >= 0 && pe < firstIdx)) continue;
        let maxV = 1;
        for (const r of prof.rows) if (r[1] > maxV) maxV = r[1];
        const profW = Math.min(76, plotW * 0.14);
        const tickPx = Math.max(1.8, Math.abs(yOf(0) - yOf(0.25)));
        for (const [px, vol, delta] of prof.rows) {
          if (!inRange(px)) continue;
          const bw = (vol / maxV) * profW;
          const yy = yOf(px);
          const isPoc = prof.poc != null && Math.abs(px - prof.poc) < 0.13;
          const inside = prof.val != null && prof.vah != null && px >= prof.val && px <= prof.vah;
          ctx.fillStyle = isPoc
            ? 'rgba(255, 207, 91, 0.72)'
            : inside ? 'rgba(92, 155, 220, 0.42)' : 'rgba(108, 127, 153, 0.26)';
          ctx.fillRect(plotLeft, yy - tickPx / 2, bw, Math.max(1.5, tickPx));
          if (this.visualOpts.showDeltaProfile && delta != null && delta !== 0 && !isPoc) {
            const dw = Math.min(bw, (Math.abs(delta) / maxV) * profW);
            ctx.fillStyle = delta > 0 ? 'rgba(73, 203, 162, 0.52)' : 'rgba(233, 108, 115, 0.52)';
            ctx.fillRect(plotLeft, yy - tickPx / 2, dw, Math.max(1.5, tickPx));
          }
        }
      }
    }

    // 5. Engine Zone Bands (behind candles when RenderBehindCandles is true)
    if (!hideHeavy && this.visualOpts.renderBehindCandles && this.layers.zones && this.session.zones) {
      this._drawZones(ctx, this.session.zones, firstIdx, lastIdx, activeIdx, firstGlobalBar, activeGlobalBar, plotLeft, plotRight, xOf, yOf, inRange);
    }

    // 6. Virgin POCs & Developing POC / VAH / VAL / VWAP
    if (this.layers.pocs) {
      for (const p of this.session.zones?.pocs || []) {
        const s = this._lx(p.startBar);
        const e = p.endBar >= 0 ? this._lx(p.endBar) : -1;
        if (s < 0 || s > activeIdx || (e >= 0 && e < firstIdx) || !inRange(p.price)) continue;
        const x0 = Math.max(plotLeft, xOf(Math.max(firstIdx, s)));
        const x1 = e >= 0 ? Math.min(plotRight, xOf(Math.min(activeIdx, e))) : plotRight;
        if (x1 <= x0) continue;
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = p.isVirgin ? '#ffd166' : '#7b8aa0';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x0, yOf(p.price)); ctx.lineTo(x1, yOf(p.price)); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = p.isVirgin ? '#ffd166' : '#7b8aa0';
        ctx.font = '10px Cascadia Mono, Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('POC ' + Number(p.price).toFixed(2), x0 + 3, yOf(p.price) - 6);
        if (p.isVirgin && !p.isFilled) {
          this._drawPill(ctx, Math.min(plotRight - 22, x1), yOf(p.price), 'vPOC', '#ffc32d', 'rgba(14, 19, 29, 0.90)');
        }
      }

      // Developing POC, VAH, VAL, VWAP curves + right-side labels
      const levelDefs = [
        [0, '#ffd166', 'POC', 1.1, [2, 2], 0.65],
        [1, '#8ecae6', 'VAH', 1.0, [3, 3], 0.45],
        [2, '#8ecae6', 'VAL', 1.0, [3, 3], 0.45],
        [3, '#4ed273', 'VWAP', 1.4, [], 0.9]
      ];
      for (const [li, col, lbl, lw, dash, alpha] of levelDefs) {
        if (li === 0 && !this.visualOpts.showDevelopingPoc) continue;
        ctx.save();
        ctx.globalAlpha = alpha;
        this._drawCurve(ctx, frames, firstIdx, lastIdx, xOf, yOf, f => f.levels?.[li], col, lw, dash);
        const lastVal = activeFrame?.levels?.[li];
        if (lastVal > 0 && inRange(lastVal)) {
          ctx.fillStyle = col;
          ctx.font = '9.5px Cascadia Mono, Consolas, monospace';
          ctx.textAlign = 'right';
          ctx.fillText(`${lbl} ${lastVal.toFixed(2)}`, plotRight - 4, yOf(lastVal) - 5);
        }
        ctx.restore();
      }
    }

    // 7. Effort EMA20 & Deep Effort CVD Dots
    if (this.layers.ema && this.visualOpts.useDeepEfforts) {
      this._drawCurve(ctx, frames, firstIdx, lastIdx, xOf, yOf, f => f.effortEma, '#4ed273', 1.4, []);
      if (this.visualOpts.deepEffortShowCvdDots) {
        for (let i = firstIdx; i <= lastIdx; i++) {
          const f = frames[i];
          if (!f.effortCvd) continue;
          const p = f.effortCvd > 0 ? f.bar[3] - 1.5 : f.bar[2] + 1.5;
          if (!inRange(p)) continue;
          ctx.fillStyle = f.effortCvd > 0 ? '#ffd700' : '#ee82ee';
          ctx.beginPath();
          ctx.arc(xOf(i), yOf(p), 2.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 8. Stop Profile Histogram (left edge, with peak S+/S- labels like NT8)
    if (!hideHeavy && this.layers.stopProfile && this.visualOpts.displayMode === 'Analysis') {
      const stopMap = this._stopProfileAt(activeIdx);
      if (stopMap.size) {
        let maxS = 1;
        for (const [b, s] of stopMap.values()) maxS = Math.max(maxS, b, s);
        const volTxt = n => n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(n);
        for (const [tick, [b, s]] of stopMap.entries()) {
          const px = tick * 0.25;
          if (!inRange(px)) continue;
          const yy = yOf(px);
          if (b > 0) {
            ctx.fillStyle = 'rgba(255, 210, 65, 0.45)';
            ctx.fillRect(plotLeft + 2, yy - 1.5, 6 + (b / maxS) * 64, 2.4);
          }
          if (s > 0) {
            ctx.fillStyle = 'rgba(255, 120, 55, 0.45)';
            ctx.fillRect(plotLeft + 2, yy + 1, 6 + (s / maxS) * 64, 2.4);
          }
          if (b >= maxS * 0.7 || s >= maxS * 0.7) {
            ctx.fillStyle = '#ffe18c';
            ctx.font = '9px Cascadia Mono, Consolas, monospace';
            ctx.textAlign = 'left';
            ctx.fillText('S' + (b >= s ? '+' : '-') + volTxt(Math.max(b, s)), plotLeft + 10 + Math.max(6 + (b / maxS) * 64, 6 + (s / maxS) * 64), yy);
          }
        }
      }
    }

    // 9. Candles OR Volumetric Footprint Clusters
    const pxPerTick = Math.abs(yOf(0) - yOf(0.25));
    for (let i = firstIdx; i <= lastIdx; i++) {
      const f = frames[i];
      const cx = xOf(i);
      if (showFootprint) {
        this._drawFootprintBar(ctx, f, cx, yOf, pxPerTick);
      } else {
        this._drawCandleBar(ctx, f, cx, yOf);
      }
    }

    // 9b. Engine Zone Bands in front of candles when RenderBehindCandles is false
    if (!hideHeavy && !this.visualOpts.renderBehindCandles && this.layers.zones && this.session.zones) {
      this._drawZones(ctx, this.session.zones, firstIdx, lastIdx, activeIdx, firstGlobalBar, activeGlobalBar, plotLeft, plotRight, xOf, yOf, inRange);
    }

    // 10. Rich Vector Markers, Analytical Arrows, Deep Effort Pills, Heavy Absorption Bubbles, Zone Milestones & DrawEvents
    if (this.layers.markers && !hideHeavy) {
      const volTxt = n => n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(n);

      // 10a. Per-bar compact fallback label above high only when no vector pill handles those items
      ctx.font = '10.5px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = firstIdx; i <= lastIdx; i++) {
        const f = frames[i];
        const ms = f.markers || [];
        const hasStructMarker = ms.some(m => m[0] === 'Bos' || m[0] === 'Choch');
        const hasRxnMarker = ms.some(m => m[0] === 'ZoneReaction');
        const hasAgreePill = Boolean(f.agreement) || (f.proposed?.votes >= 5);
        const label = [
          (f.event && !hasStructMarker) ? (Math.abs(f.event) === 2 ? 'CHoCH' : 'BOS') : '',
          (f.reaction && !hasRxnMarker && !this.layers.agreements) ? 'RXN' : '',
          (hasAgreePill && !this.layers.agreements) ? ('★' + (f.agreement?.votes ?? f.proposed?.votes)) : '',
          (f.deferred && !this.layers.agreements) ? '↳' : ''
        ].filter(Boolean).join(' ');
        if (label) {
          ctx.fillStyle = '#ffe09a';
          ctx.fillText(label, xOf(i), yOf(f.bar[2]) - 9);
        }
        // Analytical signal arrows
        if (f.analytical) {
          const bull = f.analytical > 0;
          const p = bull ? f.bar[3] : f.bar[2];
          ctx.fillStyle = bull ? '#61e0bf' : '#ff9188';
          ctx.font = '12px Segoe UI, sans-serif';
          ctx.fillText(bull ? '▲' : '▼', xOf(i), yOf(p) + (bull ? 15 : -15));
          ctx.font = '10.5px Segoe UI, sans-serif';
        }
      }

      // 10b. Markers with their original NT8 vector intent (Sweep, AggressiveSweep, RXN ★, STOP, 50% IN, EarlyAbsorption diamond, BOS/CHoCH pills)
      for (let i = firstIdx; i <= lastIdx; i++) {
        const f = frames[i];
        if (!f.markers?.length) continue;
        const xx = xOf(i);
        for (const [kind, dir, p, tag, isStar] of f.markers) {
          if (!inRange(p)) continue;
          const yy = yOf(p), bull = dir > 0;
          const fg = this.markerColors[kind] || '#e2ecf7';
          if (kind === 'Sweep') {
            if (!this.visualOpts.showSweepIcons) continue;
            ctx.fillStyle = bull ? 'rgba(0,225,255,0.22)' : 'rgba(255,165,45,0.22)';
            ctx.beginPath(); ctx.arc(xx, yy + (bull ? 15 : -15), 9, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = fg; ctx.font = '12px Segoe UI, sans-serif'; ctx.textAlign = 'center';
            ctx.fillText('⚡', xx, yy + (bull ? 16 : -14));
          } else if (kind === 'AggressiveSweep') {
            if (!this.visualOpts.showAggSweepChevrons) continue;
            ctx.strokeStyle = fg; ctx.lineWidth = 1.6;
            const cy = yy + (bull ? 16 : -16), d = bull ? -1 : 1;
            ctx.beginPath(); ctx.moveTo(xx - 4.5, cy - d * 2); ctx.lineTo(xx, cy + d * 2.5); ctx.lineTo(xx + 4.5, cy - d * 2); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(xx - 4.5, cy - d * 5); ctx.lineTo(xx, cy - d * 1); ctx.lineTo(xx + 4.5, cy - d * 5); ctx.stroke();
          } else if (kind === 'ZoneReaction') {
            if (!this.visualOpts.enableZoneReactions) continue;
            const text = tag || (bull ? 'RXN ▲' : 'RXN ▼');
            this._drawPill(ctx, xx, yy + (bull ? 22 : -22), text, isStar ? '#ffdc4b' : bull ? '#2ae888' : '#ff556c', isStar ? 'rgba(58,44,12,0.92)' : bull ? 'rgba(16,52,36,0.92)' : 'rgba(58,18,28,0.92)');
          } else if (kind === 'StopRun') {
            if (!this.visualOpts.showStopRuns) continue;
            this._drawPill(ctx, xx, yy + (bull ? -22 : 22), tag || (bull ? 'STOP ▲' : 'STOP ▼'), '#ffdc4b', 'rgba(58,44,12,0.92)');
          } else if (kind === 'Retest50Entry') {
            if (!this.visualOpts.enableAuto50Retest) continue;
            this._drawPill(ctx, xx, yy + (bull ? 20 : -20), tag || (bull ? '50% IN ▲' : '50% IN ▼'), '#ffdc4b', 'rgba(58,44,12,0.92)');
          } else if (kind === 'EarlyAbsorption') {
            if (!this.visualOpts.showPersistentZones) continue;
            const cy = yy + (bull ? 28 : -28);
            ctx.fillStyle = bull ? 'rgba(42,232,136,0.22)' : 'rgba(255,85,108,0.22)';
            ctx.beginPath(); ctx.arc(xx, cy, 11, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#0c1018';
            ctx.strokeStyle = bull ? '#2ae888' : '#ff556c';
            ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.moveTo(xx, cy - 7); ctx.lineTo(xx + 7, cy); ctx.lineTo(xx, cy + 7); ctx.lineTo(xx - 7, cy); ctx.closePath();
            ctx.fill(); ctx.stroke();
          } else if (kind === 'Choch' || kind === 'Bos') {
            if (!this.visualOpts.showChochBosPills) continue;
            this._drawPill(ctx, xx, yy + (bull ? -18 : 18), tag || (kind === 'Choch' ? (bull ? 'CHoCH ▲' : 'CHoCH ▼') : (bull ? 'BOS ▲' : 'BOS ▼')), bull ? '#2ae888' : '#ff556c', bull ? 'rgba(16,52,36,0.92)' : 'rgba(58,18,28,0.92)');
          } else if (kind === 'Iceberg') {
            if (!this.visualOpts.showIcebergs) continue;
            this._drawPill(ctx, xx, yy + (bull ? 18 : -18), tag || '❄ ICE', '#b088f3', 'rgba(28,18,48,0.92)');
          } else if (kind === 'HeatmapWallAbsorb') {
            if (!this.visualOpts.showHeatmapEvents) continue;
            this._drawPill(ctx, xx, yy + (bull ? 24 : -24), tag || '▣ WALL ABS', '#b388eb', 'rgba(32,16,52,0.92)');
          } else if (kind === 'HeatmapWallPull') {
            if (!this.visualOpts.showHeatmapEvents) continue;
            this._drawPill(ctx, xx, yy + (bull ? 24 : -24), tag || '▢ WALL PULL', '#8093f1', 'rgba(18,24,48,0.92)');
          } else {
            ctx.fillStyle = fg; ctx.font = '11px Segoe UI, sans-serif'; ctx.textAlign = 'center';
            ctx.fillText((this.markerShapes[kind] || '•') + (tag ? ' ' + tag : ''), xx, yy - 10);
          }
        }
        // Render StopRunSignal / Retest50EntrySignal series fallback if bar has signal without duplicate marker
        if (f.stopRunSignal && this.visualOpts.showStopRuns && !(f.markers || []).some(m => m[0] === 'StopRun')) {
          const bull = f.stopRunSignal > 0;
          const yy = yOf(bull ? f.bar[3] : f.bar[2]);
          this._drawPill(ctx, xx, yy + (bull ? -22 : 22), bull ? 'STOP ▲' : 'STOP ▼', '#ffdc4b', 'rgba(58,44,12,0.92)');
        }
        if (f.retest50Signal && this.visualOpts.enableAuto50Retest && !(f.markers || []).some(m => m[0] === 'Retest50Entry')) {
          const bull = f.retest50Signal > 0;
          const yy = yOf(bull ? f.bar[3] : f.bar[2]);
          this._drawPill(ctx, xx, yy + (bull ? 20 : -20), bull ? '50% IN ▲' : '50% IN ▼', '#ffdc4b', 'rgba(58,44,12,0.92)');
        }
        if (f.earlyAbsSignal && this.visualOpts.showPersistentZones && !(f.markers || []).some(m => m[0] === 'EarlyAbsorption')) {
          const bull = f.earlyAbsSignal > 0;
          const cy = yOf(bull ? f.bar[3] : f.bar[2]) + (bull ? 28 : -28);
          ctx.fillStyle = bull ? 'rgba(42,232,136,0.22)' : 'rgba(255,85,108,0.22)';
          ctx.beginPath(); ctx.arc(xx, cy, 11, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#0c1018';
          ctx.strokeStyle = bull ? '#2ae888' : '#ff556c';
          ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(xx, cy - 7); ctx.lineTo(xx + 7, cy); ctx.lineTo(xx, cy + 7); ctx.lineTo(xx - 7, cy); ctx.closePath();
          ctx.fill(); ctx.stroke();
        }
        if (f.reaction && this.visualOpts.enableZoneReactions && !(f.markers || []).some(m => m[0] === 'ZoneReaction')) {
          const bull = f.reaction > 0;
          const yy = yOf(bull ? f.bar[3] : f.bar[2]);
          this._drawPill(ctx, xx, yy + (bull ? 22 : -22), bull ? 'RXN ▲' : 'RXN ▼', bull ? '#2ae888' : '#ff556c', bull ? 'rgba(16,52,36,0.92)' : 'rgba(58,18,28,0.92)');
        }
      }

      // 10c. Deep Effort Signal Pills (e.g. "▲ A+ EXHAUST 8/10")
      if (this.visualOpts.useDeepEfforts && this.visualOpts.showEffortSignals && this.visualOpts.deepEffortShowScoreLabel) {
        for (let i = firstIdx; i <= lastIdx; i++) {
          const f = frames[i];
          if (!f.effortLabel) continue;
          const bull = f.effortScore > 0;
          const p = bull ? f.bar[3] : f.bar[2];
          if (!inRange(p)) continue;
          const text = (bull ? '▲ ' : '▼ ') + String(f.effortLabel).split('·')[0].trim();
          this._drawPill(ctx, xOf(i), yOf(p) + (bull ? 26 : -26), text, bull ? '#45e4a8' : '#eb8af5', 'rgba(13,20,32,0.92)');
        }
      }

      // 10d. ATAS Heavy Absorption Bubbles (circular volume rings on Bid/Ask absorption ticks)
      if (this.visualOpts.useAtasHeavyAbsorption && this.visualOpts.showAbsorptionBubbles) {
        for (let i = firstIdx; i <= lastIdx; i++) {
          const f = frames[i];
          if (!f.heavy) continue;
          const xx = xOf(i);
          for (const [v, p, col] of [[f.heavy.ask, f.heavy.askTick, '#ff4500'], [f.heavy.bid, f.heavy.bidTick, '#00ff7f']]) {
            if (!(v > 0) || !inRange(p)) continue;
            const radius = Math.max(8, Math.min(20, 8 + Math.sqrt(v) * 0.42));
            const yy = yOf(p);
            ctx.fillStyle = 'rgba(14, 20, 30, 0.88)';
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(xx, yy, radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 10px Cascadia Mono, Consolas, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(volTxt(v), xx, yy + 0.5);
          }
        }
      }

      // 10e. Zone Milestones (touch ring + hold dot) for stack & absorption zones
      const milestoneZones = [
        ...(this.visualOpts.showStackedImbalance && this.visualOpts.showStackedMilestones ? (this.session.zones?.stack || []) : []),
        ...(this.visualOpts.showPersistentZones ? (this.session.zones?.absorption || []) : [])
      ];
      for (const z of milestoneZones) {
        const s = this._lx(z.startBar), e = z.endBar >= 0 ? this._lx(z.endBar) : -1;
        if (s < 0 || s > activeIdx || (e >= 0 && e < firstIdx)) continue;
        const center = (z.bottom + z.top) / 2;
        if (!inRange(center)) continue;
        const col = z.isBull ? '#2ad8ff' : '#ff984c';
        const tb = z.firstTouchBar >= 0 ? this._lx(z.firstTouchBar) : -1;
        const hb = z.holdBar >= 0 ? this._lx(z.holdBar) : -1;
        if (tb >= firstIdx && tb <= activeIdx) {
          ctx.strokeStyle = col; ctx.lineWidth = 1.1;
          ctx.beginPath(); ctx.arc(xOf(tb), yOf(center), 3.2, 0, Math.PI * 2); ctx.stroke();
        }
        if (hb >= firstIdx && hb <= activeIdx) {
          ctx.fillStyle = col;
          ctx.beginPath(); ctx.arc(xOf(hb), yOf(center), 2.2, 0, Math.PI * 2); ctx.fill();
        }
      }

      // 10f. Draw.Text / Draw.Dot / Draw.Triangle events from smartDeepEffortsNQ
      for (let i = firstIdx; i <= lastIdx; i++) {
        const list = this.eventsByLocal.get(i);
        if (!list) continue;
        for (const [, kind, p, text, color] of list) {
          if (!(p > 0) || !inRange(p)) continue;
          const xx = xOf(i), yy = yOf(p);
          ctx.fillStyle = color || '#e2ecf7';
          if (kind === 'Dot') { ctx.beginPath(); ctx.arc(xx, yy, 2.5, 0, Math.PI * 2); ctx.fill(); }
          else if (kind === 'TriangleUp') { ctx.font = '11px Segoe UI, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('▲', xx, yy); }
          else if (kind === 'TriangleDown') { ctx.font = '11px Segoe UI, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('▼', xx, yy); }
          else if (kind === 'Text' && text) { ctx.font = '9px Segoe UI, sans-serif'; ctx.textAlign = 'left'; ctx.fillText(String(text), xx + 2, yy); }
        }
      }
    }

    // 11. Agreement ★ Signals (NT8 Gold Callout + Dotted Leader), Deferred Confirmations & Trade Brackets
    if (this.layers.agreements) {
      for (let i = firstIdx; i <= lastIdx; i++) {
        const f = frames[i];
        const cx = xOf(i);
        const agr = f.agreement || (f.proposed?.votes >= 5 ? f.proposed : null);
        if (agr) {
          const isBull = (agr.side ?? 1) > 0;
          const anchorY = isBull ? yOf(f.bar[3]) + 4 : yOf(f.bar[2]) - 4;
          const boxY = Math.max(plotTop + 14, Math.min(plotBottom - 14, isBull ? yOf(f.bar[3]) + 44 : yOf(f.bar[2]) - 44));
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 220, 75, 0.72)';
          ctx.setLineDash([2, 2]);
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(cx, anchorY); ctx.lineTo(cx, boxY); ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
          this._drawPill(
            ctx, cx, boxY,
            `★ ${agr.votes} ${isBull ? 'LONG' : 'SHORT'}`,
            '#ffdc4b',
            isBull ? 'rgba(14, 34, 24, 0.96)' : 'rgba(42, 16, 20, 0.96)'
          );
        }
        if (f.deferred) {
          const isBull = (f.deferred.side ?? 1) > 0;
          const sy = isBull ? yOf(f.bar[3]) + 62 : yOf(f.bar[2]) - 62;
          this._drawPill(ctx, cx, sy, `DEF ${isBull ? '▲' : '▼'}`, '#ffe082', '#3a2d10');
        }
      }

      // Draw active proposed bracket on the current replay bar
      if (activeFrame?.proposed) {
        const p = activeFrame.proposed;
        const xx = xOf(activeIdx);
        const slPx = p.stopPx ?? p.stopPrice;
        const tpPx = p.targetPx ?? p.targetPrice;
        const enPx = p.entry;
        ctx.font = '10px Cascadia Mono, Consolas, monospace';
        ctx.textAlign = 'left';
        const bLen = Math.max(24, (Number(this.visualOpts.agreementBracketBars) || 8) * this.barWidth);
        for (const [val, lbl, col] of [[slPx, 'SL', '#ef8299'], [tpPx, 'TP', '#56dec3'], [enPx, 'ENT', '#ffe09a']]) {
          if (!(val > 100) || !inRange(val)) continue;
          const yy = yOf(val);
          ctx.fillStyle = col;
          ctx.fillRect(xx, yy, Math.min(bLen, Math.max(24, plotRight - xx)), 1.2);
          ctx.fillText(`${lbl} ${Number(val).toFixed(2)}`, xx + 3, yy - 6);
        }
      }
    }

    // 11a. Trade Brackets (automatic session brackets respect ShowAgreementSignal; selectedFill from Lab/Ledger ALWAYS renders)
    if (activeFrame && ((this.layers.agreements && this.visualOpts.showAgreementBracket) || this.selectedFill)) {
      const curTime = activeFrame.bar[0];
      const minVisTime = frames[firstIdx].bar[0];
      const visibleFills = [];
      if (this.layers.agreements && this.visualOpts.showAgreementBracket) {
        for (let k = (this.session.fills || []).length - 1; k >= 0; k--) {
          const cand = this.session.fills[k];
          if (cand.signalTime <= curTime && cand.exitTime >= minVisTime) {
            visibleFills.push(cand);
            if (visibleFills.length >= 12) break;
          }
        }
      }
      if (this.selectedFill && !visibleFills.includes(this.selectedFill)) {
        visibleFills.push(this.selectedFill);
      }

      for (const fl of visibleFills) {
        const isSel = fl === this.selectedFill;
        const entryPx = fl.entryPrice ?? fl.entry;
        const stopPx = fl.stopPrice ?? fl.stop;
        const targetPx = fl.targetPrice ?? fl.target;
        const exitPx = fl.exitPrice ?? fl.exit ?? entryPx;
        const entryIdx = (fl.barIndex != null && this.barToLocal.has(fl.barIndex))
          ? this.barToLocal.get(fl.barIndex)
          : (fl.localIndex != null && frames[fl.localIndex]?.bar?.[0] === fl.signalTime ? fl.localIndex : this._findBarAtTime(fl.signalTime));
        const exitIdx = fl.exitTime != null
          ? this._findBarAtTime(fl.exitTime)
          : Math.min(frames.length - 1, entryIdx + (this.visualOpts.agreementBracketBars || 8));
        if (entryIdx < 0 || exitIdx < firstIdx || entryIdx > lastIdx) continue;

        const x0 = Math.max(plotLeft, xOf(entryIdx));
        const x1 = Math.min(plotRight, Math.max(x0 + 28, xOf(Math.min(activeIdx, exitIdx))));
        const yEn = Math.max(plotTop, Math.min(plotBottom, yOf(entryPx)));
        const ySl = Math.max(plotTop, Math.min(plotBottom, yOf(stopPx)));
        const yTp = Math.max(plotTop, Math.min(plotBottom, yOf(targetPx)));

        ctx.fillStyle = isSel ? 'rgba(38, 198, 160, 0.16)' : 'rgba(38, 198, 160, 0.09)';
        ctx.fillRect(x0, Math.min(yEn, yTp), x1 - x0, Math.abs(yTp - yEn));
        ctx.fillStyle = isSel ? 'rgba(239, 83, 80, 0.16)' : 'rgba(239, 83, 80, 0.09)';
        ctx.fillRect(x0, Math.min(yEn, ySl), x1 - x0, Math.abs(ySl - yEn));

        ctx.lineWidth = isSel ? 1.6 : 1.15;
        ctx.font = '10px Cascadia Mono, Consolas, monospace';
        ctx.textAlign = 'left';
        for (const [val, lbl, col] of [[targetPx, 'TP', '#56dec3'], [entryPx, 'ENTRY', '#ffe09a'], [stopPx, 'SL', '#ef8299']]) {
          if (!(val > 0)) continue;
          if (inRange(val)) {
            const yy = yOf(val);
            ctx.strokeStyle = col;
            ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke();
            ctx.fillStyle = col;
            ctx.fillText(`${lbl} ${Number(val).toFixed(2)}`, x0 + 3, yy - 6);
          } else if (isSel) {
            const above = val > yMax;
            const edgeY = above ? plotTop + 12 : plotBottom - 6;
            ctx.fillStyle = col;
            ctx.fillText(`${above ? '▲' : '▼'} ${lbl} ${Number(val).toFixed(2)}`, x0 + 3, edgeY);
          }
        }

        if (activeFrame.bar[0] >= (fl.exitTime ?? fl.signalTime)) {
          this._drawPill(ctx, x1 + 4, yOf(exitPx), `${fl.outcome} ${fl.net >= 0 ? '+' : ''}${Number(fl.net).toFixed(2)}`, '#fff', fl.net >= 0 ? '#137c63' : '#a82c2a');
        }
      }
    }

    // 11b. CVDDivergencePro Price Chart Dots (ShowPriceDots = true, Tier >= 2)
    if (this.layers.cvdPanel && this.cvdVisualOpts.showPriceDots && cvdState?.priceDots?.length) {
      for (const d of cvdState.priceDots) {
        if (d.bar < firstIdx || d.bar > activeIdx) continue;
        if (!inRange(d.price)) continue;
        const dx = xOf(d.bar);
        const dy = yOf(d.price);
        ctx.fillStyle = d.color;
        ctx.strokeStyle = '#0c1118';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(dx, dy, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 11c. Custom Chart Signals (from Chart Signal Creator)
    if (this.layers.customSignals && this.customSignalDefs.length) {
      this._drawCustomSignals(ctx, frames, firstIdx, lastIdx, activeIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange);
    }

    ctx.restore(); // End price plot clip

    // 12. Footprint Delta / Volume Footer Row (when zoomed in)
    if (footerH > 0) {
      this._drawDeltaFooter(ctx, frames, firstIdx, lastIdx, xOf, plotLeft, plotRight, plotBottom, footerH);
    }

    // 13. 7-Row Brain Direction Strip
    if (this.layers.strip) {
      this._drawDirectionStrip(ctx, frames, firstIdx, lastIdx, xOf, plotLeft, plotRight, plotBottom + footerH, stripH);
    }

    // 13a. CVDDivergencePro Lower Sub-Panel (CVD Candlesticks + Divergence Lines & Labels)
    if (this.layers.cvdPanel && cvdH > 0 && cvdState) {
      this._drawCvdPanel(ctx, frames, cvdState, firstIdx, lastIdx, activeIdx, xOf, plotLeft, plotRight, priceAxisLeft, priceAxisW, cvdTop, cvdH);
    }

    // 13b. Live Level 2 DOM Ladder (between plotRight and priceAxisLeft)
    if (hasDom) {
      this._drawDomLadder(ctx, plotRight, priceAxisLeft, plotTop, plotBottom, yOf, inRange);
    }

    // 14. Last Price Tag on Right Axis
    if (activeFrame) {
      const lastClose = activeFrame.bar[4];
      const ly = yOf(lastClose);
      if (ly >= plotTop && ly <= plotBottom) {
        const isUp = activeFrame.bar[4] >= activeFrame.bar[1];
        ctx.fillStyle = isUp ? '#1a8b6f' : '#c03936';
        ctx.fillRect(priceAxisLeft + 1, ly - 9, priceAxisW - 2, 18);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 11px Cascadia Mono, Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(lastClose.toFixed(2), priceAxisLeft + 6, ly);
      }
    }

    // 15. Crosshair, Synchronized Price/CVD Axis Tags & Hover Candle Delta Tooltip
    const inMainPlot = this.hoverY != null && this.hoverY >= plotTop && this.hoverY < plotBottom;
    const inCvdPlot = cvdH > 0 && this.hoverY != null && this.hoverY >= cvdTop && this.hoverY <= cvdTop + cvdH;
    if (this.hoverX != null && this.hoverY != null && this.hoverX < plotRight && (inMainPlot || inCvdPlot)) {
      ctx.save();
      ctx.strokeStyle = 'rgba(160, 190, 225, 0.38)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotLeft, this.hoverY); ctx.lineTo(plotRight, this.hoverY);
      ctx.moveTo(this.hoverX, plotTop); ctx.lineTo(this.hoverX, H - timeAxisH);
      ctx.stroke();
      ctx.setLineDash([]);

      // Price or CVD tag on right axis
      ctx.fillStyle = '#2d4057';
      ctx.fillRect(priceAxisLeft + 1, this.hoverY - 9, priceAxisW - 2, 18);
      ctx.fillStyle = '#fff';
      ctx.font = '11px Cascadia Mono, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      if (inCvdPlot && this._cvdYRange) {
        const { minVal, maxVal, top: cTop, bottom: cBot } = this._cvdYRange;
        const cvdHoverVal = maxVal - ((this.hoverY - cTop) / Math.max(1, cBot - cTop)) * (maxVal - minVal);
        ctx.fillText(String(Math.round(cvdHoverVal)), priceAxisLeft + 6, this.hoverY);
      } else {
        const hp = pOf(this.hoverY);
        ctx.fillText(hp.toFixed(2), priceAxisLeft + 6, this.hoverY);
      }

      // Time tag on bottom axis + Floating Candle Delta & CVD Tooltip
      if (this.hoverLocalIdx != null && frames[this.hoverLocalIdx]) {
        const hf = frames[this.hoverLocalIdx];
        const tStr = this.fmtTime(hf.bar[0]);
        const tw = 66;
        ctx.fillStyle = '#2d4057';
        ctx.fillRect(this.hoverX - tw / 2, H - timeAxisH + 1, tw, timeAxisH - 2);
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.fillText(tStr, this.hoverX, H - timeAxisH / 2);

        // Hover Candle Delta + CVD readout near crosshair
        const barDelta = Number(hf.bar[6] ?? hf.delta ?? 0);
        const barVol = Number(hf.bar[5] || 0);
        const hi = this.hoverLocalIdx;
        const hasCvdBar = cvdState && hi < cvdState.length;
        const cvdDiff = hasCvdBar ? Math.round(cvdState.c[hi] - cvdState.o[hi]) : barDelta;
        const line1 = `#${hf.barIndex ?? hi} · Δ ${barDelta >= 0 ? '+' : ''}${barDelta} · V ${barVol}`;
        const line2 = hasCvdBar
          ? `CVD O:${Math.round(cvdState.o[hi])} H:${Math.round(cvdState.h[hi])} L:${Math.round(cvdState.l[hi])} C:${Math.round(cvdState.c[hi])} (${cvdDiff >= 0 ? '+' : ''}${cvdDiff})`
          : `C:${Number(hf.bar[4]).toFixed(2)}`;

        ctx.font = 'bold 10.5px Cascadia Mono, Consolas, monospace';
        const boxW = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 16;
        const boxH = 34;
        const bx = (this.hoverX + 14 + boxW > plotRight) ? Math.max(plotLeft + 4, this.hoverX - boxW - 14) : this.hoverX + 14;
        const by = Math.max(plotTop + 6, Math.min(H - timeAxisH - boxH - 6, this.hoverY - boxH - 10));

        ctx.fillStyle = 'rgba(13, 20, 30, 0.92)';
        ctx.strokeStyle = barDelta >= 0 ? 'rgba(38, 198, 160, 0.6)' : 'rgba(239, 83, 80, 0.6)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 5);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = barDelta >= 0 ? '#66e3c2' : '#ff9d9a';
        ctx.fillText(line1, bx + 8, by + 5);
        ctx.fillStyle = '#c5d6ea';
        ctx.font = '10px Cascadia Mono, Consolas, monospace';
        ctx.fillText(line2, bx + 8, by + 19);
      }
      ctx.restore();
    }
  }

  _drawZones(ctx, zones, firstIdx, lastIdx, activeIdx, firstGlobalBar, activeGlobalBar, plotLeft, plotRight, xOf, yOf, inRange) {
    const effOpacity = Math.max(0.02, Math.min(0.9, (Number(this.visualOpts.deepEffortZoneOpacity) || 13) / 100));
    const effLineW = Math.max(1, Math.min(5, Number(this.visualOpts.deepEffortZoneLineWidth) || 1));
    const effLimit = Math.max(0, Math.floor(Number(this.visualOpts.deepEffortZoneLimit) || 0));
    const stackOp = Math.max(0.08, Math.min(1, (Number(this.visualOpts.stackedImbalanceOpacity) || 60) / 100));
    const stackStyle = this.visualOpts.stackedImbalanceStyle || 'CenterLine';
    const stackActLim = Math.max(0, Math.floor(Number(this.visualOpts.stackedImbalanceActiveLimit) || 0));
    const stackCompLim = Math.max(0, Math.floor(Number(this.visualOpts.stackedImbalanceCompletedLimit) || 0));
    const stackLookback = Math.max(5, Math.floor(Number(this.visualOpts.stackedImbalanceLookbackBars) || 80));

    const drawList = (arr, kind) => {
      if (!arr || !arr.length) return;
      let items = arr;
      if (kind === 'effort' && effLimit > 0) {
        const vis = arr.filter(z => (z.startBar ?? -1) <= activeGlobalBar && (z.endBar < 0 || z.endBar >= firstGlobalBar));
        items = vis.slice(-effLimit);
      } else if (kind === 'stack') {
        const recent = arr.filter(z => (z.startBar ?? -1) <= activeGlobalBar && (activeGlobalBar - (z.startBar ?? 0)) <= stackLookback);
        const activeList = recent.filter(z => z.endBar < 0 || z.endBar > activeGlobalBar);
        const compList = recent.filter(z => z.endBar >= 0 && z.endBar <= activeGlobalBar);
        items = [
          ...(stackCompLim > 0 ? compList.slice(-stackCompLim) : compList),
          ...(stackActLim > 0 ? activeList.slice(-stackActLim) : activeList)
        ];
      }
      for (const z of items) {
        const bottom = z.bottom, top = z.top;
        if (!(top > bottom)) continue;
        if (!inRange(bottom) && !inRange(top)) continue;

        const startG = z.startBar ?? -1;
        if (startG > activeGlobalBar) continue; // Not created yet in replay

        // Determine if this zone has a real stopping/fill bar
        let hasClosedEnd = false;
        const endG = z.endBar ?? -1;
        if (kind === 'stack' || kind === 'effort') {
          hasClosedEnd = endG >= 0;
        } else if (kind === 'absorption') {
          hasClosedEnd = Boolean(z.isFilled) || z.active === false;
        } else if (kind === 'retest') {
          hasClosedEnd = Boolean(z.isFrozen || z.isTapped || z.isInvalidated) && endG >= 0;
        }

        // Skip zones that already ended before this session began
        if (hasClosedEnd && endG < firstGlobalBar) continue;

        let s = this._lx(startG);
        if (s < 0) s = 0; // Carry-over from prior session

        let isFilledNow = false;
        let e = activeIdx;
        if (hasClosedEnd && endG <= activeGlobalBar) {
          const el = this._lx(endG);
          if (el >= 0) {
            e = Math.min(activeIdx, el);
            isFilledNow = true;
          }
        }

        // Skip zones completely outside visible horizontal window
        if (e < firstIdx || s > lastIdx) continue;

        const x0 = Math.max(plotLeft, xOf(Math.max(firstIdx, s)) - this.barWidth / 2);
        const x1 = Math.min(plotRight, xOf(Math.min(lastIdx, e)) + this.barWidth / 2);
        if (x1 <= x0) continue;

        let col = this.colors[kind] || '#888';
        let borderCol = col;
        let fillAlpha = isFilledNow ? Math.max(0.03, effOpacity * 0.65) : effOpacity;
        let strokeAlpha = isFilledNow ? 0.36 : 0.72;
        if (kind === 'effort') {
          col = z.isBull ? (this.visualOpts.deepEffortAskColor || '#66CDAA') : (this.visualOpts.deepEffortBidColor || '#9370DB');
          borderCol = z.isBull ? (this.visualOpts.deepEffortAskBorderColor || col) : (this.visualOpts.deepEffortBidBorderColor || col);
        } else if (kind === 'stack') {
          col = z.isBull ? this.colors.StackBull : this.colors.StackBear;
          borderCol = col;
          fillAlpha = (isFilledNow ? 0.14 : 0.28) * stackOp;
          strokeAlpha = (isFilledNow ? 0.48 : 0.92) * stackOp;
        } else if (kind === 'absorption') {
          col = z.isIceberg ? (z.isBull ? '#00e1ff' : '#f55aeb') : (z.isBull ? '#2deb91' : '#ff556e');
          borderCol = col;
          fillAlpha = isFilledNow ? 0.06 : 0.11;
          strokeAlpha = isFilledNow ? 0.34 : 0.68;
        } else if (kind === 'retest') {
          col = z.isBull ? '#5fd7ff' : '#ff9b5a';
          borderCol = col;
          fillAlpha = isFilledNow ? 0.06 : 0.13;
          strokeAlpha = isFilledNow ? 0.36 : 0.78;
        }

        const yTop = yOf(top), yBot = yOf(bottom);
        const h = Math.max(2, yBot - yTop);

        ctx.save();
        if (kind === 'stack' && stackStyle === 'CenterLine') {
          const yMid = (yTop + yBot) * 0.5;
          ctx.strokeStyle = borderCol;
          ctx.lineWidth = isFilledNow ? 1.2 : 2;
          ctx.globalAlpha = strokeAlpha;
          if (isFilledNow) ctx.setLineDash([4, 3]);
          ctx.beginPath(); ctx.moveTo(x0, yMid); ctx.lineTo(x1, yMid); ctx.stroke();
          ctx.setLineDash([]);
        } else if (kind === 'stack' && stackStyle === 'BoundaryLines') {
          ctx.strokeStyle = borderCol;
          ctx.lineWidth = 1.4;
          ctx.globalAlpha = strokeAlpha;
          if (isFilledNow) ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x0, yTop); ctx.lineTo(x1, yTop);
          ctx.moveTo(x0, yBot); ctx.lineTo(x1, yBot);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = col;
          ctx.globalAlpha = fillAlpha;
          ctx.fillRect(x0, yTop, x1 - x0, h);

          ctx.strokeStyle = borderCol;
          ctx.lineWidth = kind === 'effort' ? effLineW : 1;
          ctx.globalAlpha = (kind === 'effort' && !this.visualOpts.showEffortZoneBorders) ? 0 : strokeAlpha;
          if (isFilledNow && kind !== 'absorption') ctx.setLineDash([3, 3]);
          if (ctx.globalAlpha > 0) ctx.strokeRect(x0 + 0.5, yTop + 0.5, Math.max(1, x1 - x0 - 1), Math.max(1, h - 1));
          ctx.setLineDash([]);
        }

        if (kind === 'retest' && z.mid > 0 && inRange(z.mid)) {
          const yMid = yOf(z.mid);
          ctx.strokeStyle = col;
          ctx.globalAlpha = isFilledNow ? 0.48 : 0.85;
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath(); ctx.moveTo(x0, yMid); ctx.lineTo(x1, yMid); ctx.stroke();
          ctx.setLineDash([]);
          if (!isFilledNow && (x1 - x0) >= 48) {
            ctx.fillStyle = col;
            ctx.globalAlpha = 0.92;
            ctx.font = 'bold 9.5px Cascadia Mono, Consolas, monospace';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'bottom';
            ctx.fillText(`50% ${Number(z.mid).toFixed(2)}`, x1 - 4, yMid - 2);
          }
        }

        // Draw zone label matching NinjaTrader style
        if (h >= 10 && (x1 - x0) >= 34) {
          let lbl;
          if (kind === 'stack') lbl = z.isBull ? 'STACK ▲' : 'STACK ▼';
          else if (kind === 'absorption') {
            if (this.visualOpts.displayMode === 'Analysis' || !isFilledNow) {
              const status = isFilledNow ? 'CLOSED' : z.holdBar >= 0 ? 'HELD' : z.firstTouchBar >= 0 ? 'TESTED' : 'FRESH';
              lbl = `${z.label || (z.isBull ? 'ABS-B' : 'ABS-S')} • ${status}`;
            }
          } else if (kind === 'retest') {
            lbl = isFilledNow ? '50% RET' : '';
          } else {
            lbl = z.isBull ? 'EFF ▲' : 'EFF ▼';
          }
          if (lbl) {
            ctx.globalAlpha = isFilledNow ? 0.58 : 0.88;
            ctx.fillStyle = col;
            ctx.font = 'bold 9px Cascadia Mono, Consolas, monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(lbl, x0 + 4, yTop + 2);
          }
        }
        ctx.restore();
      }
    };

    if (this.visualOpts.useDeepEfforts && this.visualOpts.showEffortZones) drawList(zones.effort, 'effort');
    if (this.visualOpts.enableAuto50Retest) drawList(zones.retest50, 'retest');
    if (this.visualOpts.showPersistentZones) drawList(zones.absorption, 'absorption');
    if (this.visualOpts.showStackedImbalance) drawList(zones.stack, 'stack');
  }

  _drawDomLadder(ctx, domLeft, domRight, plotTop, plotBottom, yOf, inRange) {
    const rawBids = this.dom?.bids || [];
    const rawAsks = this.dom?.asks || [];
    if (!rawBids.length && !rawAsks.length) return;
    const domW = domRight - domLeft;
    if (domW < 10) return;

    const frames = this.session?.frames || [];
    const refClose = frames[Math.min(this.replayIndex, frames.length - 1)]?.bar?.[4] || 0;
    const maxDistPx = (Math.max(20, Number(this.visualOpts.heatmapRangeTicks) || 220)) * 0.25;

    const visAsks = [];
    for (const [px, v] of rawAsks) {
      if (!(v > 0) || !inRange(px)) continue;
      if (refClose > 0 && Math.abs(px - refClose) > maxDistPx) continue;
      const yy = yOf(px);
      if (yy < plotTop + 1 || yy > plotBottom - 1) continue;
      visAsks.push([px, v, yy]);
    }
    const visBids = [];
    for (const [px, v] of rawBids) {
      if (!(v > 0) || !inRange(px)) continue;
      if (refClose > 0 && Math.abs(px - refClose) > maxDistPx) continue;
      const yy = yOf(px);
      if (yy < plotTop + 1 || yy > plotBottom - 1) continue;
      visBids.push([px, v, yy]);
    }
    if (!visAsks.length && !visBids.length) return;

    let maxVol = 1;
    for (const [, v] of visAsks) if (v > maxVol) maxVol = v;
    for (const [, v] of visBids) if (v > maxVol) maxVol = v;
    const wallThr = Math.max(8, maxVol * 0.45);

    const pxPerTk = Math.abs(yOf(0) - yOf(0.25));
    const thinH = Math.max(1.4, Math.min(4.8, pxPerTk * 0.78));
    const wallH = Math.max(2.8, Math.min(7.5, pxPerTk * 1.12));

    ctx.save();
    ctx.fillStyle = '#0a0f16';
    ctx.fillRect(domLeft, plotTop, domW, plotBottom - plotTop);
    ctx.strokeStyle = '#1e2b3c';
    ctx.beginPath(); ctx.moveTo(domLeft + 0.5, plotTop); ctx.lineTo(domLeft + 0.5, plotBottom); ctx.stroke();

    const upTgt = Number(this.dom?.upTarget) || 0;
    const dnTgt = Number(this.dom?.downTarget) || 0;
    const labelCands = [];
    const drawSide = (rows, isBid) => {
      for (const [px, v, yy] of rows) {
        const norm = v / maxVol;
        const isWall = v >= wallThr;
        if (this.visualOpts.performanceMode && !isWall && norm < 0.25) continue;
        const bw = 4 + norm * (domW - 8);
        const bh = isWall ? wallH : thinH;
        ctx.fillStyle = isBid
          ? (isWall ? 'rgba(75, 255, 195, 0.92)' : (norm >= 0.35 ? 'rgba(32, 225, 150, 0.62)' : 'rgba(30, 185, 130, 0.34)'))
          : (isWall ? 'rgba(255, 185, 95, 0.92)' : (norm >= 0.35 ? 'rgba(245, 82, 108, 0.62)' : 'rgba(215, 65, 92, 0.34)'));
        ctx.fillRect(domRight - bw - 1, yy - bh * 0.5, bw, bh);

        const isPrimary = (!isBid && upTgt > 0 && Math.abs(px - upTgt) < 0.13)
          || (isBid && dnTgt > 0 && Math.abs(px - dnTgt) < 0.13);
        if (isPrimary) {
          ctx.fillStyle = '#ffe14b';
          ctx.beginPath();
          ctx.arc(domRight - bw - 5, yy, 2.8, 0, Math.PI * 2);
          ctx.fill();
        }

        if (pxPerTk >= 10 || isWall || norm >= 0.35) {
          labelCands.push({ yy, v, isBid, isWall });
        }
      }
    };

    drawSide(visAsks, false);
    drawSide(visBids, true);

    ctx.font = 'bold 9.5px Cascadia Mono, Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    if (pxPerTk >= 10) {
      for (const c of labelCands) {
        ctx.fillStyle = c.isBid ? (c.isWall ? '#afffdc' : '#67f0cb') : (c.isWall ? '#ffcdaf' : '#ff9d9a');
        ctx.fillText(String(c.v), domRight - 3, c.yy);
      }
    } else {
      labelCands.sort((a, b) => b.v - a.v);
      const drawnYs = [];
      for (const c of labelCands) {
        let clash = false;
        for (const dy of drawnYs) {
          if (Math.abs(dy - c.yy) < 11.5) { clash = true; break; }
        }
        if (clash) continue;
        drawnYs.push(c.yy);
        ctx.fillStyle = c.isWall
          ? (c.isBid ? '#afffdc' : '#ffcdaf')
          : 'rgba(175, 190, 210, 0.85)';
        ctx.fillText(String(c.v), domRight - 3, c.yy);
      }
    }
    ctx.restore();
  }

  _drawGridAndAxes(ctx, W, H, plotLeft, plotRight, priceAxisLeft, plotTop, plotBottom, timeAxisH, yMin, yMax, yOf, xOf, firstIdx, lastIdx, frames) {
    // Nice price grid spacing
    const span = yMax - yMin;
    const rawStep = span / 8;
    const steps = [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200];
    const pStep = steps.find(s => s >= rawStep) || Math.ceil(rawStep / 50) * 50;
    const firstP = Math.ceil(yMin / pStep) * pStep;

    ctx.strokeStyle = '#182230';
    ctx.lineWidth = 1;
    ctx.font = '11px Cascadia Mono, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (let p = firstP; p <= yMax; p += pStep) {
      const yy = Math.round(yOf(p)) + 0.5;
      ctx.beginPath(); ctx.moveTo(plotLeft, yy); ctx.lineTo(plotRight, yy); ctx.stroke();
      ctx.fillStyle = '#7e93ab';
      ctx.fillText(p.toFixed(2), priceAxisLeft + 6, yy);
    }

    // Vertical time grid
    const minLabelGap = 86;
    const barStep = Math.max(1, Math.ceil(minLabelGap / this.barWidth));
    ctx.textAlign = 'center';
    for (let i = Math.floor(firstIdx / barStep) * barStep; i <= lastIdx; i += barStep) {
      if (i < 0 || i >= frames.length) continue;
      const xx = Math.round(xOf(i)) + 0.5;
      if (xx < plotLeft || xx > plotRight) continue;
      ctx.strokeStyle = '#151e2b';
      ctx.beginPath(); ctx.moveTo(xx, plotTop); ctx.lineTo(xx, plotBottom); ctx.stroke();
      ctx.fillStyle = '#7e93ab';
      ctx.fillText(this.fmtShortTime(frames[i].bar[0]), xx, H - timeAxisH / 2);
    }

    // Axis borders
    ctx.strokeStyle = '#263344';
    ctx.beginPath();
    ctx.moveTo(priceAxisLeft + 0.5, 0); ctx.lineTo(priceAxisLeft + 0.5, H);
    ctx.moveTo(0, H - timeAxisH + 0.5); ctx.lineTo(W, H - timeAxisH + 0.5);
    ctx.stroke();
  }

  _drawCandleBar(ctx, f, cx, yOf) {
    const [, o, h, l, c] = f.bar;
    const isUp = c >= o;
    const col = isUp ? this.colors.bull : this.colors.bear;
    const bw = Math.max(2, Math.floor(this.barWidth * 0.68));
    const yO = yOf(o), yC = yOf(c), yH = yOf(h), yL = yOf(l);

    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(cx) + 0.5, yH);
    ctx.lineTo(Math.round(cx) + 0.5, yL);
    ctx.stroke();

    const bodyTop = Math.min(yO, yC);
    const bodyH = Math.max(1.5, Math.abs(yC - yO));
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(cx - bw / 2), bodyTop, bw, bodyH);
  }

  _drawFootprintBar(ctx, f, cx, yOf, pxPerTick) {
    const [, o, h, l, c] = f.bar;
    const isUp = c >= o;
    const col = isUp ? this.colors.bull : this.colors.bear;
    const fp = f.footprint || [];
    const halfW = (this.barWidth - 4) / 2;
    const spineX = cx - halfW + 2;

    // Candle spine on left edge of cluster (NinjaTrader Volumetric style)
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(spineX, yOf(h)); ctx.lineTo(spineX, yOf(l));
    ctx.stroke();
    ctx.fillStyle = col;
    const yO = yOf(o), yC = yOf(c);
    ctx.fillRect(spineX - 2, Math.min(yO, yC), 4, Math.max(2, Math.abs(yC - yO)));

    if (!fp.length) return;

    // Compute max level volume & POC tick
    let maxLvl = 1, pocTick = fp[0][0];
    const byTick = new Map();
    for (const row of fp) {
      const tot = row[1] + row[2] + row[3];
      byTick.set(row[0], row);
      if (tot > maxLvl) { maxLvl = tot; pocTick = row[0]; }
    }

    const rowH = Math.max(2, pxPerTick - 0.5);
    const showText = pxPerTick >= 9.5 && this.barWidth >= 42;
    const cellLeft = spineX + 4;
    const cellW = Math.max(10, (cx + halfW) - cellLeft);
    const midX = cellLeft + cellW / 2;

    if (showText) {
      ctx.font = `${Math.min(11, Math.floor(pxPerTick * 0.78))}px Cascadia Mono, Consolas, monospace`;
      ctx.textBaseline = 'middle';
    }

    const baseLow = l;
    const tickToPrice = t => t < 2000 ? baseLow + t * 0.25 : t * 0.25;
    for (const [tick, bid, unclass, ask] of fp) {
      const px = tickToPrice(tick);
      const yy = yOf(px);
      const tot = bid + unclass + ask;
      const ratio = tot / maxLvl;
      const delta = ask - bid;

      // Volume heat fill
      ctx.fillStyle = delta >= 0
        ? `rgba(38, 198, 160, ${(0.08 + ratio * 0.34).toFixed(2)})`
        : `rgba(239, 83, 80, ${(0.08 + ratio * 0.34).toFixed(2)})`;
      ctx.fillRect(cellLeft, yy - rowH / 2, cellW, rowH);

      // POC gold border
      if (tick === pocTick) {
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 1;
        ctx.strokeRect(cellLeft + 0.5, yy - rowH / 2 + 0.5, cellW - 1, Math.max(2, rowH - 1));
      }

      if (showText) {
        // Check 300% diagonal imbalance (Ask at tick vs Bid at tick-1; Bid at tick vs Ask at tick+1)
        let askImb = false, bidImb = false;
        if (this.layers.imbalance) {
          const below = byTick.get(tick - 1);
          const above = byTick.get(tick + 1);
          if (ask >= 12 && (!below || ask >= Math.max(1, below[1]) * 3)) askImb = true;
          if (bid >= 12 && (!above || bid >= Math.max(1, above[3]) * 3)) bidImb = true;
        }

        ctx.textAlign = 'right';
        ctx.fillStyle = bidImb ? '#ff9f43' : '#c6d4e3';
        ctx.fillText(String(bid), midX - 2, yy);

        ctx.textAlign = 'left';
        ctx.fillStyle = askImb ? '#38f2d4' : '#c6d4e3';
        ctx.fillText(String(ask), midX + 3, yy);
      }
    }
  }

  _drawDeltaFooter(ctx, frames, firstIdx, lastIdx, xOf, plotLeft, plotRight, top, h) {
    ctx.fillStyle = '#0f1620';
    ctx.fillRect(plotLeft, top, plotRight - plotLeft, h);
    ctx.strokeStyle = '#223042';
    ctx.beginPath(); ctx.moveTo(plotLeft, top + 0.5); ctx.lineTo(plotRight, top + 0.5); ctx.stroke();

    ctx.font = '10px Cascadia Mono, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = firstIdx; i <= lastIdx; i++) {
      const f = frames[i];
      const cx = xOf(i);
      if (cx < plotLeft + 10 || cx > plotRight - 10) continue;
      const vol = f.bar[5], delta = f.bar[6];
      ctx.fillStyle = delta >= 0 ? '#26c6a0' : '#ef5350';
      ctx.fillText((delta > 0 ? '+' : '') + delta, cx, top + 8);
      ctx.fillStyle = '#7e93ab';
      ctx.fillText(String(vol), cx, top + 20);
    }
  }

  _drawDirectionStrip(ctx, frames, firstIdx, lastIdx, xOf, plotLeft, plotRight, top, h) {
    ctx.fillStyle = '#0e141e';
    ctx.fillRect(plotLeft, top, plotRight - plotLeft, h);
    ctx.strokeStyle = '#263344';
    ctx.beginPath(); ctx.moveTo(plotLeft, top + 0.5); ctx.lineTo(plotRight, top + 0.5); ctx.stroke();

    const rowH = h / this.stripLabels.length;
    const labelW = 44;
    if (this._layout) this._layout.stripBox = { top, h, rowH };

    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft + labelW, top, plotRight - plotLeft - labelW, h);
    ctx.clip();

    for (let i = firstIdx; i <= lastIdx; i++) {
      const strip = frames[i].directionStrip;
      if (!strip) continue;
      // Support both { directions: [...] } (C# / replay bundle format) and direct array
      const dirs = Array.isArray(strip) ? strip : strip.directions;
      if (!dirs) continue;
      const cx = xOf(i);
      const bw = Math.max(2, this.barWidth - 1);
      for (let r = 0; r < 7; r++) {
        const raw = dirs[r];
        const side = Array.isArray(raw) ? raw[0] : (typeof raw === 'object' && raw !== null ? (raw.dir ?? 0) : (raw ?? 0));
        ctx.fillStyle = side === 2 ? '#956a1f' : side > 0 ? '#168762' : side < 0 ? '#a53041' : '#26303e';
        ctx.fillRect(cx - bw / 2, top + r * rowH + 0.5, bw, Math.max(2, rowH - 1.2));
      }
      // White ▲/▼ arrow on row 6 (NEXT) when directional
      const nextSide = Array.isArray(dirs[6]) ? dirs[6][0] : dirs[6];
      if (nextSide && this.barWidth >= 6) {
        ctx.fillStyle = '#e8f1fa';
        ctx.font = '8px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(nextSide > 0 ? '▲' : '▼', cx, top + 6.5 * rowH);
      }
    }
    ctx.restore();

    // Left strip row labels + remove button
    ctx.fillStyle = 'rgba(14, 20, 30, 0.94)';
    ctx.fillRect(plotLeft, top, labelW, h);
    ctx.font = 'bold 8.5px Cascadia Mono, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let r = 0; r < this.stripLabels.length; r++) {
      ctx.fillStyle = '#9bb0c7';
      ctx.fillText(this.stripLabels[r], plotLeft + 3, top + (r + 0.5) * rowH);
    }
    if (this.hoverSplitter === 'strip' || this.dragMode === 'resizeStrip') {
      ctx.fillStyle = '#3b82f6';
      ctx.fillRect(0, top - 1, plotRight, 2);
    }
    if (this._layout?.hdrBtns) {
      const bx = plotLeft + labelW - 13, by = top + 2;
      ctx.fillStyle = 'rgba(30, 44, 62, 0.85)';
      ctx.fillRect(bx, by, 11, 11);
      ctx.fillStyle = '#9bb0c7';
      ctx.font = 'bold 9px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('×', bx + 5.5, by + 5.5);
      this._layout.hdrBtns.push({ x: bx, y: by, w: 11, h: 11, action: 'remove', target: 'strip' });
    }

    // Interactive Direction-Strip Hover Tooltip (with fallback for compact/fast bars)
    if (this.hoverStrip) {
      const f = frames[this.hoverStrip.index];
      const strip = f?.directionStrip;
      const dirs = Array.isArray(strip) ? strip : strip?.directions;
      let note = f?.directionStrip?.notes?.[this.hoverStrip.row];
      if (!note && Array.isArray(dirs)) {
        const raw = dirs[this.hoverStrip.row];
        const side = Array.isArray(raw) ? raw[0] : (typeof raw === 'object' && raw !== null ? (raw.dir ?? 0) : (raw ?? 0));
        note = side === 2 ? 'Signal: Both / Mixed' : side > 0 ? 'Signal: Bullish' : side < 0 ? 'Signal: Bearish' : 'Signal: Neutral';
      }
      if (note) {
        ctx.save();
        ctx.font = '11px Segoe UI, sans-serif';
        const title = `${this.stripLabels[this.hoverStrip.row]} · ${this.fmtTime(f.bar[0])}`;
        const lines = [title, ...String(note).split('\n')];
        const tw = Math.min(plotRight - plotLeft - 24, Math.max(...lines.map(l => ctx.measureText(l).width)) + 18);
        const th = lines.length * 15 + 10;
        const bx = Math.max(plotLeft + 4, Math.min(plotRight - tw - 4, this.hoverStrip.px - tw / 2));
        const by = Math.max(8, top - th - 6);
        ctx.fillStyle = 'rgba(10, 16, 25, 0.96)';
        ctx.fillRect(bx, by, tw, th);
        ctx.strokeStyle = '#3d5673';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, tw, th);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        lines.forEach((line, idx) => {
          ctx.fillStyle = idx === 0 ? '#5ec2ff' : '#dce6f2';
          ctx.fillText(line, bx + 8, by + 6 + idx * 15);
        });
        ctx.restore();
      }
    }
  }

  _computeCvdDivergence(frames) {
    const n = frames.length;
    if (!n) return null;
    const hasForming = Boolean(frames[n - 1]?.isForming);
    const closedCount = hasForming ? n - 1 : n;
    const lastClosedIdx = closedCount - 1;
    const lastClosed = lastClosedIdx >= 0 ? frames[lastClosedIdx] : null;
    const hasNativeCvd = Boolean(lastClosed?.cvdOhlc || (closedCount > 1 && frames[closedCount - 2]?.cvdOhlc));

    const isSessionStartAt = i => {
      if (i <= 0) return true;
      const curT = frames[i]?.bar?.[0] || 0;
      const prevT = frames[i - 1]?.bar?.[0] || 0;
      if (curT > 0 && prevT > 0 && (curT - prevT) > 2 * 3600 * 1000) return true;
      return false;
    };

    // Fast path: use real C# CVDDivergencePro (cvdd.cs) candles + draws directly from BrainStandaloneHost
    if (hasNativeCvd) {
      const o = new Float64Array(n + 4);
      const h = new Float64Array(n + 4);
      const l = new Float64Array(n + 4);
      const c = new Float64Array(n + 4);
      for (let i = 0; i < closedCount; i++) {
        const f = frames[i];
        if (Array.isArray(f.cvdOhlc) && f.cvdOhlc.length >= 4) {
          o[i] = f.cvdOhlc[0];
          h[i] = f.cvdOhlc[1];
          l[i] = f.cvdOhlc[2];
          c[i] = f.cvdOhlc[3];
        } else {
          const reset = isSessionStartAt(i);
          const cOpen = reset ? 0 : (i > 0 ? c[i - 1] : 0);
          const barDelta = Number(f.bar?.[6]) || 0;
          const maxDelta = f.maxDelta != null ? Number(f.maxDelta) : Math.max(0, barDelta);
          const minDelta = f.minDelta != null ? Number(f.minDelta) : Math.min(0, barDelta);
          const cClose = cOpen + barDelta;
          o[i] = cOpen;
          c[i] = cClose;
          h[i] = Math.max(cOpen, cClose, cOpen + maxDelta);
          l[i] = Math.min(cOpen, cClose, cOpen + minDelta);
        }
      }
      if (hasForming) {
        const f = frames[n - 1];
        const reset = isSessionStartAt(n - 1);
        const cOpen = reset ? 0 : (closedCount > 0 ? c[closedCount - 1] : 0);
        const barDelta = Number(f.bar?.[6]) || 0;
        const maxDelta = f.maxDelta != null ? Number(f.maxDelta) : Math.max(0, barDelta);
        const minDelta = f.minDelta != null ? Number(f.minDelta) : Math.min(0, barDelta);
        const cClose = cOpen + barDelta;
        o[n - 1] = cOpen;
        c[n - 1] = cClose;
        h[n - 1] = Math.max(cOpen, cClose, cOpen + maxDelta);
        l[n - 1] = Math.min(cOpen, cClose, cOpen + minDelta);
      }

      const lines = [], dots = [], texts = [], priceDots = [];
      for (const d of this.session?.cvdDraws || []) {
        const bar = this._lx(d.bar);
        if (bar < 0) continue;
        const color = this._normHex(d.color, '#ffffff');
        if (d.onPricePanel) {
          if (d.kind === 'Dot') priceDots.push({ bar, price: d.price, color });
          continue;
        }
        if (d.kind === 'Line') {
          const startBar = this._lx(d.startBar);
          if (startBar >= 0) {
            lines.push({ startBar, startCvd: d.startPrice, endBar: bar, endCvd: d.price, color, width: d.width || 1, dash: d.dash });
          }
        } else if (d.kind === 'Dot') {
          dots.push({ bar, cvd: d.price, color });
        } else if (d.kind === 'Text' && d.text) {
          texts.push({ bar, cvd: d.price, text: d.text, color, yPixelOffset: d.yPixelOffset || 0 });
        }
      }
      return { length: n, o, h, l, c, lines, dots, texts, priceDots, isNative: true };
    }

    const cacheKey = `${closedCount}|${frames[0]?.bar?.[0] || 0}|${lastClosed?.bar?.[0] || 0}|${lastClosed?.bar?.[6] || 0}|${lastClosed?.maxDelta ?? ''}|${lastClosed?.minDelta ?? ''}`;

    if (this._cvdCache && this._cvdCache.key === cacheKey && this._cvdCache.o.length >= n) {
      const st = this._cvdCache;
      if (hasForming) {
        const f = frames[n - 1];
        const reset = isSessionStartAt(n - 1);
        const cOpen = reset ? 0 : (closedCount > 0 ? st.c[closedCount - 1] : 0);
        const barDelta = Number(f.bar?.[6]) || 0;
        const maxDelta = f.maxDelta != null ? Number(f.maxDelta) : Math.max(0, barDelta);
        const minDelta = f.minDelta != null ? Number(f.minDelta) : Math.min(0, barDelta);
        const cClose = cOpen + barDelta;
        st.o[n - 1] = cOpen;
        st.c[n - 1] = cClose;
        st.h[n - 1] = Math.max(cOpen, cClose, cOpen + maxDelta);
        st.l[n - 1] = Math.min(cOpen, cClose, cOpen + minDelta);
      }
      st.length = n;
      return st;
    }

    // Exact CVDDivergencePro (cvdd.cs) parameters for NQ 40-Range Volumetric
    const tickSize = 0.25;
    const swingStrength = 2;
    const maxNearbyLookback = 38;
    const macroStrength = 4;
    const maxMacroLookback = 95;
    const minCvdDiff = 35;
    const strongCvdDiff = 140;
    const classicTol = 0 * tickSize;
    const absTol = 6 * tickSize;
    const maxStall = 48 * tickSize;
    const exhaustionPrintMax = 5;
    const macroOvershoot = 24 * tickSize;
    const minDisplayTier = 2;
    const maxWaveMergeBars = 5;

    const o = new Float64Array(n + 8);
    const h = new Float64Array(n + 8);
    const l = new Float64Array(n + 8);
    const c = new Float64Array(n + 8);
    const swingHighs = [];
    const swingLows = [];
    const divMap = new Map();

    let activeBearWaveId = 0, activeBearWaveLastBar = -100, activeBearWavePeakPrice = -Infinity;
    let activeBullWaveId = 0, activeBullWaveLastBar = -100, activeBullWaveTroughPrice = Infinity;

    const addOrUpgradeSwing = (list, barIdx, price, cvd, isMacro) => {
      for (let k = list.length - 1; k >= 0; k--) {
        if (list[k].barIdx === barIdx) {
          if (isMacro) list[k].isMacro = true;
          return;
        }
      }
      list.push({ barIdx, price, cvd, isMacro });
    };

    const detectSwing = (cur, strength, isMacro) => {
      const pivotIdx = cur - strength;
      const pivotHigh = frames[pivotIdx].bar[2];
      const pivotLow = frames[pivotIdx].bar[3];
      let isHigh = true, isLow = true;
      for (let offset = 0; offset <= strength * 2; offset++) {
        if (offset === strength) continue;
        const b = frames[cur - offset].bar;
        if (b[2] > pivotHigh) isHigh = false;
        if (b[3] < pivotLow) isLow = false;
        if (!isHigh && !isLow) break;
      }
      if (isHigh) addOrUpgradeSwing(swingHighs, pivotIdx, pivotHigh, h[pivotIdx], isMacro);
      if (isLow) addOrUpgradeSwing(swingLows, pivotIdx, pivotLow, l[pivotIdx], isMacro);
    };

    const getBollingerAt = cur => {
      const len = Math.min(20, cur + 1);
      let sum = 0;
      for (let k = cur - len + 1; k <= cur; k++) sum += frames[k].bar[4];
      const mean = sum / len;
      let varSum = 0;
      for (let k = cur - len + 1; k <= cur; k++) {
        const d = frames[k].bar[4] - mean;
        varSum += d * d;
      }
      const sd = Math.sqrt(varSum / len);
      return { upper: mean + 2 * sd, lower: mean - 2 * sd };
    };

    const getFootprintExtremes = f => {
      const fp = f.footprint;
      if (!Array.isArray(fp) || !fp.length) return { hasFp: false, askAtHigh: Infinity, bidAtLow: Infinity };
      const hi = f.bar[2], lo = f.bar[3];
      let askAtHigh = 0, bidAtLow = 0;
      for (const row of fp) {
        const tick = row[0];
        const px = tick < 2000 ? (lo + tick * tickSize) : (tick * tickSize);
        if (Math.abs(px - hi) < 0.13) askAtHigh = row[3] || 0;
        if (Math.abs(px - lo) < 0.13) bidAtLow = row[1] || 0;
      }
      return { hasFp: true, askAtHigh, bidAtLow };
    };

    const checkBearMatch = (sw, currPrice, currCvd, hasExhaustion) => {
      const pDiff = currPrice - sw.price;
      const cDiff = currCvd - sw.cvd;
      if (pDiff >= -classicTol && cDiff <= -minCvdDiff) return 1;
      if (hasExhaustion && pDiff >= 18 * tickSize && cDiff <= -15) return 3;
      if (pDiff <= absTol && pDiff >= -maxStall && cDiff >= minCvdDiff) return 2;
      return 0;
    };

    const checkBullMatch = (sw, currPrice, currCvd, hasExhaustion) => {
      const pDiff = currPrice - sw.price;
      const cDiff = currCvd - sw.cvd;
      if (pDiff <= classicTol && cDiff >= minCvdDiff) return 1;
      if (hasExhaustion && pDiff <= -18 * tickSize && cDiff >= 15) return 3;
      if (pDiff >= -absTol && pDiff <= maxStall && cDiff <= -minCvdDiff) return 2;
      return 0;
    };

    const recordDivergence = (waveId, primary, primaryType, isDual, isMacroOnly, currBar, currPrice, currCvd, isBull, tier) => {
      const color = primaryType === 2
        ? (isBull ? '#ffd700' : '#ffa500')
        : (isBull ? '#00ffff' : '#ff00ff');
      const tierTxt = tier === 3 ? 'A+' : (tier === 2 ? 'A' : 'B');
      const modeTxt = primaryType === 2 ? 'ABS' : (primaryType === 3 ? 'SWP' : 'DIV');
      const tagTxt = isDual ? '★' : (isMacroOnly ? ' M' : '');
      const key = `${isBull ? 'Bull' : 'Bear'}_${waveId}`;
      divMap.set(key, {
        id: key,
        isBull,
        startBar: primary.barIdx,
        startCvd: primary.cvd,
        currBar,
        currPrice,
        currCvd,
        primaryType,
        isDual,
        isMacroOnly,
        tier,
        color,
        label: `${tierTxt} ${modeTxt}${tagTxt}`
      });
    };

    for (let i = 0; i < n; i++) {
      const f = frames[i];
      const reset = isSessionStartAt(i);
      if (reset && i < closedCount) {
        swingHighs.length = 0;
        swingLows.length = 0;
      }

      const cOpen = reset ? 0 : c[i - 1];
      const barDelta = Number(f.bar?.[6]) || 0;
      const maxDelta = f.maxDelta != null ? Number(f.maxDelta) : Math.max(0, barDelta);
      const minDelta = f.minDelta != null ? Number(f.minDelta) : Math.min(0, barDelta);
      const cClose = cOpen + barDelta;
      const cHigh = Math.max(cOpen, cClose, cOpen + maxDelta);
      const cLow = Math.min(cOpen, cClose, cOpen + minDelta);

      o[i] = cOpen;
      h[i] = cHigh;
      l[i] = cLow;
      c[i] = cClose;

      if (i >= closedCount || i < 3) continue;

      if (i >= swingStrength * 2 + 1) detectSwing(i, swingStrength, false);
      if (i >= macroStrength * 2 + 1) detectSwing(i, macroStrength, true);

      const minValidBar = i - maxMacroLookback - 10;
      while (swingHighs.length && swingHighs[0].barIdx < minValidBar) swingHighs.shift();
      while (swingLows.length && swingLows[0].barIdx < minValidBar) swingLows.shift();
      if (i < 10) continue;

      const curOpen = f.bar[1], curHigh = f.bar[2], curLow = f.bar[3], curClose = f.bar[4];
      const { hasFp, askAtHigh, bidAtLow } = getFootprintExtremes(f);
      const bb = getBollingerAt(i);

      // Bearish Divergence check
      const max3 = Math.max(curHigh, frames[i - 1].bar[2], frames[i - 2].bar[2]);
      if (curHigh >= max3) {
        const hasExhaustion = hasFp && askAtHigh <= exhaustionPrintMax;
        let bestNearby = null, nearbyType = 0, bestMacro = null, macroType = 0;
        for (let k = swingHighs.length - 1; k >= 0; k--) {
          const sw = swingHighs[k];
          const dist = i - sw.barIdx;
          if (dist < 3 || dist > maxMacroLookback) continue;
          const type = checkBearMatch(sw, curHigh, cHigh, hasExhaustion);
          if (!type) continue;

          const lineTol = type === 2 ? absTol : classicTol;
          let maxBetween = -Infinity;
          for (let b = sw.barIdx + 1; b < i; b++) if (frames[b].bar[2] > maxBetween) maxBetween = frames[b].bar[2];
          const cleanSight = maxBetween <= Math.max(sw.price, curHigh) + lineTol;
          const validMacroSweep = dist >= 15
            && curHigh >= sw.price - classicTol
            && Math.abs(cHigh - sw.cvd) >= strongCvdDiff * 1.5
            && maxBetween <= Math.max(sw.price, curHigh) + macroOvershoot
            && (hasExhaustion || curClose < curOpen);
          if (!cleanSight && !validMacroSweep) continue;

          if (dist <= maxNearbyLookback && !bestNearby) { bestNearby = sw; nearbyType = type; }
          else if (dist > maxNearbyLookback && (sw.isMacro || cleanSight || validMacroSweep) && !bestMacro) { bestMacro = sw; macroType = type; }
          if (bestNearby && bestMacro) break;
        }
        if (bestNearby || bestMacro) {
          const primary = bestNearby || bestMacro;
          const primaryType = bestNearby ? nearbyType : macroType;
          const isDual = Boolean(bestNearby && bestMacro);
          const primaryDist = i - primary.barIdx;
          const cvdSpread = Math.abs(cHigh - primary.cvd);
          const priceDiff = curHigh - primary.price;

          let rawPoints = 1;
          if (primaryDist >= 8 || isDual || primaryType === 3) rawPoints++;
          if (curHigh >= bb.upper || hasExhaustion || curClose < curOpen || barDelta < 0) rawPoints++;
          if (cvdSpread >= strongCvdDiff || isDual || (primaryType !== 2 && priceDiff >= 16 * tickSize)) rawPoints++;
          const tier = rawPoints >= 4 ? 3 : (rawPoints === 3 ? 2 : 1);

          if (tier >= minDisplayTier) {
            const samePush = (i - activeBearWaveLastBar) <= maxWaveMergeBars;
            let emit = true;
            if (samePush) {
              if (curHigh < activeBearWavePeakPrice) emit = false;
              else activeBearWavePeakPrice = curHigh;
            } else {
              activeBearWaveId++;
              activeBearWavePeakPrice = curHigh;
            }
            if (emit) {
              activeBearWaveLastBar = i;
              recordDivergence(activeBearWaveId, primary, primaryType, isDual, !bestNearby, i, curHigh, cHigh, false, tier);
            }
          }
        }
      }

      // Bullish Divergence check
      const min3 = Math.min(curLow, frames[i - 1].bar[3], frames[i - 2].bar[3]);
      if (curLow <= min3) {
        const hasExhaustion = hasFp && bidAtLow <= exhaustionPrintMax;
        let bestNearby = null, nearbyType = 0, bestMacro = null, macroType = 0;
        for (let k = swingLows.length - 1; k >= 0; k--) {
          const sw = swingLows[k];
          const dist = i - sw.barIdx;
          if (dist < 3 || dist > maxMacroLookback) continue;
          const type = checkBullMatch(sw, curLow, cLow, hasExhaustion);
          if (!type) continue;

          const lineTol = type === 2 ? absTol : classicTol;
          let minBetween = Infinity;
          for (let b = sw.barIdx + 1; b < i; b++) if (frames[b].bar[3] < minBetween) minBetween = frames[b].bar[3];
          const cleanSight = minBetween >= Math.min(sw.price, curLow) - lineTol;
          const validMacroSweep = dist >= 15
            && curLow <= sw.price + classicTol
            && Math.abs(cLow - sw.cvd) >= strongCvdDiff * 1.5
            && minBetween >= Math.min(sw.price, curLow) - macroOvershoot
            && (hasExhaustion || curClose > curOpen);
          if (!cleanSight && !validMacroSweep) continue;

          if (dist <= maxNearbyLookback && !bestNearby) { bestNearby = sw; nearbyType = type; }
          else if (dist > maxNearbyLookback && (sw.isMacro || cleanSight || validMacroSweep) && !bestMacro) { bestMacro = sw; macroType = type; }
          if (bestNearby && bestMacro) break;
        }
        if (bestNearby || bestMacro) {
          const primary = bestNearby || bestMacro;
          const primaryType = bestNearby ? nearbyType : macroType;
          const isDual = Boolean(bestNearby && bestMacro);
          const primaryDist = i - primary.barIdx;
          const cvdSpread = Math.abs(cLow - primary.cvd);
          const priceDiff = primary.price - curLow;

          let rawPoints = 1;
          if (primaryDist >= 8 || isDual || primaryType === 3) rawPoints++;
          if (curLow <= bb.lower || hasExhaustion || curClose > curOpen || barDelta > 0) rawPoints++;
          if (cvdSpread >= strongCvdDiff || isDual || (primaryType !== 2 && priceDiff >= 16 * tickSize)) rawPoints++;
          const tier = rawPoints >= 4 ? 3 : (rawPoints === 3 ? 2 : 1);

          if (tier >= minDisplayTier) {
            const samePush = (i - activeBullWaveLastBar) <= maxWaveMergeBars;
            let emit = true;
            if (samePush) {
              if (curLow > activeBullWaveTroughPrice) emit = false;
              else activeBullWaveTroughPrice = curLow;
            } else {
              activeBullWaveId++;
              activeBullWaveTroughPrice = curLow;
            }
            if (emit) {
              activeBullWaveLastBar = i;
              recordDivergence(activeBullWaveId, primary, primaryType, isDual, !bestNearby, i, curLow, cLow, true, tier);
            }
          }
        }
      }
    }

    const divergences = Array.from(divMap.values()).sort((a, b) => a.currBar - b.currBar);
    const lines = divergences.map(d => ({ startBar: d.startBar, startCvd: d.startCvd, endBar: d.currBar, endCvd: d.currCvd, color: d.color, width: d.tier === 3 ? 2 : 1.2, dash: 'Solid' }));
    const dots = divergences.map(d => ({ bar: d.currBar, cvd: d.currCvd, color: d.color }));
    const texts = divergences.map(d => ({ bar: d.currBar, cvd: d.currCvd, text: d.label, color: d.tier === 3 ? '#ffff00' : d.color, yPixelOffset: d.isBull ? 13 : -13 }));
    const priceDots = divergences.filter(d => d.tier >= 2).map(d => ({ bar: d.currBar, price: d.isBull ? (d.currPrice - 1.5) : (d.currPrice + 1.5), color: d.color }));
    this._cvdCache = { key: cacheKey, length: n, o, h, l, c, lines, dots, texts, priceDots, isNative: false };
    return this._cvdCache;
  }

  _drawCvdPanel(ctx, frames, cvdState, firstIdx, lastIdx, activeIdx, xOf, plotLeft, plotRight, priceAxisLeft, priceAxisW, top, h) {
    const W = priceAxisLeft + priceAxisW;
    const bottom = top + h;

    // Panel background & top separator (with resize splitter highlight)
    ctx.save();
    ctx.fillStyle = '#0a0f16';
    ctx.fillRect(0, top, priceAxisLeft, h);
    ctx.fillStyle = '#0c1118';
    ctx.fillRect(priceAxisLeft, top, priceAxisW, h);
    ctx.strokeStyle = (this.hoverSplitter === 'cvd' || this.dragMode === 'resizeCvd') ? '#3b82f6' : '#263344';
    ctx.lineWidth = (this.hoverSplitter === 'cvd' || this.dragMode === 'resizeCvd') ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(0, top + 0.5); ctx.lineTo(W, top + 0.5);
    ctx.stroke();
    ctx.strokeStyle = '#263344';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(priceAxisLeft + 0.5, top); ctx.lineTo(priceAxisLeft + 0.5, bottom);
    ctx.stroke();

    // Auto-scale or manual Y-range for CVD sub-panel
    let minVal, maxVal;
    if (this.cvdAutoY) {
      minVal = Infinity;
      maxVal = -Infinity;
      for (let i = firstIdx; i <= lastIdx; i++) {
        if (i >= cvdState.length) continue;
        const hi = cvdState.h[i], lo = cvdState.l[i];
        if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
        if (hi > maxVal) maxVal = hi;
        if (lo < minVal) minVal = lo;
      }
      if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) { minVal = -100; maxVal = 100; }
      const range = maxVal - minVal;
      const pad = Math.max(range * 0.24, 80);
      minVal -= pad;
      maxVal += pad;
      this.cvdYMin = minVal;
      this.cvdYMax = maxVal;
    } else {
      minVal = this.cvdYMin;
      maxVal = this.cvdYMax;
    }
    const span = Math.max(1, maxVal - minVal);
    const yCvd = v => top + ((maxVal - v) / span) * h;

    // Subtle horizontal gridlines + right CVD axis scale
    const rawStep = span / 3.5;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, rawStep))));
    const norm = rawStep / mag;
    const cStep = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    const firstC = Math.ceil(minVal / cStep) * cStep;
    ctx.font = '10px Cascadia Mono, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let v = firstC; v <= maxVal; v += cStep) {
      const yy = Math.round(yCvd(v)) + 0.5;
      if (yy < top + 9 || yy > bottom - 8) continue;
      ctx.strokeStyle = '#151f2d';
      ctx.beginPath(); ctx.moveTo(plotLeft, yy); ctx.lineTo(plotRight, yy); ctx.stroke();
      ctx.fillStyle = '#7e93ab';
      ctx.fillText(String(Math.round(v)), priceAxisLeft + 6, yy);
    }

    // Clip to CVD plot region
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, top + 1, plotRight - plotLeft, h - 2);
    ctx.clip();

    // Zero line (cvdd.cs ShowZeroLine)
    if (this.cvdVisualOpts.showZeroLine) {
      const yZero = yCvd(0);
      if (yZero >= top && yZero <= bottom) {
        ctx.strokeStyle = 'rgba(140, 140, 140, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(plotLeft, Math.round(yZero) + 0.5);
        ctx.lineTo(plotRight, Math.round(yZero) + 0.5);
        ctx.stroke();
      }
    }

    // CVD Candlesticks (LimeGreen bull / Crimson bear / Silver wick)
    const halfW = Math.max(2, Math.min(this.barWidth * 0.34, 11));
    const bullCol = this.cvdVisualOpts.bullColor || '#32cd32';
    const bearCol = this.cvdVisualOpts.bearColor || '#dc143c';
    const wickCol = this.cvdVisualOpts.wickColor || '#d4e0ec';
    this._cvdYRange = { minVal, maxVal, top, bottom };

    for (let i = firstIdx; i <= lastIdx; i++) {
      if (i >= cvdState.length) continue;
      const xx = xOf(i);
      const yO = yCvd(cvdState.o[i]);
      const yH = yCvd(cvdState.h[i]);
      const yL = yCvd(cvdState.l[i]);
      const yC = yCvd(cvdState.c[i]);
      const isBull = cvdState.c[i] >= cvdState.o[i];

      const bodyTop = Math.min(yO, yC);
      const bodyBot = Math.max(yO, yC);
      const bodyH = Math.max(1.5, bodyBot - bodyTop);

      // Draw crisp upper & lower wicks
      ctx.strokeStyle = wickCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const wx = Math.round(xx) + 0.5;
      if (yH < bodyTop) { ctx.moveTo(wx, yH); ctx.lineTo(wx, bodyTop); }
      if (yL > bodyBot) { ctx.moveTo(wx, bodyBot); ctx.lineTo(wx, yL); }
      ctx.stroke();

      ctx.fillStyle = isBull ? bullCol : bearCol;
      ctx.fillRect(xx - halfW, bodyTop, halfW * 2, bodyH);
    }

    // Auto CVD Candle Pattern Recognition (Engulfing, Hammer/Pin, Doji, 3-Bar Surge)
    if (this.cvdVisualOpts.showAutoPatterns) {
      const wickRatio = Math.max(1.0, Number(this.cvdVisualOpts.patternWickRatio) || 2.0);
      const minRng = Math.max(1, Number(this.cvdVisualOpts.patternMinDelta) || 15);
      ctx.font = 'bold 8.5px Cascadia Mono, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let lastPatBar = -999;

      for (let i = Math.max(2, firstIdx); i <= Math.min(lastIdx, activeIdx); i++) {
        if (i >= cvdState.length || (i - lastPatBar) < 2) continue;
        const o = cvdState.o[i], h = cvdState.h[i], l = cvdState.l[i], c = cvdState.c[i];
        const po = cvdState.o[i - 1], pc = cvdState.c[i - 1];
        const p2o = cvdState.o[i - 2], p2c = cvdState.c[i - 2];
        const rng = h - l;
        if (rng < minRng) continue;

        const body = Math.abs(c - o);
        const pBody = Math.abs(pc - po);
        const upWick = h - Math.max(o, c);
        const dnWick = Math.min(o, c) - l;
        const bull = c > o;
        const pBull = pc > po;

        let pat = null, col = '#ffd166', above = true;
        if (body > pBody * 1.15 && bull !== pBull && ((bull && c >= po && o <= pc) || (!bull && c <= po && o >= pc))) {
          pat = bull ? 'ENG▲' : 'ENG▼';
          col = bull ? '#4ee4b5' : '#ff7b78';
          above = !bull;
        } else if (dnWick >= Math.max(4, body * wickRatio) && upWick <= rng * 0.25) {
          pat = 'HAM▲';
          col = '#66e3c2';
          above = false;
        } else if (upWick >= Math.max(4, body * wickRatio) && dnWick <= rng * 0.25) {
          pat = 'PIN▼';
          col = '#ff9d9a';
          above = true;
        } else if (body <= Math.max(3, rng * 0.16)) {
          pat = 'DOJI';
          col = '#ffd166';
          above = true;
        } else if (c > o && pc > po && p2c > p2o && body > pBody && pBody > Math.abs(p2c - p2o)) {
          pat = 'SURGE▲';
          col = '#4ee4b5';
          above = false;
        } else if (c < o && pc < po && p2c < p2o && body > pBody && pBody > Math.abs(p2c - p2o)) {
          pat = 'SURGE▼';
          col = '#ff7b78';
          above = true;
        }

        if (pat) {
          lastPatBar = i;
          const py = above
            ? Math.max(top + 18, yCvd(h) - 9)
            : Math.min(bottom - 9, yCvd(l) + 9);
          ctx.fillStyle = col;
          ctx.fillText(pat, xOf(i), py);
        }
      }
    }

    // CVD Divergence Lines, Anchor Dots & Labels
    for (const ln of cvdState.lines || []) {
      if (ln.endBar > activeIdx) continue;
      if (ln.endBar < firstIdx - 2 && ln.startBar < firstIdx - 2) continue;
      if (ln.startBar > lastIdx + 2 && ln.endBar > lastIdx + 2) continue;
      ctx.strokeStyle = ln.color;
      ctx.lineWidth = ln.width || 1.2;
      if (ln.dash === 'Dash') ctx.setLineDash([4, 3]);
      else ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(xOf(ln.startBar), yCvd(ln.startCvd));
      ctx.lineTo(xOf(ln.endBar), yCvd(ln.endCvd));
      ctx.stroke();
    }
    ctx.setLineDash([]);

    for (const dt of cvdState.dots || []) {
      if (dt.bar > activeIdx || dt.bar < firstIdx - 1 || dt.bar > lastIdx + 1) continue;
      ctx.fillStyle = dt.color;
      ctx.beginPath();
      ctx.arc(xOf(dt.bar), yCvd(dt.cvd), 3, 0, Math.PI * 2);
      ctx.fill();
    }

    if (this.cvdVisualOpts.showLabels) {
      ctx.font = 'bold 9.5px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const tx of cvdState.texts || []) {
        if (tx.bar > activeIdx || tx.bar < firstIdx - 1 || tx.bar > lastIdx + 1) continue;
        const lblY = Math.max(top + 11, Math.min(bottom - 9, yCvd(tx.cvd) - (tx.yPixelOffset || 0)));
        ctx.fillStyle = tx.color;
        ctx.fillText(tx.text, xOf(tx.bar), lblY);
      }
    }

    // Subtle panel title + clickable Settings (⚙) & Remove (×) buttons + scale state
    const hdrLabel = cvdState.isNative ? 'CVDDivergencePro (C# NT8)' : 'CVDDivergencePro';
    ctx.font = 'bold 9.5px Cascadia Mono, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(155, 176, 199, 0.85)';
    ctx.fillText(hdrLabel, plotLeft + 5, top + 4);
    const titleW = ctx.measureText(hdrLabel).width;

    if (this._layout?.hdrBtns) {
      const gx = Math.round(plotLeft + 10 + titleW);
      const gy = top + 3;
      ctx.fillStyle = 'rgba(26, 39, 56, 0.88)';
      ctx.fillRect(gx, gy, 14, 13);
      ctx.fillRect(gx + 16, gy, 13, 13);
      ctx.fillStyle = '#9cc2e6';
      ctx.font = '10px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⚙', gx + 7, gy + 6.5);
      ctx.fillText('×', gx + 22.5, gy + 6.5);
      this._layout.hdrBtns.push({ x: gx, y: gy, w: 14, h: 13, action: 'settings', target: 'cvd' });
      this._layout.hdrBtns.push({ x: gx + 16, y: gy, w: 13, h: 13, action: 'remove', target: 'cvdPanel' });
      if (!this.cvdAutoY) {
        ctx.textAlign = 'left';
        ctx.font = '9px Cascadia Mono, Consolas, monospace';
        ctx.fillStyle = '#ffd166';
        ctx.fillText('MANUAL Y (dbl-click axis)', gx + 34, gy + 6.5);
      }
    }
    ctx.restore();

    // Active CVD Close tag on right axis
    if (activeIdx >= 0 && activeIdx < cvdState.length) {
      const curC = cvdState.c[activeIdx];
      const isBull = curC >= cvdState.o[activeIdx];
      const cy = Math.max(top + 9, Math.min(bottom - 9, yCvd(curC)));
      ctx.fillStyle = isBull ? '#1b8a3b' : '#b82438';
      ctx.fillRect(priceAxisLeft + 1, cy - 8, priceAxisW - 2, 16);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 10px Cascadia Mono, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.round(curC)), priceAxisLeft + 6, cy);
    }

    ctx.restore();
  }

  _drawCustomSignals(ctx, frames, firstIdx, lastIdx, activeIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange) {
    const stackOffsets = new Map(); // `${idx}:${side}` -> stack count
    const drawStar = (cx, cy, r) => {
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const ang = (k * Math.PI) / 5 - Math.PI / 2;
        const rad = k % 2 === 0 ? r : r * 0.45;
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    };

    for (const def of this.customSignalDefs) {
      if (!def || def.enabled === false) continue;
      const list = this.customSignalMatches[def.id] || [];
      if (!list.length) continue;

      const sizePx = Number(def.sizePx) || (def.size === 'lg' ? 12 : def.size === 'sm' ? 7 : 9);
      const shape = def.shape || 'star';
      const customSym = String(def.customSymbol || '').trim();
      const labelText = (def.label || def.name || 'SIG').slice(0, 22);
      const textCol = def.textColor || '#08121b';
      const fontSize = Math.max(8, Math.min(18, Number(def.fontSize) || 10));
      const baseOffset = Math.max(4, Math.min(120, Number(def.yOffset) || 22));
      const beamAlpha = Math.max(0.03, Math.min(0.45, (Number(def.beamOpacity) || 12) / 100));
      const bracketBars = Math.max(2, Math.min(40, Number(def.bracketBars) || 6));

      for (const m of list) {
        const idx = (m.barIndex != null && this.barToLocal.has(m.barIndex))
          ? this.barToLocal.get(m.barIndex)
          : (m.localIndex != null && frames[m.localIndex]?.bar?.[0] === m.signalTime ? m.localIndex : this._findBarAtTime(m.signalTime));
        if (idx < firstIdx || idx > lastIdx || idx > activeIdx) continue;
        const f = frames[idx];
        if (!f?.bar) continue;

        const isBull = m.side > 0;
        const col = isBull ? (def.bullColor || '#00f5d4') : (def.bearColor || '#ff4d6d');
        const cx = xOf(idx);
        const hi = f.bar[2], lo = f.bar[3], cl = f.bar[4];

        // Optional Vertical Glow Beam
        if (def.glowBeam) {
          ctx.save();
          ctx.fillStyle = this._hexWithAlpha(col, beamAlpha);
          const bw = Math.max(8, this.barWidth * 0.85);
          ctx.fillRect(cx - bw / 2, plotTop, bw, plotBottom - plotTop);
          ctx.restore();
        }

        // Optional Candle Highlight Glow
        if (def.candleGlow && (inRange(hi) || inRange(lo))) {
          ctx.save();
          ctx.strokeStyle = col;
          ctx.lineWidth = 2;
          ctx.shadowColor = col;
          ctx.shadowBlur = 8;
          const bw = Math.max(6, this.barWidth * 0.65);
          const yTop = Math.max(plotTop, yOf(hi) - 2);
          const yBot = Math.min(plotBottom, yOf(lo) + 2);
          ctx.strokeRect(cx - bw / 2, yTop, bw, Math.max(6, yBot - yTop));
          ctx.restore();
        }

        // Optional Auto SL / TP Bracket
        if (def.showBracket && Number(def.stop) > 0 && Number(def.target) > 0) {
          const entryPx = Number(m.entryPrice || cl);
          const slPx = entryPx - m.side * Number(def.stop);
          const tpPx = entryPx + m.side * Number(def.target);
          const x1 = Math.min(plotRight, xOf(Math.min(activeIdx, idx + bracketBars)));
          const bx1 = Math.max(cx + 26, x1);
          ctx.save();
          ctx.lineWidth = 1.2;
          ctx.setLineDash([3, 3]);
          ctx.font = '9.5px Cascadia Mono, Consolas, monospace';
          ctx.textAlign = 'left';
          for (const [val, lbl, lcol] of [[tpPx, 'TP', '#56dec3'], [slPx, 'SL', '#ef8299']]) {
            if (!inRange(val)) continue;
            const yy = yOf(val);
            ctx.strokeStyle = lcol;
            ctx.beginPath(); ctx.moveTo(cx, yy); ctx.lineTo(bx1, yy); ctx.stroke();
            ctx.fillStyle = lcol;
            ctx.fillText(`${lbl} ${val.toFixed(2)}`, cx + 3, yy - 4);
          }
          ctx.restore();
        }

        // Marker position (staggered if multiple custom signals fire on same bar)
        const sk = `${idx}:${m.side}`;
        const slot = stackOffsets.get(sk) || 0;
        stackOffsets.set(sk, slot + 1);
        const anchorPrice = isBull ? lo : hi;
        if (!inRange(anchorPrice)) continue;
        const dirOffset = (baseOffset + slot * 22) * (isBull ? 1 : -1);
        const my = Math.max(plotTop + 14, Math.min(plotBottom - 14, yOf(anchorPrice) + dirOffset));

        ctx.save();
        ctx.fillStyle = col;
        ctx.strokeStyle = '#09111a';
        ctx.lineWidth = 1.3;
        if (customSym) {
          ctx.font = `bold ${Math.round(sizePx * 1.6)}px Segoe UI Emoji, Segoe UI, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(customSym, cx, my);
        } else if (shape === 'arrow' || shape === 'triangle') {
          ctx.beginPath();
          if (isBull) {
            ctx.moveTo(cx, my - sizePx);
            ctx.lineTo(cx + sizePx * 0.9, my + sizePx * 0.7);
            ctx.lineTo(cx - sizePx * 0.9, my + sizePx * 0.7);
          } else {
            ctx.moveTo(cx, my + sizePx);
            ctx.lineTo(cx + sizePx * 0.9, my - sizePx * 0.7);
            ctx.lineTo(cx - sizePx * 0.9, my - sizePx * 0.7);
          }
          ctx.closePath();
          if (shape === 'triangle') { ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke(); }
          else { ctx.fill(); ctx.stroke(); }
        } else if (shape === 'diamond') {
          ctx.beginPath();
          ctx.moveTo(cx, my - sizePx);
          ctx.lineTo(cx + sizePx, my);
          ctx.lineTo(cx, my + sizePx);
          ctx.lineTo(cx - sizePx, my);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (shape === 'square') {
          ctx.fillRect(cx - sizePx * 0.75, my - sizePx * 0.75, sizePx * 1.5, sizePx * 1.5);
          ctx.strokeRect(cx - sizePx * 0.75, my - sizePx * 0.75, sizePx * 1.5, sizePx * 1.5);
        } else if (shape === 'cross') {
          ctx.strokeStyle = col;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(cx - sizePx, my); ctx.lineTo(cx + sizePx, my);
          ctx.moveTo(cx, my - sizePx); ctx.lineTo(cx, my + sizePx);
          ctx.stroke();
        } else if (shape === 'circle') {
          ctx.beginPath();
          ctx.arc(cx, my, sizePx * 0.78, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (shape === 'badge') {
          this._drawPill(ctx, cx, my, `${labelText} ${isBull ? '▲' : '▼'}`, textCol, col);
        } else {
          drawStar(cx, my, sizePx);
        }

        if (def.showLabel && shape !== 'badge') {
          const ly = my + (isBull ? sizePx + 10 : -(sizePx + 10));
          ctx.font = `bold ${fontSize}px Segoe UI, sans-serif`;
          this._drawPill(ctx, cx, Math.max(plotTop + 10, Math.min(plotBottom - 10, ly)), labelText, textCol, col);
        }
        ctx.restore();
      }
    }
  }

  _hexWithAlpha(hex, alpha) {
    const h = String(hex || '#00f5d4').replace('#', '');
    if (h.length !== 6) return `rgba(0, 245, 212, ${alpha})`;
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  _drawCurve(ctx, frames, firstIdx, lastIdx, xOf, yOf, getter, color, width, dash) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dash?.length) ctx.setLineDash(dash);
    ctx.beginPath();
    let started = false;
    for (let i = firstIdx; i <= lastIdx; i++) {
      const val = getter(frames[i]);
      if (val == null || !(val > 0)) { started = false; continue; }
      const xx = xOf(i), yy = yOf(val);
      if (!started) { ctx.moveTo(xx, yy); started = true; }
      else ctx.lineTo(xx, yy);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawPill(ctx, x, y, text, fg, bg) {
    ctx.save();
    ctx.font = 'bold 10px Segoe UI, sans-serif';
    const w = Math.max(36, ctx.measureText(text).width + 12);
    const h = 16;
    ctx.fillStyle = bg;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x - w / 2, y - h / 2, w, h, 4);
    else ctx.rect(x - w / 2, y - h / 2, w, h);
    ctx.fill();
    ctx.strokeStyle = fg;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  _findBarAtTime(ms) {
    const frames = this.session?.frames || [];
    if (!frames.length) return -1;
    let lo = 0, hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (frames[mid].bar[0] < ms) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}

window.BrainFootprintChart = BrainFootprintChart;
