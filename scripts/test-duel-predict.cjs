/* 即时战斗 · 移动预判模拟测试
 * 服务端用真实引擎（paotuan/duel.engine.js），客户端用真实预判代码（paotuan/duel.client.js 开头的纯计算部分），
 * 中间是可调延迟 / 抖动 / 丢包的网络。全程不启服务、不连数据库。
 * 运行：node scripts/test-duel-predict.cjs
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const E = require(path.join(__dirname, '..', 'paotuan', 'duel.engine.js'));
const PRED = require(path.join(__dirname, '..', 'paotuan', 'duel.client.js'));

const CARD = { id: 'card-1', ownerClientId: 'u1', name: '测试', maxHp: 8, hp: 8 };
const FRAME = 16;   // 客户端帧间隔（毫秒）
const TICK = 33;    // 服务端节拍（毫秒）
const BASE = 1700000000000;
const f = n => n.toFixed(1);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/* 输入脚本：右 1 秒 → 下 1 秒（撞到底边）→ 左 0.6 秒 → 斜向 0.4 秒 → 松手 */
const turns = t => (t < 1000 ? [1, 0] : t < 2000 ? [0, 1] : t < 2600 ? [-1, 0] : t < 3000 ? [.6, .8] : [0, 0]);
/* 输入脚本：方向一直在慢慢转（模拟鼠标拖动）→ 松手 */
const analog = t => (t < 3000 ? [Math.cos(t / 300), Math.sin(t / 300)] : [0, 0]);
/* 开局先静止 300ms：等第一帧服务端位置到了、客户端站稳，再按脚本移动（否则基线不公平） */
const START = 300;

/** 引擎内部看的是真实时钟：这里换成可以手动拨的模拟时钟（毫秒，从 BASE 起） */
function withClock(fn) {
  const realNow = Date.now;
  let now = BASE;
  Date.now = () => now;
  try { return fn({ set: ms => { now = BASE + ms; }, advance: () => { now += TICK; } }); }
  finally { Date.now = realNow; }
}

/**
 * 跑一局模拟。oneWay = 单程延迟，jitter = 抖动幅度，drop(t, a) = 这一刻发出的这条移动指令是否丢失。
 * predict = false 时用改造前的旧方案（本地走一步再向服务端位置平滑），只作对照。
 * dashes = [[时刻, dx, dy], …]：开局 300ms 之后第「时刻」毫秒按下的冲刺（与页面里一样本地先冲、另发一个请求）；
 * cancel = false 模拟请求没发到却不撤掉本地冲刺。
 */
