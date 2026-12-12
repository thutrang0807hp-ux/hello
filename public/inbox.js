const OmnichannelInbox = (() => {
  const LS_CFG = 'freelanceDesk.inboxChannels.v1';
  const CHANNELS = ['Tất cả', 'Upwork', 'Telegram', 'ClickUp', 'Slack', 'WhatsApp'];
  const CH_CLASS = { Upwork: 'upwork', Telegram: 'telegram', ClickUp: 'clickup', Slack: 'slack', WhatsApp: 'whatsapp' };

  let chFilter = 'Tất cả';
  let searchText = '';
  let selectedId = null;
  let mailSummary = null;
  let dlg = null;

  const getThreads = () => records.filter(r => r.kind === 'inboxThread');
  const getCfg = () => { try { return JSON.parse(localStorage.getItem(LS_CFG) || '{}') || {}; } catch { return {}; } };
  const saveCfg = (c) => { try { localStorage.setItem(LS_CFG, JSON.stringify(c)); } catch {} };

  function updateSidebarBadge() {
    const badge = document.querySelector('#sidebarInboxBadge');
    if (!badge) return;
    const n = getThreads().filter(t => t.unread).length;
    badge.hidden = !n;
    if (n) badge.textContent = n > 99 ? '99+' : String(n);
  }

  function ensureDialog() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'ibModal';
    document.body.appendChild(dlg);
    return dlg;
  }

  function clientLocalTime(tz) {
    if (!tz) return 'Chưa đặt múi giờ';
    try {
      const s = new Intl.DateTimeFormat('vi-VN', { timeZone: tz, hour: '2-digit', minute: '2-digit', weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date());
      return `${s} (${tz})`;
    } catch {
      return tz;
    }
  }

  async function saveThread(payload) {
    const res = await post('/api/records', payload);
    await refresh();
    return res;
  }

  async function deleteThread(id) {
    await fetch(`/api/records/${id}`, { method: 'DELETE' });
    await refresh();
  }

  async function refreshMailBadge() {
    try {
      mailSummary = await api('/api/mail/summary');
    } catch {
      mailSummary = null;
    }
  }

  function openChannelConfigDialog() {
    const cfg = getCfg();
    const modal = ensureDialog();
    modal.innerHTML = `<form id="ibCfgForm">
      <div class="dialog-head">
        <h2>Cấu hình khung kênh chat</h2>
        <button type="button" id="ibCfgClose" aria-label="Đóng">✕</button>
      </div>
      <p class="hint">Bản khung hiện lưu sẵn thông tin cấu hình cục bộ để sau này bật đồng bộ 2 chiều từng kênh. Kênh <strong>Upwork Gmail</strong> dùng chung kết nối trong tab Hồ sơ &amp; kết nối.</p>
      <div class="ib-form-grid">
        <label class="ib-full">ClickUp Personal Token (<code>pk_...</code>)<input name="clickupToken" value="${esc(cfg.clickupToken || '')}" placeholder="pk_..."></label>
        <label>Telegram Handle / API note<input name="telegramNote" value="${esc(cfg.telegramNote || '')}" placeholder="@your_username"></label>
        <label>Slack Workspace<input name="slackNote" value="${esc(cfg.slackNote || '')}" placeholder="Agency Workspace"></label>
      </div>
      <div class="ib-dlg-actions">
        <span></span>
        <div class="ib-dlg-right">
          <button type="button" id="ibCfgCancel">Đóng</button>
          <button type="submit" class="primary">Lưu cấu hình</button>
        </div>
      </div>
    </form>`;
    modal.showModal();
    modal.querySelector('#ibCfgClose').onclick = () => modal.close();
    modal.querySelector('#ibCfgCancel').onclick = () => modal.close();
    modal.querySelector('#ibCfgForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      saveCfg({
        clickupToken: String(fd.get('clickupToken') || '').trim(),
        telegramNote: String(fd.get('telegramNote') || '').trim(),
        slackNote: String(fd.get('slackNote') || '').trim(),
      });
      modal.close();
      notice('Đã lưu thông tin kênh chat.');
      render();
    };
  }

  function openNewThreadDialog() {
    const modal = ensureDialog();
    modal.innerHTML = `<form id="ibNewForm">
      <div class="dialog-head">
        <h2>Tạo hội thoại khách mới</h2>
        <button type="button" id="ibNewClose" aria-label="Đóng">✕</button>
      </div>
      <div class="ib-form-grid">
        <label>Tên khách hàng *<input name="name" required maxlength="160" placeholder="VD: John L."></label>
        <label>Kênh<select name="channel">${['Upwork', 'Telegram', 'ClickUp', 'Slack', 'WhatsApp'].map(c => `<option value="${c}">${c}</option>`).join('')}</select></label>
        <label>Handle / Chủ đề<input name="handle" maxlength="160" placeholder="@john_agency · Podcast #12"></label>
        <label>Múi giờ khách<select name="clientTz"><option value="America/New_York">America/New_York (EST)</option><option value="America/Los_Angeles">America/Los_Angeles (PST)</option><option value="Europe/London">Europe/London (UK)</option><option value="Australia/Sydney">Australia/Sydney</option></select></label>
        <label class="ib-full">Link phòng chat gốc<input name="roomUrl" maxlength="500" placeholder="https://..."></label>
        <label class="ib-full">Tin nhắn đầu từ khách<textarea name="firstMsg" rows="3" placeholder="Dán câu nhắn tiếng Anh của khách vào đây..."></textarea></label>
      </div>
      <div class="ib-dlg-actions">
        <span></span>
        <div class="ib-dlg-right">
          <button type="button" id="ibNewCancel">Hủy</button>
          <button type="submit" class="primary">Tạo hội thoại</button>
        </div>
      </div>
    </form>`;
    modal.showModal();
    modal.querySelector('#ibNewClose').onclick = () => modal.close();
    modal.querySelector('#ibNewCancel').onclick = () => modal.close();
    modal.querySelector('#ibNewForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const first = String(fd.get('firstMsg') || '').trim();
      const created = await saveThread({
        kind: 'inboxThread',
        name: String(fd.get('name') || '').trim(),
        channel: String(fd.get('channel') || 'Upwork'),
        handle: String(fd.get('handle') || '').trim(),
        clientTz: String(fd.get('clientTz') || 'America/New_York'),
        roomUrl: String(fd.get('roomUrl') || '').trim(),
        unread: true,
        lastMessageAt: new Date().toISOString().slice(0, 16),
        messages: first ? [{ id: 'm1', sender: 'client', text: first, vi: '', time: 'Vừa thêm' }] : [],
      });
      if (created?.id) selectedId = created.id;
      modal.close();
      render();
    };
  }

  async function seedSamples() {
    const samples = [
      {
        kind: 'inboxThread', name: 'Agency Pulse', channel: 'Upwork', handle: 'Upwork Room · SaaS Demo', clientTz: 'America/New_York', unread: true,
        notes: 'Khách Mỹ ưu tiên cắt nhanh 16:9, giao bản thô trước sáng thứ 6 giờ VN.',
        messages: [
          { id: 'm1', sender: 'client', text: 'Hey, can you clean up the audio and send the rough cut by tomorrow 9 AM EST?', vi: '', time: '19:40' },
          { id: 'm2', sender: 'me', text: 'Sure thing! I will deliver the first cut cleanly before 9 AM EST.', vi: '', time: '19:45' },
        ],
      },
      {
        kind: 'inboxThread', name: 'John L.', channel: 'Telegram', handle: '@john_podcast · Tập #12', clientTz: 'America/Los_Angeles', unread: true,
        notes: 'Khách ruột làm theo tuần ($280/tập), hay nhắn chốt deadline qua Telegram.',
        messages: [
          { id: 'm1', sender: 'client', text: 'Raw footage for Episode 12 is uploaded. Need 3 TikTok vertical clips by Saturday noon.', vi: '', time: '20:10' },
        ],
      },
      {
        kind: 'inboxThread', name: 'Elena Studio', channel: 'ClickUp', handle: 'ClickUp Task #CU-409', clientTz: 'Europe/London', unread: false,
        notes: 'Yêu cầu màu vàng-xanh, feedback trực tiếp trong task ClickUp.',
        messages: [
          { id: 'm1', sender: 'client', text: 'Left two comments on Frame.io for the podcast thumbnail—please brighten the headline.', vi: '', time: 'Hôm qua' },
        ],
      },
    ];
    let firstId = null;
    for (const s of samples) {
      const r = await post('/api/records', s);
      if (!firstId && r?.id) firstId = r.id;
    }
    selectedId = firstId;
    await refresh();
    notice('Đã tạo dữ liệu khung cho Hộp thư đa kênh.');
    render();
  }

  async function translateMessage(thread, msgIdx) {
    const msg = thread.messages?.[msgIdx];
    if (!msg) return;
    try {
      const res = await post('/api/translate', { text: msg.text });
      const vi = (res?.translated || '').trim() || (res?.reason ? `[${res.reason}]` : 'Chưa dịch được.');
      const nextMsgs = thread.messages.map((m, i) => (i === msgIdx ? { ...m, vi } : m));
      await saveThread({ kind: 'inboxThread', id: thread.id, name: thread.name, messages: nextMsgs });
      render();
    } catch (err) {
      notice(err.message || 'Lỗi gọi bộ dịch offline.');
    }
  }

  function render() {
    updateSidebarBadge();
    if (view !== 'inbox') return;
    const root = $('#content');
    if (!root) return;
    if (mailSummary === null) refreshMailBadge();

    const cfg = getCfg();
    const threads = getThreads();
    const q = searchText.trim().toLowerCase();
    const visible = threads.filter(t => {
      if (chFilter !== 'Tất cả' && t.channel !== chFilter) return false;
      if (!q) return true;
      return `${t.name} ${t.handle} ${(t.messages || []).map(m => m.text).join(' ')}`.toLowerCase().includes(q);
    });
    const active = threads.find(t => t.id === selectedId) || visible[0] || threads[0] || null;
    if (active) selectedId = active.id;

    const upworkText = mailSummary?.connected ? `Upwork Gmail (${mailSummary.unread || 0} mới)` : 'Upwork Gmail (Chờ nối)';
    const clickupText = cfg.clickupToken ? 'ClickUp Token ✓' : 'ClickUp (Khung)';

    if (!threads.length) {
      root.innerHTML = `<div class="ib-shell">
        <div class="ib-topbar">
          <div class="ib-pills"><span class="ib-status-chip ${mailSummary?.connected ? 'live' : ''}">${esc(upworkText)}</span><span class="ib-status-chip">${esc(clickupText)}</span><span class="ib-status-chip">Telegram · Slack · WhatsApp (Khung)</span></div>
          <div class="ib-tools"><button type="button" class="ib-btn-soft" id="ibCfgBtn">⚙ Kết nối kênh</button><button type="button" class="ib-btn-primary" id="ibAddFirst">+ Hội thoại mới</button></div>
        </div>
        <div class="ib-welcome">
          <h2>Vũ trụ Hộp thư đa kênh (Khung khởi đầu)</h2>
          <p>Gom hội thoại Upwork, Telegram, ClickUp, Slack, WhatsApp vào 1 màn hình: tự dịch offline EN → VI ngay dưới tin nhắn, xem giờ địa phương của khách và bấm 1 chạm đẩy việc sang bảng Trello.</p>
          <div class="ib-welcome-btns">
            <button type="button" class="ib-btn-primary" id="ibSeedBtn">Tạo 3 hội thoại khung mẫu</button>
            <button type="button" class="ib-btn-soft" id="ibAddSecond">+ Tự tạo hội thoại</button>
          </div>
        </div>
      </div>`;
      root.querySelector('#ibCfgBtn').onclick = openChannelConfigDialog;
      root.querySelector('#ibAddFirst').onclick = openNewThreadDialog;
      root.querySelector('#ibAddSecond').onclick = openNewThreadDialog;
      root.querySelector('#ibSeedBtn').onclick = async (e) => { e.target.disabled = true; await seedSamples(); };
      return;
    }

    const linkedTasks = active
      ? records.filter(r => r.kind === 'clientTask' && r.clientName && r.clientName.toLowerCase() === active.name.toLowerCase())
      : [];
    const tmpls = records.filter(r => r.kind === 'messageTemplate').slice(0, 6);

    root.innerHTML = `<div class="ib-shell">
      <div class="ib-topbar">
        <div class="ib-pills">
          ${CHANNELS.map(c => `<button type="button" class="ib-pill ${chFilter === c ? 'is-active' : ''}" data-ib-ch="${c}">${c}</button>`).join('')}
        </div>
        <div class="ib-tools">
          <span class="ib-status-chip ${mailSummary?.connected ? 'live' : ''}">${esc(upworkText)}</span>
          <span class="ib-status-chip ${cfg.clickupToken ? 'live' : ''}">${esc(clickupText)}</span>
          <button type="button" class="ib-btn-soft" id="ibCfgBtn">⚙ Kết nối kênh</button>
          <button type="button" class="ib-btn-primary" id="ibNewBtn">+ Hội thoại</button>
        </div>
      </div>

      <div class="ib-grid">
        <div class="ib-pane ib-list-pane">
          <div class="ib-search-box"><input id="ibSearch" placeholder="Tìm khách, nội dung..." value="${esc(searchText)}"></div>
          <div class="ib-thread-list">
            ${visible.map(t => {
              const last = (t.messages || [])[(t.messages || []).length - 1];
              const chCls = CH_CLASS[t.channel] || 'upwork';
              return `<button type="button" class="ib-thread ${active?.id === t.id ? 'is-active' : ''}" data-ib-open="${t.id}">
                <div class="ib-th-top">
                  <strong>${t.unread ? '● ' : ''}${esc(t.name)}</strong>
                  <span class="ib-ch-tag ${chCls}">${esc(t.channel)}</span>
                </div>
                <div class="ib-th-snip">${esc(last?.text || t.handle || 'Chưa có tin nhắn')}</div>
              </button>`;
            }).join('') || '<p class="hint">Không có hội thoại khớp bộ lọc.</p>'}
          </div>
        </div>

        <div class="ib-pane ib-chat-pane">
          ${active ? `
            <div class="ib-chat-head">
              <div class="ib-chat-who">
                <strong>${esc(active.name)}</strong>
                <span class="ib-ch-tag ${CH_CLASS[active.channel] || 'upwork'}">${esc(active.channel)}</span>
                <span class="hint">${esc(active.handle || '')}</span>
              </div>
              <div class="ib-chat-acts">
                <button type="button" class="ib-btn-primary" id="ibPushTrello">+ Đẩy sang Việc khách ↗</button>
                ${active.roomUrl ? `<a class="ib-btn-soft" href="${esc(active.roomUrl)}" target="_blank" rel="noreferrer">Mở kênh gốc ↗</a>` : ''}
                <button type="button" class="ib-btn-soft" id="ibDelThread">Xóa</button>
              </div>
            </div>
            <div class="ib-msgs">
              ${(active.messages || []).map((m, idx) => `
                <div class="ib-msg ${m.sender === 'me' ? 'me' : 'client'}">
                  <div class="ib-bubble">${esc(m.text)}</div>
                  ${m.vi ? `<div class="ib-vi-box">🇻🇳 ${esc(m.vi)}</div>` : ''}
                  <div class="ib-msg-foot">
                    <span>${esc(m.time || '')}</span>
                    ${m.sender !== 'me' ? `<button type="button" data-ib-tr="${idx}">🌐 Dịch EN→VI</button>` : ''}
                  </div>
                </div>
              `).join('') || '<p class="hint">Chưa có tin nhắn nào trong luồng này.</p>'}
            </div>
            <form class="ib-compose" id="ibComposeForm">
              <textarea id="ibReplyBox" placeholder="Soạn câu trả lời (hoặc chèn mẫu bên dưới)..."></textarea>
              <div class="ib-compose-bar">
                <span class="ib-compose-hint">
                  ${tmpls.length ? `<select id="ibTplPick"><option value="">📝 Chèn tin nhắn mẫu...</option>${tmpls.map(x => `<option value="${esc(x.body)}">${esc(x.name)}</option>`).join('')}</select>` : 'Chế độ khung: bấm Gửi sẽ lưu nhật ký & copy vào clipboard.'}
                </span>
                <button type="submit" class="ib-btn-primary">📋 Lưu log &amp; Copy trả lời</button>
              </div>
            </form>
          ` : '<p class="hint">Chọn một hội thoại bên trái.</p>'}
        </div>

        <div class="ib-pane ib-ctx-pane">
          ${active ? `
            <div class="ib-ctx-block">
              <span class="ib-ctx-lbl">Giờ hiện tại của khách</span>
              <div class="ib-tz-box">🕒 ${esc(clientLocalTime(active.clientTz))}</div>
            </div>
            <div class="ib-ctx-block">
              <span class="ib-ctx-lbl">Việc đang chạy trên Trello (${linkedTasks.length})</span>
              ${linkedTasks.map(tk => `<div class="ib-mini-task"><strong>${esc(tk.name)}</strong><span class="hint">${esc(tk.stage)} · ${esc(tk.dueLabel || 'Chưa đặt hạn')}</span></div>`).join('') || '<p class="hint">Chưa có thẻ việc gắn tên khách này.</p>'}
            </div>
            <div class="ib-ctx-block">
              <span class="ib-ctx-lbl">Ghi chú khách hàng</span>
              <p class="hint">${esc(active.notes || 'Chưa có ghi chú.')}</p>
              <button type="button" class="ib-btn-soft" id="ibAddIncoming">+ Giả lập tin khách mới</button>
            </div>
          ` : ''}
        </div>
      </div>
    </div>`;

    root.querySelector('#ibCfgBtn').onclick = openChannelConfigDialog;
    root.querySelector('#ibNewBtn').onclick = openNewThreadDialog;
    root.querySelectorAll('[data-ib-ch]').forEach(b => b.onclick = () => { chFilter = b.dataset.ibCh; render(); });
    root.querySelector('#ibSearch')?.addEventListener('input', (e) => { searchText = e.target.value; render(); });
    root.querySelectorAll('[data-ib-open]').forEach(b => b.onclick = async () => {
      const id = Number(b.dataset.ibOpen);
      selectedId = id;
      const th = threads.find(t => t.id === id);
      if (th?.unread) await saveThread({ kind: 'inboxThread', id: th.id, name: th.name, unread: false });
      render();
    });
    if (!active) return;

    root.querySelectorAll('[data-ib-tr]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      await translateMessage(active, Number(b.dataset.ibTr));
    });
    root.querySelector('#ibPushTrello').onclick = async () => {
      const lastClientMsg = [...(active.messages || [])].reverse().find(m => m.sender !== 'me');
      if (typeof ClientWork !== 'undefined') {
        await ClientWork.createFromInbox({
          name: `Việc mới từ ${active.name}`,
          clientName: active.name,
          source: active.channel,
          clientUrl: active.roomUrl || '',
          notes: lastClientMsg?.text || active.notes || '',
        });
      }
    };
    root.querySelector('#ibDelThread').onclick = async () => {
      if (!confirm(`Xóa hội thoại "${active.name}"?`)) return;
      await deleteThread(active.id);
      selectedId = null;
      render();
    };
    root.querySelector('#ibTplPick')?.addEventListener('change', (e) => {
      if (!e.target.value) return;
      const box = root.querySelector('#ibReplyBox');
      box.value = e.target.value;
      e.target.value = '';
    });
    root.querySelector('#ibAddIncoming').onclick = async () => {
      const msg = prompt(`Nhập tin nhắn mới của ${active.name}:`);
      if (!msg?.trim()) return;
      const next = [...(active.messages || []), { id: 'm' + Date.now(), sender: 'client', text: msg.trim(), vi: '', time: 'Vừa xong' }];
      await saveThread({ kind: 'inboxThread', id: active.id, name: active.name, unread: true, messages: next });
      render();
    };
    root.querySelector('#ibComposeForm').onsubmit = async (e) => {
      e.preventDefault();
      const box = root.querySelector('#ibReplyBox');
      const txt = box.value.trim();
      if (!txt) return;
      try { await navigator.clipboard.writeText(txt); } catch {}
      const p = n => String(n).padStart(2, '0');
      const now = new Date();
      const next = [...(active.messages || []), { id: 'm' + Date.now(), sender: 'me', text: txt, vi: '', time: `${p(now.getHours())}:${p(now.getMinutes())}` }];
      await saveThread({ kind: 'inboxThread', id: active.id, name: active.name, unread: false, messages: next });
      notice('Đã lưu vào lịch sử hội thoại và copy tin nhắn vào clipboard.');
      render();
    };
  }

  function syncIfIdle() {
    updateSidebarBadge();
    if (view !== 'inbox') return;
    const ae = document.activeElement;
    if (ae && (ae.matches('input,textarea,select') || $('#ibModal')?.open)) return;
    render();
  }

  return { mount: render, render, syncIfIdle, updateBadge: updateSidebarBadge };
})();
