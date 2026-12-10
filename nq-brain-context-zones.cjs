const nyClock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const ordered=['Absorption','Imbalance','Hvn','Retest50','Vwap','VwapBand','AnchoredVwap',
  'ProfilePoc','ProfileVah','ProfileVal','DeltaProfile','TapeProgress'];
const ticks=price=>Math.round(price*4);

class HvnStudy {
  constructor(minutes){this.period=null;this.minutes=minutes;this.levels=new Map();this.nodes=[];}
  add(index,bar) {
    const interval=Math.floor(bar.epochMs/(this.minutes*60000));
    if(this.period!==null&&interval!==this.period) {
      const entries=[...this.levels.entries()];
      const poc=entries.sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0];
      if(poc) {
        const cutoff=poc[1]*.70;
        const peaks=[...this.levels].filter(([price,volume])=>volume>=cutoff&&
          volume>=(this.levels.get(price-1)??0)&&volume>=(this.levels.get(price+1)??0));
        const built=peaks.map(([price,peak])=>{
          let low=price,high=price;
          while((this.levels.get(low-1)??0)>=peak*.80)low--;
          while((this.levels.get(high+1)??0)>=peak*.80)high++;
          return {low,high,peak,end:index-1,touch:null};
        }).sort((a,b)=>a.low-b.low);
        const merged=[];
        for(const node of built) {
          const last=merged.at(-1);
          if(last&&node.low<=last.high+3) {last.high=Math.max(last.high,node.high);last.peak=Math.max(last.peak,node.peak);}
          else merged.push(node);
        }
        this.nodes.push(...merged);
      }
      this.levels.clear();
    }
    this.period=interval;
    const low=ticks(bar.low),high=ticks(bar.high),close=ticks(bar.close);
    for(const [offset,bid,,ask] of bar.footprint) if(bid+ask>0)
      this.levels.set(low+offset,(this.levels.get(low+offset)??0)+bid+ask);
    this.nodes=this.nodes.filter(node=>{
      if(node.touch===null&&index-node.end>5&&low<=node.high&&high>=node.low) node.touch=index;
      return (node.touch??node.end)>=index-2500;
    });
    const distance=node=>Math.max(0,node.low-close,close-node.high);
    let nearest=null;
    for(const node of this.nodes) if(node.touch===null||node.touch===index) {
      if(!nearest||distance(node)<distance(nearest)||
        (distance(node)===distance(nearest)&&node.peak>nearest.peak)) nearest=node;
    }
    return nearest;
  }
}