function simulate({ oneWay = 40, drop = () => false, jitter = 0, pattern = turns, ms = 4500, kp = false, predict = true, retry = true, dashes = [], cancel = true } = {}) {
  const input = t => (t < START ? [0, 0] : pattern(t - START));
  const g = E.fresh();
  const p = { user: 'u1', id: 1, card: CARD.id, online: true };
  E.resetPlayer(p);
  g.players.push(p);
  withClock(() => E.start(g, {}, [CARD]));
  PRED.clear();
  const pr = PRED.create(kp ? 151 : 145, kp ? 46 : 24);
  const speed = pr.speed, radius = pr.radius, idealPr = PRED.create(speed, radius);
  const up = [], down = [], returns = [], dashReturns = [];      // 网络队列：上行 / 下行 / 在途请求的返回 / 冲刺请求的返回
  const net = t => oneWay + (jitter ? (Math.sin(t * .013) + 1) * jitter : 0);
  /* sync = 与「零延迟理想位置」的最大偏差；fix = 单帧里除了本地移动之外被校正的量 */
  const stats = { sync: 0, fix: 0, rest: 0 };
  let seq = 0, inFlight = 0, pending = null, lastSig = '0,0', lastSent = -1e9, lastVec = [0, 0];
  let snap = null, ideal = null, legacy = null, restAt = null, moved = false, dashIdx = 0, dashSeq = 0, start = null;

  const isTurn = (dx, dy) => Math.hypot(dx - lastVec[0], dy - lastVec[1]) > .01;   // 与页面里的 isTurn 相同
  const flush = t => {
    /* 方向一变就不等在途请求（最多 3 个并发）；保活等在途请求回来再发 */
    if (!pending || inFlight >= (pending.urgent ? 3 : 1)) return;
    const a = pending; pending = null;
    a.seq = ++seq; PRED.sentAt(a.seq, t); PRED.note(t, a.dx, a.dy);
    lastVec = [a.dx, a.dy];
    const ok = !drop(t, a);
    if (ok) up.push([t + net(t), a]);
    returns.push([t + 2 * net(t), a, ok]); inFlight++;
  };

  withClock(({ set }) => {
    for (let t = 0; t <= ms; t++) {
      set(t);
      if (t % TICK === 0) { E.tick(g, TICK / 1000); down.push([t + net(t), E.view(g, kp ? null : p, kp)]); }
      for (let i = up.length - 1; i >= 0; i--) if (up[i][0] <= t) {
        const a = up.splice(i, 1)[0][1];
        const cast = !!E.duelAction(g, kp ? null : p, a.dash ? { move: 'dash', dx: a.dx, dy: a.dy, dash: a.seq } : a, kp);
        /* 冲刺请求的返回：没发到或服务端没让冲（{"ok":0}），页面会撤掉本地预判的冲刺 */
        if (a.dash) dashReturns.push([t + net(t), !!cast || !cancel]);
      }
      for (let i = dashReturns.length - 1; i >= 0; i--) if (dashReturns[i][0] <= t) {
        if (!dashReturns.splice(i, 1)[0][1]) PRED.cancelDash(pr);
      }
      for (let i = down.length - 1; i >= 0; i--) if (down[i][0] <= t) snap = down.splice(i, 1)[0][1];
      /* 请求返回：失败（没发到）且之后没有更新的指令就原样重发，与页面里的做法一致 */
      for (let i = returns.length - 1; i >= 0; i--) if (returns[i][0] <= t) {
        const [, a, ok] = returns.splice(i, 1)[0];
        inFlight--;
        if (retry && !ok && a.seq === seq && !pending) pending = a;
        flush(t);
      }
      if (t % FRAME) continue;

      const [dx, dy] = input(t), sig = dx + ',' + dy, moving = !!(dx || dy);
      PRED.note(t, dx, dy);
      /* 按下冲刺：本地立刻冲，请求过单程延迟到服务端 */
      for (; dashIdx < dashes.length && t >= START + dashes[dashIdx][0]; dashIdx++) {
        const [, ax, ay] = dashes[dashIdx], a = { dash: true, seq: ++dashSeq, dx: ax, dy: ay };
        PRED.dash(pr, t, ax, ay, a.seq); PRED.dash(idealPr, t, ax, ay, a.seq);
        if (drop(t, a)) dashReturns.push([t + 2 * net(t), !cancel]);        // 没发到：等一个往返算失败
        else up.push([t + net(t), a]);
      }
      /* 与页面里的 sendInput 相同的发送节奏：方向变了立刻发，按住时每 120ms 发一次保活 */
      if ((sig !== lastSig && (!moving || lastSig === '0,0' || t - lastSent >= 30)) || (moving && t - lastSent >= 120)) {
        pending = { dx, dy, urgent: isTurn(dx, dy) }; lastSent = t; lastSig = sig;
      }
      flush(t);
      if (!snap) continue;
      const sx = kp ? snap.fight.x : snap.ps[0][1], sy = kp ? snap.fight.y : snap.ps[0][2];
      ideal ??= [sx, sy]; start ??= [sx, sy];
      if (moving) moved = true; else if (moved) restAt ??= t;
      let pos;
      if (predict) {
        const before = pr.ok ? [pr.x, pr.y] : null;
        pos = PRED.step(pr, sx, sy, true, snap, t, FRAME, dx, dy, snap.fight.ack, snap.fight.coast, 30, snap.fight.dashAck, snap.fight.dashCoast);
        if (before && t >= START + 150) {
          const went = PRED.advance(pr, before[0], before[1], t - FRAME, t, dx, dy);
          stats.fix = Math.max(stats.fix, dist(pos, went));
        }
      } else {
        /* 旧方案 */
        legacy ??= [sx, sy];
        const k = 1 - Math.exp(-FRAME / 48), step = speed * FRAME / 1000 / Math.max(1, Math.hypot(dx, dy));
        legacy[0] = Math.max(radius, Math.min(760 - radius, legacy[0] + dx * step + (sx - legacy[0]) * k));
        legacy[1] = Math.max(radius, Math.min(560 - radius, legacy[1] + dy * step + (sy - legacy[1]) * k));
        pos = legacy;
      }
      ideal = PRED.advance(idealPr, ideal[0], ideal[1], t - FRAME, t, dx, dy);
      if (t >= START + 150) stats.sync = Math.max(stats.sync, dist(pos, ideal));
      if (restAt != null && t - restAt > 700) stats.rest = Math.max(stats.rest, dist(pos, ideal));
    }
  });
  return { client: [pr.x, pr.y], server: kp ? [g.fight.x, g.fight.y] : [p.x, p.y], start, stats };
}

