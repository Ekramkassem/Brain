'use strict';

const NQ_PT_USD = 20;
const NQ_TICK_PTS = 0.25;
const BRAIN_BUILTIN_FEE_PTS = 0.25; // Matches FEE_PTS in nq-combination-engine.cjs ($5.00/RT)

function round2(n) {
  return Number((Number(n) || 0).toFixed(2));
}

function round1(n) {
  return Number((Number(n) || 0).toFixed(1));
}

function fmtCairoTime(ms) {
  if (!Number.isFinite(Number(ms))) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(new Date(Number(ms)));
  } catch {
    return null;
  }
}

function computeTradeListMetrics(trades, extraCostPtsPerTrade = 0) {
  let count = 0;
  let wins = 0;
  let losses = 0;
  let tp = 0;
  let sl = 0;
  let be = 0;
  let timeout = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let netPts = 0;
  let equity = 0;
  let peak = 0;
  let maxDdPts = 0;
  const nets = [];

  for (const t of trades || []) {
    const net = Number(t.net || 0) - extraCostPtsPerTrade;
    count++;
    nets.push(net);
    if (net > 0) {
      wins++;
      grossWin += net;
    } else if (net < 0) {
      losses++;
      grossLoss += Math.abs(net);
    }
    if (t.outcome === 'Target') tp++;
    else if (t.outcome === 'Stop') sl++;
    else if (t.outcome === 'Breakeven') be++;
    else timeout++;

    netPts += net;
    equity += net;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDdPts) maxDdPts = dd;
  }

  const pf = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? 99 : 0);
  const winRatePct = count > 0 ? (wins / count) * 100 : 0;
  const targetHitRatePct = count > 0 ? (tp / count) * 100 : 0;
  const expectancyPts = count > 0 ? netPts / count : 0;
  const avgWinPts = wins > 0 ? grossWin / wins : 0;
  const avgLossPts = losses > 0 ? grossLoss / losses : 0;
  const payoffRatio = avgLossPts > 0 ? avgWinPts / avgLossPts : (avgWinPts > 0 ? 99 : 0);
  const returnToDd = maxDdPts > 0 ? netPts / maxDdPts : (netPts > 0 ? 99 : 0);

  let stdDevPts = 0;
  if (count > 1) {
    let sumSq = 0;
    for (const v of nets) sumSq += (v - expectancyPts) ** 2;
    stdDevPts = Math.sqrt(sumSq / (count - 1));
  }
  const sqn = count >= 2 && stdDevPts > 0 ? (expectancyPts / stdDevPts) * Math.sqrt(count) : 0;

  return {
    trades: count,
    tp,
    sl,
    be,
    timeout,
    winRatePct: round1(winRatePct),
    targetHitRatePct: round1(targetHitRatePct),
    profitFactor: round2(pf),
    expectancyPts: round2(expectancyPts),
    expectancyUsd: round2(expectancyPts * NQ_PT_USD),
    netPts: round2(netPts),
    netUsd: round2(netPts * NQ_PT_USD),
    maxDdPts: round2(maxDdPts),
    maxDdUsd: round2(maxDdPts * NQ_PT_USD),
    avgWinPts: round2(avgWinPts),
    avgLossPts: round2(avgLossPts),
    payoffRatio: round2(payoffRatio),
    returnToDd: round2(returnToDd),
    sqn: round2(sqn)
  };
}

/**
 * Evaluates a BRAIN backtest detail response strictly from its actual tradesList and dayBreakdown.
 * Adds IS/OOS split, commission/slippage sensitivity, sample size classification, and overfitting / look-ahead checks.
 */
