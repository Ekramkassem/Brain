const fs = require('node:fs');
const readline = require('node:readline');
const RangeBars = require('./nq-range-bars.cjs');

const columns = ['epochMs','open','high','low','close','volume','delta','trades','footprint','maxDelta','minDelta'];
const tick = value => Math.round(Number(value) * 4);
const sessionKey = stamp => {
  const utc = Date.UTC(+stamp.slice(0,4), +stamp.slice(4,6)-1, +stamp.slice(6,8), +stamp.slice(9,11)+1);
  return new Date(utc).toISOString().slice(0,10);
};

async function* readTicks(file, kind) {
  const input = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  let previous = '';
  for await (const line of input) {
    if (!line.trim()) continue;
    const [stamp, price, bid, ask, size] = line.replace(/^\uFEFF/, '').split(';');
    if (!/^\d{8} \d{6} \d{7}$/.test(stamp) || stamp < previous || !(+price > 0))
      throw new Error('Invalid or unsorted '+kind+' tick at '+stamp);
    previous = stamp;
    yield {stamp, kind, price:tick(price), bid:tick(bid), ask:tick(ask), size:Number(size)};
  }
}

function rowsOf(model) {
  return model.bars.map(bar => [
    bar.time,bar.open/4,bar.high/4,bar.low/4,bar.close/4,bar.volume,bar.delta,bar.trades,
    [...bar.levels].sort(([a],[b])=>a-b).map(([price,sizes])=>[price-bar.low,...sizes]),bar.maxDelta,bar.minDelta
  ]);
}

async function importTicks(files, dates, onDay) {
  const sources = ['Bid','Ask','Last'].map(kind => readTicks(files[kind],kind));
  const heads = await Promise.all(sources.map(source => source.next()));
  const summaries = new Map();
  let date, model, quotes, bid=0, ask=0, hour='', key;
  function finish() {
    if (!model) return;
    const summary = summaries.get(date);
    summary.closedBars = model.bars.length;
    summary.openTailTrades = model.current?.trades ?? 0;
    onDay({date, columns, rows:rowsOf(model), summary},quotes);
  }
  try {
    while (heads.some(head => !head.done)) {
      let at = -1;
      for (let i=0;i<heads.length;i++) {
        if (!heads[i].done && (at<0 || heads[i].value.stamp<heads[at].value.stamp)) at=i;
      }
      const event = heads[at].value;
      heads[at] = await sources[at].next();
      if(event.stamp.slice(0,11)!==hour) {
        hour=event.stamp.slice(0,11); key=sessionKey(event.stamp);
      }
      if(key!==date) {
        finish(); date=key; bid=0; ask=0;
        model=dates.has(date)?new RangeBars('range-boundary'):null;
        quotes={times:[],bids:[],asks:[]};
        if(model) summaries.set(date,{Last:0,Bid:0,Ask:0,embeddedBbo:0,mergedBbo:0});
      }
      if(!model) continue;
      const count=summaries.get(date);
      count[event.kind]++;
      if(event.kind==='Bid') {bid=event.price;continue;}
      if(event.kind==='Ask') {ask=event.price;continue;}
      if(!(event.size>0)) continue;
      const time=Date.UTC(+event.stamp.slice(0,4),+event.stamp.slice(4,6)-1,+event.stamp.slice(6,8),
        +event.stamp.slice(9,11),+event.stamp.slice(11,13),+event.stamp.slice(13,15),+event.stamp.slice(16,19));
      const embedded=event.ask>event.bid&&event.bid>0;
      if(embedded) count.embeddedBbo++;
      else if(ask>bid&&bid>0) count.mergedBbo++;
      const bestBid=embedded?event.bid:bid, bestAsk=embedded?event.ask:ask;
      if(bestAsk>bestBid&&bestBid>0) {
        quotes.times.push(time); quotes.bids.push(bestBid); quotes.asks.push(bestAsk);
      }
      model.accept(time,event.price,bestBid,bestAsk,event.size);
    }
    finish();
    return summaries;
  } finally {
    await Promise.all(sources.map(source=>source.return()));
  }
}

module.exports = {importTicks};
