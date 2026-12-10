const fs=require('node:fs');
const readline=require('node:readline');
const path=require('node:path');

const stops=[6,8,10,12,16,19,22,26,30,35,40];
const targets=[4,6,8,12,15,19,22,26,30,35,40,45,50];
const latency=250, horizon=300000, oneTick=1, feeTicks=1;
const [indexFile,tickFile,output]=process.argv.slice(2);
if (require.main===module&&(!indexFile||!tickFile||!output))
  throw Error('Usage: node nq-test-tape-absorption.cjs <index> <Last.txt> <output.json>');

function configs(session,dir,agreement) {
  const report=JSON.parse(fs.readFileSync(path.join(dir,session.localReplay.tape.file),'utf8'));
  const {columns,rows}=JSON.parse(fs.readFileSync(path.join(dir,session.localReplay.bars),'utf8'));
  const tape=new Map(report.tape.events.map(event=>[event.epochMs,event]));
  const absorption=new Map(report.earlyAbsorption.events.map(event=>[event.epochMs,event]));
  const groups=new Map();
  const add=(name,time,side,bracket)=>{
    if(!side) return;
    if(!groups.has(name)) groups.set(name,[]);
    groups.get(name).push({time,side,bracket});
  };
  for(let i=0;i<rows.length;i++) {
    const time=rows[i][columns.indexOf('epochMs')];
    if(i>0&&time===rows[i-1][0]) continue;
    const a=absorption.get(time), t=tape.get(time), previous=tape.get(rows[i-1]?.[0]);
    const direction=a?.side==='Bull'?1:a?.side==='Bear'?-1:0;
    if(t?.response==='Progress') add('Tape progress',time,t.direction);
    if(t?.stallReclaimDirection) add('Tape stall reclaim',time,t.stallReclaimDirection);
    if(t?.response==='Stall') add('Fade tape stall',time,-t.direction);
    if(!direction) continue;
    add('Early absorption',time,direction);
    if(!t?.fast) add('Early absorption + no fast tape',time,direction);
    if(t?.fast) add('Early absorption + fast tape',time,direction);
    if(t?.response==='Progress'&&t.direction===direction) add('Early absorption + aligned tape progress',time,direction);
    if(t?.response==='Stall'&&t.direction===-direction) add('Early absorption + opposing tape stalls',time,direction);
    if(previous?.response==='Stall'&&previous.direction===-direction) add('Early absorption + prior opposing tape stalls',time,direction);
    if(t?.stallReclaimDirection===direction) add('Early absorption + tape stall reclaim',time,direction);
  }
  if(agreement) for(const [name,events] of [
    ['Brain ★ agreement',agreement.immediateEvents],['Brain deferred confirmation',agreement.deferredEvents]
  ]) for(const event of events??[]) add(name,Date.parse(event.time+'+02:00'),event.side,
    {stop:event.stop,target:event.target,name:event.name,votes:event.votes});
  const localBrain=path.join(dir,'NQ-'+session.date.replaceAll('-','')+'-local-brain-signals.json');
  if(fs.existsSync(localBrain)) {
    const signals=JSON.parse(fs.readFileSync(localBrain,'utf8'));
    for(const [name,events] of [['Local Brain ★ agreement',signals.stars],['Local Brain deferred confirmation',signals.deferred]])
      for(const event of events) add(name,Date.parse(event.time+'+02:00'),event.side,
        {stop:event.stop,target:event.target,name:event.name,votes:event.votes});
  }
  for(const signals of groups.values()) signals.sort((a,b)=>a.time-b.time);
  return {groups,timeLimit:rows.at(-1)[0],date:session.date};
}

function atOrAfter(times,t) {
  let lo=0,hi=times.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(times[mid]<t)lo=mid+1;else hi=mid;}
  return lo;
}

function outcomes(signal,quotes,timeLimit,holdMs=horizon) {
  const {time,side}=signal,{times,bids,asks}=quotes;
  if(time+latency+3000+holdMs>timeLimit) return null;
  const entry=atOrAfter(times,time+latency+1);
  if(entry===times.length||times[entry]>time+latency+3000) return null;
  const price=(side>0?asks[entry]:bids[entry])+side*oneTick;
  const take=[],stop=[];
  let gain=0,loss=0,exitValue=0,last=entry;
  const until=times[entry]+holdMs;
  for(let i=entry;i<times.length&&times[i]<=until;i++) {
    const move=((side>0?bids[i]:asks[i])-price)*side;
    while(gain<move&&gain<201) take[++gain]=i;
    while(loss< -move&&loss<160) stop[++loss]={i,move};
    exitValue=move;last=i;
  }
  // Require the export to extend past the horizon even if the final quote was quiet.
  if(times.at(-1)<until) return null;
  return {side,time,take,stop,last,exitValue,entry,price,bracket:signal.bracket,traceId:signal.traceId};
}

