const JobTrends = (() => {
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'
  });
  let period='week', ongoing=false, basis='receivedAt', group='Dạng nội dung', focus='', query='', combination='', activeTab='topics', heatMode='all', countrySort='jobs', heatCell='0,0';
  let rate=0, fixed=0, budgetType='all';
  const dateOf = value => {
    const date = new Date(value || '');
    if (!Number.isFinite(+date)) return null;
    const fields=Object.fromEntries(dateParts.formatToParts(date).map(part=>[part.type,part.value]));
    return {day:fields.year+'-'+fields.month+'-'+fields.day,hour:Number(fields.hour)};
  };
  const iso = date => date.toISOString().slice(0,10);
  const shifted = (date,days) => new Date(+date + days*86400000);
  const percent = (n,d) => d ? new Intl.NumberFormat('vi',{maximumFractionDigits:1}).format(n/d*100)+'%' : '—';
  const usd = value => value === null ? '—' : new Intl.NumberFormat('vi',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(value);
  const median = values => {
    if(!values.length)return null;
    values.sort((a,b)=>a-b);
    return (values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2;
  };
  const amount = job => {
    const budget=JobFilters.budget(job);
    return budget ? (budget.min+budget.max)/2 : null;
  };
  const select = (id,items,value) => '<select id="'+id+'">'+items.map(([key,label])=>`<option value="${esc(key)}" ${key===value?'selected':''}>${esc(label)}</option>`).join('')+'</select>';

  function periods(today, kind, current) {
    const date=new Date(today+'T00:00:00Z');
    const monday=shifted(date,-((date.getUTCDay()+6)%7));
    const month=offset=>new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+offset,1));
    const start=offset=>kind==='month'?month(offset):kind==='week'?shifted(monday,offset*7):shifted(date,offset);
    const offset=current?0:-1;
    const first=start(offset), previous=start(offset-1), previousEnd=shifted(first,-1);
    const aligned=shifted(previous,Math.round((date-first)/86400000));
    return [[iso(previous),iso(current?new Date(Math.min(+aligned,+previousEnd)):previousEnd)],
      [iso(first),current?today:iso(shifted(start(0),-1))]];
  }

  async function trends(container) {
    try{
      const rows=await api('/api/job-trends');
      if(!container.isConnected)return;
      function render(){
        const filtersOpen=container.querySelector('.trend-filter')?.open;
        const [previous,current]=periods(dateOf(Date.now()).day,period,ongoing);
        const timed=rows.map(job=>({...job,date:dateOf(job[basis])})).filter(job=>job.date);
        const inRange=range=>timed.filter(job=>job.date.day>=range[0]&&job.date.day<=range[1]);
        const older=inRange(previous),newer=inRange(current);
        const groups=[...new Set(rows.flatMap(job=>Object.keys(job.labels||{})))];
        if(groups.length&&!groups.includes(group))group=groups[0];
        const sumLabels=(items,keywords=false)=>{
          const totals=new Map();
          for(const item of items){
            const tags=keywords?item.keywords:item.labels?.[group];
            for(const tag of new Set(tags||[]))totals.set(tag,(totals.get(tag)||0)+1);
          }
          return totals;
        };
        const compare=(before,after)=>{
          const totals=new Set([...before.keys(),...after.keys()]);
          return [...totals].map(name=>({name,before:before.get(name)||0,after:after.get(name)||0}))
            .sort((a,b)=>(b.after-b.before)-(a.after-a.before)||b.after-a.after||a.name.localeCompare(b.name));
        };
        const labels=compare(sumLabels(older),sumLabels(newer));
        const matchesLabel=job=>(!focus||job.labels?.[group]?.includes(focus))&&
          (!combination||Object.entries(job.labels||{}).some(([key,tags])=>tags.some(tag=>JSON.stringify([key,tag])===combination)));
        const focused=newer.filter(matchesLabel);
        const olderFocused=older.filter(matchesLabel);
        const combinedOptions=[...new Map(rows.flatMap(job=>Object.entries(job.labels||{}).filter(([key])=>key!==group)
          .flatMap(([key,tags])=>tags.map(tag=>[JSON.stringify([key,tag]),key+' · '+tag]))))].sort((a,b)=>a[1].localeCompare(b[1]));
        const words=compare(sumLabels(olderFocused,true),sumLabels(focused,true));
        const hours=Array.from({length:24},(_,hour)=>focused.filter(job=>job.date.hour===hour));
        const days=new Map();
        for(let day=new Date(current[0]+'T00:00:00Z');iso(day)<=current[1];day=shifted(day,1))days.set(iso(day),0);
        for(const job of focused)days.set(job.date.day,days.get(job.date.day)+1);
        const countries=new Map();
        for(const job of focused){
          const key=job.country||'Chưa rõ';
          if(!countries.has(key))countries.set(key,[]);
          countries.get(key).push(job);
        }
        const stars=items=>items.filter(job=>Number.isInteger(job.stars));
        const low=items=>items.filter(job=>job.stars===1||job.stars===2).length;
        const high=items=>items.filter(job=>job.stars===5).length;
        const strong=items=>items.filter(job=>{
          const budget=JobFilters.budget(job);
          return job.stars===5&&budget&&(budgetType==='all'||budget.type===budgetType)&&budget.min>=(budget.type==='hourly'?rate:fixed);
        }).length;
        const finances=(items,type)=>median(items.filter(job=>JobFilters.budget(job)?.type===type).map(amount));
        const topHour=hours.reduce((best,items,h)=>items.length>hours[best].length?h:best,0);
        const bestHour=hours.reduce((best,items,h)=>strong(items)>strong(hours[best])?h:best,0);
        const spent=items=>median(items.map(job=>job.totalSpent).filter(Number.isFinite));
        const countryValue=items=>countrySort==='spent'?spent(items):countrySort==='hourly'?finances(items,'hourly'):
          countrySort==='fixed'?finances(items,'fixed'):countrySort==='low'?(stars(items).length?low(items)/stars(items).length:null):items.length;
        const countryRows=[...countries.entries()].sort((a,b)=>(countryValue(b[1])??-1)-(countryValue(a[1])??-1)||b[1].length-a[1].length);
        const heatDays=Array.from({length:7},()=>Array.from({length:24},()=>[]));
        for(const job of focused){
          const weekday=(new Date(job.date.day+'T00:00:00Z').getUTCDay()+6)%7;
          heatDays[weekday][job.date.hour].push(job);
        }
        const heatValue=items=>heatMode==='stars'?high(items):heatMode==='budget'?strong(items):items.length;
        const heatMax=Math.max(1,...heatDays.flat().map(heatValue));
        const weekdays=['Thứ 2','Thứ 3','Thứ 4','Thứ 5','Thứ 6','Thứ 7','Chủ nhật'];
        const heatmap=`<div class="trend-heat-scroll"><table class="trend-heat"><thead><tr><th>Ngày</th>${Array.from({length:24},(_,h)=>`<th>${h}</th>`).join('')}</tr></thead><tbody>
          ${heatDays.map((row,d)=>`<tr><th>${weekdays[d]}</th>${row.map((items,h)=>{
            const amount=heatValue(items), level=amount?Math.ceil(amount/heatMax*4):0;
            return `<td><button type="button" class="trend-heat-cell level-${level}" data-trend-heat="${d},${h}" tabindex="${heatCell===d+','+h?0:-1}" aria-label="${weekdays[d]}, ${h} giờ: ${amount} job">${amount||'·'}</button></td>`;
          }).join('')}</tr>`).join('')}</tbody></table></div>`;
        const grid=(headers,body)=>`<div class="analytics-table-scroll"><table><thead><tr>${headers.map(label=>`<th>${label}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
        const filtered=labels.filter(row=>row.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
        const delta=n=>n>0?'+'+n:String(n);
        const activeDay=[...days].reduce((best,item)=>item[1]>best[1]?item:best,['',0]);
        const dateLabel=day=>day?day.slice(8)+'/'+day.slice(5,7):'—';
        const maximum=Math.max(1,...days.values());
        const bars=[...days].map(([day,count])=>{
          const level=count?Math.max(1,Math.ceil(count/maximum*10)):0;
          return `<div class="trend-bar-day" title="${dateLabel(day)} · ${count} job"><small>${count}</small><div class="trend-bar-track"><span class="trend-bar level-${level}"></span></div><time>${dateLabel(day)}</time></div>`;
        }).join('');
        const activity=focused.filter(job=>job.openedAt).length;
        const submitted=focused.filter(job=>job.proposalSent||job.proposalSentAt).length;
        const cleaned=focused.filter(job=>job.archivedAt&&!job.openedAt).length;
        const countryRowsHtml=countryRows.map(([country,items])=>{
          const distribution=Array.from({length:24},(_,h)=>items.filter(job=>job.date.hour===h).length);
          const previousCount=olderFocused.filter(job=>(job.country||'Chưa rõ')===country).length;
          return `<tr><td><strong>${esc(country)}</strong></td><td>${previousCount} → ${items.length}</td><td>${low(items)}/${stars(items).length} · ${percent(low(items),stars(items).length)}</td><td>${high(items)}</td><td>${usd(finances(items,'hourly'))}</td><td>${usd(finances(items,'fixed'))}</td><td>${usd(spent(items))}</td><td>${distribution.indexOf(Math.max(...distribution))}h</td></tr>`;
        }).join('');
        const topicMax=Math.max(1,...filtered.flatMap(row=>[row.before,row.after]));
        const barLevel=value=>value?Math.max(1,Math.round(value/topicMax*10)):0;
        const topTopic=labels.find(row=>row.after>row.before);
        const labelRows=filtered.map(row=>`<button class="trend-topic" type="button" data-trend-label="${esc(row.name)}" aria-pressed="${focus===row.name}">
          <span class="trend-topic-info"><strong>${esc(row.name)}</strong><small>Kỳ trước ${row.before} · Kỳ này ${row.after} job</small>
          <span class="trend-compare" aria-hidden="true"><span class="trend-compare-before level-${barLevel(row.before)}"></span><span class="trend-compare-after level-${barLevel(row.after)}"></span></span></span>
          <span class="trend-delta ${row.after<row.before?'down':''}">${delta(row.after-row.before)}</span></button>`).join('');
        const wordRows=words.slice(0,12).map(row=>`<div class="trend-keyword"><div><strong>${esc(row.name)}</strong><small>${row.before}/${olderFocused.length} → ${row.after}/${focused.length} job</small></div><span>${percent(row.after,focused.length)}</span></div>`).join('');
        container.classList.add('trend-dashboard');
        container.innerHTML=`<header class="trend-header"><div><h2>Xu hướng công việc</h2><p>${dateLabel(current[0])}–${dateLabel(current[1])} · so với ${dateLabel(previous[0])}–${dateLabel(previous[1])} · giờ Việt Nam</p></div>
          <div class="trend-period" aria-label="Kỳ báo cáo">${[['day','Ngày'],['week','Tuần'],['month','Tháng']].map(([key,label])=>`<button type="button" data-trend-period="${key}" aria-pressed="${period===key}">${label}</button>`).join('')}</div></header>
          <div class="trend-hero"><div class="trend-overview"><span class="trend-kicker">Job trong kỳ</span><strong class="trend-hero-number">${focused.length}</strong><span class="trend-hero-change">${delta(focused.length-olderFocused.length)} so với kỳ trước</span></div><div class="trend-plot"><b class="trend-plot-title">Số job từng ngày</b><div class="trend-bars ${days.size>10?'is-month':''}" role="img" aria-label="Số job từng ngày">${bars}</div></div></div>
          <div class="trend-stats"><button type="button" data-trend-jump="all"><span>Giờ đông nhất</span><strong>${hours[topHour].length?topHour+'h':'—'}</strong><small>${hours[topHour].length} job · ngày đông nhất ${dateLabel(activeDay[0])}</small></button><button type="button" data-trend-jump="budget"><span>Giờ nhiều job 5 sao đạt ngưỡng</span><strong>${strong(hours[bestHour])?bestHour+'h':'—'}</strong><small>${strong(hours[bestHour])} job đạt ngưỡng ngân sách</small></button><button type="button" id="trendTopTopic" ${topTopic?'':'disabled'}><span>Chủ đề tăng nhiều nhất</span><strong class="trend-stat-topic">${esc(topTopic?.name||'—')}</strong><small>${topTopic?delta(topTopic.after-topTopic.before)+' job so với kỳ trước':'Chưa có nhóm tăng trong kỳ'}</small></button></div>
          <p class="trend-journey">${activity} đã mở · ${submitted} đã gửi proposal · ${cleaned} job đã dọn chưa ghi nhận mở</p>
          <div class="trend-controls"><div class="trend-tabs" aria-label="Chi tiết xu hướng">${[['topics','Chủ đề & từ khóa'],['hours','Khung giờ'],['countries','Quốc gia & ngân sách']].map(([key,label])=>`<button type="button" data-trend-tab="${key}" aria-pressed="${activeTab===key}">${label}</button>`).join('')}</div>
          <details class="trend-filter" ${filtersOpen?'open':''}><summary>Bộ lọc</summary><div class="analytics-job-controls"><label><input type="checkbox" id="trendOngoing" ${ongoing?'checked':''}> Kỳ hiện tại</label><label>Mốc giờ ${select('trendBasis',[['receivedAt','Toolkit nhận'],['postedAt','Upwork đăng / làm mới']],basis)}</label><label>Nhóm nhãn ${select('trendGroup',groups.map(key=>[key,key]),group)}</label><label>Tìm nhãn <input id="trendSearch" value="${esc(query)}"></label><label>Kết hợp với ${select('trendCombine',[['','Không lọc thêm'],...combinedOptions],combination)}</label></div></details></div>
          ${activeTab==='topics'?`<div class="trend-split"><section class="trend-card trend-topics-card"><h3>Chủ đề</h3><p>Chọn một chủ đề để lọc từ khóa.</p><div class="trend-topic-legend"><span><i class="trend-compare-before"></i>Kỳ trước</span><span><i class="trend-compare-after"></i>Kỳ này</span></div><div class="trend-topic-list">${labelRows||'<p>Chưa có nhãn phù hợp.</p>'}</div></section>
            <section class="trend-card trend-keywords-card"><div class="trend-card-head"><h3>Từ khóa${focus?' · '+esc(focus):''}</h3>${focus?'<button type="button" id="trendClear">Bỏ lọc</button>':''}</div><p>Số job có nhắc đến, kỳ trước → kỳ này.</p>${wordRows||'<p>Chưa có từ khóa trong kỳ này.</p>'}</section></div>`:''}
          ${activeTab==='hours'?`<section class="trend-card"><h3>Khung giờ và chất lượng</h3>
            <div class="trend-tabs" aria-label="Số liệu bảng màu">${[['all','Tất cả'],['stars','5 sao'],['budget','5 sao đạt ngân sách']].map(([key,label])=>`<button type="button" data-trend-heat-mode="${key}" aria-pressed="${heatMode===key}">${label}</button>`).join('')}</div>
            ${heatmap}<div class="trend-heat-legend" aria-label="Thang số job"><span>0 job</span>${[0,1,2,3,4].map(level=>`<i class="trend-heat-cell level-${level}" aria-hidden="true"></i>`).join('')}<span>${Math.max(0,...heatDays.flat().map(heatValue))} job</span></div><p id="trendHeatDetail" role="status">Chọn ô hoặc dùng phím mũi tên để xem số job.</p>
            <div class="analytics-job-controls"><label>Loại ngân sách ${select('trendBudgetType',[['all','Cả hai'],['hourly','Theo giờ'],['fixed','Trọn gói']],budgetType)}</label><label>Từ USD/giờ <input id="trendRate" type="number" min="0" value="${rate}"></label><label>Từ USD trọn gói <input id="trendFixed" type="number" min="0" value="${fixed}"></label></div>
            ${grid(['Giờ','Job','5 sao','5 sao đạt ngưỡng','1–2 sao / có điểm'],hours.map((items,h)=>`<tr><td>${h}h</td><td>${items.length}</td><td>${high(items)}</td><td>${strong(items)}</td><td>${low(items)}/${stars(items).length} · ${percent(low(items),stars(items).length)}</td></tr>`).join(''))}</section>`:''}
          ${activeTab==='countries'?`<section class="trend-card"><h3>Quốc gia khách và ngân sách</h3><label class="trend-sort">Sắp xếp theo ${select('trendCountrySort',[['jobs','Số job'],['hourly','Ngân sách theo giờ'],['fixed','Ngân sách trọn gói'],['spent','Tiền khách từng chi'],['low','Tỷ lệ 1–2 sao']],countrySort)}</label>${grid(['Quốc gia','Kỳ trước → kỳ này','1–2 sao / có điểm','5 sao','USD/giờ','USD trọn gói','Khách từng chi','Giờ cao điểm'],countryRowsHtml)}<p>Tiền là trung vị trên job có dữ liệu. Khách từng chi là số lịch sử, tách riêng với ngân sách job.</p></section>`:''}
          <details class="trend-day-table"><summary>Số job từng ngày</summary>${grid(['Ngày','Số job'],[...days].map(([date,count])=>`<tr><td>${dateLabel(date)}</td><td>${count}</td></tr>`).join(''))}</details>
          <p class="trend-note">${rows.length-timed.length} job thiếu mốc giờ đã chọn. Báo cáo phản ánh feed Toolkit. Một job có thể thuộc nhiều chủ đề.</p>`;
        for(const button of container.querySelectorAll('[data-trend-period]'))button.onclick=()=>{period=button.dataset.trendPeriod;render();};
        for(const button of container.querySelectorAll('[data-trend-tab]'))button.onclick=()=>{activeTab=button.dataset.trendTab;render();};
        for(const button of container.querySelectorAll('[data-trend-jump]'))button.onclick=()=>{
          activeTab='hours';heatMode=button.dataset.trendJump;render();
        };
        for(const button of container.querySelectorAll('[data-trend-heat-mode]'))button.onclick=()=>{
          heatMode=button.dataset.trendHeatMode;render();
        };
        const cells=[...container.querySelectorAll('[data-trend-heat]')];
        function activateHeat(button){
          const [d,h]=button.dataset.trendHeat.split(',').map(Number);
          const items=heatDays[d][h];
          heatCell=button.dataset.trendHeat;
          for(const cell of cells)cell.tabIndex=cell===button?0:-1;
          container.querySelector('#trendHeatDetail').textContent=`${weekdays[d]} · ${h}h–${h+1}h: ${items.length} job, ${high(items)} job 5 sao, ${strong(items)} đạt ngưỡng ngân sách.`;
        }
        for(const button of cells){
          button.onclick=()=>activateHeat(button);
          button.onfocus=()=>activateHeat(button);
          button.onkeydown=event=>{
            const movement={ArrowRight:1,ArrowLeft:-1,ArrowDown:24,ArrowUp:-24}[event.key];
            if(!movement)return;
            event.preventDefault();
            const next=cells[cells.indexOf(button)+movement];
            if(next)next.focus();
          };
        }
        container.querySelector('#trendTopTopic').onclick=()=>{
          if(!topTopic)return;
          activeTab='topics';focus=topTopic.name;render();
        };
        const on=(id,handler)=>{const el=container.querySelector('#'+id);if(el)el.onchange=handler;};
        on('trendOngoing',e=>{ongoing=e.target.checked;render();});
        on('trendCountrySort',e=>{countrySort=e.target.value;render();});
        on('trendBasis',e=>{basis=e.target.value;render();});
        on('trendGroup',e=>{group=e.target.value;focus='';query='';combination='';render();});
        on('trendCombine',e=>{combination=e.target.value;render();});
        on('trendSearch',e=>{query=e.target.value;render();});
        on('trendBudgetType',e=>{budgetType=e.target.value;render();});
        on('trendRate',e=>{rate=Math.max(0,Number(e.target.value)||0);render();});
        on('trendFixed',e=>{fixed=Math.max(0,Number(e.target.value)||0);render();});
        for(const button of container.querySelectorAll('[data-trend-label]'))button.onclick=()=>{focus=button.dataset.trendLabel;render();};
        const clear=container.querySelector('#trendClear');if(clear)clear.onclick=()=>{focus='';render();};
      }
      render();
    }catch(error){if(container.isConnected)container.textContent=error.message;}
  }

  return {render: trends};
})();
