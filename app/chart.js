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
    this._rawSession = null;
    this._rawIdxToAggIdx = null;
    const savedChartTf = (() => { try { return localStorage.getItem('ofb_chartTimeframe_v1'); } catch { return null; } })();
    this.chartTimeframe = ['40R', '1m', '5m', '15m', '30m'].includes(savedChartTf) ? savedChartTf : '40R';
    this.dom = null;
    this._lastValidDom = null;
    this._domHistorySessionDate = null;
    this.domHistory = new Map();  // stable barKey (barIndex) -> { bids, asks } for historical L2 columns
    this.domLiveSlices = [];      // sub-bar live L2 time slices for the forming bar
    this._lastDomSliceMs = 0;
    this._hmLutCache = new Map(); // paletteKey -> Uint8ClampedArray(256 * 4)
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
    this.oscPanelH = Math.max(64, Math.min(260, Number(localStorage.getItem('ofb_oscPanelH')) || 110));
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

    // Layer visibility toggles (coarse + granular per-signal & per-plot controls)
    this.layers = {
      // Footprint, Tape & Depth
      footprint: true,
      fpHeatmap: false,
      imbalance: true,
      tapeGlow: true,
      phaseMarkers: true,
      dom: true,
      liveDepthShading: true,
      // Zones & HVN
      zones: true,
      stackZones: true,
      effortZones: true,
      absorptionZones: true,
      retest50Zones: true,
      hvn: true,
      hvnBands: true,
      hvnHistograms: true,
      // Profiles, Levels & Curves
      profiles: true,
      volumeProfile: true,
      deltaProfile: true,
      pocs: true,
      virginPocs: true,
      devPoc: true,
      devValueArea: true,
      sessionVwap: true,
      ema: true,
      stopProfile: true,
      // Signals & Markers
      markers: true,
      agreements: true,
      agreementStars: true,
      deferredSignals: true,
      tradeBrackets: true,
      bosChoch: true,
      zoneReactions: true,
      stopRuns: true,
      retest50Signals: true,
      sweeps: true,
      aggSweeps: false,
      earlyAbsorption: true,
      heavyAbsorption: true,
      effortSignals: true,
      effortCvdDots: false,
      analyticalArrows: true,
      icebergs: true,
      heatmapWalls: true,
      zoneMilestones: true,
      deepEffortEvents: true,
      cvdPriceDots: true,
      customSignals: true,
      // Panels, HUD & Drawings
      deltaFooter: true,
      strip: true,
      cvdPanel: true,
      hud: true,
      drawings: true
    };
    this.customSignalDefs = [];
    this.customSignalMatches = {};
    this.researchHighlights = [];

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
      fpHeatmapPalette: 'bookmap',
      fpHeatmapOpacity: 0.85,
      hmScaleMode: 'auto',      // 'auto' | 'fixed'
      hmUpperCutoff: 45,        // NQ fixed contract cap when hmScaleMode === 'fixed'
      hmUpperPct: 96,           // Adaptive upper percentile when hmScaleMode === 'auto'
      hmLowerCutoffPct: 22,     // Lower cutoff noise floor (% of upper cutoff -> 100% transparent)
      hmContrast: 1.35,         // Gamma / contrast exponent (0.5 .. 2.5)
      hmTickGroup: 0,           // 0 = Auto (Flowsurface-style), or 1 / 2 / 4 NQ ticks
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
    this.mtfPalette = {
      '15m':     { hex: '#38bdf8', rgb: '56, 189, 248',  label: '15m',  z: 6 },
      '30m':     { hex: '#2dd4bf', rgb: '45, 212, 191',  label: '30m',  z: 5 },
      '1h':      { hex: '#818cf8', rgb: '129, 140, 248', label: '1h',   z: 4 },
      '4h':      { hex: '#f59e0b', rgb: '245, 158, 11',  label: '4h',   z: 1 },
      'ETH':     { hex: '#60a5fa', rgb: '96, 165, 250',  label: 'ETH',  z: 2 },
      'RTH':     { hex: '#ffd166', rgb: '255, 209, 102', label: 'RTH',  z: 3 },
      'SESSION': { hex: '#ffd166', rgb: '255, 209, 102', label: 'SESS', z: 0 }
    };
    this.mtfProfileOpts = {
      enabled: true,
      timeframes: {
        '15m': false,
        '30m': true,
        '1h': true,
        '4h': false,
        'ETH': true,
        'RTH': true,
        'SESSION': true
      },
      showVolume: true,
      showDelta: true,
      showPoc: true,
      showVa: true,
      showVpoc: true,
      sessionSplitMode: 'eth_rth',
      inlineWidthPct: 38,
      rightRailWidthPx: 74,
      opacity: 0.78,
      tickGroup: 0
    };
    this._mtfCache = null;
    this._mtfReplayCache = null;
    this.customIndicators = [];
    this.priorSessionSummary = null;
    this.avwapAnchorTargetUid = null;
    this._indCache = null;
    this._oscAxisRanges = [];
    this._nyFmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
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

    this.theme = {
      id: 'voltrex-aurora',
      bg: '#090e22',
      bgGradTop: '#0d1430',
      bgGradBot: '#070b1a',
      bgGlow1: 'rgba(67, 97, 238, 0.22)',
      bgGlow2: 'rgba(192, 72, 224, 0.17)',
      panelBg: '#0f1631',
      gridH: 'rgba(148, 163, 224, 0.065)',
      gridV: 'rgba(148, 163, 224, 0.045)',
      axisBorder: 'rgba(255, 255, 255, 0.08)',
      axisText: '#8f9bbf',
      bull: '#10b981',
      bullTop: '#4ade80',
      bullBot: '#059669',
      bullRgb: '16, 185, 129',
      bullGlow: 'rgba(16, 185, 129, 0.30)',
      bear: '#f43f5e',
      bearTop: '#fb7185',
      bearBot: '#e11d48',
      bearRgb: '244, 63, 94',
      bearGlow: 'rgba(244, 63, 94, 0.30)',
      wickBull: 'rgba(52, 211, 153, 0.72)',
      wickBear: 'rgba(251, 113, 133, 0.72)',
      candleGlow: true,
      roundedCandles: true,
      accent: '#7c6cff',
      footerBg: 'rgba(12, 17, 38, 0.85)',
      stripBg: 'rgba(11, 16, 36, 0.82)',
      cvdBg: 'rgba(9, 13, 30, 0.86)',
      domBg: 'rgba(10, 15, 34, 0.82)',
      crosshair: 'rgba(226, 232, 255, 0.36)',
      tagBg: '#ffffff',
      tagText: '#0b0f1e',
      axisPillBg: '#ffffff',
      axisPillText: '#0b0f1e',
      tooltipBg: 'rgba(15, 21, 46, 0.92)',
      tooltipBorder: 'rgba(255, 255, 255, 0.14)',
      fontMono: "'JetBrains Mono', 'Cascadia Mono', Consolas, monospace",
      fontSans: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif"
    };

    this.colors = {
      StackBull: '#18bcbb',
      StackBear: '#f38b4a',
      effort: '#b088f3',
      absorption: '#f3a762',
      retest: '#6c9fff',
      bull: this.theme.bull,
      bear: this.theme.bear,
      poc: '#ffd166',
      vwap: '#64b5f6'
    };

    this.priceAlerts = [];
    this.replayCutMode = false;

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
    this.drawings = window.ChartDrawingEngine ? new window.ChartDrawingEngine(this, {
      onStateChange: st => this.cb.onDrawingStateChange?.(st),
      onEditText: (drawing, pos) => this.cb.onEditDrawingText?.(drawing, pos)
    }) : null;
    this._bindEvents();
  }

  fmtTime(ms) { return ms ? this.timeFmt.format(new Date(ms)) : '--:--:--'; }
  fmtShortTime(ms) { return ms ? this.shortTimeFmt.format(new Date(ms)) : '--:--'; }

  _buildAggregatedViewSession(rawSession, tf) {
    if (!rawSession || !tf || tf === '40R' || !window.BrainIndicatorsEngine?.aggregateFramesByTimeframe) {
      return { session: rawSession, rawToView: null };
    }
    const rawFrames = rawSession.frames || [];
    if (!rawFrames.length) return { session: rawSession, rawToView: null };
    const aggFrames = window.BrainIndicatorsEngine.aggregateFramesByTimeframe(rawFrames, tf);
    if (!Array.isArray(aggFrames) || !aggFrames.length) return { session: rawSession, rawToView: null };
    const rawToView = new Int32Array(rawFrames.length).fill(-1);
    const rawBarToAggBar = new Map();
    for (let vi = 0; vi < aggFrames.length; vi++) {
      const af = aggFrames[vi];
      const s = Math.max(0, af.srcStartIdx ?? 0);
      const e = Math.min(rawFrames.length - 1, af.srcEndIdx ?? s);
      for (let r = s; r <= e; r++) {
        rawToView[r] = vi;
        const rb = rawFrames[r]?.barIndex;
        if (rb != null) rawBarToAggBar.set(rb, af.barIndex);
      }
    }
    const drawEvents = (rawSession.drawEvents || []).map(ev => {
      const mapped = rawBarToAggBar.get(ev[0]);
      return mapped != null ? [mapped, ...ev.slice(1)] : ev;
    });
    return {
      rawToView,
      session: {
        ...rawSession,
        _isAggregated: true,
        _chartTimeframe: tf,
        frames: aggFrames,
        drawEvents,
        mtfProfiles: null,
        mtfVpocs: null
      }
    };
  }

  _rebuildBarMaps(rawSession, viewSession, rawToView) {
    this.barToLocal = new Map();
    const viewFrames = viewSession?.frames || [];
    for (let i = 0; i < viewFrames.length; i++) {
      if (viewFrames[i]?.barIndex != null) this.barToLocal.set(viewFrames[i].barIndex, i);
    }
    if (rawToView && rawSession?.frames) {
      const rawFrames = rawSession.frames;
      for (let r = 0; r < rawFrames.length; r++) {
        const rb = rawFrames[r]?.barIndex;
        const vi = rawToView[r];
        if (rb != null && vi != null && !this.barToLocal.has(rb)) {
          this.barToLocal.set(rb, vi);
        }
      }
    }
    this.eventsByLocal = new Map();
    for (const ev of viewSession?.drawEvents || []) {
      const i = this.barToLocal.get(ev[0]);
      if (i == null) continue;
      if (!this.eventsByLocal.has(i)) this.eventsByLocal.set(i, []);
      this.eventsByLocal.get(i).push(ev);
    }
  }

  mapRawIndex(rawIdx) {
    if (this._rawIdxToAggIdx && rawIdx >= 0 && rawIdx < this._rawIdxToAggIdx.length) {
      return this._rawIdxToAggIdx[rawIdx];
    }
    return rawIdx;
  }

  setChartTimeframe(tf) {
    const next = ['40R', '1m', '5m', '15m', '30m'].includes(tf) ? tf : '40R';
    if (next === this.chartTimeframe) return this.session;
    const prevFrames = this.session?.frames || [];
    const wasAtEnd = !prevFrames.length || this.replayIndex >= prevFrames.length - 1;
    const anchorMs = prevFrames[Math.max(0, Math.min(prevFrames.length - 1, this.replayIndex))]?.bar?.[0] || null;
    const halfVis = this._layout ? Math.floor((this._layout.plotW / this.barWidth) * 0.35) : 15;
    const centerIdx = Math.max(0, Math.min(prevFrames.length - 1, Math.round(this.rightEdgeIndex - halfVis)));
    const centerMs = prevFrames[centerIdx]?.bar?.[0] || anchorMs;

    this.chartTimeframe = next;
    try { localStorage.setItem('ofb_chartTimeframe_v1', next); } catch {}
    if (!this._rawSession) return null;

    this.setSession(this._rawSession, { preservePosition: false });
    const newFrames = this.session?.frames || [];
    if (!wasAtEnd && anchorMs && newFrames.length) {
      const newReplay = Math.max(0, Math.min(newFrames.length - 1, this._findBarAtTime(anchorMs)));
      const newCenter = centerMs ? Math.max(0, Math.min(newFrames.length - 1, this._findBarAtTime(centerMs))) : newReplay;
      this.replayIndex = newReplay;
      this.rightEdgeIndex = Math.min(this.replayIndex + this.rightMarginBars, newCenter + halfVis);
      this.autoY = true;
      this.requestDraw();
    }
    return this.session;
  }

  setSession(session, opts = {}) {
    const nextDate = session?.date || null;
    if (this._domHistorySessionDate && nextDate && nextDate !== this._domHistorySessionDate) {
      this.domHistory.clear();
      this.domLiveSlices = [];
      this._lastValidDom = null;
    }
    if (nextDate) this._domHistorySessionDate = nextDate;
    this._rawSession = session;
    const built = this._buildAggregatedViewSession(session, this.chartTimeframe);
    const viewSession = built.session;
    this._rawIdxToAggIdx = built.rawToView;
    this.session = viewSession;
    this._rebuildBarMaps(session, viewSession, built.rawToView);
    this.stopCache = { index: -1, ptr: 0, map: new Map() };
    this._cvdCache = null;
    this._mtfCache = null;
    this._mtfReplayCache = null;
    this._indCache = null;
    this.selectedFill = null;

    const total = viewSession?.frames?.length || 0;
    if (opts.preservePosition && total > 0) {
      this.replayIndex = Math.min(this.replayIndex, total - 1);
      this.rightEdgeIndex = Math.max(0, Math.min(this.rightEdgeIndex, this.replayIndex + this.maxRightMarginBars));
    } else {
      this.replayIndex = Math.max(0, total - 1);
      this.rightEdgeIndex = this.replayIndex + this.rightMarginBars;
      this.autoY = true;
    }
    this.drawings?.setSession(viewSession);
    this.requestDraw();
  }

  setMtfProfileOpts(partial = {}) {
    if (partial.timeframes) {
      this.mtfProfileOpts.timeframes = { ...this.mtfProfileOpts.timeframes, ...partial.timeframes };
    }
    const { timeframes, ...rest } = partial;
    Object.assign(this.mtfProfileOpts, rest);
    this.requestDraw();
  }

  _getMtfBucketId(tf, epochMs) {
    if (!epochMs) return null;
    const parts = this._nyFmt.formatToParts(new Date(epochMs));
    let y = 1970, m = 1, d = 1, h = 0, min = 0;
    for (const p of parts) {
      if (p.type === 'year') y = Number(p.value);
      else if (p.type === 'month') m = Number(p.value);
      else if (p.type === 'day') d = Number(p.value);
      else if (p.type === 'hour') h = Number(p.value) % 24;
      else if (p.type === 'minute') min = Number(p.value);
    }
    const pad2 = n => String(n).padStart(2, '0');
    const cal = `${y}-${pad2(m)}-${pad2(d)}`;
    let td = cal;
    if (h >= 18) {
      const next = new Date(Date.UTC(y, m - 1, d + 1));
      td = `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
    }
    const mins = h * 60 + min;
    const up = tf.toUpperCase();
    if (up === '15M') return `15m_${cal}_${pad2(h)}${pad2(Math.floor(min / 15) * 15)}`;
    if (up === '30M') return `30m_${cal}_${pad2(h)}${pad2(Math.floor(min / 30) * 30)}`;
    if (up === '1H') return `1h_${cal}_${pad2(h)}`;
    if (up === '4H') return `4h_${cal}_${pad2(Math.floor(h / 4) * 4)}`;
    if (up === 'ETH') return (mins >= 18 * 60 || mins < 9 * 60 + 30) ? `ETH_${td}` : null;
    if (up === 'RTH') return (mins >= 9 * 60 + 30 && mins < 17 * 60) ? `RTH_${td}` : null;
    if (up === 'SESSION') return `SESSION_${td}`;
    return null;
  }

  _computeClientVa(volMap, deltaMap) {
    if (!volMap.size) return { poc: 0, vah: 0, val: 0, totalVolume: 0, netDelta: 0 };
    const keys = Array.from(volMap.keys()).sort((a, b) => a - b);
    let totalVolume = 0, netDelta = 0, maxVol = -1, pocKey = keys[0], pocIdx = 0;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i], v = volMap.get(k) || 0;
      totalVolume += v;
      netDelta += deltaMap.get(k) || 0;
      if (v > maxVol) { maxVol = v; pocKey = k; pocIdx = i; }
    }
    const target = totalVolume * 0.70;
    let accum = maxVol, lo = pocIdx, hi = pocIdx;
    while (accum < target && (lo > 0 || hi < keys.length - 1)) {
      const dn = (lo > 0 ? volMap.get(keys[lo - 1]) : 0) + (lo > 1 ? volMap.get(keys[lo - 2]) : 0);
      const up = (hi < keys.length - 1 ? volMap.get(keys[hi + 1]) : 0) + (hi < keys.length - 2 ? volMap.get(keys[hi + 2]) : 0);
      if (up >= dn && hi < keys.length - 1) accum += volMap.get(keys[++hi]) || 0;
      else if (lo > 0) accum += volMap.get(keys[--lo]) || 0;
      else break;
    }
    return { poc: pocKey / 4, vah: keys[hi] / 4, val: keys[lo] / 4, totalVolume, netDelta };
  }

  _synthesizeMtfFromFrames(frames, maxLocalIdx) {
    const tfs = ['15m', '30m', '1h', '4h', 'ETH', 'RTH', 'SESSION'];
    const closed = [];
    const active = new Map();
    const vpocs = [];
    const snap = (b, isDeveloping) => {
      const st = this._computeClientVa(b.vol, b.delta);
      const rows = Array.from(b.vol.entries()).sort((a, c) => a[0] - c[0]).map(([t, v]) => [t / 4, v, b.delta.get(t) || 0]);
      return {
        tf: b.tf, bucketId: b.bucketId,
        startBar: b.startBar, endBar: b.endBar,
        startMs: b.startMs, endMs: b.endMs,
        isDeveloping, ...st, rows
      };
    };
    const end = Math.min(frames.length - 1, maxLocalIdx);
    for (let i = 0; i <= end; i++) {
      const f = frames[i];
      if (!f?.bar) continue;
      const [epochMs, , high, low, close, vol, delta] = f.bar;
      const barIdx = f.barIndex ?? i;
      for (const vp of vpocs) {
        if (!vp.isVirgin) continue;
        if (barIdx > vp.startBar && low <= vp.price && high >= vp.price) {
          vp.isVirgin = false;
          vp.filledBar = barIdx;
        }
      }
      const lowTick = Math.round(low * 4);
      const hasFp = Array.isArray(f.footprint) && f.footprint.length > 0;
      for (const tf of tfs) {
        const bid = this._getMtfBucketId(tf, epochMs);
        let cur = active.get(tf) || null;
        if (cur && (!bid || cur.bucketId !== bid)) {
          if (cur.vol.size > 0) {
            const done = snap(cur, false);
            closed.push(done);
            if (done.poc > 0) {
              const filledNow = low <= done.poc && high >= done.poc;
              vpocs.push({
                tf: done.tf, bucketId: done.bucketId, price: done.poc,
                startBar: done.endBar, filledBar: filledNow ? barIdx : -1, isVirgin: !filledNow
              });
            }
          }
          active.delete(tf);
          cur = null;
        }
        if (!bid) continue;
        if (!cur) {
          cur = { tf, bucketId: bid, startBar: barIdx, endBar: barIdx, startMs: epochMs, endMs: epochMs, vol: new Map(), delta: new Map() };
          active.set(tf, cur);
        }
        cur.endBar = barIdx;
        cur.endMs = epochMs;
        if (hasFp) {
          for (const [off, bVol, uVol, aVol] of f.footprint) {
            const tv = (bVol || 0) + (uVol || 0) + (aVol || 0);
            if (tv <= 0) continue;
            const k = off < 2000 ? lowTick + off : off;
            cur.vol.set(k, (cur.vol.get(k) || 0) + tv);
            cur.delta.set(k, (cur.delta.get(k) || 0) + ((aVol || 0) - (bVol || 0)));
          }
        } else if ((vol || 0) > 0) {
          const mk = Math.round(((high + low + close) / 3) * 4);
          cur.vol.set(mk, (cur.vol.get(mk) || 0) + vol);
          cur.delta.set(mk, (cur.delta.get(mk) || 0) + (delta || 0));
        }
      }
    }
    for (const cur of active.values()) {
      if (cur.vol.size > 0) closed.push(snap(cur, true));
    }
    return { profiles: closed, vpocs, synthesized: true };
  }

  _getMtfData(activeIdx) {
    const frames = this.session?.frames || [];
    if (!frames.length) return { profiles: [], vpocs: [], synthesized: false };
    const isFullEnd = activeIdx >= frames.length - 1;
    if (isFullEnd) {
      if (Array.isArray(this.session.mtfProfiles) && this.session.mtfProfiles.length > 0) {
        return {
          profiles: this.session.mtfProfiles,
          vpocs: this.session.mtfVpocs || [],
          synthesized: false
        };
      }
      if (this._mtfCache && this._mtfCache.len === frames.length) return this._mtfCache.data;
      const data = this._synthesizeMtfFromFrames(frames, frames.length - 1);
      this._mtfCache = { len: frames.length, data };
      return data;
    }
    // Replay mode: build causal snapshot clipped cleanly at activeIdx
    if (this._mtfReplayCache && this._mtfReplayCache.idx === activeIdx && this._mtfReplayCache.len === frames.length) {
      return this._mtfReplayCache.data;
    }
    const data = this._synthesizeMtfFromFrames(frames, activeIdx);
    data.synthesized = !(Array.isArray(this.session.mtfProfiles) && this.session.mtfProfiles.length > 0);
    this._mtfReplayCache = { idx: activeIdx, len: frames.length, data };
    return data;
  }

  getActiveMtfSummary(localIdx) {
    const frames = this.session?.frames || [];
    if (!frames.length) return null;
    const idx = Math.max(0, Math.min(frames.length - 1, localIdx ?? this.replayIndex));
    const data = this._getMtfData(idx);
    const barIdx = frames[idx]?.barIndex ?? idx;
    const activeByTf = {};
    for (const p of data.profiles) {
      if (p.startBar <= barIdx && p.endBar >= barIdx) activeByTf[p.tf] = p;
    }
    const virginCount = (data.vpocs || []).filter(v => v.isVirgin && v.startBar <= barIdx).length;
    return { activeByTf, virginCount, synthesized: data.synthesized };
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

  _syncLiveAggregatedView(wasAtEnd, margin) {
    const built = this._buildAggregatedViewSession(this._rawSession, this.chartTimeframe);
    this._rawIdxToAggIdx = built.rawToView;
    this.session = built.session;
    this._rebuildBarMaps(this._rawSession, built.session, built.rawToView);
    this._cvdCache = null;
    this._mtfCache = null;
    this._mtfReplayCache = null;
    this._indCache = null;
    const frames = this.session?.frames || [];
    if (wasAtEnd && frames.length) {
      this.replayIndex = frames.length - 1;
      this.rightEdgeIndex = this.replayIndex + margin;
      this.rightMarginBars = margin;
    }
    this.requestDraw();
    if (wasAtEnd && frames.length) this.cb.onFrameChange?.(this.replayIndex, frames[this.replayIndex]);
  }

  /**
   * Updates or appends the live forming 40-Range Volumetric bar in real time without
   * resetting the user's manual zoom/pan (follows the right edge if already at the end).
   */
  updateLiveFormingFrame(formingFrame) {
    if (!formingFrame) return;
    this._indCache = null;
    if (!this._rawSession) {
      const initSess = { date: 'LIVE', frames: [formingFrame], zones: {}, profiles: [], stopProfile: [], fills: [] };
      this.setSession(initSess, { preservePosition: false });
      return;
    }
    const viewFrames = this.session?.frames || [];
    const prevLast = viewFrames.length - 1;
    const wasAtEnd = prevLast < 0 || (this.replayIndex >= prevLast && this.rightEdgeIndex >= prevLast - 1.5);
    const margin = wasAtEnd && prevLast >= 0
      ? Math.max(0, Math.min(this.maxRightMarginBars, this.rightEdgeIndex - prevLast))
      : this.rightMarginBars;

    const rawFrames = this._rawSession.frames || (this._rawSession.frames = []);
    const rawLastIdx = rawFrames.length - 1;
    const rawLast = rawFrames[rawLastIdx];
    if (rawLast && rawLast.isForming) {
      rawFrames[rawLastIdx] = formingFrame;
    } else {
      rawFrames.push(formingFrame);
    }
    if (this._lastValidDom) {
      this._recordDomForFrame(formingFrame, this._lastValidDom, false);
    }

    if (this.chartTimeframe !== '40R') {
      this._syncLiveAggregatedView(wasAtEnd, margin);
      return;
    }

    if (this.session !== this._rawSession) this.session = this._rawSession;
    this.barToLocal.set(formingFrame.barIndex, rawFrames.length - 1);
    if (wasAtEnd) {
      this.replayIndex = rawFrames.length - 1;
      this.rightEdgeIndex = this.replayIndex + margin;
      this.rightMarginBars = margin;
    }
    this.requestDraw();
    if (wasAtEnd) this.cb.onFrameChange?.(this.replayIndex, rawFrames[this.replayIndex]);
  }

  /**
   * Immediately commits newly closed 40-Range bars and opens the next forming bar
   * so fast multi-bar moves never skip or jump on the chart.
   */
  appendLiveClosedFrames(closedFrames, formingFrame) {
    this._indCache = null;
    if (!Array.isArray(closedFrames) || !closedFrames.length) {
      if (formingFrame) this.updateLiveFormingFrame(formingFrame);
      return;
    }
    if (!this._rawSession) {
      const all = [...closedFrames];
      if (formingFrame) all.push(formingFrame);
      this.setSession({ date: 'LIVE', frames: all, zones: {}, profiles: [], stopProfile: [], fills: [] }, { preservePosition: false });
      return;
    }

    const viewFrames = this.session?.frames || [];
    const prevLast = viewFrames.length - 1;
    const wasAtEnd = prevLast < 0 || (this.replayIndex >= prevLast && this.rightEdgeIndex >= prevLast - 1.5);
    const margin = wasAtEnd && prevLast >= 0
      ? Math.max(0, Math.min(this.maxRightMarginBars, this.rightEdgeIndex - prevLast))
      : this.rightMarginBars;

    const rawFrames = this._rawSession.frames || (this._rawSession.frames = []);
    if (rawFrames.length && rawFrames[rawFrames.length - 1].isForming) {
      rawFrames.pop();
    }
    for (const cf of closedFrames) {
      const idx = rawFrames.length;
      rawFrames.push(cf);
      if (this.chartTimeframe === '40R') this.barToLocal.set(cf.barIndex, idx);
      if (this._lastValidDom) {
        this._recordDomForFrame(cf, this._lastValidDom, false);
      }
    }
    if (formingFrame) {
      const idx = rawFrames.length;
      rawFrames.push(formingFrame);
      if (this.chartTimeframe === '40R') this.barToLocal.set(formingFrame.barIndex, idx);
      if (this._lastValidDom) {
        this._recordDomForFrame(formingFrame, this._lastValidDom, false);
      }
    }

    if (this.chartTimeframe !== '40R') {
      this._syncLiveAggregatedView(wasAtEnd, margin);
      return;
    }

    if (this.session !== this._rawSession) this.session = this._rawSession;
    if (wasAtEnd && rawFrames.length) {
      this.replayIndex = rawFrames.length - 1;
      this.rightEdgeIndex = this.replayIndex + margin;
      this.rightMarginBars = margin;
    }
    this.requestDraw();
    if (wasAtEnd && rawFrames.length) this.cb.onFrameChange?.(this.replayIndex, rawFrames[this.replayIndex]);
  }

  setChartStyle(style) {
    this.chartStyle = style;
    const isFpMode = style === 'footprint' || style === 'delta' || style === 'volume' || style === 'clusters';
    if (isFpMode && this.barWidth < 46) this.barWidth = 56;
    if (style === 'candles' && this.barWidth > 30) this.barWidth = 14;
    this.requestDraw();
  }

  _parseHexRgb(hex, fallback = [16, 185, 129]) {
    if (typeof hex !== 'string') return fallback;
    const m = hex.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!m) return fallback;
    let h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  _shadeHex(hex, amount) {
    const [r, g, b] = this._parseHexRgb(hex);
    const mix = c => amount >= 0
      ? Math.round(c + (255 - c) * amount)
      : Math.round(c * (1 + amount));
    const clampByte = v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
    return '#' + clampByte(mix(r)) + clampByte(mix(g)) + clampByte(mix(b));
  }

  _deriveBullBearPalette(bullHex, bearHex) {
    const bHex = this._normHex(bullHex, '#10b981');
    const sHex = this._normHex(bearHex, '#f43f5e');
    const [br, bg, bb] = this._parseHexRgb(bHex, [16, 185, 129]);
    const [sr, sg, sb] = this._parseHexRgb(sHex, [244, 63, 94]);
    return {
      bull: bHex,
      bullTop: this._shadeHex(bHex, 0.28),
      bullBot: this._shadeHex(bHex, -0.14),
      bullRgb: `${br}, ${bg}, ${bb}`,
      bullGlow: `rgba(${br}, ${bg}, ${bb}, 0.30)`,
      wickBull: `rgba(${br}, ${bg}, ${bb}, 0.74)`,
      bear: sHex,
      bearTop: this._shadeHex(sHex, 0.24),
      bearBot: this._shadeHex(sHex, -0.14),
      bearRgb: `${sr}, ${sg}, ${sb}`,
      bearGlow: `rgba(${sr}, ${sg}, ${sb}, 0.30)`,
      wickBear: `rgba(${sr}, ${sg}, ${sb}, 0.74)`
    };
  }

  setTheme(palette) {
    if (!palette) return;
    const derived = this._deriveBullBearPalette(
      palette.bull || this.theme.bull,
      palette.bear || this.theme.bear
    );
    this.theme = {
      ...this.theme,
      bgGradTop: null,
      bgGradBot: null,
      bgGlow1: null,
      bgGlow2: null,
      candleGlow: false,
      roundedCandles: true,
      axisPillBg: null,
      axisPillText: null,
      tagText: '#ffffff',
      tooltipBorder: null,
      ...derived,
      ...palette,
      bullRgb: palette.bullRgb || derived.bullRgb,
      bearRgb: palette.bearRgb || derived.bearRgb,
      bullGlow: palette.bullGlow || derived.bullGlow,
      bearGlow: palette.bearGlow || derived.bearGlow,
      wickBull: palette.wickBull || derived.wickBull,
      wickBear: palette.wickBear || derived.wickBear
    };
    this.colors.bull = this.theme.bull;
    this.colors.bear = this.theme.bear;
    if (!this._customCvdBrush) {
      this.cvdVisualOpts.bullColor = this.theme.bull;
      this.cvdVisualOpts.bearColor = this.theme.bear;
    }
    this.requestDraw();
  }

  setBullBearColors(bullHex, bearHex) {
    const derived = this._deriveBullBearPalette(bullHex, bearHex);
    this.theme = { ...this.theme, ...derived };
    this.colors.bull = derived.bull;
    this.colors.bear = derived.bear;
    if (!this._customCvdBrush) {
      this.cvdVisualOpts.bullColor = derived.bull;
      this.cvdVisualOpts.bearColor = derived.bear;
    }
    this.requestDraw();
  }

  setPriceAlerts(alerts) {
    this.priceAlerts = Array.isArray(alerts) ? alerts : [];
    this.requestDraw();
  }

  setReplayCutMode(enabled) {
    this.replayCutMode = Boolean(enabled);
    if (this.canvas) this.canvas.style.cursor = this.replayCutMode ? 'col-resize' : 'crosshair';
    this.requestDraw();
  }

  exportSnapshotDataUrl(meta = {}) {
    this.draw();
    const src = this.canvas;
    const out = document.createElement('canvas');
    const padFooter = 28 * (window.devicePixelRatio || 1);
    out.width = src.width;
    out.height = src.height + padFooter;
    const octx = out.getContext('2d');
    octx.fillStyle = this.theme.bg || '#131722';
    octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(src, 0, 0);
    const dpr = window.devicePixelRatio || 1;
    octx.scale(dpr, dpr);
    const wCss = src.width / dpr;
    const hCss = src.height / dpr;
    octx.fillStyle = this.theme.panelBg || '#161a25';
    octx.fillRect(0, hCss, wCss, 28);
    octx.strokeStyle = this.theme.axisBorder || '#2a2e39';
    octx.beginPath();
    octx.moveTo(0, hCss + 0.5);
    octx.lineTo(wCss, hCss + 0.5);
    octx.stroke();
    octx.fillStyle = this.theme.axisText || '#787b86';
    octx.font = `600 11px ${this.theme.fontSans}`;
    octx.textBaseline = 'middle';
    octx.textAlign = 'left';
    const leftText = meta.left || `OrderFlow Studio · ${meta.instrument || 'NQ 40R Volumetric'}`;
    octx.fillText(leftText, 12, hCss + 14);
    octx.font = `500 10.5px ${this.theme.fontMono}`;
    octx.textAlign = 'right';
    const rightText = meta.right || new Date().toLocaleString();
    octx.fillText(rightText, wCss - 12, hCss + 14);
    return out.toDataURL('image/png');
  }

  setLayer(name, enabled) {
    const val = Boolean(enabled);
    this.layers[name] = val;

    // Cascade legacy master group toggles to granular sub-layers
    const groupChildren = {
      zones: ['stackZones', 'effortZones', 'absorptionZones', 'retest50Zones'],
      hvn: ['hvnBands', 'hvnHistograms'],
      profiles: ['volumeProfile', 'deltaProfile'],
      pocs: ['virginPocs', 'devPoc', 'devValueArea', 'sessionVwap'],
      agreements: ['agreementStars', 'deferredSignals', 'tradeBrackets'],
      markers: [
        'bosChoch', 'zoneReactions', 'stopRuns', 'retest50Signals', 'sweeps',
        'earlyAbsorption', 'heavyAbsorption', 'effortSignals', 'analyticalArrows',
        'icebergs', 'heatmapWalls', 'zoneMilestones', 'deepEffortEvents'
      ]
    };
    if (groupChildren[name]) {
      for (const ch of groupChildren[name]) this.layers[ch] = val;
    }

    // Keep parent flag enabled when turning on any child layer
    for (const [parent, children] of Object.entries(groupChildren)) {
      if (children.includes(name)) {
        if (val) this.layers[parent] = true;
        else this.layers[parent] = children.some(ch => this.layers[ch]);
      }
    }

    if (name === 'cvdPriceDots') {
      this.cvdVisualOpts.showPriceDots = val;
    }

    this.requestDraw();
  }

  setVisualOpt(key, value) {
    this.visualOpts[key] = value;
    const boolVal = Boolean(value);
    const optToLayers = {
      showTapeGlow: ['tapeGlow'],
      enableTapeSpeed: ['tapeGlow'],
      showPhaseMarkers: ['phaseMarkers'],
      showSessionContext: ['phaseMarkers'],
      showLiveDepthShading: ['liveDepthShading'],
      showHvnBands: ['hvnBands'],
      showHvnHistograms: ['hvnHistograms'],
      useAtasHvn: ['hvnBands', 'hvnHistograms'],
      showDeltaProfile: ['deltaProfile'],
      showDevelopingPoc: ['devPoc'],
      showStackedImbalance: ['stackZones'],
      showEffortZones: ['effortZones'],
      showPersistentZones: ['absorptionZones', 'earlyAbsorption'],
      enableAuto50Retest: ['retest50Zones', 'retest50Signals'],
      showAgreementBracket: ['tradeBrackets'],
      showChochBosPills: ['bosChoch'],
      enableZoneReactions: ['zoneReactions'],
      showStopRuns: ['stopRuns'],
      showSweepIcons: ['sweeps'],
      showAggSweepChevrons: ['aggSweeps'],
      showAbsorptionBubbles: ['heavyAbsorption'],
      useAtasHeavyAbsorption: ['heavyAbsorption'],
      showEffortSignals: ['effortSignals'],
      deepEffortShowCvdDots: ['effortCvdDots'],
      useDeepEfforts: ['effortZones', 'effortSignals', 'ema'],
      showIcebergs: ['icebergs'],
      showHeatmapEvents: ['heatmapWalls'],
      showStackedMilestones: ['zoneMilestones']
    };
    if (optToLayers[key]) {
      for (const lk of optToLayers[key]) {
        this.layers[lk] = boolVal;
      }
    }
    this.requestDraw();
  }

  setCvdVisualOpt(key, value) {
    this.cvdVisualOpts[key] = value;
    if (key === 'showPriceDots') this.layers.cvdPriceDots = Boolean(value);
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
    this.layers.cvdPriceDots = this.cvdVisualOpts.showPriceDots;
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

    // Sync granular layer flags from active settings
    this.layers.tapeGlow = this.visualOpts.enableTapeSpeed && this.visualOpts.showTapeGlow;
    this.layers.phaseMarkers = this.visualOpts.showSessionContext && this.visualOpts.showPhaseMarkers;
    this.layers.liveDepthShading = this.visualOpts.showLiveDepthShading;
    this.layers.hvnBands = this.layers.hvn && this.visualOpts.useAtasHvn && this.visualOpts.showHvnBands;
    this.layers.hvnHistograms = this.layers.hvn && this.visualOpts.useAtasHvn && this.visualOpts.showHvnHistograms;
    this.layers.volumeProfile = this.layers.profiles;
    this.layers.deltaProfile = this.layers.profiles && this.visualOpts.showDeltaProfile;
    this.layers.virginPocs = this.layers.pocs;
    this.layers.devPoc = this.layers.pocs && this.visualOpts.showDevelopingPoc;
    this.layers.devValueArea = this.layers.pocs;
    this.layers.sessionVwap = this.layers.pocs;
    this.layers.stackZones = this.layers.zones && this.visualOpts.showStackedImbalance;
    this.layers.effortZones = this.layers.zones && this.visualOpts.useDeepEfforts && this.visualOpts.showEffortZones;
    this.layers.absorptionZones = this.layers.zones && this.visualOpts.showPersistentZones;
    this.layers.retest50Zones = this.layers.zones && this.visualOpts.enableAuto50Retest;
    this.layers.agreementStars = this.layers.agreements;
    this.layers.deferredSignals = this.layers.agreements;
    this.layers.tradeBrackets = this.layers.agreements && this.visualOpts.showAgreementBracket;
    this.layers.bosChoch = this.visualOpts.showChochBosPills;
    this.layers.zoneReactions = this.visualOpts.enableZoneReactions;
    this.layers.stopRuns = this.visualOpts.showStopRuns;
    this.layers.retest50Signals = this.visualOpts.enableAuto50Retest;
    this.layers.sweeps = this.visualOpts.showSweepIcons;
    this.layers.aggSweeps = this.visualOpts.showAggSweepChevrons;
    this.layers.earlyAbsorption = this.visualOpts.showPersistentZones;
    this.layers.heavyAbsorption = this.visualOpts.useAtasHeavyAbsorption && this.visualOpts.showAbsorptionBubbles;
    this.layers.effortSignals = this.visualOpts.useDeepEfforts && this.visualOpts.showEffortSignals;
    this.layers.effortCvdDots = this.visualOpts.deepEffortShowCvdDots;
    this.layers.icebergs = this.visualOpts.showIcebergs;
    this.layers.heatmapWalls = this.visualOpts.showHeatmapEvents;
    this.layers.zoneMilestones = this.visualOpts.showStackedMilestones;
    this.requestDraw();
  }

  _domBarKey(frame) {
    if (!frame) return null;
    if (frame.barIndex != null) return `b:${frame.barIndex}`;
    const ts = frame.bar?.[0];
    return ts != null ? `t:${ts}` : null;
  }

  _domTimeKey(frame) {
    const ts = frame?.bar?.[0];
    return ts != null ? `t:${ts}` : null;
  }

  _getDomForFrame(frame) {
    if (!frame) return null;
    const bk = this._domBarKey(frame);
    if (bk && this.domHistory.has(bk)) return this.domHistory.get(bk);
    const tk = this._domTimeKey(frame);
    if (tk && tk !== bk && this.domHistory.has(tk)) return this.domHistory.get(tk);
    return null;
  }

  _recordDomForFrame(frame, snap, overwrite = true) {
    const key = this._domBarKey(frame);
    const tKey = this._domTimeKey(frame);
    if (!key || !snap) return key;
    if (!overwrite && (this.domHistory.has(key) || (tKey && this.domHistory.has(tKey)))) return key;
    this.domHistory.set(key, snap);
    if (tKey && tKey !== key) {
      this.domHistory.set(tKey, snap);
    }
    while (this.domHistory.size > 1200) {
      const firstKey = this.domHistory.keys().next().value;
      this.domHistory.delete(firstKey);
    }
    return key;
  }

  setDom(dom) {
    this.dom = dom || null;
    if (dom && ((dom.bids?.length || 0) + (dom.asks?.length || 0) > 0)) {
      const bids = Array.isArray(dom.bids) ? dom.bids : [];
      const asks = Array.isArray(dom.asks) ? dom.asks : [];
      const snap = { bids, asks };
      const prevValid = this._lastValidDom;
      this._lastValidDom = snap;

      const frames = this.session?.frames;
      if (frames && frames.length) {
        const lastIdx = frames.length - 1;
        const lastFrame = frames[lastIdx];
        const barKey = this._recordDomForFrame(lastFrame, snap, true);

        // Backfill any fast 40-Range bars that opened & closed between DOM packets
        if (prevValid && this.domHistory.size > 1) {
          for (let j = lastIdx - 1; j >= Math.max(0, lastIdx - 25); j--) {
            if (this._getDomForFrame(frames[j])) break;
            this._recordDomForFrame(frames[j], prevValid, false);
          }
        }

        // Record high-resolution sub-bar time slices (~350ms cadence) keyed by stable barIndex
        if (barKey) {
          const now = Date.now();
          if (this.domLiveSlices.length && this.domLiveSlices[0].barKey !== barKey) {
            this.domLiveSlices = [];
          }
          if (now - this._lastDomSliceMs >= 350 || !this.domLiveSlices.length) {
            this._lastDomSliceMs = now;
            this.domLiveSlices.push({ t: now, barKey, bids, asks });
            if (this.domLiveSlices.length > 90) this.domLiveSlices.shift();
          } else {
            this.domLiveSlices[this.domLiveSlices.length - 1] = { t: now, barKey, bids, asks };
          }
        }
      }
    }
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
    if (L.oscTotalH > 0 && Math.abs(my - L.oscTop) <= 5) return 'osc';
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

    c.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (!this._layout || !this.session?.frames?.length) return;
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const { plotLeft, plotRight, plotTop, plotBottom, plotH } = this._layout;
      const inMainPlot = mx >= plotLeft && mx <= plotRight && my >= plotTop && my <= plotBottom;
      const ySpan = Math.max(0.5, this.yMax - this.yMin);
      const rawPrice = this.yMax - ((my - plotTop) / Math.max(1, plotH)) * ySpan;
      const price = Math.round(rawPrice * 4) / 4; // Snap to NQ 0.25 tick
      const frames = this.session.frames;
      const idx = Math.max(0, Math.min(frames.length - 1, Math.round(this.rightEdgeIndex - (plotRight - mx) / Math.max(1, this.barWidth))));
      this.cb.onContextMenu?.({
        clientX: e.clientX,
        clientY: e.clientY,
        mx, my,
        price,
        localIdx: idx,
        frame: frames[idx],
        inMainPlot
      });
    });

    c.addEventListener('mousedown', e => {
      if (e.button === 2) return; // Handled by contextmenu
      if (!this._layout) return;
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (this.replayCutMode && this.session?.frames?.length) {
        const { plotLeft, plotRight, plotTop, plotBottom } = this._layout;
        if (mx >= plotLeft && mx <= plotRight && my >= plotTop && my <= plotBottom) {
          const frames = this.session.frames;
          const idx = Math.max(0, Math.min(frames.length - 1, Math.round(this.rightEdgeIndex - (plotRight - mx) / Math.max(1, this.barWidth))));
          this.replayCutMode = false;
          c.style.cursor = 'crosshair';
          this.setReplayIndex(idx, true);
          this.cb.onReplayCut?.(idx, frames[idx]);
          return;
        }
      }
      if (this.avwapAnchorTargetUid && this.session?.frames?.length) {
        const { plotLeft, plotRight, plotTop, plotBottom } = this._layout;
        if (mx >= plotLeft && mx <= plotRight && my >= plotTop && my <= plotBottom) {
          const frames = this.session.frames;
          const idx = Math.max(0, Math.min(this.replayIndex, Math.round(this.rightEdgeIndex - (plotRight - mx) / Math.max(1, this.barWidth))));
          const uid = this.avwapAnchorTargetUid;
          this.avwapAnchorTargetUid = null;
          c.style.cursor = 'crosshair';
          this.cb.onAvwapAnchorPick?.(uid, idx, frames[idx]);
          this.requestDraw();
          return;
        }
      }
      const hdrBtn = this._hitHdrBtn(mx, my);
      if (hdrBtn) {
        if (hdrBtn.action === 'settings') this.cb.onOpenIndicatorSettings?.(hdrBtn.target);
        else if (hdrBtn.action === 'remove') this.cb.onRemoveIndicator?.(hdrBtn.target);
        return;
      }
      const split = this._hitSplitter(my);
      if (split === 'osc') {
        this.dragMode = 'resizeOsc';
        this.dragStart = { y: my, h: this.oscPanelH, totalH: rect.height };
        c.style.cursor = 'ns-resize';
        return;
      }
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
      if (this.drawings?.handleMouseDown(mx, my, e)) {
        return;
      }
      const inOsc = this._layout.oscTotalH > 0 && my >= this._layout.oscTop && my <= this._layout.oscTop + this._layout.oscTotalH;
      const inCvd = this._layout.cvdH > 0 && my >= this._layout.cvdTop && my <= this._layout.cvdTop + this._layout.cvdH;
      const axisLeft = this._layout.priceAxisLeft ?? this._layout.plotRight;
      if (inOsc) {
        this.dragMode = 'oscPan';
        this.dragStart = { x: mx, y: my, rightEdge: this.rightEdgeIndex };
        c.style.cursor = 'grabbing';
      } else if (inCvd && mx >= axisLeft) {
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
        if (this.dragMode === 'resizeOsc') {
          const dy = my - this.dragStart.y;
          const maxH = Math.max(84, Math.round(this.dragStart.totalH * 0.42));
          this.oscPanelH = Math.max(64, Math.min(maxH, Math.round(this.dragStart.h - dy)));
          localStorage.setItem('ofb_oscPanelH', String(this.oscPanelH));
          this.requestDraw();
        } else if (this.dragMode === 'oscPan') {
          const dx = mx - this.dragStart.x;
          const nextRight = this.dragStart.rightEdge - dx / this.barWidth;
          this.rightEdgeIndex = Math.max(0, Math.min(this.replayIndex + this.maxRightMarginBars, nextRight));
          this._syncRightMargin();
          this.requestDraw();
        } else if (this.dragMode === 'resizeCvd') {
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

      const drMove = this.drawings?.handleMouseMove(mx, my, e);
      if (drMove?.handled) {
        this.hoverX = mx;
        this.hoverY = my;
        if (drMove.cursor) c.style.cursor = drMove.cursor;
        this._updateHoverBar();
        return;
      }

      if (mx >= 0 && mx <= rect.width && my >= 0 && my <= rect.height) {
        this.hoverX = mx;
        this.hoverY = my;
        const split = this._hitSplitter(my);
        this.hoverSplitter = split;
        if (this.replayCutMode) c.style.cursor = 'col-resize';
        else if (this.avwapAnchorTargetUid) c.style.cursor = 'cell';
        else if (this._hitHdrBtn(mx, my)) c.style.cursor = 'pointer';
        else if (split || (this._layout && mx >= (this._layout.priceAxisLeft ?? this._layout.plotRight))) c.style.cursor = 'ns-resize';
        else if (drMove?.cursor) c.style.cursor = drMove.cursor;
        else c.style.cursor = 'crosshair';
        this._updateHoverBar();
        this.requestDraw();
      }
    });

    window.addEventListener('mouseup', e => {
      if (this.drawings) {
        const rect = c.getBoundingClientRect();
        this.drawings.handleMouseUp(e.clientX - rect.left, e.clientY - rect.top);
      }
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

      // Trackpad two-finger horizontal swipe or Shift+Wheel -> smooth horizontal pan
      const absX = Math.abs(e.deltaX || 0);
      const absY = Math.abs(e.deltaY || 0);
      const isHorizPan = !e.ctrlKey && mx < axisLeft && (e.shiftKey || (absX > 0 && absX > absY * 1.15));
      if (isHorizPan) {
        const deltaPx = absX >= absY ? (e.deltaX || 0) : (e.deltaY || 0);
        const shiftBars = deltaPx / Math.max(4, this.barWidth);
        const nextRight = this.rightEdgeIndex + shiftBars;
        this.rightEdgeIndex = Math.max(0, Math.min(this.replayIndex + this.maxRightMarginBars, nextRight));
        this._syncRightMargin();
        this.requestDraw();
        return;
      }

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
        if (this.drawings?.handleDoubleClick(mx, my)) {
          return;
        }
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
      if (this.drawings?.consumeSuppressClick()) return;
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
    if (this.theme.bgGradTop && this.theme.bgGradBot) {
      const bgGrad = ctx.createLinearGradient(0, 0, W, H);
      bgGrad.addColorStop(0, this.theme.bgGradTop);
      bgGrad.addColorStop(0.55, this.theme.bg || this.theme.bgGradBot);
      bgGrad.addColorStop(1, this.theme.bgGradBot);
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      if (this.theme.bgGlow1) {
        const g1 = ctx.createRadialGradient(W * 0.14, H * 0.12, 0, W * 0.14, H * 0.12, Math.max(W, H) * 0.52);
        g1.addColorStop(0, this.theme.bgGlow1);
        g1.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, W, H);
      }
      if (this.theme.bgGlow2) {
        const g2 = ctx.createRadialGradient(W * 0.88, H * 0.16, 0, W * 0.88, H * 0.16, Math.max(W, H) * 0.48);
        g2.addColorStop(0, this.theme.bgGlow2);
        g2.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, W, H);
      }
    } else {
      ctx.fillStyle = this.theme.bg || '#131722';
      ctx.fillRect(0, 0, W, H);
    }

    const frames = this.session?.frames;
    if (!frames || !frames.length) {
      ctx.fillStyle = this.theme.axisText || '#787b86';
      ctx.font = `500 13px ${this.theme.fontSans}`;
      ctx.textAlign = 'center';
      ctx.fillText('Select or import a session to begin.', W / 2, H / 2);
      return;
    }

    const priceAxisW = 76;
    const hasDom = Boolean(this.layers.dom && this.dom && ((this.dom.bids?.length || 0) + (this.dom.asks?.length || 0) > 0));
    const domW = hasDom ? Math.max(44, Math.min(220, Number(this.visualOpts.domMaxWidthPx) || 76)) : 0;
    const timeAxisH = 22;
    const activeIdxPre = Math.min(this.replayIndex, Math.max(0, Math.floor(this.rightEdgeIndex)));
    const indState = this._getIndicatorsData(activeIdxPre);
    const oscCount = indState?.subpanes?.length || 0;
    const oscTotalH = oscCount > 0 ? Math.min(Math.round(H * 0.42), Math.max(64 * Math.min(oscCount, 2), this.oscPanelH || 110)) : 0;
    const cvdH = this.layers.cvdPanel ? Math.max(70, Math.min(Math.round(H * 0.48), this.cvdPanelH || 150)) : 0;
    const stripH = this.layers.strip ? Math.max(44, Math.min(150, this.stripPanelH || 68)) : 0;
    const footerH = (this.layers.deltaFooter !== false && this.barWidth >= 34) ? 28 : 0; // Delta/Vol footer row under footprint bars
    const plotLeft = 6;
    const plotRight = W - priceAxisW - domW;
    const priceAxisLeft = W - priceAxisW;
    const plotW = Math.max(80, plotRight - plotLeft);
    const plotTop = 10;
    const plotBottom = Math.max(96, H - timeAxisH - oscTotalH - cvdH - stripH - footerH);
    const plotH = plotBottom - plotTop;
    const stripTop = plotBottom + footerH;
    const cvdTop = stripTop + stripH;
    const oscTop = cvdTop + cvdH;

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
      const pad = Math.max(2, (hi - lo) * 0.12);
      this.yMin = lo - pad;
      this.yMax = hi + pad;
    }

    const yMin = this.yMin, yMax = this.yMax;
    const ySpan = Math.max(0.5, yMax - yMin);
    const xOf = i => plotRight - (this.rightEdgeIndex - i + 0.5) * this.barWidth;
    const yOf = p => plotTop + ((yMax - p) / ySpan) * plotH;
    const pOf = y => yMax - ((y - plotTop) / plotH) * ySpan;
    const inRange = p => p >= yMin && p <= yMax;

    this._layout = { W, H, plotLeft, plotRight, priceAxisLeft, domW, plotW, plotTop, plotBottom, plotH, timeAxisH, stripH, stripTop, footerH, cvdH, cvdTop, oscTotalH, oscTop, oscCount, firstIdx, lastIdx, hdrBtns: [] };
    this._oscAxisRanges = [];
    const cvdState = (this.layers.cvdPanel || this.layers.cvdPriceDots) ? this._computeCvdDivergence(frames) : null;

    // 1. Background Grid & Right Price Axis
    this._drawGridAndAxes(ctx, W, H, plotLeft, plotRight, priceAxisLeft, plotTop, plotBottom, timeAxisH, yMin, yMax, yOf, xOf, firstIdx, lastIdx, frames);

    const activeFrame = frames[activeIdx];
    const pxPerTickMain = Math.abs(yOf(0) - yOf(0.25));

    // 1b. Live Level 2 DOM Liquidity Heatmap (Bookmap-style Historical Trail + Live Resting Projection)
    if (hasDom && this.layers.liveDepthShading && activeFrame) {
      this._drawLiveL2Heatmap(
        ctx, frames, firstIdx, lastIdx, activeIdx,
        xOf, yOf, inRange, plotLeft, plotRight, priceAxisLeft, plotTop, plotBottom, pxPerTickMain
      );
    }

    // Clip to main price plot area
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop, plotW, plotH);
    ctx.clip();

    const hideHeavy = Boolean(this.visualOpts.hideGraphicsDuringPlayback && this.isPlaying);
    const fpMode = (this.chartStyle === 'delta' || this.chartStyle === 'volume' || this.chartStyle === 'clusters' || this.chartStyle === 'footprint')
      ? this.chartStyle
      : (this.chartStyle === 'auto' && this.barWidth >= 38 ? 'footprint' : null);
    const showFootprint = Boolean(this.layers.footprint && fpMode);

    // 2. Session Phase Vertical Dividers & Multi-Color Speed of Tape Drive Plumes
    for (let i = firstIdx; i <= lastIdx; i++) {
      const f = frames[i];
      const cx = xOf(i);
      if (this.layers.tapeGlow && f.tapeFast && !hideHeavy) {
        const y1 = yOf(Math.min(f.bar[2], yMax));
        const y2 = yOf(Math.max(f.bar[3], yMin));
        const spanH = Math.max(8, y2 - y1);
        const centerX = Math.min(plotRight - 2, cx + this.barWidth * 0.42);
        const centerY = (y1 + y2) * 0.5;
        const radiusX = Math.min(9.5, Math.max(2.5, this.barWidth * 0.22));
        const radiusY = Math.max(5, spanH * 0.62 + 4);
        const extra = Math.max(0, (f.tapeRatio || 1.8) / 1.8 - 1);
        const strength = 0.42 + (0.58 * extra) / (1 + extra);
        const drive = this._classifyTapeDrive(f);

        if (this.visualOpts.performanceMode) {
          ctx.fillStyle = `rgba(${drive.rgb}, ${(strength * 0.24).toFixed(2)})`;
          ctx.fillRect(centerX - radiusX * 0.7, y1 - 2, radiusX * 1.4, spanH + 4);
          ctx.fillStyle = `rgba(${drive.coreRgb}, ${(strength * 0.75).toFixed(2)})`;
          ctx.fillRect(centerX - 0.75, y1, 1.5, spanH);
        } else {
          ctx.save();
          // Soft color-coded radial energy aura
          ctx.globalAlpha = strength * 0.88;
          ctx.translate(centerX, centerY);
          ctx.scale(radiusX, radiusY);
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
          g.addColorStop(0, `rgba(${drive.coreRgb}, 0.92)`);
          g.addColorStop(0.28, `rgba(${drive.rgb}, 0.58)`);
          g.addColorStop(0.64, `rgba(${drive.rgb}, 0.16)`);
          g.addColorStop(1, `rgba(${drive.rgb}, 0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, 1, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          // Crisp vertical velocity filament hugging candle edge (fades at top/bottom)
          ctx.save();
          const fg = ctx.createLinearGradient(0, y1 - 2, 0, y2 + 2);
          fg.addColorStop(0, `rgba(${drive.rgb}, 0)`);
          fg.addColorStop(0.22, `rgba(${drive.coreRgb}, ${(0.45 + strength * 0.42).toFixed(2)})`);
          fg.addColorStop(0.5, `rgba(${drive.coreRgb}, ${(0.62 + strength * 0.36).toFixed(2)})`);
          fg.addColorStop(0.78, `rgba(${drive.coreRgb}, ${(0.45 + strength * 0.42).toFixed(2)})`);
          fg.addColorStop(1, `rgba(${drive.rgb}, 0)`);
          ctx.strokeStyle = fg;
          ctx.lineWidth = Math.min(2.2, Math.max(1.2, 1.1 + strength * 0.85));
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(centerX, y1 - 1);
          ctx.lineTo(centerX, y2 + 1);
          ctx.stroke();
          ctx.restore();
        }
      }
      if (this.layers.phaseMarkers && f.phaseStart) {
        ctx.strokeStyle = 'rgba(130, 165, 205, 0.25)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(cx, plotTop); ctx.lineTo(cx, plotBottom); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#8aa4c0';
        ctx.font = '10px Segoe UI, sans-serif';
        ctx.fillText(f.phaseStart, cx + 3, plotTop + 12);
      }
    }

    // (Live L2 Depth Heatmap is rendered seamlessly in Step 1b from plotLeft to priceAxisLeft)

    // 3. ATAS HVN Bands (stop at touchBar when filled, stay historically visible)
    const activeGlobalBar = activeFrame?.barIndex ?? 0;
    const firstGlobalBar = frames[0]?.barIndex ?? 0;
    if (!hideHeavy && this.layers.hvnBands && this.session.hvn?.nodes) {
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
    if (!hideHeavy && this.layers.hvnHistograms && hvnHists.length) {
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

    // 4. Concurrent Multi-Timeframe Volume & Delta Profiles (Dual-Zone: Inline Period-Anchored + Right-Rail Composite Dock)
    const wantMtfProfiles = this.mtfProfileOpts.enabled && (this.layers.profiles || this.layers.volumeProfile || this.layers.deltaProfile);
    if (wantMtfProfiles) {
      this._drawMultiTfProfiles(ctx, frames, firstIdx, lastIdx, activeIdx, plotLeft, plotRight, plotTop, plotBottom, plotW, xOf, yOf, inRange, pxPerTickMain);
    }

    // 5. Engine Zone Bands (behind candles when RenderBehindCandles is true)
    const anyZoneLayer = this.layers.stackZones || this.layers.effortZones || this.layers.absorptionZones || this.layers.retest50Zones;
    if (!hideHeavy && this.visualOpts.renderBehindCandles && anyZoneLayer && this.session.zones) {
      this._drawZones(ctx, this.session.zones, firstIdx, lastIdx, activeIdx, firstGlobalBar, activeGlobalBar, plotLeft, plotRight, xOf, yOf, inRange);
    }

    // 6. Legacy Session Virgin POCs (drawn when MTF vPOCs are disabled or absent)
    if (this.layers.virginPocs && (!this.mtfProfileOpts.enabled || !this.mtfProfileOpts.showVpoc)) {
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
        ctx.font = `10px ${this.theme.fontMono}`;
        ctx.textAlign = 'left';
        ctx.fillText('POC ' + Number(p.price).toFixed(2), x0 + 3, yOf(p.price) - 6);
        if (p.isVirgin && !p.isFilled) {
          this._drawPill(ctx, Math.min(plotRight - 22, x1), yOf(p.price), 'vPOC', '#ffc32d', 'rgba(14, 19, 29, 0.90)');
        }
      }
    }

    // Developing POC, VAH, VAL, VWAP curves + right-side labels
    if (this.layers.devPoc || this.layers.devValueArea || this.layers.sessionVwap) {
      const levelDefs = [
        [0, '#ffd166', 'POC', 1.1, [2, 2], 0.65, this.layers.devPoc],
        [1, '#8ecae6', 'VAH', 1.0, [3, 3], 0.45, this.layers.devValueArea],
        [2, '#8ecae6', 'VAL', 1.0, [3, 3], 0.45, this.layers.devValueArea],
        [3, '#4ed273', 'VWAP', 1.4, [], 0.9, this.layers.sessionVwap]
      ];
      for (const [li, col, lbl, lw, dash, alpha, on] of levelDefs) {
        if (!on) continue;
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
    if (this.layers.ema) {
      this._drawCurve(ctx, frames, firstIdx, lastIdx, xOf, yOf, f => f.effortEma, '#4ed273', 1.4, []);
    }
    if (this.layers.effortCvdDots) {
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

    // 8. Stop Profile Histogram (left edge, with peak S+/S- labels like NT8)
    if (!hideHeavy && this.layers.stopProfile) {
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

    // 8b. Custom Indicators Under-Candle Overlays (FVG, OB, Session Ranges, VWAP Bands, AVWAP, MA Ribbon, SuperTrend)
    if (!hideHeavy && indState && indState.overlays.length) {
      this._drawIndicatorOverlaysUnder(ctx, indState, frames, firstIdx, lastIdx, activeIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange);
    }

    // 9. Candles OR Volumetric Footprint Clusters (+ Volume Heatmap in all zoom levels)
    const pxPerTick = Math.abs(yOf(0) - yOf(0.25));
    const fpHeatScale = this.layers.fpHeatmap
      ? this._computeVisibleFpScale(frames, firstIdx, lastIdx)
      : null;
    for (let i = firstIdx; i <= lastIdx; i++) {
      const f = frames[i];
      const cx = xOf(i);
      if (showFootprint) {
        this._drawFootprintBar(ctx, f, cx, yOf, pxPerTick, fpMode, fpHeatScale);
      } else {
        // Avoid painting executed candle volume streaks on top of the live L2 Bookmap heatmap
        if (fpHeatScale && !(hasDom && this.layers.liveDepthShading)) {
          this._drawCandleVolumeHeatmap(ctx, f, cx, yOf, pxPerTick, fpHeatScale);
        }
        this._drawCandleBar(ctx, f, cx, yOf);
      }
    }

    // 9b. Engine Zone Bands in front of candles when RenderBehindCandles is false
    if (!hideHeavy && !this.visualOpts.renderBehindCandles && anyZoneLayer && this.session.zones) {
      this._drawZones(ctx, this.session.zones, firstIdx, lastIdx, activeIdx, firstGlobalBar, activeGlobalBar, plotLeft, plotRight, xOf, yOf, inRange);
    }

    // 10. Adaptive Vertical Signal Stacker (Zero-Overlap Futuristic Micro-Badges, Vector Glyphs & HUD Nodes)
    const signalStacker = this._createSignalStacker(frames, firstIdx, lastIdx, xOf, yOf, plotTop, plotBottom);

    if (!hideHeavy) {
      const volTxt = n => n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(n);
      const bullCol = this.theme.bull || '#10b981';
      const bearCol = this.theme.bear || '#f43f5e';
      const perf = Boolean(this.visualOpts.performanceMode);

      // 10a. On-Wick Heavy Absorption HUD Nodes FIRST so above/below signals reserve space around them
      if (this.layers.heavyAbsorption) {
        for (let i = firstIdx; i <= lastIdx; i++) {
          const f = frames[i];
          if (!f.heavy) continue;
          const xx = xOf(i);
          for (const [v, p, col, isAsk] of [
            [f.heavy.ask, f.heavy.askTick, '#ff5c38', true],
            [f.heavy.bid, f.heavy.bidTick, '#00f2a6', false]
          ]) {
            if (!(v > 0) || !inRange(p)) continue;
            const radius = Math.max(6.5, Math.min(13, 6.2 + Math.sqrt(v) * 0.28));
            const yy = yOf(p);
            signalStacker.reserveBubble(i, yy, radius);

            ctx.save();
            // Sleek obsidian-glass node with thin neon energy ring
            const bgGrad = ctx.createRadialGradient(xx - radius * 0.25, yy - radius * 0.25, 0.5, xx, yy, radius);
            bgGrad.addColorStop(0, 'rgba(24, 34, 54, 0.94)');
            bgGrad.addColorStop(1, 'rgba(8, 12, 22, 0.92)');
            ctx.fillStyle = bgGrad;
            if (!perf) {
              ctx.shadowColor = col;
              ctx.shadowBlur = 7;
            }
            ctx.beginPath();
            ctx.arc(xx, yy, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.shadowBlur = 0;

            ctx.strokeStyle = col;
            ctx.lineWidth = 1.35;
            ctx.stroke();

            // Subtle inner specular rim
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
            ctx.lineWidth = 0.6;
            ctx.beginPath();
            ctx.arc(xx, yy, Math.max(2, radius - 1.5), 0, Math.PI * 2);
            ctx.stroke();

            ctx.fillStyle = '#f8fafc';
            ctx.font = `700 ${radius >= 10 ? 8.5 : 7.8}px ${this.theme.fontMono}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(volTxt(v), xx, yy + 0.5);
            ctx.restore();
          }
        }
      }

      // 10b. Collect & vertically stack all per-bar signals in clean hierarchy (Tier 1 glyphs -> Tier 2 chips -> Tier 3 callouts)
      for (let i = firstIdx; i <= lastIdx; i++) {
        const f = frames[i];
        const xx = xOf(i);
        const ms = f.markers || [];
        const hasKind = k => ms.some(m => m[0] === k);

        // --- TIER 1: Compact Vector Glyphs (closest to candle wick) ---
        if (this.layers.analyticalArrows && f.analytical) {
          const bull = f.analytical > 0;
          const side = bull ? 'below' : 'above';
          const slot = signalStacker.place(i, side, 10, 9);
          this._drawVectorArrow(ctx, xx, slot.cy, bull, bull ? bullCol : bearCol, !perf);
        }

        if (ms.length) {
          for (const [kind, dir, p] of ms) {
            if (!inRange(p)) continue;
            const bull = dir > 0;
            const side = bull ? 'below' : 'above';
            if (kind === 'Sweep' && this.layers.sweeps) {
              const slot = signalStacker.place(i, side, 12, 12);
              this._drawVectorSweep(ctx, xx, slot.cy, bull ? '#22d3ee' : '#fb923c', !perf);
            } else if (kind === 'AggressiveSweep' && this.layers.aggSweeps) {
              const slot = signalStacker.place(i, side, 12, 11);
              this._drawVectorAggSweep(ctx, xx, slot.cy, bull, bull ? '#38bdf8' : '#f97316', !perf);
            } else if (kind === 'EarlyAbsorption' && this.layers.earlyAbsorption) {
              const slot = signalStacker.place(i, side, 12, 12);
              this._drawVectorDiamond(ctx, xx, slot.cy, bull ? bullCol : bearCol, !perf);
            }
          }
        }

        if (f.earlyAbsSignal && this.layers.earlyAbsorption && !hasKind('EarlyAbsorption')) {
          const bull = f.earlyAbsSignal > 0;
          const slot = signalStacker.place(i, bull ? 'below' : 'above', 12, 12);
          this._drawVectorDiamond(ctx, xx, slot.cy, bull ? bullCol : bearCol, !perf);
        }

        // --- TIER 2: Futuristic Compact Micro-Badges (BOS/CHoCH, RXN, STOP, 50%, ICE, WALL, EFFORT) ---
        const placeChip = (side, text, fg, bg, opts = {}) => {
          const dim = this._measurePill(ctx, text, opts);
          const slot = signalStacker.place(i, side, dim.w, dim.h);
          if (slot.dist > 20) {
            this._drawMicroLeader(ctx, xx, slot.anchorY, slot.cy, slot.side, fg, 0.36);
          }
          this._drawPill(ctx, xx, slot.cy, text, fg, bg, opts);
        };

        // Fallback BOS / CHoCH micro-chip when no explicit marker exists
        if (this.layers.bosChoch && f.event && !hasKind('Bos') && !hasKind('Choch')) {
          const bull = f.event > 0;
          const lbl = Math.abs(f.event) === 2 ? 'CHoCH' : 'BOS';
          placeChip('above', lbl, bull ? bullCol : bearCol, null, { compact: true });
        }

        if (ms.length) {
          for (const [kind, dir, p, tag, isStar] of ms) {
            if (!inRange(p)) continue;
            const bull = dir > 0;
            const fg = this.markerColors[kind] || '#e2ecf7';
            if (kind === 'Choch' || kind === 'Bos') {
              if (!this.layers.bosChoch) continue;
              const raw = tag ? String(tag).replace(/\s*[▲▼]/g, '').trim() : (kind === 'Choch' ? 'CHoCH' : 'BOS');
              placeChip(bull ? 'above' : 'below', `${raw}${bull ? ' ▲' : ' ▼'}`, bull ? bullCol : bearCol, null, { compact: true });
            } else if (kind === 'ZoneReaction') {
              if (!this.layers.zoneReactions) continue;
              const txt = tag ? String(tag).trim() : `${isStar ? '★ ' : ''}RXN ${bull ? '▲' : '▼'}`;
              placeChip(bull ? 'below' : 'above', txt, isStar ? '#facc15' : (bull ? bullCol : bearCol), null, { compact: true, star: Boolean(isStar) });
            } else if (kind === 'StopRun') {
              if (!this.layers.stopRuns) continue;
              placeChip(bull ? 'above' : 'below', tag || `STOP ${bull ? '▲' : '▼'}`, '#fbbf24', null, { compact: true });
            } else if (kind === 'Retest50Entry') {
              if (!this.layers.retest50Signals) continue;
              placeChip(bull ? 'below' : 'above', tag ? String(tag).replace('50% IN', '50%') : `50% ${bull ? '▲' : '▼'}`, '#38bdf8', null, { compact: true });
            } else if (kind === 'Iceberg') {
              if (!this.layers.icebergs) continue;
              placeChip(bull ? 'below' : 'above', tag || 'ICE', '#c084fc', null, { compact: true });
            } else if (kind === 'HeatmapWallAbsorb') {
              if (!this.layers.heatmapWalls) continue;
              placeChip(bull ? 'below' : 'above', tag ? String(tag).replace('▣ ', '') : 'WALL ABS', '#c084fc', null, { compact: true });
            } else if (kind === 'HeatmapWallPull') {
              if (!this.layers.heatmapWalls) continue;
              placeChip(bull ? 'below' : 'above', tag ? String(tag).replace('▢ ', '') : 'WALL PULL', '#818cf8', null, { compact: true });
            } else if (kind !== 'Sweep' && kind !== 'AggressiveSweep' && kind !== 'EarlyAbsorption' && this.layers.markers) {
              const txt = (this.markerShapes[kind] || '•') + (tag ? ' ' + tag : '');
              placeChip('above', txt, fg, null, { compact: true });
            }
          }
        }

        // Series fallback signals (when no duplicate marker object was emitted)
        if (f.stopRunSignal && this.layers.stopRuns && !hasKind('StopRun')) {
          const bull = f.stopRunSignal > 0;
          placeChip(bull ? 'above' : 'below', `STOP ${bull ? '▲' : '▼'}`, '#fbbf24', null, { compact: true });
        }
        if (f.retest50Signal && this.layers.retest50Signals && !hasKind('Retest50Entry')) {
          const bull = f.retest50Signal > 0;
          placeChip(bull ? 'below' : 'above', `50% ${bull ? '▲' : '▼'}`, '#38bdf8', null, { compact: true });
        }
        if (f.reaction && this.layers.zoneReactions && !hasKind('ZoneReaction')) {
          const bull = f.reaction > 0;
          placeChip(bull ? 'below' : 'above', `RXN ${bull ? '▲' : '▼'}`, bull ? bullCol : bearCol, null, { compact: true });
        }

        // Deep Effort Signal chip (compact e.g. "A+ EXH")
        if (this.layers.effortSignals && f.effortLabel) {
          const bull = f.effortScore > 0;
          const p = bull ? f.bar[3] : f.bar[2];
          if (inRange(p)) {
            const cleanLbl = String(f.effortLabel).split('·')[0].trim().replace(/EXHAUST/i, 'EXH');
            placeChip(bull ? 'below' : 'above', `${bull ? '▲ ' : '▼ '}${cleanLbl}`, bull ? '#34d399' : '#e879f9', null, { compact: true });
          }
        }
      }

      // 10e. Zone Milestones (touch ring + hold dot) for stack & absorption zones
      if (this.layers.zoneMilestones) {
        const milestoneZones = [
          ...(this.session.zones?.stack || []),
          ...(this.session.zones?.absorption || [])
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
      }

      // 10f. Draw.Text / Draw.Dot / Draw.Triangle events from smartDeepEffortsNQ
      if (this.layers.deepEffortEvents) {
        for (let i = firstIdx; i <= lastIdx; i++) {
          const list = this.eventsByLocal.get(i);
          if (!list) continue;
          for (const [, kind, p, text, color] of list) {
            if (!(p > 0) || !inRange(p)) continue;
            const xx = xOf(i), yy = yOf(p);
            const col = color || '#e2ecf7';
            ctx.save();
            ctx.fillStyle = col;
            if (kind === 'Dot') {
              ctx.beginPath(); ctx.arc(xx, yy, 2.4, 0, Math.PI * 2); ctx.fill();
            } else if (kind === 'TriangleUp') {
              const slot = signalStacker.place(i, 'below', 9, 8);
              this._drawVectorArrow(ctx, xx, slot.cy, true, col, false);
            } else if (kind === 'TriangleDown') {
              const slot = signalStacker.place(i, 'above', 9, 8);
              this._drawVectorArrow(ctx, xx, slot.cy, false, col, false);
            } else if (kind === 'Text' && text) {
              ctx.font = `600 8.5px ${this.theme.fontSans}`;
              ctx.textAlign = 'left';
              ctx.fillText(String(text), xx + 3, yy);
            }
            ctx.restore();
          }
        }
      }
    }

    // 11. Tier 3 Flagship Agreement ★ & Deferred Callouts (vertically stacked cleanly outside Tier 1/2)
    if (this.layers.agreementStars || this.layers.deferredSignals || this.layers.tradeBrackets) {
      for (let i = firstIdx; i <= lastIdx; i++) {
        const f = frames[i];
        const cx = xOf(i);
        const agr = f.agreement || (f.proposed?.votes >= 5 ? f.proposed : null);
        if (this.layers.agreementStars && agr) {
          const isBull = (agr.side ?? 1) > 0;
          const side = isBull ? 'below' : 'above';
          const lbl = this.barWidth >= 18
            ? `★ ${agr.votes} ${isBull ? 'LONG' : 'SHORT'}`
            : `★ ${agr.votes}${isBull ? 'L' : 'S'}`;
          const opts = { tall: true, star: true };
          const dim = this._measurePill(ctx, lbl, opts);
          const slot = signalStacker.place(i, side, dim.w, dim.h, { extraGap: 4 });
          this._drawMicroLeader(ctx, cx, slot.anchorY, slot.cy, slot.side, '#facc15', 0.65);
          this._drawPill(
            ctx, cx, slot.cy, lbl,
            '#facc15',
            isBull ? 'rgba(10, 32, 24, 0.94)' : 'rgba(38, 12, 20, 0.94)',
            opts
          );
        }
        if (this.layers.deferredSignals && f.deferred) {
          const isBull = (f.deferred.side ?? 1) > 0;
          const side = isBull ? 'below' : 'above';
          const lbl = `DEF ${isBull ? '▲' : '▼'}`;
          const dim = this._measurePill(ctx, lbl, { compact: true });
          const slot = signalStacker.place(i, side, dim.w, dim.h);
          if (slot.dist > 20) {
            this._drawMicroLeader(ctx, cx, slot.anchorY, slot.cy, slot.side, '#fcd34d', 0.42);
          }
          this._drawPill(ctx, cx, slot.cy, lbl, '#fcd34d', null, { compact: true });
        }
      }

      // Draw active proposed bracket on the current replay bar
      if (this.layers.tradeBrackets && activeFrame?.proposed) {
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

    // 11a. Trade Brackets (automatic session brackets respect tradeBrackets; selectedFill from Lab/Ledger ALWAYS renders)
    if (activeFrame && (this.layers.tradeBrackets || this.selectedFill)) {
      const curTime = activeFrame.bar[0];
      const minVisTime = frames[firstIdx].bar[0];
      const visibleFills = [];
      if (this.layers.tradeBrackets) {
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
    if (this.layers.cvdPriceDots && cvdState?.priceDots?.length) {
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

    // 11c. Custom Chart Signals (shares vertical stacker so custom & built-in signals never overlap)
    if (this.layers.customSignals && this.customSignalDefs.length) {
      this._drawCustomSignals(ctx, frames, firstIdx, lastIdx, activeIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange, signalStacker);
    }

    // 11c2. AI Research Highlighted Bars & Signals
    if (this.researchHighlights && this.researchHighlights.length) {
      this._drawResearchHighlights(ctx, frames, firstIdx, lastIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange);
    }

    // 11c3. Custom Indicators Foreground Signals (Big Prints, Zero-Print Edge, Liq Sweeps, Squeeze Dots/Fire, SuperTrend Flips, AVWAP Anchor)
    if (!hideHeavy && indState && indState.overlays.length) {
      this._drawIndicatorOverlaysOver(ctx, indState, frames, firstIdx, lastIdx, activeIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange, signalStacker);
    }

    // 11d. User Chart Drawings (TradingView / NT8 Interactive Drawing Suite)
    if (this.layers.drawings && this.drawings) {
      this.drawings.render(ctx, this._layout, { xOf, yOf, pOf, inRange, yMin, yMax, ySpan });
    }

    // 11e. Horizontal Price Alerts
    if (this.priceAlerts.length) {
      this._drawPriceAlerts(ctx, plotLeft, plotRight, yOf, inRange);
    }

    // 11f. Click-on-Chart Bar Replay Scissor Cut Guide
    if (this.replayCutMode && this.hoverX != null && this.hoverX >= plotLeft && this.hoverX <= plotRight) {
      const cutIdx = Math.max(0, Math.min(frames.length - 1, Math.round(this.rightEdgeIndex - (plotRight - this.hoverX) / Math.max(1, this.barWidth))));
      const cutX = xOf(cutIdx);
      ctx.save();
      ctx.fillStyle = 'rgba(10, 14, 22, 0.56)';
      ctx.fillRect(cutX, plotTop, Math.max(0, plotRight - cutX), plotH);
      ctx.strokeStyle = this.theme.accent || '#2962ff';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(cutX, plotTop);
      ctx.lineTo(cutX, plotBottom);
      ctx.stroke();
      ctx.setLineDash([]);
      const cutFrame = frames[cutIdx];
      const cutTxt = `Replay from ${cutFrame ? this.fmtTime(cutFrame.bar[0]) : '#' + cutIdx}`;
      ctx.font = `600 11px ${this.theme.fontMono}`;
      const bw = ctx.measureText(cutTxt).width + 16;
      const bx = Math.max(plotLeft + 6, Math.min(plotRight - bw - 6, cutX - bw / 2));
      const by = plotTop + 14;
      ctx.fillStyle = this.theme.accent || '#2962ff';
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 22, 4);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cutTxt, bx + bw / 2, by + 11);
      ctx.restore();
    }

    // 11g. Click-on-Chart Anchored VWAP Anchor Guide
    if (this.avwapAnchorTargetUid && this.hoverX != null && this.hoverX >= plotLeft && this.hoverX <= plotRight) {
      const pickIdx = Math.max(0, Math.min(this.replayIndex, Math.round(this.rightEdgeIndex - (plotRight - this.hoverX) / Math.max(1, this.barWidth))));
      const pickX = xOf(pickIdx);
      ctx.save();
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(pickX, plotTop);
      ctx.lineTo(pickX, plotBottom);
      ctx.stroke();
      ctx.setLineDash([]);
      const pickFrame = frames[pickIdx];
      const pickTxt = `Anchor AVWAP @ ${pickFrame ? this.fmtTime(pickFrame.bar[0]) : '#' + pickIdx}`;
      ctx.font = `600 11px ${this.theme.fontMono}`;
      const bw = ctx.measureText(pickTxt).width + 16;
      const bx = Math.max(plotLeft + 6, Math.min(plotRight - bw - 6, pickX - bw / 2));
      const by = plotTop + 14;
      ctx.fillStyle = '#7e22ce';
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 22, 4);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pickTxt, bx + bw / 2, by + 11);
      ctx.restore();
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

    // 13a2. Custom Indicator Oscillator Sub-Panes (RSI, MACD, ATR & Relative Volume)
    if (oscTotalH > 0 && indState?.subpanes?.length) {
      this._drawOscillatorSubpanes(ctx, frames, indState, firstIdx, lastIdx, activeIdx, xOf, plotLeft, plotRight, priceAxisLeft, priceAxisW, oscTop, oscTotalH);
    }

    // 13b. Live Level 2 DOM Ladder (between plotRight and priceAxisLeft)
    if (hasDom) {
      this._drawDomLadder(ctx, plotRight, priceAxisLeft, plotTop, plotBottom, yOf, inRange);
    }

    // 13c. Drawing Price Tags & Price Alert Tags on Right Y-Axis
    if (this.layers.drawings && this.drawings) {
      this.drawings.renderAxisTags(ctx, this._layout, { xOf, yOf, pOf, inRange, yMin, yMax, ySpan });
    }
    if (this.priceAlerts.length) {
      this._drawPriceAlertAxisTags(ctx, priceAxisLeft, priceAxisW, plotTop, plotBottom, yOf, inRange);
    }

    // 14. Last Price Tag on Right Axis (Rounded Pill Capsule)
    if (activeFrame) {
      const lastClose = activeFrame.bar[4];
      const ly = yOf(lastClose);
      if (ly >= plotTop && ly <= plotBottom) {
        const isUp = activeFrame.bar[4] >= activeFrame.bar[1];
        const pillBg = this.theme.axisPillBg || (isUp ? this.theme.bull : this.theme.bear);
        const pillFg = this.theme.axisPillText || '#ffffff';
        ctx.save();
        ctx.fillStyle = pillBg;
        ctx.beginPath();
        ctx.roundRect(priceAxisLeft + 3, ly - 10, priceAxisW - 6, 20, 9);
        ctx.fill();
        ctx.fillStyle = pillFg;
        ctx.font = `700 10.5px ${this.theme.fontMono}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lastClose.toFixed(2), priceAxisLeft + priceAxisW / 2, ly + 0.5);
        ctx.restore();
      }
    }

    // 15. Crosshair, Synchronized Price/CVD/Oscillator Axis Tags & Hover Candle Delta Tooltip
    const inMainPlot = this.hoverY != null && this.hoverY >= plotTop && this.hoverY < plotBottom;
    const inCvdPlot = cvdH > 0 && this.hoverY != null && this.hoverY >= cvdTop && this.hoverY <= cvdTop + cvdH;
    const inOscPlot = oscTotalH > 0 && this.hoverY != null && this.hoverY >= oscTop && this.hoverY <= oscTop + oscTotalH;
    if (this.hoverX != null && this.hoverY != null && this.hoverX < priceAxisLeft && (inMainPlot || inCvdPlot || inOscPlot)) {
      ctx.save();
      ctx.strokeStyle = this.theme.crosshair || 'rgba(149, 152, 161, 0.42)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotLeft, this.hoverY); ctx.lineTo(priceAxisLeft, this.hoverY);
      if (this.hoverX <= plotRight) {
        ctx.moveTo(this.hoverX, plotTop); ctx.lineTo(this.hoverX, H - timeAxisH);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Price, CVD, or Oscillator pill tag on right axis
      ctx.fillStyle = this.theme.tagBg || '#2a2e39';
      ctx.beginPath();
      ctx.roundRect(priceAxisLeft + 3, this.hoverY - 10, priceAxisW - 6, 20, 9);
      ctx.fill();
      ctx.fillStyle = this.theme.tagText || '#ffffff';
      ctx.font = `600 10.5px ${this.theme.fontMono}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (inOscPlot && this._oscAxisRanges?.length) {
        const hitPane = this._oscAxisRanges.find(r => this.hoverY >= r.top && this.hoverY <= r.bottom);
        if (hitPane) {
          const v = hitPane.maxVal - ((this.hoverY - hitPane.top) / Math.max(1, hitPane.bottom - hitPane.top)) * (hitPane.maxVal - hitPane.minVal);
          ctx.fillText(v.toFixed(hitPane.decimals ?? 1), priceAxisLeft + priceAxisW / 2, this.hoverY + 0.5);
        }
      } else if (inCvdPlot && this._cvdYRange) {
        const { minVal, maxVal, top: cTop, bottom: cBot } = this._cvdYRange;
        const cvdHoverVal = maxVal - ((this.hoverY - cTop) / Math.max(1, cBot - cTop)) * (maxVal - minVal);
        ctx.fillText(String(Math.round(cvdHoverVal)), priceAxisLeft + priceAxisW / 2, this.hoverY + 0.5);
      } else {
        const hp = pOf(this.hoverY);
        ctx.fillText(hp.toFixed(2), priceAxisLeft + priceAxisW / 2, this.hoverY + 0.5);
      }

      // Time tag on bottom axis + Floating Glassmorphic Candle Delta & CVD Tooltip
      if (this.hoverLocalIdx != null && frames[this.hoverLocalIdx]) {
        const hf = frames[this.hoverLocalIdx];
        const tStr = this.fmtTime(hf.bar[0]);
        const tw = 68;
        ctx.fillStyle = this.theme.tagBg || '#2d4057';
        ctx.beginPath();
        ctx.roundRect(this.hoverX - tw / 2, H - timeAxisH + 2, tw, timeAxisH - 4, 7);
        ctx.fill();
        ctx.fillStyle = this.theme.tagText || '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(tStr, this.hoverX, H - timeAxisH / 2);

        // Hover Candle Delta + CVD + Speed of Tape Drive & Active Signals readout
        const barDelta = Number(hf.bar[6] ?? hf.delta ?? 0);
        const barVol = Number(hf.bar[5] || 0);
        const hi = this.hoverLocalIdx;
        const hasCvdBar = cvdState && hi < cvdState.length;
        const cvdDiff = hasCvdBar ? Math.round(cvdState.c[hi] - cvdState.o[hi]) : barDelta;
        const line1 = `#${hf.barIndex ?? hi} · Δ ${barDelta >= 0 ? '+' : ''}${barDelta} · V ${barVol}`;
        const line2 = hasCvdBar
          ? `CVD O:${Math.round(cvdState.o[hi])} H:${Math.round(cvdState.h[hi])} L:${Math.round(cvdState.l[hi])} C:${Math.round(cvdState.c[hi])} (${cvdDiff >= 0 ? '+' : ''}${cvdDiff})`
          : `C:${Number(hf.bar[4]).toFixed(2)}`;

        const tapeDrive = hf.tapeFast ? this._classifyTapeDrive(hf) : null;
        const tapeLabel = tapeDrive ? `${tapeDrive.label} ${(Number(hf.tapeRatio) || 1.8).toFixed(1)}×` : '';
        const sigTags = [];
        if (hf.agreement) sigTags.push('★ AGR');
        if (hf.bos) sigTags.push(hf.bos.kind || 'BOS');
        if (hf.reaction) sigTags.push(hf.reaction.isStar ? '★ RXN' : 'RXN');
        if (hf.stopRun) sigTags.push('STOP');
        if (hf.retest50) sigTags.push('50%');
        if (hf.heavyAbs) sigTags.push('ABS');
        if (hf.effort) sigTags.push('EFF');
        const sigStr = sigTags.length ? sigTags.slice(0, 4).join(' · ') : '';
        const hasLine3 = Boolean(tapeLabel || sigStr);

        ctx.font = `600 10.5px ${this.theme.fontMono}`;
        const w1 = ctx.measureText(line1).width;
        ctx.font = `500 10px ${this.theme.fontMono}`;
        const w2 = ctx.measureText(line2).width;
        let w3 = 0;
        if (hasLine3) {
          ctx.font = `600 9.5px ${this.theme.fontMono}`;
          const tPart = tapeLabel ? (ctx.measureText(tapeLabel).width + 11) : 0;
          const sPart = sigStr ? ctx.measureText(sigStr).width : 0;
          const sepPart = (tapeLabel && sigStr) ? ctx.measureText(' · ').width : 0;
          w3 = tPart + sepPart + sPart;
        }
        const boxW = Math.min(Math.max(120, Math.max(w1, w2, w3) + 20), Math.max(140, plotRight - plotLeft - 8));
        const boxH = hasLine3 ? 54 : 38;
        let bx = (this.hoverX + 14 + boxW > plotRight - 4) ? (this.hoverX - boxW - 14) : (this.hoverX + 14);
        bx = Math.max(plotLeft + 4, Math.min(plotRight - boxW - 4, bx));
        const by = Math.max(plotTop + 6, Math.min(H - timeAxisH - boxH - 6, this.hoverY - boxH - 10));

        ctx.fillStyle = this.theme.tooltipBg || 'rgba(15, 21, 46, 0.92)';
        const tipRgb = barDelta >= 0 ? (this.theme.bullRgb || '16, 185, 129') : (this.theme.bearRgb || '244, 63, 94');
        ctx.strokeStyle = this.theme.tooltipBorder || `rgba(${tipRgb}, 0.50)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 10);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = `600 10.5px ${this.theme.fontMono}`;
        ctx.fillStyle = barDelta >= 0 ? this.theme.bull : this.theme.bear;
        ctx.fillText(line1, bx + 10, by + 6);
        ctx.fillStyle = '#d8e2f8';
        ctx.font = `500 10px ${this.theme.fontMono}`;
        ctx.fillText(line2, bx + 10, by + 21);

        if (hasLine3) {
          let tx = bx + 10;
          const ty = by + 36;
          ctx.font = `600 9.5px ${this.theme.fontMono}`;
          if (tapeDrive) {
            ctx.fillStyle = `rgb(${tapeDrive.rgb})`;
            ctx.beginPath();
            ctx.arc(tx + 3.5, ty + 5, 3, 0, Math.PI * 2);
            ctx.fill();
            tx += 10;
            ctx.fillStyle = `rgb(${tapeDrive.coreRgb || tapeDrive.rgb})`;
            ctx.fillText(tapeLabel, tx, ty);
            tx += ctx.measureText(tapeLabel).width;
            if (sigStr) {
              ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
              ctx.fillText(' · ', tx, ty);
              tx += ctx.measureText(' · ').width;
            }
          }
          if (sigStr) {
            ctx.fillStyle = '#f8fafc';
            ctx.fillText(sigStr, tx, ty);
          }
        }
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

    if (this.layers.effortZones) drawList(zones.effort, 'effort');
    if (this.layers.retest50Zones) drawList(zones.retest50, 'retest');
    if (this.layers.absorptionZones) drawList(zones.absorption, 'absorption');
    if (this.layers.stackZones) drawList(zones.stack, 'stack');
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

    const showImbStrip = domW >= 34 && (plotBottom - plotTop) > 48;
    const minBarY = showImbStrip ? (plotTop + 21) : (plotTop + 1);

    const visAsks = [];
    let totalVisAsk = 0;
    for (const [px, v] of rawAsks) {
      if (!(v > 0) || !inRange(px)) continue;
      if (refClose > 0 && Math.abs(px - refClose) > maxDistPx) continue;
      const yy = yOf(px);
      if (yy < minBarY || yy > plotBottom - 1) continue;
      visAsks.push([px, v, yy]);
      totalVisAsk += v;
    }
    const visBids = [];
    let totalVisBid = 0;
    for (const [px, v] of rawBids) {
      if (!(v > 0) || !inRange(px)) continue;
      if (refClose > 0 && Math.abs(px - refClose) > maxDistPx) continue;
      const yy = yOf(px);
      if (yy < minBarY || yy > plotBottom - 1) continue;
      visBids.push([px, v, yy]);
      totalVisBid += v;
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

    const bRgb = this.theme.bullRgb || '16, 185, 129';
    const sRgb = this.theme.bearRgb || '244, 63, 94';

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
          ? (isWall ? `rgba(${bRgb}, 0.88)` : (norm >= 0.35 ? `rgba(${bRgb}, 0.54)` : `rgba(${bRgb}, 0.26)`))
          : (isWall ? `rgba(${sRgb}, 0.88)` : (norm >= 0.35 ? `rgba(${sRgb}, 0.54)` : `rgba(${sRgb}, 0.26)`));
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

    ctx.font = `700 9.5px ${this.theme.fontMono || 'Cascadia Mono, Consolas, monospace'}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(4, 7, 16, 0.85)';
    ctx.shadowBlur = 4;

    const bullLbl = this.theme.bullTop || this.theme.bull || '#afffdc';
    const bearLbl = this.theme.bearTop || this.theme.bear || '#ffcdaf';
    if (pxPerTk >= 10) {
      for (const c of labelCands) {
        ctx.fillStyle = c.isBid ? (c.isWall ? '#ffffff' : bullLbl) : (c.isWall ? '#ffffff' : bearLbl);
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
          ? '#ffffff'
          : (c.isBid ? bullLbl : bearLbl);
        ctx.fillText(String(c.v), domRight - 3, c.yy);
      }
    }

    // Translucent Top Book Imbalance Gauge & Spread Strip
    const totalVis = totalVisBid + totalVisAsk;
    if (showImbStrip && totalVis > 0) {
      let bestBid = -Infinity;
      let bestAsk = Infinity;
      for (const [px, v] of rawBids) if (v > 0 && px > bestBid) bestBid = px;
      for (const [px, v] of rawAsks) if (v > 0 && px < bestAsk) bestAsk = px;
      const spreadTks = (Number.isFinite(bestBid) && Number.isFinite(bestAsk) && bestAsk >= bestBid)
        ? Math.max(0, Math.round((bestAsk - bestBid) / 0.25))
        : null;
      const bidPct = Math.round((totalVisBid / totalVis) * 100);
      const askPct = 100 - bidPct;
      const sx = domLeft + 2;
      const sy = plotTop + 2;
      const sw = Math.max(24, domW - 4);
      const sh = 16;

      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(7, 11, 22, 0.62)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.roundRect(sx, sy, sw, sh, 4);
      ctx.fill();
      ctx.stroke();

      // Proportional Bid / Ask liquidity split bar at bottom of strip
      const barX = sx + 3;
      const barY = sy + sh - 4;
      const barW = Math.max(4, sw - 6);
      const bidW = Math.round((barW * bidPct) / 100);
      ctx.fillStyle = `rgba(${bRgb}, 0.88)`;
      ctx.fillRect(barX, barY, bidW, 2.2);
      ctx.fillStyle = `rgba(${sRgb}, 0.88)`;
      ctx.fillRect(barX + bidW, barY, Math.max(0, barW - bidW), 2.2);

      // Compact percentage & spread readout
      ctx.font = `700 8.5px ${this.theme.fontMono || 'Cascadia Mono, Consolas, monospace'}`;
      ctx.textBaseline = 'middle';
      const txtY = sy + 6.5;
      ctx.textAlign = 'left';
      ctx.fillStyle = bullLbl;
      ctx.fillText(`${bidPct}%`, sx + 4, txtY);

      if (sw >= 66 && spreadTks != null && spreadTks <= 40) {
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
        ctx.fillText(`${spreadTks}t`, sx + sw * 0.5, txtY);
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = bearLbl;
      ctx.fillText(`${askPct}%`, sx + sw - 4, txtY);
    }
    ctx.restore();
  }

  _drawPriceAlerts(ctx, plotLeft, plotRight, yOf, inRange) {
    for (const al of this.priceAlerts) {
      if (!al || !Number.isFinite(al.price) || !inRange(al.price)) continue;
      const yy = Math.round(yOf(al.price)) + 0.5;
      const isTriggered = Boolean(al.triggeredAt);
      const col = isTriggered ? '#787b86' : (al.condition === 'up' ? this.theme.bull : al.condition === 'down' ? this.theme.bear : '#f59e0b');
      ctx.save();
      ctx.strokeStyle = col;
      ctx.lineWidth = isTriggered ? 1 : 1.25;
      ctx.setLineDash(isTriggered ? [2, 4] : [6, 4]);
      ctx.beginPath();
      ctx.moveTo(plotLeft, yy);
      ctx.lineTo(plotRight, yy);
      ctx.stroke();
      ctx.setLineDash([]);

      const dirTag = al.condition === 'up' ? '▲' : al.condition === 'down' ? '▼' : '◆';
      const lbl = `${dirTag} ${al.label ? al.label + ' · ' : 'ALERT '}${al.price.toFixed(2)}${isTriggered ? ' (HIT)' : ''}`;
      ctx.font = `600 10px ${this.theme.fontMono}`;
      const tw = ctx.measureText(lbl).width + 12;
      const bx = plotRight - tw - 6;
      const by = yy - 16;
      ctx.fillStyle = this.theme.tooltipBg || 'rgba(24, 28, 39, 0.96)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, 15, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, bx + 6, by + 7.5);
      ctx.restore();
    }
  }

  _drawPriceAlertAxisTags(ctx, priceAxisLeft, priceAxisW, plotTop, plotBottom, yOf, inRange) {
    for (const al of this.priceAlerts) {
      if (!al || !al.active || al.triggeredAt || !Number.isFinite(al.price) || !inRange(al.price)) continue;
      const yy = yOf(al.price);
      if (yy < plotTop || yy > plotBottom) continue;
      const col = al.condition === 'up' ? this.theme.bull : al.condition === 'down' ? this.theme.bear : '#f59e0b';
      ctx.save();
      ctx.fillStyle = col;
      ctx.fillRect(priceAxisLeft + 1, yy - 8, priceAxisW - 2, 16);
      ctx.fillStyle = '#0c1118';
      ctx.font = `700 10px ${this.theme.fontMono}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(al.price.toFixed(2), priceAxisLeft + 6, yy);
      ctx.restore();
    }
  }

  _drawGridAndAxes(ctx, W, H, plotLeft, plotRight, priceAxisLeft, plotTop, plotBottom, timeAxisH, yMin, yMax, yOf, xOf, firstIdx, lastIdx, frames) {
    // Nice price grid spacing
    const span = yMax - yMin;
    const rawStep = span / 8;
    const steps = [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200];
    const pStep = steps.find(s => s >= rawStep) || Math.ceil(rawStep / 50) * 50;
    const firstP = Math.ceil(yMin / pStep) * pStep;

    ctx.strokeStyle = this.theme.gridH || '#1e222d';
    ctx.lineWidth = 1;
    ctx.font = `11px ${this.theme.fontMono}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (let p = firstP; p <= yMax; p += pStep) {
      const yy = Math.round(yOf(p)) + 0.5;
      ctx.beginPath(); ctx.moveTo(plotLeft, yy); ctx.lineTo(priceAxisLeft, yy); ctx.stroke();
      ctx.fillStyle = this.theme.axisText || '#787b86';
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
      ctx.strokeStyle = this.theme.gridV || '#1b1f2a';
      ctx.beginPath(); ctx.moveTo(xx, plotTop); ctx.lineTo(xx, plotBottom); ctx.stroke();
      ctx.fillStyle = this.theme.axisText || '#787b86';
      ctx.fillText(this.fmtShortTime(frames[i].bar[0]), xx, H - timeAxisH / 2);
    }

    // Axis borders
    ctx.strokeStyle = this.theme.axisBorder || '#2a2e39';
    ctx.beginPath();
    ctx.moveTo(priceAxisLeft + 0.5, 0); ctx.lineTo(priceAxisLeft + 0.5, H);
    ctx.moveTo(0, H - timeAxisH + 0.5); ctx.lineTo(W, H - timeAxisH + 0.5);
    ctx.stroke();
  }

  _drawCandleBar(ctx, f, cx, yOf) {
    const [, o, h, l, c] = f.bar;
    const isUp = c >= o;
    const col = isUp ? this.colors.bull : this.colors.bear;
    const wickCol = isUp ? (this.theme.wickBull || col) : (this.theme.wickBear || col);
    const bw = Math.max(2.5, Math.min(26, Math.floor(this.barWidth * 0.66)));
    const yO = yOf(o), yC = yOf(c), yH = yOf(h), yL = yOf(l);
    const xCenter = Math.round(cx) + 0.5;

    ctx.strokeStyle = wickCol;
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(xCenter, yH);
    ctx.lineTo(xCenter, yL);
    ctx.stroke();

    const bodyTop = Math.min(yO, yC);
    const rawH = Math.abs(yC - yO);
    const bodyH = Math.max(1.5, rawH);
    const bx = Math.round(cx - bw / 2);

    const topCol = isUp ? this.theme.bullTop : this.theme.bearTop;
    const botCol = isUp ? this.theme.bullBot : this.theme.bearBot;
    if (topCol && botCol && bodyH > 2) {
      const grad = ctx.createLinearGradient(0, bodyTop, 0, bodyTop + bodyH);
      grad.addColorStop(0, topCol);
      grad.addColorStop(1, botCol);
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = col;
    }

    const r = (this.theme.roundedCandles && rawH >= 3 && bw >= 5)
      ? Math.min(bw * 0.14, bodyH * 0.18, 1.8)
      : 0;

    if (this.theme.candleGlow && !this.visualOpts.performanceMode && bw >= 5) {
      ctx.save();
      ctx.shadowColor = isUp ? (this.theme.bullGlow || 'rgba(16, 185, 129, 0.30)') : (this.theme.bearGlow || 'rgba(244, 63, 94, 0.30)');
      ctx.shadowBlur = 7;
      if (r >= 0.5) {
        ctx.beginPath();
        ctx.roundRect(bx, bodyTop, bw, bodyH, r);
        ctx.fill();
      } else {
        ctx.fillRect(bx, bodyTop, bw, bodyH);
      }
      ctx.restore();
    } else if (r >= 0.5) {
      ctx.beginPath();
      ctx.roundRect(bx, bodyTop, bw, bodyH, r);
      ctx.fill();
    } else {
      ctx.fillRect(bx, bodyTop, bw, bodyH);
    }
  }

  setFootprintHeatmapPalette(palette) {
    const valid = ['bookmap', 'grayscale', 'thermal', 'icegold', 'bullbear'];
    this.visualOpts.fpHeatmapPalette = valid.includes(palette) ? palette : 'bookmap';
    this.requestDraw();
  }

  setFootprintHeatmapOpacity(opacity) {
    const num = Number(opacity);
    if (!Number.isFinite(num)) return;
    this.visualOpts.fpHeatmapOpacity = Math.max(0.15, Math.min(1, num));
    this.requestDraw();
  }

  setHeatmapOptions(opts = {}) {
    if (!opts || typeof opts !== 'object') return;
    if (opts.palette) this.setFootprintHeatmapPalette(opts.palette);
    if (opts.opacity != null) this.setFootprintHeatmapOpacity(opts.opacity);
    if (opts.scaleMode === 'auto' || opts.scaleMode === 'fixed') this.visualOpts.hmScaleMode = opts.scaleMode;
    if (Number.isFinite(Number(opts.upperCutoff))) {
      this.visualOpts.hmUpperCutoff = Math.max(5, Math.min(500, Math.round(Number(opts.upperCutoff))));
    }
    if (Number.isFinite(Number(opts.upperPct))) {
      this.visualOpts.hmUpperPct = Math.max(80, Math.min(99, Math.round(Number(opts.upperPct))));
    }
    if (Number.isFinite(Number(opts.lowerCutoffPct))) {
      this.visualOpts.hmLowerCutoffPct = Math.max(0, Math.min(75, Math.round(Number(opts.lowerCutoffPct))));
    }
    if (Number.isFinite(Number(opts.contrast))) {
      this.visualOpts.hmContrast = Math.max(0.4, Math.min(3.0, Number(opts.contrast)));
    }
    if (Number.isFinite(Number(opts.tickGroup))) {
      const g = Math.round(Number(opts.tickGroup));
      this.visualOpts.hmTickGroup = [0, 1, 2, 4].includes(g) ? g : 0;
    }
    this.requestDraw();
  }

  _getHeatmapLut(pal, isBuyDominant = true) {
    const bRgb = this.theme.bullRgb || '16, 185, 129';
    const sRgb = this.theme.bearRgb || '244, 63, 94';
    const key = pal === 'bullbear' ? `${pal}:${isBuyDominant ? bRgb : sRgb}` : pal;
    const cached = this._hmLutCache.get(key);
    if (cached) return cached;

    let stops;
    if (pal === 'grayscale') {
      stops = [
        [0.00, 18, 22, 30, 0],
        [0.08, 44, 52, 66, 72],
        [0.32, 98, 110, 128, 145],
        [0.64, 178, 188, 202, 212],
        [0.88, 232, 238, 246, 240],
        [1.00, 255, 255, 255, 252],
      ];
    } else if (pal === 'thermal') {
      stops = [
        [0.00, 18, 16, 48, 0],
        [0.08, 42, 24, 98, 76],
        [0.28, 114, 30, 148, 148],
        [0.52, 204, 38, 92, 198],
        [0.74, 245, 118, 22, 232],
        [0.90, 252, 206, 36, 248],
        [1.00, 255, 252, 214, 255],
      ];
    } else if (pal === 'icegold') {
      stops = [
        [0.00, 10, 26, 54, 0],
        [0.08, 14, 66, 116, 78],
        [0.32, 12, 142, 182, 152],
        [0.58, 48, 214, 232, 204],
        [0.82, 248, 198, 28, 238],
        [1.00, 255, 252, 226, 255],
      ];
    } else if (pal === 'bullbear') {
      const rgbStr = isBuyDominant ? bRgb : sRgb;
      const [br, bg, bb] = rgbStr.split(',').map(v => Number(v.trim()) || 0);
      const mix = (a, b, k) => Math.round(a + (b - a) * k);
      stops = [
        [0.00, br, bg, bb, 0],
        [0.10, br, bg, bb, 62],
        [0.42, br, bg, bb, 150],
        [0.72, mix(br, 255, 0.25), mix(bg, 255, 0.25), mix(bb, 255, 0.25), 218],
        [0.92, mix(br, 255, 0.62), mix(bg, 255, 0.62), mix(bb, 255, 0.62), 244],
        [1.00, 255, 250, 212, 255],
      ];
    } else {
      // 'bookmap' Classic NQ Institutional LUT (Abyssal Navy -> Sapphire -> Teal -> Gold -> Molten Orange -> Crimson -> White Peak)
      stops = [
        [0.00, 6, 14, 34, 0],
        [0.06, 11, 28, 68, 72],
        [0.24, 26, 72, 142, 146],
        [0.46, 36, 140, 156, 194],
        [0.66, 218, 186, 38, 224],
        [0.83, 236, 98, 16, 242],
        [0.94, 238, 42, 28, 250],
        [1.00, 255, 248, 214, 255],
      ];
    }

    const lut = new Uint8ClampedArray(256 * 4);
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      let s0 = stops[0], s1 = stops[stops.length - 1];
      for (let j = 0; j < stops.length - 1; j++) {
        if (x <= stops[j + 1][0]) {
          s0 = stops[j];
          s1 = stops[j + 1];
          break;
        }
      }
      const k = (x - s0[0]) / Math.max(0.0001, s1[0] - s0[0]);
      const o = i * 4;
      lut[o] = Math.round(s0[1] + (s1[1] - s0[1]) * k);
      lut[o + 1] = Math.round(s0[2] + (s1[2] - s0[2]) * k);
      lut[o + 2] = Math.round(s0[3] + (s1[3] - s0[3]) * k);
      lut[o + 3] = Math.round(s0[4] + (s1[4] - s0[4]) * k);
    }
    if (this._hmLutCache.size > 24) this._hmLutCache.clear();
    this._hmLutCache.set(key, lut);
    return lut;
  }

  _mapHeatmapIntensity(vol, lowerCutoff, upperCutoff, contrast) {
    if (!(vol > lowerCutoff)) return 0;
    const span = Math.max(1, upperCutoff - lowerCutoff);
    const u = Math.min(1, (vol - lowerCutoff) / span);
    const gamma = 1 / Math.max(0.4, Math.min(3.0, Number(contrast) || 1.35));
    return Math.pow(u, gamma);
  }

  _bucketDomSnapshot(snap, bucketStep, refClose, maxDistPx, inRange) {
    // Aggregates raw 0.25-pt NQ ticks into crisp non-overlapping Flowsurface-style price buckets
    const buckets = new Map(); // bucketId -> { px, vol, bidVol, askVol }
    const addRows = (rows, isBid) => {
      if (!rows) return;
      for (let k = 0; k < rows.length; k++) {
        const px = rows[k][0], v = rows[k][1];
        if (!(v > 0) || !inRange(px)) continue;
        if (refClose > 0 && Math.abs(px - refClose) > maxDistPx) continue;
        const bidId = Math.round(px / bucketStep);
        let cur = buckets.get(bidId);
        if (!cur) {
          cur = { px: bidId * bucketStep, vol: 0, bidVol: 0, askVol: 0 };
          buckets.set(bidId, cur);
        }
        cur.vol += v;
        if (isBid) cur.bidVol += v;
        else cur.askVol += v;
      }
    };
    addRows(snap?.bids, true);
    addRows(snap?.asks, false);
    return buckets;
  }

  _drawLiveL2Heatmap(ctx, frames, firstIdx, lastIdx, activeIdx, xOf, yOf, inRange, plotLeft, plotRight, priceAxisLeft, plotTop, plotBottom, pxPerTick) {
    const activeFrame = frames[activeIdx];
    const refClose = activeFrame?.bar?.[4] || 0;
    const maxDistPx = (Math.max(20, Number(this.visualOpts.heatmapRangeTicks) || 220)) * 0.25;

    // Adaptive Flowsurface-style NQ price tick grouping so zoomed-out heatmaps stay razor-sharp
    const cfgGroup = Number(this.visualOpts.hmTickGroup) || 0;
    const bucketTicks = cfgGroup > 0 ? cfgGroup : (pxPerTick >= 2.4 ? 1 : pxPerTick >= 1.2 ? 2 : 4);
    const bucketStep = 0.25 * bucketTicks;
    const halfBucket = bucketStep * 0.5;

    // 1. Build continuous touching columns: historical per-bar snapshots + sub-bar live slices + live forward book
    const halfBar = this.barWidth * 0.5;
    const colLeftOf = i => Math.floor(xOf(i) - halfBar);
    const activeKey = this._domBarKey(activeFrame);
    const columns = []; // { x0, x1, buckets, alphaScale }

    // Look back up to 60 bars before firstIdx so panning preserves seamless carry-forward continuity
    let carrySnap = null;
    for (let p = firstIdx - 1; p >= Math.max(0, firstIdx - 60); p--) {
      const ps = this._getDomForFrame(frames[p]);
      if (ps) { carrySnap = ps; break; }
    }

    for (let i = firstIdx; i <= lastIdx; i++) {
      if (i === activeIdx) continue;
      const exactSnap = this._getDomForFrame(frames[i]);
      if (exactSnap) carrySnap = exactSnap;
      const snap = exactSnap || carrySnap;
      if (!snap) continue;
      const bx0 = Math.max(plotLeft, colLeftOf(i));
      const bx1 = Math.min(priceAxisLeft, colLeftOf(i + 1));
      if (bx1 <= bx0) continue;
      const buckets = this._bucketDomSnapshot(snap, bucketStep, refClose, maxDistPx, inRange);
      if (buckets.size) columns.push({ x0: bx0, x1: bx1, buckets, alphaScale: 0.92 });
    }

    // Active forming bar: draw high-resolution sub-bar time slices if multiple live updates arrived
    const actLeft = Math.max(plotLeft, colLeftOf(activeIdx));
    const actRight = Math.min(priceAxisLeft, colLeftOf(activeIdx + 1));
    const liveSlicesForBar = activeKey ? this.domLiveSlices.filter(s => s.barKey === activeKey) : [];
    const liveSnap = (this.dom && ((this.dom.bids?.length || 0) + (this.dom.asks?.length || 0) > 0))
      ? this.dom
      : (this._lastValidDom || carrySnap);
    if (actRight > actLeft) {
      if (liveSlicesForBar.length > 1 && (actRight - actLeft) >= 6) {
        const n = liveSlicesForBar.length;
        const sliceW = (actRight - actLeft) / n;
        for (let s = 0; s < n; s++) {
          const sx0 = Math.floor(actLeft + s * sliceW);
          const sx1 = s === n - 1 ? actRight : Math.floor(actLeft + (s + 1) * sliceW);
          if (sx1 <= sx0) continue;
          const buckets = this._bucketDomSnapshot(liveSlicesForBar[s], bucketStep, refClose, maxDistPx, inRange);
          if (buckets.size) columns.push({ x0: sx0, x1: sx1, buckets, alphaScale: 0.94 });
        }
      } else if (liveSnap) {
        const curBuckets = this._bucketDomSnapshot(liveSnap, bucketStep, refClose, maxDistPx, inRange);
        if (curBuckets.size) columns.push({ x0: actLeft, x1: actRight, buckets: curBuckets, alphaScale: 0.94 });
      }
    }

    // Live forward resting orderbook track (active bar right edge -> priceAxisLeft, straight into DOM)
    const fwdLeft = Math.max(plotLeft, actRight);
    const liveBuckets = liveSnap ? this._bucketDomSnapshot(liveSnap, bucketStep, refClose, maxDistPx, inRange) : new Map();
    if (priceAxisLeft > fwdLeft && liveBuckets.size) {
      columns.push({ x0: fwdLeft, x1: priceAxisLeft, buckets: liveBuckets, alphaScale: 0.96 });
    }
    if (!columns.length) return;

    // 2. Compute Bookmap / open-dom-heatmap Upper & Lower Cutoffs (prevents whale washout & strips NQ noise)
    let upperCutoff;
    if (this.visualOpts.hmScaleMode === 'fixed') {
      upperCutoff = Math.max(5, Number(this.visualOpts.hmUpperCutoff) || 45) * Math.sqrt(bucketTicks);
    } else {
      const vols = [];
      let logSum = 0;
      for (let c = 0; c < columns.length; c++) {
        for (const b of columns[c].buckets.values()) {
          if (b.vol > 0) {
            vols.push(b.vol);
            logSum += Math.log(b.vol);
          }
        }
      }
      if (!vols.length) return;
      vols.sort((a, b) => a - b);
      const pct = Math.max(0.80, Math.min(0.99, (Number(this.visualOpts.hmUpperPct) || 96) / 100));
      const pHigh = vols[Math.min(vols.length - 1, Math.floor(vols.length * pct))];
      const geoMean = Math.exp(logSum / vols.length);
      // open-dom-heatmap geometric-mean + percentile hybrid keeps NQ contrast steady across quiet & volatile books
      upperCutoff = Math.max(pHigh, geoMean * 3.2, 10 * bucketTicks);
    }
    const lowerPct = Math.max(0, Math.min(75, Number(this.visualOpts.hmLowerCutoffPct) ?? 22)) / 100;
    const lowerCutoff = upperCutoff * lowerPct;
    const contrast = Number(this.visualOpts.hmContrast) || 1.35;

    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop, Math.max(1, priceAxisLeft - plotLeft), Math.max(1, plotBottom - plotTop));
    ctx.clip();

    // 3. Render pixel-snapped non-overlapping horizontal cells (zero seam, zero moire)
    for (let c = 0; c < columns.length; c++) {
      const col = columns[c];
      const cw = col.x1 - col.x0;
      if (cw <= 0) continue;
      for (const b of col.buckets.values()) {
        const intensity = this._mapHeatmapIntensity(b.vol, lowerCutoff, upperCutoff, contrast);
        if (intensity <= 0.01) continue; // Below lower cutoff -> 100% transparent!
        const yTop = Math.floor(yOf(b.px + halfBucket));
        const yBot = Math.ceil(yOf(b.px - halfBucket));
        if (yBot < plotTop || yTop > plotBottom) continue;
        const bh = Math.max(1, yBot - yTop);
        const st = this._getFpHeatmapStyle(intensity, b.bidVol >= b.askVol, col.alphaScale);
        if (st.alpha <= 0.01) continue;
        ctx.fillStyle = st.bg;
        ctx.fillRect(col.x0, yTop, cw, bh);
      }
    }

    // 4. Crisp Bookmap-style Best Bid / Best Ask spread guide lines from active bar into DOM
    const bestBid = this.dom?.bids?.[0]?.[0];
    const bestAsk = this.dom?.asks?.[0]?.[0];
    if (priceAxisLeft > fwdLeft + 4) {
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      if (bestAsk && inRange(bestAsk)) {
        const ya = Math.round(yOf(bestAsk)) + 0.5;
        ctx.strokeStyle = `rgba(${this.theme.bearRgb || '244, 63, 94'}, 0.55)`;
        ctx.beginPath(); ctx.moveTo(fwdLeft, ya); ctx.lineTo(priceAxisLeft, ya); ctx.stroke();
      }
      if (bestBid && inRange(bestBid)) {
        const yb = Math.round(yOf(bestBid)) + 0.5;
        ctx.strokeStyle = `rgba(${this.theme.bullRgb || '16, 185, 129'}, 0.55)`;
        ctx.beginPath(); ctx.moveTo(fwdLeft, yb); ctx.lineTo(priceAxisLeft, yb); ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    ctx.restore();
  }

  _drawCandleVolumeHeatmap(ctx, f, cx, yOf, pxPerTick, fpHeatScale) {
    const fp = f.footprint;
    const [, o, h, l, c, vol, delta] = f.bar;
    const halfW = Math.max(3, Math.floor(this.barWidth * 0.46));
    const x0 = Math.round(cx - halfW);
    const w = Math.max(4, halfW * 2);
    const lowerPct = Math.max(0, Math.min(75, Number(this.visualOpts.hmLowerCutoffPct) ?? 22)) / 100;
    const contrast = Number(this.visualOpts.hmContrast) || 1.35;
    if (fp && fp.length) {
      const upper = Math.max(1, fpHeatScale.p95);
      const lower = upper * lowerPct;
      const tickToPrice = t => t < 2000 ? l + t * 0.25 : t * 0.25;
      for (let i = 0; i < fp.length; i++) {
        const [tick, bid, unclass, ask] = fp[i];
        const tot = bid + unclass + ask;
        if (!(tot > lower)) continue;
        const px = tickToPrice(tick);
        const yTop = Math.floor(yOf(px + 0.125));
        const yBot = Math.ceil(yOf(px - 0.125));
        const intensity = this._mapHeatmapIntensity(tot, lower, upper, contrast);
        if (intensity <= 0.01) continue;
        const st = this._getFpHeatmapStyle(intensity, ask >= bid, 0.58);
        if (st.alpha <= 0.01) continue;
        ctx.fillStyle = st.bg;
        ctx.fillRect(x0, yTop, w, Math.max(1, yBot - yTop));
      }
    } else if (vol > 0 && fpHeatScale.barVolP95 > 0) {
      const upper = fpHeatScale.barVolP95;
      const lower = upper * lowerPct;
      const intensity = this._mapHeatmapIntensity(vol, lower, upper, contrast);
      if (intensity <= 0.01) return;
      const st = this._getFpHeatmapStyle(intensity, (delta ?? (c - o)) >= 0, 0.55);
      const yTop = Math.floor(yOf(h));
      const yBot = Math.ceil(yOf(l));
      ctx.fillStyle = st.bg;
      ctx.fillRect(x0, yTop, w, Math.max(2, yBot - yTop));
    }
  }

  _computeVisibleFpScale(frames, firstIdx, lastIdx) {
    const vols = [];
    const barVols = [];
    let maxVol = 1;
    for (let i = firstIdx; i <= lastIdx; i++) {
      const bv = frames[i]?.bar?.[5] || 0;
      if (bv > 0) barVols.push(bv);
      const fp = frames[i]?.footprint;
      if (!fp || !fp.length) continue;
      for (let j = 0; j < fp.length; j++) {
        const r = fp[j];
        const tot = r[1] + r[2] + r[3];
        if (tot > 0) {
          vols.push(tot);
          if (tot > maxVol) maxVol = tot;
        }
      }
    }
    let barVolP95 = 1;
    if (barVols.length) {
      barVols.sort((a, b) => a - b);
      barVolP95 = Math.max(1, barVols[Math.min(barVols.length - 1, Math.floor(barVols.length * 0.92))]);
    }
    if (!vols.length) return { p95: 1, maxVol: 1, barVolP95 };
    vols.sort((a, b) => a - b);
    const pct = Math.max(0.80, Math.min(0.99, (Number(this.visualOpts.hmUpperPct) || 96) / 100));
    const p95 = Math.max(1, vols[Math.min(vols.length - 1, Math.floor(vols.length * pct))]);
    return { p95, maxVol, barVolP95 };
  }

  _getFpHeatmapStyle(intensity, isBuyDominant, alphaScale = 1) {
    const t = Math.max(0, Math.min(1, intensity));
    const pal = this.visualOpts.fpHeatmapPalette || 'bookmap';
    const lut = this._getHeatmapLut(pal, isBuyDominant);
    const idx = Math.min(255, Math.max(0, Math.round(t * 255))) * 4;
    const r = lut[idx], g = lut[idx + 1], b = lut[idx + 2], rawA = lut[idx + 3] / 255;

    const opMul = Math.max(0.15, Math.min(1, Number(this.visualOpts.fpHeatmapOpacity) || 0.85)) * Math.max(0.1, Number(alphaScale) || 1);
    const effAlpha = +(Math.min(0.98, rawA * opMul)).toFixed(3);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const isBright = effAlpha >= 0.56 && lum >= 0.56;
    const isMajorNode = t >= 0.82;
    const borderAlpha = +(Math.max(0.28, Math.min(0.92, 0.85 * opMul))).toFixed(2);
    const border = isMajorNode
      ? (pal === 'grayscale' ? `rgba(255, 255, 255, ${borderAlpha})` : `rgba(255, 245, 196, ${borderAlpha})`)
      : null;

    return {
      bg: `rgba(${r}, ${g}, ${b}, ${effAlpha})`,
      alpha: effAlpha,
      border,
      isBright,
      isMajorNode,
    };
  }

  _drawFootprintBar(ctx, f, cx, yOf, pxPerTick, fpMode = 'footprint', fpHeatScale = null) {
    const [, o, h, l, c] = f.bar;
    const isUp = c >= o;
    const col = isUp ? this.colors.bull : this.colors.bear;
    const topCol = isUp ? this.theme.bullTop : this.theme.bearTop;
    const botCol = isUp ? this.theme.bullBot : this.theme.bearBot;
    const fp = f.footprint || [];
    const halfW = (this.barWidth - 4) / 2;
    const spineX = cx - halfW + 2;

    // Candle spine on left edge of cluster (crisp top/bottom for clear Open/Close)
    ctx.strokeStyle = isUp ? (this.theme.wickBull || col) : (this.theme.wickBear || col);
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(spineX, yOf(h)); ctx.lineTo(spineX, yOf(l));
    ctx.stroke();

    const yO = yOf(o), yC = yOf(c);
    const spTop = Math.min(yO, yC);
    const spRawH = Math.abs(yC - yO);
    const spH = Math.max(1.5, spRawH);
    if (topCol && botCol) {
      const sg = ctx.createLinearGradient(0, spTop, 0, spTop + spH);
      sg.addColorStop(0, topCol);
      sg.addColorStop(1, botCol);
      ctx.fillStyle = sg;
    } else {
      ctx.fillStyle = col;
    }
    const spR = spRawH >= 3 ? Math.min(0.8, spH * 0.16) : 0;
    if (spR >= 0.4) {
      ctx.beginPath();
      ctx.roundRect(spineX - 2.2, spTop, 4.4, spH, spR);
      ctx.fill();
    } else {
      ctx.fillRect(spineX - 2.2, spTop, 4.4, spH);
    }

    if (!fp.length) return;

    // Compute max level volume, max abs delta & POC tick
    let maxLvl = 1, maxAbsDelta = 1, pocTick = fp[0][0];
    const byTick = new Map();
    for (const row of fp) {
      const tot = row[1] + row[2] + row[3];
      const absD = Math.abs(row[3] - row[1]);
      byTick.set(row[0], row);
      if (tot > maxLvl) { maxLvl = tot; pocTick = row[0]; }
      if (absD > maxAbsDelta) maxAbsDelta = absD;
    }

    const rowH = Math.max(2, pxPerTick - 0.5);
    const showText = pxPerTick >= 9.5 && this.barWidth >= 42;
    const cellLeft = spineX + 4;
    const cellW = Math.max(10, (cx + halfW) - cellLeft);
    const midX = cellLeft + cellW / 2;
    const heatOn = Boolean(fpHeatScale);

    if (showText) {
      ctx.font = `${heatOn ? '600 ' : ''}${Math.min(11, Math.floor(pxPerTick * 0.78))}px ${this.theme.fontMono}`;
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
      const isPoc = tick === pocTick;

      // Check 300% diagonal imbalance
      let askImb = false, bidImb = false;
      if (this.layers.imbalance || fpMode === 'clusters') {
        const below = byTick.get(tick - 1);
        const above = byTick.get(tick + 1);
        if (ask >= 12 && (!below || ask >= Math.max(1, below[1]) * 3)) askImb = true;
        if (bid >= 12 && (!above || bid >= Math.max(1, above[3]) * 3)) bidImb = true;
      }

      const bRgb = this.theme.bullRgb || '16, 185, 129';
      const sRgb = this.theme.bearRgb || '244, 63, 94';

      // Optional High-Contrast Volume Heatmap Overlay (Bookmap-style Lower Cutoff + Contrast Gamma)
      let heat = null;
      if (heatOn) {
        const lowerPct = Math.max(0, Math.min(75, Number(this.visualOpts.hmLowerCutoffPct) ?? 22)) / 100;
        const contrast = Number(this.visualOpts.hmContrast) || 1.35;
        const upper = Math.max(1, fpHeatScale.p95);
        const lower = upper * lowerPct;
        const blendedVol = tot * 0.78 + (ratio * upper) * 0.22;
        const intensity = this._mapHeatmapIntensity(blendedVol, lower, upper, contrast);
        if (intensity > 0.01) {
          const st = this._getFpHeatmapStyle(intensity, delta >= 0);
          if (st.alpha > 0.01) {
            heat = st;
            ctx.fillStyle = heat.bg;
            ctx.fillRect(cellLeft, yy - rowH / 2, cellW, rowH);
          }
        }
      }

      if (fpMode === 'delta') {
        const dRatio = Math.abs(delta) / maxAbsDelta;
        const barW = Math.max(2, (cellW * 0.5) * dRatio);
        ctx.fillStyle = delta >= 0
          ? `rgba(${bRgb}, ${((heat ? 0.16 : 0.22) + dRatio * (heat ? 0.36 : 0.52)).toFixed(2)})`
          : `rgba(${sRgb}, ${((heat ? 0.16 : 0.22) + dRatio * (heat ? 0.36 : 0.52)).toFixed(2)})`;
        if (delta >= 0) ctx.fillRect(midX, yy - rowH / 2, barW, rowH);
        else ctx.fillRect(midX - barW, yy - rowH / 2, barW, rowH);
        if (heat?.isMajorNode || isPoc) {
          ctx.strokeStyle = heat?.border || '#ffd166';
          ctx.lineWidth = heat?.isMajorNode ? 1.25 : 1;
          ctx.strokeRect(cellLeft + 0.5, yy - rowH / 2 + 0.5, cellW - 1, Math.max(2, rowH - 1));
        }
        if (showText) {
          ctx.textAlign = 'center';
          ctx.fillStyle = heat?.isBright
            ? '#080c18'
            : (delta > 0 ? (this.theme.bullTop || this.theme.bull) : delta < 0 ? (this.theme.bearTop || this.theme.bear) : (heat ? '#f1f5f9' : '#8d96a6'));
          ctx.fillText((delta > 0 ? '+' : '') + delta, midX, yy);
        }
      } else if (fpMode === 'volume') {
        const vw = Math.max(2, cellW * ratio);
        if (!heat) {
          ctx.fillStyle = isPoc
            ? 'rgba(255, 209, 102, 0.42)'
            : (delta >= 0 ? `rgba(${bRgb}, 0.36)` : `rgba(${sRgb}, 0.36)`);
          ctx.fillRect(cellLeft, yy - rowH / 2, vw, rowH);
        } else {
          // Subtle directional profile edge bar inside heatmap cell
          ctx.fillStyle = delta >= 0 ? `rgba(${bRgb}, 0.85)` : `rgba(${sRgb}, 0.85)`;
          ctx.fillRect(cellLeft, yy - rowH / 2, 2.5, rowH);
        }
        if (heat?.isMajorNode || isPoc) {
          ctx.strokeStyle = heat?.border || '#ffd166';
          ctx.lineWidth = heat?.isMajorNode ? 1.25 : 1;
          ctx.strokeRect(cellLeft + 0.5, yy - rowH / 2 + 0.5, cellW - 1, Math.max(2, rowH - 1));
        }
        if (showText) {
          ctx.textAlign = 'left';
          ctx.fillStyle = heat?.isBright ? '#080c18' : (isPoc ? '#ffe28c' : (heat ? '#f1f5f9' : '#d1d4dc'));
          ctx.fillText(String(tot), cellLeft + (heat ? 5 : 3), yy);
        }
      } else if (fpMode === 'clusters') {
        if (!heat) {
          if (askImb || bidImb) {
            ctx.fillStyle = askImb ? `rgba(${bRgb}, 0.44)` : `rgba(${sRgb}, 0.44)`;
            ctx.fillRect(cellLeft, yy - rowH / 2, cellW, rowH);
          } else if (isPoc) {
            ctx.fillStyle = 'rgba(255, 209, 102, 0.16)';
            ctx.fillRect(cellLeft, yy - rowH / 2, cellW, rowH);
          } else {
            ctx.fillStyle = 'rgba(120, 123, 134, 0.07)';
            ctx.fillRect(cellLeft, yy - rowH / 2, cellW, rowH);
          }
        } else if (askImb || bidImb) {
          ctx.fillStyle = askImb ? `rgba(${bRgb}, 0.90)` : `rgba(${sRgb}, 0.90)`;
          ctx.fillRect(askImb ? cellLeft + cellW - 2.5 : cellLeft, yy - rowH / 2, 2.5, rowH);
        }
        if (heat?.isMajorNode || isPoc) {
          ctx.strokeStyle = heat?.border || '#ffd166';
          ctx.lineWidth = heat?.isMajorNode ? 1.3 : 1.1;
          ctx.strokeRect(cellLeft + 0.5, yy - rowH / 2 + 0.5, cellW - 1, Math.max(2, rowH - 1));
        }
        if (showText && (askImb || bidImb || isPoc || heat?.isMajorNode)) {
          ctx.textAlign = 'right';
          ctx.fillStyle = heat?.isBright ? '#080c18' : (bidImb ? (this.theme.bearTop || this.theme.bear) : (heat ? '#f1f5f9' : '#9ca3af'));
          ctx.fillText(String(bid), midX - 2, yy);
          ctx.textAlign = 'left';
          ctx.fillStyle = heat?.isBright ? '#080c18' : (askImb ? (this.theme.bullTop || this.theme.bull) : (heat ? '#f1f5f9' : '#9ca3af'));
          ctx.fillText(String(ask), midX + 3, yy);
        }
      } else {
        // Classic Bid × Ask volumetric footprint
        if (!heat) {
          ctx.fillStyle = delta >= 0
            ? `rgba(${bRgb}, ${(0.08 + ratio * 0.34).toFixed(2)})`
            : `rgba(${sRgb}, ${(0.08 + ratio * 0.34).toFixed(2)})`;
          ctx.fillRect(cellLeft, yy - rowH / 2, cellW, rowH);
        } else {
          // Thin side bias accent indicator so buy/sell dominance stays readable on thermal heat
          ctx.fillStyle = delta >= 0 ? `rgba(${bRgb}, 0.85)` : `rgba(${sRgb}, 0.85)`;
          ctx.fillRect(cellLeft, yy - rowH / 2, 2, rowH);
        }

        if (heat?.isMajorNode || isPoc) {
          ctx.strokeStyle = heat?.border || '#ffd166';
          ctx.lineWidth = heat?.isMajorNode ? 1.25 : 1;
          ctx.strokeRect(cellLeft + 0.5, yy - rowH / 2 + 0.5, cellW - 1, Math.max(2, rowH - 1));
        }

        if (showText) {
          const baseInk = heat?.isBright ? '#080c18' : (heat ? '#f3f6fc' : '#c6d4e3');
          ctx.textAlign = 'right';
          ctx.fillStyle = heat?.isBright
            ? '#080c18'
            : (bidImb ? (this.theme.bearTop || this.theme.bear) : baseInk);
          ctx.fillText(String(bid), midX - 2, yy);

          ctx.textAlign = 'left';
          ctx.fillStyle = heat?.isBright
            ? '#080c18'
            : (askImb ? (this.theme.bullTop || this.theme.bull) : baseInk);
          ctx.fillText(String(ask), midX + 3, yy);
        }
      }
    }
  }

  _drawDeltaFooter(ctx, frames, firstIdx, lastIdx, xOf, plotLeft, plotRight, top, h) {
    ctx.fillStyle = this.theme.footerBg || '#181c27';
    ctx.fillRect(plotLeft, top, plotRight - plotLeft, h);
    ctx.strokeStyle = this.theme.axisBorder || '#2a2e39';
    ctx.beginPath(); ctx.moveTo(plotLeft, top + 0.5); ctx.lineTo(plotRight, top + 0.5); ctx.stroke();

    ctx.font = `10px ${this.theme.fontMono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = firstIdx; i <= lastIdx; i++) {
      const f = frames[i];
      const cx = xOf(i);
      if (cx < plotLeft + 10 || cx > plotRight - 10) continue;
      const vol = f.bar[5], delta = f.bar[6];
      ctx.fillStyle = delta >= 0 ? this.theme.bull : this.theme.bear;
      ctx.fillText((delta > 0 ? '+' : '') + delta, cx, top + 8);
      ctx.fillStyle = this.theme.axisText || '#787b86';
      ctx.fillText(String(vol), cx, top + 20);
    }
  }

  _drawDirectionStrip(ctx, frames, firstIdx, lastIdx, xOf, plotLeft, plotRight, top, h) {
    ctx.fillStyle = this.theme.stripBg || '#151924';
    ctx.fillRect(plotLeft, top, plotRight - plotLeft, h);
    ctx.strokeStyle = this.theme.axisBorder || '#2a2e39';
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
        const bRgb = this.theme.bullRgb || '16, 185, 129';
        const sRgb = this.theme.bearRgb || '244, 63, 94';
        ctx.fillStyle = side === 2 ? '#956a1f' : side > 0 ? `rgba(${bRgb}, 0.72)` : side < 0 ? `rgba(${sRgb}, 0.72)` : 'rgba(148, 163, 224, 0.14)';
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
    ctx.fillStyle = this.theme.cvdBg || '#111520';
    ctx.fillRect(0, top, priceAxisLeft, h);
    ctx.fillStyle = this.theme.bg || '#131722';
    ctx.fillRect(priceAxisLeft, top, priceAxisW, h);
    ctx.strokeStyle = (this.hoverSplitter === 'cvd' || this.dragMode === 'resizeCvd') ? (this.theme.accent || '#2962ff') : (this.theme.axisBorder || '#2a2e39');
    ctx.lineWidth = (this.hoverSplitter === 'cvd' || this.dragMode === 'resizeCvd') ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(0, top + 0.5); ctx.lineTo(W, top + 0.5);
    ctx.stroke();
    ctx.strokeStyle = this.theme.axisBorder || '#2a2e39';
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

  _drawCustomSignals(ctx, frames, firstIdx, lastIdx, activeIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange, signalStacker = null) {
    const stackOffsets = new Map(); // fallback if stacker not provided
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

        // Marker position (participates in unified vertical non-overlapping stacker)
        const anchorPrice = isBull ? lo : hi;
        if (!inRange(anchorPrice)) continue;
        const side = isBull ? 'below' : 'above';
        let my;
        if (signalStacker) {
          const badgeDim = shape === 'badge'
            ? this._measurePill(ctx, `${labelText} ${isBull ? '▲' : '▼'}`, { compact: true })
            : { w: Math.max(12, sizePx * 2), h: Math.max(12, sizePx * 2) };
          const slot = signalStacker.place(idx, side, badgeDim.w, badgeDim.h);
          my = slot.cy;
          if (slot.dist > 22) this._drawMicroLeader(ctx, cx, slot.anchorY, my, slot.side, col, 0.4);
        } else {
          const sk = `${idx}:${m.side}`;
          const slot = stackOffsets.get(sk) || 0;
          stackOffsets.set(sk, slot + 1);
          const dirOffset = (baseOffset + slot * 20) * (isBull ? 1 : -1);
          my = Math.max(plotTop + 14, Math.min(plotBottom - 14, yOf(anchorPrice) + dirOffset));
        }

        ctx.save();
        ctx.fillStyle = col;
        ctx.strokeStyle = '#09111a';
        ctx.lineWidth = 1.25;
        if (customSym) {
          ctx.font = `bold ${Math.round(sizePx * 1.5)}px Segoe UI Emoji, Segoe UI, sans-serif`;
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
          if (shape === 'triangle') { ctx.strokeStyle = col; ctx.lineWidth = 1.8; ctx.stroke(); }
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
          ctx.lineWidth = 2.2;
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
          this._drawPill(ctx, cx, my, `${labelText} ${isBull ? '▲' : '▼'}`, textCol, col, { compact: true, solid: true });
        } else {
          drawStar(cx, my, sizePx);
        }

        if (def.showLabel && shape !== 'badge') {
          const lDim = this._measurePill(ctx, labelText, { compact: true });
          const ly = signalStacker
            ? signalStacker.place(idx, side, lDim.w, lDim.h).cy
            : Math.max(plotTop + 10, Math.min(plotBottom - 10, my + (isBull ? sizePx + 10 : -(sizePx + 10))));
          this._drawPill(ctx, cx, ly, labelText, textCol, col, { compact: true, solid: true });
        }
        ctx.restore();
      }
    }
  }

  _hexWithAlpha(hex, alpha) {
    const raw = String(hex || '#00f5d4').trim();
    if (raw.startsWith('rgb(')) return raw.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`);
    let h = raw.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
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

  _classifyTapeDrive(f) {
    // Classifies Speed of Tape drive into 4 distinct institutional visual color modes:
    // 1. Bull Drive (Progress Up)      -> Theme Bull RGB (emerald/mint neon)
    // 2. Bear Drive (Progress Down)    -> Theme Bear RGB (rose/crimson/violet neon)
    // 3. Tape Stall (Absorption fight) -> Solar Amber Gold (255, 196, 42)
    // 4. Two-Way Mixed Churn           -> Electric Ice Cyan (56, 189, 248)
    const b = f?.bar || [];
    const o = Number(b[1]) || 0, h = Number(b[2]) || 0, l = Number(b[3]) || 0, c = Number(b[4]) || 0;
    const vol = Number(b[5]) || 0, delta = Number(b[6]) || 0;
    let dir = Number(f?.tapeDir) || 0;
    if (!dir && vol > 0 && Math.abs(delta / vol) >= 0.14) dir = Math.sign(delta);
    let resp = f?.tapeResponse || null;

    if (!resp || resp === 'Warming up' || resp === 'Unmeasured') {
      if (dir !== 0) {
        const progress = dir * (c - o) * 4;
        const loc = (c - l) / Math.max(0.25, h - l);
        const closeLoc = dir < 0 ? 1 - loc : loc;
        if (progress >= 3 && closeLoc >= 0.62) resp = 'Progress';
        else if (progress <= 1.5 && closeLoc <= 0.58) resp = 'Stall';
        else resp = dir !== 0 ? 'Drive' : 'Mixed';
      } else {
        resp = 'Mixed';
      }
    }

    const lightenRgb = rgbStr => {
      const parts = String(rgbStr || '16, 185, 129').split(',').map(v => Number(v.trim()) || 0);
      return parts.map(v => Math.min(255, Math.round(v + (255 - v) * 0.52))).join(', ');
    };

    if (resp === 'Stall') {
      return { kind: 'stall', label: 'Tape Stall', rgb: '255, 194, 42', coreRgb: '255, 244, 196' };
    }
    if (dir > 0 && (resp === 'Progress' || resp === 'Drive' || (resp === 'Mixed' && c > o))) {
      const rgb = this.theme.bullRgb || '16, 185, 129';
      return { kind: 'bull_drive', label: 'Bull Drive', rgb, coreRgb: lightenRgb(rgb) };
    }
    if (dir < 0 && (resp === 'Progress' || resp === 'Drive' || (resp === 'Mixed' && c < o))) {
      const rgb = this.theme.bearRgb || '244, 63, 94';
      return { kind: 'bear_drive', label: 'Bear Drive', rgb, coreRgb: lightenRgb(rgb) };
    }
    return { kind: 'mixed', label: '2-Way Churn', rgb: '56, 189, 248', coreRgb: '186, 230, 253' };
  }

  _createSignalStacker(frames, firstIdx, lastIdx, xOf, yOf, plotTop, plotBottom) {
    const aboveY = new Map();
    const belowY = new Map();
    const anchorAbove = new Map();
    const anchorBelow = new Map();
    const boxes = []; // { x0, y0, x1, y1 } for cross-bar collision prevention

    for (let i = firstIdx; i <= lastIdx; i++) {
      const b = frames[i]?.bar;
      if (!b) continue;
      const yHi = yOf(b[2]);
      const yLo = yOf(b[3]);
      anchorAbove.set(i, yHi - 3);
      anchorBelow.set(i, yLo + 3);
      aboveY.set(i, yHi - 7);
      belowY.set(i, yLo + 7);
    }

    const overlapsAny = (x0, y0, x1, y1) => {
      for (let k = boxes.length - 1; k >= 0; k--) {
        const bx = boxes[k];
        if (x0 < bx.x1 && x1 > bx.x0 && y0 < bx.y1 && y1 > bx.y0) return true;
      }
      return false;
    };

    return {
      boxes,
      reserveBubble(barIdx, cy, radius) {
        const cx = xOf(barIdx);
        const pad = 2.5;
        const x0 = cx - radius - pad, x1 = cx + radius + pad;
        const y0 = cy - radius - pad, y1 = cy + radius + pad;
        boxes.push({ x0, y0, x1, y1 });
        if (aboveY.has(barIdx) && y0 < aboveY.get(barIdx)) aboveY.set(barIdx, y0 - 2);
        if (belowY.has(barIdx) && y1 > belowY.get(barIdx)) belowY.set(barIdx, y1 + 2);
      },
      place(barIdx, side, w, h, opts = {}) {
        const cx = xOf(barIdx);
        const gap = (opts.extraGap || 0) + 3.5;
        const halfW = w * 0.5 + 2.5;
        const halfH = h * 0.5;
        const minY = plotTop + halfH + 3;
        const maxY = plotBottom - halfH - 3;
        const step = h + 3;

        const trySide = s => {
          const isAbove = s === 'above';
          const anchorY = isAbove
            ? (anchorAbove.get(barIdx) ?? plotTop + 20)
            : (anchorBelow.get(barIdx) ?? plotBottom - 20);
          let cy = isAbove
            ? (aboveY.get(barIdx) ?? anchorY - 6) - halfH
            : (belowY.get(barIdx) ?? anchorY + 6) + halfH;
          for (let tries = 0; tries < 24; tries++) {
            if (cy < minY || cy > maxY) return null;
            if (!overlapsAny(cx - halfW, cy - halfH - 1.5, cx + halfW, cy + halfH + 1.5)) {
              return { cy, anchorY, side: s };
            }
            cy += isAbove ? -step : step;
          }
          return null;
        };

        // Try preferred side first; if out of vertical room near plot edge, automatically flip to opposite side
        let chosen = trySide(side) || trySide(side === 'above' ? 'below' : 'above');

        // Last-resort inward vertical scan if both sides reach viewport edges on an extreme candle
        if (!chosen) {
          const isAbove = side === 'above';
          const anchorY = isAbove
            ? (anchorAbove.get(barIdx) ?? plotTop + 20)
            : (anchorBelow.get(barIdx) ?? plotBottom - 20);
          let bestCy = Math.max(minY, Math.min(maxY, anchorY + (isAbove ? -halfH - 6 : halfH + 6)));
          for (let k = 0; k < 40; k++) {
            const delta = (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * step;
            const cand = bestCy + delta;
            if (cand >= minY && cand <= maxY && !overlapsAny(cx - halfW, cand - halfH - 1.5, cx + halfW, cand + halfH + 1.5)) {
              bestCy = cand;
              break;
            }
          }
          chosen = { cy: bestCy, anchorY, side };
        }

        const { cy, anchorY, side: usedSide } = chosen;
        boxes.push({ x0: cx - halfW, y0: cy - halfH - 1.5, x1: cx + halfW, y1: cy + halfH + 1.5 });
        if (usedSide === 'above') aboveY.set(barIdx, Math.min(aboveY.get(barIdx) ?? cy, cy - halfH - gap));
        else belowY.set(barIdx, Math.max(belowY.get(barIdx) ?? cy, cy + halfH + gap));

        return { cy, anchorY, side: usedSide, dist: Math.abs(cy - anchorY) };
      }
    };
  }

  _drawMicroLeader(ctx, x, anchorY, targetY, side, color, alpha = 0.45) {
    const endY = side === 'above' ? targetY + 6 : targetY - 6;
    if (Math.abs(endY - anchorY) < 4) return;
    ctx.save();
    ctx.strokeStyle = this._hexWithAlpha(color, alpha);
    ctx.lineWidth = 0.85;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, anchorY);
    ctx.lineTo(Math.round(x) + 0.5, endY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawVectorArrow(ctx, x, y, isBull, color, glow = true) {
    ctx.save();
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = 5; }
    ctx.fillStyle = color;
    ctx.beginPath();
    if (isBull) {
      ctx.moveTo(x, y - 3.6);
      ctx.lineTo(x + 3.8, y + 3.2);
      ctx.lineTo(x, y + 1.5);
      ctx.lineTo(x - 3.8, y + 3.2);
    } else {
      ctx.moveTo(x, y + 3.6);
      ctx.lineTo(x + 3.8, y - 3.2);
      ctx.lineTo(x, y - 1.5);
      ctx.lineTo(x - 3.8, y - 3.2);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawVectorSweep(ctx, x, y, color, glow = true) {
    ctx.save();
    // Tiny subtle circular energy halo + crisp geometric bolt
    ctx.fillStyle = this._hexWithAlpha(color, 0.16);
    ctx.beginPath();
    ctx.arc(x, y, 5.4, 0, Math.PI * 2);
    ctx.fill();
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = 6; }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + 0.8, y - 4.4);
    ctx.lineTo(x - 3.2, y + 0.4);
    ctx.lineTo(x - 0.3, y + 0.4);
    ctx.lineTo(x - 1.1, y + 4.4);
    ctx.lineTo(x + 3.2, y - 0.5);
    ctx.lineTo(x + 0.3, y - 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawVectorAggSweep(ctx, x, y, isBull, color, glow = true) {
    ctx.save();
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = 5; }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const d = isBull ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(x - 3.6, y - d * 0.5);
    ctx.lineTo(x, y + d * 3.2);
    ctx.lineTo(x + 3.6, y - d * 0.5);
    ctx.moveTo(x - 3.6, y - d * 3.6);
    ctx.lineTo(x, y + d * 0.1);
    ctx.lineTo(x + 3.6, y - d * 3.6);
    ctx.stroke();
    ctx.restore();
  }

  _drawVectorDiamond(ctx, x, y, color, glow = true) {
    ctx.save();
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = 6; }
    ctx.fillStyle = 'rgba(8, 12, 24, 0.90)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(x, y - 4.8);
    ctx.lineTo(x + 4.8, y);
    ctx.lineTo(x, y + 4.8);
    ctx.lineTo(x - 4.8, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _measurePill(ctx, text, opts = {}) {
    const fontPx = opts.tall ? 9 : 8.2;
    ctx.save();
    ctx.font = `700 ${fontPx}px ${this.theme.fontSans}`;
    const textW = ctx.measureText(String(text || '')).width;
    ctx.restore();
    const w = Math.max(opts.tall ? 34 : 22, Math.ceil(textW + (opts.solid ? 9 : 11)));
    const h = opts.tall ? 14.5 : 12.5;
    return { w, h, fontPx };
  }

  _drawPill(ctx, x, y, text, fg, bg, opts = {}) {
    ctx.save();
    const { w, h, fontPx } = this._measurePill(ctx, text, opts);
    const rx = x - w / 2;
    const ry = y - h / 2;
    const r = 3;
    const perf = Boolean(this.visualOpts.performanceMode);

    if (opts.solid && bg) {
      ctx.fillStyle = bg;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(rx, ry, w, h, r);
      else ctx.rect(rx, ry, w, h);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
      ctx.fillStyle = fg || '#08121b';
      ctx.font = `700 ${fontPx}px ${this.theme.fontSans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(text), x, y + 0.4);
      ctx.restore();
      return;
    }

    // Futuristic compact HUD micro-chip: obsidian glass + sheen + glowing left accent strip
    const accent = fg || '#38bdf8';
    const baseFill = bg || 'rgba(9, 14, 26, 0.88)';
    if (!perf && (opts.star || opts.tall)) {
      ctx.shadowColor = accent;
      ctx.shadowBlur = 7;
    }
    ctx.fillStyle = baseFill;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(rx, ry, w, h, r);
    else ctx.rect(rx, ry, w, h);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Subtle top specular glass sheen
    const sheen = ctx.createLinearGradient(0, ry, 0, ry + h);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.10)');
    sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.02)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.08)');
    ctx.fillStyle = sheen;
    ctx.fill();

    // Crisp luminous left accent bar
    ctx.fillStyle = accent;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(rx + 1.2, ry + 1.8, 2, h - 3.6, 1);
    else ctx.rect(rx + 1.2, ry + 1.8, 2, h - 3.6);
    ctx.fill();

    // Thin razor-sharp luminous border
    ctx.strokeStyle = this._hexWithAlpha(accent, opts.tall ? 0.78 : 0.48);
    ctx.lineWidth = opts.tall ? 0.9 : 0.75;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(rx, ry, w, h, r);
    else ctx.rect(rx, ry, w, h);
    ctx.stroke();

    // High-contrast crisp label
    ctx.fillStyle = opts.star ? accent : '#f1f5f9';
    ctx.font = `700 ${fontPx}px ${this.theme.fontSans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(text), x + 1.2, y + 0.4);
    ctx.restore();
  }

  setResearchHighlights(items = []) {
    this.researchHighlights = Array.isArray(items) ? items.slice(0, 40) : [];
    this.requestDraw();
  }

  clearResearchHighlights() {
    this.researchHighlights = [];
    this.requestDraw();
  }

  _drawResearchHighlights(ctx, frames, firstIdx, lastIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange) {
    const curDate = this.session?.date || '';
    const bw = Math.max(8, this.barWidth);
    const placedTop = [];
    ctx.save();
    for (const h of this.researchHighlights) {
      if (h.date && curDate && h.date !== curDate) continue;
      let idx = Number.isFinite(Number(h.localIndex)) ? Number(h.localIndex) : -1;
      if ((idx < 0 || idx >= frames.length) && h.barIndex != null && this.barToLocal?.has(h.barIndex)) {
        idx = this.barToLocal.get(h.barIndex);
      }
      if (idx < firstIdx || idx > lastIdx || !frames[idx]) continue;
      const frame = frames[idx];
      const cx = xOf(idx);
      if (cx < plotLeft - bw || cx > plotRight + bw) continue;

      const accent = h.side > 0 ? '#38bdf8' : h.side < 0 ? '#f472b6' : '#a78bfa';
      const bandW = Math.max(10, bw * 0.86);

      // Luminous vertical highlight column
      const grad = ctx.createLinearGradient(0, plotTop, 0, plotBottom);
      grad.addColorStop(0, this._hexWithAlpha(accent, 0.24));
      grad.addColorStop(0.5, this._hexWithAlpha(accent, 0.08));
      grad.addColorStop(1, this._hexWithAlpha(accent, 0.20));
      ctx.fillStyle = grad;
      ctx.fillRect(cx - bandW / 2, plotTop, bandW, plotBottom - plotTop);

      // Subtle dashed centerline
      ctx.strokeStyle = this._hexWithAlpha(accent, 0.65);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, plotTop + 18);
      ctx.lineTo(cx, plotBottom);
      ctx.stroke();
      ctx.setLineDash([]);

      // Glowing diamond marker at bar high/low or target price
      const price = Number(h.price) || (h.side > 0 ? frame.bar[3] : frame.bar[2]);
      if (inRange(price)) {
        const py = yOf(price);
        ctx.fillStyle = accent;
        ctx.strokeStyle = '#070b1a';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(cx, py - 6.5);
        ctx.lineTo(cx + 6.5, py);
        ctx.lineTo(cx, py + 6.5);
        ctx.lineTo(cx - 6.5, py);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Non-overlapping top callout badge
      const label = `AI · ${String(h.label || `#${idx}`).slice(0, 24)}`;
      ctx.font = `700 10px ${this.theme.fontMono}`;
      const lw = ctx.measureText(label).width + 12;
      let ly = plotTop + 14;
      for (let tier = 0; tier < 4; tier++) {
        const clash = placedTop.some(p => Math.abs(p.y - ly) < 16 && !(cx + lw / 2 < p.x - p.w / 2 - 4 || cx - lw / 2 > p.x + p.w / 2 + 4));
        if (!clash) break;
        ly += 18;
      }
      const clampedX = Math.max(plotLeft + lw / 2 + 4, Math.min(plotRight - lw / 2 - 4, cx));
      placedTop.push({ x: clampedX, y: ly, w: lw });

      ctx.fillStyle = 'rgba(10, 15, 32, 0.92)';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(clampedX - lw / 2, ly - 8, lw, 16, 4);
      else ctx.rect(clampedX - lw / 2, ly - 8, lw, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, clampedX, ly + 0.5);
    }
    ctx.restore();
  }

  _groupProfileRows(rows, groupTicks) {
    if (!rows?.length) return [];
    const g = Math.max(1, Math.round(groupTicks || 1));
    if (g === 1) return rows;
    const buckets = new Map();
    for (let i = 0; i < rows.length; i++) {
      const [px, vol, delta] = rows[i];
      const tk = Math.round(px * 4);
      const gk = Math.floor(tk / g) * g;
      let b = buckets.get(gk);
      if (!b) { b = [gk / 4, 0, 0]; buckets.set(gk, b); }
      b[1] += vol || 0;
      b[2] += delta || 0;
    }
    return Array.from(buckets.values()).sort((a, b) => a[0] - b[0]);
  }

  _drawMultiTfProfiles(ctx, frames, firstIdx, lastIdx, activeIdx, plotLeft, plotRight, plotTop, plotBottom, plotW, xOf, yOf, inRange, pxPerTickMain) {
    const opts = this.mtfProfileOpts;
    const showVol = Boolean(this.layers.volumeProfile && opts.showVolume);
    const showDel = Boolean(this.layers.deltaProfile && opts.showDelta);
    const showPoc = Boolean(this.layers.pocs && opts.showPoc);
    const showVa = Boolean(this.layers.devValueArea && opts.showVa);
    const showVpoc = Boolean(this.layers.virginPocs && opts.showVpoc);
    if (!showVol && !showDel && !showPoc && !showVa && !showVpoc) return;

    const data = this._getMtfData(activeIdx);
    const profiles = data.profiles || [];
    const vpocs = data.vpocs || [];
    if (!profiles.length && !vpocs.length) return;

    const enabledTfs = opts.timeframes || {};
    const splitMode = opts.sessionSplitMode || 'eth_rth';
    const isTfVisible = tf => {
      if (!enabledTfs[tf]) return false;
      if (splitMode === 'full' && (tf === 'ETH' || tf === 'RTH')) return false;
      return true;
    };

    const opacity = Math.max(0.15, Math.min(1, Number(opts.opacity) || 0.78));
    const groupTicks = opts.tickGroup > 0
      ? opts.tickGroup
      : Math.max(1, Math.ceil(2.6 / Math.max(0.1, pxPerTickMain)));
    const rowH = Math.max(1.6, pxPerTickMain * groupTicks - 0.5);

    const sessionProfs = profiles.filter(p => p.tf === 'SESSION' && isTfVisible('SESSION'));
    const activeSessionProf = sessionProfs.length ? sessionProfs[sessionProfs.length - 1] : null;
    const railW = activeSessionProf ? Math.min(Number(opts.rightRailWidthPx) || 74, Math.max(44, plotW * 0.14)) : 0;
    const inlineRightBound = plotRight - (railW > 0 ? railW + 8 : 4);

    // Collect right-side level labels for vertical collision avoidance
    const rightLabels = [];
    const inlineHeaderPlaced = [];

    // 1. Inline period-anchored profiles (4h -> ETH -> RTH -> 1h -> 30m -> 15m)
    const inlineProfs = profiles
      .filter(p => p.tf !== 'SESSION' && isTfVisible(p.tf))
      .sort((a, b) => (this.mtfPalette[a.tf]?.z ?? 9) - (this.mtfPalette[b.tf]?.z ?? 9));

    ctx.save();
    for (const p of inlineProfs) {
      const sLoc = this._lx(p.startBar);
      const eLoc = p.endBar >= 0 ? this._lx(p.endBar) : activeIdx;
      const startI = sLoc >= 0 ? sLoc : 0;
      const endI = eLoc >= 0 ? Math.min(activeIdx, eLoc) : activeIdx;
      if (startI > lastIdx || endI < firstIdx) continue;

      const pal = this.mtfPalette[p.tf] || this.mtfPalette['1h'];
      const originX = Math.max(plotLeft, xOf(Math.max(firstIdx, startI)) - this.barWidth * 0.45);
      const rawEndX = xOf(Math.min(lastIdx, endI)) + this.barWidth * 0.45;
      const endX = Math.min(inlineRightBound, Math.max(originX + 4, rawEndX));
      const spanPx = Math.max(0, endX - originX);

      // Period start hairline divider (subtle, crisp)
      if (startI >= firstIdx && startI <= lastIdx) {
        ctx.strokeStyle = `rgba(${pal.rgb}, ${(0.22 * opacity).toFixed(2)})`;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(originX, plotTop + 2);
        ctx.lineTo(originX, plotBottom - 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Compact non-overlapping period header tag at top of period
        const tag = `${pal.label}${p.isDeveloping ? '·DEV' : ''}`;
        ctx.font = `600 9px ${this.theme.fontMono}`;
        const tw = ctx.measureText(tag).width + 6;
        let hy = plotTop + 11;
        for (let tier = 0; tier < 4; tier++) {
          const clash = inlineHeaderPlaced.some(h => Math.abs(h.y - hy) < 11 && !(originX + tw < h.x - 2 || originX > h.x + h.w + 2));
          if (!clash) break;
          hy += 12;
        }
        if (originX + tw < inlineRightBound) {
          inlineHeaderPlaced.push({ x: originX, y: hy, w: tw });
          ctx.fillStyle = `rgba(9, 14, 34, 0.72)`;
          ctx.fillRect(originX + 1, hy - 8, tw, 11);
          ctx.fillStyle = pal.hex;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, originX + 3, hy - 2.5);
        }
      }

      // Volume + Delta Histograms (width capped to inlineWidthPct of span, max 104px)
      const histW = Math.min(104, spanPx * ((Number(opts.inlineWidthPct) || 38) / 100));
      if ((showVol || showDel) && histW >= 8 && p.rows?.length) {
        const rows = this._groupProfileRows(p.rows, groupTicks);
        let maxV = 1, maxD = 1;
        for (const r of rows) {
          if (r[1] > maxV) maxV = r[1];
          const ad = Math.abs(r[2] || 0);
          if (ad > maxD) maxD = ad;
        }
        const halfH = rowH * 0.5;
        const pocTol = groupTicks * 0.25 * 0.6;
        for (let i = 0; i < rows.length; i++) {
          const [px, vol, delta] = rows[i];
          if (!inRange(px)) continue;
          const yy = yOf(px);
          const bw = (vol / maxV) * histW;
          const isPoc = p.poc > 0 && Math.abs(px - p.poc) <= pocTol;
          const inVa = p.val > 0 && p.vah > 0 && px >= p.val && px <= p.vah;

          if (showVol && bw >= 0.8) {
            const alpha = isPoc ? 0.82 * opacity : inVa ? 0.36 * opacity : 0.16 * opacity;
            ctx.fillStyle = `rgba(${pal.rgb}, ${alpha.toFixed(3)})`;
            ctx.fillRect(originX, yy - halfH, bw, rowH);
          }
          if (showDel && delta !== 0) {
            const dCap = showVol ? Math.min(bw, histW * 0.55) : histW;
            const dw = Math.min(dCap, (Math.abs(delta) / maxD) * histW * 0.55);
            if (dw >= 0.8) {
              ctx.fillStyle = delta > 0
                ? `rgba(${this.theme.bullRgb}, ${(0.56 * opacity).toFixed(3)})`
                : `rgba(${this.theme.bearRgb}, ${(0.56 * opacity).toFixed(3)})`;
              ctx.fillRect(originX, yy - halfH, dw, rowH);
            }
          }
        }
      }

      // Period Key Levels: POC (solid) & VAH/VAL (dashed)
      if (showPoc && p.poc > 0 && inRange(p.poc)) {
        const py = yOf(p.poc);
        ctx.strokeStyle = `rgba(${pal.rgb}, ${(0.92 * opacity).toFixed(2)})`;
        ctx.lineWidth = p.isDeveloping ? 1.6 : 1.3;
        ctx.beginPath();
        ctx.moveTo(originX, py);
        ctx.lineTo(endX, py);
        ctx.stroke();

        if (p.isDeveloping || endI >= lastIdx - 2) {
          rightLabels.push({ y: py, color: pal.hex, text: `${pal.label} POC ${p.poc.toFixed(2)}`, priority: 2 });
        } else if (spanPx >= 46) {
          ctx.font = `600 8.5px ${this.theme.fontMono}`;
          ctx.fillStyle = pal.hex;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`${pal.label} POC`, originX + 3, py - 2);
        }
      }
      if (showVa) {
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = `rgba(${pal.rgb}, ${(0.52 * opacity).toFixed(2)})`;
        ctx.lineWidth = 1;
        if (p.vah > 0 && inRange(p.vah)) {
          const vy = yOf(p.vah);
          ctx.beginPath(); ctx.moveTo(originX, vy); ctx.lineTo(endX, vy); ctx.stroke();
          if (p.isDeveloping) rightLabels.push({ y: vy, color: pal.hex, text: `${pal.label} VAH`, priority: 3 });
        }
        if (p.val > 0 && inRange(p.val)) {
          const vy = yOf(p.val);
          ctx.beginPath(); ctx.moveTo(originX, vy); ctx.lineTo(endX, vy); ctx.stroke();
          if (p.isDeveloping) rightLabels.push({ y: vy, color: pal.hex, text: `${pal.label} VAL`, priority: 3 });
        }
        ctx.setLineDash([]);
      }
    }

    // 2. Causal Virgin POC Extensions per Active Timeframe
    if (showVpoc && vpocs.length) {
      for (const vp of vpocs) {
        if (!isTfVisible(vp.tf) || !inRange(vp.price)) continue;
        const sLoc = this._lx(vp.startBar);
        if (sLoc < 0 || sLoc > activeIdx) continue;
        const fLoc = vp.filledBar >= 0 ? this._lx(vp.filledBar) : -1;
        const stillVirgin = vp.isVirgin || (fLoc >= 0 && fLoc > activeIdx);
        if (!stillVirgin && fLoc >= 0 && fLoc < firstIdx) continue;

        const pal = this.mtfPalette[vp.tf] || this.mtfPalette['1h'];
        const x1 = Math.max(plotLeft, xOf(Math.max(firstIdx, sLoc)));
        const x2 = stillVirgin
          ? inlineRightBound
          : Math.min(inlineRightBound, xOf(Math.min(activeIdx, fLoc)));
        if (x2 <= x1 + 2) continue;

        const py = yOf(vp.price);
        ctx.strokeStyle = stillVirgin
          ? `rgba(${pal.rgb}, ${(0.88 * opacity).toFixed(2)})`
          : `rgba(${pal.rgb}, ${(0.28 * opacity).toFixed(2)})`;
        ctx.lineWidth = stillVirgin ? 1.35 : 0.9;
        ctx.setLineDash(stillVirgin ? [5, 3] : [2, 4]);
        ctx.beginPath();
        ctx.moveTo(x1, py);
        ctx.lineTo(x2, py);
        ctx.stroke();
        ctx.setLineDash([]);

        if (stillVirgin) {
          // Small diamond terminator at right edge
          ctx.fillStyle = pal.hex;
          ctx.beginPath();
          ctx.moveTo(x2, py - 3);
          ctx.lineTo(x2 + 3, py);
          ctx.lineTo(x2, py + 3);
          ctx.lineTo(x2 - 3, py);
          ctx.closePath();
          ctx.fill();
          rightLabels.push({ y: py, color: pal.hex, text: `${pal.label} vPOC ${vp.price.toFixed(2)}`, priority: 1 });
        }
      }
    }

    // 3. Right-Rail Composite Session Profile Dock (just left of DOM ladder / price axis)
    if (activeSessionProf && railW >= 36) {
      const dockRight = plotRight - 2;
      const dockLeft = dockRight - railW;
      // Subtle translucent dock backing lane
      ctx.fillStyle = 'rgba(8, 13, 28, 0.36)';
      ctx.fillRect(dockLeft, plotTop, railW + 2, plotBottom - plotTop);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(dockLeft, plotTop);
      ctx.lineTo(dockLeft, plotBottom);
      ctx.stroke();

      const rows = this._groupProfileRows(activeSessionProf.rows, groupTicks);
      if (rows.length && (showVol || showDel)) {
        let maxV = 1, maxD = 1;
        for (const r of rows) {
          if (r[1] > maxV) maxV = r[1];
          const ad = Math.abs(r[2] || 0);
          if (ad > maxD) maxD = ad;
        }
        const halfH = rowH * 0.5;
        const pocTol = groupTicks * 0.25 * 0.6;
        for (let i = 0; i < rows.length; i++) {
          const [px, vol, delta] = rows[i];
          if (!inRange(px)) continue;
          const yy = yOf(px);
          const bw = (vol / maxV) * (railW - 4);
          const isPoc = activeSessionProf.poc > 0 && Math.abs(px - activeSessionProf.poc) <= pocTol;
          const inVa = activeSessionProf.val > 0 && activeSessionProf.vah > 0 && px >= activeSessionProf.val && px <= activeSessionProf.vah;

          if (showVol && bw >= 0.8) {
            ctx.fillStyle = isPoc
              ? `rgba(255, 209, 102, ${(0.88 * opacity).toFixed(2)})`
              : inVa
                ? `rgba(124, 156, 232, ${(0.46 * opacity).toFixed(2)})`
                : `rgba(110, 128, 162, ${(0.24 * opacity).toFixed(2)})`;
            ctx.fillRect(dockRight - bw, yy - halfH, bw, rowH);
          }
          if (showDel && delta !== 0) {
            const dCap = showVol ? Math.min(bw, railW * 0.52) : (railW - 4);
            const dw = Math.min(dCap, (Math.abs(delta) / maxD) * (railW * 0.52));
            if (dw >= 0.8) {
              ctx.fillStyle = delta > 0
                ? `rgba(${this.theme.bullRgb}, ${(0.64 * opacity).toFixed(2)})`
                : `rgba(${this.theme.bearRgb}, ${(0.64 * opacity).toFixed(2)})`;
              ctx.fillRect(dockRight - dw, yy - halfH, dw, rowH);
            }
          }
        }
      }

      // Composite POC & VAH/VAL highlights across dock
      if (showPoc && activeSessionProf.poc > 0 && inRange(activeSessionProf.poc)) {
        const py = yOf(activeSessionProf.poc);
        ctx.strokeStyle = `rgba(255, 209, 102, ${(0.95 * opacity).toFixed(2)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(dockLeft, py); ctx.lineTo(dockRight, py); ctx.stroke();
        rightLabels.push({ y: py, color: '#ffd166', text: `SESS POC ${activeSessionProf.poc.toFixed(2)}`, priority: 0 });
      }
      if (showVa) {
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = `rgba(142, 202, 230, ${(0.62 * opacity).toFixed(2)})`;
        ctx.lineWidth = 1;
        if (activeSessionProf.vah > 0 && inRange(activeSessionProf.vah)) {
          const vy = yOf(activeSessionProf.vah);
          ctx.beginPath(); ctx.moveTo(dockLeft, vy); ctx.lineTo(dockRight, vy); ctx.stroke();
        }
        if (activeSessionProf.val > 0 && inRange(activeSessionProf.val)) {
          const vy = yOf(activeSessionProf.val);
          ctx.beginPath(); ctx.moveTo(dockLeft, vy); ctx.lineTo(dockRight, vy); ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // Compact dock header label
      ctx.font = `700 8.5px ${this.theme.fontMono}`;
      ctx.fillStyle = 'rgba(255, 209, 102, 0.85)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      const netD = activeSessionProf.netDelta || 0;
      const dStr = `${netD >= 0 ? '+' : ''}${Math.abs(netD) >= 1000 ? (netD / 1000).toFixed(1) + 'k' : netD}`;
      ctx.fillText(`SESS Δ${dStr}`, dockRight - 3, plotTop + 4);
    }

    // 4. Vertical Collision-Avoidance Label Stack along inlineRightBound
    this._drawMtfLevelLabels(ctx, rightLabels, inlineRightBound - 4, plotTop + 14, plotBottom - 12);
    ctx.restore();
  }

  _drawMtfLevelLabels(ctx, labels, anchorX, minY, maxY) {
    if (!labels.length) return;
    // Deduplicate identical labels and prioritize key POC/vPOCs
    const sorted = labels
      .slice()
      .sort((a, b) => a.y - b.y || a.priority - b.priority)
      .slice(0, 18);

    const minGap = 13;
    const placed = [];
    for (const item of sorted) {
      let y = Math.max(minY, Math.min(maxY, item.y));
      for (const prev of placed) {
        if (Math.abs(y - prev.drawY) < minGap) {
          y = prev.drawY + minGap;
        }
      }
      if (y > maxY) continue;
      placed.push({ ...item, drawY: y });
    }

    ctx.font = `600 9px ${this.theme.fontMono}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const p of placed) {
      const tw = ctx.measureText(p.text).width + 8;
      // Subtle translucent dark strip behind text for high contrast without pill clutter
      ctx.fillStyle = 'rgba(9, 14, 34, 0.82)';
      ctx.fillRect(anchorX - tw, p.drawY - 5.5, tw, 11);
      ctx.fillStyle = p.color;
      ctx.fillRect(anchorX - tw, p.drawY - 5.5, 2, 11);
      ctx.fillText(p.text, anchorX - 3, p.drawY + 0.5);
      // Thin leader line if label was vertically nudged
      if (Math.abs(p.drawY - p.y) >= 3) {
        ctx.strokeStyle = p.color;
        ctx.globalAlpha = 0.42;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(anchorX, p.drawY);
        ctx.lineTo(anchorX + 4, p.y);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
  }

  // ==================== CUSTOM INDICATOR ENGINE HOOKS & RENDERERS ====================
  setCustomIndicators(list) {
    this.customIndicators = Array.isArray(list) ? list : [];
    this._indCache = null;
    this.requestDraw();
  }

  setPriorSessionSummary(summary) {
    this.priorSessionSummary = summary || null;
    this._indCache = null;
    this.requestDraw();
  }

  setAvwapAnchorMode(uidOrNull) {
    this.avwapAnchorTargetUid = uidOrNull || null;
    this.canvas.style.cursor = this.avwapAnchorTargetUid ? 'cell' : 'crosshair';
    this.requestDraw();
  }

  _getIndicatorsData(activeIdx) {
    const engine = window.BrainIndicatorsEngine;
    const frames = this.session?.frames;
    if (!engine || !frames?.length || !this.customIndicators?.length) return null;
    const enabled = this.customIndicators.filter(i => i && i.enabled && i.visible !== false);
    if (!enabled.length) return null;
    const idx = Math.max(0, Math.min(frames.length - 1, activeIdx ?? (frames.length - 1)));
    const pKey = this.priorSessionSummary
      ? `${this.priorSessionSummary.date || ''}:${this.priorSessionSummary.high}:${this.priorSessionSummary.low}`
      : 'none';
    const rawFrames = this._rawSession?.frames;
    const key = `${this.session?.date || ''}|${this.chartTimeframe}|${frames.length}|${rawFrames?.length || 0}|${idx}|${pKey}|${JSON.stringify(enabled)}`;
    if (this._indCache && this._indCache.key === key) return this._indCache.data;
    const data = engine.computeSessionIndicators(frames, enabled, {
      maxIdx: idx,
      priorSession: this.priorSessionSummary,
      rawFrames,
      rawToView: this._rawIdxToAggIdx,
      chartTimeframe: this.chartTimeframe
    });
    this._indCache = { key, data };
    return data;
  }

  getIndicatorLegendValues(localIdx) {
    const frames = this.session?.frames;
    const engine = window.BrainIndicatorsEngine;
    if (!engine || !frames?.length || !this.customIndicators?.length) return [];
    const idx = Math.max(0, Math.min(frames.length - 1, localIdx ?? this.replayIndex));
    const state = this._getIndicatorsData(idx);
    const out = [];
    for (const inst of this.customIndicators) {
      if (!inst || !inst.enabled) continue;
      const def = engine.INDICATOR_BY_ID.get(inst.id);
      if (!def) continue;
      const p = inst.params || {};
      const dp = def.defaultParams || {};
      const color = p.color || p.colorBull || p.bullColor || p.colorBasis || p.color1 || p.colorMacd || p.macdColor || p.colorAtr || p.atrColor || p.colorHigh || p.colorBb || dp.color || dp.colorBull || dp.colorBasis || dp.color1 || dp.colorMacd || dp.colorAtr || dp.colorHigh || dp.colorBb || '#60a5fa';
      const tfTag = (p.timeframe && p.timeframe !== 'chart') ? ` [${p.timeframe}]` : '';
      const baseLabel = (def.shortName || def.name) + tfTag;
      if (inst.visible === false) {
        out.push({ uid: inst.uid, id: inst.id, label: baseLabel, color, visible: false, valueText: 'Hidden' });
        continue;
      }
      const item = state?.byUid?.get(inst.uid || inst.id);
      const d = item?.data;
      let valueText = '';
      if (d) {
        switch (inst.id) {
          case 'fvg': {
            const active = (d.zones || []).filter(z => !z.mitigated && z.createdBar <= idx).length;
            valueText = `${active} active`;
            break;
          }
          case 'orderBlocks': {
            const active = (d.zones || []).filter(z => !z.mitigated && z.createdBar <= idx).length;
            valueText = `${active} active`;
            break;
          }
          case 'liqSweeps': {
            const activePools = (d.pools || []).filter(pl => pl.confirmBar <= idx && (pl.endBar < 0 || pl.endBar > idx)).length;
            valueText = `${activePools} pools · ${(d.sweeps || []).filter(s => s.bar <= idx).length} swp`;
            break;
          }
          case 'bigPrints': {
            const near = (d.bubbles || []).filter(b => b.bar <= idx);
            const lastB = near[near.length - 1];
            valueText = lastB ? `${lastB.size} @ ${lastB.price.toFixed(2)}` : `${near.length}`;
            break;
          }
          case 'edgeExhaustion': {
            const cnt = (d.flags || []).filter(f => f.bar <= idx).length;
            valueText = `${cnt} flags`;
            break;
          }
          case 'bollinger': {
            const m = d.basis?.[idx], pb = d.pctB?.[idx];
            valueText = Number.isFinite(m) ? `${m.toFixed(2)}${Number.isFinite(pb) ? ` · ${Math.round(pb * 100)}%B` : ''}` : '—';
            break;
          }
          case 'maRibbon': {
            const v1 = d.ma1?.[idx], v2 = d.ma2?.[idx];
            valueText = Number.isFinite(v1) ? `${v1.toFixed(2)}${Number.isFinite(v2) ? ' / ' + v2.toFixed(2) : ''}` : '—';
            break;
          }
          case 'vwapBands': {
            const vw = d.vwap?.[idx];
            valueText = Number.isFinite(vw) ? vw.toFixed(2) : '—';
            break;
          }
          case 'anchoredVwap': {
            const av = d.line?.[idx];
            if (inst.params?.anchorMode === 'customBar' && d.anchorIdx < 0) valueText = 'Pick anchor';
            else valueText = Number.isFinite(av) ? av.toFixed(2) : 'Pre-anchor';
            break;
          }
          case 'ttmSqueeze': {
            valueText = d.squeezeOn?.[idx] ? 'SQZ ON' : (d.fireSide?.[idx] ? 'FIRE' : 'OFF');
            break;
          }
          case 'supertrend': {
            const st = d.line?.[idx], tr = d.trend?.[idx];
            valueText = Number.isFinite(st) ? `${st.toFixed(2)} ${tr > 0 ? '↑' : '↓'}` : '—';
            break;
          }
          case 'initialBalance':
          case 'orb':
          case 'overnightRange': {
            const seg = (d.segments || []).slice().reverse().find(s => s.startBar <= idx);
            valueText = seg ? `${seg.high.toFixed(2)} / ${seg.low.toFixed(2)}` : 'Pending';
            break;
          }
          case 'priorDayLevels': {
            valueText = d.available ? `${d.high.toFixed(2)} / ${d.low.toFixed(2)}` : 'N/A (1 session)';
            break;
          }
          case 'rsi': {
            const rv = d.rsi?.[idx];
            valueText = Number.isFinite(rv) ? rv.toFixed(1) : '—';
            break;
          }
          case 'macd': {
            const mv = d.macd?.[idx], hv = d.hist?.[idx];
            valueText = Number.isFinite(mv) ? `${mv.toFixed(2)} (${hv >= 0 ? '+' : ''}${Number.isFinite(hv) ? hv.toFixed(2) : '—'})` : '—';
            break;
          }
          case 'atrTape': {
            const av = d.atr?.[idx], rv = d.relVol?.[idx];
            valueText = Number.isFinite(av) ? `${av.toFixed(2)} · ${Number.isFinite(rv) ? rv.toFixed(1) + 'x' : '—'}` : '—';
            break;
          }
        }
      }
      out.push({
        uid: inst.uid || inst.id,
        id: inst.id,
        label: baseLabel,
        color,
        visible: true,
        valueText
      });
    }
    return out;
  }

  _hexToRgba(hex, alpha = 1) {
    if (!hex || typeof hex !== 'string') return `rgba(96, 165, 250, ${alpha})`;
    if (hex.startsWith('rgba') || hex.startsWith('rgb')) return hex;
    let c = hex.replace('#', '').trim();
    if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    if (c.length !== 6) return `rgba(96, 165, 250, ${alpha})`;
    const r = parseInt(c.slice(0, 2), 16);
    const g = parseInt(c.slice(2, 4), 16);
    const b = parseInt(c.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  _drawSeriesArray(ctx, arr, firstIdx, lastIdx, xOf, yOf, color, lineWidth = 1.4, dash = []) {
    if (!arr) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.beginPath();
    let started = false;
    const end = Math.min(lastIdx, arr.length - 1);
    for (let i = Math.max(0, firstIdx); i <= end; i++) {
      const v = arr[i];
      if (!Number.isFinite(v)) { started = false; continue; }
      const x = xOf(i), y = yOf(v);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawHLevelLine(ctx, x0, x1, price, color, label, yOf, inRange, dash = [], lineWidth = 1, alpha = 0.88) {
    if (!Number.isFinite(price) || !inRange(price) || x1 <= x0) return;
    const yy = Math.round(yOf(price)) + 0.5;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x0, yy);
    ctx.lineTo(x1, yy);
    ctx.stroke();
    ctx.setLineDash([]);
    if (label && (x1 - x0) >= 36) {
      ctx.font = `600 9.5px ${this.theme.fontMono}`;
      ctx.fillStyle = color;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(label, x1 - 4, yy - 2);
    }
    ctx.restore();
  }

  _drawIndicatorOverlaysUnder(ctx, indState, frames, firstIdx, lastIdx, activeIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange) {
    const halfW = this.barWidth * 0.5;
    for (const item of indState.overlays) {
      const { id, params, data } = item;
      if (!data) continue;
      const tfBadge = (params.timeframe && params.timeframe !== 'chart') ? ` ${params.timeframe}` : '';

      if (id === 'fvg') {
        const bullC = params.colorBull || params.bullColor || '#10b981';
        const bearC = params.colorBear || params.bearColor || '#f43f5e';
        const invC = params.colorInv || params.invColor || '#a855f7';
        const showInv = params.enableInversion ?? params.showInversion ?? true;
        const baseAlpha = Math.max(0.04, Math.min(0.5, Number(params.opacity) || 0.16));
        for (const z of data.zones || []) {
          if (z.createdBar > activeIdx) continue;
          if (z.mitigated && z.endBar >= 0 && z.endBar < firstIdx) continue;
          if (z.inverted && !showInv && z.invertedBar >= 0 && z.invertedBar < firstIdx) continue;
          if (!inRange(z.low) && !inRange(z.high)) continue;
          const x0 = Math.max(plotLeft, xOf(Math.max(firstIdx, z.startBar)) - halfW);
          const endB = (z.endBar >= 0 && z.endBar <= activeIdx) ? z.endBar : activeIdx;
          const x1 = Math.min(plotRight, xOf(Math.min(lastIdx, endB)) + halfW);
          if (x1 <= x0) continue;
          const yTop = yOf(z.high), yBot = yOf(z.low);
          const col = z.inverted ? invC : (z.dir > 0 ? bullC : bearC);
          const alpha = z.mitigated ? baseAlpha * 0.35 : baseAlpha;
          ctx.save();
          ctx.fillStyle = this._hexToRgba(col, alpha);
          ctx.fillRect(x0, yTop, x1 - x0, Math.max(2, yBot - yTop));
          ctx.strokeStyle = this._hexToRgba(col, z.mitigated ? 0.25 : 0.65);
          ctx.lineWidth = 1;
          ctx.setLineDash(z.inverted ? [3, 2] : []);
          ctx.strokeRect(x0, yTop, x1 - x0, Math.max(2, yBot - yTop));
          const yMid = yOf(z.mid);
          ctx.setLineDash([2, 3]);
          ctx.strokeStyle = this._hexToRgba(col, 0.45);
          ctx.beginPath(); ctx.moveTo(x0, yMid); ctx.lineTo(x1, yMid); ctx.stroke();
          if ((x1 - x0) >= 42 && (yBot - yTop) >= 9) {
            ctx.font = `600 8.5px ${this.theme.fontMono}`;
            ctx.fillStyle = col;
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            const tag = `${z.inverted ? 'IFVG' : 'FVG'}${z.dir > 0 ? '+' : '-'}${tfBadge}`;
            ctx.fillText(tag, x1 - 4, yMid);
          }
          ctx.restore();
        }
      } else if (id === 'orderBlocks') {
        const bullC = params.colorBull || params.bullColor || '#22c55e';
        const bearC = params.colorBear || params.bearColor || '#ef4444';
        const brkC = params.colorBreaker || params.breakerColor || '#f59e0b';
        const baseAlpha = Math.max(0.04, Math.min(0.5, Number(params.opacity) || 0.14));
        for (const z of data.zones || []) {
          if (z.createdBar > activeIdx) continue;
          if (z.mitigated && z.endBar >= 0 && z.endBar < firstIdx) continue;
          if (!inRange(z.low) && !inRange(z.high)) continue;
          const x0 = Math.max(plotLeft, xOf(Math.max(firstIdx, z.startBar)) - halfW);
          const endB = (z.endBar >= 0 && z.endBar <= activeIdx) ? z.endBar : activeIdx;
          const x1 = Math.min(plotRight, xOf(Math.min(lastIdx, endB)) + halfW);
          if (x1 <= x0) continue;
          const yTop = yOf(z.high), yBot = yOf(z.low);
          const col = z.isBreaker ? brkC : (z.dir > 0 ? bullC : bearC);
          ctx.save();
          ctx.fillStyle = this._hexToRgba(col, z.mitigated ? baseAlpha * 0.35 : baseAlpha);
          ctx.fillRect(x0, yTop, x1 - x0, Math.max(2, yBot - yTop));
          ctx.strokeStyle = this._hexToRgba(col, z.mitigated ? 0.25 : 0.72);
          ctx.lineWidth = 1.1;
          ctx.setLineDash(z.isBreaker ? [4, 2] : []);
          ctx.strokeRect(x0, yTop, x1 - x0, Math.max(2, yBot - yTop));
          if ((x1 - x0) >= 38 && (yBot - yTop) >= 9) {
            ctx.font = `700 8.5px ${this.theme.fontMono}`;
            ctx.fillStyle = col;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const tag = `${z.isBreaker ? 'BRK' : 'OB'}${z.dir > 0 ? '+' : '-'}${tfBadge}`;
            ctx.fillText(tag, x0 + 4, yTop + 2);
          }
          ctx.restore();
        }
      } else if (id === 'liqSweeps') {
        const eqhC = params.colorHigh || params.eqhColor || '#fb7185';
        const eqlC = params.colorLow || params.eqlColor || '#38bdf8';
        for (const p of data.pools || []) {
          if (p.confirmBar > activeIdx) continue;
          if (p.endBar >= 0 && p.endBar < firstIdx) continue;
          if (!inRange(p.price)) continue;
          const x0 = Math.max(plotLeft, xOf(Math.max(firstIdx, p.startBar)));
          const endB = (p.endBar >= 0 && p.endBar <= activeIdx) ? p.endBar : activeIdx;
          const x1 = Math.min(plotRight, xOf(Math.min(lastIdx, endB)) + halfW);
          const col = p.dir < 0 ? eqhC : eqlC;
          this._drawHLevelLine(ctx, x0, x1, p.price, col, (p.dir < 0 ? 'EQH' : 'EQL') + tfBadge, yOf, inRange, [2, 3], 1.1, p.endBar >= 0 ? 0.35 : 0.85);
        }
      } else if (id === 'initialBalance' || id === 'orb' || id === 'overnightRange') {
        const hiC = id === 'initialBalance' ? (params.colorHigh || params.hiColor || '#38bdf8') : id === 'orb' ? (params.colorHigh || params.hiColor || '#22d3ee') : (params.colorHigh || params.hiColor || '#f59e0b');
        const loC = id === 'initialBalance' ? (params.colorLow || params.loColor || '#f59e0b') : id === 'orb' ? (params.colorLow || params.loColor || '#fb7185') : (params.colorLow || params.loColor || '#818cf8');
        const tagPrefix = id === 'initialBalance' ? 'IB' : id === 'orb' ? 'ORB' : 'ON';
        for (const seg of data.segments || []) {
          if (seg.startBar > activeIdx || seg.endBar < firstIdx) continue;
          const x0 = Math.max(plotLeft, xOf(Math.max(firstIdx, seg.startBar)) - halfW);
          const lockX = Math.min(plotRight, xOf(Math.min(lastIdx, seg.lockBar)) + halfW);
          const x1 = Math.min(plotRight, xOf(Math.min(lastIdx, Math.min(activeIdx, seg.endBar))) + halfW);
          if (x1 <= x0) continue;
          if (lockX > x0 && (inRange(seg.high) || inRange(seg.low))) {
            ctx.save();
            ctx.fillStyle = this._hexToRgba(hiC, 0.06);
            const yt = yOf(seg.high), yb = yOf(seg.low);
            ctx.fillRect(x0, yt, lockX - x0, Math.max(2, yb - yt));
            ctx.restore();
          }
          this._drawHLevelLine(ctx, x0, x1, seg.high, hiC, `${tagPrefix}H ${seg.high.toFixed(2)}`, yOf, inRange, [], 1.3, 0.9);
          this._drawHLevelLine(ctx, x0, x1, seg.low, loC, `${tagPrefix}L ${seg.low.toFixed(2)}`, yOf, inRange, [], 1.3, 0.9);
          if ((id === 'initialBalance' && params.showMid !== false) || (id === 'overnightRange' && params.showMid !== false)) {
            this._drawHLevelLine(ctx, x0, x1, seg.mid, '#94a3b8', `${tagPrefix}Mid`, yOf, inRange, [3, 3], 1.0, 0.65);
          }
          if (id === 'initialBalance' && seg.locked) {
            if (params.showExt15 ?? params.showExtensions ?? true) {
              this._drawHLevelLine(ctx, lockX, x1, seg.ext15Hi, hiC, 'IB 1.5x', yOf, inRange, [4, 4], 1.0, 0.48);
              this._drawHLevelLine(ctx, lockX, x1, seg.ext15Lo, loC, 'IB -1.5x', yOf, inRange, [4, 4], 1.0, 0.48);
            }
            if (params.showExt20 ?? params.showExtensions ?? true) {
              this._drawHLevelLine(ctx, lockX, x1, seg.ext20Hi, hiC, 'IB 2.0x', yOf, inRange, [2, 4], 0.9, 0.36);
              this._drawHLevelLine(ctx, lockX, x1, seg.ext20Lo, loC, 'IB -2.0x', yOf, inRange, [2, 4], 0.9, 0.36);
            }
          }
        }
      } else if (id === 'priorDayLevels' && data.available) {
        const pdhC = params.colorHigh || params.pdhColor || '#f43f5e';
        const pdlC = params.colorLow || params.pdlColor || '#10b981';
        const pdcC = params.colorClose || params.pdcColor || '#cbd5e1';
        this._drawHLevelLine(ctx, plotLeft, plotRight, data.high, pdhC, `PDH ${data.high.toFixed(2)}`, yOf, inRange, [6, 3], 1.35, 0.88);
        this._drawHLevelLine(ctx, plotLeft, plotRight, data.low, pdlC, `PDL ${data.low.toFixed(2)}`, yOf, inRange, [6, 3], 1.35, 0.88);
        if ((params.showClose ?? params.showPdc ?? true) && Number.isFinite(data.close)) {
          this._drawHLevelLine(ctx, plotLeft, plotRight, data.close, pdcC, `PDC ${data.close.toFixed(2)}`, yOf, inRange, [2, 3], 1.05, 0.68);
        }
      } else if (id === 'vwapBands') {
        const col = params.color || '#38bdf8';
        const b1 = params.color1 || params.band1Color || '#60a5fa';
        const b2 = params.color2 || params.band2Color || '#a78bfa';
        if (params.fillBands !== false && params.show1 !== false) {
          ctx.save();
          ctx.fillStyle = this._hexToRgba(b1, 0.06);
          ctx.beginPath();
          let started = false;
          const end = Math.min(lastIdx, (data.upper1?.length || 0) - 1);
          const validX = [];
          for (let i = Math.max(0, firstIdx); i <= end; i++) {
            if (!Number.isFinite(data.upper1[i]) || !Number.isFinite(data.lower1[i])) continue;
            const x = xOf(i);
            if (!started) { ctx.moveTo(x, yOf(data.upper1[i])); started = true; }
            else ctx.lineTo(x, yOf(data.upper1[i]));
            validX.push([x, yOf(data.lower1[i])]);
          }
          for (let k = validX.length - 1; k >= 0; k--) ctx.lineTo(validX[k][0], validX[k][1]);
          if (validX.length > 1) { ctx.closePath(); ctx.fill(); }
          ctx.restore();
        }

        this._drawSeriesArray(ctx, data.vwap, firstIdx, lastIdx, xOf, yOf, col, 1.7, []);
        if (params.show1 !== false) {
          this._drawSeriesArray(ctx, data.upper1, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(b1, 0.72), 1.0, [4, 3]);
          this._drawSeriesArray(ctx, data.lower1, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(b1, 0.72), 1.0, [4, 3]);
        }
        if (params.show2 !== false) {
          this._drawSeriesArray(ctx, data.upper2, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(b2, 0.65), 1.0, [2, 3]);
          this._drawSeriesArray(ctx, data.lower2, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(b2, 0.65), 1.0, [2, 3]);
        }
        if (params.show3 !== false) {
          this._drawSeriesArray(ctx, data.upper3, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(b2, 0.42), 0.9, [2, 5]);
          this._drawSeriesArray(ctx, data.lower3, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(b2, 0.42), 0.9, [2, 5]);
        }
      } else if (id === 'anchoredVwap') {
        const col = params.color || '#e879f9';
        this._drawSeriesArray(ctx, data.line, firstIdx, lastIdx, xOf, yOf, col, 1.75, []);
        if (params.showBands !== false) {
          this._drawSeriesArray(ctx, data.upper, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(col, 0.55), 1.0, [3, 3]);
          this._drawSeriesArray(ctx, data.lower, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(col, 0.55), 1.0, [3, 3]);
        }
        const avLast = data.line?.[activeIdx];
        if (Number.isFinite(avLast) && inRange(avLast)) {
          ctx.save();
          ctx.font = `600 9.5px ${this.theme.fontMono}`;
          ctx.fillStyle = col;
          ctx.textAlign = 'right';
          ctx.fillText(`AVWAP ${avLast.toFixed(2)}`, plotRight - 4, yOf(avLast) - 5);
          ctx.restore();
        }
      } else if (id === 'bollinger') {
        const basisC = params.colorBasis || '#60a5fa';
        const bandC = params.colorBand || '#38bdf8';
        if (params.fillBands !== false) {
          ctx.save();
          ctx.fillStyle = this._hexToRgba(bandC, 0.065);
          ctx.beginPath();
          let started = false;
          const end = Math.min(lastIdx, (data.upper?.length || 0) - 1);
          const lowerPts = [];
          for (let i = Math.max(0, firstIdx); i <= end; i++) {
            if (!Number.isFinite(data.upper[i]) || !Number.isFinite(data.lower[i])) continue;
            const x = xOf(i);
            if (!started) { ctx.moveTo(x, yOf(data.upper[i])); started = true; }
            else ctx.lineTo(x, yOf(data.upper[i]));
            lowerPts.push([x, yOf(data.lower[i])]);
          }
          for (let k = lowerPts.length - 1; k >= 0; k--) ctx.lineTo(lowerPts[k][0], lowerPts[k][1]);
          if (lowerPts.length > 1) { ctx.closePath(); ctx.fill(); }
          ctx.restore();
        }
        this._drawSeriesArray(ctx, data.upper, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(bandC, 0.85), 1.25, []);
        this._drawSeriesArray(ctx, data.lower, firstIdx, lastIdx, xOf, yOf, this._hexToRgba(bandC, 0.85), 1.25, []);
        this._drawSeriesArray(ctx, data.basis, firstIdx, lastIdx, xOf, yOf, basisC, 1.35, [4, 3]);
        const bbMid = data.basis?.[activeIdx];
        if (Number.isFinite(bbMid) && inRange(bbMid)) {
          ctx.save();
          ctx.font = `600 9px ${this.theme.fontMono}`;
          ctx.fillStyle = basisC;
          ctx.textAlign = 'right';
          ctx.fillText(`BB(${params.length ?? params.period ?? 20},${params.mult ?? params.stdDev ?? 2})${tfBadge} ${bbMid.toFixed(2)}`, plotRight - 4, yOf(bbMid) - 5);
          ctx.restore();
        }
      } else if (id === 'maRibbon') {
        if (params.show1 !== false) this._drawSeriesArray(ctx, data.ma1, firstIdx, lastIdx, xOf, yOf, params.color1 || '#38bdf8', 1.35, []);
        if (params.show2 !== false) this._drawSeriesArray(ctx, data.ma2, firstIdx, lastIdx, xOf, yOf, params.color2 || '#f59e0b', 1.4, []);
        if (params.show3 !== false && data.ma3) this._drawSeriesArray(ctx, data.ma3, firstIdx, lastIdx, xOf, yOf, params.color3 || '#a78bfa', 1.5, []);
        if (params.show4 !== false && data.ma4) this._drawSeriesArray(ctx, data.ma4, firstIdx, lastIdx, xOf, yOf, params.color4 || '#94a3b8', 1.7, [5, 3]);
      } else if (id === 'ttmSqueeze' && params.showBands !== false) {
        const bbC = this._hexToRgba(params.colorBb || '#38bdf8', 0.58);
        this._drawSeriesArray(ctx, data.bbUpper, firstIdx, lastIdx, xOf, yOf, bbC, 1.0, []);
        this._drawSeriesArray(ctx, data.bbLower, firstIdx, lastIdx, xOf, yOf, bbC, 1.0, []);
        if (params.showKeltner !== false) {
          const kcC = this._hexToRgba(params.colorKc || '#f59e0b', 0.5);
          this._drawSeriesArray(ctx, data.kcUpper, firstIdx, lastIdx, xOf, yOf, kcC, 1.0, [4, 3]);
          this._drawSeriesArray(ctx, data.kcLower, firstIdx, lastIdx, xOf, yOf, kcC, 1.0, [4, 3]);
        }
      } else if (id === 'supertrend') {
        const bullC = params.colorBull || params.bullColor || '#10b981';
        const bearC = params.colorBear || params.bearColor || '#f43f5e';
        const doFill = params.showFill !== false;
        const end = Math.min(lastIdx, (data.line?.length || 0) - 1);
        ctx.save();
        ctx.lineWidth = 1.9;
        for (let i = Math.max(1, firstIdx + 1); i <= end; i++) {
          const v0 = data.line[i - 1], v1 = data.line[i];
          if (!Number.isFinite(v0) || !Number.isFinite(v1)) continue;
          const tr = data.trend[i];
          const col = tr >= 0 ? bullC : bearC;
          const x0 = xOf(i - 1), x1 = xOf(i);
          if (tr === data.trend[i - 1]) {
            if (doFill) {
              ctx.fillStyle = this._hexToRgba(col, 0.06);
              const hl0 = (frames[i - 1].bar[2] + frames[i - 1].bar[3]) * 0.5;
              const hl1 = (frames[i].bar[2] + frames[i].bar[3]) * 0.5;
              ctx.beginPath();
              ctx.moveTo(x0, yOf(v0));
              ctx.lineTo(x1, yOf(v1));
              ctx.lineTo(x1, yOf(hl1));
              ctx.lineTo(x0, yOf(hl0));
              ctx.closePath();
              ctx.fill();
            }
            ctx.strokeStyle = col;
            ctx.beginPath();
            ctx.moveTo(x0, yOf(v0));
            ctx.lineTo(x1, yOf(v1));
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }
  }

  _drawIndicatorOverlaysOver(ctx, indState, frames, firstIdx, lastIdx, activeIdx, xOf, yOf, plotLeft, plotRight, plotTop, plotBottom, inRange, signalStacker) {
    for (const item of indState.overlays) {
      const { id, params, data } = item;
      if (!data) continue;
      const tfBadge = (params.timeframe && params.timeframe !== 'chart') ? ` ${params.timeframe}` : '';

      if (id === 'anchoredVwap' && data.anchorIdx >= firstIdx && data.anchorIdx <= activeIdx) {
        const ax = xOf(data.anchorIdx);
        const ay = yOf(data.line[data.anchorIdx] || frames[data.anchorIdx]?.bar?.[4] || 0);
        const col = params.color || '#e879f9';
        ctx.save();
        ctx.fillStyle = col;
        ctx.strokeStyle = '#090e22';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(ax, ay, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else if (id === 'bigPrints') {
        const bullC = params.colorBull || params.bullColor || '#22c55e';
        const bearC = params.colorBear || params.bearColor || '#ef4444';
        const scale = Math.max(0.4, Math.min(2.5, Number(params.bubbleScale) || 1));
        for (const b of data.bubbles || []) {
          if (b.bar < firstIdx || b.bar > activeIdx || b.bar > lastIdx) continue;
          if (!inRange(b.price)) continue;
          const bx = xOf(b.bar), by = yOf(b.price);
          const r = Math.max(5, Math.min(22, (4.5 + Math.sqrt(b.size) * 0.42) * scale));
          const col = b.side > 0 ? bullC : bearC;
          ctx.save();
          ctx.fillStyle = this._hexToRgba(col, 0.28);
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(bx, by, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          if (r >= 9) {
            ctx.font = `700 8.5px ${this.theme.fontMono}`;
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(b.size >= 1000 ? (b.size / 1000).toFixed(1) + 'k' : String(b.size), bx, by + 0.5);
          }
          ctx.restore();
        }
      } else if (id === 'edgeExhaustion') {
        const bullC = params.colorBull || '#10b981';
        const bearC = params.colorBear || '#f43f5e';
        for (const fl of data.flags || []) {
          if (fl.bar < firstIdx || fl.bar > activeIdx || fl.bar > lastIdx) continue;
          if (!inRange(fl.price)) continue;
          const fx = xOf(fl.bar), fy = yOf(fl.price) + (fl.side > 0 ? 7 : -7);
          const col = fl.side > 0 ? bullC : bearC;
          ctx.save();
          ctx.fillStyle = col;
          ctx.font = `700 8.5px ${this.theme.fontMono}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = fl.side > 0 ? 'top' : 'bottom';
          ctx.fillText(fl.side > 0 ? '▲0P' : '▼0P', fx, fy);
          ctx.restore();
        }
      } else if (id === 'liqSweeps') {
        const eqhC = params.colorHigh || params.eqhColor || '#fb7185';
        const eqlC = params.colorLow || params.eqlColor || '#38bdf8';
        for (const sw of data.sweeps || []) {
          if (sw.bar < firstIdx || sw.bar > activeIdx || sw.bar > lastIdx) continue;
          if (!inRange(sw.price)) continue;
          const col = sw.side > 0 ? eqlC : eqhC;
          const bx = xOf(sw.bar);
          const placed = signalStacker?.place
            ? signalStacker.place(sw.bar, sw.side > 0 ? 'below' : 'above', 34, 13)
            : null;
          const by = placed ? placed.cy : (yOf(sw.price) + (sw.side > 0 ? 12 : -12));
          ctx.save();
          ctx.fillStyle = col;
          ctx.font = `700 9px ${this.theme.fontMono}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText((sw.side > 0 ? '▲SWP' : '▼SWP') + tfBadge, bx, by);
          ctx.restore();
        }
      } else if (id === 'bollinger') {
        const bandC = params.colorBand || '#38bdf8';
        const end = Math.min(lastIdx, activeIdx, (data.breakSide?.length || 0) - 1);
        ctx.save();
        ctx.font = `700 8.5px ${this.theme.fontMono}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = Math.max(0, firstIdx); i <= end; i++) {
          const brk = data.breakSide[i];
          if (!brk) continue;
          const xx = xOf(i);
          const placed = signalStacker?.place
            ? signalStacker.place(i, brk > 0 ? 'above' : 'below', 28, 12)
            : null;
          const by = placed ? placed.cy : (yOf(brk > 0 ? frames[i].bar[2] : frames[i].bar[3]) + (brk > 0 ? -10 : 10));
          ctx.fillStyle = brk > 0 ? '#10b981' : (bandC || '#f43f5e');
          ctx.fillText(brk > 0 ? 'BB▲' : 'BB▼', xx, by);
        }
        ctx.restore();
      } else if (id === 'ttmSqueeze') {
        const sqC = params.colorSqueeze || params.squeezeColor || '#ef4444';
        const fireC = params.colorFire || params.fireColor || '#22c55e';
        const dotY = plotBottom - 7;
        const end = Math.min(lastIdx, (data.squeezeOn?.length || 0) - 1);
        ctx.save();
        for (let i = Math.max(0, firstIdx); i <= end; i++) {
          const xx = xOf(i);
          ctx.fillStyle = data.squeezeOn[i] ? sqC : 'rgba(148, 163, 184, 0.35)';
          ctx.beginPath();
          ctx.arc(xx, dotY, data.squeezeOn[i] ? 2.6 : 1.7, 0, Math.PI * 2);
          ctx.fill();
          if (data.fireSide[i] !== 0) {
            const side = data.fireSide[i];
            const placed = signalStacker?.place
              ? signalStacker.place(i, side > 0 ? 'below' : 'above', 34, 13)
              : null;
            const by = placed ? placed.cy : (yOf(side > 0 ? frames[i].bar[3] : frames[i].bar[2]) + (side > 0 ? 12 : -12));
            ctx.fillStyle = side > 0 ? fireC : '#f43f5e';
            ctx.font = `700 9px ${this.theme.fontMono}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(side > 0 ? 'SQZ▲' : 'SQZ▼', xx, by);
          }
        }
        ctx.restore();
      } else if (id === 'supertrend') {
        const bullC = params.colorBull || params.bullColor || '#10b981';
        const bearC = params.colorBear || params.bearColor || '#f43f5e';
        const end = Math.min(lastIdx, (data.flip?.length || 0) - 1);
        ctx.save();
        ctx.font = `700 9px ${this.theme.fontMono}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = Math.max(0, firstIdx); i <= end; i++) {
          const fl = data.flip[i];
          if (!fl) continue;
          const xx = xOf(i);
          const placed = signalStacker?.place
            ? signalStacker.place(i, fl > 0 ? 'below' : 'above', 28, 13)
            : null;
          const by = placed ? placed.cy : (yOf(data.line[i] || frames[i].bar[4]) + (fl > 0 ? 10 : -10));
          ctx.fillStyle = fl > 0 ? bullC : bearC;
          ctx.fillText(fl > 0 ? 'ST▲' : 'ST▼', xx, by);
        }
        ctx.restore();
      }
    }
  }

  _drawOscillatorSubpanes(ctx, frames, indState, firstIdx, lastIdx, activeIdx, xOf, plotLeft, plotRight, priceAxisLeft, priceAxisW, oscTop, oscTotalH) {
    const panes = indState.subpanes || [];
    if (!panes.length || oscTotalH <= 0) return;
    const W = priceAxisLeft + priceAxisW;
    const nPanes = panes.length;
    const eachH = Math.floor(oscTotalH / nPanes);
    this._oscAxisRanges = [];

    for (let pIdx = 0; pIdx < nPanes; pIdx++) {
      const item = panes[pIdx];
      const top = oscTop + pIdx * eachH;
      const h = pIdx === nPanes - 1 ? (oscTop + oscTotalH - top) : eachH;
      const bottom = top + h;
      const { id, def, params, data } = item;
      const tfTag = (params.timeframe && params.timeframe !== 'chart') ? ` [${params.timeframe}]` : '';

      // Pane background & splitter border
      ctx.save();
      ctx.fillStyle = this.theme.cvdBg || '#0d1326';
      ctx.fillRect(0, top, priceAxisLeft, h);
      ctx.fillStyle = this.theme.bg || '#090e22';
      ctx.fillRect(priceAxisLeft, top, priceAxisW, h);

      const isTopSplit = pIdx === 0 && (this.hoverSplitter === 'osc' || this.dragMode === 'resizeOsc');
      ctx.strokeStyle = isTopSplit ? (this.theme.accent || '#38bdf8') : (this.theme.axisBorder || 'rgba(255,255,255,0.08)');
      ctx.lineWidth = isTopSplit ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(0, top + 0.5); ctx.lineTo(W, top + 0.5); ctx.stroke();

      ctx.strokeStyle = this.theme.axisBorder || 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(priceAxisLeft + 0.5, top); ctx.lineTo(priceAxisLeft + 0.5, bottom); ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.rect(plotLeft, top + 1, plotRight - plotLeft, Math.max(1, h - 2));
      ctx.clip();

      let minVal = 0, maxVal = 100, decimals = 1;
      let headerText = (def.shortName || def.name) + tfTag;
      let headerCol = params.color || '#60a5fa';

      if (id === 'rsi' && data) {
        minVal = -4; maxVal = 104; decimals = 1;
        const yR = v => top + ((maxVal - v) / (maxVal - minVal)) * h;
        const ob = data.overbought || 70, os = data.oversold || 30;
        headerCol = params.color || '#a78bfa';
        const curRsi = data.rsi?.[activeIdx];
        headerText = `RSI(${params.period || 14})${tfTag} ${Number.isFinite(curRsi) ? curRsi.toFixed(1) : '—'}`;

        ctx.fillStyle = this._hexToRgba(headerCol, 0.06);
        ctx.fillRect(plotLeft, yR(ob), plotRight - plotLeft, yR(os) - yR(ob));
        for (const [lvl, col, dash] of [[ob, 'rgba(244,63,94,0.42)', [3, 3]], [50, 'rgba(148,163,184,0.22)', [2, 4]], [os, 'rgba(16,185,129,0.42)', [3, 3]]]) {
          const yy = Math.round(yR(lvl)) + 0.5;
          ctx.strokeStyle = col;
          ctx.setLineDash(dash);
          ctx.beginPath(); ctx.moveTo(plotLeft, yy); ctx.lineTo(plotRight, yy); ctx.stroke();
        }
        ctx.setLineDash([]);
        this._drawSeriesArray(ctx, data.rsi, firstIdx, lastIdx, xOf, yR, headerCol, 1.5, []);

        for (const dv of data.divergences || []) {
          if (dv.confirmBar > activeIdx || dv.endBar < firstIdx) continue;
          ctx.strokeStyle = dv.side > 0 ? '#10b981' : '#f43f5e';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(xOf(dv.startBar), yR(dv.y0));
          ctx.lineTo(xOf(dv.endBar), yR(dv.y1));
          ctx.stroke();
        }
      } else if (id === 'macd' && data) {
        decimals = 2;
        const macdC = params.colorMacd || params.macdColor || '#38bdf8';
        const sigC = params.colorSignal || params.signalColor || '#f59e0b';
        headerCol = macdC;
        let lo = Infinity, hi = -Infinity;
        for (let i = Math.max(0, firstIdx); i <= Math.min(lastIdx, (data.macd?.length || 0) - 1); i++) {
          for (const v of [data.macd[i], data.signal[i], data.hist[i]]) {
            if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
          }
        }
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = -5; hi = 5; }
        const absMax = Math.max(1, Math.abs(lo), Math.abs(hi)) * 1.18;
        minVal = -absMax; maxVal = absMax;
        const yM = v => top + ((maxVal - v) / (maxVal - minVal)) * h;
        const yZero = yM(0);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.beginPath(); ctx.moveTo(plotLeft, Math.round(yZero) + 0.5); ctx.lineTo(plotRight, Math.round(yZero) + 0.5); ctx.stroke();

        const barW = Math.max(1.5, Math.min(12, this.barWidth * 0.55));
        const end = Math.min(lastIdx, (data.hist?.length || 0) - 1);
        for (let i = Math.max(0, firstIdx); i <= end; i++) {
          const hv = data.hist[i];
          if (!Number.isFinite(hv)) continue;
          const prev = i > 0 ? data.hist[i - 1] : hv;
          const growing = Math.abs(hv) >= Math.abs(Number.isFinite(prev) ? prev : 0);
          ctx.fillStyle = hv >= 0
            ? (growing ? 'rgba(16, 185, 129, 0.78)' : 'rgba(16, 185, 129, 0.36)')
            : (growing ? 'rgba(244, 63, 94, 0.78)' : 'rgba(244, 63, 94, 0.36)');
          const yy = yM(hv);
          ctx.fillRect(xOf(i) - barW / 2, Math.min(yy, yZero), barW, Math.max(1, Math.abs(yy - yZero)));
        }
        this._drawSeriesArray(ctx, data.macd, firstIdx, lastIdx, xOf, yM, macdC, 1.4, []);
        this._drawSeriesArray(ctx, data.signal, firstIdx, lastIdx, xOf, yM, sigC, 1.2, []);
        const mv = data.macd?.[activeIdx], hv = data.hist?.[activeIdx];
        headerText = `MACD(${params.fast || 12},${params.slow || 26},${params.signal || 9})${tfTag} ${Number.isFinite(mv) ? mv.toFixed(2) : '—'} · H:${Number.isFinite(hv) ? hv.toFixed(2) : '—'}`;
      } else if (id === 'atrTape' && data) {
        decimals = 2;
        headerCol = params.colorAtr || params.atrColor || '#f59e0b';
        const volC = params.colorVol || '#60a5fa';
        let hiAtr = 0, hiRvol = 1;
        for (let i = Math.max(0, firstIdx); i <= Math.min(lastIdx, (data.atr?.length || 0) - 1); i++) {
          if (Number.isFinite(data.atr[i]) && data.atr[i] > hiAtr) hiAtr = data.atr[i];
          if (Number.isFinite(data.relVol[i]) && data.relVol[i] > hiRvol) hiRvol = data.relVol[i];
        }
        minVal = 0; maxVal = Math.max(2, hiAtr * 1.18);
        const yA = v => top + ((maxVal - v) / (maxVal - minVal)) * h;
        const maxRV = Math.max(2.5, hiRvol * 1.15);
        const barW = Math.max(1.5, Math.min(12, this.barWidth * 0.55));
        const end = Math.min(lastIdx, (data.relVol?.length || 0) - 1);
        for (let i = Math.max(0, firstIdx); i <= end; i++) {
          const rv = data.relVol[i];
          if (!Number.isFinite(rv)) continue;
          const barH = Math.max(1, (rv / maxRV) * (h * 0.65));
          ctx.fillStyle = data.volSpikeFlag[i] ? 'rgba(250, 204, 21, 0.72)' : this._hexToRgba(volC, 0.30);
          ctx.fillRect(xOf(i) - barW / 2, bottom - barH, barW, barH);
        }
        this._drawSeriesArray(ctx, data.atr, firstIdx, lastIdx, xOf, yA, headerCol, 1.5, []);
        const av = data.atr?.[activeIdx], rv = data.relVol?.[activeIdx];
        headerText = `ATR(${params.atrPeriod || 14})${tfTag} ${Number.isFinite(av) ? av.toFixed(2) : '—'} · rVol ${Number.isFinite(rv) ? rv.toFixed(1) + 'x' : '—'}`;
      }

      // Top-left header label inside subpane
      ctx.font = `600 10px ${this.theme.fontMono}`;
      ctx.fillStyle = headerCol;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(headerText, plotLeft + 6, top + 4);
      ctx.restore(); // End clip

      // Right axis scale ticks (min/mid/max)
      ctx.font = `500 9.5px ${this.theme.fontMono}`;
      ctx.fillStyle = this.theme.axisText || '#7e93ab';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const span = Math.max(0.001, maxVal - minVal);
      const yOfPane = v => top + ((maxVal - v) / span) * h;
      const ticks = id === 'rsi' ? [70, 50, 30] : id === 'macd' ? [maxVal * 0.7, 0, minVal * 0.7] : [maxVal * 0.8, maxVal * 0.4];
      for (const tv of ticks) {
        const yy = yOfPane(tv);
        if (yy < top + 9 || yy > bottom - 8) continue;
        ctx.fillText(tv.toFixed(decimals === 2 ? 1 : 0), priceAxisLeft + 6, yy);
      }

      this._oscAxisRanges.push({
        uid: item.uid,
        label: headerText,
        minVal,
        maxVal,
        top,
        bottom,
        decimals
      });
      ctx.restore();
    }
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
