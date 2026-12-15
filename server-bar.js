/* 怪啖论坛 · 酒吧「酒诡」双人 PVP（页面 /bar.html，接口 /api/bar/*）
 * 玩法取自《酒鬼女神的酒诡》的三杯盲选拼酒，改为真人双人对战：
 *  - 唯一房间：两人上桌（上桌/下桌），其余玩家旁听；关页即离席。
 *  - 每轮流程：选酒方选一组酒 →【打牌环节】双方自由出牌，直到有人点「喝酒」
 *    或打出「魅惑」直接进入喝酒 → 喝酒（先喝方先喝、选酒方后喝）→ 亮牌结算。
 *  - 酒杯度数只有 1 / 5 / 9，9 极少出现；天使恶魔牌可造出 -3 或 9 的酒。
 *  - 结算后桌上没被喝的酒有几杯，两位玩家各随机抽几张酒诡卡（可累积）。
 *  - 酒诡卡（7 种）：查验 / 敲碎并跳过 / 醒酒削上限 / 天使or恶魔 / 同时喝两杯 /
 *    魅惑 / 加倍。出牌只在打牌环节进行。
 *  - 判定：各自醉酒值达到自己的死亡线（初始 20，醒酒牌永久 -1）即出局；
 *    双方同时到线为平局重开本轮；超出死亡线 10 点为「超醉」。
 * 状态在内存，重启清空；不使用 ws，进度走论坛现有 SSE（broadcastTo）。
 */
'use strict';

