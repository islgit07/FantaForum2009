/* 即时战斗内置面板 —— 同文档 Canvas + SSE 状态推送 + POST 动作，无 iframe / 无独立服务 */
'use strict';

/* ---------- 移动预判：纯计算，不碰 DOM，可在 node 里单独测 ----------
 * 自己控制的角色本地先按输入走，不等服务器；服务器推回的权威位置只用来「对账」：
 * 它回传了已执行到的指令序号，就从服务器位置出发，把那之后本地走过的路重放一遍，
 * 得到服务器将会到达的位置。偏差小就不动，偏差大才平滑校正。 */
const DUEL_PRED = (() => {
  const TAU = 90;        // 校正平滑的时间常数（毫秒）
  const DEAD = 1.5;      // 离对账目标不到这个距离就不校正（像素）
  const SNAP = 90;       // 偏差超过这个值直接跳到目标（像素）
  const KEEP = 4000;     // 输入历史、指令发出时间保留多久（毫秒）
  /* 冲刺的时长和速度：与服务端 DASH 相同，改一处要一起改 */
  const DASH = { ms: 250, speed: 480 };

  /* 与服务端 walkArena 相同：按方向 × 速度走 dt 毫秒，并夹在场地内 */
  function walk(x, y, dx, dy, dt, speed, radius) {
    const k = speed * dt / 1000 / Math.max(1, Math.hypot(dx || 0, dy || 0));
    return [Math.max(radius, Math.min(760 - radius, x + (dx || 0) * k)),
      Math.max(radius, Math.min(560 - radius, y + (dy || 0) * k))];
  }

  let hist = [];           // 输入变化记录 [时间, dx, dy]，按时间升序
  const sent = new Map();  // 已发出的移动指令序号 → 发出时间

  /** 每帧记一次当前输入；方向没变就不记 */
  function note(t, dx, dy) {
    const last = hist[hist.length - 1];
    if (!last || last[1] !== dx || last[2] !== dy) hist.push([t, dx, dy]);
    const cut = t - KEEP;
    while (hist.length > 2 && hist[1][0] < cut) hist.shift();
    for (const [seq, at] of sent) if (at < cut) sent.delete(seq);
  }
  function sentAt(seq, t) { sent.set(seq, t); }
  /** 从 (x, y) 出发，按输入历史走本地时间 [from, to] 这一段 */
  function walkHist(x, y, from, to, speed, radius) {
    for (let i = hist.length - 1; i >= 0; i--) {
      const end = i + 1 < hist.length ? hist[i + 1][0] : Infinity;
      if (end <= from) break;
      const start = Math.max(from, hist[i][0]), stop = Math.min(to, end);
      if (stop > start) [x, y] = walk(x, y, hist[i][1], hist[i][2], stop - start, speed, radius);
    }
    return [x, y];
  }
  /** 按走法 step 走 [from, to]（本地时间）：落在冲刺期间的那一段改按冲刺的方向和速度走 */
  function run(pr, x, y, from, to, step) {
    const d = pr.dash;
    const a = d ? Math.max(from, d.at) : to, z = d ? Math.min(to, d.at + DASH.ms) : to;
    if (z <= a) return step(x, y, from, to);
    [x, y] = step(x, y, from, a);
    [x, y] = walk(x, y, d.dx, d.dy, z - a, DASH.speed, pr.radius);
    return step(x, y, z, to);
  }
  /** 从服务端位置出发，把本地时间 [from, to] 之间的输入和冲刺重放一遍 */
  function replay(pr, x, y, from, to) {
    return run(pr, x, y, from, to, (x, y, a, b) => walkHist(x, y, a, b, pr.speed, pr.radius));
  }
  /** 每帧本地先走一步（方向 vx, vy），途中遇到冲刺按冲刺走 */
  function advance(pr, x, y, from, to, vx, vy) {
    return run(pr, x, y, from, to, (x, y, a, b) => walk(x, y, vx, vy, b - a, pr.speed, pr.radius));
  }
  /** 记一次冲刺：本地时间 at 起沿 (dx, dy) 冲，seq 是这次冲刺的序号（服务端执行后回传）。记在角色自己身上，主持人的黑球没有冲刺 */
  function dash(pr, at, dx, dy, seq) { pr.dash = { at, dx, dy, seq }; }
  function cancelDash(pr) { pr.dash = null; }

  function create(speed, radius) {
    return { speed, radius, x: 0, y: 0, ok: false, seen: null, tx: 0, ty: 0, fix: false, dash: null };
  }
  function reset(pr) { if (pr) { pr.ok = false; pr.seen = null; pr.fix = false; pr.dash = null; } }
  function clear() { hist = []; sent.clear(); }

  /**
   * 每帧调用。(sx, sy) 是最近一帧服务端位置，snap 是那帧状态对象（用来判断是否来了新的一帧）。
   * ack / coast 是服务端回传的「已执行到第几号移动指令」和「这条指令已经走了多少毫秒」；
   * dashAck / dashCoast 是最近一次生效的冲刺的序号和「它在服务端已经走了多少毫秒」；
   * fallback 是拿不到序号时按单程延迟估的回放长度。
   * live 为假（流断了、暂停、结算）时不预判，平滑跟到服务端位置。
   */
  function step(pr, sx, sy, live, snap, t, dt, vx, vy, ack, coast, fallback, dashAck, dashCoast) {
    /* 冲刺过去太久的冲刺记录清掉（万一没等到请求结果），免得一直拿它对账 */
    if (pr.dash && t - pr.dash.at > KEEP + DASH.ms) pr.dash = null;
    const fresh = pr.seen !== snap;
    pr.seen = snap;
    if (!live) {
      if (fresh && !pr.ok) { pr.x = sx; pr.y = sy; pr.ok = true; }
      const k = 1 - Math.exp(-dt / 48);
      pr.x += (sx - pr.x) * k; pr.y += (sy - pr.y) * k;
      pr.fix = false;
      return [pr.x, pr.y];
    }
    const began = !pr.ok;
    if (began) { pr.x = sx; pr.y = sy; pr.ok = true; pr.fix = false; }
    [pr.x, pr.y] = advance(pr, pr.x, pr.y, t - dt, t, vx, vy);
    if (fresh && !began) {
      /* 对账：服务器位置里已经含有「这条指令发出后、已执行的那一段」，
       * 从那一刻起把本地走过的路补上去，就是服务器将会到达的位置 */
      const started = ack ? sent.get(ack) : undefined;
      let from = started == null ? t - 2 * fallback : started + (coast || 0);
      if (pr.dash) {
        /* 服务端已执行的就是这次冲刺、之后又没有更新的移动指令：按冲刺那条请求自己的「已走时长」对账，
         * 不受别的请求时延抖动的影响，站着不动冲刺也不会被拉回去 */
        if (dashAck && dashAck === pr.dash.seq) { if (!(started != null && started >= pr.dash.at)) from = pr.dash.at + dashCoast; }
        /* 服务端这一帧还没冲（请求还在路上）：从起步那一刻起的冲刺都要补上，否则高延迟下会先被拉回、再弹出去 */
        else if (pr.dash.at < from) from = pr.dash.at;
      }
      const [ex, ey] = replay(pr, sx, sy, from, t);
      /* 重放得到的是「按输入真实变更时刻走」的位置。本地移动是帧末采样输入、整帧都按它走，按住方向时会多走一帧，
       * 目标也补上这一帧才对得上；冲刺那一段不吃输入、不补，否则会多冲出几像素再缩回来 */
      [pr.tx, pr.ty] = walk(ex, ey, vx, vy, dt, pr.speed, pr.radius);
      if (Math.hypot(pr.tx - pr.x, pr.ty - pr.y) > SNAP) { pr.x = pr.tx; pr.y = pr.ty; }
      pr.fix = true;
    } else if (pr.fix) {
      /* 没有新的一帧：校正目标和自己按同样的输入前进，剩下的差才是真正要修的偏差 */
      [pr.tx, pr.ty] = advance(pr, pr.tx, pr.ty, t - dt, t, vx, vy);
    }
    if (pr.fix) {
      const ex = pr.tx - pr.x, ey = pr.ty - pr.y, d = Math.hypot(ex, ey);
      if (d <= DEAD) pr.fix = false;
      else { const k = d > SNAP ? 1 : 1 - Math.exp(-dt / TAU); pr.x += ex * k; pr.y += ey * k; }
    }
    return [pr.x, pr.y];
  }
  return { DASH, create, reset, clear, note, sentAt, step, walk, advance, replay, dash, cancelDash };
})();
if (typeof module === 'object' && module.exports) module.exports = DUEL_PRED;
else (() => {
  const app = document.getElementById('duel-app');
  if (!app) return;
  const $ = id => document.getElementById(id);
  const T = (id, v) => { const e = $(id); if (e && e.textContent !== v) e.textContent = v; };
  const H = (id, v) => { const e = $(id); if (e && e.hidden !== v) e.hidden = !!v; };
  const D = (id, v) => { const e = $(id); if (e && e.disabled !== v) e.disabled = !!v; };
  const c = $('screen'); let mainContext = c.getContext('2d');
  const rect = (x, y, w, h, color) => { mainContext.fillStyle = color; mainContext.fillRect(x, y, w, h); };
  const circle = (x, y, r, col, stroke = 0) => {
    const q = mainContext; q.beginPath(); q.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
    if (stroke) { q.strokeStyle = col; q.lineWidth = stroke; q.stroke(); } else { q.fillStyle = col; q.fill(); }
  };

  let ch = '', card = '', me = '', es = null, g = null, info = {}, names = {}, online = false;
  let dots = {}, joy = [0, 0], mouseJoy = [0, 0], key = new Set(), last = '', folded = false;
  let finishAt = 0, lastFrameAt = 0, frame = 0, setupEditing = false, lastSent = 0;
  let moveInFlight = 0, pendingMove = null, lastSentVec = [0, 0], moveFails = 0, retryTimer = 0;
  /* 移动预判：自己的角色 / 主持人手里的黑球各一份；moveSeq 是移动指令序号 */
  const prMe = DUEL_PRED.create(145, 24), prBall = DUEL_PRED.create(151, 46);
  let moveSeq = 0, dashSeq = 0, lastMoveOk = 0, attackAt = -1e9, dashAt = -1e9, localFx = [];
  /* 换局 / 断开时清掉预判：下一帧直接落到服务端位置重新开始 */
  const resetPred = () => { DUEL_PRED.reset(prMe); DUEL_PRED.reset(prBall); localFx = []; };

  const active = () => !app.hidden;
  const mine = () => g?.ps.find(p => p[0] === info.id);
  const request = (act, extra, channel = ch) => {
    return fetch('/api/duel/action?ch=' + encodeURIComponent(channel), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      /* 带上角色卡：同一账号多张卡在场时，动作落到这张卡的参战位。
       * 带上页面账号：页面上切过号时，服务端按这个账号认人（和跑团桌其它接口一致） */
      body: JSON.stringify(Object.assign({ ch: channel, act, card, me }, extra || {})),
      signal: AbortSignal.timeout(act === 'move' ? 600 : 2000),
    }).then(r => { if (r && r.ok && act === 'move') lastMoveOk = performance.now(); return r; }).catch(() => {});
  };
  const MOVE_MAX = 3;   // 同时在途的移动请求上限
  /* 方向一变就必须立刻发出：晚到一个往返，服务端就多走一段旧方向，对账时会把人拉回去。
   * 方向没变的保活可以等在途请求回来再发。 */
  const isTurn = ({ dx, dy }) => Math.hypot(dx - lastSentVec[0], dy - lastSentVec[1]) > .01;
  function flushMove(urgent) {
    const now = performance.now();
    /* 重发要等退避时间；这期间来了新指令就直接顶掉 */
    if (pendingMove && pendingMove.retryAt && now < pendingMove.retryAt) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { retryTimer = 0; flushMove(); }, pendingMove.retryAt - now);
      return;
    }
    if (!pendingMove || moveInFlight >= (urgent ? MOVE_MAX : 1)) return;
    const move = pendingMove;
    pendingMove = null; moveInFlight++;
    /* 序号在真正发出的这一刻才定，对账时要按「发出时间」回放 */
    move.input.seq = ++moveSeq;
    DUEL_PRED.sentAt(moveSeq, performance.now());
    DUEL_PRED.note(performance.now(), move.input.dx, move.input.dy);
    lastSentVec = [move.input.dx, move.input.dy];
    const sent = move.input.seq;
    request('move', move.input, move.channel).then(r => !!(r && r.ok), () => false).then(ok => {
      moveInFlight--;
      if (ok) moveFails = 0;
      /* 这条没发到、之后也没有更新的指令：原样再发一次（尤其是松手，丢了服务端会一直往前走）。
       * 连续失败就逐步退避，不对着出问题的服务器猛发。 */
      else if (sent === moveSeq && !pendingMove) {
        pendingMove = Object.assign(move, { retryAt: performance.now() + Math.min(600, 120 * 2 ** Math.min(moveFails++, 2)) });
      }
      flushMove();
    });
  }
  const send = (act, extra) => {
    if (!online || !ch) return;
    if (act !== 'move') return request(act, extra);
    pendingMove = { channel: ch, input: extra };
    flushMove(isTurn(extra));
  };
  const stopInput = () => {
    key.clear(); joy = [0, 0]; mouseJoy = [0, 0]; last = '0,0'; lastSent = Date.now();
    $('knob').style.transform = '';
    $('pad').classList.remove('dir-u', 'dir-d', 'dir-l', 'dir-r');
    send('move', { dx: 0, dy: 0 });
  };
  const showDirs = (dx, dy) => {
    const p = $('pad');
    p.classList.toggle('dir-u', dy < -.25); p.classList.toggle('dir-d', dy > .25);
    p.classList.toggle('dir-l', dx < -.25); p.classList.toggle('dir-r', dx > .25);
  };
  const inputVec = () => {
    const down = (a, b) => +(key.has(a) || key.has(b));
    return [joy[0] + mouseJoy[0] + down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft'),
            joy[1] + mouseJoy[1] + down('KeyS', 'ArrowDown') - down('KeyW', 'ArrowUp')];
  };
  const portraits = new Map();
  function portrait(id) {
    if (!id) return null;
    if (!portraits.has(id)) {
      const src = window.gamePortrait?.(id);
      if (!src) return null;
      const img = new Image(); img.src = src; portraits.set(id, img);
    }
    const img = portraits.get(id);
    return img.complete && img.naturalWidth ? img : null;
  }

  /* ---------- 渲染：完整沿用原快速战斗的视觉与手感 ---------- */
  const arenaFloor = document.createElement('canvas');
  function bakeFloor() {
    arenaFloor.width = 1800; arenaFloor.height = 1400;
    const old = mainContext, q = arenaFloor.getContext('2d');
    mainContext = q; q.scale(2, 2); q.translate(70, 70);
    rect(-70, -70, 900, 700, '#dce2e7');
    q.shadowColor = '#6b7c9070'; q.shadowBlur = 42; q.shadowOffsetY = 25;
    rect(-14, -14, 788, 588, '#aab6c1'); q.shadowColor = 'transparent';
    rect(-14, -22, 788, 592, '#fff');
    rect(0, -6, 760, 566, '#bcc6ce');
    const fill = q.createLinearGradient(0, 0, 710, 580);
    fill.addColorStop(0, '#e9edf1'); fill.addColorStop(.48, '#fafbfc'); fill.addColorStop(1, '#e2e8ec');
    rect(0, 0, 760, 560, fill);
    for (let x = 0; x < 760; x += 40) rect(x, 0, 1, 560, '#93a6b525');
    for (let y = 0; y < 560; y += 40) rect(0, y, 760, 1, '#93a6b525');
    q.strokeStyle = '#c5d0d9'; q.lineWidth = 2; q.strokeRect(18, 18, 724, 524);
    for (const r of [9, 108, 112, 221]) circle(380, 280, r, '#c8d3dc', 1.3);
    for (let i = 0; i < 60; i++) {
      q.save(); q.translate(380, 280); q.rotate(i * Math.PI / 30);
      rect(-1, 214, 2, i % 5 ? 6 : 12, '#b9c9d4'); q.restore();
    }
    for (const x of [0, 760]) for (const y of [0, 560]) {
      q.save(); q.translate(x, y); q.scale(x ? -1 : 1, y ? -1 : 1);
      rect(16, 16, 4, 60, '#91a8b9'); rect(16, 16, 60, 4, '#91a8b9');
      for (let i = 0; i < 3; i++) rect(32 + i * 10, 32, 5, 12, '#bccbd6');
      q.restore();
    }
    for (let i = 0; i < 8; i++) for (const y of [-26, 548]) {
      const x = 28 + i * 90;
      rect(x, y + 7, 75, 24, '#afbcc7'); rect(x, y, 75, 24, '#fff'); rect(x + 4, y + 3, 67, 2, '#e5eaef');
    }
    for (const x of [-24, 748]) for (const y of [58, 180, 302, 424]) {
      rect(x, y + 8, 36, 78, '#a4b4c0'); rect(x, y, 36, 78, '#fff'); rect(x + 8, y + 8, 20, 62, '#f1f4f6');
    }
    mainContext = old;
  }
  const shadowSprite = document.createElement('canvas'), ballSprite = document.createElement('canvas');
  let spritesReady = false;
  function bakeSprites() {
    shadowSprite.width = shadowSprite.height = 128;
    const o = shadowSprite.getContext('2d');
    const sg = o.createRadialGradient(64, 64, 0, 64, 64, 64);
    sg.addColorStop(0, '#25334280'); sg.addColorStop(1, 'transparent');
    o.fillStyle = sg; o.fillRect(0, 0, 128, 128);
    ballSprite.width = ballSprite.height = 128;
    const q = ballSprite.getContext('2d');
    const bg = q.createRadialGradient(47, 40, 1, 64, 59, 49);
    for (const [n, col] of [[0, '#646b75'], [.23, '#30343a'], [.61, '#101216'], [.89, '#030406'], [1, '#242832']]) bg.addColorStop(n, col);
    q.fillStyle = bg; q.beginPath(); q.arc(64, 64, 46, 0, Math.PI * 2); q.fill();
    spritesReady = true;
  }
  function arenaPaint(t, w, h, d) {
    const ageOf = start => Math.max(0, start - g.left + Math.min(g.phase === 'play' ? .1 : 1.1, (t - lastFrameAt) / 1000));
    if (!arenaFloor.width || arenaFloor.width !== 1800) bakeFloor();
    if (!spritesReady) bakeSprites();
    const q = mainContext; q.setTransform(d, 0, 0, d, 0, 0);
    rect(0, 0, w, h, '#dce2e7');
    const b = g.fight, p = mine(), kp = info.kp;
    const dt = Math.min(80, t - (arenaPaint.prev || t - 40)); arenaPaint.prev = t;
    const [pvx, pvy] = inputVec();
    const freshInput = g.phase === 'play' && t - lastFrameAt < 250;
    /* 预判只在状态流正常、移动指令也发得出去时生效；断流就回到跟着服务端位置走。
     * 刚起步时请求还在途，也算发得出去，否则起步要等一个往返才开始预判。 */
    const predLive = freshInput && online && !folded && (!pvx && !pvy || moveInFlight > 0 || t - lastMoveOk < 700);
    DUEL_PRED.note(t, pvx, pvy);
    const pred = (pr, sx, sy) => DUEL_PRED.step(pr, sx, sy, predLive, g, t, dt, pvx, pvy, b.ack, b.coast, 30, b.dashAck, b.dashCoast);
    function lerp(id, x, y) {
      const a = dots[id] ??= [x, y], k = 1 - Math.exp(-dt / 48);
      a[0] += (x - a[0]) * k; a[1] += (y - a[1]) * k;
      a[0] = Math.max(24, Math.min(736, a[0]));
      a[1] = Math.max(24, Math.min(536, a[1]));
      return a;
    }
    /* 黑球：主持人手动控制时走预判；托管 / 蓄力 / 玩家视角照旧平滑 */
    const [x, y] = kp && !b.auto && !b.wind ? pred(prBall, b.x, b.y) : lerp(0, b.x, b.y);
    /* 别人的角色永远平滑；自己活着且没倒下时走预判 */
    const points = g.ps.map(v => [v, ...(v === p && v[7] && !v[9] && !kp ? pred(prMe, v[1], v[2]) : lerp(v[0], v[1], v[2]))]);
    const target = points.find(([v]) => v === p && !p[9]);
    const fx = target ? target[1] : x, fy = target ? target[2] : y;
    const top = h < 300 ? 30 : 42, ah = h - top;
    const fit = Math.min(w / 820, ah / 626);
    const s = Math.max(fit, Math.min(.81, w / 468, ah / 392));
    const center = (v, n, z) => z >= n ? n / 2 : Math.max(z / 2 - 22, Math.min(n - z / 2 + 22, v));
    const cx = center(fx, 760, w / s), cy = center(fy, 560, ah / s);
    q.save(); q.translate(w / 2, top + ah / 2); q.scale(s, s); q.translate(-cx, -cy);
    q.drawImage(arenaFloor, -70, -70, 900, 700);
    const label = (str, u, v, color, size = 15) => {
      q.font = 'bold ' + size + 'px system-ui'; q.textAlign = 'center'; q.lineWidth = 4; q.lineJoin = 'round';
      q.strokeStyle = '#ffffffee'; q.strokeText(str, u, v); q.fillStyle = color; q.fillText(str, u, v);
    };
    const shadow = (u, v, r) => {
      q.save(); q.translate(u + 4, v + 6); q.scale(1.15, .68);
      const R = r * 1.48; q.drawImage(shadowSprite, -R, -R, R * 2, R * 2); q.restore();
    };
    if (target) {
      q.setLineDash(b.near ? [] : [5, 4]); circle(fx, fy, b.reach, b.near ? '#0089c5' : '#627f98b0', 2.4); q.setLineDash([]);
    }
    if (kp || b.wind) {
      circle(x, y, b.radius, b.wind ? '#fc483b30' : '#de574113');
      circle(x, y, b.radius, b.wind ? '#e34134' : '#d88b7c', 2);
      if (b.wind) circle(x, y, b.radius * (1 - b.wind / .75), '#ed493c99', 5);
    }
    for (const [id, u, v, r, dmg, start, a, z] of b.fx) {
      const age = ageOf(start);
      if (!id) { circle(u, v, Math.min(1, age * 4 + .1) * b.radius, 'rgba(219,64,38,' + Math.max(0, 1 - age * 2) + ')', 6); continue; }
      if (id > 0 && age < .34) {
        q.beginPath(); q.moveTo(u, v); q.lineTo(a, z); q.strokeStyle = dmg ? '#19acdc' : '#acb9c4'; q.lineWidth = 5 * (1 - age / .35); q.stroke();
      }
    }
    shadow(x, y + 20, 52);
    const bob = Math.sin(t * .003) * 3;
    q.drawImage(ballSprite, x - 64, y - 64); circle(x - 15, y - 27 + bob, 5, '#ffffff35');
    if (b.wind) circle(x, y, 49, '#e74437', 3);
    for (const [v, u, z] of points.sort(([a], [q2]) => Number(a === p) - Number(q2 === p))) {
      if (!v[7]) continue;
      q.save(); if (v[9]) q.globalAlpha = .36;
      const self = v === p, tint = self ? '#0086bf' : '#61748a';
      const img = portrait(info.names.find(a => a[0] === v[0])?.[2]);
      shadow(u, z, 25);
      circle(u, z + 3, 23, '#94a6b4'); circle(u, z, 23, '#fff'); circle(u, z, 22, tint, self ? 4 : 2);
      q.save(); circle(u, z, 19, self ? '#d4f3ff' : '#e5ebf1'); q.clip();
      if (img) {
        const l = Math.min(img.naturalWidth, img.naturalHeight);
        q.drawImage(img, (img.naturalWidth - l) / 2, (img.naturalHeight - l) / 2, l, l, u - 19, z - 19, 38, 38);
      } else label(Array.from(names[v[0]] || '?')[0], u, z + 7, tint, 21);
      q.restore();
      const tag = self ? '你' : Array.from(names[v[0]] || '').slice(0, 6).join('');
      const above = z > 505 || z > cy + ah / (2 * s) - 56 || z > 58 && !(y < z && z - y < 115 && Math.abs(x - u) < 78) && z > cy - ah / (2 * s) + 58, yy = above ? z - 37 : z + 44;
      label(tag, u, yy, tint, 14);
      rect(u - 20, yy + 5, 40, 5, '#becbd4'); rect(u - 20, yy + 5, 40 * v[3] / (v[11] || 8), 5, v[3] <= 2 ? '#ec6457' : '#15a88b');
      q.restore();
    }
    /* 出手即时反馈：结果要等服务器掷骰，先在自己位置闪一圈 */
    for (let i = localFx.length - 1; i >= 0; i--) {
      const [u, v, t0] = localFx[i], age = (t - t0) / 1000;
      if (age > .3) { localFx.splice(i, 1); continue; }
      circle(u, v, 24 + age * 90, 'rgba(0,134,191,' + (.7 * (1 - age / .3)).toFixed(3) + ')', 3);
    }
    q.restore();
    const lanes = [];
    function floatRoll(str, wx, wy, age, color, major) {
      if (age >= 1.35) return;
      const size = major ? (w < 450 ? 15 : 17) : 13;
      q.save(); q.font = 'bold ' + size + 'px system-ui'; q.textAlign = 'center'; q.textBaseline = 'middle';
      const wide = q.measureText(str).width + 14;
      const left = w / 2 + (wx - cx) * s, base = top + ah / 2 + (wy - cy) * s;
      if (!major && (left < 0 || left > w || base < top || base > h)) { q.restore(); return; }
      const xx = Math.max(wide / 2 + 3, Math.min(w - wide / 2 - 3, left));
      const rise = 12 * (1 - Math.exp(-age * 9)) + age * 22;
      let yy = Math.min(h - 19, Math.max(top + 16, base - (major ? 51 : 36) - rise));
      const step = size + 14;
      for (let i = 0; i < 15; i++) {
        const trial = yy + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * step;
        if (trial < top + 15 || trial > h - 17 || lanes.some(z => Math.abs(z.x - xx) < (z.w + wide) / 2 + 3 && Math.abs(z.y - trial) < step - 2)) continue;
        yy = trial; break;
      }
      lanes.push({ x: xx, y: yy, w: wide });
      q.globalAlpha = Math.min(1, (1.35 - age) * 3.5) * (major ? 1 : .85);
      q.lineWidth = 4; q.lineJoin = 'round'; q.strokeStyle = '#fff'; q.strokeText(str, xx, yy);
      q.fillStyle = color; q.fillText(str, xx, yy); q.restore();
    }
    const effects = b.fx;
    for (const e of effects.filter(e => e[0] === info.id && e[0] > 0).reverse()) {
      const [id, u, v, r, dmg, start, a, z, rerolled] = e;
      floatRoll('1D6=' + r + '  ' + (rerolled ? '重骰 ' : '') + (dmg ? '−' + dmg : '未命中'), a, z, ageOf(start), dmg ? '#006ea9' : '#52617a', true);
    }
    for (const [id, u, v, r, dmg, start] of effects) {
      if (id !== 0) continue;
      const hits = effects.filter(e => e[0] < 0 && e[5] === start);
      const hit = hits.some(e => e[0] === -info.id);
      const outcome = kp || p?.[9] && !hit ? (!hits.length ? '落空' : !dmg ? '未命中' : '命中 ' + hits.length + ' 人') : !hit ? '躲开' : dmg ? '−' + dmg : '未命中';
      floatRoll('BOSS 1D6=' + r + '  ' + outcome, u, v, ageOf(start), '#b73526', true);
    }
    for (const [id, u, v, r, dmg, start] of effects) {
      if (id === 0 || id === info.id) continue;
      const result = dmg ? '−' + dmg : '未中';
      if (id > 0) floatRoll((kp ? '1D6=' + r + '  ' : '') + result, u, v, ageOf(start), dmg ? '#187ea8' : '#667380', false);
      else if (dmg) floatRoll(result, u, v, ageOf(start), '#ca3426', false);
    }
    const bx = w / 2 + (x - cx) * s, by = top + ah / 2 + (y - cy) * s;
    if (bx < 0 || by < top || bx > w || by > h) {
      const u = Math.max(18, Math.min(w - 18, bx)), v = Math.max(top + 18, Math.min(h - 18, by));
      circle(u, v, 12, '#1b242d'); q.save(); q.translate(u, v); q.rotate(Math.atan2(by - v, bx - u));
      q.fillStyle = '#fff'; q.beginPath(); q.moveTo(7, 0); q.lineTo(-4, -6); q.lineTo(-4, 6); q.fill(); q.restore();
    }
  }

  function battleUI(p, run) {
    const b = g.fight, kp = info.kp, activeFight = run;
    app.classList.toggle('arena', activeFight);
    H('enemyset', !kp || run || g.phase === 'pause');
    H('duel', !activeFight); H('attack', !activeFight); H('readout', !activeFight);
    H('dash', !activeFight || !!kp);
    T('note', '');
    if (!b) T('clock', '不限时');
    T('light', b ? (run ? '存活 ' + g.ps.filter(v => v[7] && !v[9]).length + ' / ' + info.count : '对手 ' + b.hp + '/' + b.max) : '全员同步');
    if (b) {
      T('bhp', b.hp + ' / ' + b.max);
      const bw = (100 * b.hp / b.max) + '%';
      if ($('blood').style.width !== bw) $('blood').style.width = bw;
      T('boss', g.enemy);
    }
    if (!run) return;
    H('pad', false);
    $('pad').classList.toggle('idle', kp ? b.auto : !!p?.[9]);
    T('heart', kp ? (b.auto ? 'KP · 托管' : 'KP · 黑球') : p?.[9] ? '已倒下' : '生命 ' + p?.[3] + ' / ' + (b.maxHp || 8));
    T('boss', g.enemy); T('bhp', b.hp + ' / ' + b.max);
    const bw = (100 * b.hp / b.max) + '%';
    if ($('blood').style.width !== bw) $('blood').style.width = bw;
    T('auto', b.auto ? '接管' : '托管');
    T('dice', b.roll ? ('1D6=' + b.roll + ' · ' + b.last) : '1D6 ≥ ' + b.dc);
    /* 刚出手、服务器的冷却还没推回来之前，按钮先按住不放开 */
    const holding = !b.cd && performance.now() - attackAt < 350, dashHolding = !b.dashCd && performance.now() - dashAt < 350;
    D('attack', !!b.cd || holding || (kp ? b.auto : !!p?.[9] || !b.near));
    const rd = (100 - 100 * b.cd / (10 * b.duration)) + '%';
    if ($('attack').style.getPropertyValue('--ready') !== rd) $('attack').style.setProperty('--ready', rd);
    T('attack', kp ? (b.auto ? '自动' : b.cd ? (b.cd / 10).toFixed(1) + 's' : '冲击') : p?.[9] ? '倒下' : b.cd ? (b.cd / 10).toFixed(1) + 's' : holding ? '出手…' : '攻击');
    /* 冲刺：冷却环走完后才能再点 */
    D('dash', !!b.dashCd || dashHolding || !p || !!p[9]);
    const rr = (100 - 100 * b.dashCd / (10 * (b.dashDuration || 10))) + '%';
    if ($('dash').style.getPropertyValue('--ready') !== rr) $('dash').style.setProperty('--ready', rr);
    T('dash', p?.[9] ? '倒下' : b.dashCd ? (b.dashCd / 10).toFixed(1) + 's' : '冲刺');
  }

  function ui() {
    if (!g || !info.info) return;
    if (finishAt > performance.now()) {
      D('attack', true); D('dash', true); T('bhp', g.fight.hp + ' / ' + g.fight.max);
      const bw = 100 * g.fight.hp / g.fight.max + '%';
      if ($('blood').style.width !== bw) $('blood').style.width = bw;
      return;
    }
    const p = mine(), run = g.phase === 'play', paused = g.phase === 'pause', done = ['won', 'lost'].includes(g.phase);
    $('bar').classList.toggle('sticks', !!run);
    T('net', (info.kp ? 'KP · ' : '联机 · ') + info.count + '/' + (info.limit || 10));
    T('online-label', '当前在线 ' + info.count + ' / 上限 ' + (info.limit || 10));
    T('heart', p ? (p[9] ? '不可观测' : '生命 ' + p[3] + ' / ' + (p[11] || 8)) : 'KP 全景');
    T('clock', !g.timed ? ('↑' + String(Math.floor((g.elapsed || 0) / 60)).padStart(2, '0') + ':' + String((g.elapsed || 0) % 60).padStart(2, '0'))
      : (String(Math.floor(g.left / 60)).padStart(2, '0') + ':' + String(g.left % 60).padStart(2, '0')));
    H('shade', run);
    H('kp', !(info.kp && (run || paused)));
    T('pause', paused ? '继续' : '暂停'); H('stop', false);
    H('auto', !info.kp || !run);
    H('pad', !(run && ((p && !p[9]) || info.kp)));
    app.classList.toggle('director', !!(info.kp && run));
    if (run) {
      battleUI(p, run);
      return;
    }
    battleUI(p, run);
    /* 极简开场面版：只留当前在线 + 开始游戏 / 调整入口；结算画面显示「战斗胜利」 */
    for (const id of ['setup-summary', 'reward']) H(id, true);
    H('title', !done);
    T('title', done ? (g.aborted ? '本场已结束' : g.phase === 'won' ? '战斗胜利' : (g.timed && !g.left) ? '时间到' : '全队倒下') : '快速战斗');
    const settling = done && g.settlement !== 'done';
    H('start', !info.kp); D('start', !info.count || settling);
    T('start', settling ? (g.settlement === 'retrying' ? '结算重试中…' : '结算中…') : paused ? '继续本场' : done ? '再来一局' : info.count ? '开始游戏' : '等待玩家进入');
    T('seats', done && g.result ? g.result.rows.map(r => r.name + ' · 输出 ' + r.damage
      + ' · 承伤 ' + r.damageTaken + ' · HP ' + r.hp + '/' + r.maxHp).join('\n')
      : g.ps.filter(v => v[7]).map(v => names[v[0]] || '玩家').join('　'));
  }

  function paint(t) {
    frame = t; requestAnimationFrame(paint);
    if (!active() || !g || !online || folded || document.hidden) return;
    if (g.phase !== 'play' && t >= finishAt && t - (paint.idle || 0) < 160) return;
    paint.idle = t;
    const w = c.clientWidth, h = c.clientHeight, d = Math.min(w < 600 ? 1.5 : 2, devicePixelRatio || 1);
    if (!w || !h) return;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    if (g.fight && (g.phase === 'play' || t < finishAt)) arenaPaint(t, w, h, d);
    else mainContext.clearRect(0, 0, c.width, c.height);
  }
  requestAnimationFrame(paint);

  /* ---------- 输入：同文档直接绑定，无需跨 iframe 转发 ---------- */
  const formFocused = () => {
    const a = document.activeElement;
    return a && (a.matches?.('input,textarea,select,[contenteditable]') || a.isContentEditable);
  };
  const blurInput = () => { if (formFocused()) document.activeElement.blur(); };
  /* 点战场/摇杆/HUD 任意非输入区域都让输入框失焦，避免电脑端 WASD 被残留焦点吞掉 */
  app.addEventListener('pointerdown', e => {
    if (!e.target.closest?.('input,textarea,select,[contenteditable]')) blurInput();
  });
  const attack = () => {
    if ($('attack').disabled) return;
    blurInput(); send('attack');
    attackAt = performance.now();
    if (prMe.ok) localFx.push([prMe.x, prMe.y, attackAt]);
  };
  $('attack').onpointerdown = e => { e.preventDefault(); attack(); };
  /* 冲刺：沿当前移动方向冲一段；站着不动就朝远离黑球的方向（躲红圈用） */
  const dash = () => {
    if ($('dash').disabled) return;
    blurInput();
    const b = g.fight, [vx, vy] = inputVec();
    let ux = vx, uy = vy;
    if (!ux && !uy) {
      const s = mine();
      ux = (prMe.ok ? prMe.x : s?.[1] ?? 380) - b.x; uy = (prMe.ok ? prMe.y : s?.[2] ?? 480) - b.y;
    }
    if (!ux && !uy) uy = -1;
    const len = Math.hypot(ux, uy);
    ux /= len; uy /= len;
    dashAt = performance.now();
    const seq = ++dashSeq;
    DUEL_PRED.dash(prMe, dashAt, ux, uy, seq);
    /* 没冲成（冷却中 / 请求没发到）就撤掉本地预判的这段冲刺，否则会比服务端多冲出去一截 */
    request('dash', { dx: ux, dy: uy, dash: seq }).then(r => r && r.ok ? r.json() : null)
      .then(d => { if (!d || !d.ok) DUEL_PRED.cancelDash(prMe); }, () => DUEL_PRED.cancelDash(prMe));
  };
  $('dash').onpointerdown = e => { e.preventDefault(); dash(); };
  $('auto').onclick = () => send('auto');
  $('start').onclick = () => send(g?.phase === 'pause' ? 'resume' : 'start', {
    enemy: $('enemy').value, hp: Number($('bossHP').value), bossCD: Number($('bossCD').value),
    playerCD: Number($('playerCD').value), damage: Number($('damage').value), dc: Number($('dc').value),
    auto: $('bossAuto').checked, time: Number($('fightTime').value), maxPlayers: Number($('maxPlayers').value),
  });
  $('pause').onclick = () => send(g.phase === 'pause' ? 'resume' : 'pause');
  $('stop').onclick = () => { if (confirm('确定提前结束本局游戏吗？')) send('end'); };
  $('rules').onclick = () => { stopInput(); $('manual').showModal(); };
  $('ok').onclick = () => $('manual').close();
  $('setup-edit').onclick = () => {
    setupEditing = !setupEditing;
    $('setup-fields').hidden = !setupEditing;
    $('setup-edit').textContent = setupEditing ? '收起设置' : '调整设置';
  };
  function stick(e) {
    const r = $('pad').getBoundingClientRect(), x = e.clientX - r.x - r.width / 2, y = e.clientY - r.y - r.height / 2;
    const z = Math.max(Math.hypot(x, y), r.width * .29);
    joy = [x / z, y / z];
    $('knob').style.transform = 'translate(' + joy[0] * r.width * .3 + 'px,' + joy[1] * r.width * .3 + 'px)';
    showDirs(...inputVec());
    sendInput();
  }
  $('pad').onpointerdown = e => { blurInput(); $('pad').setPointerCapture(e.pointerId); stick(e); };
  $('pad').onpointermove = e => { if ($('pad').hasPointerCapture(e.pointerId)) stick(e); };
  $('pad').onlostpointercapture = stopInput;
  /* 电脑端鼠标直接操控：在战场按住鼠标朝目标方向拖动即可移动 */
  function mouseStick(e) {
    const r = c.getBoundingClientRect(), x = e.clientX - r.x - r.width / 2, y = e.clientY - r.y - r.height / 2;
    const len = Math.hypot(x, y);
    mouseJoy = len < 16 ? [0, 0] : [x / len * Math.min(1, len / 90), y / len * Math.min(1, len / 90)];
    showDirs(...inputVec());
    sendInput();
  }
  c.onpointerdown = e => {
    if (e.pointerType !== 'mouse' || g?.phase !== 'play') return;
    blurInput(); c.setPointerCapture(e.pointerId); mouseStick(e);
  };
  c.onpointermove = e => { if (c.hasPointerCapture(e.pointerId)) mouseStick(e); };
  c.onlostpointercapture = () => { mouseJoy = [0, 0]; showDirs(...inputVec()); sendInput(); };
  window.addEventListener('keydown', e => {
    if (!active() || folded || formFocused() || $('manual').open || g?.phase !== 'play') return;
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) attack(); return; }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') { e.preventDefault(); if (!e.repeat) dash(); return; }
    if (['KeyA', 'KeyW', 'KeyD', 'KeyS', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft'].includes(e.code)) {
      e.preventDefault(); key.add(e.code); showDirs(...inputVec()); sendInput();
    }
  });
  window.addEventListener('keyup', e => { key.delete(e.code); showDirs(...inputVec()); sendInput(); });
  window.addEventListener('blur', stopInput);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopInput(); });
  function sendInput() {
    const now = Date.now();
    if (!active() || folded || !online || g?.phase !== 'play' || (!info.kp && !info.id)) return;
    const [dx, dy] = inputVec();
    const sig = (Math.round(dx * 100) / 100) + ',' + (Math.round(dy * 100) / 100);
    const changed = sig !== last;
    if ((changed && ((!dx && !dy) || last === '0,0' || now - lastSent >= 30))
        || ((dx || dy) && now - lastSent >= 120)) {
      send('move', { dx, dy }); lastSent = now; last = sig;
    }
  }
  setInterval(sendInput, 30);

  /* ---------- 连接与对外接口 ---------- */
  function close() {
    stopInput();
    if (es) { es.close(); es = null; }
    online = false; g = null;
    app.hidden = true;
    dots = {}; finishAt = 0; arenaPaint.prev = 0;
    resetPred(); DUEL_PRED.clear(); moveSeq = 0; dashSeq = 0; dashAt = -1e9;
    pendingMove = null; lastSentVec = [0, 0]; moveFails = 0; clearTimeout(retryTimer); retryTimer = 0;
  }
  function open(opts) {
    const chId = String(opts.channel || ''), cardId = String(opts.cardId || ''), meta = opts.meta || {};
    /* me = 跑团桌页面当前的账号（切号后会变），每次请求都带上 */
    const meId = String(opts.me || '');
    if (!chId) return;
    if (es && ch === chId && card === cardId && me === meId) { app.hidden = false; return; }
    close();
    ch = chId; card = cardId; me = meId; app.hidden = false;
    const pairs = [['enemy', 'enemy'], ['hp', 'bossHP'], ['dc', 'dc'], ['damage', 'damage'],
      ['bossCD', 'bossCD'], ['playerCD', 'playerCD'], ['time', 'fightTime'], ['maxPlayers', 'maxPlayers']];
    for (const [k, id] of pairs) if (meta[k] !== undefined && meta[k] !== null && meta[k] !== '' && $(id)) $(id).value = meta[k];
    if ($('bossAuto')) $('bossAuto').checked = meta.auto === true || meta.auto === 'true' || meta.auto === '1';
    const hasSetup = pairs.some(([k]) => meta[k] !== undefined && meta[k] !== null && meta[k] !== '') || !!meta.auto;
    setupEditing = false;
    $('setup-fields').hidden = true;
    $('setup-edit').textContent = '调整设置';
    H('setup-summary', !hasSetup);
    if (hasSetup) {
      T('setup-summary', '已按主持人面板设置：对手 ' + (meta.enemy || '未知怪谈')
        + ' · BOSS 生命 ' + (meta.hp || '人数×6') + ' · 命中 ≥' + (meta.dc || 4)
        + ' · 伤害 ' + (meta.damage || 1) + ' · 人数上限 ' + (meta.maxPlayers || 10) + ' 人'
        + ' · ' + (Number(meta.time) > 0 ? meta.time + ' 秒' : '不限时') + '。');
    }
    T('net', '连接中…'); T('online-label', '当前在线'); T('seats', '');
    es = new EventSource('/api/duel/stream?ch=' + encodeURIComponent(ch) + '&card=' + encodeURIComponent(card)
      + (me ? '&me=' + encodeURIComponent(me) : ''));
    es.addEventListener('info', e => {
      info = JSON.parse(e.data); names = Object.fromEntries(info.names || []); online = true;
      ui();
    });
    es.addEventListener('view', e => {
      const a = JSON.parse(e.data);
      if (!finishAt || a.phase !== g?.phase) lastFrameAt = performance.now();
      const finalHit = g?.phase === 'play' && a.fight && !a.aborted && ['won', 'lost'].includes(a.phase)
        && a.fight.fx.some(x => x[5] === a.left);
      if (finalHit) { finishAt = lastFrameAt + 1050; setTimeout(() => { if (online && finishAt && performance.now() >= finishAt) { finishAt = 0; ui(); } }, 1070); }
      else if (a.phase !== g?.phase) finishAt = 0;
      if (g?.phase !== a.phase) { stopInput(); dots = {}; resetPred(); DUEL_PRED.clear(); }
      g = a; ui();
    });
    es.addEventListener('full', e => {
      const d = JSON.parse(e.data || '{}');
      close(); T('net', '人数已满');
      if (window.toast) window.toast(d.message || '本场参与人数已满');
      else alert(d.message || '本场参与人数已满');
    });
    es.onerror = () => { online = false; T('net', '连接中…'); };
  }
  /* snapshot：只读的当前状态，排查手感问题时可以在控制台看 */
  window.DuelPanel = { open, close, active, fold: v => { folded = !!v; if (v) stopInput(); },
    snapshot: () => ({ phase: g?.phase || '', online, account: me, kp: !!info.kp, seq: moveSeq, ack: g?.fight?.ack || 0, coast: g?.fight?.coast || 0,
      dash: prMe.dash ? [prMe.dash.at, prMe.dash.dx, prMe.dash.dy] : null, dashCd: g?.fight?.dashCd || 0, cd: g?.fight?.cd || 0,
      me: prMe.ok ? [prMe.x, prMe.y] : null, server: mine()?.slice(1, 3) || null }) };
})();