let failed = 0;
function check(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (err) { failed++; console.log('FAIL ' + name + '\n     ' + err.message); }
}
const report = (r, old) => console.log(`     与理想位置最大偏差 ${f(r.stats.sync)}px（旧方案 ${f(old.stats.sync)}px）· 单帧最大校正 ${f(r.stats.fix)}px · 松手静止后偏差 ${f(r.stats.rest)}px`);

check('单程 40ms、多次转向并撞墙：本地位置紧跟零延迟理想位置', () => {
  const r = simulate(), old = simulate({ predict: false });
  report(r, old);
  assert.ok(r.stats.sync < old.stats.sync / 5, '预判偏差应不到旧方案的五分之一');
  assert.ok(r.stats.sync < 3, '偏差 ' + f(r.stats.sync) + 'px 超过 3px');
  assert.ok(r.stats.fix < 1, '单帧校正 ' + f(r.stats.fix) + 'px 超过 1px');
  assert.ok(r.stats.rest < 1 && dist(r.client, r.server) < 1, '松手后应停在理想位置');
});

check('单程 40ms、方向连续变化（鼠标拖动）：稳定不漂', () => {
  const r = simulate({ pattern: analog }), old = simulate({ pattern: analog, predict: false });
  report(r, old);
  assert.ok(r.stats.sync < old.stats.sync / 5, '预判偏差应不到旧方案的五分之一');
  assert.ok(r.stats.sync < 3, '偏差 ' + f(r.stats.sync) + 'px 超过 3px');
  assert.ok(r.stats.rest < 2.5, '松手后应停在理想位置');
});

check('单程 150ms（往返 300ms）：过程中偏差有界、校正平缓，松手后回到服务端位置', () => {
  const r = simulate({ oneWay: 150 }), old = simulate({ oneWay: 150, predict: false });
  report(r, old);
  assert.ok(r.stats.sync < old.stats.sync / 2, '预判偏差应不到旧方案的一半');
  assert.ok(r.stats.sync < 30, '偏差 ' + f(r.stats.sync) + 'px 超过 30px');
  assert.ok(r.stats.fix < 5, '单帧校正 ' + f(r.stats.fix) + 'px 超过 5px');
  assert.ok(dist(r.client, r.server) < 1, '松手后客户端与服务端相差 ' + f(dist(r.client, r.server)) + 'px');
});

