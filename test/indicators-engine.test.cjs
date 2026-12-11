'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../app/indicators-engine.js');
const combo = require('../nq-combination-engine.cjs');

function makeFrame(barIndex, epochMs, o, h, l, c, vol = 120, delta = 15, extra = {}) {
  return {
    barIndex,
    bar: [epochMs, o, h, l, c, vol, delta],
    delta,
    ...extra
  };
}

test('NY DST clock & Globex 18:00 ET rollover are exact in EST and EDT', () => {
  // Summer EDT (UTC-4): 2026-04-06 13:30 UTC = 09:30 EDT (RTH open)
  const edtOpen = engine.getNyTimeInfo(Date.parse('2026-04-06T13:30:00Z'));
  assert.equal(edtOpen.mins, 9 * 60 + 30);
  assert.equal(edtOpen.isRth, true);
  assert.equal(edtOpen.isEth, false);
  assert.equal(edtOpen.tradingDate, '2026-04-06');

  // Summer EDT: 2026-04-06 22:05 UTC = 18:05 EDT -> next tradingDate 2026-04-07 (ETH)
  const edtGlobex = engine.getNyTimeInfo(Date.parse('2026-04-06T22:05:00Z'));
  assert.equal(edtGlobex.mins, 18 * 60 + 5);
  assert.equal(edtGlobex.isEth, true);
  assert.equal(edtGlobex.isRth, false);
  assert.equal(edtGlobex.tradingDate, '2026-04-07');

  // Winter EST (UTC-5): 2026-01-12 14:30 UTC = 09:30 EST (RTH open)
  const estOpen = engine.getNyTimeInfo(Date.parse('2026-01-12T14:30:00Z'));
  assert.equal(estOpen.mins, 9 * 60 + 30);
  assert.equal(estOpen.isRth, true);
  assert.equal(estOpen.tradingDate, '2026-01-12');
});

test('FVG + IFVG flip, Order Blocks + Breaker, and EQH/EQL Liquidity Sweeps operate strictly causally', () => {
  const baseMs = Date.parse('2026-04-06T13:30:00Z');
  const stepMs = 5 * 60 * 1000;
  // Build deterministic series creating a clean bullish FVG (bar 0 high 20002, bar 2 low 20006 -> 4pt gap),
  // then breaking below bar 0 high to invert into IFVG, plus swing highs for EQH sweep & OB.
  const ohlc = [
    [20000, 20002, 19999, 20001.5], // 0
    [20001.5, 20005, 20001, 20004.5], // 1
    [20006, 20010, 20005.5, 20009.5], // 2 -> Bullish FVG [20002..20005.5]
    [20009.5, 20011, 20007, 20008], // 3
    [20008, 20009, 20003, 20004], // 4 -> Retests FVG [20002..20005.5]
    [20004, 20005, 20000.5, 20001], // 5 -> Closes below FVG low (20002) -> IFVG Bearish Flip!
    [20001, 20003, 19999, 20000], // 6
    [20000, 20008, 19999.5, 20007], // 7
    [20007, 20012, 20006, 20011], // 8
    [20011, 20013, 20009, 20010], // 9
    [20010, 20011, 20007, 20008], // 10
    [20008, 20012, 20007.5, 20011.5], // 11
    [20011.5, 20013, 20010, 20010.5], // 12 -> 2nd equal swing high
    [20010.5, 20011, 20006, 20007], // 13
    [20007, 20009, 20006, 20008], // 14 -> confirms swing high 12 & EQH @ 20013
    [20008, 20014.5, 20007, 20009.5] // 15 -> sweeps above EQH 20013 and closes below
  ];
  const frames = ohlc.map(([o, h, l, c], i) => makeFrame(i, baseMs + i * stepMs, o, h, l, c, 150, c >= o ? 30 : -30));

  const resFull = engine.computeSessionIndicators(frames, [
    { uid: 'fvg1', id: 'fvg', enabled: true, params: { minGapTicks: 4, showInversion: true } },
    { uid: 'ob1', id: 'orderBlocks', enabled: true, params: { swingLen: 2, showBreakers: true } },
    { uid: 'swp1', id: 'liqSweeps', enabled: true, params: { swingLen: 2, eqTolTicks: 6 } }
  ]);

  const fvgData = resFull.byUid.get('fvg1').data;
  assert.ok(fvgData.zones.length >= 1, 'Bullish FVG created');
  assert.equal(fvgData.zones[0].dir, -1, 'Bullish FVG flipped to bearish IFVG on bar 5 close below low');
  assert.equal(fvgData.zones[0].inverted, true);
  assert.equal(fvgData.zones[0].invertedBar, 5);
  assert.ok(fvgData.barSignals.some(s => s.kind === 'IND:FVG Retest' && s.bar === 4));
  assert.ok(fvgData.barSignals.some(s => s.kind === 'IND:IFVG Flip' && s.bar === 5));

  // Replay causality check: slicing at maxIdx = 4 must NOT know bar 5 inverted the FVG!
  const resReplay4 = engine.computeSessionIndicators(frames, [
    { uid: 'fvg1', id: 'fvg', enabled: true, params: { minGapTicks: 4, showInversion: true } }
  ], { maxIdx: 4 });
  const fvgAt4 = resReplay4.byUid.get('fvg1').data;
  assert.equal(fvgAt4.zones[0].dir, 1, 'At replay bar 4 FVG is still bullish');
  assert.equal(fvgAt4.zones[0].inverted, false, 'Zero future inversion leak into bar 4');

  const swpData = resFull.byUid.get('swp1').data;
  assert.ok(swpData.pools.length >= 1, 'EQH pool detected from swing highs at bars 9 and 12');
  assert.ok(swpData.sweeps.some(s => s.bar === 15 && s.side === -1), 'Bearish sweep on bar 15 above EQH');
});

