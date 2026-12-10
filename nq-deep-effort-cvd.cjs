const tick=.25;
class DeepEffortCvd {
  constructor(settings) {
    this.settings=settings;
    this.bars=[];
    this.swings={bull:[],bear:[]};
    this.close=0;
  }
  add(bar,zones={bullScore:0,bearScore:0,bullOrigin:0,bearOrigin:0}) {
    if(!Number.isFinite(bar.maxDelta)||!Number.isFinite(bar.minDelta))
      throw Error('Bar data is missing intrabar delta extremes');
    const open=this.close;
    this.close+=bar.delta;
    const current={...bar,cvdHigh:Math.max(open,this.close,open+bar.maxDelta),
      cvdLow:Math.min(open,this.close,open+bar.minDelta)};
    const index=this.bars.length;
    this.bars.push(current);
    for(const strength of [2,4]) {
      if(index<2*strength+1) continue;
      const pivotIndex=index-strength,pivot=this.bars[pivotIndex];
      const sample=this.bars.slice(index-2*strength,index+1);
      for(const side of [1,-1]) {
        const key=side>0?'bull':'bear',price=side>0?-pivot.low:pivot.high;
        if(!sample.every(row=>(side>0?-row.low:row.high)<=price)) continue;
        const found=this.swings[key].find(swing=>swing.index===pivotIndex);
        if(found){if(strength===4)found.macro=true;}
        else this.swings[key].push({index:pivotIndex,price,cvd:side>0?pivot.cvdLow:-pivot.cvdHigh,macro:strength===4});
      }
    }
    for(const key of ['bull','bear'])
      this.swings[key]=this.swings[key].filter(swing=>swing.index>=index-this.settings.macro-10);
    const bull=index>=20?this.read(1,current,index):0;
    const bear=index>=20?this.read(-1,current,index):0;
    current.swingSigned=bull>bear?bull:bear>bull?-bear:0;
    const totalBull=Math.max(bull,zones.bullOrigin),totalBear=Math.max(bear,zones.bearOrigin);
    current.signed=totalBull>totalBear?totalBull:totalBear>totalBull?-totalBear:0;
    const swing=(side,bars)=>this.signedLookback(side,bars,'swingSigned');
    return {rawBull:bull,rawBear:bear,signed:current.signed,
      bull:swing(1,this.settings.sync),bear:swing(-1,this.settings.sync),
      sweepBull:swing(1,this.settings.sync+1),sweepBear:swing(-1,this.settings.sync+1),
      combinedBull:Math.max(zones.bullOrigin,this.signedLookback(1,this.settings.sync+(zones.bullScore===5?1:0))),
      combinedBear:Math.max(zones.bearOrigin,this.signedLookback(-1,this.settings.sync+(zones.bearScore===5?1:0)))};
  }
  signedLookback(side,bars,key='signed') {
    return Math.max(0,...this.bars.slice(-bars-1).map(item=>item[key]*side));
  }
  read(side,bar,index) {
    const settings=this.settings;
    const bull=side>0,key=bull?'bull':'bear',px=bull?-bar.low:bar.high,cvd=bull?bar.cvdLow:-bar.cvdHigh;
    if(this.bars.slice(-3).some(item=>(bull?-item.low:item.high)>px)) return 0;
    const offset=Math.round((bar.high-bar.low)/tick);
    const print=bar.footprint.find(row=>row[0]===(bull?0:offset))?.[bull?1:3]??0;
    const exhausted=print<=settings.printMax;
    const upClose=(bar.close-bar.open)*side>0;
    let nearby=null,macro=null;
    for(let i=this.swings[key].length-1;i>=0;i--) {
      const pivot=this.swings[key][i],distance=index-pivot.index;
      if(distance<3||distance>settings.macro) continue;
      const move=px-pivot.price,spread=cvd-pivot.cvd;
      const type=move>=0&&spread>=settings.spread?1:
        exhausted&&move>=18*tick&&spread>=15?3:
        move<=6*tick&&move>=-32*tick&&spread<= -settings.absorption?2:0;
      if(!type) continue;
      let between=-Infinity;
      for(let j=pivot.index+1;j<index;j++) between=Math.max(between,bull?-this.bars[j].low:this.bars[j].high);
      const threshold=Math.max(pivot.price,px);
      const clean=between<=threshold+(type===2?6*tick:0);
      const swept=distance>=15&&move>=0&&Math.abs(spread)>=settings.strong*1.5&&
        between<=threshold+20*tick&&(exhausted||upClose);
      if(!clean&&!swept) continue;
      const candidate={type,distance,move,spread};
      if(distance<=38&&!nearby) nearby=candidate;
      if(distance>38&&!macro) macro=candidate;
      if(nearby&&macro) break;
    }
    const primary=nearby??macro;
    if(!primary) return 0;
    const both=Boolean(nearby&&macro);
    const closes=this.bars.slice(-20).map(item=>item.close);
    const mean=closes.reduce((sum,price)=>sum+price,0)/closes.length;
    const sd=Math.sqrt(closes.reduce((sum,price)=>sum+(price-mean)**2,0)/closes.length);
    let points=1;
    if(primary.distance>=8||both||primary.type===3) points++;
    if(px>=-side*mean+2*sd||exhausted||upClose||bar.delta*side>0) points++;
    if(Math.abs(primary.spread)>=settings.strong||both||(primary.type!==2&&primary.move>=16*tick)) points++;
    return points>=4?3:points===3?2:1;
  }
}
module.exports=DeepEffortCvd;