class ContextZones {
  constructor(settings,priorProfile) {
    this.settings=settings;this.priorProfile=priorProfile;this.previous=null;this.previousProfile=null;
    this.levels=new Map();this.stacks=[];this.hvn=new HvnStudy(settings.hvnMinutes);
    this.accVolume=0;this.accPv=0;this.nyAnchor=null;this.chochAnchor=null;this.index=-1;
    this.retest=null;this.priceHistory=[];
  }
  advanceRetest(bar,structure) {
    const index=this.index,round=p=>Math.round(p*4)/4;
    this.priceHistory.push(bar);
    if(this.priceHistory.length>15)this.priceHistory.shift();
    const update=zone=>{
      const span=Math.abs(zone.extreme-zone.origin);
      const x=round(zone.extreme-zone.side*span*.382),y=round(zone.extreme-zone.side*span*.550);
      zone.bottom=Math.min(x,y);zone.top=Math.max(x,y);
    };
    if(Math.abs(structure.event)===1||Math.abs(structure.event)===2) {
      const side=Math.sign(structure.event),bull=side>0;
      const extreme=bull?bar.high:bar.low;
      const pivot=(bull?structure.lows:structure.highs).findLast(item=>index-item.index<=26);
      const origin=bull?Math.min(pivot?.price??bar.low,...this.priceHistory.map(item=>item.low)):
        Math.max(pivot?.price??bar.high,...this.priceHistory.map(item=>item.high));
      if(Math.abs(extreme-origin)>=14) {
        if(this.retest?.side===side) {
          if((extreme-this.retest.extreme)*side>0) {
            this.retest.extreme=extreme;
            this.retest.origin=bull?Math.max(this.retest.origin,origin):Math.min(this.retest.origin,origin);
            if(Math.abs(extreme-this.retest.origin)>=14)update(this.retest);
          }
        } else {
          this.retest={side,start:index,origin,extreme};
          update(this.retest);
        }
      }
    }
    const zone=this.retest;
    if(!zone)return null;
    const bull=zone.side>0;
    const extreme=bull?bar.high:bar.low;
    if(index-zone.start<=8&&(extreme-zone.extreme)*zone.side>0){zone.extreme=extreme;update(zone);}
    if((bar.close-zone.origin)*zone.side< -.5){this.retest=null;return null;}
    if(index>zone.start&&(bull?bar.low<=zone.top&&bar.low>=zone.origin&&bar.close>=zone.bottom-1:
      bar.high>=zone.bottom&&bar.high<=zone.origin&&bar.close<=zone.top+1)) {
      this.retest=null;
      return zone;
    }
    if(index-zone.start>=26)this.retest=null;
    return null;
  }
  add(bar,inputs,profile,structure,regime,tape) {
    const index=++this.index,prev=this.previous,prior=this.previousProfile,cfg=this.settings;
    const bull=new Set(),bear=new Set();
    const addZone=(zone,source)=>{
      if(zone.start>=index||bar.low>zone.top||bar.high<zone.bottom) return;
      if(zone.side>0&&bar.close>=zone.bottom) bull.add(source);
      if(zone.side<0&&bar.close<=zone.top) bear.add(source);
    };
    const addLevel=(price,source)=>{
      if(!(price>0)||price<bar.low||price>bar.high||!prev)return;
      if(bar.close>=price+.25&&(prev.close>=price||bar.close>bar.open)) bull.add(source);
      if(bar.close<=price-.25&&(prev.close<=price||bar.close<bar.open)) bear.add(source);
    };
    const profileLevels=p=>{
      if(!p)return;
      addLevel(p.poc,'ProfilePoc');addLevel(p.vah,'ProfileVah');addLevel(p.val,'ProfileVal');
    };
    this.stacks=this.stacks.filter(zone=>{
      if(bar.low<=zone.top&&bar.high>=zone.bottom)zone.touched=true;
      return !zone.touched||(zone.side>0?bar.close>=zone.bottom:bar.close<=zone.top);
    });
    for(const stack of structure.stacks) if(!this.stacks.some(z=>z.side===stack.side&&z.bottom===stack.bottom&&z.top===stack.top))
      this.stacks.push({...stack,start:index,touched:false});
    for(const zone of regime.zones) addZone(zone,'Absorption');
    for(const zone of this.stacks) addZone(zone,'Imbalance');
    const retest=this.advanceRetest(bar,structure);
    if(cfg.retest&&retest)addZone(retest,'Retest50');
    const anchorPoint={volume:this.accVolume,pv:this.accPv};
    const clock=nyClock.format(bar.epochMs);
    if(!this.nyAnchor&&clock>='09:30'&&clock<'16:00')this.nyAnchor=anchorPoint;
    if(Math.abs(structure.event)===2)this.chochAnchor=anchorPoint;
    if(cfg.vwap&&prev) {
      addLevel(prev.sessionVwap,'Vwap');
      if(prev.deviation>=.25) for(let band=1;band<=3;band++) {
        addLevel(prev.sessionVwap+band*prev.deviation,'VwapBand');
        addLevel(prev.sessionVwap-band*prev.deviation,'VwapBand');
      }
      const anchor=cfg.anchor==='NewYorkOpen'?this.nyAnchor:cfg.anchor==='LastChoch'?this.chochAnchor:null;
      if(anchor&&this.accVolume>anchor.volume)
        addLevel((this.accPv-anchor.pv)/(this.accVolume-anchor.volume),'AnchoredVwap');
    }
    if(cfg.profile) {profileLevels(prior);profileLevels(this.priorProfile);}
    const node=cfg.hvn?this.hvn.add(index,bar):null;
    if(node&&prev) {
      if(prev.close>node.high/4&&bar.close>=node.high/4) addZone({start:index-1,bottom:node.low/4,top:node.high/4,side:1},'Hvn');
      if(prev.close<node.low/4&&bar.close<=node.low/4) addZone({start:index-1,bottom:node.low/4,top:node.high/4,side:-1},'Hvn');
    }
    const lower=ticks(bar.low),upper=ticks(bar.high);
    if(cfg.delta) for(const [set,center,side] of [[bull,lower,1],[bear,upper,-1]]) {
      let delta=0,volume=0;
      for(let price=center-2;price<=center+2;price++) {
        const level=this.levels.get(price);
        delta+=level?.delta??0;volume+=level?.volume??0;
      }
      if(set.size&&(bar.close-bar.open)*side>0&&delta*side>=Math.max(30,volume*.20)) set.add('DeltaProfile');
    }
    if(cfg.tape&&tape.response==='Progress') {
      const set=tape.direction>0?bull:bear;
      if(tape.direction&&set.size)set.add('TapeProgress');
    }
    for(const [offset,bid,unknown,ask] of bar.footprint) {
      const key=lower+offset,volume=bid+unknown+ask;
      const earlier=this.levels.get(key)??{volume:0,delta:0};
      earlier.volume+=volume;earlier.delta+=ask-bid;this.levels.set(key,earlier);
      this.accVolume+=volume;this.accPv+=volume*key/4;
    }
    this.previous=inputs;this.previousProfile=profile;
    return {bull:ordered.filter(name=>bull.has(name)),bear:ordered.filter(name=>bear.has(name))};
  }
}
module.exports=ContextZones;
