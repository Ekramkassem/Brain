const fs = require('node:fs');
const assert = require('node:assert/strict');
const { loadLocalTape, loadRules, loadStructureSettings } = require('./nq-brain-agreement.cjs');

const [barsFile, settingsFile, rulesFile, stackFile, outputFile] = process.argv.slice(2);
if (!outputFile) throw new Error('Usage: node nq-test-combined-replay.cjs <bars> <settings> <rules> <original-stack-output> <output>');

const stack = JSON.parse(fs.readFileSync(stackFile, 'utf8').replace(/^\uFEFF/, ''));
const { date, rows } = JSON.parse(fs.readFileSync(barsFile, 'utf8'));
assert.equal(stack.Summary.Session, date);
assert.equal(stack.StackFlags.length, rows.length);
const settings = loadStructureSettings(settingsFile);
const rules = loadRules(rulesFile);
const replay = loadLocalTape(barsFile, null, settings, null, rules, stack.StackFlags);
const bars = [...replay.byTime.values()].flat();
assert.equal(bars.length, rows.length);
assert.ok(bars.every(({profileLevels, tape, heavy, links, structureRead, localRegime, patterns, cvd, zones, context, candidates}) =>
  [profileLevels, tape, heavy, links, structureRead, localRegime, patterns, cvd, zones, context, candidates].every(value => value != null)));

const count = predicate => bars.filter(predicate).length;
const report = {
  date,
  bars: bars.length,
  level2: false,
  warmup: 'Session file only',
  source: { stack: 'Original C# indicator methods', otherLayers: 'Local reconstruction' },
  stackSettings: {
    ratio: settings.stackRatio, levels: settings.stackLevels, volume: settings.stackVolume,
    difference: settings.stackDifference, ignoreZero: settings.ignoreZero
  },
  stackEvents: stack.Summary.Events,
  structureEvents: count(bar => Boolean(bar.localMarkers.event)),
  zoneReactions: count(bar => Boolean(bar.localMarkers.reaction)),
  contextBars: count(bar => Boolean(bar.context.bull?.length || bar.context.bear?.length)),
  footprintPatternBars: count(bar => Boolean(bar.patterns.bull.pattern || bar.patterns.bear.pattern)),
  effortZoneBars: count(bar => Boolean(bar.zones.bullScore || bar.zones.bearScore)),
  signals: Object.fromEntries(Object.entries(replay.generated).map(([key, value]) => [key, value.length]))
};
fs.writeFileSync(outputFile, JSON.stringify({ ...report, signalEvents: replay.generated }));
console.log(JSON.stringify(report, null, 2));
