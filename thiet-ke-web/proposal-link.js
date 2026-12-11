const Studio = (() => {
  let pendingJob;
  let hostDialog, hostBar, hostTitle, hostFrame;

  function closeHostTools() {
    hostFrame?.remove();
    hostFrame = null;
    if (hostDialog?.open) hostDialog.close();
  }

  function ensureHostDialog() {
    if (hostDialog) return hostDialog;
    hostDialog = document.createElement('dialog');
    hostDialog.id = 'studioToolsHost';
    hostDialog.className = 'studio-tools-host';
    hostDialog.setAttribute('aria-label', 'Kho mẫu thư và thư đã gửi');
    hostDialog.innerHTML = '<div id="studioToolsHostBar" class="studio-tools-bar"><strong id="studioToolsHostTitle">Thư đã gửi</strong><button type="button" id="studioToolsHostClose">Đóng</button></div>';
    document.body.append(hostDialog);
    hostBar = hostDialog.querySelector('#studioToolsHostBar');
    hostTitle = hostDialog.querySelector('#studioToolsHostTitle');
    hostDialog.querySelector('#studioToolsHostClose').onclick = closeHostTools;
    hostDialog.addEventListener('click', event => {
      if (event.target === hostDialog) closeHostTools();
    });
    hostDialog.addEventListener('close', () => {
      hostFrame?.remove();
      hostFrame = null;
    });
    return hostDialog;
  }

  function openHostTools(mode, jobContext) {
    const dialog = ensureHostDialog();
    const frame = document.createElement('iframe');
    frame.title = mode === 'archive' ? 'Thư đã gửi' : 'Kho mẫu thư';
    frame.src = '../mo-phong-studio-khung-thu-mau.html?v=40&embedded=' + encodeURIComponent(mode);
    hostBar.hidden = mode === 'library';
    hostTitle.textContent = mode === 'archive' ? 'Thư đã gửi' : 'Kho mẫu thư';
    frame.addEventListener('load', () => {
      if (mode === 'library' && jobContext) {
        frame.contentWindow.postMessage({
          type: 'proposal-job-context',
          name: jobContext.name || '',
          notes: jobContext.notes || '',
          selection: jobContext.selection || null
        }, location.origin === 'null' ? '*' : location.origin);
      }
    }, {once: true});
    hostFrame?.remove();
    hostFrame = frame;
    dialog.append(frame);
    if (!dialog.open) dialog.showModal();
  }

  window.addEventListener('message', event => {
    if (event.origin !== location.origin && event.origin !== 'null') return;
    const studioFrame = document.querySelector('#content iframe[data-studio]');
    if (event.source === studioFrame?.contentWindow && event.data?.type === 'open-host-studio-tools') {
      openHostTools(event.data.mode === 'archive' ? 'archive' : 'library', event.data.job || null);
      return;
    }
    if (event.source === hostFrame?.contentWindow && event.data?.type === 'proposal-reference') {
      studioFrame?.contentWindow?.postMessage(event.data, location.origin === 'null' ? '*' : location.origin);
      closeHostTools();
    }
  });

  function ensureHeaderActions() {
    const header = document.querySelector('main > header');
    if (!header) return;
    let bar = header.querySelector('.studio-header-actions');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'studio-header-actions';
      bar.innerHTML = '<a href="../mo-phong-studio-khung-thu-mau.html" target="_blank" rel="noopener">Mở bản cũ</a><button type="button" id="studioHeaderLibrary">Kho mẫu thư</button><button type="button" id="studioHeaderSent">Thư đã gửi</button>';
      const sendToFrame = type => {
        const frame = document.querySelector('#content iframe[data-studio]');
        if (frame?.contentWindow) {
          frame.contentWindow.postMessage({type}, location.origin === 'null' ? '*' : location.origin);
        }
      };
      bar.querySelector('#studioHeaderLibrary').onclick = () => sendToFrame('open-studio-library');
      bar.querySelector('#studioHeaderSent').onclick = () => sendToFrame('open-studio-archive');
      header.append(bar);
    }
  }

  function render(which) {
    ensureHeaderActions();
    const content = document.querySelector('#content');
    const archive = which === 'archive';
    const current = content.querySelector('iframe[data-studio]');
    if (current && current.dataset.studio === which && !pendingJob) return;

    const frame = document.createElement('iframe');
    frame.dataset.studio = which;
    frame.title = 'Proposal Studio';
    frame.src = './proposal-studio.html?v=40' + (archive ? '&archive=1' : '');
    Object.assign(frame.style, {display:'block', width:'100%', height:'max(580px, calc(100vh - 96px))', minHeight:'580px', border:'0'});
    const job = pendingJob;
    pendingJob = null;
    if (job) {
      frame.addEventListener('load', () => {
        frame.contentWindow.postMessage({type:'freelance-preview-job', job}, location.origin);
      }, {once:true});
    }
    content.replaceChildren(frame);
  }

  function open(item) {
    if (item) pendingJob = {name:item.name, notes:item.requirements || item.notes || ''};
    changeView('proposal');
    return true;
  }

  return {render, open, openForJob:open};
})();
