const zones=['America/New_York','Europe/London','Asia/Tokyo'].map(timeZone=>
  new Intl.DateTimeFormat('en-GB',{timeZone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));

function clock(formatter,epoch) {
  const parts=Object.fromEntries(formatter.formatToParts(epoch).map(({type,value})=>[type,value]));
  return {day:parts.weekday,minute:+parts.hour*60+(+parts.minute),weekday:parts.weekday!=='Sat'&&parts.weekday!=='Sun'};
}

function sessionPhase(epoch) {
  const [ny,london,tokyo]=zones.map(zone=>clock(zone,epoch));
  const {minute:n}=ny,{minute:l}=london,{minute:t}=tokyo;
  const tokyoCash=tokyo.weekday&&((t>=540&&t<690)||(t>=750&&t<930));
  const londonCash=london.weekday&&l>=480&&l<990;
  const nyCash=ny.weekday&&n>=570&&n<960;
  const globex=ny.day!=='Sat'&&ny.day!=='Fri'&&n>=1080;
  if((!ny.weekday&&!globex)||(ny.day==='Fri'&&n>=1020)) return 'Weekend';
  if(ny.weekday&&n>=1020&&n<1080) return 'CME break';
  if(globex&&n<1110) return 'Globex reopen';
  if(nyCash) return n<600?'NY open':n<690?'NY morning':n<810?'NY midday':n<900?'NY afternoon':'NY final hour';
  if(ny.weekday&&n>=960&&n<1020) return 'US post-close';
  if(ny.weekday&&n>=510&&n<570) return n<540?'08:30 window':'US pre-open';
  if(londonCash&&l<540) return 'London open';
  if(tokyoCash&&londonCash) return 'Asia-London overlap';
  if(londonCash) return 'London session';
  if(tokyoCash) return 'Tokyo session';
  return 'Overnight';
}

function phasePace(phase,rate,state,baselineBars=30) {
  if(!(rate>0)) return null;
  const series=state.get(phase)??[];
  let ratio=null;
  if(series.length>=Math.min(baselineBars,15)) {
    const sorted=[...series].sort((a,b)=>a-b);
    const median=(sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2;
    if(median>0) ratio=rate/median;
  }
  series.push(rate);
  if(series.length>baselineBars) series.shift();
  state.set(phase,series);
  return ratio;
}

module.exports={sessionPhase,phasePace};
