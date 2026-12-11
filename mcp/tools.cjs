'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { z } = require('zod');
const {
  round2,
  fmtCairoTime,
  buildQuantEvaluation,
  summarizeBarFootprint,
  summarizeSession,
  analyzeSessionOrderflow,
  formatToolSuccess,
  formatToolError
} = require('./quant.cjs');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HORIZON_ENUM = z.enum(['5m', '15m', '30m', 'none']);
const PERIOD_ENUM = z.union([z.literal(-1), z.literal(0), z.literal(1)]);

const dateSchema = z.string().regex(DATE_RE, 'Expected YYYY-MM-DD');
const sessionFilterSchema = z.union([z.literal('ALL'), dateSchema]).default('ALL');

const strategySpecSchema = z.object({
  name: z.string().max(120).optional(),
  kind: z.enum(['combo', 'custom']).default('custom'),
  comboId: z.string().max(160).optional(),
  triggerMode: z.enum(['any', 'selected']).default('selected'),
  triggerLogic: z.enum(['any', 'all']).default('any'),
  triggers: z.array(z.string().max(80)).max(12).default([]),
  include: z.array(z.string().max(80)).max(12).default([]),
  exclude: z.array(z.string().max(80)).max(12).default([]),
  sideFilter: z.union([z.literal(0), z.literal(1), z.literal(-1)]).default(0),
  horizon: HORIZON_ENUM.default('15m'),
  period: PERIOD_ENUM.default(-1),
  sessionFilter: sessionFilterSchema.optional(),
  slTpMode: z.enum(['best', 'custom']).default('custom'),
  stop: z.number().min(2).max(120).default(16),
  target: z.number().min(2).max(200).default(26),
  bePct: z.number().min(0).max(95).default(0),
  reverseOnStop: z.boolean().default(false)
});

function paginateArray(arr, page = 0, pageSize = 25) {
  const list = Array.isArray(arr) ? arr : [];
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.max(0, Math.min(totalPages - 1, page));
  const items = list.slice(safePage * pageSize, (safePage + 1) * pageSize);
  return {
    total,
    page: safePage,
    pageSize,
    totalPages,
    hasMore: safePage < totalPages - 1,
    items
  };
}

function compactDayBreakdown(days) {
  return (Array.isArray(days) ? days : []).map(d => ({
    date: d.date,
    split: d.split,
    trades: d.trades,
    tp: d.tp,
    sl: d.sl,
    be: d.be || 0,
    timeout: d.timeout || 0,
    netPts: round2(d.netPts)
  }));
}

function compactBacktestDetail(detail, quant, opts = {}) {
  const {
    includeTrades = false,
    tradesPage = 0,
    tradesPageSize = 25,
    includeDayBreakdown = true,
    includeRiskComparison = true,
    includeTopGrid = true
  } = opts;

  const out = {
    ok: true,
    strategy: {
      comboId: detail.comboId,
      name: detail.combo?.name || detail.comboId,
      stop: detail.stop,
      target: detail.target,
      matchedSignals: detail.matchedSignals ?? detail.eligibleSignals ?? undefined,
      exitRules: detail.exitRules || []
    },
    quant
  };

  if (detail.qualifyingGroups != null) {
    out.portfolio = {
      qualifyingGroups: detail.qualifyingGroups,
      uniqueSignals: detail.uniqueSignals,
      eligibleSignals: detail.eligibleSignals,
      topMembers: (detail.members || []).slice(0, 12)
    };
  }

  if (includeDayBreakdown && Array.isArray(detail.dayBreakdown)) {
    out.dayBreakdown = compactDayBreakdown(detail.dayBreakdown);
  }
  if (includeTopGrid && Array.isArray(detail.topSlTpGrid) && detail.topSlTpGrid.length) {
    out.topSlTpGrid = detail.topSlTpGrid.slice(0, 8).map(g => ({
      stop: g.stop,
      target: g.target,
      trades: g.trades,
      wr: g.wr,
      pf: g.pf,
      netPts: g.netPts,
      maxDd: g.maxDd,
      trainNet: g.trainNet,
      valNet: g.valNet
    }));
  }
  if (includeRiskComparison && Array.isArray(detail.riskComparison) && detail.riskComparison.length) {
    out.riskComparison = detail.riskComparison;
  }
  if (includeTrades) {
    const paged = paginateArray(detail.tradesList || [], tradesPage, tradesPageSize);
    out.trades = paged;
  }
  if (detail.elapsedMs != null) out.elapsedMs = detail.elapsedMs;
  return out;
}

