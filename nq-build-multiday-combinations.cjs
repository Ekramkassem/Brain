const fs=require('node:fs');
const path=require('node:path');
const readline=require('node:readline');
const {readQuotedCsv}=require('./nq-brain-agreement.cjs');
const {configs,outcomes,score,aggregate}=require('./nq-test-tape-absorption.cjs');

const [indexFile,reportsDir,tickFile,output]=process.argv.slice(2);
if(!output) throw Error('Usage: node nq-build-multiday-combinations.cjs <index> <reports> <Last.txt> <output.js>');
const time=stamp=>Date.parse(stamp+'+02:00');
const terms=name=>name.replace('Fast + acceleration 1.5x','Fast acceleration 1.5x').split(' + ');

function candidateFeatures(row,prior,side) {
  const key=side>0?'Bull':'Bear',dir=side>0?'Bull':'Bear';
  const yes=(r,k)=>['Both',dir].includes(r?.[k]);
  const s=new Set([row[key+'Pattern'],row.Regime,'All accepted']);
  const add=(name,valid)=>{if(valid)s.add(name);};
  const fast=row.TapeFast==='True';
  add('Agreeing delta',Math.sign(+row.Delta)===side);
  add('Opposing delta',Math.sign(+row.Delta)===-side);
  add('Brain aligned',+row.AllowedDirection===side);
  add('Brain opposite',+row.AllowedDirection===-side);
  add('Score 8+',+row[key+'Score']>=8);
  add('CVD points 3+',+row[key+'CvdPoints']>=3);
  add('Heavy absorption same bar',+row[side>0?'HeavyBid':'HeavyAsk']>0);
  add('Heavy absorption previous bar',+prior?.[side>0?'HeavyBid':'HeavyAsk']>0);
  add('Lightning agrees',yes(row,'SweepNow'));
  add('Lightning previous agrees',yes(row,'SweepPrior'));
  add('STOP same bar',Boolean(row.StopNow));
  add('STOP previous bar',Boolean(row.StopPrior));
  add('STOP then lightning',Boolean(row.StopPrior)&&yes(row,'SweepNow'));
  add('Fast tape',fast);
  add('Tape progress',row.TapeResponse==='Progress');
  add('Fast aligned progress',fast&&row.TapeResponse==='Progress'&&+row.TapeDirection===side);
  add('Fast directional stall',fast&&row.TapeResponse==='Stall'&&+row.TapeDirection===-side);
  add('Fast acceleration 1.5x',fast&&+row.TapeAcceleration>=1.5);
  add('Fast streak 2+',fast&&+row.TapeStreak>=2);
  add('Phase pace 1.8+',+row.PhaseRatio>=1.8);
  add('Tape low progress',row.TicksPer100Contracts!==''&&+row.TicksPer100Contracts<=2);
  add('Recorded BBO confirmed',row.BboStatus==='Confirmed');
  add('Recorded stall reclaim agrees',+row.StallReclaimDirection===side);
  add('Prior fast stall reclaimed',prior?.TapeFast==='True'&&prior.TapeResponse==='Stall'&&+prior.TapeDirection===-side&&
    (+row.Close-(+prior.High+Number(prior.Low))/2)*side>0);
  add('Known L2 target',(BigInt('0x'+(row[key+'FeaturesHex']||'0'))&8n)!==0n);
  for(const source of row[key+'Sources'].split(',').map(s=>s.trim()).filter(s=>s&&s!=='None'))s.add('Zone '+source);
  return s;
}

