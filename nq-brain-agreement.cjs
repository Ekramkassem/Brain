const fs=require('node:fs');
const path=require('node:path');
const {readTape}=require('./nq-brain-tape.cjs');
const HeavyAbsorption=require('./nq-brain-heavy-absorption.cjs');
const {sessionPhase,phasePace}=require('./nq-brain-session-phase.cjs');
const {EntryReasons,AgreementWatch}=require('./nq-brain-entry-reasons.cjs');
const {SessionProfile,MarketStructure}=require('./nq-brain-market-structure.cjs');
const {barInputs,earlyAbsorption}=require('./nq-brain-bar-inputs.cjs');
const BrainRegime=require('./nq-brain-regime.cjs');
const footprintPatterns=require('./nq-deep-effort-patterns.cjs');
const DeepEffortCvd=require('./nq-deep-effort-cvd.cjs');
const DeepEffortZones=require('./nq-deep-effort-zones.cjs');
const ContextZones=require('./nq-brain-context-zones.cjs');
const DeepEffortCandidates=require('./nq-deep-effort-candidates.cjs');

const localMask=0x187f7n; // Exhaustion pattern, delta sign, tape, Lightning, and heavy absorption.
const regimeMask=0x1e6000n;
const regimeFlags=new Map([['FailedAuctionDown',0x20000n],['FailedAuctionUp',0x40000n],
  ['TrendDown',0x80000n],['RangeRotation',0x100000n]]);
const sourceMask=0x1fe00000n;
const sourceFlags=new Map([['ProfileVal',0x200000n],['ProfilePoc',0x400000n],['EFF None',0x800000n],
  ['EFF Imbalance',0x1000000n],['Imbalance',0x2000000n],['Absorption',0x4000000n],['Hvn',0x8000000n],
  ['VwapBand',0x10000000n]]);
const featureMask=value=>BigInt('0x'+(value||'0'));