check('单程 50ms 且抖动 ±60ms（指令会乱序到达）：偏差有界，松手后与服务端一致', () => {
  const r = simulate({ oneWay: 50, jitter: 60 }), old = simulate({ oneWay: 50, jitter: 60, predict: false });
  report(r, old);
  assert.ok(r.stats.sync < old.stats.sync / 2, '预判偏差应不到旧方案的一半');
  assert.ok(r.stats.sync < 25, '偏差 ' + f(r.stats.sync) + 'px 超过 25px');
  assert.ok(r.stats.fix < 5, '单帧校正 ' + f(r.stats.fix) + 'px 超过 5px');
  assert.ok(dist(r.client, r.server) < 2, '松手后客户端与服务端相差 ' + f(dist(r.client, r.server)) + 'px');
});

check('随机丢 30% 的移动指令（失败会重发）：校正平缓，松手后与服务端一致', () => {
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const r = simulate({ drop: () => rand() < .3 });
  report(r, r);
  assert.ok(r.stats.fix < 6, '单帧校正 ' + f(r.stats.fix) + 'px 超过 6px');
  assert.ok(dist(r.client, r.server) < 2, '松手后客户端与服务端相差 ' + f(dist(r.client, r.server)) + 'px');
});

check('松手那一下丢了会重发：服务端最多多走一个往返（不重发会走到超时，多走近半秒）', () => {
  const pattern = t => (t < 1000 ? [1, 0] : [0, 0]);
  const onlyFirstStop = () => { let n = 0; return t => t >= START + 1000 && n++ === 0; };   // 只丢第一次发出的「松手」
  const r = simulate({ pattern, drop: onlyFirstStop() }), noRetry = simulate({ pattern, drop: onlyFirstStop(), retry: false });
  console.log(`     松手后多走 ${f(r.stats.rest)}px（不重发 ${f(noRetry.stats.rest)}px；145 速度下 1ms ≈ 0.145px）`);
  assert.ok(noRetry.stats.rest > r.stats.rest * 2, '重发应明显减少多走的距离');
  assert.ok(r.stats.rest < 25, '松手后多走 ' + f(r.stats.rest) + 'px');
  assert.ok(dist(r.client, r.server) < 2, '松手后客户端与服务端相差 ' + f(dist(r.client, r.server)) + 'px');
});

check('主持人控制黑球：对账用黑球自己的指令，松手后停在理想位置', () => {
  const r = simulate({ oneWay: 40, kp: true, pattern: t => (t < 1500 ? [1, 0] : [0, 0]) });
  report(r, r);
  assert.ok(r.stats.sync < 3, '黑球与理想位置偏差 ' + f(r.stats.sync) + 'px 超过 3px');
  assert.ok(dist(r.client, r.server) < 1, '松手后黑球位置相差 ' + f(dist(r.client, r.server)) + 'px');
});

check('服务端：回传序号与已执行时长、过期指令丢弃、蓄力期间黑球不动、旧客户端不带序号也能用', () => {
  withClock(({ set, advance }) => {
    const g = E.fresh(), p = { user: 'u1', id: 1, card: CARD.id, online: true };
    E.resetPlayer(p); g.players.push(p); E.start(g, {}, [CARD]);
    set(0);
    E.duelAction(g, null, { dx: 1, dy: 0, seq: 77 }, true);
    assert.equal(g.fight.inputSeq, 77, '黑球应记住指令序号');
    assert.equal(E.view(g, p, false).fight.ack, 0, '玩家视角回传自己角色的指令序号，不串到黑球');
    E.duelAction(g, p, { dx: 0, dy: 1, seq: 9 }, false);
    assert.equal(E.view(g, p, false).fight.ack, 9);
    E.duelAction(g, p, { dx: 1, dy: 0, seq: 5 }, false);            // 乱序到达的旧指令
    assert.equal(E.view(g, p, false).fight.ack, 9, '过期指令不应被采用');
    assert.equal(p.dx, 0, '过期指令不应改动方向');
    advance(); advance();
    assert.equal(E.view(g, null, true).fight.coast, 2 * TICK, '应回传指令已执行的时长');
    E.duelAction(g, null, { move: 'attack' }, true);
    assert.ok(g.fight.wind > 0, '应进入蓄力');
    const before = [g.fight.x, g.fight.y];
    for (let i = 0; i < 10; i++) { advance(); E.tick(g, TICK / 1000); }
    assert.deepEqual([g.fight.x, g.fight.y], before, '蓄力期间黑球不应移动');
    E.duelAction(g, null, { dx: 1, dy: 0 }, true);          // 旧客户端不带序号
    assert.equal(g.fight.inputSeq, 77, '不带序号的指令不应改动已执行序号');
  });
});

