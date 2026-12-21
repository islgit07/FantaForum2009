'use strict';

/* 怪啖论坛 · 猫薄荷糖店（消消乐玩法，页面 site/candy.html / site/candy-editor.html）

 * 数据落在 data/candy.json：

 *   { users:   { <userId>: { levels: { <关卡号>: { best, stars, at } }, plays, updatedAt } },

 *     levels:  [ { id, name, authorId, author, createdAt, cfg, layout } ] }   ← 玩家投稿关卡

 * 存档与投稿只接受登录玩家写入；未登录可以试玩、看关卡。

 */

module.exports = function installCandy(deps) {

  const { DB, route, sessionUser, httpError, sendJSON, readJSON, DATA, path, fs, fsp, broadcast, unlockAchievement } = deps;



  const FILE = path.join(DATA, 'candy.json');

  const MAX_LEVEL = 26;          // 内置关卡编号上限

  const BUILTIN_COUNT = 26;      // 内置关卡数量：投稿关卡是正式关卡，编号从这里往后排

  const MAX_SCORE = 5000000;     // 单局分数上限，超过按上限计，防止刷爆

  const BOARD_SIZE = 10;

  const LEVEL_MAX = 300;         // 投稿关卡总数上限

  const LEVEL_PER_USER = 30;     // 每人投稿上限

  const LEVEL_GAP_MS = 20000;    // 同一人两次投稿的最小间隔



  const GRID = { minCols: 6, maxCols: 9, minRows: 6, maxRows: 10 };

  const SPECIALS = ['', 'h', 'v', 'bomb', 'rainbow'];

  const OBSTACLES = ['', 'ice', 'ice2', 'chain', 'crate', 'hole', 'box', 'vport', 'hport'];

  const NO_HOLD = ['crate', 'hole', 'box', 'vport', 'hport'];   // 这些格不放糖果

  const TARGET_TYPES = ['ice', 'crate', 'box'];



  let store = { users: {}, levels: [] };

  let saveQueue = Promise.resolve();

  const lastLevelAt = new Map();     /* userId → 上次投稿时间 */



  function load() {

    try {

      const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));

      if (raw && typeof raw === 'object' && raw.users && typeof raw.users === 'object') {

        store = {

          users: raw.users,

          levels: Array.isArray(raw.levels) ? raw.levels.filter(l => l && typeof l.id === 'string' && l.cfg) : []

        };

      }

    } catch { store = { users: {}, levels: [] }; }

  }



  function save() {

    saveQueue = saveQueue.then(async () => {

      const tmp = FILE + '.tmp';

      await fsp.mkdir(DATA, { recursive: true });

      await fsp.writeFile(tmp, JSON.stringify(store), 'utf8');

      await fsp.rename(tmp, FILE);

    }).catch(err => console.error('[candy] 存档保存失败:', err.message));

    return saveQueue;

  }



  function blankSave() {

    return { levels: {}, plays: 0, updatedAt: 0 };

  }



  function getSave(userId) {

    const s = store.users[userId];

    if (!s || typeof s !== 'object') return blankSave();

    return {

      levels: (s.levels && typeof s.levels === 'object') ? s.levels : {},

      plays: Number(s.plays) || 0,

      updatedAt: Number(s.updatedAt) || 0

    };

  }



  function displayName(u) {

    return String(u.nickname || u.playerName || u.id || '无名玩家').slice(0, 24);

  }

  /* 作者名实时跟随账号当前网名；账号不存在/被清掉时回退到投稿时的快照 */
  function authorOf(l) {
    const u = (DB.users || []).find(x => x.id === l.authorId);
    return u ? displayName(u) : (l.author || '无名玩家');
  }



  /* 关卡号：内置关卡是 1..MAX_LEVEL 的整数，投稿关卡是 c_ 开头的字符串 */

  function checkLevelId(raw) {

    const s = String(raw == null ? '' : raw);

    if (/^\d+$/.test(s)) {

      const n = Number(s);

      if (n >= 1 && n <= MAX_LEVEL) return s;

      throw httpError(400, '关卡编号不合法。');

    }

    if (/^c_[a-z0-9]{4,24}$/.test(s) && store.levels.some(l => l.id === s)) return s;

    throw httpError(400, '关卡不存在或已下架。');

  }



  function board(level) {

    const rows = [];

    for (const uid of Object.keys(store.users)) {

      const rec = store.users[uid] && store.users[uid].levels && store.users[uid].levels[level];

      if (!rec || !(rec.best > 0)) continue;

      const u = DB.users.find(x => x.id === uid);

      if (!u || u.banned) continue;

      rows.push({ name: displayName(u), score: rec.best | 0, stars: rec.stars | 0, at: rec.at || 0 });

    }

    rows.sort((a, b) => b.score - a.score || a.at - b.at);

    return rows.slice(0, BOARD_SIZE);

  }



  function publicSave(userId) {

    const s = getSave(userId);

    return { levels: s.levels, plays: s.plays, updatedAt: s.updatedAt };

  }



  function requireUser(req) {

    const u = sessionUser(req);

    if (!u) throw httpError(401, '请先登入怪啖论坛。');

    return u;

  }



  /* ---------- 投稿关卡校验 ---------- */

  const int = (v, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };



  function cleanLevel(b) {

    let name = String(b.name == null ? '' : b.name).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 20);

    if (!name) name = '第 ' + nextNo() + ' 关';   /* 名字留空 = 最新的下一关 */



    const cols = int(b.cols, GRID.minCols, GRID.maxCols);

    const rows = int(b.rows, GRID.minRows, GRID.maxRows);

    if (cols == null || rows == null) throw httpError(400, '棋盘尺寸不合法。');



    const colors = int(b.colors, 4, 6);

    const moves = int(b.moves, 5, 60);

    if (colors == null || moves == null) throw httpError(400, '糖果种类或步数不合法。');



    const goal = Math.max(0, Math.min(200000, Math.floor(Number(b.goal) || 0)));



    const cellsIn = Array.isArray(b.cells) ? b.cells : null;

    if (!cellsIn || cellsIn.length !== cols * rows) throw httpError(400, '棋盘布局与尺寸不符。');



    let ice = 0, crate = 0, box = 0, playable = 0;

    const cells = cellsIn.map((c, i) => {

      const src = (c && typeof c === 'object') ? c : {};

      const o = OBSTACLES.includes(src.o) ? src.o : '';

      let t = src.t === null || src.t === undefined || src.t === '' ? null : int(src.t, -1, 5);

      if (t !== null && t >= colors) t = null;                 // 超出本关糖果种类的预设糖果按随机处理

      let s = SPECIALS.includes(src.s) ? src.s : '';

      if (NO_HOLD.includes(o)) { t = null; s = ''; }           // 木箱/删除格/盲盒/连通口不放糖果

      if (o === 'crate') crate++;

      else if (o === 'box') box++;

      if (!NO_HOLD.includes(o)) playable++;

      if (s === 'rainbow') t = -1;

      else if (t === -1) t = null;

      if (o === 'ice' || o === 'ice2') ice += (o === 'ice2' ? 2 : 1);

      return { t, s: s === 'rainbow' ? 'rainbow' : s, o };

    });

    if (cells.every(c => c.t === null && !c.s && !c.o)) throw httpError(400, '摆点东西吧，全是随机糖果没法叫关卡。');



    const targetsIn = Array.isArray(b.targets) ? b.targets : [];

    const targets = [];

    const seen = new Set();

    for (const t of targetsIn.slice(0, 4)) {

      const src = (t && typeof t === 'object') ? t : {};

      const isObs = TARGET_TYPES.includes(src.type);

      const type = isObs ? src.type : int(src.type, 0, 5);

      const count = int(src.count, 1, 99);

      if (type === null || count === null) throw httpError(400, '目标设置不合法。');

      if (!isObs && type >= colors) throw httpError(400, '目标里的糖果本关不存在。');

      if (src.type === 'ice' && count > ice) throw httpError(400, '冰块目标比棋盘上的冰块还多。');

      if (src.type === 'crate' && count > crate) throw httpError(400, '木箱目标比棋盘上的木箱还多。');

      if (src.type === 'box' && count > box) throw httpError(400, '盲盒目标比棋盘上的盲盒还多。');

      if (seen.has(String(type))) continue;

      seen.add(String(type));

      targets.push({ type, count });

    }

    if (!targets.length && goal <= 0) throw httpError(400, '至少要有一个目标：消除数量或目标分数。');



    /* 评星分数：没给就按目标分数或「步数 × 40」估三档 */

    let star = Array.isArray(b.star) ? b.star.map(v => Math.max(0, Math.min(MAX_SCORE, Math.floor(Number(v) || 0)))) : [];

    if (star.length !== 3 || !(star[0] < star[1] && star[1] < star[2])) {

      const base = goal > 0 ? goal : moves * 40;

      star = [base, Math.round(base * 1.5), Math.round(base * 2)];

    }



    return { name, cols, rows, colors, moves, goal, targets, star, cells };

  }



  /* 投稿关卡是正式关卡：编号 = 内置关卡数 + 它在投稿表里的位置 */

  function levelNo(l) { return BUILTIN_COUNT + store.levels.indexOf(l) + 1; }

  function nextNo() { return BUILTIN_COUNT + store.levels.length + 1; }



  function publicLevel(l) {

    return {

      id: l.id, no: levelNo(l), name: l.name, author: authorOf(l), createdAt: l.createdAt,

      cols: l.cfg.cols, rows: l.cfg.rows, colors: l.cfg.colors, moves: l.cfg.moves,

      goal: l.cfg.goal, targets: l.cfg.targets, star: l.cfg.star, cells: l.cfg.cells

    };

  }



  /* ---------- 路由 ---------- */



  /* 读取自己的存档（未登录返回空存档，方便直接试玩） */

  route('GET', /^\/api\/candy\/save$/, async (req, res) => {

    const u = sessionUser(req);

    sendJSON(res, 200, { login: !!u, save: u ? publicSave(u.id) : blankSave() });

  });



  /* 提交一局成绩：写入个人最佳，并返回该关排行榜与自己的名次 */

  route('POST', /^\/api\/candy\/save$/, async (req, res) => {

    const u = requireUser(req);

    const b = await readJSON(req, 64 * 1024);



    const level = checkLevelId(b.level);

    const score = Math.max(0, Math.min(MAX_SCORE, Math.floor(Number(b.score) || 0)));

    const stars = Math.max(0, Math.min(3, Math.floor(Number(b.stars) || 0)));

    const cleared = !!b.cleared;

    if (!cleared && score <= 0) throw httpError(400, '没有可记录的成绩。');



    const s = getSave(u.id);

    const prev = s.levels[level] || { best: 0, stars: 0, at: 0 };

    const isBest = score > (prev.best || 0);

    s.levels[level] = {

      best: Math.max(prev.best || 0, score),

      stars: Math.max(prev.stars || 0, cleared ? stars : 0),

      at: isBest ? Date.now() : (prev.at || Date.now())

    };

    s.plays = (s.plays || 0) + 1;

    s.updatedAt = Date.now();

    store.users[u.id] = s;

    await save();

    /* 成就「糖豆人」（新增）：通关内置前 20 关（编号 1-20，必须有通关星数） */
    let first20Cleared = true;

    for (let n = 1; n <= 20; n++) {

      const rec = s.levels[String(n)];

      if (!rec || !(rec.stars > 0) || !(rec.best > 0)) { first20Cleared = false; break; }

    }

    if (first20Cleared) {

      const owner = DB.users.find(x => x.id === u.id);

      if (owner) unlockAchievement(owner, 'candy20');

    }


    const list = board(level);

    const rank = isBest ? list.findIndex(r => r.name === displayName(u) && r.score === s.levels[level].best) + 1 : 0;

    sendJSON(res, 200, {

      ok: true,

      save: publicSave(u.id),

      best: isBest,

      rank: rank > 0 ? rank : null,

      board: list

    });

  });



  /* 单关排行榜 */

  route('GET', /^\/api\/candy\/board$/, async (req, res, m, url) => {

    const level = checkLevelId(url.searchParams.get('level'));

    const u = sessionUser(req);

    sendJSON(res, 200, { level, board: board(level), you: u ? displayName(u) : null });

  });



  /* 投稿关卡列表（不含布局，省流量）；nextNo = 最新的下一关编号 */

  route('GET', /^\/api\/candy\/levels$/, async (req, res) => {

    const list = store.levels.slice().reverse().map(l => ({

      id: l.id, no: levelNo(l), name: l.name, author: authorOf(l), createdAt: l.createdAt,

      cols: l.cfg.cols, rows: l.cfg.rows, colors: l.cfg.colors, moves: l.cfg.moves,

      goal: l.cfg.goal, targets: l.cfg.targets

    }));

    sendJSON(res, 200, { list, nextNo: nextNo(), builtinCount: BUILTIN_COUNT });

  });



  /* 单个投稿关卡（含布局） */

  route('GET', /^\/api\/candy\/levels\/(c_[a-z0-9]{4,24})$/, async (req, res, m) => {

    const l = store.levels.find(x => x.id === m[1]);

    if (!l) throw httpError(404, '关卡不存在或已下架。');

    sendJSON(res, 200, { level: publicLevel(l) });

  });



  /* 投稿：校验通过即上架 */

  route('POST', /^\/api\/candy\/levels$/, async (req, res) => {

    const u = requireUser(req);

    const b = await readJSON(req, 64 * 1024);

    const cfg = cleanLevel(b);



    const now = Date.now();

    if (now - (lastLevelAt.get(u.id) || 0) < LEVEL_GAP_MS) throw httpError(429, '投稿太频繁了，稍等一下。');

    if (store.levels.length >= LEVEL_MAX) throw httpError(400, '投稿关卡已满，先让管理员清一清吧。');

    if (store.levels.filter(l => l.authorId === u.id).length >= LEVEL_PER_USER) throw httpError(400, '你的投稿数量已达上限。');

    lastLevelAt.set(u.id, now);



    const level = {

      id: 'c_' + now.toString(36) + Math.random().toString(36).slice(2, 6),

      name: cfg.name,

      authorId: u.id,

      author: displayName(u),

      createdAt: now,

      cfg

    };

    store.levels.push(level);

    await save();

    if (typeof broadcast === 'function') broadcast('candy-level', { id: level.id, name: level.name, author: authorOf(level) });

    sendJSON(res, 200, { ok: true, level: publicLevel(level) });

  });





  load();

  return { load, save };

};

