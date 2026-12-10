function footprintPatterns(bar,settings,brainStructure) {
  const range=bar.high-bar.low;
  if(range<=0) return {bull:{},bear:{}};
  const levels=Math.round(range*4)+1;
  const bid=new Array(levels).fill(0),ask=new Array(levels).fill(0);
  let maxVolume=0,poc=bar.low;
  for(const [offset,b,u,a] of bar.footprint) {
    bid[offset]=b;ask[offset]=a;
    if(b+u+a>maxVolume){maxVolume=b+u+a;poc=bar.low+offset*.25;}
  }
  let bullRun=0,bearRun=0,bullStack=false,bearStack=false;
  for(let offset=0;offset<levels;offset++) {
    bullRun=offset>0&&ask[offset]>=bid[offset-1]*settings.ratio&&ask[offset]>=10?bullRun+1:0;
    bearRun=offset+1<levels&&bid[offset]>=ask[offset+1]*settings.ratio&&bid[offset]>=10?bearRun+1:0;
    bullStack||=bullRun>=3;
    bearStack||=bearRun>=3;
  }
  if(settings.useBrainStack) {
    bullStack=brainStructure.bullStack;
    bearStack=brainStructure.bearStack;
  }
  const read=(side,stack)=>{
    const bull=side>0;
    const wick=bull?Math.min(bar.open,bar.close)-bar.low:bar.high-Math.max(bar.open,bar.close);
    const rejection=(bar.close-bar.open)*side>0||wick>=range*.30;
    const against=bar.delta*side<= -settings.minDelta;
    const nearPoc=bull?poc<=bar.low+range*.25:poc>=bar.high-range*.25;
    const brick=settings.wall&&against&&Math.abs(bar.close-bar.open)<=range*.35&&wick>=range*.50;
    const trap=settings.trap&&against&&nearPoc&&rejection;
    const print=bull?bid[0]:ask.at(-1);
    const exhaust=settings.exhaust&&print<=settings.printMax&&(bull?bar.close>bar.low:bar.close<bar.high)&&
      (rejection||stack);
    return {brick,trap,exhaust,stack,pattern:brick?'WALL':trap?'TRAP':exhaust?'EXHAUST':null};
  };
  return {bull:read(1,bullStack),bear:read(-1,bearStack)};
}
module.exports=footprintPatterns;