function getDay(session,indexDir,definitions) {
  const local=configs(session,indexDir);
  const boardRows=[];
  const run=[...session.brainRuns].sort((a,b)=>b.rows-a.rows)[0];
  const captured=run?readQuotedCsv(path.join(reportsDir,run.filename)).filter(row=>row.Time.startsWith(session.date+'T')):[];
  let prior;
  for(const row of captured) {
    const side=Math.sign(+row.Score),key=side>0?'Bull':'Bear';
    if(side&&row[key+'Decision']==='Eligible') {
      const set=candidateFeatures(row,prior,side);
      boardRows.push({time:time(row.Time),side,groups:definitions.filter(item=>item.parts.every(term=>set.has(term))).map(item=>item.id)});
    }
    prior=row;
  }
  const localRows=new Map();
  for(const [name,signals] of local.groups) for(const signal of signals) {
    const key=signal.time+':'+signal.side;
    const row=localRows.get(key)??{...signal,groups:[]};
    row.groups.push('local:'+name);
    localRows.set(key,row);
  }
  const fullBrainFile=path.join(indexDir,'NQ-'+session.date.replaceAll('-','')+'-local-brain-signals.json');
  if(fs.existsSync(fullBrainFile)) {
    const full=JSON.parse(fs.readFileSync(fullBrainFile,'utf8'));
    for(const candidate of full.candidates) {
      if(!candidate.features)continue;
      const set=new Set(candidate.features);
      const at=time(candidate.time),key=at+':'+candidate.side;
      const row=localRows.get(key)??{time:at,side:candidate.side,groups:[]};
      for(const item of definitions) if(item.parts.every(term=>set.has(term))) row.groups.push('model:'+item.id);
      localRows.set(key,row);
    }
  }
  const orderedLocal=[...localRows.values()].sort((a,b)=>a.time-b.time||b.side-a.side);
  return {...local,boardRows,localRows:orderedLocal,capturedEnd:captured.length?time(captured.at(-1).Time):null,
    reference:run?{first:run.firstChartTime,last:run.lastChartTime}:null,
    hasDepth:captured.some(row=>row.L2Fresh==='True')};
}

