'use strict';
window.PhotoInk = function (viewer) {
  const canvas = viewer.querySelector('canvas');
  const image = viewer.querySelector('img');
  const status = viewer.querySelector('[data-ink-status]');
  const buttons = [...viewer.querySelectorAll('[data-ink]')];
  const commits = document.createElement('canvas');
  const base = commits.getContext('2d'), display = canvas.getContext('2d');
  let tool = '', session, stroke, timer, frame;
  let serial = Promise.resolve();

  function select(next) {
    finish();
    tool = next;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.ink === tool));
    canvas.style.pointerEvents = tool ? 'auto' : 'none';
    canvas.style.cursor = tool === 'erase' ? 'cell' : 'crosshair';
  }
  for (const button of buttons) button.onclick = () => select(tool === button.dataset.ink ? '' : button.dataset.ink);

  function paint(ctx, op) {
    const w = canvas.width, h = canvas.height, p = op.points;
    const radius = Math.max(w,h) / 260;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(p[0]*w/65535, p[1]*h/65535);
    if (p.length === 2) {
      const dot = (size,color) => {
        ctx.beginPath();
        ctx.arc(p[0]*w/65535,p[1]*h/65535,radius*size,0,2*Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
      };
      if (op.tool === 'erase') {
        ctx.globalCompositeOperation = 'destination-out';
        dot(3,'#000');
        ctx.globalCompositeOperation = 'source-over';
      } else { dot(.8,'#fff'); dot(.5,'#ed3045'); }
      return;
    }
    for (let i=2; i<p.length; i+=2) ctx.lineTo(p[i]*w/65535, p[i+1]*h/65535);
    if (op.tool === 'erase') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = radius * 6;
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    } else {
      ctx.lineWidth = radius * 1.6;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.lineWidth = radius;
      ctx.strokeStyle = '#ed3045';
      ctx.stroke();
    }
  }
  // Only replay the unacknowledged tail. The base follows the server's order,
  // including strokes from other players while the local pointer is down.
  function redraw() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!session) return;
      display.clearRect(0,0,canvas.width,canvas.height);
      display.drawImage(commits,0,0);
      for (const op of session.pending.values()) paint(display,op);
      if (stroke && stroke.dirty) paint(display,stroke);
    });
  }
  function flush() {
    clearTimeout(timer);
    timer = 0;
    if (!stroke?.dirty) return;
    const current = session;
    const id = current.prefix + '-' + (++current.seq);
    const op = {id, tool:stroke.tool, points:stroke.points};
    stroke.points = op.points.slice(-2);
    stroke.dirty = false;
    current.pending.set(id, op);
    serial = serial.then(async () => {
      if (current.retired) return;
      const r = await fetch(current.url, {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify(op), signal:AbortSignal.timeout(8000)});
      if (!r.ok) throw Error((await r.json()).error || '未能保存标注');
    }).catch(err => {
      current.pending.delete(id);
      if (current === session) {
        status.textContent = err.message || '标注未保存，请重试';
        redraw();
      }
    });
  }
  function finish() {
    if (!stroke) return;
    flush();
    const id = stroke.pointer;
    stroke = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  function add(e) {
    if (!stroke || e.pointerId !== stroke.pointer) return;
    const rect = canvas.getBoundingClientRect();
    const norm = n => Math.round(Math.max(0,Math.min(1,n))*65535);
    const x = norm((e.clientX-rect.left)/rect.width), y = norm((e.clientY-rect.top)/rect.height);
    const p = stroke.points;
    if (x === p.at(-2) && y === p.at(-1)) return;
    p.push(x,y);
    stroke.dirty = true;
    if (p.length >= 512) flush();
    else if (!timer) timer = setTimeout(flush,120);
    redraw();
  }
  canvas.onpointerdown = e => {
    if (!session?.ready || !tool || stroke || e.button !== 0) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    stroke = {pointer:e.pointerId,tool,points:[]};
    add(e);
  };
  canvas.onpointermove = add;
  canvas.onpointerup = e => {
    if (stroke?.pointer === e.pointerId) { add(e); finish(); }
  };
  canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (stroke?.pointer === e.pointerId) finish();
  };

  function close() {
    select('');
    session?.events?.close();
    session = null;
    buttons.forEach(b => b.disabled = true);
    canvas.width = commits.width = 1;
    status.textContent = '';
  }
  async function open(channel, me, photo) {
    close();
    const url = '/api/shared-photo/ink?' + new URLSearchParams({channel, me, photo});
    const current = session = {url, pending:new Map(), seq:0, prefix:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)};
    status.textContent = '正在同步…';
    try { await image.decode(); } catch {}
    if (session !== current) return;
    if (!image.naturalWidth || !image.naturalHeight) { status.textContent = '图片加载失败'; return; }
    const scale = 2048 / Math.max(image.naturalWidth,image.naturalHeight);
    canvas.width = commits.width = Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height = commits.height = Math.max(1,Math.round(image.naturalHeight*scale));
    const events = current.events = new EventSource(url);
    events.addEventListener('history', e => {
      if (session !== current) return;
      base.clearRect(0,0,canvas.width,canvas.height);
      for (const op of JSON.parse(e.data)) { paint(base,op); current.pending.delete(op.id); }
      current.ready = true;
      status.textContent = '全员可标注';
      buttons.forEach(b => b.disabled = false);
      redraw();
    });
    events.onmessage = e => {
      if (session !== current) return;
      const op = JSON.parse(e.data);
      current.pending.delete(op.id);
      paint(base,op);
      redraw();
    };
    events.onerror = () => {
      if (session !== current) return;
      select('');
      current.ready = false;
      buttons.forEach(b => b.disabled = true);
      status.textContent = events.readyState === EventSource.CLOSED ? '标注不可用' : '正在重连…';
    };
    events.addEventListener('retired', () => {
      if (session !== current) return;
      current.retired = true;
      close();
      status.textContent = '图片已更新';
    });
  }
  return { open, close };
};
