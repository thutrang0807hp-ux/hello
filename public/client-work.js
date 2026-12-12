const ClientWork = (() => {
  const STAGES = [
    { id: 'inbox', title: '📥 Mới chốt / Từ Chat', next: 'today', nextLabel: '→ Hôm nay' },
    { id: 'today', title: '🔥 Làm hôm nay', next: 'week', nextLabel: '→ Chờ duyệt' },
    { id: 'week', title: '📅 Tuần này / Chờ duyệt', next: 'waiting_pay', nextLabel: '→ Đợi tiền' },
    { id: 'waiting_pay', title: '💸 Đã giao · Đợi tiền', next: 'collected', nextLabel: '✓ Đã thu' },
  ];
  const SOURCES = ['Tất cả', 'Upwork', 'Telegram', 'ClickUp', 'Slack', 'WhatsApp', 'Ngoài'];
  const SRC_CLASS = {
    Upwork: 'upwork', Telegram: 'telegram', ClickUp: 'clickup',
    Slack: 'slack', WhatsApp: 'whatsapp', 'Ngoài': 'other',
  };

  let sourceFilter = 'Tất cả';
  let dlg = null;

  const getCards = () => records.filter(r => r.kind === 'clientTask');
  const getClients = () => records.filter(r => r.kind === 'client');
  const getEditors = () => records.filter(r => r.kind === 'editor');
  const todayIso = () => {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };

  function fmtMoney(amount, currency = 'USD') {
    const n = Math.max(0, Math.round(Number(amount) || 0));
    if (!n) return '';
    return currency === 'VND' ? `${n.toLocaleString('vi-VN')}đ` : `$${n.toLocaleString('en-US')}`;
  }

  function daysSince(iso) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(iso || '')) return 0;
    const ms = Date.now() - new Date(`${iso.slice(0, 10)}T00:00:00`).getTime();
    return Math.max(0, Math.floor(ms / 86400000));
  }

  function updateSidebarBadge() {
    const badge = document.querySelector('#sidebarClientWorkBadge');
    if (!badge) return;
    const count = getCards().filter(c => c.stage === 'today' || c.stage === 'waiting_pay').length;
    badge.hidden = !count;
    if (count) badge.textContent = count > 99 ? '99+' : String(count);
  }

  function ensureDialog() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'cwModal';
    document.body.appendChild(dlg);
    return dlg;
  }

  async function saveCard(payload) {
    const res = await post('/api/records', payload);
    await refresh();
    return res;
  }

  async function deleteCard(id) {
    await fetch(`/api/records/${id}`, { method: 'DELETE' });
    await refresh();
  }

  function openTaskDialog(existing = null, preset = {}) {
    const modal = ensureDialog();
    const t = existing || {};
    const clients = getClients();
    const clientDatalist = clients.map(c => `<option value="${esc(c.name)}">`).join('');
    modal.innerHTML = `<form id="cwTaskForm">
      <div class="dialog-head">
        <h2>${existing ? 'Chỉnh sửa việc khách' : 'Thêm thẻ việc khách'}</h2>
        <button type="button" id="cwCloseDlg" aria-label="Đóng">✕</button>
      </div>
      <div class="cw-form-grid">
        <label class="cw-full">Tên việc / Yêu cầu *<input name="name" required maxlength="200" value="${esc(t.name || preset.name || '')}" placeholder="VD: Dựng Video Intro 45s cho SaaS"></label>
        <label>Tên khách hàng<input name="clientName" list="cwClientSuggest" maxlength="160" value="${esc(t.clientName || preset.clientName || '')}" placeholder="John L."><datalist id="cwClientSuggest">${clientDatalist}</datalist></label>
        <label>Kênh nguồn<select name="source">${['Upwork', 'Telegram', 'ClickUp', 'Slack', 'WhatsApp', 'Ngoài'].map(s => `<option value="${s}" ${(t.source || preset.source || 'Upwork') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label>Cột trạng thái<select name="stage">${STAGES.concat([{ id: 'collected', title: '✅ Đã thu tiền' }]).map(s => `<option value="${s.id}" ${(t.stage || preset.stage || 'inbox') === s.id ? 'selected' : ''}>${s.title}</option>`).join('')}</select></label>
        <label>Deadline (nhãn giờ VN)<input name="dueLabel" maxlength="80" value="${esc(t.dueLabel || preset.dueLabel || '')}" placeholder="VD: 21:00 tối nay VN"></label>
        <label>Giá trị hợp đồng<input name="amount" type="number" min="0" value="${Number(t.amount || preset.amount || 0)}"></label>
        <label>Tiền tệ &amp; Hình thức<div class="cw-form-grid">
          <select name="currency"><option value="USD" ${(t.currency || 'USD') === 'USD' ? 'selected' : ''}>USD ($)</option><option value="VND" ${t.currency === 'VND' ? 'selected' : ''}>VND (đ)</option></select>
          <select name="payType"><option value="escrow" ${(t.payType || 'escrow') === 'escrow' ? 'selected' : ''}>Escrow Upwork</option><option value="bank" ${t.payType === 'bank' ? 'selected' : ''}>Chuyển khoản</option><option value="other" ${t.payType === 'other' ? 'selected' : ''}>Khác</option></select>
        </div></label>
        <label class="cw-full">Link chat / file / brief<input name="clientUrl" maxlength="500" value="${esc(t.clientUrl || preset.clientUrl || '')}" placeholder="https://..."></label>
        <label class="cw-full">Ghi chú<textarea name="notes" rows="2" maxlength="1000">${esc(t.notes || preset.notes || '')}</textarea></label>
      </div>
      <div class="cw-dlg-actions">
        ${existing ? '<button type="button" id="cwDeleteBtn" class="cw-danger">Xóa thẻ</button>' : '<span></span>'}
        <div class="cw-dlg-right">
          <button type="button" id="cwCancelBtn">Hủy</button>
          <button type="submit" class="primary">Lưu thẻ</button>
        </div>
      </div>
    </form>`;
    modal.showModal();
    modal.querySelector('#cwCloseDlg').onclick = () => modal.close();
    modal.querySelector('#cwCancelBtn').onclick = () => modal.close();
    modal.querySelector('#cwDeleteBtn')?.addEventListener('click', async () => {
      if (!confirm(`Xóa thẻ "${existing.name}"?`)) return;
      await deleteCard(existing.id);
      modal.close();
      render();
    });
    modal.querySelector('#cwTaskForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const stage = fd.get('stage');
      await saveCard({
        kind: 'clientTask',
        ...(existing ? { id: existing.id } : {}),
        name: String(fd.get('name') || '').trim(),
        clientName: String(fd.get('clientName') || '').trim(),
        source: String(fd.get('source') || 'Upwork'),
        stage,
        dueLabel: String(fd.get('dueLabel') || '').trim(),
        amount: Number(fd.get('amount') || 0),
        currency: String(fd.get('currency') || 'USD'),
        payType: String(fd.get('payType') || 'escrow'),
        clientUrl: String(fd.get('clientUrl') || '').trim(),
        notes: String(fd.get('notes') || '').trim(),
        ...(stage === 'waiting_pay' && !t.deliveredAt ? { deliveredAt: todayIso() } : {}),
        ...(stage === 'collected' && !t.collectedAt ? { collectedAt: todayIso() } : {}),
      });
      modal.close();
      render();
    };
  }

  function openPushToEditorDialog(card) {
    const editors = getEditors();
    if (!editors.length) {
      notice('Chưa có Editor nào bên tab Team Editor — hãy tạo 1 Editor trước nhé.');
      return;
    }
    const modal = ensureDialog();
    const td = todayIso();
    modal.innerHTML = `<form id="cwToEditorForm">
      <div class="dialog-head">
        <h2>Đẩy sang Team Editor</h2>
        <button type="button" id="cwEdClose" aria-label="Đóng">✕</button>
      </div>
      <div class="cw-form-grid">
        <label class="cw-full">Tên việc cho Editor<input name="name" required value="${esc(card.name)}"></label>
        <label>Chọn Editor<select name="editorId">${editors.map(ed => `<option value="${ed.id}">${esc(ed.name)}</option>`).join('')}</select></label>
        <label>Tiền công Editor (VNĐ)<input name="fee" type="number" min="0" step="50000" value="400000"></label>
        <label class="cw-full">Deadline giao lại cho bạn<input name="dueAt" type="datetime-local" value="${td}T20:00"></label>
      </div>
      <div class="cw-dlg-actions">
        <span></span>
        <div class="cw-dlg-right">
          <button type="button" id="cwEdCancel">Hủy</button>
          <button type="submit" class="primary">Tạo việc bên Team Editor</button>
        </div>
      </div>
    </form>`;
    modal.showModal();
    modal.querySelector('#cwEdClose').onclick = () => modal.close();
    modal.querySelector('#cwEdCancel').onclick = () => modal.close();
    modal.querySelector('#cwToEditorForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const edTask = await saveCard({
        kind: 'editorTask',
        name: String(fd.get('name') || card.name).trim(),
        editorId: Number(fd.get('editorId')),
        status: 'queued',
        format: '16:9',
        clientName: card.clientName || '',
        dueAt: String(fd.get('dueAt') || `${td}T20:00`),
        clientDue: card.dueLabel || '',
        fileUrl: card.clientUrl || '',
        notes: card.notes || '',
        fee: Number(fd.get('fee') || 0),
      });
      if (edTask?.id) {
        await saveCard({ kind: 'clientTask', id: card.id, name: card.name, editorTaskId: edTask.id });
      }
      modal.close();
      notice('Đã tạo việc sang tab Team Editor.');
      render();
    };
  }

  async function seedSampleData() {
    const td = todayIso();
    const samples = [
      { kind: 'clientTask', name: 'Cắt Reel 30s giới thiệu App mới', clientName: 'Minh Agency (UK)', source: 'Telegram', stage: 'inbox', dueLabel: 'Hẹn 18:00 ngày mai VN', amount: 120, currency: 'USD', payType: 'bank', notes: 'Mới chốt từ tin nhắn Telegram, chưa bắt đầu.' },
      { kind: 'clientTask', name: 'Highlight YouTube SaaS Demo #12', clientName: 'Agency Pulse', source: 'Upwork', stage: 'today', dueLabel: '🔥 21:00 tối nay VN', amount: 220, currency: 'USD', payType: 'escrow', notes: 'Cần gửi bản v1 trước tối.' },
      { kind: 'clientTask', name: '2 mẫu Thumbnail Podcast #12', clientName: 'Elena Studio', source: 'ClickUp', stage: 'today', dueLabel: '05:00 sáng mai VN', amount: 90, currency: 'USD', payType: 'bank', notes: 'Đợi duyệt concept màu vàng xanh.' },
      { kind: 'clientTask', name: 'Video Walkthrough Sản phẩm v2', clientName: 'John L.', source: 'Slack', stage: 'week', dueLabel: 'Thứ 6 tuần này', amount: 300, currency: 'USD', payType: 'bank', notes: 'Đã gửi bản thô, đợi khách note vòng sửa.' },
      { kind: 'clientTask', name: 'Full Podcast Edit Tập #11', clientName: 'John L.', source: 'Telegram', stage: 'waiting_pay', dueLabel: 'Đã giao', amount: 280, currency: 'USD', payType: 'bank', deliveredAt: td, notes: 'Đã gửi file final qua Drive.' },
      { kind: 'clientTask', name: 'Batch 5 Shorts TikTok tuần 49', clientName: 'Apex Media', source: 'Upwork', stage: 'waiting_pay', dueLabel: 'Đã submit Milestone', amount: 150, currency: 'USD', payType: 'escrow', deliveredAt: td, notes: 'Đợi Upwork release Escrow.' },
    ];
    for (const s of samples) await post('/api/records', s);
    await refresh();
    notice('Đã tạo dữ liệu mẫu cho bảng Việc khách (Trello).');
    render();
  }

  async function createFromInbox({ name, clientName, source, dueLabel = '', clientUrl = '', notes = '' }) {
    const card = await saveCard({
      kind: 'clientTask',
      name,
      clientName,
      source: source || 'Upwork',
      stage: 'inbox',
      dueLabel,
      clientUrl,
      notes,
      amount: 0,
      currency: 'USD',
      payType: source === 'Upwork' ? 'escrow' : 'bank',
    });
    notice(`Đã đẩy "${name}" vào cột Mới chốt bên tab Việc khách.`);
    render();
    return card;
  }

  function renderCard(c, colMeta) {
    const amt = fmtMoney(c.amount, c.currency);
    const srcCls = SRC_CLASS[c.source] || 'other';
    const dWait = c.stage === 'waiting_pay' ? daysSince(c.deliveredAt) : 0;
    const payBadge = c.stage === 'waiting_pay'
      ? (c.payType === 'escrow'
        ? '<span class="cw-pay-badge escrow">🔒 Escrow · Chờ release</span>'
        : `<span class="cw-pay-badge bank">⚠ Chờ CK${dWait ? ` · ${dWait} ngày` : ' · mới giao'}</span>`)
      : '';
    return `<article class="cw-card">
      <div class="cw-card-top">
        <span class="cw-src ${srcCls}">${esc(c.source || 'Ngoài')}</span>
        ${amt ? `<span class="cw-amt">${esc(amt)}</span>` : ''}
      </div>
      <h3 class="cw-title" data-cw-edit="${c.id}">${esc(c.name)}</h3>
      <div class="cw-meta">
        <span>👤 ${esc(c.clientName || 'Chưa ghi khách')}</span>
        ${c.dueLabel ? `<span class="cw-due">${esc(c.dueLabel)}</span>` : ''}
      </div>
      ${payBadge}
      ${c.notes ? `<p class="cw-note">${esc(c.notes)}</p>` : ''}
      <div class="cw-actions">
        ${colMeta.next ? `<button type="button" class="cw-go" data-cw-move="${c.id}" data-stage="${colMeta.next}">${colMeta.nextLabel}</button>` : ''}
        ${c.stage === 'waiting_pay' ? `<button type="button" class="cw-warn" data-cw-remind="${c.id}">💬 Nhắc TT</button>` : `<button type="button" class="cw-ed" data-cw-editor="${c.id}">✂ Giao Editor</button>`}
        <button type="button" data-cw-edit="${c.id}">Sửa</button>
      </div>
    </article>`;
  }

  function render() {
    updateSidebarBadge();
    if (view !== 'clientWork') return;
    const root = $('#content');
    if (!root) return;
    const allCards = getCards();
    const filtered = sourceFilter === 'Tất cả' ? allCards : allCards.filter(c => (c.source || 'Ngoài') === sourceFilter);
    const waitingCards = allCards.filter(c => c.stage === 'waiting_pay');
    const collectedCards = allCards.filter(c => c.stage === 'collected');
    const sumBy = (list, cur) => list.filter(x => (x.currency || 'USD') === cur).reduce((a, x) => a + (Number(x.amount) || 0), 0);
    const waitUsd = sumBy(waitingCards, 'USD');
    const waitVnd = sumBy(waitingCards, 'VND');
    const doneUsd = sumBy(collectedCards, 'USD');
    const doneVnd = sumBy(collectedCards, 'VND');
    const fmtPair = (u, v) => [u ? fmtMoney(u, 'USD') : '', v ? fmtMoney(v, 'VND') : ''].filter(Boolean).join(' + ') || '$0';

    if (!allCards.length) {
      root.innerHTML = `<div class="cw-shell">
        <div class="cw-topbar">
          <div class="cw-pills"><span class="cw-stat-chip wait">💸 Chờ thu: $0</span><span class="cw-stat-chip ok">✅ Đã thu: $0</span></div>
          <div class="cw-summary"><button type="button" class="cw-btn-primary" id="cwAddFirst">+ Thẻ việc mới</button></div>
        </div>
        <div class="cw-welcome">
          <h2>Bảng việc khách kiểu Trello (4 cột + Đợi thanh toán)</h2>
          <p>Quản lý trọn vòng đời 1 đơn hàng của khách: từ lúc mới chốt trong chat → làm hôm nay → đợi duyệt → theo dõi tiền về (Escrow / Chờ CK) rồi mới chốt vào doanh thu tháng.</p>
          <div class="cw-welcome-btns">
            <button type="button" class="cw-btn-primary" id="cwSeedBtn">Tạo dữ liệu mẫu 4 cột</button>
            <button type="button" class="cw-btn-soft" id="cwAddSecond">+ Tự tạo thẻ đầu tiên</button>
          </div>
        </div>
      </div>`;
      root.querySelector('#cwAddFirst').onclick = () => openTaskDialog();
      root.querySelector('#cwAddSecond').onclick = () => openTaskDialog();
      root.querySelector('#cwSeedBtn').onclick = async (e) => { e.target.disabled = true; await seedSampleData(); };
      return;
    }

    root.innerHTML = `<div class="cw-shell">
      <div class="cw-topbar">
        <div class="cw-pills">
          ${SOURCES.map(s => `<button type="button" class="cw-pill ${sourceFilter === s ? 'is-active' : ''}" data-cw-src="${s}">${s}</button>`).join('')}
        </div>
        <div class="cw-summary">
          <span class="cw-stat-chip wait">💸 Chờ thu (${waitingCards.length}): ${fmtPair(waitUsd, waitVnd)}</span>
          <span class="cw-stat-chip ok">✅ Đã thu (${collectedCards.length}): ${fmtPair(doneUsd, doneVnd)}</span>
          <button type="button" class="cw-btn-primary" id="cwNewBtn">+ Thẻ việc mới</button>
        </div>
      </div>

      <div class="cw-board">
        ${STAGES.map(col => {
          const items = filtered.filter(c => (c.stage || 'inbox') === col.id);
          return `<section class="cw-col ${col.id}">
            <div class="cw-col-head">
              <strong>${col.title}</strong>
              <span class="cw-col-cnt">${items.length}</span>
            </div>
            ${items.length ? items.map(c => renderCard(c, col)).join('') : '<div class="cw-empty-col">Chưa có thẻ nào ở cột này</div>'}
          </section>`;
        }).join('')}
      </div>

      <details class="cw-collected">
        <summary>
          <span>✅ Đã thu tiền (${collectedCards.length} việc · Tổng: ${fmtPair(doneUsd, doneVnd)})</span>
          <span>Mở xem ▾</span>
        </summary>
        <div class="cw-collected-list">
          ${collectedCards.length ? collectedCards.map(c => `<div class="cw-collected-row">
            <div><strong>${esc(c.name)}</strong> · ${esc(c.clientName || '')} (${esc(c.source || '')})</div>
            <div><strong>${fmtMoney(c.amount, c.currency) || '—'}</strong> · <button type="button" class="cw-btn-soft" data-cw-edit="${c.id}">Xem / Sửa</button></div>
          </div>`).join('') : '<p class="hint">Chưa có việc nào chốt thu tiền.</p>'}
        </div>
      </details>
    </div>`;

    root.querySelector('#cwNewBtn').onclick = () => openTaskDialog();
    root.querySelectorAll('[data-cw-src]').forEach(b => b.onclick = () => { sourceFilter = b.dataset.cwSrc; render(); });
    root.querySelectorAll('[data-cw-edit]').forEach(el => el.onclick = () => {
      const card = allCards.find(c => c.id === Number(el.dataset.cwEdit));
      if (card) openTaskDialog(card);
    });
    root.querySelectorAll('[data-cw-move]').forEach(b => b.onclick = async () => {
      const card = allCards.find(c => c.id === Number(b.dataset.cwMove));
      if (!card) return;
      const nextStage = b.dataset.stage;
      await saveCard({
        kind: 'clientTask',
        id: card.id,
        name: card.name,
        stage: nextStage,
        ...(nextStage === 'waiting_pay' ? { deliveredAt: todayIso() } : {}),
        ...(nextStage === 'collected' ? { collectedAt: todayIso() } : {}),
      });
      render();
    });
    root.querySelectorAll('[data-cw-editor]').forEach(b => b.onclick = () => {
      const card = allCards.find(c => c.id === Number(b.dataset.cwEditor));
      if (card) openPushToEditorDialog(card);
    });
    root.querySelectorAll('[data-cw-remind]').forEach(b => b.onclick = async () => {
      const card = allCards.find(c => c.id === Number(b.dataset.cwRemind));
      if (!card) return;
      const msg = card.payType === 'escrow'
        ? `Hi ${card.clientName || 'there'}, just checking in—the final files for "${card.name}" are submitted. Let me know once you've had a chance to review and release the milestone!`
        : `Hi ${card.clientName || 'there'}, hope you liked the final files for "${card.name}"! Whenever convenient, could you help process the payment (${fmtMoney(card.amount, card.currency) || 'agreed fee'})? Thank you!`;
      try { await navigator.clipboard.writeText(msg); notice('Đã copy mẫu tin nhắn nhắc thanh toán.'); } catch { notice(msg); }
    });
  }

  function syncIfIdle() {
    updateSidebarBadge();
    if (view !== 'clientWork') return;
    const ae = document.activeElement;
    if (ae && (ae.matches('input,textarea,select') || $('#cwModal')?.open)) return;
    render();
  }

  return { mount: render, render, syncIfIdle, updateBadge: updateSidebarBadge, createFromInbox };
})();