function buildQuantEvaluation(detail, opts = {}) {
  const {
    extraSlippageTicks = 0,
    commissionPerRoundTurnUsd = 5.0,
    gridSearchCount = 1,
    usedAutoSlTpOptimization = false
  } = opts;

  const tradesList = Array.isArray(detail?.tradesList) ? detail.tradesList : [];
  const dayBreakdown = Array.isArray(detail?.dayBreakdown) ? detail.dayBreakdown : [];

  const splitByDate = new Map();
  for (const d of dayBreakdown) {
    if (d?.date) splitByDate.set(d.date, d.split === 'Val' ? 'Val' : 'Train');
  }

  const extraSlipPts = Math.max(0, Number(extraSlippageTicks) || 0) * NQ_TICK_PTS;
  const builtInCommUsd = BRAIN_BUILTIN_FEE_PTS * NQ_PT_USD; // $5.00
  const extraCommUsd = Math.max(0, (Number(commissionPerRoundTurnUsd) ?? builtInCommUsd) - builtInCommUsd);
  const extraCommPts = extraCommUsd / NQ_PT_USD;
  const totalExtraCostPts = extraSlipPts + extraCommPts;

  const hasTradeList = tradesList.length > 0;
  const rawMetrics = hasTradeList
    ? computeTradeListMetrics(tradesList, 0)
    : {
        trades: Number(detail?.trades || 0),
        tp: Number(detail?.tp || 0),
        sl: Number(detail?.sl || 0),
        be: Number(detail?.be || 0),
        timeout: Number(detail?.timeout || 0),
        winRatePct: round1(detail?.wr || 0),
        targetHitRatePct: round1(detail?.wr || 0),
        profitFactor: round2(detail?.pf || 0),
        expectancyPts: round2(detail?.avgTrade || 0),
        expectancyUsd: round2((detail?.avgTrade || 0) * NQ_PT_USD),
        netPts: round2(detail?.netPts || 0),
        netUsd: round2((detail?.netPts || 0) * NQ_PT_USD),
        maxDdPts: round2(detail?.maxDd || 0),
        maxDdUsd: round2((detail?.maxDd || 0) * NQ_PT_USD),
        avgWinPts: null,
        avgLossPts: null,
        payoffRatio: null,
        returnToDd: detail?.maxDd > 0 ? round2((detail?.netPts || 0) / detail.maxDd) : null,
        sqn: null
      };

  const frictionAdjusted = (hasTradeList && totalExtraCostPts > 0)
    ? computeTradeListMetrics(tradesList, totalExtraCostPts)
    : null;

  // In-Sample (Train) vs Out-of-Sample (Val) split from BRAIN's 70/30 session split
  const trainTrades = [];
  const valTrades = [];
  for (const t of tradesList) {
    if (splitByDate.get(t.date) === 'Val') valTrades.push(t);
    else trainTrades.push(t);
  }

  const inSample = trainTrades.length > 0
    ? computeTradeListMetrics(trainTrades, totalExtraCostPts)
    : { trades: 0, netPts: round2(detail?.trainNet || 0), netUsd: round2((detail?.trainNet || 0) * NQ_PT_USD) };

  const outOfSample = valTrades.length > 0
    ? computeTradeListMetrics(valTrades, totalExtraCostPts)
    : { trades: 0, netPts: round2(detail?.valNet || 0), netUsd: round2((detail?.valNet || 0) * NQ_PT_USD) };

  const activeMetrics = frictionAdjusted || rawMetrics;
  const nTrades = activeMetrics.trades;
  const sampleAdequacy = nTrades >= 100 ? 'robust' : (nTrades >= 30 ? 'moderate' : 'insufficient');

  // Single-day profit concentration check
  let topDaySharePct = 0;
  let topDayDate = null;
  if (dayBreakdown.length > 0 && rawMetrics.netPts > 0) {
    let bestDay = dayBreakdown[0];
    for (const d of dayBreakdown) {
      if ((d.netPts || 0) > (bestDay.netPts || 0)) bestDay = d;
    }
    topDayDate = bestDay.date;
    topDaySharePct = round1(((bestDay.netPts || 0) / rawMetrics.netPts) * 100);
  }

  // Overfitting & look-ahead bias diagnostics
  const flags = [];
  if (nTrades < 30) {
    flags.push(`SMALL_SAMPLE: Only ${nTrades} trades (<30 minimum recommended for statistical reliability).`);
  }
  if (outOfSample.trades < 10 && dayBreakdown.length >= 2) {
    flags.push(`LOW_OOS_SAMPLE: Only ${outOfSample.trades} out-of-sample (Val) trades.`);
  }
  if (inSample.netPts > 0 && outOfSample.netPts <= 0 && (outOfSample.trades > 0 || detail?.valNet <= 0)) {
    flags.push(`OOS_DEGRADATION: Profitable in-sample (+${inSample.netPts} pts) but non-profitable out-of-sample (${outOfSample.netPts} pts).`);
  } else if (
    inSample.trades >= 10 &&
    outOfSample.trades >= 10 &&
    inSample.expectancyPts > 0 &&
    outOfSample.expectancyPts < inSample.expectancyPts * 0.4
  ) {
    flags.push(`OOS_DECAY: OOS expectancy (${outOfSample.expectancyPts} pts/trade) dropped >60% vs IS (${inSample.expectancyPts} pts/trade).`);
  }
  if (dayBreakdown.length >= 3 && topDaySharePct > 55) {
    flags.push(`SINGLE_DAY_CONCENTRATION: ${topDayDate} contributes ${topDaySharePct}% of total net points.`);
  }
  if (usedAutoSlTpOptimization || gridSearchCount > 20) {
    flags.push(`MULTIPLE_TESTING_RISK: Parameters selected across ${Math.max(gridSearchCount, 182)} grid candidates; confirm stability on unseen out-of-sample sessions.`);
  }
  if (frictionAdjusted && rawMetrics.netPts > 0 && frictionAdjusted.netPts <= 0) {
    flags.push(`FRICTION_FRAGILE: Positive before extra costs (+${rawMetrics.netPts} pts), turns negative (${frictionAdjusted.netPts} pts) with ${extraSlippageTicks}t extra slippage / $${commissionPerRoundTurnUsd} RT commission.`);
  }

  const riskLevel = flags.some(f => f.startsWith('OOS_DEGRADATION') || f.startsWith('FRICTION_FRAGILE'))
    ? 'high'
    : (flags.length >= 2 ? 'elevated' : (flags.length === 1 ? 'moderate' : 'low'));

  return {
    engineBasis: {
      instrument: 'NQ',
      pointValueUsd: NQ_PT_USD,
      tickSize: NQ_TICK_PTS,
      brainBuiltInFeePts: BRAIN_BUILTIN_FEE_PTS,
      brainBuiltInFeeUsd: builtInCommUsd,
      extraSlippageTicks: Math.max(0, Number(extraSlippageTicks) || 0),
      commissionPerRoundTurnUsd: Number(commissionPerRoundTurnUsd) ?? builtInCommUsd,
      extraCostPtsApplied: round2(totalExtraCostPts)
    },
    summary: rawMetrics,
    frictionAdjusted,
    split: {
      method: 'Chronological 70% Train (in-sample) / 30% Val (out-of-sample) by session date',
      trainDays: dayBreakdown.filter(d => d.split !== 'Val').map(d => d.date),
      valDays: dayBreakdown.filter(d => d.split === 'Val').map(d => d.date),
      inSample,
      outOfSample
    },
    diagnostics: {
      sampleAdequacy,
      topDayConcentration: topDayDate ? { date: topDayDate, shareOfNetPct: topDaySharePct } : null,
      overfittingRisk: riskLevel,
      flags,
      lookAheadNotes: [
        'Entries execute at 40-Range bar close; live fills can experience 1-2 ticks slippage during fast tape.',
        'Intra-bar SL/TP collisions resolve conservatively stop-first in nq-combination-engine.cjs.',
        'Train/Val split is evaluated post-hoc across loaded sessions; true forward validation requires unseen future dates.'
      ]
    }
  };
}

