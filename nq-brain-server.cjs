'use strict';

/**
 * OrderFlow Brain Studio — Local Backend Server & Live C# Engine Runner
 *
 * Serves the NinjaTrader-style standalone desktop/web application and provides:
 *   GET  /api/health
 *   GET  /api/schema              - Auto-reflected OrderFlowContextBrain properties (147 NT8 params)
 *   GET  /api/sessions            - List all cached & bar-ready sessions
 *   GET  /api/session/:date       - Fast per-session data (frames, zones, profiles, HVN, fills, settings)
 *   POST /api/recalculate         - Live C# engine recalculation with modified indicator settings
 *   GET  /api/presets             - List saved NinjaTrader .csv settings presets
 *   POST /api/presets             - Save current settings as a .csv preset
 *   GET  /api/signallab           - Signal Lab combinations & traceable signals
 *   POST /api/import/databento    - Import Databento TBBO (.csv/.csv.zst/.dbn/.dbn.zst) -> 40R bars + engine
 *   POST /api/import/nt8          - Import NinjaTrader .Last.txt (+ optional Bid/Ask) -> 40R bars + engine
 */

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { execFileSync, execFile, spawn } = require('node:child_process');
const { convertDatabentoToRangeBars, Range40VolumetricBuilder, sessionDateOf } = require('./nq-databento-tbbo.cjs');
const { RithmicTickerClient, SimulatedTickFeed, GATEWAYS } = require('./nq-rithmic-client.cjs');
const {
  runLabMatrix,
  runLabDetail,
  getLabCatalog,
  runCustomComboTest,
  runComboDiscovery,
  inspectChartBar,
  runAutoAddOnOptimizer,
  evaluateChartSignals
} = require('./nq-combination-engine.cjs');
const {
  getSchemaFromCSharp,
  runJsEngineForBarFile,
  runJsEngineForLiveRows
} = require('./nq-js-engine-fallback.cjs');
const { handleResearchRoute, shutdownResearchBridge } = require('./research/routes.cjs');

const ROOT = __dirname;
const APP_DIR = path.join(ROOT, 'app');
const CACHE_DIR = path.join(ROOT, '.brain-cache');
const SETTINGS_DIR = path.join(ROOT, 'brain-replay-settings');
const REPORTS_DIR = path.join(ROOT, 'reports');
const SESSION_REPORTS_DIR = path.join(REPORTS_DIR, 'sessions');
const HOST_EXE = path.join(ROOT, 'BrainStandaloneHost', 'bin', 'Release', 'net8.0-windows', 'BrainStandaloneHost.exe');

const DEFAULT_PORT = parseInt(process.env.PORT || process.env.BRAIN_PORT || '3000', 10);
const NT8_BRIDGE_PORT = parseInt(process.env.NT8_BRIDGE_PORT || '4191', 10);
const HOST = process.env.HOST || '0.0.0.0';

fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(SETTINGS_DIR, { recursive: true });
fs.mkdirSync(SESSION_REPORTS_DIR, { recursive: true });

let schemaCache = null;
let signalLabCache = null;
const sessionMemCache = new Map(); // date -> session object

// ==================== LIVE RITHMIC / SIMULATOR FEED MANAGER ====================
const liveState = {
  status: 'disconnected', // disconnected | connecting | connected | simulating | error
  mode: null,             // rithmic | simulator | nt8-bridge | null
  bridgeListening: false,
  bridgePort: NT8_BRIDGE_PORT,
  nt8Socket: null,
  systemName: 'Rithmic Paper Trading',
  gateway: 'chicago',
  symbol: '',
  exchange: 'CME',
  client: null,
  builder: null,
  sessionDate: null,
  closedBarsCount: 0,
  lastPrice: 0,
  bid: 0,
  ask: 0,
  bidSize: 0,
  askSize: 0,
  tickCount: 0,
  ticksPerSec: 0,
  recentTickTimes: [],
  lastError: null,
  sseClients: new Set(),
  tickBroadcastTimer: null,
  dirtyTick: false,
  recalcRunning: false,
  recalcPending: false,
  engineSyncedCount: 0,
  liveEngineSession: null,
  l2Enabled: true,
  depthBids: new Map(),
  depthAsks: new Map(),
  depthEvents: 0,
  dirtyDepth: false,
  lastDomSnapshot: null,
  prevDomMap: new Map(),
  domChanges: new Map(),
  lastUpTarget: 0,
  lastDownTarget: 0,
  lockedSignals: new Map(),
  userSettings: {},
  cvdSettings: {},
  tapeBurstWindow: [],
  algoWaves: [],
  lastAlgoWaveMs: 0,
  lastSweepTriggerMs: 0,
  algoPressureDir: 0,
  algoWaveCount: 0,
  algoRadarText: 'ALGOS: NEUTRAL',
  activeL2EventDir: 0,
  activeL2EventText: '',
  l2EventExpiryMs: 0,
  prevNearBidVol: 0,
  prevNearAskVol: 0,
  nearBidFlowDelta: 0,
  nearAskFlowDelta: 0,
  lastDeltaWindowMs: 0
};

// ==================== PERSISTENT WARM C# WORKER ====================
const workerState = {
  proc: null,
  rl: null,
  nextId: 1,
  queue: Promise.resolve(),
  pending: new Map()
};

function ensureBrainWorker() {
  if (workerState.proc && !workerState.proc.killed && workerState.proc.exitCode === null) {
    return workerState;
  }
  if (!fs.existsSync(HOST_EXE)) {
    throw new Error('BrainStandaloneHost.exe not found. Run dotnet build first.');
  }
  const proc = spawn(HOST_EXE, ['--worker'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
  rl.on('line', line => {
    const t = line.trim();
    if (!t) return;
    try {
      const resp = JSON.parse(t);
      const p = workerState.pending.get(resp.id);
      if (p) {
        workerState.pending.delete(resp.id);
        if (resp.ok) p.resolve(resp);
        else p.reject(new Error(resp.error || 'C# worker job failed'));
      }
    } catch {}
  });
  proc.stderr.on('data', d => {
    const s = d.toString().trim();
    if (s) console.warn('[C# Worker]', s);
  });
  proc.on('exit', () => {
    liveState.engineSyncedCount = 0;
    for (const p of workerState.pending.values()) p.reject(new Error('C# worker exited'));
    workerState.pending.clear();
    if (workerState.proc === proc) {
      workerState.proc = null;
      workerState.rl = null;
    }
  });
  workerState.proc = proc;
  workerState.rl = rl;
  return workerState;
}

function runBrainWorkerJob(job) {
  const exec = () => new Promise((resolve, reject) => {
    try {
      const w = ensureBrainWorker();
      const id = workerState.nextId++;
      const payload = { id, compact: true, fast: true, renderMode: 'none', ...job };
      workerState.pending.set(id, { resolve, reject });
      w.proc.stdin.write(JSON.stringify(payload) + '\n');
    } catch (e) {
      reject(e);
    }
  });
  // Serialize jobs sequentially on the STA worker
  const next = workerState.queue.then(exec, exec);
  workerState.queue = next.catch(() => {});
  return next;
}

function shutdownWorker() {
  try { workerState.proc?.kill(); } catch {}
}
process.on('exit', shutdownWorker);
process.on('SIGINT', () => { shutdownWorker(); process.exit(0); });
process.on('SIGTERM', () => { shutdownWorker(); process.exit(0); });

// Map epochMs -> footprint array from raw rows so fast C# output does not have to re-emit footprints
function buildRawFootprintIndex(rows) {
  const map = new Map();
  if (!Array.isArray(rows)) return map;
  for (const r of rows) {
    if (r && r[0] != null && Array.isArray(r[8])) map.set(r[0], r[8]);
  }
  return map;
}

function buildQuickLiveSession(sessionDate) {
  const rows = liveState.builder?.sessions.get(sessionDate) || [];
  const frames = rows.map((r, idx) => ({
    barIndex: 100000 + idx,
    localIndex: idx,
    isForming: false,
    traceId: `LIVE:${sessionDate}:${idx}:${r[0]}`,
    bar: [r[0], r[1], r[2], r[3], r[4], r[5], r[6]],
    maxDelta: r[9] ?? Math.max(0, r[6] || 0),
    minDelta: r[10] ?? Math.min(0, r[6] || 0),
    levels: [],
    footprint: r[8] || [],
    cumulativeDelta: r[6],
    speed: liveState.ticksPerSec || 0,
    tapeFast: false
  }));
  return {
    date: sessionDate,
    _source: 'NT8 Live Bars (Initializing C# Engine...)',
    frames,
    zones: {},
    profiles: [],
    mtfProfiles: [],
    mtfVpocs: [],
    stopProfile: [],
    fills: []
  };
}

function sseSend(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    liveState.sseClients.delete(res);
  }
}

function broadcastSse(event, data) {
  for (const res of liveState.sseClients) sseSend(res, event, data);
}

function getLiveStatusPayload() {
  return {
    status: liveState.status,
    mode: liveState.mode,
    bridgeListening: liveState.bridgeListening,
    bridgePort: liveState.bridgePort,
    systemName: liveState.systemName,
    gateway: liveState.gateway,
    symbol: liveState.symbol,
    exchange: liveState.exchange,
    sessionDate: liveState.sessionDate,
    closedBars: liveState.closedBarsCount,
    lastPrice: liveState.lastPrice,
    bid: liveState.bid,
    ask: liveState.ask,
    bidSize: liveState.bidSize,
    askSize: liveState.askSize,
    tickCount: liveState.tickCount,
    ticksPerSec: liveState.ticksPerSec,
    l2Enabled: liveState.l2Enabled,
    depthEvents: liveState.depthEvents,
    bidLevels: liveState.depthBids.size,
    askLevels: liveState.depthAsks.size,
    lastError: liveState.lastError,
    gateways: Object.keys(GATEWAYS)
  };
}

function buildDomSnapshot() {
  if (!liveState.l2Enabled) return null;
  const maxBidFilter = liveState.ask > 0 ? liveState.ask + 1 : Infinity;
  const minAskFilter = liveState.bid > 0 ? liveState.bid - 1 : 0;

  const bids = Array.from(liveState.depthBids.entries())
    .filter(([px, v]) => px > 0 && v > 0 && px <= maxBidFilter)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 600);
  const asks = Array.from(liveState.depthAsks.entries())
    .filter(([px, v]) => px > 0 && v > 0 && px >= minAskFilter)
    .sort((a, b) => a[0] - b[0])
    .slice(0, 600);

  const bestBid = bids.length ? bids[0][0] : (liveState.bid || 0);
  const bestAsk = asks.length ? asks[0][0] : (liveState.ask || 0);
  const midPx = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) * 0.5 : (liveState.lastPrice || bestBid || bestAsk || 0);
  let nearBid = 0;
  for (const [px, v] of bids) {
    if (bestBid > 0 && bestBid - px <= 10.0001) nearBid += v;
  }
  let nearAsk = 0;
  for (const [px, v] of asks) {
    if (bestAsk > 0 && px - bestAsk <= 10.0001) nearAsk += v;
  }

  const now = Date.now();
  const changes = [];
  for (const [px, info] of liveState.domChanges.entries()) {
    if (now - info.t > 8000) {
      liveState.domChanges.delete(px);
      continue;
    }
    if (midPx > 0 && Math.abs(px - midPx) <= 10.0001 && (info.add + info.red) >= 10) {
      changes.push([px, info.add, info.red]);
    }
  }

  const domObj = {
    bids,
    asks,
    nearBid,
    nearAsk,
    bidLevels: bids.length,
    askLevels: asks.length,
    upTarget: liveState.lastUpTarget || 0,
    downTarget: liveState.lastDownTarget || 0,
    changes
  };
  liveState.lastDomSnapshot = domObj;
  return domObj;
}

function recordDomDeltas(refPx) {
  if (!liveState.l2Enabled || !(refPx > 0)) return;
  const now = Date.now();
  const nextMap = new Map();
  for (const [px, v] of liveState.depthBids.entries()) {
    if (Math.abs(px - refPx) <= 12.0 && v > 0) nextMap.set(px, v);
  }
  for (const [px, v] of liveState.depthAsks.entries()) {
    if (Math.abs(px - refPx) <= 12.0 && v > 0) nextMap.set(px, (nextMap.get(px) || 0) + v);
  }
  for (const [px, v] of nextMap.entries()) {
    const prev = liveState.prevDomMap.get(px) || 0;
    const diff = v - prev;
    if (diff !== 0) {
      const cur = liveState.domChanges.get(px);
      const entry = (cur && now - cur.t <= 8000) ? cur : { add: 0, red: 0, t: now };
      if (diff > 0) entry.add += diff;
      else entry.red += Math.abs(diff);
      entry.t = now;
      liveState.domChanges.set(px, entry);
    }
  }
  liveState.prevDomMap = nextMap;
}

function pruneAlgoWaves(nowMs) {
  while (liveState.algoWaves.length > 0 && nowMs - liveState.algoWaves[0].t > 50000) {
    liveState.algoWaves.shift();
  }
  let buyCount = 0, sellCount = 0;
  for (const w of liveState.algoWaves) {
    if (w.dir > 0) buyCount++;
    else if (w.dir < 0) sellCount++;
  }
  if (buyCount >= 2 && buyCount >= sellCount + 2) {
    liveState.algoPressureDir = 1;
    liveState.algoWaveCount = buyCount;
    liveState.algoRadarText = `ALGOS: BUYING (${buyCount >= 4 ? 'STRONG' : 'ACTIVE'}) x${buyCount}`;
  } else if (sellCount >= 2 && sellCount >= buyCount + 2) {
    liveState.algoPressureDir = -1;
    liveState.algoWaveCount = sellCount;
    liveState.algoRadarText = `ALGOS: SELLING (${sellCount >= 4 ? 'STRONG' : 'ACTIVE'}) x${sellCount}`;
  } else {
    liveState.algoPressureDir = 0;
    liveState.algoWaveCount = 0;
    liveState.algoRadarText = 'ALGOS: NEUTRAL';
  }
}

