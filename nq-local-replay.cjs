const fs = require('node:fs');
const readline = require('node:readline');
const RangeBars = require('./nq-range-bars.cjs');

const [lastFile, referenceFile, output, barsOutput, replacementFile] = process.argv.slice(2);
if (!lastFile || !referenceFile || !output)
  throw Error('Usage: node nq-local-replay.cjs <Last.txt> <Brain research.csv> <parity.json> [bars.json] [replacement.json]');

const tick = value => Math.round(Number(value) * 4);
const dateOf = ms => new Date(ms).toISOString().slice(0,10);
const reference = [];
// Match the leading columns only. Later journal fields can contain quoted newlines.
for (const row of fs.readFileSync(referenceFile,'utf8').matchAll(/^"([^"\n]+)","(\d+)","([^"]+)","([^"]+)","([^"]+)","([^"]+)","([^"]+)","([^"]+)"/gm)) {
  const [, stamp, index, open, high, low, close, volume, delta] = row;
  if (!/^\d{4}-\d\d-\d\dT/.test(stamp)) continue;
  const time = Date.parse(stamp+'+02:00');
  if (Number.isFinite(time)) reference.push({time,index:+index,open:tick(open),high:tick(high),low:tick(low),close:tick(close),volume:+volume,delta:+delta});
}
if (!reference.length) throw Error('No reference bars found');

function compare(model) {
  let index=0, exact=0, within250=0, exactVolume=0, exactDelta=0;
  const differences=[];
  for (const expected of reference) {
    while (index<model.bars.length && model.bars[index].time<expected.time-250) index++;
    let matched=false;
    for(let i=index;i<model.bars.length && model.bars[i].time<=expected.time+250;i++){
      const actual=model.bars[i];
      if (!['open','high','low','close'].every(key=>actual[key]===expected[key])) continue;
      within250++;
      if(actual.time===expected.time) exact++;
      if(actual.volume===expected.volume) exactVolume++;
      if(actual.delta===expected.delta) exactDelta++;
      matched=true;
      if (model.mode==='range-boundary' && (actual.time!==expected.time || actual.volume!==expected.volume || actual.delta!==expected.delta))
        differences.push({expected,actual:brief(actual)});
      index=i+1;
      break;
    }
    if (!matched && model.mode==='range-boundary')
      differences.push({expected,nearby:model.bars.slice(Math.max(0,index-1),index+2).map(brief)});
  }
  return {split:model.mode,closedBars:model.bars.length,
    exactTimeAndOhlc:exact,ohlcWithin250ms:within250,alsoVolume:exactVolume,alsoDelta:exactDelta,differences};
}

function brief({time,open,high,low,close,volume,delta}) {
  return {time,open,high,low,close,volume,delta};
}

async function main() {
  const models=['touch','next-trade-beyond-range','range-boundary'].map(mode=>new RangeBars(mode));
  const date=dateOf(reference[0].time).replaceAll('-','');
  const start = Date.parse(dateOf(reference[0].time)+'T00:00:00Z');
  const prior = dateOf(start-86400000).replaceAll('-','');
  let rows=0,withBbo=0;
  const replacement=replacementFile?JSON.parse(fs.readFileSync(replacementFile,'utf8')):null;
  if(replacement&&(!Number.isFinite(replacement.start)||!Number.isFinite(replacement.end)||
    replacement.start>replacement.end||!replacement.trades.length||replacement.trades.some((row,index)=>
      row.length!==5||!row.every(Number.isFinite)||row[0]<replacement.start||row[0]>replacement.end||
      (index>0&&row[0]<replacement.trades[index-1][0])))) throw Error('Invalid replacement interval or trade stream');
  let replaced=0, inserted=false;
  function accept(time,last,bid,ask,volume) {
    if (!(last>0&&volume>0)) return;
    rows++;
    if(ask>bid&&bid>0) withBbo++;
    for(const model of models) model.accept(time,tick(last),tick(bid),tick(ask),volume);
  }
  for await (const line of readline.createInterface({input:fs.createReadStream(lastFile),crlfDelay:Infinity})) {
    if (!line.startsWith(date+' ') && !line.startsWith(prior+' 23')) continue;
    const [stamp,last,bid,ask,volume]=line.split(';');
    const time=Date.UTC(+stamp.slice(0,4),+stamp.slice(4,6)-1,+stamp.slice(6,8),+stamp.slice(9,11),+stamp.slice(11,13),+stamp.slice(13,15),+stamp.slice(16,19));
    if (time>(barsOutput ? start+23*3600000 : reference.at(-1).time+250)) break;
    if(replacement&&time>=replacement.start) {
      if(!inserted) {
        for(const trade of replacement.trades) accept(...trade);
        inserted=true;
      }
      if(time<=replacement.end){replaced++;continue;}
    }
    accept(time,+last,+bid,+ask,+volume);
  }
  if (!rows) throw Error('No Last data found for reference UTC day');
  const result={date:dateOf(reference[0].time),referenceChartOffset:'+02:00',referenceBars:reference.length,
    tradeRows:rows,tradeRowsWithBbo:withBbo,models:models.map(compare),brainSignals:'not-calculated',
    replacement:inserted?{source:replacement.source,removed:replaced,inserted:replacement.trades.length}:null};
  fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');
  if (barsOutput) {
    const model = models.at(-1);
    const rows = model.bars.map(({time,open,high,low,close,volume,delta,trades,levels,maxDelta,minDelta})=>{
      const footprint=[...levels].sort(([a],[b])=>a-b).map(([price,sizes])=>[price-low,...sizes]);
      if (footprint.reduce((sum,[,bid,unknown,ask])=>sum+bid+unknown+ask,0)!==volume ||
          footprint.reduce((sum,[,bid,,ask])=>sum+ask-bid,0)!==delta)
        throw Error('Footprint does not reconcile with bar totals');
      return [time,open/4,high/4,low/4,close/4,volume,delta,trades,footprint,maxDelta,minDelta];
    });
    fs.writeFileSync(barsOutput,JSON.stringify({date:result.date,status:'local-bars-only',
      columns:['epochMs','open','high','low','close','volume','delta','trades','footprint','maxDelta','minDelta'],
      footprintColumns:['ticksAboveLow','bidVolume','unclassifiedVolume','askVolume'],rows})+'\n');
  }
  console.log(result);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
