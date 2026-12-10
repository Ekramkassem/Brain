const tick=.25;

class DeepEffortZones {
  constructor(settings) {
    this.settings=settings;
    this.zones=[];
    this.run=null;
    this.previous=null;
    this.rawCvd=0;
    this.index=-1;
  }
  emit() {
    if(!this.run||this.run.length<2) return;
    const run=this.run;
    const midpoint=(run.high+run.low)/2;
    this.zones.push({side:run.side,bottom:run.side>0?run.low:midpoint,top:run.side>0?midpoint:run.high,
      cvdLow:run.cvdLow,cvdHigh:run.cvdHigh,start:this.index,end:null,touches:0,lastTouch:null});
  }
  add(bar,nativeEffort) {
    this.index++;
    const settings=this.settings;
    const cvdOpen=this.rawCvd;
    this.rawCvd+=bar.delta;
    const rawHigh=Math.max(cvdOpen,this.rawCvd,cvdOpen+bar.maxDelta);
    const rawLow=Math.min(cvdOpen,this.rawCvd,cvdOpen+bar.minDelta);
    const result={bullScore:0,bearScore:0,bullOrigin:0,bearOrigin:0};
    const previous=this.previous;
    this.previous=bar;
    if(!previous) return result;
    const duration=Math.max(1,Math.trunc((bar.epochMs-previous.epochMs)/1000));
    const volume=Math.max(1,bar.volume),body=Math.round(Math.abs(bar.close-bar.open)/tick);
    const percent=Math.abs(bar.delta)/volume*100;
    const side=bar.delta>=0?1:-1;
    const effort=nativeEffort??(percent>=10&&percent<=40&&Math.abs(bar.delta/(body+1))<=14&&duration<=45&&
      (side>0?bar.close>=bar.open:bar.close<bar.open));
    if(effort) {
      if(this.run?.side===side) {
        this.run.length++;
        this.run.low=Math.min(this.run.low,bar.low);this.run.high=Math.max(this.run.high,bar.high);
        this.run.cvdHigh=Math.max(this.run.cvdHigh,rawHigh);this.run.cvdLow=Math.min(this.run.cvdLow,rawLow);
      } else {
        this.emit();
        this.run={side,length:1,high:bar.high,low:bar.low,cvdHigh:rawHigh,cvdLow:rawLow};
      }
    } else {
      this.emit();
      this.run=null;
    }
    const direct=settings.direct*tick,front=Math.max(settings.direct,settings.front)*tick,overshoot=settings.overshoot*tick;
    this.zones=this.zones.filter(zone=>{
      const age=this.index-zone.start,bull=zone.side>0,key=bull?'bull':'bear';
      const floor=bull?zone.bottom:-zone.top,ceiling=bull?zone.top:-zone.bottom;
      const low=bull?bar.low:-bar.high,high=bull?bar.high:-bar.low;
      const close=bar.close*zone.side,open=bar.open*zone.side;
      const currentCvd=bull?rawLow:-rawHigh,originCvd=bull?zone.cvdLow:-zone.cvdHigh;
      const wick=Math.min(open,close)-low;
      const update=strength=>{
        result[key+'Score']=Math.max(result[key+'Score'],strength);
        if(!settings.enableOrigin||age<50) return;
        const difference=currentCvd-originCvd;
        let tier=0;
        if(difference>=settings.minSpread) tier=difference>=settings.strong*1.5?3:2;
        else if(age<=120&&(close>open||(high>low&&wick>=(high-low)*.40))&&low>=floor-direct&&
          difference<= -Math.max(settings.minSpread,settings.absorption))
          tier=Math.abs(difference)>=settings.strong*2?3:2;
        result[key+'Origin']=Math.max(result[key+'Origin'],tier);
      };
      const sweepRange=close>open&&low>=floor-overshoot&&close>=floor-front;
      if(zone.end===null) {
        const violated=Math.min(open,close)<floor;
        if(violated||(!settings.extend&&age>=20)) {
          zone.end=this.index;
          if(violated&&settings.grace>0&&zone.touches<=settings.maxTouches&&sweepRange) update(5);
        } else if(age>0) {
          const allowFront=age>=settings.minAge;
          const effective=allowFront?direct:0;
          const overlaps=low<=ceiling+effective&&high>=floor-effective;
          const priorLow=bull?previous.low:-previous.high;
          const frontRun=allowFront&&!overlaps&&low<=ceiling+front&&low>ceiling+direct&&low<=priorLow;
          if(overlaps||frontRun) {
            if(zone.lastTouch===null||this.index-zone.lastTouch>3) zone.touches++;
            zone.lastTouch=this.index;
            if(zone.touches<=settings.maxTouches)
              update(overlaps?(zone.touches===1?4:3):(zone.touches===1?2:1));
          }
        }
      } else if(this.index-zone.end<=settings.grace&&zone.touches<=settings.maxTouches+1&&
        low<floor&&sweepRange) update(5);
      return zone.end===null||this.index-zone.end<settings.grace;
    });
    return result;
  }
}
module.exports=DeepEffortZones;
