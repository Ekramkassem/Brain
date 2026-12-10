const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { loadLocalTape, loadRules, loadStructureSettings } = require('./nq-brain-agreement.cjs');
const { importTicks } = require('./nq-import-replay-ticks.cjs');
const { outcomes, score } = require('./nq-test-tape-absorption.cjs');
const index = require('./NQ-signal-lab-index.json');

const profiles = path.join(__dirname,'brain-replay-settings');
const checksum = filenames => {
  const hash=createHash('sha256');
  for(const name of filenames) hash.update(fs.readFileSync(name));
  return hash.digest('hex');
};
const rulesVersion=checksum(['OrderFlowContextBrain.cs','smartDeepEffortsNQ.cs','nq-brain-agreement.cjs',
  'nq-brain-tape.cjs','nq-brain-context-zones.cjs','Test-NqOriginalStackReplay.ps1',
  'BrainLocalVolumetricBar.cs','BrainLocalDrawing.cs'].map(file=>path.join(__dirname,file)));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-replay-'));
const days = {};
let priorProfile, priorRegime;
async function main() {
 try {
  const indexed = index.sessions.filter(day => day.localReplay && day.brainRuns.length);
  const args = process.argv.slice(2);
  const files = args.slice(0,3);
  const requested = args.slice(3);
  if(requested.some(date=>!/^\d{4}-\d{2}-\d{2}$/.test(date))) throw new Error('Enter dates as YYYY-MM-DD.');
  const sessions = requested.length?[...new Set(requested)].sort().map(date=>
    indexed.find(day=>day.date===date)??{date,brainRuns:indexed.at(-1).brainRuns,borrowedSettings:indexed.at(-1).date}):indexed;
  const raw = new Map();
  if (files.length && files.length !== 3) throw new Error('Expected three arguments: Last.txt Bid.txt Ask.txt');
  if (files.length) {
    await importTicks({Last:files[0],Bid:files[1],Ask:files[2]}, new Set(sessions.map(day=>day.date)), (day,quotes)=>{
      const file=path.join(temporary,day.date+'-bars.json');
      const quoteFile=path.join(temporary,day.date+'-quotes.json');
      fs.writeFileSync(file,JSON.stringify(day));
      fs.writeFileSync(quoteFile,JSON.stringify(quotes));
      raw.set(day.date,{file,quoteFile,summary:day.summary});
      console.log(day.date,JSON.stringify(day.summary));
    });
    const missing=sessions.filter(day=>!raw.get(day.date)?.summary.closedBars);
    if(missing.length) throw new Error('Missing complete range bars for '+missing.map(day=>day.date).join(', '));
  }
  for (const session of sessions) {
    const profileDate=session.borrowedSettings??session.date;
    const settingsFile=path.join(profiles,profileDate+'_settings.csv');
    const rulesFile=path.join(profiles,profileDate+'_agreement_rules.csv');
    const bars = raw.get(session.date)?.file ?? path.resolve(__dirname, session.localReplay.bars);
    const stackFile = path.join(temporary, session.date + '.json');
    execFileSync('pwsh', ['-NoProfile', '-File', path.join(__dirname, 'Test-NqOriginalStackReplay.ps1'),
      '-BarsPath', bars, '-SettingsPath', settingsFile, '-OutputPath', stackFile], { stdio: 'pipe' });
    const stack = JSON.parse(fs.readFileSync(stackFile, 'utf8'));
    const frames = [];
    const settings = loadStructureSettings(settingsFile);
    const runResult = loadLocalTape(bars, priorProfile, settings, priorRegime, loadRules(rulesFile),
      stack.StackFlags, (model, zones) => {
        const { bar, profileLevels, tape, context, proposed, deferred, localMarkers } = model;
        const bands = [];
        for (const [kind, list] of Object.entries(zones)) {
          if (kind === 'imbalance') continue;
          for (const zone of (Array.isArray(list) ? list : list ? [list] : [])) {
            if (Number.isFinite(zone.bottom) && Number.isFinite(zone.top) && zone.end == null)
              bands.push([kind, zone.side, zone.start, zone.bottom, zone.top]);
          }
        }
        frames.push({
          bar: [bar.epochMs, bar.open, bar.high, bar.low, bar.close, bar.volume, bar.delta],
          levels: [profileLevels.poc, profileLevels.vah, profileLevels.val, model.inputs.sessionVwap],
          profileShape:profileLevels.shape, profileExtremes:[profileLevels.poorHigh,profileLevels.poorLow],
          footprint:bar.footprint, cumulativeDelta:model.inputs.cvd,
          regime:model.localRegime.name, structure:model.structureRead.tag,
          pattern:model.patterns, heavy:model.heavy,
          bands, stackDraw:stack.StackDrawFrames[frames.length], event: localMarkers.event, reaction: localMarkers.reaction,
          context, speed: tape.tradesPerSecond, tapeResponse:tape.response, proposed, deferred
        });
      },stack.TapeFrames,stack.EffortFrames,stack.ProfileFrames);
    priorProfile = runResult.finalProfile;
    priorRegime = runResult.finalRegime;
    const fills=[];
    const quoteFile=raw.get(session.date)?.quoteFile;
    if(quoteFile) {
      const quotes=JSON.parse(fs.readFileSync(quoteFile,'utf8'));
      const picks=frames.filter(frame=>frame.proposed?.votes>=5).map(frame=>
        outcomes({time:frame.bar[0],side:frame.proposed.side,bracket:frame.proposed},quotes,quotes.times.at(-1))).filter(Boolean);
      score(picks,quotes,null,null,fills);
    }
    days[session.date] = { frames, fills, stack: stack.Events, coverage:raw.get(session.date)?.summary,
      settingsFrom:profileDate, settingsVersion:checksum([settingsFile,rulesFile]), rulesVersion, signals: Object.fromEntries(
      Object.entries(runResult.generated).map(([key, events]) => [key, events.length])) };
    console.log(session.date, frames.length, JSON.stringify(days[session.date].signals),fills.length+' fills');
  }
  const output=path.join(__dirname,'nq-local-replay-view-data.js');
  const staged=output+'.'+process.pid+'.tmp';
  try {
    fs.writeFileSync(staged,'window.brainReplayDays = '+JSON.stringify(days)+';\n');
    fs.renameSync(staged,output);
  } finally {
    if(fs.existsSync(staged)) fs.unlinkSync(staged);
  }
 } finally {
  for (const name of fs.readdirSync(temporary)) fs.unlinkSync(path.join(temporary, name));
  fs.rmdirSync(temporary);
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
