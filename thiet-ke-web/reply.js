/* Customer replies reuse the user-operated Toolkit handoff and the local message library. */
const ReplyComposer = (() => {
  let workspace, taskId, busy = false;
  const titles = ['Ngắn gọn', 'Đầy đủ', 'Cách nói khác'];
  const find = id => workspace.querySelector('#' + id);
  const status = message => { find('replyStatus').textContent = message; };

  function renderAnswer(task) {
    const answer = task.answer;
    let variants, strategy = [], translation = '', explanation = '';
    try {
      const data = JSON.parse(answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
      variants = ['short','full','alternative'].map(key => data[key]);
      if (!variants.every(value => typeof value === 'string' && value.trim())) throw new Error('invalid reply');
      if (task.hasClientMessage) {
        if (typeof data.client_translation === 'string') translation = data.client_translation.trim();
        if (typeof data.client_note === 'string') explanation = data.client_note.trim();
      }
      if (Array.isArray(data.strategy)) strategy = data.strategy.filter(value => typeof value === 'string' && value.trim()).slice(0, 3);
    } catch {
      variants = [answer];
    }
    const translationText = find('replyTranslationText');
    translationText.textContent = translation;
    translationText.hidden = !translation;
    const translationNote = find('replyTranslationNote');
    translationNote.textContent = explanation;
    translationNote.hidden = !explanation;
    find('replyTranslation').hidden = !translation && !explanation;
    const outputs = find('replyResults');
    outputs.replaceChildren(...variants.map((value, index) => {
      const card = document.createElement('article');
      card.className = 'reply-draft';
      const title = variants.length === 1 ? 'Câu trả lời từ ChatGPT' : titles[index];
      card.innerHTML = '<div class="reply-row"><h3></h3><div class="reply-buttons"><button type="button">Lưu mẫu</button><button type="button">Sao chép</button></div></div><textarea rows="3"></textarea>';
      card.querySelector('h3').textContent = title;
      const field = card.querySelector('textarea');
      field.setAttribute('aria-label', 'Chỉnh sửa: ' + title);
      field.value = value;
      const [save, copy] = card.querySelectorAll('button');
      save.onclick = () => {
        if (!field.value.trim()) return status('Nhập nội dung cần lưu.');
        MessageTemplates.open(field.value.trim());
      };
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(field.value);
          status('Đã sao chép tin nhắn.');
        } catch {
          field.focus();
          field.select();
          status('Nội dung đã được chọn. Bấm Ctrl+C để sao chép.');
        }
      };
      return card;
    }));
    find('replyStrategy').hidden = !strategy.length;
    find('replyStrategyList').replaceChildren(...strategy.map(value => {
      const li = document.createElement('li');
      li.textContent = value;
      return li;
    }));
    status(variants.length === 1 ? 'ChatGPT trả về văn bản thường. Bạn có thể sửa và sao chép tại đây.' : 'Đã nhận bản nháp. Bạn có thể sửa trước khi sao chép.');
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    const buttons = [...workspace.querySelectorAll('[data-reply-task]')];
    buttons.forEach(button => {button.disabled = true;});
    try {
      await action();
    } catch (error) {
      status(error.message);
    } finally {
      busy = false;
      find('replyPrepare').disabled = false;
      find('replyReceive').disabled = !taskId;
      find('replyCancel').disabled = !taskId;
    }
  }

  function mount() {
    if (!workspace) {
      workspace = document.createElement('div');
      workspace.className = 'reply-workspace';
      workspace.innerHTML = `
        <div class="reply-top"><button id="replyLibrary" type="button">Kho tin nhắn</button></div>
        <div class="reply-columns">
          <section class="reply-panel" aria-labelledby="replyInputTitle">
            <h2 id="replyInputTitle">Cuộc trao đổi</h2>
            <div class="reply-incoming">
              <div class="reply-row"><label for="replyClient">Tin nhắn của khách</label><small>Tùy chọn</small></div>
              <textarea id="replyClient" rows="3" maxlength="3000" placeholder="Dán tin nhắn khách nếu có…"></textarea>
            </div>
            <div class="reply-outgoing">
              <label for="replyDraft">Ý bạn muốn trả lời</label>
              <textarea id="replyDraft" rows="4" maxlength="1500" placeholder="Ghi vài ý hoặc để trống khi chỉ có tin khách…"></textarea>
            </div>
            <label for="replyTone">Giọng văn</label>
            <select id="replyTone"><option value="friendly">Thân thiện</option><option value="neutral" selected>Trung tính</option><option value="firm">Cứng rắn, lịch sự</option></select>
            <details class="reply-options"><summary>Tùy chỉnh</summary>
              <label for="replyPurpose">Mục đích</label>
              <select id="replyPurpose">
                <option value="general">Trả lời chung</option><option value="followup">Theo dõi trao đổi</option>
                <option value="payment">Nhắc thanh toán</option><option value="quote">Báo giá, thương lượng</option>
                <option value="confirm">Xác nhận thỏa thuận</option><option value="revisions">Giới hạn lần sửa</option>
                <option value="deadline">Xin lùi thời hạn</option><option value="feedback">Xin góp ý rõ hơn</option><option value="decline">Từ chối khéo</option>
              </select>
              <label for="replyContext">Thông tin thêm cho AI <small>(tùy chọn)</small></label>
              <textarea id="replyContext" rows="2" maxlength="2000" placeholder="Ví dụ: Đã gửi báo giá hôm thứ Hai."></textarea>
              <label for="replyVoice">Ví dụ cách bạn nhắn <small>(tùy chọn)</small></label>
              <textarea id="replyVoice" rows="2" maxlength="600"></textarea>
            </details>
            <div class="reply-submit"><button id="replyPrepare" class="primary" type="button" data-reply-task>Soạn trả lời qua ChatGPT</button></div>
          </section>
          <section class="reply-panel" aria-labelledby="replyResultTitle">
            <div class="reply-row"><h2 id="replyResultTitle">Bản nháp trả lời</h2>
              <select id="replyLanguage" aria-label="Ngôn ngữ trả lời"><option value="vi">Tiếng Việt</option><option value="en">English</option></select>
            </div>
            <p class="hint">Trong Toolkit, làm mới danh sách yêu cầu rồi đưa bản nháp vào ChatGPT. Sau khi bạn gửi và lấy câu trả lời về, bấm kiểm tra ở đây.</p>
            <div class="reply-buttons"><button id="replyReceive" type="button" data-reply-task disabled>Kiểm tra câu trả lời</button><button id="replyCancel" type="button" data-reply-task disabled>Gỡ yêu cầu</button></div>
            <p id="replyStatus" role="status" aria-live="polite"></p>
            <section id="replyTranslation" class="reply-translation" aria-labelledby="replyTranslationTitle" hidden>
              <div class="reply-row"><h3 id="replyTranslationTitle">Khách đang nói gì?</h3><small>Tiếng Việt</small></div>
              <p id="replyTranslationText"></p>
              <p id="replyTranslationNote" class="reply-translation-note"></p>
            </section>
            <div id="replyResults"></div>
            <section id="replyStrategy" class="reply-strategy" hidden><h3>Cách xử lý</h3><ul id="replyStrategyList"></ul></section>
          </section>
        </div>`;
      find('replyLibrary').onclick = () => MessageTemplates.open();
      find('replyPrepare').onclick = () => run(async () => {
        if (taskId) {
          status('Hãy nhận kết quả hoặc gỡ yêu cầu hiện tại trước khi soạn lại.');
          return;
        }
        const task = await post('/api/chatgpt/replies', {
          client:find('replyClient').value, draft:find('replyDraft').value,
          context:find('replyContext').value, voice:find('replyVoice').value,
          tone:find('replyTone').value, purpose:find('replyPurpose').value, language:find('replyLanguage').value
        });
        taskId = task.id;
        find('replyResults').replaceChildren();
        find('replyTranslation').hidden = true;
        find('replyStrategy').hidden = true;
        status('Yêu cầu đã sẵn sàng. Mở Toolkit và chọn Trả lời khách.');
      });
      find('replyReceive').onclick = () => run(async () => {
        const task = await api('/api/chatgpt/tasks/' + encodeURIComponent(taskId));
        if (task.status !== 'ready') return status('Chưa nhận được bản nháp. Trong Toolkit, lấy câu trả lời về app rồi thử lại.');
        renderAnswer(task);
        await post('/api/chatgpt/disconnect', {id:taskId});
        taskId = null;
      });
      find('replyCancel').onclick = () => run(async () => {
        await post('/api/chatgpt/disconnect', {id:taskId});
        taskId = null;
        status('Đã gỡ yêu cầu soạn trả lời.');
      });
    }
    if (workspace.parentElement !== $('#content')) $('#content').replaceChildren(workspace);
  }

  return {mount};
})();
