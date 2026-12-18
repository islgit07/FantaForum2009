/* 怪啖论坛 · 正文图片点击放大（帖子 / 频道 / 调查委托正文 / 委托封面）
 * 独立脚本，不改动 forum.js；委托评论图自带的 cm-lightbox 不受影响。
 * 拦截 .inline-img（帖子/委托正文）与 #q-cover（委托封面）点击，弹全屏查看。 */
'use strict';
(function () {
  if (window.__ffImageLightboxReady) return;
  window.__ffImageLightboxReady = true;

  /* 样式独立注入，避免改动 forum.css 及破缓存 */
  var STYLE_ID = 'ff-img-lb-style';
  if (!document.getElementById(STYLE_ID)) {
    var css = [
      '.ff-img-lb{position:fixed;inset:0;z-index:10000;display:grid;place-items:center;padding:24px;background:#000e;cursor:zoom-out}',
      '.ff-img-lb[hidden]{display:none!important}',
      '.ff-img-lb img{max-width:100%;max-height:92vh;width:auto;height:auto;object-fit:contain;border:1px solid #5a4a42;box-shadow:0 8px 48px #000b;cursor:default}',
      '.ff-img-lb-close{position:absolute;right:18px;top:14px;width:42px;height:42px;font-size:26px;line-height:1;color:#fff;background:#0009;border:1px solid #777;cursor:pointer}',
      '.ff-img-lb-close:hover{background:#c85050}',
      '.inline-img,.quest-hero #q-cover{cursor:zoom-in}'
    ].join('');
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  var box = null, imgEl = null;

  function ensureBox() {
    if (box) return;
    box = document.createElement('div');
    box.className = 'ff-img-lb';
    box.hidden = true;
    var btn = document.createElement('button');
    btn.className = 'ff-img-lb-close';
    btn.type = 'button';
    btn.setAttribute('aria-label', '关闭');
    btn.textContent = '×';
    imgEl = document.createElement('img');
    imgEl.alt = '放大图片';
    box.appendChild(btn);
    box.appendChild(imgEl);
    document.body.appendChild(box);

    btn.addEventListener('click', close);
    box.addEventListener('click', function (e) {
      if (e.target === box) close();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !box.hidden) close();
    });
  }

  function open(url) {
    if (!url) return;
    ensureBox();
    imgEl.src = url;
    box.hidden = false;
  }

  function close() {
    if (!box) return;
    box.hidden = true;
    imgEl.removeAttribute('src');
  }

  /* 捕获阶段拦截：抢在 inline-img-link 的 <a target=_blank> 默认跳转之前 */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var im = t.closest('.inline-img');
    if (im) {
      e.preventDefault();
      open(im.currentSrc || im.src);
      return;
    }
    var cover = t.closest('#q-cover');
    if (cover) {
      /* 封面被点开时只放大，不触发任何链接行为 */
      e.preventDefault();
      open(cover.currentSrc || cover.src);
    }
  }, true);
})();