function computeLiveL2Hud(dom, refPrice, prevHud) {
  const now = Date.now();
  pruneAlgoWaves(now);
  if (liveState.activeL2EventDir !== 0 && now > liveState.l2EventExpiryMs) {
    liveState.activeL2EventDir = 0;
    liveState.activeL2EventText = '';
  }

  const base = prevHud ? { ...prevHud } : {};
  base.algoText = liveState.algoRadarText;
  if (liveState.activeL2EventText) base.l2Event = liveState.activeL2EventText;

  if (!liveState.l2Enabled || !dom || (!dom.bids?.length && !dom.asks?.length)) {
    base.hasL2 = false;
    return base;
  }

  let px = Number(refPrice) || Number(liveState.lastPrice) || 0;
  if (!(px > 0) && dom.bids.length && dom.asks.length) {
    px = (dom.bids[0][0] + dom.asks[0][0]) * 0.5;
  }
  if (!(px > 0)) {
    base.hasL2 = false;
    return base;
  }

  const tickSize = 0.25;
  const us = liveState.userSettings || {};
  const maxL2ScanTicks = Math.max(40, Number(us.MaxL2ScanTicks) || 1000);
  const wallFloor = Math.max(1, Number(us.AdaptiveWallFloor) || 10);
  const wallMult = Math.max(1.0, Number(us.AdaptiveWallMultiplier) || 2.4);
  const minScalpPts = Math.max(1, Number(us.MinScalpTargetPts) || 12.0);
  const maxScalpPts = Math.max(minScalpPts + 1, Number(us.MaxScalpTargetPts) || 45.0);
  const maxDist = maxL2ScanTicks * tickSize;

  let totalBidVol = 0, totalAskVol = 0, nearBidRaw = 0, nearAskRaw = 0;
  let validBidLvls = 0, validAskLvls = 0;
  let nearBidW = 0, nearAskW = 0, midBidW = 0, midAskW = 0, deepBidW = 0, deepAskW = 0;

  for (const [bPx, v] of dom.bids) {
    const dist = px - bPx;
    if (dist < -tickSize * 2 || dist > maxDist) continue;
    const dt = Math.max(1, Math.round(Math.abs(dist) / tickSize));
    totalBidVol += v;
    validBidLvls++;
    if (dt <= 40) { nearBidRaw += v; nearBidW += v / (1 + dt * 0.08); }
    else if (dt <= 250) { midBidW += v / (1 + dt * 0.015); }
    else { deepBidW += v / (1 + dt * 0.005); }
  }

  for (const [aPx, v] of dom.asks) {
    const dist = aPx - px;
    if (dist < -tickSize * 2 || dist > maxDist) continue;
    const dt = Math.max(1, Math.round(Math.abs(dist) / tickSize));
    totalAskVol += v;
    validAskLvls++;
    if (dt <= 40) { nearAskRaw += v; nearAskW += v / (1 + dt * 0.08); }
    else if (dt <= 250) { midAskW += v / (1 + dt * 0.015); }
    else { deepAskW += v / (1 + dt * 0.005); }
  }

  if (validBidLvls === 0 || validAskLvls === 0) {
    base.hasL2 = false;
    return base;
  }

  if (!liveState.lastDeltaWindowMs || now - liveState.lastDeltaWindowMs >= 1200) {
    if (liveState.prevNearBidVol > 0) liveState.nearBidFlowDelta = nearBidRaw - liveState.prevNearBidVol;
    if (liveState.prevNearAskVol > 0) liveState.nearAskFlowDelta = nearAskRaw - liveState.prevNearAskVol;
    liveState.prevNearBidVol = nearBidRaw;
    liveState.prevNearAskVol = nearAskRaw;
    liveState.lastDeltaWindowMs = now;
  }

  const nearImb = (nearBidW + nearAskW) > 0 ? nearBidW / (nearBidW + nearAskW) : 0.5;
  const midImb = (midBidW + midAskW) > 0 ? midBidW / (midBidW + midAskW) : 0.5;
  const deepImb = (deepBidW + deepAskW) > 0 ? deepBidW / (deepBidW + deepAskW) : 0.5;
  const baseBull = nearImb * 0.52 + midImb * 0.33 + deepImb * 0.15;

  let flowShift = 0;
  if (liveState.nearBidFlowDelta > 15 && liveState.nearAskFlowDelta <= 0) flowShift = 0.07;
  else if (liveState.nearAskFlowDelta > 15 && liveState.nearBidFlowDelta <= 0) flowShift = -0.07;
  else if (liveState.nearBidFlowDelta < -20 && liveState.nearAskFlowDelta >= 0) flowShift = -0.05;
  else if (liveState.nearAskFlowDelta < -20 && liveState.nearBidFlowDelta >= 0) flowShift = 0.05;

  const evShift = now <= liveState.l2EventExpiryMs
    ? (liveState.activeL2EventDir > 0 ? 0.09 : liveState.activeL2EventDir < 0 ? -0.09 : 0)
    : 0;

  const bullProb = +Math.max(15.0, Math.min(85.0, (baseBull + flowShift + evShift) * 100.0)).toFixed(1);

  const bidWallMin = Math.max(wallFloor, (totalBidVol / validBidLvls) * wallMult);
  const askWallMin = Math.max(wallFloor, (totalAskVol / validAskLvls) * wallMult);

  let scalpAskTgt = null;
  for (const row of dom.asks) {
    const aPx = row[0], v = row[1];
    if (v < askWallMin) continue;
    const d = aPx - px;
    if (d >= minScalpPts && d <= maxScalpPts && (!scalpAskTgt || v > scalpAskTgt[1])) {
      scalpAskTgt = row;
    }
  }

  let scalpBidTgt = null;
  for (const row of dom.bids) {
    const bPx = row[0], v = row[1];
    if (v < bidWallMin) continue;
    const d = px - bPx;
    if (d >= minScalpPts && d <= maxScalpPts && (!scalpBidTgt || v > scalpBidTgt[1])) {
      scalpBidTgt = row;
    }
  }

  const resolvedUp = scalpAskTgt ? scalpAskTgt[0] : (base.upTarget || 0);
  const resolvedDown = scalpBidTgt ? scalpBidTgt[0] : (base.downTarget || 0);
  liveState.lastUpTarget = resolvedUp;
  liveState.lastDownTarget = resolvedDown;

  return {
    ...base,
    hasL2: true,
    bidLvls: dom.bidLevels,
    askLvls: dom.askLevels,
    nearBid: nearBidRaw,
    nearAsk: nearAskRaw,
    bullProb,
    bearProb: +(100.0 - bullProb).toFixed(1),
    algoText: liveState.algoRadarText,
    l2Event: now <= liveState.l2EventExpiryMs ? liveState.activeL2EventText : (base.l2Event || ''),
    upTarget: resolvedUp,
    upLabel: scalpAskTgt ? `L2 (${scalpAskTgt[1]})` : (base.upLabel || 'OPEN SKY'),
    downTarget: resolvedDown,
    downLabel: scalpBidTgt ? `L2 (${scalpBidTgt[1]})` : (base.downLabel || 'OPEN DROP')
  };
}

function stripOldFootprintsForSse(session, keepLast = 60) {
  if (!session?.frames || session.frames.length <= keepLast + 20) return session;
  const cut = session.frames.length - keepLast;
  return {
    ...session,
    frames: session.frames.map((f, idx) => (idx < cut && f.footprint) ? { ...f, footprint: undefined } : f)
  };
}

function buildFormingFrameSnapshot() {
  const b = liveState.builder?.bar;
  if (!b) return null;
  const ts = 0.25;
  const fp = Array.from(b.levels.entries())
    .sort((a, c) => a[0] - c[0])
    .map(([tick, arr]) => [tick - b.low, arr[0], arr[1], arr[2]]);
  const closedRows = liveState.builder?.sessions.get(liveState.sessionDate) || [];
  const prevFrame = liveState.liveEngineSession?.frames?.at(-1) || null;
  const barOffset = liveState.liveEngineSession?.frames?.[0]?.barIndex ?? 100000;
  const localIndex = closedRows.length;
  const dom = buildDomSnapshot();
  const baseHud = computeLiveL2Hud(dom, b.close * ts, prevFrame?.hud);
  return {
    barIndex: barOffset + localIndex,
    localIndex,
    isForming: true,
    traceId: `LIVE:${liveState.sessionDate}:${localIndex}:${b.timeMs}`,
    bar: [
      b.timeMs,
      +(b.open * ts).toFixed(2),
      +(b.high * ts).toFixed(2),
      +(b.low * ts).toFixed(2),
      +(b.close * ts).toFixed(2),
      b.volume,
      b.delta
    ],
    maxDelta: b.maxDelta ?? Math.max(0, b.delta || 0),
    minDelta: b.minDelta ?? Math.min(0, b.delta || 0),
    levels: prevFrame?.levels || [],
    profileShape: prevFrame?.profileShape || null,
    regime: prevFrame?.regime || null,
    regimeLabel: prevFrame?.regimeLabel || null,
    allowedDir: prevFrame?.allowedDir ?? 0,
    structure: prevFrame?.structure || null,
    sessionPhase: prevFrame?.sessionPhase || null,
    hud: Object.keys(baseHud).length ? baseHud : null,
    footprint: fp,
    cumulativeDelta: (prevFrame?.cumulativeDelta || 0) + b.delta,
    speed: liveState.ticksPerSec,
    tapeFast: liveState.ticksPerSec >= 35
  };
}

function onLiveBbo(bbo) {
  if (bbo.bid > 0) liveState.bid = bbo.bid;
  if (bbo.ask > 0) liveState.ask = bbo.ask;
  if (bbo.bidSize >= 0) liveState.bidSize = bbo.bidSize;
  if (bbo.askSize >= 0) liveState.askSize = bbo.askSize;
  liveState.dirtyTick = true;
}

function onLiveTrade(trade) {
  if (!liveState.builder) return;
  const prevClosedLen = (liveState.builder.sessions.get(liveState.sessionDate) || []).length;
  liveState.lastPrice = trade.price;
  liveState.tickCount++;
  const now = Date.now();
  liveState.recentTickTimes.push(now);
  while (liveState.recentTickTimes.length && now - liveState.recentTickTimes[0] > 1000) {
    liveState.recentTickTimes.shift();
  }
  liveState.ticksPerSec = liveState.recentTickTimes.length;

  // Detect real-time 450ms tape burst sweeps and institutional algo waves (matching OrderFlowContextBrain.cs)
  let tSide = 0;
  if (liveState.ask > 0 && liveState.bid > 0 && liveState.ask >= liveState.bid) {
    if (trade.price >= liveState.ask - 1e-9) tSide = 1;
    else if (trade.price <= liveState.bid + 1e-9) tSide = -1;
  }
  if (tSide === 0) {
    if (trade.side === 'B' || trade.side === 'b') tSide = 1;
    else if (trade.side === 'A' || trade.side === 'a') tSide = -1;
  }
  if (tSide !== 0 && trade.size > 0) {
    liveState.tapeBurstWindow.push({ t: now, px: trade.price, v: trade.size, s: tSide });
    while (liveState.tapeBurstWindow.length > 0 && now - liveState.tapeBurstWindow[0].t > 450) {
      liveState.tapeBurstWindow.shift();
    }
    if (liveState.tapeBurstWindow.length >= 4) {
      let buyVol = 0, sellVol = 0, minB = Infinity, maxB = -Infinity, minS = Infinity, maxS = -Infinity;
      for (const it of liveState.tapeBurstWindow) {
        if (it.s > 0) { buyVol += it.v; if (it.px < minB) minB = it.px; if (it.px > maxB) maxB = it.px; }
        else { sellVol += it.v; if (it.px < minS) minS = it.px; if (it.px > maxS) maxS = it.px; }
      }
      const buyTicks = maxB > minB ? Math.round((maxB - minB) / 0.25) : 0;
      const sellTicks = maxS > minS ? Math.round((maxS - minS) / 0.25) : 0;
      if (now - liveState.lastAlgoWaveMs >= 2500) {
        if (buyTicks >= 3 && buyVol >= 18 && buyVol > sellVol * 2.0) {
          liveState.lastAlgoWaveMs = now;
          liveState.algoWaves.push({ t: now, dir: 1 });
        } else if (sellTicks >= 3 && sellVol >= 18 && sellVol > buyVol * 2.0) {
          liveState.lastAlgoWaveMs = now;
          liveState.algoWaves.push({ t: now, dir: -1 });
        }
      }
      if (now - liveState.lastSweepTriggerMs >= 4000) {
        if (buyTicks >= 4 && buyVol >= 25 && buyVol > sellVol * 2.5) {
          liveState.lastSweepTriggerMs = now;
          liveState.activeL2EventDir = 1;
          liveState.activeL2EventText = `AGG BUY SWEEP • Cleared ${buyTicks}t (${buyVol} cts) @ ${trade.price.toFixed(2)}`;
          liveState.l2EventExpiryMs = now + 8000;
        } else if (sellTicks >= 4 && sellVol >= 25 && sellVol > buyVol * 2.5) {
          liveState.lastSweepTriggerMs = now;
          liveState.activeL2EventDir = -1;
          liveState.activeL2EventText = `AGG SELL SWEEP • Cleared ${sellTicks}t (${sellVol} cts) @ ${trade.price.toFixed(2)}`;
          liveState.l2EventExpiryMs = now + 8000;
        }
      }
    }
    pruneAlgoWaves(now);
  }

  liveState.builder.addTrade(
    trade.epochMs || now,
    trade.price,
    trade.size,
    trade.side || '',
    liveState.bid,
    liveState.ask
  );

  const prevSd = liveState.sessionDate;
  const sd = liveState.builder.currentSession || sessionDateOf(trade.epochMs || now);
  liveState.sessionDate = sd;
  if (prevSd && sd !== prevSd) {
    try { persistLiveSessionsToDisk(); } catch {}
  }
  const closedRows = liveState.builder.sessions.get(sd) || [];
  liveState.closedBarsCount = closedRows.length;
  liveState.dirtyTick = true;

  // If a 40-Range bar just closed, broadcast closedFrames + new formingFrame immediately
  // and run C# OrderFlowContextBrain asynchronously
  if (closedRows.length > prevClosedLen) {
    const barOffset = liveState.liveEngineSession?.frames?.[0]?.barIndex ?? 100000;
    const closedFrames = [];
    for (let idx = prevClosedLen; idx < closedRows.length; idx++) {
      const r = closedRows[idx];
      closedFrames.push({
        barIndex: barOffset + idx,
        localIndex: idx,
        isForming: false,
        traceId: `LIVE:${sd}:${idx}:${r[0]}`,
        bar: [r[0], r[1], r[2], r[3], r[4], r[5], r[6]],
        maxDelta: r[9] ?? Math.max(0, r[6] || 0),
        minDelta: r[10] ?? Math.min(0, r[6] || 0),
        levels: [],
        footprint: r[8] || [],
        cumulativeDelta: r[6],
        speed: liveState.ticksPerSec,
        tapeFast: liveState.ticksPerSec >= 35
      });
    }
    broadcastSse('barClose', {
      sessionDate: sd,
      closedBars: closedRows.length,
      lastClosedBar: closedRows[closedRows.length - 1],
      closedFrames,
      formingFrame: buildFormingFrameSnapshot()
    });
    scheduleLiveEngineUpdate(sd);
  }
}