async function main() {
  const indexDir=path.dirname(indexFile);
  const index=JSON.parse(fs.readFileSync(indexFile,'utf8'));
  const html=fs.readFileSync(path.join(indexDir,'NQ-combination-dashboard.html'),'utf8');
  const grid=JSON.parse(html.match(/id="grid-data"[^>]*>([^<]*)/)[1]);
  const definitions=grid.groups.map(([name],i)=>({id:'board:'+i,name,parts:terms(name),source:'Brain reference'}));
  const days=index.sessions.filter(session=>session.localReplay?.tape).map(s=>getDay(s,indexDir,definitions));
  const quotes=new Map(days.map(day=>[day.date,{times:[],bids:[],asks:[]}]));
  for await(const line of readline.createInterface({input:fs.createReadStream(tickFile),crlfDelay:Infinity})) {
    if(!/^\d{8} /.test(line))continue;
    const [stamp,,bid,ask]=line.split(';');
    if(!(+bid>0&&+ask>+bid))continue;
    const hour=+stamp.slice(9,11);
    const midnight=Date.UTC(+stamp.slice(0,4),+stamp.slice(4,6)-1,+stamp.slice(6,8));
    const date=new Date(midnight+(hour===23?86400000:0)).toISOString().slice(0,10);
    const store=quotes.get(date);if(!store)continue;
    store.times.push(midnight+hour*3600000+(+stamp.slice(11,13))*60000+(+stamp.slice(13,15))*1000+(+stamp.slice(16,19)));
    store.bids.push(Math.round(+bid*4));store.asks.push(Math.round(+ask*4));
  }
  const groups=new Map(definitions.map(def=>[def.id,{...def,scenarios:{}}]));
  for(const def of definitions) {
    const unavailable=def.parts.some(term=>['Known L2 target','Recorded BBO confirmed','STOP same bar','STOP previous bar','STOP then lightning'].includes(term));
    groups.set('model:'+def.id,{...def,id:'model:'+def.id,source:'Local Brain',unavailable,scenarios:{}});
  }
  for(const day of days) for(const name of day.groups.keys())
    if(!groups.has('local:'+name)) groups.set('local:'+name,{id:'local:'+name,name,source:'Local replay',scenarios:{}});
  const scenarios=[{id:'5m',hold:300000},{id:'15m',hold:900000}];
  const tradePaths={};
  for(const scenario of scenarios) {
    const prepared=days.map(day=>{
      const store=quotes.get(day.date),matches=new Map(),paths=[];
      for(const [signals,end] of [[day.boardRows,day.capturedEnd],[day.localRows,day.timeLimit]]) {
        for(const signal of signals) {
          const bar=outcomes(signal,store,end,scenario.hold);
          if(!bar) continue;
          bar.pathId=paths.length;
          const {times}=store;
          paths.push([bar.time,bar.side,times[bar.entry],bar.price,times[bar.last],bar.exitValue,
            bar.take.slice(1).map(i=>[i,times[i]]),bar.stop.slice(1).map(hit=>[hit.i,times[hit.i],hit.move])]);
          for(const id of signal.groups) {
            const group=matches.get(id)??[];
            group.push(bar);matches.set(id,group);
          }
        }
      }
      (tradePaths[scenario.id]??={})[day.date]=paths;
      return {date:day.date,store,matches};
    });
    for(const group of groups.values()) {
      if(!prepared.some(day=>day.matches.has(group.id)))continue;
      const evaluate=(stop,target,withFills=false)=>{
        const stats=prepared.map(day=>{
          const fills=withFills?[]:undefined;
          return {date:day.date,...score(day.matches.get(group.id)??[],day.store,stop,target,fills),fills};
        });
        return {stop,target,days:stats,training:aggregate(stats.slice(0,4)),validation:aggregate(stats.slice(4))};
      };
      const settings=[];
      let best=null;
      for(const stop of grid.stops) for(const target of grid.targets) {
        const result=evaluate(stop,target);
        const {training:train,validation:check}=result;
        settings.push([stop,target,train.trades,train.net,check.trades,check.net,
          ...result.days.flatMap(day=>[day.trades,day.net])]);
        if(train.trades>=20&&train.long>=5&&train.short>=5&&(!best||train.average>best.training.average))best=result;
      }
      group.scenarios[scenario.id]={settings,paths:prepared.map(day=>(day.matches.get(group.id)??[]).map(row=>row.pathId)),
        baseline:evaluate(12,19,false),
        selected:best?evaluate(best.stop,best.target,false):null};
    }
  }
  const bundle={days:days.map(({date,reference,hasDepth})=>({date,reference,hasDepth})),scenarios,
    rowFields:['stop','target','trainingTrades','trainingNet','validationTrades','validationNet','dailyTradesAndNet'],
    groups:[...groups.values()],trainingDays:days.slice(0,4).map(day=>day.date)};
  const modeled=bundle.groups.filter(group=>group.source==='Local Brain');
  fs.writeFileSync(output,'window.nqMultidayCombinations = '+JSON.stringify({...bundle,
    groups:bundle.groups.filter(group=>group.source!=='Local Brain')}).replaceAll('<','\\u003c')+';\n');
  fs.writeFileSync(path.join(path.dirname(output),'nq-multiday-brain-model-data.js'),
    'window.nqMultidayBrainModel = '+JSON.stringify(modeled).replaceAll('<','\\u003c')+';\n');
  fs.writeFileSync(path.join(path.dirname(output),'nq-multiday-trade-paths.js'),
    'window.nqMultidayTradePaths = '+JSON.stringify(tradePaths)+';\n');
  const chartBars={};
  for(const day of index.sessions.filter(s=>s.localReplay?.bars)) {
    const bars=JSON.parse(fs.readFileSync(path.join(indexDir,day.localReplay.bars),'utf8'));
    chartBars[day.date]=bars.rows.map(row=>row.slice(0,7));
  }
  fs.writeFileSync(path.join(path.dirname(output),'nq-multiday-chart-bars.js'),
    'window.nqMultidayChartBars = '+JSON.stringify(chartBars)+';\n');
  for(const scenario of scenarios) {
    const active=bundle.groups.filter(group=>group.scenarios[scenario.id]);
    console.log(scenario.id,active.length,'with executable trades across',groups.size,'definitions');
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