function registerBrainTools(server, { client, jobs, config }) {
  const wrap = handler => async (args, extra) => {
    try {
      const payload = await handler(args || {}, extra?.signal);
      return formatToolSuccess(payload, config.maxResponseChars);
    } catch (err) {
      return formatToolError(err);
    }
  };

  // 1. brain_get_status
  server.registerTool('brain_get_status', {
    title: 'Get BRAIN Status',
    description: 'Check BRAIN backend health, engine mode (csharp or js-fallback), live feed status, session count, and MCP async job queue.',
    inputSchema: {},
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (_args, signal) => {
    const [health, live, sessionsRes] = await Promise.all([
      client.getHealth({ signal }),
      client.getLiveStatus({ signal }).catch(() => null),
      client.listSessions({ signal }).catch(() => ({ sessions: [] }))
    ]);
    const sessions = sessionsRes?.sessions || [];
    return {
      ok: true,
      mcp: {
        name: config.serverName,
        version: config.serverVersion,
        transport: config.transport,
        brainBaseUrl: config.brainBaseUrl,
        liveOrderExecutionEnabled: false
      },
      backend: {
        ok: Boolean(health?.ok),
        engine: health?.engine || 'unknown',
        csharpHostAvailable: Boolean(health?.hostExe)
      },
      liveFeed: live ? {
        status: live.status,
        mode: live.mode,
        symbol: live.symbol || null,
        bridgeListening: Boolean(live.bridgeListening),
        bridgePort: live.bridgePort,
        l2Enabled: Boolean(live.l2Enabled),
        closedBars: live.closedBars || 0,
        lastPrice: live.lastPrice || 0
      } : null,
      sessionsCount: sessions.length,
      dateRange: sessions.length ? { from: sessions[0].date, to: sessions[sessions.length - 1].date } : null,
      jobs: jobs.stats()
    };
  }));

  // 2. brain_list_sessions
  server.registerTool('brain_list_sessions', {
    title: 'List Historical Sessions',
    description: 'List available NQ 40-Range sessions with bar/signal/fill counts. Supports date filtering and pagination.',
    inputSchema: {
      fromDate: dateSchema.optional().describe('Filter sessions >= YYYY-MM-DD'),
      toDate: dateSchema.optional().describe('Filter sessions <= YYYY-MM-DD'),
      onlyCached: z.boolean().default(false).describe('Return only sessions with precomputed .brain-cache'),
      minBars: z.number().int().min(0).default(0),
      sortDir: z.enum(['asc', 'desc']).default('asc'),
      page: z.number().int().min(0).default(0),
      pageSize: z.number().int().min(1).max(50).default(25)
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const res = await client.listSessions({ signal });
    let list = Array.isArray(res?.sessions) ? res.sessions : [];
    if (args.fromDate) list = list.filter(s => s.date >= args.fromDate);
    if (args.toDate) list = list.filter(s => s.date <= args.toDate);
    if (args.onlyCached) list = list.filter(s => Boolean(s.hasCache));
    if (args.minBars > 0) list = list.filter(s => (s.bars || 0) >= args.minBars);
    list.sort((a, b) => args.sortDir === 'desc'
      ? String(b.date).localeCompare(String(a.date))
      : String(a.date).localeCompare(String(b.date)));

    const paged = paginateArray(list, args.page, args.pageSize);
    return {
      ok: true,
      ...paged,
      sessions: paged.items.map(s => ({
        date: s.date,
        bars: s.bars || 0,
        agreements: s.agreements || 0,
        deferred: s.deferred || 0,
        fills: s.fills || 0,
        wins: s.wins || 0,
        netPts: s.netPts ?? 0,
        hasCache: Boolean(s.hasCache),
        source: s.source || null
      })),
      items: undefined
    };
  }));

  // 3. brain_get_session
  server.registerTool('brain_get_session', {
    title: 'Get Session Summary',
    description: 'Get compact quantitative summary of one session: OHLC/volume/delta, regime distribution, signal/zone counts, and BRAIN fill metrics.',
    inputSchema: {
      date: dateSchema.describe('Session date YYYY-MM-DD'),
      includeFills: z.boolean().default(false).describe('Include paginated native BRAIN fills'),
      fillsPage: z.number().int().min(0).default(0),
      fillsPageSize: z.number().int().min(1).max(50).default(20),
      includeSettingsSample: z.boolean().default(false).describe('Include active indicator settings count & key params')
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const session = await client.getSession(args.date, { signal });
    const summary = summarizeSession(session, args.date);
    const out = { ok: true, session: summary };
    if (args.includeFills) {
      out.fills = paginateArray(session.fills || [], args.fillsPage, args.fillsPageSize);
    }
    if (args.includeSettingsSample && session.activeSettings) {
      const keys = Object.keys(session.activeSettings);
      const keySubset = {};
      for (const k of keys.slice(0, 25)) keySubset[k] = session.activeSettings[k];
      out.settings = { totalParams: keys.length, sample: keySubset };
    }
    return out;
  }));

  // 4. brain_get_signal_catalog
  server.registerTool('brain_get_signal_catalog', {
    title: 'Get Signal & Indicator Catalog',
    description: 'Discover available Combination Lab triggers, context filters, zone tags, SL/TP grids, and optionally search indicator schema parameters.',
    inputSchema: {
      category: z.enum(['all', 'triggers', 'contexts', 'zones']).default('all'),
      search: z.string().max(80).optional().describe('Optional case-insensitive filter across tag names'),
      includeExplanations: z.boolean().default(false).describe('Include tag explanations (larger payload)'),
      includeIndicatorSchema: z.boolean().default(false).describe('Include summary/search of OrderFlowContextBrain & CVDDivergencePro parameters'),
      schemaSearch: z.string().max(80).optional().describe('Filter indicator schema property names'),
      schemaLimit: z.number().int().min(1).max(40).default(20)
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const cat = await client.getLabCatalog({ signal });
    const q = (args.search || '').trim().toLowerCase();
    const filterList = list => (q ? (list || []).filter(x => x.toLowerCase().includes(q)) : (list || []));

    const triggers = (args.category === 'all' || args.category === 'triggers') ? filterList(cat.triggers) : [];
    const contexts = (args.category === 'all' || args.category === 'contexts') ? filterList(cat.contexts) : [];
    const zones = (args.category === 'all' || args.category === 'zones') ? filterList(cat.zones) : [];

    const out = {
      ok: true,
      counts: {
        triggers: triggers.length,
        contexts: contexts.length,
        zones: zones.length
      },
      triggers,
      contexts,
      zones,
      grids: {
        stops: cat.stops || [],
        targets: cat.targets || [],
        horizons: ['5m', '15m', '30m', 'none'],
        periods: { all: -1, preNy: 0, ny: 1 }
      }
    };

    if (args.includeExplanations && cat.explanations) {
      const keep = new Set([...triggers, ...contexts, ...zones]);
      const expl = {};
      for (const tag of keep) {
        if (cat.explanations[tag]) expl[tag] = cat.explanations[tag];
      }
      out.explanations = expl;
    }

    if (args.includeIndicatorSchema) {
      const schema = await client.getSchema({ signal });
      const sq = (args.schemaSearch || q || '').toLowerCase();
      const filterProps = props => (Array.isArray(props) ? props : [])
        .filter(p => !sq || String(p.name || '').toLowerCase().includes(sq) || String(p.group || '').toLowerCase().includes(sq))
        .slice(0, args.schemaLimit)
        .map(p => ({ name: p.name, type: p.type, default: p.defaultValue ?? p.value, group: p.group }));

      out.indicatorSchema = {
        engineMode: schema.engineMode,
        brainParamsCount: schema.count || schema.properties?.length || 0,
        cvdParamsCount: schema.cvdCount || schema.cvdProperties?.length || 0,
        brainParamsSample: filterProps(schema.properties),
        cvdParamsSample: filterProps(schema.cvdProperties)
      };
    }

    return out;
  }));

  // 5. brain_inspect_bar
  server.registerTool('brain_inspect_bar', {
    title: 'Inspect Bar DNA & Footprint',
    description: 'Inspect one bar by localIndex or barIndex: active triggers/contexts/zones (Bar DNA), OHLC/delta/CVD, footprint POC/imbalances, and speed of tape.',
    inputSchema: {
      date: dateSchema.describe('Session date YYYY-MM-DD'),
      localIndex: z.number().int().min(0).optional().describe('0-based bar index within the session'),
      barIndex: z.number().int().min(0).optional().describe('Engine barIndex'),
      horizon: HORIZON_ENUM.default('15m'),
      includeFootprintLevels: z.boolean().default(false).describe('Include top footprint nodes & diagonal imbalance summary')
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    if (args.localIndex == null && args.barIndex == null) {
      throw Object.assign(new Error('Provide either localIndex or barIndex.'), { code: 'INVALID_INPUT', status: 400 });
    }
    const [dna, session] = await Promise.all([
      client.inspectBar({
        date: args.date,
        localIndex: args.localIndex,
        barIndex: args.barIndex,
        horizon: args.horizon
      }, { signal }),
      client.getSession(args.date, { signal })
    ]);

    const frames = session?.frames || [];
    let frame = args.localIndex != null ? frames[args.localIndex] : null;
    if (!frame && args.barIndex != null) frame = frames.find(f => f.barIndex === args.barIndex);
    const fpSummary = frame ? summarizeBarFootprint(frame) : null;

    return {
      ok: true,
      bar: {
        date: dna.date || args.date,
        localIndex: frame?.localIndex ?? dna.localIndex,
        barIndex: frame?.barIndex ?? dna.barIndex,
        cairoTime: dna.timeStr || fpSummary?.cairoTime,
        ohlc: dna.ohlc,
        cvd: dna.cvd,
        regime: dna.regime,
        allowedDir: dna.allowedDir,
        structure: frame?.structure || null,
        profileShape: frame?.profileShape || null,
        effortScore: frame?.effortScore ?? 0,
        effortLabel: frame?.effortLabel || null,
        tapeFast: Boolean(frame?.tapeFast),
        tapeDir: frame?.tapeDir ?? 0,
        tapeRatio: frame?.tapeRatio ?? null,
        tapeResponse: frame?.tapeResponse || null,
        heavyAbsorption: frame?.heavy || null,
        directionStrip: frame?.directionStrip?.directions || null,
        markers: (frame?.markers || []).slice(0, 12)
      },
      dna: {
        signalsOnBar: dna.signalsOnBar || [],
        activeTriggers: dna.activeTriggers || [],
        activeContexts: dna.activeContexts || [],
        activeZones: dna.activeZones || []
      },
      footprint: fpSummary ? (args.includeFootprintLevels ? fpSummary : {
        pocPrice: fpSummary.pocPrice,
        pocVolume: fpSummary.pocVolume,
        totalBidVol: fpSummary.totalBidVol,
        totalAskVol: fpSummary.totalAskVol,
        diagonalBuyImbalances: fpSummary.diagonalBuyImbalances,
        diagonalSellImbalances: fpSummary.diagonalSellImbalances,
        footprintLevelsCount: fpSummary.footprintLevelsCount
      }) : null
    };
  }));

  // 6. brain_analyze_orderflow
  server.registerTool('brain_analyze_orderflow', {
    title: 'Analyze Session Orderflow',
    description: 'Aggregate order-flow metrics over a session or bar/time window: delta/CVD flow, divergence, speed-of-tape drives, regimes, and extreme delta/signal bars.',
    inputSchema: {
      date: dateSchema.describe('Session date YYYY-MM-DD'),
      startIndex: z.number().int().min(0).optional(),
      endIndex: z.number().int().min(0).optional(),
      lastNBars: z.number().int().min(5).max(5000).optional().describe('Analyze last N bars if startIndex is omitted'),
      startEpochMs: z.number().int().optional(),
      endEpochMs: z.number().int().optional(),
      topN: z.number().int().min(3).max(20).default(8)
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const session = await client.getSession(args.date, { signal });
    const analysis = analyzeSessionOrderflow(session, args);
    return { ok: true, analysis };
  }));

  // 7. brain_get_chart_data
  server.registerTool('brain_get_chart_data', {
    title: 'Get Windowed Chart Data',
    description: 'Fetch compact, paginated 40-Range OHLCV, delta, CVD, regime, optional markers/footprint POCs, and optional custom Chart Signal matches.',
    inputSchema: {
      date: dateSchema.describe('Session date YYYY-MM-DD'),
      startIndex: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(config.maxBarsPerQuery).default(60),
      fromEnd: z.boolean().default(false).describe('If startIndex omitted, return the last `limit` bars'),
      stride: z.number().int().min(1).max(20).default(1).describe('Sample every Nth bar to inspect wider ranges compactly'),
      includeMarkers: z.boolean().default(false),
      includeFootprintPoc: z.boolean().default(false),
      signalDefs: z.array(z.object({
        id: z.string().min(1).max(60),
        label: z.string().max(80).optional(),
        triggerMode: z.enum(['any', 'selected']).default('selected'),
        triggerLogic: z.enum(['any', 'all']).default('any'),
        triggers: z.array(z.string()).max(10).default([]),
        include: z.array(z.string()).max(10).default([]),
        exclude: z.array(z.string()).max(10).default([]),
        sideFilter: z.union([z.literal(0), z.literal(1), z.literal(-1)]).default(0),
        stop: z.number().min(2).max(120).default(16),
        target: z.number().min(2).max(200).default(22)
      })).max(4).optional().describe('Optional custom Chart Signal definitions evaluated via /api/chart/signals')
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const session = await client.getSession(args.date, { signal });
    const frames = Array.isArray(session?.frames) ? session.frames : [];
    const totalBars = frames.length;
    const stride = Math.max(1, args.stride || 1);
    const limit = Math.min(config.maxBarsPerQuery, args.limit || 60);

    let start = args.startIndex ?? (args.fromEnd ? Math.max(0, totalBars - limit * stride) : 0);
    start = Math.max(0, Math.min(Math.max(0, totalBars - 1), start));

    const bars = [];
    let lastVisited = start;
    for (let i = start; i < totalBars && bars.length < limit; i += stride) {
      const f = frames[i];
      if (!f?.bar) continue;
      lastVisited = i;
      const b = f.bar;
      const item = {
        i: f.localIndex ?? i,
        bi: f.barIndex ?? null,
        t: fmtCairoTime(b[0]),
        o: Number(b[1]),
        h: Number(b[2]),
        l: Number(b[3]),
        c: Number(b[4]),
        v: Number(b[5] || 0),
        d: Number(b[6] ?? f.delta ?? 0),
        cvd: f.cumulativeDelta ?? null,
        reg: f.regime || null,
        tf: f.tapeFast ? (f.tapeDir || 1) : 0
      };
      if (args.includeMarkers && f.markers?.length) {
        item.m = f.markers.slice(0, 6).map(x => `${x[0]}:${x[1]}`);
      }
      if (args.includeFootprintPoc) {
        const fp = summarizeBarFootprint(f);
        if (fp) {
          item.poc = fp.pocPrice;
          item.imb = [fp.diagonalBuyImbalances, fp.diagonalSellImbalances];
        }
      }
      bars.push(item);
    }

    const out = {
      ok: true,
      date: args.date,
      totalBars,
      returned: bars.length,
      startIndex: start,
      nextStartIndex: (lastVisited + stride < totalBars) ? (lastVisited + stride) : null,
      stride,
      legend: { i: 'localIndex', bi: 'barIndex', t: 'cairoTime', o: 'open', h: 'high', l: 'low', c: 'close', v: 'vol', d: 'delta', reg: 'regime', tf: 'tapeFastDir' },
      bars
    };

    if (args.signalDefs?.length) {
      const sigRes = await client.evaluateChartSignals({ date: args.date, defs: args.signalDefs }, { signal });
      const matchSummary = {};
      for (const [id, list] of Object.entries(sigRes.matches || {})) {
        matchSummary[id] = { count: list.length, sample: list.slice(0, 15) };
      }
      out.customSignals = {
        matches: matchSummary,
        customFillsCount: sigRes.customFills?.length || 0
      };
    }

    return out;
  }));

  // 8. brain_run_backtest
  server.registerTool('brain_run_backtest', {
    title: 'Run BRAIN Backtest',
    description: 'Run BRAIN Signal Lab backtest for a catalog combo (detail), SL/TP matrix scan, or PF-pooled portfolio. Computes IS/OOS metrics, slippage sensitivity, and overfit diagnostics. Supports async jobs.',
    inputSchema: {
      mode: z.enum(['detail', 'matrix', 'portfolio']).default('detail'),
      comboId: z.string().max(160).default('All accepted'),
      stop: z.number().min(2).max(120).default(12),
      target: z.number().min(2).max(200).default(22),
      horizon: HORIZON_ENUM.default('15m'),
      period: PERIOD_ENUM.default(-1).describe('-1=All, 0=Pre-NY, 1=NY'),
      sessionFilter: sessionFilterSchema,
      bePct: z.number().min(0).max(95).default(0),
      reverseOnStop: z.boolean().default(false),
      // Matrix / portfolio options
      scope: z.enum(['best', 'all', 'one', 'portfolio', 'custom']).default('best'),
      minPf: z.number().min(0).max(20).default(1.3),
      minTrades: z.number().int().min(1).max(500).default(20),
      hideLosers: z.boolean().default(true),
      positiveRr: z.boolean().default(false),
      search: z.string().max(80).optional(),
      sortBy: z.enum(['netPts', 'pf', 'wr', 'trades', 'maxDd', 'avgTrade', 'trainNet', 'valNet']).default('pf'),
      sortDir: z.enum(['asc', 'desc']).default('desc'),
      page: z.number().int().min(0).default(0),
      pageSize: z.number().int().min(1).max(50).default(15),
      // Portfolio pooling extras
      periodMode: z.enum(['selected', 'merged']).default('selected'),
      slTpMode: z.enum(['fixed', 'matched']).default('fixed'),
      signalScope: z.enum(['all', 'shared']).default('all'),
      minVotes: z.number().int().min(2).max(20).default(2),
      // Quant friction & output options
      extraSlippageTicks: z.number().min(0).max(20).default(0).describe('Extra slippage ticks beyond BRAIN built-in 0.25pt fee'),
      commissionPerRoundTurnUsd: z.number().min(0).max(50).default(5.0).describe('Total round-turn commission USD (BRAIN baseline is $5.00)'),
      includeTrades: z.boolean().default(false),
      tradesPage: z.number().int().min(0).default(0),
      tradesPageSize: z.number().int().min(1).max(config.maxTradesPerPage).default(20),
      async: z.boolean().default(false).describe('Run asynchronously and return a jobId')
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const execute = async runSignal => {
      if (args.mode === 'matrix') {
        const res = await client.runLabMatrix({
          sessionFilter: args.sessionFilter,
          period: args.period,
          horizon: args.horizon,
          scope: args.scope,
          comboId: args.comboId,
          customStop: args.stop,
          customTarget: args.target,
          bePct: args.bePct,
          reverseOnStop: args.reverseOnStop,
          filters: {
            hideLosers: args.hideLosers,
            positiveRr: args.positiveRr,
            minPf: args.minPf,
            minTrades: args.minTrades,
            search: args.search || ''
          },
          sortBy: args.sortBy,
          sortDir: args.sortDir,
          page: args.page,
          pageSize: Math.max(10, args.pageSize)
        }, { signal: runSignal });

        return {
          ok: true,
          mode: 'matrix',
          scope: args.scope,
          horizon: args.horizon,
          sessions: res.days,
          totalBars: res.totalBars,
          totalCombos: res.totalCombos,
          totalGridCount: res.totalGridCount,
          filteredCount: res.filteredCount,
          page: res.page,
          pageSize: res.pageSize,
          totalPages: res.totalPages,
          elapsedMs: res.elapsedMs,
          multipleTestingNote: `Scanned up to ${res.totalGridCount} combo/SL/TP cells. Verify top candidates on out-of-sample (valNet) before trusting in-sample PF.`,
          rows: (res.rows || []).slice(0, args.pageSize).map(r => ({
            comboId: r.comboId,
            name: r.name,
            stop: r.stop,
            target: r.target,
            trades: r.trades,
            wr: r.wr,
            pf: r.pf,
            netPts: r.netPts,
            maxDd: r.maxDd,
            avgTrade: r.avgTrade,
            trainNet: r.trainNet,
            valNet: r.valNet,
            isOosConsistent: (r.trainNet > 0 && r.valNet > 0)
          }))
        };
      }

      const detailBody = args.mode === 'portfolio'
        ? {
            comboId: '__portfolio__',
            scope: 'portfolio',
            horizon: args.horizon,
            period: args.period,
            sessionFilter: args.sessionFilter,
            minPf: args.minPf,
            minTrades: args.minTrades,
            periodMode: args.periodMode,
            slTpMode: args.slTpMode,
            fixedStop: args.stop,
            fixedTarget: args.target,
            signalScope: args.signalScope,
            minVotes: args.minVotes
          }
        : {
            comboId: args.comboId,
            stop: args.stop,
            target: args.target,
            horizon: args.horizon,
            period: args.period,
            sessionFilter: args.sessionFilter,
            bePct: args.bePct,
            reverseOnStop: args.reverseOnStop
          };

      const detail = await client.runLabDetail(detailBody, { signal: runSignal });
      const quant = buildQuantEvaluation(detail, {
        extraSlippageTicks: args.extraSlippageTicks,
        commissionPerRoundTurnUsd: args.commissionPerRoundTurnUsd,
        gridSearchCount: args.mode === 'portfolio' ? 182 : 1,
        usedAutoSlTpOptimization: args.mode === 'portfolio'
      });

      return compactBacktestDetail(detail, quant, {
        includeTrades: args.includeTrades,
        tradesPage: args.tradesPage,
        tradesPageSize: args.tradesPageSize
      });
    };

    if (args.async) {
      const job = jobs.enqueue('backtest', { mode: args.mode, comboId: args.comboId, horizon: args.horizon }, execute);
      return { ok: true, async: true, ...job };
    }
    return execute(signal);
  }));

  // 9. brain_test_custom_strategy
  server.registerTool('brain_test_custom_strategy', {
    title: 'Test Custom Strategy Hypothesis',
    description: 'Backtest a custom Combination Lab rule hypothesis (triggers, include, exclude, side, SL/TP, BE%, Reverse SL) via BRAIN engine with IS/OOS, friction, and overfit analysis.',
    inputSchema: {
      name: z.string().max(120).optional(),
      triggerMode: z.enum(['any', 'selected']).default('selected'),
      triggerLogic: z.enum(['any', 'all']).default('any'),
      triggers: z.array(z.string().max(80)).max(12).default([]),
      include: z.array(z.string().max(80)).max(12).default([]),
      exclude: z.array(z.string().max(80)).max(12).default([]),
      sideFilter: z.union([z.literal(0), z.literal(1), z.literal(-1)]).default(0).describe('0=Both, 1=Long, -1=Short'),
      horizon: HORIZON_ENUM.default('15m'),
      period: PERIOD_ENUM.default(-1),
      sessionFilter: sessionFilterSchema,
      slTpMode: z.enum(['best', 'custom']).default('custom'),
      customStop: z.number().min(2).max(120).default(16),
      customTarget: z.number().min(2).max(200).default(26),
      bePct: z.number().min(0).max(95).default(0),
      reverseOnStop: z.boolean().default(false),
      extraSlippageTicks: z.number().min(0).max(20).default(0),
      commissionPerRoundTurnUsd: z.number().min(0).max(50).default(5.0),
      includeTrades: z.boolean().default(false),
      tradesPage: z.number().int().min(0).default(0),
      tradesPageSize: z.number().int().min(1).max(config.maxTradesPerPage).default(20),
      async: z.boolean().default(false)
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const execute = async runSignal => {
      const detail = await client.runCustomTest({
        name: args.name,
        triggerMode: args.triggerMode,
        triggerLogic: args.triggerLogic,
        triggers: args.triggers,
        include: args.include,
        exclude: args.exclude,
        sideFilter: args.sideFilter,
        horizon: args.horizon,
        period: args.period,
        sessionFilter: args.sessionFilter,
        slTpMode: args.slTpMode,
        customStop: args.customStop,
        customTarget: args.customTarget,
        bePct: args.bePct,
        reverseOnStop: args.reverseOnStop
      }, { signal: runSignal });

      const quant = buildQuantEvaluation(detail, {
        extraSlippageTicks: args.extraSlippageTicks,
        commissionPerRoundTurnUsd: args.commissionPerRoundTurnUsd,
        gridSearchCount: args.slTpMode === 'best' ? 182 : 1,
        usedAutoSlTpOptimization: args.slTpMode === 'best'
      });

      return compactBacktestDetail(detail, quant, {
        includeTrades: args.includeTrades,
        tradesPage: args.tradesPage,
        tradesPageSize: args.tradesPageSize
      });
    };

    if (args.async) {
      const job = jobs.enqueue('custom_strategy', { name: args.name || 'Custom', triggers: args.triggers, include: args.include }, execute);
      return { ok: true, async: true, ...job };
    }
    return execute(signal);
  }));

  // 10. brain_discover_signal_combinations
  server.registerTool('brain_discover_signal_combinations', {
    title: 'Discover Signal Combinations',
    description: 'Discover high-performing multi-signal combinations via BRAIN Combination Lab (recommend, random, or filtered matrix scan). Supports IS+OOS filter and async jobs.',
    inputSchema: {
      mode: z.enum(['recommend', 'random', 'matrix']).default('recommend'),
      horizon: HORIZON_ENUM.default('15m'),
      minTrades: z.number().int().min(5).max(500).default(20),
      minPf: z.number().min(0.5).max(20).default(1.2),
      requireIsOosPositive: z.boolean().default(false).describe('Keep only combos profitable in both Train (IS) and Val (OOS)'),
      positiveRr: z.boolean().default(false),
      search: z.string().max(80).optional(),
      period: PERIOD_ENUM.default(-1),
      sessionFilter: sessionFilterSchema,
      limit: z.number().int().min(1).max(30).default(12),
      async: z.boolean().default(false)
    },
    annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const execute = async runSignal => {
      if (args.mode === 'matrix') {
        const res = await client.runLabMatrix({
          horizon: args.horizon,
          period: args.period,
          sessionFilter: args.sessionFilter,
          scope: 'best',
          filters: {
            hideLosers: true,
            positiveRr: args.positiveRr,
            minTrades: args.minTrades,
            minPf: args.minPf,
            search: args.search || ''
          },
          sortBy: 'pf',
          sortDir: 'desc',
          page: 0,
          pageSize: Math.min(50, Math.max(10, args.limit * 2))
        }, { signal: runSignal });

        let items = (res.rows || []).map(r => ({
          name: r.name,
          comboId: r.comboId,
          stop: r.stop,
          target: r.target,
          trades: r.trades,
          wr: r.wr,
          pf: r.pf,
          netPts: r.netPts,
          maxDd: r.maxDd,
          avgTrade: r.avgTrade,
          trainNet: r.trainNet,
          valNet: r.valNet,
          isOosConsistent: (r.trainNet > 0 && r.valNet > 0)
        }));
        if (args.requireIsOosPositive) items = items.filter(x => x.isOosConsistent);

        return {
          ok: true,
          mode: 'matrix',
          horizon: args.horizon,
          totalCombosScanned: res.totalCombos,
          filteredCount: res.filteredCount,
          returned: Math.min(args.limit, items.length),
          overfittingWarning: 'Discovery scans many combinations across the same dataset. Always inspect OOS (valNet) and run friction sensitivity before selecting a strategy.',
          items: items.slice(0, args.limit),
          elapsedMs: res.elapsedMs
        };
      }

      const res = await client.runDiscover({
        mode: args.mode,
        horizon: args.horizon,
        minTrades: args.minTrades
      }, { signal: runSignal });

      let items = (res.items || []).map(x => ({
        name: x.name,
        badge: x.badge,
        triggerMode: x.triggerMode,
        triggers: x.triggers,
        include: x.include,
        exclude: x.exclude,
        stop: x.stop,
        target: x.target,
        trades: x.trades,
        wr: x.wr,
        pf: x.pf,
        netPts: x.netPts,
        maxDd: x.maxDd,
        avgTrade: x.avgTrade,
        trainNet: x.trainNet,
        valNet: x.valNet,
        isOosConsistent: (x.trainNet > 0 && x.valNet > 0)
      }));

      items = items.filter(x => (x.pf || 0) >= args.minPf);
      if (args.requireIsOosPositive) items = items.filter(x => x.isOosConsistent);
      if (args.positiveRr) items = items.filter(x => Number(x.target) >= Number(x.stop));
      if (args.search) {
        const q = args.search.toLowerCase();
        items = items.filter(x => x.name.toLowerCase().includes(q));
      }

      return {
        ok: true,
        mode: args.mode,
        horizon: args.horizon,
        returned: Math.min(args.limit, items.length),
        overfittingWarning: 'Discovery searches multiple combinations/SL-TP pairs; validate top picks with brain_test_custom_strategy including slippage & OOS checks.',
        items: items.slice(0, args.limit),
        elapsedMs: res.elapsedMs
      };
    };

    if (args.async) {
      const job = jobs.enqueue('discover', { mode: args.mode, horizon: args.horizon, minTrades: args.minTrades }, execute);
      return { ok: true, async: true, ...job };
    }
    return execute(signal);
  }));

  // 11. brain_optimize_strategy
  server.registerTool('brain_optimize_strategy', {
    title: 'Optimize Strategy Add-Ons & Exits',
    description: 'Optimize a base custom strategy by testing single context/zone include/exclude add-ons (/api/lab/optimize-addons) and optionally best SL/TP & BE%/ReverseSL grid. Flags multiple-testing risk. Supports async jobs.',
    inputSchema: {
      triggerMode: z.enum(['any', 'selected']).default('selected'),
      triggerLogic: z.enum(['any', 'all']).default('any'),
      triggers: z.array(z.string().max(80)).max(12).default([]),
      include: z.array(z.string().max(80)).max(12).default([]),
      exclude: z.array(z.string().max(80)).max(12).default([]),
      sideFilter: z.union([z.literal(0), z.literal(1), z.literal(-1)]).default(0),
      horizon: HORIZON_ENUM.default('15m'),
      period: PERIOD_ENUM.default(-1),
      sessionFilter: sessionFilterSchema,
      minTrades: z.number().int().min(5).max(500).default(15),
      includeSlTpAndRiskGrid: z.boolean().default(true).describe('Also evaluate best SL/TP grid and BE%/ReverseSL comparison'),
      extraSlippageTicks: z.number().min(0).max(20).default(0),
      commissionPerRoundTurnUsd: z.number().min(0).max(50).default(5.0),
      async: z.boolean().default(false)
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const execute = async runSignal => {
      const baseSpec = {
        triggerMode: args.triggerMode,
        triggerLogic: args.triggerLogic,
        triggers: args.triggers,
        include: args.include,
        exclude: args.exclude,
        sideFilter: args.sideFilter,
        horizon: args.horizon,
        period: args.period,
        sessionFilter: args.sessionFilter,
        minTrades: args.minTrades
      };

      const addonRes = await client.optimizeAddOns(baseSpec, { signal: runSignal });
      let slTpRisk = null;
      if (args.includeSlTpAndRiskGrid) {
        const customRes = await client.runCustomTest({
          ...baseSpec,
          slTpMode: 'best'
        }, { signal: runSignal });
        const quant = buildQuantEvaluation(customRes, {
          extraSlippageTicks: args.extraSlippageTicks,
          commissionPerRoundTurnUsd: args.commissionPerRoundTurnUsd,
          gridSearchCount: 182,
          usedAutoSlTpOptimization: true
        });
        slTpRisk = {
          bestStop: customRes.stop,
          bestTarget: customRes.target,
          matchedSignals: customRes.matchedSignals,
          quant,
          topSlTpGrid: (customRes.topSlTpGrid || []).slice(0, 6).map(g => ({
            stop: g.stop, target: g.target, trades: g.trades, wr: g.wr, pf: g.pf, netPts: g.netPts, maxDd: g.maxDd, trainNet: g.trainNet, valNet: g.valNet
          })),
          riskComparison: customRes.riskComparison || []
        };
      }

      return {
        ok: true,
        base: {
          basePf: addonRes.basePf,
          baseNet: addonRes.baseNet,
          triggers: args.triggers,
          include: args.include,
          exclude: args.exclude,
          horizon: args.horizon
        },
        suggestedAddOns: (addonRes.items || []).map(x => ({
          action: x.action,
          tag: x.tag,
          name: x.name,
          badge: x.badge,
          stop: x.stop,
          target: x.target,
          trades: x.trades,
          wr: x.wr,
          pf: x.pf,
          netPts: x.netPts,
          maxDd: x.maxDd,
          trainNet: x.trainNet,
          valNet: x.valNet,
          isOosConsistent: (x.trainNet > 0 && x.valNet > 0)
        })),
        slTpAndRiskOptimization: slTpRisk,
        overfittingCaution: 'Add-on optimization tests ~100 include/exclude candidates across a coarse SL/TP grid. Prefer add-ons that improve BOTH trainNet (IS) and valNet (OOS) with >=30 trades.',
        elapsedMs: addonRes.elapsedMs
      };
    };

    if (args.async) {
      const job = jobs.enqueue('optimize_strategy', { triggers: args.triggers, include: args.include, horizon: args.horizon }, execute);
      return { ok: true, async: true, ...job };
    }
    return execute(signal);
  }));

  // 12. brain_compare_results
  server.registerTool('brain_compare_results', {
    title: 'Compare Strategy Results',
    description: 'Run and compare 2-8 strategies (catalog combos, custom hypotheses, or completed async jobIds) side by side on WR%, PF, expectancy, drawdown, friction, IS/OOS stability, and overfit risk.',
    inputSchema: {
      strategies: z.array(strategySpecSchema).max(config.maxCompareStrategies).default([]),
      jobIds: z.array(z.string().min(4).max(80)).max(config.maxCompareStrategies).default([]),
      extraSlippageTicks: z.number().min(0).max(20).default(0),
      commissionPerRoundTurnUsd: z.number().min(0).max(50).default(5.0),
      rankBy: z.enum(['netPts', 'profitFactor', 'expectancyPts', 'oosNetPts', 'returnToDd', 'sqn']).default('expectancyPts')
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const totalRequested = (args.strategies?.length || 0) + (args.jobIds?.length || 0);
    if (totalRequested < 2) {
      throw Object.assign(new Error('Provide at least 2 strategies and/or completed jobIds to compare.'), { code: 'INVALID_INPUT', status: 400 });
    }
    if (totalRequested > config.maxCompareStrategies) {
      throw Object.assign(new Error(`Maximum ${config.maxCompareStrategies} strategies per comparison.`), { code: 'LIMIT_EXCEEDED', status: 400 });
    }

    const rows = [];

    for (const jid of args.jobIds || []) {
      const res = jobs.getCompletedResult(jid);
      if (!res?.quant?.summary) {
        rows.push({ label: jid, source: 'job', error: 'Job not found, not completed, or has no quant summary' });
        continue;
      }
      const m = res.quant.frictionAdjusted || res.quant.summary;
      rows.push({
        label: res.strategy?.name || jid,
        source: `job:${jid}`,
        stop: res.strategy?.stop,
        target: res.strategy?.target,
        trades: m.trades,
        winRatePct: m.winRatePct,
        profitFactor: m.profitFactor,
        expectancyPts: m.expectancyPts,
        expectancyUsd: m.expectancyUsd,
        netPts: m.netPts,
        maxDdPts: m.maxDdPts,
        returnToDd: m.returnToDd,
        sqn: m.sqn,
        isNetPts: res.quant.split?.inSample?.netPts ?? null,
        oosNetPts: res.quant.split?.outOfSample?.netPts ?? null,
        oosTrades: res.quant.split?.outOfSample?.trades ?? 0,
        overfittingRisk: res.quant.diagnostics?.overfittingRisk || 'unknown',
        flagCount: res.quant.diagnostics?.flags?.length || 0
      });
    }

    for (const spec of args.strategies || []) {
      const detail = spec.kind === 'combo'
        ? await client.runLabDetail({
            comboId: spec.comboId || spec.name || 'All accepted',
            stop: spec.stop,
            target: spec.target,
            horizon: spec.horizon,
            period: spec.period,
            sessionFilter: spec.sessionFilter || 'ALL',
            bePct: spec.bePct,
            reverseOnStop: spec.reverseOnStop
          }, { signal })
        : await client.runCustomTest({
            name: spec.name,
            triggerMode: spec.triggerMode,
            triggerLogic: spec.triggerLogic,
            triggers: spec.triggers,
            include: spec.include,
            exclude: spec.exclude,
            sideFilter: spec.sideFilter,
            horizon: spec.horizon,
            period: spec.period,
            sessionFilter: spec.sessionFilter || 'ALL',
            slTpMode: spec.slTpMode,
            customStop: spec.stop,
            customTarget: spec.target,
            bePct: spec.bePct,
            reverseOnStop: spec.reverseOnStop
          }, { signal });

      const quant = buildQuantEvaluation(detail, {
        extraSlippageTicks: args.extraSlippageTicks,
        commissionPerRoundTurnUsd: args.commissionPerRoundTurnUsd,
        gridSearchCount: spec.slTpMode === 'best' ? 182 : 1,
        usedAutoSlTpOptimization: spec.slTpMode === 'best'
      });
      const m = quant.frictionAdjusted || quant.summary;
      rows.push({
        label: spec.name || detail.combo?.name || spec.comboId || 'Strategy',
        source: spec.kind,
        stop: detail.stop,
        target: detail.target,
        trades: m.trades,
        winRatePct: m.winRatePct,
        profitFactor: m.profitFactor,
        expectancyPts: m.expectancyPts,
        expectancyUsd: m.expectancyUsd,
        netPts: m.netPts,
        maxDdPts: m.maxDdPts,
        returnToDd: m.returnToDd,
        sqn: m.sqn,
        isNetPts: quant.split.inSample.netPts,
        oosNetPts: quant.split.outOfSample.netPts,
        oosTrades: quant.split.outOfSample.trades,
        overfittingRisk: quant.diagnostics.overfittingRisk,
        flagCount: quant.diagnostics.flags.length
      });
    }

    const valid = rows.filter(r => !r.error);
    valid.sort((a, b) => (Number(b[args.rankBy]) || -999999) - (Number(a[args.rankBy]) || -999999));
    const errored = rows.filter(r => r.error);

    return {
      ok: true,
      rankedBy: args.rankBy,
      frictionBasis: {
        extraSlippageTicks: args.extraSlippageTicks,
        commissionPerRoundTurnUsd: args.commissionPerRoundTurnUsd,
        brainBuiltInFeePts: config.brainBuiltInFeePts
      },
      comparedCount: rows.length,
      leader: valid[0]?.label || null,
      comparison: [...valid, ...errored]
    };
  }));

  // 13. brain_get_research_report
  server.registerTool('brain_get_research_report', {
    title: 'Get Research Report Summary',
    description: 'Read compact research overview from Signal Lab, available exported CSV reports, and session summary stats. Supports filtering and pagination.',
    inputSchema: {
      date: dateSchema.optional().describe('Optional session date filter for Signal Lab signals'),
      topCombosLimit: z.number().int().min(1).max(30).default(10),
      signalsPage: z.number().int().min(0).default(0),
      signalsPageSize: z.number().int().min(1).max(40).default(15),
      includeSignalSamples: z.boolean().default(false)
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    const [lab, reports, sessionsRes] = await Promise.all([
      client.getSignalLab({ signal }).catch(() => null),
      client.listReports({ signal }).catch(() => null),
      client.listSessions({ signal }).catch(() => ({ sessions: [] }))
    ]);

    const sessions = sessionsRes?.sessions || [];
    const totalBars = sessions.reduce((acc, s) => acc + (s.bars || 0), 0);
    const totalFills = sessions.reduce((acc, s) => acc + (s.fills || 0), 0);
    const totalWins = sessions.reduce((acc, s) => acc + (s.wins || 0), 0);
    const totalNetPts = round2(sessions.reduce((acc, s) => acc + (Number(s.netPts) || 0), 0));

    const out = {
      ok: true,
      datasetSummary: {
        sessionsCount: sessions.length,
        dateRange: sessions.length ? { from: sessions[0].date, to: sessions[sessions.length - 1].date } : null,
        totalBars,
        nativeBrainFills: totalFills,
        nativeBrainWinRatePct: totalFills > 0 ? round2((totalWins / totalFills) * 100) : 0,
        nativeBrainNetPts: totalNetPts
      },
      exportedReports: reports ? {
        masterExists: Boolean(reports.masterExists),
        masterFile: reports.masterPath ? path.basename(reports.masterPath) : null,
        sessionReportsCount: reports.sessionFiles?.length || 0,
        sessionReports: (reports.sessionFiles || []).slice(-12).map(f => f.name)
      } : null,
      signalLab: lab ? {
        meta: lab.meta || null,
        daysCount: lab.days?.length || 0,
        totalCombinations: lab.combinations?.length || 0,
        totalSignals: lab.signals?.length || 0,
        topCombinations: (lab.combinations || []).slice(0, args.topCombosLimit)
      } : null
    };

    if (args.includeSignalSamples && Array.isArray(lab?.signals)) {
      let sigs = lab.signals;
      if (args.date) sigs = sigs.filter(s => s.date === args.date || String(s.traceId || '').includes(args.date));
      out.signalSamples = paginateArray(sigs, args.signalsPage, args.signalsPageSize);
    }

    return out;
  }));

  // 14. brain_export_report
  server.registerTool('brain_export_report', {
    title: 'Export Signal CSV Reports',
    description: 'Export per-session and master signal CSV reports via /api/reports/export. Requires confirm:true (dry-run preview otherwise).',
    inputSchema: {
      date: z.union([z.literal('ALL'), z.literal('LIVE'), dateSchema]).default('ALL'),
      confirm: z.boolean().default(false).describe('Must be true to write CSV files to disk; false returns a dry-run preview.')
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, wrap(async (args, signal) => {
    if (!args.confirm) {
      const existing = await client.listReports({ signal }).catch(() => null);
      return {
        ok: true,
        dryRun: true,
        confirmationRequired: true,
        message: 'Set confirm: true to write CSV reports to disk via POST /api/reports/export.',
        plannedAction: {
          endpoint: 'POST /api/reports/export',
          target: args.date,
          existingMaster: Boolean(existing?.masterExists),
          existingSessionReports: existing?.sessionFiles?.length || 0
        }
      };
    }

    const res = await client.exportReport({ date: args.date }, { signal });
    return {
      ok: true,
      dryRun: false,
      target: args.date,
      exportedCount: res.exported?.length || 0,
      totalSignals: res.totalSignals ?? null,
      masterFile: res.masterPath ? path.basename(res.masterPath) : 'all-signals-master.csv'
    };
  }));

  // 15. brain_get_databento_status
  server.registerTool('brain_get_databento_status', {
    title: 'Get Databento Integration Status',
    description: 'Check local Databento TBBO/DBN file importer status, Databento-sourced sessions, and cost/security guardrails. Never exposes API keys or performs paid downloads.',
    inputSchema: {},
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async (_args, signal) => {
    const converterPath = path.join(config.repoRoot, 'nq-databento-tbbo.cjs');
    const converterAvailable = fs.existsSync(converterPath);
    const sessionsRes = await client.listSessions({ signal }).catch(() => ({ sessions: [] }));
    const dbSessions = (sessionsRes?.sessions || [])
      .filter(s => String(s.source || '').toLowerCase().includes('databento'))
      .map(s => ({ date: s.date, bars: s.bars, source: s.source }));

    return {
      ok: true,
      localImporterAvailable: converterAvailable,
      backendEndpoint: 'POST /api/import/databento',
      supportedLocalFormats: ['.csv', '.csv.zst', '.csv.gz', '.dbn', '.dbn.zst'],
      supportedSchemas: ['TBBO (rtype=1)', 'Trades (rtype=0)'],
      apiKeyConfigured: Boolean(process.env.DATABENTO_API_KEY && process.env.DATABENTO_API_KEY.trim().length > 0),
      databentoSessionsCount: dbSessions.length,
      databentoSessions: dbSessions,
      paidRemoteDownloads: {
        supported: false,
        reason: 'BRAIN converts local Databento TBBO/DBN files only. Paid remote Databento API downloads are intentionally disabled in brain-mcp to prevent unintended billing.'
      }
    };
  }));

  // 16. brain_get_job_status
  server.registerTool('brain_get_job_status', {
    title: 'Get Async Job Status',
    description: 'Check status or retrieve compact result of an async backtest/discovery/optimization job, or list recent jobs.',
    inputSchema: {
      jobId: z.string().min(4).max(80).optional().describe('Specific jobId; omit to list recent jobs'),
      includeResult: z.boolean().default(true).describe('Include result payload once completed'),
      limit: z.number().int().min(1).max(30).default(10)
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, wrap(async args => {
    if (!args.jobId) {
      return {
        ok: true,
        stats: jobs.stats(),
        jobs: jobs.listJobs(args.limit)
      };
    }
    const job = jobs.getJob(args.jobId, args.includeResult);
    if (!job) {
      throw Object.assign(new Error(`Job "${args.jobId}" not found.`), { code: 'JOB_NOT_FOUND', status: 404 });
    }
    return { ok: true, ...job };
  }));

  // 17. brain_cancel_job
  server.registerTool('brain_cancel_job', {
    title: 'Cancel Async Research Job',
    description: 'Cancel a queued or running asynchronous research job by jobId.',
    inputSchema: {
      jobId: z.string().min(4).max(80)
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, wrap(async args => {
    const res = jobs.cancel(args.jobId);
    if (!res.found) {
      throw Object.assign(new Error(res.message), { code: 'JOB_NOT_FOUND', status: 404 });
    }
    return res;
  }));
}

module.exports = {
  registerBrainTools
};
