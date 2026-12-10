(() => {
  const offset=1e12;
  const keyFor=(day)=>Math.floor((Date.parse(day+'T00:00:00Z')-Date.UTC(2026,10,1))/86400000)*offset;
  const withinDate=t=>((t+7200000)%86400000)*1024;
  function chronology(t,index=0) {
    return withinDate(t)+((index%1024)+1024)%1024;
  }
  window.nqBuildLegacyMultiday=({original,extended,archive11,data,groups,paths,source,scenario,date})=>{
    const trades=[],membership=new Map();
    const keep=day=>!date||day===date;
    const add=(name,ids)=>{
      if(!membership.has(name))membership.set(name,[]);
      membership.get(name).push(...ids);
    };
    const addArchive=(archive,day)=>{
      if(!archive||!keep(day))return;
      const base=keyFor(day),start=trades.length;
      for(const [seq,phase,last,stops,targets,adverse,meta] of archive.paths) {
        trades.push([base+seq,phase,[base+last[0],last[1]],stops.map(hit=>hit?[base+hit[0],hit[1]]:null),
          targets.map(hit=>hit?base+hit:0),adverse.map(hit=>base+hit),[...meta.slice(0,8),day]]);
      }
      for(const [name,ids] of archive.groups)add(name,ids.map(id=>start+id));
    };
    if(scenario==='brackets'){
      addArchive({...original,paths:extended},'2026-11-10');
      return {paths:trades,groups:[...membership],dates:keep('2026-11-10')?['2026-11-10']:[]};
    }
    if(scenario==='5m') {
      addArchive(original,'2026-11-10');
      addArchive(archive11,'2026-11-11');
    }
    const chosen=source==='model'?[...groups,...data.groups.filter(group=>group.source==='Local replay')]:data.groups;
    const lookup=new Map();
    for(const [dayIndex,{date:session}] of data.days.entries()) {
      if(!keep(session))continue;
      const base=keyFor(session),signalRows=paths[scenario]?.[session]??[];
      const ids=new Map();
      lookup.set(dayIndex,ids);
      for(const [id,fill] of signalRows.entries()) {
        const [start,direction,entryTime,entryTicks,timeoutTime,timeoutMove,take,stop]=fill;
        const chrono=(time,order)=>base+chronology(time,order);
        const phase=(start+7200000)%86400000>=16.5*3600000?1:0;
        const index=trades.length;
        trades.push([chrono(start),phase,[chrono(timeoutTime,1023),timeoutMove-2],
          original.stops.map(s=>{const h=stop[s*4-1];return h?[chrono(h[1],h[0]),h[2]-2]:null;}),
          original.targets.map(t=>{const h=take[t*4];return h?chrono(h[1],h[0]):0;}),
          stop.map(h=>chrono(h[1],h[0])),
          [start,direction,entryTicks,entryTime,timeoutTime,
            original.stops.map(s=>stop[s*4-1]?.[1]??0),original.targets.map(t=>take[t*4]?.[1]??0),entryTicks/4,session]]);
        ids.set(id,index);
      }
    }
    for(const group of chosen) {
      const legs=group.scenarios[scenario]?.paths;
      if(!legs)continue;
      const ids=[];
      for(const [dayIndex,dayIds] of legs.entries()){
        const map=lookup.get(dayIndex);if(map)for(const id of dayIds)if(map.has(id))ids.push(map.get(id));
      }
      if(ids.length)add(group.name,ids);
    }
    for(const ids of membership.values())ids.sort((a,b)=>trades[a][0]-trades[b][0]);
    return {paths:trades,groups:[...membership],dates:[...new Set(trades.map(row=>row[6][8]))]};
  };
})();
