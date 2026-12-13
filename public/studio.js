/* Proposal Studio v48 · Native Desktop UI (CSP-safe, ChatGPT Toolkit + Offline Translation + SQLite Archive) */
const Studio = (() => {
  const SHARED_HIDDEN_KEY = 'freelanceDesk.studioLibraryHidden.v1';
  const DRAFT_KEY = 'freelanceDesk.desktopStudioDraft.v1';
  const RULES_KEY = 'freelanceDesk.desktopFrameworkRules.v1';
  const AUTO_TR_KEY = 'freelanceDesk.desktopAutoTranslate.v1';

  const outcomes = {
    pending: 'Đang chờ kết quả',
    won: 'Có hợp đồng',
    lost: 'Không có hợp đồng',
    no_reply: 'Không phản hồi',
  };

  let dock = null;
  let mounted = false;
  let pendingJob = null;
  let currentJobId = null;
  let currentJobName = '';
  let selectedRefs = [];
  let librarySelection = {mode: 'auto', selected: [], excluded: [], pinned: []};
  let manualRefMode = false;
  let aiReview = null;
  let activeSelection = null;
  const rewriteUndoStack = [];
  let autoTranslate = true;
  let translateTimer = null;
  let translateSeq = 0;
  let activeTask = null;
  let pollTimer = null;
  let archiveState = {filter: 'all', search: '', limit: 25, cleanupOpen: false, cleanupScope: 'lost_no_reply', confirmDeleteId: null, statusMsg: '', undoItems: []};

  try {
    const savedTr = localStorage.getItem(AUTO_TR_KEY);
    if (savedTr === '0') autoTranslate = false;
  } catch {}

  const el = id => document.getElementById(id);

  function getHiddenLibIds() {
    try {
      const arr = JSON.parse(localStorage.getItem(SHARED_HIDDEN_KEY) || '[]');
      return new Set(Array.isArray(arr) ? arr.map(String) : []);
    } catch { return new Set(); }
  }
  function addHiddenLibId(id) {
    try {
      const s = getHiddenLibIds();
      s.add(String(id));
      localStorage.setItem(SHARED_HIDDEN_KEY, JSON.stringify([...s]));
    } catch {}
  }
  function removeHiddenLibId(id) {
    try {
      const s = getHiddenLibIds();
      s.delete(String(id));
      localStorage.setItem(SHARED_HIDDEN_KEY, JSON.stringify([...s]));
    } catch {}
  }

  function studioNotice(msg) {
    const n = el('psNotice');
    if (n) n.textContent = msg || '';
  }

  function loadRules() {
    const def = {ruleDirect: true, ruleLength: true, ruleNoHype: true, ruleCta: true};
    try {
      const saved = JSON.parse(localStorage.getItem(RULES_KEY) || 'null');
      return saved && typeof saved === 'object' ? {...def, ...saved} : def;
    } catch { return def; }
  }

  function saveRules(map) {
    try { localStorage.setItem(RULES_KEY, JSON.stringify(map)); } catch {}
  }

  function defaultSignature() {
    return (typeof config === 'object' && config?.profile?.name?.trim()) || 'Trang Tran';
  }

  function renderBackdropHtml(text) {
    const safe = esc(text || '');
    const marked = safe.replace(/\[[^\]\n]+\]/g, m => '<mark class="ph-mark">' + m + '</mark>');
    return marked + (safe.endsWith('\n') ? ' ' : '');
  }

  function syncHighlight(field, backdrop) {
    if (!field || !backdrop) return;
    backdrop.innerHTML = renderBackdropHtml(field.value);
    backdrop.scrollTop = field.scrollTop;
  }

  function syncAllHighlights() {
    syncHighlight(el('psEn'), el('psEnBackdrop'));
    syncHighlight(el('psVi'), el('psViBackdrop'));
  }

  function deriveJobTitle() {
    if (currentJobName) return currentJobName;
    const raw = (el('psJob')?.value || '').trim();
    const first = (raw.split(/\r?\n/)[0] || '').trim();
    if (!first) return 'Job nhập thủ công';
    return first.length > 56 ? first.slice(0, 55) + '…' : first;
  }

  function sentences(text) {
    return String(text || '').trim().split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
  }

  function persistDraft() {
    if (!mounted) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        job: el('psJob')?.value || '',
        en: el('psEn')?.value || '',
        vi: el('psVi')?.value || '',
        tone: el('psTone')?.value || 'direct',
        aiSource: el('psAiSource')?.value || 'bridge',
        jobId: currentJobId,
        jobName: currentJobName,
        selectedRefs,
        librarySelection,
        manualRefMode,
        aiReview,
        signature: el('psSigPreview')?.textContent || defaultSignature(),
      }));
    } catch {}
  }

  function assess(markClean = true) {
    const jobEl = el('psJob');
    const enEl = el('psEn');
    if (!jobEl || !enEl) return;

    const draftText = enEl.value.trim();
    const draftSentences = sentences(enEl.value);
    const words = draftText ? draftText.split(/\s+/).filter(Boolean).length : 0;
    const placeholders = draftText.match(/\[[^\]]+\]/g) || [];
    const uniquePlaceholders = [...new Set(placeholders)];
    const hasPortfolio = /https?:\/\/|youtu\.be|vimeo|behance|drive\.google/i.test(draftText);
    const hasCliche = /dear hiring manager|to whom it may concern|i am writing to apply|i saw your job posting/i.test(draftText);
    const hasEmDash = draftText.includes('—');
    const hasHype = /\b(100\+|1000\+|guarantee(?:d)?|best in the world|always viral|100% success)\b/i.test(draftText);
    const ctaLine = draftSentences.filter(line => line.endsWith('?') || /discuss|get started|sample|send me|timeline|hear more/i.test(line)).at(-1);
    const rulesMap = loadRules();
    const lengthOk = words >= 60 && words <= 180;

    // Score prefers ChatGPT / API critique when present, otherwise deterministic readiness estimate
    let score = 0;
    if (draftText) {
      if (aiReview && typeof aiReview.score === 'number') {
        score = Math.max(0, Math.min(100, Math.round(aiReview.score)));
      } else {
        const checks = [
          !rulesMap.ruleDirect || !hasCliche,
          !rulesMap.ruleLength || lengthOk,
          !rulesMap.ruleNoHype || !hasHype,
          !hasEmDash,
          placeholders.length === 0,
          !rulesMap.ruleCta || Boolean(ctaLine),
        ];
        score = Math.round(45 + 55 * (checks.filter(Boolean).length / checks.length));
      }
    }

    const scoreEl = el('psScore');
    const pillEl = el('psScorePill');
    if (scoreEl) scoreEl.textContent = draftText ? String(score) : '—';
    if (pillEl) pillEl.className = 'ps-score-pill' + (!draftText ? ' is-mid' : score >= 80 ? '' : score >= 60 ? ' is-mid' : ' is-low');

    const covEl = el('psCoverage');
    if (covEl) {
      if (!draftText) {
        covEl.textContent = 'Nhập mô tả job rồi bấm Viết thư báo giá để gửi sang ChatGPT.';
      } else if (aiReview?.summary) {
        covEl.textContent = aiReview.summary;
      } else {
        const quickNotes = [];
        if (hasEmDash) quickNotes.push('Có dấu gạch ngang dài "—" dễ lộ AI.');
        if (hasCliche) quickNotes.push('Mở đầu còn rào đón.');
        if (!quickNotes.length) quickNotes.push('Sẵn sàng rà lỗi hoặc bấm Đánh giá lại để AI góp ý sâu.');
        covEl.textContent = quickNotes.join(' ');
      }
    }

    const jumpBtn = el('psJumpPlaceholder');
    if (jumpBtn) {
      if (placeholders.length) {
        jumpBtn.hidden = false;
        jumpBtn.innerHTML = `! Còn ${placeholders.length} ngoặc […] <span>· Bấm để nhảy</span>`;
      } else {
        jumpBtn.hidden = true;
      }
    }

    const portChip = el('psChipPortfolio');
    if (portChip) {
      if (draftText && !hasPortfolio) {
        portChip.hidden = false;
        portChip.textContent = '! Chưa có link mẫu';
      } else {
        portChip.hidden = true;
      }
    }

    const lenChip = el('psTierLength');
    if (lenChip) {
      lenChip.textContent = lengthOk ? `${words} từ · Đạt` : words < 60 ? `${words} từ · Hơi ngắn` : `${words} từ · Hơi dài`;
      lenChip.className = 'ps-chip ' + (lengthOk ? 'ok' : 'warn');
    }

    const readyChip = el('psReadyPill');
    if (readyChip) {
      readyChip.hidden = !(draftText && placeholders.length === 0 && hasPortfolio && !hasCliche && !hasEmDash);
    }

    const confirmList = el('psConfirmList');
    if (confirmList) {
      const items = [];
      if (Array.isArray(aiReview?.suggestions)) {
        for (const s of aiReview.suggestions) {
          if (typeof s === 'string' && s.trim()) items.push(s.trim());
        }
      }
      if (uniquePlaceholders.length) items.push('Điền vào các ngoặc: ' + uniquePlaceholders.join(', '));
      if (!hasPortfolio && draftText) items.push('Gắn 1–2 link portfolio cùng thể loại.');
      if (hasEmDash) items.push('Thay dấu "—" bằng dấu phẩy hoặc tách câu ngắn.');
      if (!items.length) items.push('Kiểm tra lại Rate / thời gian bàn giao theo file thật.');
      confirmList.replaceChildren(...items.map(t => {
        const li = document.createElement('li');
        li.textContent = t;
        return li;
      }));
    }
    const nextQ = el('psNextQuestion');
    if (nextQ) nextQ.textContent = ctaLine ? 'Câu kết CTA hiện dùng: ' + ctaLine : 'Chưa có câu hỏi / CTA cuối thư.';

    if (markClean && el('psReviewStatus')) el('psReviewStatus').hidden = true;
    syncAllHighlights();
  }

  async function translateEnToVi(forceNotice = false) {
    const enVal = (el('psEn')?.value || '').trim();
    if (!enVal) {
      if (el('psVi')) el('psVi').value = '';
      syncAllHighlights();
      return;
    }
    const seq = ++translateSeq;
    const btn = el('psTranslateNow');
    if (btn) btn.disabled = true;
    try {
      const res = await post('/api/translate', {text: el('psEn').value});
      if (seq !== translateSeq) return;
      if (res.offline && typeof res.translated === 'string') {
        el('psVi').value = res.translated;
        syncAllHighlights();
        persistDraft();
        if (forceNotice) studioNotice('Đã dịch sang Tiếng Việt (offline).');
      } else if (forceNotice && res.reason) {
        studioNotice(res.reason);
      }
    } catch (err) {
      if (forceNotice) studioNotice(err.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function scheduleAutoTranslate() {
    if (!autoTranslate) return;
    clearTimeout(translateTimer);
    translateTimer = setTimeout(() => translateEnToVi(false), 680);
  }

  function renderBridgeState() {
    const box = el('psBridgeBox');
    const txt = el('psBridgeText');
    if (!box || !txt) return;
    if (!activeTask) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const label = activeTask.mode === 'rewrite' ? 'Sửa đoạn' : activeTask.mode === 'review' ? 'Đánh giá lại' : 'Viết thư báo giá';
    txt.textContent = `Đang chờ "${label}" từ ChatGPT Toolkit · Mở Extension bấm Làm mới → Đưa yêu cầu vào ChatGPT, hoặc bấm Copy yêu cầu để Ctrl+V thẳng vào ChatGPT.`;
  }

  function applyTaskResult(task) {
    const parsed = task.parsed || {};
    const mode = task.mode || 'generate';
    if (mode === 'rewrite') {
      const rep = (parsed.replacement || task.answer || '').trim();
      if (!rep || !activeSelection) {
        studioNotice('Chưa áp dụng được đoạn sửa. Thử bôi đen lại đoạn cần sửa.');
        return;
      }
      const {field, lang, start, end} = activeSelection;
      rewriteUndoStack.push({en: el('psEn').value, vi: el('psVi').value});
      if (rewriteUndoStack.length > 10) rewriteUndoStack.shift();
      if (el('psUndoRewrite')) el('psUndoRewrite').hidden = false;
      field.value = field.value.slice(0, start) + rep + field.value.slice(end);
      activeSelection = {field, lang, start, end: start + rep.length, text: rep};
      renderInlineRewrite();
      syncAllHighlights();
      persistDraft();
      assess();
      if (lang === 'en' && autoTranslate) translateEnToVi(false);
      studioNotice('Đã cập nhật đoạn bôi đen từ ChatGPT.');
      return;
    }

    if (mode === 'review') {
      aiReview = {
        score: typeof parsed.score === 'number' ? parsed.score : aiReview?.score ?? null,
        summary: parsed.summary || '',
        suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
      };
      persistDraft();
      assess();
      studioNotice('Đã cập nhật điểm & nhận xét từ ChatGPT.');
      return;
    }

    // Generate proposal
    const body = (parsed.body || task.answer || '').trim();
    if (body) {
      if (el('psEn').value !== body) {
        rewriteUndoStack.push({en: el('psEn').value, vi: el('psVi').value});
        if (rewriteUndoStack.length > 10) rewriteUndoStack.shift();
        if (el('psUndoRewrite')) el('psUndoRewrite').hidden = false;
      }
      el('psEn').value = body;
      if (typeof parsed.score === 'number' || parsed.summary) {
        aiReview = {
          score: typeof parsed.score === 'number' ? parsed.score : null,
          summary: parsed.summary || '',
          suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
        };
      } else {
        aiReview = null;
      }
      persistDraft();
      assess();
      if (autoTranslate) translateEnToVi(false);
      studioNotice('Đã nhận thư & đánh giá từ ChatGPT' + (autoTranslate ? ', đang dịch Tiếng Việt…' : '.'));
    }
  }

  async function checkActiveTask(manual = false) {
    if (!activeTask) return;
    try {
      const latest = await api('/api/chatgpt/tasks/' + encodeURIComponent(activeTask.id));
      if (latest.status === 'ready') {
        clearInterval(pollTimer);
        pollTimer = null;
        const finished = {...activeTask, ...latest};
        activeTask = null;
        renderBridgeState();
        applyTaskResult(finished);
      } else if (latest.status === 'cancelled') {
        clearInterval(pollTimer);
        pollTimer = null;
        activeTask = null;
        renderBridgeState();
      } else if (manual) {
        studioNotice('ChatGPT chưa trả kết quả về app — kiểm tra Extension nhé.');
      }
    } catch (err) {
      if (manual) studioNotice(err.message);
    }
  }

  async function sendToChatGPT(mode, extra = {}) {
    const jobText = (el('psJob')?.value || '').trim();
    if (mode !== 'rewrite' && !jobText) {
      el('psJob')?.focus();
      return studioNotice('Nhập mô tả job trước.');
    }
    const payload = {
      studioDirect: true,
      mode,
      requirements: jobText,
      tone: el('psTone')?.value || 'direct',
      frameworkRules: loadRules(),
      signature: el('psSigPreview')?.textContent?.trim() || defaultSignature(),
      currentDraft: el('psEn')?.value || '',
      selectedTemplateIds: manualRefMode ? librarySelection.selected : null,
      hiddenTemplateIds: [...getHiddenLibIds()],
      connectedTemplates: manualRefMode && selectedRefs.length ? selectedRefs : undefined,
      ...extra,
    };
    try {
      const task = await post('/api/chatgpt/tasks', payload);
      activeTask = {id: task.id, mode, prompt: task.prompt || ''};
      renderBridgeState();
      clearInterval(pollTimer);
      pollTimer = setInterval(() => checkActiveTask(false), 1600);
      studioNotice('Đã tạo yêu cầu ChatGPT — mở Extension để Gửi & Lấy kết quả.');
    } catch (err) {
      studioNotice(err.message);
    }
  }

  async function runDirectApi(mode, extra = {}) {
    const jobText = (el('psJob')?.value || '').trim();
    if (mode !== 'rewrite' && !jobText) {
      el('psJob')?.focus();
      return studioNotice('Nhập mô tả job trước.');
    }
    try {
      if (mode === 'review') {
        studioNotice('Đang chấm điểm bằng AI…');
        const res = await post('/api/ai/review', {
          body: el('psEn').value,
          requirements: jobText,
          jobId: currentJobId ? String(currentJobId) : '',
        });
        const rev = res.review || {};
        aiReview = {score: rev.score ?? null, summary: rev.summary || '', suggestions: rev.suggestions || rev.weaknesses || []};
        persistDraft();
        assess();
        studioNotice('Đã cập nhật đánh giá AI.');
        return;
      }
      if (mode === 'rewrite') {
        studioNotice('Đang sửa đoạn bằng AI…');
        const res = await post('/api/ai/proposal', {
          requirements: jobText,
          language: extra.paragraphLang === 'vi' ? 'Vietnamese' : 'English',
          instructions: extra.revisionRequest,
          existingDraft: el('psEn').value,
          selectedParagraph: extra.selectedParagraph,
          rewriteParagraph: true,
        });
        applyTaskResult({mode: 'rewrite', parsed: {replacement: res.body}});
        return;
      }
      studioNotice('Đang viết thư bằng AI…');
      const res = await post('/api/ai/proposal', {
        requirements: jobText,
        jobId: currentJobId ? String(currentJobId) : '',
        language: 'English',
        signature: el('psSigPreview')?.textContent?.trim() || defaultSignature(),
        referenceLibrary: librarySelection,
        referenceTemplates: selectedRefs.map(r => r.body).filter(Boolean),
      });
      applyTaskResult({mode: 'generate', parsed: {body: res.body}});
    } catch (err) {
      studioNotice(err.message);
    }
  }

  function triggerAI(mode, extra = {}) {
    const useApi = Boolean(config?.aiConfigured && el('psAiSource')?.value === 'api');
    if (useApi) return runDirectApi(mode, extra);
    return sendToChatGPT(mode, extra);
  }

  function renderInlineRewrite() {
    const preview = el('psRewritePreview');
    const pill = el('psRewriteLang');
    const inst = el('psRewriteInput');
    const btn = el('psRewriteApply');
    const chips = [...document.querySelectorAll('[data-ps-preset]')];
    if (!preview || !pill || !inst || !btn) return;
    if (!activeSelection) {
      preview.textContent = 'Bôi đen một đoạn bên Tiếng Anh hoặc Tiếng Việt để tự hiện vào đây.';
      preview.classList.add('is-empty');
      pill.textContent = 'Chưa chọn';
      pill.className = 'ps-lang-pill idle';
      chips.forEach(c => { c.disabled = true; });
      inst.disabled = true;
      btn.disabled = true;
      return;
    }
    const clean = activeSelection.text.trim();
    const words = clean.split(/\s+/).filter(Boolean).length;
    preview.textContent = clean;
    preview.classList.remove('is-empty');
    pill.textContent = (activeSelection.lang === 'en' ? 'EN' : 'VI') + ' · ' + words + ' từ';
    pill.className = 'ps-lang-pill ' + activeSelection.lang;
    chips.forEach(c => { c.disabled = false; });
    inst.disabled = false;
    btn.disabled = false;
  }

  function syncSelection(field) {
    const enEl = el('psEn');
    const viEl = el('psVi');
    if (field !== enEl && field !== viEl) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const raw = field.value.slice(start, end);
    if (end <= start || raw.trim().length < 3) {
      if (activeSelection?.field === field) {
        activeSelection = null;
        renderInlineRewrite();
      }
      return;
    }
    activeSelection = {field, lang: field === enEl ? 'en' : 'vi', start, end, text: raw};
    renderInlineRewrite();
  }

  function renderReferenceState() {
    const refEl = el('psRefNote');
    if (!refEl) return;
    if (!manualRefMode || !selectedRefs.length) {
      refEl.hidden = true;
      refEl.textContent = '';
      return;
    }
    refEl.hidden = false;
    if (selectedRefs.length === 1) {
      const name = selectedRefs[0].name || '';
      refEl.textContent = 'Theo mẫu: ' + (name.length > 44 ? name.slice(0, 43) + '…' : name);
    } else {
      refEl.textContent = 'Đã chọn ' + selectedRefs.length + ' mẫu tham khảo';
    }
  }

  function openFrameworkDialog() {
    let d = el('psFrameworkDialog');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'psFrameworkDialog';
      d.className = 'ps-fw-dialog';
      d.innerHTML = `<form method="dialog">
        <h2>Khung thư &amp; nguyên tắc viết</h2>
        <p class="hint">AI luôn bám theo bộ khung 6 phần + luật Anti-AI slop (cấm từ sáo, cấm dấu —, câu ngắn tự nhiên) mỗi lần viết thư.</p>
        <div class="ps-fw-parts">
          <div class="ps-fw-part"><strong>1. Opening</strong>Đi thẳng vào bài toán kỹ thuật, không khen rào đón.</div>
          <div class="ps-fw-part"><strong>2. Hiểu yêu cầu</strong>Nhắc 1–2 đầu việc cốt lõi khách nêu.</div>
          <div class="ps-fw-part"><strong>3. Quy trình &amp; năng lực</strong>Cách xử lý thực tế khớp hồ sơ thật.</div>
          <div class="ps-fw-part"><strong>4. Portfolio</strong>1–2 mẫu cùng thể loại hoặc [Portfolio 1].</div>
          <div class="ps-fw-part"><strong>5. Đề nghị cụ thể</strong>[Time] · $[Price] · phần mềm đang dùng.</div>
          <div class="ps-fw-part"><strong>6. CTA kết</strong>1 câu hỏi ngắn mời gửi footage / deadline.</div>
        </div>
        <div class="ps-fw-rules">
          <label class="ps-fw-rule"><input type="checkbox" id="psRuleDirect"><div>Mở đầu đi thẳng, bỏ kiểu thư xin việc<small>Chặn câu rào đón “I saw your job posting / I understand how important it is”.</small></div></label>
          <label class="ps-fw-rule"><input type="checkbox" id="psRuleLength"><div>Ngắn gọn trong khoảng 60–180 từ<small>Job đơn giản rút gọn 3–5 câu (~50–90 từ).</small></div></label>
          <label class="ps-fw-rule"><input type="checkbox" id="psRuleNoHype"><div>Không phóng đại số liệu hay hứa chắc kết quả<small>Cấm 100+, 1000+, guarantee, always viral.</small></div></label>
          <label class="ps-fw-rule"><input type="checkbox" id="psRuleCta"><div>Kết thúc bằng câu hỏi mở tự nhiên<small>Dễ trả lời tiếp, không thúc ép thuê.</small></div></label>
        </div>
        <div class="dialog-actions"><button class="primary" value="close">Xong &amp; áp dụng</button></div>
      </form>`;
      document.body.append(d);
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
      d.querySelector('form').onsubmit = () => {
        saveRules({
          ruleDirect: el('psRuleDirect').checked,
          ruleLength: el('psRuleLength').checked,
          ruleNoHype: el('psRuleNoHype').checked,
          ruleCta: el('psRuleCta').checked,
        });
        assess();
        studioNotice('Đã lưu khung & nguyên tắc.');
      };
    }
    const r = loadRules();
    el('psRuleDirect').checked = r.ruleDirect;
    el('psRuleLength').checked = r.ruleLength;
    el('psRuleNoHype').checked = r.ruleNoHype;
    el('psRuleCta').checked = r.ruleCta;
    d.showModal();
  }

  function applySignatureTo(text, closing, name) {
    const marker = '\n' + closing + '\n';
    const alt = '\nBest regards,\n';
    const val = String(text || '').trim();
    if (closing === 'Best,' && val.includes(alt)) {
      return val.slice(0, val.lastIndexOf(alt)) + '\n\nBest,\n' + name;
    }
    const idx = val.lastIndexOf(marker);
    if (idx >= 0) return val.slice(0, idx + marker.length) + name;
    return val ? val + '\n\n' + closing + '\n' + name : '';
  }

  function openSignatureDialog() {
    let d = el('psSignatureDialog');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'psSignatureDialog';
      d.className = 'ps-small-dialog';
      d.innerHTML = `<form method="dialog">
        <h2>Tùy chỉnh tên ký thư</h2>
        <label>Tên ký thư<input id="psSigInput" maxlength="80" required></label>
        <div class="dialog-actions"><button value="cancel" formnovalidate>Hủy</button><button class="primary" value="apply">Áp dụng</button></div>
      </form>`;
      document.body.append(d);
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
      d.querySelector('form').onsubmit = e => {
        if (e.submitter?.value !== 'apply') return;
        const name = el('psSigInput').value.trim();
        if (!name) { e.preventDefault(); return; }
        el('psSigPreview').textContent = name;
        if (el('psEn').value.trim()) el('psEn').value = applySignatureTo(el('psEn').value, 'Best,', name);
        if (el('psVi').value.trim()) el('psVi').value = applySignatureTo(el('psVi').value, 'Trân trọng,', name);
        persistDraft();
        assess();
        studioNotice('Đã cập nhật tên ký thư.');
      };
    }
    el('psSigInput').value = el('psSigPreview')?.textContent?.trim() || defaultSignature();
    d.showModal();
  }

  function openLibraryDialog() {
    let d = el('psLibraryDialog');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'psLibraryDialog';
      d.className = 'ps-dialog';
      document.body.append(d);
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
    }
    let query = '', source = 'curated', limit = 30, adding = false, confirmDelId = null, banner = null;

    function paint() {
      const refs = TemplateLibrary.entries(records);
      const hidden = getHiddenLibIds();
      const hiddenCount = refs.filter(r => r.source === 'sentproposal' && hidden.has(r.id)).length;
      const curatedCount = refs.filter(r => (r.source === 'template' || r.outcome === 'won') && !hidden.has(r.id)).length;
      const picked = new Set((librarySelection.selected || []).filter(id => !hidden.has(id)));
      const pinned = new Set(librarySelection.pinned || []);
      const manual = picked.size > 0;
      const filtered = refs.filter(r => {
        const isHid = r.source === 'sentproposal' && hidden.has(r.id);
        const matchSrc = source === 'curated' ? (r.source === 'template' || r.outcome === 'won') && !isHid
          : source === 'won' ? r.outcome === 'won' && !isHid
          : source === 'all' ? !isHid
          : source === 'hidden' ? isHid
          : source === 'sentproposal' ? true
          : r.source === source;
        return matchSrc && (r.name + ' ' + r.body).toLowerCase().includes(query.toLowerCase());
      });
      const opts = [
        ['curated', 'Mẫu chuẩn & Có hợp đồng'],
        ['all', `Tất cả nguồn (${refs.filter(r => !(r.source === 'sentproposal' && hidden.has(r.id))).length})`],
        ['template', 'Chỉ mẫu lưu riêng'],
        ['won', 'Chỉ thư có hợp đồng'],
        ['sentproposal', 'Tất cả thư đã gửi'],
      ];
      if (hiddenCount) opts.push(['hidden', `Đã bỏ khỏi kho (${hiddenCount})`]);

      d.innerHTML = `<div class="ps-dialog-head">
        <div>
          <span class="eyebrow">KHO MẪU · TINH GỌN THEO MẪU TỦ</span>
          <h2>Kho mẫu tham khảo <small>${filtered.length}</small></h2>
          <p>Mặc định chỉ hiện <strong>Mẫu riêng &amp; Thư có hợp đồng</strong> · Không tích = AI tự chọn.</p>
        </div>
        <button type="button" id="psLibClose" class="ps-dialog-close" aria-label="Đóng">×</button>
      </div>
      <div class="ps-lib-grid">
        <section>
          <div class="ps-lib-search">
            <input id="psLibSearch" placeholder="Tìm tên hoặc nội dung mẫu…" value="${esc(query)}">
            <select id="psLibSource">${opts.map(([k, v]) => `<option value="${k}" ${k === source ? 'selected' : ''}>${v}</option>`).join('')}</select>
            <button type="button" id="psLibToggleAdd" class="primary">${adding ? 'Đóng' : '+ Thêm mẫu'}</button>
          </div>
          ${banner ? `<div class="ps-lib-banner" role="status"><span>${esc(banner.text)}</span>${banner.restoreId ? `<button type="button" data-ps-restore="${esc(banner.restoreId)}">↺ Hoàn tác</button>` : ''}</div>` : ''}
          ${adding ? `<div class="ps-add-card">
            <label>Tên mẫu<input id="psExtName" maxlength="1000" placeholder="Ví dụ: Mẫu mở đầu Video YouTube"></label>
            <label>Nội dung thư<textarea id="psExtBody" placeholder="Dán mẫu tiếng Anh vào đây…"></textarea></label>
            <div class="dialog-actions"><button type="button" id="psExtCancel">Hủy</button><button type="button" id="psExtSave" class="primary">Lưu vào kho</button></div>
          </div>` : ''}
          <div class="ps-lib-list">
            ${filtered.slice(0, limit).map(r => {
              const isHid = r.source === 'sentproposal' && hidden.has(r.id);
              const isConf = confirmDelId === r.sourceId;
              return `<article class="ps-lib-card ${picked.has(r.id) ? 'is-picked' : ''} ${isHid ? 'is-hidden' : ''}">
                <div class="ps-lib-top">
                  <div>
                    <h3>${esc(r.name)}</h3>
                    <div class="ps-lib-tags">
                      <span class="ps-lib-tag ${r.source === 'sentproposal' ? 'sent' : 'custom'}">${r.source === 'sentproposal' ? 'Thư đã gửi' : 'Mẫu lưu riêng'}</span>
                      ${r.outcome === 'won' ? '<span class="ps-lib-tag won">✓ Có hợp đồng</span>' : ''}
                      ${isHid ? '<span class="ps-lib-tag muted">Đã bỏ khỏi kho</span>' : ''}
                    </div>
                  </div>
                  <div class="ps-lib-actions">
                    ${isHid
                      ? `<button type="button" class="ps-btn-restore" data-ps-restore="${esc(r.id)}">+ Đưa lại kho</button>`
                      : `<label class="ps-check-pill"><input type="checkbox" data-ps-use="${esc(r.id)}" ${picked.has(r.id) ? 'checked' : ''}>Chọn</label>
                         <button type="button" data-ps-pin="${esc(r.id)}">${pinned.has(r.id) ? '★ Ghim' : '☆ Ghim'}</button>
                         ${r.source === 'sentproposal'
                           ? `<button type="button" class="ps-btn-hide" data-ps-hide="${esc(r.id)}" data-ps-name="${esc(r.name)}">Bỏ khỏi kho</button>`
                           : (isConf
                             ? `<button type="button" class="ps-btn-del-confirm" data-ps-del-confirm="${r.sourceId}">Xác nhận xóa</button><button type="button" id="psLibDelCancel">Hủy</button>`
                             : `<button type="button" class="ps-btn-del" data-ps-del="${r.sourceId}">Xóa</button>`)}`}
                  </div>
                </div>
                <details><summary>Xem nội dung</summary><p>${esc(r.body)}</p></details>
              </article>`;
            }).join('') || '<p class="hint">Chưa có mẫu phù hợp. Bấm “+ Thêm mẫu” hoặc đổi bộ lọc nguồn.</p>'}
            ${filtered.length > limit ? '<button type="button" id="psLibMore">Xem thêm mẫu</button>' : ''}
          </div>
        </section>
        <div class="ps-lib-side" role="complementary">
          <span class="eyebrow">ÁP DỤNG CHO JOB HIỆN TẠI</span>
          <h3>${manual ? `Đang chọn ${picked.size} mẫu` : `AI tự chọn từ ${curatedCount} mẫu chuẩn`}</h3>
          <p>${manual ? 'ChatGPT sẽ ưu tiên bám sát các mẫu bạn đã chọn.' : 'Tự lọc từ mẫu lưu riêng & thư có hợp đồng.'}</p>
          <div class="ps-lib-job-box"><span>JOB ĐANG SOẠN</span><strong>${esc(deriveJobTitle())}</strong></div>
          <div class="ps-lib-foot">
            ${manual ? '<button type="button" id="psLibClear">Bỏ chọn hết (về tự động)</button>' : ''}
            <button type="button" id="psLibApply" class="primary">Áp dụng &amp; viết thư</button>
          </div>
        </div>
      </div>`;

      el('psLibClose').onclick = () => d.close();
      el('psLibSearch').oninput = e => {
        query = e.target.value;
        const pos = e.target.selectionStart;
        paint();
        el('psLibSearch').focus();
        el('psLibSearch').setSelectionRange(pos, pos);
      };
      el('psLibSource').onchange = e => { source = e.target.value; confirmDelId = null; banner = null; paint(); };
      if (el('psLibMore')) el('psLibMore').onclick = () => { limit += 30; paint(); };
      el('psLibToggleAdd').onclick = () => { adding = !adding; paint(); };
      if (el('psExtCancel')) el('psExtCancel').onclick = () => { adding = false; paint(); };
      if (el('psExtSave')) el('psExtSave').onclick = async () => {
        const name = el('psExtName').value.trim();
        const body = el('psExtBody').value.trim();
        if (!name || !body) return;
        await post('/api/records', {kind: 'template', name, body});
        adding = false;
        await refresh();
        paint();
      };
      if (el('psLibClear')) el('psLibClear').onclick = () => {
        librarySelection = {mode: 'auto', selected: [], excluded: [...getHiddenLibIds()], pinned: librarySelection.pinned || []};
        manualRefMode = false;
        selectedRefs = [];
        renderReferenceState();
        persistDraft();
        paint();
      };
      d.querySelectorAll('[data-ps-use]').forEach(cb => cb.onchange = () => {
        const set = new Set(librarySelection.selected || []);
        if (cb.checked) set.add(cb.dataset.psUse);
        else set.delete(cb.dataset.psUse);
        librarySelection.selected = [...set];
        librarySelection.mode = set.size ? 'manual' : 'auto';
        paint();
      });
      d.querySelectorAll('[data-ps-pin]').forEach(btn => btn.onclick = () => {
        const set = new Set(librarySelection.pinned || []);
        const id = btn.dataset.psPin;
        if (set.has(id)) set.delete(id);
        else set.add(id);
        librarySelection.pinned = [...set];
        paint();
      });
      d.querySelectorAll('[data-ps-hide]').forEach(btn => btn.onclick = () => {
        const id = btn.dataset.psHide;
        const name = btn.dataset.psName || 'thư đã gửi';
        addHiddenLibId(id);
        librarySelection.selected = (librarySelection.selected || []).filter(v => v !== id);
        librarySelection.pinned = (librarySelection.pinned || []).filter(v => v !== id);
        banner = {text: `Đã bỏ “${name}” khỏi Kho mẫu (vẫn giữ ở Thư đã gửi).`, restoreId: id};
        paint();
      });
      d.querySelectorAll('[data-ps-restore]').forEach(btn => btn.onclick = () => {
        removeHiddenLibId(btn.dataset.psRestore);
        banner = {text: 'Đã đưa lại vào Kho mẫu.', restoreId: null};
        if (source === 'hidden' && getHiddenLibIds().size === 0) source = 'curated';
        paint();
      });
      d.querySelectorAll('[data-ps-del]').forEach(btn => btn.onclick = () => {
        confirmDelId = Number(btn.dataset.psDel);
        paint();
      });
      if (el('psLibDelCancel')) el('psLibDelCancel').onclick = () => { confirmDelId = null; paint(); };
      d.querySelectorAll('[data-ps-del-confirm]').forEach(btn => btn.onclick = async () => {
        const recId = Number(btn.dataset.psDelConfirm);
        confirmDelId = null;
        await api('/api/records/' + recId, {method: 'DELETE'});
        const full = 't-' + recId;
        librarySelection.selected = (librarySelection.selected || []).filter(v => v !== full);
        librarySelection.pinned = (librarySelection.pinned || []).filter(v => v !== full);
        banner = {text: 'Đã xóa mẫu lưu riêng.', restoreId: null};
        await refresh();
        paint();
      });
      el('psLibApply').onclick = () => {
        const curRefs = TemplateLibrary.entries(records).filter(r => !(r.source === 'sentproposal' && getHiddenLibIds().has(r.id)));
        const selSet = new Set(librarySelection.selected || []);
        manualRefMode = selSet.size > 0;
        selectedRefs = manualRefMode ? curRefs.filter(r => selSet.has(r.id)) : [];
        renderReferenceState();
        persistDraft();
        d.close();
        triggerAI('generate');
      };
    }

    paint();
    d.showModal();
  }

  function openSentDetail(record) {
    $('#formTitle').textContent = 'Thư đã gửi · ' + record.name;
    $('#fields').innerHTML = `<p class="hint">Bản nguyên văn được giữ cố định; đổi Kết quả sang “Có hợp đồng” sẽ tự đưa vào Kho mẫu.</p>
      <label>Nội dung đã gửi<textarea readonly class="sent-body">${esc(record.body)}</textarea></label>
      ${choice('Kết quả', 'sentOutcome', Object.entries(outcomes), record.outcome || 'pending')}
      ${choice('Thông tin lượt xem / phản hồi', 'sentInteraction', [['unknown', 'Chưa rõ'], ['not_viewed', 'Chưa được xem'], ['viewed', 'Đã được xem'], ['replied', 'Khách đã phản hồi']], record.interaction || 'unknown')}
      ${field('Giá trị hợp đồng (nếu có)', 'contractValue', record.contractValue || '')}
      ${area('Ghi chú phản hồi / lý do', 'outcomeNotes', record.outcomeNotes || '')}
      <div class="dialog-actions"><button type="button" id="psSentUseTemplate">Dùng làm mẫu</button><button type="button" id="psSentSaveOutcome" class="primary">Lưu kết quả</button></div>`;
    $('#editor .dialog-actions').hidden = true;
    $('#editor').showModal();
    el('psSentSaveOutcome').onclick = async () => {
      await post('/api/records', {
        id: record.id, kind: 'sentproposal', name: record.name,
        outcome: $('[name=sentOutcome]').value,
        interaction: $('[name=sentInteraction]').value,
        contractValue: $('[name=contractValue]').value,
        outcomeNotes: $('[name=outcomeNotes]').value,
      });
      await refresh();
      $('#editor').close();
      if (el('psSentDialog')?.open) openSentDialog();
      studioNotice('Đã cập nhật kết quả hợp đồng.');
    };
    el('psSentUseTemplate').onclick = () => {
      $('#editor').close();
      if (el('psSentDialog')?.open) el('psSentDialog').close();
      selectedRefs = [{id: 's-' + record.id, sourceId: record.id, name: record.name, body: record.body, outcome: record.outcome || 'pending'}];
      manualRefMode = true;
      librarySelection.selected = ['s-' + record.id];
      librarySelection.mode = 'manual';
      renderReferenceState();
      persistDraft();
      studioNotice('Đã chọn mẫu từ Thư đã gửi. Bấm Viết thư báo giá để dùng.');
    };
  }

  function openSentDialog() {
    let d = el('psSentDialog');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'psSentDialog';
      d.className = 'ps-dialog';
      document.body.append(d);
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
    }

    function paint() {
      const sent = records.filter(r => r.kind === 'sentproposal');
      const won = sent.filter(r => r.outcome === 'won').length;
      const closed = sent.filter(r => ['won', 'lost'].includes(r.outcome)).length;
      const nowMs = Date.now(), oldMs = 14 * 86400000;
      const scopeTargets = s => s === 'lost_no_reply' ? sent.filter(r => ['lost', 'no_reply'].includes(r.outcome))
        : s === 'old_pending' ? sent.filter(r => (!r.outcome || r.outcome === 'pending') && (nowMs - (Date.parse(r.sentAt || '') || nowMs)) >= oldMs)
        : s === 'keep_won' ? sent.filter(r => r.outcome !== 'won') : [];
      const lostTargets = scopeTargets('lost_no_reply');
      const oldPendingTargets = scopeTargets('old_pending');
      const keepWonTargets = scopeTargets('keep_won');
      const selectedTargets = scopeTargets(archiveState.cleanupScope);
      const kb = items => Math.max(items.length ? 1 : 0, Math.ceil(items.reduce((s, r) => s + new Blob([JSON.stringify(r)]).size, 0) / 1024));
      const recCount = lostTargets.length + oldPendingTargets.length;
      const filtered = sent.filter(r => (archiveState.filter === 'all' || r.outcome === archiveState.filter) && JSON.stringify(r).toLowerCase().includes(archiveState.search.toLowerCase()));
      const visible = filtered.slice(0, archiveState.limit);

      d.innerHTML = `<div class="ps-dialog-head">
        <div>
          <span class="eyebrow">PROPOSAL STUDIO / LỊCH SỬ</span>
          <h2>Thư đã gửi <small>${sent.length}</small></h2>
          <p>Lưu trữ: ${sent.length} thư · ~${kb(sent)} KB</p>
        </div>
        <div class="ps-lib-actions">
          <button type="button" id="psToggleCleanup" class="ps-btn-del">🧹 Dọn thư${recCount ? ` (${recCount})` : ''}</button>
          <button type="button" id="psSentClose" class="ps-dialog-close" aria-label="Đóng">×</button>
        </div>
      </div>
      <div class="ps-sent-body">
        ${archiveState.cleanupOpen ? `<div class="ps-add-card">
          <strong>Dọn nhẹ kho thư đã gửi (tổng ${sent.length} thư · ~${kb(sent)} KB)</strong>
          <div class="ps-lib-tags">
            <button type="button" data-ps-scope="lost_no_reply" class="${archiveState.cleanupScope === 'lost_no_reply' ? 'primary' : ''}">Không hợp đồng &amp; Không phản hồi (${lostTargets.length})</button>
            <button type="button" data-ps-scope="old_pending" class="${archiveState.cleanupScope === 'old_pending' ? 'primary' : ''}">Đang chờ quá 14 ngày (${oldPendingTargets.length})</button>
            <button type="button" data-ps-scope="keep_won" class="${archiveState.cleanupScope === 'keep_won' ? 'primary' : ''}">Chỉ giữ thư Có hợp đồng (${keepWonTargets.length})</button>
          </div>
          <div class="ps-sent-foot-row">
            <span>${selectedTargets.length ? `Sẽ xóa ${selectedTargets.length} thư (~${kb(selectedTargets)} KB) · Giữ ${sent.length - selectedTargets.length} thư.` : 'Không có thư nào thuộc nhóm đang chọn.'}</span>
            <div class="ps-lib-actions"><button type="button" id="psCancelCleanup">Hủy</button><button type="button" id="psConfirmCleanup" class="ps-btn-del-confirm" ${selectedTargets.length ? '' : 'disabled'}>Xác nhận dọn ${selectedTargets.length} thư</button></div>
          </div>
        </div>` : ''}
        ${archiveState.statusMsg ? `<div class="ps-lib-banner" role="status"><span>${esc(archiveState.statusMsg)}</span>${archiveState.undoItems.length ? `<button type="button" id="psUndoCleanup">↺ Hoàn tác (${archiveState.undoItems.length})</button>` : ''}</div>` : ''}
        <div class="archive-stats">
          <div><span>Thư đã gửi</span><strong>${sent.length}</strong></div>
          <div><span>Có hợp đồng</span><strong>${won}</strong></div>
          <div><span>Đang chờ</span><strong>${sent.filter(r => !r.outcome || r.outcome === 'pending').length}</strong></div>
          <div><span>Thắng / đã chốt</span><strong>${closed ? Math.round(won / closed * 100) + '%' : '—'}</strong></div>
        </div>
        <div class="archive-toolbar">
          <div>${[['all', 'Tất cả'], ...Object.entries(outcomes)].map(([k, v]) => `<button type="button" data-ps-outcome="${k}" class="${archiveState.filter === k ? 'active' : ''}">${v}</button>`).join('')}</div>
          <input id="psSentSearch" placeholder="Tìm thư, job hoặc ghi chú…" value="${esc(archiveState.search)}">
        </div>
        <div class="ps-sent-list">
          ${visible.map(r => {
            const conf = archiveState.confirmDeleteId === r.id;
            return `<article class="archive-card archive-result-${esc(r.outcome || 'pending')}">
              <div class="archive-card-head">
                <div>
                  <span class="archive-date">${esc(new Date(r.sentAt).toLocaleDateString('vi-VN'))}</span>
                  <h3>${esc(r.name)}</h3>
                  <span class="badge outcome-${esc(r.outcome || 'pending')}">${outcomes[r.outcome] || outcomes.pending}</span>
                  ${r.reviewAtSend?.score != null ? `<span class="badge">Điểm lúc gửi: ${r.reviewAtSend.score}/100</span>` : ''}
                </div>
                <div class="ps-lib-actions">
                  <button type="button" data-ps-open-sent="${r.id}">Xem thư &amp; kết quả</button>
                  ${conf ? `<button type="button" class="ps-btn-del-confirm" data-ps-del-sent-ok="${r.id}">Xác nhận xóa</button><button type="button" id="psDelSentNo">Hủy</button>` : `<button type="button" class="ps-btn-del" data-ps-del-sent="${r.id}">Xóa</button>`}
                </div>
              </div>
              <p>${esc((r.body || '').slice(0, 220))}${(r.body || '').length > 220 ? '…' : ''}</p>
              <div class="archive-card-bottom">
                <span>${esc(r.jobName || 'Job nhập thủ công')}</span>
                <button type="button" data-ps-use-sent="${r.id}">+ Dùng làm mẫu</button>
              </div>
            </article>`;
          }).join('') || '<div class="empty"><h2>Chưa có thư nào</h2><p>Bấm “Lưu vào Thư đã gửi” ở góc dưới khung soạn để lưu bản nguyên văn.</p></div>'}
          ${filtered.length > archiveState.limit ? `<button type="button" id="psSentMore">Xem thêm (còn ${filtered.length - archiveState.limit} thư)</button>` : ''}
        </div>
      </div>`;

      el('psSentClose').onclick = () => d.close();
      el('psToggleCleanup').onclick = () => { archiveState.cleanupOpen = !archiveState.cleanupOpen; paint(); };
      if (el('psCancelCleanup')) el('psCancelCleanup').onclick = () => { archiveState.cleanupOpen = false; paint(); };
      d.querySelectorAll('[data-ps-scope]').forEach(b => b.onclick = () => { archiveState.cleanupScope = b.dataset.psScope; paint(); });
      if (el('psConfirmCleanup')) el('psConfirmCleanup').onclick = async () => {
        if (!selectedTargets.length) return;
        archiveState.undoItems = selectedTargets.map(x => structuredClone(x));
        for (const item of selectedTargets) await api('/api/records/' + item.id, {method: 'DELETE'});
        archiveState.cleanupOpen = false;
        archiveState.statusMsg = `Đã dọn ${selectedTargets.length} thư cũ.`;
        await refresh();
        paint();
      };
      if (el('psUndoCleanup')) el('psUndoCleanup').onclick = async () => {
        const items = [...archiveState.undoItems];
        archiveState.undoItems = [];
        for (const it of items) {
          const copy = {...it};
          delete copy.id;
          await post('/api/records', copy);
        }
        archiveState.statusMsg = `Đã khôi phục ${items.length} thư.`;
        await refresh();
        paint();
      };
      d.querySelectorAll('[data-ps-outcome]').forEach(b => b.onclick = () => { archiveState.filter = b.dataset.psOutcome; archiveState.limit = 25; paint(); });
      el('psSentSearch').oninput = e => {
        const pos = e.target.selectionStart;
        archiveState.search = e.target.value;
        paint();
        el('psSentSearch').focus();
        el('psSentSearch').setSelectionRange(pos, pos);
      };
      if (el('psSentMore')) el('psSentMore').onclick = () => { archiveState.limit += 25; paint(); };
      d.querySelectorAll('[data-ps-open-sent]').forEach(b => b.onclick = () => {
        const rec = records.find(r => r.id === Number(b.dataset.psOpenSent));
        if (rec) openSentDetail(rec);
      });
      d.querySelectorAll('[data-ps-del-sent]').forEach(b => b.onclick = () => { archiveState.confirmDeleteId = Number(b.dataset.psDelSent); paint(); });
      if (el('psDelSentNo')) el('psDelSentNo').onclick = () => { archiveState.confirmDeleteId = null; paint(); };
      d.querySelectorAll('[data-ps-del-sent-ok]').forEach(b => b.onclick = async () => {
        const id = Number(b.dataset.psDelSentOk);
        const old = records.find(r => r.id === id);
        archiveState.undoItems = old ? [structuredClone(old)] : [];
        archiveState.confirmDeleteId = null;
        await api('/api/records/' + id, {method: 'DELETE'});
        archiveState.statusMsg = `Đã xóa “${old?.name || 'thư đã gửi'}”.`;
        await refresh();
        paint();
      });
      d.querySelectorAll('[data-ps-use-sent]').forEach(b => b.onclick = () => {
        const rec = records.find(r => r.id === Number(b.dataset.psUseSent));
        if (!rec) return;
        selectedRefs = [{id: 's-' + rec.id, sourceId: rec.id, name: rec.name, body: rec.body, outcome: rec.outcome || 'pending'}];
        manualRefMode = true;
        librarySelection.selected = ['s-' + rec.id];
        librarySelection.mode = 'manual';
        renderReferenceState();
        persistDraft();
        d.close();
        studioNotice('Đã chọn mẫu từ Thư đã gửi.');
      });
    }

    paint();
    d.showModal();
  }

  function ensureHeaderActions() {
    const header = document.querySelector('main > header');
    if (!header || header.querySelector('.studio-header-actions')) return;
    const bar = document.createElement('div');
    bar.className = 'studio-header-actions';
    bar.innerHTML = '<button type="button" id="studioHeaderLibrary">Kho mẫu thư</button><button type="button" id="studioHeaderSent">Thư đã gửi</button>';
    bar.querySelector('#studioHeaderLibrary').onclick = openLibraryDialog;
    bar.querySelector('#studioHeaderSent').onclick = openSentDialog;
    header.append(bar);
  }

  function mountWorkspace() {
    if (mounted) return;
    dock = document.createElement('section');
    dock.id = 'studioFrameDock';
    dock.innerHTML = `<div class="ps-shell">
      <section class="ps-panel ps-review" aria-label="Đánh giá & rà soát thư">
        <div class="ps-review-bar">
          <div class="ps-ai-side">
            <span id="psScorePill" class="ps-score-pill"><strong id="psScore">—</strong><small>/100</small></span>
            <div class="ps-insight-wrap">
              <span class="ps-ai-badge">✦ AI góp ý</span>
              <span id="psCoverage" class="ps-coverage"></span>
              <span id="psReviewStatus" class="ps-review-status" role="status" hidden>Đã sửa · bấm Đánh giá lại</span>
            </div>
            <button type="button" id="psRescore" class="ps-rescore-btn">Đánh giá lại</button>
            <details id="psNextDetail" class="ps-detail">
              <summary>Chi tiết ▾</summary>
              <div class="ps-popover">
                <h3>Ghi chú chi tiết</h3>
                <p id="psNextQuestion" class="hint"></p>
                <ul id="psConfirmList"></ul>
              </div>
            </details>
          </div>
          <div class="ps-checks-side">
            <button type="button" id="psJumpPlaceholder" class="ps-chip warn-click" hidden></button>
            <span id="psChipPortfolio" class="ps-chip warn-soft" hidden></span>
            <span id="psTierLength" class="ps-chip ok">0 từ</span>
            <span id="psReadyPill" class="ps-chip ok" hidden>✓ Sẵn sàng gửi</span>
          </div>
        </div>
      </section>

      <section class="ps-panel ps-job" aria-label="Mô tả job">
        <h2>Mô tả job</h2>
        <textarea id="psJob" class="ps-job-input" placeholder="Dán mô tả công việc vào đây…"></textarea>
        <div class="ps-tier">
          <div class="ps-tone-head">
            <label for="psTone">Giọng văn</label>
            <button type="button" id="psOpenFramework" class="ps-fw-btn">⚙ Khung &amp; nguyên tắc</button>
          </div>
          <select id="psTone">
            <option value="direct">Chuyên nghiệp, đi thẳng (Mặc định)</option>
            <option value="friendly">Thân thiện, tự nhiên</option>
            <option value="concise">Ngắn gọn, súc tích</option>
          </select>
          <select id="psAiSource" hidden aria-label="Nguồn AI">
            <option value="bridge">Qua ChatGPT Toolkit</option>
            <option value="api">Qua API key đã cài</option>
          </select>
        </div>
        <button type="button" id="psGenerate" class="primary ps-generate-btn">Viết thư báo giá</button>
        <p id="psRefNote" class="ps-ref-note" hidden></p>
        <div id="psBridgeBox" class="ps-bridge-box" hidden>
          <span id="psBridgeText"></span>
          <div class="ps-bridge-actions">
            <button type="button" id="psBridgeCopy">📋 Copy yêu cầu</button>
            <button type="button" id="psBridgeCheck" class="primary">↺ Kiểm tra kết quả</button>
            <button type="button" id="psBridgeCancel">Hủy</button>
          </div>
        </div>
        <section class="ps-rewrite-panel" aria-label="Sửa đoạn bôi đen">
          <div class="ps-rewrite-head">
            <h3>✦ Sửa đoạn</h3>
            <div class="ps-rewrite-right">
              <button type="button" id="psUndoRewrite" class="ps-undo-btn" hidden>↺ Hoàn tác</button>
              <span id="psRewriteLang" class="ps-lang-pill idle">Chưa chọn</span>
            </div>
          </div>
          <div id="psRewritePreview" class="ps-rewrite-preview is-empty">Bôi đen một đoạn bên Tiếng Anh hoặc Tiếng Việt để tự hiện vào đây.</div>
          <div class="ps-rewrite-chips">
            <button type="button" data-ps-preset="ngắn gọn hơn, giữ đúng ý chính" disabled>Ngắn gọn</button>
            <button type="button" data-ps-preset="viết lại tự nhiên, không sáo rỗng" disabled>Tự nhiên</button>
            <button type="button" data-ps-preset="bám sát hơn vào yêu cầu job" disabled>Sát job hơn</button>
            <button type="button" data-ps-preset="cụ thể quy trình thực hiện hơn" disabled>Cụ thể hơn</button>
          </div>
          <form id="psRewriteForm" class="ps-rewrite-form">
            <textarea id="psRewriteInput" rows="2" placeholder="Hoặc nhập yêu cầu sửa riêng…" maxlength="200" disabled></textarea>
            <button type="submit" id="psRewriteApply" disabled>Sửa</button>
          </form>
        </section>
      </section>

      <section class="ps-panel ps-draft" aria-label="Bản soạn Song ngữ">
        <div class="ps-draft-bar">
          <h2>Bản soạn</h2>
          <div class="ps-draft-tools">
            <button type="button" id="psCustomizeSig" class="ps-sig-btn">✎ Ký tên: <span id="psSigPreview">${esc(defaultSignature())}</span></button>
          </div>
        </div>
        <div class="ps-letters">
          <div class="ps-letter-col">
            <div class="ps-col-head"><label for="psEn"><span class="ps-tag">EN</span> Tiếng Anh</label></div>
            <div class="ps-hl-wrap"><div id="psEnBackdrop" class="ps-hl-backdrop" aria-hidden="true"></div><textarea id="psEn" lang="en" spellcheck="false" placeholder="Thư tiếng Anh sẽ hiện tại đây…"></textarea></div>
          </div>
          <div class="ps-letter-col">
            <div class="ps-col-head">
              <label for="psVi"><span class="ps-tag vi">VI</span> Tiếng Việt</label>
              <div class="ps-lib-actions">
                <button type="button" id="psAutoTrBtn" class="ps-tr-btn">${autoTranslate ? 'Tự dịch: Bật' : 'Tự dịch: Tắt'}</button>
                <button type="button" id="psTranslateNow" class="ps-tr-btn">Dịch lại</button>
              </div>
            </div>
            <div class="ps-hl-wrap is-vi"><div id="psViBackdrop" class="ps-hl-backdrop" aria-hidden="true"></div><textarea id="psVi" placeholder="Bản dịch tiếng Việt offline (quickmt)…"></textarea></div>
          </div>
        </div>
        <div class="ps-draft-actions">
          <button type="button" id="psMarkSent">Lưu vào Thư đã gửi</button>
          <button type="button" id="psCopy" class="primary">Sao chép thư</button>
          <p id="psNotice" class="ps-notice" role="status"></p>
        </div>
      </section>
    </div>`;

    const content = el('content');
    content.after(dock);
    mounted = true;

    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        if (typeof saved.job === 'string') el('psJob').value = saved.job;
        if (typeof saved.en === 'string') el('psEn').value = saved.en;
        if (typeof saved.vi === 'string') el('psVi').value = saved.vi;
        if (typeof saved.tone === 'string') el('psTone').value = saved.tone;
        if (typeof saved.aiSource === 'string' && el('psAiSource')) el('psAiSource').value = saved.aiSource;
        if (saved.jobId) currentJobId = saved.jobId;
        if (typeof saved.jobName === 'string') currentJobName = saved.jobName;
        if (Array.isArray(saved.selectedRefs)) selectedRefs = saved.selectedRefs;
        if (saved.librarySelection) librarySelection = saved.librarySelection;
        manualRefMode = Boolean(saved.manualRefMode);
        if (saved.aiReview) aiReview = saved.aiReview;
        if (typeof saved.signature === 'string' && saved.signature.trim()) el('psSigPreview').textContent = saved.signature.trim();
      }
    } catch {}

    el('psOpenFramework').onclick = openFrameworkDialog;
    el('psCustomizeSig').onclick = openSignatureDialog;
    el('psGenerate').onclick = () => triggerAI('generate');
    el('psRescore').onclick = () => {
      if (el('psEn').value.trim() && el('psJob').value.trim()) triggerAI('review');
      else assess();
    };
    el('psBridgeCopy').onclick = async () => {
      if (!activeTask) return;
      try {
        let promptText = activeTask.prompt || '';
        if (!promptText) {
          const latest = await api('/api/chatgpt/tasks/' + encodeURIComponent(activeTask.id));
          promptText = latest?.prompt || '';
          activeTask.prompt = promptText;
        }
        if (!promptText) return studioNotice('Chưa lấy được nội dung yêu cầu.');
        await navigator.clipboard.writeText(promptText);
        studioNotice('Đã copy yêu cầu — mở ChatGPT bấm Ctrl+V là dán được ngay!');
      } catch (err) {
        studioNotice(err?.message || 'Không copy được clipboard.');
      }
    };
    el('psBridgeCheck').onclick = () => checkActiveTask(true);
    el('psBridgeCancel').onclick = async () => {
      const id = activeTask?.id;
      clearInterval(pollTimer);
      pollTimer = null;
      activeTask = null;
      renderBridgeState();
      if (id) { try { await post('/api/chatgpt/disconnect', {id}); } catch {} }
      studioNotice('Đã hủy yêu cầu chờ.');
    };

    el('psJumpPlaceholder').onclick = () => {
      const field = el('psEn');
      const val = field.value;
      const re = /\[[^\]\n]+\]/g;
      re.lastIndex = Math.max(0, field.selectionEnd || 0);
      let m = re.exec(val);
      if (!m) { re.lastIndex = 0; m = re.exec(val); }
      if (!m) { assess(); return; }
      field.focus();
      field.setSelectionRange(m.index, m.index + m[0].length);
      studioNotice(`Đang chọn ${m[0]} — gõ trực tiếp để thay thế.`);
    };

    el('psJob').oninput = () => {
      currentJobId = null;
      currentJobName = '';
      if (el('psReviewStatus')) el('psReviewStatus').hidden = false;
      persistDraft();
    };
    el('psTone').onchange = () => {
      if (el('psReviewStatus')) el('psReviewStatus').hidden = false;
      persistDraft();
    };
    el('psAiSource')?.addEventListener('change', () => persistDraft());

    for (const [f, b] of [[el('psEn'), el('psEnBackdrop')], [el('psVi'), el('psViBackdrop')]]) {
      f.addEventListener('scroll', () => { b.scrollTop = f.scrollTop; });
      f.addEventListener('input', () => {
        if (el('psReviewStatus')) el('psReviewStatus').hidden = false;
        syncHighlight(f, b);
        persistDraft();
        if (f === el('psEn')) {
          assess(false);
          scheduleAutoTranslate();
        }
      });
      for (const evt of ['mouseup', 'keyup', 'select', 'input']) {
        f.addEventListener(evt, () => syncSelection(f));
      }
    }

    el('psAutoTrBtn').onclick = () => {
      autoTranslate = !autoTranslate;
      try { localStorage.setItem(AUTO_TR_KEY, autoTranslate ? '1' : '0'); } catch {}
      el('psAutoTrBtn').textContent = autoTranslate ? 'Tự dịch: Bật' : 'Tự dịch: Tắt';
      if (autoTranslate && el('psEn').value.trim()) translateEnToVi(false);
    };
    el('psTranslateNow').onclick = () => translateEnToVi(true);

    document.querySelectorAll('[data-ps-preset]').forEach(btn => {
      btn.addEventListener('mousedown', e => e.preventDefault());
      btn.onclick = () => {
        if (!activeSelection) return;
        triggerAI('rewrite', {
          selectedParagraph: activeSelection.text,
          paragraphLang: activeSelection.lang,
          revisionRequest: btn.dataset.psPreset,
        });
      };
    });
    el('psRewriteInput').addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        setTimeout(() => el('psRewriteForm').requestSubmit(), 20);
      }
    });
    el('psRewriteForm').onsubmit = e => {
      e.preventDefault();
      if (!activeSelection) return;
      const req = el('psRewriteInput').value.trim();
      if (!req) { el('psRewriteInput').focus(); return; }
      triggerAI('rewrite', {
        selectedParagraph: activeSelection.text,
        paragraphLang: activeSelection.lang,
        revisionRequest: req,
      });
    };
    el('psUndoRewrite').onclick = () => {
      const prev = rewriteUndoStack.pop();
      if (!prev) return;
      el('psEn').value = prev.en;
      el('psVi').value = prev.vi;
      el('psUndoRewrite').hidden = rewriteUndoStack.length === 0;
      activeSelection = null;
      renderInlineRewrite();
      persistDraft();
      assess();
      studioNotice('Đã hoàn tác.');
    };

    el('psCopy').onclick = async () => {
      try { await navigator.clipboard.writeText(el('psEn').value); studioNotice('Đã sao chép thư tiếng Anh.'); }
      catch { el('psEn').focus(); el('psEn').select(); studioNotice('Nhấn Ctrl+C để sao chép.'); }
    };

    el('psMarkSent').onclick = async () => {
      const body = el('psEn').value.trim();
      if (!body) { el('psEn').focus(); return studioNotice('Bản thư tiếng Anh đang trống.'); }
      const dup = records.find(r => r.kind === 'sentproposal' && r.body === el('psEn').value);
      if (dup) return studioNotice('Thư với nội dung này đã có trong kho Thư đã gửi.');
      const jobTitle = deriveJobTitle();
      const sVal = el('psScore').textContent.trim();
      const recordPayload = {
        kind: 'sentproposal',
        name: jobTitle + ' · ' + new Date().toLocaleDateString('vi-VN'),
        jobName: jobTitle,
        jobId: currentJobId || undefined,
        body: el('psEn').value,
        bodyVi: el('psVi').value,
        sentAt: new Date().toISOString(),
        outcome: 'pending',
        reviewAtSend: /^\d+$/.test(sVal) ? {score: Number(sVal)} : undefined,
      };
      await post('/api/records', recordPayload);
      if (currentJobId) {
        try { await post('/api/jobs/proposal-sent', {id: currentJobId, sent: true}); } catch {}
      }
      await refresh();
      studioNotice('Đã lưu vào Thư đã gửi.');
    };

    renderReferenceState();
    assess();
  }

  function applyPendingJob() {
    if (!pendingJob || !mounted) return;
    const item = pendingJob;
    pendingJob = null;
    currentJobId = item.jobId || null;
    currentJobName = (item.name || '').replace(/^Proposal\s*·\s*/i, '').trim();
    el('psJob').value = item.notes || '';
    aiReview = null;
    persistDraft();
    assess();
  }

  function hide() {
    const content = el('content');
    if (content) content.hidden = false;
    if (dock) dock.hidden = true;
  }

  function render(which) {
    ensureHeaderActions();
    mountWorkspace();
    if (el('psAiSource')) el('psAiSource').hidden = !config?.aiConfigured;
    const content = el('content');
    if (content) content.hidden = true;
    dock.hidden = false;
    applyPendingJob();
    syncAllHighlights();
    if (which === 'archive') openSentDialog();
  }

  function open(item) {
    if (item) {
      pendingJob = {
        name: item.name || '',
        notes: item.requirements || item.notes || '',
        jobId: item.jobId || null,
      };
    }
    changeView('proposal');
    return true;
  }

  return {render, hide, open, openForJob: open};
})();
boot();