function scheduleLiveEngineUpdate(sessionDate) {
  if (liveState.recalcRunning) {
    liveState.recalcPending = true;
    return;
  }
  liveState.recalcRunning = true;
  runLiveEngineUpdateAsync(sessionDate)
    .catch(err => console.error('[LiveEngineUpdate Error]', err.message))
    .finally(() => {
      liveState.recalcRunning = false;
      if (liveState.recalcPending) {
        liveState.recalcPending = false;
        if (liveState.sessionDate) scheduleLiveEngineUpdate(liveState.sessionDate);
      }
    });
}

async function runLiveEngineUpdateAsync(sessionDate) {
  const liveRows = liveState.builder?.sessions.get(sessionDate) || [];
  if (!liveRows.length) return null;

  if (!fs.existsSync(HOST_EXE)) {
    const barFiles = listAvailableBarFiles();
    const sortedDates = Array.from(barFiles.keys()).sort();
    const baseSettingsPath = findSettingsForDate(sortedDates[sortedDates.length - 1] || sessionDate);
    const mergedSettings = {
      ...parseSettingsCsv(baseSettingsPath),
      ...liveState.userSettings
    };
    const sourceLabel = liveState.mode === 'rithmic'
      ? `Rithmic Live (${liveState.symbol}) [JS Engine]`
      : liveState.mode === 'nt8-bridge'
        ? `NT8 Live (${liveState.symbol}) [JS Engine]`
        : `Live Simulator (${liveState.symbol}) [JS Engine]`;
    const session = runJsEngineForLiveRows(sessionDate, liveRows, mergedSettings, SETTINGS_DIR, { sourceLabel });
    session.fills = simulateBarFills(session.frames);
    liveState.engineSyncedCount = liveRows.length;
    const dom = buildDomSnapshot();
    const lastFrame = session.frames.at(-1);
    if (lastFrame) {
      lastFrame.hud = computeLiveL2Hud(dom, lastFrame.bar?.[4] || liveState.lastPrice || 0, lastFrame.hud);
      if (dom) {
        dom.upTarget = liveState.lastUpTarget || 0;
        dom.downTarget = liveState.lastDownTarget || 0;
      }
    }
    liveState.liveEngineSession = session;
    broadcastSse('engineUpdate', {
      sessionDate,
      closedBars: liveState.engineSyncedCount,
      formingFrame: buildFormingFrameSnapshot(),
      dom,
      session: stripOldFootprintsForSse(session, 60)
    });
    return session;
  }

  const t0 = Date.now();

  // FAST INCREMENTAL PATH: only evaluate newly closed bars in stateful memory (< 20ms)
  if (liveState.engineSyncedCount > 0 && liveState.liveEngineSession && liveRows.length > liveState.engineSyncedCount) {
    const deltaStart = liveState.engineSyncedCount;
    const deltaRows = liveRows.slice(deltaStart);
    try {
      const wRes = await runBrainWorkerJob({
        cmd: 'liveBars',
        sessionDate,
        newBars: deltaRows
      });
      const fpIndex = buildRawFootprintIndex(deltaRows);
      const markersByBar = new Map();
      for (const m of wRes.delta?.newMarkers || []) {
        if (!markersByBar.has(m.bar)) markersByBar.set(m.bar, []);
        markersByBar.get(m.bar).push(m);
      }

      const cvdMap = new Map();
      for (const row of wRes.delta?.cvdCandles || []) cvdMap.set(row[0], [row[1], row[2], row[3], row[4]]);
      const sess = liveState.liveEngineSession;
      const newFrames = [];
      const baseIdx = sess.frames.length;
      const barsArr = wRes.delta?.bars || [];
      for (let k = 0; k < barsArr.length; k++) {
        const b = barsArr[k];
        const idx = baseIdx + k;
        if (Array.isArray(b.stopProfile)) {
          for (const [tick, buy, sell] of b.stopProfile) {
            sess.stopProfile.push([idx, tick, buy, sell]);
          }
        }
        const frame = buildFrameFromHostBar(sessionDate, b, idx, markersByBar, fpIndex, cvdMap);
        sess.frames.push(frame);
        newFrames.push(frame);
      }
      if (wRes.delta?.zones) sess.zones = wRes.delta.zones;
      if (wRes.delta?.hvn !== undefined) sess.hvn = wRes.delta.hvn;
      if (wRes.delta?.profiles) sess.profiles = wRes.delta.profiles;
      if (wRes.delta?.mtfProfiles) sess.mtfProfiles = wRes.delta.mtfProfiles;
      if (wRes.delta?.mtfVpocs) sess.mtfVpocs = wRes.delta.mtfVpocs;
      if (wRes.delta?.cvdDraws) sess.cvdDraws = wRes.delta.cvdDraws;
      sess.fills = simulateBarFills(sess.frames);
      if (sess.coverage) sess.coverage.closedBars = sess.frames.length;
      sess.elapsedMs = Date.now() - t0;
      const nowMs = Date.now();
      if (!liveState._lastAutoSaveMs || nowMs - liveState._lastAutoSaveMs >= 60000) {
        liveState._lastAutoSaveMs = nowMs;
        try { persistLiveSessionsToDisk(); saveSessionSignalReport(sess); } catch {}
      }

      liveState.engineSyncedCount = liveRows.length;
      const dom = buildDomSnapshot();
      const lastFrame = sess.frames.at(-1);
      if (lastFrame) {
        lastFrame.hud = computeLiveL2Hud(dom, lastFrame.bar?.[4] || liveState.lastPrice || 0, lastFrame.hud);
        if (dom) {
          dom.upTarget = liveState.lastUpTarget || 0;
          dom.downTarget = liveState.lastDownTarget || 0;
        }
      }

      broadcastSse('barEngineDelta', {
        sessionDate,
        elapsedMs: sess.elapsedMs,
        newFrames,
        zones: sess.zones,
        hvn: sess.hvn,
        profiles: sess.profiles,
        mtfProfiles: sess.mtfProfiles || [],
        mtfVpocs: sess.mtfVpocs || [],
        cvdDraws: sess.cvdDraws || [],
        fills: sess.fills,
        stopProfileDelta: newFrames.flatMap((fr, k) => {
          const b = barsArr[k];
          return Array.isArray(b?.stopProfile) ? b.stopProfile.map(([tick, buy, sell]) => [baseIdx + k, tick, buy, sell]) : [];
        }),
        formingFrame: buildFormingFrameSnapshot(),
        dom
      });
      return sess;
    } catch (err) {
      if (!String(err.message).includes('NO_LIVE_SESSION')) throw err;
      liveState.engineSyncedCount = 0;
    }
  }

  // FULL INIT PATH: run once on connect or setting change, then transition into stateful realtime
  const allLiveDates = Array.from(liveState.builder.sessions.keys()).filter(d => d <= sessionDate).sort();
  const prevLiveDate = allLiveDates.length > 1 ? allLiveDates[allLiveDates.length - 2] : null;
  const prevRows = prevLiveDate ? (liveState.builder.sessions.get(prevLiveDate) || []) : [];
  const initRows = liveRows.slice();
  const initCount = initRows.length;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rt-'));
  const liveBarsPath = path.join(tmpDir, `NQ-${sessionDate.replaceAll('-', '')}-local-bars.json`);
  const outPath = path.join(tmpDir, 'out.json');
  const auditDir = path.join(tmpDir, 'audit');

  const barFiles = listAvailableBarFiles();
  const sortedDates = Array.from(barFiles.keys()).sort();
  const baseSettingsPath = findSettingsForDate(sortedDates[sortedDates.length - 1] || sessionDate);
  const mergedSettings = {
    ...parseSettingsCsv(baseSettingsPath),
    ...liveState.userSettings
  };

  const workerBars = [];
  if (prevRows.length > 0 && prevLiveDate !== sessionDate) {
    const prevBarsPath = path.join(tmpDir, `NQ-${prevLiveDate.replaceAll('-', '')}-local-bars.json`);
    fs.writeFileSync(prevBarsPath, JSON.stringify({
      date: prevLiveDate,
      source: liveState.mode || 'live',
      rangeTicks: 40,
      columns: ['epochMs', 'open', 'high', 'low', 'close', 'volume', 'delta', 'trades', 'footprint', 'maxDelta', 'minDelta'],
      rows: prevRows
    }));
    workerBars.push(prevBarsPath);
  }

  fs.writeFileSync(liveBarsPath, JSON.stringify({
    date: sessionDate,
    source: liveState.mode === 'rithmic' ? 'rithmic-live' : 'live-sim',
    rangeTicks: 40,
    columns: ['epochMs', 'open', 'high', 'low', 'close', 'volume', 'delta', 'trades', 'footprint', 'maxDelta', 'minDelta'],
    rows: initRows
  }));
  workerBars.push(liveBarsPath);

  try {
    await runBrainWorkerJob({
      cmd: 'liveInit',
      barFiles: workerBars,
      realtimeFrom: sessionDate,
      settings: stringifySettingsMap(mergedSettings),
      cvdSettings: stringifySettingsMap(liveState.cvdSettings),
      auditDir,
      outPath,
      fast: true,
      compact: true
    });
    const engine = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    const fpIndex = buildRawFootprintIndex(initRows);
    const session = buildSessionFromHostOutput(
      sessionDate,
      engine,
      mergedSettings,
      liveState.mode === 'rithmic' ? `Rithmic Live (${liveState.symbol})` :
        liveState.mode === 'nt8-bridge' ? `NT8 Live (${liveState.symbol})` :
        `Live Simulator (${liveState.symbol})`,
      fpIndex
    );
    liveState.engineSyncedCount = initCount;

    // Anti-gap catchup: if more bars closed while liveInit ran, process them incrementally right now!
    const latestRows = liveState.builder?.sessions.get(sessionDate) || [];
    if (latestRows.length > initCount) {
      const catchupRows = latestRows.slice(initCount);
      const wCatch = await runBrainWorkerJob({
        cmd: 'liveBars',
        sessionDate,
        newBars: catchupRows
      });
      const cFpIndex = buildRawFootprintIndex(catchupRows);
      const cMarkersByBar = new Map();
      for (const m of wCatch.delta?.newMarkers || []) {
        if (!cMarkersByBar.has(m.bar)) cMarkersByBar.set(m.bar, []);
        cMarkersByBar.get(m.bar).push(m);
      }
      const cCvdMap = new Map();
      for (const row of wCatch.delta?.cvdCandles || []) cCvdMap.set(row[0], [row[1], row[2], row[3], row[4]]);
      const cBars = wCatch.delta?.bars || [];
      for (let k = 0; k < cBars.length; k++) {
        const b = cBars[k];
        const idx = session.frames.length;
        if (Array.isArray(b.stopProfile)) {
          for (const [tick, buy, sell] of b.stopProfile) session.stopProfile.push([idx, tick, buy, sell]);
        }
        session.frames.push(buildFrameFromHostBar(sessionDate, b, idx, cMarkersByBar, cFpIndex, cCvdMap));
      }
      if (wCatch.delta?.zones) session.zones = wCatch.delta.zones;
      if (wCatch.delta?.hvn !== undefined) session.hvn = wCatch.delta.hvn;
      if (wCatch.delta?.profiles) session.profiles = wCatch.delta.profiles;
      if (wCatch.delta?.mtfProfiles) session.mtfProfiles = wCatch.delta.mtfProfiles;
      if (wCatch.delta?.mtfVpocs) session.mtfVpocs = wCatch.delta.mtfVpocs;
      if (wCatch.delta?.cvdDraws) session.cvdDraws = wCatch.delta.cvdDraws;
      session.fills = simulateBarFills(session.frames);
      if (session.coverage) session.coverage.closedBars = session.frames.length;
      liveState.engineSyncedCount = latestRows.length;
    }

    session.elapsedMs = Date.now() - t0;
    const dom = buildDomSnapshot();
    const lastFrame = session.frames.at(-1);
    if (lastFrame) {
      lastFrame.hud = computeLiveL2Hud(dom, lastFrame.bar?.[4] || liveState.lastPrice || 0, lastFrame.hud);
      if (dom) {
        dom.upTarget = liveState.lastUpTarget || 0;
        dom.downTarget = liveState.lastDownTarget || 0;
      }
    }

    liveState.liveEngineSession = session;
    try { persistLiveSessionsToDisk(); saveSessionSignalReport(session); } catch {}
    broadcastSse('engineUpdate', {
      sessionDate,
      closedBars: liveState.engineSyncedCount,
      formingFrame: buildFormingFrameSnapshot(),
      dom,
      session: stripOldFootprintsForSse(session, 60)
    });
    return session;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function stopLiveFeed() {
  if (liveState.tickBroadcastTimer) {
    clearInterval(liveState.tickBroadcastTimer);
    liveState.tickBroadcastTimer = null;
  }
  if (liveState.client) {
    try {
      if (typeof liveState.client.disconnect === 'function') liveState.client.disconnect();
      if (typeof liveState.client.stop === 'function') liveState.client.stop();
    } catch {}
    liveState.client = null;
  }
  if (liveState.nt8Socket) {
    try { liveState.nt8Socket.destroy(); } catch {}
    liveState.nt8Socket = null;
  }
  liveState.status = 'disconnected';
  liveState.mode = null;
  liveState.dirtyTick = false;
  liveState.dirtyDepth = false;
  liveState.depthBids.clear();
  liveState.depthAsks.clear();
  liveState.depthEvents = 0;
  liveState.lastDomSnapshot = null;
  liveState.prevDomMap.clear();
  liveState.domChanges.clear();
  liveState.lastUpTarget = 0;
  liveState.lastDownTarget = 0;
  liveState.engineSyncedCount = 0;
  liveState.tapeBurstWindow = [];
  liveState.algoWaves = [];
  liveState.lastAlgoWaveMs = 0;
  liveState.lastSweepTriggerMs = 0;
  liveState.algoPressureDir = 0;
  liveState.algoWaveCount = 0;
  liveState.algoRadarText = 'ALGOS: NEUTRAL';
  liveState.activeL2EventDir = 0;
  liveState.activeL2EventText = '';
  liveState.l2EventExpiryMs = 0;
  liveState.prevNearBidVol = 0;
  liveState.prevNearAskVol = 0;
  liveState.nearBidFlowDelta = 0;
  liveState.nearAskFlowDelta = 0;
  liveState.lastDeltaWindowMs = 0;
  liveState.lockedSignals.clear();
  broadcastSse('status', getLiveStatusPayload());
}

function startTickBroadcaster() {
  if (liveState.tickBroadcastTimer) clearInterval(liveState.tickBroadcastTimer);
  let lastDomBroadcastMs = 0;
  liveState.tickBroadcastTimer = setInterval(() => {
    const now = Date.now();
    const domReady = liveState.l2Enabled && liveState.dirtyDepth && (now - lastDomBroadcastMs >= 140);
    if ((!liveState.dirtyTick && !domReady) || liveState.sseClients.size === 0) return;
    liveState.dirtyTick = false;
    let domSnap = null;
    if (domReady) {
      liveState.dirtyDepth = false;
      lastDomBroadcastMs = now;
      domSnap = buildDomSnapshot();
    }
    const formingFrame = buildFormingFrameSnapshot();
    const liveHud = formingFrame
      ? formingFrame.hud
      : computeLiveL2Hud(domSnap || liveState.lastDomSnapshot, liveState.lastPrice || liveState.bid || 0, liveState.liveEngineSession?.frames?.at(-1)?.hud);
    broadcastSse('tick', {
      ...getLiveStatusPayload(),
      formingFrame,
      liveHud,
      dom: domSnap || undefined
    });
  }, 85); // ~12fps smooth UI update
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, data, req = null) {
  const body = JSON.stringify(data);
  const acceptEnc = req?.headers?.['accept-encoding'] || '';
  if (body.length > 16384 && /\bgzip\b/i.test(acceptEnc)) {
    const gz = zlib.gzipSync(body, { level: 1 });
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip',
      'Cache-Control': 'no-store'
    });
    res.end(gz);
    return;
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBodyJson(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', c => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('Invalid JSON body: ' + e.message));
      }
    });
    req.on('error', reject);
  });
}