module.exports = function installBar(deps) {
  const { DB, save, DATA, route, sessionUser, httpError, sendJSON, readJSON, broadcastTo } = deps;

  const BAR_MAX_SEATS = 2;
  const BAR_MAX_LEVEL = 10;
  const BAR_BASE_LIMIT = 20;
  const BAR_LEVEL_LIMIT_STEP = 2;
  const BAR_XP_CURVE = [0, 80, 220, 440, 740, 1140, 1650, 2260, 3000, 3900, 5000];
  const BAR_START_COINS = 100;
  function barAccount(uid) {
    if (!DB.barAccounts || typeof DB.barAccounts !== 'object') DB.barAccounts = {};
    let a = DB.barAccounts[uid];
    if (!a || typeof a !== 'object') {
      a = { level: 1, xp: 0, coins: BAR_START_COINS, games: 0, wins: 0, rounds: 0, updatedAt: now() };
      DB.barAccounts[uid] = a; save();
    }
    a.level = Math.max(1, Math.min(BAR_MAX_LEVEL, Number(a.level) || 1));
    a.xp = Math.max(0, Number(a.xp) || 0);
    a.coins = Math.max(0, Number(a.coins) || 0);
    a.limit = BAR_BASE_LIMIT + (a.level - 1) * BAR_LEVEL_LIMIT_STEP;
    return a;
  }
  function barLimit(uid) { return barAccount(uid).limit; }
  function xpToNext(level) { return level >= BAR_MAX_LEVEL ? BAR_XP_CURVE[BAR_MAX_LEVEL] : BAR_XP_CURVE[level]; }
  function addBarXp(uid, amount) {
    const a = barAccount(uid); const before = a.level;
    a.xp += Math.max(0, Math.round(amount));
    while (a.level < BAR_MAX_LEVEL && a.xp >= BAR_XP_CURVE[a.level]) a.level += 1;
    a.limit = BAR_BASE_LIMIT + (a.level - 1) * BAR_LEVEL_LIMIT_STEP;
    save(); return { acc: a, levelUp: a.level - before };
  }
  /* 金币：选酒方按本轮三杯点数之和获得；每点 2 金，和越高越多 */
  const COIN_PER_POINT = 2;
  function coinsForSum(sum) { return Math.max(0, Math.round(Number(sum) || 0) * COIN_PER_POINT); }
  function awardSelectorCoins(si, sum) {
    const s = B.seats[si]; if (!s) return 0;
    const a = barAccount(s.id); const gain = coinsForSum(sum);
    a.coins += gain; save();
    B.reveal.coins = gain;
    B.reveal.coinSeat = si;
    if (gain > 0) log(s.name + ' 选酒点数之和 ' + sum + '，获得 ' + gain + ' 金币。');
    return gain;
  }
  /* 等级只在整局结束后结算：赢的人多涨，输的人也涨 */
  const XP_WIN_BASE = 90, XP_LOSE_BASE = 40;
  function awardGameXp(winSeat) {
    const out = [];
    for (let i = 0; i < B.seats.length; i++) if (B.seats[i]) {
      const s = B.seats[i], a = barAccount(s.id);
      a.games += 1; if (i === winSeat) a.wins += 1;
      const gain = (i === winSeat ? XP_WIN_BASE : XP_LOSE_BASE) + Math.min(30, B.round * 3);
      const r = addBarXp(s.id, gain);
      out.push({ seat: i, uid: s.id, name: s.name, win: i === winSeat, xp: gain, levelUp: r.levelUp, level: r.acc.level });
    }
    save();
    B.winner.xpAwards = out;
  }
  /* 酒吧道具商店（占位：后续特色玩法在此扩展） */
  const SHOP_ITEMS = [];
  function barShop() { return { items: SHOP_ITEMS }; }
  const DEATH_LIMIT = 20;          /* 初始死亡线：醉酒值达到即出局 */
  const OVERDRINK_MARGIN = 10;     /* 超醉：超出死亡线 10 点及以上 */
  const GRACE_MS = 10000;
  const SEEN_MS = 10000;
  const REVEAL_MS = 6000;          /* 亮牌停留时长，前端据此自动进入下一轮 */

  /* 7 种酒诡卡 */
  const CARDS = ['peek', 'smash', 'lower', 'angel', 'doublecup', 'charm', 'doubleval'];
  const CARD_LABEL = {
    peek: '查验',
    smash: '敲碎·跳过',
    lower: '醒酒·削上限',
    angel: '天使or恶魔',
    doublecup: '同时喝两杯',
    charm: '魅惑',
    doubleval: '烈焰加倍'
  };
  /* 需要指定一杯酒作为目标的牌 */
  const NEED_TARGET = { peek: 1, smash: 1, angel: 1, doubleval: 1 };

  const watchers = new Set();      /* 在 bar 页面的 uid */
  const presence = new Map();      /* uid -> SSE 连接计数 */
  const goneAt = new Map();        /* uid -> 离开时刻 */
  const chatLast = new Map();
  function scheduleRoomReset() {
    setTimeout(function () { if (B.phase === 'over') { resetRoom(); broadcast(); } }, 9000).unref();
  }

  const B = {
    phase: 'waiting', round: 0,
    seats: [null, null],           /* [上桌, 下桌]，元素为玩家对象或 null */
    members: [],                   /* 在场所有人（含旁听） */
    selector: 0,                   /* 本轮选酒方座位号：0 上桌 / 1 下桌 */
    drinks: [],                    /* 本轮三杯 [{id, value, type, smashed}] */
    picked: {},                    /* {seatIndex: [drinkIdx,...]} 每人本轮喝掉的杯 */
    effect: {},                    /* {uid:{smash,doublecup,charmHit}} 本轮出牌效果标记 */
    peeks: {},                     /* {uid:[drinkIdx,...]} 本轮已查验的杯 */
    hands: {},                     /* {uid:[cardKey,...]} 手牌（跨轮累积） */
    reveal: null,                  /* 亮牌结算数据 */
    logs: [], seq: 0,
    winner: null,                  /* {seat, reason, overdrink} */
    lastRound: 0
  };

  const now = () => Date.now();
  const rid = () => require('crypto').randomBytes(5).toString('hex');
  function log(line) { B.logs.push(line); if (B.logs.length > 120) B.logs.shift(); }
  function nameOf(u) { return String((u && (u.nickname || u.playerName)) || '玩家').slice(0, 20); }
  function seatOf(uid) {
    for (let i = 0; i < B.seats.length; i++) if (B.seats[i] && B.seats[i].id === uid) return i;
    return -1;
  }
  function isOnline(m, t) {
    if ((presence.get(m.id) || 0) > 0) return true;
    const g = goneAt.get(m.id);
    if (g && t - g < GRACE_MS) return true;
    return t - (m.lastSeen || 0) < SEEN_MS;
  }
  const seatFull = () => B.seats[0] && B.seats[1];
  function playing() { return B.phase === 'selecting' || B.phase === 'cards' || B.phase === 'drinking' || B.phase === 'reveal'; }
  function drinker() { return 1 - B.selector; }

  /* 三杯酒：度数只有 1 / 5 / 9，9 极少出现（约 5%）。 */
  function makeDrinks() {
    const arr = [];
    for (let i = 0; i < 3; i++) {
      const r = Math.random();
      const value = r < 0.05 ? 9 : (r < 0.5 ? 1 : 5);
      arr.push({ id: i, value: value, type: value === 1 ? '淡酒' : (value === 5 ? '烈酒' : '恶魔酒'), smashed: false });
    }
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    arr.forEach((d, i) => { d.id = i; });
    return arr;
  }
  function randomCard() { return CARDS[Math.floor(Math.random() * CARDS.length)]; }
  function drawCards(n) {
    for (let i = 0; i < 2; i++) {
      const s = B.seats[i];
      if (!s) continue;
      if (!B.hands[s.id]) B.hands[s.id] = [];
      for (let k = 0; k < n; k++) B.hands[s.id].push(randomCard());
    }
  }

  function refresh() {
    const t = now();
    const keep = B.members.filter(function (m) { return isOnline(m, t); });
    let changed = keep.length !== B.members.length;
    if (changed) B.members = keep;
    if (playing()) {
      for (let i = 0; i < B.seats.length; i++) {
        const s = B.seats[i];
        if (s && !B.members.some(function (m) { return m.id === s.id; })) {
          B.seats[i] = null; changed = true;
          endGame(1 - i, '对方离席，不战而胜。', false);
          break;
        }
      }
    } else if (changed) {
      for (let i = 0; i < B.seats.length; i++) {
        const s = B.seats[i];
        if (s && !B.members.some(function (m) { return m.id === s.id; })) { B.seats[i] = null; }
      }
    }
    return changed;
  }

  function resetRoom() {
    B.phase = 'waiting'; B.round = 0; B.selector = 0;
    B.drinks = []; B.picked = {}; B.effect = {}; B.peeks = {};
    B.reveal = null; B.hands = {};
    B.winner = null; B.lastRound = 0;
    B.seats = [null, null];
    log('房间已重置，等待两位玩家上桌。');
  }

  function endGame(winSeat, reason, overdrink) {
    const loser = B.seats[1 - winSeat];
    B.winner = { seat: winSeat, reason: reason, overdrink: !!overdrink, loserName: loser ? loser.name : '' };
    B.phase = 'over';
    awardGameXp(winSeat);
    log(B.seats[winSeat].name + ' 获胜：' + reason);
    const xa = B.winner.xpAwards || [];
    for (const x of xa) log(x.name + ' 结算经验 +' + x.xp + (x.levelUp > 0 ? '，升到 Lv.' + x.level + '！' : ''));
    scheduleRoomReset();
  }

  function clearRoundFlags() {
    B.picked = {}; B.effect = {}; B.peeks = {};
    for (let i = 0; i < 2; i++) if (B.seats[i]) B.picked[i] = [];
  }

  function beginRound() {
    B.round += 1;
    B.selector = (B.round - 1) % 2;   /* 第1轮上桌(0)选酒，之后交替 */
    B.drinks = makeDrinks();
    B.reveal = null;
    clearRoundFlags();
    B.phase = 'selecting';
    log('第 ' + B.round + ' 轮：' + B.seats[B.selector].name + ' 选酒，' + B.seats[drinker()].name + ' 先喝。');
  }

  /* 某人本轮该喝几杯：默认 1；敲碎 -1、同时喝两杯 +1、被魅惑命中 +1 */
  function needCups(si) {
    const s = B.seats[si];
    if (!s) return 0;
    const e = B.effect[s.id] || {};
    let n = 1 + (e.doublecup ? 1 : 0) + (e.charmHit ? 1 : 0) - (e.smash ? 1 : 0);
    return Math.max(0, Math.min(3, n));
  }
  /* 喝酒阶段当前轮到谁选杯：先喝方选够，再选酒方选够 */
  function currentDrinker() {
    const order = [drinker(), B.selector];
    for (const si of order) {
      const got = (B.picked[si] || []).length;
      if (got < needCups(si)) return si;
    }
    return -1;
  }
  function takenCup(di) {
    for (let si = 0; si < 2; si++) if ((B.picked[si] || []).indexOf(di) !== -1) return si;
    return -1;
  }

  /* 座位最终醉酒值（本轮喝下的酒 + 卡牌对单杯的改动） */
  function drunkOf(si) {
    const s = B.seats[si];
    if (!s) return 0;
    let sum = 0;
    (B.picked[si] || []).forEach(function (di) { if (B.drinks[di]) sum += B.drinks[di].value; });
    return sum;
  }

  function resolveReveal() {
    B.phase = 'reveal';
    B.lastRound = B.round;
    const sel = B.selector, drk = drinker();
    const a = Math.max(0, drunkOf(sel)), b = Math.max(0, drunkOf(drk));
    const drinkList = B.drinks.map(function (d, i) {
      let takenBy = -1;
      for (let si = 0; si < 2; si++) if ((B.picked[si] || []).indexOf(i) !== -1) takenBy = si;
      return { value: d.value, type: d.type, smashed: !!d.smashed, takenBy: takenBy };
    });
    B.reveal = { at: now(), selector: sel, drinker: drk, values: [a, b], drinks: drinkList };
    B.seats[sel].drunk += a;
    B.seats[drk].drunk += b;
    B.reveal.totals = [B.seats[0].drunk, B.seats[1].drunk];
    B.reveal.limits = [B.seats[0].deathLimit, B.seats[1].deathLimit];

    /* 结算后发牌：桌上没被喝的酒有几杯，两位玩家各抽几张 */
    const takenCount = (B.picked[0] || []).length + (B.picked[1] || []).length;
    const leftover = Math.max(0, 3 - takenCount);
    drawCards(leftover);
    B.reveal.drawn = leftover;
    /* 金币：本轮选酒方按所选三杯点数之和获得（和越高越多，敲碎的杯计 0） */
    const selectSum = B.drinks.reduce(function (t, d) { return t + Math.max(0, Number(d.value) || 0); }, 0);
    B.reveal.selectSum = selectSum;
    awardSelectorCoins(sel, selectSum);
    if (leftover > 0) log('桌上剩 ' + leftover + ' 杯未喝，两人各抽 ' + leftover + ' 张酒诡卡。');

    const lim0 = B.seats[0].deathLimit, lim1 = B.seats[1].deathLimit;
    const over0 = B.seats[0].drunk >= lim0 + OVERDRINK_MARGIN;
    const over1 = B.seats[1].drunk >= lim1 + OVERDRINK_MARGIN;
    const dead0 = B.seats[0].drunk >= lim0;
    const dead1 = B.seats[1].drunk >= lim1;

    if (dead0 && dead1) {
      B.seats[0].drunk = 0; B.seats[1].drunk = 0;
      B.reveal.tie = true;
      log('两人同时喝到死亡线，平局！醉酒值清零，重开本轮。');
      return;
    }
    if (dead0 && !dead1) {
      endGame(1, '对方喝到 ' + B.seats[0].drunk + ' 点，超过死亡线 ' + lim0 + '，吐魂出局。', over0);
      return;
    }
    if (dead1 && !dead0) {
      endGame(0, '对方喝到 ' + B.seats[1].drunk + ' 点，超过死亡线 ' + lim1 + '，吐魂出局。', over1);
      return;
    }
    log('第 ' + B.round + ' 轮结算：上桌 ' + B.seats[0].drunk + '/' + lim0 + '，下桌 ' + B.seats[1].drunk + '/' + lim1 + ' 醉意。');
  }

  function nextAfterReveal() {
    if (B.phase !== 'reveal') return;
    if (B.reveal && B.reveal.tie) {
      B.drinks = makeDrinks(); clearRoundFlags();
      B.reveal = null; B.phase = 'selecting';
      return;
    }
    if (B.phase === 'over') return;
    beginRound();
  }
  setInterval(function () {
    if (B.phase === 'reveal' && now() - (B.reveal.at || 0) >= REVEAL_MS) {
      nextAfterReveal(); broadcast();
    }
  }, 400).unref();

  /* ---------- 操作 ---------- */
  function sit(u, seatIdx) {
    refresh();
    if (seatIdx !== 0 && seatIdx !== 1) throw httpError(400, '座位不合法。');
    if (B.seats[seatIdx]) throw httpError(400, '这个座位已经有人了。');
    if (playing()) throw httpError(400, '对局进行中，不能换座位。');
    if (seatOf(u.id) !== -1) throw httpError(400, '你已经在桌上了。');
    const account = barAccount(u.id);
    B.seats[seatIdx] = { id: u.id, name: nameOf(u), avatar: u.avatar || null, drunk: 0, deathLimit: account.limit };
    log(B.seats[seatIdx].name + ' 坐上' + (seatIdx === 0 ? '上' : '下') + '桌。');
  }
  function stand(u) {
    refresh();
    const i = seatOf(u.id);
    if (i === -1) return;
    if (playing()) throw httpError(400, '对局进行中不能离席。');
    B.seats[i] = null;
    log(nameOf(u) + ' 离席。');
  }
  function startGame(u) {
    refresh();
    if (seatOf(u.id) === -1) throw httpError(400, '只有桌上的玩家能开始游戏。');
    if (!seatFull()) throw httpError(400, '需要两位玩家上桌才能开始。');
    if (playing()) throw httpError(400, '对局已经开始。');
    B.seats[0].drunk = 0; B.seats[1].drunk = 0;
    B.seats[0].deathLimit = barLimit(B.seats[0].id); B.seats[1].deathLimit = barLimit(B.seats[1].id);
    B.hands = {}; B.round = 0; B.winner = null;
    log('对局开始！');
    beginRound();
  }

  function reroll(u) {
    refresh();
    if (B.phase !== 'selecting') throw httpError(400, '现在不是选酒阶段。');
    if (seatOf(u.id) !== B.selector) throw httpError(400, '只有本轮选酒方能换酒。');
    B.drinks = makeDrinks();
    log(B.seats[B.selector].name + ' 换了一组酒。');
  }
  /* 选酒方确认 → 进入打牌环节 */
  function confirmDrinks(u) {
    refresh();
    if (B.phase !== 'selecting') throw httpError(400, '现在不是选酒阶段。');
    if (seatOf(u.id) !== B.selector) throw httpError(400, '只有本轮选酒方能确认。');
    // 仅确认时洗一次；六种排列等概率，不保留原始位置编号。
    const { randomInt } = require('node:crypto');
    for (let i = B.drinks.length - 1; i > 0; --i) {
      const j = randomInt(i + 1);
      [B.drinks[i], B.drinks[j]] = [B.drinks[j], B.drinks[i]];
    }
    B.drinks.forEach((cup, index) => { cup.id = index; });
    B.phase = 'cards';
    log(B.seats[B.selector].name + ' 选定了这组酒，进入打牌环节。');
  }
  /* 任一方点「喝酒」→ 结束打牌环节，进入喝酒 */
  function goDrink(u) {
    refresh();
    if (B.phase !== 'cards') throw httpError(400, '现在不是打牌环节。');
    const si = seatOf(u.id);
    if (si === -1) throw httpError(400, '只有桌上的玩家能advance。');
    B.phase = 'drinking';
    log(B.seats[si].name + ' 喊了一声「喝」，进入喝酒环节。');
    /* 两人都敲碎（或都无需喝）时没人能选杯，直接结算，避免卡在喝酒阶段 */
    if (currentDrinker() === -1) {
      log('两人都无需喝酒，本轮直接结算。');
      resolveReveal();
    }
  }
  function pick(u, drinkIdx) {
    refresh();
    if (B.phase !== 'drinking') throw httpError(400, '现在不是喝酒阶段。');
    const si = currentDrinker();
    if (si === -1) throw httpError(400, '本轮酒已经喝完了。');
    if (si !== seatOf(u.id)) throw httpError(400, '还没轮到你选杯。');
    if (!Number.isInteger(drinkIdx) || drinkIdx < 0 || drinkIdx >= B.drinks.length) throw httpError(400, '酒杯不合法。');
    if (B.drinks[drinkIdx].smashed) throw httpError(400, '这杯已经敲碎了。');
    if (takenCup(drinkIdx) !== -1) throw httpError(400, '这杯已经被喝掉了。');
    B.picked[si].push(drinkIdx);
    log(B.seats[si].name + ' 喝了第 ' + (drinkIdx + 1) + ' 杯。');
    if (currentDrinker() === -1) resolveReveal();
  }

  /* 打牌环节出牌 */
  function useCard(u, b) {
    refresh();
    if (B.phase !== 'cards') throw httpError(400, '只能在打牌环节使用酒诡卡。');
    const uid = u.id;
    const hand = B.hands[uid] || [];
    const key = String((b && b.key) || '');
    const hi = hand.indexOf(key);
    if (hi < 0) throw httpError(400, '你没有这张酒诡卡。');
    const si = seatOf(uid);
    if (si < 0) throw httpError(400, '你不在对局中。');
    const target = Number(b && b.target);
    const needT = !!NEED_TARGET[key];

    if (needT) {
      if (!Number.isInteger(target) || target < 0 || target >= B.drinks.length) throw httpError(400, '请选择一杯酒。');
    }
    if (key === 'smash' && takenCup(target) !== -1) throw httpError(400, '这杯已经被喝掉了。');

    if (key === 'peek') {
      B.peeks[uid] = B.peeks[uid] || [];
      if (B.peeks[uid].indexOf(target) === -1) B.peeks[uid].push(target);
      log(nameOf(u) + ' 查验了一杯酒。');
    } else if (key === 'smash') {
      B.drinks[target].value = 0; B.drinks[target].type = '已敲碎'; B.drinks[target].smashed = true;
      B.effect[uid] = B.effect[uid] || {}; B.effect[uid].smash = true;
      log(nameOf(u) + ' 敲碎了第 ' + (target + 1) + ' 杯，本轮跳过不喝。');
    } else if (key === 'lower') {
      B.seats[si].drunk = Math.max(0, B.seats[si].drunk - 6);
      B.seats[si].deathLimit = Math.max(1, B.seats[si].deathLimit - 1);
      log(nameOf(u) + ' 饮下醒酒汤：-6 醉意，死亡线降为 ' + B.seats[si].deathLimit + '。');
    } else if (key === 'angel') {
      const result = Number(b && b.result);
      if (result !== -3 && result !== 9) throw httpError(400, '天使恶魔需要确定结果。');
      B.drinks[target].value = result;
      B.drinks[target].type = result === -3 ? '天使·白开水' : '恶魔酒';
      B.drinks[target].smashed = false;
      log(nameOf(u) + ' 转动命运之轮：第 ' + (target + 1) + ' 杯变成 ' + result + ' 度' + (result === -3 ? '（白开水）' : '（恶魔酒）') + '。');
    } else if (key === 'doublecup') {
      B.effect[uid] = B.effect[uid] || {}; B.effect[uid].doublecup = true;
      log(nameOf(u) + ' 豪饮一口：本轮自己要喝两杯。');
    } else if (key === 'charm') {
      const other = 1 - si;
      const hit = Math.random() < 0.5;
      B.effect[uid] = B.effect[uid] || {}; B.effect[uid].charmUsed = true;
      if (hit && B.seats[other]) {
        B.effect[B.seats[other].id] = B.effect[B.seats[other].id] || {};
        B.effect[B.seats[other].id].charmHit = true;
      }
      log(nameOf(u) + ' 施展魅惑：' + (hit ? B.seats[other].name + ' 被蛊惑，要多喝一杯！' : B.seats[other].name + ' 识破了魅惑。'));
    } else if (key === 'doubleval') {
      B.drinks[target].value *= 2;
      B.drinks[target].type = '烈焰·' + B.drinks[target].type;
      log(nameOf(u) + ' 让第 ' + (target + 1) + ' 杯度数翻倍。');
    } else {
      throw httpError(400, '未知的酒诡卡。');
    }

    hand.splice(hi, 1);
    B.hands[uid] = hand;
    /* 魅惑：立刻结束打牌环节，进入喝酒 */
    if (key === 'charm') {
      B.phase = 'drinking';
      log('魅惑生效，直接进入喝酒环节。');
    }
    /* 双方都敲碎：本轮无人需要喝，直接结算进下一回合 */
    if (B.phase === 'cards' && needCups(0) === 0 && needCups(1) === 0) {
      log('两人都敲碎了酒杯，本轮无人喝酒，直接结算。');
      resolveReveal();
    }
  }

  function nextRound(u) {
    refresh();
    if (B.phase !== 'reveal') return;
    if (seatOf(u.id) === -1) throw httpError(400, '只有桌上玩家能继续。');
    nextAfterReveal();
  }
  function restart(u) {
    refresh();
    if (seatOf(u.id) === -1) throw httpError(400, '只有桌上玩家能重开。');
    if (!seatFull()) throw httpError(400, '需要两位玩家。');
    B.seats[0].drunk = 0; B.seats[1].drunk = 0;
    B.seats[0].deathLimit = barLimit(B.seats[0].id); B.seats[1].deathLimit = barLimit(B.seats[1].id);
    B.hands = {}; B.round = 0; B.winner = null;
    beginRound();
    log('再来一局！');
  }

  function act(u, b) {
    touch(u); refresh();
    const type = String((b && b.type) || '');
    B.seq += 1;
    switch (type) {
      case 'sit': sit(u, Number(b.seat)); break;
      case 'stand': stand(u); break;
      case 'start': startGame(u); break;
      case 'reroll': reroll(u); break;
      case 'confirm': confirmDrinks(u); break;
      case 'go': goDrink(u); break;
      case 'pick': pick(u, Number(b.drink)); break;
      case 'card': useCard(u, b); break;
      case 'next': nextRound(u); break;
      case 'restart': restart(u); break;
      default: throw httpError(400, '未知操作。');
    }
  }

  /* ---------- 视图：按 uid 裁剪信息（只有当事人看得到自己的牌与查验） ---------- */
  function opponentArt(uid, other) {
    if (uid === other || seatOf(uid) < 0) return {};
    const user = deps.DB.users.find(u => u.id === other);
    if (!user || user.banned || user.status !== 'approved') return { avatar: null };
    return { portrait: user.portrait || null, portraitMasks: Array.isArray(user.masks?.portrait) ? user.masks.portrait.slice(0,30) : [] };
  }
  function view(uid) {
    refresh();
    const si = seatOf(uid);
    const seated = si !== -1;
    const inGame = seated && playing();
    const seatView = B.seats.map(function (s) {
      if (!s) return null;
      const a = barAccount(s.id);
      return {
        id: s.id, name: s.name, avatar: s.avatar, drunk: s.drunk,
        deathLimit: s.deathLimit, me: s.id === uid,
        bar: { level: a.level, xp: a.xp, nextXp: xpToNext(a.level), coins: a.coins, limit: a.limit, games: a.games, wins: a.wins },
        ...opponentArt(uid, s.id)
      };
    });
    const peekList = (inGame && (B.peeks[uid] || [])) || [];
    /* 喝酒过程中：自己喝的杯自己可见；对方喝的杯要等两人都喝过才亮牌 */
    const bothDrank = (B.picked[0] || []).length > 0 && (B.picked[1] || []).length > 0;
    const cups = B.drinks.map(function (d, i) {
      let takenBy = -1;
      for (let s = 0; s < 2; s++) if ((B.picked[s] || []).indexOf(i) !== -1) takenBy = s;
      const mine = inGame && takenBy === si;
      const revealed = B.phase === 'reveal' || peekList.indexOf(i) !== -1 ||
        (inGame && B.phase === 'selecting' && si === B.selector) || (B.phase === 'over' && !!B.reveal) ||
        (takenBy !== -1 && (mine || bothDrank));
      return {
        index: i, takenBy: takenBy, smashed: !!d.smashed,
        value: revealed ? d.value : null,
        type: revealed ? d.type : '?'
      };
    });
    const hand = seated ? (B.hands[uid] || []).map(function (k) {
      return { key: k, label: CARD_LABEL[k], needTarget: !!NEED_TARGET[k] };
    }) : [];
    const cur = B.phase === 'drinking' ? currentDrinker() : -1;
    return {
      phase: B.phase, round: B.round,
      bar: seated ? (() => { const a = barAccount(uid); return { level:a.level, xp:a.xp, nextXp:xpToNext(a.level), coins:a.coins, games:a.games, wins:a.wins, rounds:a.rounds, limit:a.limit }; })() : null,
      shop: (function () { const a = barAccount(uid); return { items: SHOP_ITEMS, coins: a.coins, owned: Array.isArray(a.items) ? a.items : [] }; })(),
      seats: seatView, mySeat: si,
      selector: B.selector, drinker: drinker(),
      cups: cups,
      death: DEATH_LIMIT, overdrinkMargin: OVERDRINK_MARGIN,
      need: [needCups(0), needCups(1)],
      currentDrinker: cur,
      reveal: B.reveal,
      winner: B.winner,
      hand: hand,
      can: {
        sit0: !B.seats[0] && !playing(),
        sit1: !B.seats[1] && !playing(),
        start: seated && seatFull() && B.phase === 'waiting',
        reroll: seated && si === B.selector && B.phase === 'selecting',
        confirm: seated && si === B.selector && B.phase === 'selecting',
        go: seated && B.phase === 'cards',
        pick: seated && B.phase === 'drinking' && cur === si,
        next: seated && B.phase === 'reveal',
        restart: seated && B.phase === 'over'
      },
      spectators: B.members.filter(function (m) { return seatOf(m.id) === -1; })
        .map(function (m) { return { id: m.id, name: m.name, avatar: m.avatar }; }),
      logs: B.logs.slice(-30),
      logsAll: B.logs,
      seq: B.seq
    };
  }
  function broadcast() {
    for (const uid of watchers) { try { broadcastTo(uid, 'bar', view(uid)); } catch (_) {} }
  }

  function touch(u) {
    let m = B.members.find(function (x) { return x.id === u.id; });
    if (!m) {
      m = { id: u.id, name: nameOf(u), avatar: u.avatar || null, lastSeen: now() };
      B.members.push(m);
    } else { m.name = nameOf(u); m.avatar = u.avatar || null; m.lastSeen = now(); }
  }
  function join(u) {
    watchers.add(u.id);
    touch(u); refresh();
    broadcast();
    return view(u.id);
  }
  /* ---------- 路由 ---------- */
  route('GET', /^\/api\/bar\/state$/, async function (req, res) {
    const u = sessionUser(req);
    if (!u) throw httpError(401, '请先登入怪啖论坛。');
    if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能进入酒吧。');
    sendJSON(res, 200, join(u));
  });
  route('POST', /^\/api\/bar\/act$/, async (req, res) => {
    const u = sessionUser(req);
    if (!u) throw httpError(401, '请先登入怪啖论坛。');
    if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能参与。');
    const b = await readJSON(req);
    act(u, b);
    broadcast();
    sendJSON(res, 200, view(u.id));
  });
  route('GET', /^\/api\/bar\/shop$/, async function (req, res) {
    const u = sessionUser(req);
    if (!u) throw httpError(401, '请先登入怪啖论坛。');
    if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能进入酒吧。');
    const a = barAccount(u.id);
    sendJSON(res, 200, { items: SHOP_ITEMS, coins: a.coins, owned: Array.isArray(a.items) ? a.items : [] });
  });
  route('POST', /^\/api\/bar\/shop\/buy$/, async (req, res) => {
    const u = sessionUser(req);
    if (!u) throw httpError(401, '请先登入怪啖论坛。');
    if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能进入酒吧。');
    const b = await readJSON(req);
    const item = SHOP_ITEMS.find(function (x) { return x.id === String((b && b.id) || ''); });
    if (!item) throw httpError(400, '商品不存在。');
    const a = barAccount(u.id);
    if (!Array.isArray(a.items)) a.items = [];
    if ((Number(a.coins) || 0) < item.price) throw httpError(400, '金币不足。');
    a.coins -= item.price;
    a.items.push(item.id);
    save();
    sendJSON(res, 200, { ok: true, items: SHOP_ITEMS, coins: a.coins, owned: a.items });
  });
  route('POST', /^\/api\/bar\/chat$/, async (req, res) => {
    const u = sessionUser(req); if (!u) throw httpError(401, '请先登入怪啖论坛。');
    if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能聊天。');
    const t = String((await readJSON(req)).text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
    if (!t) throw httpError(400, '对话不能为空。');
    const last = chatLast.get(u.id) || 0; if (now() - last < 900) throw httpError(429, '说慢一点。'); chatLast.set(u.id, now());
    for (const uid of watchers) broadcastTo(uid, 'bar_chat', { from: u.id, name: nameOf(u), text: t, at: now() });
    sendJSON(res, 200, { ok: true });
  });
  route('POST', /^\/api\/bar\/danmu$/, async (req, res) => {
    const u = sessionUser(req);
    if (!u) throw httpError(401, '请先登入怪啖论坛。');
    if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能发送弹幕。');
    const b = await readJSON(req);
    if (b && b.emojiId != null && b.emojiId !== '') {
      const id = Number(b.emojiId);
      const em = (deps.DB.emojis || []).find(function (x) { return x.id === id; });
      if (!em) throw httpError(400, '表情不存在。');
      for (const uid of watchers) broadcastTo(uid, 'bar_danmu', { kind: 'emoji', emoji: { id: em.id, name: String(em.name || '表情'), url: String(em.file || em.url || '') } });
      sendJSON(res, 200, { ok: true });
      return;
    }
    const t = String((b && b.text) || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60);
    if (!t) throw httpError(400, '弹幕不能为空。');
    for (const uid of watchers) broadcastTo(uid, 'bar_danmu', { kind: 'text', text: t });
    sendJSON(res, 200, { ok: true });
  });

  function watcherOpen(uid) { watchers.add(uid); presence.set(uid, (presence.get(uid) || 0) + 1); goneAt.delete(uid); refresh(); broadcast(); }
  function watcherClose(uid) {
    watchers.delete(uid);
    const left = (presence.get(uid) || 0) - 1;
    if (left > 0) presence.set(uid, left);
    else { presence.delete(uid); goneAt.set(uid, Date.now()); }
    refresh(); broadcast();
  }
  setInterval(function () { if (refresh()) broadcast(); }, 5000).unref();

  return {
    view, refresh, broadcast, watcherOpen, watcherClose,
    DEATH_LIMIT, OVERDRINK_MARGIN, CARD_LABEL
  };
};
