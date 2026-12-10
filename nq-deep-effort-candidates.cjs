const directional=new Set(['Absorption','Imbalance','Retest50']);
const reference=new Set(['Hvn','Vwap','VwapBand','AnchoredVwap','ProfilePoc','ProfileVah','ProfileVal','DeltaProfile','TapeProgress']);

class DeepEffortCandidates {
  constructor(settings) {
    if(settings.mode!=='SniperAtZone') throw Error('Unsupported offline Deep Efforts mode: '+settings.mode);
    this.settings=settings;
    this.index=-1;
    this.previous=null;
    this.ema=null;
    this.closeWindow=[];
    this.last=new Map();
  }
  add(bar,inputs,zones,context,cvd,patterns) {
    const index=++this.index;
    const previous=this.previous;this.previous=bar;
    const priorEma=this.ema??0;
    this.ema=this.ema===null?bar.close:this.ema+(2/21)*(bar.close-this.ema);
    this.closeWindow.push(bar.close);
    if(this.closeWindow.length>20)this.closeWindow.shift();
    if(!previous||index<20||bar.high<=bar.low)return {score:0,bull:null,bear:null};
    const mean=this.closeWindow.reduce((sum,value)=>sum+value,0)/this.closeWindow.length;
    const sd=Math.sqrt(this.closeWindow.reduce((sum,value)=>sum+(value-mean)**2,0)/this.closeWindow.length);
    const settings=this.settings;
    const sessionBands=inputs.deviation>.25;
    const bandCenter=sessionBands?inputs.sessionVwap:mean;
    const bandWidth=sessionBands?inputs.deviation:2*sd;
    const extremeWidth=sessionBands?inputs.deviation*settings.extremeStd:2*sd;
    const duration=Math.max(1,Math.trunc((bar.epochMs-previous.epochMs)/1000));
    const range=bar.high-bar.low;
    const netZone=Math.sign(zones.bullScore-zones.bearScore);
    const emaUp=this.ema>=priorEma;
    const result={score:0,bull:null,bear:null};
    for(const side of [1,-1]) {
      const bull=side>0,key=bull?'bull':'bear',pattern=patterns[key],sources=context[key];
      const extreme=bull?bar.low:bar.high;
      const atBand=(extreme-bandCenter)*side<= -bandWidth;
      const atExtreme=(extreme-bandCenter)*side<= -extremeWidth;
      const withEma=bull?emaUp:!emaUp;
      const body=(bar.close-bar.open)*side;
      const wick=bull?Math.min(bar.open,bar.close)-bar.low:bar.high-Math.max(bar.open,bar.close);
      const confirms=body>0||wick>=range*.30;
      const zoneScore=zones[key+'Score'];
      const effort=zoneScore>0;
      const directionalContext=sources.some(name=>directional.has(name));
      const referenceContext=sources.some(name=>reference.has(name));
      const zone=zoneScore||(directionalContext?3:sources.length?1:0);
      const stack=settings.stack&&pattern.stack&&body>0&&(netZone===side||sources.length>0||atBand);
      const core=pattern.brick||pattern.trap||pattern.exhaust;
      const anyPattern=core||stack;
      const cvdPoints=bull?cvd.combinedBull:cvd.combinedBear;
      const rawPoints=bull?cvd.rawBull:cvd.rawBear;
      const override=settings.override&&!zone&&rawPoints>=3&&core&&body>0&&atExtreme;
      if(!anyPattern&&!(zone>0&&cvdPoints>=2&&confirms)) continue;
      const zonePoints=zone>=4?3:zone>=2?2:zone===1?1:override?2:0;
      const patternName=pattern.pattern??(stack?'STACK':zone===5?'SWEEP':'ZONE+CVD');
      const patternPoints=(pattern.brick||pattern.trap?3:pattern.exhaust||stack?2:0)+
        ([pattern.brick,pattern.trap,pattern.exhaust,stack].filter(Boolean).length>=2?1:0);
      const score=Math.min(10,zonePoints+cvdPoints+patternPoints+Number(withEma)+Number(atBand)+
        Number(referenceContext&&(effort||directionalContext)));
      const signalKey=override?patternName+'_EXT':zone===5&&patternName!=='SWEEP'?patternName+'_SWP':patternName;
      const last=this.last.get(side);
      let decision='Eligible';
      if(settings.requireCvd&&cvdPoints<settings.minCvd)decision='CVD below minimum';
      else if(settings.requireZone&&!zone&&!override)decision='No qualifying zone';
      else if(duration<settings.minSeconds&&!pattern.brick)decision='Bar too fast';
      else if(settings.emaBias&&!withEma&&!override&&![2,4,5].includes(zone)&&cvdPoints<3)decision='EMA bias';
      else if(score<settings.minScore)decision='Score below minimum';
      else if(settings.cooldown>0&&last&&index-last.index<=settings.cooldown&&
        (settings.strictCooldown?(extreme-last.extreme)*side>=0:signalKey===last.key))decision='Cooldown';
      else if(Math.abs(result.score)>=score)decision='Other side selected';
      result[key]={decision,score,pattern:patternName,cvdPoints,zone,zonePoints,patternPoints,
        sources:(effort?'EFF ':'')+(sources.length?sources.join(', '):'None')};
      if(decision==='Eligible'){
        result.score=score*side;
        this.last.set(side,{index,extreme,key:signalKey});
      }
    }
    return result;
  }
}
module.exports=DeepEffortCandidates;