function summarizeBarFootprint(frame) {
  if (!frame || !Array.isArray(frame.bar)) return null;
  const [epochMs, o, h, l, c, vol, delta] = frame.bar;
  const fp = Array.isArray(frame.footprint) ? frame.footprint : [];
  let pocPx = null;
  let pocVol = -1;
  let totalBid = 0;
  let totalAsk = 0;
  let buyImbCount = 0;
  let sellImbCount = 0;
  const levels = [];

  for (let i = 0; i < fp.length; i++) {
    const row = fp[i];
    if (!Array.isArray(row) || row.length < 4) continue;
    const [tickOffset, bid, unclass, ask] = row;
    const px = round2(Number(l) + Number(tickOffset) * NQ_TICK_PTS);
    const b = Number(bid || 0);
    const a = Number(ask || 0);
    const tot = b + Number(unclass || 0) + a;
    totalBid += b;
    totalAsk += a;
    if (tot > pocVol) {
      pocVol = tot;
      pocPx = px;
    }
    levels.push({ px, bid: b, ask: a, total: tot, delta: a - b });
  }

  for (let i = 0; i < levels.length - 1; i++) {
    const lowLvl = levels[i];
    const highLvl = levels[i + 1];
    if (highLvl.ask >= 15 && highLvl.ask >= Math.max(1, lowLvl.bid) * 3) buyImbCount++;
    if (lowLvl.bid >= 15 && lowLvl.bid >= Math.max(1, highLvl.ask) * 3) sellImbCount++;
  }

  const topNodes = [...levels].sort((a, b) => b.total - a.total).slice(0, 5);
  return {
    epochMs,
    cairoTime: fmtCairoTime(epochMs),
    open: Number(o),
    high: Number(h),
    low: Number(l),
    close: Number(c),
    volume: Number(vol || 0),
    delta: Number(delta ?? frame.delta ?? 0),
    maxDelta: frame.maxDelta ?? null,
    minDelta: frame.minDelta ?? null,
    cumulativeDelta: frame.cumulativeDelta ?? null,
    cvdOhlc: frame.cvdOhlc ?? null,
    footprintLevelsCount: levels.length,
    pocPrice: pocPx,
    pocVolume: pocVol >= 0 ? pocVol : 0,
    totalBidVol: totalBid,
    totalAskVol: totalAsk,
    diagonalBuyImbalances: buyImbCount,
    diagonalSellImbalances: sellImbCount,
    topVolumeNodes: topNodes
  };
}