check('节拍中途换向：按到达时刻分成两段，前段旧方向、后段新方向', () => {
  withClock(({ set }) => {
    const g = E.fresh(), p = { user: 'u1', id: 1, card: CARD.id, online: true };
    E.resetPlayer(p); g.players.push(p); E.start(g, {}, [CARD]);
    const x0 = p.x, y0 = p.y;
    set(0); E.tick(g, TICK / 1000);
    set(1); E.duelAction(g, p, { dx: 1, dy: 0, seq: 1 }, false);
    set(TICK); E.tick(g, TICK / 1000);
    assert.ok(Math.abs(p.x - x0 - 145 * .032) < .01, '第一段应走 32ms 新方向，实际 ' + f(p.x - x0));
    const x1 = p.x;
    set(TICK + 10); E.duelAction(g, p, { dx: 0, dy: 1, seq: 2 }, false);     // 换向：节拍开始后 10ms 到达
    set(2 * TICK); E.tick(g, TICK / 1000);
    assert.ok(Math.abs(p.x - x1 - 145 * .010) < .01, '换向前应只走 10ms 旧方向，实际 ' + f(p.x - x1));
    assert.ok(Math.abs(p.y - y0 - 145 * .023) < .01, '换向后应走 23ms 新方向，实际 ' + f(p.y - y0));
    assert.equal(E.view(g, p, false).fight.coast, 23, '已执行时长从到达时刻算起');
  });
});

check('收不到序号时（刚开局 / 序号已清理）：按位置平滑跟随并略为提前，不出错', () => {
  const pr = PRED.create(145, 24);
  PRED.clear(); PRED.note(0, 1, 0);
  let snap = {}, pos = PRED.step(pr, 380, 460, true, snap, 0, FRAME, 1, 0, 0, 0, 30);
  for (let t = FRAME; t < 600; t += FRAME) {
    snap = {};
    pos = PRED.step(pr, 380 + t * .145, 460, true, snap, t, FRAME, 1, 0, 0, 0, 30);
  }
  const want = 380 + 600 * .145 + 2 * 30 * .145;      // 服务端位置 + 按单程延迟估的提前量
  assert.ok(Math.abs(pos[0] - want) < 3, '应在 ' + f(want) + ' 附近，实际 ' + f(pos[0]));
});

check('不预判时（断流 / 暂停 / 结算）：平滑跟到服务端位置', () => {
  const pr = PRED.create(145, 24);
  PRED.clear(); PRED.note(0, 1, 0);
  let snap = {}, pos = PRED.step(pr, 380, 460, false, snap, 0, FRAME, 1, 0, 0, 0, 30);
  for (let t = FRAME; t < 600; t += FRAME) pos = PRED.step(pr, 200, 100, false, {}, t, FRAME, 1, 0, 0, 0, 30);
  assert.ok(dist(pos, [200, 100]) < 1, '应收敛到服务端位置，实际 ' + pos.map(f));
});

/* ---------- 冲刺 ---------- */
check('页面预判与服务端的冲刺数值一致', () => {
  assert.equal(PRED.DASH.speed, E.DASH.speed, '冲刺速度');
  assert.equal(PRED.DASH.ms, E.DASH.sec * 1000, '冲刺时长');
});

