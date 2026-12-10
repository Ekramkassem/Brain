const ticks=price=>Math.round(price*4);

class SessionProfile {
  constructor(valueArea=.70){this.levels=new Map();this.valueArea=valueArea;}
  add(bar) {
    const low=ticks(bar.low),high=ticks(bar.high);
    for(let price=low;price<=high;price++) if(!this.levels.has(price)) this.levels.set(price,0);
    for(const [offset,bid,unknown,ask] of bar.footprint) {
      const key=low+offset;
      this.levels.set(key,(this.levels.get(key)??0)+bid+unknown+ask);
    }
    const prices=[...this.levels.keys()].sort((a,b)=>a-b);
    const volumes=prices.map(price=>this.levels.get(price));
    let total=0,poc=0,peak=-1;
    for(let i=0;i<volumes.length;i++) {
      total+=volumes[i];
      if(volumes[i]>peak){peak=volumes[i];poc=i;}
    }
    let lowIndex=poc,highIndex=poc,inside=peak;
    while(inside<total*this.valueArea&&(lowIndex>0||highIndex<prices.length-1)) {
      const below=(volumes[lowIndex-1]??0)+(volumes[lowIndex-2]??0);
      const above=(volumes[highIndex+1]??0)+(volumes[highIndex+2]??0);
      if(above>=below&&highIndex<prices.length-1) inside+=volumes[++highIndex];
      else if(lowIndex>0) inside+=volumes[--lowIndex];
      else break;
    }
    return {poc:prices[poc]/4,val:prices[lowIndex]/4,vah:prices[highIndex]/4};
  }
}

function barFootprint(bar) {
  const size=ticks(bar.high)-ticks(bar.low)+1;
  const ask=new Array(size).fill(0),bid=new Array(size).fill(0);
  let max=0,poc=bar.low;
  for(const [offset,b,u,a] of bar.footprint) {
    ask[offset]=a;bid[offset]=b;
    if(a+b+u>max){max=a+b+u;poc=bar.low+offset*.25;}
  }
  return {ask,bid,poc};
}

class MarketStructure {
  constructor({swing=3,minDelta=85,ignoreZero=true,stackRatio=3,stackLevels=3,stackVolume=20,stackDifference=15}={}) {
    this.swing=swing;this.minDelta=minDelta;this.ignoreZero=ignoreZero;
    this.stackRatio=stackRatio;this.stackLevels=stackLevels;this.stackVolume=stackVolume;this.stackDifference=stackDifference;
    this.history=[];this.highs=[];this.lows=[];this.trend=0;this.tag='NEUTRAL';this.seen=0;
    this.consecutive=0;this.event=0;
  }
  add(bar,nativeStackFlags) {
    this.event=0;
    const strength=this.swing;
    this.history.push(bar);
    if(this.history.length>strength*2+1) this.history.shift();
    if(this.seen++>=strength*2+2) {
      const pivot=this.history[strength];
      if(this.history.every(item=>item.high<=pivot.high)) this.highs.push({price:pivot.high,broken:false,index:this.seen-1-strength});
      if(this.history.every(item=>item.low>=pivot.low)) this.lows.push({price:pivot.low,broken:false,index:this.seen-1-strength});
      if(this.highs.length>15) this.highs.shift();
      if(this.lows.length>15) this.lows.shift();
    }
    const {ask,bid,poc}=barFootprint(bar);
    const meets=(dominant,opposing)=>dominant>=this.stackVolume&&dominant-opposing>=this.stackDifference&&
      (!this.ignoreZero||opposing>0)&&dominant>=Math.max(1,opposing)*this.stackRatio;
    let bullRun=0,bearRun=0;
    const stacks=[];
    for(let index=0;index<=ask.length;index++) {
      const bull=index>0&&index<ask.length&&meets(ask[index],bid[index-1]);
      const bear=index+1<bid.length&&meets(bid[index],ask[index+1]);
      if(!bull&&bullRun>=this.stackLevels) stacks.push({side:1,bottom:bar.low+(index-bullRun)*.25,top:bar.low+(index-1)*.25});
      if(!bear&&bearRun>=this.stackLevels) stacks.push({side:-1,bottom:bar.low+(index-bearRun)*.25,top:bar.low+(index-1)*.25});
      bullRun=bull?bullRun+1:0;bearRun=bear?bearRun+1:0;
    }
    this.stacks=stacks;
    const bullStack=nativeStackFlags==null?stacks.some(zone=>zone.side===1):Boolean(nativeStackFlags&1);
    const bearStack=nativeStackFlags==null?stacks.some(zone=>zone.side===-1):Boolean(nativeStackFlags&2);
    const deltaPercent=Math.abs(bar.delta)/Math.max(1,bar.volume)*100;
    const mid=(bar.high+bar.low)/2;
    for(const side of [1,-1]) {
      const swing=(side>0?this.highs:this.lows).findLast(item=>!item.broken);
      const extreme=side>0?bar.high:bar.low;
      if(!swing||(extreme-swing.price)*side<=0) continue;
      const closesBeyond=(bar.close-swing.price)*side>0;
      if(closesBeyond&&bar.delta*side>=this.minDelta&&deltaPercent>=12&&
         ((side>0?bullStack:bearStack)||(poc-mid)*side>=0)) {
        swing.broken=true;
        const change=this.trend===-side;
        this.tag=(change?'CHoCH ':'BOS ')+(side>0?'UP':'DN');
        this.event=side*(change?2:1);
        this.trend=side;
        this.consecutive=Math.sign(this.consecutive)===side?this.consecutive+side:side;
        return {tag:this.tag,trend:this.trend,sweep:0,bullStack,bearStack};
      }
      const atExtreme=side>0?ask.at(-1):bid[0];
      if(!closesBeyond&&(bar.delta*side<=0||atExtreme<=5||(bar.close-bar.open)*side<0)) {
        swing.broken=true;
        this.tag=side>0?'BEAR SWEEP':'BULL SWEEP';
        this.event=-3*side;
        return {tag:this.tag,trend:this.trend,sweep:-side,bullStack,bearStack};
      }
    }
    return {tag:this.tag,trend:this.trend,sweep:0,bullStack,bearStack};
  }
}

module.exports={SessionProfile,MarketStructure};
