'use strict';

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.BrainIndicatorsEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const TICK_SIZE = 0.25;

  // ==================== NY CLOCK (DST-EXACT, HOUR-BUCKET MEMOIZED) ====================
  const nyHourOffsetCache = new Map();
  const nyPartFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false
  });

  function getNyOffsetMs(epochMs) {
    const hBucket = Math.floor(epochMs / 3600000);
    if (nyHourOffsetCache.has(hBucket)) return nyHourOffsetCache.get(hBucket);
    const baseMs = hBucket * 3600000;
    const parts = nyPartFmt.formatToParts(new Date(baseMs));
    let y = 1970, m = 1, d = 1, h = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.type === 'year') y = Number(p.value);
      else if (p.type === 'month') m = Number(p.value);
      else if (p.type === 'day') d = Number(p.value);
      else if (p.type === 'hour') h = Number(p.value) % 24;
    }
    const wallUtc = Date.UTC(y, m - 1, d, h, 0, 0);
    const offsetMs = wallUtc - baseMs;
    if (nyHourOffsetCache.size > 4000) nyHourOffsetCache.clear();
    nyHourOffsetCache.set(hBucket, offsetMs);
    return offsetMs;
  }

  function getNyTimeInfo(epochMs) {
    if (!epochMs) {
      return { cal: '1970-01-01', tradingDate: '1970-01-01', hour: 0, minute: 0, mins: 0, isEth: true, isRth: false };
    }
    const wall = new Date(epochMs + getNyOffsetMs(epochMs));
    const y = wall.getUTCFullYear();
    const m = wall.getUTCMonth() + 1;
    const d = wall.getUTCDate();
    const hour = wall.getUTCHours();
    const minute = wall.getUTCMinutes();
    const pad2 = n => (n < 10 ? '0' + n : String(n));
    const cal = `${y}-${pad2(m)}-${pad2(d)}`;
    let tradingDate = cal;
    if (hour >= 18) {
      const nxt = new Date(Date.UTC(y, m - 1, d + 1));
      tradingDate = `${nxt.getUTCFullYear()}-${pad2(nxt.getUTCMonth() + 1)}-${pad2(nxt.getUTCDate())}`;
    }
    const mins = hour * 60 + minute;
    const isEth = mins >= 18 * 60 || mins < 9 * 60 + 30;
    const isRth = mins >= 9 * 60 + 30 && mins < 17 * 60;
    return { cal, tradingDate, hour, minute, mins, isEth, isRth };
  }
  // ==================== CAIRO CLOCK (Africa/Cairo DST-EXACT, HOUR-BUCKET MEMOIZED) ====================
  const cairoHourOffsetCache = new Map();
  const cairoPartFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false
  });

  function getCairoOffsetMs(epochMs) {
    const hBucket = Math.floor(epochMs / 3600000);
    if (cairoHourOffsetCache.has(hBucket)) return cairoHourOffsetCache.get(hBucket);
    const baseMs = hBucket * 3600000;
    const parts = cairoPartFmt.formatToParts(new Date(baseMs));
    let y = 1970, m = 1, d = 1, h = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.type === 'year') y = Number(p.value);
      else if (p.type === 'month') m = Number(p.value);
      else if (p.type === 'day') d = Number(p.value);
      else if (p.type === 'hour') h = Number(p.value) % 24;
    }
    const wallUtc = Date.UTC(y, m - 1, d, h, 0, 0);
    const offsetMs = wallUtc - baseMs;
    if (cairoHourOffsetCache.size > 4000) cairoHourOffsetCache.clear();
    cairoHourOffsetCache.set(hBucket, offsetMs);
    return offsetMs;
  }

  function getCairoTimeInfo(epochMs) {
    if (!epochMs) {
      return { cal: '1970-01-01', hour: 0, minute: 0, mins: 0 };
    }
    const wall = new Date(epochMs + getCairoOffsetMs(epochMs));
    const y = wall.getUTCFullYear();
    const m = wall.getUTCMonth() + 1;
    const d = wall.getUTCDate();
    const hour = wall.getUTCHours();
    const minute = wall.getUTCMinutes();
    const pad2 = n => (n < 10 ? '0' + n : String(n));
    const cal = `${y}-${pad2(m)}-${pad2(d)}`;
    const hhmm = `${pad2(hour)}:${pad2(minute)}`;
    const mins = hour * 60 + minute;
    return { cal, calDate: cal, hour, minute, hhmm, mins };
  }

  const CHART_TIMEFRAMES = ['40R', '1m', '5m', '15m', '30m'];
  const IND_TIMEFRAMES = ['chart', '1m', '5m', '15m', '30m'];

  function timeframeToMinutes(tf) {
    if (tf === '1m') return 1;
    if (tf === '5m') return 5;
    if (tf === '15m') return 15;
    if (tf === '30m') return 30;
    return 0;
  }
  // ==================== INDICATOR CATALOG & PRESETS ====================
  const INDICATOR_CATEGORIES = [
    { id: 'all', label: 'All' },
    { id: 'structure', label: 'Structure & ICT' },
    { id: 'trend', label: 'Trend & Bands' },
    { id: 'session', label: 'Session Levels' },
    { id: 'oscillator', label: 'Oscillators' }
  ];

  const TF_SCHEMA_FIELD = {
    key: 'timeframe',
    label: 'Timeframe (Cairo)',
    type: 'select',
    options: ['chart', '1m', '5m', '15m', '30m']
  };

  const INDICATOR_CATALOG = [
    {
      id: 'fvg',
      name: 'Fair Value Gaps (FVG / IFVG)',
      shortName: 'FVG',
      category: 'structure',
      pane: 'overlay',
      desc: '3-bar imbalance zones with live mitigation & Inversion (IFVG) flips. Set Timeframe to 5m/15m on a 40R chart to filter out range noise.',
      defaultParams: { timeframe: 'chart', minTicks: 4, extendBars: 45, showMitigated: true, enableInversion: true, colorBull: '#10b981', colorBear: '#f43f5e', opacity: 0.14 },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'minTicks', label: 'Min Gap (Ticks)', type: 'int', min: 1, max: 60, step: 1 },
        { key: 'extendBars', label: 'Max Extend (TF Bars)', type: 'int', min: 10, max: 250, step: 5 },
        { key: 'showMitigated', label: 'Show Mitigated Gaps', type: 'bool' },
        { key: 'enableInversion', label: 'Track Inversion (IFVG)', type: 'bool' },
        { key: 'opacity', label: 'Fill Opacity', type: 'float', min: 0.04, max: 0.45, step: 0.02 },
        { key: 'colorBull', label: 'Bull FVG Color', type: 'color' },
        { key: 'colorBear', label: 'Bear FVG Color', type: 'color' }
      ],
      emittedTags: ['IND:FVG Created', 'IND:FVG Retest', 'IND:IFVG Flip', 'IND:In FVG Zone']
    },
    {
      id: 'orderBlocks',
      name: 'Order Blocks & Breakers (OB / BB)',
      shortName: 'OB/BB',
      category: 'structure',
      pane: 'overlay',
      desc: 'Causal displacement order blocks prior to swing BOS, flipping to Breaker Blocks on close-through (supports 1m/5m/15m/30m HTF on 40R).',
      defaultParams: { timeframe: 'chart', swingLen: 4, useBody: false, maxActive: 8, showBreakers: true, colorBull: '#06b6d4', colorBear: '#f97316', opacity: 0.14 },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'swingLen', label: 'Swing Confirm Bars', type: 'int', min: 2, max: 12, step: 1 },
        { key: 'useBody', label: 'Use Candle Body Range', type: 'bool' },
        { key: 'maxActive', label: 'Max Active Zones', type: 'int', min: 2, max: 20, step: 1 },
        { key: 'showBreakers', label: 'Flip to Breaker Blocks', type: 'bool' },
        { key: 'opacity', label: 'Fill Opacity', type: 'float', min: 0.04, max: 0.45, step: 0.02 },
        { key: 'colorBull', label: 'Bull OB Color', type: 'color' },
        { key: 'colorBear', label: 'Bear OB Color', type: 'color' }
      ],
      emittedTags: ['IND:OB Retest', 'IND:Breaker Flip', 'IND:In OB Zone']
    },
    {
      id: 'liqSweeps',
      name: 'Liquidity Sweeps & EQH/EQL',
      shortName: 'EQH/L',
      category: 'structure',
      pane: 'overlay',
      desc: 'Equal Highs / Equal Lows liquidity pools & causal wick-sweep rejection triggers across chart or 1m/5m/15m/30m Cairo candles.',
      defaultParams: { timeframe: 'chart', swingLen: 4, eqTolTicks: 6, lookbackBars: 120, colorBull: '#22d3ee', colorBear: '#fb7185' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'swingLen', label: 'Swing Confirm Bars', type: 'int', min: 2, max: 12, step: 1 },
        { key: 'eqTolTicks', label: 'EQ Tolerance (Ticks)', type: 'int', min: 1, max: 24, step: 1 },
        { key: 'lookbackBars', label: 'Pool Lookback (Bars)', type: 'int', min: 20, max: 400, step: 10 },
        { key: 'colorBull', label: 'Sell-Side / Sweep ↑', type: 'color' },
        { key: 'colorBear', label: 'Buy-Side / Sweep ↓', type: 'color' }
      ],
      emittedTags: ['IND:Liq Sweep (EQH/L)', 'IND:Near EQH/EQL Pool']
    },
    {
      id: 'bigPrints',
      name: 'Big Trade / Block Print Bubbles',
      shortName: 'BigPrints',
      category: 'structure',
      pane: 'overlay',
      desc: 'Highlights institutional block prints and aggressive volume bursts at exact footprint price nodes (chart or HTF aggregated).',
      defaultParams: { timeframe: 'chart', minBarVol: 250, minLevelVol: 45, bubbleScale: 1.0, colorBull: '#34d399', colorBear: '#fb7185' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'minLevelVol', label: 'Min Level Size (Cts)', type: 'int', min: 10, max: 500, step: 5 },
        { key: 'minBarVol', label: 'Min Bar Volume (Fallback)', type: 'int', min: 80, max: 2000, step: 20 },
        { key: 'bubbleScale', label: 'Bubble Scale', type: 'float', min: 0.5, max: 2.0, step: 0.1 },
        { key: 'colorBull', label: 'Buy Block Color', type: 'color' },
        { key: 'colorBear', label: 'Sell Block Color', type: 'color' }
      ],
      emittedTags: ['IND:Big Print']
    },
    {
      id: 'edgeExhaustion',
      name: 'Footprint Edge & Zero-Print Flags',
      shortName: '0-Print',
      category: 'structure',
      pane: 'overlay',
      desc: 'Detects zero-print unfinished/exhausted auction edges at upper & lower candle extremes.',
      defaultParams: { timeframe: 'chart', minPoleDelta: 10, requireZeroPrint: true, colorBull: '#38bdf8', colorBear: '#f472b6' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'minPoleDelta', label: 'Min Pole Imbalance', type: 'int', min: 2, max: 100, step: 2 },
        { key: 'requireZeroPrint', label: 'Require Strict 0-Print', type: 'bool' },
        { key: 'colorBull', label: 'Bottom Exhaust ↑', type: 'color' },
        { key: 'colorBear', label: 'Top Exhaust ↓', type: 'color' }
      ],
      emittedTags: ['IND:Zero-Print Edge']
    },
    {
      id: 'bollinger',
      name: 'Bollinger Bands (BB)',
      shortName: 'BB',
      category: 'trend',
      pane: 'overlay',
      desc: 'Classic SMA/EMA/HMA midline with ±StdDev volatility envelope, %B readout, breakout & band-rejection signals (supports 1m/5m/15m/30m HTF).',
      defaultParams: { timeframe: 'chart', length: 20, mult: 2.0, maType: 'SMA', showBasis: true, showFill: true, colorBasis: '#f59e0b', colorBand: '#38bdf8' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'length', label: 'Period', type: 'int', min: 5, max: 120, step: 1 },
        { key: 'mult', label: 'StdDev Multiplier (σ)', type: 'float', min: 0.5, max: 4.5, step: 0.1 },
        { key: 'maType', label: 'Basis MA Type', type: 'select', options: ['SMA', 'EMA', 'HMA'] },
        { key: 'showBasis', label: 'Show Midline Basis', type: 'bool' },
        { key: 'showFill', label: 'Translucent Envelope Fill', type: 'bool' },
        { key: 'colorBasis', label: 'Basis Color', type: 'color' },
        { key: 'colorBand', label: 'Band Envelope Color', type: 'color' }
      ],
      emittedTags: ['IND:BB Breakout', 'IND:BB Rejection', 'IND:BB Above/Below Basis', 'IND:BB ±2σ Ext']
    },
    {
      id: 'maRibbon',
      name: 'Multi-MA Ribbon (EMA / SMA / HMA)',
      shortName: 'MA Ribbon',
      category: 'trend',
      pane: 'overlay',
      desc: 'Up to 4 customizable Moving Averages (EMA, SMA, or Hull) with fast/mid cross and HTF step-projection support.',
      defaultParams: { timeframe: 'chart', type: 'EMA', len1: 9, len2: 21, len3: 50, len4: 200, show3: true, show4: true, color1: '#38bdf8', color2: '#a855f7', color3: '#f59e0b', color4: '#94a3b8' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'type', label: 'MA Type', type: 'select', options: ['EMA', 'SMA', 'HMA'] },
        { key: 'len1', label: 'Fast Period', type: 'int', min: 2, max: 200, step: 1 },
        { key: 'len2', label: 'Mid Period', type: 'int', min: 3, max: 300, step: 1 },
        { key: 'len3', label: 'Slow Period', type: 'int', min: 5, max: 500, step: 1 },
        { key: 'show3', label: 'Show Slow MA', type: 'bool' },
        { key: 'len4', label: 'Macro Period', type: 'int', min: 10, max: 600, step: 5 },
        { key: 'show4', label: 'Show Macro MA', type: 'bool' },
        { key: 'color1', label: 'Fast Color', type: 'color' },
        { key: 'color2', label: 'Mid Color', type: 'color' },
        { key: 'color3', label: 'Slow Color', type: 'color' },
        { key: 'color4', label: 'Macro Color', type: 'color' }
      ],
      emittedTags: ['IND:MA Cross', 'IND:MA Ribbon Aligned']
    },
    {
      id: 'vwapBands',
      name: 'Session VWAP StdDev Bands',
      shortName: 'VWAP ±σ',
      category: 'trend',
      pane: 'overlay',
      desc: 'Volume-weighted standard deviation bands (±1σ, ±2σ, ±3σ) resetting at CME Globex or 00:00 Africa/Cairo.',
      defaultParams: { resetSession: 'globex', mult1: 1.0, mult2: 2.0, mult3: 3.0, show1: true, show2: true, show3: false, fillBands: true, color: '#4ed273' },
      paramSchema: [
        { key: 'resetSession', label: 'Daily Reset Clock', type: 'select', options: ['globex', 'cairoMidnight'] },
        { key: 'mult1', label: 'Band 1 Sigma (σ)', type: 'float', min: 0.5, max: 3.0, step: 0.25 },
        { key: 'show1', label: 'Show ±1σ Band', type: 'bool' },
        { key: 'mult2', label: 'Band 2 Sigma (σ)', type: 'float', min: 1.0, max: 4.5, step: 0.25 },
        { key: 'show2', label: 'Show ±2σ Band', type: 'bool' },
        { key: 'mult3', label: 'Band 3 Sigma (σ)', type: 'float', min: 1.5, max: 6.0, step: 0.25 },
        { key: 'show3', label: 'Show ±3σ Band', type: 'bool' },
        { key: 'fillBands', label: 'Translucent Cloud Fill', type: 'bool' },
        { key: 'color', label: 'VWAP Line Color', type: 'color' }
      ],
      emittedTags: ['IND:VWAP Reclaim/Rej', 'IND:VWAP ±1σ Band', 'IND:VWAP ±2σ Ext']
    },
    {
      id: 'anchoredVwap',
      name: 'Anchored VWAP (AVWAP)',
      shortName: 'AVWAP',
      category: 'trend',
      pane: 'overlay',
      desc: 'Dynamic VWAP anchored to NY Open (16:30 Cairo / 09:30 ET), 00:00 Cairo Midnight, Session High/Low, or any user-clicked bar.',
      defaultParams: { anchorMode: 'rthOpen', anchorBarIdx: -1, anchorTimeMs: 0, showBands: false, bandMult: 1.0, color: '#facc15' },
      paramSchema: [
        { key: 'anchorMode', label: 'Anchor Mode (Cairo/NY)', type: 'select', options: ['rthOpen', 'cairoOpen', 'sessionHigh', 'sessionLow', 'customBar'] },
        { key: 'showBands', label: 'Show ±σ Band', type: 'bool' },
        { key: 'bandMult', label: 'Band Multiplier', type: 'float', min: 0.5, max: 3.0, step: 0.25 },
        { key: 'color', label: 'AVWAP Color', type: 'color' }
      ],
      emittedTags: ['IND:AVWAP Cross', 'IND:AVWAP Aligned']
    },
    {
      id: 'ttmSqueeze',
      name: 'Volatility Squeeze (BB + Keltner)',
      shortName: 'Squeeze',
      category: 'trend',
      pane: 'overlay',
      desc: 'Bollinger Bands inside Keltner Channel compression detector with breakout expansion fires (supports 1m/5m/15m/30m HTF).',
      defaultParams: { timeframe: 'chart', length: 20, bbMult: 2.0, kcMult: 1.5, showBands: true, showKeltner: false, colorBb: '#60a5fa', colorKc: '#fbbf24' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'length', label: 'Period', type: 'int', min: 5, max: 100, step: 1 },
        { key: 'bbMult', label: 'BB StdDev Mult', type: 'float', min: 1.0, max: 4.0, step: 0.1 },
        { key: 'kcMult', label: 'Keltner ATR Mult', type: 'float', min: 0.5, max: 4.0, step: 0.1 },
        { key: 'showBands', label: 'Draw Bollinger Bands', type: 'bool' },
        { key: 'showKeltner', label: 'Draw Keltner Channels', type: 'bool' },
        { key: 'colorBb', label: 'BB Color', type: 'color' },
        { key: 'colorKc', label: 'Keltner Color', type: 'color' }
      ],
      emittedTags: ['IND:Squeeze Fire', 'IND:Squeeze ON']
    },
    {
      id: 'supertrend',
      name: 'SuperTrend ATR Trailing Stop',
      shortName: 'SuperTrend',
      category: 'trend',
      pane: 'overlay',
      desc: 'Adaptive Wilder ATR trailing trend line with flip signals and HTF timeframe projection onto 40R.',
      defaultParams: { timeframe: 'chart', atrPeriod: 10, multiplier: 3.0, showFill: true, colorBull: '#10b981', colorBear: '#f43f5e' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'atrPeriod', label: 'ATR Period', type: 'int', min: 3, max: 60, step: 1 },
        { key: 'multiplier', label: 'ATR Multiplier', type: 'float', min: 0.8, max: 8.0, step: 0.2 },
        { key: 'showFill', label: 'Subtle Trend Shading', type: 'bool' },
        { key: 'colorBull', label: 'Bull Line Color', type: 'color' },
        { key: 'colorBear', label: 'Bear Line Color', type: 'color' }
      ],
      emittedTags: ['IND:SuperTrend Flip', 'IND:SuperTrend Aligned']
    },
    {
      id: 'initialBalance',
      name: 'Initial Balance (IBH / IBL + Ext)',
      shortName: 'IB 60m',
      category: 'session',
      pane: 'overlay',
      desc: 'First 60m of NY Cash Open (16:30–17:30 Cairo / 09:30–10:30 NY DST-exact) with 1.5× & 2.0× extensions.',
      defaultParams: { ibMinutes: 60, showMid: true, showExt15: true, showExt20: false, color: '#a78bfa' },
      paramSchema: [
        { key: 'ibMinutes', label: 'IB Window (Minutes)', type: 'int', min: 15, max: 120, step: 15 },
        { key: 'showMid', label: 'Show IB Midline', type: 'bool' },
        { key: 'showExt15', label: 'Show 1.5× Extensions', type: 'bool' },
        { key: 'showExt20', label: 'Show 2.0× Extensions', type: 'bool' },
        { key: 'color', label: 'IB Color', type: 'color' }
      ],
      emittedTags: ['IND:IB Break', 'IND:Inside IB', 'IND:Outside IB']
    },
    {
      id: 'orb',
      name: 'Opening Range Breakout (ORB)',
      shortName: 'ORB',
      category: 'session',
      pane: 'overlay',
      desc: 'Opening Range box from NY Cash Open (16:30 Cairo / 09:30 NY) over 5m, 15m, or 30m with breakout rails.',
      defaultParams: { orbMinutes: 15, showBox: true, showMid: true, color: '#38bdf8' },
      paramSchema: [
        { key: 'orbMinutes', label: 'Window (Minutes)', type: 'select', options: [5, 15, 30] },
        { key: 'showBox', label: 'Shade Opening Window', type: 'bool' },
        { key: 'showMid', label: 'Show ORB Midline', type: 'bool' },
        { key: 'color', label: 'ORB Color', type: 'color' }
      ],
      emittedTags: ['IND:ORB Break', 'IND:Inside ORB']
    },
    {
      id: 'overnightRange',
      name: 'Overnight High / Low (ONH / ONL)',
      shortName: 'ONH/ONL',
      category: 'session',
      pane: 'overlay',
      desc: 'Globex overnight session range (~01:00–16:30 Cairo / 18:00–09:30 NY) projected across Regular Trading Hours.',
      defaultParams: { showMid: true, colorHigh: '#f59e0b', colorLow: '#38bdf8' },
      paramSchema: [
        { key: 'showMid', label: 'Show ON Midline', type: 'bool' },
        { key: 'colorHigh', label: 'ONH Color', type: 'color' },
        { key: 'colorLow', label: 'ONL Color', type: 'color' }
      ],
      emittedTags: ['IND:ON Sweep', 'IND:Above/Below ON Range']
    },
    {
      id: 'priorDayLevels',
      name: 'Prior Session Levels (PDH / PDL / PDC)',
      shortName: 'PDH/L/C',
      category: 'session',
      pane: 'overlay',
      desc: 'Previous session High, Low, and Close carried across loaded sessions with stop-sweep & breakout context.',
      defaultParams: { showClose: true, colorHigh: '#fb7185', colorLow: '#34d399', colorClose: '#94a3b8' },
      paramSchema: [
        { key: 'showClose', label: 'Show Prior Close (PDC)', type: 'bool' },
        { key: 'colorHigh', label: 'PDH Color', type: 'color' },
        { key: 'colorLow', label: 'PDL Color', type: 'color' },
        { key: 'colorClose', label: 'PDC Color', type: 'color' }
      ],
      emittedTags: ['IND:PD Sweep', 'IND:Above/Below Prior Day']
    },
    {
      id: 'rsi',
      name: 'RSI (14) + Swing Divergences',
      shortName: 'RSI',
      category: 'oscillator',
      pane: 'subpane',
      desc: 'Wilder RSI sub-pane with non-repainting swing divergence lines (supports 1m/5m/15m/30m HTF on 40R).',
      defaultParams: { timeframe: 'chart', period: 14, overbought: 70, oversold: 30, showDivergence: true, swingLen: 3, color: '#a78bfa' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'period', label: 'RSI Period', type: 'int', min: 2, max: 50, step: 1 },
        { key: 'overbought', label: 'Overbought', type: 'int', min: 55, max: 95, step: 1 },
        { key: 'oversold', label: 'Oversold', type: 'int', min: 5, max: 45, step: 1 },
        { key: 'showDivergence', label: 'Plot Swing Divergences', type: 'bool' },
        { key: 'swingLen', label: 'Div Swing Confirm', type: 'int', min: 2, max: 8, step: 1 },
        { key: 'color', label: 'RSI Line Color', type: 'color' }
      ],
      emittedTags: ['IND:RSI Divergence', 'IND:RSI Extreme (70/30)']
    },
    {
      id: 'macd',
      name: 'MACD (12, 26, 9)',
      shortName: 'MACD',
      category: 'oscillator',
      pane: 'subpane',
      desc: 'Moving Average Convergence Divergence with histogram & signal cross (supports 1m/5m/15m/30m HTF).',
      defaultParams: { timeframe: 'chart', fast: 12, slow: 26, signal: 9, colorMacd: '#38bdf8', colorSignal: '#f59e0b' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'fast', label: 'Fast EMA', type: 'int', min: 2, max: 60, step: 1 },
        { key: 'slow', label: 'Slow EMA', type: 'int', min: 4, max: 120, step: 1 },
        { key: 'signal', label: 'Signal EMA', type: 'int', min: 2, max: 50, step: 1 },
        { key: 'colorMacd', label: 'MACD Line Color', type: 'color' },
        { key: 'colorSignal', label: 'Signal Line Color', type: 'color' }
      ],
      emittedTags: ['IND:MACD Cross', 'IND:MACD Aligned']
    },
    {
      id: 'atrTape',
      name: 'ATR Volatility & Volume Impulse',
      shortName: 'ATR / Vol',
      category: 'oscillator',
      pane: 'subpane',
      desc: 'Wilder Average True Range (points) + Volume/Tape expansion impulse (supports 1m/5m/15m/30m HTF).',
      defaultParams: { timeframe: 'chart', atrPeriod: 14, volPeriod: 20, colorAtr: '#f59e0b', colorVol: '#38bdf8' },
      paramSchema: [
        TF_SCHEMA_FIELD,
        { key: 'atrPeriod', label: 'ATR Period', type: 'int', min: 3, max: 60, step: 1 },
        { key: 'volPeriod', label: 'Volume Baseline Period', type: 'int', min: 5, max: 100, step: 5 },
        { key: 'colorAtr', label: 'ATR Line Color', type: 'color' },
        { key: 'colorVol', label: 'Volume Impulse Color', type: 'color' }
      ],
      emittedTags: ['IND:High ATR Volatility', 'IND:Volume Spike 2x']
    }
  ];

  const INDICATOR_BY_ID = new Map(INDICATOR_CATALOG.map(x => [x.id, x]));

  const INDICATOR_PRESETS = [
    {
      id: 'htf-smc',
      name: 'Time-Based ICT (5m / 15m)',
      desc: 'Clean 5m & 15m Cairo FVG + 5m Order Blocks + 15m Liquidity Sweeps + Bollinger Bands on 40R',
      items: [
        { id: 'fvg', params: { timeframe: '5m', minTicks: 4, extendBars: 36, colorBull: '#10b981', colorBear: '#f43f5e' } },
        { id: 'fvg', params: { timeframe: '15m', minTicks: 6, extendBars: 24, colorBull: '#38bdf8', colorBear: '#fb7185', opacity: 0.18 } },
        { id: 'orderBlocks', params: { timeframe: '5m', swingLen: 3 } },
        { id: 'liqSweeps', params: { timeframe: '15m', swingLen: 3 } },
        { id: 'bollinger', params: { timeframe: '5m', length: 20, mult: 2.0 } }
      ]
    },
    {
      id: 'nq-opening-drive',
      name: 'NQ Opening Drive',
      desc: 'ORB 15m + Initial Balance + Overnight H/L + VWAP ±2σ + EMA Ribbon',
      items: [
        { id: 'orb', params: { orbMinutes: 15, showBox: true, showMid: true } },
        { id: 'initialBalance', params: { ibMinutes: 60, showMid: true, showExt15: true } },
        { id: 'overnightRange', params: { showMid: true } },
        { id: 'vwapBands', params: { show1: true, show2: true, show3: false } },
        { id: 'maRibbon', params: { type: 'EMA', len1: 9, len2: 21, len3: 50, len4: 200, show3: true, show4: false } }
      ]
    },
    {
      id: 'ict-smart-money',
      name: 'ICT & Smart Money',
      desc: 'Fair Value Gaps + Order Blocks + EQH/EQL Sweeps + Big Print Bubbles + 0-Print',
      items: [
        { id: 'fvg', params: {} },
        { id: 'orderBlocks', params: {} },
        { id: 'liqSweeps', params: {} },
        { id: 'bigPrints', params: {} },
        { id: 'edgeExhaustion', params: {} }
      ]
    },
    {
      id: 'mean-reversion',
      name: 'Mean Reversion & Bollinger',
      desc: 'Bollinger Bands (20, 2σ) + VWAP ±1/2/3σ + Prior Day H/L/C + Anchored VWAP (NY) + RSI Divergence',
      items: [
        { id: 'bollinger', params: { length: 20, mult: 2.0, maType: 'SMA' } },
        { id: 'vwapBands', params: { show1: true, show2: true, show3: true, fillBands: true } },
        { id: 'priorDayLevels', params: { showClose: true } },
        { id: 'anchoredVwap', params: { anchorMode: 'rthOpen' } },
        { id: 'rsi', params: { period: 14, showDivergence: true } }
      ]
    },
    {
      id: 'volatility-squeeze',
      name: 'Volatility Squeeze & Trend',
      desc: 'Bollinger Bands + TTM Squeeze (BB+KC) + SuperTrend + MACD + ATR Volatility Impulse',
      items: [
        { id: 'bollinger', params: { length: 20, mult: 2.0 } },
        { id: 'ttmSqueeze', params: { showBands: false, showKeltner: true } },
        { id: 'supertrend', params: { atrPeriod: 10, multiplier: 3.0 } },
        { id: 'macd', params: { fast: 12, slow: 26, signal: 9 } },
        { id: 'atrTape', params: { atrPeriod: 14, volPeriod: 20 } }
      ]
    }
  ];

  // ==================== LOW-LEVEL MATH PRIMITIVES ====================
  function computeSma(values, len) {
    const n = values.length;
    const out = new Float64Array(n).fill(NaN);
    const p = Math.max(1, Math.round(len));
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += values[i];
      if (i >= p) sum -= values[i - p];
      if (i >= p - 1) out[i] = sum / p;
    }
    return out;
  }

  function computeWma(values, len) {
    const n = values.length;
    const out = new Float64Array(n).fill(NaN);
    const p = Math.max(1, Math.round(len));
    const denom = (p * (p + 1)) / 2;
    for (let i = p - 1; i < n; i++) {
      let sum = 0;
      let valid = true;
      for (let k = 0; k < p; k++) {
        const v = values[i - p + 1 + k];
        if (!Number.isFinite(v)) { valid = false; break; }
        sum += v * (k + 1);
      }
      if (valid) out[i] = sum / denom;
    }
    return out;
  }

  function computeEma(values, len) {
    const n = values.length;
    const out = new Float64Array(n).fill(NaN);
    const p = Math.max(1, Math.round(len));
    const k = 2 / (p + 1);
    let ema = NaN;
    let seedSum = 0;
    let seedCount = 0;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (!Number.isFinite(v)) continue;
      if (!Number.isFinite(ema)) {
        seedSum += v;
        seedCount++;
        if (seedCount === p) {
          ema = seedSum / p;
          out[i] = ema;
        }
      } else {
        ema = v * k + ema * (1 - k);
        out[i] = ema;
      }
    }
    return out;
  }

  function computeHma(values, len) {
    const p = Math.max(2, Math.round(len));
    const half = Math.max(1, Math.floor(p / 2));
    const sq = Math.max(1, Math.round(Math.sqrt(p)));
    const wHalf = computeWma(values, half);
    const wFull = computeWma(values, p);
    const diff = new Float64Array(values.length).fill(NaN);
    for (let i = 0; i < values.length; i++) {
      if (Number.isFinite(wHalf[i]) && Number.isFinite(wFull[i])) {
        diff[i] = 2 * wHalf[i] - wFull[i];
      }
    }
    return computeWma(diff, sq);
  }

  function computeMa(values, type, len) {
    if (type === 'SMA') return computeSma(values, len);
    if (type === 'HMA') return computeHma(values, len);
    return computeEma(values, len);
  }

  function computeAtr(highs, lows, closes, len) {
    const n = closes.length;
    const out = new Float64Array(n).fill(NaN);
    const p = Math.max(1, Math.round(len));
    const tr = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const h = highs[i], l = lows[i];
      if (i === 0) tr[i] = h - l;
      else {
        const pc = closes[i - 1];
        tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      }
    }
    let seed = 0;
    for (let i = 0; i < n; i++) {
      if (i < p) {
        seed += tr[i];
        if (i === p - 1) out[i] = seed / p;
      } else {
        out[i] = ((out[i - 1] * (p - 1)) + tr[i]) / p;
      }
    }
    return out;
  }

  // ==================== INDIVIDUAL INDICATOR COMPUTATIONS ====================

  function computeFvg(bars, params) {
    const minGap = Math.max(1, Number(params.minTicks) || 4) * TICK_SIZE;
    const extendBars = Math.max(5, Number(params.extendBars) || 45);
    const enableInversion = params.enableInversion !== false;
    const zones = [];
    const barSignals = []; // { bar, side, kind }

    for (let i = 2; i < bars.n; i++) {
      const h2 = bars.high[i - 2];
      const l2 = bars.low[i - 2];
      const h0 = bars.high[i];
      const l0 = bars.low[i];

      // Update active open zones up to bar i
      for (let zIdx = 0; zIdx < zones.length; zIdx++) {
        const z = zones[zIdx];
        if (z.inverted) {
          if (z.endBar < 0) {
            // Check retest of inverted FVG
            const touched = z.dir > 0 ? (l0 <= z.high && h0 >= z.low) : (h0 >= z.low && l0 <= z.high);
            if (touched && z.retestBars.length < 3 && i > z.invertedBar) {
              z.retestBars.push(i);
              barSignals.push({ bar: i, side: z.dir, kind: 'IND:FVG Retest' });
            }
            if (i - z.invertedBar >= extendBars) z.endBar = i;
          }
          continue;
        }
        if (z.mitigated) continue;

        const c0 = bars.close[i];
        if (z.dir === 1) {
          // Bull FVG: price dipped into [low, high]
          if (l0 <= z.high && h0 >= z.low && i > z.createdBar) {
            if (!z.touched) {
              z.touched = true;
              barSignals.push({ bar: i, side: 1, kind: 'IND:FVG Retest' });
            }
          }
          if (c0 < z.low) {
            if (enableInversion) {
              z.inverted = true;
              z.dir = -1;
              z.invertedBar = i;
              barSignals.push({ bar: i, side: -1, kind: 'IND:IFVG Flip' });
            } else {
              z.mitigated = true;
              z.endBar = i;
            }
          } else if (l0 <= z.low) {
            z.mitigated = true;
            z.endBar = i;
          }
        } else {
          // Bear FVG
          if (h0 >= z.low && l0 <= z.high && i > z.createdBar) {
            if (!z.touched) {
              z.touched = true;
              barSignals.push({ bar: i, side: -1, kind: 'IND:FVG Retest' });
            }
          }
          if (c0 > z.high) {
            if (enableInversion) {
              z.inverted = true;
              z.dir = 1;
              z.invertedBar = i;
              barSignals.push({ bar: i, side: 1, kind: 'IND:IFVG Flip' });
            } else {
              z.mitigated = true;
              z.endBar = i;
            }
          } else if (h0 >= z.high) {
            z.mitigated = true;
            z.endBar = i;
          }
        }
        if (!z.mitigated && !z.inverted && i - z.createdBar >= extendBars) {
          z.endBar = i;
        }
      }

      // Check new FVG created causally at bar i
      if (l0 - h2 >= minGap) {
        zones.push({
          dir: 1,
          createdBar: i,
          startBar: i - 2,
          endBar: -1,
          low: h2,
          high: l0,
          mid: (h2 + l0) * 0.5,
          touched: false,
          mitigated: false,
          inverted: false,
          invertedBar: -1,
          retestBars: []
        });
        barSignals.push({ bar: i, side: 1, kind: 'IND:FVG Created' });
      } else if (l2 - h0 >= minGap) {
        zones.push({
          dir: -1,
          createdBar: i,
          startBar: i - 2,
          endBar: -1,
          low: h0,
          high: l2,
          mid: (h0 + l2) * 0.5,
          touched: false,
          mitigated: false,
          inverted: false,
          invertedBar: -1,
          retestBars: []
        });
        barSignals.push({ bar: i, side: -1, kind: 'IND:FVG Created' });
      }
    }
    return { zones, barSignals };
  }

  function computeOrderBlocks(bars, params) {
    const sw = Math.max(2, Math.min(12, Math.round(params.swingLen || 4)));
    const useBody = Boolean(params.useBody);
    const maxActive = Math.max(2, Math.round(params.maxActive || 8));
    const showBreakers = params.showBreakers !== false;
    const zones = [];
    const barSignals = [];

    let lastSwingHigh = null; // { bar, price }
    let lastSwingLow = null;  // { bar, price }
    let brokenHighBar = -1;
    let brokenLowBar = -1;

    for (let i = sw * 2; i < bars.n; i++) {
      // Strictly causal pivot check at cand = i - sw
      const cand = i - sw;
      let isSh = true, isSl = true;
      for (let k = cand - sw; k <= cand + sw; k++) {
        if (k === cand) continue;
        if (bars.high[k] >= bars.high[cand]) isSh = false;
        if (bars.low[k] <= bars.low[cand]) isSl = false;
      }
      if (isSh) { lastSwingHigh = { bar: cand, price: bars.high[cand] }; brokenHighBar = -1; }
      if (isSl) { lastSwingLow = { bar: cand, price: bars.low[cand] }; brokenLowBar = -1; }

      const c = bars.close[i], h = bars.high[i], l = bars.low[i];

      // Update active OB / Breaker zones
      for (let zIdx = 0; zIdx < zones.length; zIdx++) {
        const z = zones[zIdx];
        if (z.mitigated) continue;
        if (i <= z.createdBar) continue;
        const inZone = l <= z.high && h >= z.low;
        if (inZone && !z.touched) {
          z.touched = true;
          barSignals.push({ bar: i, side: z.dir, kind: 'IND:OB Retest' });
        }
        if (!z.isBreaker) {
          if (z.dir === 1 && c < z.low) {
            if (showBreakers) {
              z.isBreaker = true;
              z.dir = -1;
              z.breakerBar = i;
              z.touched = false;
              barSignals.push({ bar: i, side: -1, kind: 'IND:Breaker Flip' });
            } else {
              z.mitigated = true;
              z.endBar = i;
            }
          } else if (z.dir === -1 && c > z.high) {
            if (showBreakers) {
              z.isBreaker = true;
              z.dir = 1;
              z.breakerBar = i;
              z.touched = false;
              barSignals.push({ bar: i, side: 1, kind: 'IND:Breaker Flip' });
            } else {
              z.mitigated = true;
              z.endBar = i;
            }
          }
        } else {
          if (z.dir === 1 && c < z.low && i > z.breakerBar) { z.mitigated = true; z.endBar = i; }
          if (z.dir === -1 && c > z.high && i > z.breakerBar) { z.mitigated = true; z.endBar = i; }
        }
      }

      // Causal BOS above confirmed swing high -> find last bearish candle for Bullish OB
      if (lastSwingHigh && brokenHighBar < 0 && c > lastSwingHigh.price) {
        brokenHighBar = i;
        let obBar = -1;
        for (let b = i - 1; b >= Math.max(0, lastSwingHigh.bar); b--) {
          if (bars.close[b] < bars.open[b]) { obBar = b; break; }
        }
        if (obBar >= 0) {
          const zLo = useBody ? Math.min(bars.open[obBar], bars.close[obBar]) : bars.low[obBar];
          const zHi = useBody ? Math.max(bars.open[obBar], bars.close[obBar]) : bars.high[obBar];
          zones.push({
            dir: 1,
            startBar: obBar,
            createdBar: i,
            endBar: -1,
            low: zLo,
            high: zHi,
            isBreaker: false,
            breakerBar: -1,
            touched: false,
            mitigated: false
          });
        }
      }

      // Causal BOS below confirmed swing low -> find last bullish candle for Bearish OB
      if (lastSwingLow && brokenLowBar < 0 && c < lastSwingLow.price) {
        brokenLowBar = i;
        let obBar = -1;
        for (let b = i - 1; b >= Math.max(0, lastSwingLow.bar); b--) {
          if (bars.close[b] > bars.open[b]) { obBar = b; break; }
        }
        if (obBar >= 0) {
          const zLo = useBody ? Math.min(bars.open[obBar], bars.close[obBar]) : bars.low[obBar];
          const zHi = useBody ? Math.max(bars.open[obBar], bars.close[obBar]) : bars.high[obBar];
          zones.push({
            dir: -1,
            startBar: obBar,
            createdBar: i,
            endBar: -1,
            low: zLo,
            high: zHi,
            isBreaker: false,
            breakerBar: -1,
            touched: false,
            mitigated: false
          });
        }
      }

      // Bound active open zones so chart never clutters
      let openCount = 0;
      for (let zIdx = zones.length - 1; zIdx >= 0; zIdx--) {
        if (!zones[zIdx].mitigated) {
          openCount++;
          if (openCount > maxActive) {
            zones[zIdx].mitigated = true;
            zones[zIdx].endBar = i;
          }
        }
      }
    }
    return { zones, barSignals };
  }

  function computeLiqSweeps(bars, params) {
    const sw = Math.max(2, Math.min(12, Math.round(params.swingLen || 4)));
    const tol = Math.max(1, Number(params.eqTolTicks) || 6) * TICK_SIZE;
    const lookback = Math.max(20, Number(params.lookbackBars) || 120);
    const swingHighs = [];
    const swingLows = [];
    const pools = []; // { dir: -1 (EQH above) | 1 (EQL below), price, startBar, confirmBar, endBar, sweptBar }
    const sweeps = []; // { bar, side, price, poolPrice, isEq }

    for (let i = sw * 2; i < bars.n; i++) {
      const cand = i - sw;
      let isSh = true, isSl = true;
      for (let k = cand - sw; k <= cand + sw; k++) {
        if (k === cand) continue;
        if (bars.high[k] >= bars.high[cand]) isSh = false;
        if (bars.low[k] <= bars.low[cand]) isSl = false;
      }

      if (isSh) {
        const px = bars.high[cand];
        for (let s = swingHighs.length - 1; s >= 0; s--) {
          const prev = swingHighs[s];
          if (cand - prev.bar > lookback) break;
          if (Math.abs(px - prev.price) <= tol && prev.bar < cand - 1) {
            pools.push({
              dir: -1,
              price: Math.max(px, prev.price),
              startBar: prev.bar,
              confirmBar: i,
              endBar: -1,
              sweptBar: -1,
              isEq: true
            });
            break;
          }
        }
        swingHighs.push({ bar: cand, price: px, swept: false });
      }

      if (isSl) {
        const px = bars.low[cand];
        for (let s = swingLows.length - 1; s >= 0; s--) {
          const prev = swingLows[s];
          if (cand - prev.bar > lookback) break;
          if (Math.abs(px - prev.price) <= tol && prev.bar < cand - 1) {
            pools.push({
              dir: 1,
              price: Math.min(px, prev.price),
              startBar: prev.bar,
              confirmBar: i,
              endBar: -1,
              sweptBar: -1,
              isEq: true
            });
            break;
          }
        }
        swingLows.push({ bar: cand, price: px, swept: false });
      }

      const h = bars.high[i], l = bars.low[i], c = bars.close[i];
      let emittedBear = false, emittedBull = false;

      // Check EQH / EQL pools first
      for (let pIdx = 0; pIdx < pools.length; pIdx++) {
        const p = pools[pIdx];
        if (p.endBar >= 0 || i <= p.confirmBar) continue;
        if (p.dir === -1 && h > p.price) {
          p.endBar = i;
          p.sweptBar = i;
          if (c < p.price && !emittedBear) {
            emittedBear = true;
            sweeps.push({ bar: i, side: -1, price: h, poolPrice: p.price, isEq: true });
          }
        } else if (p.dir === 1 && l < p.price) {
          p.endBar = i;
          p.sweptBar = i;
          if (c > p.price && !emittedBull) {
            emittedBull = true;
            sweeps.push({ bar: i, side: 1, price: l, poolPrice: p.price, isEq: true });
          }
        }
      }

      // Check single recent swing sweeps
      for (let s = swingHighs.length - 1; s >= 0; s--) {
        const sh = swingHighs[s];
        if (i - sh.bar > lookback) break;
        if (sh.swept || i <= sh.bar + sw) continue;
        if (h > sh.price) {
          sh.swept = true;
          if (c < sh.price && !emittedBear) {
            emittedBear = true;
            sweeps.push({ bar: i, side: -1, price: h, poolPrice: sh.price, isEq: false });
          }
        }
      }
      for (let s = swingLows.length - 1; s >= 0; s--) {
        const sl = swingLows[s];
        if (i - sl.bar > lookback) break;
        if (sl.swept || i <= sl.bar + sw) continue;
        if (l < sl.price) {
          sl.swept = true;
          if (c > sl.price && !emittedBull) {
            emittedBull = true;
            sweeps.push({ bar: i, side: 1, price: l, poolPrice: sl.price, isEq: false });
          }
        }
      }
    }
    return { pools: pools.slice(-40), sweeps };
  }

  function decodeFootprintRow(row, barLow) {
    if (!Array.isArray(row) || row.length < 3) return null;
    const raw = Number(row[0]);
    if (!Number.isFinite(raw)) return null;
    let px;
    if (barLow > 0 && raw >= 2000 && Math.abs(raw - barLow) <= 500) {
      px = raw;
    } else if (raw < 2000) {
      px = barLow + raw * TICK_SIZE;
    } else {
      px = raw * TICK_SIZE;
    }
    if (row.length >= 4) {
      const bidV = Number(row[1]) || 0;
      const unclassV = Number(row[2]) || 0;
      const askV = Number(row[3]) || 0;
      return { px, bidV, askV, total: bidV + unclassV + askV };
    }
    const bidV = Number(row[1]) || 0;
    const askV = Number(row[2]) || 0;
    return { px, bidV, askV, total: bidV + askV };
  }

  function computeBigPrints(bars, frames, params) {
    const minLevelVol = Math.max(5, Number(params.minLevelVol) || 45);
    const minBarVol = Math.max(20, Number(params.minBarVol) || 250);
    const bubbles = [];
    const barSide = new Int8Array(bars.n);

    for (let i = 0; i < bars.n; i++) {
      const f = frames[i];
      const fp = f?.footprint;
      let maxNode = null;
      if (Array.isArray(fp) && fp.length > 0) {
        const barLow = bars.low[i];
        for (let r = 0; r < fp.length; r++) {
          const dec = decodeFootprintRow(fp[r], barLow);
          if (!dec) continue;
          const dom = Math.max(dec.bidV, dec.askV);
          if (dom >= minLevelVol && (!maxNode || dom > maxNode.size)) {
            maxNode = {
              bar: i,
              price: dec.px,
              size: dom,
              total: dec.total,
              side: dec.askV >= dec.bidV ? 1 : -1
            };
          }
        }
      }
      if (!maxNode && bars.volume[i] >= minBarVol) {
        const d = bars.delta[i];
        maxNode = {
          bar: i,
          price: (bars.high[i] + bars.low[i]) * 0.5,
          size: bars.volume[i],
          total: bars.volume[i],
          side: d >= 0 ? 1 : -1
        };
      }
      if (maxNode) {
        bubbles.push(maxNode);
        barSide[i] = maxNode.side;
      }
    }
    return { bubbles, barSide };
  }

  function computeEdgeExhaustion(bars, frames, params) {
    const minPole = Math.max(1, Number(params.minPoleDelta) || 10);
    const reqZero = params.requireZeroPrint !== false;
    const flags = []; // { bar, side, price }

    for (let i = 0; i < bars.n; i++) {
      const fp = frames[i]?.footprint;
      if (!Array.isArray(fp) || fp.length < 3) continue;
      const barLow = bars.low[i];
      let lowRow = null, highRow = null;
      for (let r = 0; r < fp.length; r++) {
        const dec = decodeFootprintRow(fp[r], barLow);
        if (!dec) continue;
        if (!lowRow || dec.px < lowRow.px) lowRow = dec;
        if (!highRow || dec.px > highRow.px) highRow = dec;
      }
      if (!lowRow || !highRow) continue;

      const isZeroLow = reqZero ? (lowRow.askV === 0 && lowRow.bidV >= minPole) : (lowRow.askV <= 1 && lowRow.bidV >= minPole);
      const isZeroHigh = reqZero ? (highRow.bidV === 0 && highRow.askV >= minPole) : (highRow.bidV <= 1 && highRow.askV >= minPole);

      if (isZeroLow && bars.close[i] > lowRow.px + TICK_SIZE) {
        flags.push({ bar: i, side: 1, price: lowRow.px });
      }
      if (isZeroHigh && bars.close[i] < highRow.px - TICK_SIZE) {
        flags.push({ bar: i, side: -1, price: highRow.px });
      }
    }
    return { flags };
  }

  function computeBollingerBands(bars, params) {
    const n = bars.n;
    const len = Math.max(5, Math.round(params.length ?? params.period ?? 20));
    const mult = Math.max(0.25, Number(params.mult ?? params.stdDev ?? 2.0));
    const maType = String(params.maType || 'SMA').toUpperCase();
    const basis = computeMa(bars.close, maType, len);
    const upper = new Float64Array(n).fill(NaN);
    const lower = new Float64Array(n).fill(NaN);
    const pctB = new Float64Array(n).fill(NaN);
    const breakSide = new Int8Array(n);
    const revertSide = new Int8Array(n);
    const posZone = new Int8Array(n);
    const basisSide = new Int8Array(n);

    for (let i = len - 1; i < n; i++) {
      const m = basis[i];
      if (!Number.isFinite(m)) continue;
      let sumSq = 0;
      for (let k = i - len + 1; k <= i; k++) {
        const diff = bars.close[k] - m;
        sumSq += diff * diff;
      }
      const sd = Math.sqrt(sumSq / len);
      const up = m + mult * sd;
      const lo = m - mult * sd;
      upper[i] = up;
      lower[i] = lo;
      const bw = up - lo;
      pctB[i] = bw > 0 ? (bars.close[i] - lo) / bw : 0.5;
      const c = bars.close[i];
      if (c > m) basisSide[i] = 1;
      else if (c < m) basisSide[i] = -1;
      if (c >= up) posZone[i] = 1;
      else if (c <= lo) posZone[i] = -1;

      if (i > 0 && Number.isFinite(upper[i - 1]) && Number.isFinite(lower[i - 1])) {
        const pc = bars.close[i - 1];
        if (c > up && pc <= upper[i - 1]) breakSide[i] = 1;
        else if (c < lo && pc >= lower[i - 1]) breakSide[i] = -1;

        if (pc > upper[i - 1] && c <= up) revertSide[i] = -1;
        else if (pc < lower[i - 1] && c >= lo) revertSide[i] = 1;
      }
    }
    return { basis, upper, lower, pctB, breakSide, revertSide, posZone, basisSide };
  }

  function computeMaRibbon(bars, params) {
    const type = String(params.type || 'EMA').toUpperCase();
    const len1 = Math.max(2, Math.round(params.len1 || 9));
    const len2 = Math.max(3, Math.round(params.len2 || 21));
    const len3 = Math.max(5, Math.round(params.len3 || 50));
    const len4 = Math.max(10, Math.round(params.len4 || 200));
    const ma1 = computeMa(bars.close, type, len1);
    const ma2 = computeMa(bars.close, type, len2);
    const ma3 = params.show3 !== false ? computeMa(bars.close, type, len3) : null;
    const ma4 = params.show4 !== false ? computeMa(bars.close, type, len4) : null;
    const crossSide = new Int8Array(bars.n);
    const alignSide = new Int8Array(bars.n);

    for (let i = 1; i < bars.n; i++) {
      if (Number.isFinite(ma1[i]) && Number.isFinite(ma2[i])) {
        if (Number.isFinite(ma1[i - 1]) && Number.isFinite(ma2[i - 1])) {
          if (ma1[i] > ma2[i] && ma1[i - 1] <= ma2[i - 1]) crossSide[i] = 1;
          else if (ma1[i] < ma2[i] && ma1[i - 1] >= ma2[i - 1]) crossSide[i] = -1;
        }
        const m3 = ma3 ? ma3[i] : NaN;
        if (ma1[i] > ma2[i] && (!Number.isFinite(m3) || ma2[i] > m3)) alignSide[i] = 1;
        else if (ma1[i] < ma2[i] && (!Number.isFinite(m3) || ma2[i] < m3)) alignSide[i] = -1;
      }
    }
    return { ma1, ma2, ma3, ma4, crossSide, alignSide };
  }

  function computeVwapBands(bars, params) {
    const n = bars.n;
    const vwap = new Float64Array(n).fill(NaN);
    const upper1 = new Float64Array(n).fill(NaN), lower1 = new Float64Array(n).fill(NaN);
    const upper2 = new Float64Array(n).fill(NaN), lower2 = new Float64Array(n).fill(NaN);
    const upper3 = new Float64Array(n).fill(NaN), lower3 = new Float64Array(n).fill(NaN);
    const m1 = Number(params.mult1) || 1.0;
    const m2 = Number(params.mult2) || 2.0;
    const m3 = Number(params.mult3) || 3.0;
    const useCairoMidnight = params.resetSession === 'cairoMidnight';
    const crossSide = new Int8Array(n);
    const bandZone = new Int8Array(n); // +/-1 in 1sigma band, +/-2 beyond 2sigma

    let curTd = '';
    let cumV = 0, cumPv = 0, cumP2v = 0;

    for (let i = 0; i < n; i++) {
      const td = useCairoMidnight ? bars.cairoInfo[i].cal : bars.nyInfo[i].tradingDate;
      if (td !== curTd) {
        curTd = td;
        cumV = 0; cumPv = 0; cumP2v = 0;
      }
      const tp = (bars.high[i] + bars.low[i] + bars.close[i]) / 3;
      const v = Math.max(1, bars.volume[i] || 1);
      cumV += v;
      cumPv += tp * v;
      cumP2v += tp * tp * v;
      const vw = cumPv / cumV;
      const variance = Math.max(0, (cumP2v / cumV) - (vw * vw));
      const sd = Math.sqrt(variance);
      vwap[i] = vw;
      upper1[i] = vw + sd * m1; lower1[i] = vw - sd * m1;
      upper2[i] = vw + sd * m2; lower2[i] = vw - sd * m2;
      upper3[i] = vw + sd * m3; lower3[i] = vw - sd * m3;

      if (i > 0 && Number.isFinite(vwap[i - 1])) {
        if (bars.close[i] > vw && bars.close[i - 1] <= vwap[i - 1]) crossSide[i] = 1;
        else if (bars.close[i] < vw && bars.close[i - 1] >= vwap[i - 1]) crossSide[i] = -1;
      }
      if (sd > 0) {
        if (bars.close[i] >= upper2[i]) bandZone[i] = 2;
        else if (bars.close[i] <= lower2[i]) bandZone[i] = -2;
        else if (bars.close[i] >= upper1[i]) bandZone[i] = 1;
        else if (bars.close[i] <= lower1[i]) bandZone[i] = -1;
      }
    }
    return { vwap, upper1, lower1, upper2, lower2, upper3, lower3, crossSide, bandZone };
  }

  function computeAnchoredVwap(bars, params) {
    const n = bars.n;
    const line = new Float64Array(n).fill(NaN);
    const upper = new Float64Array(n).fill(NaN);
    const lower = new Float64Array(n).fill(NaN);
    const crossSide = new Int8Array(n);
    const mode = params.anchorMode || 'rthOpen';
    const bandMult = Number(params.bandMult) || 1.0;

    let anchorIdx = -1;
    if (mode === 'customBar') {
      const targetMs = Number(params.anchorTimeMs) || 0;
      const targetBar = Number(params.anchorBarIdx);
      if (targetMs > 0) {
        let bestDiff = Infinity;
        for (let i = 0; i < n; i++) {
          const d = Math.abs(bars.time[i] - targetMs);
          if (d < bestDiff) { bestDiff = d; anchorIdx = i; }
        }
      } else if (Number.isInteger(targetBar) && targetBar >= 0 && targetBar < n) {
        anchorIdx = targetBar;
      }
    }

    let cumV = 0, cumPv = 0, cumP2v = 0;
    let curTd = '';
    let extremePx = mode === 'sessionHigh' ? -Infinity : Infinity;
    let started = false;

    for (let i = 0; i < n; i++) {
      const info = bars.nyInfo[i];
      const cInfo = bars.cairoInfo[i];
      const sessKey = mode === 'cairoOpen' ? cInfo.cal : info.tradingDate;
      if (sessKey !== curTd && mode !== 'customBar') {
        curTd = sessKey;
        cumV = 0; cumPv = 0; cumP2v = 0;
        started = false;
        extremePx = mode === 'sessionHigh' ? -Infinity : Infinity;
      }

      if (mode === 'rthOpen') {
        if (!started && info.mins >= 9 * 60 + 30) {
          started = true;
          anchorIdx = i;
        }
      } else if (mode === 'cairoOpen') {
        if (!started) {
          started = true;
          anchorIdx = i;
        }
      } else if (mode === 'sessionHigh') {
        if (bars.high[i] >= extremePx) {
          extremePx = bars.high[i];
          cumV = 0; cumPv = 0; cumP2v = 0;
          started = true;
          anchorIdx = i;
        }
      } else if (mode === 'sessionLow') {
        if (bars.low[i] <= extremePx) {
          extremePx = bars.low[i];
          cumV = 0; cumPv = 0; cumP2v = 0;
          started = true;
          anchorIdx = i;
        }
      } else if (mode === 'customBar') {
        if (anchorIdx >= 0 && i >= anchorIdx) started = true;
      }

      if (!started) continue;
      const tp = (bars.high[i] + bars.low[i] + bars.close[i]) / 3;
      const v = Math.max(1, bars.volume[i] || 1);
      cumV += v;
      cumPv += tp * v;
      cumP2v += tp * tp * v;
      const vw = cumPv / cumV;
      const sd = Math.sqrt(Math.max(0, (cumP2v / cumV) - vw * vw));
      line[i] = vw;
      upper[i] = vw + sd * bandMult;
      lower[i] = vw - sd * bandMult;

      if (i > 0 && Number.isFinite(line[i - 1])) {
        if (bars.close[i] > vw && bars.close[i - 1] <= line[i - 1]) crossSide[i] = 1;
        else if (bars.close[i] < vw && bars.close[i - 1] >= line[i - 1]) crossSide[i] = -1;
      }
    }
    return { line, upper, lower, anchorIdx, crossSide };
  }

  function computeTtmSqueeze(bars, params) {
    const n = bars.n;
    const len = Math.max(5, Math.round(params.length || 20));
    const bbMult = Number(params.bbMult) || 2.0;
    const kcMult = Number(params.kcMult) || 1.5;

    const sma = computeSma(bars.close, len);
    const ema = computeEma(bars.close, len);
    const atr = computeAtr(bars.high, bars.low, bars.close, len);

    const bbUpper = new Float64Array(n).fill(NaN);
    const bbLower = new Float64Array(n).fill(NaN);
    const kcUpper = new Float64Array(n).fill(NaN);
    const kcLower = new Float64Array(n).fill(NaN);
    const squeezeOn = new Uint8Array(n);
    const fireSide = new Int8Array(n);

    for (let i = len - 1; i < n; i++) {
      const m = sma[i];
      if (!Number.isFinite(m) || !Number.isFinite(ema[i]) || !Number.isFinite(atr[i])) continue;
      let sumSq = 0;
      for (let k = i - len + 1; k <= i; k++) {
        const diff = bars.close[k] - m;
        sumSq += diff * diff;
      }
      const sd = Math.sqrt(sumSq / len);
      bbUpper[i] = m + bbMult * sd;
      bbLower[i] = m - bbMult * sd;
      kcUpper[i] = ema[i] + kcMult * atr[i];
      kcLower[i] = ema[i] - kcMult * atr[i];
      squeezeOn[i] = (bbUpper[i] < kcUpper[i] && bbLower[i] > kcLower[i]) ? 1 : 0;

      if (i > 0 && squeezeOn[i - 1] === 1 && squeezeOn[i] === 0) {
        const mom = bars.close[i] - m;
        fireSide[i] = mom >= 0 ? 1 : -1;
      }
    }
    return { basis: sma, bbUpper, bbLower, kcUpper, kcLower, squeezeOn, fireSide };
  }

  function computeSuperTrend(bars, params) {
    const n = bars.n;
    const period = Math.max(2, Math.round(params.atrPeriod || 10));
    const mult = Math.max(0.5, Number(params.multiplier) || 3.0);
    const atr = computeAtr(bars.high, bars.low, bars.close, period);
    const line = new Float64Array(n).fill(NaN);
    const trend = new Int8Array(n);
    const flip = new Int8Array(n);

    let finalUpper = NaN, finalLower = NaN, dir = 1;
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(atr[i])) continue;
      const hl2 = (bars.high[i] + bars.low[i]) * 0.5;
      const basicUpper = hl2 + mult * atr[i];
      const basicLower = hl2 - mult * atr[i];

      if (!Number.isFinite(finalUpper)) {
        finalUpper = basicUpper;
        finalLower = basicLower;
        dir = bars.close[i] >= hl2 ? 1 : -1;
      } else {
        const pc = bars.close[i - 1];
        finalUpper = (basicUpper < finalUpper || pc > finalUpper) ? basicUpper : finalUpper;
        finalLower = (basicLower > finalLower || pc < finalLower) ? basicLower : finalLower;
        const prevDir = dir;
        if (dir === 1 && bars.close[i] < finalLower) dir = -1;
        else if (dir === -1 && bars.close[i] > finalUpper) dir = 1;
        if (dir !== prevDir) flip[i] = dir;
      }
      trend[i] = dir;
      line[i] = dir === 1 ? finalLower : finalUpper;
    }
    return { line, trend, flip };
  }

  function computeSessionRange(bars, startMins, endMins, opts = {}) {
    const n = bars.n;
    const segments = []; // { startBar, endBar, lockBar, high, low, mid, ext15Hi, ext15Lo, ext20Hi, ext20Lo, locked }
    const breakSide = new Int8Array(n);
    const sweepSide = new Int8Array(n);
    const insideArr = new Uint8Array(n);
    const aboveArr = new Uint8Array(n);
    const belowArr = new Uint8Array(n);

    let curSeg = null;
    let curTd = '';
    let brokeUp = false, brokeDn = false;
    let sweptUp = false, sweptDn = false;
    const wrapsMidnight = startMins > endMins;

    const inWindow = mins => wrapsMidnight
      ? (mins >= startMins || mins < endMins)
      : (mins >= startMins && mins < endMins);

    for (let i = 0; i < n; i++) {
      const info = bars.nyInfo[i];
      if (info.tradingDate !== curTd) {
        curTd = info.tradingDate;
        if (curSeg) curSeg.endBar = i - 1;
        curSeg = null;
        brokeUp = false; brokeDn = false;
        sweptUp = false; sweptDn = false;
      }

      if (inWindow(info.mins)) {
        if (!curSeg) {
          curSeg = {
            startBar: i,
            lockBar: i,
            endBar: i,
            high: bars.high[i],
            low: bars.low[i],
            mid: (bars.high[i] + bars.low[i]) * 0.5,
            locked: false
          };
          segments.push(curSeg);
        } else if (!curSeg.locked) {
          curSeg.high = Math.max(curSeg.high, bars.high[i]);
          curSeg.low = Math.min(curSeg.low, bars.low[i]);
          curSeg.mid = (curSeg.high + curSeg.low) * 0.5;
          curSeg.lockBar = i;
          curSeg.endBar = i;
        }
      } else if (curSeg && (!wrapsMidnight ? info.mins >= endMins : (info.mins >= endMins && info.mins < startMins))) {
        if (!curSeg.locked) {
          curSeg.locked = true;
          const rng = Math.max(TICK_SIZE, curSeg.high - curSeg.low);
          curSeg.ext15Hi = curSeg.high + rng * 0.5;
          curSeg.ext15Lo = curSeg.low - rng * 0.5;
          curSeg.ext20Hi = curSeg.high + rng;
          curSeg.ext20Lo = curSeg.low - rng;
        }
        curSeg.endBar = i;
        const c = bars.close[i], h = bars.high[i], l = bars.low[i];
        if (c >= curSeg.low && c <= curSeg.high) insideArr[i] = 1;
        else if (c > curSeg.high) aboveArr[i] = 1;
        else if (c < curSeg.low) belowArr[i] = 1;

        if (!brokeUp && c > curSeg.high) { brokeUp = true; breakSide[i] = 1; }
        if (!brokeDn && c < curSeg.low) { brokeDn = true; breakSide[i] = -1; }
        if (!sweptUp && h > curSeg.high && c < curSeg.high) { sweptUp = true; sweepSide[i] = -1; }
        if (!sweptDn && l < curSeg.low && c > curSeg.low) { sweptDn = true; sweepSide[i] = 1; }
      }
    }
    if (curSeg && !curSeg.locked) {
      const rng = Math.max(TICK_SIZE, curSeg.high - curSeg.low);
      curSeg.ext15Hi = curSeg.high + rng * 0.5;
      curSeg.ext15Lo = curSeg.low - rng * 0.5;
      curSeg.ext20Hi = curSeg.high + rng;
      curSeg.ext20Lo = curSeg.low - rng;
    }
    return { segments, breakSide, sweepSide, insideArr, aboveArr, belowArr };
  }

  function computePriorDayLevels(bars, priorSession) {
    const n = bars.n;
    const sweepSide = new Int8Array(n);
    const posArr = new Int8Array(n); // 1 above PDH, -1 below PDL
    if (!priorSession || !Number.isFinite(Number(priorSession.high)) || !Number.isFinite(Number(priorSession.low))) {
      return { available: false, high: NaN, low: NaN, close: NaN, sweepSide, posArr };
    }
    const pdh = Number(priorSession.high);
    const pdl = Number(priorSession.low);
    const pdc = Number.isFinite(Number(priorSession.close)) ? Number(priorSession.close) : NaN;
    let sweptH = false, sweptL = false;
    for (let i = 0; i < n; i++) {
      const h = bars.high[i], l = bars.low[i], c = bars.close[i];
      if (!sweptH && h > pdh && c < pdh) { sweptH = true; sweepSide[i] = -1; }
      if (!sweptL && l < pdl && c > pdl) { sweptL = true; sweepSide[i] = 1; }
      if (c > pdh) posArr[i] = 1;
      else if (c < pdl) posArr[i] = -1;
    }
    return { available: true, high: pdh, low: pdl, close: pdc, date: priorSession.date || '', sweepSide, posArr };
  }

  function computeRsi(bars, params) {
    const n = bars.n;
    const p = Math.max(2, Math.round(params.period || 14));
    const ob = Number(params.overbought) || 70;
    const os = Number(params.oversold) || 30;
    const sw = Math.max(2, Math.min(8, Math.round(params.swingLen || 3)));
    const rsi = new Float64Array(n).fill(NaN);
    const divergences = []; // { startBar, endBar, confirmBar, side, y0, y1 }
    const divSide = new Int8Array(n);
    const extreme = new Int8Array(n);

    let avgGain = 0, avgLoss = 0;
    for (let i = 1; i < n; i++) {
      const ch = bars.close[i] - bars.close[i - 1];
      const g = ch > 0 ? ch : 0;
      const l = ch < 0 ? -ch : 0;
      if (i <= p) {
        avgGain += g;
        avgLoss += l;
        if (i === p) {
          avgGain /= p;
          avgLoss /= p;
          const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
          rsi[i] = avgLoss === 0 ? 100 : 100 - (100 / (1 + rs));
        }
      } else {
        avgGain = (avgGain * (p - 1) + g) / p;
        avgLoss = (avgLoss * (p - 1) + l) / p;
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        rsi[i] = avgLoss === 0 ? 100 : 100 - (100 / (1 + rs));
      }
      if (Number.isFinite(rsi[i])) {
        if (rsi[i] >= ob) extreme[i] = -1;
        else if (rsi[i] <= os) extreme[i] = 1;
      }
    }

    // Strictly causal confirmed swing divergences
    if (params.showDivergence !== false) {
      let prevSh = null, prevSl = null;
      for (let i = p + sw * 2; i < n; i++) {
        const cand = i - sw;
        if (!Number.isFinite(rsi[cand])) continue;
        let isSh = true, isSl = true;
        for (let k = cand - sw; k <= cand + sw; k++) {
          if (k === cand) continue;
          if (!Number.isFinite(rsi[k]) || bars.high[k] >= bars.high[cand]) isSh = false;
          if (!Number.isFinite(rsi[k]) || bars.low[k] <= bars.low[cand]) isSl = false;
        }
        if (isSh) {
          if (prevSh && cand - prevSh.bar >= 5 && cand - prevSh.bar <= 65) {
            if (bars.high[cand] > prevSh.px && rsi[cand] < prevSh.rsi - 1.5) {
              divergences.push({ startBar: prevSh.bar, endBar: cand, confirmBar: i, side: -1, y0: prevSh.rsi, y1: rsi[cand] });
              divSide[i] = -1;
            }
          }
          prevSh = { bar: cand, px: bars.high[cand], rsi: rsi[cand] };
        }
        if (isSl) {
          if (prevSl && cand - prevSl.bar >= 5 && cand - prevSl.bar <= 65) {
            if (bars.low[cand] < prevSl.px && rsi[cand] > prevSl.rsi + 1.5) {
              divergences.push({ startBar: prevSl.bar, endBar: cand, confirmBar: i, side: 1, y0: prevSl.rsi, y1: rsi[cand] });
              divSide[i] = 1;
            }
          }
          prevSl = { bar: cand, px: bars.low[cand], rsi: rsi[cand] };
        }
      }
    }

    return { rsi, divergences, divSide, extreme, overbought: ob, oversold: os };
  }

  function computeMacd(bars, params) {
    const n = bars.n;
    const fast = Math.max(2, Math.round(params.fast || 12));
    const slow = Math.max(fast + 1, Math.round(params.slow || 26));
    const sigLen = Math.max(2, Math.round(params.signal || 9));
    const eFast = computeEma(bars.close, fast);
    const eSlow = computeEma(bars.close, slow);
    const macd = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (Number.isFinite(eFast[i]) && Number.isFinite(eSlow[i])) macd[i] = eFast[i] - eSlow[i];
    }
    const signal = computeEma(macd, sigLen);
    const hist = new Float64Array(n).fill(NaN);
    const crossSide = new Int8Array(n);
    const alignSide = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      if (Number.isFinite(macd[i]) && Number.isFinite(signal[i])) {
        hist[i] = macd[i] - signal[i];
        if (i > 0 && Number.isFinite(hist[i - 1])) {
          if (hist[i] > 0 && hist[i - 1] <= 0) crossSide[i] = 1;
          else if (hist[i] < 0 && hist[i - 1] >= 0) crossSide[i] = -1;
        }
        if (macd[i] > 0 && hist[i] > 0) alignSide[i] = 1;
        else if (macd[i] < 0 && hist[i] < 0) alignSide[i] = -1;
      }
    }
    return { macd, signal, hist, crossSide, alignSide };
  }

  function computeAtrTape(bars, params) {
    const n = bars.n;
    const atrP = Math.max(2, Math.round(params.atrPeriod || 14));
    const volP = Math.max(5, Math.round(params.volPeriod || 20));
    const atr = computeAtr(bars.high, bars.low, bars.close, atrP);
    const atrBase = computeSma(Array.from(atr, v => (Number.isFinite(v) ? v : 0)), 40);
    const volSma = computeSma(bars.volume, volP);
    const relVol = new Float64Array(n).fill(NaN);
    const highVolFlag = new Uint8Array(n);
    const volSpikeFlag = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      if (Number.isFinite(volSma[i]) && volSma[i] > 0) {
        relVol[i] = bars.volume[i] / volSma[i];
        if (relVol[i] >= 2.0) volSpikeFlag[i] = 1;
      }
      if (Number.isFinite(atr[i]) && Number.isFinite(atrBase[i]) && atrBase[i] > 0 && atr[i] >= atrBase[i] * 1.28) {
        highVolFlag[i] = 1;
      }
    }
    return { atr, relVol, highVolFlag, volSpikeFlag };
  }

  // ==================== TIMEFRAME AGGREGATOR (CAIRO TIME BUCKETS) ====================
  function aggregateFramesByTimeframe(frames, tf) {
    const tfMins = timeframeToMinutes(tf);
    if (!Array.isArray(frames) || !frames.length || !tfMins) {
      return Array.isArray(frames) ? frames : [];
    }
    const out = [];
    let cur = null;
    const pad2 = n => (n < 10 ? '0' + n : String(n));

    const flush = () => {
      if (!cur) return;
      const lowTick = Math.round(cur.low / TICK_SIZE);
      const fp = [];
      if (cur.fpMap.size > 0) {
        const sortedTicks = Array.from(cur.fpMap.keys()).sort((a, b) => a - b);
        for (let k = 0; k < sortedTicks.length; k++) {
          const absT = sortedTicks[k];
          const [bV, uV, aV] = cur.fpMap.get(absT);
          const off = absT - lowTick;
          fp.push([off >= 0 && off < 2000 ? off : absT, bV, uV, aV]);
        }
      }
      out.push({
        localIndex: out.length,
        barIndex: cur.lastFrame.barIndex ?? cur.srcEndIdx,
        srcStartIdx: cur.srcStartIdx,
        srcEndIdx: cur.srcEndIdx,
        srcStartBarIndex: cur.firstFrame.barIndex ?? cur.srcStartIdx,
        srcEndBarIndex: cur.lastFrame.barIndex ?? cur.srcEndIdx,
        bucketId: cur.bucketId,
        traceId: `${tf}:${cur.bucketId}`,
        bar: [cur.startMs, cur.open, cur.high, cur.low, cur.close, cur.volume, cur.delta],
        delta: cur.delta,
        cumulativeDelta: cur.lastFrame.cumulativeDelta ?? 0,
        footprint: fp,
        isForming: Boolean(cur.lastFrame.isForming),
        phaseStart: cur.firstFrame.phaseStart,
        sessionPhase: cur.lastFrame.sessionPhase,
        regime: cur.lastFrame.regime,
        regimeLabel: cur.lastFrame.regimeLabel,
        allowedDir: cur.lastFrame.allowedDir,
        levels: cur.lastFrame.levels,
        effortEma: cur.lastFrame.effortEma,
        profileShape: cur.lastFrame.profileShape,
        structure: cur.lastFrame.structure,
        tapeFast: cur.tapeFast,
        tapeRatio: cur.maxTapeRatio,
        tapeDir: cur.lastTapeDir,
        tapeResponse: cur.lastFrame.tapeResponse,
        heavy: cur.heavy,
        hud: cur.lastFrame.hud,
        agreement: cur.agreement,
        proposed: cur.proposed,
        deferred: cur.deferred,
        earlyAbsSignal: cur.earlyAbsSignal,
        stopRunSignal: cur.stopRunSignal,
        retest50Signal: cur.retest50Signal,
        reaction: cur.reaction,
        effortLabel: cur.effortLabel,
        effortScore: cur.effortScore,
        zoneRead: cur.lastFrame.zoneRead,
        context: cur.lastFrame.context,
        markers: cur.markers
      });
      cur = null;
    };

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (!f || !Array.isArray(f.bar)) continue;
      const ms = Number(f.bar[0]) || 0;
      const o = Number(f.bar[1]) || 0;
      const h = Number(f.bar[2]) || 0;
      const l = Number(f.bar[3]) || 0;
      const c = Number(f.bar[4]) || 0;
      const vol = Number(f.bar[5]) || 0;
      const d = Number(f.bar[6] ?? f.delta ?? 0);
      const ci = getCairoTimeInfo(ms);
      const bStartMin = Math.floor(ci.mins / tfMins) * tfMins;
      const bH = Math.floor(bStartMin / 60);
      const bM = bStartMin % 60;
      const bucketId = `${tf}_${ci.cal}_${pad2(bH)}${pad2(bM)}`;

      if (!cur || cur.bucketId !== bucketId) {
        flush();
        cur = {
          bucketId,
          startMs: ms,
          open: o,
          high: h,
          low: l,
          close: c,
          volume: vol,
          delta: d,
          srcStartIdx: i,
          srcEndIdx: i,
          firstFrame: f,
          lastFrame: f,
          fpMap: new Map(),
          tapeFast: Boolean(f.tapeFast),
          maxTapeRatio: Number(f.tapeRatio) || 0,
          lastTapeDir: f.tapeDir || 0,
          heavy: f.heavy || null,
          agreement: f.agreement || null,
          proposed: f.proposed || null,
          deferred: f.deferred || null,
          earlyAbsSignal: f.earlyAbsSignal || 0,
          stopRunSignal: f.stopRunSignal || 0,
          retest50Signal: f.retest50Signal || 0,
          reaction: f.reaction || 0,
          effortLabel: f.effortLabel || null,
          effortScore: f.effortScore || 0,
          markers: Array.isArray(f.markers) ? [...f.markers] : []
        };
      } else {
        cur.high = Math.max(cur.high, h);
        cur.low = Math.min(cur.low, l);
        cur.close = c;
        cur.volume += vol;
        cur.delta += d;
        cur.srcEndIdx = i;
        cur.lastFrame = f;
        if (f.tapeFast) cur.tapeFast = true;
        if ((Number(f.tapeRatio) || 0) > cur.maxTapeRatio) cur.maxTapeRatio = Number(f.tapeRatio) || 0;
        if (f.tapeDir) cur.lastTapeDir = f.tapeDir;
        if (f.heavy) cur.heavy = f.heavy;
        if (f.agreement) cur.agreement = f.agreement;
        if (f.proposed && (!cur.proposed || (f.proposed.votes || 0) >= (cur.proposed.votes || 0))) cur.proposed = f.proposed;
        if (f.deferred) cur.deferred = f.deferred;
        if (f.earlyAbsSignal) cur.earlyAbsSignal = f.earlyAbsSignal;
        if (f.stopRunSignal) cur.stopRunSignal = f.stopRunSignal;
        if (f.retest50Signal) cur.retest50Signal = f.retest50Signal;
        if (f.reaction) cur.reaction = f.reaction;
        if (f.effortLabel && Math.abs(f.effortScore || 0) >= Math.abs(cur.effortScore || 0)) {
          cur.effortLabel = f.effortLabel;
          cur.effortScore = f.effortScore || 0;
        }
        if (Array.isArray(f.markers) && f.markers.length) {
          for (let m = 0; m < f.markers.length; m++) cur.markers.push(f.markers[m]);
        }
      }

      if (Array.isArray(f.footprint) && f.footprint.length) {
        for (let r = 0; r < f.footprint.length; r++) {
          const dec = decodeFootprintRow(f.footprint[r], l);
          if (!dec) continue;
          const absTick = Math.round(dec.px / TICK_SIZE);
          const row = f.footprint[r];
          const bidV = Number(row[1]) || 0;
          const unV = row.length >= 4 ? (Number(row[2]) || 0) : 0;
          const askV = row.length >= 4 ? (Number(row[3]) || 0) : (Number(row[2]) || 0);
          let acc = cur.fpMap.get(absTick);
          if (!acc) {
            acc = [0, 0, 0];
            cur.fpMap.set(absTick, acc);
          }
          acc[0] += bidV;
          acc[1] += unV;
          acc[2] += askV;
        }
      }
    }
    flush();
    return out;
  }

  // ==================== BAR NORMALIZER & MASTER RUNNER ====================
  function extractBars(frames, maxLen) {
    const rawLen = Array.isArray(frames) ? frames.length : 0;
    const n = maxLen != null ? Math.min(rawLen, maxLen) : rawLen;
    const time = new Float64Array(n);
    const open = new Float64Array(n);
    const high = new Float64Array(n);
    const low = new Float64Array(n);
    const close = new Float64Array(n);
    const volume = new Float64Array(n);
    const delta = new Float64Array(n);
    const nyInfo = new Array(n);
    const cairoInfo = new Array(n);

    for (let i = 0; i < n; i++) {
      const f = frames[i];
      const b = f?.bar || [];
      const t = Number(b[0]) || 0;
      time[i] = t;
      open[i] = Number(b[1]) || 0;
      high[i] = Number(b[2]) || 0;
      low[i] = Number(b[3]) || 0;
      close[i] = Number(b[4]) || 0;
      volume[i] = Number(b[5]) || 0;
      delta[i] = Number(b[6] ?? f?.delta ?? 0);
      nyInfo[i] = getNyTimeInfo(t);
      cairoInfo[i] = getCairoTimeInfo(t);
    }
    return { n, time, open, high, low, close, volume, delta, nyInfo, cairoInfo };
  }

  function summarizePriorSession(session) {
    const frames = (session?.frames || []).filter(f => f && !f.isForming && Array.isArray(f.bar));
    if (!frames.length) return null;
    let hi = -Infinity, lo = Infinity, cl = Number(frames[frames.length - 1].bar[4]);
    for (let i = 0; i < frames.length; i++) {
      const b = frames[i].bar;
      if (Number(b[2]) > hi) hi = Number(b[2]);
      if (Number(b[3]) < lo) lo = Number(b[3]);
    }
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null;
    return { high: hi, low: lo, close: cl, date: session.date || '' };
  }

  function computeSingleOnBars(bars, frames, id, params, context = {}) {
    switch (id) {
      case 'fvg': return computeFvg(bars, params);
      case 'orderBlocks': return computeOrderBlocks(bars, params);
      case 'liqSweeps': return computeLiqSweeps(bars, params);
      case 'bigPrints': return computeBigPrints(bars, frames, params);
      case 'edgeExhaustion': return computeEdgeExhaustion(bars, frames, params);
      case 'bollinger': return computeBollingerBands(bars, params);
      case 'maRibbon': return computeMaRibbon(bars, params);
      case 'vwapBands': return computeVwapBands(bars, params);
      case 'anchoredVwap': return computeAnchoredVwap(bars, params);
      case 'ttmSqueeze': return computeTtmSqueeze(bars, params);
      case 'supertrend': return computeSuperTrend(bars, params);
      case 'initialBalance': {
        const mins = Math.max(15, Math.min(180, Math.round(params.ibMinutes || 60)));
        return computeSessionRange(bars, 9 * 60 + 30, 9 * 60 + 30 + mins);
      }
      case 'orb': {
        const mins = Math.max(5, Math.min(60, Math.round(params.orbMinutes || 15)));
        return computeSessionRange(bars, 9 * 60 + 30, 9 * 60 + 30 + mins);
      }
      case 'overnightRange': return computeSessionRange(bars, 18 * 60, 9 * 60 + 30);
      case 'priorDayLevels': return computePriorDayLevels(bars, context.priorSession || null);
      case 'rsi': return computeRsi(bars, params);
      case 'macd': return computeMacd(bars, params);
      case 'atrTape': return computeAtrTape(bars, params);
      default: return null;
    }
  }

  // Strictly causal non-repainting projection from HTF candles onto base chart indices.
  // An HTF candle j only finalizes onto the chart at htfFrames[j].srcEndIdx (zero future leak).
  function projectHtfIndicatorToBase(id, htfData, htfFrames, baseN, tf, rawToView = null) {
    if (!htfData || !Array.isArray(htfFrames) || !htfFrames.length || baseN <= 0) return htfData;
    const lastIdx = htfFrames.length - 1;
    const clampHtf = idx => Math.max(0, Math.min(lastIdx, Math.round(idx)));
    const mapRaw = r => {
      if (!rawToView) return Math.max(0, Math.min(baseN - 1, r));
      const v = rawToView[Math.max(0, Math.min(rawToView.length - 1, r))];
      return v >= 0 ? v : Math.max(0, Math.min(baseN - 1, rawToView.length - 1));
    };
    const mapStart = htfIdx => mapRaw(htfFrames[clampHtf(htfIdx)].srcStartIdx ?? clampHtf(htfIdx));
    const mapEnd = htfIdx => mapRaw(htfFrames[clampHtf(htfIdx)].srcEndIdx ?? clampHtf(htfIdx));

    const projectSeries = (src, ArrCtor = Float64Array, fillVal = NaN) => {
      if (!src) return null;
      const out = new ArrCtor(baseN);
      if (Number.isNaN(fillVal)) out.fill(NaN);
      for (let j = 0; j < htfFrames.length; j++) {
        const sIdx = mapEnd(j);
        const nextEnd = j + 1 < htfFrames.length ? Math.max(sIdx + 1, mapEnd(j + 1)) : baseN;
        const val = src[j];
        for (let b = sIdx; b < nextEnd && b < baseN; b++) out[b] = val;
      }
      return out;
    };

    const projectEvents = (src, ArrCtor = Int8Array) => {
      if (!src) return null;
      const out = new ArrCtor(baseN);
      for (let j = 0; j < htfFrames.length; j++) {
        if (src[j]) out[mapEnd(j)] = src[j];
      }
      return out;
    };

    if (id === 'fvg') {
      return {
        tf,
        zones: (htfData.zones || []).map(z => ({
          ...z,
          tf,
          startBar: mapStart(z.startBar),
          createdBar: mapEnd(z.createdBar),
          endBar: z.endBar >= 0 ? mapEnd(z.endBar) : -1,
          invertedBar: z.invertedBar >= 0 ? mapEnd(z.invertedBar) : -1
        })),
        barSignals: (htfData.barSignals || []).map(ev => ({ ...ev, bar: mapEnd(ev.bar), tf }))
      };
    }
    if (id === 'orderBlocks') {
      return {
        tf,
        zones: (htfData.zones || []).map(z => ({
          ...z,
          tf,
          startBar: mapStart(z.startBar),
          createdBar: mapEnd(z.createdBar),
          endBar: z.endBar >= 0 ? mapEnd(z.endBar) : -1,
          breakerBar: z.breakerBar >= 0 ? mapEnd(z.breakerBar) : -1
        })),
        barSignals: (htfData.barSignals || []).map(ev => ({ ...ev, bar: mapEnd(ev.bar), tf }))
      };
    }
    if (id === 'liqSweeps') {
      return {
        tf,
        pools: (htfData.pools || []).map(p => ({
          ...p,
          tf,
          startBar: mapStart(p.startBar),
          confirmBar: mapEnd(p.confirmBar),
          endBar: p.endBar >= 0 ? mapEnd(p.endBar) : -1,
          sweptBar: p.sweptBar >= 0 ? mapEnd(p.sweptBar) : -1
        })),
        sweeps: (htfData.sweeps || []).map(sw => ({ ...sw, bar: mapEnd(sw.bar), tf }))
      };
    }
    if (id === 'bigPrints') {
      return {
        tf,
        bubbles: (htfData.bubbles || []).map(b => ({ ...b, bar: mapEnd(b.bar), tf })),
        barSide: projectEvents(htfData.barSide, Int8Array)
      };
    }
    if (id === 'edgeExhaustion') {
      return {
        tf,
        flags: (htfData.flags || []).map(fl => ({ ...fl, bar: mapEnd(fl.bar), tf }))
      };
    }
    if (id === 'bollinger') {
      return {
        tf,
        basis: projectSeries(htfData.basis),
        upper: projectSeries(htfData.upper),
        lower: projectSeries(htfData.lower),
        pctB: projectSeries(htfData.pctB),
        breakSide: projectEvents(htfData.breakSide, Int8Array),
        revertSide: projectEvents(htfData.revertSide, Int8Array),
        posZone: projectSeries(htfData.posZone, Int8Array, 0),
        basisSide: projectSeries(htfData.basisSide, Int8Array, 0)
      };
    }
    if (id === 'maRibbon') {
      return {
        tf,
        ma1: projectSeries(htfData.ma1),
        ma2: projectSeries(htfData.ma2),
        ma3: projectSeries(htfData.ma3),
        ma4: projectSeries(htfData.ma4),
        crossSide: projectEvents(htfData.crossSide, Int8Array),
        alignSide: projectSeries(htfData.alignSide, Int8Array, 0)
      };
    }
    if (id === 'ttmSqueeze') {
      return {
        tf,
        basis: projectSeries(htfData.basis),
        bbUpper: projectSeries(htfData.bbUpper),
        bbLower: projectSeries(htfData.bbLower),
        kcUpper: projectSeries(htfData.kcUpper),
        kcLower: projectSeries(htfData.kcLower),
        squeezeOn: projectSeries(htfData.squeezeOn, Uint8Array, 0),
        fireSide: projectEvents(htfData.fireSide, Int8Array)
      };
    }
    if (id === 'supertrend') {
      return {
        tf,
        line: projectSeries(htfData.line),
        trend: projectSeries(htfData.trend, Int8Array, 0),
        flip: projectEvents(htfData.flip, Int8Array)
      };
    }
    if (id === 'rsi') {
      return {
        tf,
        rsi: projectSeries(htfData.rsi),
        divergences: (htfData.divergences || []).map(d => ({
          ...d,
          startBar: mapEnd(d.startBar),
          endBar: mapEnd(d.endBar),
          confirmBar: mapEnd(d.confirmBar)
        })),
        divSide: projectEvents(htfData.divSide, Int8Array),
        extreme: projectSeries(htfData.extreme, Int8Array, 0),
        overbought: htfData.overbought,
        oversold: htfData.oversold
      };
    }
    if (id === 'macd') {
      return {
        tf,
        macd: projectSeries(htfData.macd),
        signal: projectSeries(htfData.signal),
        hist: projectSeries(htfData.hist),
        crossSide: projectEvents(htfData.crossSide, Int8Array),
        alignSide: projectSeries(htfData.alignSide, Int8Array, 0)
      };
    }
    if (id === 'atrTape') {
      return {
        tf,
        atr: projectSeries(htfData.atr),
        relVol: projectSeries(htfData.relVol),
        highVolFlag: projectSeries(htfData.highVolFlag, Uint8Array, 0),
        volSpikeFlag: projectEvents(htfData.volSpikeFlag, Uint8Array)
      };
    }
    return htfData;
  }

  function computeSingleIndicator(bars, frames, id, params, context = {}) {
    const tf = params?.timeframe || 'chart';
    const tfMins = timeframeToMinutes(tf);
    const chartTf = context.chartTimeframe || '40R';
    if (tf !== 'chart' && tfMins > 0 && tf !== chartTf) {
      // If chart is viewing aggregated time bars and caller supplies underlying rawFrames + mapping, use rawFrames
      let srcFrames = frames;
      let rawToView = null;
      if (Array.isArray(context.rawFrames) && context.rawFrames.length && Array.isArray(frames) && frames.length) {
        const lastViewEndRaw = frames[frames.length - 1].srcEndIdx;
        if (Number.isInteger(lastViewEndRaw) && lastViewEndRaw >= 0 && lastViewEndRaw < context.rawFrames.length) {
          srcFrames = context.rawFrames.slice(0, lastViewEndRaw + 1);
          rawToView = new Int32Array(srcFrames.length).fill(-1);
          for (let vi = 0; vi < frames.length; vi++) {
            const s = frames[vi].srcStartIdx ?? vi;
            const e = frames[vi].srcEndIdx ?? vi;
            for (let r = Math.max(0, s); r <= Math.min(srcFrames.length - 1, e); r++) {
              rawToView[r] = vi;
            }
          }
        }
      }
      const htfCache = context._htfCache;
      let htfEntry = htfCache ? htfCache.get(tf) : null;
      if (!htfEntry) {
        const htfFrames = aggregateFramesByTimeframe(srcFrames, tf);
        const htfBars = extractBars(htfFrames);
        htfEntry = { htfFrames, htfBars };
        if (htfCache) htfCache.set(tf, htfEntry);
      }
      const lastSrc = srcFrames[srcFrames.length - 1];
      const isLastHtfIncomplete = Boolean(lastSrc?.isForming) || Boolean(context.isReplayPartial);
      const isDiscreteStruct = id === 'fvg' || id === 'orderBlocks' || id === 'liqSweeps';
      if (isDiscreteStruct && isLastHtfIncomplete && htfEntry.htfFrames.length > 0) {
        const closedCount = Math.max(0, htfEntry.htfFrames.length - 1);
        const closedFrames = htfEntry.htfFrames.slice(0, closedCount);
        const closedBars = extractBars(closedFrames);
        const htfData = computeSingleOnBars(closedBars, closedFrames, id, params, context);
        return projectHtfIndicatorToBase(id, htfData, closedFrames, bars.n, tf, rawToView);
      }
      const htfData = computeSingleOnBars(htfEntry.htfBars, htfEntry.htfFrames, id, params, context);
      return projectHtfIndicatorToBase(id, htfData, htfEntry.htfFrames, bars.n, tf, rawToView);
    }
    return computeSingleOnBars(bars, frames, id, params, context);
  }

  function computeSessionIndicators(frames, instances = [], context = {}) {
    const maxLen = context.maxIdx != null ? context.maxIdx + 1 : undefined;
    const bars = extractBars(frames, maxLen);
    const activeFrames = maxLen != null ? frames.slice(0, bars.n) : frames;
    const isReplayPartial = Boolean(maxLen != null && Array.isArray(frames) && maxLen < frames.length);
    const runCtx = { ...context, isReplayPartial, _htfCache: new Map() };
    const byUid = new Map();
    const overlays = [];
    const subpanes = [];

    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i];
      if (!inst || !inst.enabled || inst.visible === false) continue;
      const def = INDICATOR_BY_ID.get(inst.id);
      if (!def) continue;
      const params = { ...def.defaultParams, ...(inst.params || {}) };
      const data = computeSingleIndicator(bars, activeFrames, inst.id, params, runCtx);
      const item = { uid: inst.uid || inst.id, id: inst.id, def, params, data };
      byUid.set(item.uid, item);
      if (def.pane === 'subpane') subpanes.push(item);
      else overlays.push(item);
    }

    return { n: bars.n, bars, byUid, overlays, subpanes };
  }

  // ==================== CANONICAL BACKTEST SIGNAL EXTRACTOR ====================
  function computeCanonicalSignalsForSession(frames, context = {}) {
    const bars = extractBars(frames);
    const n = bars.n;
    const empty = { n, bars, barData: Array.from({ length: n }, () => ({ bullTriggers: [], bearTriggers: [], allTags: [], bullTags: [], bearTags: [] })) };
    if (n < 5) return empty;

    const getDef = id => INDICATOR_BY_ID.get(id)?.defaultParams || {};
    const fvg = computeFvg(bars, getDef('fvg'));
    const ob = computeOrderBlocks(bars, getDef('orderBlocks'));
    const liq = computeLiqSweeps(bars, getDef('liqSweeps'));
    const bp = computeBigPrints(bars, frames, getDef('bigPrints'));
    const ex = computeEdgeExhaustion(bars, frames, getDef('edgeExhaustion'));
    const bb = computeBollingerBands(bars, getDef('bollinger'));
    const ma = computeMaRibbon(bars, getDef('maRibbon'));
    const vwb = computeVwapBands(bars, getDef('vwapBands'));
    const avw = computeAnchoredVwap(bars, getDef('anchoredVwap'));
    const sqz = computeTtmSqueeze(bars, getDef('ttmSqueeze'));
    const st = computeSuperTrend(bars, getDef('supertrend'));
    const ib = computeSessionRange(bars, 9 * 60 + 30, 10 * 60 + 30);
    const orb = computeSessionRange(bars, 9 * 60 + 30, 9 * 60 + 45);
    const onr = computeSessionRange(bars, 18 * 60, 9 * 60 + 30);
    const pdl = computePriorDayLevels(bars, context.priorSession || null);
    const rsi = computeRsi(bars, getDef('rsi'));
    const macd = computeMacd(bars, getDef('macd'));
    const atr = computeAtrTape(bars, getDef('atrTape'));

    // Time-based 5m & 15m Cairo HTF structural studies projected causally onto base frames
    const htfCache = new Map();
    const htfCtx = { ...context, _htfCache: htfCache };
    const fvg5m = computeSingleIndicator(bars, frames, 'fvg', { ...getDef('fvg'), timeframe: '5m' }, htfCtx);
    const ob5m = computeSingleIndicator(bars, frames, 'orderBlocks', { ...getDef('orderBlocks'), timeframe: '5m' }, htfCtx);
    const liq5m = computeSingleIndicator(bars, frames, 'liqSweeps', { ...getDef('liqSweeps'), timeframe: '5m' }, htfCtx);
    const bb5m = computeSingleIndicator(bars, frames, 'bollinger', { ...getDef('bollinger'), timeframe: '5m' }, htfCtx);
    const fvg15m = computeSingleIndicator(bars, frames, 'fvg', { ...getDef('fvg'), timeframe: '15m' }, htfCtx);
    const ob15m = computeSingleIndicator(bars, frames, 'orderBlocks', { ...getDef('orderBlocks'), timeframe: '15m' }, htfCtx);
    const liq15m = computeSingleIndicator(bars, frames, 'liqSweeps', { ...getDef('liqSweeps'), timeframe: '15m' }, htfCtx);

    const barData = new Array(n);
    for (let i = 0; i < n; i++) {
      barData[i] = {
        bullTriggers: [],
        bearTriggers: [],
        allTags: [],
        bullTags: [],
        bearTags: []
      };
    }

    const pushTrig = (bar, side, tag) => {
      if (bar < 0 || bar >= n || !side) return;
      if (side > 0) barData[bar].bullTriggers.push(tag);
      else barData[bar].bearTriggers.push(tag);
    };

    for (const ev of fvg.barSignals) pushTrig(ev.bar, ev.side, ev.kind);
    for (const ev of ob.barSignals) pushTrig(ev.bar, ev.side, ev.kind);
    for (const sw of liq.sweeps) pushTrig(sw.bar, sw.side, 'IND:Liq Sweep (EQH/L)');
    for (const fl of ex.flags) pushTrig(fl.bar, fl.side, 'IND:Zero-Print Edge');

    // HTF 5m & 15m triggers
    for (const ev of fvg5m?.barSignals || []) {
      if (ev.kind === 'IND:FVG Retest') pushTrig(ev.bar, ev.side, 'IND:5m FVG Retest');
      else if (ev.kind === 'IND:IFVG Flip') pushTrig(ev.bar, ev.side, 'IND:5m IFVG Flip');
    }
    for (const ev of ob5m?.barSignals || []) {
      if (ev.kind === 'IND:OB Retest') pushTrig(ev.bar, ev.side, 'IND:5m OB Retest');
    }
    for (const sw of liq5m?.sweeps || []) pushTrig(sw.bar, sw.side, 'IND:5m Liq Sweep');

    for (const ev of fvg15m?.barSignals || []) {
      if (ev.kind === 'IND:FVG Retest') pushTrig(ev.bar, ev.side, 'IND:15m FVG Retest');
      else if (ev.kind === 'IND:IFVG Flip') pushTrig(ev.bar, ev.side, 'IND:15m IFVG Flip');
    }
    for (const ev of ob15m?.barSignals || []) {
      if (ev.kind === 'IND:OB Retest') pushTrig(ev.bar, ev.side, 'IND:15m OB Retest');
    }
    for (const sw of liq15m?.sweeps || []) pushTrig(sw.bar, sw.side, 'IND:15m Liq Sweep');

    // Mark active FVG / OB / EQH/EQL zone occupancy causally
    const markZoneOccupancy = (zones, tag) => {
      for (const z of zones || []) {
        const lastB = z.endBar >= 0 ? Math.min(n - 1, z.endBar) : n - 1;
        for (let i = z.createdBar + 1; i <= lastB; i++) {
          if (bars.low[i] <= z.high && bars.high[i] >= z.low) {
            barData[i].allTags.push(tag);
          }
        }
      }
    };
    markZoneOccupancy(fvg.zones, 'IND:In FVG Zone');
    markZoneOccupancy(ob.zones, 'IND:In OB Zone');
    markZoneOccupancy(fvg5m?.zones, 'IND:In 5m FVG Zone');
    markZoneOccupancy(ob5m?.zones, 'IND:In 5m OB Zone');
    markZoneOccupancy(fvg15m?.zones, 'IND:In 15m FVG Zone');
    markZoneOccupancy(ob15m?.zones, 'IND:In 15m OB Zone');

    for (const p of liq.pools) {
      const lastB = p.endBar >= 0 ? Math.min(n - 1, p.endBar) : n - 1;
      for (let i = p.confirmBar; i <= lastB; i++) {
        if (Math.abs(bars.close[i] - p.price) <= 3.0) {
          barData[i].allTags.push('IND:Near EQH/EQL Pool');
        }
      }
    }

    for (let i = 0; i < n; i++) {
      const bd = barData[i];
      if (bp.barSide[i]) pushTrig(i, bp.barSide[i], 'IND:Big Print');
      if (bb.breakSide[i]) pushTrig(i, bb.breakSide[i], 'IND:BB Breakout');
      if (bb.revertSide[i]) pushTrig(i, bb.revertSide[i], 'IND:BB Rejection');
      if (bb5m?.breakSide?.[i]) pushTrig(i, bb5m.breakSide[i], 'IND:5m BB Breakout');
      if (ma.crossSide[i]) pushTrig(i, ma.crossSide[i], 'IND:MA Cross');
      if (vwb.crossSide[i]) pushTrig(i, vwb.crossSide[i], 'IND:VWAP Reclaim/Rej');
      if (avw.crossSide[i]) pushTrig(i, avw.crossSide[i], 'IND:AVWAP Cross');
      if (sqz.fireSide[i]) pushTrig(i, sqz.fireSide[i], 'IND:Squeeze Fire');
      if (st.flip[i]) pushTrig(i, st.flip[i], 'IND:SuperTrend Flip');
      if (ib.breakSide[i]) pushTrig(i, ib.breakSide[i], 'IND:IB Break');
      if (orb.breakSide[i]) pushTrig(i, orb.breakSide[i], 'IND:ORB Break');
      if (onr.sweepSide[i]) pushTrig(i, onr.sweepSide[i], 'IND:ON Sweep');
      if (pdl.sweepSide[i]) pushTrig(i, pdl.sweepSide[i], 'IND:PD Sweep');
      if (rsi.divSide[i]) pushTrig(i, rsi.divSide[i], 'IND:RSI Divergence');
      if (macd.crossSide[i]) pushTrig(i, macd.crossSide[i], 'IND:MACD Cross');

      // Context tags (non-directional & side-aligned)
      if (bb.basisSide[i] === 1) bd.bullTags.push('IND:BB Above/Below Basis');
      else if (bb.basisSide[i] === -1) bd.bearTags.push('IND:BB Above/Below Basis');
      if (bb.posZone[i] !== 0) bd.allTags.push('IND:BB ±2σ Ext');

      if (ma.alignSide[i] === 1) bd.bullTags.push('IND:MA Ribbon Aligned');
      else if (ma.alignSide[i] === -1) bd.bearTags.push('IND:MA Ribbon Aligned');

      if (st.trend[i] === 1) bd.bullTags.push('IND:SuperTrend Aligned');
      else if (st.trend[i] === -1) bd.bearTags.push('IND:SuperTrend Aligned');

      if (Number.isFinite(avw.line[i])) {
        if (bars.close[i] > avw.line[i]) bd.bullTags.push('IND:AVWAP Aligned');
        else if (bars.close[i] < avw.line[i]) bd.bearTags.push('IND:AVWAP Aligned');
      }

      if (Math.abs(vwb.bandZone[i]) === 1) bd.allTags.push('IND:VWAP ±1σ Band');
      if (Math.abs(vwb.bandZone[i]) === 2) bd.allTags.push('IND:VWAP ±2σ Ext');
      if (sqz.squeezeOn[i]) bd.allTags.push('IND:Squeeze ON');

      if (ib.insideArr[i]) bd.allTags.push('IND:Inside IB');
      if (ib.aboveArr[i] || ib.belowArr[i]) bd.allTags.push('IND:Outside IB');
      if (orb.insideArr[i]) bd.allTags.push('IND:Inside ORB');
      if (onr.aboveArr[i] || onr.belowArr[i]) bd.allTags.push('IND:Above/Below ON Range');
      if (pdl.posArr[i] !== 0) bd.allTags.push('IND:Above/Below Prior Day');

      if (rsi.extreme[i] !== 0) bd.allTags.push('IND:RSI Extreme (70/30)');
      if (macd.alignSide[i] === 1) bd.bullTags.push('IND:MACD Aligned');
      else if (macd.alignSide[i] === -1) bd.bearTags.push('IND:MACD Aligned');

      if (atr.highVolFlag[i]) bd.allTags.push('IND:High ATR Volatility');
      if (atr.volSpikeFlag[i]) bd.allTags.push('IND:Volume Spike 2x');
    }

    return { n, bars, barData };
  }

  const IND_ATOM_EXPLANATIONS = {
    'IND:FVG Created': 'تكون فجوة قيمة عادلة جديدة (Fair Value Gap) بحجم 4 تكات فأكثر عند إغلاق الشمعة الثالثة.',
    'IND:FVG Retest': 'عودة السعر واختبار فجوة قيمة عادلة نشطة (FVG / IFVG) في اتجاه الفجوة.',
    'IND:IFVG Flip': 'انقلاب فجوة القيمة العادلة (Inversion FVG) بعد كسرها وإغلاق السعر خلالها.',
    'IND:OB Retest': 'إعادة اختبار منطقة Order Block نشطة تشكلت قبل كسر الهيكل (BOS).',
    'IND:Breaker Flip': 'تحول منطقة Order Block مكسورة إلى Breaker Block فعال.',
    'IND:Liq Sweep (EQH/L)': 'سحب سيولة (Liquidity Sweep) فوق قمم متساوية EQH أو تحت قيعان متساوية EQL مع إغلاق داخل النطاق.',
    'IND:5m FVG Retest': 'اختبار فجوة قيمة عادلة زمنية على فريم 5 دقائق (بتوقيت القاهرة) — لتصفية ضوضاء شارت الـ 40 رينج.',
    'IND:5m IFVG Flip': 'انقلاب فجوة قيمة عادلة على فريم 5 دقائق (بتوقيت القاهرة) مع تأكيد إغلاق شمعة الـ 5 دقائق.',
    'IND:5m OB Retest': 'اختبار منطقة Order Block زمنية على فريم 5 دقائق (بتوقيت القاهرة).',
    'IND:5m Liq Sweep': 'سحب سيولة قمم/قيعان متساوية على فريم 5 دقائق (بتوقيت القاهرة).',
    'IND:15m FVG Retest': 'اختبار فجوة قيمة عادلة مؤسسية على فريم 15 دقيقة (بتوقيت القاهرة) مرسومة فوق شارت الـ 40 رينج.',
    'IND:15m IFVG Flip': 'انقلاب فجوة قيمة عادلة على فريم 15 دقيقة (بتوقيت القاهرة).',
    'IND:15m OB Retest': 'اختبار منطقة Order Block قوية على فريم 15 دقيقة (بتوقيت القاهرة).',
    'IND:15m Liq Sweep': 'سحب سيولة مؤسسي على قمم/قيعان فريم 15 دقيقة (بتوقيت القاهرة).',
    'IND:BB Breakout': 'اختراق وإغلاق السعر خارج حدود بولينجر باند (Bollinger Bands 20, ±2σ) كإشارة زخم.',
    'IND:BB Rejection': 'رفض وعودة السعر للداخل بعد تجاوز الحد العلوي أو السفلي لبولينجر باند (Mean Reversion).',
    'IND:5m BB Breakout': 'اختراق حدود بولينجر باند المحسوبة على شمعات الـ 5 دقائق بتوقيت القاهرة.',
    'IND:Big Print': 'ظهور طباعة مؤسسية ضخمة (Block Print) على الفوتبرنت أو قفزة حجم تداول مفاجئة.',
    'IND:Zero-Print Edge': 'انتهاء المزاد (Zero-Print Exhaustion) عند طرف الشمعة مع رفض سعري واضح.',
    'IND:MA Cross': 'تقاطع المتوسط السريع مع المتوسط المتوسط (9/21) في شريط المتوسطات.',
    'IND:VWAP Reclaim/Rej': 'استعادة خط VWAP للجلسة أو الارتداد من تحته بإغلاق واضح.',
    'IND:AVWAP Cross': 'تقاطع السعر صعوداً أو هبوطاً مع خط Anchored VWAP (افتتاح نيويورك 16:30 بتوقيت القاهرة / 09:30 ET).',
    'IND:Squeeze Fire': 'انفجار تقلبات (TTM Squeeze Fire) بعد خروج نطاقات بولينجر من داخل قناة كيلتنر.',
    'IND:SuperTrend Flip': 'انقلاب اتجاه مؤشر SuperTrend (10, 3.0) مع إشارة اتجاه جديدة.',
    'IND:IB Break': 'كسر حقيقي خارج نطاق Initial Balance (16:30–17:30 بتوقيت القاهرة / 09:30–10:30 NY).',
    'IND:ORB Break': 'كسر نطاق الافتتاح الأول (Opening Range Breakout 15m من 16:30 القاهرة / 09:30 NY).',
    'IND:ON Sweep': 'سحب سيولة قمة أو قاع الجلسة الليلية (ONH / ONL) والارتداد الفوري داخل النطاق.',
    'IND:PD Sweep': 'سحب سيولة قمة أو قاع اليوم السابق (PDH / PDL) ثم الارتداد داخل النطاق.',
    'IND:RSI Divergence': 'انحراف سعري مؤكد (Bull/Bear Swing Divergence) على مؤشر RSI بدون إعادة رسم.',
    'IND:MACD Cross': 'تقاطع خط MACD مع خط الإشارة (تغير إشارة الهيستوجرام عند الصفر).',
    'IND:BB Above/Below Basis': 'موقع السعر مقارنة بمتوسط بولينجر باند (فوق المنتصف للشراء أو تحته للبيع).',
    'IND:BB ±2σ Ext': 'السعر عند أو خارج الانحراف المعياري ±2σ لبولينجر باند.',
    'IND:MA Ribbon Aligned': 'ترتيب المتوسطات المتعددة (9 > 21 > 50 للشراء أو العكس للبيع).',
    'IND:SuperTrend Aligned': 'توافق اتجاه SuperTrend الحالي مع اتجاه الصفقة.',
    'IND:AVWAP Aligned': 'السعر فوق Anchored VWAP للشراء أو تحته للبيع.',
    'IND:VWAP ±1σ Band': 'السعر يتداول داخل أو عند نطاق الانحراف المعياري الأول ±1σ للـ VWAP.',
    'IND:VWAP ±2σ Ext': 'السعر ممتد عند أو خارج نطاق ±2σ للـ VWAP (منطقة تشبع/ارتداد متطرف).',
    'IND:Squeeze ON': 'السوق في حالة ضغط تقلبات (Bollinger داخل Keltner) قبل حركة قوية متوقعة.',
    'IND:Inside IB': 'السعر يتداول داخل نطاق Initial Balance (16:30–17:30 القاهرة / 09:30–10:30 NY).',
    'IND:Outside IB': 'السعر يتداول خارج نطاق Initial Balance بعد الساعة 17:30 القاهرة (10:30 NY).',
    'IND:Inside ORB': 'السعر داخل نطاق الافتتاح ORB.',
    'IND:Above/Below ON Range': 'السعر يتداول خارج نطاق الجلسة الليلية (فوق ONH أو تحت ONL).',
    'IND:Above/Below Prior Day': 'السعر خارج نطاق اليوم السابق (فوق PDH أو تحت PDL).',
    'IND:RSI Extreme (70/30)': 'مؤشر RSI في منطقة تشبع شرائي (70+) أو تشبع بيعي (30-).',
    'IND:MACD Aligned': 'خط MACD وهيستوجرام MACD في نفس اتجاه الصفقة.',
    'IND:High ATR Volatility': 'تقلبات ATR مرتفعة (> 1.28x من المتوسط).',
    'IND:Volume Spike 2x': 'انفجار حجم تداول (ضعف متوسط آخر 20 شمعة على الأقل).',
    'IND:In FVG Zone': 'الشمعة تتفاعل داخل فجوة قيمة عادلة (FVG) نشطة على فريم الشارت.',
    'IND:In OB Zone': 'الشمعة تتفاعل داخل منطقة Order Block نشطة على فريم الشارت.',
    'IND:In 5m FVG Zone': 'الشمعة تتفاعل داخل فجوة قيمة عادلة زمنية على فريم 5 دقائق (بتوقيت القاهرة).',
    'IND:In 5m OB Zone': 'الشمعة تتفاعل داخل منطقة Order Block على فريم 5 دقائق (بتوقيت القاهرة).',
    'IND:In 15m FVG Zone': 'الشمعة تتفاعل داخل فجوة قيمة عادلة على فريم 15 دقيقة (بتوقيت القاهرة).',
    'IND:In 15m OB Zone': 'الشمعة تتفاعل داخل منطقة Order Block على فريم 15 دقيقة (بتوقيت القاهرة).',
    'IND:Near EQH/EQL Pool': 'السعر قريب (خلال 3 نقاط) من تجمع سيولة قمم أو قيعان متساوية (EQH/EQL).'
  };

  const IND_TRIGGER_ATOMS = [
    'IND:FVG Created', 'IND:FVG Retest', 'IND:IFVG Flip',
    'IND:OB Retest', 'IND:Breaker Flip',
    'IND:Liq Sweep (EQH/L)',
    'IND:5m FVG Retest', 'IND:5m IFVG Flip', 'IND:5m OB Retest', 'IND:5m Liq Sweep',
    'IND:15m FVG Retest', 'IND:15m IFVG Flip', 'IND:15m OB Retest', 'IND:15m Liq Sweep',
    'IND:BB Breakout', 'IND:BB Rejection', 'IND:5m BB Breakout',
    'IND:Big Print', 'IND:Zero-Print Edge',
    'IND:MA Cross', 'IND:VWAP Reclaim/Rej', 'IND:AVWAP Cross',
    'IND:Squeeze Fire', 'IND:SuperTrend Flip',
    'IND:IB Break', 'IND:ORB Break', 'IND:ON Sweep', 'IND:PD Sweep',
    'IND:RSI Divergence', 'IND:MACD Cross'
  ];

  const IND_CONTEXT_ATOMS = [
    'IND:BB Above/Below Basis', 'IND:BB ±2σ Ext',
    'IND:MA Ribbon Aligned', 'IND:SuperTrend Aligned', 'IND:AVWAP Aligned',
    'IND:VWAP ±1σ Band', 'IND:VWAP ±2σ Ext', 'IND:Squeeze ON',
    'IND:Inside IB', 'IND:Outside IB', 'IND:Inside ORB',
    'IND:Above/Below ON Range', 'IND:Above/Below Prior Day',
    'IND:RSI Extreme (70/30)', 'IND:MACD Aligned',
    'IND:High ATR Volatility', 'IND:Volume Spike 2x'
  ];

  const IND_ZONE_ATOMS = [
    'IND:In FVG Zone', 'IND:In OB Zone',
    'IND:In 5m FVG Zone', 'IND:In 5m OB Zone',
    'IND:In 15m FVG Zone', 'IND:In 15m OB Zone',
    'IND:Near EQH/EQL Pool'
  ];

  return {
    TICK_SIZE,
    CHART_TIMEFRAMES,
    IND_TIMEFRAMES,
    INDICATOR_CATEGORIES,
    INDICATOR_CATALOG,
    INDICATOR_BY_ID,
    INDICATOR_PRESETS,
    IND_ATOM_EXPLANATIONS,
    IND_TRIGGER_ATOMS,
    IND_CONTEXT_ATOMS,
    IND_ZONE_ATOMS,
    getNyTimeInfo,
    getCairoTimeInfo,
    timeframeToMinutes,
    aggregateFramesByTimeframe,
    summarizePriorSession,
    computeSessionIndicators,
    computeCanonicalSignalsForSession
  };
});