function parseSettingsCsv(filePath) {
  const out = {};
  if (!filePath || !fs.existsSync(filePath)) return out;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^setting,/i.test(line)) continue;
    const idx = line.indexOf(',');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).replace(/^"|"$/g, '').trim();
    let val = line.slice(idx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1).replace(/""/g, '"');
    if (key) out[key] = val;
  }
  return out;
}

function writeSettingsCsv(filePath, map) {
  const lines = ['Setting,Value'];
  for (const [k, v] of Object.entries(map)) {
    if (v === undefined || v === null) continue;
    const sv = String(v);
    const esc = /[",\n]/.test(sv) ? '"' + sv.replace(/"/g, '""') + '"' : sv;
    lines.push(`${k},${esc}`);
  }
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

function stringifySettingsMap(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = String(v);
  }
  return out;
}

function findSettingsForDate(date) {
  const exactIso = path.join(SETTINGS_DIR, `${date}_settings.csv`);
  if (fs.existsSync(exactIso)) return exactIso;
  const compact = date.replaceAll('-', '');
  const exactLegacy = path.join(SETTINGS_DIR, `NQ_${compact}_settings.csv`);
  if (fs.existsSync(exactLegacy)) return exactLegacy;
  if (fs.existsSync(SETTINGS_DIR)) {
    const files = fs.readdirSync(SETTINGS_DIR).filter(f => f.endsWith('_settings.csv')).sort();
    if (files.length) return path.join(SETTINGS_DIR, files[files.length - 1]);
  }
  return null;
}

function getSchema() {
  if (schemaCache) return schemaCache;
  if (!fs.existsSync(HOST_EXE)) {
    const latestSettingsPath = findSettingsForDate('9999-99-99');
    schemaCache = getSchemaFromCSharp(ROOT, parseSettingsCsv(latestSettingsPath));
  } else {
    const stdout = execFileSync(HOST_EXE, ['--dump-schema'], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024
    });
    schemaCache = JSON.parse(stdout);
  }
  if (Array.isArray(schemaCache.cvdProperties)) {
    const existing = new Set(schemaCache.cvdProperties.map(p => p.name));
    const extraCvdProps = [
      { name: 'ShowAutoPatterns', displayName: 'Auto CVD Pattern Recognition', category: 'Auto Patterns', order: 1, type: 'bool', defaultValue: 'True' },
      { name: 'PatternWickRatio', displayName: 'Pattern Wick / Body Ratio', category: 'Auto Patterns', order: 2, type: 'double', defaultValue: '2.0', min: 1.0, max: 6.0, step: 0.2 },
      { name: 'PatternMinDelta', displayName: 'Pattern Min CVD Range', category: 'Auto Patterns', order: 3, type: 'int', defaultValue: '15', min: 5, max: 200, step: 5 }
    ];
    for (const ep of extraCvdProps) {
      if (!existing.has(ep.name)) schemaCache.cvdProperties.push(ep);
    }
    schemaCache.cvdCount = schemaCache.cvdProperties.length;
  }
  return schemaCache;
}

/**
 * Splits the 153 MB nq-local-replay-view-data.js into per-session JSON files inside .brain-cache/
 * only when needed (i.e. cache is missing or older than the JS bundle).
 */
function ensureBaseCacheExtracted() {
  const bundlePath = path.join(ROOT, 'nq-local-replay-view-data.js');
  if (!fs.existsSync(bundlePath)) return;

  const markerPath = path.join(CACHE_DIR, '_bundle_mtime.txt');
  const bundleMtime = String(fs.statSync(bundlePath).mtimeMs);
  if (fs.existsSync(markerPath) && fs.readFileSync(markerPath, 'utf8').trim() === bundleMtime) {
    return;
  }

  console.log('[BrainStudio] Extracting per-session cache from nq-local-replay-view-data.js...');
  const t0 = Date.now();
  const code = fs.readFileSync(bundlePath, 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox);
  const days = sandbox.window.brainReplayDays || {};
  for (const [date, session] of Object.entries(days)) {
    const outPath = path.join(CACHE_DIR, `${date}.json`);
    fs.writeFileSync(outPath, JSON.stringify(session));
  }
  fs.writeFileSync(markerPath, bundleMtime, 'utf8');
  console.log(`[BrainStudio] Cached ${Object.keys(days).length} sessions in ${((Date.now() - t0) / 1000).toFixed(2)}s`);
}

function listAvailableBarFiles() {
  const map = new Map();
  for (const name of fs.readdirSync(ROOT)) {
    const m = /^NQ-(\d{4})(\d{2})(\d{2})-local-bars\.json$/i.exec(name);
    if (m) {
      const date = `${m[1]}-${m[2]}-${m[3]}`;
      map.set(date, path.join(ROOT, name));
    }
  }
  return map;
}

function listSessions() {
  ensureBaseCacheExtracted();
  const barFiles = listAvailableBarFiles();
  const dates = new Set([...barFiles.keys()]);
  for (const f of fs.readdirSync(CACHE_DIR)) {
    const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
    if (m) dates.add(m[1]);
  }
  for (const d of sessionMemCache.keys()) dates.add(d);

  const list = [];
  for (const date of Array.from(dates).sort()) {
    const cacheFile = path.join(CACHE_DIR, `${date}.json`);
    const hasCache = sessionMemCache.has(date) || fs.existsSync(cacheFile);
    const hasBars = barFiles.has(date);
    let summary = { date, hasCache, hasBars, bars: 0, agreements: 0, deferred: 0, fills: 0, netPts: 0, source: hasCache ? 'cached' : 'bars-only' };
    if (sessionMemCache.has(date)) {
      const s = sessionMemCache.get(date);
      summary = summarizeSession(date, s, hasBars);
    } else if (fs.existsSync(cacheFile)) {
      const metaFile = path.join(CACHE_DIR, `${date}.meta.json`);
      if (fs.existsSync(metaFile) && fs.statSync(metaFile).mtimeMs >= fs.statSync(cacheFile).mtimeMs) {
        summary = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        summary.hasBars = hasBars;
      } else {
        const s = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        summary = summarizeSession(date, s, hasBars);
        fs.writeFileSync(metaFile, JSON.stringify(summary));
      }
    }
    list.push(summary);
  }
  return list;
}

function summarizeSession(date, s, hasBars) {
  const frames = s.frames || [];
  let agreements = 0, deferred = 0;
  for (const f of frames) {
    if (f.agreement || f.proposed?.votes >= 5) agreements++;
    if (f.deferred) deferred++;
  }
  const fills = s.fills || [];
  const netPts = fills.reduce((acc, fl) => acc + (Number(fl.net) || 0), 0);
  const wins = fills.filter(fl => (Number(fl.net) || 0) > 0).length;
  return {
    date,
    hasCache: true,
    hasBars,
    bars: frames.length,
    agreements,
    deferred,
    fills: fills.length,
    wins,
    netPts: +netPts.toFixed(2),
    settingsFrom: s.settingsFrom || date,
    recalculated: Boolean(s._recalculated),
    source: s._source || (s.coverage?.quoteSource ? `NT8 (${s.coverage.quoteSource})` : '40R Volumetric')
  };
}

function loadSession(date) {
  if (sessionMemCache.has(date)) return sessionMemCache.get(date);
  ensureBaseCacheExtracted();
  const cacheFile = path.join(CACHE_DIR, `${date}.json`);
  if (fs.existsSync(cacheFile)) {
    const data = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (!data.activeSettings) {
      const sp = findSettingsForDate(date);
      data.activeSettings = parseSettingsCsv(sp);
    }
    sessionMemCache.set(date, data);
    return data;
  }
  if (!fs.existsSync(HOST_EXE) && listAvailableBarFiles().has(date)) {
    try {
      return recalculateSession(date, {}, { saveToCache: true });
    } catch (e) {
      console.warn(`[BrainStudio] JS fallback failed for ${date}:`, e.message);
    }
  }
  return null;
}

async function loadSessionAsync(date) {
  const barFiles = listAvailableBarFiles();
  const cachePath = path.join(CACHE_DIR, `${date}.json`);
  let cacheStale = false;
  if (barFiles.has(date) && fs.existsSync(cachePath)) {
    try {
      const barMtime = fs.statSync(barFiles.get(date)).mtimeMs;
      const cacheMtime = fs.statSync(cachePath).mtimeMs;
      if (barMtime > cacheMtime + 500) cacheStale = true;
    } catch {}
  }
  if (!cacheStale) {
    const cached = loadSession(date);
    if (cached) return cached;
  } else {
    sessionMemCache.delete(date);
  }
  if (barFiles.has(date)) {
    return await recalculateSessionAsync(date, {}, { saveToCache: true });
  }
  return null;
}

/**
 * Simulates bracket fills on the 40-Range bar sequence (fast, deterministic, matches agreement SL/TP brackets).
 */
function simulateBarFills(frames, feePts = 0.25) {
  const fills = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const sigs = [];
    if (f.agreement) {
      sigs.push({
        type: 'agreement',
        side: f.agreement.side,
        entry: f.agreement.entry || f.bar[4],
        stopPts: f.agreement.stop || 12,
        targetPts: f.agreement.target || 20,
        name: f.agreement.name || 'Agreement ★',
        votes: f.agreement.votes || 5,
        traceId: f.traceId + ':' + f.agreement.side
      });
    }
    if (f.deferred) {
      sigs.push({
        type: 'deferred',
        side: f.deferred.side,
        entry: f.deferred.refPx || f.bar[4],
        stopPts: f.deferred.stop || 12,
        targetPts: f.deferred.target || 20,
        name: f.deferred.name || 'Deferred',
        votes: f.deferred.votes || 5,
        traceId: f.traceId + ':def:' + f.deferred.side
      });
    }
    for (const s of sigs) {
      if (!s.side) continue;
      const entryPrice = s.entry;
      const stopPrice = entryPrice - s.side * s.stopPts;
      const targetPrice = entryPrice + s.side * s.targetPts;
      let exitTime = f.bar[0];
      let exitPrice = entryPrice;
      let outcome = 'Timeout';
      let mfe = 0, mae = 0;
      const maxHorizonMs = f.bar[0] + 15 * 60 * 1000; // 15 min max horizon

      for (let j = i + 1; j < frames.length; j++) {
        const nb = frames[j].bar;
        const t = nb[0], hi = nb[2], lo = nb[3], cl = nb[4];
        const fav = s.side > 0 ? hi - entryPrice : entryPrice - lo;
        const adv = s.side > 0 ? entryPrice - lo : hi - entryPrice;
        if (fav > mfe) mfe = fav;
        if (adv > mae) mae = adv;

        const hitStop = s.side > 0 ? lo <= stopPrice : hi >= stopPrice;
        const hitTarget = s.side > 0 ? hi >= targetPrice : lo <= targetPrice;

        if (hitStop && hitTarget) {
          // Conservative: assume stop hit first if both inside same bar
          outcome = 'Stop';
          exitPrice = stopPrice;
          exitTime = t;
          break;
        } else if (hitStop) {
          outcome = 'Stop';
          exitPrice = stopPrice;
          exitTime = t;
          break;
        } else if (hitTarget) {
          outcome = 'Target';
          exitPrice = targetPrice;
          exitTime = t;
          break;
        } else if (t >= maxHorizonMs || j === frames.length - 1) {
          outcome = 'Timeout';
          exitPrice = cl;
          exitTime = t;
          break;
        }
      }
      const gross = s.side * (exitPrice - entryPrice);
      const net = +(gross - feePts).toFixed(2);
      fills.push({
        signalTime: f.bar[0],
        entryTime: f.bar[0],
        exitTime,
        barIndex: f.barIndex,
        localIndex: i,
        side: s.side,
        type: s.type,
        name: s.name,
        votes: s.votes,
        entryPrice: +entryPrice.toFixed(2),
        stopPrice: +stopPrice.toFixed(2),
        targetPrice: +targetPrice.toFixed(2),
        exitPrice: +exitPrice.toFixed(2),
        outcome,
        net,
        mfe: +mfe.toFixed(2),
        mae: +mae.toFixed(2),
        traceId: s.traceId
      });
    }
  }
  return fills;
}

