/* 怪啖论坛 · 酒吧「酒诡」双人 PVP（页面 /bar.html，接口 /api/bar/*）
 * 玩法取自《酒鬼女神的酒诡》的三杯盲选拼酒，改为真人双人对战：
 *  - 唯一房间：两人上桌（上桌/下桌），其余玩家旁听；关页即离席。
 *  - 每轮：选酒方选定一组酒（OK 确认 / NO 换一组），先喝方先从三杯里挑一杯喝，
 *    选酒方再从剩下两杯挑一杯喝；喝下即累加醉酒值，达到死亡线者「吐」。
 *  - 轮换：第 1 轮上桌选酒、下桌先喝；每轮交换，下一轮下桌选酒、上桌先喝。
 *  - 酒诡卡：查验/翻倍/砸杯/逼喝/醒酒，醉酒值越高解锁越强效果（越醉越强）。
 *  - 判定：一方醉酒值≥上限出局判负；双方同时≥上限为平局重开本轮；
 *    把对方灌到超出上限 10 点及以上为「超醉」。
 * 状态在内存，重启清空；不使用 ws，进度走论坛现有 SSE（broadcastTo）。
 */
'use strict';

module.exports = function installBar(deps) {
  const { route, sessionUser, httpError, sendJSON, readJSON, broadcastTo } = deps;

  const BAR_MAX_SEATS = 2;
  const DEATH_LIMIT = 20;          /* 死亡线：醉酒值达到即出局 */
  const OVERDRINK_MARGIN = 10;     /* 超醉：超出死亡线 10 点及以上 */
  const GRACE_MS = 10000;
  const SEEN_MS = 10000;
  const REVEAL_MS = 5200;          /* 亮牌停留时长，前端据此自动进入下一轮 */
  const cards = ['peek', 'double', 'smash', 'force', 'sober'];
  const CARD_LABEL = { peek: '查验', double: '恶魔的祝福', smash: '破局', force: '迷乱之铃', sober: '醒酒' };

  const watchers = new Set();      /* 在 bar 页面的 uid */
  const presence = new Map();      /* uid -> SSE 连接计数 */
  const goneAt = new Map();        /* uid -> 离开时刻 */

  const B = {
    phase: 'waiting', round: 0,
    seats: [null, null],           /* [上桌, 下桌]，元素为玩家对象或 null */
    members: [],                   /* 在场所有人（含旁听） */
    selector: 0,                   /* 本轮选酒方座位号：0 上桌 / 1 下桌 */
    drinks: [],                    /* 本轮三杯 [{id, value, type}] */
    picked: {},                    /* {seatIndex: drinkIndex} 选择记录 */
    reveal: null,                  /* 亮牌结算数据 */
    hands: {},                     /* {uid: [cardKey,...]} 手牌 */
    usedCards: {},                 /* {uid: true} 本轮是否已用牌 */
    extra: {},                     /* {uid: [{kind,value}]} 本轮卡牌对醉酒值的临时增减 */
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
  function playing() { return B.phase === 'selecting' || B.phase === 'drinking' || B.phase === 'reveal'; }

  /* 三杯酒：度数 1~9 随机，保证至少有一杯「安全」(1~3) 和一点风险。
     外加 type 仅用于显示文案，不影响数值。 */
  function makeDrinks() {
    const arr = [];
    for (let i = 0; i < 3; i++) {
      const value = 1 + Math.floor(Math.random() * 9);
      arr.push({ id: i, value: value, type: value <= 3 ? '淡酒' : (value <= 6 ? '烈酒' : '地狱酒') });
    }
    /* 洗乱顺序，避免固定三杯强弱位置 */
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    arr.forEach((d, i) => { d.id = i; });
    return arr;
  }

  function refresh() {
    const t = now();
    const keep = B.members.filter(function (m) { return isOnline(m, t); });
    let changed = keep.length !== B.members.length;
    if (changed) B.members = keep;
    /* 对局中离线按弃权处理：直接判对方胜 */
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
      /* 等待阶段有人离开，空出座位 */
      for (let i = 0; i < B.seats.length; i++) {
        const s = B.seats[i];
        if (s && !B.members.some(function (m) { return m.id === s.id; })) { B.seats[i] = null; }
      }
    }
    return changed;
  }

  function resetRoom() {
    B.phase = 'waiting'; B.round = 0; B.selector = 0;
    B.drinks = []; B.picked = {}; B.reveal = null;
    B.hands = {}; B.usedCards = {}; B.extra = {};
    B.winner = null; B.lastRound = 0;
    B.seats = [null, null];
    log('房间已重置，等待两位玩家上桌。');
  }

  function endGame(winSeat, reason, overdrink) {
    const loser = B.seats[1 - winSeat];
    B.winner = { seat: winSeat, reason: reason, overdrink: !!overdrink, loserName: loser ? loser.name : '' };
    B.phase = 'over';
    log(B.seats[winSeat].name + ' 获胜：' + reason);
  }

  function beginRound() {
    B.round += 1;
    B.selector = (B.round - 1) % 2;   /* 第1轮上桌(0)选酒，之后交替 */
    B.drinks = makeDrinks();
    B.picked = {}; B.reveal = null;
    B.usedCards = {}; B.extra = {};
    /* 每人每轮抽 1 张酒诡卡 */
    for (let i = 0; i < 2; i++) {
      const s = B.seats[i];
      if (s) B.hands[s.id] = [cards[Math.floor(Math.random() * cards.length)]];
    }
    B.phase = 'selecting';
    log('第 ' + B.round + ' 轮：' + B.seats[B.selector].name + ' 选酒，' + B.seats[1 - B.selector].name + ' 先喝。');
  }

  function drinker() { return 1 - B.selector; }

  /* 把座位最终的醉酒值算出来（含卡牌临时增减） */
  function drunkOf(seatIdx) {
    const s = B.seats[seatIdx];
    if (!s) return 0;
    let sum = 0;
    const idx = B.picked[seatIdx];
    if (idx != null && B.drinks[idx]) sum += B.drinks[idx].value;
    (B.extra[s.id] || []).forEach(function (e) { sum += e.value; });
    return sum;
  }

  function resolveReveal() {
    B.phase = 'reveal';
    B.lastRound = B.round;
    const sel = B.selector, drk = drinker();
    const a = Math.max(0, drunkOf(sel)), b = Math.max(0, drunkOf(drk));
    B.reveal = {
      at: now(),
      selector: sel, drinker: drk,
      values: [a, b],
      drinks: B.drinks.map(function (d, i) {
        return { value: d.value, type: d.type, takenBy: (B.picked[0] === i ? 0 : (B.picked[1] === i ? 1 : -1)) };
      })
    };
    /* 累加到玩家醉酒值 */
    B.seats[sel].drunk += a;
    B.seats[drk].drunk += b;
    B.reveal.totals = [B.seats[0].drunk, B.seats[1].drunk];

    const over0 = B.seats[0].drunk >= DEATH_LIMIT + OVERDRINK_MARGIN;
    const over1 = B.seats[1].drunk >= DEATH_LIMIT + OVERDRINK_MARGIN;
    const dead0 = B.seats[0].drunk >= DEATH_LIMIT;
    const dead1 = B.seats[1].drunk >= DEATH_LIMIT;

    if (dead0 && dead1) {
      /* 平局：双方醉酒值归零，重开本轮（同一选酒方） */
      B.seats[0].drunk = 0; B.seats[1].drunk = 0;
      B.reveal.tie = true;
      log('两人同时喝到死亡线，平局！醉酒值清零，重开本轮。');
      return;
    }
    if (dead0 && !dead1) {
      endGame(1, '对方喝到 ' + B.seats[0].drunk + ' 点，超过死亡线 ' + DEATH_LIMIT + '，吐魂出局。', over0);
      return;
    }
    if (dead1 && !dead0) {
      endGame(0, '对方喝到 ' + B.seats[1].drunk + ' 点，超过死亡线 ' + DEATH_LIMIT + '，吐魂出局。', over1);
      return;
    }
    log('第 ' + B.round + ' 轮结算：上桌 ' + B.seats[0].drunk + ' 点，下桌 ' + B.seats[1].drunk + ' 点。');
  }

  function nextAfterReveal() {
    if (B.phase !== 'reveal') return;
    if (B.reveal && B.reveal.tie) {
      /* 平局重开本轮：回到选酒阶段，保持同一选酒方 */
      B.drinks = makeDrinks(); B.picked = {}; B.usedCards = {}; B.extra = {};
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
    B.seats[seatIdx] = { id: u.id, name: nameOf(u), avatar: u.avatar || null, drunk: 0 };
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
    B.round = 0; B.winner = null;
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
  function confirmDrinks(u) {
    refresh();
    if (B.phase !== 'selecting') throw httpError(400, '现在不是选酒阶段。');
    if (seatOf(u.id) !== B.selector) throw httpError(400, '只有本轮选酒方能确认。');
    B.phase = 'drinking';
    log(B.seats[B.selector].name + ' 选定了这组酒，' + B.seats[drinker()].name + ' 先喝。');
  }
  function pick(u, drinkIdx) {
    refresh();
    if (B.phase !== 'drinking') throw httpError(400, '现在不是喝酒阶段。');
    const si = seatOf(u.id);
    if (si === -1) throw httpError(400, '你不在对局中。');
    const expected = Object.keys(B.picked).length === 0 ? drinker() : B.selector;
    if (si !== expected) throw httpError(400, '还没轮到你选杯。');
    if (!Number.isInteger(drinkIdx) || drinkIdx < 0 || drinkIdx >= 3) throw httpError(400, '酒杯不合法。');
    if (B.picked[0] === drinkIdx || B.picked[1] === drinkIdx) throw httpError(400, '这杯已经被喝掉了。');
    B.picked[si] = drinkIdx;
    log(B.seats[si].name + ' 选了第 ' + (drinkIdx + 1) + ' 杯（' + B.drinks[drinkIdx].type + '）。');
    if (Object.keys(B.picked).length === 2) resolveReveal();
  }
  function useCard(u, target) {
    refresh();
    if (B.phase !== 'selecting' && B.phase !== 'drinking') throw httpError(400, '现在不能用酒诡卡。');
    const uid = u.id;
    if (B.usedCards[uid]) throw httpError(400, '本轮已经用过酒诡卡了。');
    const hand = B.hands[uid] || [];
    if (!hand.length) throw httpError(400, '你没有酒诡卡。');
    const card = hand[0];
    const need = { peek: 0, double: 3, smash: 6, force: 10, sober: 13 }[card];
    const seatIdx = seatOf(uid);
    if (seatIdx < 0) throw httpError(400, '你不在对局中。');
    if (B.seats[seatIdx].drunk < need) throw httpError(400, CARD_LABEL[card] + '需要醉酒值达到 ' + need + ' 点才能使用（越醉越强）。');

    if (card === 'peek') {
      /* 查验：揭示一杯的度数（不改动数值） */
      const ti = Number(target);
      if (!Number.isInteger(ti) || ti < 0 || ti >= 3) throw httpError(400, '请选择要查验的酒杯。');
      B.hands[uid] = [];
      B.extra[uid] = B.extra[uid] || [];
      B.extra[uid].push({ kind: 'peek', value: 0, drink: ti });
      log(nameOf(u) + ' 查验了第 ' + (ti + 1) + ' 杯：' + B.drinks[ti].value + ' 度。');
    } else if (card === 'double') {
      /* 恶魔的祝福：把一杯的度数翻倍 */
      const ti = Number(target);
      if (!Number.isInteger(ti) || ti < 0 || ti >= 3) throw httpError(400, '请选择要加倍的酒杯。');
      const add = B.drinks[ti].value;
      B.drinks[ti].value += add; B.drinks[ti].type = '祝福烈酒';
      B.hands[uid] = [];
      log(nameOf(u) + ' 让第 ' + (ti + 1) + ' 杯翻倍成 ' + B.drinks[ti].value + ' 度。');
    } else if (card === 'smash') {
      /* 破局：砸掉一杯，改喝 0 度 */
      const ti = Number(target);
      if (!Number.isInteger(ti) || ti < 0 || ti >= 3) throw httpError(400, '请选择要砸掉的酒杯。');
      B.drinks[ti].value = 0; B.drinks[ti].type = '已砸碎';
      B.hands[uid] = [];
      log(nameOf(u) + ' 砸碎了第 ' + (ti + 1) + ' 杯。');
    } else if (card === 'force') {
      /* 迷乱之铃：对方本轮醉酒值 +3 */
      const other = 1 - seatIdx;
      const os = B.seats[other];
      B.extra[os.id] = B.extra[os.id] || [];
      B.extra[os.id].push({ kind: 'force', value: 3 });
      B.hands[uid] = [];
      log(nameOf(u) + ' 摇响迷乱之铃，对方额外 +3 醉意。');
    } else if (card === 'sober') {
      /* 醒酒：自己本轮醉酒值 -4（可能变负，按 0 结算由前端展示） */
      B.extra[uid] = B.extra[uid] || [];
      B.extra[uid].push({ kind: 'sober', value: -4 });
      B.hands[uid] = [];
      log(nameOf(u) + ' 喝了醒酒汤，本轮 -4 醉意。');
    }
    B.usedCards[uid] = true;
  }
  function nextRound(u) {
    /* 结算阶段由任一座位玩家推进（前端会自动，也可手动点） */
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
    B.round = 0; B.winner = null;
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
      case 'pick': pick(u, Number(b.drink)); break;
      case 'card': useCard(u, b.target); break;
      case 'next': nextRound(u); break;
      case 'restart': restart(u); break;
      default: throw httpError(400, '未知操作。');
    }
  }

  /* ---------- 视图：按 uid 裁剪信息（只有当事人看得到自己的牌） ---------- */
  function view(uid) {
    refresh();
    const si = seatOf(uid);
    const inGame = si !== -1 && playing();
    const seated = si !== -1;
    const seatView = B.seats.map(function (s) {
      if (!s) return null;
      return {
        id: s.id, name: s.name, avatar: s.avatar, drunk: s.drunk,
        me: s.id === uid
      };
    });
    /* 三杯：喝之前只显示 ?，喝过/查验后揭示 */
    const peekMap = {};
    if (inGame && (B.extra[uid] || []).length) {
      (B.extra[uid] || []).forEach(function (e) { if (e.kind === 'peek') peekMap[e.drink] = B.drinks[e.drink] && B.drinks[e.drink].value; });
    }
    const cups = B.drinks.map(function (d, i) {
      const taken = (B.picked[0] === i) ? 0 : (B.picked[1] === i ? 1 : -1);
      const revealed = B.phase === 'reveal' || taken !== -1 || (peekMap[i] != null) || (inGame && B.phase === 'selecting' && si === B.selector);
      return {
        index: i, takenBy: taken,
        value: revealed ? d.value : null,
        type: revealed ? d.type : '?'
      };
    });
    const hand = (seated && (B.hands[uid] || []).length)
      ? [{ key: B.hands[uid][0], label: CARD_LABEL[B.hands[uid][0]], need: { peek: 0, double: 3, smash: 6, force: 10, sober: 13 }[B.hands[uid][0]], usable: B.seats[si].drunk >= { peek: 0, double: 3, smash: 6, force: 10, sober: 13 }[B.hands[uid][0]] && !B.usedCards[uid] && (B.phase === 'selecting' || B.phase === 'drinking') }]
      : [];
    return {
      phase: B.phase, round: B.round,
      seats: seatView,
      mySeat: si,
      selector: B.selector, drinker: drinker(),
      cups: cups,
      death: DEATH_LIMIT, overdrinkMargin: OVERDRINK_MARGIN,
      reveal: B.reveal,
      winner: B.winner,
      hand: hand, usedCard: !!B.usedCards[uid],
      can: {
        sit0: !B.seats[0] && !playing(),
        sit1: !B.seats[1] && !playing(),
        start: seated && seatFull() && B.phase === 'waiting',
        reroll: seated && si === B.selector && B.phase === 'selecting',
        confirm: seated && si === B.selector && B.phase === 'selecting',
        pick: seated && B.phase === 'drinking' && si === (Object.keys(B.picked).length === 0 ? drinker() : B.selector) && !B.picked[si],
        next: seated && B.phase === 'reveal',
        restart: seated && B.phase === 'over'
      },
      spectators: B.members.filter(function (m) { return seatOf(m.id) === -1; })
        .map(function (m) { return { id: m.id, name: m.name, avatar: m.avatar }; }),
      logs: B.logs.slice(-30),
      seq: B.seq
    };
  }
  function broadcast() {
    for (const uid of watchers) { try { broadcastTo(uid, 'bar', view(uid)); } catch (_) {} }
  }

  /* 记录一次活跃：确保玩家在场名单里并刷新 lastSeen（坐下/操作时调用，
     这样即使 SSE 连接尚未建立或短暂波动，在座玩家也不会被误判离线清座位） */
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