function summarizeSession(session, dateFallback) {
  const frames = Array.isArray(session?.frames) ? session.frames : [];
  const regimes = {};
  let fastTapeBars = 0;
  let agreements = 0;
  let deferred = 0;
  let reactions = 0;
  let stopRuns = 0;
  let heavyAbsBars = 0;
  let totalVol = 0;
  let netDelta = 0;
  let sessionHigh = -Infinity;
  let sessionLow = Infinity;

  for (const f of frames) {
    if (!f?.bar) continue;
    const h = Number(f.bar[2]), l = Number(f.bar[3]), v = Number(f.bar[5] || 0), d = Number(f.bar[6] ?? f.delta ?? 0);
    if (h > sessionHigh) sessionHigh = h;
    if (l < sessionLow) sessionLow = l;
    totalVol += v;
    netDelta += d;
    const r = f.regime || 'Unknown';
    regimes[r] = (regimes[r] || 0) + 1;
    if (f.tapeFast) fastTapeBars++;
    if (f.agreement) agreements++;
    if (f.deferred) deferred++;
    if (f.reaction) reactions++;
    if (f.stopRunSignal) stopRuns++;
    if (f.heavy && ((f.heavy.bid || 0) > 0 || (f.heavy.ask || 0) > 0)) heavyAbsBars++;
  }

  const fills = Array.isArray(session?.fills) ? session.fills : [];
  const fillMetrics = computeTradeListMetrics(fills, 0);
  const firstBar = frames[0]?.bar;
  const lastBar = frames[frames.length - 1]?.bar;

  return {
    date: session?.date || dateFallback,
    source: session?._source || 'Unknown',
    settingsFrom: session?.settingsFrom || null,
    recalculated: Boolean(session?._recalculated),
    bars: frames.length,
    timeRange: firstBar && lastBar ? {
      startEpochMs: firstBar[0],
      endEpochMs: lastBar[0],
      startCairo: fmtCairoTime(firstBar[0]),
      endCairo: fmtCairoTime(lastBar[0])
    } : null,
    priceSummary: frames.length ? {
      open: Number(firstBar[1]),
      high: Number.isFinite(sessionHigh) ? sessionHigh : null,
      low: Number.isFinite(sessionLow) ? sessionLow : null,
      close: Number(lastBar[4]),
      rangePts: Number.isFinite(sessionHigh - sessionLow) ? round2(sessionHigh - sessionLow) : null,
      totalVolume: totalVol,
      netDelta,
      endCvd: lastBar ? (frames[frames.length - 1].cumulativeDelta ?? null) : null
    } : null,
    regimeDistribution: regimes,
    signalCounts: {
      agreements,
      deferred,
      zoneReactions: reactions,
      stopRuns,
      heavyAbsorptionBars: heavyAbsBars,
      fastTapeBars,
      cvdDraws: Array.isArray(session?.cvdDraws) ? session.cvdDraws.length : 0
    },
    zonesSummary: session?.zones ? {
      stack: session.zones.stack?.length || 0,
      effort: session.zones.effort?.length || 0,
      absorption: session.zones.absorption?.length || 0,
      retest50: session.zones.retest50?.length || 0,
      pocs: session.zones.pocs?.length || 0
    } : null,
    profilesCount: Array.isArray(session?.profiles) ? session.profiles.length : 0,
    hvnCount: Array.isArray(session?.hvn) ? session.hvn.length : 0,
    brainFillsSummary: fillMetrics
  };
}

