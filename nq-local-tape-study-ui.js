(() => {
  const report=window.nqLocalTapeStudy;
  const combo=document.getElementById('localTapeCombination');
  const mode=document.getElementById('localTapeMode');
  const message=document.getElementById('localTapeSummary');
  const days=document.getElementById('localTapeDays');
  const tradeDay=document.getElementById('localTapeTradeDay');
  const tradeRows=document.getElementById('localTapeTradeRows');
  const tradeStatus=document.getElementById('localTapeTradeCount');
  const back=document.getElementById('localTapeTradePrev'),next=document.getElementById('localTapeTradeNext');
  const pageSize=20;
  let page=0,active=null;
  if (!report) {
    message.textContent='ملف نتائج الاختبار غير متاح.';
    combo.disabled=mode.disabled=true;
    return;
  }
  const format=new Intl.NumberFormat('ar-EG',{maximumFractionDigits:2});
  for (const date of [...report.method.train,...report.method.validation]) {
    const option=document.createElement('option');option.value=option.textContent=date;tradeDay.append(option);
  }
  for (const [index,row] of report.results.entries()) {
    const option=document.createElement('option');
    option.value=index;
    option.textContent=row.name;
    combo.append(option);
  }
  const stamp=t=>new Date(t+7200000).toISOString().slice(0,19).replace('T',' ');
  const pricePair=(a,b)=>a.toFixed(2)+' / '+b.toFixed(2);
  function renderTrades() {
    const selected=active?.days.filter(day=>!tradeDay.value||day.date===tradeDay.value)??[];
    const trades=selected.flatMap(day=>(day.fills??[]).map(fill=>({day:day.date,...fill})));
    const count=trades.length,lastPage=Math.max(0,Math.ceil(count/pageSize)-1);
    page=Math.min(lastPage,page);
    back.disabled=page<=0;next.disabled=page>=lastPage;
    tradeRows.replaceChildren();
    tradeStatus.textContent=count?format.format(count)+' صفقة · صافي '+format.format(trades.reduce((s,t)=>s+t.net,0))+
      ' نقطة · صفحة '+(page+1)+' من '+(lastPage+1):'مفيش صفقات للتركيبة والإعداد واليوم المحددين.';
    for(const fill of trades.slice(page*pageSize,(page+1)*pageSize)) {
      const row=document.createElement('tr');
      const values=[fill.day,stamp(fill.entryTime),stamp(fill.exitTime),fill.direction>0?'شراء':'بيع',
        pricePair(fill.entry,fill.exit),pricePair(fill.stop,fill.target),{TP:'هدف',SL:'وقف',TIME:'زمني'}[fill.outcome],
        format.format(fill.net),[fill.rule,fill.votes?'اتفاق '+fill.votes:''].filter(Boolean).join(' · ')||'—'];
      for(const [i,value] of values.entries()) {
        const cell=document.createElement('td');
        if([0,1,2,4,5].includes(i)) cell.dir='ltr';
        cell.textContent=value;row.append(cell);
      }
      tradeRows.append(row);
    }
  }
  function render() {
    const strategy=report.results[Number(combo.value)];
    const matchedOption=mode.querySelector('option[value="matched"]');
    if(matchedOption) matchedOption.disabled=!strategy?.matched;
    if(mode.value==='matched'&&!strategy?.matched) mode.value='fixed';
    const result=active=strategy?.[mode.value];
    page=0;
    days.replaceChildren();
    if(!result) {
      message.textContent='عدد صفقات الشراء والبيع في العينة الأولى غير كافٍ لاختيار إعداد لهذه التركيبة.';
      renderTrades();
      return;
    }
    const test=result.validation;
    message.textContent=(mode.value==='matched'?'وقف وهدف حسب الإشارة':('وقف '+result.stop+' · هدف '+result.target))+
      ' · جلسات التحقق '+format.format(test.net)+' نقطة من '+format.format(test.trades)+' صفقة · '+format.format(test.positiveDays)+' أيام موجبة';
    for(const day of result.days) {
      const tr=document.createElement('tr');
      const group=report.method.validation.includes(day.date)?'تحقق':'اختيار';
      for(const [i,value] of [day.date,group,day.trades,day.tp,day.sl,day.timeout,day.net].entries()) {
        const cell=document.createElement('td');
        if(i===0) {
          const button=document.createElement('button');button.type='button';button.textContent=value;
          button.addEventListener('click',()=>{tradeDay.value=day.date;page=0;renderTrades();});
          cell.append(button);
        } else cell.textContent=typeof value==='number'?format.format(value):value;
        tr.append(cell);
      }
      days.append(tr);
    }
    renderTrades();
  }
  combo.addEventListener('change',render);
  mode.addEventListener('change',render);
  tradeDay.addEventListener('change',()=>{page=0;renderTrades();});
  back.addEventListener('click',()=>{page--;renderTrades();});
  next.addEventListener('click',()=>{page++;renderTrades();});
  document.addEventListener('nq-open-signal-trades',event=>{
    const {name,date}=event.detail;
    const index=report.results.findIndex(row=>row.name===name);
    if(index<0) return;
    combo.value=String(index);
    mode.value=report.results[index].matched?'matched':'fixed';
    tradeDay.value=date;
    render();
  });
  render();
})();
