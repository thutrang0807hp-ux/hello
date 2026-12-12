const $ = selector => document.querySelector(selector);
const names = {editors: 'Làm việc với Editor', clientWork: 'Việc khách (Trello)', inbox: 'Hộp thư đa kênh', invoice: 'Hóa đơn',reply: 'Trả lời khách', analytics:'Phân tích', project:'Quản lý dự án', client: 'Khách hàng', job: 'Cơ hội công việc', proposal: 'Proposal Studio', archive: 'Thư đã gửi', settings: 'Hồ sơ & kết nối'};
const statuses = {client: ['Tiềm năng', 'Đang trao đổi', 'Đang làm việc', 'Đã hoàn thành'], job: ['Đã lưu', 'Đã gửi proposal', 'Phỏng vấn', 'Đã nhận việc', 'Đã đóng'], proposal: ['Bản nháp', 'Đã gửi', 'Được phản hồi']};
let records = [], view = new URLSearchParams(location.search).get('gmail')==='connected'?'client':'overview', editing = null, config = null, initialized = false, pollTimer;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const vietnamDateParts = new Intl.DateTimeFormat('en',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'});
const vietnamDay = value => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = vietnamDateParts.formatToParts(date);
  return ['year','month','day'].map(key => parts.find(part => part.type === key).value).join('-');
};
const vietnamDate = new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Bangkok'});
const today = () => {const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const safeLink = value => {try {const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) ? u.href : '';} catch {return '';}};
function notice(message) {$('#notice').textContent = message;}
let tabUnread = -1;
let tabUnreadKey='';
let lastRenderedVersion = null;

