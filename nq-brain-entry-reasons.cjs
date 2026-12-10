const tick=.25, windowBars=6;

class EntryReasons {
  constructor() {
    this.history=[];
    this.sides=new Map([[1,{}],[-1,{}]]);
    this.index=0;
  }
  add(bar,heavy) {
    const result=new Map([[1,{}],[-1,{}]]);
    if(this.history.length===3) {
      const priorLow=Math.min(...this.history.map(b=>b.low));
      const priorHigh=Math.max(...this.history.map(b=>b.high));
      const cvd=bar.delta+this.history[2].delta+this.history[1].delta;
      for(const side of [1,-1]) {
        const state=this.sides.get(side), links=result.get(side);
        const edge=side>0?priorHigh:priorLow;
        const touch=side>0?bar.low:bar.high;
        const live=watch=>watch&&this.index-watch.index<=windowBars;
        if(live(state.breakout)) {
          const level=state.breakout.price;
          if((bar.close-level)*side<0) state.breakout=null;
          else if((touch-level)*side<=tick&&(bar.close-level)*side>=tick&&cvd*side>0) {
            links.breakConfirm=level;state.breakout=null;
          }
        }
        if(live(state.absorption)) {
          const level=state.absorption.price;
          if((touch-level)*side< -tick) state.absorption=null;
          else if((bar.close-level)*side>=tick&&bar.delta*side>0) {
            links.absConfirm=level;state.absorption=null;
          }
        }
        if((bar.close-edge)*side>=tick&&cvd*side>0&&!live(state.breakout))
          state.breakout={index:this.index,price:edge};
        if((side>0?heavy.heavyBid:heavy.heavyAsk)>0&&bar.delta*side<0&&
          (touch-(side>0?priorLow:priorHigh))*side<=tick)
          state.absorption={index:this.index,price:touch};
        if(live(state.breakout)) links.breakWatch=state.breakout.price;
        if(live(state.absorption)) links.absWatch=state.absorption.price;
      }
    }
    this.history.push(bar);
    if(this.history.length>3) this.history.shift();
    this.index++;
    return result;
  }
}

class AgreementWatch {
  constructor(){this.watches=new Map();}
  advance(index,time,bar,links,proposal) {
    let resolved=null;
    for(const side of [1,-1]) {
      const current=links.get(side);
      let watch=this.watches.get(side);
      if(watch) {
        const adverse=side>0?bar.low:bar.high;
        if(index-watch.index>windowBars||(adverse-watch.price)*side<= -watch.proposal.stop) watch=null;
        else if((watch.breakWatch>0&&current.breakConfirm===watch.breakWatch)||
                (watch.absWatch>0&&current.absConfirm===watch.absWatch)) {
          if(!resolved||watch.proposal.votes>resolved.votes) resolved={...watch.proposal,
            time,origin:watch.time,reference:bar.close};
          watch=null;
        } else {
          if(watch.breakWatch!==current.breakWatch) watch.breakWatch=0;
          if(watch.absWatch!==current.absWatch) watch.absWatch=0;
          if(!watch.breakWatch&&!watch.absWatch) watch=null;
        }
      }
      if(proposal?.side===side&&!current.breakConfirm&&!current.absConfirm&&
         (current.breakWatch||current.absWatch)&&(!watch||proposal.votes>watch.proposal.votes))
        watch={index,time,price:bar.close,proposal,breakWatch:current.breakWatch,absWatch:current.absWatch};
      if(watch) this.watches.set(side,watch);else this.watches.delete(side);
    }
    return resolved;
  }
}
module.exports={EntryReasons,AgreementWatch};
