class HeavyAbsorption {
  constructor({lookback=100,deviations=2,minimum=0}={}) {
    this.lookback=lookback;
    this.deviations=deviations;
    this.minimum=minimum;
    this.bars=[];
    this.count=0;
    this.sum=0;
    this.squares=0;
    this.seen=0;
  }

  add(bar) {
    let count=0,sum=0,squares=0;
    for(const [,bid,,ask] of bar.footprint)
      for(const size of [ask,bid]) if(size>0){count++;sum+=size;squares+=size*size;}
    this.bars.push({count,sum,squares});
    this.count+=count;this.sum+=sum;this.squares+=squares;
    if(this.bars.length>this.lookback) {
      const old=this.bars.shift();
      this.count-=old.count;this.sum-=old.sum;this.squares-=old.squares;
    }
    if(this.seen++<this.lookback||this.count<2) return {heavyBid:0,heavyAsk:0};
    const mean=this.sum/this.count;
    const threshold=mean+this.deviations*Math.sqrt(Math.max(0,this.squares/this.count-mean*mean));
    const bottom=Math.min(bar.open,bar.close),top=Math.max(bar.open,bar.close);
    let heavyBid=0,heavyAsk=0;
    for(const [offset,bid,,ask] of bar.footprint) {
      const price=bar.low+offset*.25;
      if(price<bottom&&bid>=threshold) heavyBid+=bid;
      if(price>top&&ask>=threshold) heavyAsk+=ask;
    }
    return {heavyBid:heavyBid>=this.minimum?heavyBid:0,heavyAsk:heavyAsk>=this.minimum?heavyAsk:0};
  }
}

module.exports=HeavyAbsorption;
