const Editors = (() => {
  const LS_SHEET = 'freelanceDesk.editorSheet.v1';
  const LS_CAL = 'freelanceDesk.editorCalVis.v1';
  const FMT_CLASS = { '16:9': 'yt', 'THUMB': 'th', 'POD': 'pod', '9:16': 'sh', 'OTHER': 'yt' };
  const STATUS_META = {
    queued: { label: 'Sẽ làm', cls: 'blue' },
    doing: { label: 'Đang làm', cls: 'ok' },
    review: { label: 'Chờ duyệt', cls: 'wait' },
    fix: { label: 'Cần sửa', cls: 'late' },
    done: { label: 'Đã xong', cls: 'done' },
  };
  const WEEK_DAYS = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ Nhật'];

  let subView = 'overview'; // 'overview' | 'calendar' | 'detail'
  let activeEditorId = null;
  let kpiFilter = 'all'; // 'all' | 'late' | 'review' | 'ontrack'
  let weekOffset = 0;
  let dlg = null;

  const pad = n => String(n).padStart(2, '0');
  const todayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const addDays = (iso, delta) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  };
  const mondayOf = (iso) => {
    const d = new Date(`${iso}T00:00:00Z`);
    const day = d.getUTCDay(); // 0=Sun..6=Sat
    return addDays(iso, day === 0 ? -6 : 1 - day);
  };
  const activeWeekStart = () => addDays(mondayOf(todayIso()), weekOffset * 7);
  const weekRange = () => {
    const start = activeWeekStart();
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  };
  const fmtVN = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.split('-').reverse().join('/') : '');
  const fmtShort = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
  const fmtMoney = (n) => {
    const num = Math.max(0, Math.round(Number(n) || 0));
    return num ? num.toLocaleString('vi-VN') + 'đ' : '0đ';
  };
  const fmtK = (n) => {
    const num = Math.max(0, Math.round(Number(n) || 0));
    if (num >= 1000000) return `${(num / 1000000).toFixed(num % 1000000 === 0 ? 0 : 2).replace(/\.?0+$/, '')}tr`;
    if (num >= 1000) return `${Math.round(num / 1000)}k`;
    return `${num}đ`;
  };

  function getSheetCfg() {
    try { return JSON.parse(localStorage.getItem(LS_SHEET) || '{}') || {}; } catch { return {}; }
  }
  function saveSheetCfg(cfg) {
    try { localStorage.setItem(LS_SHEET, JSON.stringify(cfg)); } catch {}
  }
  function getCalVis() {
    try { return JSON.parse(localStorage.getItem(LS_CAL) || '{}') || {}; } catch { return {}; }
  }
  function setCalVis(map) {
    try { localStorage.setItem(LS_CAL, JSON.stringify(map)); } catch {}
  }

  const getEditors = () => records.filter(r => r.kind === 'editor');
  const getTasks = () => records.filter(r => r.kind === 'editorTask');
  const taskDay = (t) => String(t.dueAt || '').slice(0, 10);
  const taskTime = (t) => {
    const m = String(t.dueAt || '').match(/T(\d{2}:\d{2})/);
    return m ? m[1] : '18:00';
  };

  function isLateOrUrgent(t) {
    if (t.status === 'done') return false;
    if (t.status === 'fix') return true;
    const d = taskDay(t);
    const td = todayIso();
    if (d && d < td) return true;
    if (d === td) {
      const now = new Date();
      const cur = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      if (taskTime(t) <= cur || t.status !== 'review') return true;
    }
    return false;
  }

  function taskBadge(t) {
    if (t.status === 'done') return { text: 'Đã duyệt', cls: 'done' };
    if (t.status === 'review') return { text: 'Chờ bạn duyệt', cls: 'wait' };
    if (t.status === 'fix') return { text: `Cần sửa (v${(t.revisions || 0) + 1})`, cls: 'late' };
    if (isLateOrUrgent(t)) return { text: 'Nguy cơ trễ', cls: 'late' };
    if (t.status === 'queued') return { label: 'Sẽ làm', text: 'Sẽ làm', cls: 'blue' };
    return { text: 'Đúng hạn', cls: 'ok' };
  }

  function editorStats(ed) {
    const all = getTasks().filter(t => t.editorId === ed.id);
    const active = all.filter(t => t.status !== 'done' && t.status !== 'queued');
    const queued = all.filter(t => t.status === 'queued');
    const done = all.filter(t => t.status === 'done');
    const unpaid = all.filter(t => !t.paid);
    const paid = all.filter(t => t.paid);
    const oweAmt = unpaid.reduce((s, t) => s + (Number(t.fee) || 0), 0);
    const paidAmt = paid.reduce((s, t) => s + (Number(t.fee) || 0), 0);
    const revAvg = done.length
      ? (done.reduce((s, t) => s + (Number(t.revisions) || 0), 0) / done.length).toFixed(1)
      : '0.0';
    const onTimeCount = done.filter(t => t.onTime !== false).length;
    const onTimePct = done.length ? Math.round((onTimeCount / done.length) * 100) : 100;
    const weekDays = weekRange();
    const busyInWeek = (ed.busyDates || []).filter(d => weekDays.includes(d));
    const cap = Math.max(1, Number(ed.weeklyCapacity) || 3);
    const freeSlots = Math.max(0, cap - active.length);
    return { all, active, queued, done, unpaid, paid, oweAmt, paidAmt, revAvg, onTimePct, busyInWeek, cap, freeSlots };
  }

  function iconSvg(name) {
    const icons = {
      play: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><polygon points="5 3 19 12 5 21 5 3"/></svg>',
      alert: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
      eye: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
      check: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
      bolt: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
      clock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
      cal: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    };
    return icons[name] || '';
  }

  function updateSidebarBadge() {
    const badge = $('#sidebarEditorBadge');
    if (!badge) return;
    const urgentCount = getTasks().filter(t => isLateOrUrgent(t) || t.status === 'review').length;
    badge.hidden = !urgentCount;
    badge.textContent = urgentCount > 99 ? '99+' : String(urgentCount);
  }

  /* 1-line "Giao việc lười" parser */
  function parseQuickLine(rawText) {
    let txt = String(rawText || '').trim();
    if (!txt) return null;
    const editors = getEditors();
    const td = todayIso();
    let editor = null;
    const lower = txt.toLowerCase();
    for (const ed of editors) {
      const first = ed.name.trim().split(/\s+/)[0].toLowerCase();
      if (lower.includes(ed.name.toLowerCase()) || (first && new RegExp(`(^|\\s)${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$|[·,:])`, 'i').test(txt))) {
        editor = ed;
        break;
      }
    }
    let fileUrl = '';
    const urlM = txt.match(/https?:\/\/\S+/i);
    if (urlM) {
      fileUrl = urlM[0].replace(/[),.;]+$/, '');
      txt = txt.replace(urlM[0], '').trim();
    }
    let fee = 0;
    const feeM = txt.match(/(\d+(?:[.,]\d+)?)\s*(k|tr|triệu|trieu|đ|d)\b/i);
    if (feeM) {
      const num = parseFloat(feeM[1].replace(',', '.'));
      const unit = feeM[2].toLowerCase();
      fee = unit.startsWith('tr') ? Math.round(num * 1000000) : unit === 'k' ? Math.round(num * 1000) : Math.round(num);
      txt = txt.replace(feeM[0], '').trim();
    }
    let hour = '18:00';
    const timeM = txt.match(/\b(\d{1,2})\s*(?::|h|g)\s*(\d{2})?\b/i);
    if (timeM && Number(timeM[1]) <= 23) {
      hour = `${pad(Number(timeM[1]))}:${pad(Number(timeM[2] || 0))}`;
      txt = txt.replace(timeM[0], '').trim();
    }
    let day = addDays(td, 1);
    const fullDMY = txt.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/);
    const wkM = txt.match(/\b(t[2-7]|thứ\s*[2-7]|cn|chủ nhật|chu nhat)\b/i);
    if (fullDMY) {
      const yr = fullDMY[3] || todayIso().slice(0, 4);
      day = `${yr}-${pad(Number(fullDMY[2]))}-${pad(Number(fullDMY[1]))}`;
      txt = txt.replace(fullDMY[0], '').trim();
    } else if (/\b(hôm nay|hom nay|nay)\b/i.test(txt)) {
      day = td;
      txt = txt.replace(/\b(hôm nay|hom nay|nay)\b/i, '').trim();
    } else if (/\b(ngày mai|ngay mai|mai)\b/i.test(txt)) {
      day = addDays(td, 1);
      txt = txt.replace(/\b(ngày mai|ngay mai|mai)\b/i, '').trim();
    } else if (wkM) {
      const tok = wkM[1].toLowerCase();
      const targetDow = /cn|chủ|chu/.test(tok) ? 6 : Number(tok.replace(/\D/g, '')) - 2;
      const mon = activeWeekStart();
      day = addDays(mon, Math.max(0, Math.min(6, targetDow)));
      txt = txt.replace(wkM[0], '').trim();
    }
    let format = '16:9';
    if (/thumb/i.test(txt)) format = 'THUMB';
    else if (/podcast|pod/i.test(txt)) format = 'POD';
    else if (/short|reel|tiktok|9:16/i.test(txt)) format = '9:16';

    if (editor) {
      const first = editor.name.trim().split(/\s+/)[0];
      txt = txt.replace(new RegExp(`^\\s*${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b\\s*[·,:–-]*`, 'i'), '').trim();
    }
    const cleanTitle = txt.replace(/^[·,:–\-\s]+|[·,:–\-\s]+$/g, '').replace(/\s{2,}/g, ' ') || 'Video mới giao';
    return {
      kind: 'editorTask',
      name: cleanTitle,
      editorId: editor ? editor.id : (editors[0]?.id || null),
      format,
      dueAt: `${day}T${hour}`,
      clientDue: '',
      fileUrl,
      fee,
      status: 'doing',
      revisions: 0,
      paid: false,
      notes: 'Tạo từ Nhập lười 1 dòng',
    };
  }

  /* Save & API helpers */
  async function saveRecord(payload) {
    const res = await post('/api/records', payload);
    await refresh();
    return res;
  }

  async function deleteRecord(id) {
    await api(`/api/records/${id}`, { method: 'DELETE' });
    await refresh();
  }

  async function seedSampleData() {
    const td = todayIso();
    const mon = mondayOf(td);
    const e1 = await post('/api/records', {
      kind: 'editor', name: 'Minh', role: 'Long-form · Podcast', channel: 'Telegram',
      handle: '@minh_edit', bankInfo: 'VCB · 1028394812 · NGUYEN VAN MINH', weeklyCapacity: 3, busyDates: []
    });
    const e2 = await post('/api/records', {
      kind: 'editor', name: 'Hùng', role: 'Shorts · Highlight', channel: 'Zalo',
      handle: '0983 xxx 219', bankInfo: 'MBBank · 0394812938 · TRAN DUC HUNG', weeklyCapacity: 3,
      busyDates: [addDays(td, 1), addDays(td, 2), addDays(td, 3)], busyNote: 'Đi quay ngoại cảnh'
    });
    const e3 = await post('/api/records', {
      kind: 'editor', name: 'Linh', role: 'Thumbnail · Design', channel: 'Telegram',
      handle: '@linh_design', bankInfo: 'TPBank · 0441298810 · LE MY LINH', weeklyCapacity: 2, busyDates: []
    });

    const samples = [
      { name: 'Highlight YouTube SaaS Demo', editorId: e2.id, clientName: 'Agency Pulse', format: '16:9', dueAt: `${td}T21:00`, clientDue: `Sáng ${fmtShort(addDays(td, 1))}`, fileUrl: 'https://frame.io', status: 'fix', revisions: 1, fee: 550000, paid: false, notes: 'Sửa đoạn 01:15' },
      { name: '2 mẫu Thumbnail Podcast #12', editorId: e3.id, clientName: 'Elena Studio', format: 'THUMB', dueAt: `${addDays(td, 1)}T18:00`, clientDue: `${fmtShort(addDays(td, 2))} 10:00`, fileUrl: 'https://drive.google.com', status: 'doing', revisions: 0, fee: 350000, paid: false, notes: 'Đang thiết kế đúng tiến độ' },
      { name: 'Tập Podcast #12 · Cắt thô + Sub', editorId: e1.id, clientName: 'John L.', format: 'POD', dueAt: `${addDays(td, 1)}T20:00`, clientDue: `${fmtShort(addDays(td, 2))} 12:00`, fileUrl: 'https://drive.google.com', status: 'review', revisions: 0, fee: 600000, paid: false, notes: 'Nộp sớm Draft v1' },
      { name: '3 clip Shorts TikTok (tập #11)', editorId: e1.id, clientName: 'John L.', format: '9:16', dueAt: `${addDays(td, 2)}T14:00`, clientDue: fmtShort(addDays(td, 3)), fileUrl: 'https://drive.google.com', status: 'doing', revisions: 0, fee: 450000, paid: false, notes: 'Đã nhận đủ raw' },
      { name: 'Tập Podcast #13 (Giữ chỗ tuần tới)', editorId: e1.id, clientName: 'John L.', format: 'POD', dueAt: `${addDays(mon, 8)}T20:00`, clientDue: fmtShort(addDays(mon, 10)), fileUrl: '', status: 'queued', revisions: 0, fee: 600000, paid: false, notes: 'Chờ gửi raw cuối tuần' },
      { name: 'Video Intro sản phẩm (15s)', editorId: e1.id, clientName: 'Nội bộ', format: '16:9', dueAt: `${addDays(td, -1)}T15:00`, clientDue: fmtShort(td), fileUrl: 'https://drive.google.com', status: 'done', revisions: 0, fee: 500000, paid: true, paidAt: td, completedAt: addDays(td, -1), onTime: true },
      { name: '4 Reels IG cho Elena Studio', editorId: e2.id, clientName: 'Elena Studio', format: '9:16', dueAt: `${addDays(td, -2)}T12:00`, clientDue: fmtShort(addDays(td, -1)), fileUrl: 'https://drive.google.com', status: 'done', revisions: 1, fee: 700000, paid: true, paidAt: addDays(td, -1), completedAt: addDays(td, -2), onTime: true },
    ];
    for (const s of samples) await post('/api/records', { kind: 'editorTask', ...s });
    await refresh();
    notice('Đã tạo dữ liệu mẫu cho Minh, Hùng, Linh.');
  }

  /* Native Modal Dialogs */
  function ensureDialog() {
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'editorModal';
      document.body.append(dlg);
    }
    return dlg;
  }

  function openEditorDialog(ed = null) {
    const d = ensureDialog();
    const isEdit = Boolean(ed && ed.id);
    const busy = Array.isArray(ed?.busyDates) ? ed.busyDates : [];
    const busyStart = busy[0] || '';
    const busyEnd = busy[busy.length - 1] || '';
    d.innerHTML = `<form id="edPersonForm">
      <div class="dialog-head"><h2>${isEdit ? 'Sửa hồ sơ Editor' : 'Thêm Editor mới'}</h2><button type="button" data-close>✕</button></div>
      <label>Tên Editor<input name="name" required value="${esc(ed?.name || '')}" placeholder="VD: Minh"></label>
      <label>Chuyên môn<input name="role" value="${esc(ed?.role || '')}" placeholder="VD: Long-form · Podcast"></label>
      <label>Kênh liên hệ &amp; Nick<input name="handle" value="${esc(ed?.handle || '')}" placeholder="VD: Telegram @minh_edit hoặc Zalo 09xx"></label>
      <label>Thông tin chuyển khoản (Copy nhanh khi trả công)<input name="bankInfo" value="${esc(ed?.bankInfo || '')}" placeholder="VD: VCB · 1028394812 · NGUYEN VAN MINH"></label>
      <label>Số việc tối đa / tuần<input name="weeklyCapacity" type="number" min="1" max="20" value="${Number(ed?.weeklyCapacity || 3)}"></label>
      <label>Lịch bận từ ngày (nếu có)<input name="busyStart" type="date" value="${esc(busyStart)}"></label>
      <label>Đến hết ngày<input name="busyEnd" type="date" value="${esc(busyEnd)}"></label>
      <label>Lý do bận / ghi chú<input name="busyNote" value="${esc(ed?.busyNote || '')}" placeholder="VD: Đi quay ngoại cảnh / bận thi"></label>
      <div class="dialog-actions">
        ${isEdit ? '<button type="button" id="edDeletePerson">Xóa Editor</button>' : ''}
        <button type="button" data-close>Hủy</button>
        <button class="primary" type="submit">Lưu lại</button>
      </div>
    </form>`;
    d.querySelectorAll('[data-close]').forEach(b => b.onclick = () => d.close());
    if (isEdit) {
      d.querySelector('#edDeletePerson').onclick = async () => {
        if (!confirm(`Xóa Editor "${ed.name}" khỏi danh sách?`)) return;
        await deleteRecord(ed.id);
        if (activeEditorId === ed.id) { activeEditorId = null; subView = 'overview'; }
        d.close();
        render();
      };
    }
    d.querySelector('#edPersonForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const bs = fd.get('busyStart');
      const be = fd.get('busyEnd') || bs;
      const busyDates = [];
      if (bs && be && be >= bs) {
        let cur = bs;
        for (let i = 0; i < 60 && cur <= be; i++) {
          busyDates.push(cur);
          cur = addDays(cur, 1);
        }
      }
      await saveRecord({
        ...(isEdit ? { id: ed.id } : {}),
        kind: 'editor',
        name: String(fd.get('name') || '').trim(),
        role: String(fd.get('role') || '').trim(),
        handle: String(fd.get('handle') || '').trim(),
        bankInfo: String(fd.get('bankInfo') || '').trim(),
        weeklyCapacity: Number(fd.get('weeklyCapacity') || 3),
        busyDates,
        busyNote: String(fd.get('busyNote') || '').trim(),
      });
      d.close();
      render();
    };
    d.showModal();
  }

  function openTaskDialog(task = null, preset = {}) {
    const editors = getEditors();
    if (!editors.length) return openEditorDialog();
    const d = ensureDialog();
    const isEdit = Boolean(task && task.id);
    const dueIso = taskDay(task || { dueAt: preset.dueAt || `${addDays(todayIso(), 1)}T18:00` }) || todayIso();
    const dueHr = taskTime(task || { dueAt: preset.dueAt || `${dueIso}T18:00` });
    const edId = task?.editorId || preset.editorId || editors[0].id;
    d.innerHTML = `<form id="edTaskForm">
      <div class="dialog-head"><h2>${isEdit ? 'Cập nhật đầu việc' : 'Giao việc mới cho Editor'}</h2><button type="button" data-close>✕</button></div>
      <label>Tên video / công việc<input name="name" required value="${esc(task?.name || '')}" placeholder="VD: Tập Podcast #12 · Cắt thô + Sub"></label>
      <label>Giao cho Editor<select name="editorId">${editors.map(e => `<option value="${e.id}" ${e.id === edId ? 'selected' : ''}>${esc(e.name)}${(e.busyDates || []).includes(dueIso) ? ' (Đang báo bận ngày này!)' : ''}</option>`).join('')}</select></label>
      <label>Khách hàng<input name="clientName" value="${esc(task?.clientName || '')}" placeholder="VD: John L."></label>
      <label>Định dạng<select name="format">${['16:9', '9:16', 'POD', 'THUMB', 'OTHER'].map(f => `<option value="${f}" ${(task?.format || '16:9') === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
      <label>Ngày hạn nộp (Editor)<input name="dueDate" type="date" required value="${esc(dueIso)}"></label>
      <label>Giờ nộp<input name="dueTime" type="time" value="${esc(dueHr)}"></label>
      <label>Hạn giao khách (tham chiếu)<input name="clientDue" value="${esc(task?.clientDue || '')}" placeholder="VD: Sáng T7 hoặc 14/12 12:00"></label>
      <label>Link Raw / Draft (Google Drive, Frame.io...)<input name="fileUrl" type="url" value="${esc(task?.fileUrl || '')}" placeholder="https://..."></label>
      <label>Tiền công (VND)<input name="fee" type="number" min="0" step="10000" value="${Number(task?.fee || 0)}"></label>
      <label>Trạng thái<select name="status">${Object.entries(STATUS_META).map(([k, v]) => `<option value="${k}" ${(task?.status || 'doing') === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
      <label>Ghi chú / timecode sửa<textarea name="notes">${esc(task?.notes || '')}</textarea></label>
      <div class="dialog-actions">
        ${isEdit ? '<button type="button" id="edDeleteTask">Xóa việc</button>' : ''}
        <button type="button" data-close>Hủy</button>
        <button class="primary" type="submit">Lưu việc</button>
      </div>
    </form>`;
    d.querySelectorAll('[data-close]').forEach(b => b.onclick = () => d.close());
    if (isEdit) {
      d.querySelector('#edDeleteTask').onclick = async () => {
        if (!confirm(`Xóa việc "${task.name}"?`)) return;
        await deleteRecord(task.id);
        d.close();
        render();
      };
    }
    d.querySelector('#edTaskForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const nextStatus = String(fd.get('status') || 'doing');
      const dayVal = String(fd.get('dueDate') || todayIso());
      const hrVal = String(fd.get('dueTime') || '18:00');
      const prevStatus = task?.status;
      const revInc = isEdit && nextStatus === 'fix' && prevStatus !== 'fix' ? 1 : 0;
      await saveRecord({
        ...(isEdit ? { id: task.id } : {}),
        kind: 'editorTask',
        name: String(fd.get('name') || '').trim(),
        editorId: Number(fd.get('editorId')),
        clientName: String(fd.get('clientName') || '').trim(),
        format: String(fd.get('format') || '16:9'),
        dueAt: `${dayVal}T${hrVal}`,
        clientDue: String(fd.get('clientDue') || '').trim(),
        fileUrl: String(fd.get('fileUrl') || '').trim(),
        fee: Number(fd.get('fee') || 0),
        status: nextStatus,
        revisions: (task?.revisions || 0) + revInc,
        paid: Boolean(task?.paid),
        notes: String(fd.get('notes') || '').trim(),
        ...(nextStatus === 'done' && !task?.completedAt ? { completedAt: todayIso(), onTime: dayVal >= todayIso() } : {}),
      });
      d.close();
      render();
    };
    d.showModal();
  }

  function openReassignDialog(task) {
    const editors = getEditors();
    const d = ensureDialog();
    const day = taskDay(task);
    d.innerHTML = `<form id="edReassignForm">
      <div class="dialog-head"><h2>Chuyển người làm</h2><button type="button" data-close>✕</button></div>
      <p><strong>${esc(task.name)}</strong> · Hạn ${fmtVN(day)} ${taskTime(task)} · ${fmtMoney(task.fee)}</p>
      <label>Chọn Editor nhận thay<select name="editorId">${editors.map(e => {
        const st = editorStats(e);
        const busy = (e.busyDates || []).includes(day);
        return `<option value="${e.id}" ${e.id === task.editorId ? 'selected' : ''}>${esc(e.name)} — ${busy ? '⛔ Báo bận ngày này' : `Còn ${st.freeSlots} suất · ${st.onTimePct}% đúng hạn`}</option>`;
      }).join('')}</select></label>
      <div class="dialog-actions">
        <button type="button" data-close>Hủy</button>
        <button class="primary" type="submit">Xác nhận chuyển</button>
      </div>
    </form>`;
    d.querySelectorAll('[data-close]').forEach(b => b.onclick = () => d.close());
    d.querySelector('#edReassignForm').onsubmit = async (e) => {
      e.preventDefault();
      const nextId = Number(new FormData(e.target).get('editorId'));
      await saveRecord({ id: task.id, kind: 'editorTask', name: task.name, editorId: nextId });
      d.close();
      notice('Đã chuyển giao sang Editor mới.');
      render();
    };
    d.showModal();
  }

  function openSheetDialog() {
    const cfg = getSheetCfg();
    const d = ensureDialog();
    d.innerHTML = `<form id="edSheetForm">
      <div class="dialog-head"><h2>Kết nối Google Sheet tuần</h2><button type="button" data-close>✕</button></div>
      <p class="hint">Dán link Google Sheet theo dõi tuần để mở nhanh từ app. Nếu muốn bấm 1 nút đẩy dữ liệu thẳng từ app sang Sheet, gắn thêm Apps Script Web App URL bên dưới.</p>
      <label>Link file Google Sheet của bạn<input name="sheetUrl" type="url" value="${esc(cfg.sheetUrl || '')}" placeholder="https://docs.google.com/spreadsheets/d/..."></label>
      <label>Link Apps Script Web App (Tùy chọn — để Sync tự động)<input name="webhookUrl" type="url" value="${esc(cfg.webhookUrl || '')}" placeholder="https://script.google.com/macros/s/.../exec"></label>
      <div class="dialog-actions">
        <button type="button" data-close>Đóng</button>
        <button class="primary" type="submit">Lưu kết nối</button>
      </div>
    </form>`;
    d.querySelectorAll('[data-close]').forEach(b => b.onclick = () => d.close());
    d.querySelector('#edSheetForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      saveSheetCfg({
        sheetUrl: String(fd.get('sheetUrl') || '').trim(),
        webhookUrl: String(fd.get('webhookUrl') || '').trim(),
      });
      d.close();
      notice('Đã lưu cấu hình Google Sheet.');
      render();
    };
    d.showModal();
  }

  async function pushToGoogleSheet() {
    const cfg = getSheetCfg();
    if (!cfg.webhookUrl) { openSheetDialog(); return; }
    const edMap = new Map(getEditors().map(e => [e.id, e]));
    const rows = getTasks().map(t => ({
      id: t.id, title: t.name, editor: edMap.get(t.editorId)?.name || '',
      client: t.clientName || '', format: t.format || '', dueAt: t.dueAt || '',
      clientDue: t.clientDue || '', status: STATUS_META[t.status]?.label || t.status,
      revisions: t.revisions || 0, fee: t.fee || 0, paid: Boolean(t.paid), fileUrl: t.fileUrl || '',
    }));
    try {
      await post('/api/editors/sheet-sync', { webhookUrl: cfg.webhookUrl, tasks: rows });
      notice(`Đã đẩy ${rows.length} đầu việc lên Google Sheet.`);
    } catch (e) {
      notice(e.message);
    }
  }

  /* Quick task transitions */
  async function approveTask(t) {
    await saveRecord({
      id: t.id, kind: 'editorTask', name: t.name, status: 'done',
      completedAt: todayIso(), onTime: taskDay(t) >= todayIso(),
    });
    notice(`Đã duyệt "${t.name}".`);
  }

  async function requestRevision(t) {
    await saveRecord({
      id: t.id, kind: 'editorTask', name: t.name, status: 'fix',
      revisions: (Number(t.revisions) || 0) + 1,
    });
    notice(`Đã chuyển "${t.name}" sang Cần sửa (+1 vòng sửa).`);
  }

  async function togglePaid(t) {
    const next = !t.paid;
    await saveRecord({
      id: t.id, kind: 'editorTask', name: t.name, paid: next, paidAt: next ? todayIso() : '',
    });
    notice(next ? `Đã đánh dấu trả công "${t.name}".` : `Đã hoàn tác trạng thái trả công.`);
  }

  /* Rendering helpers */
  function renderTopBar(editors) {
    const days = weekRange();
    const label = `${fmtShort(days[0])} – ${fmtVN(days[6])}`;
    return `<div class="ed-topbar">
      <div class="ed-tb-group">
        <div class="ed-seg" role="tablist">
          <button type="button" data-subview="overview" class="${subView === 'overview' ? 'is-active' : ''}">Theo Deadline</button>
          <button type="button" data-subview="calendar" class="${subView === 'calendar' ? 'is-active' : ''}">Lịch Google Calendar</button>
          ${subView === 'detail' ? '<button type="button" data-subview="detail" class="is-active">Chi tiết Editor</button>' : ''}
        </div>
        <div class="ed-week-nav">
          <button type="button" data-week="-1" title="Tuần trước">‹</button>
          <button type="button" data-week="0">Hôm nay</button>
          <button type="button" data-week="1" title="Tuần sau">›</button>
          <span class="ed-week-label">${label}</span>
        </div>
      </div>
      <div class="ed-tb-group">
        <button type="button" class="ed-btn-soft" id="edAddPersonBtn">+ Thêm Editor</button>
        <button type="button" class="ed-btn-primary" id="edAddTaskBtn" ${editors.length ? '' : 'disabled'}>+ Giao việc mới</button>
      </div>
    </div>`;
  }

  function renderTaskStrip(t, edMap, idxColorMap) {
    const ed = edMap.get(t.editorId);
    const badge = taskBadge(t);
    const fmt = FMT_CLASS[t.format] || 'yt';
    const link = safeLink(t.fileUrl);
    const day = taskDay(t);
    const hr = taskTime(t);
    const hot = isLateOrUrgent(t);
    const avCls = idxColorMap.get(t.editorId) || '';
    const subParts = [t.clientName, t.notes].filter(Boolean).map(esc).join(' · ');
    return `<article class="ed-task-strip ${t.status === 'review' ? 'is-review' : ''}">
      <div>
        <span class="ed-time-main ${hot ? 'is-hot' : ''}">${hr}</span>
        <span class="ed-time-sub">${day ? fmtShort(day) : 'Chưa đặt'}${t.clientDue ? ` · K: ${esc(t.clientDue)}` : ''}</span>
      </div>
      <div>
        <div class="ed-task-title-row">
          <span class="ed-fmt ${fmt}">${esc(t.format || '16:9')}</span>
          <span class="ed-task-name" data-edit-task="${t.id}">${esc(t.name)}</span>
        </div>
        <div class="ed-task-sub">
          <span>${subParts || 'Nhấn tên việc để sửa chi tiết'}</span>
          ${link ? `<a class="ed-link" href="${esc(link)}" target="_blank" rel="noreferrer">Mở file ↗</a>` : ''}
        </div>
      </div>
      <button type="button" class="ed-who-btn" data-open-editor="${ed ? ed.id : ''}">
        <span class="av ed-av ${avCls}">${esc((ed?.name || '?')[0].toUpperCase())}</span>
        <span>${esc(ed?.name || 'Chưa gán')}</span>
      </button>
      <span class="ed-st-pill ${badge.cls}"><i></i>${esc(badge.text)}</span>
      <span class="ed-wage">${fmtMoney(t.fee)}</span>
      <div class="ed-acts">
        <button type="button" class="act-gho" data-reassign="${t.id}" title="Đổi Editor">⇄ Đổi</button>
        ${t.status === 'done'
          ? `<button type="button" class="${t.paid ? 'act-gho' : 'act-grn'}" data-toggle-paid="${t.id}">${t.paid ? '✓ Đã trả' : 'Trả công'}</button>`
          : t.status === 'review'
            ? `<button type="button" class="act-gho" data-revise="${t.id}">Sửa (+1)</button><button type="button" class="act-grn" data-approve="${t.id}">✓ Duyệt</button>`
            : `<button type="button" class="${hot ? 'act-red' : 'act-gho'}" data-mark-review="${t.id}">${hot ? 'Giục / Nộp' : 'Đã nộp'}</button><button type="button" class="act-grn" data-approve="${t.id}">✓</button>`
        }
      </div>
    </article>`;
  }

  function renderOverview(editors, tasks) {
    const td = todayIso();
    const tom = addDays(td, 1);
    const wkDays = weekRange();
    const edMap = new Map(editors.map(e => [e.id, e]));
    const colorMap = new Map(editors.map((e, i) => [e.id, ['','c1','c2','c3'][i % 4]]));

    const active = tasks.filter(t => t.status !== 'done');
    const lateList = active.filter(isLateOrUrgent);
    const reviewList = active.filter(t => t.status === 'review');
    const onTrackList = active.filter(t => !isLateOrUrgent(t) && t.status !== 'review');
    const doneWeek = tasks.filter(t => t.status === 'done');

    const visibleActive = active.filter(t => {
      if (kpiFilter === 'late') return isLateOrUrgent(t);
      if (kpiFilter === 'review') return t.status === 'review';
      if (kpiFilter === 'ontrack') return !isLateOrUrgent(t) && t.status !== 'review';
      return true;
    }).sort((a, b) => (a.dueAt || '9999').localeCompare(b.dueAt || '9999'));

    const grpToday = visibleActive.filter(t => !taskDay(t) || taskDay(t) <= td);
    const grpTom = visibleActive.filter(t => taskDay(t) === tom);
    const grpLater = visibleActive.filter(t => taskDay(t) > tom);

    const totalUnpaid = tasks.filter(t => !t.paid).reduce((s, t) => s + (Number(t.fee) || 0), 0);
    const totalPaid = tasks.filter(t => t.paid).reduce((s, t) => s + (Number(t.fee) || 0), 0);
    const sheetCfg = getSheetCfg();
    const sheetHref = safeLink(sheetCfg.sheetUrl);

    const welcomeBanner = !editors.length ? `<div class="ed-welcome">
      <h2>Chưa có Editor nào trong danh sách</h2>
      <p>Thêm các Editor bạn hay hợp tác (hoặc bấm nút dưới đây để nạp sẵn bộ dữ liệu mẫu Minh, Hùng, Linh dùng thử ngay toàn bộ tính năng Theo Deadline, Chi tiết từng người và Lịch Google Calendar).</p>
      <div class="ed-welcome-btns">
        <button type="button" class="ed-btn-primary" id="edSeedSample">Tạo dữ liệu mẫu (Minh, Hùng, Linh)</button>
        <button type="button" class="ed-btn-soft" id="edAddFirst">+ Tự thêm Editor đầu tiên</button>
      </div>
    </div>` : '';

    return `<div class="ed-main-grid">
      <div class="ed-left-col">
        ${welcomeBanner}
        <div class="ed-kpis">
          <button type="button" class="ed-kpi sky ${kpiFilter === 'all' ? 'is-selected' : ''}" data-kpi="all">
            <div class="ed-kpi-l"><span class="ed-kpi-ico">${iconSvg('play')}</span><div><span class="ed-kpi-lbl">Đang chạy</span><span class="ed-kpi-sub">Tổng ${tasks.length} việc</span></div></div>
            <span class="ed-kpi-num">${active.length}</span>
          </button>
          <button type="button" class="ed-kpi late ${kpiFilter === 'late' ? 'is-selected' : ''}" data-kpi="late">
            <div class="ed-kpi-l"><span class="ed-kpi-ico">${iconSvg('alert')}</span><div><span class="ed-kpi-lbl">Nguy cơ trễ</span><span class="ed-kpi-sub">Cần giục / sửa</span></div></div>
            <span class="ed-kpi-num">${lateList.length}</span>
          </button>
          <button type="button" class="ed-kpi wait ${kpiFilter === 'review' ? 'is-selected' : ''}" data-kpi="review">
            <div class="ed-kpi-l"><span class="ed-kpi-ico">${iconSvg('eye')}</span><div><span class="ed-kpi-lbl">Chờ bạn duyệt</span><span class="ed-kpi-sub">Editor đã nộp</span></div></div>
            <span class="ed-kpi-num">${reviewList.length}</span>
          </button>
          <button type="button" class="ed-kpi ok ${kpiFilter === 'ontrack' ? 'is-selected' : ''}" data-kpi="ontrack">
            <div class="ed-kpi-l"><span class="ed-kpi-ico">${iconSvg('check')}</span><div><span class="ed-kpi-lbl">Đang đúng hạn</span><span class="ed-kpi-sub">Chạy ổn theo lịch</span></div></div>
            <span class="ed-kpi-num">${onTrackList.length}</span>
          </button>
        </div>

        <form id="edLazyForm" class="ed-lazy-form">
          <span class="ed-lazy-ico">${iconSvg('bolt')}</span>
          <input id="edLazyInput" placeholder='Giao việc lười 1 dòng: VD "Minh cắt Tập #13 · T6 20h · 600k https://drive.google.com/..."' ${editors.length ? '' : 'disabled'}>
          <button type="submit" ${editors.length ? '' : 'disabled'}>Tạo nhanh ↵</button>
        </form>

        ${grpToday.length ? `<section class="ed-day-zone is-hot">
          <div class="ed-day-head"><span>${iconSvg('clock')} Hôm nay &amp; Quá hạn (${fmtVN(td)})</span><span>${grpToday.length} việc</span></div>
          ${grpToday.map(t => renderTaskStrip(t, edMap, colorMap)).join('')}
        </section>` : ''}

        ${grpTom.length ? `<section class="ed-day-zone is-tom">
          <div class="ed-day-head"><span>${iconSvg('cal')} Ngày mai (${fmtVN(tom)})</span><span>${grpTom.length} việc</span></div>
          ${grpTom.map(t => renderTaskStrip(t, edMap, colorMap)).join('')}
        </section>` : ''}

        ${grpLater.length ? `<section class="ed-day-zone is-week">
          <div class="ed-day-head"><span>${iconSvg('cal')} Các ngày tới (${fmtShort(wkDays[0])} – ${fmtVN(wkDays[6])})</span><span>${grpLater.length} việc</span></div>
          ${grpLater.map(t => renderTaskStrip(t, edMap, colorMap)).join('')}
        </section>` : ''}

        ${!visibleActive.length && editors.length ? `<div class="ed-day-zone is-week"><p class="hint">Không có việc nào trong bộ lọc này. Bấm "+ Giao việc mới" hoặc gõ vào thanh Giao việc lười phía trên.</p></div>` : ''}

        <details class="ed-done-details">
          <summary>
            <span>${iconSvg('check')} Đã xong &amp; duyệt: ${doneWeek.length} việc (${fmtMoney(doneWeek.reduce((s, t) => s + (t.fee || 0), 0))})</span>
            <span>Mở xem ▾</span>
          </summary>
          <div class="ed-done-list">
            ${doneWeek.map(t => renderTaskStrip(t, edMap, colorMap)).join('') || '<p class="hint">Chưa có việc nào hoàn thành.</p>'}
          </div>
        </details>
      </div>

      <div class="ed-rail">
        <div>
          <p class="ed-rail-label">Google Sheet đồng bộ</p>
          <div class="ed-gs-card">
            <div class="ed-gs-top">
              <span>Lịch Edit Tuần</span>
              <span class="ed-live-pill"><i></i>${sheetHref ? 'Đã gắn link' : 'Chưa gắn link'}</span>
            </div>
            <p class="hint">${sheetHref ? 'Mở file Google Sheet chung của team hoặc đẩy toàn bộ việc lên Sheet.' : 'Gắn link file Google Sheet của bạn để mở 1 chạm ngay từ đây.'}</p>
            <div class="ed-gs-actions">
              ${sheetHref ? `<a href="${esc(sheetHref)}" target="_blank" rel="noreferrer">Mở Sheet ↗</a>` : '<button type="button" id="edCfgSheet">Gắn link Sheet</button>'}
              ${sheetCfg.webhookUrl ? '<button type="button" id="edPushSheet">↻ Đẩy lên Sheet</button>' : '<button type="button" id="edCfgSheet2">Cài đặt Sync</button>'}
            </div>
          </div>
        </div>

        <div>
          <p class="ed-rail-label">Editor &amp; Công tuần</p>
          <div class="ed-team-zone">
            <div class="ed-pay-head">
              <div><small>Chưa thanh toán</small><b>Đã trả: ${fmtMoney(totalPaid)}</b></div>
              <strong>${fmtMoney(totalUnpaid)}</strong>
            </div>
            ${editors.map((ed, i) => {
              const st = editorStats(ed);
              const cls = ['','c1','c2','c3'][i % 4];
              const busyNow = st.busyInWeek.length > 0;
              const avTag = busyNow
                ? `<span class="ed-avail-tag busy">Bận ${st.busyInWeek.map(fmtShort).slice(0, 2).join(', ')}</span>`
                : st.freeSlots === 0
                  ? '<span class="ed-avail-tag full">Gần full tuần</span>'
                  : `<span class="ed-avail-tag ok">Còn ${st.freeSlots} suất</span>`;
              const pct = Math.min(100, Math.round((st.active.length / st.cap) * 100));
              return `<button type="button" class="ed-member-card ${busyNow ? 'is-busy' : ''}" data-open-editor="${ed.id}">
                <div class="ed-mc-top">
                  <div class="ed-mc-who">
                    <span class="ed-av ${cls}">${esc(ed.name[0].toUpperCase())}</span>
                    <div><strong>${esc(ed.name)} · ${st.all.length} việc</strong><small>${st.done.length} xong · ${st.onTimePct}% đúng hạn</small></div>
                  </div>
                  <span class="ed-mc-owe">${fmtK(st.oweAmt)} ›</span>
                </div>
                <div class="ed-mc-bot">
                  <div class="ed-mini-track"><div class="ed-mini-fill ${busyNow ? 'busy' : st.freeSlots === 0 ? 'warn' : ''}" data-pct="${pct}"></div></div>
                  ${avTag}
                </div>
              </button>`;
            }).join('') || '<p class="hint">Chưa có Editor nào.</p>'}
          </div>
        </div>
      </div>
    </div>`;
  }

  function renderDetail(editors, tasks) {
    const ed = editors.find(e => e.id === activeEditorId) || editors[0];
    if (!ed) { subView = 'overview'; return renderOverview(editors, tasks); }
    const st = editorStats(ed);
    const willList = st.queued;
    const doingList = st.active;
    const doneList = st.done;
    const hasBusy = (ed.busyDates || []).length > 0;

    const stageCard = (t, mode) => {
      const link = safeLink(t.fileUrl);
      const day = taskDay(t);
      const badge = taskBadge(t);
      return `<article class="ed-stage-card">
        <div class="ed-eval-head">
          <span class="ed-st-pill ${badge.cls}"><i></i>${esc(badge.text)}</span>
          <strong class="ed-wage">${fmtMoney(t.fee)}</strong>
        </div>
        <strong class="ed-task-name" data-edit-task="${t.id}">${esc(t.name)}</strong>
        <small class="hint">Hạn: ${fmtVN(day) || 'Chưa đặt'} ${taskTime(t)}${t.clientDue ? ` · Khách: ${esc(t.clientDue)}` : ''}${t.revisions ? ` · Sửa ${t.revisions} lần` : ''}</small>
        ${t.notes ? `<small class="hint">${esc(t.notes)}</small>` : ''}
        <div class="ed-stage-foot">
          <span>${link ? `<a class="ed-link" href="${esc(link)}" target="_blank" rel="noreferrer">Mở file ↗</a>` : esc(t.format || '')}</span>
          <div class="ed-acts">
            ${mode === 'will' ? `<button type="button" class="act-grn" data-start-task="${t.id}">Bắt đầu →</button>` : ''}
            ${mode === 'doing' ? `<button type="button" class="act-gho" data-revise="${t.id}">Sửa (+1)</button><button type="button" class="act-grn" data-approve="${t.id}">✓ Duyệt</button>` : ''}
            ${mode === 'done' ? `<button type="button" class="${t.paid ? 'act-gho' : 'act-grn'}" data-toggle-paid="${t.id}">${t.paid ? `✓ Đã CK ${fmtShort(t.paidAt)}` : 'Trả công'}</button>` : ''}
          </div>
        </div>
      </article>`;
    };

    return `<div class="ed-shell">
      <div class="ed-topbar">
        <div class="ed-tb-group">
          <button type="button" class="ed-btn-soft" id="edBackOverview">← Quay lại Tổng quan</button>
          <div class="ed-seg">
            ${editors.map(item => `<button type="button" data-open-editor="${item.id}" class="${item.id === ed.id ? 'is-active' : ''}">${esc(item.name)}</button>`).join('')}
          </div>
        </div>
        <div class="ed-tb-group">
          <button type="button" class="ed-btn-soft" id="edEditPersonBtn">Sửa hồ sơ / Lịch bận</button>
          <button type="button" class="ed-btn-primary" id="edAddForPerson">+ Giao việc cho ${esc(ed.name)}</button>
        </div>
      </div>

      ${hasBusy ? `<div class="ed-day-zone is-hot"><div class="ed-day-head"><span>⛔ Đang có lịch bận: ${ed.busyDates.map(fmtShort).slice(0, 5).join(', ')}${ed.busyDates.length > 5 ? '...' : ''} ${ed.busyNote ? '· ' + esc(ed.busyNote) : ''}</span><span>Chỉnh trong "Sửa hồ sơ / Lịch bận"</span></div></div>` : ''}

      <section class="ed-detail-hero">
        <div class="ed-eval-card">
          <div class="ed-eval-head">
            <div>
              <strong>${esc(ed.name)} · ${esc(ed.role || 'Editor')}</strong>
              <div class="hint">${esc(ed.handle || 'Chưa ghi kênh liên hệ')} · Đang cầm ${st.active.length}/${st.cap} việc</div>
            </div>
            <span class="ed-st-pill ${st.onTimePct >= 85 ? 'ok' : 'wait'}"><i></i>${st.onTimePct >= 85 ? 'Năng suất tốt · Đúng hạn cao' : 'Cần nhắc sát deadline'}</span>
          </div>
          <div class="ed-eval-metrics">
            <div class="ed-em-box"><span>Hoàn thành</span><strong>${st.done.length} việc</strong><small>Tổng đã giao: ${st.all.length}</small></div>
            <div class="ed-em-box"><span>Đúng hạn</span><strong>${st.onTimePct}%</strong><small>Theo ngày hạn đã chốt</small></div>
            <div class="ed-em-box"><span>Vòng sửa TB</span><strong>${st.revAvg} lần</strong><small>Tự đếm khi bấm Sửa</small></div>
            <div class="ed-em-box"><span>Sức chứa tuần</span><strong>Còn ${st.freeSlots} suất</strong><small>${st.queued.length} việc sắp tới</small></div>
          </div>
        </div>

        <div class="ed-pay-card">
          <div class="ed-eval-head">
            <div>
              <span class="ed-rail-label">Thanh toán với ${esc(ed.name)}</span>
              <div class="ed-pay-amt">Chưa trả: ${fmtMoney(st.oweAmt)}</div>
              <small class="hint">Đã CK: ${fmtMoney(st.paidAmt)} (${st.paid.length} việc)</small>
            </div>
            <button type="button" class="ed-btn-primary" id="edPayAllBtn" ${st.oweAmt ? '' : 'disabled'}>✓ Chốt trả ${fmtK(st.oweAmt)}</button>
          </div>
          <div class="ed-bank-bar">
            <span>🏦 ${esc(ed.bankInfo || 'Chưa lưu số tài khoản — bấm Sửa hồ sơ để thêm')}</span>
            ${ed.bankInfo ? '<button type="button" class="ed-btn-soft" id="edCopyBankBtn">Copy STK</button>' : ''}
          </div>
        </div>
      </section>

      <section class="ed-cols-3">
        <div class="ed-stage-col will">
          <div class="ed-stage-head"><span>📥 Sẽ làm (Sắp tới)</span><span>${willList.length}</span></div>
          ${willList.map(t => stageCard(t, 'will')).join('') || '<p class="hint">Chưa có việc đặt lịch trước.</p>'}
        </div>
        <div class="ed-stage-col doing">
          <div class="ed-stage-head"><span>🔨 Đang làm &amp; Chờ duyệt</span><span>${doingList.length}</span></div>
          ${doingList.map(t => stageCard(t, 'doing')).join('') || '<p class="hint">Hiện không có việc nào đang cắt.</p>'}
        </div>
        <div class="ed-stage-col done">
          <div class="ed-stage-head"><span>✅ Đã làm</span><span>${doneList.length}</span></div>
          ${doneList.map(t => stageCard(t, 'done')).join('') || '<p class="hint">Chưa có lịch sử hoàn thành.</p>'}
        </div>
      </section>
    </div>`;
  }

  function renderCalendar(editors, tasks) {
    const days = weekRange();
    const td = todayIso();
    const vis = getCalVis();
    const isVisible = id => vis[id] !== false;
    const edMap = new Map(editors.map(e => [e.id, e]));

    // Mini month around activeWeekStart
    const anchor = new Date(`${days[0]}T00:00:00Z`);
    const yr = anchor.getUTCFullYear();
    const mo = anchor.getUTCMonth();
    const firstOfMonth = `${yr}-${pad(mo + 1)}-01`;
    const gridStart = mondayOf(firstOfMonth);
    const miniCells = Array.from({ length: 35 }, (_, i) => addDays(gridStart, i));

    const hours = ['09:00', '11:00', '13:00', '15:00', '17:00', '19:00', '21:00'];
    const hourToPct = (hrStr) => {
      const [h, m] = hrStr.split(':').map(Number);
      const mins = Math.max(8 * 60, Math.min(22 * 60, h * 60 + (m || 0)));
      return ((mins - 8 * 60) / (14 * 60)) * 100;
    };

    const now = new Date();
    const nowPct = hourToPct(`${pad(now.getHours())}:${pad(now.getMinutes())}`);
    const showNow = days.includes(td);

    return `<div class="ed-gcal-shell">
      <div class="ed-gcal-side">
        <div class="ed-side-card">
          <div class="ed-eval-head"><strong>Tháng ${mo + 1} · ${yr}</strong></div>
          <div class="ed-mm-grid">
            ${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(w => `<div class="ed-mm-w">${w}</div>`).join('')}
            ${miniCells.map(c => {
              const inMonth = c.slice(5, 7) === pad(mo + 1);
              const inWk = days.includes(c);
              return `<div class="ed-mm-d ${inMonth ? '' : 'dim'} ${inWk ? 'in-week' : ''} ${c === td ? 'is-today' : ''}">${Number(c.slice(8, 10))}</div>`;
            }).join('')}
          </div>
        </div>

        <div class="ed-side-card">
          <span class="ed-rail-label">Lịch của từng Editor</span>
          ${editors.map(ed => {
            const st = editorStats(ed);
            return `<div class="ed-cal-check">
              <label><input type="checkbox" data-cal-toggle="${ed.id}" ${isVisible(ed.id) ? 'checked' : ''}><span>${esc(ed.name)}</span></label>
              <span class="ed-mc-owe">${fmtK(st.oweAmt)}</span>
            </div>`;
          }).join('') || '<p class="hint">Chưa có Editor.</p>'}
        </div>
      </div>

      <section class="ed-gcal-board">
        <div class="ed-gcal-days">
          <div class="ed-gcal-tz">GMT+7</div>
          ${days.map((d, i) => `<div class="ed-gcal-dh ${d === td ? 'is-today' : ''}"><span>${WEEK_DAYS[i]}</span><strong>${fmtVN(d)}</strong></div>`).join('')}
        </div>

        <div class="ed-gcal-allday">
          <div class="ed-allday-lbl">Cả<br>ngày</div>
          ${days.map(d => {
            const busyEds = editors.filter(e => isVisible(e.id) && (e.busyDates || []).includes(d));
            const freeEds = editors.filter(e => isVisible(e.id) && !(e.busyDates || []).includes(d) && !tasks.some(t => t.editorId === e.id && taskDay(t) === d && t.status !== 'done'));
            return `<div class="ed-allday-cell">
              ${busyEds.map(e => `<div class="ed-ad-pill busy" title="${esc(e.busyNote || 'Bận')}">${esc(e.name)} Bận${e.busyNote ? ': ' + esc(e.busyNote) : ''}</div>`).join('')}
              ${!busyEds.length && freeEds.length ? `<div class="ed-ad-pill free">Rảnh: ${freeEds.map(e => esc(e.name)).join(', ')}</div>` : ''}
            </div>`;
          }).join('')}
        </div>

        <div class="ed-gcal-body">
          <div class="ed-time-axis">${hours.map(h => `<div class="ed-ta-slot">${h}</div>`).join('')}</div>
          <div class="ed-days-canvas" id="edDaysCanvas">
            ${showNow ? `<div class="ed-now-line" data-top="${nowPct.toFixed(2)}"></div>` : ''}
            ${days.map(d => {
              const dayTasks = tasks.filter(t => taskDay(t) === d && isVisible(t.editorId));
              const anyBusy = editors.some(e => isVisible(e.id) && (e.busyDates || []).includes(d));
              return `<div class="ed-dc-col ${d === td ? 'is-today' : ''} ${anyBusy ? 'is-busy-col' : ''}" data-cal-day="${d}">
                ${dayTasks.map(t => {
                  const ed = edMap.get(t.editorId);
                  const hr = taskTime(t);
                  const endPct = hourToPct(hr);
                  const topPct = Math.max(2, endPct - 13.5);
                  const cls = t.status === 'done' ? 'done' : isLateOrUrgent(t) ? 'late' : t.status === 'review' ? 'wait' : 'doing';
                  return `<div class="ed-cal-ev ${cls}" data-edit-task="${t.id}" data-top="${topPct.toFixed(2)}" data-height="13.5">
                    <strong>${esc(ed?.name || '')} · ${esc(t.name)}</strong>
                    <span>${hr} · ${fmtK(t.fee)}</span>
                  </div>`;
                }).join('')}
              </div>`;
            }).join('')}
          </div>
        </div>
      </section>
    </div>`;
  }

  function applyCalendarGeometry(root) {
    root.querySelectorAll('.ed-mini-fill[data-pct]').forEach(el => {
      el.style.width = `${Number(el.dataset.pct) || 0}%`;
    });
    root.querySelectorAll('.ed-cal-ev[data-top], .ed-now-line[data-top]').forEach(el => {
      el.style.top = `${el.dataset.top}%`;
      if (el.dataset.height) el.style.height = `${el.dataset.height}%`;
    });
  }

  function bindEvents(root, editors, tasks) {
    root.querySelectorAll('[data-subview]').forEach(b => b.onclick = () => {
      subView = b.dataset.subview;
      render();
    });
    root.querySelectorAll('[data-week]').forEach(b => b.onclick = () => {
      const w = Number(b.dataset.week);
      weekOffset = w === 0 ? 0 : weekOffset + w;
      render();
    });
    root.querySelector('#edAddPersonBtn')?.addEventListener('click', () => openEditorDialog());
    root.querySelector('#edAddFirst')?.addEventListener('click', () => openEditorDialog());
    root.querySelector('#edAddTaskBtn')?.addEventListener('click', () => openTaskDialog());
    root.querySelector('#edSeedSample')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      await seedSampleData();
      render();
    });
    root.querySelectorAll('[data-kpi]').forEach(b => b.onclick = () => {
      kpiFilter = kpiFilter === b.dataset.kpi ? 'all' : b.dataset.kpi;
      render();
    });

    const lazyForm = root.querySelector('#edLazyForm');
    if (lazyForm) {
      lazyForm.onsubmit = async (e) => {
        e.preventDefault();
        const input = root.querySelector('#edLazyInput');
        const parsed = parseQuickLine(input.value);
        if (!parsed) return;
        await saveRecord(parsed);
        input.value = '';
        notice(`Đã tạo việc "${parsed.name}" (${fmtVN(parsed.dueAt.slice(0, 10))} ${parsed.dueAt.slice(11)}).`);
        render();
      };
    }

    root.querySelectorAll('[data-edit-task]').forEach(el => el.onclick = (e) => {
      e.stopPropagation();
      const t = tasks.find(x => x.id === Number(el.dataset.editTask));
      if (t) openTaskDialog(t);
    });
    root.querySelectorAll('[data-open-editor]').forEach(el => el.onclick = () => {
      const id = Number(el.dataset.openEditor);
      if (!id) return;
      activeEditorId = id;
      subView = 'detail';
      render();
    });
    root.querySelectorAll('[data-reassign]').forEach(el => el.onclick = () => {
      const t = tasks.find(x => x.id === Number(el.dataset.reassign));
      if (t) openReassignDialog(t);
    });
    root.querySelectorAll('[data-approve]').forEach(el => el.onclick = async () => {
      const t = tasks.find(x => x.id === Number(el.dataset.approve));
      if (t) { await approveTask(t); render(); }
    });
    root.querySelectorAll('[data-revise]').forEach(el => el.onclick = async () => {
      const t = tasks.find(x => x.id === Number(el.dataset.revise));
      if (t) { await requestRevision(t); render(); }
    });
    root.querySelectorAll('[data-mark-review]').forEach(el => el.onclick = async () => {
      const t = tasks.find(x => x.id === Number(el.dataset.markReview));
      if (t) { await saveRecord({ id: t.id, kind: 'editorTask', name: t.name, status: 'review' }); render(); }
    });
    root.querySelectorAll('[data-start-task]').forEach(el => el.onclick = async () => {
      const t = tasks.find(x => x.id === Number(el.dataset.startTask));
      if (t) { await saveRecord({ id: t.id, kind: 'editorTask', name: t.name, status: 'doing' }); render(); }
    });
    root.querySelectorAll('[data-toggle-paid]').forEach(el => el.onclick = async () => {
      const t = tasks.find(x => x.id === Number(el.dataset.togglePaid));
      if (t) { await togglePaid(t); render(); }
    });

    root.querySelector('#edCfgSheet')?.addEventListener('click', openSheetDialog);
    root.querySelector('#edCfgSheet2')?.addEventListener('click', openSheetDialog);
    root.querySelector('#edPushSheet')?.addEventListener('click', pushToGoogleSheet);
    root.querySelector('#edBackOverview')?.addEventListener('click', () => { subView = 'overview'; render(); });
    root.querySelector('#edEditPersonBtn')?.addEventListener('click', () => {
      const ed = editors.find(e => e.id === activeEditorId) || editors[0];
      if (ed) openEditorDialog(ed);
    });
    root.querySelector('#edAddForPerson')?.addEventListener('click', () => {
      openTaskDialog(null, { editorId: activeEditorId });
    });
    root.querySelector('#edCopyBankBtn')?.addEventListener('click', async () => {
      const ed = editors.find(e => e.id === activeEditorId);
      if (ed?.bankInfo) {
        try { await navigator.clipboard.writeText(ed.bankInfo); notice('Đã copy thông tin chuyển khoản.'); } catch { notice(ed.bankInfo); }
      }
    });
    root.querySelector('#edPayAllBtn')?.addEventListener('click', async () => {
      const ed = editors.find(e => e.id === activeEditorId);
      if (!ed) return;
      const unpaid = getTasks().filter(t => t.editorId === ed.id && !t.paid);
      if (!unpaid.length || !confirm(`Xác nhận đã chuyển khoản cho ${ed.name} (${unpaid.length} việc)?`)) return;
      const td = todayIso();
      for (const t of unpaid) {
        await post('/api/records', { id: t.id, kind: 'editorTask', name: t.name, paid: true, paidAt: td });
      }
      await refresh();
      notice(`Đã chốt trả công cho ${ed.name}.`);
      render();
    });

    root.querySelectorAll('[data-cal-toggle]').forEach(chk => chk.onchange = () => {
      const map = getCalVis();
      map[chk.dataset.calToggle] = chk.checked;
      setCalVis(map);
      render();
    });
    root.querySelectorAll('[data-cal-day]').forEach(col => col.onclick = (e) => {
      if (e.target.closest('.ed-cal-ev')) return;
      const rect = col.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
      const hour = Math.max(8, Math.min(22, Math.round(8 + ratio * 14)));
      openTaskDialog(null, { dueAt: `${col.dataset.calDay}T${pad(hour)}:00` });
    });
  }

  function render() {
    updateSidebarBadge();
    if (view !== 'editors') return;
    const root = $('#content');
    if (!root) return;
    const editors = getEditors();
    const tasks = getTasks();
    if (subView === 'detail' && !editors.length) subView = 'overview';

    const bodyHtml = subView === 'calendar'
      ? renderCalendar(editors, tasks)
      : subView === 'detail'
        ? renderDetail(editors, tasks)
        : renderOverview(editors, tasks);

    root.innerHTML = `<div class="ed-shell">${renderTopBar(editors)}${bodyHtml}</div>`;
    applyCalendarGeometry(root);
    bindEvents(root, editors, tasks);
  }

  function syncIfIdle() {
    updateSidebarBadge();
    if (view !== 'editors') return;
    const ae = document.activeElement;
    if (ae && (ae.matches('input,textarea,select') || $('#editorModal')?.open)) return;
    render();
  }

  return { mount: render, render, syncIfIdle, updateBadge: updateSidebarBadge };
})();