/**
 * Transforms raw BrainStandaloneHost JSON output into the unified chart session object.
 */
function buildFrameFromHostBar(date, b, idx, markersByBar, fpIndex = null, cvdMap = null) {
  const ms = markersByBar.get(b.bar) || [];
  const prop = b.proposal;
  const def = b.deferred;
  const traceId = `${date}:${b.bar}:${b.epochMs}`;

  return {
    barIndex: b.bar,
    localIndex: idx,
    tickRange: [b.firstTickSeq || 0, b.lastTickSeq || 0, b.tickCount || b.trades || 0],
    traceId,
    bar: [b.epochMs, b.open, b.high, b.low, b.close, b.volume, b.delta],
    maxDelta: b.maxDelta ?? Math.max(0, b.delta || 0),
    minDelta: b.minDelta ?? Math.min(0, b.delta || 0),
    cvdOhlc: cvdMap ? (cvdMap.get(b.bar) || null) : null,
    levels: [b.poc, b.vah, b.val, b.vwap],
    profileShape: b.profileShape,
    profileExtremes: [b.poorHigh, b.poorLow],
    footprint: (Array.isArray(b.footprint) && b.footprint.length) ? b.footprint : (fpIndex?.get(b.epochMs) || []),
    cumulativeDelta: b.cvd,
    regime: b.regime,
    regimeLabel: b.regimeLabel,
    allowedDir: b.allowedDir,
    structure: b.structureTag,
    effortScore: b.effortScore,
    effortLabel: b.effortLabel,
    effortEma: b.effortEma,
    effortCvd: b.effortCvd,
    analytical: b.analyticalSignal ?? 0,
    heavy: { bid: b.heavyBid, ask: b.heavyAsk, bidTick: (b.heavyBidTick || 0) * 0.25, askTick: (b.heavyAskTick || 0) * 0.25 },
    hvn: b.hvnPeak > 0 ? { low: b.hvnLow, high: b.hvnHigh, peak: b.hvnPeak, touched: b.hvnTouched } : null,
    markers: ms.map(m => [m.kind, m.isBull ? 1 : -1, m.price, m.tag || '', m.isStar ? 1 : 0]),
    pattern: { bull: { pattern: b.bullAudit?.pattern ?? null }, bear: { pattern: b.bearAudit?.pattern ?? null } },
    bands: b.bands ?? [],
    event: b.structureSignal ?? null,
    reaction: b.zoneReactionSignal ?? null,
    context: {
      bull: (b.bullAudit?.sources || '').split(',').map(s => s.trim()).filter(s => s && s !== 'None'),
      bear: (b.bearAudit?.sources || '').split(',').map(s => s.trim()).filter(s => s && s !== 'None')
    },
    bullAudit: b.bullAudit ?? null,
    bearAudit: b.bearAudit ?? null,
    speed: b.tape?.tradesPerSec ?? 0,
    tapeFast: Boolean(b.tape?.fast),
    tapeRatio: b.tape?.ratio ?? null,
    tapeDir: b.tape?.dir ?? 0,
    tapeResponse: b.tape?.response ?? null,
    phaseStart: b.sessionPhaseStart ?? null,
    sessionPhase: b.sessionPhase ?? null,
    zoneRead: b.read ?? null,
    eventsText: b.events ?? null,
    directionStrip: b.directionStrip ?? null,
    proposed: prop ? {
      side: prop.dir, votes: prop.votes, name: prop.rule,
      stop: prop.stop, target: prop.target,
      entry: b.agreementEntry || prop.refPx,
      stopPrice: b.agreementStop || (prop.refPx - prop.dir * prop.stop),
      targetPrice: b.agreementTarget || (prop.refPx + prop.dir * prop.target)
    } : null,
    agreement: b.agreementVotes >= 5 ? {
      side: Math.sign(b.effortScore || prop?.dir || 0),
      votes: b.agreementVotes,
      name: b.agreementWinner,
      entry: b.agreementEntry,
      stopPrice: b.agreementStop,
      targetPrice: b.agreementTarget,
      stop: prop?.stop,
      target: prop?.target
    } : null,
    deferred: def ? {
      side: def.dir,
      votes: def.votes,
      name: def.rule,
      refPx: def.refPx,
      stop: def.stop,
      target: def.target,
      stopPrice: def.refPx - def.dir * def.stop,
      targetPrice: def.refPx + def.dir * def.target,
      originTime: def.originTime
    } : null,
    earlyAbsSignal: b.earlyAbsSignal ?? 0,
    retest50Signal: b.retest50Signal ?? 0,
    stopRunSignal: b.stopRunSignal ?? 0,
    mtfContext: b.mtfContext ?? null,
    hud: b.hud ?? null
  };
}

function persistLiveSessionsToDisk() {
  if (!liveState.builder?.sessions) return [];
  const saved = [];
  for (const [d, rows] of liveState.builder.sessions.entries()) {
    if (!Array.isArray(rows) || rows.length < 10) continue;
    const outBars = path.join(ROOT, `NQ-${d.replaceAll('-', '')}-local-bars.json`);
    let mergedRows = rows;
    let prevCount = 0;
    if (fs.existsSync(outBars)) {
      try {
        const existing = JSON.parse(fs.readFileSync(outBars, 'utf8'));
        if (Array.isArray(existing?.rows) && existing.rows.length > 0) {
          prevCount = existing.rows.length;
          const byMs = new Map();
          for (const er of existing.rows) {
            if (Array.isArray(er) && er[0] > 0) byMs.set(er[0], er);
          }
          for (const nr of rows) {
            if (!Array.isArray(nr) || !(nr[0] > 0)) continue;
            const prev = byMs.get(nr[0]);
            // Prefer row with footprint data if prices match, else update with newest
            if (prev && (!nr[8] || !nr[8].length) && prev[8]?.length) continue;
            byMs.set(nr[0], nr);
          }
          mergedRows = Array.from(byMs.values()).sort((a, b) => a[0] - b[0]);
        }
      } catch {}
    }
    fs.writeFileSync(outBars, JSON.stringify({
      date: d,
      source: liveState.mode === 'nt8-bridge' ? 'NT8 Live Bridge' : (liveState.mode || 'live'),
      rangeTicks: 40,
      columns: ['epochMs', 'open', 'high', 'low', 'close', 'volume', 'delta', 'trades', 'footprint', 'maxDelta', 'minDelta'],
      rows: mergedRows
    }));
    if (mergedRows.length > prevCount) {
      sessionMemCache.delete(d);
      try { fs.unlinkSync(path.join(CACHE_DIR, `${d}.json`)); } catch {}
      try { fs.unlinkSync(path.join(CACHE_DIR, `${d}.meta.json`)); } catch {}
    }
    saved.push({ date: d, bars: mergedRows.length, file: outBars });
  }
  return saved;
}

const REPORT_CSV_HEADERS = [
  'date', 'barIndex', 'timeCairo', 'category', 'label', 'side', 'price', 'votes',
  'regime', 'allowedDir', 'structure', 'profileShape', 'delta', 'cvd', 'tapeSpeed', 'tapeFast',
  'effortScore', 'bullContext', 'bearContext',
  'mfe_5m', 'mae_5m', 'net_5m',
  'mfe_15m', 'mae_15m', 'net_15m',
  'mfe_30m', 'mae_30m', 'net_30m'
];

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function fmtCairoTime(ms) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).format(new Date(ms));
  } catch { return ''; }
}

function computeForwardStats(frames, startIdx, side) {
  const f0 = frames[startIdx];
  const t0 = f0?.bar?.[0] || 0;
  const entry = f0?.bar?.[4] || 0;
  if (!(entry > 0) || !t0) {
    return { mfe5: 0, mae5: 0, net5: 0, mfe15: 0, mae15: 0, net15: 0, mfe30: 0, mae30: 0, net30: 0 };
  }
  const horizons = [5 * 60000, 15 * 60000, 30 * 60000];
  const mfe = [0, 0, 0], mae = [0, 0, 0], net = [0, 0, 0];
  const maxT = t0 + horizons[2];
  for (let j = startIdx + 1; j < frames.length; j++) {
    const b = frames[j]?.bar;
    if (!b) continue;
    const dt = b[0] - t0;
    if (dt < 0) continue;
    if (dt > horizons[2] && j > startIdx + 1) break;
    const fav = side > 0 ? (b[2] - entry) : (entry - b[3]);
    const adv = side > 0 ? (entry - b[3]) : (b[2] - entry);
    const cur = side > 0 ? (b[4] - entry) : (entry - b[4]);
    for (let h = 0; h < 3; h++) {
      if (dt <= horizons[h]) {
        if (fav > mfe[h]) mfe[h] = fav;
        if (adv > mae[h]) mae[h] = adv;
        net[h] = cur;
      }
    }
    if (b[0] > maxT) break;
  }
  const r = x => +Number(x || 0).toFixed(2);
  return {
    mfe5: r(mfe[0]), mae5: r(mae[0]), net5: r(net[0]),
    mfe15: r(mfe[1]), mae15: r(mae[1]), net15: r(net[1]),
    mfe30: r(mfe[2]), mae30: r(mae[2]), net30: r(net[2])
  };
}

function extractSignalOutcomeRows(session) {
  const frames = session?.frames || [];
  if (!frames.length) return [];
  const date = session.date || 'LIVE';
  const rows = [];
  const barToLocal = new Map();
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].barIndex != null) barToLocal.set(frames[i].barIndex, i);
  }

  const pushSig = (i, category, label, side, priceOverride = null, votes = '') => {
    const f = frames[i];
    if (!f || !side) return;
    const fw = computeForwardStats(frames, i, side);
    rows.push({
      date,
      barIndex: f.barIndex ?? i,
      timeCairo: fmtCairoTime(f.bar[0]),
      category,
      label,
      side: side > 0 ? 'LONG' : 'SHORT',
      price: +(Number(priceOverride ?? f.bar[4]) || 0).toFixed(2),
      votes,
      regime: f.regimeLabel || f.regime || '',
      allowedDir: f.allowedDir ?? 0,
      structure: f.structure || '',
      profileShape: f.profileShape || '',
      delta: f.bar[6] || 0,
      cvd: f.cumulativeDelta || 0,
      tapeSpeed: +(Number(f.speed) || 0).toFixed(1),
      tapeFast: f.tapeFast ? 1 : 0,
      effortScore: f.effortScore || 0,
      bullContext: (f.context?.bull || []).join('; '),
      bearContext: (f.context?.bear || []).join('; '),
      mfe_5m: fw.mfe5, mae_5m: fw.mae5, net_5m: fw.net5,
      mfe_15m: fw.mfe15, mae_15m: fw.mae15, net_15m: fw.net15,
      mfe_30m: fw.mfe30, mae_30m: fw.mae30, net_30m: fw.net30
    });
  };

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.isForming) continue;
    const agr = f.agreement || (f.proposed?.votes >= 5 ? f.proposed : null);
    if (agr) pushSig(i, 'Agreement', `★ ${agr.votes} ${agr.side > 0 ? 'LONG' : 'SHORT'}`, agr.side, agr.entry ?? f.bar[4], agr.votes);
    if (f.deferred) pushSig(i, 'Deferred', 'Deferred Confirm', f.deferred.side, f.bar[4], f.deferred.votes || '');
    if (f.effortLabel && f.effortScore) {
      pushSig(i, 'DeepEffort', String(f.effortLabel).split('·')[0].trim(), f.effortScore > 0 ? 1 : -1, f.bar[4], Math.abs(f.effortScore));
    }
    for (const [kind, dir, px, tag] of f.markers || []) {
      if (!dir) continue;
      pushSig(i, `Marker:${kind}`, tag || kind, dir, px, '');
    }
  }

  for (const d of session?.cvdDraws || []) {
    if (d.onPricePanel || d.kind !== 'Text' || !d.text) continue;
    const i = barToLocal.get(d.bar);
    if (i == null || !frames[i]) continue;
    const isBull = (d.yPixelOffset || 0) < 0 || String(d.color || '').toUpperCase().includes('00FFFF') || String(d.color || '').toUpperCase().includes('FFD700');
    pushSig(i, 'CVDDivergence', d.text, isBull ? 1 : -1, frames[i].bar[4], '');
  }
  return rows;
}

function saveSessionSignalReport(session) {
  if (!session?.date || !Array.isArray(session.frames) || session.frames.length < 5) return null;
  const rows = extractSignalOutcomeRows(session);
  const csvPath = path.join(SESSION_REPORTS_DIR, `${session.date}-signals.csv`);
  const jsonPath = path.join(SESSION_REPORTS_DIR, `${session.date}-signals.json`);
  const lines = [REPORT_CSV_HEADERS.join(',')];
  for (const r of rows) {
    lines.push(REPORT_CSV_HEADERS.map(h => csvCell(r[h])).join(','));
  }
  fs.writeFileSync(csvPath, lines.join('\r\n'), 'utf8');
  fs.writeFileSync(jsonPath, JSON.stringify({ date: session.date, count: rows.length, generatedAt: new Date().toISOString(), rows }));
  signalLabCache = null;
  rebuildMasterSignalReport();
  return { date: session.date, count: rows.length, csvPath, jsonPath };
}

