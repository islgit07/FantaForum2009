'use strict';
/* 猫薄荷糖店 · 关卡编辑器
 * 画完可以「试玩」（写进 localStorage 的草稿，游戏页 /candy.html?draft=1 读取）
 * 或「投稿上架」（POST /api/candy/levels，投稿即上架）。
 */
(function () {
  const CC = window.CandyCommon;
  const $ = id => document.getElementById(id);
  const canvas = $('grid');
  const ctx = canvas.getContext('2d');

  let cols = 8, rows = 8, colors = 4;
  let cells = CC.blankCells(cols, rows);
  let tool = 'random';
  let cellPx = 52, boardW = 416, boardH = 416;
  let painting = false;
  let targets = [];          /* [{type, count}] */
  let login = false, myName = '';

  /* ---------- 画笔表 ---------- */
  const TOOLS = [
    { id: 'random', name: '随机糖果', icon: null },
    { id: 'c0', name: CC.KIND[0].name, candy: 0 },
    { id: 'c1', name: CC.KIND[1].name, candy: 1 },
    { id: 'c2', name: CC.KIND[2].name, candy: 2 },
    { id: 'c3', name: CC.KIND[3].name, candy: 3 },
    { id: 'c4', name: CC.KIND[4].name, candy: 4 },
    { id: 'c5', name: CC.KIND[5].name, candy: 5 },
    { id: 'sh', name: '横向特效', special: 'h' },
    { id: 'sv', name: '纵向特效', special: 'v' },
    { id: 'sb', name: '爆炸特效', special: 'bomb' },
    { id: 'sr', name: '彩虹糖', special: 'rainbow' },
    { id: 'ice', name: '冰块', obs: 'ice' },
    { id: 'ice2', name: '厚冰块', obs: 'ice2' },
    { id: 'chain', name: '锁链', obs: 'chain' },
    { id: 'crate', name: '木箱', obs: 'crate' },
    { id: 'hole', name: '删除格', obs: 'hole' },
    { id: 'box', name: '盲盒', obs: 'box' },
    { id: 'vport', name: '上下口', obs: 'vport' },
    { id: 'hport', name: '左右口', obs: 'hport' },
    { id: 'erase', name: '橡皮擦', icon: 'erase' }
  ];

  function toolIcon(t) {
    const cv = document.createElement('canvas');
    cv.width = 68; cv.height = 68;
    const c = cv.getContext('2d');
    if (t.candy !== undefined) CC.drawPiece(c, t.candy, '', 68);
    else if (t.special) CC.drawPiece(c, t.special === 'rainbow' ? -1 : 0, t.special, 68);
    else if (t.obs) CC.drawObstacle(c, t.obs, 68);
    else if (t.id === 'erase') {
      /* 粉色橡皮：圆角方块 + 白色叉 */
      c.fillStyle = '#ff8fb3';
      c.beginPath(); c.roundRect ? c.roundRect(6, 6, 56, 56, 18) : c.rect(6, 6, 56, 56); c.fill();
      c.strokeStyle = '#ffffff'; c.lineWidth = 8; c.lineCap = 'round';
      c.beginPath(); c.moveTo(22, 22); c.lineTo(46, 46); c.moveTo(46, 22); c.lineTo(22, 46); c.stroke();
    } else {
      /* 随机糖果：奶油圆片 + 问号 */
      const g = c.createRadialGradient(26, 22, 4, 34, 34, 32);
      g.addColorStop(0, '#fff6dc'); g.addColorStop(1, '#ffcf6b');
      c.fillStyle = g;
      c.beginPath(); c.arc(34, 34, 29, 0, Math.PI * 2); c.fill();
      c.lineWidth = 5; c.strokeStyle = '#ffffff'; c.stroke();
      c.font = '900 40px "CandyFont","Trebuchet MS",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineJoin = 'round'; c.lineWidth = 7; c.strokeStyle = '#a07b52';
      c.strokeText('?', 34, 37); c.fillStyle = '#ffffff'; c.fillText('?', 34, 37);
    }
    return cv;
  }

  function renderTools() {
    const box = $('tools');
    box.textContent = '';
    for (const t of TOOLS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tool' + (tool === t.id ? ' on' : '');
      b.disabled = t.candy !== undefined && t.candy >= colors;
      b.appendChild(toolIcon(t));
      const s = document.createElement('div'); s.textContent = t.name;
      b.appendChild(s);
      b.addEventListener('click', () => { tool = t.id; renderTools(); });
      box.appendChild(b);
    }
  }

  /* ---------- 画板 ---------- */
  function layout() {
    const card = canvas.parentElement;
    const maxW = Math.max(240, Math.min(card.clientWidth - 20, 520));
    cellPx = Math.max(26, Math.floor(maxW / cols));
    boardW = cellPx * cols; boardH = cellPx * rows;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = boardW * dpr; canvas.height = boardH * dpr;
    canvas.style.width = boardW + 'px'; canvas.style.height = boardH + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw() {
    ctx.clearRect(0, 0, boardW, boardH);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = c * cellPx, y = r * cellPx;
      ctx.fillStyle = (r + c) % 2 ? '#fff6dc' : '#ffeebf';
      ctx.fillRect(x, y, cellPx, cellPx);
      const cell = cells[r * cols + c];
      if (CC.NO_HOLD.indexOf(cell.o) >= 0) { ctx.save(); ctx.translate(x, y); CC.drawObstacle(ctx, cell.o, cellPx); ctx.restore(); continue; }
      if (cell.t !== null || cell.s) {
        ctx.save();
        ctx.translate(x + cellPx * 0.04, y + cellPx * 0.04);
        CC.drawPiece(ctx, cell.s === 'rainbow' ? -1 : (cell.t === null ? 0 : cell.t), cell.s, cellPx * 0.92);
        ctx.globalAlpha = cell.t === null && cell.s !== 'rainbow' ? 0.55 : 1;   /* 半透明＝这一格是随机糖果 */
        ctx.restore();
      } else {
        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.translate(x + cellPx * 0.04, y + cellPx * 0.04);
        CC.drawPiece(ctx, (r * 2 + c) % colors, '', cellPx * 0.92);
        ctx.restore();
      }
      if (cell.o) { ctx.save(); ctx.translate(x, y); CC.drawObstacle(ctx, cell.o, cellPx); ctx.restore(); }
    }
  }

  function paintAt(ev) {
    const rect = canvas.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * (boardW / rect.width);
    const y = (ev.clientY - rect.top) * (boardH / rect.height);
    const c = Math.floor(x / cellPx), r = Math.floor(y / cellPx);
    if (r < 0 || r >= rows || c < 0 || c >= cols) return;
    const i = r * cols + c;
    const cell = cells[i];
    const t = TOOLS.find(x2 => x2.id === tool);
    if (!t) return;
    if (t.id === 'random' || t.id === 'erase') { cell.t = null; cell.s = ''; cell.o = ''; }
    else if (t.candy !== undefined) { cell.t = t.candy; cell.s = ''; cell.o = ''; }
    else if (t.special) { cell.s = t.special; cell.t = t.special === 'rainbow' ? -1 : null; cell.o = ''; }
    else if (t.obs) {
      if (CC.NO_HOLD.indexOf(t.obs) >= 0) { cell.t = null; cell.s = ''; }   /* 木箱/删除格/盲盒/连通口不叠糖果 */
      cell.o = t.obs;
    }
    draw(); renderStat();
  }

  canvas.addEventListener('pointerdown', ev => { painting = true; paintAt(ev); });
  canvas.addEventListener('pointermove', ev => { if (painting) paintAt(ev); });
  window.addEventListener('pointerup', () => { painting = false; });

  function renderStat() {
    let ice = 0, crate = 0, chain = 0, hole = 0, box = 0, port = 0, preset = 0;
    for (const c of cells) {
      if (c.o === 'ice') ice += 1;
      if (c.o === 'ice2') ice += 2;
      if (c.o === 'crate') crate++;
      if (c.o === 'chain') chain++;
      if (c.o === 'hole') hole++;
      if (c.o === 'box') box++;
      if (c.o === 'vport' || c.o === 'hport') port++;
      if (c.t !== null || c.s) preset++;
    }
    const bits = [cols + '×' + rows, '预设 ' + preset + ' 格', '冰层 ' + ice];
    if (crate) bits.push('木箱 ' + crate);
    if (chain) bits.push('锁链 ' + chain);
    if (hole) bits.push('删除 ' + hole);
    if (box) bits.push('盲盒 ' + box);
    if (port) bits.push('连通口 ' + port);
    $('stat').textContent = bits.join(' · ');
  }

  /* ---------- 设置项 ---------- */
  function seg(boxId, values, current, onPick) {
    const box = $(boxId);
    box.textContent = '';
    for (const v of values) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = v === current ? 'on' : '';
      b.textContent = String(v);
      b.addEventListener('click', () => onPick(v));
      box.appendChild(b);
    }
  }

  function renderSegs() {
    seg('seg-cols', [6, 7, 8, 9], cols, v => { resizeGrid(v, rows); });
    seg('seg-rows', [6, 7, 8, 9, 10], rows, v => { resizeGrid(cols, v); });
    seg('seg-colors', [4, 5, 6], colors, v => {
      colors = v;
      cells.forEach(c => { if (c.t !== null && c.t >= colors) c.t = null; });
      targets = targets.filter(t => typeof t.type !== 'number' || t.type < colors);
      if (tool.startsWith('c') && Number(tool.slice(1)) >= colors) tool = 'random';
      renderTools(); renderTargets(); draw(); renderStat(); renderSegs();
    });
  }

  function resizeGrid(nc, nr) {
    const old = cells, oc = cols, or = rows;
    cols = nc; rows = nr;
    cells = CC.blankCells(cols, rows);
    for (let r = 0; r < Math.min(or, rows); r++) for (let c = 0; c < Math.min(oc, cols); c++) cells[r * cols + c] = old[r * oc + c];
    layout(); draw(); renderStat(); renderSegs();
  }

  function renderTargets() {
    const box = $('targets');
    box.textContent = '';
    for (const [i, t] of targets.entries()) {
      const row = document.createElement('div');
      row.className = 'tg';
      const cv = document.createElement('canvas'); cv.width = 60; cv.height = 60;
      CC.drawTargetIcon(cv, t.type);
      row.appendChild(cv);
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = CC.targetLabel(t.type);
      row.appendChild(nm);
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '1'; inp.max = '99'; inp.value = String(t.count);
      inp.addEventListener('input', () => { t.count = Math.max(1, Math.min(99, Math.floor(Number(inp.value) || 1))); });
      row.appendChild(inp);
      const del = document.createElement('button');
      del.type = 'button'; del.textContent = '×';
      del.addEventListener('click', () => { targets.splice(i, 1); renderTargets(); });
      row.appendChild(del);
      box.appendChild(row);
    }
    const add = $('tg-add');
    add.textContent = '';
    const mk = (type, label) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = '+ ' + label;
      b.disabled = targets.length >= 4 || targets.some(t => t.type === type);
      b.addEventListener('click', () => { targets.push({ type, count: 12 }); renderTargets(); });
      add.appendChild(b);
    };
    for (let i = 0; i < colors; i++) mk(i, CC.KIND[i].name);
    mk('ice', '冰块');
    mk('crate', '木箱');
    mk('box', '盲盒');
  }

  /* ---------- 收集 / 校验 / 提交 ---------- */
  function collect() {
    return {
      name: $('f-name').value.trim(),
      cols, rows, colors,
      moves: Math.floor(Number($('f-moves').value) || 20),
      goal: Math.floor(Number($('f-goal').value) || 0),
      targets: targets.map(t => ({ type: t.type, count: t.count })),
      cells: cells.map(c => ({ t: c.t, s: c.s, o: c.o }))
    };
  }

  function say(text, ok) {
    const el = $('msg');
    el.textContent = text;
    el.className = 'msg ' + (ok ? 'ok' : 'err');
  }

  function validate() {
    const raw = collect();
    const typed = raw.name;
    if (raw.cells.every(c => c.t === null && !c.s && !c.o)) throw new Error('摆点东西吧，全是随机糖果没法叫关卡。');
    if (!raw.targets.length && raw.goal <= 0) throw new Error('至少要有一个目标：消除数量或目标分数。');
    const ice = cells.reduce((s, c) => s + (c.o === 'ice' ? 1 : c.o === 'ice2' ? 2 : 0), 0);
    const crate = cells.filter(c => c.o === 'crate').length;
    const box = cells.filter(c => c.o === 'box').length;
    for (const t of raw.targets) {
      if (t.type === 'ice' && t.count > ice) throw new Error('冰块目标比棋盘上的冰层还多。');
      if (t.type === 'crate' && t.count > crate) throw new Error('木箱目标比棋盘上的木箱还多。');
      if (t.type === 'box' && t.count > box) throw new Error('盲盒目标比棋盘上的盲盒还多。');
    }
    const lv = CC.normalizeLevel(raw);
    if (!typed) lv.name = '';   /* 名字留空：交给服务器按「最新的下一关」自动命名 */
    return lv;
  }

  $('btn-clear').addEventListener('click', () => { cells = CC.blankCells(cols, rows); draw(); renderStat(); });
  $('btn-random').addEventListener('click', () => {
    cells = cells.map(c => c.o === 'crate' ? c : { t: Math.floor(Math.random() * colors), s: '', o: c.o });
    draw(); renderStat();
  });

  $('btn-test').addEventListener('click', () => {
    try {
      const lv = validate();
      localStorage.setItem('candy-draft', JSON.stringify(lv));
      say('草稿已保存，正在打开试玩…', true);
      window.open('/candy.html?draft=1', '_blank');
    } catch (e) { say(e.message, false); }
  });

  $('btn-submit').addEventListener('click', async () => {
    if (!login) { say('先登入论坛账号才能投稿。', false); pollLogin(); return; }
    let lv;
    try { lv = validate(); } catch (e) { say(e.message, false); return; }
    const btn = $('btn-submit');
    btn.disabled = true;
    try {
      const r = await CC.api('/api/candy/levels', { body: lv });
      say('投稿成功！「' + r.level.name + '」已经是正式关卡（第 ' + r.level.no + ' 关），大家都能玩了。', true);
      localStorage.removeItem('candy-draft');
      $('f-name').value = '';
      await loadNextNo();
    } catch (e) {
      say(e && e.message ? e.message : '投稿失败', false);
    } finally { btn.disabled = false; }
  });

  /* 默认关卡名 = 最新的下一关：问服务器要编号，名字留空时自动填上 */
  let nextNo = 0;
  async function loadNextNo() {
    try {
      const r = await CC.api('/api/candy/levels');
      nextNo = (r && r.nextNo) || (CC.BUILTIN.length + ((r && r.list) || []).length + 1);
    } catch (e) { nextNo = CC.BUILTIN.length + 1; }
    const f = $('f-name');
    f.placeholder = '留空就自动叫「第 ' + nextNo + ' 关」';
    if (!f.value.trim()) f.value = '第 ' + nextNo + ' 关';
  }

  function renderMe() {
    $('me-chip').textContent = login ? ('已登入：' + myName) : '未登入 · 点此登入';
    const who = $('who');
    if (who) who.textContent = login
      ? ('投稿人：' + myName + '（你的论坛账号，关卡会记在你名下）')
      : '投稿前要先登入论坛账号，投稿人会记成你的论坛名字。';
  }
  async function pollLogin() {
    const user = await CC.openLogin();
    if (user) await refreshSession();
  }
  function refreshSession() {
    return CC.session(true).then(s => {
      login = !!(s && s.user);
      if (login) myName = s.user.nickname || s.user.playerName || '';
      renderMe();
    }).catch(() => {});
  }
  $('me-chip').addEventListener('click', () => { if (!login) pollLogin(); });
  window.addEventListener('focus', () => { if (!login) refreshSession(); });
  window.addEventListener('resize', () => { layout(); draw(); });

  /* ---------- 启动 ---------- */
  (async () => {
    try {
      const s = await CC.session();
      login = !!(s && s.user);
      if (login) myName = s.user.nickname || s.user.playerName || '';
    } catch (e) { login = false; }
    renderMe();
    layout(); renderTools(); renderSegs(); renderTargets(); draw(); renderStat();
    try {
      const draft = JSON.parse(localStorage.getItem('candy-draft') || 'null');
      if (draft && Array.isArray(draft.cells)) {
        const lv = CC.normalizeLevel(draft);
        cols = lv.cols; rows = lv.rows; colors = lv.colors;
        cells = lv.cells.map(c => ({ t: c.t, s: c.s, o: c.o }));
        targets = lv.targets.map(t => ({ type: t.type, count: t.count }));
        $('f-name').value = lv.name === '草稿试玩' ? '' : lv.name;
        $('f-moves').value = lv.moves; $('f-goal').value = lv.goal;
        layout(); renderTools(); renderSegs(); renderTargets(); draw(); renderStat();
        say('已载入上次的草稿。', true);
      }
    } catch (e) { /* 草稿坏了就当没有 */ }
    await loadNextNo();   /* 名字还空着就填上「最新的下一关」 */
  })();

  window.__candyEditor = {
    get cells() { return cells; },
    get size() { return { cols, rows, colors }; },
    get targets() { return targets; },
    collect, validate, paint: (toolId, r, c) => { const keep = tool; tool = toolId; const rect = canvas.getBoundingClientRect(); paintAt({ clientX: rect.left + (c + 0.5) * cellPx * (rect.width / boardW), clientY: rect.top + (r + 0.5) * cellPx * (rect.height / boardH) }); tool = keep; }
  };
})();