check('服务端冲刺：冲 0.25 秒 120px、冷却 = 2 倍攻击冷却、冷却中 / 主持人 / 没方向都不生效', () => {
  withClock(({ set }) => {
    const g = E.fresh(), p = { user: 'u1', id: 1, card: CARD.id, online: true };
    E.resetPlayer(p); g.players.push(p); E.start(g, { playerCD: 4 }, [CARD]);
    set(0);
    const x0 = p.x, y0 = p.y;
    assert.equal(E.duelAction(g, p, { move: 'dash', dx: 3, dy: -4 }, false), true, '冲刺应生效');
    assert.equal(p.dashCd, 8, '冷却应为 2 倍攻击冷却');
    assert.equal(E.duelAction(g, p, { move: 'dash', dx: 1, dy: 0 }, false), false, '冷却中不应生效');
    assert.equal(E.duelAction(g, p, { move: 'dash', dx: 0, dy: 0 }, false), false, '没有方向不应生效');
    assert.equal(E.duelAction(g, null, { move: 'dash', dx: 1, dy: 0 }, true), false, '主持人的黑球没有冲刺');
    assert.equal(p.dashCd, 8, '没生效的冲刺不应重置冷却');
    for (let i = 0; i < 8; i++) { set((i + 1) * TICK); E.tick(g, TICK / 1000); }      // 264ms，冲刺已结束
    assert.ok(Math.abs(p.x - x0 - 72) < .01 && Math.abs(p.y - y0 + 96) < .01, '应沿 (3,-4) 方向冲 120px，实际 ' + f(p.x - x0) + ',' + f(p.y - y0));
    assert.equal(p.dashLeft, 0, '冲刺应已结束');
    const v = E.view(g, p, false).fight;
    assert.equal(v.dashDuration, 8, '回传冲刺冷却总长');
    assert.ok(Math.abs(v.dashCd / 10 - (8 - 8 * TICK / 1000)) < .1, '回传剩余冷却，实际 ' + v.dashCd);
    for (let i = 8; i < 400; i++) { set((i + 1) * TICK); E.tick(g, TICK / 1000); }      // 13 秒后
    assert.equal(E.view(g, p, false).fight.dashCd, 0, '冷却应走完');
    assert.equal(E.duelAction(g, p, { move: 'dash', dx: -1, dy: 0 }, false), true, '冷却走完后可以再冲');
  });
});

check('节拍中途开始冲刺：先按输入走到起步那一刻再冲；冲刺中换的方向要等冲完才生效', () => {
  withClock(({ set }) => {
    const g = E.fresh(), p = { user: 'u1', id: 1, card: CARD.id, online: true };
    E.resetPlayer(p); g.players.push(p); E.start(g, {}, [CARD]);
    set(0); E.tick(g, TICK / 1000);
    set(1); E.duelAction(g, p, { dx: 1, dy: 0, seq: 1 }, false);
    set(TICK); E.tick(g, TICK / 1000);
    const x1 = p.x, y1 = p.y;                                   // 此时应向右走了 32ms
    set(TICK + 10); E.duelAction(g, p, { move: 'dash', dx: -.8, dy: -.6 }, false);   // 节拍开始后 10ms 起冲（斜向上，避开黑球）
    set(TICK + 20); E.duelAction(g, p, { dx: -1, dy: 0, seq: 2 }, false);          // 冲刺中换向
    set(2 * TICK); E.tick(g, TICK / 1000);
    assert.ok(Math.abs(p.x - x1 - (145 * .010 - 480 * .023 * .8)) < .01, '起冲前应只走 10ms 原方向，再斜着冲 23ms，实际 ' + f(p.x - x1));
    assert.ok(Math.abs(p.y - y1 + 480 * .023 * .6) < .01, '起冲后应冲 23ms，实际 ' + f(p.y - y1));
    for (let i = 0; i < 7; i++) { set(2 * TICK + (i + 1) * TICK); E.tick(g, TICK / 1000); }   // 走到 297ms，冲刺在 293ms 结束
    assert.ok(Math.abs(p.y - y1 + 120 * .6) < .01, '冲刺一共应冲 120px，实际 ' + f(p.y - y1));
    assert.ok(Math.abs(p.x - x1 + 120 * .8 - 145 * .010 + 145 * .004) < .01, '冲完后那 4ms 应按新方向（左）走，实际 ' + f(p.x - x1));
  });
});

