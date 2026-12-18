'use strict';

/* 猫薄荷糖店 · 游戏主逻辑

 * 玩法：交换相邻糖果凑三连消除；四连直线、L/T 爆炸、五连彩虹；特效可组合。

 * 障碍：冰块（消除上面的糖果才能敲碎）、锁链（糖果不能交换也不会下落）、木箱（靠旁边的消除炸掉）。

 * 关卡：内置 12 关 + 玩家投稿关卡（/api/candy/levels）+ 编辑器草稿试玩。

 */

(function () {

  const CC = window.CandyCommon;

  const $ = id => document.getElementById(id);

  const canvas = $('board');

  const ctx = canvas.getContext('2d');



  let COLS = 8, ROWS = 8;

  let cell = 60, boardPx = 480, boardW = 480, boardH = 480;

  let lvPage = -1;            /* 50+ 关章节分页索引：-1 表示自动跟随当前关 */

  let grid = [];              /* grid[r][c] = 糖果或 null */

  let obs = [];               /* '' | ice | ice2 | chain | crate | hole | box | vport | hport */

  let tid = 0;

  let busy = false;           /* 开局准备页期间没有动画在跑，可以随便换关 */

  let level = null;           /* 当前关卡（normalizeLevel 之后的结构） */

  let state = null;           /* { moves, score, targets:[{type,count,left}], over } */

  let selected = null;

  let propMode = null;

  let props = { hammer: 0, shuffle: 0, plus: 0 };

  let propChoice = { hammer: true, shuffle: true, plus: true };

  let save = { levels: {} };

  /* 访客进度存本机，规则与登入用户完全一致（按顺序解锁） */
  const LS_SAVE = 'candy-guest-save';
  function loadLocalSave() {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_SAVE) || 'null');
      if (raw && raw.levels) return raw;
    } catch (e) {}
    return { levels: {} };
  }
  function saveLocalResult(result) {
    const s = loadLocalSave();
    const rec = s.levels[result.level] || {};
    const score = result.score || 0;
    if (score > (rec.best || 0)) { rec.best = score; rec.score = score; }
    if (result.stars > (rec.stars || 0)) rec.stars = result.stars;
    if (result.cleared) rec.cleared = true;
    s.levels[result.level] = rec;
    try { localStorage.setItem(LS_SAVE, JSON.stringify(s)); } catch (e) {}
    return s;
  }

  let login = false, myName = '';

  let customLevels = [];

  let hint = null, idleAt = 0;

  let drag = null;

  let hover = null;

  let pendingResult = null;



  /* 特效 */

  let particles = [], rings = [], beams = [], floats = [], banner = null;

  let flash = 0;

  let hops = [], sparkles = [], nextIdle = 0;   /* 待机动效：糖果跳一下、角上闪一颗星 */

  let spawnedLog = [];                          /* 最近生成的特效糖种类（自动化测试用） */

  const CANDY_KEYS = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'rainbow'];



  const key = (r, c) => r + ',' + c;

  const parse = k => k.split(',').map(Number);

  const inb = (r, c) => r >= 0 && r < ROWS && c >= 0 && c < COLS;

  const DIRS = [[0, 1], [0, -1], [1, 0], [-1, 0]];

  /* 挡住竖直下落的格子：木箱、锁链、删除格、盲盒（关闭时）、左右连通口（落上来的糖果改从侧面走） */

  const anchored = (r, c) => { const o = obs[r][c]; return o === 'crate' || o === 'chain' || o === 'hole' || o === 'box' || o === 'hport'; };

  /* 上下连通口：糖果不在此停留，直接竖直穿过 */

  const isVPort = (r, c) => obs[r][c] === 'vport';

  const isHPort = (r, c) => obs[r][c] === 'hport';

  const isPort = (r, c) => obs[r][c] === 'vport' || obs[r][c] === 'hport';



  /* ---------- 音效 ---------- */

  let audio = null, soundOn = true;

  function beep(freq, dur, type, vol) {

    if (!soundOn) return;

    try {

      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();

      if (audio.state === 'suspended') audio.resume();

      const o = audio.createOscillator(), g = audio.createGain();

      o.type = type || 'sine'; o.frequency.value = freq;

      g.gain.setValueAtTime(vol || 0.06, audio.currentTime);

      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + (dur || 0.12));

      o.connect(g); g.connect(audio.destination);

      o.start(); o.stop(audio.currentTime + (dur || 0.12));

    } catch (e) { /* 静音运行 */ }

  }



  function animate(dur, step) {

    return new Promise(resolve => {

      const t0 = performance.now();

      (function frame(now) {

        const k = Math.min(1, (now - t0) / dur);

        step(k);

        if (k < 1) requestAnimationFrame(frame); else resolve();

      })(performance.now());

    });

  }



  function makeTile(type, r, c, special) {

    return { id: ++tid, type, special: special || '', r, c, px: c * cell, py: r * cell, alpha: 1, scale: 1 };

  }

  function randType() { return Math.floor(Math.random() * level.colors); }



  /* ---------- 布局（对齐线上最新单栏大棋盘 + 手机横屏 + 异形长宽比棋盘） ---------- */

  function resize() {

    const card = canvas.parentElement;

    const style = getComputedStyle(card);

    const landscape = style.display === 'flex';

    const available = Math.max(220, card.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0) - (landscape ? 64 : 0));

    const limitH = landscape

      ? Math.max(200, window.innerHeight - 32)

      : (window.innerWidth > 620 ? Math.max(400, Math.min(720, window.innerHeight - 255)) : 720);

    cell = Math.max(24, Math.floor(Math.min(available / COLS, limitH / ROWS)));

    boardW = cell * COLS;

    boardH = cell * ROWS;

    boardPx = boardW;

    const dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = boardW * dpr; canvas.height = boardH * dpr;

    canvas.style.width = boardW + 'px'; canvas.style.height = boardH + 'px';

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {

      const t = grid[r] && grid[r][c];

      if (t) { t.px = c * cell; t.py = r * cell; }

    }

  }



  /* ---------- 消除判定 ---------- */

  function wouldMatchAt(r, c, type) {

    if (c >= 2 && grid[r][c - 1] && grid[r][c - 2] && grid[r][c - 1].type === type && grid[r][c - 2].type === type) return true;

    if (r >= 2 && grid[r - 1][c] && grid[r - 2][c] && grid[r - 1][c].type === type && grid[r - 2][c].type === type) return true;

    return false;

  }



  function findMatches() {

    const runs = [];

    for (let r = 0; r < ROWS; r++) {

      let c = 0;

      while (c < COLS) {

        const t = grid[r][c];

        if (!t || t.type < 0) { c++; continue; }

        let e = c + 1;

        while (e < COLS && grid[r][e] && grid[r][e].type === t.type) e++;

        if (e - c >= 3) runs.push({ dir: 'h', cells: Array.from({ length: e - c }, (_, i) => [r, c + i]) });

        c = e;

      }

    }

    for (let c = 0; c < COLS; c++) {

      let r = 0;

      while (r < ROWS) {

        const t = grid[r][c];

        if (!t || t.type < 0) { r++; continue; }

        let e = r + 1;

        while (e < ROWS && grid[e][c] && grid[e][c].type === t.type) e++;

        if (e - r >= 3) runs.push({ dir: 'v', cells: Array.from({ length: e - r }, (_, i) => [r + i, c]) });

        r = e;

      }

    }

    if (!runs.length) return null;

    const used = new Array(runs.length).fill(false);

    const groups = [];

    for (let i = 0; i < runs.length; i++) {

      if (used[i]) continue;

      used[i] = true;

      const set = new Set(runs[i].cells.map(p => key(p[0], p[1])));

      const mine = [runs[i]];

      let grew = true;

      while (grew) {

        grew = false;

        for (let j = 0; j < runs.length; j++) {

          if (used[j]) continue;

          if (runs[j].cells.some(p => set.has(key(p[0], p[1])))) {

            used[j] = true; mine.push(runs[j]);

            runs[j].cells.forEach(p => set.add(key(p[0], p[1])));

            grew = true;

          }

        }

      }

      groups.push({ runs: mine, cells: [...set].map(parse) });

    }

    return groups;

  }



  function planGroup(g, swapped) {

    const maxLen = Math.max(...g.runs.map(r => r.cells.length));

    const hasH = g.runs.some(r => r.dir === 'h'), hasV = g.runs.some(r => r.dir === 'v');

    let special = '';

    if (maxLen >= 5) special = 'rainbow';

    else if (hasH && hasV) special = 'bomb';

    else if (maxLen === 4) special = g.runs[0].dir === 'h' ? 'h' : 'v';

    if (!special) return null;

    let pos = null;

    if (swapped) for (const p of swapped) if (g.cells.some(q => q[0] === p[0] && q[1] === p[1])) { pos = p; break; }

    if (!pos) {

      const longest = g.runs.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));

      pos = longest.cells[Math.floor(longest.cells.length / 2)];

    }

    const t = grid[pos[0]][pos[1]];

    const o = obs[pos[0]][pos[1]];

    if (!t || o === 'chain' || o === 'crate') return null;   /* 特效糖不生成在锁链/木箱里 */

    return { pos, special, type: special === 'rainbow' ? -1 : t.type };

  }



  function commonType() {

    const n = new Array(CC.KIND.length).fill(0);

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const t = grid[r][c]; if (t && t.type >= 0) n[t.type]++; }

    let best = 0;

    for (let i = 1; i < n.length; i++) if (n[i] > n[best]) best = i;

    return best;

  }



  function blastOf(t) {

    const out = [], r = t.r, c = t.c;

    if (t.special === 'h') { for (let i = 0; i < COLS; i++) out.push(key(r, i)); }

    else if (t.special === 'v') { for (let i = 0; i < ROWS; i++) out.push(key(i, c)); }

    else if (t.special === 'bomb') {

      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (inb(r + dr, c + dc)) out.push(key(r + dr, c + dc));

    } else if (t.special === 'rainbow') {

      const tp = commonType();

      for (let i = 0; i < ROWS; i++) for (let j = 0; j < COLS; j++) { const x = grid[i][j]; if (x && x.type === tp) out.push(key(i, j)); }

    }

    return out;

  }



  /* 展开连锁：糖果、木箱、盲盒都会被波及；有特效的糖果继续放大范围 */

  function expandBlast(keys) {

    const out = new Set(), q = keys.slice();

    while (q.length) {

      const k = q.pop();

      if (out.has(k)) continue;

      const [r, c] = parse(k);

      if (!inb(r, c)) continue;

      const t = grid[r][c], hard = obs[r][c] === 'crate' || obs[r][c] === 'box';

      if (!t && !hard) continue;   /* 空格、删除格、连通口不参与连锁 */

      out.add(k);

      if (t && t.special) for (const kk of blastOf(t)) if (!out.has(kk)) q.push(kk);

    }

    return [...out];

  }



  function specialCombo(a, b) {

    const sa = a.special, sb = b.special;

    if (!sa && !sb) return null;

    if (sa === 'rainbow' || sb === 'rainbow') {

      const other = sa === 'rainbow' ? b : a;

      if (other.special === 'rainbow') return { kind: 'double-rainbow' };

      return { kind: 'rainbow', color: other.type, mode: other.special || '' };

    }

    if (sa && sb) {

      if (sa === 'bomb' && sb === 'bomb') return { kind: 'double-bomb' };

      if (sa === 'bomb' || sb === 'bomb') return { kind: 'bomb-line' };

      return { kind: 'double-line' };

    }

    return { kind: 'single', at: sa ? a : b };

  }



  function canSwap(a, b) {

    if (!a || !b) return false;

    if (obs[a.r][a.c] === 'chain' || obs[b.r][b.c] === 'chain') return false;

    return true;

  }



  function findMove() {

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {

      const a = grid[r][c];

      if (!a) continue;

      for (const [dr, dc] of [[0, 1], [1, 0]]) {

        const r2 = r + dr, c2 = c + dc;

        if (!inb(r2, c2)) continue;

        const b = grid[r2][c2];

        if (!b || !canSwap(a, b)) continue;

        if (specialCombo(a, b)) return [a, b];

        if (a.type === b.type || a.type < 0 || b.type < 0) continue;

        grid[r][c] = b; grid[r2][c2] = a;

        const hit = !!findMatches();

        grid[r][c] = a; grid[r2][c2] = b;

        if (hit) return [a, b];

      }

    }

    return null;

  }



  /* ---------- 棋盘生成 ---------- */

  function buildBoard() {

    const preset = level.cells || CC.blankCells(COLS, ROWS);

    grid = []; obs = [];

    const randomCells = [];

    for (let r = 0; r < ROWS; r++) {

      grid[r] = []; obs[r] = [];

      for (let c = 0; c < COLS; c++) {

        const src = preset[r * COLS + c] || { t: null, s: '', o: '' };

        obs[r][c] = src.o || '';

        if (CC.NO_HOLD.indexOf(src.o) >= 0) { grid[r][c] = null; continue; }   /* 木箱/删除格/盲盒/连通口：这一格不放糖果 */

        let type = src.t;

        if (src.s === 'rainbow') type = -1;

        if (type === null || type === undefined || type < 0 && src.s !== 'rainbow') {

          let n = 0;

          do { type = randType(); n++; } while (n < 40 && wouldMatchAt(r, c, type));

          if (!src.s) randomCells.push([r, c]);

        }

        grid[r][c] = makeTile(type, r, c, src.s || '');

      }

    }

    /* 预设糖果自己凑成三连时，把随机格重掷到没有现成三连为止 */

    for (let tries = 0; tries < 60; tries++) {

      const groups = findMatches();

      if (!groups) break;

      const inMatch = new Set();

      groups.forEach(g => g.cells.forEach(p => inMatch.add(key(p[0], p[1]))));

      let changed = false;

      for (const [r, c] of randomCells) {

        if (inMatch.has(key(r, c)) && !obs[r][c]) {

          let n = 0, t;

          do { t = randType(); n++; } while (n < 40 && wouldMatchAt(r, c, t));

          grid[r][c].type = t; changed = true;

        }

      }

      if (!changed) break;

    }

  }



  /* ---------- 下落：木箱和锁链把每一列切成几段 ---------- */

  async function collapse() {

    /* 记录初始位置用于动画 */

    const start = new Map();

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const t = grid[r][c]; if (t) start.set(t, { x: t.px, y: t.py }); }



    const put = (t, r, c) => { grid[r][c] = t; t.r = r; t.c = c; };



    /* 竖直压实：anchored 分段，段内糖果压到底，空洞上方的段独立补糖果；上下连通口可穿透（不在此停留） */

    function settleVertical() {

      let moved = false;

      for (let c = 0; c < COLS; c++) {

        let r = 0;

        while (r < ROWS) {

          if (anchored(r, c)) { r++; continue; }

          let end = r;

          while (end < ROWS && !anchored(end, c)) end++;

          /* 收集这段里的糖果（含误停在连通口上的），清空段内格子 */

          const stack = [];

          for (let k = r; k < end; k++) { const t = grid[k][c]; if (t) stack.push(t); grid[k][c] = null; }

          /* 可停留的行 = 段内非上下连通口的行 */

          const rest = [];

          for (let k = r; k < end; k++) if (!isVPort(k, c)) rest.push(k);

          let fill = rest.length - 1;

          for (let i = stack.length - 1; i >= 0; i--) {

            const row = rest[fill--];

            const t = stack[i];

            if (grid[row][c] !== t) { moved = true; put(t, row, c); }

          }

          /* 段顶剩余空格补新糖果 */

          const drop = fill + 1;

          for (let i = fill; i >= 0; i--) {

            const row = rest[i];

            const t = makeTile(randType(), row, c);

            t.py = (row - drop) * cell;   /* 从段顶上方落下 */

            put(t, row, c); moved = true;

          }

          r = end;

        }

      }

      return moved;

    }



    /* 左右连通口：把正上方停着的糖果挤到同排空着的相邻列，下一轮再在那列下落 */

    function lateralDrain() {

      let moved = false;

      for (let c = 0; c < COLS; c++) {

        for (let r = 1; r < ROWS; r++) {

          if (!isHPort(r, c)) continue;

          const t = grid[r - 1][c];

          if (!t) continue;

          let cc = -1;

          if (c - 1 >= 0 && !grid[r - 1][c - 1] && !anchored(r - 1, c - 1) && !isVPort(r - 1, c - 1)) cc = c - 1;

          else if (c + 1 < COLS && !grid[r - 1][c + 1] && !anchored(r - 1, c + 1) && !isVPort(r - 1, c + 1)) cc = c + 1;

          if (cc < 0) continue;

          grid[r - 1][c] = null;

          put(t, r - 1, cc); moved = true;

        }

      }

      return moved;

    }



    let changed = false, guard = 0;

    do {

      const a = settleVertical();

      const b = lateralDrain();

      changed = a || b;

    } while (changed && guard++ < 120);



    /* 汇总需要动画的糖果：位置变了的老糖 + 新生成的糖 */

    const moving = [];

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {

      const t = grid[r][c];

      if (!t) continue;

      const s = start.get(t);

      if (s) {

        t.px = s.x; t.py = s.y;

        if (Math.abs(s.x - c * cell) > 0.5 || Math.abs(s.y - r * cell) > 0.5) moving.push(t);

      } else {

        t.px = c * cell;   /* 新糖：起点已在 settleVertical 里设为段顶上方 */

        moving.push(t);

      }

    }

    if (!moving.length) return;

    const from = moving.map(t => ({ t, x: t.px, y: t.py }));

    await animate(300, k => {

      const e = 1 - Math.pow(1 - k, 2.4);

      for (const m of from) { m.t.px = m.x + (m.t.c * cell - m.x) * e; m.t.py = m.y + (m.t.r * cell - m.y) * e; }

    });

    for (const m of from) { m.t.px = m.t.c * cell; m.t.py = m.t.r * cell; }

    beep(190, 0.07, 'triangle', 0.04);

  }



  /* ---------- 特效演出 ---------- */

  function burst(x, y, color, n, speed) {

    for (let i = 0; i < n; i++) {

      const a = Math.random() * Math.PI * 2, v = (speed || 2.4) * (0.5 + Math.random());

      particles.push({

        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.2,

        life: 1, color, r: cell * (0.05 + Math.random() * 0.08),

        star: Math.random() < 0.35, rot: Math.random() * 6

      });

    }

  }

  function ring(x, y, opts) {

    rings.push(Object.assign({ x, y, r0: cell * 0.2, r1: cell * 1.6, dur: 420, t0: performance.now(), width: cell * 0.16, rainbow: false, color: '#ffffff', pulse: 2 }, opts || {}));

  }

  /* 彩虹糖迸发：直接拿糖果图片当粒子往外炸，比小圆点更活泼 */

  function candyBurst(x, y, n, speed) {

    if (particles.length > 120) return;   /* 粒子太多就收手，别把画面卡住 */

    for (let i = 0; i < n; i++) {

      const a = Math.random() * Math.PI * 2, v = (speed || 3) * (0.55 + Math.random() * 0.9);

      particles.push({

        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.6,

        life: 1, img: CANDY_KEYS[(Math.random() * CANDY_KEYS.length) | 0],

        r: cell * (0.12 + Math.random() * 0.1), rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.6,

        g: 0.16

      });

    }

  }

  function beam(r, c, dir) {

    beams.push({ x: dir === 'h' ? 0 : c * cell + cell / 2, y: dir === 'h' ? r * cell + cell / 2 : 0, dir, t0: performance.now(), dur: 320 });

  }

  function shake() {

    const el = $('board-card');

    el.classList.remove('shake');

    void el.offsetWidth;

    el.classList.add('shake');

  }

  function say(text, color, small) {

    banner = { text, t0: performance.now(), dur: small ? 700 : 900, color: color || '#ffb300', small: !!small };

  }



  /* ---------- 消除 ---------- */

  async function removeCells(keys, spawns, combo, opts) {

    const spawnMap = new Map(spawns.map(s => [key(s.pos[0], s.pos[1]), s]));

    const set = new Set(keys);

    if (opts && opts.adjacent) {

      for (const k of keys) {

        const [r, c] = parse(k);

        if (!grid[r][c]) continue;

        for (const [dr, dc] of DIRS) {

          const rr = r + dr, cc = c + dc;

          /* 木箱、盲盒都靠「附近有消除」打开 */

          if (inb(rr, cc) && (obs[rr][cc] === 'crate' || obs[rr][cc] === 'box')) set.add(key(rr, cc));

        }

      }

    }



    const tiles = [], crates = [], boxes = [], iceHits = [], chainHits = [];

    for (const k of set) {

      const [r, c] = parse(k);

      const t = grid[r][c], o = obs[r][c];

      const spawning = spawnMap.has(k);   /* 这一格要留下生成特效糖：糖果不清，但冰块照样碎 */

      if (t && !spawning) tiles.push(t);

      else if (!t && o === 'crate') crates.push({ r, c });

      else if (!t && o === 'box') boxes.push({ r, c });

      if (o === 'ice' || o === 'ice2') iceHits.push({ r, c, o });

      if (o === 'chain') chainHits.push({ r, c });

    }

    if (!tiles.length && !crates.length && !boxes.length && !iceHits.length && !spawns.length) return;



    let pts = 0;

    for (const t of tiles) {

      pts += 10;

      if (t.type >= 0) hitTarget(t.type);

      burst(t.px + cell / 2, t.py + cell / 2, t.type >= 0 ? CC.KIND[t.type].body : '#ffffff', 6);

      candyBurst(t.px + cell / 2, t.py + cell / 2, 1, 3.4);

      if (t.special) {

        ring(t.px + cell / 2, t.py + cell / 2, { rainbow: t.special === 'rainbow', r1: cell * (t.special === 'bomb' ? 2.6 : 3.4), dur: 560 });

        burst(t.px + cell / 2, t.py + cell / 2, '#fff7a8', 10, 4);

        candyBurst(t.px + cell / 2, t.py + cell / 2, 6, 4.6);

      }

      if (t.special === 'h') beam(t.r, t.c, 'h');

      if (t.special === 'v') beam(t.r, t.c, 'v');

      if (t.special === 'bomb') shake();

    }

    for (const cr of crates) {

      pts += 20; hitTarget('crate');

      burst(cr.c * cell + cell / 2, cr.r * cell + cell / 2, '#c98f4e', 8, 3);

    }

    for (const bx of boxes) {

      pts += 20; hitTarget('box');

      burst(bx.c * cell + cell / 2, bx.r * cell + cell / 2, '#ff9ec4', 10, 3.6);

      candyBurst(bx.c * cell + cell / 2, bx.r * cell + cell / 2, 4, 4.2);   /* 掀盖迸出糖果 */

    }

    for (const ih of iceHits) {

      pts += 10; hitTarget('ice');

      burst(ih.c * cell + cell / 2, ih.r * cell + cell / 2, '#c9ecfb', 5);

    }

    for (const ch of chainHits) burst(ch.c * cell + cell / 2, ch.r * cell + cell / 2, '#aab4c0', 4);



    pts *= combo;

    state.score += pts;

    if (pts && tiles.length) {

      const ax = tiles.reduce((s, t) => s + t.px, 0) / tiles.length + cell / 2;

      const ay = tiles.reduce((s, t) => s + t.py, 0) / tiles.length + cell / 2;

      floats.push({ x: ax, y: ay, text: '+' + pts, t0: performance.now(), big: combo > 1 });

    }

    if (combo >= 3 || tiles.length >= 10) flash = Math.max(flash, 0.16);

    if (tiles.length >= 8) {

      shake();

      const cx = tiles.reduce((s, t) => s + t.px, 0) / tiles.length + cell / 2;

      const cy = tiles.reduce((s, t) => s + t.py, 0) / tiles.length + cell / 2;

      candyBurst(cx, cy, 10, 5.2);   /* 一次消掉一大片时，从中间再炸一把彩虹糖 */

    }

    beep(420 + Math.min(combo, 8) * 70, 0.14, 'sine', 0.07);

    updateHud();



    await animate(170, k => { for (const t of tiles) { t.scale = 1 - k * 0.85; t.alpha = 1 - k; } });

    for (const t of tiles) grid[t.r][t.c] = null;

    for (const cr of crates) obs[cr.r][cr.c] = '';

    for (const bx of boxes) {

      obs[bx.r][bx.c] = '';                     /* 掀开盖子，这一格变回普通格 */

      const nt = makeTile(randType(), bx.r, bx.c);

      grid[bx.r][bx.c] = nt;                    /* 盲盒开出一颗糖果，参与后续连锁与下落 */

    }

    for (const ih of iceHits) obs[ih.r][ih.c] = ih.o === 'ice2' ? 'ice' : '';

    for (const ch of chainHits) obs[ch.r][ch.c] = '';



    for (const s of spawns) {

      const [r, c] = s.pos;

      const nt = makeTile(s.type, r, c, s.special);

      nt.scale = 0.2;

      grid[r][c] = nt;

      spawnedLog.push(s.special);

      if (spawnedLog.length > 20) spawnedLog.shift();

      ring(c * cell + cell / 2, r * cell + cell / 2, { r1: cell * 1.3, dur: 360, color: '#fff7a8' });

    }

    if (spawns.length) {

      beep(760, 0.18, 'triangle', 0.06);

      await animate(180, k => { for (const s of spawns) { const t = grid[s.pos[0]][s.pos[1]]; if (t) t.scale = 0.2 + 0.8 * k; } });

    }

  }



  function hitTarget(type) {

    const tg = state.targets.find(x => x.type === type);

    if (tg && tg.left > 0) {

      tg.left--;

      if (tg.left === 0) { setTimeout(() => say('目标达成！', '#4cc94f', true), 380); beep(980, 0.25, 'triangle', 0.08); }

    }

  }



  async function clearGroups(groups, swapped, combo) {

    const base = new Set(), spawns = [];

    for (const g of groups) {

      g.cells.forEach(p => base.add(key(p[0], p[1])));

      const sp = planGroup(g, swapped);

      if (sp) spawns.push(sp);   /* 生成特效糖的那格仍要参与结算：糖果保留，但冰块/锁链照常处理 */

    }

    await removeCells(expandBlast([...base]), spawns, combo, { adjacent: true });

  }



  async function resolve(swapped) {

    let combo = 0;

    for (;;) {

      const groups = findMatches();

      if (!groups) break;

      combo++;

      await clearGroups(groups, swapped, combo);

      swapped = null;

      await collapse();

    }

    if (combo >= 2) say(combo >= 5 ? '惊人！×' + combo : combo >= 3 ? '太棒了！×' + combo : '连消 ×' + combo, combo >= 5 ? '#ff4d6d' : '#ff9d2e');

    return combo;

  }



  async function doCombo(a, b, info) {

    const cells = new Set();

    const row = r => { for (let i = 0; i < COLS; i++) cells.add(key(r, i)); };

    const col = c => { for (let i = 0; i < ROWS; i++) cells.add(key(i, c)); };

    const area = (r, c, n) => { for (let dr = -n; dr <= n; dr++) for (let dc = -n; dc <= n; dc++) if (inb(r + dr, c + dc)) cells.add(key(r + dr, c + dc)); };



    if (info.kind === 'double-rainbow') {

      for (let i = 0; i < ROWS; i++) for (let j = 0; j < COLS; j++) cells.add(key(i, j));

      say('全屏清除！', '#ff4d6d'); flash = 0.26; shake();

      candyBurst(a.px + cell / 2, a.py + cell / 2, 14, 6.4);

      candyBurst(b.px + cell / 2, b.py + cell / 2, 14, 6.4);

    } else if (info.kind === 'rainbow') {

      cells.add(key(a.r, a.c)); cells.add(key(b.r, b.c));

      for (let i = 0; i < ROWS; i++) for (let j = 0; j < COLS; j++) {

        const t = grid[i][j];

        if (t && t.type === info.color) { if (info.mode) t.special = info.mode; cells.add(key(i, j)); }

      }

      ring(a.px + cell / 2, a.py + cell / 2, { rainbow: true, r1: cell * 3.2, dur: 600 });

      candyBurst(a.px + cell / 2, a.py + cell / 2, 10, 5.6);

      flash = Math.max(flash, 0.18);

    } else if (info.kind === 'double-line') {

      row(a.r); col(b.c); shake();

    } else if (info.kind === 'bomb-line') {

      for (let d = -1; d <= 1; d++) { if (a.r + d >= 0 && a.r + d < ROWS) row(a.r + d); if (b.c + d >= 0 && b.c + d < COLS) col(b.c + d); }

      shake();

    } else if (info.kind === 'double-bomb') {

      area(a.r, a.c, 2); shake(); flash = Math.max(flash, 0.14);

    } else if (info.kind === 'single') {

      cells.add(key(info.at.r, info.at.c));

    }

    await removeCells(expandBlast([...cells]), [], 1, { adjacent: false });

    await collapse();

  }



  /* ---------- 交换 ---------- */

  function swapInGrid(a, b) {

    const ar = a.r, ac = a.c, br = b.r, bc = b.c;

    grid[ar][ac] = b; grid[br][bc] = a;

    a.r = br; a.c = bc; b.r = ar; b.c = ac;

  }

  function animateTo(tiles, dur) {

    const from = tiles.map(t => ({ t, x: t.px, y: t.py }));

    return animate(dur || 170, k => {

      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;

      for (const m of from) { m.t.px = m.x + (m.t.c * cell - m.x) * e; m.t.py = m.y + (m.t.r * cell - m.y) * e; }

    });

  }



  async function trySwap(a, b) {

    if (busy || !state || state.over || !canSwap(a, b)) return false;

    busy = true; hint = null; selected = null;

    const info = specialCombo(a, b);

    swapInGrid(a, b);

    await animateTo([a, b]);

    let ok = false;

    if (info) {

      ok = true; state.moves--; updateHud();

      await doCombo(a, b, info);

      await resolve(null);

    } else {

      const groups = findMatches();

      if (groups) {

        ok = true; state.moves--; updateHud();

        await resolve([[a.r, a.c], [b.r, b.c]]);

      } else {

        swapInGrid(a, b);

        await animateTo([a, b]);

        beep(140, 0.1, 'square', 0.03);

      }

    }

    if (ok) await afterMove();

    busy = false; idleAt = performance.now();

    return ok;

  }



  async function shuffleBoard() {

    const flat = [];

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (grid[r][c] && !anchored(r, c)) flat.push(grid[r][c]);

    if (flat.length < 4) return;

    let guard = 0;

    do {

      for (let i = flat.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [flat[i], flat[j]] = [flat[j], flat[i]]; }

      let i = 0;

      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {

        if (grid[r][c] && !anchored(r, c)) { const t = flat[i++]; t.r = r; t.c = c; grid[r][c] = t; }

      }

      guard++;

      if (guard > 12) {   /* 洗不出可走的一步就直接换一批糖果 */

        for (const t of flat) if (t.type >= 0) t.type = randType();

      }

    } while ((findMatches() || !findMove()) && guard < 60);

    await animateTo(flat, 380);

  }



  function goalsDone() {

    const tg = state.targets.every(t => t.left <= 0);

    const sc = !level.goal || state.score >= level.goal;

    return tg && sc;

  }

  function starsOf() {

    let n = 0;

    for (const v of level.star) if (state.score >= v) n++;

    return n;

  }



  async function afterMove() {

    updateHud();

    if (goalsDone()) return finish(true);

    if (state.moves <= 0) return finish(false);

    if (!findMove()) { say('无可消除，重排', '#49b6ea'); await shuffleBoard(); }

  }



  /* ---------- 关卡流程 ---------- */

  /* 投稿关卡也是正式关卡：编号接着内置关卡往后排 */

  function levelNo(lv) {

    if (!lv) return null;

    if (lv.builtin) return Number(lv.id);

    const l = customLevels.find(x => x.id === lv.id);

    if (!l) return null;

    return l.no || (CC.BUILTIN.length + customLevels.indexOf(l) + 1);

  }

  /* 下一关：内置关卡走内置表，投稿关卡走投稿表 */

  function nextLevel() {

    if (!level) return null;

    if (level.builtin) { const n = Number(level.id) + 1; return n <= CC.BUILTIN.length ? CC.builtinLevel(n) : null; }

    const i = customLevels.findIndex(l => l.id === level.id);

    return i >= 0 && i + 1 < customLevels.length ? customLevels[i + 1] : null;

  }



  function openStart(lv) {

    level = lv;

    const no = levelNo(lv);

    const named = no && new RegExp('^第\\s*' + no + '\\s*关$').test(lv.name || '');

    $('st-title').textContent = '第 ' + (no || lv.id) + ' 关';

    $('st-sub').textContent = (lv.cols + '×' + lv.rows + ' · ' + lv.moves + ' 步');

    $('st-author').textContent = '作者：' + (lv.author || '匿名');

    const box = $('st-goals');

    box.textContent = '';

    if (lv.goal) box.appendChild(goalCard('score', lv.goal));

    for (const t of lv.targets) box.appendChild(goalCard(t.type, t.count));

    propChoice = { hammer: true, shuffle: true, plus: true };

    renderStartProps();

    $('start-modal').classList.add('show');

    $('res-modal').classList.remove('show');

    beep(520, 0.12, 'triangle', 0.05);

    loadBoard('st-rank', 5);   /* 准备页直接能看到本关得分排行 */

  }



  function goalCard(type, count) {

    const d = document.createElement('div');

    d.className = 'st-goal';

    if (type === 'score') {

      const c = document.createElement('canvas'); c.width = 92; c.height = 92;

      CC.drawTargetIcon(c, 'score');

      d.appendChild(c);

      const b = document.createElement('b'); b.textContent = count; d.appendChild(b);

      const s = document.createElement('span'); s.textContent = '目标分数'; d.appendChild(s);

      return d;

    }

    const c = document.createElement('canvas'); c.width = 92; c.height = 92;

    CC.drawTargetIcon(c, type);

    d.appendChild(c);

    const b = document.createElement('b'); b.textContent = '×' + count; d.appendChild(b);

    const s = document.createElement('span'); s.textContent = CC.targetLabel(type); d.appendChild(s);

    return d;

  }



  function renderStartProps() {

    const box = $('st-props');

    box.textContent = '';

    const defs = [['hammer', 'hammer', 'prop hammer'], ['shuffle', 'shuffle', 'prop shuffle'], ['plus', 'plus', 'prop plus']];

    for (const [k, svgKey, cls] of defs) {

      const b = document.createElement('button');

      b.type = 'button';

      b.className = 'st-prop ' + cls.split(' ')[1] + (propChoice[k] ? '' : ' off');

      b.innerHTML = (CC.PROP_SVG && CC.PROP_SVG[svgKey]) ? CC.PROP_SVG[svgKey] : k;

      const n = document.createElement('span'); n.className = 'cnt'; n.textContent = propChoice[k] ? '1' : '0';

      b.appendChild(n);

      b.addEventListener('click', () => { propChoice[k] = !propChoice[k]; renderStartProps(); });

      box.appendChild(b);

    }

  }



  async function startLevel() {

    if (!level) return;

    busy = true; selected = null; propMode = null; hint = null; pendingResult = null;

    COLS = level.cols; ROWS = level.rows;

    state = {

      moves: level.moves, score: 0, over: false,

      targets: level.targets.map(t => ({ type: t.type, count: t.count, left: t.count }))

    };

    props = { hammer: propChoice.hammer ? 1 : 0, shuffle: propChoice.shuffle ? 1 : 0, plus: propChoice.plus ? 1 : 0 };

    particles = []; rings = []; beams = []; floats = []; banner = null; flash = 0;

    hops = []; sparkles = []; nextIdle = 0;

    $('start-modal').classList.remove('show');

    $('res-modal').classList.remove('show');

    lvPage = -1;

    resize();

    const game = canvas.closest('.main');

    if (game && (game.getBoundingClientRect().top < 0 || game.getBoundingClientRect().bottom > window.innerHeight)) {

      game.scrollIntoView({ block: 'start' });

    }

    buildBoard();

    updateHud(); renderLevels(); renderProps(); loadBoard();

    await animate(320, k => {

      const e = 1 - Math.pow(1 - k, 2);

      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {

        const t = grid[r][c];

        if (t) t.py = (r - ROWS - 1) * cell + (r * cell - (r - ROWS - 1) * cell) * e;

      }

    });

    /* 预设布局自己凑成的三连，开局直接结算掉（不加分、不算目标） */

    if (findMatches()) {

      const snap = { score: state.score, left: state.targets.map(t => t.left) };

      await resolve(null);

      state.score = snap.score;

      state.targets.forEach((t, i) => { t.left = snap.left[i]; });

      updateHud();

    }

    busy = false; idleAt = performance.now();

  }



  function finish(win) {

    state.over = true;

    const stars = win ? Math.max(1, starsOf()) : 0;

    $('res-title').textContent = win ? '过关！' : '步数用完';

    $('res-stars').textContent = '本次得分 ' + state.score + ' 分';

    $('res-score').textContent = level.goal ? ('目标 ' + level.goal + ' 分') : '';

    $('res-score').style.display = level.goal ? '' : 'none';

    $('res-rank').textContent = '';

    $('res-next').style.display = win && nextLevel() ? '' : 'none';

    $('res-login').style.display = login ? 'none' : '';

    $('res-modal').classList.add('show');

    const starEl = $('res-stars');

    starEl.classList.remove('pop'); void starEl.offsetWidth; starEl.classList.add('pop');

    $('res-modal').querySelectorAll('.confetti').forEach(e => e.remove());

    if (win) {

      const cols = ['#ff5a4f', '#ffd94a', '#4fd6a8', '#3aa0d8', '#7fb2ff', '#ff8fb3'];

      for (let i = 0; i < 36; i++) {

        const el = document.createElement('div');

        el.className = 'confetti';

        el.style.left = (Math.random() * 100) + '%';

        el.style.background = cols[i % cols.length];

        el.style.animationDuration = (1.3 + Math.random() * 1.1) + 's';

        el.style.animationDelay = (Math.random() * 0.5) + 's';

        $('res-modal').appendChild(el);

        setTimeout(() => { if (el.isConnected) el.remove(); }, 3200);

      }

    }

    beep(win ? 660 : 180, win ? 0.3 : 0.35, win ? 'triangle' : 'sawtooth', 0.07);

    if (win) { setTimeout(() => beep(880, 0.3, 'triangle', 0.07), 160); say('过关！', '#ffb300'); }



    const result = { level: level.id, score: state.score, stars, cleared: win };

    renderBoard([], 'res-board', 5);

    if (level.id === 'draft' || level.id === '') { $('res-rank').textContent = '试玩草稿：不存档。'; return; }

    if (!login) {
      save = saveLocalResult(result);
      $('res-rank').textContent = '成绩已存到本机。';
      renderLevels();
      loadBoard('res-board', 5);
      return;
    }

    submitResult(result);

  }



  function submitResult(result) {

    return CC.api('/api/candy/save', { body: result })

      .then(r => {

        if (r && r.save) { save = r.save; renderLevels(); }

        if (r && r.best) $('res-rank').textContent = '新纪录！' + (r.rank ? '本关第 ' + r.rank + ' 名' : '');

        else if (r && r.save) $('res-rank').textContent = '成绩已存档。';

        if (r && r.board) { renderBoard(r.board, 'board-list', 10); renderBoard(r.board, 'res-board', 5); }

      })

      .catch(err => { $('res-rank').textContent = '存档失败：' + (err && err.message ? err.message : '未知错误'); loadBoard('res-board', 5); });

  }



  function renderMe() {

    $('me-chip').textContent = login ? (myName || '已登入') : '登入';

    $('me-chip').title = login ? myName : '登入论坛';

  }



  function refreshSession() {

    return CC.session(true).then(s => {

      const now = !!(s && s.user);

      if (now && !login) {

        login = true;

        myName = s.user.nickname || s.user.playerName || '';

        renderMe();

        return CC.api('/api/candy/save').then(r => {

          if (r && r.save) { save = r.save; renderLevels(); }

          if (pendingResult) { const p = pendingResult; pendingResult = null; return submitResult(p); }

        }).catch(() => {});

      }

      login = now;

      renderMe();

      return null;

    }).catch(() => {});

  }



  /* ---------- HUD ---------- */

  function updateHud() {

    if (!state || !level) return;

    const no = levelNo(level);

    /* 关卡名本身就叫「第 N 关」时不再重复写编号 */

    const named = no && new RegExp('^第\\s*' + no + '\\s*关$').test(level.name || '');

    $('hud-level').textContent = level.builtin

      ? ('第 ' + level.id + ' 关')

      : ((no && !named ? '第 ' + no + ' 关 · ' : '') + level.name);

    $('hud-score').textContent = state.score;

    $('hud-moves').textContent = state.moves;

    $('hud-moves-box').classList.toggle('low', state.moves <= 5 && !state.over);



    const box = $('hud-goals');

    const prev = {};

    box.querySelectorAll('.goal').forEach(g => { prev[g.dataset.k] = g.classList.contains('done'); });

    box.textContent = '';

    const add = (k, type, left, count, label) => {

      const d = document.createElement('div');

      d.className = 'goal' + (left <= 0 ? ' done' : '');

      d.dataset.k = k;

      const c = document.createElement('canvas'); c.width = 76; c.height = 76;

      CC.drawTargetIcon(c, type);

      d.appendChild(c);

      const b = document.createElement('b'); b.textContent = left <= 0 ? '' : String(left); d.appendChild(b);   /* 完成时由 CSS 画对勾 */

      d.title = label;

      if (prev[k] === false && left <= 0) d.classList.add('pop');

      box.appendChild(d);

    };

    if (level.goal) add('score', 'score', Math.max(0, level.goal - state.score), level.goal, '目标分数');

    for (const t of state.targets) add(String(t.type), t.type, t.left, t.count, CC.targetLabel(t.type));

  }



  function renderProps() {

    for (const k of ['hammer', 'shuffle', 'plus']) {

      $('prop-' + k + '-n').textContent = props[k];

      $('prop-' + k).disabled = props[k] <= 0 || !state || state.over;

      $('prop-' + k).classList.toggle('on', propMode === k);

    }

  }



  function maxCleared() {

    let m = 0;

    const recs = save.levels || {};

    /* 内置关按数字编号，只统计现存的 1..BUILTIN，忽略历史遗留的数字键 */
    for (let i = 1; i <= CC.BUILTIN.length; i++) {
      const rec = recs[String(i)];
      if (rec && rec.stars > 0) m = Math.max(m, i);
    }

    /* 投稿关按 c_ id，编号接着内置关往后 */
    customLevels.forEach(l => {
      const rec = recs[l.id];
      if (rec && rec.stars > 0) m = Math.max(m, l.no || (CC.BUILTIN.length + customLevels.indexOf(l) + 1));
    });

    return m;

  }



  function renderLevels() {

    const box = $('levels');

    const tabsBox = $('lv-tabs');

    box.textContent = '';

    const cleared = maxCleared();

    const unlockedBuiltin = Math.min(CC.BUILTIN.length, cleared + 1);

    const unlockedCustom = cleared + 1;

    const lockSvg = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" style="vertical-align:-2px"><path d="M7 10V7a5 5 0 0 1 10 0v3" fill="none" stroke="#6e4b2a" stroke-width="2.6" stroke-linecap="round"/><rect x="5" y="10" width="14" height="11" rx="3" fill="#d9a441" stroke="#5c3614" stroke-width="2"/></svg>';



    /* 投稿关卡即内置关卡：全部关卡统一成一张连续表，编号相接，不再区分投稿与内置 */

    const items = [];

    for (let i = 1; i <= CC.BUILTIN.length; i++) {

      items.push({ kind: 'builtin', no: i, id: String(i), locked: i > unlockedBuiltin });

    }

    customLevels.forEach((l, i) => {

      items.push({ kind: 'custom', no: l.no || (CC.BUILTIN.length + i + 1), id: l.id, raw: l, locked: (l.no || (CC.BUILTIN.length + i + 1)) > unlockedCustom });

    });

    items.sort((a, b) => a.no - b.no);



    /* 超过 20 关时按连续编号分章节，投稿关并入同一分层，不再单独列「投稿」标签 */

    const PAGE_SIZE = 20;

    let slice = items;

    if (tabsBox) {

      tabsBox.textContent = '';

      if (items.length > PAGE_SIZE) {

        tabsBox.classList.add('show');

        const pages = [];

        for (let s = 0; s < items.length; s += PAGE_SIZE) {

          const e = Math.min(items.length, s + PAGE_SIZE);

          pages.push({ label: (s + 1) + '-' + e, filter: it => it.no >= s + 1 && it.no <= e });

        }

        if (lvPage < 0 || lvPage >= pages.length) {

          const curIdx = level ? pages.findIndex(p => items.some(it => it.id === level.id && p.filter(it))) : 0;

          lvPage = curIdx >= 0 ? curIdx : 0;

        }

        pages.forEach((p, idx) => {

          const tb = document.createElement('button');

          tb.type = 'button';

          tb.className = 'lv-tab' + (idx === lvPage ? ' on' : '');

          tb.textContent = p.label;

          tb.addEventListener('click', () => { lvPage = idx; renderLevels(); });

          tabsBox.appendChild(tb);

        });

        slice = items.filter(pages[lvPage].filter);

      } else {

        tabsBox.classList.remove('show');

      }

    }



    for (const it of slice) {

      const rec = (save.levels || {})[it.kind === 'builtin' ? it.no : it.id];

      const bestScore = rec && (rec.best || rec.score);

      const b = document.createElement('button');

      b.type = 'button';

      /* 所有关卡同款样式：不区分投稿，不用粉色 .sub */

      b.className = 'lv' + (it.locked ? ' locked' : '') + (level && level.id === it.id ? ' cur' : '');

      b.textContent = String(it.no).padStart(2, '0');

      const st = document.createElement('span');

      st.className = 'st';

      if (bestScore) st.textContent = bestScore + '分';

      else if (it.locked) st.innerHTML = lockSvg;

      b.appendChild(st);

      b.disabled = it.locked;

      b.addEventListener('click', () => {

        if (busy) return;

        if (it.kind === 'builtin') openStart(CC.builtinLevel(it.no));

        else openCustom(it.id);

      });

      box.appendChild(b);

    }

  }

  async function openCustom(id) {

    try {

      const r = await CC.api('/api/candy/levels/' + id);

      openStart(CC.normalizeLevel(r.level));

    } catch (e) {

      say('关卡载入失败', '#ff4d4d');

    }

  }



  /* 排行榜：侧栏、准备页、结算页共用同一套渲染 */

  function renderBoard(list, elId, limit) {

    const ul = $(elId || 'board-list');

    if (!ul) return;

    ul.textContent = '';

    if (!list || !list.length) { ul.innerHTML = '<li class="empty">还没有成绩，来当第一名</li>'; return; }

    list.slice(0, limit || 10).forEach((r, i) => {

      const li = document.createElement('li');

      if (myName && r.name === myName) li.className = 'me';

      const n = document.createElement('span'); n.className = 'n'; n.textContent = String(i + 1).padStart(2, '0');

      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = r.name;

      const st = document.createElement('span'); st.className = 'st'; st.textContent = '';

      const sc = document.createElement('span'); sc.className = 'n'; sc.textContent = r.score + '分';

      li.appendChild(n); li.appendChild(nm); li.appendChild(st); li.appendChild(sc);

      ul.appendChild(li);

    });

  }



  function loadBoard(elId, limit) {

    const target = elId || 'board-list';

    if (!level || level.id === 'draft' || level.id === '') { renderBoard([], target, limit); return Promise.resolve(); }

    return CC.api('/api/candy/board?level=' + encodeURIComponent(level.id))

      .then(r => { renderBoard(r && r.board, target, limit); return r && r.board; })

      .catch(() => { renderBoard([], target, limit); return []; });

  }



  async function loadCustomLevels() {

    try {

      const r = await CC.api('/api/candy/levels');

      customLevels = ((r && r.list) || []).slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    } catch (e) { customLevels = []; }

    renderLevels();

  }



  /* ---------- 绘制 ---------- */

  function roundRect(x, y, w, h, r) {

    ctx.beginPath();

    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);

    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);

    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);

    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);

    ctx.closePath();

  }



  function drawStar(x, y, r, rot) {

    ctx.save();

    ctx.translate(x, y); ctx.rotate(rot);

    ctx.beginPath();

    for (let i = 0; i < 10; i++) {

      const a = i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;

      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);

    }

    ctx.closePath(); ctx.fill();

    ctx.restore();

  }



  function draw(now) {

    ctx.clearRect(0, 0, boardW, boardH);

    if (!level) return;



    /* 欧卡焦糖可可内凹棋盘槽 + 奶油华夫格砖 */

    roundRect(0, 0, boardW, boardH, cell * 0.28);

    const trayGrad = ctx.createLinearGradient(0, 0, 0, boardH);

    trayGrad.addColorStop(0, '#592b13');

    trayGrad.addColorStop(1, '#753c1d');

    ctx.fillStyle = trayGrad;

    ctx.fill();



    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {

      const isHole = obs[r] && obs[r][c] === 'hole';

      const pad = 2.5;

      const tx = c * cell + pad, ty = r * cell + pad, tw = cell - pad * 2;

      if (isHole) {

        /* 镂空删除格：深色凹陷槽位，让异形棋盘呈现真正的欧卡挖空感 */

        roundRect(tx + 2, ty + 2, tw - 4, tw - 4, cell * 0.18);

        ctx.fillStyle = 'rgba(28,10,3,.42)';

        ctx.fill();

        continue;

      }

      /* 瓷砖底沿立体厚度 */

      roundRect(tx, ty + 2, tw, tw - 1, cell * 0.2);

      ctx.fillStyle = (r + c) % 2 ? '#dfc08a' : '#cfa86b';

      ctx.fill();

      /* 瓷砖主面 */

      roundRect(tx, ty, tw, tw - 2.5, cell * 0.2);

      ctx.fillStyle = (r + c) % 2 ? '#fffaf0' : '#fce8be';

      ctx.fill();

      /* 顶部微弱高光边 */

      ctx.save();

      ctx.strokeStyle = 'rgba(255,255,255,.85)';

      ctx.lineWidth = 1.4;

      roundRect(tx + 1.2, ty + 1.2, tw - 2.4, tw - 4.8, cell * 0.18);

      ctx.stroke();

      ctx.restore();

    }



    /* 提示 */

    if (!state || state.over || busy || selected || propMode || !hint || Math.floor(now / 350) % 2) { /* 不画 */ }

    else {

      ctx.save();

      for (const t of hint) if (grid[t.r] && grid[t.r][t.c] === t) {

        ctx.strokeStyle = '#4a1f08'; ctx.lineWidth = Math.max(5, cell * 0.12);

        ctx.setLineDash([cell * 0.16, cell * 0.11]);

        roundRect(t.c * cell + 4, t.r * cell + 4, cell - 8, cell - 8, cell * 0.2); ctx.stroke();

        ctx.strokeStyle = '#ffe047'; ctx.lineWidth = Math.max(2.5, cell * 0.065);

        roundRect(t.c * cell + 4, t.r * cell + 4, cell - 8, cell - 8, cell * 0.2); ctx.stroke();

      }

      ctx.restore();

    }



    /* 特效：冲击环（画在糖果下面，盘面始终看得清）

     * 半径先弹出去，再一鼓一缩地抖几下 —— 消除时「变大变小」的灵动感 */

    for (let i = rings.length - 1; i >= 0; i--) {

      const g = rings[i], k = (now - g.t0) / g.dur;

      if (k >= 1) { rings.splice(i, 1); continue; }

      const out = 1 - Math.pow(1 - k, 3);

      const wob = Math.sin(k * Math.PI * g.pulse) * (1 - k) * cell * 0.18;

      const r = Math.max(cell * 0.05, g.r0 + (g.r1 - g.r0) * out + wob);

      const w = (g.rainbow ? g.width * 0.7 : g.width) * (1 - k * 0.45) * (1 + 0.22 * Math.sin(now / 70 + i));

      ctx.save();

      ctx.globalAlpha = Math.min(0.85, (1 - k) * 1.3) * (0.78 + 0.22 * Math.sin(now / 90 + i));

      ctx.lineWidth = w;

      ctx.lineCap = 'round';

      if (g.rainbow) {

        const cols = ['#ff5a4f', '#ffd94a', '#4fd6a8', '#3aa0d8', '#7fb2ff', '#ff8fb3'];

        for (let j = 0; j < 6; j++) {

          ctx.beginPath();

          ctx.strokeStyle = cols[j];

          ctx.arc(g.x, g.y, r - j * w * 0.3, now / 180 + j, now / 180 + j + Math.PI * 1.7);

          ctx.stroke();

        }

        ctx.beginPath(); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = w * 0.35;

        ctx.arc(g.x, g.y, r + w * 0.5, 0, Math.PI * 2); ctx.stroke();

      } else {

        ctx.beginPath(); ctx.strokeStyle = g.color; ctx.arc(g.x, g.y, r, 0, Math.PI * 2); ctx.stroke();

        ctx.beginPath(); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = w * 0.4;

        ctx.arc(g.x, g.y, r, 0, Math.PI * 2); ctx.stroke();

      }

      /* 反向收回来的一圈：大圈套小圈，一放一收 */

      const r2 = g.r1 * (1 - k) + g.r0 * k;

      ctx.globalAlpha = Math.min(0.55, (1 - k) * 1.1);

      ctx.lineWidth = w * 0.55;

      ctx.strokeStyle = g.rainbow ? '#ffffff' : g.color;

      ctx.beginPath(); ctx.arc(g.x, g.y, Math.max(2, r2), 0, Math.PI * 2); ctx.stroke();

      ctx.restore();

    }



    /* 糖果 */

    const idleOn = !busy && state && !state.over;

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {

      const t = grid[r] && grid[r][c];

      if (!t || t.alpha <= 0) continue;

      /* 待机：呼吸缩放 + 轻轻上下浮动 + 左右晃；轮到的那颗还会蹦一下 */

      const ph = (r * 5 + c * 9) * 0.7;

      const breathe = idleOn ? 1 + 0.035 * Math.sin(now / 520 + ph) : 1;

      const bob = idleOn ? Math.sin(now / 760 + ph * 1.3) * cell * 0.02 : 0;

      const sway = idleOn ? Math.sin(now / 1150 + ph * 0.6) * 0.06 : 0;

      let jump = 0, squash = 1;

      if (idleOn) {

        for (const h of hops) {

          if (h.t !== t) continue;

          const hk = (now - h.t0) / h.dur;

          if (hk >= 0 && hk < 1) { const s = Math.sin(hk * Math.PI); jump = s * cell * 0.16; squash = 1 + s * 0.12; }

        }

      }

      const s = cell * 0.92 * t.scale * breathe * squash;

      const cx = t.px + cell / 2, cy = t.py + cell / 2 - jump + bob;

      if (t.special) {   /* 特效糖自己带一圈会呼吸的光晕 */

        ctx.save();

        ctx.globalAlpha = 0.22 + 0.14 * Math.sin(now / 240 + ph);

        ctx.fillStyle = t.special === 'rainbow' ? '#fff3a8' : '#ffffff';

        ctx.beginPath(); ctx.arc(cx, cy, cell * (0.52 + 0.05 * Math.sin(now / 240 + ph)), 0, Math.PI * 2); ctx.fill();

        ctx.restore();

      }

      ctx.save();

      ctx.globalAlpha = Math.max(0, Math.min(1, t.alpha));

      ctx.translate(cx, cy);

      ctx.rotate(sway);

      ctx.translate(-s / 2, -s / 2);

      CC.drawPiece(ctx, t.type, t.special, s);

      ctx.restore();

    }



    /* 待机闪光：随机某颗糖的角上闪一颗小星星 */

    for (let i = sparkles.length - 1; i >= 0; i--) {

      const sp = sparkles[i], k = (now - sp.t0) / sp.dur;

      if (k >= 1) { sparkles.splice(i, 1); continue; }

      ctx.save();

      ctx.globalAlpha = Math.sin(k * Math.PI);

      ctx.fillStyle = '#ffffff';

      drawStar(sp.x, sp.y, sp.s * (0.5 + Math.sin(k * Math.PI) * 0.8), k * 2);

      ctx.restore();

    }



    /* 障碍盖在糖果上（hole 已在棋盘底做成真镂空缺口，对局中不再叠红叉） */

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {

      const o = obs[r] && obs[r][c];

      if (!o || o === 'hole') continue;

      ctx.save();

      ctx.translate(c * cell, r * cell);

      CC.drawObstacle(ctx, o, cell);

      ctx.restore();

    }



    /* 选中框：欧卡双层高亮黄金呼吸框 */

    if (selected) {

      ctx.save();

      const p = 2 + 1.8 * Math.sin(now / 120);

      roundRect(selected.c * cell + p, selected.r * cell + p, cell - p * 2, cell - p * 2, cell * 0.22);

      ctx.strokeStyle = '#4e200a'; ctx.lineWidth = Math.max(5.5, cell * 0.13);

      ctx.stroke();

      ctx.strokeStyle = '#ffd83b'; ctx.lineWidth = Math.max(3, cell * 0.075);

      ctx.stroke();

      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.4, cell * 0.03);

      ctx.stroke();

      ctx.restore();

    }



    /* 锤子瞄准框 */

    if (propMode === 'hammer' && hover && !busy) {

      ctx.save();

      ctx.strokeStyle = '#ff2d55'; ctx.lineWidth = Math.max(3, cell * 0.08);

      ctx.setLineDash([cell * 0.14, cell * 0.1]);

      roundRect(hover.c * cell + 3, hover.r * cell + 3, cell - 6, cell - 6, cell * 0.18);

      ctx.stroke();

      ctx.setLineDash([]);

      ctx.globalAlpha = 0.22; ctx.fillStyle = '#ff2d55';

      roundRect(hover.c * cell + 3, hover.r * cell + 3, cell - 6, cell - 6, cell * 0.18); ctx.fill();

      ctx.restore();

    }



    /* 特效：光束 */

    for (let i = beams.length - 1; i >= 0; i--) {

      const b = beams[i], k = (now - b.t0) / b.dur;

      if (k >= 1) { beams.splice(i, 1); continue; }

      ctx.save();

      ctx.globalAlpha = (1 - k) * 0.6;

      const w = cell * (0.9 - k * 0.6);

      const grad = b.dir === 'h'

        ? ctx.createLinearGradient(0, b.y - w / 2, 0, b.y + w / 2)

        : ctx.createLinearGradient(b.x - w / 2, 0, b.x + w / 2, 0);

      grad.addColorStop(0, 'rgba(255,255,255,0)');

      grad.addColorStop(0.5, 'rgba(255,255,255,.95)');

      grad.addColorStop(1, 'rgba(255,255,255,0)');

      ctx.fillStyle = grad;

      if (b.dir === 'h') ctx.fillRect(0, b.y - w / 2, boardW, w);

      else ctx.fillRect(b.x - w / 2, 0, w, boardH);

      ctx.restore();

    }



    /* 特效：粒子 */

    for (let i = particles.length - 1; i >= 0; i--) {

      const p = particles[i];

      p.x += p.vx; p.y += p.vy; p.vy += (p.g || 0.14); p.life -= p.img ? 0.03 : 0.03;

      if (p.life <= 0) { particles.splice(i, 1); continue; }

      ctx.save();

      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.4));

      if (p.img) {   /* 彩虹糖粒子：直接画糖果图片，边飞边转 */

        const im = CC.images[p.img];

        if (im && im.complete && im.naturalWidth > 0) {

          const s = p.r * 2 * (0.55 + 0.45 * p.life);

          ctx.translate(p.x, p.y);

          ctx.rotate(p.rot + (1 - p.life) * 6);

          ctx.drawImage(im, -s / 2, -s / 2, s, s);

        } else {

          ctx.fillStyle = '#ffd24a';

          ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.6, 0, Math.PI * 2); ctx.fill();

        }

      } else {

        ctx.fillStyle = p.color;

        if (p.star) drawStar(p.x, p.y, p.r * 1.5, p.rot + p.life * 4);

        else { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill(); }

      }

      ctx.restore();

    }



    /* 全屏闪光（画在飘字下面，数字不被冲淡） */

    if (flash > 0.01) {

      ctx.save(); ctx.globalAlpha = flash; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, boardW, boardH); ctx.restore();

      flash *= 0.86;

    }



    /* 飘字：欧卡深棕厚描边 + 暖金渐变立体字 */

    for (let i = floats.length - 1; i >= 0; i--) {

      const f = floats[i], k = (now - f.t0) / 900;

      if (k >= 1) { floats.splice(i, 1); continue; }

      ctx.save();

      ctx.globalAlpha = 1 - k * k;

      const fs = Math.round(cell * (f.big ? 0.48 : 0.36));

      ctx.font = '900 ' + fs + 'px "CandyFont","Trebuchet MS",sans-serif';

      ctx.textAlign = 'center';

      ctx.lineJoin = 'round';

      const y = f.y - k * cell * 0.92;

      ctx.lineWidth = cell * 0.16; ctx.strokeStyle = '#451b08';

      ctx.strokeText(f.text, f.x, y + 2);

      ctx.strokeText(f.text, f.x, y);

      const fg = ctx.createLinearGradient(0, y - fs * 0.8, 0, y);

      fg.addColorStop(0, '#fff9c4');

      fg.addColorStop(0.5, '#ffd52e');

      fg.addColorStop(1, '#ff9100');

      ctx.fillStyle = fg;

      ctx.fillText(f.text, f.x, y);

      ctx.restore();

    }



    /* 大字横幅：欧卡皇家绶带立体大字 */

    if (banner) {

      const k = (now - banner.t0) / banner.dur;

      if (k >= 1) banner = null;

      else {

        const s = k < 0.2 ? 0.5 + k * 3 : 1 + Math.sin(k * Math.PI) * 0.12;

        const size = Math.round(cell * (banner.small ? 0.42 : 0.64));

        ctx.save();

        ctx.globalAlpha = k > 0.75 ? (1 - k) * 4 : 1;

        ctx.translate(boardW / 2, boardH * (banner.small ? 0.26 : 0.42));

        ctx.scale(s, s);

        ctx.font = '900 ' + size + 'px "CandyFont","YouYuan","幼圆","PingFang SC",sans-serif';

        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

        ctx.lineJoin = 'round';

        if (banner.small) {

          const w = ctx.measureText(banner.text).width + size * 1.05;

          roundRect(-w / 2, -size * 0.76, w, size * 1.52, size * 0.76);

          ctx.fillStyle = '#fff6de'; ctx.fill();

          ctx.lineWidth = 3.5; ctx.strokeStyle = '#54240c'; ctx.stroke();

        }

        ctx.lineWidth = cell * 0.19; ctx.strokeStyle = '#3f1706';

        ctx.strokeText(banner.text, 0, 3);

        ctx.strokeText(banner.text, 0, 0);

        const bg = ctx.createLinearGradient(0, -size * 0.55, 0, size * 0.55);

        bg.addColorStop(0, '#fffbe0');

        bg.addColorStop(0.45, banner.color);

        bg.addColorStop(1, banner.color);

        ctx.fillStyle = bg; ctx.fillText(banner.text, 0, 0);

        ctx.restore();

      }

    }

  }



  function loop(now) {

    /* 待机时每隔一会儿让一颗糖蹦一下、另一颗闪一颗星，盘面不死板 */

    if (state && !busy && !state.over && now > nextIdle) {

      nextIdle = now + 650 + Math.random() * 600;

      const r = (Math.random() * ROWS) | 0, c = (Math.random() * COLS) | 0;

      const t = grid[r] && grid[r][c];

      if (t) { hops.push({ t, t0: now, dur: 460 }); if (hops.length > 6) hops.shift(); }

      const r2 = (Math.random() * ROWS) | 0, c2 = (Math.random() * COLS) | 0;

      if (grid[r2] && grid[r2][c2]) {

        sparkles.push({ x: c2 * cell + cell * (0.18 + Math.random() * 0.64), y: r2 * cell + cell * (0.18 + Math.random() * 0.64), t0: now, dur: 620, s: cell * (0.1 + Math.random() * 0.08) });

        if (sparkles.length > 8) sparkles.shift();

      }

    }

    draw(now);

    if (state && !busy && !state.over && !hint && now - idleAt > 5000) hint = findMove();

    requestAnimationFrame(loop);

  }



  /* ---------- 输入 ---------- */

  function cellAt(ev) {

    const rect = canvas.getBoundingClientRect();

    const x = (ev.clientX - rect.left) * (boardW / rect.width);

    const y = (ev.clientY - rect.top) * (boardH / rect.height);

    const c = Math.floor(x / cell), r = Math.floor(y / cell);

    if (!inb(r, c)) return null;

    return { r, c };

  }

  const adjacent = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1;



  canvas.addEventListener('pointerdown', ev => {

    if (!state || busy || state.over) return;

    const pos = cellAt(ev);

    if (!pos) return;

    hint = null; idleAt = performance.now();

    const t = grid[pos.r][pos.c];

    if (propMode === 'hammer') { useHammer(pos.r, pos.c); return; }

    if (!t) { selected = null; return; }

    drag = { t, x: ev.clientX, y: ev.clientY, done: false };

    if (selected && selected !== t && adjacent(selected, t)) {

      drag.done = true;

      const a = selected; selected = null;

      trySwap(a, t);

      return;

    }

    selected = (selected === t) ? null : t;

  });

  canvas.addEventListener('pointermove', ev => {

    if (!drag) { hover = cellAt(ev); return; }

    if (drag.done || busy) return;

    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;

    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;

    const t = drag.t;

    const r2 = Math.abs(dx) > Math.abs(dy) ? t.r : t.r + (dy > 0 ? 1 : -1);

    const c2 = Math.abs(dx) > Math.abs(dy) ? t.c + (dx > 0 ? 1 : -1) : t.c;

    drag.done = true;

    selected = null;

    if (inb(r2, c2) && grid[r2][c2]) trySwap(t, grid[r2][c2]);

  });

  window.addEventListener('pointerup', () => { drag = null; });

  canvas.addEventListener('pointerleave', () => { hover = null; });



  async function useHammer(r, c) {

    if (props.hammer <= 0 || (!grid[r][c] && obs[r][c] !== 'crate')) return;

    props.hammer--; propMode = null; renderProps();

    busy = true;

    await removeCells(expandBlast([key(r, c)]), [], 1, { adjacent: false });

    await collapse();

    await resolve(null);

    await afterMove();

    busy = false; idleAt = performance.now();

  }



  $('prop-hammer').addEventListener('click', () => {

    propMode = propMode === 'hammer' ? null : 'hammer'; selected = null; renderProps();

    if (propMode) say('点一格敲掉', '#ff9d2e');

  });

  $('prop-shuffle').addEventListener('click', async () => {

    if (!state || busy || state.over || props.shuffle <= 0) return;

    props.shuffle--; renderProps(); busy = true;

    await shuffleBoard();

    busy = false; idleAt = performance.now();

  });

  $('prop-plus').addEventListener('click', () => {

    if (!state || state.over || props.plus <= 0) return;

    props.plus--; state.moves += 5; renderProps(); updateHud(); say('步数 +5', '#ff7aa6');

  });

  $('btn-sound').addEventListener('click', () => {

    soundOn = !soundOn;

    const btn = $('btn-sound');

    btn.classList.toggle('muted', !soundOn);

    if (!btn.querySelector('svg')) btn.textContent = soundOn ? '🔊' : '🔇';

  });

  $('st-go').addEventListener('click', startLevel);

  $('st-back').addEventListener('click', () => { $('start-modal').classList.remove('show'); });

  $('res-retry').addEventListener('click', () => { if (level) openStart(level); });

  $('res-next').addEventListener('click', () => {

    const nx = nextLevel();

    if (!nx) return;

    if (nx.builtin) openStart(nx); else openCustom(nx.id);

  });

  $('res-login').addEventListener('click', doLogin);

  $('me-chip').addEventListener('click', () => { if (!login) doLogin(); });

  window.addEventListener('focus', () => { if (!login) refreshSession(); });

  window.addEventListener('resize', resize);



  /* 登入弹窗关掉后刷新一次状态；刚打完的那局会补存 */

  async function doLogin() {

    const user = await CC.openLogin();

    if (user) await refreshSession();

  }



  /* ---------- 启动 ---------- */

  (async () => {

    try {

      const s = await CC.session();

      login = !!(s && s.user);

      if (login) myName = s.user.nickname || s.user.playerName || '';

    } catch (e) { login = false; }

    try {

      const r = await CC.api('/api/candy/save');

      if (r && r.login) { save = r.save || save; login = true; }
      else if (!login) { save = loadLocalSave(); }

    } catch (e) { if (!login) save = loadLocalSave(); }

    if (document.fonts && document.fonts.load) document.fonts.load('900 20px "CandyFont"').catch(() => {});

    renderMe();

    renderLevels();

    loadCustomLevels();

    requestAnimationFrame(loop);



    /* 编辑器草稿试玩：/candy.html?draft=1 */

    const qs = new URLSearchParams(location.search);

    if (qs.get('draft')) {

      try {

        const raw = JSON.parse(localStorage.getItem('candy-draft') || 'null');

        const lv = CC.normalizeLevel(Object.assign({ id: 'draft', name: '草稿试玩' }, raw || {}));

        openStart(lv);

        return;

      } catch (e) { say('草稿读取失败', '#ff4d4d'); }

    }

    openStart(CC.builtinLevel(1));

  })();



  /* 自动化测试用入口 */

  window.__candy = {

    get state() { return state; },

    get level() { return level; },

    get grid() { return grid; },

    get obs() { return obs; },

    get busy() { return busy; },

    get props() { return props; },

    get customLevels() { return customLevels; },

    get fx() { return { particles: particles.length, candyParticles: particles.filter(p => p.img).length, rings: rings.length, hops: hops.length, sparkles: sparkles.length, spawned: spawnedLog.slice() }; },

    findMove, findMatches, trySwap, startLevel, openStart,

    get size() { return { COLS, ROWS, cell, boardPx }; }

  };

})();