function rebuildMasterSignalReport() {
  const files = fs.existsSync(SESSION_REPORTS_DIR)
    ? fs.readdirSync(SESSION_REPORTS_DIR).filter(f => f.endsWith('-signals.csv')).sort()
    : [];
  const masterLines = [REPORT_CSV_HEADERS.join(',')];
  let totalSignals = 0;
  for (const fn of files) {
    const txt = fs.readFileSync(path.join(SESSION_REPORTS_DIR, fn), 'utf8').trim();
    if (!txt) continue;
    const parts = txt.split(/\r?\n/);
    for (let k = 1; k < parts.length; k++) {
      if (parts[k]) {
        masterLines.push(parts[k]);
        totalSignals++;
      }
    }
  }
  const masterPath = path.join(REPORTS_DIR, 'all-signals-master.csv');
  fs.writeFileSync(masterPath, masterLines.join('\r\n'), 'utf8');
  return { masterPath, totalSignals, sessions: files.length };
}

function buildSessionFromHostOutput(date, engine, activeSettings, sourceLabel, fpIndex = null) {
  const bars = (engine.bars || []).filter(b => b.sessionDate === date);
  const barOffset = bars.length ? bars[0].bar : 0;

  const markersByBar = new Map();
  for (const m of engine.markers || []) {
    if (m.bar < barOffset) continue;
    if (!markersByBar.has(m.bar)) markersByBar.set(m.bar, []);
    markersByBar.get(m.bar).push(m);
  }

  const cvdMap = new Map();
  for (const row of engine.cvdCandles || []) cvdMap.set(row[0], [row[1], row[2], row[3], row[4]]);

  const frames = [];
  const stopProfileChanges = [];

  for (let idx = 0; idx < bars.length; idx++) {
    const b = bars[idx];
    if (Array.isArray(b.stopProfile)) {
      for (const [tick, buy, sell] of b.stopProfile) {
        stopProfileChanges.push([idx, tick, buy, sell]);
      }
    }
    frames.push(buildFrameFromHostBar(date, b, idx, markersByBar, fpIndex, cvdMap));
  }

  const fills = simulateBarFills(frames);
  return {
    date,
    settingsFrom: date,
    activeSettings,
    _recalculated: true,
    _source: sourceLabel || 'Live C# Engine',
    frames,
    zones: engine.zones || {},
    profiles: engine.profiles || [],
    mtfProfiles: engine.mtfProfiles || [],
    mtfVpocs: engine.mtfVpocs || [],
    hvn: engine.hvn || null,
    cvdDraws: engine.cvdDraws || [],
    stopProfile: stopProfileChanges,
    drawEvents: engine.drawToolsEvents || engine.drawEvents || [],
    fills,
    coverage: {
      closedBars: frames.length,
      quoteSource: sourceLabel || '40R Volumetric'
    }
  };
}

/**
 * Runs BrainStandaloneHost.exe asynchronously via the warm C# worker on cached 40-Range bars.
 */
