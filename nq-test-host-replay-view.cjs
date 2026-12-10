global.window = {};
require('./nq-local-replay-view-data.js');
const days = window.brainReplayDays;
const dates = Object.keys(days);
const d = days[dates[0]];
const errors = [];
for (const [date, day] of Object.entries(days)) {
  const barIndexes = new Set(day.frames.map(f => f.barIndex));
  const firstBar = Math.min(...barIndexes);
  const lastBar = Math.max(...barIndexes);
  if (firstBar <= -1) errors.push(`${date}: first frame barIndex ${firstBar} is not a real bar`);
  day.frames.forEach((f, i) => {
    if (!Array.isArray(f.bar) || f.bar.length !== 7) errors.push(`${date} frame ${i}: bad bar`);
    if (!Array.isArray(f.levels) || f.levels.length !== 4) errors.push(`${date} frame ${i}: bad levels`);
    if (!f.context || !Array.isArray(f.context.bull) || !Array.isArray(f.context.bear)) errors.push(`${date} frame ${i}: bad context`);
    if (!f.pattern?.bull || !f.pattern?.bear) errors.push(`${date} frame ${i}: bad pattern`);
    if (!Array.isArray(f.bands)) errors.push(`${date} frame ${i}: bad bands`);
    if (!Array.isArray(f.footprint)) errors.push(`${date} frame ${i}: bad footprint`);
    if (typeof f.analytical !== 'number') errors.push(`${date} frame ${i}: bad analytical`);
  });
  // Frames must be one per closed bar, in order: an event attributed one bar early or late
  // would otherwise fall between two frames and disappear from this check.
  for (let i = 1; i < day.frames.length; i++) {
    if (day.frames[i].barIndex !== day.frames[i - 1].barIndex + 1)
      errors.push(`${date} frame ${i}: barIndex ${day.frames[i].barIndex} does not follow ${day.frames[i - 1].barIndex}`);
  }
  if (day.coverage?.closedBars !== day.frames.length)
    errors.push(`${date}: coverage.closedBars ${day.coverage?.closedBars} != ${day.frames.length} frames`);

  // Marker attribution: every marker must belong to a displayed, realtime frame and to no
  // other bar. Markers used to be stamped with the previous bar (and -1 on the first realtime
  // bar) because OnMarketData ran while CurrentBar was still i - 1.
  const markersByBar = new Map();
  const markerCounts = { StopRun: 0, Sweep: 0, ZoneReaction: 0 };
  for (const f of day.frames) {
    if (!Array.isArray(f.markers)) { errors.push(`${date} frame ${f.barIndex}: bad markers`); continue; }
    if (f.markers.length) markersByBar.set(f.barIndex, f.markers);
    for (const m of f.markers) {
      if (!Array.isArray(m) || m.length !== 5 || typeof m[0] !== 'string' || Math.abs(m[1]) !== 1)
        errors.push(`${date} bar ${f.barIndex}: bad marker ${JSON.stringify(m)}`);
      if (m[0] in markerCounts) markerCounts[m[0]]++;
    }
  }
  for (const bar of markersByBar.keys()) {
    if (!barIndexes.has(bar)) errors.push(`${date}: markersByBar bar ${bar} is not a displayed frame`);
    if (bar <= -1) errors.push(`${date}: markersByBar bar ${bar} is before the first bar`);
    if (bar < firstBar) errors.push(`${date}: markersByBar bar ${bar} is below firstBar ${firstBar}`);
  }
  // The exported signal counts must equal the markers actually placed on frames.
  for (const [name, count] of Object.entries(markerCounts)) {
    const exported = day.signals?.[name === 'StopRun' ? 'stopRuns' : name === 'Sweep' ? 'sweeps' : 'zoneReactions'];
    if (exported !== count)
      errors.push(`${date}: signals ${name === 'StopRun' ? 'stopRuns' : name === 'Sweep' ? 'sweeps' : 'zoneReactions'} ${exported} != ${count} markers on frames`);
  }
  for (const kind of ['stack', 'effort', 'absorption', 'retest50', 'pocs', 'hvn']) {
    if (!Array.isArray(day.zones?.[kind])) errors.push(`${date}: missing zones.${kind}`);
  }
  for (const z of day.zones.stack ?? []) {
    if (!barIndexes.has(z.startBar) && z.startBar >= firstBar) errors.push(`${date}: stack startBar ${z.startBar} not a frame`);
    if (!(z.top > z.bottom)) errors.push(`${date}: stack zone top<=bottom`);
  }
  for (const z of day.zones.absorption ?? []) {
    if (!(z.top > z.bottom)) errors.push(`${date}: absorption zone top<=bottom`);
  }
  if (!Array.isArray(day.hvnHistograms)) errors.push(`${date}: bad hvnHistograms`);
  if (!Array.isArray(day.stopProfile)) errors.push(`${date}: bad stopProfile`);
  if (!Array.isArray(day.drawEvents)) errors.push(`${date}: bad drawEvents`);
  if (!day.coverage?.quoteSource) errors.push(`${date}: missing quoteSource`);
  const frameByTrace = new Map(day.frames.map(f => [f.traceId, f]));
  for (const [kind, list] of [['fills', day.fills ?? []], ['deferredFills', day.deferredFills ?? []]]) {
    const seenTrace = new Set();
    for (const fill of list) {
      if (!(fill.signalTime <= fill.entryTime && fill.entryTime <= fill.exitTime)) errors.push(`${date}: bad ${kind} times`);
      if (!fill.traceId || typeof fill.traceId !== 'string') {
        errors.push(`${date}: ${kind} missing traceId at ${fill.signalTime}`);
        continue;
      }
      if (!fill.traceId.startsWith(date + ':')) errors.push(`${date}: ${kind} traceId ${fill.traceId} belongs to another session`);
      const matchedFrame = frameByTrace.get(fill.traceId);
      if (!matchedFrame) errors.push(`${date}: ${kind} traceId ${fill.traceId} does not resolve to a frame`);
      else if (matchedFrame.bar[0] !== fill.signalTime) errors.push(`${date}: ${kind} traceId ${fill.traceId} frame time ${matchedFrame.bar[0]} != signalTime ${fill.signalTime}`);
      if (seenTrace.has(fill.traceId)) errors.push(`${date}: ${kind} duplicate traceId ${fill.traceId}`);
      seenTrace.add(fill.traceId);
    }
  }
}
const f = d.frames.find(x => x.event || x.reaction);
console.log('dates', dates);
console.log('frames', d.frames.length, 'fills', d.fills.length, 'zones', Object.fromEntries(Object.entries(d.zones).map(([k, v]) => [k, v.length])));
console.log('proposed frames', d.frames.filter(x => x.proposed).length, 'deferred frames', d.frames.filter(x => x.deferred).length);
console.log('event frames', d.frames.filter(x => x.event).length, 'reaction frames', d.frames.filter(x => x.reaction).length);
console.log('bands frames', d.frames.filter(x => x.bands.length).length, 'footprint frames', d.frames.filter(x => x.footprint.length).length);
console.log('hvn histograms', d.hvnHistograms.length, 'stop profile changes', d.stopProfile.length, 'draw events', d.drawEvents.length);
console.log('quote source', d.coverage.quoteSource, 'quote events', d.coverage.quoteEvents);
console.log('sample signal frame', JSON.stringify(f).slice(0, 600));
console.log('sample fill', JSON.stringify(d.fills[0]));
console.log('signals', JSON.stringify(d.signals));
console.log(errors.length ? 'ERRORS: ' + errors.slice(0, 10).join('\n') : 'all structural checks passed');

if (errors.length) process.exitCode = 1;