function readQuotedCsv(file) {
  const text=fs.readFileSync(file,'utf8').trimEnd();
  const headerEnd=text.indexOf('\n');
  if(headerEnd<0) throw Error('Missing CSV records: '+file);
  const keys=text.slice(0,headerEnd).replace(/^\uFEFF/,'').trimEnd().split(',')
    .map(key=>key.replace(/^"|"$/g,''));
  return text.slice(headerEnd+1).split(/\r?\n(?="\d)/).map(record=>{
    const values=[...record.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(match=>match[1].replaceAll('""','"'));
    if(values.length!==keys.length) throw Error('Malformed CSV record: '+values[0]);
    return Object.fromEntries(keys.map((key,index)=>[key,values[index]]));
  });
}

function loadRules(file) {
  return readQuotedCsv(file).map(rule=>({rank:+rule.Rank,name:rule.Name,mask:featureMask(rule.RequiredMaskHex),
    stop:+rule.StopPoints,target:+rule.TargetPoints})).sort((a,b)=>a.rank-b.rank);
}

function resolveAgreement(row,rules,featureForSide) {
  const side=Math.sign(+row.Score);
  if(!side) return null;
  const key=side>0?'Bull':'Bear';
  if(row[key+'Decision']!=='Eligible') return null;
  const features=featureForSide(key,side);
  const matched=rules.filter(rule=>(features&rule.mask)===rule.mask);
  const winner=matched[0];
  return winner?{side,votes:matched.length,name:winner.name,stop:winner.stop,target:winner.target,
    ranks:matched.map(rule=>rule.rank)}:null;
}

function tapeBits(tape,bar,side) {
  let mask=0n;
  if(tape.fast) {
    mask|=0x10n;
    if(tape.acceleration>=1.5) mask|=0x20n;
    if(tape.streak>=2) mask|=0x80n;
    if(tape.response==='Progress'&&tape.direction===side) mask|=0x100n;
    if(tape.response==='Stall'&&tape.direction===-side) mask|=0x200n;
  }
  const rate=tape.tradesPerSecond;
  if(tape.phaseRatio>=1.8) mask|=0x40n;
  if(rate>0&&100*Math.abs((bar.close-bar.open)*4)/Math.max(1,bar.volume)<=2) mask|=0x400n;
  return mask;
}

function localBits({bar,tape,heavy,structureRead,patterns},side) {
  const deltaSide=Math.sign(bar.delta);
  const delta=deltaSide===side?4n:deltaSide===-side?2n:0n;
  const absorption=(side>0?heavy.heavyBid:heavy.heavyAsk)>0?0x10000n:0n;
  const lightning=structureRead.sweep===side?0x8000n:0n;
  const exhaust=(side>0?patterns.bull:patterns.bear).pattern==='EXHAUST'?1n:0n;
  return tapeBits(tape,bar,side)|delta|absorption|lightning|exhaust;
}

function locallyGeneratedFeatures(candidate,side) {
  const key=side>0?'bull':'bear',audit=candidate.candidates[key];
  if(!audit) return 0n;
  const sourceBits=audit.sources.split(',').reduce((bits,source)=>bits|(sourceFlags.get(source.trim())??0n),0n);
  const direction=candidate.localRegime.direction;
  const bias=direction===side?0x2000n:direction===-side?0x4000n:0n;
  return localBits(candidate,side)|sourceBits|bias|(regimeFlags.get(candidate.localRegime.name)??0n)|
    (audit.score>=8?0x800n:0n)|(audit.cvdPoints>=3?0x1000n:0n);
}

function researchFeatures(candidate,side,previous) {
  const key=side>0?'bull':'bear',audit=candidate.candidates[key],tape=candidate.tape;
  const features=new Set(['All accepted',audit.pattern,candidate.localRegime.name]);
  const bits=locallyGeneratedFeatures(candidate,side);
  for(const [flag,label] of [
    [2n,'Opposing delta'],[4n,'Agreeing delta'],[0x10n,'Fast tape'],[0x20n,'Fast acceleration 1.5x'],
    [0x40n,'Phase pace 1.8+'],[0x80n,'Fast streak 2+'],[0x100n,'Fast aligned progress'],[0x200n,'Fast directional stall'],
    [0x400n,'Tape low progress'],[0x800n,'Score 8+'],[0x1000n,'CVD points 3+'],[0x2000n,'Brain aligned'],
    [0x4000n,'Brain opposite'],[0x8000n,'Lightning agrees'],[0x10000n,'Heavy absorption same bar'],
  ]) if(bits&flag) features.add(label);
  if(tape.response==='Progress') features.add('Tape progress');
  if(tape.stallReclaimDirection===side) features.add('Recorded stall reclaim agrees');
  if(previous) {
    if((side>0?previous.heavy.heavyBid:previous.heavy.heavyAsk)>0)features.add('Heavy absorption previous bar');
    if(previous.structureRead.sweep===side)features.add('Lightning previous agrees');
    if(previous.tape.fast&&previous.tape.response==='Stall'&&previous.tape.direction===-side&&
       (candidate.bar.close-(previous.bar.high+previous.bar.low)/2)*side>0) features.add('Prior fast stall reclaimed');
  }
  for(const item of audit.sources.split(',').map(s=>s.trim()).filter(s=>s&&s!=='None')) features.add('Zone '+item);
  return [...features];
}

function loadStructureSettings(file) {
  if(!fs.existsSync(file)) return {};
  const settings=new Map([...fs.readFileSync(file,'utf8').matchAll(/^"([^"]+)","([^"]*)"\r?$/gm)]
    .map(([,name,value])=>[name,value]));
  const profile=settings.get('DeepEffortSignalProfile')??'Balanced';
  const preset={SniperStrict:[140,2],Balanced:[100,3],ManualArming:[60,4]}[profile];
  return {stackRatio:Number(settings.get('StackedImbalanceRatio')??3),
    stackLevels:Number(settings.get('StackedImbalanceMinLevels')??3),
    stackVolume:Number(settings.get('StackedImbalanceMinVolume')??20),
    stackDifference:Number(settings.get('StackedImbalanceMinDifference')??15),
    ignoreZero:settings.get('StackedImbalanceIgnoreZero')!=='False',
    patterns:{minDelta:Number(settings.get('DeepEffortMinDeltaThreshold')??90),
      ratio:Number(settings.get('DeepEffortImbalanceRatio')??3),
      printMax:Number(settings.get('DeepEffortExhaustionPrintMax')??5),
      useBrainStack:settings.get('DeepEffortUseBrainStackDetection')==='True',
      trap:settings.get('DeepEffortEnableTrap')!=='False',wall:settings.get('DeepEffortEnableBrickWall')!=='False',
      exhaust:settings.get('DeepEffortEnableExhaustion')!=='False'},
    cvd:{spread:Number(settings.get('DeepEffortCvdMinSpread')??35),
      strong:Number(settings.get('DeepEffortCvdStrongSpread')??140),
      macro:Number(settings.get('DeepEffortCvdMacroLookback')??95),
      printMax:Number(settings.get('DeepEffortExhaustionPrintMax')??5),
      absorption:preset?.[0]??Number(settings.get('DeepEffortCustomAbsorptionMinCvd')??140),
      sync:preset?.[1]??Number(settings.get('DeepEffortCustomCvdSyncBars')??2)},
    zones:{direct:Number(settings.get('DeepEffortDirectTouchToleranceTicks')??4),
      front:Number(settings.get('DeepEffortFrontRunProximityTicks')??16),
      minAge:Number(settings.get('DeepEffortMinAgeForFrontRunBars')??6),
      grace:Number(settings.get('DeepEffortSweepGraceBars')??3),
      overshoot:Number(settings.get('DeepEffortMaxSweepOvershootTicks')??48),
      extend:settings.get('DeepEffortExtendZonesInfinitely')!=='False',
      maxTouches:({SniperStrict:2,Balanced:3,ManualArming:99})[profile]??
        Number(settings.get('DeepEffortCustomMaxZoneTouches')??2),
      enableOrigin:settings.get('DeepEffortEnableZoneOriginCvdDiv')!=='False',
      minSpread:Number(settings.get('DeepEffortZoneOriginMinCvdSpread')??100),
      strong:Number(settings.get('DeepEffortCvdStrongSpread')??140),
      absorption:preset?.[0]??Number(settings.get('DeepEffortCustomAbsorptionMinCvd')??140)},
    context:{vwap:settings.get('UseEffortVwap')!=='False',profile:settings.get('UseEffortProfile')!=='False',
      delta:settings.get('UseEffortDeltaProfile')!=='False',tape:settings.get('UseEffortTapeSpeed')==='True',
      anchor:settings.get('VwapAnchor')??'Off',retest:settings.get('UseEffortRetest50')!=='False',
      hvn:true,hvnMinutes:30},
    candidates:{mode:settings.get('DeepEffortEngineMode')??'SniperAtZone',
      minCvd:({SniperStrict:2,ManualArming:1,Balanced:2})[profile]??Number(settings.get('DeepEffortCustomMinCvdTier')??2),
      emaBias:profile==='SniperStrict'||profile==='Custom'&&settings.get('DeepEffortCustomUseEmaBias')==='True',
      strictCooldown:profile==='SniperStrict'||profile==='Custom'&&settings.get('DeepEffortCustomStrictExtremeCooldown')==='True',
      requireZone:settings.get('DeepEffortRequireEffortZone')!=='False',
      requireCvd:settings.get('DeepEffortRequireCvdDivergence')!=='False',
      override:settings.get('DeepEffortAllowAPlusExtremeOverride')!=='False',
      extremeStd:Number(settings.get('DeepEffortExtremeVwapStdDev')??1.5),
      minSeconds:Number(settings.get('DeepEffortMinFadeBarSeconds')??3),
      cooldown:Number(settings.get('DeepEffortSameDirCooldownBars')??4),
      minScore:Number(settings.get('DeepEffortsMinScore')??6),
      stack:settings.get('DeepEffortEnableStacked')!=='False'}};
}

function loadLocalTape(file,priorProfile,structureSettings,priorRegime,rules,nativeStackFlags,onFrame,nativeTapeFrames,nativeEffortFrames,nativeProfileFrames) {
  const {columns,rows}=JSON.parse(fs.readFileSync(file,'utf8'));
  let prevBar=null,prevTape=null;
  const rates=[],byTime=new Map(),phaseRates=new Map();
  const absorption=new HeavyAbsorption();
  const entryReasons=new EntryReasons();
  const profile=new SessionProfile(),structure=new MarketStructure(structureSettings);
  const swingCvd=new DeepEffortCvd(structureSettings.cvd);
  const effortZones=new DeepEffortZones(structureSettings.zones);
  const regime=new BrainRegime(priorProfile,priorRegime);
  const contextZones=new ContextZones(structureSettings.context,priorProfile);
  const candidateEngine=new DeepEffortCandidates(structureSettings.candidates);
  const watch=new AgreementWatch();
  let watchIndex=0;
  const generated={candidates:[],proposals:[],stars:[],deferred:[]};
  let previousModel=null;
  const inputState={typicalPriceVolume:0,volume:0,cvd:0,cvdHistory:[]};
  const history=[];
  let finalProfile=null;
  for(const values of rows) {
    const bar=Object.fromEntries(columns.map((key,index)=>[key,values[index]]));
    const tape=readTape(bar,prevBar,prevTape,rates);
    const nativeTape=nativeTapeFrames?.[watchIndex];
    if(nativeTape) {
      [tape.seconds,tape.tradesPerSecond,tape.contractsPerSecond,tape.deltaPerSecond,tape.ratio,
        tape.fast,tape.direction,tape.response,tape.streak]=nativeTape;
      const metric=structureSettings.tapeMetric??'Trades';
      const rate=metric==='Trades'?tape.tradesPerSecond:
        metric==='Volume'?tape.contractsPerSecond:Math.abs(tape.deltaPerSecond);
      tape.acceleration=rate>0&&prevTape?.ratio>0&&tape.ratio!=null?tape.ratio/prevTape.ratio:null;
      tape.stallReclaimDirection=rate>0&&prevTape?.fast&&prevTape.response==='Stall'&&prevTape.direction&&
        (bar.close-(prevBar.high+prevBar.low)/2)*-prevTape.direction>=.25?-prevTape.direction:0;
    }
    tape.phase=sessionPhase(bar.epochMs);
    tape.phaseRatio=phasePace(tape.phase,tape.tradesPerSecond,phaseRates);
    const heavy=absorption.add(bar);
    const links=entryReasons.add(bar,heavy);
    const nativeProfile=nativeProfileFrames?.[watchIndex];
    const profileLevels=nativeProfile
      ?{poc:nativeProfile[0],vah:nativeProfile[1],val:nativeProfile[2],shape:nativeProfile[3],poorHigh:nativeProfile[4],poorLow:nativeProfile[5]}
      :profile.add(bar);
    const structureRead=structure.add(bar,nativeStackFlags?.[watchIndex]);
    const patterns=footprintPatterns(bar,structureSettings.patterns,structureRead);
    const zones=effortZones.add(bar,nativeEffortFrames?.[watchIndex]);
    const cvd=swingCvd.add(bar,zones);
    finalProfile=profileLevels;
    const inputs=barInputs(bar,inputState);
    const early=earlyAbsorption(inputs,history,{lookback:5,multiplier:1.25,clusterPercent:30});
    const localRegime=regime.add(bar,profileLevels,structure,inputs,history,early);
    const context=contextZones.add(bar,inputs,profileLevels,structure,regime,tape);
    const candidates=candidateEngine.add(bar,inputs,zones,context,cvd,patterns);
    history.push(inputs);
    if(history.length>20) history.shift();
    const list=byTime.get(bar.epochMs)??[];
    const modeled={bar,tape,heavy,links,profileLevels,structureRead,localRegime,patterns,cvd,zones,context,candidates,inputs,
      localMarkers:{event:structure.event,reaction:regime.reactionEvent}};
    const proposed=resolveAgreement({Score:candidates.score,BullDecision:candidates.bull?.decision,
      BearDecision:candidates.bear?.decision},rules,(_,side)=>locallyGeneratedFeatures(modeled,side));
    const stamp=new Date(bar.epochMs+7200000).toISOString().slice(0,23);
    const deferred=watch.advance(watchIndex++,stamp,bar,links,proposed);
    const side=Math.sign(candidates.score);
    if(side) {
      const key=side>0?'bull':'bear';
      generated.candidates.push({time:stamp,side,regime:localRegime.name,...candidates[key],
        features:researchFeatures(modeled,side,previousModel)});
    }
    if(proposed){
      generated.proposals.push({time:stamp,...proposed});
      if(proposed.votes>=5)generated.stars.push({time:stamp,reference:bar.close,...proposed});
    }
    if(deferred) generated.deferred.push(deferred);
    modeled.proposed=proposed;modeled.deferred=deferred;
    onFrame?.(modeled,{imbalance:contextZones.stacks,absorption:regime.zones,effort:effortZones.zones,retest:contextZones.retest});
    list.push(modeled);
    previousModel=modeled;
    byTime.set(bar.epochMs,list);
    prevBar=bar;prevTape=tape;
  }
  return {byTime,finalProfile,finalRegime:regime,generated};
}

function matchesRecorded(row,proposal) {
  return (proposal?.side??0)===+row.AgreementDirectionBeforeDisplayFilter &&
    (proposal?.votes??0)===+row.AgreementVotesBeforeDisplayFilter &&
    (proposal?.name??'')===row.AgreementWinnerBeforeDisplayFilter &&
    (!proposal||proposal.stop===+row.AgreementMatchStopPoints&&proposal.target===+row.AgreementMatchTargetPoints);
}

function main() {
  const [indexFile,reportsDir,output,reconciledBars,markerCsv]=process.argv.slice(2);
  if(!indexFile||!reportsDir||!output) throw Error('Usage: node nq-brain-agreement.cjs <index> <reports dir> <output.json>');
  const index=JSON.parse(fs.readFileSync(indexFile,'utf8'));
  const markersByBar=new Map();
  if(markerCsv) for(const line of fs.readFileSync(markerCsv,'utf8').trim().split(/\r?\n/)) {
    const fields=line.split(',').map(value=>value.replace(/^"|"$/g,''));
    if(fields[4]!=='Marker') throw Error('Invalid raw marker record');
    const bar=+fields[3];
    const list=markersByBar.get(bar)??[];
    list.push({kind:fields[6],side:fields[5]==='Bull'?1:-1});
    markersByBar.set(bar,list);
  }
  const results=[];
  let priorProfile=null;
  let priorRegime=null;
  for(const day of index.sessions.filter(day=>day.localReplay&&day.brainRuns.length)) {
    const run=[...day.brainRuns].sort((a,b)=>b.rows-a.rows)[0];
    const report=path.join(reportsDir,run.filename);
    const rules=loadRules(report.replace(/_research\.csv$/,'_agreement_rules.csv'));
    const useReconciled=day.date==='2026-11-25'&&reconciledBars;
    const barsFile=useReconciled?reconciledBars:path.join(path.dirname(indexFile),day.localReplay.bars);
    const structureSettings=loadStructureSettings(report.replace(/_research\.csv$/,'_settings.csv'));
    const local=loadLocalTape(barsFile,priorProfile,structureSettings,priorRegime,rules);
    priorProfile=local.finalProfile;
    priorRegime=local.finalRegime;
    const result={date:day.date,barsFile,structureSettings,bars:0,ruleCountsMatched:0,proposals:0,reconstructed:0,hybridComparable:0,
      hybridMatched:0,hybridProposals:0,hybridProposalMatches:0,heavyBidMatches:0,heavyAskMatches:0,
      phaseMatches:0,localBitsMatchedBothSides:0,entryReasonsMatched:0,
      deferredExpected:0,deferredReproduced:0,deferredAdditional:0,immediateExpected:0,immediateReproduced:0,
      immediateAdditional:0,examples:[],events:[],immediateEvents:[],deferredEvents:[]};
    result.marketStructure={poc:0,vah:0,val:0,trend:0,tag:0,sweep:0,sweepReference:0,sweepConfirmed:0,sweepAdditional:0};
    result.regime={matches:0,directionMatches:0,proposalMatches:0,proposalMismatches:0,confusion:{},examples:[]};
    result.footprintPatterns={compared:0,matched:0,examples:[]};
    result.swingCvd={signedCompared:0,signedMatched:0,signedMatchedAtEitherWindow:0,zoneOriginExcluded:0,
      agreementComparisons:0,agreementMatches:0,examples:[]};
    result.effortZones={compared:0,effortPresenceMatched:0,cvdPointsMatched:0,originCompared:0,originPointsMatched:0,examples:[]};
    result.localCvdProposal={compared:0,matched:0,examples:[]};
    result.contextZones={compared:0,exact:0,proposalComparisons:0,proposalMatches:0,sources:{},examples:[]};
    result.fullLocal={eligibleExpected:0,eligibleMatched:0,eligibleAdditional:0,proposalMatches:0,
      proposalDifferences:0,starsMatched:0,starsAdditional:0,starsMissing:0,deferredMatched:0,
      generated:{candidates:local.generated.candidates.length,proposals:local.generated.proposals.length,
        stars:local.generated.stars.length,deferred:local.generated.deferred.length}};
    const fullReport=path.join(path.dirname(output),'NQ-'+day.date.replaceAll('-','')+'-local-brain-signals.json');
    result.fullLocal.file=path.basename(fullReport);
    fs.writeFileSync(fullReport,JSON.stringify({date:day.date,barsFile,status:'local-brain-reconstruction',
      settings:{minimumVotes:5,bracket:'matched-rule',level2:false},...local.generated}));
    if(markerCsv&&day.date==='2026-11-25') result.markerComparison={structureMatches:0,zoneReactionMatches:0,examples:[]};
    const watch=new AgreementWatch();
    for(const row of readQuotedCsv(report)) {
      if(!row.Time.startsWith(day.date+'T')) continue;
      result.bars++;
      const recorded=key=>featureMask(row[key+'FeaturesHex']);
      if(['Bull','Bear'].every(key=>rules.filter(rule=>(recorded(key)&rule.mask)===rule.mask).length===+row[key+'RuleMatches']))
        result.ruleCountsMatched++;
      const proposal=resolveAgreement(row,rules,recorded);
      const proposalExists=+row.AgreementVotesBeforeDisplayFilter>0;
      if(+row.AgreementVotes>0) result.immediateExpected++;
      if(row.DeferredOrigin) result.deferredExpected++;
      if(proposalExists) result.proposals++;
      if(proposalExists&&matchesRecorded(row,proposal)) result.reconstructed++;
      if(!matchesRecorded(row,proposal)&&result.examples.length<10)
        result.examples.push({mode:'recorded-inputs',time:row.Time,expected:row.AgreementWinnerBeforeDisplayFilter,actual:proposal});
      const epoch=Date.parse(row.Time+'+02:00');
      const candidate=local.byTime.get(epoch)?.find(({bar})=>['Open','High','Low','Close','Volume','Delta']
        .every(key=>bar[key.toLowerCase()]===+row[key]));
      if(!candidate) continue;
      if(result.markerComparison) {
        const actual=candidate.localMarkers;
        const samples=markersByBar.get(+row.Bar)??[];
        const source=samples.find(marker=>['Choch','Bos','Sweep'].includes(marker.kind));
        const reaction=samples.findLast(marker=>marker.kind==='ZoneReaction')?.side??0;
        const event=source?source.side*({Bos:1,Choch:2,Sweep:3}[source.kind]):0;
        const markers=result.markerComparison;
        if(event===actual.event) markers.structureMatches++;
        if(reaction===actual.reaction) markers.zoneReactionMatches++;
        if((event!==actual.event||reaction!==actual.reaction)&&markers.examples.length<12)
          markers.examples.push({time:row.Time,bar:+row.Bar,reference:{event,reaction},local:actual,
            referenceTag:row.StructureTag,localTag:candidate.structureRead.tag});
      }
      result.hybridComparable++;
      const full=result.fullLocal,expectedDirection=Math.sign(+row.Score),candidateDirection=Math.sign(candidate.candidates.score);
      if(expectedDirection) full.eligibleExpected++;
      if(expectedDirection&&expectedDirection===candidateDirection) full.eligibleMatched++;
      if(candidateDirection&&candidateDirection!==expectedDirection) full.eligibleAdditional++;
      if(matchesRecorded(row,candidate.proposed)) {
        if(proposalExists) full.proposalMatches++;
      } else full.proposalDifferences++;
      const hasStar=candidate.proposed?.votes>=5,recordedStar=+row.AgreementVotes>0;
      if(hasStar&&!recordedStar) full.starsAdditional++;
      if(!hasStar&&recordedStar) full.starsMissing++;
      if(hasStar&&recordedStar&&matchesRecorded(row,candidate.proposed)) full.starsMatched++;
      if(row.DeferredOrigin&&candidate.deferred?.side===+row.DeferredSide&&candidate.deferred.votes===+row.DeferredVotes&&
         candidate.deferred.origin===row.DeferredOrigin.slice(0,23))full.deferredMatched++;
      for(const [key,side] of [['Bull','bull'],['Bear','bear']]) {
        const source=row[key+'CvdSource'],expected=+row[key+'CvdPoints'];
        if(row[key+'Decision']) {
          const comparison=result.effortZones;
          const points=candidate.cvd[side==='bull'?'combinedBull':'combinedBear'];
          const effort=candidate.zones[side+'Score']>0;
          const expectedEffort=row[key+'Sources'].startsWith('EFF ');
          const context=result.contextZones;
          const expectedContext=row[key+'Sources'].replace(/^EFF /,'').split(',').map(s=>s.trim()).filter(s=>s&&s!=='None');
          const localContext=candidate.context[side];
          context.compared++;
          if(expectedContext.join(',')===localContext.join(',')) context.exact++;
          else if(context.examples.length<8)context.examples.push({time:row.Time,side,expected:expectedContext,actual:localContext});
          for(const name of new Set([...expectedContext,...localContext])) {
            const counts=context.sources[name]??={expected:0,matched:0,additional:0};
            if(expectedContext.includes(name)) {
              counts.expected++;
              if(localContext.includes(name)) counts.matched++;
            } else counts.additional++;
          }
          comparison.compared++;
          if(effort===expectedEffort) comparison.effortPresenceMatched++;
          if(points===expected) comparison.cvdPointsMatched++;
          if(source==='Zone origin') {
            comparison.originCompared++;
            if(candidate.zones[side+'Origin']===expected) comparison.originPointsMatched++;
          }
          if((effort!==expectedEffort||points!==expected)&&comparison.examples.length<8)
            comparison.examples.push({time:row.Time,side,expectedEffort,effort,expected,points,source});
        }
        if(source==='Zone origin') {result.swingCvd.zoneOriginExcluded++;continue;}
        if(source!=='Signed CVD') continue;
        const standard=candidate.cvd[side],sweep=candidate.cvd[side==='bull'?'sweepBull':'sweepBear'];
        result.swingCvd.signedCompared++;
        if(expected===standard) result.swingCvd.signedMatched++;
        if(expected===standard||expected===sweep) result.swingCvd.signedMatchedAtEitherWindow++;
        else if(result.swingCvd.examples.length<8)
          result.swingCvd.examples.push({time:row.Time,side,expected,standard,sweep});
      }
      for(const [key,pattern] of [['Bull',candidate.patterns.bull],['Bear',candidate.patterns.bear]]) {
        const expected=row[key+'Pattern'];
        if(!['EXHAUST','TRAP','WALL'].includes(expected)&&!pattern.pattern) continue;
        result.footprintPatterns.compared++;
        if(expected===pattern.pattern) result.footprintPatterns.matched++;
        else if(result.footprintPatterns.examples.length<8)
          result.footprintPatterns.examples.push({time:row.Time,side:key,expected,actual:pattern.pattern});
      }
      if(candidate.localRegime.name===row.Regime) result.regime.matches++;
      else {
        const key=row.Regime+' → '+candidate.localRegime.name;
        result.regime.confusion[key]=(result.regime.confusion[key]??0)+1;
      }
      if(candidate.localRegime.direction===+row.AllowedDirection) result.regime.directionMatches++;
      const structure=result.marketStructure;
      if(candidate.profileLevels.poc===+row.SessionPOC) structure.poc++;
      if(candidate.profileLevels.vah===+row.SessionVAH) structure.vah++;
      if(candidate.profileLevels.val===+row.SessionVAL) structure.val++;
      if(candidate.structureRead.trend===+row.StructureTrend) structure.trend++;
      if(candidate.structureRead.tag===row.StructureTag) structure.tag++;
      const expectedSweep=row.SweepNow==='Bull'?1:row.SweepNow==='Bear'?-1:0;
      if(expectedSweep) structure.sweepReference++;
      if(candidate.structureRead.sweep===expectedSweep) {
        structure.sweep++;
        if(expectedSweep) structure.sweepConfirmed++;
      } else if(candidate.structureRead.sweep) structure.sweepAdditional++;
      if(candidate.heavy.heavyBid===+row.HeavyBid) result.heavyBidMatches++;
      if(candidate.heavy.heavyAsk===+row.HeavyAsk) result.heavyAskMatches++;
      if(candidate.tape.phase===row.Phase) result.phaseMatches++;
      if((recorded('Bull')&localMask)===localBits(candidate,1) &&
         (recorded('Bear')&localMask)===localBits(candidate,-1)) result.localBitsMatchedBothSides++;
      if(proposalExists) result.hybridProposals++;
      const rebuilt=resolveAgreement(row,rules,(key,side)=>(recorded(key)&~localMask)|localBits(candidate,side));
      const withLocalSources=resolveAgreement(row,rules,(key,side)=>{
        const sources=[...candidate.context[side>0?'bull':'bear']];
        if(!sources.length)sources.push('None');
        if((side>0?candidate.zones.bullScore:candidate.zones.bearScore)>0)sources[0]='EFF '+sources[0];
        const zoneFlags=sources.reduce((bits,source)=>bits|(sourceFlags.get(source)??0n),0n);
        return (recorded(key)&~(localMask|sourceMask))|localBits(candidate,side)|zoneFlags;
      });
      if(proposalExists||withLocalSources) {
        result.contextZones.proposalComparisons++;
        if(matchesRecorded(row,withLocalSources)) result.contextZones.proposalMatches++;
      }
      const zoneCvdProposal=resolveAgreement(row,rules,(key,side)=>{
        const tier=side>0?candidate.cvd.combinedBull:candidate.cvd.combinedBear;
        const effortScore=side>0?candidate.zones.bullScore:candidate.zones.bearScore;
        const context=row[key+'Sources'].replace(/^EFF /,'');
        let bits=tier>=3?0x1000n:0n;
        if(effortScore&&context==='None') bits|=0x800000n;
        if(effortScore&&context.split(',')[0].trim()==='Imbalance') bits|=0x1000000n;
        if(!effortScore&&context.split(',')[0].trim()==='Imbalance') bits|=0x2000000n;
        return (recorded(key)&~(localMask|0x3801000n))|localBits(candidate,side)|bits;
      });
      if(rebuilt||zoneCvdProposal) {
        result.localCvdProposal.compared++;
        if(matchesRecorded(row,zoneCvdProposal)) result.localCvdProposal.matched++;
        else if(result.localCvdProposal.examples.length<8)
          result.localCvdProposal.examples.push({time:row.Time,expected:proposal,actual:zoneCvdProposal});
      }
      const scoreSide=Math.sign(+row.Score);
      const scoreKey=scoreSide>0?'Bull':'Bear';
      if(scoreSide&&row[scoreKey+'Decision']==='Eligible'&&row[scoreKey+'CvdSource']==='Signed CVD') {
        const cvdProposal=resolveAgreement(row,rules,(key,side)=>{
          const tier=side>0?candidate.cvd.bull:candidate.cvd.bear;
          return (recorded(key)&~(localMask|0x1000n))|localBits(candidate,side)|(tier>=3?0x1000n:0n);
        });
        result.swingCvd.agreementComparisons++;
        if(matchesRecorded(row,cvdProposal)) result.swingCvd.agreementMatches++;
      }
      const withLocalRegime=resolveAgreement(row,rules,(key,side)=>{
        const {name,direction}=candidate.localRegime;
        const bias=direction===side?0x2000n:direction===-side?0x4000n:0n;
        return (recorded(key)&~(localMask|regimeMask))|localBits(candidate,side)|(regimeFlags.get(name)??0n)|bias;
      });
      if(matchesRecorded(row,withLocalRegime)) {
        if(proposalExists) result.regime.proposalMatches++;
      } else {
        result.regime.proposalMismatches++;
        if(result.regime.examples.length<6)
          result.regime.examples.push({time:row.Time,expectedRegime:row.Regime,localRegime:candidate.localRegime,
            expected:proposal,actual:withLocalRegime});
      }
      const entryMatch=[1,-1].every(side=>{
        const actual=candidate.links.get(side);
        const expected=row[side>0?'LongEntryReasons':'ShortEntryReasons']||'';
        return Boolean(actual.breakConfirm)===expected.includes('Continuation')&&
          Boolean(actual.absConfirm)===expected.includes('AbsorptionReversal');
      });
      if(entryMatch) result.entryReasonsMatched++;
      const deferred=watch.advance(+row.Bar,row.Time,candidate.bar,candidate.links,rebuilt);
      if(deferred) {
        result.deferredEvents.push(deferred);
        if(deferred.origin===row.DeferredOrigin&&deferred.side===+row.DeferredSide&&deferred.votes===+row.DeferredVotes)
          result.deferredReproduced++;
        else result.deferredAdditional++;
      }
      if(rebuilt?.votes>=5) {
        const reference=candidate.bar.close;
        const stopPrice=reference-rebuilt.side*rebuilt.stop,targetPrice=reference+rebuilt.side*rebuilt.target;
        result.immediateEvents.push({time:row.Time,...rebuilt,reference,stopPrice,targetPrice});
        if(+row.AgreementVotes===0) result.immediateAdditional++;
        if(rebuilt.votes===+row.AgreementVotes&&rebuilt.name===row.AgreementWinner&&reference===+row.AgreementReference&&
           stopPrice===+row.AgreementStop&&targetPrice===+row.AgreementTarget) result.immediateReproduced++;
      }
      if(matchesRecorded(row,rebuilt)) {
        result.hybridMatched++;
        if(proposalExists) result.hybridProposalMatches++;
      } else if(result.examples.length<10)
        result.examples.push({mode:'local-tape-delta-absorption',time:row.Time,expected:proposal,actual:rebuilt});
      if(rebuilt) result.events.push({time:row.Time,...rebuilt});
    }
    results.push(result);
  }
  fs.writeFileSync(output,JSON.stringify({status:'recorded-state-with-local-entry-confirmation',
    displaySettings:{minimumVotes:5,bracket:'matched-rule'},results},null,2)+'\n');
  for(const {examples,events,immediateEvents,deferredEvents,...summary} of results) console.log(summary);
}

module.exports={resolveAgreement,readQuotedCsv,loadLocalTape,loadRules,loadStructureSettings};
if(require.main===module) main();