test('Big Prints & Zero-Print Edge Exhaustion decode native 4-element session footprint rows cleanly', () => {
  const baseMs = Date.parse('2026-04-06T13:30:00Z');
  const frames = [
    // Low = 20000.00 -> offset 0 = 20000.00 (bid=22, ask=0 => Zero-Print Exhaustion Low),
    // offset 4 = 20001.00 (ask=65 => Big Print Ask bubble @ 20001.00)
    makeFrame(0, baseMs, 20000.25, 20002.0, 20000.0, 20001.75, 210, 45, {
      footprint: [
        [0, 22, 0, 0],
        [2, 12, 4, 18],
        [4, 15, 5, 65],
        [8, 10, 0, 12]
      ]
    })
  ];
  const res = engine.computeSessionIndicators(frames, [
    { uid: 'bp1', id: 'bigPrints', enabled: true, params: { minLevelVol: 45, minBarVol: 250 } },
    { uid: 'ex1', id: 'edgeExhaustion', enabled: true, params: { minPoleDelta: 10, requireZeroPrint: true } }
  ]);
  const bp = res.byUid.get('bp1').data;
  assert.equal(bp.bubbles.length, 1);
  assert.equal(bp.bubbles[0].price, 20001.0);
  assert.equal(bp.bubbles[0].size, 65);
  assert.equal(bp.bubbles[0].side, 1);

  const ex = res.byUid.get('ex1').data;
  assert.equal(ex.flags.length, 1);
  assert.equal(ex.flags[0].side, 1);
  assert.equal(ex.flags[0].price, 20000.0);
});

