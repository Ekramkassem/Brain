{
const raw=JSON.parse(el('grid-data').textContent);
const options=raw.groups.map(([n])=>n);
el('gridNames').replaceChildren(...options.map(n=>{const o=document.createElement('option');o.value=n;return o;}));
const cols=[['name','تركيبة الإشارات'],['stop','الستوب'],['target','الهدف'],['n','صفقات تاريخية'],['perDay','صفقات / يوم محاكاة'],['pre','قبل نيويورك'],['ny','نيويورك'],['tp','أهداف'],['sl','ستوبات'],['timeout','زمني'],['winPct','الربح %'],['net','الصافي'],['mean','نقطة / صفقة'],['dd','التراجع العائم'],['pf','معامل الربح'],['pass','حقق %'],['fail','حد الخسارة %'],['open','انتهى %']];
let grid=[], col='net', desc=true, page=0, shown=null, generation=0, running=false;
let raceOutcome='all', racePage=0, building=false;
const pageSize=18;
function value(r,k){return r[k]??-Infinity;}

const filterFields=new Map();
let ranges=[],nameFilter='',filteredRows=null;
const percentages=new Set(['winPct','pass','fail','open']);
const signed=new Set(['net','mean']);
function installFilters(){
 for(const [key,title] of cols){
  if(key==='name')continue;
  const field=document.createElement('fieldset'),legend=document.createElement('legend');
  legend.textContent=title;field.append(legend);
  const inputs=['أدنى','أقصى'].map(label=>{
   const wrap=document.createElement('label'),input=document.createElement('input');
   wrap.textContent=label;input.type='number';input.step='any';input.placeholder='بدون حد';
   input.setAttribute('aria-label',label+' '+title);
   if(!signed.has(key))input.min='0';
   if(percentages.has(key))input.max='100';
   wrap.append(input);field.append(wrap);return input;
  });
  filterFields.set(key,inputs);el('gridFilterFields').append(field);
 }
}
function applyFilters(event){
 event?.preventDefault();
 const next=[];
 for(const [key,[min,max]] of filterFields){
  if(!min.validity.valid||!max.validity.valid){
   el('gridFilterStatus').textContent='راجع قيمة '+min.getAttribute('aria-label')+' أو '+max.getAttribute('aria-label')+'.';
   return;
  }
  const lo=min.value===''?-Infinity:min.valueAsNumber;
  const hi=max.value===''?Infinity:max.valueAsNumber;
  if(lo>hi){el('gridFilterStatus').textContent=min.getAttribute('aria-label')+' لازم يكون أقل من أو يساوي الحد الأقصى.';return;}
  if(min.value!==''||max.value!=='')next.push([key,lo,hi]);
 }
 ranges=next;nameFilter=el('gridFilterName').value.trim().toLowerCase();
 page=0;racePage=0;draw();
}
function resetFilters(){
 el('gridFilterForm').reset();applyFilters();
}
function displayed(){
 if(!filteredRows){
  filteredRows=!ranges.length&&!nameFilter?grid:[];
  if(ranges.length||nameFilter)for(const row of grid){
   if(nameFilter&&!row.name.toLowerCase().includes(nameFilter))continue;
   if(ranges.every(([key,min,max])=>Number.isFinite(row[key])&&row[key]>=min&&row[key]<=max))filteredRows.push(row);
  }
 }
 return filteredRows;
}
function draw(){
 filteredRows=null;
 const rows=[...displayed()].sort((a,b)=>{const x=value(a,col),y=value(b,col);return x===y?0:(x>y?1:-1)*(desc?-1:1);});
 const header=document.createElement('tr');
 for(const [key,title] of cols){
  const th=document.createElement('th'),button=document.createElement('button');
  button.type='button';button.textContent=title+(key===col?(desc?' ↓':' ↑'):' ↕');
  button.onclick=()=>{desc=key===col?!desc:true;col=key;page=0;draw();};
  th.setAttribute('aria-sort',key===col?(desc?'descending':'ascending'):'none');
  th.append(button);header.append(th);
 }
 el('matrixHead').replaceChildren(header);
 el('matrixRows').replaceChildren(...rows.slice(page*pageSize,(page+1)*pageSize).map(r=>{
  const line=tr(cols.map(([k])=>r[k]==null?'—':typeof r[k]==='number'?String(+r[k].toFixed(2)):r[k]));
  const button=document.createElement('button');
  button.textContent=r.name;button.onclick=()=>open(r);
  line.firstChild.replaceChildren(button);line.onclick=e=>{if(e.target!==button)open(r);};
  if(r===shown)line.className='chosen';
  return line;
 }));
 el('prevMatrix').disabled=page===0;el('nextMatrix').disabled=(page+1)*pageSize>=rows.length;
 const missingSimulation=ranges.some(([key])=>['pass','fail','open','perDay'].includes(key))&&!grid.some(r=>r.pass!=null);
 el('gridFilterStatus').textContent=rows.length.toLocaleString()+' مطابق من '+grid.length.toLocaleString()+(missingSimulation?' · احسب Monte Carlo عشان فلتر نتائج التمويل يشتغل.':'');
 el('matrixPage').textContent=(page+1)+' / '+Math.max(1,Math.ceil(rows.length/pageSize))+' · '+rows.length+' إعداد';
 chart();
}
function path(rows,si,ti,collect=false){
 const result=[],fills=[];let end=-1,net=0,high=0,drawdown=0,wins=0,tp=0,sl=0,timeout=0,gain=0,loss=0,pre=0,ny=0;
 for(const [start,phase,last,stops,targets,adverse,meta] of rows){
  if(start<=end)continue;
  const stop=stops[si],target=targets[ti];
  let pnl,reason;
  if(target&&(!stop||target<stop[0])){end=target;pnl=raw.targets[ti]*4-1;reason="TP";tp++;}
  else if(stop){[end,pnl]=stop;reason="SL";sl++;}
  else{[end,pnl]=last;reason="TIME";timeout++;}
  let a=0;while(a<adverse.length&&adverse[a]<=end)a++;
  const worst=Math.min(pnl,-a-2);result.push([pnl,worst,phase]);if(phase===0)pre++;else ny++;

  if(collect&&meta){
   const [signalBar,direction,entryTicks,entryTime,timeClose,stopTimes,targetTimes]=meta;
   const exitTime=reason==='TP'?targetTimes[ti]:reason==='SL'?stopTimes[si]:timeClose;
   fills.push({number:fills.length+1,signalBar,direction,entryTime,exitTime,
    entry:entryTicks/4,exit:(entryTicks+direction*(pnl+1))/4,
    stop:entryTicks/4-direction*raw.stops[si],target:entryTicks/4+direction*raw.targets[ti],
    outcome:reason,net:pnl/4,mae:-worst/4});
  }
  drawdown=Math.max(drawdown,high-net-worst);
  net+=pnl;high=Math.max(high,net);
  if(pnl>0){gain+=pnl;wins++;}else loss-=pnl;
 }
 const n=result.length;
 return {stop:raw.stops[si],target:raw.targets[ti],n,net:net/4,mean:n?net/(4*n):null,dd:drawdown/4,
  pre,ny,tp,sl,timeout,winPct:n?100*wins/n:null,pf:loss?gain/loss:null,trades:result,fills};
}
const yieldUI=()=>new Promise(resolve=>setTimeout(resolve,0));
async function rebuild(){
 const token=++generation;
 running=false;building=true;el('cancelMatrix').disabled=true;grid=[];page=0;shown=null;racePage=0;
 el('runMatrix').disabled=true;el('outcomeDetail').textContent='';
 const all=el('gridScope').value==='all',period=+el('gridPeriod').value;
 el('gridGroup').disabled=all;
 const groups=all?raw.groups:raw.groups.filter(([n])=>n.toLowerCase()===el('gridGroup').value.trim().toLowerCase());
 if(!groups.length){building=false;el('matrixStatus').textContent='اختار اسم تركيبة من القائمة.';draw();return;}
 const cached=new Map(), next=[];
 let paint=performance.now(), done=0;
 for(const [name,ids] of groups){
  const filtered=period===-1?ids:ids.filter(i=>raw.paths[i][1]===period), key=filtered.join(',');
  let templates=cached.get(key);
  if(!templates){
   const rows=filtered.map(i=>raw.paths[i]);
   templates=raw.stops.flatMap((_,si)=>raw.targets.map((_,ti)=>{
    const {trades,fills,...stats}=path(rows,si,ti);
    return {...stats,rows,si,ti};
   }));
   cached.set(key,templates);
  }
  for(const base of templates)next.push({name,base,...base});
  done++;
  if(performance.now()-paint>24){
   el('matrixStatus').textContent='تجهيز '+done.toLocaleString()+' / '+groups.length.toLocaleString()+' تركيبة';
   await yieldUI();if(token!==generation)return;paint=performance.now();
  }
 }
 if(token!==generation)return;
 grid=next;building=false;el('runMatrix').disabled=false;
 el('matrixStatus').textContent=groups.length.toLocaleString()+' تركيبة × '+(raw.stops.length*raw.targets.length)+' إعداد = '+grid.length.toLocaleString();
 draw();
}
function rowTrades(r){return r.trades??path(r.rows,r.si,r.ti).trades;}

let replayFrame=null,replayFills=[],tradeIndex=0;
const localClock=t=>new Date(t+7200000).toISOString().slice(11,23);
function sendTrade(){
 if(!replayFrame?.contentWindow||!replayFills[tradeIndex])return;
 replayFrame.contentWindow.postMessage({type:'brain-replay-trade',trade:replayFills[tradeIndex]},'*');
}
function showTrade(i){
 if(!replayFills.length)return;
 tradeIndex=Math.max(0,Math.min(replayFills.length-1,i));
 const t=replayFills[tradeIndex];
 el('tradePicker').value=String(tradeIndex);
 el('tradePrev').disabled=tradeIndex===0;el('tradeNext').disabled=tradeIndex+1===replayFills.length;
 const exitName={TP:'هدف',SL:'ستوب',TIME:'إغلاق زمني'}[t.outcome];
 el('tradePrices').textContent=(t.direction>0?'شراء':'بيع')+' · دخول '+fmt(t.entry)+' عند '+localClock(t.entryTime)+
   ' · SL '+fmt(t.stop)+' · TP '+fmt(t.target)+' · '+exitName+' '+fmt(t.exit)+' عند '+localClock(t.exitTime)+
   ' · صافي '+fmt(t.net)+' نقطة / $'+fmt(t.net*20);
 sendTrade();
}
function loadTrades(r){
 replayFills=path(r.rows,r.si,r.ti,true).fills;
 el('tradePicker').replaceChildren(...replayFills.map((t,i)=>new Option('#'+(i+1)+' · '+localClock(t.entryTime)+' · '+(t.direction>0?'شراء':'بيع')+' · '+(t.outcome==='TIME'?'CLOSE':t.outcome)+' · '+fmt(t.net)+' نقطة',i)));
 el('tradePicker').disabled=!replayFills.length;
 el('tradeState').textContent=r.name+' · '+r.stop+'/'+r.target+' · '+replayFills.length+' صفقة';
 if(!replayFrame){
  replayFrame=document.createElement('iframe');replayFrame.title='شارت صفقات NQ على 40 Range';
  replayFrame.addEventListener('load',sendTrade);
  replayFrame.src='NQ-40Range-Replay.html';el('tradeFrameHost').append(replayFrame);
 }
 showTrade(0);
}
el('tradePrev').onclick=()=>showTrade(tradeIndex-1);
el('tradeNext').onclick=()=>showTrade(tradeIndex+1);
el('tradePicker').onchange=()=>showTrade(+el('tradePicker').value);
function open(r,outcome){
 if(!r.n){el('outcomeDetail').textContent='مافيش صفقات في الاختيار ده.';return;}
 shown=r;
 const entry={name:r.name,stop:r.stop,target:r.target,trades:rowTrades(r),observed:{...r,netPoints:r.net}};
 if(strategies.at(-1)?.fromGrid){strategies.pop();el('strategy').remove(el('strategy').options.length-1);}
 entry.fromGrid=true;strategies.push(entry);
 el('strategy').add(new Option(label(entry),strategies.length-1));pick(strategies.length-1);
 const status=r.pass!=null ? ' · حقق الشروط '+fmt(r.pass)+'% · لمس حد الخسارة '+fmt(r.fail)+'% · انتهت المدة '+fmt(r.open)+'%' : '';
 const detail=r.name+' · '+r.stop+' وقف / '+r.target+' هدف · '+r.n+' صفقة تاريخية · '+r.pre+' قبل نيويورك + '+r.ny+' نيويورك · '+(r.perDay??r.n)+' في يوم المحاكاة'+status;
 el('outcomeDetail').textContent=detail;
 el('matrixSelection').textContent=detail;
 loadTrades(r);draw();el('details').scrollIntoView({block:'start'});
}
function chart(){
 const key=el('chartSort').value;
 const rows=displayed().filter(r=>r.n&&(key==='net'||r[key]!=null)).sort((a,b)=>key==='fail'?a.fail-b.fail:b[key]-a[key]).slice(0,12);
 el('matrixChart').replaceChildren(...rows.map(r=>{
  const item=document.createElement('article'),label=document.createElement('button'),bars=document.createElement('div');
  label.textContent=r.name+' · '+r.stop+' / '+r.target+' · '+fmt(r.net);label.onclick=()=>open(r);
  bars.className='segments';item.append(label,bars);
  for(const [kind,title] of [['pass','حقق'],['fail','حد الخسارة'],['open','انتهى']]){
   if(r[kind]==null||r[kind]===0)continue;
   const b=document.createElement('button');b.className=kind;b.style.flexBasis=r[kind]+'%';
   b.textContent=r[kind]>=12?r[kind].toFixed(0)+'%':'';b.title=title+' '+r[kind].toFixed(1)+'%';
   b.setAttribute('aria-label',b.title+' · '+r.stop+'/'+r.target);
   b.onclick=()=>open(r,kind);bars.append(b);
  }
  if(r.pass==null)bars.textContent='احسب المحاكاة لإظهار التوزيع';
  return item;
 }));
 drawRace();
}
function drawRace(){
 const labels={all:'كل النتائج',pass:'حقق الشروط',fail:'لمس حد الخسارة',open:'انتهت المدة'};
 const metrics={
  end:r=>r.bestPaths[raceOutcome].end,
  peak:r=>r.bestPaths[raceOutcome].peak,
  points:r=>r.net,
  win:r=>r.winPct,
  rate:r=>r.pass
 };
 const chosen=metrics[el('raceMetric').value];
 for(const [key,title] of Object.entries(labels)){
  const button=el('race-'+key);
  const count=displayed().filter(r=>key==='all'?r.pass!=null:r[key]>0).length;
  button.textContent=title+' · '+count+' إعداد';
  button.setAttribute('aria-pressed',String(key===raceOutcome));
 }

 const rows=displayed().filter(r=>(raceOutcome==='all'?r.pass!=null:r[raceOutcome]>0)&&r.bestPaths?.[raceOutcome])
  .sort((a,b)=>chosen(b)-chosen(a)||a.fail-b.fail||b.n-a.n||b.net-a.net);
 el('raceDescription').textContent=raceOutcome==='all'
  ?'كل خط مسار قريب من وسيط الرصيد النهائي للإعداد عبر كل المحاولات. النسب الثلاث جنب كل اسم بتشمل كل المسارات.'
  :'كل خط مسار حقق أعلى رصيد نهائي داخل النتيجة المختارة. نسب الإعداد تظل محسوبة على كل المسارات.';
 const pageCount=Math.max(1,Math.ceil(rows.length/8));
 racePage=Math.min(racePage,pageCount-1);
 el('racePage').textContent=(racePage+1)+' / '+pageCount+' · '+rows.length+' إعداد مطابق';
 el('raceBack').disabled=racePage===0;
 el('raceNext').disabled=racePage+1>=pageCount;
 if(!rows.length){
  el('raceLines').textContent=grid.some(r=>r.bestPaths)?'ولا إعداد سجّل النتيجة دي.':'احسب نتائج التمويل لكل الصفوف عشان تظهر الخطوط.';
  el('raceList').replaceChildren();return;
 }
 const visible=rows.slice(racePage*8,racePage*8+8);
 const all=visible.flatMap(r=>r.bestPaths[raceOutcome].balance);
 const low=Math.min(0,...all),hi=Math.max(0,...all),span=hi-low||1;
 const days=Math.max(1,...visible.map(r=>r.bestPaths[raceOutcome].balance.length-1));
 const svg=(name)=>document.createElementNS('http://www.w3.org/2000/svg',name);
 const chart=svg('svg');chart.setAttribute('viewBox','0 0 640 230');chart.setAttribute('role','group');
 chart.setAttribute('aria-label','مسارات الرصيد بالدولار حسب اليوم');
 const y=v=>190-(v-low)*169/span;
 const x=i=>80+i*530/days;
 function text(value,xpos,ypos){
  const t=svg('text');t.setAttribute('x',xpos);t.setAttribute('y',ypos);t.textContent=value;chart.append(t);
 }
 for(const v of [...new Set([low,0,hi])]){
  const axis=svg('line');axis.setAttribute('x1',80);axis.setAttribute('x2',610);
  axis.setAttribute('y1',y(v));axis.setAttribute('y2',y(v));axis.setAttribute('class','axis');chart.append(axis);
  text(Math.round(v),10,y(v)+4);
 }
 text('0',80,214);text(days+' يوم',575,214);
 const colors=['#57d6bf','#ffd27a','#b0a8ff','#f795a5','#83c7ff','#dee987','#f0b299','#a5e2ed'];
 visible.forEach((r,i)=>{
  const path=svg('polyline'),detail=r.bestPaths[raceOutcome];
  const points=detail.balance.map((v,j)=>x(j)+','+y(v)).join(' ');
  path.setAttribute('points',points);path.setAttribute('fill','none');path.setAttribute('stroke',colors[i]);
  path.setAttribute('class','raceLine');path.setAttribute('tabindex','0');path.setAttribute('role','button');
  path.setAttribute('aria-label',r.name+' · '+r.stop+'/'+r.target+' · '+fmt(detail.end)+' دولار');
  const title=svg('title');title.textContent=path.getAttribute('aria-label');path.append(title);
  path.onclick=()=>open(r,raceOutcome);
  path.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r,raceOutcome);}};
  chart.append(path);
 });
 el('raceLines').replaceChildren(chart);
 el('raceList').replaceChildren(...visible.map((r,i)=>{
  const b=document.createElement('button'),p=r.bestPaths[raceOutcome];
  b.style.borderInlineStartColor=colors[i];b.textContent=r.name+' · '+r.stop+'/'+r.target+

   ' · حقق '+fmt(r.pass)+'% · لمس الحد '+fmt(r.fail)+'% · انتهى '+fmt(r.open)+'%'+
   ' · نهاية الخط $'+fmt(p.end)+' · قمة $'+fmt(p.peak)+' · '+fmt(r.net)+' نقطة';
  b.onclick=()=>open(r,raceOutcome);return b;
 }));
}
function simulate(r,c,trials){
 let seed=92101,pass=0,fail=0;
 const bestPaths={}, allPaths=[];let peakAll=0;
 const groups=[r.trades.filter(t=>t[2]===0),r.trades.filter(t=>t[2]===1)];
 const total=r.trades.length;
 const perDay=c.per>0?Math.min(c.per,total):total;
 const pre=perDay===total?groups[0].length:Math.round(perDay*groups[0].length/total);
 const counts=[pre,perDay-pre];
 const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
 for(let trial=0;trial<trials;trial++){
  let cash=0,floor=-c.loss,best=0,out=0,peak=0;
  const balance=[0];
  for(let day=1;day<=c.days&&!out;day++){
   const prior=cash;
   for(let phase=0;phase<groups.length&&!out;phase++){
    const pool=groups[phase];
    let at=0;
    for(let i=0;i<counts[phase];i++){
     if(i%4===0)at=Math.floor(random()*pool.length);
     const [net,worst]=pool[at++%pool.length],low=cash+worst*5;
     if(low<=floor||(c.daily>0&&low<=prior-c.daily)){cash=low;out=-1;break;}
     cash+=net*5;peak=Math.max(peak,cash);
    }
   }
   balance.push(cash);
   if(out)break;
   best=Math.max(best,cash-prior);
   if(c.trail==='eod')floor=Math.min(0,Math.max(floor,cash-c.loss));
   if(day>=c.min&&cash>=c.goal&&(!c.consistency||best<=cash*c.consistency/100)){out=1;break;}
  }
  if(out===1)pass++;else if(out===-1)fail++;
  const key=out===1?'pass':out===-1?'fail':'open';
  if(!bestPaths[key]||cash>bestPaths[key].end)
   bestPaths[key]={end:cash,peak:bestPaths[key]?.peak??0,balance};
  bestPaths[key].peak=Math.max(bestPaths[key].peak,peak);
  peakAll=Math.max(peakAll,peak);allPaths.push({end:cash,balance});
 }
 allPaths.sort((a,b)=>a.end-b.end);
 bestPaths.all={...allPaths[Math.floor((allPaths.length-1)/2)],peak:peakAll};
 return {pass:100*pass/trials,fail:100*fail/trials,open:100*(trials-pass-fail)/trials,bestPaths,perDay};
}
function config(){
 const n=id=>+el(id).value;
 return {goal:n('fundGoal'),loss:n('fundLoss'),daily:n('fundDaily'),consistency:n('fundConsistency'),min:n('fundMinDays'),days:n('fundDays'),per:n('fundTrades'),trail:el('fundTrail').value};
}
async function calculate(){
 if(building||running||!grid.length)return;
 const c=config(),snapshot=grid;
 if(!(c.goal>0&&c.loss>0&&c.daily>=0&&c.consistency>=0&&c.consistency<=100&&[c.min,c.days].every(x=>Number.isSafeInteger(x)&&x>=1)&&Number.isSafeInteger(c.per)&&c.per>=0&&c.min<=c.days&&c.days*raw.paths.length<=500000)){
  el('matrixStatus').textContent='راجع القيم والمدة. الحد الأدنى لازم يكون داخل مدة المحاكاة.';return;
 }
 const trials=+el('matrixTrials').value;
 if(!Number.isSafeInteger(trials)||trials<1||trials>3000){el('matrixStatus').textContent='أدخل من 1 إلى 3000 مسار لكل إعداد.';return;}
 const token=++generation;running=true;el('runMatrix').disabled=true;el('cancelMatrix').disabled=false;
 const results=new Map();let paint=performance.now();
 for(let i=0;i<snapshot.length;i++){
  const row=snapshot[i];if(row.n){
   let result=results.get(row.base);
   if(!result){result=simulate({trades:rowTrades(row)},c,trials);results.set(row.base,result);}
   Object.assign(row,result);
  }
  if(performance.now()-paint>32){el('matrixStatus').textContent='تم حساب '+(i+1).toLocaleString()+' / '+snapshot.length.toLocaleString();await yieldUI();paint=performance.now();}
  if(token!==generation)return;
 }
 running=false;el('runMatrix').disabled=false;el('cancelMatrix').disabled=true;
 el('matrixStatus').textContent=trials+' مسار لكل إعداد · '+snapshot.length.toLocaleString()+' إعداد. '+(trials<100?'فرز أولي بعينة صغيرة.':'محاكاة موحّدة لكل الصفوف.');
 col='pass';desc=true;page=0;racePage=0;draw();
}
el('matrixSelection')??(()=>{const p=document.createElement('p');p.id='matrixSelection';el('details').append(p);return p;})();
el('runMatrix').onclick=calculate;
el('gridGroup').onchange=rebuild;el('gridPeriod').onchange=rebuild;el('gridScope').onchange=rebuild;
el('cancelMatrix').onclick=()=>{generation++;running=false;el('cancelMatrix').disabled=true;el('runMatrix').disabled=false;for(const r of grid){delete r.pass;delete r.fail;delete r.open;delete r.bestPaths;delete r.perDay;}el('matrixStatus').textContent='توقفت المحاكاة. النتائج التاريخية متاحة.';draw();};
el('chartSort').onchange=chart;
installFilters();el('gridFilterForm').onsubmit=applyFilters;el('gridFilterReset').onclick=resetFilters;
for(const key of ['all','pass','fail','open'])el('race-'+key).onclick=()=>{raceOutcome=key;racePage=0;drawRace();};
el('raceMetric').onchange=()=>{racePage=0;drawRace();};
el('raceBack').onclick=()=>{racePage--;drawRace();};
el('raceNext').onclick=()=>{racePage++;drawRace();};
for(const id of ['fundGoal','fundLoss','fundDaily','fundConsistency','fundMinDays','fundDays','fundTrades','fundTrail','matrixTrials'])
 el(id).onchange=()=>{if(building)return;generation++;running=false;el('cancelMatrix').disabled=true;el('runMatrix').disabled=false;for(const r of grid){delete r.pass;delete r.fail;delete r.open;delete r.bestPaths;delete r.perDay;}el('matrixStatus').textContent='تم تغيير الشروط. احسب المقارنة من جديد.';draw();};
el('prevMatrix').onclick=()=>{page--;draw();};el('nextMatrix').onclick=()=>{page++;draw();};
rebuild();
}

