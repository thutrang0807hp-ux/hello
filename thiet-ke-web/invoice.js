const Invoice = (() => {
  const currencies = ['USD', 'VND', 'EUR', 'GBP'];
  const optional = {quantity: 'Số lượng', price: 'Đơn giá', discount: 'Giảm giá', tax: 'Thuế'};
  const blankRow = () => ({item: '', quantity: '1', price: '', discount: '0', tax: '0'});
  const fresh = (sender = {}) => ({
    ...sender, number: '', date: Clients.day(), issued: '', due: '', buyer: '', notes: '',
    currency: sender.currency || 'USD', language: 'en',
    columns: {quantity: true, price: true, discount: false, tax: false}, rows: [blankRow()]
  });
  const sellerFields = ['seller', 'payment', 'logo', 'currency'];
  let draft = fresh();
  let dirty = false;
  let saving = false;

  // Keep arithmetic in minor units and round each line before accumulating totals.
  function scaled(value, digits) {
    const [whole = '0', fraction = ''] = String(value).split('.');
    if (!/^\d{0,12}$/.test(whole) || !/^\d{0,3}$/.test(fraction)) return 0n;
    return BigInt((whole || '0') + fraction.padEnd(digits, '0').slice(0, digits));
  }
  const rounded = (value, divisor) => (value + divisor / 2n) / divisor;

  function mount() {
    const english = draft.language === 'en';
    const t = (vi, en) => english ? en : vi;
    const defaults = {
      payment:t('Thông tin thanh toán','Payment details'), buyer:t('Khách hàng','Bill to'),
      number:t('Số hóa đơn','Invoice No.'), date:t('Ngày hóa đơn','Invoice Date'),
      issued:t('Ngày phát hành','Issue Date'), due:t('Hạn thanh toán','Due Date'),
      title:t('HÓA ĐƠN','INVOICE'), notes:t('Điều khoản và ghi chú','Terms & Notes'),
      item:t('Dịch vụ','Item'), quantity:t('Số lượng','Quantity'), price:t('Đơn giá','Price'),
      discount:t('Giảm giá','Discount'), tax:t('Thuế','Tax'), amount:t('Thành tiền','Amount'),
      subtotal:t('Tạm tính','Subtotal'), taxTotal:t('Thuế','Tax'), total:t('Tổng cộng','Total')
    };
    const labelKey = key => `${draft.language}:${key}`;
    const caption = key => esc(draft.labels?.[labelKey(key)] || defaults[key]);
    const editable = key => `<span class="invoice-caption" contenteditable="plaintext-only" role="textbox" aria-label="${esc(t('Sửa nhãn','Edit label') + ': ' + defaults[key])}" data-invoice-caption="${key}">${caption(key)}</span>`;
    const root = $('#content');
    const saved = records.filter(record => record.kind === 'invoice');
    const clients = records.filter(record => record.kind === 'client');
    const option = (value, label) => `<option value="${esc(value)}">${esc(label)}</option>`;
    const dateText = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '')
      ? value.split('-').reverse().join('.') : '';
    const input = (key, type = 'text') => {
      const control = `<input data-invoice-field="${key}" aria-label="${esc(defaults[key])}" type="${type}" maxlength="120" value="${esc(draft[key])}">`;
      if (type !== 'date') return `<div class="invoice-meta-row">${editable(key)}${control}</div>`;
      return `<div class="invoice-meta-row">${editable(key)}<span class="invoice-date-control">
        ${control}<span data-date-text="${key}" aria-hidden="true">${dateText(draft[key]) || '—'}</span>
      </span></div>`;
    };
    const area = (key, placeholder) => `<div class="invoice-text-field">${editable(key)}<textarea aria-label="${esc(defaults[key])}" data-invoice-field="${key}" rows="2" placeholder="${placeholder}" maxlength="1500">${esc(draft[key])}</textarea></div>`;
    const [sellerName, ...sellerDetails] = String(draft.seller || '').split('\n');
    root.innerHTML = `<div class="invoice-workspace">
      <section class="invoice-editor">
        <div class="invoice-actions invoice-toolbar">
          <details id="invoiceSaved" class="invoice-saved">
            <summary aria-label="${t('Hóa đơn đã lưu','Saved invoices')}">${esc(draft.name || t('Hóa đơn đã lưu','Saved invoices'))}</summary>
            <div class="invoice-saved-list">
              ${saved.length ? saved.map(record => `<form class="invoice-saved-row" data-saved-id="${record.id}">
                <input type="text" name="name" aria-label="${t('Tên bản nháp','Draft name')}" value="${esc(record.name)}" maxlength="120" required>
                <button type="submit">${t('Lưu tên','Save name')}</button>
                <button type="button" data-saved-open>${t('Mở','Open')}</button>
                <button type="button" data-saved-delete>${t('Xóa','Delete')}</button>
              </form>`).join('') : `<p>${t('Chưa có hóa đơn đã lưu.','No saved invoices yet.')}</p>`}
            </div>
          </details>
          <button id="invoiceReset" type="button">${t('Mẫu mặc định','Default template')}</button>
          <button id="invoiceNew" type="button">${t('Tạo mới','New invoice')}</button>
          <label class="sr-only" for="invoiceCurrency">${t('Tiền tệ','Currency')}</label>
          <select id="invoiceCurrency" data-invoice-field="currency">${currencies.map(code => option(code, code)).join('')}</select>
          <label class="sr-only" for="invoiceLanguage">${t('Ngôn ngữ hóa đơn','Invoice language')}</label>
          <select id="invoiceLanguage" data-invoice-field="language">${option('vi','Tiếng Việt')}${option('en','English')}</select>
          <button id="invoiceSave" type="button">${t('Lưu nháp','Save draft')}</button>
          <button id="invoicePdf" type="button" class="primary">${t('Lưu PDF','Save PDF')}</button>
          <button id="invoicePrint" type="button">${t('In','Print')}</button>
        </div>
        <p id="invoiceStatus" role="status"></p>
        <dialog id="invoiceConfirm" aria-labelledby="invoiceConfirmTitle">
          <h2 id="invoiceConfirmTitle"></h2>
          <p id="invoiceConfirmText"></p>
          <div class="invoice-actions">
            <button id="invoiceCancel" type="button" autofocus>${t('Hủy','Cancel')}</button>
            <button id="invoiceConfirmAction" type="button" class="primary"></button>
          </div>
        </dialog>
        <div class="invoice-stage"><article class="invoice-paper invoice-edit-paper" aria-label="${t('Chỉnh sửa hóa đơn','Edit invoice')}">
          <div class="invoice-paper-head">
            <div class="invoice-sender">
              <div class="invoice-logo-control">
                <button id="invoiceChooseLogo" type="button" aria-label="${t('Chọn logo','Choose logo')}"></button>
                <input id="invoiceLogo" type="file" accept="image/png,image/jpeg,image/webp" hidden>
                <button id="invoiceRemoveLogo" type="button">${t('Gỡ logo','Remove logo')}</button>
              </div>
              <div class="invoice-seller-fields">
                <label class="sr-only" for="invoiceSellerName">${t('Tên người gửi','Sender name')}</label>
                <input id="invoiceSellerName" data-invoice-seller placeholder="${t('Tên người gửi','Sender name')}" maxlength="120" value="${esc(sellerName)}">
                <label class="sr-only" for="invoiceSellerDetails">${t('Địa chỉ và liên hệ người gửi','Sender address and contact')}</label>
                <textarea id="invoiceSellerDetails" data-invoice-seller rows="3" maxlength="1379" placeholder="${t('Địa chỉ, email và số điện thoại','Address, email and phone')}">${esc(sellerDetails.join('\n'))}</textarea>
              </div>
            </div>
            <div class="invoice-payment">${area('payment',t('Ngân hàng, số tài khoản hoặc cách thanh toán','Bank, account number or payment method'))}</div>
          </div>
          <div class="invoice-paper-meta">
            <div>
              ${area('buyer',t('Tên, địa chỉ và email của khách','Client name, address and email'))}
              <label class="sr-only" for="invoiceClient">${t('Lấy thông tin khách','Select a client')}</label>
              <select id="invoiceClient">${option('', t('Lấy từ danh sách khách','Choose from clients'))}${clients.map(record => option(record.id, record.name)).join('')}</select>
            </div>
            <div class="invoice-meta-fields">
              ${input('number')}${input('date','date')}${input('issued','date')}${input('due','date')}
            </div>
          </div>
          <h2 class="invoice-live-title">${editable('title')}</h2>
          <div class="invoice-scroll" id="invoiceRows"></div>
          <div class="invoice-actions invoice-line-actions">
            <button id="invoiceAdd" type="button">+ ${t('Thêm dòng','Add row')}</button>
            <details id="invoiceColumns"><summary>${t('Tùy chỉnh cột','Configure columns')}</summary>
              ${Object.keys(optional).map(key => [key, defaults[key]]).map(([key,label]) => `<label><input type="checkbox" value="${key}" ${draft.columns[key] ? 'checked' : ''}> ${label}</label>`).join('')}
              <p>${t('Ẩn số lượng sẽ tính 1. Đơn giá vẫn được dùng để tính tiền. Thuế và giảm giá chỉ áp dụng khi bật cột.','Hidden quantities count as 1. Unit price still applies. Tax and discount apply only when shown.')}</p>
            </details>
          </div>
          <div id="invoiceLiveTotals"></div>
          <div class="invoice-notes">${area('notes',t('Thời hạn, điều khoản hoặc lời nhắn cho khách','Payment terms or a note for your client'))}</div>
        </article></div>
      </section>
      <article id="invoicePaper" class="invoice-paper invoice-print-copy" aria-hidden="true"></article>
    </div>`;
    const find = selector => root.querySelector(selector);
    const status = message => { find('#invoiceStatus').textContent = message; };
    const change = () => { dirty = true; preview(); };
    find('[data-invoice-field="currency"]').value = draft.currency;
    find('[data-invoice-field="language"]').value = draft.language;

    function renderRows() {
      const keys = ['item', ...Object.keys(optional).filter(key => key === 'price' || draft.columns[key])];
      find('#invoiceRows').innerHTML = `<table class="invoice-input-table"><thead><tr>
        <th class="invoice-row-index" scope="col"><span class="sr-only">${t('Số dòng','Row number')}</span></th>${keys.map(key => `<th class="invoice-col-${key}" scope="col">${editable(key)}</th>`).join('')}<th scope="col">${editable('amount')}</th><th scope="col"><span class="sr-only">${t('Xóa','Remove')}</span></th>
        </tr></thead><tbody>${draft.rows.map((row, index) => `<tr><td class="invoice-row-index">${index + 1}</td>
        ${keys.map(key => `<td class="invoice-col-${key}"><input aria-label="${esc(defaults[key])} ${t('dòng','row')} ${index+1}" data-row="${index}" data-key="${key}" value="${esc(row[key])}" ${key === 'item' ? `maxlength="300" placeholder="${t('Nhập tên dịch vụ','Enter item description')}"` :
          `type="number" min="0" max="${['discount','tax'].includes(key) ? '100' : '999999999'}" step="${key === 'quantity' ? '0.001' : key === 'price' && draft.currency === 'VND' ? '1' : '0.01'}"`}></td>`).join('')}
        <td class="invoice-line-total" data-line-total="${index}"></td><td><button type="button" data-remove="${index}" aria-label="Xóa dòng ${index+1}">×</button></td></tr>`).join('')}</tbody></table>`;
    }

    function preview() {
      const english = draft.language === 'en';
      const locale = english ? 'en-US' : 'vi-VN';
      const digits = draft.currency === 'VND' ? 0 : 2;
      const money = new Intl.NumberFormat(locale, {style:'currency', currency:draft.currency});
      const amount = value => {
        const factor = 10n ** BigInt(digits);
        const fraction = String(value % factor).padStart(digits, '0');
        return money.formatToParts(value / factor).map(part => part.type === 'fraction' ? fraction : part.value).join('');
      };
      const keys = ['item', ...Object.keys(optional).filter(key => draft.columns[key])];
      let subtotal = 0n, tax = 0n;
      const rows = draft.rows.map((row, index) => {
        const price = scaled(row.price, digits);
        const quantity = draft.columns.quantity ? scaled(row.quantity, 3) : 1000n;
        const discount = draft.columns.discount ? scaled(row.discount, 2) : 0n;
        const rate = draft.columns.tax ? scaled(row.tax, 2) : 0n;
        const net = rounded(price * quantity * (10000n - discount), 10000000n);
        find(`[data-line-total="${index}"]`).textContent = row.item.trim() ? amount(net) : '';
        if (!row.item.trim()) return '';
        subtotal += net;
        tax += rounded(net * rate, 10000n);
        const cells = {item:row.item, quantity:row.quantity, price:amount(price), discount:row.discount+'%', tax:row.tax+'%'};
        return `<tr>${keys.map(key => `<td>${esc(cells[key])}</td>`).join('')}<td>${esc(amount(net))}</td></tr>`;
      }).join('');
      const [name, ...details] = String(draft.seller || '').split('\n');
      find('#invoicePaper').innerHTML = `
        <div class="invoice-paper-head">
          <div class="invoice-sender">${draft.logo ? `<img class="invoice-logo" src="${esc(draft.logo)}" alt="">` : ''}<div><strong class="invoice-seller-name">${esc(name)}</strong><div>${esc(details.join('\n'))}</div></div></div>
          ${draft.payment ? `<div class="invoice-payment"><strong>${caption('payment')}</strong><div>${esc(draft.payment)}</div></div>` : ''}
        </div>
        <div class="invoice-paper-meta">
          <div><strong>${caption('buyer')}</strong><div>${esc(draft.buyer)}</div></div>
          <dl>
            <div><dt>${caption('number')}</dt><dd>${esc(draft.number)}</dd></div>
            <div><dt>${caption('date')}</dt><dd>${dateText(draft.date)}</dd></div>
            ${draft.issued ? `<div><dt>${caption('issued')}</dt><dd>${dateText(draft.issued)}</dd></div>` : ''}
            ${draft.due ? `<div><dt>${caption('due')}</dt><dd>${dateText(draft.due)}</dd></div>` : ''}
          </dl>
        </div>
        <h2>${caption('title')}</h2>
        <table><thead><tr>${keys.map(key => `<th scope="col">${caption(key)}</th>`).join('')}<th scope="col">${caption('amount')}</th></tr></thead>
          <tbody>${rows}</tbody></table>
        <dl class="invoice-totals">
          <div><dt>${caption('subtotal')}</dt><dd>${esc(amount(subtotal))}</dd></div>
          ${draft.columns.tax ? `<div><dt>${caption('taxTotal')}</dt><dd>${esc(amount(tax))}</dd></div>` : ''}
          <div><dt>${caption('total')}</dt><dd>${esc(amount(subtotal + tax))}</dd></div>
        </dl>
        ${draft.notes ? `<section class="invoice-notes"><strong>${caption('notes')}</strong><div>${esc(draft.notes)}</div></section>` : ''}`;
      const totals = find('#invoiceLiveTotals');
      const totalKeys = draft.columns.tax ? ['subtotal','taxTotal','total'] : ['subtotal','total'];
      if (totals.querySelectorAll('dd').length !== totalKeys.length) {
        totals.innerHTML = `<dl class="invoice-totals">${totalKeys.map(key => `<div><dt>${editable(key)}</dt><dd></dd></div>`).join('')}</dl>`;
      }
      const printedTotals = find('#invoicePaper .invoice-totals').querySelectorAll('dd');
      totals.querySelectorAll('dd').forEach((cell, index) => { cell.textContent = printedTotals[index].textContent; });

    }

    function renderLogo() {
      find('#invoiceChooseLogo').innerHTML = draft.logo
        ? `<img class="invoice-logo" src="${esc(draft.logo)}" alt="Logo">`
        : t('Chọn hoặc kéo thả logo','Choose or drop a logo');
      find('#invoiceRemoveLogo').hidden = !draft.logo;
    }

    const valid = () => {
      for (const input of root.querySelectorAll('.invoice-input-table input[type="number"]')) {
        const isDecimal = !input.value || /^[0-9]{0,12}(?:\.[0-9]{1,3})?$/.test(input.value);
        input.setCustomValidity(isDecimal ? '' : 'Nhập số thập phân thông thường, ví dụ 12.50.');
      }
      const invalid = find('input:invalid');
      if (invalid) { invalid.reportValidity(); return false; }
      return true;
    };
    function switchDraft(next) {
      if (saving) return;
      if (dirty) { status('Hãy lưu bản nháp hiện tại trước khi chuyển hóa đơn.'); return; }
      draft = next;
      mount();
    }
    const confirmation = find('#invoiceConfirm');
    const confirmAction = find('#invoiceConfirmAction');
    function confirm(title, message, action, run) {
      if (saving) return;
      find('#invoiceConfirmTitle').textContent = title;
      find('#invoiceConfirmText').textContent = message;
      confirmAction.textContent = action;
      confirmAction.onclick = () => { confirmation.close(); run(); };
      confirmation.showModal();
    }
    find('#invoiceCancel').onclick = () => confirmation.close();
    find('#invoiceReset').onclick = () => {
      const reset = () => { draft = fresh(); dirty = false; mount(); };
      if (!dirty) { reset(); return; }
      confirm(t('Về mẫu mặc định?','Open default template?'),
        t('Thay đổi chưa lưu sẽ bị bỏ. Các hóa đơn đã lưu vẫn ở trong danh sách.',
          'Unsaved changes will be discarded. Saved invoices stay in the list.'),
        t('Về mẫu mặc định','Open default template'), reset);
    };
    function deleteSaved(selected) {
      confirm(t('Xóa hóa đơn đã lưu?','Delete saved invoice?'),
        t('Xóa vĩnh viễn “','Permanently delete “') + selected.name + '”?',
        t('Xóa hóa đơn','Delete invoice'), async () => {
          if (saving) return;
          saving = true;
          const editor = find('.invoice-editor');
          editor.inert = true;
          try {
            await api('/api/records/' + selected.id, {method:'DELETE'});
            records = records.filter(record => record.id !== selected.id);
            if (draft.id === selected.id) { draft = fresh(); dirty = false; }
            if (editor.isConnected) {
              mount();
              root.querySelector('#invoiceSaved').open = true;
              root.querySelector('#invoiceSaved summary').focus();
              status(t('Đã xóa hóa đơn.','Invoice deleted.'));
            }
          } catch (error) {
            if (editor.isConnected) status(error.message);
          } finally {
            editor.inert = false;
            saving = false;
          }
        });
    }
    find('#invoiceNew').onclick = () => {
      const latest = saved[0] || {};
      switchDraft(fresh(Object.fromEntries(sellerFields.filter(key => latest[key]).map(key => [key, latest[key]]))));
    };
    const savedMenu = find('#invoiceSaved');
    savedMenu.onkeydown = event => {
      if (event.key !== 'Escape') return;
      savedMenu.open = false;
      savedMenu.querySelector('summary').focus();
    };
    for (const row of savedMenu.querySelectorAll('[data-saved-id]')) {
      const selected = saved.find(record => record.id === Number(row.dataset.savedId));
      row.querySelector('[data-saved-open]').onclick = () => {
        savedMenu.open = false;
        if (selected.id !== draft.id) switchDraft(structuredClone(selected));
      };
      row.querySelector('[data-saved-delete]').onclick = () => deleteSaved(selected);
      row.onsubmit = async event => {
        event.preventDefault();
        if (saving) return;
        const input = row.elements.namedItem('name');
        const name = input.value.trim();
        if (!name || name === selected.name) { input.value = selected.name; return; }
        saving = true;
        row.inert = true;
        try {
          await post('/api/records', {id:selected.id, kind:'invoice', name});
          selected.name = name;
          const current = records.find(record => record.id === selected.id);
          if (current) current.name = name;
          if (draft.id === selected.id) {
            draft.name = name;
            if (savedMenu.isConnected) savedMenu.querySelector('summary').textContent = name;
          }
          if (row.isConnected) status(t('Đã đổi tên bản nháp.','Draft renamed.'));
        } catch (error) {
          if (row.isConnected) status(error.message);
        } finally {
          row.inert = false;
          saving = false;
        }
      };
    }
    find('#invoiceClient').onchange = event => {
      const client = clients.find(item => item.id === Number(event.target.value));
      if (!client) return;
      draft.buyer = [client.name, client.company, client.address, client.email].filter(Boolean).join('\n');
      find('[data-invoice-field="buyer"]').value = draft.buyer;
      change();
    };
    find('#invoiceColumns').onchange = event => {
      draft.columns[event.target.value] = event.target.checked;
      renderRows();
      change();
    };
    find('#invoiceAdd').onclick = () => {
      draft.rows.push(blankRow());
      renderRows();
      find(`[data-row="${draft.rows.length-1}"]`).focus();
      change();
    };
    find('#invoiceRows').onclick = event => {
      const button = event.target.closest('[data-remove]');
      if (!button) return;
      draft.rows.splice(Number(button.dataset.remove), 1);
      if (!draft.rows.length) draft.rows.push(blankRow());
      renderRows();
      change();
    };
    const editor = find('.invoice-editor');
    editor.onkeydown = event => {
      if (event.key !== 'Enter' || !event.target.matches('[data-invoice-caption]')) return;
      event.preventDefault();
      event.target.blur();
    };
    editor.addEventListener('focusout', event => {
      const key = event.target.dataset.invoiceCaption;
      if (key) event.target.textContent = draft.labels?.[labelKey(key)] || defaults[key];
    });
    editor.oninput = event => {
      const captionKey = event.target.dataset.invoiceCaption;
      if (captionKey) {
        const value = event.target.textContent.trim().replace(/\s+/g, ' ').slice(0, 80);
        draft.labels ??= {};
        if (value) draft.labels[labelKey(captionKey)] = value;
        else delete draft.labels[labelKey(captionKey)];
        change();
        return;
      }
      const {invoiceField, row, key} = event.target.dataset;
      if (event.target.type === 'number') event.target.setCustomValidity('');
      if (event.target.hasAttribute('data-invoice-seller')) {
        draft.seller = [find('#invoiceSellerName').value, find('#invoiceSellerDetails').value].join('\n');
      } else if (invoiceField) draft[invoiceField] = event.target.value;
      else if (row !== undefined) draft.rows[Number(row)][key] = event.target.value;
      else return;
      if (event.target.type === 'date') {
        find(`[data-date-text="${invoiceField}"]`).textContent = dateText(event.target.value) || '—';
      }
      if (invoiceField === 'language') {
        dirty = true;
        mount();
        root.querySelector('#invoiceLanguage').focus();
        return;
      }
      if (invoiceField === 'currency') renderRows();
      change();
    };
    const logoButton = find('#invoiceChooseLogo');
    const logoInput = find('#invoiceLogo');
    let logoRequest = 0;
    function loadLogo(file) {
      if (!file) return;
      const request = ++logoRequest;
      if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 131072) {
        status('Chọn ảnh PNG, JPEG hoặc WebP tối đa 128 KB.');
        return;
      }
      const targetDraft = draft;
      const reader = new FileReader();
      reader.onload = () => {
        if (draft !== targetDraft || !logoButton.isConnected || logoRequest !== request) return;
        draft.logo = reader.result;
        status('');
        renderLogo();
        change();
      };
      reader.onerror = () => status('Chưa đọc được ảnh logo.');
      reader.readAsDataURL(file);
    }
    logoButton.onclick = () => logoInput.click();
    logoInput.onchange = () => {
      loadLogo(logoInput.files[0]);
      logoInput.value = '';
    };
    logoButton.ondragover = event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      logoButton.classList.add('invoice-drag-over');
    };
    logoButton.ondragleave = () => logoButton.classList.remove('invoice-drag-over');
    logoButton.ondrop = event => {
      event.preventDefault();
      logoButton.classList.remove('invoice-drag-over');
      if (!saving) loadLogo(event.dataTransfer.files[0]);
    };
    find('#invoiceRemoveLogo').onclick = () => {
      logoRequest++;
      draft.logo = '';
      find('#invoiceLogo').value = '';
      renderLogo();
      change();
    };
    find('#invoiceSave').onclick = async () => {
      if (saving || !valid()) return;
      saving = true;
      const editor = find('.invoice-editor');
      const controls = [...editor.querySelectorAll('button,input,textarea,select')];
      controls.forEach(control => { control.disabled = true; });
      try {
        const name = draft.name || [draft.number, draft.buyer.split('\n')[0]].filter(Boolean).join(' · ').slice(0, 120) || t('Hóa đơn nháp','Invoice draft');
        const record = await post('/api/records', {...draft, name, kind:'invoice'});
        draft = structuredClone(record);
        dirty = false;
        const index = records.findIndex(item => item.id === record.id);
        if (index < 0) records.unshift(record);
        else records[index] = record;
        if (editor.isConnected) {
          mount();
          status(t('Đã lưu bản nháp.','Draft saved.'));
        }
      } catch (error) {
        if (editor.isConnected) status(error.message);
      } finally {
        saving = false;
        controls.forEach(control => { control.disabled = false; });
      }
    };
    find('#invoicePdf').onclick = async event => {
      if (!valid()) return;
      const button = event.currentTarget;
      button.disabled = true;
      status('');
      try {
        await InvoicePdf.save(find('#invoicePaper').cloneNode(true), draft.number);
      } catch {
        status(t('Chưa tải được PDF. Vui lòng thử lại.', 'Could not download PDF. Please try again.'));
      } finally {
        button.disabled = false;
      }
    };
    find('#invoicePrint').onclick = () => {
      if (!valid()) return;
      status('');
      window.print();
    };
    renderLogo();
    renderRows();
    preview();
  }

  return {mount};
})();
