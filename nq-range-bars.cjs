class RangeBars {
  constructor(mode) {
    this.mode = mode;
    this.current = null;
    this.bars = [];
    this.side = 0;
  }
  accept(time, price, bid, ask, size) {
    if (ask > bid && bid > 0 && price >= ask) this.side = 1;
    else if (ask > bid && bid > 0 && price <= bid) this.side = -1;
    const bar = this.current;
    if (bar && this.mode !== 'touch' && Math.max(bar.high,price)-Math.min(bar.low,price)>40) {
      if (this.mode === 'range-boundary') {
        const side = price > bar.high ? 1 : -1;
        let boundary = side > 0 ? bar.low+40 : bar.high-40;
        if (bar.close !== boundary) this.extend(bar,boundary,time);
        this.close();
        while ((price-boundary)*side>0) {
          const open = boundary+side;
          const close = open + side*Math.min(40,(price-open)*side);
          this.current = this.newBar(open,time);
          this.extend(this.current,close,time);
          boundary = close;
          if (close !== price) this.close();
        }
      } else this.close();
    }
    this.current ??= this.newBar(price,time);
    const current = this.current;
    this.extend(current,price,time);
    current.volume += size;
    current.trades++;
    current.delta += size*this.side;
    current.maxDelta=Math.max(current.maxDelta,current.delta);
    current.minDelta=Math.min(current.minDelta,current.delta);
    const level = current.levels.get(price) ?? [0,0,0];
    level[this.side+1] += size;
    current.levels.set(price,level);
    if (this.mode === 'touch' && current.high-current.low>=40) this.close();
  }
  newBar(price,time) {
    return {open:price,high:price,low:price,close:price,volume:0,delta:0,maxDelta:0,minDelta:0,trades:0,levels:new Map(),time};
  }
  extend(bar,price,time) {
    bar.high = Math.max(bar.high,price);
    bar.low = Math.min(bar.low,price);
    bar.close = price;
    bar.time = time;
  }
  close() {
    if (this.current) this.bars.push(this.current);
    this.current = null;
  }
}

module.exports = RangeBars;