test('Trend/Volatility & NY Session indicators + Prior Day graceful single-session fallback', () => {
  // Build session spanning 09:00..11:30 EDT (ETH -> ORB 15m -> IB 60m -> post-IB breakout)
  const startMs = Date.parse('2026-04-06T13:00:00Z'); // 09:00 EDT
  const stepMs = 5 * 60 * 1000;
  const frames = [];
  for (let i = 0; i < 36; i++) {
    const px = 20000 + Math.sin(i * 0.45) * 8 + (i > 20 ? (i - 20) * 1.4 : 0);
    const o = Math.round(px * 4) / 4;
    const h = o + 2.5;
    const l = o - 2.0;
    const c = o + (i % 3 === 0 ? -0.75 : 1.25);
    frames.push(makeFrame(i, startMs + i * stepMs, o, h, l, c, 120 + (i === 24 ? 320 : 0), c >= o ? 25 : -20));
  }

  const withoutPrior = engine.computeSessionIndicators(frames, [
    { uid: 'ma', id: 'maRibbon', enabled: true, params: { type: 'HMA', len1: 5, len2: 9, len3: 14, len4: 21 } },
    { uid: 'vwb', id: 'vwapBands', enabled: true },
    { uid: 'avw', id: 'anchoredVwap', enabled: true, params: { anchorMode: 'rthOpen' } },
    { uid: 'sqz', id: 'ttmSqueeze', enabled: true, params: { length: 10 } },
    { uid: 'st', id: 'supertrend', enabled: true, params: { atrPeriod: 7, multiplier: 2.0 } },
    { uid: 'ib', id: 'initialBalance', enabled: true, params: { ibMinutes: 60 } },
    { uid: 'orb', id: 'orb', enabled: true, params: { orbMinutes: 15 } },
    { uid: 'onr', id: 'overnightRange', enabled: true },
    { uid: 'pdl', id: 'priorDayLevels', enabled: true },
    { uid: 'rsi', id: 'rsi', enabled: true, params: { period: 10 } },
    { uid: 'macd', id: 'macd', enabled: true, params: { fast: 6, slow: 13, signal: 5 } },
    { uid: 'atr', id: 'atrTape', enabled: true, params: { atrPeriod: 7, volPeriod: 10 } }
  ], { priorSession: null });

  assert.equal(withoutPrior.overlays.length, 9);
  assert.equal(withoutPrior.subpanes.length, 3);
  assert.equal(withoutPrior.byUid.get('pdl').data.available, false);

  const avw = withoutPrior.byUid.get('avw').data;
  assert.equal(avw.anchorIdx, 6, 'RTH open anchor starts cleanly at 09:30 EDT (bar 6)');
  assert.ok(Number.isNaN(avw.line[5]) && Number.isFinite(avw.line[6]));

  const ib = withoutPrior.byUid.get('ib').data;
  assert.equal(ib.segments.length, 1);
  assert.equal(ib.segments[0].startBar, 6, 'IB begins at 09:30 EDT');
  assert.equal(ib.segments[0].lockBar, 17, '60m IB locks at 10:25 EDT bar before 10:30');
  assert.equal(ib.segments[0].locked, true);

  const orb = withoutPrior.byUid.get('orb').data;
  assert.equal(orb.segments[0].lockBar, 8, '15m ORB covers 09:30..09:40');

  const atr = withoutPrior.byUid.get('atr').data;
  assert.equal(atr.volSpikeFlag[24], 1, 'Volume spike 2x flagged at bar 24');

  // With Prior Day context available
  const prior = engine.summarizePriorSession({ date: '2026-04-05', frames: frames.slice(0, 15) });
  const withPrior = engine.computeSessionIndicators(frames, [
    { uid: 'pdl', id: 'priorDayLevels', enabled: true }
  ], { priorSession: prior });
  const pdl = withPrior.byUid.get('pdl').data;
  assert.equal(pdl.available, true);
  assert.equal(pdl.high, prior.high);
  assert.equal(pdl.low, prior.low);
});

