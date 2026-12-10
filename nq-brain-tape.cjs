const defaults={baselineBars:30,fastMultiplier:1.8,minDeltaPct:15,metric:'Trades'};

function readTape(bar, priorBar, priorTape, rates, settings=defaults) {
  const tape={seconds:null,tradesPerSecond:null,contractsPerSecond:null,deltaPerSecond:null,
    ratio:null,fast:false,direction:0,response:'Unmeasured',streak:0,acceleration:null,stallReclaimDirection:0};
  if(!priorBar) return tape;
  const seconds=(bar.epochMs-priorBar.epochMs)/1000;
  tape.seconds=seconds>=0?seconds:null;
  if(seconds<=0||bar.volume<=0) return tape;
  tape.tradesPerSecond=bar.trades>0?bar.trades/seconds:null;
  tape.contractsPerSecond=bar.volume/seconds;
  tape.deltaPerSecond=bar.delta/seconds;
  const rate=settings.metric==='Trades'?tape.tradesPerSecond:
    settings.metric==='Volume'?tape.contractsPerSecond:Math.abs(tape.deltaPerSecond);
  if(rate===null) return tape;
  tape.response='Warming up';
  if(rates.length>=settings.baselineBars) {
    const sorted=[...rates].sort((a,b)=>a-b);
    const median=(sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2;
    tape.ratio=median>0?rate/median:null;
    tape.fast=tape.ratio>=settings.fastMultiplier;
    tape.response=tape.fast?'Mixed':'Normal';
    if(tape.fast) {
      tape.direction=Math.abs(100*bar.delta/bar.volume)>=settings.minDeltaPct?Math.sign(bar.delta):0;
      if(tape.direction) {
        const progress=tape.direction*(bar.close-bar.open)*4;
        const location=(bar.close-bar.low)/Math.max(.25,bar.high-bar.low);
        const closeLocation=tape.direction<0?1-location:location;
        if(progress>=4&&closeLocation>=.7) tape.response='Progress';
        else if(progress<=2&&closeLocation<=.6) tape.response='Stall';
      }
      tape.streak=priorTape?.fast&&priorTape.direction===tape.direction?priorTape.streak+1:1;
    }
  }
  rates.push(rate);
  if(rates.length>settings.baselineBars) rates.shift();
  if(rate>0&&priorTape) {
    if(priorTape.ratio>0&&tape.ratio!==null) tape.acceleration=tape.ratio/priorTape.ratio;
    if(priorTape.fast&&priorTape.response==='Stall'&&priorTape.direction&&
      (bar.close-(priorBar.high+priorBar.low)/2)*-priorTape.direction>=.25)
      tape.stallReclaimDirection=-priorTape.direction;
  }
  return tape;
}

module.exports={readTape,defaults};
