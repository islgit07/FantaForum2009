/* GR4VES 音像店 · 迷你点唱机
 * 两个页面（狼人杀 / 海龟汤）共用：左下角挂一个小唱片，点开可播音像店里的曲子。
 * 不写任何论坛数据；音量沿用音像店页面的 gr4ves_vol。 */
(function () {
  'use strict';
  if (window.__gr4vesMiniPlayer) return;
  window.__gr4vesMiniPlayer = true;

  var css = ''
    + '.mx-root{position:fixed;left:12px;bottom:var(--mx-bottom,12px);z-index:36;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;}'
    + '.mx-root *{box-sizing:border-box;}'
    + '.mx-root button{cursor:pointer;font:inherit;}'
    + '.mx-chip{display:flex;align-items:center;gap:8px;height:38px;max-width:min(300px,calc(100vw - 24px));padding:0 12px;'
    + '  border:1px solid #5d2820;border-radius:20px;background:linear-gradient(180deg,#211210,#0c0909);color:#f0d9d4;'
    + '  box-shadow:0 4px 18px rgba(0,0,0,.55);font-size:12px;letter-spacing:.04em;}'
    + '.mx-chip:hover{border-color:#ed3828;}'
    + '.mx-vinyl{flex:0 0 auto;width:19px;height:19px;border-radius:50%;'
    + '  background:radial-gradient(circle,#ded7c9 0 2px,#161212 2px 5px,#5d3b33 5px 6px,#0b0909 6px);}'
    + '.mx-chip.on .mx-vinyl{animation:mxspin 2.2s linear infinite;}'
    + '@keyframes mxspin{to{transform:rotate(360deg);}}'
    + '.mx-chipTxt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:190px;}'
    + '.mx-eq{display:flex;align-items:flex-end;gap:2px;height:12px;flex:0 0 auto;}'
    + '.mx-eq i{width:2px;height:3px;background:#ed3828;display:none;}'
    + '.mx-chip.on .mx-eq i{display:block;animation:mxx .75s ease-in-out infinite alternate;}'
    + '.mx-chip.on .mx-eq i:nth-child(2){animation-delay:.2s;}'
    + '.mx-chip.on .mx-eq i:nth-child(3){animation-delay:.4s;}'
    + '@keyframes mxx{from{height:3px;}to{height:12px;}}'
    + '.mx-pop{width:min(330px,calc(100vw - 24px));margin-bottom:10px;overflow:hidden;color:#e8e1d8;'
    + '  border:1px solid #5d2820;border-radius:11px;background:rgba(11,8,8,.97);'
    + '  box-shadow:0 12px 40px rgba(0,0,0,.72);backdrop-filter:blur(6px);}'
    + '.mx-pop[hidden]{display:none!important;}'
    + '.mx-head{display:flex;align-items:center;gap:8px;padding:9px 11px;border-bottom:1px solid #351713;background:linear-gradient(90deg,rgba(237,56,40,.16),transparent);}'
    + '.mx-title{font-size:12px;font-weight:700;letter-spacing:.12em;color:#ff5940;}'
    + '.mx-full{margin-left:auto;font-size:11px;color:#a9a098;text-decoration:none;}'
    + '.mx-full:hover{color:#ff5940;}'
    + '.mx-x{border:0;background:transparent;color:#9a918a;font-size:18px;line-height:1;padding:0 0 2px 2px;}'
    + '.mx-x:hover{color:#ff5940;}'
    + '.mx-now{display:flex;align-items:center;gap:10px;padding:10px 11px 4px;}'
    + '.mx-disc{flex:0 0 auto;width:36px;height:36px;border-radius:50%;'
    + '  background:radial-gradient(circle,#d9d2c6 0 3px,#171313 3px 9px,#5d3b33 9px 11px,#0b0909 11px);'
    + '  border:1px solid #402420;}'
    + '.mx-pop.on .mx-disc{animation:mxspin 3s linear infinite;}'
    + '.mx-nowmeta{min-width:0;display:flex;flex-direction:column;gap:2px;}'
    + '.mx-nowmeta b{font-size:13px;color:#f1e9df;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}'
    + '.mx-nowmeta small{font-size:11px;color:#8d857d;}'
    + '.mx-progress{height:3px;margin:6px 11px 0;background:#2a1b18;border-radius:2px;overflow:hidden;}'
    + '.mx-progress i{display:block;height:100%;width:0;background:#ed3828;transition:width .2s linear;}'
    + '.mx-ctl{display:flex;align-items:center;gap:6px;padding:9px 11px;}'
    + '.mx-ctl>button{flex:0 0 auto;min-width:31px;height:29px;padding:0 7px;border:1px solid #40231e;border-radius:6px;'
    + '  background:#1a1312;color:#e7ded4;font-size:12px;}'
    + '.mx-ctl>button:hover{border-color:#ed3828;color:#ff5940;}'
    + '.mx-ctl .mx-main{background:#ed3828;border-color:#ed3828;color:#fff;min-width:36px;font-size:14px;}'
    + '.mx-ctl .mx-main:hover{background:#ff5940;color:#fff;}'
    + '.mx-ctl .mx-loop.on{color:#ff5940;border-color:#ed3828;}'
    + '.mx-vol{margin-left:auto;display:flex;align-items:center;gap:4px;font-size:10px;color:#8d857d;}'
    + '.mx-vol input{width:58px;accent-color:#ed3828;}'
    + '.mx-list{max-height:190px;overflow-y:auto;border-top:1px solid #2b1714;scrollbar-width:thin;scrollbar-color:#5d2820 transparent;}'
    + '.mx-t{display:flex;align-items:center;gap:8px;padding:7px 11px;border-bottom:1px solid #1e1514;font-size:12px;cursor:pointer;}'
    + '.mx-t:last-child{border-bottom:0;}'
    + '.mx-t:hover,.mx-t.on{background:rgba(237,56,40,.1);}'
    + '.mx-t .idx{font:10px/1 "Courier New",monospace;color:#7b736b;flex:0 0 auto;}'
    + '.mx-t.on .idx{color:#ff5940;}'
    + '.mx-t .nm{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}'
    + '.mx-t.on .nm{color:#ff5940;}'
    + '.mx-t .by{font-size:10px;color:#7b736b;flex:0 0 auto;max-width:72px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}'
    + '.mx-empty{padding:12px;font-size:12px;color:#8d857d;text-align:center;}'
    + '@media(max-width:520px){.mx-root{left:8px;}.mx-chipTxt{max-width:120px;}.mx-pop{width:min(330px,calc(100vw - 16px));}}';

  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  var root = document.createElement('div');
  root.className = 'mx-root';
  root.innerHTML = ''
    + '<div class="mx-pop" id="mxPop" hidden>'
    + '  <div class="mx-head"><span class="mx-title">GR4VES 音像店</span>'
    + '    <a class="mx-full" href="/music" title="打开完整音像店">完整曲库 ↗</a>'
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
    + '<button class="mx-chip" id="mxChip" type="button" title="音像店点唱">'
    + '  <span class="mx-vinyl"></span><span class="mx-chipTxt">音像店</span>'
    + '  <span class="mx-eq"><i></i><i></i><i></i></span></button>';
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

  /* 弹层不要压住两个页面的弹幕输入条 */
  function syncBottom() {
    var b = document.getElementById('danmuBar');
    var h = (b && !b.hidden && getComputedStyle(b).display !== 'none') ? b.offsetHeight : 0;
    document.documentElement.style.setProperty('--mx-bottom', (h + 12) + 'px');
  }
  syncBottom();
  window.addEventListener('resize', syncBottom);
  if (window.MutationObserver && document.getElementById('danmuBar')) {
    new MutationObserver(syncBottom).observe(document.getElementById('danmuBar'), { attributes: true, attributeFilter: ['hidden', 'style'] });
  }
  setTimeout(syncBottom, 600);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(t) {
    if (!Number.isFinite(t)) return '';
    var m = Math.floor(t / 60), s = Math.floor(t % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function renderList() {
    if (!list.length) {
      listEl.innerHTML = '<div class="mx-empty">货架空着，去音像店上架唱片吧</div>';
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
    chip.querySelector('.mx-chipTxt').textContent = on && t ? (t.name || '正在播放') : '音像店';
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

  chip.onclick = function () {
    pop.hidden = !pop.hidden;
    if (!pop.hidden) { load(); syncBottom(); }
  };
  $('mxClose').onclick = function () { pop.hidden = true; };
  /* 列表重绘会把被点节点移出 DOM，冒泡到 document 时 root.contains 会误判为外部点击 */
  root.addEventListener('click', function (e) { e.stopPropagation(); });
  document.addEventListener('click', function (e) {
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