test('Combination Lab exposes IND:* atoms, preserves All accepted parity, and runs IND backtests', () => {
  const cat = combo.getLabCatalog();
  assert.ok(cat.triggers.includes('IND:All Signals'));
  for (const t of engine.IND_TRIGGER_ATOMS) {
    assert.ok(cat.triggers.includes(t), `Missing trigger in catalog: ${t}`);
    assert.ok(cat.explanations[t], `Missing explanation for ${t}`);
  }
  for (const c of engine.IND_CONTEXT_ATOMS) assert.ok(cat.contexts.includes(c));
  for (const z of engine.IND_ZONE_ATOMS) assert.ok(cat.zones.includes(z));

  const startMs = Date.parse('2026-04-06T13:30:00Z');
  const stepMs = 5 * 60 * 1000;
  const frames = [];
  for (let i = 0; i < 48; i++) {
    const base = 20100 + Math.sin(i * 0.4) * 14 + i * 0.6;
    const o = Math.round(base * 4) / 4;
    const h = o + 4.5;
    const l = o - 3.5;
    const c = o + (i % 2 === 0 ? 2.5 : -2.25);
    const extra = i === 12 ? { agreement: { dir: 1, score: 6 } } : {};
    frames.push(makeFrame(i, startMs + i * stepMs, o, h, l, c, 180, c >= o ? 40 : -35, extra));
  }
  const sessions = [{ date: '2026-04-06', frames }];

  // Only bar 12 has a core Brain trigger (agreement long) -> 'All accepted' count MUST stay 1!
  const baselineRes = combo.runCustomComboTest(sessions, {
    triggerMode: 'selected',
    triggers: ['All accepted'],
    stop: 12,
    target: 16
  });
  assert.equal(baselineRes.trades, 1, 'All accepted strictly excludes indicator-only bars');

  // IND:All Signals should capture indicator triggers without leaking into 'All accepted'
  const indRes = combo.runCustomComboTest(sessions, {
    triggerMode: 'selected',
    triggers: ['IND:All Signals'],
    stop: 12,
    target: 16
  });
  assert.ok(indRes.trades >= 1, 'IND:All Signals runs end-to-end backtest');

  const inspect = combo.inspectChartBar(sessions, { date: '2026-04-06', localIndex: 25 });
  assert.ok(Array.isArray(inspect.activeContexts));
  assert.ok(
    inspect.activeContexts.some(tag => tag.startsWith('IND:')) || inspect.activeTriggers.some(tag => tag.startsWith('IND:')),
    'inspectChartBar surfaces IND:* atoms'
  );
});

test('Cairo clock (EET/EEST), 1m/5m/15m/30m bar aggregation, and footprint merge are accurate', () => {
  // Winter in Cairo (EET = UTC+2): 2026-01-12 14:30 UTC (NY 09:30 EST) = 16:30 Cairo
  const winterCairo = engine.getCairoTimeInfo(Date.parse('2026-01-12T14:30:00Z'));
  assert.equal(winterCairo.hhmm, '16:30');
  assert.equal(winterCairo.calDate, '2026-01-12');

  // Summer in Cairo (EEST = UTC+3): 2026-06-15 13:30 UTC (NY 09:30 EDT) = 16:30 Cairo
  const summerCairo = engine.getCairoTimeInfo(Date.parse('2026-06-15T13:30:00Z'));
  assert.equal(summerCairo.hhmm, '16:30');
  assert.equal(summerCairo.calDate, '2026-06-15');

  // Aggregate ten 1m frames spanning two 5m buckets (16:30..16:34 & 16:35..16:39 Cairo)
  const t0 = Date.parse('2026-01-12T14:30:00Z'); // 16:30 Cairo
  const rawFrames = [];
  for (let i = 0; i < 10; i++) {
    const o = 20000 + i;
    const h = o + 2;
    const l = o - 1;
    const c = o + 1;
    rawFrames.push(makeFrame(100 + i, t0 + i * 60000, o, h, l, c, 100, i % 2 === 0 ? 20 : -10, {
      footprint: [
        [0, 10, 0, 5],   // l
        [4, 8, 2, 15]    // l + 1
      ]
    }));
  }

  const agg5m = engine.aggregateFramesByTimeframe(rawFrames, '5m');
  assert.equal(agg5m.length, 2, '10x 1m bars collapse into 2x 5m bars');
  assert.equal(agg5m[0].srcStartIdx, 0);
  assert.equal(agg5m[0].srcEndIdx, 4);
  assert.equal(agg5m[0].bar[1], 20000, 'Open of first 5m bar = bar 0 open');
  assert.equal(agg5m[0].bar[2], 20006, 'High of first 5m bar = max high across 0..4');
  assert.equal(agg5m[0].bar[3], 19999, 'Low of first 5m bar = min low across 0..4');
  assert.equal(agg5m[0].bar[4], 20005, 'Close of first 5m bar = bar 4 close');
  assert.equal(agg5m[0].bar[5], 500, 'Volume summed');
  assert.equal(agg5m[0].bar[6], 40, 'Delta summed');
  assert.ok(agg5m[0].footprint.length > 0, 'Merged 4-element footprint rows retained');

  const agg15m = engine.aggregateFramesByTimeframe(rawFrames, '15m');
  assert.equal(agg15m.length, 1);
  assert.equal(agg15m[0].bar[5], 1000);
});

