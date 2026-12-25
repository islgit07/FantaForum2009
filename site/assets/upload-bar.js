/* 怪啖论坛 · 独立页面上传进度条（photos / xmas / wolf 等未加载 forum.js 的页面） */
'use strict';
window.FFUpload = (() => {
  let timer = null;
  function barEl() {
    let el = document.getElementById('ff-upload-bar');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'ff-upload-bar';
    el.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:99999;'
      + 'min-width:280px;max-width:min(92vw,420px);padding:10px 14px;border-radius:4px;'
      + 'background:rgba(14,18,22,.95);border:1px solid #8a4b3b;color:#e9dfd6;'
      + 'box-shadow:0 8px 28px rgba(0,0,0,.55);font:12px/1.5 SimSun,serif;display:none';
    el.innerHTML = '<div class="ff-ub-tx" style="margin-bottom:6px">上传中…</div>'
      + '<div class="ff-ub-track" style="height:6px;background:rgba(255,255,255,.12);border-radius:3px;overflow:hidden">'
      + '<i style="display:block;height:100%;width:0;background:#ed3828;transition:width .15s"></i></div>'
      + '<div class="ff-ub-sub" style="margin-top:4px;text-align:right;color:#9aa2a8;font:11px/1.4 Courier New,monospace"></div>';
    document.body.appendChild(el);
    return el;
  }
  function show(pct, text, detail) {
    if (timer) { clearTimeout(timer); timer = null; }
    const el = barEl();
    el.style.display = 'block';
    el.querySelector('.ff-ub-tx').textContent = text || '上传中…';
    el.querySelector('.ff-ub-track i').style.width = Math.max(0, Math.min(100, pct)) + '%';
    el.querySelector('.ff-ub-sub').textContent = (detail ? detail + ' · ' : '') + Math.round(pct) + '%';
  }
  function hide(delay) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { const el = document.getElementById('ff-upload-bar'); if (el) el.style.display = 'none'; }, delay || 1200);
  }
  function send(path, body, contentType, label) {
    return new Promise((resolve, reject) => {
      const payload = typeof body === 'string' ? body : JSON.stringify(body || {});
      const xhr = new XMLHttpRequest();
      xhr.open('POST', path);
      xhr.setRequestHeader('Content-Type', contentType || 'application/json');
      show(0, label || '上传中…');
      xhr.upload.onprogress = e => {
        if (!e.lengthComputable) return;
        show(e.loaded * 100 / e.total, label || '上传中…',
          (e.loaded / 1048576).toFixed(2) + '/' + (e.total / 1048576).toFixed(2) + 'MB');
      };
      xhr.onload = () => {
        let d = {};
        try { d = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300 && !d.error) {
          show(100, '上传完成'); hide(); resolve(d);
        } else { hide(0); reject(new Error(d.error || ('提交失败（' + xhr.status + '）'))); }
      };
      xhr.onerror = () => { hide(0); reject(new Error('网络中断，上传失败。')); };
      xhr.ontimeout = () => { hide(0); reject(new Error('上传超时，请重试。')); };
      xhr.send(payload);
    });
  }
  return { show, hide, post: (path, body, label) => send(path, body, 'application/json', label), send };
})();
