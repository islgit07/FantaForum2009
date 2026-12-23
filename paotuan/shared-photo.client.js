'use strict';
window.SharedPhoto = (() => {
  let ink, ctx, thumb, viewer, full, caption, fileInput, shown = '', busy = false, resumeDuel = false;
  const escape = value => String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const photo = () => ctx.getRoom().channels?.find(c => c.id === ctx.getChannel())?.sharedPhoto;
  const endpoint = channel => '/api/shared-photo?' + new URLSearchParams({channel,me:ctx.getMe()});
  function render() {
    if (!ctx) return;
    const p = photo(), url = p?.url || '';
    thumb.hidden = !url;
    if (url !== shown) {
      ink.close();
      shown = url;
      viewer.classList.remove('zoomed');
      if (url) { thumb.querySelector('img').src = url; full.src = url; if (viewer.open) ink.open(ctx.getChannel(),ctx.getMe(),url); }
      else { thumb.querySelector('img').removeAttribute('src'); full.removeAttribute('src'); if (viewer.open) viewer.close(); }
    }
    caption.textContent = p?.name || '主持人图片';
    full.alt = caption.textContent;
  }
  function openViewer() {
    render(); if (!shown || viewer.open) return;
    resumeDuel = !!window.DuelPanel?.active() && !document.getElementById('ward-layout')?.classList.contains('folded');
    if (resumeDuel) window.DuelPanel.fold(true);
    viewer.showModal();
    ink.open(ctx.getChannel(),ctx.getMe(),shown);
  }
  function panelHtml() {
    const p = photo(), editable = ctx.isDm();
    return '<div class="host-intro"><strong>共享图片</strong>点顶栏缩略图即可查看、画画。换图或撤下会清除标注。</div>'
      + (p ? '<button type="button" class="shared-photo-preview" data-photo-view><img src="'+escape(p.url)+'" alt="当前共享图片"><span>打开图片并标注</span></button>'
        : '<div class="shared-photo-empty">选择一张地图、线索或场景图</div>')
      + (editable ? '<div class="btn-row"><button type="button" class="primary" data-photo-upload'+(busy?' disabled':'')+'>'+(busy?'正在上传…':p?'替换图片':'上传图片')+'</button>'
        +(p?'<button type="button" data-photo-remove'+(busy?' disabled':'')+'>撤下图片</button>':'')+'</div><p class="hint">支持 JPG、PNG、WebP、GIF，选择后自动处理大图。</p>'
        : '<p class="hint">由本频道主持人上传和替换图片。</p>');
  }
  function setBusy(value) {
    busy = value;
    document.querySelectorAll('[data-photo-upload],[data-photo-remove]').forEach(b => { b.disabled = value; });
  }
  async function upload(file, channel) {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error('请选择 JPG、PNG、WebP 或 GIF 图片');
    if (file.size > 25 * 1024 * 1024) throw new Error('请选择小于 25 MB 的图片');
    const bitmap = await createImageBitmap(file);
    let blob;
    try {
      const scale = Math.min(1,2560/Math.max(bitmap.width,bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(bitmap.width*scale)); canvas.height = Math.max(1,Math.round(bitmap.height*scale));
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
      blob = await new Promise(resolve => canvas.toBlob(resolve,'image/webp',.92));
    } finally { bitmap.close(); }
    if (!blob || blob.size > 8 * 1024 * 1024) throw new Error('图片处理失败或体积过大，请换一张图片');
    const response = await fetch(endpoint(channel)+'&name='+encodeURIComponent(file.name),{method:'POST',body:blob});
    const result = await response.json();
    if (!response.ok || result.error) throw new Error(result.error || '上传失败');
  }
  async function act(work, success) {
    if (busy) return;
    setBusy(true);
    try { await work(); await ctx.reload(); ctx.toast(success); }
    catch (err) { ctx.toast(err.message || '操作失败，请重试'); }
    finally { setBusy(false); ctx.refreshPanel(); }
  }
  function setup(options) {
    ctx = options;
    thumb = document.createElement('button'); thumb.id = 'shared-photo-thumb'; thumb.type = 'button'; thumb.hidden = true;
    thumb.title = '主持人图片 · 点击放大'; thumb.setAttribute('aria-label','查看主持人共享图片');
    thumb.innerHTML = '<img alt="共享图片缩略图"><span>查看图片</span>';
    document.getElementById('top-channel').after(thumb);
    thumb.addEventListener('click',openViewer);
    viewer = document.createElement('dialog'); viewer.id = 'shared-photo-viewer';
    viewer.innerHTML = `<div class="shared-photo-heading"><span></span><small data-ink-status role="status"></small>
      <button type="button" data-close aria-label="关闭图片">关闭 ✕</button></div>
      <div class="shared-photo-full"><div class="photo-stage"><img draggable="false"><canvas aria-label="共享标注图层"></canvas></div></div>
      <div class="photo-toolbar">
        <button type="button" data-ink="pen" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="m4 15 12-12 5 5-12 12-6 1zM13 6l5 5"/></svg>画笔</button>
        <button type="button" data-ink="erase" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="M9 20 3 14 14 3l7 7-10 10H9zm-1-11 7 7m-5 4h11"/></svg>橡皮擦</button>
        <small>再点工具退出，点图缩放</small>
      </div>`;
    ink = window.PhotoInk(viewer);
    document.body.append(viewer);
    caption = viewer.querySelector('span'); full = viewer.querySelector('img');
    full.title = '点击按原尺寸查看，再点一次适应窗口';
    full.onclick = () => viewer.classList.toggle('zoomed');
    viewer.querySelector('[data-close]').onclick = () => viewer.close();
    viewer.addEventListener('click',e => { if (e.target === viewer) viewer.close(); });
    viewer.addEventListener('close',() => { ink.close(); if (resumeDuel && window.DuelPanel?.active()) window.DuelPanel.fold(false); resumeDuel = false; });
    viewer.addEventListener('keydown',e => e.stopPropagation());
    fileInput = document.createElement('input'); fileInput.type = 'file'; fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif'; fileInput.hidden = true;
    document.body.append(fileInput);
    let uploadChannel = '';
    fileInput.addEventListener('change',() => {
      const file = fileInput.files[0]; fileInput.value = '';
      if (file) act(() => upload(file,uploadChannel),'图片已共享给本频道所有人');
    });
    document.getElementById('combat-body').addEventListener('click',e => {
      if (e.target.closest('[data-photo-view]')) openViewer();
      if (e.target.closest('[data-photo-upload]') && ctx.isDm() && !busy) { uploadChannel = ctx.getChannel(); fileInput.click(); }
      if (e.target.closest('[data-photo-remove]') && ctx.isDm()) {
        const channel = ctx.getChannel();
        act(async() => {
          const response = await fetch(endpoint(channel),{method:'DELETE'}); const result = await response.json();
          if (!response.ok || result.error) throw new Error(result.error || '撤下失败');
        },'图片已撤下');
      }
    });
  }
  return { setup, render, panelHtml };
})();