check('冲刺（边走边冲，单程 40ms）：本地位置紧跟理想位置，不抖不回弹', () => {
  const opts = { pattern: t => (t < 1500 ? [1, 0] : [0, 0]), dashes: [[612, 1, 0]] };
  const r = simulate(opts), old = simulate({ ...opts, predict: false });
  report(r, old);
  /* 冲刺那 0.25 秒本来也在走路，所以实际多出来的是 120 − 145×0.25 */
  const went = dist(r.start, r.server);
  console.log(`     服务端一共移动 ${f(went)}px（不冲刺是 ${f(145 * 1.5)}px）· 停稳后客户端与服务端相差 ${f(dist(r.client, r.server))}px`);
  assert.ok(Math.abs(went - (145 * 1.5 + 120 - 145 * .25)) < 1.5, '服务端应多冲出一段，实际 ' + f(went));
  assert.ok(r.stats.sync < 3, '偏差 ' + f(r.stats.sync) + 'px 超过 3px');
  assert.ok(r.stats.fix < 1, '单帧校正 ' + f(r.stats.fix) + 'px 超过 1px');
  assert.ok(r.stats.rest < 2 && dist(r.client, r.server) < 2, '松手后应停在理想位置');
});

check('冲刺（站着不动朝一个方向冲，单程 150ms 且抖动）：本地照样一下冲到位、不多冲不回缩，冲完停在与服务端一致的位置', () => {
  const r = simulate({ oneWay: 150, jitter: 40, pattern: () => [0, 0], dashes: [[612, .6, -.8]] });
  const went = dist(r.start, r.server);
  console.log(`     与理想位置最大偏差 ${f(r.stats.sync)}px · 单帧最大校正 ${f(r.stats.fix)}px · 服务端冲了 ${f(went)}px · 冲完停稳后客户端与服务端相差 ${f(dist(r.client, r.server))}px`);
  assert.ok(Math.abs(went - 120) < .5, '站着不动冲一次应正好 120px，实际 ' + f(went));
  assert.ok(r.stats.sync < 3, '偏差 ' + f(r.stats.sync) + 'px 超过 3px');
  assert.ok(r.stats.fix < 1, '单帧校正 ' + f(r.stats.fix) + 'px 超过 1px');
  assert.ok(dist(r.client, r.server) < 2, '冲完停稳后客户端与服务端相差 ' + f(dist(r.client, r.server)) + 'px');
});

check('冲刺请求没发到：撤掉本地冲刺后回到服务端位置（不撤会一直比服务端多冲一截）', () => {
  const opts = { pattern: () => [0, 0], dashes: [[612, 1, 0]], drop: (t, a) => !!a.dash };
  const r = simulate(opts), keep = simulate({ ...opts, cancel: false });
  console.log(`     停稳后客户端与服务端相差 ${f(dist(r.client, r.server))}px（不撤 ${f(dist(keep.client, keep.server))}px）`);
  assert.ok(dist(r.start, r.server) < .5, '请求没发到，服务端不应移动');
  assert.ok(dist(r.client, r.server) < 2, '应回到服务端位置');
  assert.ok(dist(keep.client, keep.server) > 100, '不撤的话应比服务端多出一次冲刺的距离');
});

