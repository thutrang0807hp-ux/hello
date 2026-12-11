const Studio = (() => {
  let pendingJob;

  function render(which) {
    const content = document.querySelector('#content');
    const archive = which === 'archive';
    const current = content.querySelector('iframe[data-studio]');
    if (current && current.dataset.studio === which && !pendingJob) return;

    const frame = document.createElement('iframe');
    frame.dataset.studio = which;
    frame.title = 'Proposal Studio';
    frame.src = './proposal-studio.html?v=3' + (archive ? '&archive=1' : '');
    Object.assign(frame.style, {display:'block', width:'100%', minHeight:'560px', border:'0'});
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