function analyzeSessionOrderflow(session, opts = {}) {
  const frames = Array.isArray(session?.frames) ? session.frames : [];
  const total = frames.length;
  if (!total) {
    return { date: session?.date || opts.date || '', analyzedBars: 0, error: 'Session has no bars' };
  }

  let startIdx = Math.max(0, opts.startIndex != null ? Number(opts.startIndex) : 0);
  let endIdx = Math.min(total - 1, opts.endIndex != null ? Number(opts.endIndex) : total - 1);

  if (opts.startEpochMs != null) {
    const found = frames.findIndex(f => (f?.bar?.[0] || 0) >= Number(opts.startEpochMs));
    if (found >= 0) startIdx = Math.max(startIdx, found);
  }
  if (opts.endEpochMs != null) {
    for (let i = endIdx; i >= startIdx; i--) {
      if ((frames[i]?.bar?.[0] || 0) <= Number(opts.endEpochMs)) {
        endIdx = i;
        break;
      }
    }
  }
  if (opts.lastNBars != null && opts.startIndex == null && opts.startEpochMs == null) {
    const n = Math.max(1, Math.min(total, Number(opts.lastNBars)));
    startIdx = Math.max(0, endIdx - n + 1);
  }
  if (endIdx < startIdx) [startIdx, endIdx] = [endIdx, startIdx];

  const slice = frames.slice(startIdx, endIdx + 1);
  let totalVol = 0, netDelta = 0, posDeltaBars = 0, negDeltaBars = 0;
  let fastTapeCount = 0, tapeBullDrive = 0, tapeBearDrive = 0, tapeStall = 0;
  let deltaFlipBull = 0, deltaFlipBear = 0;
  let highPx = -Infinity, lowPx = Infinity;
  const regimes = {};
  const structures = {};
  const markerCounts = {};
  const extremeDeltaBars = [];
  const signalHighlights = [];

  for (let k = 0; k < slice.length; k++) {
    const f = slice[k];
    if (!f?.bar) continue;
    const [tMs, o, h, l, c, vol, dRaw] = f.bar;
    const d = Number(dRaw ?? f.delta ?? 0);
    const v = Number(vol || 0);
    totalVol += v;
    netDelta += d;
    if (d > 0) posDeltaBars++;
    else if (d < 0) negDeltaBars++;
    if (h > highPx) highPx = h;
    if (l < lowPx) lowPx = l;

    if (c > o && d < -35) deltaFlipBull++;
    else if (c < o && d > 35) deltaFlipBear++;

    const r = f.regime || 'Unknown';
    regimes[r] = (regimes[r] || 0) + 1;
    if (f.structure) structures[f.structure] = (structures[f.structure] || 0) + 1;

    if (f.tapeFast) {
      fastTapeCount++;
      const resp = String(f.tapeResponse || '').toLowerCase();
      if (resp.includes('stall')) tapeStall++;
      else if ((f.tapeDir || 0) > 0) tapeBullDrive++;
      else if ((f.tapeDir || 0) < 0) tapeBearDrive++;
    }

    for (const m of f.markers || []) {
      const kind = m?.[0];
      if (kind) markerCounts[kind] = (markerCounts[kind] || 0) + 1;
    }

    extremeDeltaBars.push({
      localIndex: f.localIndex ?? (startIdx + k),
      barIndex: f.barIndex ?? null,
      cairoTime: fmtCairoTime(tMs),
      close: Number(c),
      vol: v,
      delta: d,
      absDelta: Math.abs(d),
      regime: r,
      tapeFast: Boolean(f.tapeFast)
    });

    if (f.agreement || f.stopRunSignal || f.reaction || (f.heavy && ((f.heavy.bid || 0) > 0 || (f.heavy.ask || 0) > 0))) {
      signalHighlights.push({
        localIndex: f.localIndex ?? (startIdx + k),
        barIndex: f.barIndex ?? null,
        cairoTime: fmtCairoTime(tMs),
        close: Number(c),
        delta: d,
        agreement: f.agreement ? (f.agreement.dir || f.agreement.direction || 1) : 0,
        reaction: f.reaction || 0,
        stopRun: f.stopRunSignal || 0,
        heavyBid: f.heavy?.bid || 0,
        heavyAsk: f.heavy?.ask || 0
      });
    }
  }

  const topN = Math.max(3, Math.min(20, Number(opts.topN) || 8));
  extremeDeltaBars.sort((a, b) => b.absDelta - a.absDelta);

  const first = slice[0]?.bar;
  const last = slice[slice.length - 1]?.bar;
  const startCvd = slice[0]?.cumulativeDelta ?? 0;
  const endCvd = slice[slice.length - 1]?.cumulativeDelta ?? 0;
  const priceChangePts = first && last ? round2(Number(last[4]) - Number(first[1])) : 0;
  const cvdChange = round2(endCvd - startCvd);

  // Check simple window-level price/CVD divergence
  let cvdPriceAlignment = 'aligned';
  if (priceChangePts > 5 && cvdChange < -100) cvdPriceAlignment = 'bearish_divergence (price up, CVD down)';
  else if (priceChangePts < -5 && cvdChange > 100) cvdPriceAlignment = 'bullish_divergence (price down, CVD up)';

  return {
    date: session?.date || opts.date || '',
    window: {
      startIndex: startIdx,
      endIndex: endIdx,
      analyzedBars: slice.length,
      totalSessionBars: total,
      startCairo: first ? fmtCairoTime(first[0]) : null,
      endCairo: last ? fmtCairoTime(last[0]) : null
    },
    priceAndFlow: {
      open: first ? Number(first[1]) : null,
      high: Number.isFinite(highPx) ? highPx : null,
      low: Number.isFinite(lowPx) ? lowPx : null,
      close: last ? Number(last[4]) : null,
      priceChangePts,
      rangePts: Number.isFinite(highPx - lowPx) ? round2(highPx - lowPx) : null,
      totalVolume: totalVol,
      avgVolPerBar: slice.length ? round1(totalVol / slice.length) : 0,
      netDelta,
      deltaPctOfVol: totalVol > 0 ? round1((netDelta / totalVol) * 100) : 0,
      posDeltaBars,
      negDeltaBars,
      startCvd,
      endCvd,
      cvdChange,
      cvdPriceAlignment,
      deltaFlipTrapBullBars: deltaFlipBull,
      deltaFlipTrapBearBars: deltaFlipBear
    },
    speedOfTape: {
      fastTapeBars: fastTapeCount,
      fastTapePct: slice.length ? round1((fastTapeCount / slice.length) * 100) : 0,
      bullDriveBars: tapeBullDrive,
      bearDriveBars: tapeBearDrive,
      stallBars: tapeStall
    },
    regimes,
    structures,
    markerCounts,
    topExtremeDeltaBars: extremeDeltaBars.slice(0, topN).map(({ absDelta, ...rest }) => rest),
    recentSignalBars: signalHighlights.slice(-topN)
  };
}

function formatToolSuccess(payload, maxChars = 24000) {
  let obj = payload;
  let text = JSON.stringify(obj);
  if (text.length > maxChars) {
    const truncated = {
      truncated: true,
      maxChars,
      originalChars: text.length,
      note: 'Response exceeded context budget. Use pagination, filters, or smaller pageSize/maxBars.',
      preview: text.slice(0, Math.max(1000, maxChars - 400))
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(truncated) }],
      structuredContent: truncated
    };
  }
  return {
    content: [{ type: 'text', text }],
    structuredContent: obj
  };
}

function formatToolError(err, codeFallback = 'TOOL_ERROR') {
  const payload = {
    ok: false,
    error: {
      code: err?.code || codeFallback,
      status: err?.status || 500,
      message: err?.message || String(err),
      endpoint: err?.endpoint || undefined
    }
  };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: payload
  };
}

module.exports = {
  NQ_PT_USD,
  NQ_TICK_PTS,
  BRAIN_BUILTIN_FEE_PTS,
  round2,
  round1,
  fmtCairoTime,
  computeTradeListMetrics,
  buildQuantEvaluation,
  summarizeBarFootprint,
  summarizeSession,
  analyzeSessionOrderflow,
  formatToolSuccess,
  formatToolError
};
