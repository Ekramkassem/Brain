// Compares the standalone replay output against saved NinjaTrader references.
// Usage: node --max-old-space-size=8192 nq-test-reference-parity.cjs
const fs = require('node:fs');

global.window = {};
require('./nq-local-replay-view-data.js');
const days = window.brainReplayDays;
const index = require('./NQ-signal-lab-index.json');
const stackRef = require('./NQ-20261203-original-stack-replay.json');
const report = { sessions: {}, stack: null, signals: {}, limitations: [] };

// External reference values measured in NQ-standalone-test-report.md. These are not produced by
// this script, so a drift in any of them is a real regression, not a self-consistency artefact.
const failures = [];
const expect = (label, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    failures.push(`FAIL ${label}: expected ${JSON.stringify(expected)}, actual ${JSON.stringify(actual)}`);
};

const tod = t => { const s = String(t); return s.includes('T') ? s.slice(11, 23) : s.slice(0, 12); };
for (const session of index.sessions) {
  const day = days[session.date];
  if (!day) continue;
  const run = session.brainRuns.reduce((a, r) => (r.rows > a.rows ? r : a), session.brainRuns[0] || { rows: 0 });
  if (!run || !run.rows) continue;
  const first = tod(run.firstChartTime), last = tod(run.lastChartTime);
  // Chart times are Cairo local; the reference window is also chart local, so compare on local time.
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const local = ms => { const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x => [x.type, x.value])); return `${p.hour === '24' ? '00' : p.hour}:${p.minute}:${p.second}`; };
  const hostWindow = day.frames.filter(f => { const t = local(f.bar[0]); return t >= first.slice(0, 8) && t <= last.slice(0, 8); });
  report.sessions[session.date] = {
    nt8ResearchRows: run.rows,
    nt8Window: first + ' - ' + last,
    hostBarsInWindow: hostWindow.length,
    barCountDiff: hostWindow.length - run.rows,
    indexMatchedOverReference: session.localReplay?.matchedBars != null ? session.localReplay.matchedBars + '/' + session.localReplay.referenceBars : null
  };
}

// NT8 window bar counts: six sessions match exactly, 2026-11-25 is the documented +3.
const nt8Rows = { '2026-11-25': 7159, '2026-11-26': 94, '2026-11-27': 319, '2026-11-30': 233, '2026-12-01': 123, '2026-12-02': 108, '2026-12-03': 132 };
for (const session of index.sessions) {
  const s = report.sessions[session.date];
  if (!s) continue;
  expect(`sessions.${session.date}.barCountDiff`, s.barCountDiff, session.date === '2026-11-25' ? 3 : 0);
  if (session.date in nt8Rows) expect(`sessions.${session.date}.nt8ResearchRows`, s.nt8ResearchRows, nt8Rows[session.date]);
}

// Stack event timing vs the saved original-C# stack replay (Dec 3).
// StackFlags holds per-bar event bits (1 = bull stack detected, 2 = bear), not the
// persistent active state, so compare the bars where a zone starts, per side.
const dec3 = days['2026-12-03'];
if (dec3 && stackRef.StackFlags) {
  const hostEvents = new Map(); // session-local bar -> bitmask of zones started there
  const base = dec3.frames[0]?.barIndex ?? 0;
  for (const frame of dec3.frames) {
    for (const band of frame.bands || []) {
      if (band[0] !== 'Stack') continue;
      const start = band[2] - base;
      if (!(start >= 0) || start > frame.barIndex - base) continue;
      const mask = hostEvents.get(start) || 0;
      hostEvents.set(start, mask | (band[1] > 0 ? 1 : 2));
    }
  }
  const refBars = [];
  stackRef.StackFlags.forEach((flag, i) => { if (flag) refBars.push([i, flag]); });
  let matchedBull = 0, matchedBear = 0, missedBull = 0, missedBear = 0, extraBars = 0;
  for (const [i, flag] of refBars) {
    const host = hostEvents.get(i) || 0;
    if ((flag & 1) && (host & 1)) matchedBull++; else if (flag & 1) missedBull++;
    if ((flag & 2) && (host & 2)) matchedBear++; else if (flag & 2) missedBear++;
  }
  for (const [i] of hostEvents) if (!(stackRef.StackFlags[i] || 0)) extraBars++;
  const bothBits = refBars.filter(([, flag]) => flag === 3).map(([i]) => i);
  report.stack = {
    referenceEventBars: refBars.length,
    hostEventBars: [...hostEvents.values()].filter(v => v).length,
    matchedBull, matchedBear, missedBull, missedBear, hostOnlyBars: extraBars,
    referenceBullBars: stackRef.StackFlags.filter(f => f & 1).length,
    referenceBearBars: stackRef.StackFlags.filter(f => f & 2).length,
    referenceBothBitBars: bothBits,
    referencePerSideOccurrences: stackRef.StackFlags.filter(f => f & 1).length + stackRef.StackFlags.filter(f => f & 2).length,
    note: 'Reference = NQ-20261203-original-stack-replay.json from the original C# stack functions; host = first bar each Stack band appears, per side. The 145 + 140 = 285 per-side occurrences fall on 277 distinct bars because 8 bars carry both bits; 277 is the correct distinct-bar count.'
  };
  expect('stack.referenceEventBars', report.stack.referenceEventBars, 277);
  expect('stack.hostEventBars', report.stack.hostEventBars, 277);
  expect('stack.matchedBull', report.stack.matchedBull, 145);
  expect('stack.matchedBear', report.stack.matchedBear, 140);
  expect('stack.missedBull', report.stack.missedBull, 0);
  expect('stack.missedBear', report.stack.missedBear, 0);
  expect('stack.hostOnlyBars', report.stack.hostOnlyBars, 0);
  expect('stack.referenceBullBars', report.stack.referenceBullBars, 145);
  expect('stack.referenceBearBars', report.stack.referenceBearBars, 140);
  expect('stack.referenceBothBitBars', report.stack.referenceBothBitBars, [162, 282, 384, 605, 987, 1275, 2383, 2788]);
} else {
  failures.push('stack: NQ-20261203-original-stack-replay.json or the 2026-12-03 session is missing');
}

