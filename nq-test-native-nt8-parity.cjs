// Compares nq-local-replay-view-data.js directly against native NinjaTrader 8 ContextBrainReview exports
// (when available on the owner's machine at Documents\NinjaTrader 8\db\ContextBrainReview).
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { readQuotedCsv } = require('./nq-brain-agreement.cjs');
const index = require('./NQ-signal-lab-index.json');

const nt8Dir = process.argv[2] || path.join(os.homedir(), 'Documents', 'NinjaTrader 8', 'db', 'ContextBrainReview');
if (!fs.existsSync(nt8Dir)) {
  console.error('Native NT8 ContextBrainReview directory not found:', nt8Dir);
  process.exit(1);
}

global.window = {};
require('./nq-local-replay-view-data.js');
const days = window.brainReplayDays;

const fmtCairo = ms => new Date(ms + 7200000).toISOString().slice(0, 23);
const summary = {};

for (const session of index.sessions) {
  const day = days[session.date];
  if (!day || !session.brainRuns?.length) continue;
  const run = session.brainRuns.reduce((a, r) => (r.rows > a.rows ? r : a), session.brainRuns[0]);
  const csvPath = path.join(nt8Dir, run.filename);
  if (!fs.existsSync(csvPath)) continue;

  const nt8Rows = readQuotedCsv(csvPath);
  const hostByTime = new Map();
  for (const f of day.frames) {
    const k = fmtCairo(f.bar[0]);
    if (!hostByTime.has(k)) hostByTime.set(k, []);
    hostByTime.get(k).push(f);
  }

  let matched = 0, exactOhlc = 0, exactVolDelta = 0, exactRegime = 0, exactStructure = 0;
  let exactSignal = 0, exactScore = 0, exactAgree = 0, exactTapeFast = 0, exactPoc = 0, exactVwap = 0;
  const missingInHost = [];

  for (const nt of nt8Rows) {
    const k = nt.Time.slice(0, 23);
    const candidates = hostByTime.get(k) || [];
    const host = candidates.find(f => f.bar[4] === Number(nt.Close)) || candidates[0];
    if (!host) {
      missingInHost.push({ time: nt.Time, bar: nt.Bar, close: nt.Close, delta: nt.Delta });
      continue;
    }
    matched++;
    const [, o, h, l, c, v, d] = host.bar;
    if (o === Number(nt.Open) && h === Number(nt.High) && l === Number(nt.Low) && c === Number(nt.Close)) exactOhlc++;
    if (v === Number(nt.Volume) && d === Number(nt.Delta)) exactVolDelta++;
    if (host.regime === nt.Regime) exactRegime++;
    if ((host.structure || '') === (nt.StructureTag || '')) exactStructure++;
    if ((host.effortLabel || '') === (nt.Signal || '')) exactSignal++;
    if ((host.effortScore || 0) === Number(nt.Score || 0)) exactScore++;
    const hVotes = host.proposed?.votes >= 5 ? host.proposed.votes : 0;
    const hWin = host.proposed?.votes >= 5 ? (host.proposed.name || '') : '';
    if (hVotes === Number(nt.AgreementVotes || 0) && hWin === (nt.AgreementWinner || '')) exactAgree++;
    if (String(Boolean(host.tapeFast)) === String(nt.TapeFast === 'True')) exactTapeFast++;
    if (Math.abs((host.levels[0] || 0) - Number(nt.SessionPOC || 0)) < 0.01) exactPoc++;
    if (Math.abs((host.levels[3] || 0) - Number(nt.SessionVWAP || 0)) < 0.01) exactVwap++;
  }

  // Find host bars inside NT8 time window that are not in nt8Rows (to localize the +3 on 2026-11-25)
  const nt8Set = new Set(nt8Rows.map(r => r.Time.slice(0, 23)));
  const winStart = nt8Rows[0].Time.slice(0, 23);
  const winEnd = nt8Rows.at(-1).Time.slice(0, 23);
  const hostOnlyInWindow = [];
  for (const f of day.frames) {
    const k = fmtCairo(f.bar[0]);
    if (k >= winStart && k <= winEnd && !nt8Set.has(k)) {
      hostOnlyInWindow.push({ barIndex: f.barIndex, time: k, ohlc: f.bar.slice(1, 5), vol: f.bar[5], delta: f.bar[6] });
    }
  }

  summary[session.date] = {
    nt8Rows: nt8Rows.length,
    matched,
    exactOhlc,
    exactVolDelta,
    exactRegime,
    exactStructure,
    exactSignal,
    exactScore,
    exactAgree,
    exactTapeFast,
    exactPoc,
    exactVwap,
    missingInHostCount: missingInHost.length,
    hostOnlyInWindowCount: hostOnlyInWindow.length,
    missingInHostSample: missingInHost.slice(0, 5),
    hostOnlyInWindowSample: hostOnlyInWindow.slice(0, 5)
  };
}

fs.writeFileSync('NQ-native-nt8-parity-report.json', JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