function updateTabBadge(jobCount = records.filter(record => record.kind === 'job' && record.unread).length, mailCount = pendingMail.attentionCount || 0) {
  const jobBadge = $('#sidebarJobUnread');
  jobBadge.hidden = !jobCount;
  jobBadge.textContent = jobCount > 99 ? '99+' : jobCount;
  jobBadge.setAttribute('aria-label', jobCount + ' job chưa đọc');
  const count=jobCount+mailCount,key=jobCount+':'+mailCount;
  if(key===tabUnreadKey)return;
  tabUnreadKey=key;tabUnread=count;
  const labels=[jobCount?`${jobCount} job`:'',mailCount?`${mailCount} tin`:''].filter(Boolean);
  document.title=labels.length?`(${labels.join(' · ')}) Freelance Desk`:'Freelance Desk';
  let icon=document.getElementById('unreadTabIcon');
  if(!icon){icon=document.createElement('link');icon.id='unreadTabIcon';icon.rel='icon';icon.type='image/svg+xml';document.head.append(icon);}
  icon.href=`/favicon.svg?unread=${count}`;
}
function requireLogin() {updateTabBadge(0,0); clearInterval(pollTimer); if (!$('#login').open) $('#login').showModal();}
async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) {if (response.status === 401 && path !== '/api/login') requireLogin(); throw Error(data.error || 'Không thể xử lý yêu cầu');}
  return data;
}
let recordsVersion = '', jobHistory = [];
// Background polls send the last version; the server answers {unchanged:true} instead of every record.
async function loadRecords(silent) {
  const response = await fetch('/api/records' + (silent && recordsVersion ? '?since=' + encodeURIComponent(recordsVersion) : ''));
  const data = await response.json();
  if (!response.ok) {if (response.status === 401) requireLogin(); throw Error(data.error || 'Không thể xử lý yêu cầu');}
  recordsVersion = response.headers.get('X-Records-Version') || '';
  return data && data.unchanged === true ? null : data;
}
const post = (path, data) => api(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});
let pendingMail={count:0,unreadCount:0,attentionCount:0,ids:[],senders:[]};
let seenPendingMail=new Set();
try{seenPendingMail=new Set(JSON.parse(localStorage.getItem('freelanceDesk.pendingMailSeen.v1')||'[]'));}catch{}
function openPendingMail(){if(typeof UpworkMail!=='undefined')UpworkMail.open('pending');else notice('Khởi động lại app và Ctrl+F5 để mở hộp thư.');}
function updatePendingMail(summary){
  if(!summary)return;
  const added=summary.ids.filter(id=>!seenPendingMail.has(id));pendingMail=summary;
  summary.ids.forEach(id=>seenPendingMail.add(id));
  if(added.length)try{localStorage.setItem('freelanceDesk.pendingMailSeen.v1',JSON.stringify([...seenPendingMail].slice(-2000)));}catch{}
  if(added.length){
    notice(`Có ${added.length} thư Upwork chưa xác định khách. Mở mục Khách hàng để liên kết thư.`);
    if('Notification' in window&&Notification.permission==='granted'){
      try{const notification=new Notification('Thư Upwork cần liên kết khách',{body:`${summary.count} thư đang chờ · ${summary.senders.join(', ')}`,tag:'freelance-pending-mail'});notification.onclick=()=>{window.focus();openPendingMail();notification.close();};}catch{}
    }
  }
  $('#pendingMailJump')?.remove();$('#unreadMailJump')?.remove();
  const nav=document.querySelector('button[data-view="client"]');
  if(nav){nav.querySelector('.pending-mail-nav-count')?.remove();if(summary.attentionCount){const badge=document.createElement('span');badge.className='pending-mail-nav-count';badge.textContent=summary.attentionCount>99?'99+':summary.attentionCount;badge.title=summary.attentionCount+' tin nhắn cần đọc hoặc liên kết';nav.append(badge);}}
}
async function refresh(silent = false) {
  try {
    const [loaded,mailSummary] = await Promise.all([loadRecords(silent),api('/api/mail/summary').catch(()=>null)]);
    const unchanged = loaded === null, next = unchanged ? records : loaded;
    if (!unchanged) jobHistory = await api('/api/jobs/history').catch(() => jobHistory);
    const unread = !unchanged && initialized ? next.filter(r => r.kind === 'job' && r.unread) : [];
    const previous = unread.length ? new Set(records.filter(r => r.kind === 'job').map(r => r.id)) : null;
    const added = previous ? unread.filter(r => !previous.has(r.id)) : [];
    records = next;
    if (added.length) {
      notice(`Có ${added.length} job mới từ Upwork Toolkit.`);
      if ('Notification' in window && Notification.permission === 'granted') {
        try {const n = new Notification(`${added.length} job Upwork mới`, {body: added[0].name, tag: 'freelance-new-jobs'}); n.onclick = () => {window.focus(); changeView('job'); n.close();};} catch { /* In-app notification remains available. */ }
      }
    }
    const pendingChanged=mailSummary&&JSON.stringify(mailSummary)!==JSON.stringify(pendingMail);
    if (pendingChanged) updatePendingMail(mailSummary);
    initialized = true;
    const unreadJobs=records.filter(r=>r.kind==='job'&&r.unread).length;
    updateTabBadge(unreadJobs);
    if (!unchanged || !$('#feedStatus').querySelector('.unread-feed-badge')) $('#feedStatus').innerHTML=`<span class=unread-feed-badge ${unreadJobs?'data-has-unread':''}><strong>${unreadJobs}</strong> job chưa đọc</span><span class=feed-update-note>Cập nhật mỗi 10 giây khi mở web</span>`;
    if (!['settings', 'proposal', 'archive', 'reply', 'invoice', 'editors', 'clientWork', 'inbox'].includes(view) && (!silent || (!unchanged && (!recordsVersion || recordsVersion!==lastRenderedVersion)) || (pendingChanged&&['client','overview'].includes(view))) && !(silent&&view==='client'&&document.activeElement?.matches('[data-client-pause-reason],[data-client-pause-note],[data-client-test-date]'))) render();
    if (typeof Editors !== 'undefined') Editors.syncIfIdle();
    if (typeof ClientWork !== 'undefined') ClientWork.syncIfIdle();
    if (typeof OmnichannelInbox !== 'undefined') OmnichannelInbox.syncIfIdle();
  } catch (error) {if (!silent) notice(error.message); else $('#feedStatus').textContent = 'Mất kết nối · Đang chờ tải lại';}
}
function render() {
  lastRenderedVersion = recordsVersion;
  updateTabBadge();
  Sidebar.sync();
  document.body.classList.toggle('report-mode', ['overview','analytics'].includes(view));
  document.body.classList.toggle('settings-mode', view === 'settings');
  document.body.classList.toggle('invoice-mode', view === 'invoice');
  document.body.classList.toggle('reply-mode', view === 'reply');
  document.body.classList.toggle('editors-mode', view === 'editors');
  document.body.classList.toggle('client-work-mode', view === 'clientWork');
  document.body.classList.toggle('inbox-mode', view === 'inbox');
  if(typeof USContext!=='undefined') USContext.sync();
  document.querySelectorAll('nav button[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view || (b.dataset.view === 'job' && view === 'project') || (b.dataset.view==='overview'&&view==='analytics') || (b.dataset.view==='proposal'&&view==='archive')));
  $('#breadcrumb').textContent = view === 'overview' ? 'TỔNG QUAN' : names[view].toUpperCase();
  $('#title').textContent = view === 'overview' ? 'Một nơi cho mọi cơ hội.' : names[view];
  $('#subtitle').textContent = ({overview: 'Job mới, khách hàng và lời chào hàng — trong một không gian riêng.', editors: 'Theo dõi tiến độ tuần, lịch rảnh/bận kiểu Google Calendar và công từng Editor.', clientWork: 'Bảng Kanban 4 cột quản lý việc khách từ lúc chốt tới khi tiền về ví.', inbox: 'Khung hộp thư hợp nhất đa kênh: dịch offline EN → VI và đẩy thẳng sang bảng việc.', client: 'Ghi nhớ từng cuộc trao đổi và lần liên hệ tiếp theo.', job: 'Đọc mô tả, đánh giá và lưu những cơ hội bạn quan tâm.', proposal: 'Soạn thư cùng AI, chỉnh sửa và lưu lại trước khi gửi.', settings: 'Cho AI hiểu công việc của bạn, kết nối nguồn job và kênh thông báo.'})[view];
  $('.notification-bar').hidden=['overview','analytics','proposal','archive','project','reply','invoice','editors','clientWork','inbox'].includes(view);
  (['overview','analytics','reply','invoice','editors','clientWork','inbox'].includes(view)?$('header'):$('.notification-bar')).append($('#logout'));
  const overviewNavigation=$('#overviewNavigation');
  overviewNavigation.hidden=!['overview','analytics'].includes(view);
  if(!overviewNavigation.hidden){
    if(!overviewNavigation.firstElementChild){
      overviewNavigation.innerHTML='<nav class="work-view-tabs" aria-label="Tổng quan và phân tích"><button type="button" data-overview-view="overview">Tổng quan</button><button type="button" data-overview-view="analytics">Phân tích</button></nav>';
      overviewNavigation.querySelectorAll('button').forEach(button=>{button.onclick=()=>changeView(button.dataset.overviewView);});
    }
    overviewNavigation.querySelectorAll('button').forEach(button=>{
      const selected=button.dataset.overviewView===view;
      button.classList.toggle('active',selected);
      button.setAttribute('aria-pressed',String(selected));
    });
  }
  const workView=['job','project'].includes(view);
  $('#workNavigation').hidden=!workView;
  if(workView){$('#breadcrumb').textContent='CÔNG VIỆC';$('#title').textContent='Công việc';$('#workNavigation').innerHTML=`<nav class="work-view-tabs" aria-label="Các mục công việc"><button data-work-view="job" aria-pressed="${view==='job'}" class="${view==='job'?'active':''}">Tìm cơ hội</button><button data-work-view="project" aria-pressed="${view==='project'}" class="${view==='project'?'active':''}">Theo dõi đã gửi</button></nav>`;$('#workNavigation').querySelectorAll('[data-work-view]').forEach(b=>b.onclick=()=>changeView(b.dataset.workView));}
  const studioView = ['proposal', 'archive'].includes(view);
  $('#studioNavigation').hidden=true;
  document.body.classList.toggle('job-mode',view === 'job');
  if(view !== 'job'){if($('#search').parentElement !== $('.toolbar')) $('.toolbar').append($('#search'));$('#search').placeholder='Tìm tên, nội dung, ghi chú…';$('#search').setAttribute('aria-label','Tìm kiếm');}
  document.body.classList.toggle('studio-mode', studioView);
  for (const selector of ['#add', '#stats', '.toolbar', '#bottom']) $(selector).hidden = view === 'settings' || studioView;
  if (view !== 'job') Jobs.close();
  if (studioView) {$('#subtitle').textContent = view === 'proposal' ? 'Kết nối job, mẫu thư và AI để tạo lời chào hàng phù hợp.' : 'Lưu nguyên văn thư đã gửi và theo dõi kết quả hợp đồng.'; Studio.render(view); return;}
  Studio.hide?.();
  if (view === 'settings') return;
  if (view === 'invoice') {
    for (const selector of ['#stats','#add','.toolbar','#bottom']) $(selector).hidden=true;
    $('#subtitle').textContent='Lập hóa đơn dịch vụ, xem trước và lưu PDF.';
    Invoice.mount();
    return;
  }
  if (view === 'editors') {
    for (const selector of ['#stats','#add','.toolbar','#bottom']) $(selector).hidden=true;
    $('#subtitle').textContent='Theo dõi tiến độ tuần, lịch rảnh/bận kiểu Google Calendar và công từng Editor.';
    if (typeof Editors !== 'undefined') Editors.mount();
    return;
  }
  if (view === 'clientWork') {
    for (const selector of ['#stats','#add','.toolbar','#bottom']) $(selector).hidden=true;
    $('#subtitle').textContent='Bảng Kanban 4 cột quản lý việc khách từ lúc chốt tới khi tiền về ví.';
    if (typeof ClientWork !== 'undefined') ClientWork.mount();
    return;
  }
  if (view === 'inbox') {
    for (const selector of ['#stats','#add','.toolbar','#bottom']) $(selector).hidden=true;
    $('#subtitle').textContent='Khung hộp thư hợp nhất đa kênh: dịch offline EN → VI và đẩy thẳng sang bảng việc.';
    if (typeof OmnichannelInbox !== 'undefined') OmnichannelInbox.mount();
    return;
  }
  if (view === 'reply') {
    for (const selector of ['#stats','#add','.toolbar','#bottom']) $(selector).hidden=true;
    $('#subtitle').textContent='Soạn tin nhắn hoặc hỏi lại khách khi chưa có phản hồi.';
    ReplyComposer.mount();
    return;
  }
  if(view==='analytics'){for(const selector of ['#stats','#add','.toolbar','#bottom']) $(selector).hidden=true;$('#breadcrumb').textContent='TỔNG QUAN / PHÂN TÍCH';$('#title').textContent='Phân tích công việc';$('#subtitle').textContent='Nhìn nhịp job, hiệu quả thư và những bước cần cải thiện.';Analytics.render();return;}
  if(view==='overview'){for(const selector of ['#stats','#add','.toolbar','#bottom']) $(selector).hidden=true;$('#title').textContent='Tổng quan công việc';$('#subtitle').textContent='Nắm kết quả, chọn ưu tiên và xử lý việc cần làm.';Overview.render();if(typeof USContext!=='undefined') USContext.sync();return;}
  if (view === 'job') {for(const selector of ['#stats','#add','.toolbar','#bottom']) $(selector).hidden=true; Jobs.render(); return;}
  if(view==='client'){for(const selector of ['#stats','.toolbar','#bottom']) $(selector).hidden=true;$('#add').hidden=false;$('#add').textContent='+ Thêm khách hàng';$('#subtitle').textContent='Biết đang làm việc với ai, việc nào đang chờ và bước tiếp theo.';Clients.render();return;}
  if(view==='project'){for(const selector of ['#stats','#add','.toolbar','#bottom']) $(selector).hidden=true;$('#subtitle').textContent='Theo dõi thư theo tháng, lưu tất cả hợp đồng đã chốt trong một kho riêng.';Projects.render();return;}
}

function field(label, name, value = '', type = 'text') {return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${name === 'name' ? 'required' : ''}></label>`;}
function area(label, name, value = '') {return `<label>${label}<textarea name="${name}">${esc(value)}</textarea></label>`;}
function choice(label, name, items, value) {return `<label>${label}<select name="${name}">${items.map(([id, title]) => `<option value="${esc(id)}" ${String(id) === String(value) ? 'selected' : ''}>${esc(title)}</option>`).join('')}</select></label>`;}
function openEditor(kind, item = {}) {
  if (kind === 'client') return Clients.edit(item);
  if (kind === 'proposal') return Studio.open(item);
  editing = {kind, ...item};
  $('#formTitle').textContent = (item.id ? 'Chỉnh sửa ' : 'Thêm ') + names[kind].toLowerCase();
  let html = field(kind === 'client' ? 'Tên khách hàng' : 'Tiêu đề', 'name', item.name) + choice('Trạng thái', 'status', statuses[kind].map(s => [s,s]), item.status || statuses[kind][0]);
  if (kind === 'client') html += field('Email', 'email', item.email, 'email') + field('Link hồ sơ Upwork', 'url', item.url, 'url');
  if (kind === 'job') html += field('Link job Upwork', 'url', item.url, 'url') + field('Ngân sách (ví dụ: $500 hoặc $25/giờ)', 'budget', item.budget) + choice('Khách hàng', 'clientId', [['', 'Chưa liên kết'], ...records.filter(r => r.kind === 'client').map(r => [r.id,r.name])], item.clientId);
  if (kind === 'job' && item.source) html += `<div class="job-details">${esc(item.jobType)} · ${esc((item.skills || []).join(', '))}<p>Khách hàng: ${esc(item.clientInfo?.country || 'Chưa rõ quốc gia')} · Tổng chi: ${esc(item.clientInfo?.totalSpent ?? 'Chưa rõ')} · Thanh toán: ${item.clientInfo?.paymentVerified ? 'Đã xác minh' : 'Chưa xác minh'}</p><p class="hint">Toolkit có thể chỉ chuyển một phần mô tả. Mở job trên Upwork để xem đầy đủ.</p></div>`;
  html += field('Ngày liên hệ lại', 'followup', item.followup, 'date') + area(kind === 'job' ? 'Mô tả công việc / ghi chú' : 'Ghi chú trao đổi', 'notes', item.notes);
  $('#fields').innerHTML = html; $('#editor').showModal();
}
let viewRequest = 0;
async function changeView(next) {
  const reportViews = ['overview', 'analytics'];
  const withinReports = reportViews.includes(view) && reportViews.includes(next);
  if (withinReports && view === next) return;
  const request = ++viewRequest;
  view = next; $('#search').value = ''; render();
  if (!withinReports) window.scrollTo({top:0,behavior:'instant'});
  if (next === 'job') {
    const ids = records.filter(r => r.kind === 'job' && r.unread).map(r => r.id);
    if (ids.length) try {
      await post('/api/jobs/read-batch', {ids});
      const seen = new Set(ids);
      records.forEach(r => {if (r.kind === 'job' && seen.has(r.id)) r.unread = false;});
      updateTabBadge();
      await refresh(true);
    } catch (error) {notice(error.message);}
  }
  if (next === 'settings') {
    $('#content').innerHTML = '<p>Đang tải kết nối…</p>';
    try {
      const settings = await api('/api/settings');
      if (request !== viewRequest) return;
      config = settings;
      renderSettings();
    } catch (error) {
      if (request === viewRequest) notice(error.message);
    }
  }
}
// Daily SQLite snapshots made by backup.py. Restore needs a second click and the server snapshots current data first.
const storageSize = bytes => bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' : bytes < 1073741824 ? (bytes / 1048576).toFixed(1) + ' MB' : (bytes / 1073741824).toFixed(2) + ' GB';
function storagePanel(info) {
  return `<section class="panel settings-wide" id="storagePanel"><details><summary>Quản lý lưu trữ${info ? ' · '+storageSize(info.totalBytes) : ''}</summary><div data-storage-usage>${storageMetrics(info)}</div><p class="hint">Job thường được dọn sau 7 ngày từ lúc nhận; job từng Quan tâm hoặc phân tích AI giữ 14 ngày. Giữ job đã gửi báo giá, đổi trạng thái, gắn với thư nháp hoặc dự án. Thư và khách hàng không bị dọn.</p><div class="actions"><button type="button" data-storage-refresh>Cập nhật dung lượng</button><button type="button" data-storage-preview>Dọn thủ công…</button></div><div data-storage-plan role="status" aria-live="polite"></div><p class="hint">Trước khi dọn thủ công, app tạo bản sao lưu để có thể khôi phục. Sao lưu vẫn chiếm dung lượng; tổng thư mục có thể tăng sau lần dọn đầu. Không xóa thư email hoặc báo giá.</p></details></section>`;
}
function storageMetrics(info) {
  if (!info) return '<p class="hint">Bấm Cập nhật dung lượng để xem.</p>';
  const item = (title, value) => `<div><dt>${title}</dt><dd>${value}</dd></div>`;
  return `<dl class="storage-metrics">${item('Tổng dữ liệu trên ổ đĩa', storageSize(info.totalBytes))}${item('Cơ sở dữ liệu', storageSize(info.databaseBytes))}${item('Bản sao lưu', storageSize(info.backupBytes))}${item('Tệp khác và bộ nhớ trình duyệt', storageSize(info.otherBytes))}${item('Job đang lưu', info.jobs.count+' · '+storageSize(info.jobs.contentBytes))}${item('Thư nháp và báo giá đã lưu', info.letters.count+' · '+storageSize(info.letters.contentBytes))}${item('Email khách đã nhập', info.mail.count+' · '+storageSize(info.mail.contentBytes))}${item('Ổ đĩa còn trống', storageSize(info.freeBytes))}</dl><p class="hint">Dung lượng từng nhóm job/thư là ước tính nội dung. Tổng trên ổ đĩa đo kích thước các tệp trong thư mục dữ liệu, không gồm bộ cài.${info.incomplete ? ' Một số tệp chưa đọc được kích thước.' : ''}</p>`;
}
function paintStorageUsage(panel, info) {
  panel.querySelector('[data-storage-usage]').innerHTML = storageMetrics(info);
  panel.querySelector('summary').textContent = 'Quản lý lưu trữ · ' + storageSize(info.totalBytes);
}
let storagePlan = null;
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-storage-refresh],[data-storage-preview],[data-storage-confirm],[data-storage-cancel]');
  if (!button) return;
  const panel = $('#storagePanel'), output = panel.querySelector('[data-storage-plan]');
  if (button.hasAttribute('data-storage-cancel')) {storagePlan=null; output.textContent='Đã hủy. Chưa xóa dữ liệu.'; return;}
  button.disabled=true;
  try {
    if (button.hasAttribute('data-storage-refresh')) {
      const info=await api('/api/storage');config.storage=info;paintStorageUsage(panel,info);
    } else if (button.hasAttribute('data-storage-preview')) {
      storagePlan=await post('/api/storage/preview',{});
      output.innerHTML=storagePlan.count ? `<p>Sẽ xóa <strong>${storagePlan.count} job quá hạn</strong> (khoảng ${storageSize(storagePlan.contentBytes)} nội dung). Giữ thư báo giá, email và khách hàng.</p><div class="actions"><button type="button" data-storage-confirm>Xác nhận dọn ${storagePlan.count} job</button><button type="button" data-storage-cancel>Hủy</button></div>` : '<p>Chưa có job quá hạn cần dọn. Dữ liệu được giữ nguyên.</p>';
    } else if (storagePlan) {
      const result=await post('/api/storage/cleanup',{confirm:true,token:storagePlan.token});storagePlan=null;
      config.storage=result.usage;paintStorageUsage(panel,result.usage);
      output.textContent=`Đã dọn ${result.removed} job. Đã cập nhật dung lượng.${result.compacted ? '' : ' Cơ sở dữ liệu đang bận; chỗ trống bên trong vẫn được dùng lại.'}`;
      const latest=await api('/api/settings').catch(()=>null);if(latest){config.backups=latest.backups;const backupSection=$('#backupPanel');if(backupSection)backupSection.outerHTML=backupPanel(latest.backups);}
      await refresh(true);
    }
  } catch (error) {storagePlan=null;output.textContent=error.message+' Bấm Dọn thủ công để xem trước lại.';} finally {button.disabled=false;}
});

function backupPanel(info) {
  if (!info) return '';
  const size = bytes => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
  const rows = info.items.map(item => `<li><code>${esc(item.name)}</code> · ${esc(new Date(item.modifiedAt).toLocaleString('vi-VN'))} · ${size(item.size)} <button type="button" data-backup-restore="${esc(item.name)}">Khôi phục</button></li>`).join('');
  return `<section class="panel settings-wide" id="backupPanel"><details><summary>Sao lưu dữ liệu · ${info.items.length} bản</summary><p class="hint">Mỗi ngày app tự sao lưu một bản khi đang chạy, giữ ${info.keep} bản mới nhất. Thư mục sao lưu: <code>${esc(info.folder)}</code></p>${rows ? `<ul class="hint">${rows}</ul>` : '<p class="hint">Chưa có bản sao lưu nào.</p>'}<div class="actions"><button type="button" data-backup-action="now">Sao lưu ngay</button><button type="button" data-backup-action="open">Mở thư mục sao lưu</button></div><p class="hint">Khôi phục đưa toàn bộ dữ liệu (job, khách, thư…) về đúng lúc của bản đã chọn; mọi thay đổi sau thời điểm đó sẽ mất. Trước khi khôi phục, app tự sao lưu dữ liệu hiện tại để bạn quay lại được nếu chọn nhầm. Khóa API và kết nối không bị ảnh hưởng. Nên chép thêm thư mục này ra USB/ổ khác.</p></details></section>`;
}
document.addEventListener('click', async event => {
  const restore = event.target.closest('[data-backup-restore]');
  if (restore) {
    if (restore.dataset.armed !== '1') {
      restore.dataset.armed = '1'; restore.textContent = 'Bấm lần nữa để khôi phục';
      setTimeout(() => {if (restore.isConnected) {restore.dataset.armed = ''; restore.textContent = 'Khôi phục';}}, 5000);
      return;
    }
    document.querySelectorAll('[data-backup-restore],[data-backup-action]').forEach(b => b.disabled = true);
    try {
      await post('/api/backups/restore', {name: restore.dataset.backupRestore});
      notice('Đã khôi phục. Đang tải lại…'); setTimeout(() => location.reload(), 800);
    } catch (error) {notice(error.message); document.querySelectorAll('[data-backup-restore],[data-backup-action]').forEach(b => b.disabled = false);}
    return;
  }
  const button = event.target.closest('[data-backup-action]');
  if (!button) return;
  button.disabled = true;
  try {
    await post('/api/backups/' + button.dataset.backupAction, {});
    if (button.dataset.backupAction === 'now') {config = await api('/api/settings'); if (view === 'settings') {renderSettings(); document.querySelector('[data-backup-action]')?.closest('details')?.setAttribute('open', '');} notice('Đã sao lưu dữ liệu.');}
    else notice('Đã mở thư mục sao lưu.');
  } catch (error) {notice(error.message);} finally {button.disabled = false;}
});
const settingsSections = [
  ['profile','Hồ sơ'], ['connections','Kết nối'],
  ['notifications','Thông báo'], ['data','Dữ liệu']
];
let activeSettingsSection = 'profile';
function renderSettings() {
  const profile = config.profile;
  const deliveryNames = {pending:'Đang chờ / thử lại',sent:'Đã gửi',failed:'Chưa gửi được'};
  $('#content').innerHTML = `<div class="settings-grid"><section class="panel settings-wide"><details><summary>Dữ liệu & kết nối đã lưu</summary><p class="hint">Đóng trình duyệt hoặc khởi động lại app không xóa các khóa đã lưu. Ô khóa để trống là để nhập khóa mới, không có nghĩa khóa cũ đã mất.</p>${config.storagePath?`<p class="hint">Thư mục lưu trên máy: <code>${esc(config.storagePath)}</code></p>`:""}<p class="hint">Đóng CMD sẽ dừng máy chủ; chạy lại app để tiếp tục. Gmail chỉ yêu cầu cấp quyền lại khi phiên Google hết hiệu lực hoặc bạn đổi cấu hình/ngắt kết nối.</p></details></section>${storagePanel(config.storage)}${backupPanel(config.backups)}<section class="panel"><h2>Hồ sơ để AI viết đúng về bạn</h2><p class="hint">Chỉ nhập kinh nghiệm và thành tích thực tế. Thông tin này cùng mô tả job sẽ được gửi cho nhà cung cấp AI bạn chọn khi dùng tính năng viết/chấm thư.</p><form id="profileForm">
    <div class="settings-profile-fields">
      ${field('Tên ký thư','name',profile.name)}
      ${field('Giọng văn','tone',profile.tone || 'Ngắn gọn, tự nhiên, chuyên nghiệp')}
      ${area('Dịch vụ bạn cung cấp','services',profile.services)}
      ${area('Portfolio và liên kết dự án','portfolio',profile.portfolio)}
      <div class="settings-experience">${area('Kinh nghiệm / dự án liên quan','experience',profile.experience)}</div>
    </div>
    <div class="settings-form-actions"><p id="profileMessage" role="status"></p><button class="primary" type="submit">Lưu hồ sơ</button></div>
  </form></section><section class="panel"><h2>Kết nối AI</h2><p class="hint">Dán khóa API tại đây. Khóa lưu riêng trên máy chạy Freelance Desk, không đưa vào dữ liệu xuất.</p><p class="hint">Điểm khách 1–5 sao tính từ dữ liệu sẵn có, không dùng API. AI chỉ chạy khi bấm Đánh giá AI; kết quả được lưu để xem lại.</p><form id="aiKeyForm"><label>Nhà cung cấp<select name="provider"><option value="gemini" ${config.aiProvider==='gemini'?'selected':''}>Gemini</option><option value="openai" ${config.aiProvider==='openai'?'selected':''}>OpenAI</option></select></label><label>API key mới<input id="aiKeyInput" name="key" type="password" autocomplete="new-password" spellcheck="false" required placeholder="Dán API key của bạn…"></label><div class="ai-key-actions"><button type="button" id="pasteAiKey">Dán khóa</button><button type="button" id="revealAiKey" aria-pressed="false">Hiện khóa</button><button type="submit" class="primary">Lưu API key</button></div><p id="aiKeyStatus" role="status">${config.aiConfigured?'Đã có khóa lưu trên máy. Chỉ nhập nếu muốn thay khóa.':'Chưa có khóa API.'}</p></form><p class="hint">Dùng Gemini: lưu khóa → Lấy model Gemini → chọn model → Kiểm tra kết nối. Lưu khóa chưa xác nhận khóa hoạt động.</p></section><section class="panel"><h2>Kết nối Upwork Toolkit</h2><p class="hint">Tiện ích trên Chrome gửi job về đây qua Webhook. Giữ kín đường dẫn kết nối này.</p><label>URL nhận webhook<input id="webhookUrl" type="password" readonly value="${esc(location.origin + config.webhookPath)}" autocomplete="off"></label><button id="copyWebhook">Sao chép URL</button><ol><li>Bấm biểu tượng chữ U của bản Toolkit cầu nối để mở trang kết nối.</li><li>Dán URL vừa sao chép và nhấn Lưu & kết nối.</li><li>Khi Toolkit có job, kiểm tra mục Công việc; có thể bấm Gửi job hiện có để thử ngay.</li></ol><p class="hint">Giữ Chrome và Freelance Desk mở. Cầu nối giữ hàng đợi khi web đóng và tự thử lại mỗi phút. Nếu dùng bản GitHub có Webhook, mở Mobile alerts → Webhook rồi Save, bật Webhook và Send test. Mô tả nhận được phụ thuộc dữ liệu trong feed.</p><div class="connection"><strong>AI · ${config.aiProvider==='gemini'?'Gemini':'OpenAI'} · ${esc(config.aiModel)}</strong><span>${config.aiConfigured ? (config.aiAutoJobs===false?'Đã cấu hình · AI chỉ chạy khi bấm Đánh giá AI':'Đã cấu hình · tự đánh giá job') : 'Chưa có khóa API'}</span></div>${config.aiProvider==='gemini'?`<div class="gemini-model-picker"><button type="button" id="loadGeminiModels">Lấy model Gemini</button><button type="button" id="testGeminiConnection">Kiểm tra kết nối</button><p class="hint">Lấy danh sách từ Google bằng khóa đã lưu. Hỗ trợ viết nội dung không đồng nghĩa có quota miễn phí.</p><label id="geminiModelLabel" hidden>Model Gemini<select id="geminiModelSelect"></select></label><button type="button" id="saveGeminiModel" hidden>Dùng model này</button><p id="geminiModelStatus" role="status"></p></div>`:''}<div class="connection"><strong>Slack</strong><span>${config.channels.slack ? 'Đã cấu hình · chưa xác nhận gửi' : 'Cần bot token & channel ID'}</span></div><div class="connection"><strong>Telegram</strong><span>${config.channels.telegram ? 'Đã cấu hình · chưa xác nhận gửi' : 'Cần bot token & chat ID'}</span></div><div class="connection"><strong>Đăng nhập riêng</strong><span>${config.passwordConfigured ? 'Đã bật mật khẩu' : 'Đang chạy nội bộ'}</span></div><p class="hint">Nhập khóa AI và thông tin Slack / Telegram ngay tại trang này. Khóa lưu riêng trên máy chạy ứng dụng, không hiện lại sau khi lưu.</p></section>${['slack','telegram'].map(channel=>`<section class="panel"><h2>Kết nối ${channel==='slack'?'Slack':'Telegram'}</h2><form data-channel-form="${channel}"><label>Bot token mới<input name="token" type="password" autocomplete="new-password" spellcheck="false" placeholder="${config.channels[channel]?'Đã lưu · để trống để giữ token':'Dán bot token…'}"></label><button type="button" data-channel-reveal>Hiện token</button><label>${channel==='slack'?'Channel ID':'Chat ID'}<input name="target" value="${esc(config.channelTargets?.[channel]||'')}" autocomplete="off" required placeholder="${channel==='slack'?'Ví dụ: C0123456789':'ID chat nhận thông báo'}"></label><p class="hint">${channel==='slack'?'Bot cần quyền chat:write và được thêm vào kênh nhận thông báo.':'Tạo bot bằng BotFather, mở chat với bot và bấm Start trước khi nhận thông báo.'}</p><div class="ai-key-actions"><button type="submit" class="primary">Lưu kết nối</button><button type="button" data-channel-disconnect>Ngắt kết nối</button></div><p data-channel-status role="status">${config.channels[channel]?'Đã lưu cấu hình · chưa xác nhận gửi.':'Chưa cấu hình.'}</p></form></section>`).join('')}<section class="panel settings-wide"><h2>Lịch sử thông báo Slack / Telegram</h2><p class="hint">Job được lưu trước khi gửi thông báo. Nếu gửi thất bại, hệ thống thử lại tối đa 5 lần. Kênh chưa cấu hình sẽ chưa nhận thông báo.</p>${config.deliveries.length ? config.deliveries.map(d => `<div class="delivery"><strong>${esc(d.channel)} · ${deliveryNames[d.status]}</strong><p>${d.attempts} lần gửi${d.error ? ' · ' + esc(d.error) : ''}</p></div>`).join('') : '<p class="hint">Chưa có thông báo trong hàng đợi.</p>'}<button id="retryNotifications">Thử lại các thông báo thất bại</button><button id="refreshSettings">Cập nhật trạng thái</button></section></div>`;
  const grid = $('.settings-grid');
  const panelFor = selector => grid.querySelector(selector)?.closest('.panel');
  const sections = [
    [panelFor('#profileForm')],
    [panelFor('#webhookUrl'), panelFor('#aiKeyForm')],
    [...grid.querySelectorAll('[data-channel-form]')].map(form => form.closest('.panel')).concat(panelFor('#retryNotifications')),
    [grid.firstElementChild, grid.querySelector('#storagePanel'), grid.querySelector('#backupPanel')]
  ];
  const workspace = document.createElement('div');
  workspace.className = 'settings-workspace';
  workspace.innerHTML = `<div class="settings-tabs" role="tablist" aria-label="Các mục cài đặt">
    ${settingsSections.map(([id,label])=>`<button type="button" role="tab" id="settings-tab-${id}" aria-controls="settings-panel-${id}">${label}</button>`).join('')}
  </div>`;
  const tabs = [...workspace.querySelectorAll('[role=tab]')];
  const panels = sections.map((contents, index) => {
    const panel = document.createElement('section');
    panel.className = 'panel';
    panel.id = tabs[index].getAttribute('aria-controls');
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tabs[index].id);
    panel.append(...contents.filter(Boolean));
    workspace.append(panel);
    return panel;
  });
  grid.replaceWith(workspace);
  let storageRequest;
  function loadStorageUsage() {
    if (storageRequest || config.storage) return;
    const panel = workspace.querySelector('#storagePanel');
    const usage = panel.querySelector('[data-storage-usage]');
    usage.textContent = 'Đang tính dung lượng…';
    storageRequest = api('/api/storage').then(info => {
      if (!workspace.isConnected || config.storage) return;
      config.storage = info;
      paintStorageUsage(panel, info);
    }).catch(() => {
      if (workspace.isConnected && !config.storage) usage.textContent = 'Chưa tính được. Bấm Cập nhật dung lượng để thử lại.';
    }).finally(() => { storageRequest = null; });
  }
  function selectSettingsTab(index, focus = false) {
    activeSettingsSection = settingsSections[index][0];
    tabs.forEach((tab, position) => {
      const selected = position === index;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[position].hidden = !selected;
    });
    if (activeSettingsSection === 'data') loadStorageUsage();
    if (focus) tabs[index].focus();
  }
  tabs.forEach((tab, index) => {
    tab.onclick = () => selectSettingsTab(index);
    tab.onkeydown = event => {
      const last = tabs.length - 1;
      const next = {ArrowLeft: (index + last) % tabs.length, ArrowUp: (index + last) % tabs.length,
        ArrowRight: (index + 1) % tabs.length, ArrowDown: (index + 1) % tabs.length, Home: 0, End: last}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      selectSettingsTab(next, true);
    };
  });
  const notifications = document.createElement('button');
  notifications.type = 'button';
  notifications.textContent = 'Bật thông báo trình duyệt';
  notifications.onclick = () => $('#notifications').click();
  panels[2].prepend(notifications);
  selectSettingsTab(settingsSections.findIndex(([id]) => id === activeSettingsSection));
  document.querySelectorAll('[data-channel-form]').forEach(form=>{
    const status=form.querySelector('[data-channel-status]');
    form.querySelector('[data-channel-reveal]').onclick=event=>{const input=form.elements.token,show=input.type==='password';input.type=show?'text':'password';event.target.textContent=show?'Ẩn token':'Hiện token';};
    const save=async(disconnect=false)=>{const button=disconnect?form.querySelector('[data-channel-disconnect]'):form.querySelector('[type=submit]');button.disabled=true;try{await post('/api/channels/configure',{channel:form.dataset.channelForm,...Object.fromEntries(new FormData(form)),disconnect});form.elements.token.value='';await changeView('settings');const message=document.querySelector(`[data-channel-form="${form.dataset.channelForm}"] [data-channel-status]`);message.textContent=disconnect?'Đã ngắt kết nối.':'Đã lưu, có hiệu lực ngay. Job mới sẽ gửi thông báo qua kênh này; chưa xác nhận gửi thành công.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
    form.onsubmit=event=>{event.preventDefault();save();};form.querySelector('[data-channel-disconnect]').onclick=()=>save(true);
  });
  $('#pasteAiKey').onclick=async()=>{try{$('#aiKeyInput').value=(await navigator.clipboard.readText()).trim();$('#aiKeyStatus').textContent=$('#aiKeyInput').value?'Đã dán. Bấm Lưu API key.':'Clipboard trống.';}catch{$('#aiKeyInput').focus();$('#aiKeyStatus').textContent='Bấm vào ô API key rồi nhấn Ctrl+V để dán.';}};
  $('#revealAiKey').onclick=event=>{const show=$('#aiKeyInput').type==='password';$('#aiKeyInput').type=show?'text':'password';event.target.textContent=show?'Ẩn khóa':'Hiện khóa';event.target.setAttribute('aria-pressed',String(show));};
  $('#aiKeyForm').onsubmit=async event=>{event.preventDefault();const form=event.target;event.submitter.disabled=true;try{await post('/api/ai/configure',Object.fromEntries(new FormData(form)));form.reset();await changeView('settings');$('#aiKeyStatus').textContent='Đã lưu khóa. Có hiệu lực ngay; bấm Kiểm tra kết nối để thử.';}catch(error){$('#aiKeyStatus').textContent=error.message;}finally{event.submitter.disabled=false;}};
  if ($('#loadGeminiModels')) {
    $('#testGeminiConnection').onclick=async event=>{event.target.disabled=true;$('#geminiModelStatus').textContent='Đang thử một yêu cầu ngắn tới Gemini…';try{const result=await post('/api/ai/test',{});$('#geminiModelStatus').textContent='Kết nối thành công với '+result.model+'. Có thể viết thư.';}catch(error){$('#geminiModelStatus').textContent=error.message;}finally{event.target.disabled=false;}};

    $('#loadGeminiModels').onclick=async event=>{event.target.disabled=true;$('#geminiModelStatus').textContent='Đang lấy danh sách từ Gemini…';try{const data=await post('/api/ai/models',{});$('#geminiModelSelect').innerHTML=data.models.map(m=>`<option value="${esc(m.id)}" ${m.id===config.aiModel?'selected':''}>${esc(m.label)} · ${esc(m.id)}</option>`).join('');$('#geminiModelLabel').hidden=false;$('#saveGeminiModel').hidden=false;$('#geminiModelStatus').textContent='Chọn model rồi bấm Dùng model này.';}catch(error){$('#geminiModelStatus').textContent=error.message;}finally{event.target.disabled=false;}};
    $('#saveGeminiModel').onclick=async event=>{event.target.disabled=true;try{const data=await post('/api/ai/model',{model:$('#geminiModelSelect').value});config.aiModel=data.model;await changeView('settings');$('#geminiModelStatus').textContent='Đã lưu model '+data.model+'. Có thể viết thư ngay, không cần khởi động lại.';}catch(error){$('#geminiModelStatus').textContent=error.message;}finally{event.target.disabled=false;}};
  }
  $('#profileForm').onsubmit = async event => {event.preventDefault(); event.submitter.disabled = true; try {const data = Object.fromEntries(new FormData(event.target)); await post('/api/settings', data); config.profile = data; $('#profileMessage').textContent = 'Đã lưu hồ sơ.';} catch (error) {$('#profileMessage').textContent = error.message;} finally {event.submitter.disabled = false;}};
  $('#copyWebhook').onclick = async () => {try {await navigator.clipboard.writeText($('#webhookUrl').value); notice('Đã sao chép URL. Dán vào trang Kết nối Freelance Desk trong Toolkit.');} catch {$('#webhookUrl').type = 'text'; $('#webhookUrl').select(); notice('Chọn và sao chép đường dẫn kết nối. Giữ kín URL này.');}};
  $('#refreshSettings').onclick = () => changeView('settings');
  $('#retryNotifications').onclick = async () => {try {await post('/api/notifications/retry', {}); notice('Đã đưa thông báo thất bại vào hàng đợi thử lại.'); await changeView('settings');} catch (error) {notice(error.message);}};
}
document.querySelectorAll('#sidebarNav [data-view]').forEach(b => b.onclick = event => {changeView(b.dataset.view);if(event.detail) b.blur();Sidebar.afterNavigate();});
$('#search').oninput = render;
$('#add').onclick = () => openEditor(view === 'overview' ? 'client' : view);
$('#close').onclick = $('#cancel').onclick = () => $('#editor').close();
$('#login').addEventListener('cancel', event => event.preventDefault());
$('#form').onsubmit = async event => {
  event.preventDefault(); const button = event.submitter; button.disabled = true;
  try {await post('/api/records', {...Object.fromEntries(new FormData(event.target)), kind: editing.kind, ...(editing.id ? {id: editing.id} : {})}); $('#editor').close(); notice('Đã lưu.'); await refresh();}
  catch (error) {notice(error.message);} finally {button.disabled = false;}
};
$('#content').onclick = async event => {
  const button = event.target.closest('button'); if (!button) return;
  try {
    if (button.dataset.edit || button.dataset.draft) {
      const record = records.find(r => r.id === Number(button.dataset.edit || button.dataset.draft));
      if (record.kind === 'job' && record.unread) {await post('/api/records', {...record, unread: false}); record.unread = false; render();}
      if (button.dataset.draft) {if (!config) config = await api('/api/settings'); openEditor('proposal', {name: 'Proposal · ' + record.name, jobId: record.id, clientId: record.clientId, requirements: record.notes, budget: record.budget});}
      else openEditor(record.kind, record);
    }
    if (button.dataset.delete && confirm('Xóa bản ghi này?')) {await api('/api/records/' + button.dataset.delete, {method:'DELETE'}); await refresh();}
    if (button.dataset.copy) {await navigator.clipboard.writeText(records.find(r => r.id === Number(button.dataset.copy)).body || ''); notice('Đã sao chép nội dung thư.');}
  } catch (error) {notice(error.message);}
};
$('#export').onclick = () => {const url = URL.createObjectURL(new Blob([JSON.stringify(records,null,2)],{type:'application/json'})); const a = document.createElement('a'); a.href = url; a.download = 'freelance-desk.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000);};
$('#notifications').onclick = async () => {if (!('Notification' in window)) return notice('Trình duyệt này chưa hỗ trợ thông báo. Job mới vẫn hiển thị trong web.'); try {const permission = await Notification.requestPermission(); notice(permission === 'granted' ? 'Đã bật thông báo khi web đang mở.' : 'Chưa được cấp quyền. Bạn vẫn xem job mới ngay trong web.');} catch {notice('Không bật được thông báo trình duyệt.');}};
$('#logout').onclick = async () => {await post('/api/logout',{}); location.reload();};
$('#loginForm').onsubmit = async event => {event.preventDefault(); event.submitter.disabled = true; try {await post('/api/login', Object.fromEntries(new FormData(event.target))); $('#login').close(); event.target.reset(); $('#loginError').textContent = ''; await boot();} catch (error) {$('#loginError').textContent = error.message;} finally {event.submitter.disabled = false;}};
async function boot() {
  try {const auth = await api('/api/auth'); $('#logout').hidden = !auth.required; if (!auth.authenticated) return requireLogin(); config = await api('/api/settings'); await refresh(); clearInterval(pollTimer); pollTimer = setInterval(() => refresh(true),10000); if (view === 'settings') await changeView('settings');if(new URLSearchParams(location.search).get('openMail')==='1'){history.replaceState(null,'',location.pathname);await changeView('client');if(typeof UpworkMail!=='undefined')await UpworkMail.open();}}
  catch (error) {notice(error.message);}
}

const renderWorkspace=render;
const Projects=(()=>{
 const tz='Asia/Bangkok';
 const monthParts = new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit'});
 const period=value=>{if(!value)return '';const d=new Date(value);if(!Number.isFinite(d.getTime()))return '';const parts=monthParts.formatToParts(d);return parts.find(p=>p.type==='year').value+'-'+parts.find(p=>p.type==='month').value;};
 let month=period(new Date()),year=month.slice(0,4),status='all',followCurrent=true;
 const list=()=>records.filter(r=>r.kind==='project');
 const stats=(items,scope)=>{const sent=items.filter(p=>period(p.sentAt).startsWith(scope)),won=items.filter(p=>p.won&&period(p.wonAt).startsWith(scope));return `<div class="project-stats"><div><span>Job đã gửi thư</span><strong>${sent.length}</strong></div><div><span>Hợp đồng đã chốt</span><strong>${won.length}</strong></div><div><span>Đang chờ · nhóm đã gửi</span><strong>${sent.filter(p=>!p.won).length}</strong></div></div>`;};
 function annual(){return `<section class="project-summary ${archive?'contract-vault':''}"><div class="project-heading"><div><h2>Kết quả cả năm</h2><p>Lịch sử được giữ lại khi sang tháng mới.</p></div><select id="projectYear" aria-label="Năm thống kê">${[...new Set([year,...list().flatMap(p=>[period(p.sentAt).slice(0,4),period(p.wonAt).slice(0,4)]).filter(Boolean)])].sort().reverse().map(y=>`<option ${year===y?'selected':''}>${y}</option>`).join('')}</select></div>${stats(list(),year)}<div class="project-year-table"><table><thead><tr><th>Tháng</th><th>Đã gửi</th><th>Chốt hợp đồng</th></tr></thead><tbody>${Array.from({length:12},(_,i)=>{const m=year+'-'+String(i+1).padStart(2,'0');return `<tr><td>${i+1}</td><td>${list().filter(p=>period(p.sentAt)===m).length}</td><td>${list().filter(p=>p.won&&period(p.wonAt)===m).length}</td></tr>`;}).join('')}</tbody></table></div></section>`;}
 function changeMonth(value){if(/^\d{4}-(0[1-9]|1[0-2])$/.test(value)){month=value;followCurrent=month===period(new Date());render();}}
 function monthControls(){const y=Number(month.slice(0,4)),m=month.slice(5),years=[...new Set([y,new Date().getFullYear(),...list().map(p=>Number(period(p.sentAt).slice(0,4))).filter(Boolean)])];const low=Math.min(...years)-1,high=Math.max(...years)+1;
 return `<div class="project-month-picker" aria-label="Chọn tháng theo dõi"><button id="projectPreviousMonth" aria-label="Tháng trước">‹</button><label class="sr-only" for="projectMonth">Tháng</label><select id="projectMonth">${Array.from({length:12},(_,i)=>{const value=String(i+1).padStart(2,'0');return `<option value="${value}" ${value===m?'selected':''}>Tháng ${i+1}</option>`;}).join('')}</select><label class="sr-only" for="projectMonthYear">Năm</label><select id="projectMonthYear">${Array.from({length:high-low+1},(_,i)=>low+i).reverse().map(value=>`<option value="${value}" ${value===y?'selected':''}>${value}</option>`).join('')}</select><button id="projectNextMonth" aria-label="Tháng sau">›</button><button id="projectCurrentMonth">Tháng này</button></div>`;}
 function card(p,jobs){const job=jobs.get(p.jobId),text=(job?.notes||p.notes||'').trim(),excerpt=text.length>650?text.slice(0,650).trimEnd()+'…':text;return `<article class="project-card ${p.won?'won':''}"><div class="project-card-content"><div class="project-card-top"><span class="project-state ${p.won?'won':''}">${p.won?'✓ Có hợp đồng':'● Đang chờ phản hồi'}</span><small>Gửi ${esc(new Date(p.sentAt).toLocaleDateString('vi-VN',{timeZone:tz}))}</small></div><details class="project-description"><summary><h3>${esc(p.name)}</h3><span class="project-description-hint">Mô tả <span aria-hidden="true">⌄</span></span></summary><div class="project-description-body"><span>MÔ TẢ CÔNG VIỆC · XEM NHANH</span><p>${esc(excerpt||'Chưa có mô tả công việc từ nguồn toolkit.')}</p></div></details><div class="project-card-meta"><span>${esc(p.clientInfo?.country||'Chưa rõ quốc gia')}</span><span>${esc(p.budget||'Chưa có ngân sách')}</span>${p.wonAt?`<span>Chốt ${esc(new Date(p.wonAt).toLocaleDateString('vi-VN',{timeZone:tz}))}</span>`:''}</div></div><label class="project-contract"><input type="checkbox" data-project-contract="${p.id}" ${p.won?'checked':''}><span>Đã chốt hợp đồng</span></label></article>`;}
 function render(){if(followCurrent)month=period(new Date());const items=list(),archive=status==='won',cohort=items.filter(p=>period(p.sentAt)===month),won=items.filter(p=>p.won),selected=(archive?won:cohort.filter(p=>status==='all'||!p.won)).sort((a,b)=>(Date.parse(archive?b.wonAt:b.sentAt)||0)-(Date.parse(archive?a.wonAt:a.sentAt)||0));
 const jobsById=new Map(records.filter(item=>item.kind==='job').map(item=>[item.id,item]));
 $('#content').innerHTML=`<div class="project-workspace"><div class="project-sections" role="group" aria-label="Không gian theo dõi"><button data-project-section="tracking" class="${archive?'':'active'}"><span>Theo dõi thư đã gửi</span><small>Theo tháng</small></button><button data-project-section="won" class="${archive?'active':''}"><span>Kho hợp đồng <b>${won.length}</b></span><small>Lưu tất cả hợp đồng đã chốt</small></button></div><section class="project-summary ${archive?'contract-vault':''}"><div class="project-heading"><div><span class="project-kicker">${archive?'HỢP ĐỒNG ĐÃ CHỐT':'THEO DÕI THƯ ĐÃ GỬI'}</span><h2>${archive?'Kho hợp đồng':`Tháng ${Number(month.slice(5))} / ${month.slice(0,4)}`}</h2><p>${archive?'Tất cả hợp đồng, không giới hạn theo tháng.':'Theo tháng gửi thư · Có thể xem lại các tháng trước.'}</p></div>${archive?`<span class="project-archive-total">${won.length} hợp đồng</span>`:monthControls()}</div>${archive?'':`<div class="project-stats"><div><span>Job đã gửi thư</span><strong>${cohort.length}</strong></div><div><span>Đang chờ phản hồi</span><strong>${cohort.filter(p=>!p.won).length}</strong></div><div><span>Đã chốt · nhóm tháng này</span><strong>${cohort.filter(p=>p.won).length}</strong></div></div>`}</section><div class="project-list-heading"><div><h3>${archive?'Hợp đồng của bạn':'Danh sách theo dõi'} <span>${selected.length}</span></h3></div>${archive?'':`<div class="project-status">${[['all','Tất cả'],['pending','Đang chờ']].map(([k,v])=>`<button data-project-status="${k}" class="${status===k?'selected':''}">${v}</button>`).join('')}</div>`}</div><div class="project-list">${selected.map(project=>card(project,jobsById)).join('')||`<div class="empty"><h2>${archive?'Chưa có hợp đồng được chốt':'Chưa có job trong nhóm này'}</h2><p>${archive?'Tích “Đã chốt hợp đồng” trong danh sách theo dõi để lưu vào đây.':'Chọn tháng khác hoặc đánh dấu đã gửi thư ở thẻ job.'}</p></div>`}</div><p class="project-note">${archive?'Hợp đồng được lưu xuyên suốt các tháng. Bỏ tích nếu bạn cần sửa lại kết quả.':'Khi chốt, job được lưu vào Kho hợp đồng. Sang tháng mới vẫn giữ toàn bộ lịch sử.'}</p></div>`;
 if(!archive){$('#projectMonth').onchange=e=>changeMonth(month.slice(0,4)+'-'+e.target.value);$('#projectMonthYear').onchange=e=>changeMonth(e.target.value+month.slice(4));
 const move=step=>{const d=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5))-1+step,1));changeMonth(d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0'));};
 $('#projectPreviousMonth').onclick=()=>move(-1);$('#projectNextMonth').onclick=()=>move(1);$('#projectCurrentMonth').onclick=()=>changeMonth(period(new Date()));}
 document.querySelectorAll('[data-project-section]').forEach(b=>b.onclick=()=>{status=b.dataset.projectSection==='won'?'won':'all';render();});
 document.querySelectorAll('[data-project-status]').forEach(b=>b.onclick=()=>{status=b.dataset.projectStatus;render();});
 document.querySelectorAll('[data-project-contract]').forEach(b=>b.onchange=async()=>{b.disabled=true;try{await post('/api/projects/contract',{id:Number(b.dataset.projectContract),won:b.checked});await refresh();notice('Đã cập nhật kết quả hợp đồng.');}catch(e){b.checked=!b.checked;notice(e.message);b.disabled=false;}});
 }
 document.addEventListener('change',e=>{if(e.target.id==='projectYear'){year=e.target.value;renderWorkspace();}});
 return {render,annual,period,selectMonth:value=>{if(/^\d{4}-(0[1-9]|1[0-2])$/.test(value)){month=value;followCurrent=value===period(new Date());status='all';}}};
})();

const Clients=(()=>{
 const groups=[['talk','Đang trao đổi','Chưa chốt · test · thương lượng'],['active','Hợp đồng đang mở','Đang làm · chờ duyệt · bị kẹt'],['archive','Lưu trữ','Đã kết thúc · không theo đuổi']];
 const stages=[['new','talk','Khách mới'],['chatting','talk','Chỉ hỏi chuyện / chưa rõ nhu cầu'],['discussing','talk','Đang trao đổi'],['testing','talk','Đang test'],['negotiating','talk','Đang thương lượng'],['working','active','Đang làm'],['waiting','active','Chờ khách giao việc'],['paused','active','Tạm dừng'],['closed-contract','archive','Đã đóng · có hợp đồng'],['closed-no-contract','archive','Đã đóng · không có hợp đồng'],['closed-unknown','archive','Đã đóng · chưa phân loại']];
 const pauseReasons=[['','Chọn lý do…'],['unresponsive','Khách im lặng / chưa phản hồi'],['no-work','Chưa có công việc mới'],['materials','Chờ tài liệu hoặc nội dung'],['payment','Chờ thanh toán'],['client-delay','Khách xin tạm hoãn'],['personal','Tôi chủ động tạm dừng'],['other','Lý do khác']];
 const pauseDrafts=new Map();
 const expandedPauses=new Set();
 const expandedClients=new Set();
 const pauseMarkup=c=>{if(group(c)!=='active'||stage(c)!=='paused')return '';const draft=pauseDrafts.get(c.id)||{reason:c.clientPauseReason||'',note:c.clientPauseNote||''},savedLabel=pauseReasons.find(([key])=>key===c.clientPauseReason)?.[1]||'Chưa chọn lý do';return `<details class="client-pause-box client-pause-disclosure" data-client-pause-expand="${c.id}" ${expandedPauses.has(c.id)?'open':''}><summary><span><strong>Lý do tạm dừng</strong><small>${esc(c.clientPauseReason?savedLabel:c.clientPauseNote||'Bấm để chọn lý do hoặc ghi chú')}</small></span><span class="client-expand-icon" aria-hidden="true">⌄</span></summary><div class="client-pause-editor"><label>Chọn lý do<select data-client-pause-reason="${c.id}">${pauseReasons.map(([key,label])=>`<option value="${key}" ${draft.reason===key?'selected':''}>${label}</option>`).join('')}</select></label><label>Ghi chú thêm · tùy chọn<textarea data-client-pause-note="${c.id}" maxlength="1000" rows="2" placeholder="Ví dụ: đã nhắc hai lần, chờ khách phản hồi…">${esc(draft.note)}</textarea></label><div>${c.clientPausedAt?`<small>Từ ${date(c.clientPausedAt.slice(0,10))}</small>`:'<small>Vẫn giữ hợp đồng đang mở</small>'}<button data-client-pause-save="${c.id}">Lưu lý do</button></div></div></details>`;};
 const signal=c=>{const k=stage(c);if(group(c)==='archive')return ['neutral','Đã lưu trữ'];if(group(c)==='active')return k==='working'?['green','Đang hoạt động']:k==='waiting'?['yellow','Đang chờ việc']:['red','Tạm dừng / không hoạt động'];return ({new:['neutral','Khách mới'],chatting:['red','Chưa rõ nhu cầu tuyển'],discussing:['yellow','Đang trao đổi'],testing:['yellow','Đang test'],negotiating:['green','Đang thương lượng']})[k];};
 const testMarkup=c=>{if(group(c)!=='talk'||stage(c)!=='testing')return '';const days=elapsed(c.clientTestSentDate),replied=c.clientTestSentDate&&c.lastReplyDate>=c.clientTestSentDate;return `<section class="client-test-box"><strong>Test đã gửi</strong><label>Ngày gửi test<input type="date" data-client-test-date="${c.id}" max="${day()}" value="${esc(c.clientTestSentDate||'')}"></label><button data-client-test-save="${c.id}">Lưu ngày gửi</button><button data-client-test-today="${c.id}">Đã gửi test hôm nay</button><small>${replied?'Khách đã phản hồi sau khi gửi test.':days===null?'Chưa ghi ngày gửi — chưa tính hạn lưu trữ.':`Đã chờ ${days} ngày · còn ${Math.max(0,14-days)} ngày đến hạn lưu trữ.`}</small><small>Không phản hồi trong 14 ngày từ ngày gửi: tự chuyển vào Lưu trữ.</small></section>`;};
 const experiences=[['','Chưa đánh giá'],['good','Hợp tác ổn'],['caution','Cần cân nhắc'],['avoid','Nên tránh hợp tác']];
 const stage=c=>stages.find(([k,g])=>k===c.clientStage&&g===group(c))?.[0]||({talk:'discussing',active:'working',archive:c.clientHadContract==='yes'?'closed-contract':c.clientHadContract==='no'?'closed-no-contract':'closed-unknown'}[group(c)]);
 const stageOptions=c=>stages.filter(([,g])=>g===group(c)).map(([k,g,label])=>`<option value="${k}" ${stage(c)===k?'selected':''}>${label}</option>`).join('');
 let query='',onlyDue=false;const columnFilters={talk:'',active:'',archive:''};
 const group=c=>(groups.some(([key])=>key===c.clientGroup)?c.clientGroup:null)||({'Đang làm việc':'active','Đang làm':'active','Hợp đồng đang mở':'active','Đã hoàn thành':'archive','Lưu trữ':'archive'}[c.status]||'talk');
 const date=value=>{
  if(!value)return 'Chưa ghi nhận';
  const stamp=Date.parse(value+'T00:00:00+07:00');
  return Number.isFinite(stamp)?vietnamDate.format(stamp):'Invalid Date';
 };
 const day=()=>vietnamDay(Date.now());
 const elapsed=value=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return null;const n=Math.floor((Date.parse(day()+'T00:00:00+07:00')-Date.parse(value+'T00:00:00+07:00'))/86400000);return Number.isFinite(n)&&n>=0?n:null;};
 const due=c=>c.followup&&c.followup<=day()&&group(c)!=='archive'&&c.completedFollowup!==c.followup;
 const list=()=>records.filter(r=>r.kind==='client').sort((a,b)=>Number(!!b.upworkMailUnread)-Number(!!a.upworkMailUnread)||String(b.lastReplyDate||'').localeCompare(String(a.lastReplyDate||'')));
 const source=c=>c.lastReplySource==='gmail-demo'?'Email mẫu':c.lastReplySource==='gmail'?'Email Upwork':c.lastReplySource==='upwork-email'?'Thư Upwork đã nhập':'Bạn ghi nhận';
 const actionHint=c=>c.mailActionStatus?.state==='processing'?'<small>AI đang đọc tin nhắn để cập nhật việc tiếp theo…</small>':c.mailActionStatus?.state==='waiting_key'?'<small>Cần khóa AI để tự rút việc từ tin nhắn.</small>':c.mailActionStatus?.state==='error'?`<small>${esc(c.mailActionStatus.error)}</small><button data-mail-action-retry="${c.id}">Thử lại AI</button>`:c.nextActionSource==='mail-ai'?'<small>✦ Tự cập nhật từ tin nhắn · đã lưu</small>':'';
 const replyLine=c=>{const days=elapsed(c.lastReplyDate);return days===null?'Chưa ghi nhận lần phản hồi':days===0?'Khách phản hồi hôm nay':`Chưa phản hồi ${days} ngày`;};
 async function move(c,target){const current=group(c);if(current===target)return;const closed=target==='archive',hasContract=current==='active'||stage(c)==='closed-contract',nextStage=closed?(hasContract?'closed-contract':'closed-no-contract'):target==='active'?(current==='archive'&&['working','waiting','paused'].includes(c.clientPreviousStage)?c.clientPreviousStage:'working'):'discussing';const patch={id:c.id,kind:'client',name:c.name,clientGroup:target,clientStage:nextStage,status:{talk:'Đang trao đổi',active:'Đang làm việc',archive:'Đã hoàn thành'}[target]};if(closed)Object.assign(patch,{clientPreviousGroup:current,clientPreviousStage:stage(c),clientHadContract:hasContract?'yes':'no',clientArchivedDate:day(),clientArchiveReason:''});else Object.assign(patch,{clientArchivedDate:'',clientArchiveReason:'',...(current==='archive'?{clientInquiryDate:'',clientTestSentDate:''}:{})});columnFilters[target]='';await post('/api/records',patch);await refresh();notice(target==='active'?'Đã chuyển khách sang Hợp đồng đang mở.':target==='talk'?'Đã đưa khách về Đang trao đổi.':'Đã đóng và chuyển khách vào Lưu trữ.');}
 function reopenTarget(c){return c.clientPreviousGroup==='active'||stage(c)==='closed-contract'?'active':'talk';}
 let draggingClient=null;
 function expandedMarkup(c,key,n){return `<div class="client-expanded-body"><div class="client-expanded-caption">${esc(c.company||c.email||'Khách hàng Upwork')}<span>Thông tin & thao tác</span></div><div class="client-classification"><label class="sr-only" for="clientStage-${c.id}">Trạng thái ${esc(c.name)}</label><select id="clientStage-${c.id}" data-client-stage="${c.id}">${stageOptions(c)}</select>${c.clientExperience?`<span class="client-experience ${esc(c.clientExperience)}">${esc(experiences.find(([k])=>k===c.clientExperience)?.[1]||'Chưa đánh giá')}</span>`:''}</div>${pauseMarkup(c)}${testMarkup(c)}${key==='archive'&&stage(c)==='closed-no-contract'?`<label class="client-loss-label">Lý do không chốt · tùy chọn<select data-client-loss="${c.id}">${AnalyticsInsights.reasons.map(([k,v])=>`<option value="${k}" ${(c.clientLostReason||'unknown')===k?'selected':''}>${v}</option>`).join('')}</select></label>`:''}${key==='talk'&&stage(c)==='new'?`<div class="client-inquiry"><small>${c.clientInquiryDate?'Đã hỏi ' +date(c.clientInquiryDate):'Chưa ghi ngày gửi tin hỏi'}</small><button data-client-asked="${c.id}">Đã gửi tin hỏi</button></div>`:''}${key==='archive'&&c.clientArchiveReason?`<p class="client-archive-reason">${esc(c.clientArchiveReason)}</p>`:''}${c.situation||c.notes?`<p class="client-situation">${esc(c.situation||c.notes)}</p>`:''}${key!=='archive'?`<div class="client-next"><span>VIỆC TIẾP THEO</span><p>${esc(c.nextAction||'Chưa ghi việc tiếp theo')}</p>${actionHint(c)}${c.nextActionSource!=='mail-ai'&&c.mailNextAction?`<small>✦ AI: ${esc(c.mailNextAction)}</small>`:''}${c.followup?`<small class="${due(c)?'is-due':''}">${c.completedFollowup===c.followup?'Đã xử lý':due(c)?'Đến hạn':'Hẹn'} · ${date(c.followup)}</small>`:''}</div>`:''}<div class="client-response ${n>=7&&key!=='archive'?'quiet':''}"><span>${key==='archive'?'Phản hồi gần nhất':replyLine(c)}</span>${n!==null?`<small>${date(c.lastReplyDate)} · ${source(c)}</small>`:''}</div><div class="client-move-actions">${key==='talk'?`<button class="client-promote" data-client-promote="${c.id}">✓ Có hợp đồng</button>`:key==='archive'?`<button class="client-reopen" data-client-reopen="${c.id}">↶ Mở lại ${reopenTarget(c)==='active'?'hợp đồng':'trao đổi'}</button>`:''}</div><div class="client-card-actions"><button data-client-open="${c.id}">Hồ sơ ↗</button>${key!=='archive'?`<button data-client-close-lead="${c.id}">Đóng</button><button data-client-replied="${c.id}" title="Ghi nhận khách vừa phản hồi hôm nay">✓ Vừa phản hồi</button>`:''}</div></div>`;}
 function bindExpandedControls(scope){
 scope.querySelectorAll('[data-client-test-save],[data-client-test-today]').forEach(button=>button.onclick=async()=>{const id=Number(button.dataset.clientTestSave||button.dataset.clientTestToday),c=list().find(c=>c.id===id),input=button.closest('.client-test-box').querySelector('input'),value=button.dataset.clientTestToday?day():input.value;if(value>day()){notice('Ngày gửi test không được ở tương lai.');return;}button.disabled=true;try{await post('/api/records',{id,kind:'client',name:c.name,clientTestSentDate:value});await refresh();notice('Đã lưu ngày gửi test.');}catch(error){notice(error.message);button.disabled=false;}});
 scope.querySelectorAll('[data-client-pause-expand]').forEach(panel=>panel.addEventListener('toggle',()=>{const id=Number(panel.dataset.clientPauseExpand);if(panel.open)expandedPauses.add(id);else expandedPauses.delete(id);}));
 scope.querySelectorAll('[data-client-pause-reason],[data-client-pause-note]').forEach(input=>input.addEventListener('input',()=>{const card=input.closest('[data-client-card]');pauseDrafts.set(Number(card.dataset.clientCard),{reason:card.querySelector('[data-client-pause-reason]').value,note:card.querySelector('[data-client-pause-note]').value});}));
 scope.querySelectorAll('[data-client-pause-save]').forEach(button=>button.onclick=async()=>{const id=Number(button.dataset.clientPauseSave),c=list().find(c=>c.id===id),card=button.closest('[data-client-card]');button.disabled=true;try{await post('/api/records',{id,kind:'client',name:c.name,clientPauseReason:card.querySelector('[data-client-pause-reason]').value,clientPauseNote:card.querySelector('[data-client-pause-note]').value});pauseDrafts.delete(id);expandedPauses.delete(id);await refresh();document.querySelector(`[data-client-pause-expand="${id}"]>summary`)?.focus({preventScroll:true});notice('Đã lưu lý do tạm dừng.');}catch(error){notice(error.message);button.disabled=false;}});
 scope.querySelectorAll('[data-client-stage]').forEach(select=>select.onchange=async()=>{const c=list().find(c=>c.id===Number(select.dataset.clientStage)),[key,nextGroup]=stages.find(([k])=>k===select.value);select.disabled=true;try{await post('/api/records',{id:c.id,kind:'client',name:c.name,clientStage:key,clientGroup:nextGroup,status:{talk:'Đang trao đổi',active:'Đang làm việc',archive:'Đã hoàn thành'}[nextGroup],...(nextGroup==='archive'?{clientHadContract:key==='closed-contract'?'yes':key==='closed-no-contract'?'no':'unknown'}:{} )});await refresh();notice(nextGroup==='archive'?'Đã đóng và chuyển khách vào Lưu trữ.':'Đã cập nhật trạng thái khách.');}catch(e){select.value=stage(c);select.disabled=false;notice(e.message);}});
 scope.querySelectorAll('[data-client-loss]').forEach(select=>select.onchange=async()=>{select.disabled=true;const c=list().find(c=>c.id===Number(select.dataset.clientLoss));try{await post('/api/records',{id:c.id,kind:'client',name:c.name,clientLostReason:select.value});await refresh();}catch(e){notice(e.message);select.value=c.clientLostReason||'unknown';select.disabled=false;}});
 scope.querySelectorAll('[data-client-asked]').forEach(b=>b.onclick=async()=>{b.disabled=true;const c=list().find(c=>c.id===Number(b.dataset.clientAsked));try{await post('/api/records',{id:c.id,kind:'client',name:c.name,clientInquiryDate:day()});await refresh();notice('Đã ghi ngày hỏi. Sau 14 ngày chưa phản hồi, khách mới sẽ được lưu trữ.');}catch(e){notice(e.message);b.disabled=false;}});
 scope.querySelectorAll('[data-client-close-lead],[data-client-promote],[data-client-reopen]').forEach(b=>b.onclick=async()=>{const id=b.dataset.clientCloseLead||b.dataset.clientPromote||b.dataset.clientReopen,c=list().find(c=>c.id===Number(id));b.disabled=true;try{await move(c,b.dataset.clientCloseLead?'archive':b.dataset.clientPromote?'active':reopenTarget(c));}catch(e){notice(e.message);b.disabled=false;}});
 scope.querySelectorAll('[data-mail-action-retry]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await post('/api/mail/actions/retry',{clientId:Number(b.dataset.mailActionRetry)});notice('Đã xếp lại việc đọc tin nhắn bằng AI.');}catch(error){notice(error.message);}finally{b.disabled=false;}});
 scope.querySelectorAll('[data-client-open]').forEach(b=>b.onclick=()=>detail(list().find(c=>c.id===Number(b.dataset.clientOpen))));
 scope.querySelectorAll('[data-client-replied]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const c=list().find(c=>c.id===Number(b.dataset.clientReplied));await saveReply(c,day(),'manual');notice('Đã ghi nhận khách phản hồi hôm nay.');}catch(e){notice(e.message);b.disabled=false;}});
 }
 function render(){const focused=document.activeElement?.id==='clientSearch',selection=focused?[$('#clientSearch').selectionStart,$('#clientSearch').selectionEnd]:null;const all=list(),filtered=all.filter(c=>JSON.stringify(c).toLowerCase().includes(query.toLowerCase())&&(!onlyDue||due(c)));
 $('#content').innerHTML=`<div class="clients-workspace"><section class="client-inbox-strip"><div class="gmail-symbol" aria-hidden="true">M</div><div><strong>Email Upwork · ${window.CLIENT_DEMO?'Email mẫu':'Hộp thư thông báo'}</strong><p>${pendingMail.count?`${pendingMail.count} thư chưa xác định khách — cần mày chọn để tránh ghép nhầm.`:'Email báo tin nhắn giúp cập nhật lần khách phản hồi.'}</p></div><button id="clientGmail">${window.CLIENT_DEMO?'Xem email mẫu':'Mở thư Upwork'}</button></section>${pendingMail.count?`<div class="pending-mail-client-banner" role="status"><span><strong>✉ ${pendingMail.count} thư cần liên kết khách</strong><small>Thư vẫn được lưu. Chưa liên kết thì chưa cập nhật thẻ khách hoặc việc tiếp theo.</small></span><button id="resolvePendingMail">Xử lý ngay ↗</button></div>`:""}<div class="client-board-toolbar"><button id="openMessageTemplates">✉ Kho tin nhắn mẫu</button><label class="client-search"><span class="sr-only">Tìm khách hàng</span><input id="clientSearch" type="search" placeholder="Tìm khách, công việc, ghi chú…" value="${esc(query)}"></label><button id="clientDue" class="${onlyDue?'selected':''}" aria-pressed="${onlyDue}">Cần liên hệ <b>${all.filter(due).length}</b></button><span>${all.length} khách · mỗi khách một thẻ</span></div><div class="client-board">${groups.map(([key,title,help])=>{const cards=filtered.filter(c=>group(c)===key&&(!columnFilters[key]||stage(c)===columnFilters[key]));return `<section class="client-column ${key}" data-client-drop="${key}"><div class="client-column-heading"><div><h2><span class="client-column-dot"></span>${title} <b>${cards.length}</b></h2><p>${help}</p><select data-client-filter="${key}" aria-label="Lọc trạng thái ${title}"><option value="">Tất cả trạng thái</option>${stages.filter(([,g])=>g===key).map(([k,,v])=>`<option value="${k}" ${columnFilters[key]===k?'selected':''}>${v}</option>`).join('')}</select></div></div><div class="client-column-cards">${cards.map(c=>{const n=elapsed(c.lastReplyDate);return `<article class="card client-card signal-${signal(c)[0]}" data-client-card="${c.id}"><details class="client-disclosure" data-client-expand="${c.id}" ${expandedClients.has(c.id)?'open':''}><summary class="client-summary"><div class="client-summary-top"><span class="client-drag-handle" draggable="true" data-client-drag="${c.id}" title="Kéo thẻ sang nhóm khác" aria-label="Kéo thẻ ${esc(c.name)}">⠿</span><span class="client-avatar">${esc(c.name.trim().slice(0,1).toUpperCase())}</span><div class="client-summary-person"><h3>${esc(c.name)}${c.upworkMailUnread?'<span class="mail-new-badge">Tin mới</span>':''}</h3><span class="client-signal ${signal(c)[0]}">${signal(c)[1]}</span></div><span class="client-expand-icon" aria-hidden="true">⌄</span></div><div class="client-summary-meta"><span class="${n>=7&&key!=='archive'?'is-quiet':''}">${esc(key==='archive'?'Đã lưu trữ':replyLine(c))}</span>${key==='talk'&&stage(c)==='testing'?`<span class="client-test-count">${c.clientTestSentDate&&c.lastReplyDate>=c.clientTestSentDate?'Test · đã phản hồi':elapsed(c.clientTestSentDate)!==null?`Test · còn ${Math.max(0,14-elapsed(c.clientTestSentDate))} ngày`:'Test · chưa ghi ngày gửi'}</span>`:''}${due(c)?'<span class="client-due-mark">Đến hạn liên hệ</span>':''}</div>${c.nextAction||c.mailNextAction?`<p class="client-summary-task" title="${esc(c.nextAction||c.mailNextAction)}"><span>Tiếp theo</span>${esc(c.nextAction||c.mailNextAction)}</p>`:''}</summary>${expandedClients.has(c.id)?expandedMarkup(c,key,n):''}</details></article>`;}).join('')||`<div class="client-column-empty">${query||onlyDue?'Không có khách phù hợp':'Chưa có khách trong nhóm này'}</div>`}</div></section>`;}).join('')}</div><p class="client-board-note">Dấu xanh: đang làm / thương lượng · vàng: đang chờ / trao đổi / test · đỏ: tạm dừng / chưa rõ nhu cầu. Trạng thái do bạn chọn. Kéo nút ⠿ để chuyển khách giữa các nhóm. Bạn cũng có thể dùng nút Có hợp đồng, Đóng và Mở lại.</p></div>`;
 const clientsById=new Map(filtered.map(client=>[client.id,client]));
 bindExpandedControls($('#content'));
 document.querySelectorAll('[data-client-expand]').forEach(panel=>panel.addEventListener('toggle',()=>{
  if(!panel.isConnected)return;
  const id=Number(panel.dataset.clientExpand);
  if(!panel.open){expandedClients.delete(id);return;}
  expandedClients.add(id);
  if(panel.querySelector('.client-expanded-body'))return;
  const client=clientsById.get(id);
  panel.insertAdjacentHTML('beforeend',expandedMarkup(client,group(client),elapsed(client.lastReplyDate)));
  bindExpandedControls(panel);
 }));
 document.querySelectorAll('[data-client-drag]').forEach(handle=>handle.addEventListener('click',e=>e.preventDefault()));
 document.querySelectorAll('[data-client-filter]').forEach(select=>select.onchange=()=>{columnFilters[select.dataset.clientFilter]=select.value;render();});
 document.querySelectorAll('[data-client-drag]').forEach(handle=>{handle.ondragstart=e=>{draggingClient=Number(handle.dataset.clientDrag);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(draggingClient));handle.closest('.client-card').classList.add('is-dragging');};handle.ondragend=()=>{draggingClient=null;document.querySelectorAll('.is-dragging,.is-drop-target').forEach(el=>el.classList.remove('is-dragging','is-drop-target'));};});
 document.querySelectorAll('[data-client-drop]').forEach(col=>{col.ondragover=e=>{if(draggingClient===null)return;e.preventDefault();e.dataTransfer.dropEffect='move';col.classList.add('is-drop-target');};col.ondragleave=e=>{if(!col.contains(e.relatedTarget))col.classList.remove('is-drop-target');};col.ondrop=async e=>{e.preventDefault();col.classList.remove('is-drop-target');const c=list().find(c=>c.id===draggingClient);draggingClient=null;if(!c)return;try{await move(c,col.dataset.clientDrop);}catch(error){notice(error.message);render();}};});
 $('#clientSearch').oninput=e=>{const pos=e.target.selectionStart;query=e.target.value;render();$('#clientSearch').focus();$('#clientSearch').setSelectionRange(pos,pos);};
 if(focused){$('#clientSearch').focus({preventScroll:true});$('#clientSearch').setSelectionRange(...selection);}
 $('#openMessageTemplates').onclick=()=>MessageTemplates.open();
 if($('#resolvePendingMail'))$('#resolvePendingMail').onclick=openPendingMail;
 $('#clientDue').onclick=()=>{onlyDue=!onlyDue;render();};$('#clientGmail').onclick=()=>{if(window.CLIENT_DEMO)return gmail();if(typeof UpworkMail!=='undefined')return UpworkMail.open();const d=modal('mailUpdateDialog',`<div class="client-dialog-head"><div><span class="eyebrow">HỘP THƯ UPWORK</span><h2>Cần khởi động lại ứng dụng</h2></div><button data-client-close aria-label="Đóng">✕</button></div><div class="client-detail-content"><p>Phần hộp thư chưa được nạp. Có thể máy chủ cũ vẫn đang chạy sau khi chép bản cập nhật.</p><ol class="gmail-flow"><li>Nhấn <strong>Ctrl + C</strong> trong cửa sổ CMD đang chạy app.</li><li>Mở lại <strong>start-windows.bat</strong> trong thư mục vừa cập nhật.</li><li>Quay lại trang, nhấn <strong>Ctrl + F5</strong>, rồi bấm Mở thư Upwork.</li></ol><p class="hint">Nếu vẫn lỗi, kiểm tra đã chép cả thư mục public và file server.py cùng bản. Giữ nguyên thư mục data.</p></div>`);d.setAttribute('aria-label','Hướng dẫn mở hộp thư sau cập nhật');};
 }
 async function saveReply(c,value,origin){await post('/api/records',{id:c.id,kind:'client',name:c.name,lastReplyDate:value,lastReplySource:origin});await refresh();}
 function edit(c={}){editing={kind:'client',...c};$('#formTitle').textContent=c.id?'Chỉnh sửa hồ sơ khách':'Thêm khách hàng';$('#fields').innerHTML=field('Tên khách hàng','name',c.name)+field('Công ty / thương hiệu','company',c.company)+choice('Nhóm khách hàng','clientGroup',groups.map(([k,v])=>[k,v]),group(c))+choice('Trạng thái trong nhóm','clientStage',stages.filter(([,g])=>g===group(c)).map(([k,g,v])=>[k,v]),c.id?stage(c):'new')+choice('Lý do tạm dừng (khi trạng thái Tạm dừng)','clientPauseReason',pauseReasons,c.clientPauseReason||'')+area('Ghi chú tạm dừng','clientPauseNote',c.clientPauseNote)+choice('Đánh giá hợp tác (tùy chọn)','clientExperience',experiences,c.clientExperience||'')+choice('Lý do không chốt (tùy chọn)','clientLostReason',AnalyticsInsights.reasons,c.clientLostReason||'unknown')+field('Ngày gửi tin hỏi khách mới (tự lưu trữ sau 14 ngày chưa phản hồi)','clientInquiryDate',c.clientInquiryDate,'date')+field('Ngày gửi test (chỉ áp dụng trạng thái Đang test)','clientTestSentDate',c.clientTestSentDate,'date')+field('Email khách (nếu có)','email',c.email,'email')+field('Link hồ sơ Upwork','url',c.url,'url')+area('Tình hình hiện tại / milestone đang mở','situation',c.situation||c.notes)+field('Việc tiếp theo','nextAction',c.nextAction)+field('Ngày cần liên hệ','followup',c.followup,'date')+field('Ngày khách phản hồi gần nhất','lastReplyDate',c.lastReplyDate,'date')+area('Ghi chú riêng','notes',c.notes);const statusInput=document.createElement('input');statusInput.type='hidden';statusInput.name='status';const syncStatus=()=>{statusInput.value={talk:'Đang trao đổi',active:'Đang làm việc',archive:'Đã hoàn thành'}[$('[name=clientGroup]').value];};$('#fields').append(statusInput);const stageSelect=$('[name=clientStage]');$('[name=clientGroup]').onchange=()=>{syncStatus();const g=$('[name=clientGroup]').value;stageSelect.innerHTML=stages.filter(([,key])=>key===g).map(([key,,label])=>`<option value="${key}">${label}</option>`).join('');if(g==='archive')stageSelect.value=group(c)==='active'?'closed-contract':group(c)==='talk'?'closed-no-contract':stage(c);};syncStatus();for(const name of ['nextAction','followup'])$(`[name=${name}]`).addEventListener('input',()=>{let flag=$('[name=completedFollowup]');if(!flag){flag=document.createElement('input');flag.type='hidden';flag.name='completedFollowup';$('#fields').append(flag);}flag.value='';});const input=$('[name=lastReplyDate]');input.max=day();input.onchange=()=>{let sourceInput=$('[name=lastReplySource]');if(!sourceInput){sourceInput=document.createElement('input');sourceInput.type='hidden';sourceInput.name='lastReplySource';$('#fields').append(sourceInput);}sourceInput.value='manual';};$('#editor').showModal();}
 function modal(id,html){let d=$('#'+id);if(!d){d=document.createElement('dialog');d.id=id;d.className='client-dialog';document.body.append(d);}d.innerHTML=html;d.querySelector('[data-client-close]').onclick=()=>d.close();d.showModal();return d;}
 function detail(c){const linked=records.filter(r=>['project','job','sentproposal'].includes(r.kind)&&String(r.clientId||records.find(j=>j.kind==='job'&&String(j.id)===String(r.jobId))?.clientId||'')===String(c.id)),d=modal('clientDetail',`<div class="client-dialog-head"><div><span class="eyebrow">HỒ SƠ KHÁCH HÀNG</span><h2>${esc(c.name)}</h2><p>${groups.find(([k])=>k===group(c))[1]} · ${esc(stages.find(([k])=>k===stage(c))[2])}</p></div><button data-client-close aria-label="Đóng hồ sơ">✕</button></div><div class="client-detail-content"><section><h3>Tình hình hiện tại</h3><p>${esc(c.situation||c.notes||'Chưa có ghi chú')}</p><h3>Việc tiếp theo</h3><p>${esc(c.nextAction||'Chưa ghi nhận')}</p>${c.followup?`<small>Hẹn liên hệ: ${date(c.followup)}</small>`:''}</section><section class="client-detail-reply"><h3>${replyLine(c)}</h3><p>${date(c.lastReplyDate)}${c.lastReplyDate?' · '+source(c):''}</p><button id="detailReplied">✓ Khách vừa phản hồi</button><p class="hint">Bạn có thể chọn ngày khác trong Chỉnh sửa hồ sơ.</p></section><section><h3>Công việc & thư đã liên kết <span>${linked.length}</span></h3>${linked.map(r=>`<p class="client-linked">${esc(r.name)} <small>${esc(r.kind==='sentproposal'?'Thư đã gửi':r.kind==='project'?'Theo dõi dự án':'Công việc')}</small></p>`).join('')||'<p class="hint">Chưa có công việc gắn với khách này.</p>'}</section><section><h3>Đánh giá hợp tác</h3><p>${esc(experiences.find(([k])=>k===(c.clientExperience||''))?.[1]||'Chưa đánh giá')}</p><h3>Ghi chú riêng</h3><p>${esc(c.notes||'Chưa có ghi chú')}</p></section></div><div class="client-dialog-footer"><button id="editClientDetail" class="primary">Chỉnh sửa hồ sơ</button>${safeLink(c.url)?`<a href="${esc(safeLink(c.url))}" target="_blank" rel="noopener noreferrer">Mở Upwork ↗</a>`:''}</div>`);d.setAttribute('aria-label','Hồ sơ '+c.name);$('#editClientDetail').onclick=()=>{d.close();edit(c);};$('#detailReplied').onclick=async()=>{const b=$('#detailReplied');b.disabled=true;try{await saveReply(c,day(),'manual');d.close();detail(list().find(r=>r.id===c.id));}catch(e){notice(e.message);b.disabled=false;}};}
 function gmail(){const demo=window.CLIENT_DEMO,d=modal('clientGmailDialog',`<div class="client-dialog-head"><div><span class="eyebrow">GMAIL & KHÁCH HÀNG</span><h2>${demo?'Liên kết email mẫu':'Kết nối Gmail cá nhân'}</h2></div><button data-client-close aria-label="Đóng Gmail">✕</button></div><div class="client-detail-content"><p class="gmail-design-note">${demo?'Đây là mô phỏng bằng email mẫu, chưa kết nối hay đọc Gmail thật.':'Chưa cấu hình đăng nhập Google cho ứng dụng này. Kết nối Gmail thật cần thiết lập OAuth trước; nút này hiện giới thiệu luồng dự kiến.'}</p><ol class="gmail-flow"><li>Đăng nhập Google và cấp quyền đọc email.</li><li>Nhận diện email Upwork báo tin nhắn khách.</li><li>Liên kết email với khách, cập nhật lần phản hồi.</li></ol>${demo?`<section class="gmail-message"><span class="badge">EMAIL MẪU · CHỜ LIÊN KẾT</span><h3>Daniel sent you a message on Upwork</h3><small>Thông báo tin nhắn · ${date(day())}</small><p>“Thanks for the sample. Let’s discuss the next steps.”</p>${choice('Email này thuộc khách nào?','gmailClient',[['','Chọn khách hàng'],...list().map(c=>[c.id,c.name])],'')}<button id="linkClientMail" class="primary">Liên kết & ghi nhận phản hồi</button><p id="gmailLinkMessage" role="status"></p></section>`:''}<p class="hint">Email job mới và quảng cáo không cập nhật phản hồi. Email đến muộn thì dữ liệu cũng cập nhật muộn. Không tự đánh dấu Ghost.</p></div>`);d.setAttribute('aria-label','Gmail và khách hàng');if(demo)$('#linkClientMail').onclick=async()=>{const c=list().find(c=>String(c.id)===$('[name=gmailClient]').value);if(!c){$('#gmailLinkMessage').textContent='Chọn khách để liên kết email.';return;}const b=$('#linkClientMail');b.disabled=true;try{await saveReply(c,day(),'gmail-demo');$('#gmailLinkMessage').textContent='Đã liên kết email mẫu với '+c.name;notice('Đã ghi nhận phản hồi từ email mẫu.');}catch(e){$('#gmailLinkMessage').textContent=e.message;b.disabled=false;}};}
 return {render,edit,detail,day,elapsed,group};
})();

const Overview=(()=>{
 let year=Clients.day().slice(0,4),month=Number(Clients.day().slice(5,7)),historyOpen=false,tasksOpen=false,moreOpen=false,dataOpen=false,annualOpen=false,resultMode='week',resultDay=Clients.day(),capacity='unknown';
 let capacityWeek=FocusInsights.build([],Clients.day()).start;
 try{const saved=JSON.parse(localStorage.getItem('freelanceDesk.capacity')||'null');if(saved?.week===FocusInsights.build([],Clients.day()).start&&['free','busy'].includes(saved.value))capacity=saved.value;}catch{}
 const dates=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'');
 const done=c=>c.completedFollowup===c.followup;
 const clients=()=>records.filter(r=>r.kind==='client'&&Clients.group(r)!=='archive');
 const tasks=()=>clients().filter(c=>dates(c.followup)&&!done(c)&&c.followup<=Clients.day()).sort((a,b)=>a.followup.localeCompare(b.followup));
 const attention=()=>clients().filter(c=>Clients.group(c)==='active'&&c.clientStage!=='paused'&&Clients.elapsed(c.lastReplyDate)>=7);
 const projects=()=>records.filter(r=>r.kind==='project');
 function chart(rows){const max=Math.max(1,...rows.flatMap(r=>[r.sent,r.won])),ceiling=max<=4?4:Math.ceil(max/4)*4;return `<svg class="overview-chart" viewBox="0 0 720 250" role="group" aria-label="Biểu đồ số job đã gửi thư và hợp đồng chốt theo 12 tháng"><desc>Chọn một tháng để xem số liệu. Cột xanh là job gửi thư, cột vàng là hợp đồng chốt.</desc>${Array.from({length:5},(_,i)=>{const y=202-i*44;return `<line x1="38" y1="${y}" x2="710" y2="${y}" class="overview-grid-line"/><text x="26" y="${y+4}" text-anchor="end" class="overview-axis">${Math.round(ceiling*i/4)}</text>`;}).join('')}${rows.map((r,i)=>{const x=43+i*55,w=17,h1=r.sent/ceiling*176,h2=r.won/ceiling*176;return `<g data-overview-month="${i+1}" tabindex="0" role="button" aria-pressed="${month===i+1}" aria-label="Tháng ${i+1}: gửi ${r.sent} job, chốt ${r.won} hợp đồng"><title>Tháng ${i+1}: ${r.sent} job đã gửi · ${r.won} hợp đồng chốt</title><rect x="${x-2}" y="18" width="49" height="190" rx="6" class="overview-month-highlight ${month===i+1?'selected':''}"/><rect x="${x+4}" y="${202-h1}" width="${w}" height="${h1}" rx="3" class="overview-sent-bar"/><rect x="${x+25}" y="${202-h2}" width="${w}" height="${h2}" rx="3" class="overview-won-bar"/><text x="${x+23}" y="228" text-anchor="middle" class="overview-axis">T${i+1}</text></g>`;}).join('')}</svg>`;}
 function taskRow(c,kind){const days=Clients.elapsed(c.lastReplyDate),late=c.followup<Clients.day();return `<article class="overview-task ${kind==='due'&&late?'task-overdue':''}" data-overview-task="${c.id}" data-task-kind="${kind}"><span class="overview-task-icon ${kind}">${kind==='due'?'✓':'!'}</span><div><div class="overview-task-top"><h3>${esc(kind==='due'?c.nextAction||'Liên hệ khách hàng':'Kiểm tra tiến độ với '+c.name)}</h3><span class="overview-task-tag ${kind}">${kind==='due'?(late?'Quá hạn':'Hôm nay'):`${days} ngày chưa phản hồi`}</span></div><p>${esc(c.name)}</p>${kind==='quiet'&&c.situation?`<small>${esc(c.situation)}</small>`:kind==='due'?`<small>Hẹn ${esc(new Date(c.followup+'T00:00:00+07:00').toLocaleDateString('vi-VN',{timeZone:'Asia/Bangkok'}))}</small>`:''}</div><div class="overview-task-actions"><button data-overview-client="${c.id}" aria-label="Mở hồ sơ ${esc(c.name)}">Mở hồ sơ</button>${kind==='due'?`<button data-overview-done="${c.id}" aria-label="Hoàn thành ${esc(c.nextAction||'Liên hệ '+c.name)}">Hoàn thành</button>`:''}</div></article>`;}
 const mailActionText=c=>{const previous=c.nextActionSource==='mail-ai'?c.nextAction:'';const text=(c.mailActionStatus?.decision==='none'?previous:c.mailNextAction||previous||'').trim();return text==='Chưa có yêu cầu công việc cụ thể; theo dõi tin nhắn mới.'?'':text;};
 const mailTaskKey=c=>c.mailTaskSignature||c.mailActionStatus?.signature||c.mailActionStatus?.updatedAt||mailActionText(c);
 const mailTasks=()=>clients().filter(c=>mailActionText(c)&&(c.mailActionStatus?.state==='completed'||c.mailTaskSignature)&&c.completedMailTaskSignature!==mailTaskKey(c));
 function mailTaskRow(c){return `<article class="today-action-row"><span class="today-action-dot" aria-hidden="true"></span><div><p>${esc(mailActionText(c))}</p><small>${esc(c.name)} · Từ tin nhắn${c.mailActionStatus?.state==='error'?' · AI cần kiểm tra lại':''}${dates(c.followup)&&!done(c)?' · Hẹn '+shortDate(c.followup):' · Chưa gán hạn'}</small></div><button data-overview-ai-source="${c.id}" title="Mở thư của ${esc(c.name)}">Xem thư ↗</button><button data-overview-ai-done="${c.id}">Đã làm</button></article>`;}
 function mailAttention(){const pending=Number(pendingMail.count||0),unread=Number(pendingMail.unreadCount||0),processing=clients().filter(c=>['processing','pending','waiting_key','error'].includes(c.mailActionStatus?.state));return `<div class="today-mail-strip"><span>${pending?`${pending} tin cần liên kết khách`:unread?`${unread} tin chưa đọc`:'Không có tin cần kiểm tra'}${processing.length?` · ${processing.length} khách chờ AI xử lý`:''}</span><button data-overview-mail-filter="${pending?'pending':unread?'new':'all'}">Kiểm tra thư ↗</button></div>`;}
 const shiftDay=(day,n)=>{const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 const eventDay=value=>value?vietnamDay(value):'';
 function periodResults(){const day=resultDay,weekday=new Date(day+'T00:00:00Z').getUTCDay(),start=resultMode==='week'?shiftDay(day,-((weekday+6)%7)):day.slice(0,7)+'-01',end=resultMode==='week'?shiftDay(start,7):new Date(Date.UTC(Number(start.slice(0,4)),Number(start.slice(5,7)),1)).toISOString().slice(0,10),items=projects().map(project=>({sent:eventDay(project.sentAt),won:project.won?eventDay(project.wonAt):'',isWon:project.won})),within=d=>d>=start&&d<end,sent=items.filter(p=>within(p.sent)),won=items.filter(p=>within(p.won)),ratio=sent.length?Math.round(sent.filter(p=>p.isWon).length/sent.length*100)+'%':'—',buckets=[];
 for(let d=start;d<end;d=shiftDay(d,resultMode==='week'?1:7)){const next=shiftDay(d,resultMode==='week'?1:7),to=next>end?end:next;const range=value=>value>=d&&value<to;buckets.push({label:resultMode==='week'?shortDate(d):d.slice(8)+'–'+shiftDay(to,-1).slice(8),sent:sent.filter(p=>range(p.sent)).length,won:won.filter(p=>range(p.won)).length});}
 const max=Math.max(1,...buckets.flatMap(b=>[b.sent,b.won])),step=600/buckets.length,graph=`<svg class="period-results-chart" viewBox="0 0 680 200" role="img" aria-label="Số thư đã gửi và hợp đồng chốt trong kỳ">${buckets.map((b,i)=>{const x=45+i*step,hs=b.sent/max*120,hw=b.won/max*120;return `<g><title>${b.label}: gửi ${b.sent}, chốt ${b.won}</title><rect x="${x}" y="${155-hs}" width="18" height="${hs}" rx="3" fill="#387ac1"/><rect x="${x+23}" y="${155-hw}" width="18" height="${hw}" rx="3" fill="#248557"/><text x="${x+8}" y="${147-hs}" font-size="10" text-anchor="middle" fill="currentColor">${b.sent}</text><text x="${x+32}" y="${147-hw}" font-size="10" text-anchor="middle" fill="currentColor">${b.won}</text><text x="${x+21}" y="180" font-size="10" text-anchor="middle" fill="currentColor">${b.label}</text></g>`;}).join('')}<line x1="35" y1="156" x2="655" y2="156" stroke="#dce5e0"/></svg>`;
 return `<section class="period-results overview-results"><div class="overview-results-head"><div><span class="eyebrow">THEO DÕI HIỆU QUẢ</span><h2>Kết quả công việc</h2><p class="period-range">${resultMode==='week'?'Tuần':'Tháng'} · ${shortDate(start)} – ${shortDate(shiftDay(end,-1))} / ${start.slice(0,4)}</p></div><div class="period-controls"><div class="period-tabs"><button data-results-mode="week" aria-pressed="${resultMode==='week'}">Tuần</button><button data-results-mode="month" aria-pressed="${resultMode==='month'}">Tháng</button></div><label>${resultMode==='week'?'Chọn tuần':'Chọn tháng'}<input id="overviewPeriodPicker" type="${resultMode==='week'?'date':'month'}" value="${resultMode==='week'?start:start.slice(0,7)}"></label></div></div><div class="overview-metrics">${[['Job đã gửi thư',sent.length,'Trong kỳ đang xem'],['Hợp đồng đã chốt',won.length,'Theo ngày chốt trong kỳ'],['Tỷ lệ chốt',ratio,'Trong nhóm job gửi kỳ này']].map(([label,value,help])=>`<div class="overview-metric"><span>${label}</span><strong>${value}</strong><small>${help}</small></div>`).join('')}</div><section class="overview-panel period-chart-panel"><div class="overview-panel-heading"><div><h2>Nhịp gửi thư & chốt hợp đồng</h2><p>${resultMode==='week'?'Theo từng ngày trong tuần':'Theo các nhóm ngày trong tháng'}.</p></div><div class="overview-legend"><span><i class="sent"></i>Đã gửi thư</span><span><i class="won"></i>Chốt hợp đồng</span></div></div>${graph}</section></section>`;}
 function shortDate(day){return day.slice(8)+'/'+day.slice(5,7);}
 function report(y,m){let d=$('#monthlyReportDialog');if(!d){d=document.createElement('dialog');d.id='monthlyReportDialog';d.className='client-dialog monthly-report-dialog';document.body.append(d);}let selectedYear=y,selectedMonth=m;
 function paintReport(){const key=selectedYear+'-'+String(selectedMonth).padStart(2,'0'),all=projects(),sent=all.filter(p=>Projects.period(p.sentAt)===key),won=all.filter(p=>p.won&&Projects.period(p.wonAt)===key),letters=records.filter(r=>r.kind==='sentproposal'&&Projects.period(r.sentAt)===key),people=clients(),quiet=attention();
 const advice=quiet.length?`Kiểm tra ${quiet.length} khách có hợp đồng mở chưa phản hồi từ 7 ngày.`:people.filter(c=>Clients.group(c)==='talk').length<=1?'Nguồn khách đang trao đổi còn ít. Nếu còn thời gian, ưu tiên tìm thêm job phù hợp.':'Theo sát khách đang trao đổi và xác nhận bước tiếp theo.';
 d.innerHTML=`<div class="client-dialog-head"><div><span class="eyebrow">BÁO CÁO CÔNG VIỆC</span><h2>Tháng ${selectedMonth} / ${selectedYear}</h2></div><button id="closeMonthlyReport" aria-label="Đóng báo cáo">✕</button></div><div class="client-detail-content"><div class="report-period"><label>Tháng<select id="reportMonth">${Array.from({length:12},(_,i)=>`<option value="${i+1}" ${selectedMonth===i+1?'selected':''}>Tháng ${i+1}</option>`).join('')}</select></label><label>Năm<input id="reportYear" type="number" min="2000" max="2100" value="${selectedYear}"></label></div><section><h3>Kết quả trong tháng</h3><div class="report-numbers"><div><strong>${sent.length}</strong><span>Job gửi thư</span></div><div><strong>${won.length}</strong><span>Hợp đồng chốt</span></div><div><strong>${letters.length}</strong><span>Thư lưu trong kho</span></div></div></section><section><h3>Khách hàng · trạng thái hiện tại</h3><p>${people.filter(c=>Clients.group(c)==='talk').length} đang trao đổi · ${people.filter(c=>Clients.group(c)==='active').length} có hợp đồng mở.</p><p class="hint">Chưa lưu lịch sử chuyển nhóm để thống kê khách theo từng tháng.</p></section><section><h3>Ưu tiên tiếp theo · tình hình hiện tại</h3><p>${esc(advice)}</p><p class="hint">Gợi ý theo quy tắc từ dữ liệu, chưa phải đánh giá AI. Chưa đủ dữ liệu để đánh giá chất lượng thư hoặc tỷ lệ phản hồi.</p></section><div class="report-integration"><strong>AI & gửi Gmail · Chưa tích hợp</strong><p>Đây là bản xem báo cáo trong web. Nhận xét AI và gửi email cuối tháng sẽ cần kết nối ở bước tiếp theo.</p></div></div><div class="client-dialog-footer"><button id="downloadMonthlyReport">Tải Excel (.xlsx)</button><button disabled>Gửi Gmail · Chưa kết nối</button></div>`;
 $('#closeMonthlyReport').onclick=()=>d.close();$('#reportMonth').onchange=e=>{selectedMonth=Number(e.target.value);paintReport();};$('#reportYear').onchange=e=>{const value=Number(e.target.value);if(Number.isInteger(value)&&value>=2000&&value<=2100){selectedYear=String(value);paintReport();}};
 $('#downloadMonthlyReport').onclick=()=>{const u=URL.createObjectURL(new Blob([ExcelReport.workbook(ExcelReport.monthSheets(records,selectedYear,selectedMonth,Clients.day(),advice))],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})),a=document.createElement('a');a.href=u;a.download='bao-cao-'+key+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
 }paintReport();d.setAttribute('aria-label','Báo cáo công việc theo tháng');d.showModal();}
 function render(){if($('.overview-year-report'))annualOpen=$('.overview-year-report').open;if($('.overview-more-priorities'))moreOpen=$('.overview-more-priorities').open;if($('.overview-data-details'))dataOpen=$('.overview-data-details').open;if($('#overviewHistory'))historyOpen=$('#overviewHistory').open;if($('#overviewTasks'))tasksOpen=$('#overviewTasks').open;const currentWeek=FocusInsights.build([],Clients.day()).start;if(capacityWeek!==currentWeek){capacity='unknown';capacityWeek=currentWeek;}const all=projects();
 const months=all.map(project=>({
  sent:Projects.period(project.sentAt),won:Projects.period(project.wonAt),isWon:project.won
 }));
 const sent=months.filter(p=>p.sent.startsWith(year)),won=months.filter(p=>p.isWon&&p.won.startsWith(year)),cohortWon=sent.filter(p=>p.isWon).length;
 const due=tasks(),quiet=attention(),mail=mailTasks();
 const dueIds=new Set(due.map(c=>c.id)),mailById=new Map(mail.map(c=>[c.id,mailActionText(c)]));
 const dueRows=due.filter(c=>mailById.get(c.id)!==(c.nextAction||'').trim());
 const quietRows=quiet.filter(c=>!dueIds.has(c.id)&&!mailById.has(c.id));
 const rows=Array.from({length:12},(_,i)=>{const key=year+'-'+String(i+1).padStart(2,'0');return {sent:sent.filter(p=>p.sent===key).length,won:won.filter(p=>p.won===key).length};}),selected=rows[month-1],years=[...new Set([Clients.day().slice(0,4),year,...months.flatMap(p=>[p.sent.slice(0,4),p.won.slice(0,4)]).filter(Boolean)])].sort().reverse();
 const focus=FocusInsights.build(records,Clients.day(),capacity),primary=focus.priorities[0];
 $('#content').innerHTML=`<div class="overview-workspace dashboard-workspace"><div class="dashboard-toolbar"><div><label>Năm thống kê<select id="overviewYear" aria-label="Năm thống kê">${years.map(y=>`<option ${year===y?'selected':''}>${y}</option>`).join('')}</select></label><button id="openMonthlyReport">▤ Báo cáo tháng</button></div></div><div class="overview-insight"><div><span>NHẬN XÉT TỪ DỮ LIỆU</span><p>${esc(Analytics.summary())}</p></div><button id="overviewAnalytics">Xem phân tích ↗</button></div><div class="overview-metrics">${[['Job đã gửi thư',sent.length,'Trong năm '+year],['Hợp đồng đã chốt',won.length,'Theo ngày chốt trong năm'],['Tỷ lệ chốt',sent.length?Math.round(cohortWon/sent.length*100)+'%':'—','Trong nhóm job gửi năm này'],['Việc cần làm',due.length,'Đến hạn hôm nay hoặc quá hạn']].map(([label,value,help],i)=>`<div class="overview-metric ${i===3&&due.length?'needs-action':''}"><span>${label}</span><strong>${value}</strong><small>${help}</small></div>`).join('')}</div><div class="dashboard-main-grid"><section class="overview-panel overview-performance"><div class="overview-panel-heading"><div><h2>Kết quả trong năm</h2><p>Job gửi thư và hợp đồng chốt theo từng tháng.</p></div><div class="overview-legend"><span><i class="sent"></i>Đã gửi thư</span><span><i class="won"></i>Chốt hợp đồng</span></div></div><div class="overview-performance-body"><div class="overview-plot">${chart(rows)}<p class="overview-chart-note">Bấm vào cột để xem tháng · Hai cột có thể thuộc các job khác nhau.</p></div><div class="overview-month-summary" aria-live="polite"><span>THÁNG ĐANG XEM</span><h3>Tháng ${month} / ${year}</h3><dl><div><dt>Job đã gửi thư</dt><dd>${selected.sent}</dd></div><div><dt>Hợp đồng chốt</dt><dd>${selected.won}</dd></div></dl><p>${selected.sent||selected.won?'Hợp đồng được tính vào tháng chốt, dù thư gửi từ tháng trước.':'Chưa có dữ liệu ghi nhận trong tháng này.'}</p><button id="overviewProjects">Mở quản lý dự án ↗</button></div></div></section><section class="dashboard-focus" data-focus-kind="${primary.kind}" aria-labelledby="weeklyFocusTitle"><div class="dashboard-section-head"><span class="focus-eyebrow">TRỌNG TÂM TUẦN NÀY</span><span>${shortDate(focus.start)} – ${shortDate(focus.end)}</span></div><div class="focus-primary"><span class="dashboard-priority-label">01 · Ưu tiên trước</span><h2 id="weeklyFocusTitle">${esc(primary.title)}</h2><p>${esc(primary.reason)}</p><button class="primary" data-focus-action="0">${primary.action} ↗</button></div><div class="focus-secondary">${focus.priorities.slice(1).map((p,i)=>`<article><span class="focus-number">0${i+2}</span><div><h4>${esc(p.title)}</h4><p>${esc(p.reason)}</p><button data-focus-action="${i+1}">${p.action} ↗</button></div></article>`).join('')}</div><label class="dashboard-capacity">Khả năng nhận thêm việc<select id="focusCapacity" aria-label="Khả năng nhận thêm việc"><option value="unknown" ${capacity==='unknown'?'selected':''}>Chưa xác nhận</option><option value="free" ${capacity==='free'?'selected':''}>Có thể nhận thêm việc</option><option value="busy" ${capacity==='busy'?'selected':''}>Đang bận · hạn chế nhận thêm</option></select></label><div class="dashboard-week"><span>Tuần trước · ${shortDate(focus.previousStart)} – ${shortDate(focus.previousEnd)}</span><div><b>${focus.sent}</b> thư đã gửi <i>·</i> <b>${focus.won}</b> hợp đồng</div><small>${focus.talk} khách đang trao đổi hiện tại · Gợi ý theo dữ liệu đã ghi nhận</small></div></section></div><section id="overviewTasks" class="overview-panel dashboard-queue"><div class="overview-panel-heading"><div><h2>Công việc hôm nay <b>${mail.length+dueRows.length+quietRows.length}</b></h2><p>Việc AI rút từ thư và lịch đến hạn. Bạn chọn việc để làm hôm nay.</p></div><span class="overview-heading-label">HÔM NAY</span></div>${mailAttention()}<div class="overview-task-list">${mail.map(mailTaskRow).join('')}${dueRows.map(c=>taskRow(c,'due')).join('')}${quietRows.map(c=>taskRow(c,'quiet')).join('')}${!due.length&&!quiet.length&&!mail.length?'<div class="overview-empty">Chưa có việc cần làm. Việc AI rút được từ thư khách sẽ hiện ở đây.</div>':''}</div></section></div>`;
 // Separate today's decisions from historical reporting.
 const workspace=$('.dashboard-workspace'),toolbar=workspace.querySelector('.dashboard-toolbar'),focusCard=workspace.querySelector('.dashboard-focus'),queue=workspace.querySelector('.dashboard-queue'),performance=workspace.querySelector('.overview-performance'),metrics=workspace.querySelector('.overview-metrics'),insight=workspace.querySelector('.overview-insight');
 const todayGrid=document.createElement('div');todayGrid.className='overview-today-grid';
 const actionColumn=document.createElement('div');actionColumn.className='overview-action-column';
 const contextColumn=document.createElement('div');contextColumn.className='overview-context-column';contextColumn.setAttribute('role','complementary');contextColumn.setAttribute('aria-label','Bối cảnh làm việc');
 const usSlot=document.createElement('div');usSlot.id='overviewUSSlot';
 const week=focusCard.querySelector('.dashboard-week');week.classList.add('overview-week-card');week.insertAdjacentHTML('afterbegin','<h3>Nhìn lại tuần trước</h3>');
 const capacityControl=focusCard.querySelector('.dashboard-capacity');
 contextColumn.append(usSlot,week,capacityControl);
 const secondary=focusCard.querySelector('.focus-secondary');if(secondary.children.length){const extra=document.createElement('details');extra.className='overview-more-priorities';extra.open=moreOpen;extra.innerHTML='<summary>Ưu tiên tiếp theo <span>'+secondary.children.length+'</span></summary>';extra.append(secondary);focusCard.append(extra);}else secondary.remove();
 queue.classList.add('today-actions-compact');actionColumn.append(focusCard,queue);todayGrid.append(actionColumn,contextColumn);
 const results=document.createElement('section');results.className='overview-results';results.setAttribute('aria-label','Kết quả công việc');
 const resultHead=document.createElement('div');resultHead.className='overview-results-head';resultHead.innerHTML='<div><span class="eyebrow">THEO DÕI HIỆU QUẢ</span><h2>Kết quả công việc</h2></div>';resultHead.append(toolbar.querySelector('div'));
 metrics.children[3].remove();performance.querySelector('h2').textContent='Nhịp gửi thư & chốt hợp đồng';
 const insights=document.createElement('details');insights.className='overview-data-details';insights.open=dataOpen;insights.innerHTML='<summary>Nhận xét từ dữ liệu <span>Xem thêm</span></summary>';insights.append(insight);
 results.append(resultHead,metrics,performance,insights);
 const currentResults=document.createElement('div');currentResults.innerHTML=periodResults();const annual=document.createElement('details');annual.className='overview-year-report';annual.open=annualOpen;annual.innerHTML='<summary><span>Thống kê theo năm<small>Biểu đồ 12 tháng và báo cáo năm</small></span><span>⌄</span></summary>';annual.append(results);resultHead.querySelector('h2').textContent='Kết quả cả năm';workspace.replaceChildren(todayGrid,currentResults.firstElementChild,annual);
 if(typeof USContext!=='undefined')USContext.sync();if(typeof DailyTasks!=='undefined')DailyTasks.mount();
 document.querySelectorAll('[data-overview-mail-filter]').forEach(b=>b.onclick=()=>UpworkMail.open(b.dataset.overviewMailFilter));
 document.querySelectorAll('[data-overview-ai-source]').forEach(b=>b.onclick=()=>{const c=records.find(c=>c.id===Number(b.dataset.overviewAiSource));UpworkMail.open('all',c.mailActionMessageId||pendingMail.previews?.find(m=>m.clientId===c.id)?.id);});
 document.querySelectorAll('[data-overview-ai-done]').forEach(b=>b.onclick=async()=>{const c=records.find(c=>c.id===Number(b.dataset.overviewAiDone));b.disabled=true;try{await post('/api/records',{id:c.id,kind:'client',name:c.name,completedMailTaskSignature:mailTaskKey(c),...(dates(c.followup)&&!done(c)&&c.followup<=Clients.day()&&mailActionText(c)===(c.nextAction||'').trim()?{completedFollowup:c.followup}:{})});await refresh();notice('Đã ghi nhận hoàn thành.');}catch(e){notice(e.message);b.disabled=false;}});
 document.querySelectorAll('[data-results-mode]').forEach(b=>b.onclick=()=>{resultMode=b.dataset.resultsMode;render();});
 $('#overviewPeriodPicker').onchange=e=>{if(!e.target.value)return;resultDay=resultMode==='month'?e.target.value+'-01':e.target.value;render();};
 $('#focusCapacity').onchange=e=>{capacity=e.target.value;try{localStorage.setItem('freelanceDesk.capacity',JSON.stringify({week:focus.start,value:capacity}));}catch{}render();};

 $('#overviewAnalytics').onclick=()=>changeView('analytics');
 $('#openMonthlyReport').onclick=()=>report(year,month);
 document.querySelectorAll('[data-focus-action]').forEach(b=>b.onclick=()=>{const p=focus.priorities[Number(b.dataset.focusAction)];if(p.kind==='client')Clients.detail(records.find(c=>c.id===p.id));else if(p.kind==='client-list')changeView('client');else if(p.kind==='capacity')$('#focusCapacity').focus();else changeView('job');});
 $('#overviewYear').onchange=e=>{year=e.target.value;render();};$('#overviewProjects').onclick=()=>{Projects.selectMonth(year+'-'+String(month).padStart(2,'0'));changeView('project');};
 document.querySelectorAll('[data-overview-month]').forEach(b=>{const select=()=>{month=Number(b.dataset.overviewMonth);historyOpen=true;render();document.querySelector(`[data-overview-month="${month}"]`).focus({preventScroll:true});};b.onclick=select;b.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select();}};});
 document.querySelectorAll('[data-overview-client]').forEach(b=>b.onclick=()=>Clients.detail(records.find(r=>r.id===Number(b.dataset.overviewClient))));
 document.querySelectorAll('[data-overview-done]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const c=records.find(r=>r.id===Number(b.dataset.overviewDone));await post('/api/records',{id:c.id,kind:'client',name:c.name,completedFollowup:c.followup});await refresh();notice('Đã hoàn thành việc liên hệ. Đặt ngày mới trong hồ sơ cho lần tiếp theo.');}catch(e){notice(e.message);b.disabled=false;}});
 }
 return {render,tasks,attention,mailTasks};
})();


const Sidebar=(()=>{
 const rail=$('#appSidebar'),mobile=$('#mobileMenu'),backdrop=$('#sidebarBackdrop');
 const narrow=()=>matchMedia('(max-width:600px)').matches;
 let held=false,hovered=false,keyboardNav=false;
 function paint(){const open=held||hovered||(!narrow()&&keyboardNav&&rail.contains(document.activeElement));rail.classList.toggle('is-expanded',open);rail.inert=narrow()&&!open;document.body.classList.toggle('mobile-nav-open',narrow()&&open);mobile.setAttribute('aria-expanded',String(open));backdrop.hidden=!(narrow()&&open);}
 rail.addEventListener('pointerenter',e=>{if(!narrow()&&e.pointerType!=='touch'){hovered=true;paint();}});
 rail.addEventListener('pointerleave',()=>{hovered=false;paint();});
 document.addEventListener('keydown',e=>{if(e.key==='Tab'){keyboardNav=true;setTimeout(paint,0);}});
 rail.addEventListener('pointerdown',()=>{keyboardNav=false;paint();});
 rail.addEventListener('focusin',paint);rail.addEventListener('focusout',()=>setTimeout(paint,0));
 mobile.onclick=()=>{held=!held;paint();};
 function close(){held=false;hovered=false;if(rail.contains(document.activeElement))document.activeElement.blur();paint();}
 backdrop.onclick=close;document.addEventListener('keydown',e=>{if(e.key==='Escape'&&rail.classList.contains('is-expanded')){close();mobile.focus({preventScroll:true});}});
 matchMedia('(max-width:600px)').addEventListener('change',()=>{held=false;hovered=false;paint();});
 function sync(){rail.querySelector('.nav-studio-group').classList.toggle('is-current',['proposal','archive'].includes(view));rail.querySelectorAll('[data-view]').forEach(b=>{if(b.dataset.view===view||(b.dataset.view==='job'&&view==='project')||(b.dataset.view==='overview'&&view==='analytics') || (b.dataset.view==='proposal'&&view==='archive'))b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});}
 paint();return {sync,afterNavigate:()=>{if(narrow())close();else paint();}};
})();

// Scroll only in response to opening a customer card, never on refresh.

document.addEventListener('click',event=>{
 const summary=event.target.closest('.client-summary');if(!summary)return;
 if(event.target.closest('button,a,input,select,[draggable=true]'))return;
 const panel=summary.parentElement;if(panel.open)return;
 const scrollCard=()=>requestAnimationFrame(()=>{
  if(!panel.open||!panel.isConnected)return;
  const body=panel.querySelector('.client-expanded-body');
  if(!body)return;
  const rect=body.getBoundingClientRect();
  if(rect.bottom>innerHeight-24||rect.top<24){
   const top=window.scrollY+panel.getBoundingClientRect().top-24;
   window.scrollTo({top:Math.max(0,top),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
 });
 if(panel.querySelector('.client-expanded-body'))scrollCard();
 else panel.addEventListener('toggle',scrollCard,{once:true});
});