function score(rows,quotes,stopPoints,targetPoints,fills) {
  const result={trades:0,long:0,short:0,wins:0,tp:0,sl:0,timeout:0,net:0,gain:0,loss:0,drawdown:0};
  const {times}=quotes;
  let freeAfter=-Infinity,peak=0;
  for(const row of rows) {
    if(row.time<=freeAfter) continue;
    const stop=stopPoints??row.bracket?.stop,target=targetPoints??row.bracket?.target;
    if(!(stop>0&&target>0)) continue;
    const tp=row.take[target*4+1], sl=row.stop[stop*4];
    let pnl,exit,outcome;
    if(tp!==undefined&&(!sl||tp<sl.i)) {
      pnl=target*4-feeTicks;exit=tp;result.tp++;outcome='TP';
    } else if(sl) {
      pnl=sl.move-oneTick-feeTicks;exit=sl.i;result.sl++;outcome='SL';
    } else {
      pnl=row.exitValue-oneTick-feeTicks;exit=row.last;result.timeout++;outcome='TIME';
    }
    freeAfter=times[exit];
    result.trades++;result[row.side>0?'long':'short']++;
    pnl/=4;result.net+=pnl;
    if(fills) fills.push({signalTime:row.time,entryTime:times[row.entry],exitTime:times[exit],direction:row.side,
      entry:row.price/4,exit:row.price/4+row.side*(pnl+feeTicks/4),stop:row.price/4-row.side*stop,
      target:row.price/4+row.side*target,net:pnl,outcome,rule:row.bracket?.name,votes:row.bracket?.votes,
      ...(row.traceId!==undefined?{traceId:row.traceId}:{})});
    if(pnl>0){result.wins++;result.gain+=pnl;}
    else result.loss-=pnl;
    peak=Math.max(peak,result.net);result.drawdown=Math.max(result.drawdown,peak-result.net);
  }
  return result;
}

function aggregate(days) {
  const a={trades:0,long:0,short:0,wins:0,tp:0,sl:0,timeout:0,net:0,gain:0,loss:0};
  for(const day of days) for(const key of Object.keys(a)) a[key]+=day[key];
  return {...a,profitFactor:a.loss?a.gain/a.loss:null,average:a.trades?a.net/a.trades:null,
    winPct:a.trades?a.wins/a.trades*100:null,positiveDays:days.filter(day=>day.net>0).length,
    worstDay:Math.min(...days.map(day=>day.net))};
}

async function main() {
  const index=JSON.parse(fs.readFileSync(indexFile,'utf8'));
  const agreementFile=path.join(path.dirname(indexFile),'NQ-agreement-wire-reconciled-parity.json');
  const agreement=new Map(fs.existsSync(agreementFile)?JSON.parse(fs.readFileSync(agreementFile,'utf8')).results.map(day=>[day.date,day]):[]);
  const sessions=index.sessions.filter(s=>s.localReplay?.tape).map(s=>configs(s,path.dirname(indexFile),agreement.get(s.date)));
  const quotesByDay=new Map(sessions.map(s=>[s.date,{times:[],bids:[],asks:[]}]));
  for await(const line of readline.createInterface({input:fs.createReadStream(tickFile),crlfDelay:Infinity})) {
    const d=line.slice(0,8);if(!/^\d{8}$/.test(d)) continue;
    const [stamp,,bid,ask]=line.split(';');if(!(+bid>0&&+ask>+bid)) continue;
    const hour=+stamp.slice(9,11);
    const day=Date.UTC(+d.slice(0,4),+d.slice(4,6)-1,+d.slice(6,8));
    const key=new Date(day+(hour===23?86400000:0)).toISOString().slice(0,10);
    const quotes=quotesByDay.get(key);if(!quotes) continue;
    const time=day+hour*3600000+(+stamp.slice(11,13))*60000+(+stamp.slice(13,15))*1000+(+stamp.slice(16,19));
    if(time<quotes.times.at(-1)) throw Error('Export is out of time order for '+key);
    quotes.times.push(time);quotes.bids.push(Math.round(+bid*4));quotes.asks.push(Math.round(+ask*4));
  }
  const names=new Set(sessions.flatMap(s=>[...s.groups.keys()]));
  const results=[];
  for(const name of names) {
    const prepared=sessions.map(s=>{
      const quotes=quotesByDay.get(s.date);
      const signals=s.groups.get(name)??[];
      return {date:s.date,quotes,signals:signals.length,rows:signals.map(signal=>outcomes(signal,quotes,s.timeLimit)).filter(Boolean)};
    });
    const evaluate=(stop,target,includeFills=false)=>{
      const days=prepared.map(s=>{
        const fills=includeFills?[]:undefined;
        return {date:s.date,signals:s.signals,pathCount:s.rows.length,...score(s.rows,s.quotes,stop,target,fills),fills};
      });
      return {stop,target,full:aggregate(days),training:aggregate(days.slice(0,4)),validation:aggregate(days.slice(4)),days};
    };
    const candidates=stops.flatMap(stop=>targets.map(target=>evaluate(stop,target)));
    const qualified=candidates.filter(c=>c.training.trades>=20&&c.training.long>=5&&c.training.short>=5);
    qualified.sort((a,b)=>b.training.average-a.training.average||b.training.net-a.training.net);
    const selected=qualified[0];
    results.push({name,fixed:evaluate(12,19,true),selected:selected?evaluate(selected.stop,selected.target,true):null,
      matched:prepared.some(day=>day.rows.some(row=>row.bracket))?evaluate(null,null,true):null,candidates});
  }
  const run={status:'component-signals-only',method:{entries:'stamped bid/ask on Last trades',latency,horizon,feeTicks,
    adverseSlippageTicks:oneTick,onePositionAtATime:true,train:sessions.slice(0,4).map(s=>s.date),
    validation:sessions.slice(4).map(s=>s.date)},results};
  fs.writeFileSync(output,JSON.stringify(run));
  const dashboard={method:run.method,results:results.map(({name,fixed,selected,matched})=>({name,fixed,selected,matched}))};
  fs.writeFileSync(path.join(path.dirname(output),'nq-local-tape-study-data.js'),
    'window.nqLocalTapeStudy = '+JSON.stringify(dashboard)+';\n');
  for(const r of results) console.log(r.name,r.fixed.full.trades,r.fixed.full.net,
    r.selected?[r.selected.stop,r.selected.target,r.selected.training.net,r.selected.validation.trades,r.selected.validation.net]:null);
}
module.exports={configs,outcomes,score,aggregate};
if(require.main===module) main().catch(error=>{console.error(error);process.exitCode=1;});
