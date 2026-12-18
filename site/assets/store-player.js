/* GR4VES 迷你点唱机（悬浮窗）
 * 多个页面共用：左下角一个圆形小唱片，点开可播曲库里的曲子。
 * 不写任何论坛数据；音量沿用 gr4ves_vol。
 * 皮肤只跟随海龟汤（手绘墨迹）与狼人杀（壁画金），其余页面用默认红黑。
 * 圆形按钮可拖拽到任意位置，位置按页面记在 localStorage。 */
(function () {
  'use strict';
  if (window.__gr4vesMiniPlayer) return;
  window.__gr4vesMiniPlayer = true;

  var css = ''
    + '.mx-root{position:fixed;left:12px;bottom:var(--mx-bottom,12px);z-index:36;width:var(--mx-size);height:var(--mx-size);'
    + '  --mx-size:48px;'
    + '  --mx-font:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;'
    + '  --mx-bg1:#211210;--mx-bg2:#0c0909;--mx-pop:rgba(11,8,8,.97);'
    + '  --mx-line:#5d2820;--mx-line2:#351713;--mx-line3:#2b1714;--mx-line4:#1e1514;'
    + '  --mx-text:#f0d9d4;--mx-text2:#e8e1d8;--mx-mute:#a9a098;--mx-mute2:#8d857d;--mx-mute3:#7b736b;'
    + '  --mx-accent:#ed3828;--mx-accent2:#ff5940;--mx-on:rgba(237,56,40,.1);'
    + '  --mx-btn:#1a1312;--mx-btnline:#40231e;--mx-main:#ed3828;--mx-mainline:#ed3828;--mx-maintext:#fff;'
    + '  --mx-v1:#ded7c9;--mx-v2:#161212;--mx-v3:#5d3b33;--mx-v4:#0b0909;--mx-disc:#402420;'
    + '  --mx-d1:#d9d2c6;--mx-d2:#171313;--mx-d3:#5d3b33;--mx-d4:#0b0909;'
    + '  --mx-track:#2a1b18;--mx-bar:#ed3828;--mx-scroll:#5d2820;'
    + '  --mx-r1:20px;--mx-r2:11px;--mx-r3:6px;--mx-r4:2px;--mx-inner:transparent;--mx-bw:1px;'
    + '  --mx-x:#9a918a;--mx-name:#f1e9df;--mx-btntext:#e7ded4;--mx-mainhover:#ff5940;'
    + '  --mx-head:linear-gradient(90deg,rgba(237,56,40,.16),transparent);'
    + '  --mx-shadow:0 4px 18px rgba(0,0,0,.55);--mx-popshadow:0 12px 40px rgba(0,0,0,.72);'
    + '  --mx-titleshadow:none;'
    + '  font-family:var(--mx-font);}'
    + '.mx-root *{box-sizing:border-box;}'
    + '.mx-root button{cursor:pointer;font:inherit;}'

    /* 海龟汤：手绘墨迹（骨白 + 蓝紫 + 血红），边框抖成手绘 */
    + '.mx-root[data-theme="ink"]{'
    + '  --mx-font:"KaiTi","STKaiti","Kaiti SC","楷体","Songti SC","SimSun","Noto Serif CJK SC",serif;'
    + '  --mx-bg1:rgba(10,10,14,.88);--mx-bg2:rgba(5,5,8,.92);--mx-pop:rgba(7,7,10,.97);'
    + '  --mx-line:rgba(233,229,219,.6);--mx-line2:rgba(233,229,219,.2);--mx-line3:rgba(233,229,219,.16);--mx-line4:rgba(233,229,219,.1);'
    + '  --mx-text:#e9e5db;--mx-text2:#ece8de;--mx-mute:#8f897e;--mx-mute2:#8f897e;--mx-mute3:#7c766c;'
    + '  --mx-accent:#6f6aff;--mx-accent2:#a9a6ff;--mx-on:rgba(77,71,230,.18);'
    + '  --mx-btn:rgba(0,0,0,.44);--mx-btnline:rgba(233,229,219,.22);--mx-main:rgba(179,38,30,.9);--mx-mainline:rgba(179,38,30,.9);--mx-maintext:#f4dcd9;'
    + '  --mx-v1:#e9e5db;--mx-v2:#0b0b10;--mx-v3:#4d47e6;--mx-v4:#050507;--mx-disc:rgba(233,229,219,.4);'
    + '  --mx-d1:#e9e5db;--mx-d2:#0b0b10;--mx-d3:#4d47e6;--mx-d4:#050507;'
    + '  --mx-track:rgba(233,229,219,.16);--mx-bar:#6f6aff;--mx-scroll:rgba(233,229,219,.3);'
    + '  --mx-r2:255px 16px 225px 16px / 16px 225px 16px 255px;'
    + '  --mx-r3:225px 9px 255px 9px / 9px 255px 9px 225px;--mx-r4:5px 3px 6px 4px / 4px 6px 3px 5px;'
    + '  --mx-inner:rgba(77,71,230,.5);--mx-bw:1.5px;'
    + '  --mx-x:#8f897e;--mx-name:#ece8de;--mx-btntext:#d9d5cb;--mx-mainhover:rgba(205,52,42,.95);'
    + '  --mx-head:linear-gradient(90deg,rgba(77,71,230,.2),transparent);'
    + '  --mx-titleshadow:2px 0 0 rgba(179,38,30,.6),0 0 12px rgba(0,0,0,.9);}'

    /* 狼人杀：中世纪壁画（藏青 + 金） */
    + '.mx-root[data-theme="fresco"]{'
    + '  --mx-font:"Songti SC","STSong","Noto Serif CJK SC","Noto Serif SC","Source Han Serif SC","SimSun",serif;'
    + '  --mx-bg1:#1e2947;--mx-bg2:#0f1528;--mx-pop:rgba(13,17,30,.97);'
    + '  --mx-line:rgba(217,182,96,.5);--mx-line2:rgba(217,182,96,.24);--mx-line3:rgba(217,182,96,.18);--mx-line4:rgba(217,182,96,.12);'
    + '  --mx-text:#ece4d2;--mx-text2:#ece4d2;--mx-mute:#a79c88;--mx-mute2:#a79c88;--mx-mute3:#847b6c;'
    + '  --mx-accent:#d9b660;--mx-accent2:#f6e6b4;--mx-on:rgba(217,182,96,.14);'
    + '  --mx-btn:#141b30;--mx-btnline:rgba(217,182,96,.3);--mx-main:#d9b660;--mx-mainline:#f6e6b4;--mx-maintext:#1a1206;'
    + '  --mx-v1:#f6e6b4;--mx-v2:#141a2c;--mx-v3:#7d2b22;--mx-v4:#0a0c16;--mx-disc:rgba(217,182,96,.45);'
    + '  --mx-d1:#f6e6b4;--mx-d2:#141a2c;--mx-d3:#7d2b22;--mx-d4:#0a0c16;'
    + '  --mx-track:rgba(217,182,96,.18);--mx-bar:#d9b660;--mx-scroll:rgba(217,182,96,.4);'
    + '  --mx-r2:3px;--mx-r3:3px;--mx-r4:2px;--mx-bw:1.5px;'
    + '  --mx-x:#a79c88;--mx-name:#ece4d2;--mx-btntext:#ece4d2;--mx-mainhover:#f0d795;'
    + '  --mx-head:linear-gradient(90deg,rgba(125,43,34,.5),transparent);'
    + '  --mx-titleshadow:2px 2px 0 rgba(125,43,34,.85);}'

    /* 圆形悬浮按钮：只有一张唱片，没有文字 */
    + '.mx-chip{position:relative;display:flex;align-items:center;justify-content:center;width:var(--mx-size);height:var(--mx-size);padding:0;'
    + '  border:var(--mx-bw) solid var(--mx-line);border-radius:50%;'
    + '  background:radial-gradient(circle at 50% 34%,var(--mx-bg1),var(--mx-bg2));color:var(--mx-text);'
    + '  box-shadow:var(--mx-shadow);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;'
    + '  -webkit-tap-highlight-color:transparent;}'
    + '.mx-chip::after{content:\'\';position:absolute;inset:3px;border:1.2px dashed var(--mx-inner);border-radius:50%;pointer-events:none;}'
    + '.mx-chip:hover{border-color:var(--mx-accent);}'
    + '.mx-chip.on{border-color:var(--mx-accent);box-shadow:0 0 0 3px var(--mx-on),var(--mx-shadow);}'
    + '.mx-chip.dragging{cursor:grabbing;}'
    + '.mx-vinyl{flex:0 0 auto;width:30px;height:30px;border-radius:50%;'
    + '  background:radial-gradient(circle,var(--mx-v1) 0 3px,var(--mx-v2) 3px 8px,var(--mx-v3) 8px 10px,var(--mx-v4) 10px);}'
    + '.mx-chip.on .mx-vinyl{animation:mxspin 2.2s linear infinite;}'
    + '@keyframes mxspin{to{transform:rotate(360deg);}}'
    + '.mx-pop{position:fixed;left:0;top:0;z-index:37;width:min(330px,calc(100vw - 24px));max-height:calc(100vh - 16px);'
    + '  display:flex;flex-direction:column;overflow:hidden;color:var(--mx-text2);'
    + '  border:var(--mx-bw) solid var(--mx-line);border-radius:var(--mx-r2);background:var(--mx-pop);'
    + '  box-shadow:var(--mx-popshadow);backdrop-filter:blur(6px);}'
    + '.mx-pop::after{content:\'\';position:absolute;inset:5px;border:1.2px dashed var(--mx-inner);border-radius:inherit;pointer-events:none;}'
    + '.mx-root[data-theme="ink"] .mx-chip::after,.mx-root[data-theme="ink"] .mx-pop::after{filter:url(#mxRough);}'
    + '.mx-pop[hidden]{display:none!important;}'
    + '.mx-head{display:flex;align-items:center;gap:8px;padding:9px 11px;border-bottom:1px solid var(--mx-line2);background:var(--mx-head);}'
    + '.mx-title{font-size:12px;font-weight:700;letter-spacing:.12em;color:var(--mx-accent2);text-shadow:var(--mx-titleshadow);}'
    + '.mx-full{margin-left:auto;font-size:11px;color:var(--mx-mute);text-decoration:none;}'
    + '.mx-full:hover{color:var(--mx-accent2);}'
    + '.mx-x{border:0;background:transparent;color:var(--mx-x);font-size:18px;line-height:1;padding:0 0 2px 2px;}'
    + '.mx-x:hover{color:var(--mx-accent2);}'
    + '.mx-now{display:flex;align-items:center;gap:10px;padding:10px 11px 4px;}'
    + '.mx-disc{flex:0 0 auto;width:36px;height:36px;border-radius:50%;'
    + '  background:radial-gradient(circle,var(--mx-d1) 0 3px,var(--mx-d2) 3px 9px,var(--mx-d3) 9px 11px,var(--mx-d4) 11px);'
    + '  border:1px solid var(--mx-disc);}'
    + '.mx-pop.on .mx-disc{animation:mxspin 3s linear infinite;}'
    + '.mx-nowmeta{min-width:0;display:flex;flex-direction:column;gap:2px;}'
    + '.mx-nowmeta b{font-size:13px;color:var(--mx-name);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}'
    + '.mx-nowmeta small{font-size:11px;color:var(--mx-mute2);}'
    + '.mx-progress{height:3px;margin:6px 11px 0;background:var(--mx-track);border-radius:var(--mx-r4);overflow:hidden;}'
    + '.mx-progress i{display:block;height:100%;width:0;background:var(--mx-bar);transition:width .2s linear;}'
    + '.mx-ctl{display:flex;align-items:center;gap:6px;padding:9px 11px;}'
    + '.mx-ctl>button{flex:0 0 auto;min-width:31px;height:29px;padding:0 7px;border:var(--mx-bw) solid var(--mx-btnline);border-radius:var(--mx-r3);'
    + '  background:var(--mx-btn);color:var(--mx-btntext);font-size:12px;}'
    + '.mx-ctl>button:hover{border-color:var(--mx-accent);color:var(--mx-accent2);}'
    + '.mx-ctl .mx-main{background:var(--mx-main);border-color:var(--mx-mainline);color:var(--mx-maintext);min-width:36px;font-size:14px;}'
    + '.mx-ctl .mx-main:hover{background:var(--mx-mainhover);color:var(--mx-maintext);}'
    + '.mx-ctl .mx-loop.on{color:var(--mx-accent2);border-color:var(--mx-accent);}'
    + '.mx-vol{margin-left:auto;display:flex;align-items:center;gap:4px;font-size:10px;color:var(--mx-mute2);}'
    + '.mx-vol input{width:58px;accent-color:var(--mx-accent);}'
    + '.mx-head,.mx-now,.mx-progress,.mx-ctl{flex:0 0 auto;}'
    + '.mx-list{flex:1 1 auto;min-height:56px;max-height:190px;overflow-y:auto;border-top:1px solid var(--mx-line3);'
    + '  scrollbar-width:thin;scrollbar-color:var(--mx-scroll) transparent;}'
    + '.mx-t{display:flex;align-items:center;gap:8px;padding:7px 11px;border-bottom:1px solid var(--mx-line4);font-size:12px;cursor:pointer;}'
    + '.mx-t:last-child{border-bottom:0;}'
    + '.mx-t:hover,.mx-t.on{background:var(--mx-on);}'
    + '.mx-t .idx{font:10px/1 "Courier New",monospace;color:var(--mx-mute3);flex:0 0 auto;}'
    + '.mx-t.on .idx{color:var(--mx-accent2);}'
    + '.mx-t .nm{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}'
    + '.mx-t.on .nm{color:var(--mx-accent2);}'
    + '.mx-t .by{font-size:10px;color:var(--mx-mute3);flex:0 0 auto;max-width:72px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}'
    + '.mx-empty{padding:12px;font-size:12px;color:var(--mx-mute2);text-align:center;}'
    + '@media(max-width:520px){.mx-root{left:8px;}.mx-pop{width:min(330px,calc(100vw - 16px));}}'
    + '@media(prefers-reduced-motion:reduce){.mx-chip.on .mx-vinyl,.mx-pop.on .mx-disc{animation:none!important;}}';

  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  /* 手绘抖动滤镜（只给墨迹皮肤的虚线内框用） */
  var defs = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  defs.setAttribute('width', '0');
  defs.setAttribute('height', '0');
  defs.setAttribute('aria-hidden', 'true');
  defs.style.position = 'absolute';
  defs.innerHTML = '<filter id="mxRough" x="-5%" y="-5%" width="110%" height="110%">'
    + '<feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="7" result="n"/>'
    + '<feDisplacementMap in="SourceGraphic" in2="n" scale="5" xChannelSelector="R" yChannelSelector="G"/></filter>';
  document.body.appendChild(defs);

  /* 皮肤只跟随海龟汤（墨迹）与狼人杀（壁画）；其余页面（含谁是卧底）用默认红黑。
     也可用 <html data-mx-theme="ink|fresco"> 强制指定。 */
  var theme = 'default';
  try {
    var forced = document.documentElement.getAttribute('data-mx-theme');
    var path = location.pathname || '';
    theme = forced || (/soup/i.test(path) ? 'ink' : (/wolf/i.test(path) ? 'fresco' : 'default'));
  } catch (_) {}

  var root = document.createElement('div');
  root.className = 'mx-root';
  root.setAttribute('data-theme', theme);
  root.innerHTML = ''
    + '<div class="mx-pop" id="mxPop" hidden>'
    + '  <div class="mx-head"><span class="mx-title">GR4VES</span>'
    + '    <a class="mx-full" href="/music" title="打开完整曲库">完整曲库 ↗</a>'
    + '    <button class="mx-x" id="mxClose" type="button" aria-label="收起">×</button></div>'
    + '  <div class="mx-now"><span class="mx-disc"></span><div class="mx-nowmeta">'
    + '    <b id="mxName">店里还没放唱片</b><small id="mxBy">点下面的唱片开始试听</small></div></div>'
    + '  <div class="mx-progress"><i id="mxBar"></i></div>'
    + '  <div class="mx-ctl">'
    + '    <button id="mxPrev" type="button" title="上一张">◀</button>'
    + '    <button id="mxPlay" class="mx-main" type="button" title="播放 / 暂停">▶</button>'
    + '    <button id="mxNext" type="button" title="下一张">▶|</button>'
    + '    <button id="mxLoop" class="mx-loop on" type="button" title="列表循环">↻</button>'
    + '    <label class="mx-vol"><span>音量</span><input id="mxVol" type="range" min="0" max="100" aria-label="音量"></label>'
    + '  </div>'
    + '  <div class="mx-list" id="mxList"><div class="mx-empty">读取曲库中…</div></div>'
    + '</div>'
    + '<button class="mx-chip" id="mxChip" type="button" title="点唱机"><span class="mx-vinyl"></span></button>';
  document.body.appendChild(root);

  function $(id) { return document.getElementById(id); }
  var chip = $('mxChip'), pop = $('mxPop'), nameEl = $('mxName'), byEl = $('mxBy');
  var bar = $('mxBar'), listEl = $('mxList'), playBtn = $('mxPlay'), loopBtn = $('mxLoop');
  var audio = new Audio();
  audio.preload = 'none';
  var list = [], cur = -1, loop = 'list', loaded = false;

  try {
    var v = parseFloat(localStorage.getItem('gr4ves_vol'));
    if (Number.isFinite(v) && v >= 0 && v <= 1) audio.volume = v;
  } catch (_) {}
  try {
    var l = localStorage.getItem('gr4ves_loop');
    if (l === 'list' || l === 'one' || l === 'none') loop = l;
  } catch (_) {}
  $('mxVol').value = Math.round(audio.volume * 100);
  loopBtn.classList.toggle('on', loop !== 'none');
  loopBtn.title = { list: '列表循环', one: '单曲循环', none: '不循环' }[loop];

  /* 默认位置别压住两个页面的弹幕输入条 */
  function syncBottom() {
    var b = document.getElementById('danmuBar');
    var h = (b && !b.hidden && getComputedStyle(b).display !== 'none') ? b.offsetHeight : 0;
    document.documentElement.style.setProperty('--mx-bottom', (h + 12) + 'px');
  }
  syncBottom();
  if (window.MutationObserver && document.getElementById('danmuBar')) {
    new MutationObserver(syncBottom).observe(document.getElementById('danmuBar'), { attributes: true, attributeFilter: ['hidden', 'style'] });
  }
  setTimeout(syncBottom, 600);

  /* ---------- 悬浮窗：拖拽定位 ---------- */
  var POS_KEY = 'gr4ves_mini_pos:' + (location.pathname || '/');
  var custom = false, drag = null, moved = false, suppress = false;

  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function applyPos(x, y) {
    var s = root.offsetWidth || 48;
    x = clamp(x, 4, Math.max(4, window.innerWidth - s - 4));
    y = clamp(y, 4, Math.max(4, window.innerHeight - s - 4));
    root.style.left = x + 'px';
    root.style.top = y + 'px';
    root.style.bottom = 'auto';
    root.style.right = 'auto';
    custom = true;
    return { x: x, y: y };
  }

  function savePos() {
    var r = root.getBoundingClientRect();
    try { localStorage.setItem(POS_KEY, JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top) })); } catch (_) {}
  }

  try {
    var saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) applyPos(saved.x, saved.y);
  } catch (_) {}

  /* 弹层跟着圆形按钮走：默认在上方，放不下就翻到下方；两边都放不下就压缩列表高度，
     始终不盖住按钮、不出屏。clear=true 时先放开上次压缩的高度（窗口变大时用）。 */
  function placePop(clear) {
    if (pop.hidden) return;
    if (clear) pop.style.maxHeight = '';
    var r = chip.getBoundingClientRect();
    var m = 8, gap = 10;
    var w = pop.offsetWidth, h = pop.offsetHeight;
    var above = r.top - gap - m;
    var below = window.innerHeight - r.bottom - gap - m;
    var top;
    if (h <= above) {
      top = r.top - gap - h;
    } else if (h <= below) {
      top = r.bottom + gap;
    } else if (above >= below) {
      pop.style.maxHeight = Math.max(120, above) + 'px';
      top = r.top - gap - pop.offsetHeight;
    } else {
      pop.style.maxHeight = Math.max(120, below) + 'px';
      top = r.bottom + gap;
    }
    var left = clamp(r.left + r.width / 2 - w / 2, m, Math.max(m, window.innerWidth - w - m));
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(Math.max(m, top)) + 'px';
  }
  /* 曲库是异步读回来的，列表一长弹层就变高：尺寸一变立刻重新摆位 */
  if (window.ResizeObserver) {
    try { new ResizeObserver(function () { placePop(false); }).observe(pop); } catch (_) {}
  }

  chip.addEventListener('pointerdown', function (e) {
    if (e.button) return;
    var r = root.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY };
    moved = false;
    try { chip.setPointerCapture(e.pointerId); } catch (_) {}
  });
  chip.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!moved) {
      if (Math.abs(e.clientX - drag.sx) < 5 && Math.abs(e.clientY - drag.sy) < 5) return;
      moved = true;
      chip.classList.add('dragging');
    }
    applyPos(e.clientX - drag.dx, e.clientY - drag.dy);
    placePop();
  });
  function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    try { chip.releasePointerCapture(drag.id); } catch (_) {}
    chip.classList.remove('dragging');
    if (moved) {
      suppress = true;
      setTimeout(function () { suppress = false; }, 350);
      savePos();
    }
    drag = null;
  }
  chip.addEventListener('pointerup', endDrag);
  chip.addEventListener('pointercancel', endDrag);

  window.addEventListener('resize', function () {
    syncBottom();
    if (custom) { var r = root.getBoundingClientRect(); applyPos(r.left, r.top); }
    placePop(true);
  });

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function renderList() {
    if (!list.length) {
      listEl.innerHTML = '<div class="mx-empty">货架空着，去曲库上架唱片吧</div>';
      placePop(false);
      return;
    }
    listEl.innerHTML = list.map(function (t, i) {
      return '<div class="mx-t' + (i === cur ? ' on' : '') + '" data-i="' + i + '">'
        + '<span class="idx">' + String(i + 1).padStart(2, '0') + '</span>'
        + '<span class="nm">' + esc(t.name || '未命名唱片') + '</span>'
        + (t.builtin ? '<span class="by">店藏</span>' : (t.by ? '<span class="by">' + esc(t.by) + '</span>' : ''))
        + '</div>';
    }).join('');
    Array.prototype.forEach.call(listEl.querySelectorAll('.mx-t'), function (n) {
      n.onclick = function () { play(Number(n.dataset.i)); };
    });
    placePop(false);
  }
  function load() {
    if (loaded) return;
    loaded = true;
    fetch('/api/music', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        list = Array.isArray(d.list) ? d.list : [];
        renderList();
      })
      .catch(function () { listEl.innerHTML = '<div class="mx-empty">曲库读取失败，稍后再试</div>'; });
  }
  function mark() {
    var on = !audio.paused && cur >= 0;
    chip.classList.toggle('on', on);
    pop.classList.toggle('on', on);
    playBtn.textContent = on ? '⏸' : '▶';
    var t = list[cur];
    chip.title = on && t ? (t.name || '正在播放') : '点唱机';
    chip.setAttribute('aria-label', chip.title);
    nameEl.textContent = t ? (t.name || '未命名唱片') : '店里还没放唱片';
    byEl.textContent = t ? (t.builtin ? '店藏' : ('上架：' + (t.by || '匿名'))) : '点下面的唱片开始试听';
  }
  function play(i) {
    var t = list[i];
    if (!t) return;
    cur = i;
    audio.src = '/music-files/' + encodeURIComponent(t.file);
    audio.play().catch(function () {});
    renderList(); mark();
  }
  function step(d) {
    if (!list.length) return;
    play((cur + d + list.length) % list.length);
  }
  function toggle() {
    if (!list.length) { load(); return; }
    if (cur < 0) { play(0); return; }
    if (audio.paused) audio.play().catch(function () {}); else audio.pause();
  }

  chip.addEventListener('click', function (e) {
    if (suppress) { suppress = false; e.preventDefault(); return; }  /* 刚拖完，不算点击 */
    pop.hidden = !pop.hidden;
    if (!pop.hidden) { load(); placePop(true); }
  });
  $('mxClose').onclick = function () { pop.hidden = true; };
  /* 列表重绘会把被点节点移出 DOM，冒泡到 document 时 root.contains 会误判为外部点击 */
  root.addEventListener('click', function (e) { e.stopPropagation(); });
  document.addEventListener('click', function () {
    if (!pop.hidden) pop.hidden = true;
  });
  playBtn.onclick = toggle;
  $('mxPrev').onclick = function () { step(-1); };
  $('mxNext').onclick = function () { step(1); };
  loopBtn.onclick = function () {
    loop = loop === 'list' ? 'one' : (loop === 'one' ? 'none' : 'list');
    loopBtn.classList.toggle('on', loop !== 'none');
    loopBtn.title = { list: '列表循环', one: '单曲循环', none: '不循环' }[loop];
    try { localStorage.setItem('gr4ves_loop', loop); } catch (_) {}
  };
  $('mxVol').oninput = function (e) {
    audio.volume = Number(e.target.value) / 100;
    try { localStorage.setItem('gr4ves_vol', String(audio.volume)); } catch (_) {}
  };
  audio.addEventListener('play', mark);
  audio.addEventListener('pause', mark);
  audio.addEventListener('timeupdate', function () {
    bar.style.width = (Number.isFinite(audio.duration) && audio.duration > 0)
      ? (audio.currentTime / audio.duration * 100) + '%' : '0';
  });
  audio.addEventListener('ended', function () {
    if (loop === 'one') { audio.currentTime = 0; audio.play().catch(function () {}); return; }
    if (loop === 'list') { step(1); return; }
    mark();
  });
  audio.addEventListener('error', function () {
    if (cur < 0) return;
    byEl.textContent = '这张读不出来，换一张试试';
  });
  mark();
})();