test('Time-based 5m FVG eliminates noisy base-bar FVGs and projects strictly causally (zero look-ahead)', () => {
  // Build 15x 1m bars (= 3x 5m candles).
  // Inside the first 5m bucket (bars 0..4), put noisy micro-gaps on 1m bars;
  // then create a TRUE 5m bullish FVG only between 5m candle #0 (high 20010) and 5m candle #2 (low 20015)!
  const t0 = Date.parse('2026-01-12T14:30:00Z'); // 16:30 Cairo
  const raw = [];
  for (let i = 0; i < 15; i++) {
    const b = Math.floor(i / 5);
    let o, h, l, c;
    if (b === 0) {
      // Micro 1m bars create noisy 1m gaps inside [20000..20010]
      o = 20000 + i * 2;
      l = o;
      h = o + 1.5;
      c = o + 1.25;
      if (i === 4) { h = 20010; c = 20009; }
    } else if (b === 1) {
      // Impulse 5m candle #1: low 20009 -> high 20022
      o = 20009 + (i - 5) * 2.5;
      l = o;
      h = i === 9 ? 20022 : o + 2.5;
      c = h - 0.25;
    } else {
      // 5m candle #2: stays strictly >= 20015 -> creates 5m bullish FVG [20010..20015]!
      o = 20017 + (i - 10) * 1.0;
      l = 20015;
      h = o + 3;
      c = o + 2;
    }
    raw.push(makeFrame(i, t0 + i * 60000, o, h, l, c, 150, 30));
  }

  const baseRes = engine.computeSessionIndicators(raw, [
    { uid: 'fvgBase', id: 'fvg', enabled: true, params: { timeframe: 'chart', minTicks: 2 } },
    { uid: 'fvg5m', id: 'fvg', enabled: true, params: { timeframe: '5m', minTicks: 4 } }
  ]);
  const fvgBase = baseRes.byUid.get('fvgBase').data;
  const fvg5m = baseRes.byUid.get('fvg5m').data;
  assert.ok(fvgBase.zones.length > fvg5m.zones.length, '5m FVG filters out noisy micro base-bar FVGs');
  assert.equal(fvg5m.zones.length, 1, 'Exactly 1 clean 5m bullish FVG created');
  assert.equal(fvg5m.zones[0].createdBar, 14, '5m FVG activates strictly at close of 3rd 5m candle (bar 14)');

  // Zero look-ahead replay check: at bar 12 (before 3rd 5m candle closes at bar 14), 5m FVG MUST NOT exist yet!
  const replay12 = engine.computeSessionIndicators(raw, [
    { uid: 'fvg5m', id: 'fvg', enabled: true, params: { timeframe: '5m', minTicks: 4 } }
  ], { maxIdx: 12 });
  assert.equal(replay12.byUid.get('fvg5m').data.zones.length, 0, 'No look-ahead leak before 5m bucket closes');

  // View projection check: chart viewed on 1m while indicator uses rawFrames -> 5m
  const chartViewFrames = engine.aggregateFramesByTimeframe(raw, '1m');
  const viewRes = engine.computeSessionIndicators(chartViewFrames, [
    { uid: 'fvg5m', id: 'fvg', enabled: true, params: { timeframe: '5m', minTicks: 4 } }
  ], { rawFrames: raw, chartTimeframe: '1m' });
  assert.equal(viewRes.byUid.get('fvg5m').data.zones.length, 1);
  assert.equal(viewRes.byUid.get('fvg5m').data.zones[0].createdBar, 14);
});

