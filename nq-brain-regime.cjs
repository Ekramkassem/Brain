class BrainRegime {
  constructor(prior=null,carry=null) {
    this.prior=prior;
    this.zones=carry?.zones.map(zone=>({...zone,start:zone.start-carry.index,lastReaction:zone.lastReaction-carry.index}))??[];
    this.index=0;
    this.early=carry?.early?{...carry.early,expires:carry.early.expires-carry.index}:null;
    this.reaction=carry?.reaction?{...carry.reaction,expires:carry.reaction.expires-carry.index}:null;
    this.high=-Infinity;this.low=Infinity;
    this.sinceHigh=0;this.sinceLow=0;
    this.above=0;this.below=0;this.wasAbove=0;this.wasBelow=0;
    this.balance=null;
    this.reactionEvent=0;
  }
  add(bar,profile,structure,inputs,history,early) {
    const index=this.index++;
    this.reactionEvent=0;
    if(early) {
      const side=early.side==='Bull'?1:-1;
      this.early={side,expires:index+4};
      const mid=(early.zoneLow+early.zoneHigh)/2;
      const existing=this.zones.findLast(z=>z.side===side&&Math.abs((z.top+z.bottom)/2-mid)<=3);
      if(existing) {
        existing.top=Math.max(existing.top,early.zoneHigh);
        existing.bottom=Math.min(existing.bottom,early.zoneLow);
      } else this.zones.push({side,top:early.zoneHigh,bottom:early.zoneLow,start:index,lastReaction:index});
    }
    if(this.early?.expires<=index) this.early=null;
    if(this.reaction?.expires<=index) this.reaction=null;
    const range=Math.max(.25,bar.high-bar.low);
    const bidAtLow=bar.footprint.find(level=>level[0]===0)?.[1]??0;
    const askAtHigh=bar.footprint.find(level=>level[0]===Math.round((bar.high-bar.low)*4))?.[3]??0;
    this.zones=this.zones.filter(zone=>{
      if(index-zone.start<2) return true;
      const {side,top,bottom}=zone;
      if(side>0?bar.close<bottom-.5:bar.close>top+.5) return false;
      if(index-zone.lastReaction<3) return true;
      const support=this.early?.side===side||structure.event===3*side;
      const tapped=side>0?bar.low<=top+.5&&bar.close>=bottom-.25:bar.high>=bottom-.5&&bar.close<=top+.25;
      const reject=side>0?bar.close>bar.open||bar.close>=bar.high-range*.45||bar.close>top:
        bar.close<bar.open||bar.close<=bar.low+range*.45||bar.close<bottom;
      if(tapped&&reject&&(bar.delta*side>=-10||(side>0?bidAtLow:askAtHigh)<=8||support||
        (bar.close-(top+bottom)/2)*side>0)) {
        zone.lastReaction=index;
        this.reaction={side,expires:index+4};
        this.reactionEvent=side;
      }
      return true;
    });
    if(bar.high>=this.high){this.high=bar.high;this.sinceHigh=0;} else this.sinceHigh++;
    if(bar.low<=this.low){this.low=bar.low;this.sinceLow=0;} else this.sinceLow++;
    if(bar.close>profile.vah){this.wasAbove=++this.above;this.below=0;}
    else if(bar.close<profile.val){this.wasBelow=++this.below;this.above=0;}
    else {
      this.above=this.below=0;
      this.wasAbove=Math.max(0,this.wasAbove-1);
      this.wasBelow=Math.max(0,this.wasBelow-1);
    }
    // The exported window uses the same chart clock as the reference (+02:00).
    const clock=new Date(bar.epochMs+7200000);
    if(!this.balance&&(clock.getUTCHours()*60+clock.getUTCMinutes()>=990))
      this.balance={start:bar.epochMs,high:bar.high,low:bar.low,completed:false};
    else if(this.balance&&!this.balance.completed) {
      if(bar.epochMs-this.balance.start<=3600000) {
        this.balance.high=Math.max(this.balance.high,bar.high);
        this.balance.low=Math.min(this.balance.low,bar.low);
      } else this.balance.completed=true;
    }
    let freight=0,microBalance=false;
    if(history.length>=20) {
      const cvd=history.slice(-20).map(item=>item.cvd);
      const surge=inputs.cvd-history.at(-10).cvd;
      if(inputs.cvd>Math.max(...cvd)&&surge>=450) freight=1;
      if(inputs.cvd<Math.min(...cvd)&&surge<=-450) freight=-1;
    }
    if(history.length>=10&&!(Math.abs(structure.consecutive)>=2&&freight)) {
      const sample=[...history.slice(-9),bar];
      const tight=Math.max(...sample.map(b=>b.high))-Math.min(...sample.map(b=>b.low))<=42;
      const cvdChange=inputs.cvd-history.at(-9).cvd;
      microBalance=(tight&&this.sinceHigh>=4&&this.sinceLow>=4&&!freight)||
        (this.below>=3&&this.sinceLow>=5&&(tight||cvdChange>0))||
        (this.above>=3&&this.sinceHigh>=5&&(tight||cvdChange<0));
    }
    const balanceRange=this.balance?this.balance.high-this.balance.low:0;
    const upImpulse=(structure.consecutive>=2&&freight===1)||(structure.consecutive>=3&&bar.close>profile.poc);
    const downImpulse=(structure.consecutive<=-2&&freight===-1)||(structure.consecutive<=-3&&bar.close<profile.poc);
    const upAccepted=((this.above>=3||(this.balance?.completed&&bar.close>this.balance.high+balanceRange*.35))&&!microBalance)||upImpulse;
    const downAccepted=((this.below>=3||(this.balance?.completed&&bar.close<this.balance.low-balanceRange*.35))&&!microBalance)||downImpulse;
    const failedDown=(this.wasAbove>=1&&bar.close<profile.vah&&[-3,-2].includes(structure.event))||
      (this.prior?.vah>0&&bar.high>this.prior.vah&&bar.close<this.prior.vah&&bar.close<bar.open);
    const failedUp=(this.wasBelow>=1&&bar.close>profile.val&&[3,2].includes(structure.event))||
      (this.prior?.val>0&&bar.low<this.prior.val&&bar.close>this.prior.val&&bar.close>bar.open);
    const failedSide=this.reaction?.side??this.early?.side??(failedDown?-1:failedUp?1:0);
    if(failedSide) return {name:failedSide>0?'FailedAuctionUp':'FailedAuctionDown',direction:failedSide};
    if((upAccepted&&(structure.trend>=0||freight===1))||(freight===1&&bar.close>inputs.sessionVwap))
      return {name:'TrendUp',direction:1};
    if((downAccepted&&(structure.trend<=0||freight===-1))||(freight===-1&&bar.close<inputs.sessionVwap))
      return {name:'TrendDown',direction:-1};
    return {name:'RangeRotation',direction:2};
  }
}

module.exports=BrainRegime;
