(() => {
  const byId=id=>document.getElementById(id);
  const data=window.nqReplaySignals;
  const summary=byId('replaySignalCount');
  if(!data) {summary.textContent='ملف الإشارات غير متاح.';return;}
  const day=byId('replaySignalDay'),type=byId('replaySignalType'),side=byId('replaySignalSide');
  const prev=byId('replaySignalsPrev'),next=byId('replaySignalsNext');
  const labels={star:'★ نجمة اتفاق',deferred:'تأكيد مؤجل',proposal:'اقتراح اتفاق',absorption:'امتصاص مبكر',
    tape:'Fast Tape',reclaim:'استرداد بعد تعثّر Tape',localStar:'★ نجمة المحرك المحلي',
    localDeferred:'تأكيد محلي مؤجل'};
  const option=(select,value,label)=>{
    const item=document.createElement('option');
    item.value=value;item.textContent=label;select.append(item);
  };
  option(day,'','كل الأيام');
  for(const item of data.coverage) option(day,item.day,item.day);
  option(type,'','كل الأنواع');
  for(const [key,label] of Object.entries(labels)) option(type,key,label);
  type.value='star';
  const pageSize=24;
  let page=0;
  const price=n=>n==null?'—':Number(n).toFixed(2);
  function render() {
    const rows=data.rows.filter(row=>(!day.value||row.day===day.value)&&(!type.value||row.type===type.value)&&
      (side.value===''||String(row.side)===side.value));
    const maxPage=Math.max(0,Math.ceil(rows.length/pageSize)-1);
    page=Math.min(page,maxPage);
    prev.disabled=page<=0;next.disabled=page>=maxPage;
    summary.textContent=rows.length?rows.length.toLocaleString('ar-EG')+' إشارة · صفحة '+(page+1)+' من '+(maxPage+1):'مفيش إشارات مطابقة للفلاتر.';
    const coverage=data.coverage.find(entry=>entry.day===day.value)?.reference;
    byId('replaySignalCoverage').textContent=coverage
      ?'مقطع المقارنة مع NinjaTrader من '+coverage.first.slice(0,8)+' إلى '+coverage.last.slice(0,8)+' · '+coverage.rows+' شمعة'
      :'النجوم والتأكيدات المؤجلة تغطي أوقات التقارير المحفوظة لكل يوم.';
    const body=byId('replaySignalRows');
    body.replaceChildren();
    for(const row of rows.slice(page*pageSize,(page+1)*pageSize)) {
      const tr=document.createElement('tr');
      const levels=row.stopPrice!==undefined?[row.reference,row.stopPrice,row.targetPrice].map(price).join(' / ')
        :row.low!==undefined?[row.low,row.high].map(price).join(' – ')
        :row.stop!==undefined?'وقف '+row.stop+' / هدف '+row.target+' نقطة':'—';
      const detail=[row.name,row.origin?'الأصل '+row.origin.slice(11,19):'',
        row.ratio!=null?'×'+row.ratio.toFixed(2):''].filter(Boolean).join(' · ');
      const values=[row.time.replace('T',' '),labels[row.type],row.side>0?'شراء':row.side<0?'بيع':'محايد',
        row.votes??'—',levels,detail||'—'];
      for(const [index,value] of values.entries()){
        const cell=document.createElement('td');
        if(index===0||index===4) cell.dir='ltr';
        cell.textContent=value;
        const tradeGroup={star:'Brain ★ agreement',deferred:'Brain deferred confirmation',
          localStar:'Local Brain ★ agreement',localDeferred:'Local Brain deferred confirmation',
          absorption:'Early absorption',reclaim:'Tape stall reclaim'}[row.type]??
          (row.type==='tape'?{Progress:'Tape progress',Stall:'Fade tape stall'}[row.name]:undefined);
        if(index===5&&tradeGroup) {
          const link=document.createElement('a');
          link.href='#localTapeTrades';link.textContent='صفقات اليوم';
          link.addEventListener('click',()=>document.dispatchEvent(new CustomEvent('nq-open-signal-trades',
            {detail:{name:tradeGroup,date:row.day}})));
          cell.append(document.createTextNode(' · '),link);
        }
        tr.append(cell);
      }
      body.append(tr);
    }
  }
  for(const filter of [day,type,side]) filter.addEventListener('change',()=>{page=0;render();});
  prev.addEventListener('click',()=>{page--;render();});
  next.addEventListener('click',()=>{page++;render();});
  render();
})();
