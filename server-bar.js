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
  const { DB, save, DATA, route, sessionUser, httpError, sendJSON, readJSON, broadcastTo, milkySendGroup, unlockAchievement } = deps;

  const BAR_MAX_SEATS = 2;
  const BAR_MAX_LEVEL = 10;
  const BAR_BASE_LIMIT = 20;
  const BAR_LEVEL_LIMIT_STEP = 2;
  const BAR_XP_CURVE = [0, 80, 220, 440, 740, 1140, 1650, 2260, 3000, 3900, 5000];
  const BAR_START_COINS = 100;
  const COIN_MAX = 999;   /* 金币数量上限 999 */
  function barAccount(uid) {
    if (!DB.barAccounts || typeof DB.barAccounts !== 'object') DB.barAccounts = {};
    let a = DB.barAccounts[uid];
    if (!a || typeof a !== 'object') {
      a = { level: 1, xp: 0, coins: BAR_START_COINS, games: 0, wins: 0, rounds: 0, updatedAt: now() };
      DB.barAccounts[uid] = a; save();
    }
    a.level = Math.max(1, Math.min(BAR_MAX_LEVEL, Number(a.level) || 1));
    a.xp = Math.max(0, Number(a.xp) || 0);
    a.coins = Math.max(0, Math.min(COIN_MAX, Number(a.coins) || 0));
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
    const before = a.coins;
    a.coins = Math.min(COIN_MAX, a.coins + gain); save();
    B.reveal.coins = a.coins - before;   /* 因上限截断，实际到手为截断后的值 */
    B.reveal.coinGain = gain;
    B.reveal.coinSeat = si;
    if (gain > 0) log(s.name + ' 选酒点数之和 ' + sum + '，获得 ' + (a.coins - before) + ' 金币' + (a.coins < before + gain ? '（已达上限 ' + COIN_MAX + '）' : '') + '。');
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
  /* 酒吧道具商店：出牌阶段（cards）才能购买，买下立刻摆上桌子并当轮生效；
     效果只作用于当前这一轮，进入下一轮即消失。价格按强度标定。 */
  const SHOP_ITEMS = [
    { id: 'sausage', name: '玉米肠', price: 50, img: '/assets/bar/sausage.png',
      desc: '一回合：全场双方醉酒度数 -10，死亡线上限 -5。' },
    { id: 'chicken', name: '炸鸡', price: 60, img: '/assets/bar/chicken.png',
      desc: '让对方下回合禁止出牌。' },
    { id: 'ice', name: '冰', price: 70, img: '/assets/bar/ice.png',
      desc: '一回合：1 度酒变 5，5 度酒变 9。' },
    { id: 'milk', name: '牛奶', price: 80, img: '/assets/bar/milk.png',
      desc: '清除全场道具，且本轮无法被魅惑。' },
    { id: 'ss', name: '数论', price: 90, img: '/assets/bar/ss.png',
      desc: '一回合：显示全场所有酒的度数。' },
    { id: 'roach', name: '蟑螂', price: 100, img: '/assets/bar/roach.png',
      desc: '每回合多一只，直到有人喝到 5 点——那人喝到的就是 5 + 蟑螂数量，然后蟑螂消失。' },
    { id: 'snake', name: '蛇草水', price: 110, img: '/assets/bar/snakejuice.png',
      desc: '一回合：全场酒变成蛇草水（度数不变），喝下时 50% 减相应度数、50% 加相应度数。' },
    { id: 'candy', name: '薄荷糖', price: 120, img: '/assets/bar/candy.png',
      desc: '一回合：全场进入随机效果——所有酒诡卡效果随机、所有酒杯点数随机。' }
  ];
  const SHOP_MAP = {};
  SHOP_ITEMS.forEach(function (it) { SHOP_MAP[it.id] = it; });
  /* 薄荷糖：随机效果候选池（与酒诡卡效果对应） */
  const CANDY_EFFECTS = ['peek', 'smash', 'lower', 'angel', 'doublecup', 'charm', 'doubleval', 'grab'];
  const ROACH_MAX = 2;        /* 蟑螂加成最多 +2（5+2=7），避免 5+多只直接爆表 */
  const DEATH_LIMIT = 20;          /* 初始死亡线：醉酒值达到即出局 */
  const OVERDRINK_MARGIN = 10;     /* 超醉：超出死亡线 10 点及以上 */
  const BAR_SHAKE_CD_MS = 5 * 60 * 1000;   /* 酒吧摇人冷却 5 分钟 */
  const BAR_SHAKE_GROUP_ID = 1136620160;   /* 与聊天室同一 QQ 群：怪啖论坛-公共聊天室 */
  const barShakeLast = new Map();           /* userId -> 上次酒吧摇人时间戳 */
  function barShakeRemainSec(uid) {
    if (!uid) return 0;
    const last = barShakeLast.get(uid) || 0;
    return Math.max(0, Math.ceil((BAR_SHAKE_CD_MS - (Date.now() - last)) / 1000));
  }
  const GRACE_MS = 10000;
  const SEEN_MS = 10000;
  const REVEAL_MS = 6000;          /* 亮牌停留时长，前端据此自动进入下一轮 */

  /* 7 种酒诡卡 */
  const CARDS = ['peek', 'smash', 'lower', 'angel', 'doublecup', 'charm', 'doubleval', 'grab'];
  const CARD_LABEL = {
    peek: '查验',
    smash: '敲碎·跳过',
    lower: '醒酒·削弱',
    angel: '天使or恶魔',
    doublecup: '同时喝两杯',
    charm: '魅惑',
    doubleval: '烈焰加倍',
    grab: '抢酒'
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
    lastRound: 0,
    /* ---- 酒吧道具（买下即上桌，效果只作用于当前回合） ---- */
    candyUntil: 0,                 /* 薄荷糖生效到第几回合（含）；0=未生效 */
    readyGo: {},                   /* {uid:true} 本轮已点「喝酒」的玩家（双方都点才真正进入喝酒） */
    grabSeat: null,                /* 本轮先喝座位：被「抢酒」改过则按它（null=按原顺序） */
    nextGrabSeat: null,            /* 下回合先喝座位（出「抢酒」后写入，beginRound 转成 grabSeat） */
    grabBy: {},                    /* {uid:true} 本轮出牌阶段已用「抢酒」的玩家（两人都抢 → 按原顺序） */
    viewers: {},                   /* {uid: seatIndex} 观众/旁听选择观战的座位视角（0/1） */
    roundItems: [],                /* 本轮桌上的道具 [{id, by, byName, at, last}] */
    nextBan: {},                   /* {uid: true} 下回合禁出牌（炸鸡）待触发 */
    banActive: {},                 /* {uid: true} 本回合正在禁出牌（炸鸡生效中） */
    roach: null,                   /* {count, since} 蟑螂累积（跨回合直到触发） */
    roachSeen: 0,                  /* 已结算到的回合数，用于每回合 +1 */
    mods: {},                      /* {candy:{by}, ice:{by}, ss:{by}, sausage:{by}, milk:{by}, snake:{by}, hit5:{seat}} 本轮生效中的道具 */
    snakeFlip: {}                  /* {cupIndex: +1 | -1} 蛇草水对每杯的翻面结果（喝到时定） */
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
  /* 本轮先喝方：默认 1 - 选酒方；被「抢酒」改过则按 grabSeat（两人都抢 → 恢复原顺序） */
  function drinker() {
    if (B.grabSeat === 0 || B.grabSeat === 1) return B.grabSeat;
    return 1 - B.selector;
  }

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
  /* 抽牌权重：降低敲碎、提高查验，其余保持不变（总和 100） */
  /* 抽牌权重（总和 100）：敲碎/魅惑调低，新增抢酒 */
  const CARD_WEIGHT = { peek: 30, smash: 5, lower: 13, angel: 10, doublecup: 12, charm: 7, doubleval: 12, grab: 11 };
  const CARD_TOTAL = CARDS.reduce(function (t, k) { return t + (CARD_WEIGHT[k] || 1); }, 0);
  function randomCard() {
    let r = Math.random() * CARD_TOTAL;
    for (const k of CARDS) { r -= (CARD_WEIGHT[k] || 1); if (r < 0) return k; }
    return CARDS[CARDS.length - 1];
  }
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
    B.roundItems = []; B.nextBan = {}; B.banActive = {}; B.roach = null; B.roachSeen = 0; B.mods = {}; B.candyUntil = 0; B.snakeFlip = {}; B.readyGo = {};
    B.seats = [null, null];
    log('房间已重置，等待两位玩家上桌。');
  }

  function endGame(winSeat, reason, overdrink) {
    const loser = B.seats[1 - winSeat];
    B.winner = { seat: winSeat, reason: reason, overdrink: !!overdrink, loserName: loser ? loser.name : '' };
    B.phase = 'over';
    B.roundItems = []; B.nextBan = {}; B.banActive = {}; B.mods = {}; B.candyUntil = 0; B.snakeFlip = {}; B.grabSeat = null; B.nextGrabSeat = null; B.grabBy = {};
    awardGameXp(winSeat);
    /* 成就「酒诡」（新增）：上桌打完一局即解锁（离席不战而胜的那一方也算在座者，正常结算方必解锁） */
    for (const seat of B.seats) {
      if (!seat || !seat.id) continue;
      const owner = DB.users.find(function (x) { return x.id === seat.id; });
      if (owner) unlockAchievement(owner, 'barplayer');
    }
    log(B.seats[winSeat].name + ' 获胜：' + reason);
    const xa = B.winner.xpAwards || [];
    for (const x of xa) log(x.name + ' 结算经验 +' + x.xp + (x.levelUp > 0 ? '，升到 Lv.' + x.level + '！' : ''));
    scheduleRoomReset();
  }

  /* 回合清理：清空本回合喝酒/出牌状态与所有「只生效一回合」的道具；
     跨回合的蟑螂（桌上那只一直留着直到有人喝到 5 度）与炸鸡的禁出牌标记（下回合才生效）保留。 */
  function clearRoundFlags() {
    B.picked = {}; B.effect = {}; B.peeks = {}; B.readyGo = {};
    /* 抢酒：本轮出牌阶段标记「下回合先喝」→ 保留；本轮已生效的 grabSeat 在 beginRound 里统一处理 */
    B.grabBy = {};
    B.mods = {};
    const keep = [];
    if (B.roach && B.roach.count > 0) keep.push({ id: 'roach', by: -1, byName: '蟑螂', permanent: true });
    B.roundItems = keep;
    for (let i = 0; i < 2; i++) if (B.seats[i]) B.picked[i] = [];
  }

  function beginRound() {
    B.round += 1;
    B.selector = (B.round - 1) % 2;   /* 第1轮上桌(0)选酒，之后交替 */
    B.drinks = makeDrinks();
    B.reveal = null;
    /* 抢酒：上一轮出牌阶段标记的「下回合先喝」在本轮生效 */
    B.grabSeat = (B.nextGrabSeat === 0 || B.nextGrabSeat === 1) ? B.nextGrabSeat : null;
    B.nextGrabSeat = null;
    clearRoundFlags();
    /* 炸鸡：把「下回合禁出牌」转成本回合的 activeBan */
    B.banActive = {};
    const banned = [];
    for (let i = 0; i < 2; i++) {
      const s = B.seats[i];
      if (s && B.nextBan[s.id]) { B.banActive[s.id] = true; banned.push(s.name); }
    }
    B.nextBan = {};
    if (banned.length) log(banned.join('、') + ' 本回合被炸鸡噎住，不能出牌。');
    /* 蟑螂：每回合多一只（从摆上桌面的那一回合开始计数） */
    if (B.roach && B.roachSeen < B.round) {
      const add = Math.max(0, B.round - B.roachSeen);
      B.roach.count += add; B.roachSeen = B.round;
      if (add > 0) log('蟑螂又多了 ' + add + ' 只，现在桌上共 ' + B.roach.count + ' 只。');
    }
    B.phase = 'selecting';
    log('第 ' + B.round + ' 轮：' + B.seats[B.selector].name + ' 选酒，' + B.seats[drinker()].name + ' 先喝。');
  }

  /* 某人本轮该喝几杯：默认 1；敲碎 -1、同时喝两杯 +1、被魅惑命中 +1；上限 2 杯 */
  function needCups(si) {
    const s = B.seats[si];
    if (!s) return 0;
    const e = B.effect[s.id] || {};
    let n = 1 + (e.doublecup ? 1 : 0) + (e.charmHit ? 1 : 0) - (e.smash ? 1 : 0);
    return Math.max(0, Math.min(2, n));   /* 每人每轮最多喝 2 杯 */
  }
  /* 杯数构成（给前端显示「为什么是 N 杯」） */
  function needBreakdown(si) {
    const s = B.seats[si];
    if (!s) return null;
    const e = B.effect[s.id] || {};
    const out = { base: 1 };
    if (e.doublecup) out.doublecup = 1;
    if (e.charmHit) out.charm = 1;
    if (e.smash) out.smash = -1;
    out.total = needCups(si);
    return out;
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

  /* ---------- 酒吧道具效果辅助 ---------- */
  function hasMod(k) {
    if (k === 'candy') return B.candyUntil > 0 && B.round <= B.candyUntil;
    return !!(B.mods && B.mods[k]);
  }
  /* 某杯酒实际喝下的度数：基础值 + 冰（1→5, 5→9）+ 蟑螂命中（5+数量） */
  function cupDrinkValue(di) {
    const d = B.drinks[di]; if (!d) return 0;
    let v = Number(d.value) || 0;
    /* 薄荷糖：买下那一刻已经把这杯的点数掷成 1 / 5 / 9 / -3 中的一个（d.value 已改） */
    if (hasMod('ice')) {
      if (v === 1) v = 5; else if (v === 5) v = 9;
    }
    /* 蛇草水：度数不变、但喝下时 50% 减相应度数 / 50% 加相应度数（翻面在喝到时才定） */
    if (hasMod('snake')) {
      const flip = B.snakeFlip && B.snakeFlip[di] != null ? B.snakeFlip[di] : 1;
      v = flip < 0 ? -v : v;
    }
    /* 蟑螂命中：这杯被标了 roachBonus 就按 5 + 数量 记（不论是否被冰改过） */
    if (d.roachBonus != null) v = 5 + Math.min(ROACH_MAX, d.roachBonus);
    return v;
  }
  /* 蛇草水翻面：这杯第一次被喝到时定下 +/-（一回合内只翻一次） */
  function snakeRoll(di) {
    if (!hasMod('snake')) return;
    if (B.snakeFlip[di] == null) B.snakeFlip[di] = (Math.random() < 0.5 ? -1 : 1);
  }
  /* 杯面度数：不含蟑螂加成的面值（用于金币/展示，与“喝下去的量”区分） */
  function cupFaceValue(di) {
    const d = B.drinks[di]; if (!d) return 0;
    let v = Number(d.value) || 0;
    if (hasMod('ice')) { if (v === 1) v = 5; else if (v === 5) v = 9; }
    return v;
  }
  /* 座位最终醉酒值（本轮喝下的酒；冰/蟑螂会改变实际度数） */
  function roundDrunkOf(si) {
    let sum = 0;
    (B.picked[si] || []).forEach(function (di) {
      const v = cupDrinkValue(di);
      sum += Math.max(0, v);   /* 蛇草水翻成负的度数不扣醉意，按 0 计 */
    });
    return sum;
  }
  /* 醉酒值与酒量上限都不允许为负（最低 0） */
  function clampSeats() {
    for (let i = 0; i < 2; i++) {
      const s = B.seats[i]; if (!s) continue;
      if (!(s.drunk >= 0)) s.drunk = 0;
      if (!(s.deathLimit >= 0)) s.deathLimit = 0;
    }
  }
  function drunkOf(si) {
    const s = B.seats[si];
    if (!s) return 0;
    return roundDrunkOf(si);
  }

  /* 薄荷糖：把手头所有没被敲碎的杯子的度数掷成 1 / 5 / 9 / -3 随机一个 */
  function rerollCandyValues() {
    B.drinks.forEach(function (d) {
      if (d.smashed) return;
      const rv = [-3, 1, 5, 9][Math.floor(Math.random() * 4)];
      d.value = rv; d.candyShow = undefined;
      d.type = rv === -3 ? '白开水·随机' : (rv === 1 ? '淡酒' : (rv === 5 ? '烈酒' : '恶魔酒'));
    });
  }

  /* ---------- 道具：放到桌上（买下即用），以及效果应用 ---------- */
  function addRoundItem(id, u) {
    const item = SHOP_MAP[id]; if (!item) return null;
    const si = seatOf(u.id);
    const rec = { id: id, by: si, byName: nameOf(u), at: now() };
    B.roundItems.push(rec);
    return rec;
  }
  /* 道具生效：作用于当前这一回合，clearRoundFlags 时自动清空 */
  function applyItemEffect(id, si) {
    const u = B.seats[si];
    if (id === 'sausage') {
      /* 玉米肠：全场双方度数 -10（至少 0），死亡线上限 -5 */
      for (let i = 0; i < 2; i++) if (B.seats[i]) {
        B.seats[i].drunk = Math.max(0, B.seats[i].drunk - 10);
        B.seats[i].deathLimit = Math.max(0, B.seats[i].deathLimit - 5);
      }
      B.mods.sausage = { by: si };
      log(nameOf(u) + ' 吃下玉米肠：双方度数 -10，死亡线上限 -5。');
    } else if (id === 'ice') {
      B.mods.ice = { by: si };
      log(nameOf(u) + ' 摆上冰块：本回合 1 度酒变 5 度，5 度酒变 9 度。');
    } else if (id === 'ss') {
      B.mods.ss = { by: si };
      log(nameOf(u) + ' 发动数论：本回合全场可见所有酒的度数。');
    } else if (id === 'chicken') {
      /* 下回合不许出牌：炸鸡是买来喂对方的，禁的是对手 */
      const targetSeat = 1 - si;
      if (B.seats[targetSeat]) B.nextBan[B.seats[targetSeat].id] = true;
      log(nameOf(u) + ' 请对方吃炸鸡：下回合 ' + (B.seats[targetSeat] ? B.seats[targetSeat].name : '对方') + ' 无法出牌。');
    } else if (id === 'candy') {
      /* 全场进入随机效果：所有酒杯点数随机（1/5/9/-3），所有酒诡卡效果随机 */
      B.candyUntil = B.round;   /* 只作用于当前这一回合 */
      rerollCandyValues();
      log(nameOf(u) + ' 吃下薄荷糖：全场进入随机效果，酒杯点数与酒诡卡效果全部随机！');
    } else if (id === 'roach') {
      if (!B.roach) B.roach = { count: 0, since: B.round };
      /* 买入当回合立刻多 1 只，并且从这一回合起按回合递增 */
      if (B.roachSeen < B.round) { B.roach.count += 1; B.roachSeen = B.round; }
      log(nameOf(u) + ' 放出蟑螂：现在桌上有 ' + B.roach.count + ' 只，每回合还会多一只。');
    } else if (id === 'snake') {
      /* 蛇草水：全场所有酒变成蛇草水，度数不变；喝下时 50% 减 / 50% 加相应度数 */
      B.mods.snake = { by: si };
      B.snakeFlip = {};
      log(nameOf(u) + ' 摆上蛇草水：全场酒都变成了蛇草水（度数不变，喝下时随机加减）。');
    } else if (id === 'milk') {
      /* 清除全场道具：桌上道具全清（含蟑螂），所有道具带来的本回合效果一并撤销 */
      B.roundItems = [];
      B.roach = null; B.roachSeen = 0; B.nextBan = {}; B.banActive = {}; B.candyUntil = 0; B.snakeFlip = {};
      B.mods = { milk: { by: si } };
      /* 薄荷糖随机化过的杯，记录在 candyShow 里；清场时撤掉标记（类型文本保持原样，避免乱码式“恢复”） */
      B.drinks.forEach(function (d) { d.candyShow = undefined; });
      B.effect[B.seats[si].id] = B.effect[B.seats[si].id] || {};
      B.effect[B.seats[si].id].noCharm = true;
      log(nameOf(u) + ' 喝下牛奶：清除了全场道具，本轮不再被魅惑。');
    }
  }

  function resolveReveal() {
    B.phase = 'reveal';
    B.lastRound = B.round;
    const sel = B.selector, drk = drinker();
    const a = Math.max(0, drunkOf(sel)), b = Math.max(0, drunkOf(drk));
    const drinkList = B.drinks.map(function (d, i) {
      let takenBy = -1;
      for (let si = 0; si < 2; si++) if ((B.picked[si] || []).indexOf(i) !== -1) takenBy = si;
      let rv = cupDrinkValue(i);
      let rt = d.type;
      if (hasMod('candy') && !d.smashed) rt = rv === -3 ? '天使·白开水' : (rv === 1 ? '淡酒' : (rv === 5 ? '烈酒' : '恶魔酒'));
      else if (hasMod('snake') && !d.smashed) rt = '蛇草水';
      return { value: d.smashed ? 0 : d.value, type: rt, smashed: !!d.smashed, takenBy: takenBy,
               real: (d.smashed ? 0 : rv) };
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
    /* 金币：本轮选酒方按三杯实际点数之和获得（冰/薄荷糖改写后的面值，蟑螂加成不计，敲碎的杯计 0） */
    const selectSum = B.drinks.reduce(function (t, d, i) {
      if (d.smashed) return t;
      return t + Math.max(0, cupFaceValue(i));
    }, 0);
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
    clampSeats();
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
    delete B.viewers[u.id];   /* 上桌后不再是观众视角 */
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
    B.roundItems = []; B.nextBan = {}; B.banActive = {}; B.roach = null; B.roachSeen = 0; B.mods = {}; B.candyUntil = 0; B.snakeFlip = {}; B.readyGo = {};
    log('对局开始！');
    beginRound();
  }

  function reroll(u) {
    refresh();
    if (B.phase !== 'selecting') throw httpError(400, '现在不是选酒阶段。');
    if (seatOf(u.id) !== B.selector) throw httpError(400, '只有本轮选酒方能换酒。');
    B.drinks = makeDrinks();
    if (hasMod('candy')) rerollCandyValues();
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
    if (hasMod('candy')) rerollCandyValues();
    log(B.seats[B.selector].name + ' 选定了这组酒，进入打牌环节。');
  }
  /* 双方都点「喝酒」→ 才结束打牌环节进入喝酒（一方点了只是准备，继续打牌） */
  function goDrink(u) {
    refresh();
    if (B.phase !== 'cards') throw httpError(400, '现在不是打牌环节。');
    const si = seatOf(u.id);
    if (si === -1) throw httpError(400, '只有桌上的玩家能喊喝。');
    if (B.readyGo[u.id]) throw httpError(400, '你已经喊过「喝」了，等对方也喊喝。');
    B.readyGo[u.id] = true;
    const both = seatFull() && B.readyGo[B.seats[0].id] && B.readyGo[B.seats[1].id];
    if (!both) {
      log(B.seats[si].name + ' 喊了一声「喝」，等对方也喊喝才开喝。');
      return;
    }
    B.phase = 'drinking';
    log('双方都喊了「喝」，进入喝酒环节。');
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
    snakeRoll(drinkIdx);   /* 蛇草水：喝到时才翻面（50% 加 / 50% 减） */
    /* 蟑螂：只要这一杯基础值正好是 5 度，就触发 5 + 蟑螂数量，蟑螂随即消散 */
    if (B.roach && B.roach.count > 0) {
      const d = B.drinks[drinkIdx];
      if (d && !d.smashed && Number(d.value) === 5) {   /* 薄荷糖时 d.value 已是随机后的点数 */
        d.roachBonus = Math.min(ROACH_MAX, B.roach.count);   /* 最多 5+2=7，避免爆表 */
        B.mods.hit5 = { seat: si, count: B.roach.count };
        log('蟑螂发作了！' + B.seats[si].name + ' 喝到 5 度酒，额外多喝 ' + d.roachBonus + ' 点，蟑螂散了。');
        B.roach = null; B.roachSeen = 0;
      }
    }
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

    /* 炸鸡：下回合不许出牌 */
    if ((B.banActive && B.banActive[uid]) || B.nextBan[uid]) throw httpError(400, '你被炸鸡噎住了，本回合不能出牌。');
    /* 薄荷糖：所有酒诡卡效果随机，你不知道打出去的是什么（原牌效果不执行，换成随机的一种） */
    let playKey = key, candyRandom = false;
    if (hasMod('candy')) {
      playKey = CANDY_EFFECTS[Math.floor(Math.random() * CANDY_EFFECTS.length)];
      candyRandom = true;
    }
    /* 是否需要为实际生效的牌选一杯：普通情况用玩家点的那杯；薄荷糖随机改变时随机挑一杯还能用的 */
    const needPlayT = !!NEED_TARGET[playKey] || (candyRandom && playKey === 'peek');
    let useTarget = target;
    if (!candyRandom) {
      if (needT) {
        if (!Number.isInteger(target) || target < 0 || target >= B.drinks.length) throw httpError(400, '请选择一杯酒。');
        if (key === 'smash' && takenCup(target) !== -1) throw httpError(400, '这杯已经被喝掉了。');
      }
    }
    if (candyRandom && needPlayT) {
      /* 薄荷糖：随机挑一杯还能用的（玩家点的那杯只是一半概率保留） */
      const usable = B.drinks.map(function (d, i) { return (d.smashed || takenCup(i) !== -1) ? -1 : i; }).filter(function (i) { return i !== -1; });
      const pref = (Number.isInteger(target) && target >= 0 && target < B.drinks.length && !B.drinks[target].smashed) ? target : -1;
      if (pref !== -1 && Math.random() < 0.5) useTarget = pref;
      else useTarget = usable.length ? usable[Math.floor(Math.random() * usable.length)] : -1;
      if (useTarget === -1) useTarget = -1;
    }
    if (!candyRandom && needT && (useTarget === undefined || !Number.isInteger(useTarget) || useTarget < 0 || useTarget >= B.drinks.length)) {
      throw httpError(400, '请选择一杯酒。');
    }
    const tOpen = (useTarget !== undefined && useTarget !== null && Number.isInteger(useTarget) && useTarget >= 0 && useTarget < B.drinks.length) ? useTarget : -1;

    if (playKey === 'peek') {
      if (tOpen !== -1) {
        B.peeks[uid] = B.peeks[uid] || [];
        if (B.peeks[uid].indexOf(tOpen) === -1) B.peeks[uid].push(tOpen);
      }
      log(nameOf(u) + ' 查验了一杯酒。');
    } else if (playKey === 'smash') {
      if (tOpen !== -1) {
        B.drinks[tOpen].value = 0; B.drinks[tOpen].type = '已敲碎'; B.drinks[tOpen].smashed = true;
        B.effect[uid] = B.effect[uid] || {}; B.effect[uid].smash = true;
        log(nameOf(u) + ' 敲碎了第 ' + (tOpen + 1) + ' 杯，本轮跳过不喝。');
      }
    } else if (playKey === 'lower') {
      B.seats[si].drunk = Math.max(0, B.seats[si].drunk - 5);
      B.seats[si].deathLimit = Math.max(0, B.seats[si].deathLimit - 3);
      log(nameOf(u) + ' 饮下醒酒汤：-5 醉意，死亡线降为 ' + B.seats[si].deathLimit + '。');
    } else if (playKey === 'angel') {
      let result = Number(b && b.result);
      if (result !== -3 && result !== 9) {
        if (candyRandom) result = Math.random() < 0.5 ? -3 : 9;
        else throw httpError(400, '天使恶魔需要确定结果。');
      }
      if (tOpen !== -1) {
        B.drinks[tOpen].value = result;
        B.drinks[tOpen].type = result === -3 ? '天使·白开水' : '恶魔酒';
        B.drinks[tOpen].smashed = false;
        log(nameOf(u) + ' 转动命运之轮：第 ' + (tOpen + 1) + ' 杯变成 ' + result + ' 度' + (result === -3 ? '（白开水）' : '（恶魔酒）') + '。');
      }
    } else if (playKey === 'doublecup') {
      B.effect[uid] = B.effect[uid] || {}; B.effect[uid].doublecup = true;
      log(nameOf(u) + ' 豪饮一口：本轮自己要喝两杯。');
    } else if (playKey === 'charm') {
      const other = 1 - si;
      const otherEff = B.effect[B.seats[other] && B.seats[other].id] || {};
      const milkLock = hasMod('milk');
      const hit = Math.random() < 0.5 && !otherEff.noCharm && !milkLock;
      B.effect[uid] = B.effect[uid] || {}; B.effect[uid].charmUsed = true;
      if (hit && B.seats[other]) {
        B.effect[B.seats[other].id] = B.effect[B.seats[other].id] || {};
        B.effect[B.seats[other].id].charmHit = true;
      }
      if (milkLock) log(nameOf(u) + ' 尝试魅惑：牛奶镇场，魅惑无效。');
      else log(nameOf(u) + ' 施展魅惑：' + (hit ? B.seats[other].name + ' 被蛊惑，要多喝一杯！' : B.seats[other].name + ' 识破了魅惑。'));
    } else if (playKey === 'grab') {
      /* 抢酒：用的人「下回合」先喝；两人都用 → 按原来顺序（1 - 选酒方） */
      B.grabBy[uid] = true;
      const bothGrabbed = seatFull() && B.grabBy[B.seats[0].id] && B.grabBy[B.seats[1].id];
      if (bothGrabbed) {
        B.nextGrabSeat = null;
        log(nameOf(u) + ' 抢酒：双方都抢酒，下回合按原来顺序先喝。');
      } else {
        B.nextGrabSeat = si;
        log(nameOf(u) + ' 抢酒：下回合自己先喝！');
      }
    } else if (playKey === 'doubleval') {
      if (tOpen !== -1) {
        B.drinks[tOpen].value *= 2;
        B.drinks[tOpen].type = '烈焰·' + B.drinks[tOpen].type;
        log(nameOf(u) + ' 让第 ' + (tOpen + 1) + ' 杯度数翻倍。');
      }
    } else {
      throw httpError(400, '未知的酒诡卡。');
    }
    if (candyRandom) log(nameOf(u) + ' 的薄荷糖发作：这张牌实际变成了「' + (CARD_LABEL[playKey] || playKey) + '」。');

    hand.splice(hi, 1);
    B.hands[uid] = hand;
    /* 魅惑：立刻结束打牌环节，进入喝酒（牛奶在场时无法施魅惑） */
    if (playKey === 'charm' && hasMod('milk')) {
      log('牛奶镇场，魅惑无效。');
    } else if (playKey === 'charm') {
      B.phase = 'drinking';
      log('魅惑生效，直接进入喝酒环节。');
    }
    /* 双方都敲碎：本轮无人需要喝，直接结算进下一回合 */
    if (B.phase === 'cards' && needCups(0) === 0 && needCups(1) === 0) {
      log('两人都敲碎了酒杯，本轮无人喝酒，直接结算。');
      resolveReveal();
    }
  }

  /* ---------- 买道具：只在出牌阶段、且必须在桌上；买下立刻上桌并当轮生效 ---------- */
  function buyItem(u, itemId) {
    refresh();
    if (B.phase !== 'cards') throw httpError(400, '现在不是出牌阶段，道具商店未开放。');
    const si = seatOf(u.id);
    if (si === -1) throw httpError(400, '只有桌上的玩家才能购买道具。');
    const item = SHOP_MAP[String(itemId || '')];
    if (!item) throw httpError(400, '道具不存在。');
    const a = barAccount(u.id);
    if ((Number(a.coins) || 0) < item.price) throw httpError(400, '金币不足。');
    /* 薄荷糖在场时：先强制随机再继续；其它道具不做额外限制 */
    a.coins -= item.price; a.bought = (a.bought || 0) + 1; save();
    addRoundItem(item.id, u);
    log(nameOf(u) + ' 购买「' + item.name + '」并摆上桌（-' + item.price + ' 金币）。');
    applyItemEffect(item.id, si);
  }
  /* ---------- 使用桌上道具（已买下的道具可点击使用） ---------- */
  function useItem(u, itemId) {
    refresh();
    if (B.phase !== 'cards') throw httpError(400, '现在不是出牌阶段，不能使用道具。');
    const si = seatOf(u.id);
    if (si === -1) throw httpError(400, '只有桌上的玩家才能使用道具。');
    const idx = B.roundItems.find(function (it) { return it.id === String(itemId || '') && it.by === si; });
    if (idx === undefined) throw httpError(400, '桌上没有你放下的这件道具。');
    applyItemEffect(String(itemId), si);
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
    B.roundItems = []; B.nextBan = {}; B.banActive = {}; B.roach = null; B.roachSeen = 0; B.mods = {}; B.candyUntil = 0; B.snakeFlip = {}; B.readyGo = {};
    beginRound();
    log('再来一局！');
  }

  /* 观众选观战视角：seat 0/1 指定，null 取消（退出观战视角） */
  function setView(u, seat) {
    if (seat === null || seat === undefined || seat === '' || seat === -1) { delete B.viewers[u.id]; return; }
    const n = Number(seat);
    if (n !== 0 && n !== 1) throw httpError(400, '观战视角不合法。');
    if (B.seats[n]) B.viewers[u.id] = n; else delete B.viewers[u.id];
  }
  /* 观众实际观战的座位：自己选过的优先；否则默认 0 号座（上桌）；都不在座则 null */
  function viewSeatOf(uid) {
    const chosen = B.viewers[uid];
    if ((chosen === 0 || chosen === 1) && B.seats[chosen]) return chosen;
    if (B.seats[0]) return 0;
    if (B.seats[1]) return 1;
    return null;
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
      case 'setView': setView(u, b && b.seat); break;
      case 'pick': pick(u, Number(b.drink)); break;
      case 'card': useCard(u, b); break;
      case 'buyItem': buyItem(u, b && b.item); break;
      case 'useItem': useItem(u, b && b.item); break;
      case 'next': nextRound(u); break;
      case 'restart': restart(u); break;
      default: throw httpError(400, '未知操作。');
    }
  }

  /* ---------- 视图：按 uid 裁剪信息（只有当事人看得到自己的牌与查验） ---------- */
  function opponentArt(uid, other) {
    if (uid === other) return {};
    /* 观众/旁听也能看到座位上玩家的立绘 */
    const user = deps.DB.users.find(u => u.id === other);
    if (!user || user.banned || user.status !== 'approved') return { avatar: null };
    return { portrait: user.portrait || null, portraitMasks: Array.isArray(user.masks?.portrait) ? user.masks.portrait.slice(0,30) : [] };
  }
  function view(uid) {
    refresh();
    const si = seatOf(uid);
    const seated = si !== -1;
    const inGame = seated && playing();
    /* 观众/旁听在 playing() 期间也走「游戏中」视角（按观战座位），只是看不到手牌 */
    const inPlaying = playing();
    const seatView = B.seats.map(function (s) {
      if (!s) return null;
      const a = barAccount(s.id);
      return {
        id: s.id, name: s.name, avatar: s.avatar, drunk: s.drunk,
        deathLimit: s.deathLimit, me: s.id === uid,
        bar: { level: a.level, xp: a.xp, nextXp: xpToNext(a.level), coins: a.coins, limit: a.limit, games: a.games, wins: a.wins },
        ...opponentArt(uid, s.id),
        /* 观众也能看到座位玩家立绘（未上桌时观众在没座位视角下不会拿到，故这里直接给） */
        portrait: (s.id !== uid) ? (function () {
          const u = deps.DB.users.find(x => x.id === s.id);
          if (!u || u.banned || u.status !== 'approved') return null;
          return u.portrait || null;
        })() : null,
        portraitMasks: (s.id !== uid) ? (function () {
          const u = deps.DB.users.find(x => x.id === s.id);
          return (u && !u.banned && u.status === 'approved' && Array.isArray(u.masks?.portrait)) ? u.masks.portrait.slice(0, 30) : [];
        })() : []
      };
    });
    const peekList = (inGame && (B.peeks[uid] || [])) || [];
    /* 观众/旁听：可自选观战座位视角（看该座位玩家的杯值/状态），但看不到任何人的手牌 */
    const isSeat = si !== -1;
    const vs = isSeat ? null : viewSeatOf(uid);        /* 观众观战的座位号（或 null） */
    const vsId = (vs === 0 || vs === 1) && B.seats[vs] ? B.seats[vs].id : null;
    const viewPeekList = (!isSeat && inGame && vsId) ? (B.peeks[vsId] || []) : peekList;
    /* 喝酒过程中：自己喝的杯自己可见；对方喝的杯要等两人都喝过才亮牌（数论在场则全场可见）；
       观众按所观战座位的人的视角（自己喝的那杯可见，其它仍按规则） */
    const bothDrank = (B.picked[0] || []).length > 0 && (B.picked[1] || []).length > 0;
    const viewerSeat = isSeat ? si : vs;
    const candied = (inPlaying || inGame) && hasMod('candy'); /* 薄荷糖：度数随机（不泄露真实值） */
    const showAll = (inPlaying || inGame) && hasMod('ss') && !candied;   /* 数论：显示所有度数（薄荷糖时一律随机显示） */
    const cups = B.drinks.map(function (d, i) {
      let takenBy = -1;
      for (let s = 0; s < 2; s++) if ((B.picked[s] || []).indexOf(i) !== -1) takenBy = s;
      const mine = (inPlaying || inGame) && takenBy === viewerSeat;
      const revealed = B.phase === 'reveal' || viewPeekList.indexOf(i) !== -1 || showAll ||
        ((inPlaying || inGame) && B.phase === 'selecting' && (viewerSeat === B.selector)) || (B.phase === 'over' && !!B.reveal) ||
        (takenBy !== -1 && (mine || bothDrank));
      let val = null, typ = '?';
      const snakeOn = inGame && hasMod('snake') && !d.smashed;
      if (d.smashed) { val = 0; typ = '已敲碎'; }
      else if (snakeOn && !candied) {
        /* 蛇草水：全场酒都变了，度数还是原来的（没喝到/没亮牌时仍是 ?，亮牌后看到度数） */
        if (revealed) {
          if (B.phase === 'reveal') { val = cupDrinkValue(i); typ = '蛇草水'; }
          else { val = cupFaceValue(i); typ = '蛇草水'; }
        } else { typ = '蛇草水'; }
      }
      else if (revealed) {
        if (candied) {
          val = Number(d.value);
          typ = val === -3 ? '白开水·随机' : (val === 1 ? '淡酒' : (val === 5 ? '烈酒' : '恶魔酒'));
        } else if (B.phase === 'reveal') {
          val = cupDrinkValue(i);   /* 亮牌才显示实际喝下的量（含蟑螂加成） */
          typ = d.type;
        } else {
          val = cupFaceValue(i);    /* 喝之前只亮杯面（冰改过），蟑螂加成要等揭晓 */
          typ = d.type;
        }
      }
      return { index: i, takenBy: takenBy, smashed: !!d.smashed, value: val, type: typ };
    });
    /* 观众看不到任何人的手牌；只有自己上桌时才下发自己的手牌 */
    /* 手牌：自己上桌时看自己的；观众按观战座位看「那位玩家」的手牌（纯展示，不能操作） */
    const handUid = seated ? uid : vsId;
    const hand = handUid ? (B.hands[handUid] || []).map(function (k) {
      return { key: k, label: CARD_LABEL[k], needTarget: !!NEED_TARGET[k] };
    }) : [];
    const cur = B.phase === 'drinking' ? currentDrinker() : -1;
    return {
      phase: B.phase, round: B.round,
      /* 账号酒吧状态：只要登入就下发（未上桌 / 旁听 / 观战都显示真实等级与金币） */
      bar: (() => { const a = barAccount(uid); return { level:a.level, xp:a.xp, nextXp:xpToNext(a.level), coins:a.coins, games:a.games, wins:a.wins, rounds:a.rounds, limit:a.limit }; })(),
      shop: (function () { const a = barAccount(uid); return { items: SHOP_ITEMS, coins: a.coins, owned: [] }; })(),
      /* 商店入口仅在出牌阶段（cards）对桌上玩家开放 */
      shopOpen: seated && B.phase === 'cards',
      tableItems: (B.roundItems || []).map(function (it) {
        const info = SHOP_MAP[it.id] || {};
        return { id: it.id, name: info.name || it.id, img: info.img || '', desc: info.desc || '',
                 by: it.by, byName: it.byName, mine: it.by === si, permanent: !!it.permanent || it.id === 'roach' };
      }),
      effects: {
        candy: !!hasMod('candy'), ice: !!hasMod('ice'), ss: !!hasMod('ss'),
        milk: !!hasMod('milk'), sausage: !!hasMod('sausage'), snake: !!hasMod('snake'),
        roach: B.roach ? B.roach.count : 0,
        nextBan: !!(B.seats[si] && (B.nextBan[B.seats[si].id] || (B.banActive && B.banActive[B.seats[si].id]))),
        hit5: B.mods.hit5 ? { seat: B.mods.hit5.seat, count: B.mods.hit5.count } : null
      },
      seats: seatView, mySeat: si,
      watchSeat: vs === 0 || vs === 1 ? vs : null,
      watchName: vsId && B.seats[vs] ? B.seats[vs].name : null,
      readyGo: { mine: seated ? !!B.readyGo[uid] : false,
                 other: seated && B.seats[1 - si] ? !!B.readyGo[B.seats[1 - si].id] : false },
      selector: B.selector, drinker: drinker(),
      cups: cups,
      death: DEATH_LIMIT, overdrinkMargin: OVERDRINK_MARGIN,
      need: [needCups(0), needCups(1)],
      needDetail: [needBreakdown(0), needBreakdown(1)],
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
        go: seated && B.phase === 'cards' && !B.readyGo[uid],
        pick: seated && B.phase === 'drinking' && cur === si,
        watch: !seated && !!seatFull(),
        buy: seated && B.phase === 'cards',
        playCard: seated && B.phase === 'cards' && !(B.banActive && B.banActive[uid]) && !B.nextBan[uid],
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
    save();
    sendJSON(res, 200, { ok: true, items: SHOP_ITEMS, coins: a.coins, owned: [] });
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
  /* ---------- 摇人：在 QQ 群里喊「[xxx]邀请您上酒吧喝酒」 ---------- */
  route('GET', /^\/api\/bar\/shake$/, async (req, res) => {
    const u = sessionUser(req);
    sendJSON(res, 200, { retryAfter: barShakeRemainSec(u && u.id) });
  });
  route('POST', /^\/api\/bar\/shake$/, async (req, res) => {
    const u = sessionUser(req);
    if (!u) throw httpError(401, '请先登入怪啖论坛。');
    if (u.status !== 'approved') throw httpError(403, '账号审核中，通过审核后才能摇人。');
    const remain = barShakeRemainSec(u.id);
    if (remain > 0) throw httpError(429, '摇人太频繁啦，' + remain + ' 秒后再试。');
    if (typeof milkySendGroup !== 'function') throw httpError(503, '摇人功能暂不可用。');
    const who = String(u.nickname || u.playerName || '有人').slice(0, 16);
    try {
      await milkySendGroup(BAR_SHAKE_GROUP_ID, '[' + who + ']邀请您上酒吧喝酒');
    } catch (err) {
      throw httpError(502, '摇人失败：' + (err && err.message ? err.message : '联系不上穷奇'));
    }
    barShakeLast.set(u.id, Date.now());
    sendJSON(res, 200, { ok: true, retryAfter: Math.floor(BAR_SHAKE_CD_MS / 1000) });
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
