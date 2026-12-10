const fs = require('node:fs');
const {readTape,defaults:tapeSettings}=require('./nq-brain-tape.cjs');

// Mirror the bar inputs in OrderFlowContextBrain.OnBarUpdate, before the
// persistent zone and signal engines consume them.
function barInputs({open, high, low, close, volume, delta, footprint}, state) {
  const analysisVolume = Math.max(1, volume);
  const typical=(high+low+close)/3;
  state.typicalPriceVolume += typical*analysisVolume;
  state.typicalPriceSquaredVolume=(state.typicalPriceSquaredVolume??0)+typical*typical*analysisVolume;
  state.volume += analysisVolume;
  state.cvd += delta;
  state.cvdHistory.push(state.cvd);
  const range = Math.max(.25,high-low);
  let lowerVolume=0, upperVolume=0, peakVolume=0;
  let lowerPeak=0, upperPeak=0;
  let poc=low, lowerPrice=low, upperPrice=high;
  for (const [offset,bid,unknown,ask] of footprint) {
    const price=low+offset*.25;
    const total=bid+unknown+ask;
    if (total>peakVolume) { peakVolume=total; poc=price; }
    if (price<=low+.35*range) {
      lowerVolume+=total;
      if(total>lowerPeak) {lowerPeak=total; lowerPrice=price;}
    }
    if (price>=high-.35*range) {
      upperVolume+=total;
      if(total>upperPeak) {upperPeak=total; upperPrice=price;}
    }
  }
  const sessionVwap=state.typicalPriceVolume/state.volume;
  return {open,high,low,close,volume,delta,poc,lowerVolume,upperVolume,lowerPrice,upperPrice,
    sessionVwap,deviation:Math.sqrt(Math.max(0,state.typicalPriceSquaredVolume/state.volume-sessionVwap**2)),cvd:state.cvd,
    cvdChange3: state.cvdHistory.length>=4 ? state.cvd-state.cvdHistory.at(-4):null};
}

function earlyAbsorption(bar, previous, settings) {
  const lookback=settings.lookback;
  if (previous.length<lookback+2 || previous.length<5) return null;
  const volume=Math.max(1,bar.volume);
  const average=([...previous.slice(-19),bar]).reduce((sum,item)=>sum+Math.max(1,item.volume),0) /
    Math.min(previous.length+1,20);
  if(volume<average*settings.multiplier) return null;
  const recent=previous.slice(-lookback);
  const priorCvd=previous.at(-1).cvd;
  const range=bar.high-bar.low;
  if(bar.low<=Math.min(...recent.map(item=>item.low))+1 &&
    bar.lowerVolume/volume*100>=settings.clusterPercent &&
    (bar.cvd>Math.min(...recent.map(item=>item.cvd)) ||
      (bar.delta>=-15 && bar.cvd>=priorCvd-25)) &&
    bar.close>=bar.low+range*.28)
    return {side:'Bull',price:bar.low,zoneLow:bar.low,zoneHigh:Math.max(bar.low+1,bar.lowerPrice+1.5)};
  if(bar.high>=Math.max(...recent.map(item=>item.high))-1 &&
    bar.upperVolume/volume*100>=settings.clusterPercent &&
    (bar.cvd<Math.max(...recent.map(item=>item.cvd)) ||
      (bar.delta<=15 && bar.cvd<=priorCvd+25)) &&
    bar.close<=bar.high-range*.28) {
    const zoneLow=bar.upperPrice-1.5;
    return {side:'Bear',price:bar.high,zoneLow,zoneHigh:Math.max(bar.high,zoneLow+1)};
  }
  return null;
}