async function recalculateSessionAsync(date, settingsOverrides = {}, options = {}) {
  const barFiles = listAvailableBarFiles();
  if (!barFiles.has(date)) {
    throw new Error(`No cached 40-Range bar file found for ${date} (expected NQ-${date.replaceAll('-', '')}-local-bars.json).`);
  }

  if (!fs.existsSync(HOST_EXE)) {
    return recalculateSession(date, settingsOverrides, options);
  }

  const sortedDates = Array.from(barFiles.keys()).sort();
  const idx = sortedDates.indexOf(date);
  const inputBars = [];
  if (options.includeWarmup && idx > 0) inputBars.push(barFiles.get(sortedDates[idx - 1]));
  const targetBarFile = barFiles.get(date);
  inputBars.push(targetBarFile);

  const baseSettingsPath = findSettingsForDate(date);
  const mergedSettings = {
    ...parseSettingsCsv(baseSettingsPath),
    ...settingsOverrides
  };

  // Load footprints from raw bars JSON so C# --fast skips echoing 3MB footprint arrays
  let fpIndex = null;
  try {
    const rawDoc = JSON.parse(fs.readFileSync(targetBarFile, 'utf8'));
    fpIndex = buildRawFootprintIndex(rawDoc.rows);
  } catch {}

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-live-'));
  const tmpOut = path.join(tmpDir, 'out.json');
  const tmpAudit = path.join(tmpDir, 'audit');

  const t0 = Date.now();
  try {
    const wRes = await runBrainWorkerJob({
      barFiles: inputBars,
      realtimeFrom: date,
      settings: stringifySettingsMap(mergedSettings),
      cvdSettings: stringifySettingsMap(options.cvdSettings),
      auditDir: tmpAudit,
      outPath: tmpOut,
      fast: true,
      compact: true
    });
    const engine = JSON.parse(fs.readFileSync(tmpOut, 'utf8'));
    const session = buildSessionFromHostOutput(date, engine, mergedSettings, options.sourceLabel || 'Live C# Engine', fpIndex);
    session.elapsedMs = Date.now() - t0;
    session.workerStats = wRes;
    sessionMemCache.set(date, session);
    if (options.saveToCache) {
      fs.writeFileSync(path.join(CACHE_DIR, `${date}.json`), JSON.stringify(session));
      fs.writeFileSync(path.join(CACHE_DIR, `${date}.meta.json`), JSON.stringify(summarizeSession(date, session, true)));
    }
    try { saveSessionSignalReport(session); } catch {}
    return session;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function recalculateSession(date, settingsOverrides = {}, options = {}) {
  const barFiles = listAvailableBarFiles();
  if (!barFiles.has(date)) {
    throw new Error(`No cached 40-Range bar file found for ${date} (expected NQ-${date.replaceAll('-', '')}-local-bars.json).`);
  }
  const targetBarFile = barFiles.get(date);
  const baseSettingsPath = findSettingsForDate(date);
  const mergedSettings = { ...parseSettingsCsv(baseSettingsPath), ...settingsOverrides };

  if (!fs.existsSync(HOST_EXE)) {
    const session = runJsEngineForBarFile(date, targetBarFile, mergedSettings, SETTINGS_DIR, {
      sourceLabel: options.sourceLabel || 'JS OrderFlow Engine (Standalone)'
    });
    session.fills = simulateBarFills(session.frames);
    sessionMemCache.set(date, session);
    if (options.saveToCache) {
      fs.writeFileSync(path.join(CACHE_DIR, `${date}.json`), JSON.stringify(session));
      fs.writeFileSync(path.join(CACHE_DIR, `${date}.meta.json`), JSON.stringify(summarizeSession(date, session, true)));
    }
    try { saveSessionSignalReport(session); } catch {}
    return session;
  }

  const sortedDates = Array.from(barFiles.keys()).sort();
  const idx = sortedDates.indexOf(date);
  const inputBars = [];
  if (idx > 0) inputBars.push(barFiles.get(sortedDates[idx - 1]));
  inputBars.push(targetBarFile);
  let fpIndex = null;
  try { fpIndex = buildRawFootprintIndex(JSON.parse(fs.readFileSync(targetBarFile, 'utf8')).rows); } catch {}
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-live-'));
  const tmpSettings = path.join(tmpDir, 'settings.csv');
  const tmpOut = path.join(tmpDir, 'out.json');
  const tmpAudit = path.join(tmpDir, 'audit');
  writeSettingsCsv(tmpSettings, mergedSettings);
  const cliArgs = [];
  for (const bf of inputBars) cliArgs.push('--bars', bf);
  cliArgs.push('--realtime-from', date, '--settings', tmpSettings, '--render-mode', 'none', '--compact', '--fast', '--audit-dir', tmpAudit, '--out', tmpOut);
  const t0 = Date.now();
  try {
    execFileSync(HOST_EXE, cliArgs, { stdio: 'pipe', maxBuffer: 128 * 1024 * 1024 });
    const engine = JSON.parse(fs.readFileSync(tmpOut, 'utf8'));
    const session = buildSessionFromHostOutput(date, engine, mergedSettings, options.sourceLabel || 'Live C# Engine', fpIndex);
    session.elapsedMs = Date.now() - t0;
    sessionMemCache.set(date, session);
    if (options.saveToCache) {
      fs.writeFileSync(path.join(CACHE_DIR, `${date}.json`), JSON.stringify(session));
      fs.writeFileSync(path.join(CACHE_DIR, `${date}.meta.json`), JSON.stringify(summarizeSession(date, session, true)));
    }
    try { saveSessionSignalReport(session); } catch {}
    return session;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function loadSignalLabData() {
  if (signalLabCache) return signalLabCache;
  const comboFile = path.join(ROOT, 'nq-multiday-combinations-data.js');
  const signalsFile = path.join(ROOT, 'nq-replay-signals-data.js');
  const result = { combinations: [], signals: [], meta: {} };

  if (fs.existsSync(comboFile)) {
    const sandbox = { window: {} };
    vm.runInNewContext(fs.readFileSync(comboFile, 'utf8'), sandbox);
    const mc = sandbox.window.nqMultidayCombinations;
    if (mc && Array.isArray(mc.groups)) {
      result.days = mc.days || [];
      const rows = [];
      for (const g of mc.groups) {
        const scObj = g.scenarios?.['15m'] || g.scenarios?.['5m'] || Object.values(g.scenarios || {})[0];
        const sc = Array.isArray(scObj) ? scObj : scObj?.settings;
        if (!Array.isArray(sc) || !sc.length) continue;
        // Pick best (stop, target) row by total net (trainingNet + validationNet)
        let best = null;
        for (const r of sc) {
          const totTrades = (r[2] || 0) + (r[4] || 0);
          const totNet = (r[3] || 0) + (r[5] || 0);
          if (!best || totNet > best.netPts) {
            best = {
              id: g.id,
              name: g.name,
              source: g.source,
              stop: r[0],
              target: r[1],
              trades: totTrades,
              trainTrades: r[2] || 0,
              valTrades: r[4] || 0,
              netPts: +totNet.toFixed(2),
              trainNet: +(r[3] || 0).toFixed(2),
              valNet: +(r[5] || 0).toFixed(2)
            };
          }
        }
        if (best && best.trades > 0) rows.push(best);
      }
      rows.sort((a, b) => b.netPts - a.netPts);
      result.combinations = rows;
    }
  }

  if (fs.existsSync(signalsFile)) {
    const sandbox = { window: {} };
    vm.runInNewContext(fs.readFileSync(signalsFile, 'utf8'), sandbox);
    for (const v of Object.values(sandbox.window)) {
      if (Array.isArray(v)) { result.signals = v; break; }
      if (v && Array.isArray(v.rows)) { result.signals = v.rows; break; }
      if (v && Array.isArray(v.signals)) { result.signals = v.signals; break; }
    }
  }

  // Also include auto-saved live & recalculated session signals from reports/sessions/*.json
  if (fs.existsSync(SESSION_REPORTS_DIR)) {
    const daySet = new Set(result.days || []);
    const existingDaysWithBundleSigs = new Set((result.signals || []).map(s => s.day));
    const jsonFiles = fs.readdirSync(SESSION_REPORTS_DIR).filter(f => f.endsWith('-signals.json')).sort();
    for (const fn of jsonFiles) {
      try {
        const doc = JSON.parse(fs.readFileSync(path.join(SESSION_REPORTS_DIR, fn), 'utf8'));
        const d = doc?.date;
        if (!d || !Array.isArray(doc.rows)) continue;
        daySet.add(d);
        if (existingDaysWithBundleSigs.has(d)) continue; // Avoid duplicating 2026-11-25..12-03 bundle signals
        for (const r of doc.rows) {
          const typeKey = r.category === 'Agreement' ? 'localStar'
            : r.category === 'Deferred' ? 'localDeferred'
            : r.category === 'Marker:EarlyAbsorption' ? 'absorption'
            : r.category;
          result.signals.push({
            day: r.date,
            time: r.timeCairo,
            type: typeKey,
            side: r.side === 'LONG' ? 1 : -1,
            name: `${r.label}${r.regime ? ` · ${r.regime}` : ''} · MFE15 +${r.mfe_15m} / MAE15 -${r.mae_15m}`,
            traceId: `${r.date}:${r.barIndex}`,
            barIndex: r.barIndex
          });
        }
      } catch {}
    }
    result.days = Array.from(daySet).sort();
  }

  signalLabCache = result;
  return result;
}

function serveStatic(req, res, urlPath) {
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  const safePath = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(APP_DIR, safePath);
  if (!fullPath.startsWith(APP_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache'
  });
  fs.createReadStream(fullPath).pipe(res);
}

function isAllowedProxyTarget(targetStr) {
  try {
    const u = new URL(targetStr);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h === '0.0.0.0' ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      h.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      h.endsWith('.local') ||
      h.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function proxyToRemoteApi(req, res, parsedUrl) {
  const targetBase = (parsedUrl.searchParams.get('__target') || '').trim().replace(/\/+$/, '');
  const apiPath = parsedUrl.pathname.slice('/_proxy'.length);
  if (!apiPath.startsWith('/api/') || !isAllowedProxyTarget(targetBase)) {
    return sendJson(res, 400, { error: 'Invalid remote API proxy target' });
  }
  const fwdParams = new URLSearchParams(parsedUrl.searchParams);
  fwdParams.delete('__target');
  const qs = fwdParams.toString();
  const upstreamUrl = new URL(apiPath + (qs ? '?' + qs : ''), targetBase + '/');

  const reqHeaders = {
    'ngrok-skip-browser-warning': 'true',
    'user-agent': 'OrderFlowBrainStudio-Proxy/1.0'
  };
  const isResearchStream = apiPath === '/api/research/chat/stream';
  if (req.headers['content-type']) reqHeaders['content-type'] = req.headers['content-type'];
  if (req.headers['accept']) reqHeaders['accept'] = req.headers['accept'];
  if (req.headers['authorization']) reqHeaders['authorization'] = req.headers['authorization'];
  if (req.headers['x-brain-research-token']) reqHeaders['x-brain-research-token'] = req.headers['x-brain-research-token'];
  if (req.headers['accept-encoding'] && apiPath !== '/api/live/stream' && !isResearchStream) {
    reqHeaders['accept-encoding'] = req.headers['accept-encoding'];
  }
  if (req.headers['content-length']) reqHeaders['content-length'] = req.headers['content-length'];

  const clientMod = upstreamUrl.protocol === 'https:' ? https : http;
  const upstreamReq = clientMod.request(
    upstreamUrl,
    { method: req.method, headers: reqHeaders },
    (upstreamRes) => {
      const status = upstreamRes.statusCode || 502;
      const ct = String(upstreamRes.headers['content-type'] || '').toLowerCase();
      const ngrokCode = upstreamRes.headers['ngrok-error-code'] || '';
      const isSse = apiPath === '/api/live/stream' || isResearchStream || ct.includes('text/event-stream');
      const isHtmlError = ct.includes('text/html') || Boolean(ngrokCode) || (status >= 400 && !ct.includes('application/json'));

      if (isHtmlError && (!isSse || status >= 400 || ngrokCode)) {
        upstreamRes.resume();
        const reason = ngrokCode
          ? `Remote ngrok tunnel error (${ngrokCode}, HTTP ${status})`
          : `Remote API returned non-JSON response (HTTP ${status})`;
        res.writeHead(502, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache, no-store',
          'X-Ofb-Remote-Unavailable': '1',
          'X-Ofb-Remote-Reason': reason
        });
        return res.end(JSON.stringify({
          error: reason,
          remoteUnavailable: true,
          upstreamStatus: status,
          ngrokErrorCode: ngrokCode || undefined
        }));
      }

      const outHeaders = {};
      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        const lk = k.toLowerCase();
        if (lk === 'transfer-encoding' || lk === 'connection' || lk === 'keep-alive') continue;
        outHeaders[k] = v;
      }
      outHeaders['Access-Control-Allow-Origin'] = '*';
      outHeaders['Cache-Control'] = 'no-cache, no-store';
      res.writeHead(status, outHeaders);
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache, no-store',
        'X-Ofb-Remote-Unavailable': '1',
        'X-Ofb-Remote-Reason': 'Remote API unreachable: ' + err.message
      });
      res.end(JSON.stringify({ error: 'Remote API unreachable: ' + err.message, remoteUnavailable: true }));
    } else {
      try { res.end(); } catch {}
    }
  });

  req.on('close', () => {
    if (!upstreamReq.destroyed) upstreamReq.destroy();
  });

  if (req.method === 'GET' || req.method === 'HEAD') {
    upstreamReq.end();
  } else {
    req.pipe(upstreamReq);
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Brain-Research-Token, ngrok-skip-browser-warning');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const p = url.pathname;

  if (p.startsWith('/_proxy/api/')) {
    return proxyToRemoteApi(req, res, url);
  }

  try {
    if (p === '/api/health' && req.method === 'GET') {
      const hasExe = fs.existsSync(HOST_EXE);
      return sendJson(res, 200, { ok: true, hostExe: hasExe, engine: hasExe ? 'csharp' : 'js-fallback', root: ROOT });
    }

    // ==================== AI RESEARCH AGENT ROUTES (MCP-CONNECTED) ====================
    if (p.startsWith('/api/research')) {
      const boundPort = server.address()?.port || DEFAULT_PORT;
      const handled = await handleResearchRoute(req, res, url, { serverPort: boundPort });
      if (handled) return;
    }

    // ==================== LIVE RITHMIC / SIMULATOR ROUTES ====================
    if (p === '/api/live/status' && req.method === 'GET') {
      return sendJson(res, 200, getLiveStatusPayload());
    }

    if (p === '/api/live/stream' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive'
      });
      res.write('retry: 3000\n\n');
      liveState.sseClients.add(res);
      sseSend(res, 'status', getLiveStatusPayload());
      if (liveState.status === 'connected' || liveState.status === 'simulating') {
        const forming = buildFormingFrameSnapshot();
        const dom = buildDomSnapshot();
        if (liveState.liveEngineSession) {
          sseSend(res, 'engineUpdate', {
            sessionDate: liveState.sessionDate,
            closedBars: liveState.closedBarsCount,
            formingFrame: forming,
            dom,
            session: liveState.liveEngineSession
          });
        } else if (liveState.sessionDate) {
          sseSend(res, 'histBars', {
            sessionDate: liveState.sessionDate,
            formingFrame: forming,
            dom,
            session: buildQuickLiveSession(liveState.sessionDate)
          });
        }
      }
      req.on('close', () => liveState.sseClients.delete(res));
      return;
    }

    if (p === '/api/live/test-gateway' && req.method === 'POST') {
      const body = await readBodyJson(req);
      const gateway = body.gateway || 'chicago';
      const url = body.customUrl || GATEWAYS[gateway] || GATEWAYS.chicago;
      const client = new RithmicTickerClient({ gateway, url });
      const systems = await client.querySystems();
      return sendJson(res, 200, { ok: true, gateway, url, systems });
    }

    if (p === '/api/live/connect' && req.method === 'POST') {
      const body = await readBodyJson(req);
      stopLiveFeed();

      const mode = body.mode === 'simulator' ? 'simulator' : 'rithmic';
      const symbolInput = (body.symbol || 'NQ').trim().toUpperCase();
      const exchange = (body.exchange || 'CME').trim().toUpperCase();
      const systemName = (body.systemName || 'Rithmic Paper Trading').trim();
      const gateway = (body.gateway || 'chicago').trim();
      const customUrl = (body.customUrl || '').trim();

      liveState.mode = mode;
      liveState.systemName = systemName;
      liveState.gateway = gateway;
      liveState.exchange = exchange;
      liveState.lastError = null;
      liveState.tickCount = 0;
      liveState.ticksPerSec = 0;
      liveState.closedBarsCount = 0;
      liveState.recentTickTimes = [];
      liveState.builder = new Range40VolumetricBuilder(40, 0.25);
      liveState.sessionDate = sessionDateOf(Date.now());
      liveState.liveEngineSession = null;

      if (mode === 'simulator') {
        liveState.symbol = symbolInput.includes('SIM') ? symbolInput : `${symbolInput} (SIM)`;
        liveState.status = 'simulating';
        const feed = new SimulatedTickFeed({ symbol: liveState.symbol, basePrice: Number(body.basePrice) || 25450.0 });
        liveState.client = feed;
        feed.on('bbo', onLiveBbo);
        feed.on('trade', onLiveTrade);
        feed.start();
        startTickBroadcaster();
        broadcastSse('status', getLiveStatusPayload());
        return sendJson(res, 200, { ok: true, status: getLiveStatusPayload() });
      }

      if (!body.user || !body.password) {
        return sendJson(res, 400, { error: 'Rithmic Username and Password are required.' });
      }

      liveState.status = 'connecting';
      broadcastSse('status', getLiveStatusPayload());

      try {
        const client = new RithmicTickerClient({
          user: body.user.trim(),
          password: body.password,
          appName: (body.appName || 'OrderFlowBrainStudio').trim(),
          systemName,
          gateway,
          url: customUrl || undefined
        });
        liveState.client = client;
        client.on('bbo', onLiveBbo);
        client.on('trade', onLiveTrade);
        client.on('error', err => {
          liveState.lastError = err.message;
          liveState.status = 'error';
          broadcastSse('status', getLiveStatusPayload());
        });
        client.on('disconnected', () => {
          if (liveState.status !== 'disconnected') {
            liveState.status = 'disconnected';
            broadcastSse('status', getLiveStatusPayload());
          }
        });

        const loginInfo = await client.connect();
        const contract = await client.resolveFrontMonth(symbolInput, exchange);
        liveState.symbol = contract;
        await client.subscribeMarketData(contract, exchange);

        liveState.status = 'connected';
        startTickBroadcaster();
        broadcastSse('status', getLiveStatusPayload());
        return sendJson(res, 200, { ok: true, contract, loginInfo, status: getLiveStatusPayload() });
      } catch (err) {
        stopLiveFeed();
        liveState.status = 'error';
        liveState.lastError = err.message;
        broadcastSse('status', getLiveStatusPayload());
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (p === '/api/live/disconnect' && req.method === 'POST') {
      stopLiveFeed();
      return sendJson(res, 200, { ok: true, status: getLiveStatusPayload() });
    }

    if (p === '/api/live/l2' && req.method === 'POST') {
      const body = await readBodyJson(req);
      liveState.l2Enabled = Boolean(body.enabled);
      if (!liveState.l2Enabled) {
        liveState.depthBids.clear();
        liveState.depthAsks.clear();
        liveState.dirtyDepth = false;
      } else {
        liveState.dirtyDepth = true;
      }
      broadcastSse('status', getLiveStatusPayload());
      return sendJson(res, 200, { ok: true, l2Enabled: liveState.l2Enabled, dom: buildDomSnapshot() });
    }

    if (p === '/api/schema' && req.method === 'GET') {
      return sendJson(res, 200, getSchema(), req);
    }

    if (p === '/api/sessions' && req.method === 'GET') {
      return sendJson(res, 200, { sessions: listSessions() });
    }

    if (p.startsWith('/api/session/') && req.method === 'GET') {
      const date = decodeURIComponent(p.slice('/api/session/'.length));
      const session = await loadSessionAsync(date);
      if (!session) return sendJson(res, 404, { error: `Session ${date} not found` }, req);
      return sendJson(res, 200, session, req);
    }

    if (p === '/api/recalculate' && req.method === 'POST') {
      const body = await readBodyJson(req);
      const { date, settings, cvdSettings, mode, includeWarmup, persistCache } = body;
      if (date === 'LIVE' || mode === 'live') {
        if (settings) liveState.userSettings = stringifySettingsMap(settings);
        if (cvdSettings) liveState.cvdSettings = stringifySettingsMap(cvdSettings);
        liveState.lockedSignals.clear();
        liveState.engineSyncedCount = 0;
        if (!liveState.sessionDate || !liveState.builder) {
          return sendJson(res, 400, { error: 'No active live session to recalculate' }, req);
        }
        const t0 = Date.now();
        const updated = await runLiveEngineUpdateAsync(liveState.sessionDate);
        if (!updated) return sendJson(res, 400, { error: 'No closed live bars yet' }, req);
        return sendJson(res, 200, {
          ok: true,
          elapsedMs: Date.now() - t0,
          session: {
            ...updated,
            frames: buildFormingFrameSnapshot() ? [...updated.frames, buildFormingFrameSnapshot()] : updated.frames
          }
        }, req);
      }
      if (!date) return sendJson(res, 400, { error: 'Missing session date' }, req);
      const updated = await recalculateSessionAsync(date, settings || {}, {
        includeWarmup: Boolean(includeWarmup),
        cvdSettings: cvdSettings || {}
      });
      if (persistCache && updated?.frames?.length >= 10) {
        if (!updated.date) updated.date = date;
        const cachePath = path.join(CACHE_DIR, `${date}.json`);
        fs.writeFileSync(cachePath, JSON.stringify(updated));
        if (typeof labSessionMemCache !== 'undefined') labSessionMemCache.delete(date);
      }
      return sendJson(res, 200, {
        ok: true,
        elapsedMs: updated.elapsedMs,
        summary: summarizeSession(date, updated, true),
        session: updated
      }, req);
    }

    if (p === '/api/presets' && req.method === 'GET') {
      const files = fs.existsSync(SETTINGS_DIR)
        ? fs.readdirSync(SETTINGS_DIR).filter(f => f.endsWith('.csv')).sort()
        : [];
      const presets = files.map(name => ({
        name,
        settings: parseSettingsCsv(path.join(SETTINGS_DIR, name))
      }));
      return sendJson(res, 200, { presets });
    }

    if (p === '/api/presets' && req.method === 'POST') {
      const body = await readBodyJson(req);
      const rawName = String(body.name || 'custom_preset').replace(/[^a-zA-Z0-9_\-.]/g, '_');
      const fileName = rawName.endsWith('.csv') ? rawName : rawName + '.csv';
      writeSettingsCsv(path.join(SETTINGS_DIR, fileName), body.settings || {});
      return sendJson(res, 200, { ok: true, name: fileName });
    }

    if (p === '/api/signallab' && req.method === 'GET') {
      return sendJson(res, 200, loadSignalLabData(), req);
    }

let labSessionMemCache = new Map();

function getUnifiedLabSessions() {
  const allSessions = [];
  for (const s of listSessions()) {
    if (!s.hasCache && !s.hasBars) continue;
    const cachePath = path.join(CACHE_DIR, `${s.date}.json`);
    let mtime = 0;
    try { mtime = fs.statSync(cachePath).mtimeMs; } catch {}
    const cached = labSessionMemCache.get(s.date);
    let sess = (cached && cached.mtime === mtime && mtime > 0) ? cached.sess : null;
    if (!sess) {
      sess = loadSession(s.date);
      if (sess?.frames?.length >= 10) {
        if (!sess.date) sess.date = s.date;
        if (mtime > 0) labSessionMemCache.set(s.date, { mtime, sess });
      }
    }
    if (sess?.frames?.length >= 10) allSessions.push(sess);
  }
  if (liveState.liveEngineSession?.frames?.length >= 5) {
    const ld = liveState.liveEngineSession.date;
    if (!allSessions.some(x => x.date === ld)) allSessions.push(liveState.liveEngineSession);
  }
  allSessions.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return allSessions;
}

    if (p === '/api/lab/matrix' && req.method === 'POST') {
      const body = await readBodyJson(req);
      const t0 = Date.now();
      const allSessions = getUnifiedLabSessions();
      const out = runLabMatrix(allSessions, body || {});
      return sendJson(res, 200, { ...out, elapsedMs: Date.now() - t0 }, req);
    }

    if (p === '/api/lab/detail' && req.method === 'POST') {
      const body = await readBodyJson(req);
      const allSessions = getUnifiedLabSessions();
      const out = runLabDetail(allSessions, body || {});
      return sendJson(res, 200, out, req);
    }

    if (p === '/api/lab/catalog' && req.method === 'GET') {
      return sendJson(res, 200, getLabCatalog(), req);
    }

    if (p === '/api/chart/signals' && req.method === 'POST') {
      const body = await readBodyJson(req);
      const { date, mode, defs } = body || {};
      let sess = null;
      if (mode === 'live' || date === 'LIVE') {
        sess = liveState.liveEngineSession;
      } else if (date) {
        sess = loadSession(date);
        if (sess && !sess.date) sess.date = date;
      }
      if (!sess?.frames?.length) return sendJson(res, 200, { matches: {} }, req);
      return sendJson(res, 200, evaluateChartSignals(sess, defs || []), req);
    }

    if ((p === '/api/lab/custom-test' || p === '/api/lab/discover' || p === '/api/lab/inspect-bar' || p === '/api/lab/optimize-addons') && req.method === 'POST') {
      const body = await readBodyJson(req);
      const t0 = Date.now();
      const allSessions = getUnifiedLabSessions();
      const out = p === '/api/lab/custom-test'
        ? runCustomComboTest(allSessions, body || {})
        : p === '/api/lab/discover'
          ? runComboDiscovery(allSessions, body || {})
          : p === '/api/lab/optimize-addons'
            ? runAutoAddOnOptimizer(allSessions, body || {})
            : inspectChartBar(allSessions, body || {});
      return sendJson(res, 200, { ...out, elapsedMs: Date.now() - t0 }, req);
    }

    if (p === '/api/reports/list' && req.method === 'GET') {
      const files = fs.existsSync(SESSION_REPORTS_DIR)
        ? fs.readdirSync(SESSION_REPORTS_DIR).filter(f => f.endsWith('-signals.csv')).sort()
        : [];
      const masterPath = path.join(REPORTS_DIR, 'all-signals-master.csv');
      return sendJson(res, 200, {
        reportsDir: REPORTS_DIR,
        masterExists: fs.existsSync(masterPath),
        masterPath,
        sessionFiles: files.map(f => ({ name: f, path: path.join(SESSION_REPORTS_DIR, f) }))
      });
    }

    if (p === '/api/reports/export' && req.method === 'POST') {
      const body = await readBodyJson(req);
      const target = String(body?.date || 'ALL');
      persistLiveSessionsToDisk();
      const exported = [];
      if (target === 'LIVE') {
        if (liveState.liveEngineSession) {
          const r = saveSessionSignalReport(liveState.liveEngineSession);
          if (r) exported.push(r);
        }
      } else if (target === 'ALL') {
        const all = listSessions();
        for (const s of all) {
          const sess = await loadSessionAsync(s.date);
          const r = saveSessionSignalReport(sess);
          if (r) exported.push(r);
        }
        if (liveState.liveEngineSession) {
          const r = saveSessionSignalReport(liveState.liveEngineSession);
          if (r) exported.push(r);
        }
      } else {
        const sess = await loadSessionAsync(target);
        const r = saveSessionSignalReport(sess);
        if (r) exported.push(r);
      }
      const master = rebuildMasterSignalReport();
      return sendJson(res, 200, { ok: true, exported, ...master }, req);
    }

    if (p === '/api/import/databento' && req.method === 'POST') {
      const body = await readBodyJson(req);
      const { filePath, symbol, runEngine = true } = body;
      if (!filePath) return sendJson(res, 400, { error: 'Missing filePath' });
      const conv = await convertDatabentoToRangeBars(filePath, ROOT, { symbol: symbol || null });
      const processed = [];
      if (runEngine) {
        for (const s of conv.sessions) {
          const ran = await recalculateSessionAsync(s.date, {}, { saveToCache: true, sourceLabel: `Databento TBBO (${conv.symbol})` });
          processed.push(summarizeSession(s.date, ran, true));
        }
      }
      return sendJson(res, 200, { ok: true, conversion: conv, sessions: processed }, req);
    }

    if (p === '/api/import/nt8' && req.method === 'POST') {
      const body = await readBodyJson(req);
      const { lastFile, bidFile, askFile, fromDate, toDate } = body;
      if (!lastFile || !fs.existsSync(lastFile)) {
        return sendJson(res, 400, { error: 'NinjaTrader .Last.txt file not found: ' + lastFile });
      }
      const sdFrom = fromDate || '2026-11-25';
      const sdTo = toDate || sdFrom;
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-nt8-import-'));
      const tmpOut = path.join(tmpDir, 'out.json');
      const tmpAudit = path.join(tmpDir, 'audit');
      const sp = findSettingsForDate(sdTo);
      const cliArgs = [
        '--ticks-last', lastFile,
        '--from-date', sdFrom,
        '--to-date', sdTo,
        '--realtime-from', sdTo,
        '--render-mode', 'none',
        '--compact',
        '--audit-dir', tmpAudit,
        '--out', tmpOut
      ];
      if (bidFile && fs.existsSync(bidFile)) cliArgs.push('--ticks-bid', bidFile);
      if (askFile && fs.existsSync(askFile)) cliArgs.push('--ticks-ask', askFile);
      if (sp) cliArgs.push('--settings', sp);

      try {
        await new Promise((resolve, reject) => {
          execFile(HOST_EXE, cliArgs, { maxBuffer: 128 * 1024 * 1024 }, err => (err ? reject(err) : resolve()));
        });
        const engine = JSON.parse(fs.readFileSync(tmpOut, 'utf8'));
        const byDate = new Map();
        for (const b of engine.bars || []) {
          if (!byDate.has(b.sessionDate)) byDate.set(b.sessionDate, []);
          byDate.get(b.sessionDate).push([
            b.epochMs, b.open, b.high, b.low, b.close, b.volume, b.delta, b.trades, b.footprint, b.maxDelta, b.minDelta
          ]);
        }
        const imported = [];
        for (const [d, rows] of byDate.entries()) {
          const outBars = path.join(ROOT, `NQ-${d.replaceAll('-', '')}-local-bars.json`);
          fs.writeFileSync(outBars, JSON.stringify({
            date: d, source: 'nt8-ticks', rangeTicks: 40,
            columns: ['epochMs', 'open', 'high', 'low', 'close', 'volume', 'delta', 'trades', 'footprint', 'maxDelta', 'minDelta'],
            rows
          }));
          if (d === sdTo) {
            const session = buildSessionFromHostOutput(d, engine, parseSettingsCsv(sp), 'NT8 Raw Ticks');
            sessionMemCache.set(d, session);
            fs.writeFileSync(path.join(CACHE_DIR, `${d}.json`), JSON.stringify(session));
            fs.writeFileSync(path.join(CACHE_DIR, `${d}.meta.json`), JSON.stringify(summarizeSession(d, session, true)));
          }
          imported.push({ date: d, bars: rows.length });
        }
        return sendJson(res, 200, { ok: true, imported });
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }

    // Static app files
    return serveStatic(req, res, p);
  } catch (err) {
    console.error('[BrainStudio Error]', p, err);
    return sendJson(res, 500, { error: err.message || String(err) });
  }
});

function handleNt8BridgeMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'hello') {
    liveState.mode = 'nt8-bridge';
    liveState.status = 'connected';
    liveState.systemName = 'NinjaTrader 8 Bridge';
    liveState.symbol = String(msg.symbol || 'NQ').trim();
    liveState.exchange = 'NT8';
    liveState.lastError = null;
    liveState.tickCount = 0;
    liveState.ticksPerSec = 0;
    liveState.closedBarsCount = 0;
    liveState.recentTickTimes = [];
    liveState.liveEngineSession = null;
    liveState.depthBids.clear();
    liveState.depthAsks.clear();
    liveState.depthEvents = 0;
    liveState.lastDomSnapshot = null;
    liveState.prevDomMap.clear();
    liveState.domChanges.clear();
    liveState.lastUpTarget = 0;
    liveState.lastDownTarget = 0;
    liveState.engineSyncedCount = 0;
    liveState.tapeBurstWindow = [];
    liveState.algoWaves = [];
    liveState.lastAlgoWaveMs = 0;
    liveState.lastSweepTriggerMs = 0;
    liveState.algoPressureDir = 0;
    liveState.algoWaveCount = 0;
    liveState.algoRadarText = 'ALGOS: NEUTRAL';
    liveState.activeL2EventDir = 0;
    liveState.activeL2EventText = '';
    liveState.l2EventExpiryMs = 0;
    liveState.prevNearBidVol = 0;
    liveState.prevNearAskVol = 0;
    liveState.nearBidFlowDelta = 0;
    liveState.nearAskFlowDelta = 0;
    liveState.lastDeltaWindowMs = 0;
    liveState.lockedSignals.clear();
    liveState.builder = new Range40VolumetricBuilder(40, Number(msg.tickSize) || 0.25);
    liveState.sessionDate = sessionDateOf(Date.now());
    startTickBroadcaster();
    broadcastSse('status', getLiveStatusPayload());
    return;
  }
  if (!liveState.builder) return;

  if (msg.type === 'histBar') {
    const ms = Number(msg.epochMs) || Date.now();
    const sd = sessionDateOf(ms);
    let rows = liveState.builder.sessions.get(sd);
    if (!rows) {
      rows = [];
      liveState.builder.sessions.set(sd, rows);
    }
    rows.push([
      ms,
      Number(msg.o),
      Number(msg.h),
      Number(msg.l),
      Number(msg.c),
      Number(msg.vol) || 0,
      Number(msg.delta) || 0,
      Number(msg.trades) || 1,
      Array.isArray(msg.fp) ? msg.fp : [],
      Number(msg.maxDelta) || 0,
      Number(msg.minDelta) || 0
    ]);
    liveState.builder.currentSession = sd;
    liveState.sessionDate = sd;
    liveState.closedBarsCount = rows.length;
    liveState.lastPrice = Number(msg.c) || liveState.lastPrice;
    return;
  }

  if (msg.type === 'histDone') {
    const sd = liveState.sessionDate;
    try { persistLiveSessionsToDisk(); } catch {}
    broadcastSse('status', getLiveStatusPayload());
    if (sd && (liveState.builder.sessions.get(sd)?.length || 0) > 0) {
      // Immediately push raw historical Volumetric bars (<50ms) so the chart draws at once
      // while the warm C# worker computes zones & signals asynchronously.
      broadcastSse('histBars', {
        sessionDate: sd,
        formingFrame: buildFormingFrameSnapshot(),
        dom: buildDomSnapshot(),
        session: buildQuickLiveSession(sd)
      });
      scheduleLiveEngineUpdate(sd);
    }
    return;
  }

  if (msg.type === 'bbo') {
    onLiveBbo(msg);
    return;
  }

  if (msg.type === 'depthBook') {
    if (!liveState.l2Enabled) return;
    liveState.depthBids.clear();
    liveState.depthAsks.clear();
    if (Array.isArray(msg.bids)) {
      for (const row of msg.bids) {
        const px = Number(row[0]), vol = Number(row[1]) || 0;
        if (px > 0 && vol > 0) liveState.depthBids.set(px, vol);
      }
    }
    if (Array.isArray(msg.asks)) {
      for (const row of msg.asks) {
        const px = Number(row[0]), vol = Number(row[1]) || 0;
        if (px > 0 && vol > 0) liveState.depthAsks.set(px, vol);
      }
    }
    liveState.depthEvents = Number(msg.events) || (liveState.depthEvents + 1);
    liveState.dirtyDepth = true;
    recordDomDeltas(liveState.lastPrice || ((liveState.bid + liveState.ask) * 0.5) || 0);
    return;
  }

  if (msg.type === 'depth') {
    if (!liveState.l2Enabled) return;
    const price = Number(msg.price);
    const vol = Number(msg.vol) || 0;
    const op = Number(msg.op);
    if (!(price > 0)) return;
    const book = msg.side === 1 ? liveState.depthBids : liveState.depthAsks;
    if (op === 2 || vol <= 0) book.delete(price);
    else book.set(price, vol);
    liveState.depthEvents++;
    liveState.dirtyDepth = true;
    recordDomDeltas(liveState.lastPrice || ((liveState.bid + liveState.ask) * 0.5) || price);
    return;
  }

  if (msg.type === 'trade') {
    if (msg.bid > 0 || msg.ask > 0) {
      onLiveBbo({ bid: Number(msg.bid) || 0, ask: Number(msg.ask) || 0, epochMs: msg.epochMs });
    }
    onLiveTrade({
      price: Number(msg.price),
      size: Number(msg.size),
      side: '',
      epochMs: Number(msg.epochMs) || Date.now()
    });
  }
}

