/* Analytics counts recorded events, keeps missing observations separate. */
const AnalyticsInsights=(()=>{
 const shift=(day,n)=>{const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 const dateParts = new Intl.DateTimeFormat('en',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});
 const parts=value=>{if(!value)return null;const d=new Date(value);if(!Number.isFinite(d.getTime()))return null;const p=dateParts.formatToParts(d),get=k=>p.find(x=>x.type===k).value;return {day:[get('year'),get('month'),get('day')].join('-'),hour:Number(get('hour'))};};
 const reasons=[['price','Giá không phù hợp'],['silent','Khách không phản hồi'],['other','Chọn người khác'],['scope','Yêu cầu không phù hợp'],['unknown','Chưa rõ / bỏ qua']];
 const hash=s=>{let h=2166136261;for(const c of s){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(16);};
 function templates(r){const w=r.workspaceSnapshot;if(!w||!Array.isArray(w.nodes))return [];const finals=w.nodes.filter(n=>n.type==='final'),final=w.nodes.find(n=>n.id===r.finalNodeId&&n.type==='final')||(finals.length===1?finals[0]:null);if(!final)return [];const seen=new Set(),visit=id=>{if(seen.has(id))return;seen.add(id);for(const e of w.edges||[])if(e.to===id)visit(e.from);};visit(final.id);const supplied=w.nodes.filter(n=>seen.has(n.id)&&['draft','final'].includes(n.type)&&Array.isArray(n.referenceShortlist));if(supplied.length){const result=new Map();for(const n of supplied)for(const r of n.referenceShortlist){const key=r.sourceId?'source-'+r.sourceId:r.key||'reference-'+r.id;result.set(key,{key,name:r.name||'Mẫu tham khảo'});}return [...result.values()];}const used=new Map();for(const n of w.nodes)if(n.type==='template'&&seen.has(n.id)&&String(n.content||'').trim()){const key=n.sourceId?'source-'+n.sourceId:'custom-'+hash(n.content.trim());used.set(key,{key,name:n.title||'Khung tự tạo'});}return [...used.values()];}
 function build(records,today,days=30,basis='posted',quality=false,capacity='unknown'){days=[7,30,90,180,365].includes(Number(days))?Number(days):30;let from=shift(today,1-days);if(days>=180){const [y,mo,da]=today.split('-').map(Number),target=new Date(Date.UTC(y,mo-1-(days===180?6:12),1)),last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();target.setUTCDate(Math.min(da,last));from=shift(target.toISOString().slice(0,10),1);}const span=Math.round((Date.parse(today)-Date.parse(from))/86400000)+1;inPeriod=value=>{const p=parts(value);return p&&p.day>=from&&p.day<=today;},dates=Array.from({length:span},(_,i)=>({day:shift(from,i),count:0})),heat=Array.from({length:7},()=>Array(24).fill(0));
 const jobs=records.filter(r=>(r.kind==='job'||r.kind==='jobstat')&&(!quality||(r.jobAssessment?.state==='completed'&&['green','yellow'].includes(r.jobAssessment?.color)))),field=basis==='received'?'receivedAt':'postedAt';let missing=0,count=0;
 for(const j of jobs){const p=parts(j[field]);if(!p){missing++;continue;}if(p.day<from||p.day>today)continue;count++;dates[Math.round((Date.parse(p.day)-Date.parse(from))/86400000)].count++;const weekday=(new Date(p.day+'T00:00:00Z').getUTCDay()+6)%7;heat[weekday][p.hour]++;}
 const letters=records.filter(r=>r.kind==='sentproposal'),allProjects=records.filter(r=>r.kind==='project'),map=new Map();
 for(const p of allProjects){const key=p.jobId?'job-'+p.jobId:'project-'+p.id;if(!map.has(key)||(!parts(map.get(key).sentAt)&&parts(p.sentAt))||Date.parse(p.sentAt)<Date.parse(map.get(key).sentAt))map.set(key,{...p,key,letters:[]});}
 for(const r of letters){const key=r.jobId?'job-'+r.jobId:'letter-'+r.id;if(!map.has(key))map.set(key,{key,sentAt:r.sentAt,won:false,letters:[]});const x=map.get(key);x.letters.push(r);if(!parts(x.sentAt)||Date.parse(r.sentAt)<Date.parse(x.sentAt))x.sentAt=r.sentAt;}
 const cohort=[...map.values()].filter(x=>inPeriod(x.sentAt));const funnel={sent:cohort.length,viewed:0,notViewed:0,unknown:0,replied:0,won:0,lost:0,pending:0};
 for(const x of cohort){const interactions=x.letters.map(r=>r.interaction);if(interactions.includes('replied')){funnel.replied++;funnel.viewed++;}else if(interactions.includes('viewed'))funnel.viewed++;else if(interactions.includes('not_viewed'))funnel.notViewed++;else funnel.unknown++;if(x.won||x.letters.some(r=>r.outcome==='won'))funnel.won++;else if(x.letters.some(r=>['lost','no_reply'].includes(r.outcome)))funnel.lost++;else funnel.pending++;}
 const rows=new Map(),selectedLetters=letters.filter(r=>inPeriod(r.sentAt));let unattributed=0;
 for(const r of selectedLetters){const used=templates(r);if(!used.length)unattributed++;for(const t of used){if(!rows.has(t.key))rows.set(t.key,{...t,sent:0,viewed:0,replied:0,won:0,lost:0,pending:0});const x=rows.get(t.key);x.sent++;if(['viewed','replied'].includes(r.interaction))x.viewed++;if(r.interaction==='replied')x.replied++;if(r.outcome==='won')x.won++;else if(['lost','no_reply'].includes(r.outcome))x.lost++;else x.pending++;}}
 const people=records.filter(r=>r.kind==='client'),talkCohort=people.filter(c=>inPeriod(c.clientTalkAt));let talkWon=0,talkLost=0,talkPending=0;
 const reasonCounts=new Map(reasons.map(([k])=>[k,0]));for(const c of talkCohort){if(c.clientContractAt)talkWon++;else if(c.clientGroup==='archive'&&c.clientStage==='closed-no-contract'){talkLost++;reasonCounts.set(reasons.some(([k])=>k===c.clientLostReason)?c.clientLostReason:'unknown',reasonCounts.get(reasons.some(([k])=>k===c.clientLostReason)?c.clientLostReason:'unknown')+1);}else talkPending++;}
 const ranked=[...rows.values()].sort((a,b)=>b.sent-a.sent),hours=Array.from({length:24},(_,h)=>({hour:h,count:heat.reduce((n,row)=>n+row[h],0)})).sort((a,b)=>b.count-a.count),suggestions=[];
 if(count>=20&&hours[0].count>0){const top=hours.filter(h=>h.count===hours[0].count);suggestions.push(top.length===1?`Trong ${days} ngày, ${hours[0].hour}–${hours[0].hour+1} giờ ghi nhận ${hours[0].count}/${count} job — nhiều nhất. Thử kiểm tra job vào khung giờ này.`:`Có ${top.length} khung giờ cùng cao nhất (${hours[0].count} job mỗi giờ). Chưa có một giờ nổi trội để ưu tiên.`);}
 else suggestions.push(`Có ${count} job với ${basis==='received'?'giờ nhận':'giờ đăng'} trong kỳ. Chưa đủ 20 job để gợi ý giờ tìm việc.`);
 if(funnel.sent>=10&&funnel.unknown/funnel.sent>.5)suggestions.push(`${funnel.unknown}/${funnel.sent} job gửi thư chưa rõ lượt xem. Chưa thể kết luận thư kém; ưu tiên đánh giá theo phản hồi và hợp đồng đã ghi nhận.`);
 const reasonMax=[...reasonCounts.entries()].filter(([k])=>k!=='unknown').sort((a,b)=>b[1]-a[1])[0];if(talkLost>=5&&reasonMax?.[1]>=3)suggestions.push(`${reasons.find(([k])=>k===reasonMax[0])[1]} xuất hiện ở ${reasonMax[1]}/${talkLost} khách đã trao đổi nhưng không chốt. Tuần tới thử làm rõ vấn đề này sớm hơn.`);
 const viable=ranked.filter(t=>t.won+t.lost>=5&&t.sent>=10);if(viable.length&&!suggestions.some(s=>s.includes('Tuần tới'))){const t=viable.sort((a,b)=>b.won/(b.won+b.lost)-a.won/(a.won+a.lost))[0];suggestions.push(`Mẫu “${t.name}” có ${t.won}/${t.won+t.lost} thư đã kết thúc đạt hợp đồng, ${t.pending} còn chờ. Có thể tiếp tục thử mẫu này; chưa chứng minh mẫu là nguyên nhân chốt.`);}
 const weekdayNow=(new Date(today+'T00:00:00Z').getUTCDay()+6)%7,weekStart=shift(today,-weekdayNow),previousStart=shift(weekStart,-7),previousWon=allProjects.filter(p=>p.won&&parts(p.wonAt)?.day>=previousStart&&parts(p.wonAt)?.day<weekStart).length,currentTalk=people.filter(c=>c.clientGroup==='talk').length;
 if(capacity==='free'&&currentTalk<=1&&previousWon===0&&suggestions.length<3)suggestions.push(`Tuần trước chưa ghi nhận hợp đồng chốt; hiện có ${currentTalk} khách đang trao đổi. Bạn đã chọn còn thời gian: ưu tiên tìm thêm job phù hợp.`);
 if(suggestions.length<3)suggestions.push('Giữ nhịp xử lý khách đang trao đổi. Chỉ thử một thay đổi ở thư hoặc cách chọn job để dễ so sánh kết quả tuần sau.');
 const letterViews={sent:selectedLetters.length,viewed:selectedLetters.filter(r=>['viewed','replied'].includes(r.interaction)).length,notViewed:selectedLetters.filter(r=>r.interaction==='not_viewed').length,unknown:selectedLetters.filter(r=>!['viewed','replied','not_viewed'].includes(r.interaction)).length,replied:selectedLetters.filter(r=>r.interaction==='replied').length};
 return {letterViews,from,to:today,days,basis,quality,jobs:count,missing,dates,heat,funnel,templates:ranked,letters:selectedLetters.length,unattributed,talk:{total:talkCohort.length,won:talkWon,lost:talkLost,pending:talkPending,unknownDates:people.filter(c=>!parts(c.clientTalkAt)).length,nonCloseRate:talkWon+talkLost?Math.round(talkLost/(talkWon+talkLost)*100):null,reasons:reasons.map(([key,name])=>({key,name,count:reasonCounts.get(key)}))},suggestions:suggestions.slice(0,3)};
 }
 return {build,parts,templates,reasons};
})();
if(typeof module!=='undefined')module.exports=AnalyticsInsights;

const Analytics=(()=>{
 // Removed old jobs survive only as compact 'jobstat' entries so long-range charts keep counting them.
 const withHistory=()=>typeof jobHistory!=='undefined'?records.concat(jobHistory):records;
 let days=30,basis='posted',quality=false;
 const model=()=>{let capacity='unknown';try{const saved=JSON.parse(localStorage.getItem('freelanceDesk.capacity')||'null');if(saved?.week===FocusInsights.build([],Clients.day()).start)capacity=saved.value;}catch{}return AnalyticsInsights.build(withHistory(),Clients.day(),days,basis,quality,capacity);};
 function dailyChart(m){if(m.days>=180){const buckets=new Map();for(const d of m.dates){const key=d.day.slice(0,7);buckets.set(key,(buckets.get(key)||0)+d.count);}const rows=[...buckets],max=Math.max(1,...rows.map(r=>r[1])),step=620/rows.length;return `<svg class="analytics-daily-chart" viewBox="0 0 660 190" role="img" aria-label="Số job theo tháng trong kỳ đã chọn"><line x1="28" y1="148" x2="650" y2="148" class="overview-grid-line"/>${rows.map(([month,count],i)=>{const x=30+i*step,h=count/max*115;return `<g><title>${month}: ${count} job; chỉ tính ngày trong kỳ</title><rect x="${x+3}" y="${148-h}" width="${step-9}" height="${h}" rx="3" class="overview-sent-bar"/><text x="${x+step/2}" y="172" text-anchor="middle" class="overview-axis">${month.slice(5)}/${month.slice(2,4)}</text></g>`}).join('')}<text x="4" y="33" class="overview-axis">${max}</text><text x="4" y="150" class="overview-axis">0</text></svg>`;}const max=Math.max(1,...m.dates.map(d=>d.count)),step=620/m.days;return `<svg class="analytics-daily-chart" viewBox="0 0 660 190" role="img" aria-label="Số job từng ngày trong ${m.days} ngày"><line x1="28" y1="148" x2="650" y2="148" class="overview-grid-line"/>${m.dates.map((d,i)=>{const x=30+i*step,h=d.count/max*115;return `<g><title>${d.day}: ${d.count} job</title><rect x="${x}" y="${148-h}" width="${Math.max(2,step-3)}" height="${h}" rx="2" class="overview-sent-bar"/>${i===0||i===m.days-1||i%Math.ceil(m.days/6)===0?`<text x="${x}" y="172" class="overview-axis">${d.day.slice(8)}/${d.day.slice(5,7)}</text>`:''}</g>`;}).join('')}<text x="4" y="33" class="overview-axis">${max}</text><text x="4" y="150" class="overview-axis">0</text></svg>`;}
 let activeSection="analyticsRhythm";
 function render(){const m=model(),f=m.funnel,max=Math.max(1,...m.heat.flat()),weekday=['T2','T3','T4','T5','T6','T7','CN'];
 const hourlyTotals=Array.from({length:24},(_,hour)=>m.heat.reduce((total,day)=>total+day[hour],0));
 const peak=Math.max(...hourlyTotals);
 const peakHours=hourlyTotals.flatMap((count,hour)=>peak&&count===peak?[hour]:[]);
 const peakHour=peakHours[0];
 const peakLabel=peakHours.length===1?`${peakHour}–${peakHour+1}h`:`${peakHours.length} khung giờ`;
 const advice=`<section class="analytics-advice analytics-advice-card" aria-labelledby="analyticsAdviceTitle">
   <div class="analytics-advice-main">
     <div><span class="analytics-advice-label">Gợi ý cho tuần tới</span><h2 id="analyticsAdviceTitle">Tuần tới nên tập trung gì?</h2>
       <span class="analytics-advice-period">${m.days} ngày phân tích · giờ Việt Nam</span>
     </div>
     ${peak?`<div class="analytics-advice-metric"><span>Khung giờ đông nhất</span><strong>${peakLabel}</strong><span>${peak}/${m.jobs} job ${peakHours.length>1?'mỗi khung':'trong kỳ'}</span></div>`:''}
   </div>
   <ol>${m.suggestions.map(s=>`<li>${esc(s)}</li>`).join('')}</ol>
 </section>`;

 $('#content').innerHTML=`<div class="analytics-workspace"><div class="analytics-toolbar"><div><h2>Hiểu nhịp tìm khách của bạn</h2><p>${m.from} → ${m.to} · Giờ Việt Nam (UTC+7)</p></div><label>Kỳ phân tích<select id="analyticsPeriod">${[7,30,90,180,365].map(n=>`<option value="${n}" ${days===n?'selected':''}>${n===180?'6 tháng gần nhất':n===365?'1 năm gần nhất':n+' ngày gần nhất'}</option>`).join('')}</select></label></div>${advice}<div class="analytics-grid"><section class="analytics-panel analytics-jobs"><div class="analytics-section-title"><div><h2>Nhịp job theo ngày & giờ</h2><p>${m.jobs} job trong kỳ · ${m.missing} job thiếu mốc giờ tương ứng trong kho</p></div></div><div class="analytics-job-controls"><label>Mốc thời gian<select id="analyticsBasis"><option value="posted" ${basis==='posted'?'selected':''}>Giờ đăng / làm mới trên Upwork</option><option value="received" ${basis==='received'?'selected':''}>Giờ toolkit đẩy về</option></select></label><label class="analytics-check"><input id="analyticsQuality" type="checkbox" ${quality?'checked':''}>Chỉ job xanh & vàng đã phân loại</label></div>${dailyChart(m)}<details class="analytics-day-details"><summary>Xem số liệu từng ngày</summary><div class="analytics-table-scroll"><table><thead><tr><th>Ngày</th><th>Số job</th></tr></thead><tbody>${m.dates.map(d=>`<tr><td>${d.day}</td><td>${d.count}</td></tr>`).join('')}</tbody></table></div></details><h3>Ngày nào, giờ nào xuất hiện nhiều?</h3><p class="analytics-footnote">Màu càng đậm, số job càng nhiều · cột là giờ, hàng là thứ.</p><div class="analytics-heat-scroll"><table class="analytics-heatmap"><thead><tr><th></th>${Array.from({length:24},(_,h)=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${m.heat.map((row,i)=>`<tr><th>${weekday[i]}</th>${row.map((n,h)=>`<td class="heat-${n===0?0:Math.min(4,Math.ceil(n/max*4))}" title="${weekday[i]}, ${h}–${h+1} giờ: ${n} job" aria-label="${weekday[i]}, ${h}–${h+1} giờ: ${n} job">${n||'·'}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="analytics-footnote">Chỉ phản ánh job toolkit đã thu thập. Không trộn giờ đăng với giờ nhận; đổi mốc để so sánh. Giờ đăng có thể là lần làm mới do nguồn cung cấp.</p></section><section class="analytics-panel analytics-pipeline"><h2>Từ gửi thư đến hợp đồng</h2><p class="analytics-footnote">Nhóm job gửi lần đầu trong kỳ; mỗi job tính một lần.</p><div class="analytics-funnel">${[['Đã gửi thư',f.sent],['Được xem · đã ghi nhận',f.viewed],['Khách phản hồi · đã ghi nhận',f.replied],['Có hợp đồng',f.won]].map(([label,n],i)=>`<div class="analytics-funnel-step"><span class="analytics-step">${i+1}</span><span>${label}</span><strong>${n}</strong></div>`).join('')}</div><div class="analytics-split"><span class="analytics-unknown ${f.unknown?'has-missing':''}">Chưa rõ lượt xem <b>${f.unknown}</b></span><span>Có thư được đánh dấu chưa xem <b>${f.notViewed}</b></span><span>Đang chờ kết quả <b>${f.pending}</b></span><span>Đã kết thúc không chốt <b>${f.lost}</b></span></div><div class="analytics-letter-observations"><h3>Lượt xem · ${m.letterViews.sent} thư đã lưu trong kỳ</h3><p><b>${m.letterViews.viewed}</b> đã xem · <b>${m.letterViews.notViewed}</b> chưa xem · <b>${m.letterViews.unknown}</b> chưa rõ</p></div><p class="analytics-footnote">Lượt xem/phản hồi lấy từ tùy chọn trong Thư đã gửi khi bạn có thông tin. Không bắt nhập; không phản hồi không được coi là chưa xem. Các mốc có thể thiếu dữ liệu, nên số hợp đồng có thể cao hơn số phản hồi đã ghi nhận.</p><button id="analyticsLetters">Xem thư đã gửi ↗</button></section></div><section class="analytics-panel analytics-templates"><div class="analytics-section-title"><div><h2>Kết quả theo mẫu đầu vào</h2><p>${m.letters} thư lưu trong kỳ · ${m.unattributed} thư chưa xác định được mẫu</p></div></div>${m.templates.length?`<div class="analytics-table-scroll"><table><thead><tr><th>Mẫu tham khảo</th><th>Đã gửi</th><th>Được xem</th><th>Phản hồi</th><th>Hợp đồng</th><th>Đang chờ</th><th>Chốt / đã kết thúc</th></tr></thead><tbody>${m.templates.map(t=>`<tr><td>${esc(t.name)}</td><td>${t.sent}</td><td>${t.viewed}</td><td>${t.replied}</td><td>${t.won}</td><td>${t.pending}</td><td>${t.won+t.lost?Math.round(t.won/(t.won+t.lost)*100)+'%':'—'} <small>${t.won+t.lost<5?'· mẫu còn ít':''}</small></td></tr>`).join('')}</tbody></table></div>`:'<div class="analytics-empty">Chưa có thư đã gửi với mẫu được nối vào node thư cuối. Khi gửi từ Studio, app tự giữ mẫu trong bản lưu để thống kê.</div>'}<p class="analytics-footnote">Một thư có thể dùng nhiều mẫu và được tính ở từng mẫu; không cộng các hàng thành tổng thư. Chỉ xét các node nối đến thư cuối trong bản chụp lúc gửi, không dùng workspace sửa về sau. Tỷ lệ loại trừ thư còn chờ.</p></section><section class="analytics-panel analytics-closing"><h2>Đã nói chuyện nhưng chưa chốt?</h2><p class="analytics-footnote">Khách được ghi nhận trao đổi trong kỳ. Tách khách còn đang trao đổi khỏi khách đã kết thúc.</p><div class="analytics-conversation">${[['Đã trao đổi',m.talk.total],['Có hợp đồng',m.talk.won],['Đã đóng không hợp đồng',m.talk.lost],['Vẫn đang trao đổi',m.talk.pending],['Không chốt / đã kết thúc',m.talk.nonCloseRate===null?'—':m.talk.nonCloseRate+'%']].map(([l,n])=>`<div><strong>${n}</strong><span>${l}</span></div>`).join('')}</div><h3>Lý do không chốt · tùy chọn khi đóng khách</h3><div class="analytics-reasons">${m.talk.reasons.map(r=>`<div><span>${r.name}</span><b>${r.count}</b></div>`).join('')}</div><p class="analytics-footnote">${m.talk.unknownDates} hồ sơ chưa có ngày bắt đầu trao đổi nên chưa đưa vào thống kê theo kỳ. Mốc là lần đầu app ghi nhận trao đổi, không nhất thiết là lần đầu nói chuyện trên Upwork; dữ liệu cũ không được đoán. Chốt là bước từng có hợp đồng, kể cả hợp đồng nay đã đóng.</p></section></div>`;
 const workspace=$('.analytics-workspace');
 workspace.classList.add('analytics-unified');
 const trends=document.createElement('section');
 trends.className='analytics-panel';
 trends.textContent='Đang tải xu hướng job…';
 const sections=[
   ['analyticsRhythm','Nhịp job & hợp đồng',[workspace.querySelector('.analytics-grid')]],
   ['analyticsTrends','Xu hướng công việc',[trends]],
   ['analyticsOutreach','Hiệu quả tiếp cận',[workspace.querySelector('.analytics-templates'),workspace.querySelector('.analytics-closing')]]
 ];
 const tabList=document.createElement('div');
 tabList.className='analytics-section-tabs';
 tabList.setAttribute('role','tablist');
 tabList.setAttribute('aria-label','Các mục phân tích');
 const controls=document.createElement('div');
 controls.className='analytics-report-controls';
 controls.append(workspace.querySelector('.analytics-toolbar'),tabList);
 workspace.prepend(workspace.querySelector('.analytics-advice-card'),controls);
 let trendsStarted=false;
 const tabs=sections.map(([id,label,contents])=>{
   const tab=document.createElement('button');
   tab.type='button';
   tab.id=id+'Tab';
   tab.textContent=label;
   tab.setAttribute('role','tab');
   tab.setAttribute('aria-controls',id);
   tabList.append(tab);
   const panel=document.createElement('div');
   panel.id=id;
   panel.className='analytics-tab-panel';
   panel.setAttribute('role','tabpanel');
   panel.setAttribute('aria-labelledby',tab.id);
   panel.tabIndex=0;
   panel.append(...contents);
   workspace.append(panel);
   return {id,tab,panel};
 });
 function selectTab(index,focus=false){
   activeSection=tabs[index].id;
   tabs.forEach(({tab,panel},i)=>{
     const selected=i===index;
     tab.setAttribute('aria-selected',String(selected));
     tab.tabIndex=selected?0:-1;
     panel.hidden=!selected;
   });
   if(activeSection==='analyticsTrends'&&!trendsStarted){
     trendsStarted=true;
     void JobTrends.render(trends);
   }
   if(focus)tabs[index].tab.focus({preventScroll:true});
 }
 tabs.forEach(({tab},index)=>{tab.onclick=()=>selectTab(index);});
 tabList.onkeydown=event=>{
   const index=tabs.findIndex(({tab})=>tab===event.target);
   if(index<0)return;
   const next={ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1}[event.key];
   if(next===undefined)return;
   event.preventDefault();
   selectTab(next,true);
 };
 selectTab(tabs.findIndex(({id})=>id===activeSection));
 $('#analyticsPeriod').onchange=e=>{days=Number(e.target.value);render();};$('#analyticsBasis').onchange=e=>{basis=e.target.value;render();};$('#analyticsQuality').onchange=e=>{quality=e.target.checked;render();};$('#analyticsLetters').onclick=()=>changeView('archive');
 }
 return {render,summary:()=>AnalyticsInsights.build(withHistory(),Clients.day(),30).suggestions[0]};
})();