async function main() {
  const [barsFile, reportFile, outFile, markersFile]=process.argv.slice(2);
  if(!barsFile||!reportFile||!outFile) throw Error('Usage: node nq-brain-bar-inputs.cjs <local-bars.json> <research.csv> <comparison.json>');
  const {date,columns,rows}=JSON.parse(fs.readFileSync(barsFile,'utf8'));
  if (!columns.includes('footprint')) throw Error('Regenerate bar data with footprint output first');
  const state={typicalPriceVolume:0,volume:0,cvd:0,cvdHistory:[]};
  const byTime=new Map();
  const history=[];
  const absorptionEvents=[];
  const tapeEvents=[], tapeRates=[];
  let previousBar=null,previousTape=null;
  const settings={lookback:5,multiplier:1.25,clusterPercent:30};
  for(const row of rows) {
    const bar=Object.fromEntries(columns.map((key,index)=>[key,row[index]]));
    const features=barInputs(bar,state);
    features.tape=readTape(bar,previousBar,previousTape,tapeRates);
    previousBar=bar;
    previousTape=features.tape;
    if(features.tape.fast||features.tape.stallReclaimDirection)
      tapeEvents.push({epochMs:bar.epochMs,...features.tape});
    features.earlyAbsorption=earlyAbsorption(features,history,settings);
    if(features.earlyAbsorption)
      absorptionEvents.push({epochMs:bar.epochMs,...features.earlyAbsorption});
    history.push(features);
    if(!byTime.has(bar.epochMs)) byTime.set(bar.epochMs,[]);
    byTime.get(bar.epochMs).push(features);
  }
  const counts={reference:0,comparable:0,cvdChange3:0,sessionVwapWithinTick:0};
  const text=fs.readFileSync(reportFile,'utf8');
  const headerEnd=text.indexOf('\n');
  if(headerEnd<0) throw Error('Research journal has no records');
  const keys=text.slice(0,headerEnd).replace(/^\uFEFF/,'').trimEnd().split(',');
  const body=text.slice(headerEnd+1);
  const fields=['Open','High','Low','Close','Volume','Delta'];
  const keyFor=key=>keys.indexOf(key);
  const referenceMarkers=new Map(markersFile ? fs.readFileSync(markersFile,'utf8').split(/\r?\n/)
    .filter(Boolean).map(line=>{
      const fields=line.split(',').map(value=>value.replace(/^"|"$/g,''));
      if(fields[4]!=='Marker'||fields[6]!=='EarlyAbsorption') throw Error('Unexpected marker row');
      return [+fields[3],fields[5]];
    }):[]);
  const absorption={confirmed:0,missed:0,additional:0,uncomparedReference:0,local:0};
  const tape={numericComparisons:0,tradesPerSecondMatches:0,ratioComparisons:0,ratioMatches:0,
    responseMatches:0,fastConfirmed:0,fastMissed:0,fastAdditional:0};
  let lastReferenceBar=-1;
  for(const record of body.split(/\r?\n(?="\d{4}-\d\d-\d\dT)/)) {
    if(!record.startsWith('"'+date+'T')) continue;
    counts.reference++;
    const values=[...record.matchAll(/"((?:[^"]|"")*)"(?:,|\r?\n?$)/g)].map(m=>m[1]);
    if(values.length!==keys.length) throw Error('Invalid research row for '+values[0]);
    const barIndex=+values[keyFor('Bar')];
    lastReferenceBar=barIndex;
    const internal=byTime.get(Date.parse(values[0]+'+02:00'))?.find(bar=>
      fields.every(key=>bar[key.toLowerCase()]===+values[keyFor(key)]));
    const expectedSide=referenceMarkers.get(barIndex);
    if(!internal) {
      if(expectedSide) absorption.uncomparedReference++;
      continue;
    }
    counts.comparable++;
    const actualTape=internal.tape;
    const tapeRate=values[keyFor('TapeTradesPerSec')];
    if(tapeRate!==''&&actualTape.tradesPerSecond!==null) {
      tape.numericComparisons++;
      if(Math.abs(actualTape.tradesPerSecond-Number(tapeRate))<1e-6) tape.tradesPerSecondMatches++;
    }
    const ratio=values[keyFor('TapeRatio')];
    if(ratio!==''&&actualTape.ratio!==null) {
      tape.ratioComparisons++;
      if(Math.abs(actualTape.ratio-Number(ratio))<1e-6) tape.ratioMatches++;
    }
    if(actualTape.response===values[keyFor('TapeResponse')]) tape.responseMatches++;
    const referenceFast=values[keyFor('TapeFast')]==='True';
    if(referenceFast&&actualTape.fast) tape.fastConfirmed++;
    if(referenceFast&&!actualTape.fast) tape.fastMissed++;
    if(!referenceFast&&actualTape.fast) tape.fastAdditional++;
    const actualSide=internal.earlyAbsorption?.side;
    if(actualSide) absorption.local++;
    if(markersFile && expectedSide===actualSide && actualSide) absorption.confirmed++;
    if(markersFile && expectedSide && expectedSide!==actualSide) absorption.missed++;
    if(markersFile && actualSide && actualSide!==expectedSide) absorption.additional++;
    if(internal.cvdChange3===+values[keyFor('CvdChange3')]) counts.cvdChange3++;
    if(Math.abs(internal.sessionVwap-+values[keyFor('SessionVWAP')])<=.25) counts.sessionVwapWithinTick++;
  }
  const result={date,bars:rows.length,counts,earlyAbsorption:{settings,...absorption,
    referenceAvailable:Boolean(markersFile),lastReferenceBar,events:absorptionEvents},
    tape:{settings:tapeSettings,...tape,events:tapeEvents},agreementSignalsCompared:false};
  fs.writeFileSync(outFile,JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({date,...counts,earlyAbsorptionEvents:absorptionEvents.length,...absorption,tape}));
}
module.exports={barInputs,earlyAbsorption};
if(require.main===module) main().catch(error=>{console.error(error);process.exitCode=1;});