const nt8BridgeServer = net.createServer(socket => {
  socket.setNoDelay(true);
  stopLiveFeed();
  liveState.nt8Socket = socket;
  let rx = '';

  socket.on('data', chunk => {
    rx += chunk.toString('utf8');
    let idx;
    while ((idx = rx.indexOf('\n')) >= 0) {
      const line = rx.slice(0, idx).trim();
      rx = rx.slice(idx + 1);
      if (!line) continue;
      try {
        handleNt8BridgeMessage(JSON.parse(line));
      } catch (e) {
        console.error('[NT8Bridge Parse Error]', e.message);
      }
    }
  });

  const cleanup = () => {
    if (liveState.nt8Socket === socket) {
      liveState.nt8Socket = null;
      if (liveState.mode === 'nt8-bridge') {
        stopLiveFeed();
      }
    }
  };
  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

nt8BridgeServer.on('error', err => {
  console.warn(`[NT8Bridge] TCP unavailable on 127.0.0.1:${NT8_BRIDGE_PORT}:`, err.message);
});

nt8BridgeServer.listen(NT8_BRIDGE_PORT, '127.0.0.1', () => {
  liveState.bridgeListening = true;
  console.log(`NinjaTrader 8 Live Bridge listening on 127.0.0.1:${NT8_BRIDGE_PORT}`);
});

server.listen(DEFAULT_PORT, HOST, () => {
  const mode = fs.existsSync(HOST_EXE) ? 'C# NT8 Host' : 'Pure-JS OrderFlow Engine';
  console.log(`OrderFlow Brain Studio running at http://${HOST}:${DEFAULT_PORT} (${mode})`);
  try { if (fs.existsSync(HOST_EXE)) ensureBrainWorker(); } catch {}
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    shutdownResearchBridge().finally(() => process.exit(0));
  });
}