// Bar-by-bar field parity vs a saved local-bars reference (2026-11-25).
// The reference is the JS bar builder, not NinjaTrader, but it is the only saved
// per-bar record (timestamp, OHLC, volume, delta, trades, footprint, maxDelta, minDelta).
report.barFields = null;
try {
  const barRef = require('./NQ-20261125-local-bars.json');
  const day = days[barRef.date];
  if (day && Array.isArray(barRef.rows)) {
    const fields = ['epochMs', 'open', 'high', 'low', 'close', 'volume', 'delta'];
    const match = Object.fromEntries(fields.map(f => [f, 0]));
    let footprintMatch = 0, compared = 0;
    const n = Math.min(barRef.rows.length, day.frames.length);
    for (let i = 0; i < n; i++) {
      const ref = barRef.rows[i], bar = day.frames[i].bar;
      const live = [bar[0], bar[1], bar[2], bar[3], bar[4], bar[5], bar[6]];
      fields.forEach((f, k) => { if (ref[k] === live[k]) match[f]++; });
      if (JSON.stringify(ref[8]) === JSON.stringify(day.frames[i].footprint)) footprintMatch++;
      compared++;
    }
    const refTs = barRef.rows.map(r => r[0]);
    report.barFields = {
      session: barRef.date,
      referenceRows: barRef.rows.length,
      hostFrames: day.frames.length,
      compared,
      matches: match,
      footprintMatches: footprintMatch,
      duplicateTimestampsInReference: refTs.length - new Set(refTs).size,
      extraHostFrames: day.frames.length - barRef.rows.length,
    note: 'Compared positionally because the reference contains 4 duplicate timestamps; the host has one extra final session-close bar the JS reference never flushes. Reference is the JS builder, not NinjaTrader.'
  };
    expect('barFields.referenceRows', report.barFields.referenceRows, 8609);
    expect('barFields.compared', report.barFields.compared, 8609);
    expect('barFields.footprintMatches', report.barFields.footprintMatches, 8609);
    for (const field of fields) expect(`barFields.matches.${field}`, report.barFields.matches[field], 8609);
    expect('barFields.extraHostFrames', report.barFields.extraHostFrames, 1);
    expect('barFields.duplicateTimestampsInReference', report.barFields.duplicateTimestampsInReference, 4);
  } else {
    failures.push('barFields: 2026-11-25 reference rows or replay frames are missing');
  }
} catch (e) {
  report.barFields = { error: String(e.message) };
  failures.push(`barFields: comparison did not run: ${e.message}`);
}

// Signal counts vs the saved local-brain reference (reconstruction, not NinjaTrader).
report.signals = {};
for (const session of index.sessions) {
  const ref = session.localReplay?.brain;
  const day = days[session.date];
  if (!ref || !day) continue;
  report.signals[session.date] = {
    reference: { candidates: ref.candidates, proposals: ref.proposals, stars: ref.stars, deferred: ref.deferred },
    host: day.signals,
    deltas: day.signals ? {
      proposals: day.signals.proposals - ref.proposals,
      stars: day.signals.stars - ref.stars,
      deferred: day.signals.deferred - ref.deferred
    } : null,
    referenceIsNinjaTrader: false
  };
}

report.limitations = [
  'Saved brain signal counts come from the local JS reconstruction, not from NinjaTrader; they are a cross-check only.',
  'Separate Bid/Ask exports exist only for 2026-11-27 (from 00:00) and 2026-12-02 (to 16:11). Head/tail segments and the other five sessions use the BBO embedded in Last, labelled per session in coverage.quoteSource.',
  'Level 2 outputs (live depth shading, DOM changes, full DOM ladder, heatmap, iceberg and wall markers) are unavailable: the exports contain trades and quotes only. Stop Profile is NOT in this group - the original fills it from trade ticks in OnMarketData.',
  'The NT8 research CSV rows cover partial sessions; the window comparison counts host bars inside the same time window. The 2026-11-25 +3 difference cannot be localized because NT8 per-bar records are absent.',
  'The saved stack replay covers one session (2026-12-03).',
  'Timestamp assumption: exports carry millisecond stamps; equal timestamps are ordered Bid, Ask, Last, and bars use the last trade stamp.'
];
fs.writeFileSync('NQ-reference-parity-report.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report.sessions, null, 1));
console.log('stack', JSON.stringify(report.stack));
for (const [d, s] of Object.entries(report.signals)) console.log(d, 'ref', JSON.stringify(s.reference), 'host', JSON.stringify(s.host), 'delta', JSON.stringify(s.deltas));

// Signal counts against the local JS reconstruction are intentionally NOT asserted: that
// reference is not NinjaTrader and differs by nature, so it stays a report only.
if (failures.length) {
  console.log('\nREFERENCE PARITY ASSERTIONS FAILED:');
  for (const f of failures) console.log('  ' + f);
  process.exitCode = 1;
} else {
  console.log('\nreference parity assertions passed (NT8 window counts, stack 277/277, 8,609-bar fields)');
}