test('Bollinger Bands, Cairo Midnight VWAP reset, and HTF IND atoms work end-to-end', () => {
  const t0 = Date.parse('2026-01-12T21:55:00Z'); // 23:55 Cairo -> crosses 00:00 Cairo at index 5!
  const frames = [];
  for (let i = 0; i < 50; i++) {
    const px = 20050 + Math.sin(i * 0.35) * 6 + (i === 40 ? 28 : 0);
    const o = Math.round(px * 4) / 4;
    const h = o + (i === 40 ? 22 : 2);
    const l = o - 2;
    const c = i === 40 ? o + 20 : o + 0.5;
    frames.push(makeFrame(i, t0 + i * 60000, o, h, l, c, 200, c >= o ? 35 : -25));
  }

  const res = engine.computeSessionIndicators(frames, [
    { uid: 'bb1', id: 'bollinger', enabled: true, params: { length: 10, mult: 2, maType: 'SMA', timeframe: 'chart' } },
    { uid: 'bb5m', id: 'bollinger', enabled: true, params: { length: 5, mult: 1.5, maType: 'EMA', timeframe: '5m' } },
    { uid: 'vwCairo', id: 'vwapBands', enabled: true, params: { resetSession: 'cairoMidnight' } },
    { uid: 'avwCairo', id: 'anchoredVwap', enabled: true, params: { anchorMode: 'cairoOpen' } }
  ]);

  const bb = res.byUid.get('bb1').data;
  assert.ok(Number.isNaN(bb.basis[8]) && Number.isFinite(bb.basis[9]), 'BB warms up at period 10');
  assert.ok(bb.upper[40] > bb.basis[40] && bb.lower[40] < bb.basis[40]);
  assert.equal(bb.breakSide[40], 1, 'Sharp rally triggers upper Bollinger breakout');

  const bb5m = res.byUid.get('bb5m').data;
  assert.ok(bb5m.basis.some(v => Number.isFinite(v)), '5m Bollinger projects finite values onto base bars');

  const vw = res.byUid.get('vwCairo').data;
  // At index 5 (22:00 UTC = 00:00 Cairo), cumulative VWAP resets to bar 5 hlc3!
  const hlc3At5 = (frames[5].bar[2] + frames[5].bar[3] + frames[5].bar[4]) / 3;
  assert.ok(Math.abs(vw.vwap[5] - hlc3At5) < 0.01, 'VWAP resets cleanly at 00:00 Africa/Cairo');

  const avw = res.byUid.get('avwCairo').data;
  assert.equal(avw.anchorIdx, 5, 'Anchored VWAP cairoOpen anchors at 00:00 Africa/Cairo');

  const signals = engine.computeCanonicalSignalsForSession(frames);
  assert.ok(signals && Array.isArray(signals.barData) && signals.barData.length === frames.length);
  assert.ok(signals.barData[40].bullTriggers.includes('IND:BB Breakout'), 'Canonical signals include IND:BB Breakout');
});

