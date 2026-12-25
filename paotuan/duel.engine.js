/* 即时战斗（快速战斗）纯逻辑引擎 —— 只保留 duel 玩法，无场景/地图/存档依赖 */
'use strict';
const crypto = require('crypto');
const clamp = (x, l, h) => Math.min(h, Math.max(l, x));
const rollD6 = () => crypto.randomInt(1, 7);
const num = (v, min, max, def) => Number.isInteger(v) && v >= min && v <= max ? v : def;
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const reach = 190 / 4, orbRadius = 46;
/* 冲刺（只有玩家有）：冲 0.25 秒、速度 480（普通移动 145），冷却 = 2 倍攻击冷却。
 * 页面里的预判代码（duel.client.js 的 DUEL_PRED.dash）按同样的数值本地先冲，改这里要一起改 */
const DASH = { sec: .25, speed: 480 };

function fresh() {
  return {
    phase: 'wait', aborted: false, left: 90, duration: 90, started: 0, tickedAt: 0,
    enemy: '未知怪谈', players: [], fight: null, maxPlayers: 10, id: '', result: null, settlement: '',
  };
}
function resetPlayer(p) {
  Object.assign(p, { x: 380, y: 480, hp: 8, max: 8, dx: 0, dy: 0, cd: 0, input: 0, inputSeq: 0, inputAt: 0, turnAt: 0, prevDx: null, prevDy: null, score: 0, ghost: false,
    dashCd: 0, dashLeft: 0, dashAt: 0, dashDx: 0, dashDy: 0, dashSeq: 0 });
}
function prepare(p, c) {
  p.portrait = c?.id || ''; p.avatar = c?.avatar || '';
  p.characterId = c?.id || '';
  p.name = Array.from(c?.name || p.user || p.name).slice(0, 16).join('');
  p.buff = ['combat', 'balanced', 'investigate', 'gambler'].includes(c?.buff) ? c.buff : '';
  p.max = num(c?.maxHp, 1, 9999, 8);
  p.hp = Number.isInteger(c?.hp) ? clamp(c.hp, 0, p.max) : p.max;
  p.startHp = p.hp; p.damageTaken = 0;
  p.ghost = p.hp === 0;
  p.dc = p.buff === 'combat' ? 3 : p.buff === 'balanced' ? 4 : 5;
  p.reroll = p.buff === 'gambler';
  p.last = ''; p.roll = 0; p.cd = 0;
}
function start(g, options = {}, cards = []) {
  const players = g.players.filter(p => p.online);
  if (!players.length) return;
  Object.assign(g, fresh(), {
    phase: 'play', players, id: crypto.randomUUID(), started: Date.now(), enemy: g.enemy, maxPlayers: g.maxPlayers,
  });
  players.forEach(resetPlayer);
  for (const p of players) prepare(p, cards.find(c => c.id === p.card && c.ownerClientId === p.user)
    || cards.find(c => c.ownerClientId === p.user && !c.isNpc));
  const max = num(options.hp, 1, 9999, 6 * players.length);
  const limit = num(options.time, 0, 3600, 0);
  g.left = limit > 0 ? limit : 1e9;
  g.duration = g.left;
  g.fight = {
    max, hp: max, bossCD: num(options.bossCD, 1, 60, 5),
    playerCD: num(options.playerCD, 1, 60, 5), timer: 0,
    damage: num(options.damage, 1, 99, 1), dc: num(options.dc, 1, 6, 4),
    auto: !!options.auto, roll: 0, last: '', timed: limit > 0, inputSeq: 0, inputAt: 0, turnAt: 0, prevDx: null, prevDy: null,
  };
  setupArena(g);
}
function moveBy(o, dt, speed, r, dx, dy) {
  const k = speed * dt / Math.max(1, Math.hypot(dx || 0, dy || 0));
  o.x = clamp(o.x + (dx || 0) * k, r, 760 - r);
  o.y = clamp(o.y + (dy || 0) * k, r, 560 - r);
}
function walkArena(o, dt, speed, r) { moveBy(o, dt, speed, r, o.dx, o.dy); }
/** 走 [from, to]（毫秒时间戳）这一段；中途换了方向就按换向时刻分成两段，前段旧方向、后段新方向 */
function walkSince(o, from, to, speed, r) {
  const turn = o.turnAt || 0;
  /* 换向落在这一段之后（只会出现在冲刺把节拍切开时）：这段还没换向，仍按旧方向走，换向留到后面再算 */
  if (turn >= to && o.prevDx != null) { moveBy(o, (to - from) / 1000, speed, r, o.prevDx, o.prevDy); return; }
  if (turn > from && turn < to && o.prevDx != null) {
    moveBy(o, (turn - from) / 1000, speed, r, o.prevDx, o.prevDy);
    moveBy(o, (to - turn) / 1000, speed, r, o.dx, o.dy);
  } else walkArena(o, (to - from) / 1000, speed, r);
  o.turnAt = 0;
}
/** 玩家走 [from, to] 这一段：冲刺在途中开始、结束的时刻都要分开算，冲刺前后照常按输入走 */
function stepPlayer(p, from, to) {
  let at = from;
  if (p.dashLeft > 0 && p.dashAt < to) {
    if (p.dashAt > at) { walkSince(p, at, p.dashAt, 145, 24); at = p.dashAt; }
    const run = Math.min(p.dashLeft, (to - at) / 1000);
    moveBy(p, run, DASH.speed, 24, p.dashDx, p.dashDy);
    p.dashLeft = Math.max(0, p.dashLeft - run); at += run * 1000;
  }
  if (at < to) walkSince(p, at, to, 145, 24);
}
function spawnArena(p, i, n) {
  const theta = Math.PI / 2 + Math.PI * 2 * i / n;
  p.x = 380 + Math.cos(theta) * 180; p.y = 280 + Math.sin(theta) * 180;
  p.dx = p.dy = 0;
}
function setupArena(g) {
  Object.assign(g.fight, { arena: 1, x: 380, y: 280, dx: 0, dy: 0, wind: 0, fx: [], radius: 164 });
  g.players.forEach((p, i) => spawnArena(p, i, g.players.length));
}
function strike(b) { if (b.timer > 0 || b.wind > 0) return; b.wind = .75; b.timer = b.bossCD; }
function burst(g) {
  const b = g.fight, r = b.roll = rollD6(), d = r >= b.dc ? b.damage + (r === 6 ? 1 : 0) : 0;
  let count = 0;
  b.fx.push([0, b.x | 0, b.y | 0, r, d, g.left]);
  for (const p of g.players) {
    /* 冲刺中无敌：落地那一刻正在冲刺的人不受这一下 */
    if (!p.online || p.ghost || p.dashLeft > 0 || gap(b, p) > b.radius) continue;
    count++; p.damageTaken += Math.min(p.hp, d); p.hp = Math.max(0, p.hp - d); p.ghost = !p.hp;
    b.fx.push([-p.id, p.x | 0, p.y | 0, r, d, g.left]);
  }
  b.last = !count ? '落空' : !d ? '未命中' : '命中 ' + count + ' 人';
  if (!g.players.some(p => p.online && !p.ghost)) g.phase = 'lost';
}
function inRange(p, b) { return gap(p, b) <= reach + orbRadius; }
function duelAction(g, p, a, kp) {
  const b = g.fight; if (!b || g.phase !== 'play') return;
  const o = kp ? b : p;
  if (!o || (!kp && (!p.online || p.ghost))) return;
  if (kp && a.move === 'auto') { b.auto = !b.auto; b.dx = b.dy = 0; return; }
  if (kp && b.auto) return;
  if (a.move === 'dash') {
    /* 冲刺：沿客户端给的方向冲一小段，期间移动输入不改方向；冷却中不生效，回 false 让页面撤掉本地预判 */
    const len = Math.hypot(a.dx || 0, a.dy || 0);
    if (kp || p.dashCd > 0 || !(Number.isFinite(a.dx) && Number.isFinite(a.dy)) || !len) return false;
    p.dashDx = a.dx / len; p.dashDy = a.dy / len; p.dashAt = Date.now();
    p.dashLeft = DASH.sec; p.dashCd = 2 * b.playerCD; p.dashSeq = Number.isFinite(a.dash) ? a.dash : p.dashSeq;
    return true;
  }
  if (Number.isFinite(a.dx) && Number.isFinite(a.dy)) {
    const now = Date.now();
    /* 换向不等在途请求，并发时可能乱序到达：序号不比已执行的新，就是过期指令，丢掉 */
    const seq = Number(a.seq);
    if (Number.isFinite(seq)) {
      if (seq <= (o.inputSeq || 0)) return;
      o.inputSeq = seq;
    }
    /* 上一条指令还没参与过移动时，此刻生效的仍是更早那个方向，换向分段要以它为准 */
    if (!(o.turnAt > (g.tickedAt || 0))) { o.prevDx = o.dx; o.prevDy = o.dy; }
    o.dx = clamp(a.dx, -1, 1); o.dy = clamp(a.dy, -1, 1); o.input = now; o.turnAt = now;
    /* 记下到达时刻，随状态推回去给客户端对账（客户端预判用） */
    o.inputAt = now;
  }
  if (a.move !== 'attack') return;
  if (kp) { strike(b); return; }
  if (p.cd > 0 || !inRange(p, b)) return;
  /* 赌徒：每次攻击落空都自动重骰一次，按重骰的结果算（不是直接算命中） */
  const hit = roll => roll === 6 ? 2 : roll >= p.dc ? 1 : 0;
  let r = rollD6(), dmg = hit(r);
  const rerolled = !dmg && p.buff === 'gambler';
  if (rerolled) { r = rollD6(); dmg = hit(r); }
  p.cd = b.playerCD; p.roll = r;
  p.last = (rerolled ? '重骰 ' : '') + (dmg ? '命中 −' + dmg : '未命中');
  p.score += Math.min(b.hp, dmg); b.hp = Math.max(0, b.hp - dmg);
  b.fx.push([p.id, p.x | 0, p.y | 0, r, dmg, g.left, b.x | 0, b.y | 0, rerolled]);
  if (!b.hp) g.phase = 'won';
}
function duelTick(g, dt, live, from) {
  const b = g.fight, now = g.tickedAt, to = from + dt * 1000;
  b.fx = b.fx.filter(e => e[5] - g.left < 1.35);
  for (const p of live) {
    p.cd = Math.max(0, p.cd - dt);
    p.dashCd = Math.max(0, p.dashCd - dt);
    if (now - p.input > 480) p.dx = p.dy = 0;
    stepPlayer(p, from, to);
  }
  b.timer = Math.max(0, b.timer - dt);
  if (b.wind > 0) {
    b.wind = Math.max(0, b.wind - dt);
    if (!b.wind) burst(g);
  } else {
    if (b.auto) {
      const near = live.reduce((m, p) => gap(b, p) < gap(b, m) ? p : m);
      const length = gap(b, near);
      b.dx = length > 72 ? (near.x - b.x) / length : 0;
      b.dy = length > 72 ? (near.y - b.y) / length : 0;
      if (length < 108) strike(b);
    } else if (now - b.input > 360) b.dx = b.dy = 0;
    if (!b.wind) walkSince(b, from, to, b.auto ? 150 : 151, orbRadius);
  }
  for (let i = 0; i < live.length; i++) {
    const p = live[i];
    for (let j = -1; j < i; j++) {
      const q = j < 0 ? b : live[j], len = gap(p, q), min = j < 0 ? 67 : 44;
      if (len >= min) continue;
      const a = Math.atan2(p.y - q.y, p.x - q.x), k = (min - len) * (j < 0 ? 1 : .5);
      p.x += Math.cos(a) * k; p.y += Math.sin(a) * k;
      if (j >= 0) { q.x -= Math.cos(a) * k; q.y -= Math.sin(a) * k; walkArena(q, 0, 0, 24); }
    }
    walkArena(p, 0, 0, 24);
  }
}
function tick(g, dt) {
  if (g.phase !== 'play') return;
  const now = Date.now(), from = g.tickedAt || now - dt * 1000;
  g.tickedAt = now;
  const live = g.players.filter(p => p.online && !p.ghost);
  if (!live.length) { g.phase = 'lost'; return; }
  g.left = Math.max(0, g.left - dt);
  if (!g.left && !(g.fight && !g.fight.timed)) { g.phase = 'lost'; return; }
  duelTick(g, dt, live, from);
}
function duelView(g, me, kp) {
  const b = g.fight; if (!b) return null;
  const o = kp ? b : me;
  return {
    x: Math.round(b.x), y: Math.round(b.y), wind: b.wind, fx: b.fx, reach, radius: b.radius,
    near: me && inRange(me, b), hp: b.hp, max: b.max, auto: b.auto,
    dc: kp ? b.dc : me?.dc, roll: kp ? b.roll : me?.roll, last: kp ? b.last : me?.last,
    buff: me?.buff, reroll: me?.reroll, maxHp: me?.max,
    cd: Math.ceil((kp ? b.timer : me?.cd || 0) * 10), duration: kp ? b.bossCD : b.playerCD,
    dashCd: Math.ceil((me?.dashCd || 0) * 10), dashDuration: 2 * b.playerCD,
    /* dashAck / dashCoast = 最近一次生效的冲刺是第几号、在服务端已经走了多少毫秒（客户端对账用：冲刺那条请求自己的时延最准） */
    dashAck: me?.dashSeq || 0, dashCoast: me?.dashAt ? Math.max(0, (g.tickedAt || Date.now()) - me.dashAt) : 0,
    /* ack = 已执行到的移动指令序号，coast = 这条指令已经走了多少毫秒（客户端预判对账用） */
    ack: o?.inputSeq || 0, coast: o?.inputAt ? Math.max(0, (g.tickedAt || Date.now()) - o.inputAt) : 0,
  };
}
function view(g, me, kp) {
  return {
    settlement: g.settlement || '', result: g.result || null,
    phase: g.phase, aborted: !!g.aborted, left: Math.ceil(g.left), timed: !!g.fight?.timed,
    elapsed: Math.floor((g.duration || 90) - g.left), enemy: g.enemy, fight: duelView(g, me, kp),
    ps: g.players.map(p => [p.id, Math.round(p.x), Math.round(p.y), p.hp, 0, Math.ceil(p.cd), 0,
      p.online, p.score, p.ghost, '', p.max]),
  };
}
function result(g, channel) {
  return { id: g.id, channel, enemy: g.enemy, phase: g.phase, aborted: !!g.aborted,
    elapsed: Math.floor((g.duration || 90) - g.left), bossHp: g.fight.hp, bossMaxHp: g.fight.max,
    rows: g.players.map(p => ({ user: p.user, characterId: p.characterId || '', name: p.name,
      hp: p.hp, maxHp: p.max, startHp: p.startHp ?? p.max, damage: p.score,
      damageTaken: p.damageTaken || 0 })) };
}
module.exports = { fresh, resetPlayer, prepare, start, tick, duelAction, view, setupArena, result, DASH };