check('冲刺中无敌：冲击落地那一刻正在冲刺的人不掉血；没冲、或冲早了照常受击', () => {
  withClock(({ set }) => {
    /* 黑球蓄力 0.75 秒后落地；角色站在离黑球 100px 处（作用半径 164）。dashAt = 第几毫秒按下冲刺 */
    const hpAfterBurst = dashAt => {
      const g = E.fresh(), p = { user: 'u1', id: 1, card: CARD.id, online: true };
      E.resetPlayer(p); g.players.push(p); E.start(g, { dc: 1 }, [CARD]);       // 命中点数 ≥ 1：落地必中
      p.x = 380; p.y = 380;
      set(0); E.duelAction(g, null, { move: 'attack' }, true);
      let dashed = false, burst = false;
      for (let t = TICK; t <= 800; t += TICK) {
        set(t);
        if (dashAt != null && !dashed && t >= dashAt) { dashed = true; assert.equal(E.duelAction(g, p, { move: 'dash', dx: 1, dy: 0 }, false), true); }
        E.tick(g, TICK / 1000);
        if (!g.fight.wind && !burst) { burst = true; assert.ok(Math.hypot(p.x - g.fight.x, p.y - g.fight.y) <= g.fight.radius, '落地时角色应在作用范围内'); }
      }
      assert.ok(burst, '冲击应已落地');
      return p.hp;
    };
    assert.ok(hpAfterBurst(null) < 8, '没冲刺：应掉血');
    assert.equal(hpAfterBurst(600), 8, '落地时正在冲刺：不应掉血');
    assert.ok(hpAfterBurst(400) < 8, '冲早了（落地时已经冲完）：应掉血');
  });
});

check('赌徒：每次攻击落空都自动重骰一次，按重骰结果算，不消耗任何次数', () => {
  withClock(({ set }) => {
    const fight = buff => {
      const g = E.fresh(), p = { user: 'u1', id: 1, card: 'card-1', online: true };
      E.resetPlayer(p); g.players.push(p);
      E.start(g, { hp: 9999, playerCD: 1 }, [{ id: 'card-1', ownerClientId: 'u1', name: '测试', maxHp: 8, hp: 8, buff, reverseUsed: true }]);
      p.x = g.fight.x; p.y = g.fight.y + 80;                      // 站在攻击距离内（93.5px）
      const rolls = [];
      for (let i = 0; i < 360; i++) {                              // 360 次攻击；战斗记录只保留 1.35 秒，所以每次打完立刻记
        set(i * 1000);
        E.duelAction(g, p, { move: 'attack' }, false);
        const e = g.fight.fx.filter(x => x[0] === 1).pop();
        if (e) rolls.push([e[3], e[4], e[8]]);
        E.tick(g, 1);
      }
      return { rolls, reroll: E.view(g, p, false).fight.reroll, results: E.result(g, 'c') };
    };
    const gambler = fight('gambler'), plain = fight('');
    assert.equal(gambler.rolls.length, 360, '赌徒 360 次攻击都有记录');
    assert.equal(gambler.reroll, true, '重骰资格一直在');
    assert.equal(plain.reroll, false, '非赌徒没有重骰');
    assert.ok(!('usedReverse' in gambler.results.rows[0]), '结算里不再有「已用掉逆转」');
    /* 每次落空都重骰：带「重骰」标记的那些，重骰后仍可能落空；重骰后的命中率应明显高于非赌徒（5/9 对 1/3） */
    const rate = rs => rs.filter(r => r[1] > 0).length / rs.length;
    const againMiss = gambler.rolls.filter(r => r[2] && !r[1]).length, againHit = gambler.rolls.filter(r => r[2] && r[1]).length;
    console.log(`     命中率 赌徒 ${rate(gambler.rolls).toFixed(2)}（理论 0.56）· 非赌徒 ${rate(plain.rolls).toFixed(2)}（理论 0.33）· 重骰后命中 ${againHit} 次、重骰后仍落空 ${againMiss} 次`);
    assert.ok(againMiss > 20 && againHit > 40, '重骰不是直接算命中：应既有重骰后命中、也有重骰后仍落空');
    /* 360 次掷骰的统计波动约 ±0.08，阈值留足余量，只防「方向错了」 */
    assert.ok(rate(gambler.rolls) > .42 && rate(gambler.rolls) < .70, '赌徒命中率应明显偏向 5/9（约 0.56）');
    assert.ok(rate(plain.rolls) > .22 && rate(plain.rolls) < .46, '非赌徒命中率应在 1/3（约 0.33）附近');
  });
});

process.exit(failed ? 1 : 0);
