'use strict';

/* 猫薄荷糖店 · 公共模块（欧卡厚涂视觉版）

 * - 糖果与障碍的绘制（糖果用站点里的 PNG 素材，图片没加载完时退回 Canvas 绘制）

 * - 内置关卡表、关卡数据模型

 * - 自带的接口封装与登入弹窗（页面不再依赖论坛的 forum.js / forum.css）

 */

window.CandyCommon = (function () {

  /* ---------- 六种糖果（对应 site/assets/candy/p0..p5.png） ---------- */

  const KIND = [

    { name: '粉条纹糖', body: '#ff6b9d', dark: '#9e1f4e' },

    { name: '黄星星糖', body: '#ffd230', dark: '#9c6204' },

    { name: '绿草莓糖', body: '#2ad689', dark: '#0d7347' },

    { name: '蓝星星糖', body: '#2b95ff', dark: '#1145a8' },

    { name: '橙条纹糖', body: '#ff962e', dark: '#a64b08' },

    { name: '紫草莓糖', body: '#9b52f2', dark: '#4c1c96' }

  ];



  const OBSTACLE_NAME = {

    ice: '冰块', ice2: '厚冰块', chain: '锁链', crate: '木箱',

    hole: '删除格', box: '盲盒', vport: '上下连通口', hport: '左右连通口'

  };

  const ASSET = '/assets/candy/';

  const ASSET_VER = '?v=2';

  const images = {};

  ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'rainbow'].forEach(name => {

    const img = new Image();

    img.src = ASSET + name + '.png' + ASSET_VER;

    images[name] = img;

  });

  const ready = name => images[name] && images[name].complete && images[name].naturalWidth > 0;



  /* ---------- 欧卡道具 SVG 图标（统一替代系统原生扁平 Emoji） ---------- */

  const PROP_SVG = {

    hammer: '<svg viewBox="0 0 64 64" width="32" height="32" aria-hidden="true">' +

      '<g stroke="#4a200a" stroke-width="3.8" stroke-linejoin="round" stroke-linecap="round">' +

      '<path d="M31 31 L49 49 A4.5 4.5 0 0 1 42.5 55.5 L24.5 37.5 Z" fill="#d98a3c"/>' +

      '<g transform="translate(26 24) rotate(-45)">' +

      '<rect x="-17" y="-11" width="34" height="22" rx="7" fill="url(#cdyMalletG)"/>' +

      '<rect x="-17" y="-11" width="7" height="22" rx="3.5" fill="#fff0c2"/>' +

      '<rect x="10" y="-11" width="7" height="22" rx="3.5" fill="#fff0c2"/>' +

      '</g></g>' +

      '<ellipse cx="22" cy="16" rx="7" ry="3" transform="rotate(-45 22 16)" fill="#ffffff" opacity=".75"/>' +

      '<defs><linearGradient id="cdyMalletG" x1="0" y1="0" x2="0" y2="1">' +

      '<stop offset="0" stop-color="#ff8fb8"/><stop offset=".55" stop-color="#ff477e"/><stop offset="1" stop-color="#c91e56"/>' +

      '</linearGradient></defs></svg>',

    shuffle: '<svg viewBox="0 0 64 64" width="30" height="30" aria-hidden="true">' +

      '<g fill="none" stroke="#103b66" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">' +

      '<path d="M13 23 C23 11, 41 11, 50 22"/><path d="M51 41 C41 53, 23 53, 14 42"/></g>' +

      '<g fill="none" stroke="#ffffff" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round">' +

      '<path d="M13 23 C23 11, 41 11, 50 22"/><path d="M51 41 C41 53, 23 53, 14 42"/></g>' +

      '<polygon points="54,13 55,27 41,25" fill="#ffffff" stroke="#103b66" stroke-width="3.2" stroke-linejoin="round"/>' +

      '<polygon points="10,51 9,37 23,39" fill="#ffffff" stroke="#103b66" stroke-width="3.2" stroke-linejoin="round"/>' +

      '</svg>',

    plus: '<svg viewBox="0 0 64 64" width="32" height="32" aria-hidden="true">' +

      '<g stroke="#591231" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">' +

      '<path d="M27 13 H37 V27 H51 V37 H37 V51 H27 V37 H13 V27 H27 Z" fill="#ffffff"/>' +

      '</g>' +

      '<path d="M29 16 H35 V29 H48 V33 H35 V29" fill="#ffe6f0" opacity=".6"/>' +

      '</svg>',

    soundOn: '<svg class="ico-on" viewBox="0 0 64 64" width="28" height="28" aria-hidden="true">' +

      '<path d="M12 25 H22 L35 14 V50 L22 39 H12 A3 3 0 0 1 9 36 V28 A3 3 0 0 1 12 25 Z" fill="#ffffff" stroke="#134d22" stroke-width="4" stroke-linejoin="round"/>' +

      '<path d="M43 22 A13 13 0 0 1 43 42" fill="none" stroke="#134d22" stroke-width="7.5" stroke-linecap="round"/>' +

      '<path d="M43 22 A13 13 0 0 1 43 42" fill="none" stroke="#ffffff" stroke-width="3.8" stroke-linecap="round"/>' +

      '<path d="M50 15 A22 22 0 0 1 50 49" fill="none" stroke="#134d22" stroke-width="7.5" stroke-linecap="round"/>' +

      '<path d="M50 15 A22 22 0 0 1 50 49" fill="none" stroke="#ffffff" stroke-width="3.8" stroke-linecap="round"/>' +

      '</svg>',

    soundOff: '<svg class="ico-off" viewBox="0 0 64 64" width="28" height="28" aria-hidden="true">' +

      '<path d="M12 25 H22 L35 14 V50 L22 39 H12 A3 3 0 0 1 9 36 V28 A3 3 0 0 1 12 25 Z" fill="#ffffff" stroke="#4a2511" stroke-width="4" stroke-linejoin="round"/>' +

      '<g stroke="#4a2511" stroke-width="8" stroke-linecap="round"><line x1="42" y1="24" x2="55" y2="39"/><line x1="55" y1="24" x2="42" y2="39"/></g>' +

      '<g stroke="#ff6b6b" stroke-width="4" stroke-linecap="round"><line x1="42" y1="24" x2="55" y2="39"/><line x1="55" y1="24" x2="42" y2="39"/></g>' +

      '</svg>'

  };



  function roundRectPath(c, x, y, w, h, r) {

    c.beginPath();

    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);

    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);

    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);

    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);

    c.closePath();

  }



  /* ---------- 欧卡饱满黄金五角星 ---------- */

  function drawRoyalStar(c, cx, cy, outerR) {

    c.save();

    c.translate(cx, cy);

    const innerR = outerR * 0.48;

    c.beginPath();

    for (let i = 0; i < 10; i++) {

      const a = -Math.PI / 2 + i * Math.PI / 5;

      const r = i % 2 ? innerR : outerR;

      if (i === 0) c.moveTo(Math.cos(a) * r, Math.sin(a) * r);

      else c.lineTo(Math.cos(a) * r, Math.sin(a) * r);

    }

    c.closePath();

    c.lineJoin = 'round';

    c.shadowColor = 'rgba(74,32,10,.35)';

    c.shadowOffsetY = outerR * 0.1;

    c.shadowBlur = outerR * 0.08;

    const g = c.createLinearGradient(0, -outerR, 0, outerR);

    g.addColorStop(0, '#fff7ad');

    g.addColorStop(0.45, '#ffd026');

    g.addColorStop(1, '#e87e04');

    c.lineWidth = outerR * 0.18;

    c.strokeStyle = '#632c08';

    c.stroke();

    c.shadowColor = 'transparent';

    c.fillStyle = g;

    c.fill();



    /* 内层高光倒角 */

    c.beginPath();

    for (let i = 0; i < 10; i++) {

      const a = -Math.PI / 2 + i * Math.PI / 5;

      const r = (i % 2 ? innerR : outerR) * 0.76;

      if (i === 0) c.moveTo(Math.cos(a) * r, Math.sin(a) * r);

      else c.lineTo(Math.cos(a) * r, Math.sin(a) * r);

    }

    c.closePath();

    c.lineWidth = outerR * 0.055;

    c.strokeStyle = 'rgba(255,252,220,.72)';

    c.stroke();



    c.beginPath();

    c.ellipse(-outerR * 0.18, -outerR * 0.28, outerR * 0.17, outerR * 0.09, -0.55, 0, Math.PI * 2);

    c.fillStyle = 'rgba(255,255,255,.88)';

    c.fill();

    c.restore();

  }



  /* ---------- Canvas 兜底画法（素材没加载完时用） ---------- */

  function fallbackCandy(c, type, s) {

    const k = KIND[type] || KIND[0];

    const u = s / 100;

    c.save();

    c.scale(u, u);

    c.beginPath(); c.arc(53, 56, 36, 0, Math.PI * 2);

    c.fillStyle = 'rgba(88,132,196,.55)'; c.fill();

    const g = c.createRadialGradient(36, 32, 6, 50, 50, 40);

    g.addColorStop(0, '#ffffff');

    g.addColorStop(0.25, k.body);

    g.addColorStop(1, k.dark);

    c.lineJoin = 'round'; c.lineWidth = 5; c.strokeStyle = k.dark;

    c.beginPath(); c.arc(50, 49, 36, 0, Math.PI * 2); c.fillStyle = g; c.fill(); c.stroke();

    c.beginPath(); c.ellipse(37, 33, 12, 6.5, -0.5, 0, Math.PI * 2); c.fillStyle = 'rgba(255,255,255,.88)'; c.fill();

    c.restore();

  }



  function fallbackRainbow(c, s) {

    const u = s / 100;

    c.save(); c.scale(u, u);

    const cols = ['#ff5268', '#ffd230', '#2ad689', '#2b95ff', '#9b52f2', '#ff85b3'];

    for (let i = 0; i < 6; i++) {

      c.beginPath(); c.moveTo(50, 50); c.arc(50, 50, 40, i * Math.PI / 3, (i + 1) * Math.PI / 3); c.closePath();

      c.fillStyle = cols[i]; c.fill();

    }

    c.beginPath(); c.arc(50, 50, 40, 0, Math.PI * 2); c.lineWidth = 6; c.strokeStyle = '#fff'; c.stroke();

    c.restore();

  }



  /* ---------- 欧卡厚描边特效标识 ---------- */

  function drawSpecialMark(c, special, s) {

    c.save();

    c.lineCap = 'round'; c.lineJoin = 'round';

    if (special === 'h' || special === 'v') {

      const a = s * 0.14, b = s * 0.86, m = s / 2, h = s * 0.13;

      const trace = () => {

        c.beginPath();

        if (special === 'h') {

          c.moveTo(a + h * 0.4, m); c.lineTo(b - h * 0.4, m);

          c.moveTo(a + h, m - h); c.lineTo(a, m); c.lineTo(a + h, m + h);

          c.moveTo(b - h, m - h); c.lineTo(b, m); c.lineTo(b - h, m + h);

        } else {

          c.moveTo(m, a + h * 0.4); c.lineTo(m, b - h * 0.4);

          c.moveTo(m - h, a + h); c.lineTo(m, a); c.lineTo(m + h, a + h);

          c.moveTo(m - h, b - h); c.lineTo(m, b); c.lineTo(m + h, b - h);

        }

      };

      /* 深棕外描边 + 暖金中层 + 高亮白芯，压在任何糖色上都立体醒目 */

      trace(); c.strokeStyle = '#4a1d0a'; c.lineWidth = s * 0.17; c.stroke();

      trace(); c.strokeStyle = '#ffb82e'; c.lineWidth = s * 0.115; c.stroke();

      trace(); c.strokeStyle = '#ffffff'; c.lineWidth = s * 0.062; c.stroke();

    } else if (special === 'bomb') {

      const p = 0.5 + 0.5 * Math.sin(performance.now() / 160);

      const r1 = s * (0.35 + p * 0.035);

      c.beginPath(); c.arc(s / 2, s / 2, r1, 0, Math.PI * 2);

      c.lineWidth = s * 0.14; c.strokeStyle = '#4a1d0a'; c.stroke();

      c.lineWidth = s * 0.095; c.strokeStyle = '#ff9824'; c.stroke();

      c.lineWidth = s * 0.048; c.strokeStyle = '#fff9d6'; c.stroke();

      /* 四角星芒铆钉 */

      for (let i = 0; i < 4; i++) {

        const ang = i * Math.PI / 2 + Math.PI / 4;

        const px = s / 2 + Math.cos(ang) * r1, py = s / 2 + Math.sin(ang) * r1;

        c.beginPath(); c.arc(px, py, s * 0.055, 0, Math.PI * 2);

        c.fillStyle = '#ffffff'; c.strokeStyle = '#4a1d0a'; c.lineWidth = s * 0.03;

        c.stroke(); c.fill();

      }

    }

    c.restore();

  }



  function drawPiece(c, type, special, s) {

    if (special === 'rainbow' || type < 0) {

      if (ready('rainbow')) c.drawImage(images.rainbow, 0, 0, s, s);

      else fallbackRainbow(c, s);

    } else if (type >= 0 && type < KIND.length && ready('p' + type)) {

      c.drawImage(images['p' + type], 0, 0, s, s);

    } else {

      fallbackCandy(c, Math.max(0, type), s);

    }

    if (special && special !== 'rainbow') drawSpecialMark(c, special, s);

  }



  /* ---------- 障碍（欧卡 2.5D 厚涂立体质感） ---------- */

  function drawObstacle(c, kind, s) {

    const u = s / 100;

    c.save();

    c.scale(u, u);

    c.lineJoin = 'round';

    c.lineCap = 'round';



    if (kind === 'ice' || kind === 'ice2') {

      const thick = kind === 'ice2';

      /* 晶莹冰砖：双层切面 + 玻璃斜反光 + 霜晶高光 */

      roundRectPath(c, 4, 4, 92, 92, 18);

      const ig = c.createLinearGradient(0, 4, 0, 96);

      if (thick) {

        ig.addColorStop(0, 'rgba(205,244,255,.92)');

        ig.addColorStop(0.55, 'rgba(118,205,248,.88)');

        ig.addColorStop(1, 'rgba(64,154,218,.93)');

      } else {

        ig.addColorStop(0, 'rgba(224,249,255,.76)');

        ig.addColorStop(1, 'rgba(138,214,250,.72)');

      }

      c.fillStyle = ig; c.fill();



      /* 斜向玻璃反光带 */

      c.save();

      roundRectPath(c, 6, 6, 88, 88, 16); c.clip();

      c.fillStyle = thick ? 'rgba(255,255,255,.42)' : 'rgba(255,255,255,.36)';

      c.beginPath();

      c.moveTo(-6, 46); c.lineTo(48, -6); c.lineTo(68, -6); c.lineTo(-6, 68); c.closePath(); c.fill();

      c.beginPath();

      c.moveTo(14, 98); c.lineTo(98, 14); c.lineTo(98, 26); c.lineTo(26, 98); c.closePath(); c.fill();

      c.restore();



      /* 内斜面亮边 + 深冰蓝轮廓 */

      roundRectPath(c, 8, 8, 84, 84, 14);

      c.lineWidth = thick ? 4.5 : 3.2;

      c.strokeStyle = 'rgba(255,255,255,.88)'; c.stroke();



      roundRectPath(c, 4, 4, 92, 92, 18);

      c.lineWidth = thick ? 5.5 : 4;

      c.strokeStyle = thick ? '#1f6da6' : '#4a9fd4'; c.stroke();



      /* 厚冰专属冰凌裂纹与边角积雪 */

      if (thick) {

        c.strokeStyle = '#ffffff'; c.lineWidth = 3.6;

        c.beginPath();

        c.moveTo(18, 24); c.lineTo(32, 15); c.lineTo(42, 22);

        c.moveTo(76, 22); c.lineTo(84, 35);

        c.moveTo(22, 74); c.lineTo(36, 82); c.lineTo(46, 76);

        c.moveTo(68, 82); c.lineTo(82, 70);

        c.stroke();

      } else {

        c.strokeStyle = '#ffffff'; c.lineWidth = 4;

        c.beginPath(); c.moveTo(16, 26); c.lineTo(30, 15); c.stroke();

      }

    } else if (kind === 'chain') {

      /* 欧卡粗铁链 + 皇家黄金挂锁 */

      const drawDiagChain = (x1, y1, x2, y2) => {

        c.strokeStyle = '#232a38'; c.lineWidth = 14;

        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();

        c.strokeStyle = '#7e8da4'; c.lineWidth = 8.5;

        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();

        c.strokeStyle = '#e6eef8'; c.lineWidth = 3.2;

        c.setLineDash([9, 8]);

        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();

        c.setLineDash([]);

      };

      drawDiagChain(10, 10, 90, 90);

      drawDiagChain(90, 10, 10, 90);



      /* 锁梁 */

      c.beginPath(); c.arc(50, 41, 11, Math.PI, 0);

      c.lineWidth = 10.5; c.strokeStyle = '#3b1e08'; c.stroke();

      c.lineWidth = 5.8; c.strokeStyle = '#e8eef7'; c.stroke();



      /* 黄金锁身 */

      roundRectPath(c, 33, 39, 34, 29, 8);

      const lg = c.createLinearGradient(33, 39, 33, 68);

      lg.addColorStop(0, '#fff296');

      lg.addColorStop(0.45, '#ffc229');

      lg.addColorStop(1, '#d17b08');

      c.lineWidth = 5; c.strokeStyle = '#4a2208'; c.stroke();

      c.fillStyle = lg; c.fill();



      /* 锁面高光与锁孔 */

      c.beginPath(); c.moveTo(38, 44); c.lineTo(60, 44);

      c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,.85)'; c.stroke();

      c.fillStyle = '#4a2208';

      c.beginPath(); c.arc(50, 52, 3.8, 0, Math.PI * 2); c.fill();

      c.beginPath(); c.moveTo(48, 53); c.lineTo(52, 53); c.lineTo(53.2, 61); c.lineTo(46.8, 61); c.closePath(); c.fill();

    } else if (kind === 'crate') {

      /* 欧卡厚木箱：深棕轮廓 + 木纹横板 + 斜撑木条 + 黄金铆钉 */

      roundRectPath(c, 5, 5, 90, 90, 14);

      c.fillStyle = '#4a220b'; c.fill();



      roundRectPath(c, 8, 7, 84, 83, 11);

      const wg = c.createLinearGradient(0, 7, 0, 90);

      wg.addColorStop(0, '#eab06b');

      wg.addColorStop(0.5, '#cd853f');

      wg.addColorStop(1, '#a66022');

      c.fillStyle = wg; c.fill();



      /* 内凹木板区 */

      roundRectPath(c, 16, 15, 68, 67, 7);

      c.fillStyle = '#9c581e'; c.fill();

      roundRectPath(c, 18, 17, 64, 63, 6);

      c.fillStyle = '#be7533'; c.fill();



      /* 木板横缝 */

      c.strokeStyle = '#6e3912'; c.lineWidth = 3.5;

      c.beginPath(); c.moveTo(18, 38); c.lineTo(82, 38); c.moveTo(18, 59); c.lineTo(82, 59); c.stroke();

      c.strokeStyle = 'rgba(255,224,178,.42)'; c.lineWidth = 2;

      c.beginPath(); c.moveTo(20, 21); c.lineTo(80, 21); c.moveTo(20, 42); c.lineTo(80, 42); c.moveTo(20, 63); c.lineTo(80, 63); c.stroke();



      /* 斜向加固木梁 */

      c.save();

      roundRectPath(c, 16, 15, 68, 67, 7); c.clip();

      c.strokeStyle = '#63320e'; c.lineWidth = 15;

      c.beginPath(); c.moveTo(16, 80); c.lineTo(84, 16); c.stroke();

      c.strokeStyle = '#dfa059'; c.lineWidth = 9.5;

      c.beginPath(); c.moveTo(16, 80); c.lineTo(84, 16); c.stroke();

      c.strokeStyle = '#f8cfa0'; c.lineWidth = 2.5;

      c.beginPath(); c.moveTo(14, 78); c.lineTo(82, 14); c.stroke();

      c.restore();



      /* 顶边高光 + 四角黄金铆钉 */

      c.strokeStyle = 'rgba(255,240,210,.7)'; c.lineWidth = 3;

      c.beginPath(); c.moveTo(16, 11); c.lineTo(84, 11); c.stroke();

      for (const [rx, ry] of [[15, 14], [85, 14], [15, 82], [85, 82]]) {

        c.beginPath(); c.arc(rx, ry, 4.2, 0, Math.PI * 2);

        c.fillStyle = '#ffd54f'; c.strokeStyle = '#5c2c0c'; c.lineWidth = 2.2;

        c.fill(); c.stroke();

      }

    } else if (kind === 'hole') {

      /* 删除格（编辑器与图标显示）：深焦糖凹槽 + 立体红叉徽章 */

      roundRectPath(c, 7, 7, 86, 86, 16);

      c.fillStyle = '#472512'; c.fill();

      c.lineWidth = 4; c.strokeStyle = '#2e1609'; c.stroke();

      roundRectPath(c, 11, 13, 78, 76, 13);

      c.fillStyle = '#63371e'; c.fill();

      c.strokeStyle = '#38190a'; c.lineWidth = 15;

      c.beginPath(); c.moveTo(33, 33); c.lineTo(67, 67); c.moveTo(67, 33); c.lineTo(33, 67); c.stroke();

      c.strokeStyle = '#ff5449'; c.lineWidth = 9;

      c.beginPath(); c.moveTo(33, 33); c.lineTo(67, 67); c.moveTo(67, 33); c.lineTo(33, 67); c.stroke();

      c.strokeStyle = '#ffbdb8'; c.lineWidth = 3;

      c.beginPath(); c.moveTo(31, 31); c.lineTo(65, 65); c.moveTo(65, 31); c.lineTo(31, 65); c.stroke();

    } else if (kind === 'box') {

      /* 盲盒：欧卡糖果惊喜礼盒（圆润莓粉铁盒 + 黄金缎带蝴蝶结 + 立体问号） */

      /* 盒身 */

      roundRectPath(c, 11, 31, 78, 59, 12);

      const bg = c.createLinearGradient(0, 31, 0, 90);

      bg.addColorStop(0, '#ff8eb8');

      bg.addColorStop(1, '#d63872');

      c.lineWidth = 6; c.strokeStyle = '#54142c'; c.stroke();

      c.fillStyle = bg; c.fill();



      /* 盒盖阴影 */

      c.fillStyle = 'rgba(84,20,44,.28)';

      c.fillRect(14, 41, 72, 7);



      /* 竖向黄金丝带（盒身段） */

      c.fillStyle = '#ffc933'; c.strokeStyle = '#6b3b06'; c.lineWidth = 3.5;

      c.beginPath(); c.rect(43, 31, 14, 58); c.fill(); c.stroke();



      /* 蝴蝶结双耳 */

      for (const sgn of [-1, 1]) {

        c.beginPath();

        c.ellipse(50 + sgn * 14, 18, 13, 8.5, sgn * 0.35, 0, Math.PI * 2);

        c.fillStyle = '#ffd43b'; c.strokeStyle = '#6b3b06'; c.lineWidth = 4.5;

        c.stroke(); c.fill();

        c.beginPath();

        c.ellipse(50 + sgn * 14, 16, 7, 3.2, sgn * 0.35, 0, Math.PI * 2);

        c.fillStyle = '#fff3b0'; c.fill();

      }

      c.beginPath(); c.arc(50, 20, 6.5, 0, Math.PI * 2);

      c.fillStyle = '#ffae19'; c.strokeStyle = '#6b3b06'; c.lineWidth = 3.8; c.stroke(); c.fill();



      /* 盒盖 */

      roundRectPath(c, 7, 21, 86, 21, 9);

      const lg = c.createLinearGradient(0, 21, 0, 42);

      lg.addColorStop(0, '#ffc4da');

      lg.addColorStop(0.5, '#ff7aa8');

      lg.addColorStop(1, '#e0487d');

      c.lineWidth = 5.5; c.strokeStyle = '#54142c'; c.stroke();

      c.fillStyle = lg; c.fill();



      /* 盒盖丝带段 + 高光 */

      c.fillStyle = '#ffe066'; c.strokeStyle = '#6b3b06'; c.lineWidth = 3.5;

      c.beginPath(); c.rect(42, 21, 16, 21); c.fill(); c.stroke();

      c.strokeStyle = 'rgba(255,255,255,.78)'; c.lineWidth = 3;

      c.beginPath(); c.moveTo(14, 26); c.lineTo(37, 26); c.moveTo(63, 26); c.lineTo(86, 26); c.stroke();



      /* 立体描边问号 */

      c.font = '900 32px "CandyFont","Trebuchet MS",sans-serif';

      c.textAlign = 'center'; c.textBaseline = 'middle';

      c.lineWidth = 7; c.strokeStyle = '#54142c'; c.strokeText('?', 50, 64);

      c.fillStyle = '#fff9e6'; c.fillText('?', 50, 64);

    } else if (kind === 'vport') {

      /* 上下连通口：薄荷金边传送管道 */

      roundRectPath(c, 22, 5, 56, 90, 16);

      const vg = c.createLinearGradient(22, 0, 78, 0);

      vg.addColorStop(0, 'rgba(66,196,255,.38)');

      vg.addColorStop(0.5, 'rgba(186,242,255,.55)');

      vg.addColorStop(1, 'rgba(66,196,255,.38)');

      c.fillStyle = vg; c.fill();

      c.lineWidth = 6.5; c.strokeStyle = '#184b7a'; c.stroke();

      c.lineWidth = 3; c.strokeStyle = '#9ce6ff'; c.stroke();



      c.fillStyle = '#fff5b8'; c.strokeStyle = '#184b7a'; c.lineWidth = 4.5;

      c.beginPath(); c.moveTo(50, 14); c.lineTo(63, 30); c.lineTo(37, 30); c.closePath(); c.stroke(); c.fill();

      c.beginPath(); c.moveTo(50, 86); c.lineTo(63, 70); c.lineTo(37, 70); c.closePath(); c.stroke(); c.fill();

    } else if (kind === 'hport') {

      /* 左右连通口：紫晶金边传送管道 */

      roundRectPath(c, 5, 22, 90, 56, 16);

      const hg = c.createLinearGradient(0, 22, 0, 78);

      hg.addColorStop(0, 'rgba(176,120,255,.38)');

      hg.addColorStop(0.5, 'rgba(234,210,255,.55)');

      hg.addColorStop(1, 'rgba(176,120,255,.38)');

      c.fillStyle = hg; c.fill();

      c.lineWidth = 6.5; c.strokeStyle = '#472078'; c.stroke();

      c.lineWidth = 3; c.strokeStyle = '#e0c2ff'; c.stroke();



      c.fillStyle = '#fff5b8'; c.strokeStyle = '#472078'; c.lineWidth = 4.5;

      c.beginPath(); c.moveTo(14, 50); c.lineTo(30, 37); c.lineTo(30, 63); c.closePath(); c.stroke(); c.fill();

      c.beginPath(); c.moveTo(86, 50); c.lineTo(70, 37); c.lineTo(70, 63); c.closePath(); c.stroke(); c.fill();

    }

    c.restore();

  }



  /* ---------- 内置关卡：26 关，作者统一为「猫薄荷糖店」，投稿即正式关卡 ---------- */
  const BUILTIN = [
    {"id":"1","name":"第 1 关","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":4,"moves":20,"goal":0,"targets":[{"type":0,"count":12}],"star":[800,1600,2400],"cells":null},
    {"id":"2","name":"第 2 关","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":4,"moves":20,"goal":0,"targets":[{"type":0,"count":14},{"type":1,"count":14}],"star":[1000,2000,3000],"cells":null},
    {"id":"3","name":"第 3 关","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":22,"goal":0,"targets":[{"type":2,"count":18}],"star":[1200,2400,3600],"cells":null},
    {"id":"4","name":"第 4 关","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":22,"goal":0,"targets":[{"type":0,"count":16},{"type":3,"count":16}],"star":[1400,2800,4200],"cells":null},
    {"id":"5","name":"第 5 关","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":20,"goal":3000,"targets":[],"star":[3000,4500,6000],"cells":null},
    {"id":"6","name":"第 6 关","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":12,"goal":0,"targets":[{"type":"ice","count":6}],"star":[800,1600,2400],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"7","name":"第 7 关","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":23,"goal":2900,"targets":[{"type":"ice","count":8}],"star":[2900,3500,4400],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"8","name":"双层薄荷","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":16,"goal":0,"targets":[{"type":"ice","count":8}],"star":[1360,1836,2448],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"9","name":"冰糖双翼","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":19,"goal":0,"targets":[{"type":"ice","count":12}],"star":[1615,2180,2907],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"10","name":"拆开纸包","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":12,"goal":0,"targets":[{"type":"crate","count":4}],"star":[1020,1377,1836],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"11","name":"冷藏货运","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":15,"goal":0,"targets":[{"type":"ice","count":6},{"type":"crate","count":4}],"star":[1275,1721,2295],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"12","name":"仓库盘点","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":16,"goal":0,"targets":[{"type":3,"count":24},{"type":"ice","count":8},{"type":"crate","count":6}],"star":[1360,1836,2448],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"13","name":"锁住的雪花","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":16,"goal":0,"targets":[{"type":"ice","count":8}],"star":[1360,1836,2448],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"14","name":"封存的配方","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":15,"goal":0,"targets":[{"type":"ice","count":8},{"type":"crate","count":4}],"star":[1275,1721,2295],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"15","name":"两道彩虹","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":6,"moves":19,"goal":0,"targets":[{"type":1,"count":18},{"type":5,"count":18}],"star":[1235,1667,2223],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"rainbow","o":""},{"t":null,"s":"rainbow","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"16","name":"糖心引爆","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":6,"moves":21,"goal":0,"targets":[{"type":5,"count":20},{"type":"ice","count":12}],"star":[1365,1843,2457],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"bomb","o":""},{"t":null,"s":"bomb","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"17","name":"三色旋涡","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":6,"moves":23,"goal":0,"targets":[{"type":1,"count":17},{"type":3,"count":17},{"type":5,"count":17}],"star":[1495,2018,2691],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"18","name":"风铃小径","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":6,"moves":24,"goal":0,"targets":[{"type":5,"count":20},{"type":"ice","count":8}],"star":[1560,2106,2808],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"h","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"19","name":"冰窖深处","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":18,"goal":0,"targets":[{"type":"ice","count":16},{"type":"crate","count":4}],"star":[1530,2066,2754],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"rainbow","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"20","name":"双排货车","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":6,"moves":23,"goal":0,"targets":[{"type":2,"count":18},{"type":"crate","count":12}],"star":[1495,2018,2691],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"v","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"21","name":"薄荷回廊","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":24,"goal":0,"targets":[{"type":"ice","count":8}],"star":[2040,2754,3672],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"h","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"h","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"22","name":"雪夜快递","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":6,"moves":22,"goal":0,"targets":[{"type":3,"count":22},{"type":"ice","count":8},{"type":"crate","count":4}],"star":[1430,1931,2574],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"h","o":""},{"t":null,"s":"v","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"23","name":"倒影糖湖","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":23,"goal":0,"targets":[{"type":"ice","count":16}],"star":[1955,2639,3519],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"v","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"h","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":"ice"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"24","name":"最后的备料","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":19,"goal":0,"targets":[{"type":0,"count":24},{"type":2,"count":24},{"type":"ice","count":8}],"star":[1615,2180,2907],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"bomb","o":""},{"t":null,"s":"h","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"25","name":"猫薄荷大满贯","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":5,"moves":20,"goal":0,"targets":[{"type":4,"count":26},{"type":"ice","count":16},{"type":"crate","count":4}],"star":[1700,2295,3060],"cells":[{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"bomb","o":""},{"t":null,"s":"v","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":"chain"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":"ice2"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""}]},
    {"id":"26","name":"13","author":"猫薄荷糖店","builtin":true,"cols":8,"rows":8,"colors":4,"moves":20,"goal":4000,"targets":[{"type":1,"count":10},{"type":0,"count":12}],"star":[4000,6000,8000],"cells":[{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"v","o":""},{"t":null,"s":"v","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":2,"s":"","o":""},{"t":1,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":2,"s":"","o":""},{"t":3,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":0,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"v","o":""},{"t":null,"s":"v","o":""},{"t":1,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":1,"s":"","o":""},{"t":1,"s":"","o":""},{"t":null,"s":"","o":"crate"},{"t":null,"s":"","o":"crate"},{"t":3,"s":"","o":""},{"t":3,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":""},{"t":null,"s":"","o":"crate"}]}
  ];

  function builtinLevel(n) {
    const b = BUILTIN[n - 1];
    if (!b) return null;
    // 返回规范化关卡的完整副本，带作者信息；id 与编号一致。
    return {
      id: String(n), name: b.name || ('第 ' + n + ' 关'), author: b.author || '猫薄荷糖店',
      builtin: true, cols: b.cols, rows: b.rows, colors: b.colors, moves: b.moves,
      goal: b.goal || 0, targets: (b.targets || []).map(t => ({ type: t.type, count: t.count })),
      star: b.star.slice(), cells: b.cells ? b.cells.map(c => ({ t: c.t, s: c.s || '', o: c.o || '' })) : null
    };
  }

  /* ---------- 关卡数据模型 ---------- */

  const SPECIALS = ['', 'h', 'v', 'bomb', 'rainbow'];

  const OBSTACLES = ['', 'ice', 'ice2', 'chain', 'crate', 'hole', 'box', 'vport', 'hport'];

  /* 这些格子不放糖果（糖果无法在此停留），只能靠特殊机制参与 */

  const NO_HOLD = ['crate', 'hole', 'box', 'vport', 'hport'];

  const LIMIT = { minCols: 6, maxCols: 9, minRows: 6, maxRows: 10 };



  function blankCells(cols, rows) {

    const out = [];

    for (let i = 0; i < cols * rows; i++) out.push({ t: null, s: '', o: '' });

    return out;

  }



  function normalizeLevel(raw) {

    if (!raw || typeof raw !== 'object') throw new Error('关卡数据为空。');

    const cols = Math.floor(Number(raw.cols) || 8);

    const rows = Math.floor(Number(raw.rows) || 8);

    if (cols < LIMIT.minCols || cols > LIMIT.maxCols || rows < LIMIT.minRows || rows > LIMIT.maxRows) throw new Error('棋盘尺寸超出范围。');

    const colors = Math.max(4, Math.min(6, Math.floor(Number(raw.colors) || 4)));

    const moves = Math.max(5, Math.min(60, Math.floor(Number(raw.moves) || 20)));

    const goal = Math.max(0, Math.min(200000, Math.floor(Number(raw.goal) || 0)));



    const cellsIn = Array.isArray(raw.cells) && raw.cells.length === cols * rows ? raw.cells : null;

    const cells = cellsIn ? cellsIn.map(c => {

      const src = (c && typeof c === 'object') ? c : {};

      const o = OBSTACLES.includes(src.o) ? src.o : '';

      let t = (src.t === null || src.t === undefined || src.t === '') ? null : Math.floor(Number(src.t));

      if (!Number.isInteger(t) || t < 0 || t >= colors) t = null;

      let s = SPECIALS.includes(src.s) ? src.s : '';

      if (NO_HOLD.includes(o)) { t = null; s = ''; }   /* 空洞 / 木箱 / 盲盒 / 连通口都不预设糖果 */

      if (s === 'rainbow') t = -1;

      return { t, s, o };

    }) : blankCells(cols, rows);



    const targets = [];

    const seen = new Set();

    for (const t of (Array.isArray(raw.targets) ? raw.targets : []).slice(0, 4)) {

      const src = (t && typeof t === 'object') ? t : {};

      const type = src.type;

      const count = Math.floor(Number(src.count) || 0);

      if (count < 1 || count > 99) continue;

      if (type !== 'ice' && type !== 'crate' && type !== 'box') {

        if (!Number.isInteger(type) || type < 0 || type >= colors) continue;

      }

      if (seen.has(String(type))) continue;

      seen.add(String(type));

      targets.push({ type, count });

    }

    if (!targets.length && goal <= 0) throw new Error('至少要有一个目标。');



    let star = Array.isArray(raw.star) ? raw.star.map(v => Math.max(0, Math.floor(Number(v) || 0))) : [];

    if (star.length !== 3 || !(star[0] < star[1] && star[1] < star[2])) {

      const base = goal > 0 ? goal : moves * 40;

      star = [base, Math.round(base * 1.5), Math.round(base * 2)];

    }



    return {

      id: raw.id == null ? '' : String(raw.id),

      name: String(raw.name || '未命名关卡').slice(0, 20),

      author: raw.author ? String(raw.author).slice(0, 24) : '',

      builtin: !!raw.builtin,

      cols, rows, colors, moves, goal, targets, star, cells

    };

  }



  function targetLabel(type) {

    if (type === 'ice') return '冰块';

    if (type === 'crate') return '木箱';

    if (type === 'box') return '盲盒';

    return KIND[type] ? KIND[type].name : '目标';

  }



  function drawTargetIcon(canvas, type) {

    const c = canvas.getContext('2d');

    const s = canvas.width;

    c.clearRect(0, 0, s, s);

    if (type === 'score') {

      drawRoyalStar(c, s / 2, s * 0.52, s * 0.41);

      return;

    }

    if (type === 'ice' || type === 'crate' || type === 'box') { drawObstacle(c, type, s); return; }

    drawPiece(c, type, '', s);

  }



  /* ---------- 接口封装 + 欧卡登入弹窗 ---------- */

  const LOGIN_CSS = `

  .cdy-login-mask { position:fixed; inset:0; z-index:90; display:flex; align-items:center; justify-content:center; padding:16px; background:rgba(30,15,38,.72); backdrop-filter:blur(5px); }

  .cdy-login { position:relative; width:min(380px,100%); background:linear-gradient(180deg,#fffdf6 0%,#fff2d4 100%); border:5px solid #ffd56b; outline:3.5px solid #4e230d; border-radius:30px; padding:22px 18px 22px; text-align:center; box-shadow:inset 0 4px 0 #ffffff, 0 9px 0 #4e230d, 0 22px 44px rgba(0,0,0,.55); font-family:"CandyFont","YouYuan","幼圆","PingFang SC","Microsoft YaHei",sans-serif; color:#4e230d; }

  .cdy-login h2 { margin:0 0 6px; font-size:26px; font-weight:900; color:#ffd43b; -webkit-text-stroke:5px #54230b; paint-order:stroke fill; text-shadow:0 3px 0 #54230b; letter-spacing:1px; }

  .cdy-login p { margin:4px 0 12px; font-size:13px; color:#875833; line-height:1.6; }

  .cdy-login input { display:block; width:100%; margin:9px 0; font:inherit; font-size:15px; font-weight:700; color:#4e230d; background:#fff; border:3px solid #d9a86c; border-radius:16px; padding:10px 14px; outline:none; box-shadow:inset 0 3px 5px rgba(90,45,15,.1); }

  .cdy-login input:focus { border-color:#23b888; box-shadow:0 0 0 3px rgba(35,184,136,.25); }

  .cdy-login .row { display:flex; gap:10px; justify-content:center; margin-top:14px; }

  .cdy-login button { font:inherit; font-weight:900; color:#fff; border:3px solid #4e230d; border-radius:999px; padding:10px 24px; cursor:pointer; text-shadow:0 2px 0 rgba(0,0,0,.35); }

  .cdy-login .go { background:linear-gradient(180deg,#6cf09d 0%,#22b861 58%,#17944b 100%); box-shadow:inset 0 3px 0 rgba(255,255,255,.65), 0 5px 0 #0d592c; }

  .cdy-login .cancel { color:#5a2d14; text-shadow:none; background:linear-gradient(180deg,#ffffff,#f5dfb8); box-shadow:inset 0 2px 0 #fff, 0 5px 0 #8a5629; }

  .cdy-login button:active { transform:translateY(3px); }

  .cdy-login .err { min-height:18px; font-size:13px; font-weight:900; color:#d92b2b; }`;



  let sessionCache = null;

  let styleInjected = false;



  async function api(path, opts) {

    const o = opts || {};

    const res = await fetch(path, {

      method: o.method || (o.body ? 'POST' : 'GET'),

      headers: { 'Content-Type': 'application/json' },

      body: o.body ? JSON.stringify(o.body) : undefined

    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) throw new Error(data.error || ('请求失败（' + res.status + '）'));

    return data;

  }



  async function session(force) {

    if (!force && sessionCache) return sessionCache;

    sessionCache = await api('/api/session');

    return sessionCache;

  }



  function openLogin() {

    if (!styleInjected) {

      const st = document.createElement('style');

      st.textContent = LOGIN_CSS;

      document.head.appendChild(st);

      styleInjected = true;

    }

    return new Promise(resolve => {

      const mask = document.createElement('div');

      mask.className = 'cdy-login-mask';

      mask.innerHTML = '<div class="cdy-login" role="dialog" aria-label="登入">' +

        '<h2>登入怪啖论坛</h2><p>用你在论坛的角色名和玩家名登入，成绩和投稿都会记在你名下。</p>' +

        '<input id="cdy-nick" type="text" maxlength="24" placeholder="角色名字 / 网名" autocomplete="off">' +

        '<input id="cdy-player" type="text" maxlength="24" placeholder="玩家名字" autocomplete="off">' +

        '<div class="err" id="cdy-err"></div>' +

        '<div class="row"><button class="cancel" type="button" id="cdy-cancel">算了</button><button class="go" type="button" id="cdy-go">登入</button></div>' +

        '</div>';

      document.body.appendChild(mask);

      const close = val => { mask.remove(); resolve(val); };

      mask.querySelector('#cdy-cancel').addEventListener('click', () => close(null));

      mask.addEventListener('click', ev => { if (ev.target === mask) close(null); });

      const go = async () => {

        const nickname = mask.querySelector('#cdy-nick').value.trim();

        const playerName = mask.querySelector('#cdy-player').value.trim();

        const err = mask.querySelector('#cdy-err');

        if (!nickname || !playerName) { err.textContent = '两个名字都要填。'; return; }

        err.textContent = '';

        try {

          const r = await api('/api/login', { body: { nickname, playerName } });

          sessionCache = null;

          close(r.user || true);

        } catch (e) {

          err.textContent = e && e.message ? e.message : '登入失败';

        }

      };

      mask.querySelector('#cdy-go').addEventListener('click', go);

      mask.querySelector('#cdy-player').addEventListener('keydown', ev => { if (ev.key === 'Enter') go(); });

      setTimeout(() => { const n = mask.querySelector('#cdy-nick'); if (n) n.focus(); }, 30);

    });

  }



  return {

    KIND, OBSTACLE_NAME, BUILTIN, LIMIT, SPECIALS, OBSTACLES, NO_HOLD, ASSET, PROP_SVG, images,

    drawPiece, drawObstacle, drawRoyalStar,

    builtinLevel, blankCells, normalizeLevel, targetLabel, drawTargetIcon,

    api, session, openLogin

  };

})();

