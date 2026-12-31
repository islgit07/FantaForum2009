/* 怪啖论坛 · 2009 → 2010 元旦皮肤
 * 只往页面里挂装饰层（灯笼 / 飘带 / 烟花 / 跨年挂钟），不改任何现有节点与功能。
 * 由 forum.js 在节日窗口内强制加载，页面内不可关闭；1 月 4 日起自动还原。
 * 手机端点击右下角挂钟可开关烟花。
 */
(function () {
  'use strict';
  if (window.__NY2009__) return;
  window.__NY2009__ = true;
  var root = document.documentElement;
  if (!root.classList.contains('ny-skin')) return;

  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  /* ?motion=1：系统开了「减少动态效果」也想看烟花时，用它强制打开 */
  if (new URLSearchParams(location.search).get('motion') === '1') {
    reduce = false;
    root.classList.add('ny-motion');
  }
  var lastNyYear = null;
  var timers = [];
  /* 手机端：点挂钟切换烟花开 / 关；桌面端：点挂钟加放一波 */
  var isTouchDevice = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
    || (('ontouchstart' in window) && Math.min(window.innerWidth, window.innerHeight) <= 820);
  var fwOff = false, fwTimer = 0, fwScheduled = false;
  var raf = 0;
  var mo = null;

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  /* ---------- 顶栏：两盏灯笼 + 跨年小标（顶栏被重绘时自动补挂） ---------- */
  function decorateHeader() {
    var host = document.getElementById('site-header');
    if (!host || !host.querySelector('.brand')) return false;
    if (!host.querySelector('.ny-lantern')) {
      ['l', 'r'].forEach(function (side) {
        var l = el('span', 'ny-lantern ' + side,
          '<i class="body"><span class="fu">福</span></i><i class="cap t"></i><i class="cap b"></i><i class="tassel"></i>');
        l.setAttribute('aria-hidden', 'true');
        host.appendChild(l);
      });
    }
    if (!host.querySelector('.ny-head-tag')) {
      var tag = el('span', 'ny-head-tag', '✦ 2009 → 2010 · 元旦快乐 ✦');
      var nav = host.querySelector('nav');
      if (nav) host.insertBefore(tag, nav); else host.appendChild(tag);
    }
    return true;
  }
  function watchHeader() {
    var host = document.getElementById('site-header');
    if (host && window.MutationObserver) {
      mo = new MutationObserver(function () { decorateHeader(); });
      mo.observe(host, { childList: true });
    }
    var tries = 0;
    var t = setInterval(function () {
      if (decorateHeader() || ++tries > 25) clearInterval(t);
    }, 300);
    timers.push(t);
  }

  /* ---------- 飘落的金箔 / 红纸屑 ---------- */
  function confetti() {
    if (reduce) return;
    var colors = ['#ffcf5c', '#ff5a4a', '#ffe08a', '#d81e2c', '#fff3da'];
    for (var i = 0; i < 22; i++) {
      var c = el('i', 'ny-confetti');
      c.setAttribute('aria-hidden', 'true');
      c.style.left = (Math.random() * 100).toFixed(1) + 'vw';
      c.style.background = colors[i % colors.length];
      c.style.width = (6 + Math.random() * 6).toFixed(0) + 'px';
      c.style.height = (9 + Math.random() * 9).toFixed(0) + 'px';
      c.style.animationDuration = (7 + Math.random() * 6).toFixed(1) + 's';
      c.style.animationDelay = (-Math.random() * 12).toFixed(1) + 's';
      c.style.setProperty('--dx', (Math.random() * 160 - 80).toFixed(0) + 'px');
      c.style.setProperty('--rot', (360 + Math.random() * 720).toFixed(0) + 'deg');
      document.body.appendChild(c);
    }
  }

  /* ---------- 烟花 ---------- */
  var cv = null, ctx = null, W = 0, H = 0;
  var rockets = [], sparks = [], flashes = [];
  var COLORS = ['#ffd76a', '#fff3c4', '#ff8f6b', '#ffb3c7', '#ffffff', '#ffc94a'];
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.floor(W * dpr); cv.height = Math.floor(H * dpr);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function burst(x, y, color) {
    var c = color || COLORS[Math.floor(Math.random() * COLORS.length)];
    flashes.push({ x: x, y: y, life: 14, max: 14, c: c });
    var n = 72 + Math.floor(Math.random() * 38);
    var power = 4.6 + Math.random() * 3.2;
    for (var i = 0; i < n; i++) {
      var a = Math.PI * 2 * i / n + Math.random() * 0.25;
      var s = power * (0.4 + Math.random() * 0.6);
      sparks.push({
        x: x, y: y, px: x, py: y,
        vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        life: 56 + Math.random() * 34, max: 90,
        c: Math.random() < 0.22 ? '#fff7e0' : c,
        s: 2.2 + Math.random() * 2, tw: Math.random() * 10
      });
    }
    if (sparks.length > 3000) sparks.splice(0, sparks.length - 3000);
  }
  function launch() {
    if (fwOff) return;
    var x = W * (0.1 + Math.random() * 0.8);
    rockets.push({
      x: x, y: H + 14, tx: x + (Math.random() * 140 - 70), ty: H * (0.06 + Math.random() * 0.28),
      vy: -(12 + Math.random() * 4), c: COLORS[Math.floor(Math.random() * COLORS.length)]
    });
  }
  function frame() {
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    var i, r, p;
    for (i = rockets.length - 1; i >= 0; i--) {
      r = rockets[i];
      r.x += (r.tx - r.x) * 0.02; r.y += r.vy; r.vy += 0.06;
      ctx.globalAlpha = 1; ctx.strokeStyle = r.c; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.x - (r.tx - r.x) * 0.02, r.y + 16); ctx.stroke();
      if (r.y <= r.ty || r.vy > -1.5) { burst(r.x, r.y, r.c); rockets.splice(i, 1); }
    }
    for (i = flashes.length - 1; i >= 0; i--) {
      p = flashes[i]; p.life--;
      if (p.life <= 0) { flashes.splice(i, 1); continue; }
      var k = p.life / p.max;
      ctx.globalAlpha = k * 0.9; ctx.fillStyle = p.c;
      ctx.beginPath(); ctx.arc(p.x, p.y, 10 + (1 - k) * 72, 0, Math.PI * 2); ctx.fill();
    }
    ctx.lineCap = 'round';
    for (i = sparks.length - 1; i >= 0; i--) {
      p = sparks[i];
      p.px = p.x; p.py = p.y;
      p.x += p.vx; p.y += p.vy; p.vx *= 0.984; p.vy = p.vy * 0.984 + 0.05; p.life--;
      if (p.life <= 0) { sparks.splice(i, 1); continue; }
      var al = Math.pow(Math.max(0, p.life / p.max), 0.6);
      if (p.tw > 0 && Math.sin(p.life * 0.9 + p.tw) > 0.72) al *= 0.45;
      ctx.globalAlpha = al; ctx.strokeStyle = p.c; ctx.lineWidth = p.s;
      ctx.beginPath(); ctx.moveTo(p.px, p.py); ctx.lineTo(p.x + p.vx * 2.6, p.y + p.vy * 2.6); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }
  function schedule() {
    if (fwScheduled) return;
    fwScheduled = true;
    fwTimer = setTimeout(function () {
      fwTimer = 0;
      if (fwOff) { fwScheduled = false; return; }
      if (!document.hidden) {
        launch();
        if (Math.random() < 0.65) launch();   /* 常常成对齐放 */
        if (Math.random() < 0.25) launch();
      }
      schedule();
    }, 240 + Math.random() * 360);
    timers.push(fwTimer);
  }
  function stopFireworks() {
    fwOff = true;
    fwScheduled = false;
    clearTimeout(fwTimer); fwTimer = 0;
    cancelAnimationFrame(raf); raf = 0;
    rockets = []; sparks = []; flashes = [];
    if (cv) { cv.remove(); cv = null; }
    ctx = null;
    if (clock) {
      clock.classList.add('fw-off');
      clock.title = '点一下开启烟花';
      clock.setAttribute('aria-label', '跨年挂钟，点一下开启烟花');
    }
  }
  function startFireworks() {
    fwOff = false;
    if (clock) {
      clock.classList.remove('fw-off');
      clock.title = '点一下关闭烟花';
      clock.setAttribute('aria-label', '跨年挂钟，点一下关闭烟花');
    }
    if (!cv) fireworks(false);
    else { launch(); salvo(12, 90); schedule(); }
  }
  function toggleFireworks() {
    if (fwOff) startFireworks(); else stopFireworks();
  }
  function salvo(n, gap) {
    gap = gap || 120;
    for (var i = 0; i < n; i++) timers.push(setTimeout(launch, i * gap));
  }
  /* manual=true：用户主动点挂钟时，即使系统开了「减少动态效果」也照放一波 */
  function fireworks(manual) {
    if (fwOff) return;
    if (reduce && !manual) return;
    if (cv) return;
    cv = el('canvas'); cv.id = 'ny-fireworks'; cv.setAttribute('aria-hidden', 'true');
    document.body.appendChild(cv);
    ctx = cv.getContext('2d');
    if (!ctx) { cv.remove(); cv = null; return; }
    resize();
    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
      else if (!raf) raf = requestAnimationFrame(frame);
    });
    raf = requestAnimationFrame(frame);
    if (manual) { launch(); return; }
    launch(); salvo(14, 80);
    schedule();
  }

  /* ---------- 跨年横幅 ---------- */
  function banner(loop) {
    var b = document.querySelector('.ny-banner');
    if (!b) {
      b = el('div', 'ny-banner', '2010 · 新年快乐');
      b.setAttribute('aria-hidden', 'true');
      document.body.appendChild(b);
    }
    if (loop) b.classList.add('loop');
    b.classList.remove('show');
    void b.offsetWidth;
    b.classList.add('show');
    var f = document.querySelector('.ny-flash');
    if (!f) {
      f = el('div', 'ny-flash');
      f.setAttribute('aria-hidden', 'true');
      document.body.appendChild(f);
    }
    f.classList.remove('show');
    void f.offsetWidth;
    f.classList.add('show');
  }

  /* ---------- 跨年挂钟 ---------- */
  var clock = null, handH = null, handM = null, handS = null, yearEl = null, countEl = null;
  function buildClock() {
    clock = el('div');
    clock.id = 'ny-clock';
    clock.setAttribute('role', 'img');
    clock.setAttribute('aria-label', '跨年挂钟');
    clock.title = isTouchDevice ? '点一下关闭烟花' : '点一下放烟花';
    clock.setAttribute('aria-label', isTouchDevice ? '跨年挂钟，点一下关闭烟花' : '跨年挂钟');
    clock.innerHTML =
      '<i class="ny-ticks"></i>' +
      '<span class="ny-num n12">12</span><span class="ny-num n3">3</span>' +
      '<span class="ny-num n9">9</span>' +
      '<span class="ny-year">2009</span><span class="ny-count"></span>' +
      '<i class="ny-hand h"></i><i class="ny-hand m"></i><i class="ny-hand s"></i><i class="ny-pin"></i><i class="ny-ring"></i>';
    document.body.appendChild(clock);
    handH = clock.querySelector('.ny-hand.h');
    handM = clock.querySelector('.ny-hand.m');
    handS = clock.querySelector('.ny-hand.s');
    yearEl = clock.querySelector('.ny-year');
    countEl = clock.querySelector('.ny-count');
    clock.onclick = function () {
      if (isTouchDevice) toggleFireworks();
      else { fireworks(true); salvo(20, 80); }
    };
  }
  function tick() {
    var now = new Date();
    var h = now.getHours(), m = now.getMinutes(), s = now.getSeconds(), ms = now.getMilliseconds();
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    /* 三根指针严格按本机真实时间走：秒针每秒准确落在对应刻度 */
    handS.style.transform = 'rotate(' + ((s + ms / 1000) * 6).toFixed(2) + 'deg)';
    handM.style.transform = 'rotate(' + ((m + s / 60) * 6).toFixed(2) + 'deg)';
    handH.style.transform = 'rotate(' + (((h % 12) + m / 60) * 30).toFixed(2) + 'deg)';
    /* 站点纪年 2009 → 2010：12/31 为 2009，1/1 起为 2010；真实跨年瞬间放横幅与烟花 */
    var nyYear = (now.getMonth() === 0 && now.getDate() <= 3) ? 2010 : 2009;
    if (yearEl.textContent !== String(nyYear)) yearEl.textContent = String(nyYear);
    /* 倒计时目标是真实的下一年 1/1 00:00，每秒与系统时间严格同步 */
    var target = new Date(now.getFullYear() + 1, 0, 1, 0, 0, 0, 0);
    var left = Math.max(0, Math.floor((target - now) / 1000));
    var countTxt = nyYear === 2009
      ? p2(Math.floor(left / 3600)) + ':' + p2(Math.floor(left % 3600 / 60)) + ':' + p2(left % 60)
      : '新年快乐';
    if (countEl.textContent !== countTxt) countEl.textContent = countTxt;
    if (lastNyYear === 2009 && nyYear === 2010) {
      clock.classList.add('is-2010');
      banner();
      if (!reduce) salvo(60, 60);
    } else if (nyYear === 2010) {
      clock.classList.add('is-2010');
    } else {
      clock.classList.remove('is-2010');
    }
    lastNyYear = nyYear;
  }

  /* ---------- 关掉皮肤：把页面还原成平时的样子 ---------- */
  function teardown() {
    fwOff = true; fwScheduled = false; fwTimer = 0;
    timers.forEach(function (t) { clearTimeout(t); clearInterval(t); });
    timers = [];
    cancelAnimationFrame(raf); raf = 0;
    if (mo) { mo.disconnect(); mo = null; }
    window.removeEventListener('resize', resize);
    var id = document.getElementById('ny-fireworks'); if (id) id.remove();
    if (clock) { clock.remove(); clock = null; }
    document.querySelectorAll('.ny-lantern, .ny-confetti, .ny-banner, .ny-flash, .ny-head-tag').forEach(function (n) { n.remove(); });
    var link = document.querySelector('link[data-ny-skin]'); if (link) link.remove();
    root.classList.remove('ny-skin');
    window.__NY2009__ = false;
  }

  function boot() {
    watchHeader();
    confetti();
    fireworks();
    buildClock();
    tick();
    timers.push(setInterval(tick, 100));
    /* ?banner=1：预览用，立刻放一次跨年横幅 */
    if (new URLSearchParams(location.search).get('banner') === '1') banner(true);
  }
  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot, { once: true });
})();
