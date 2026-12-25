/* 即时战斗服务端：单频道单房间 · SSE 推送 + POST 动作 · 全程复用跑团桌身份与角色卡 */
'use strict';
const E = require('./duel.engine');
const TICK = 30;

function createDuel(store, { settle = async () => {}, canonAccount = v => String(v == null ? '' : v) } = {}) {
  const rooms = new Map();

  async function context(chId) {
    const room = await store.loadState();
    const ch = (room.channels || []).find(c => c.id === chId);
    if (!ch) return null;
    const dm = ch.dm ? String(ch.dm.clientId || '') : '';
    const messages = store.messages || [];
    /* 参与人数上限取频道最新邀请卡的设置，默认 10 */
    let limit = 10;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if ((m.channel || 'main') === chId && m.meta && m.meta.type === 'duel_invite') {
        limit = Math.max(1, Math.min(20, Math.round(Number(m.meta.maxPlayers) || 10)));
        break;
      }
    }
    return { ch, dm, limit, cards: typeof store.listCharacters === 'function' ? await store.listCharacters() : store.characters || [] };
  }

  function roomOf(chId, ctx) {
    let r = rooms.get(chId);
    if (!r) {
      r = { key: chId, g: E.fresh(), clients: new Set(), empty: 0, limit: ctx.limit };
      r.g.maxPlayers = ctx.limit;
      rooms.set(chId, r);
    }
    if (r.limit !== ctx.limit) { r.limit = ctx.limit; r.g.maxPlayers = ctx.limit; }
    return r;
  }

  function infoOf(r, c) {
    return {
      info: 1, kp: c.kp, hasKP: !!r.dm, id: c.p ? c.p.id : 0,
      count: r.g.players.filter(p => p.online).length, limit: r.limit,
      names: r.g.players.map(p => [p.id, p.name, p.portrait, p.avatar]),
      enemy: r.g.enemy, phase: r.g.phase,
    };
  }

  function send(res, event, data) {
    try { res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'); } catch { /* closed */ }
  }
  function broadcast(r, event, build) {
    for (const c of r.clients) send(c.res, event, build(c));
  }

  function settleRoom(r) {
    const g = r.g;
    if (!g.fight || !['won', 'lost'].includes(g.phase) || g.settlement === 'done'
        || r.settling || Date.now() < (r.retryAt || 0)) return;
    if (!g.result) g.result = E.result(g, r.key);
    g.settlement = 'pending';
    r.settling = Promise.resolve().then(() => settle(g.result)).then(() => {
      g.settlement = 'done';
      broadcast(r, 'view', c => E.view(g, c.p, c.kp));
    }).catch(err => {
      g.settlement = 'retrying'; r.retryAt = Date.now() + 1000;
      console.error('[duel settlement]', r.key, err.message);
      broadcast(r, 'view', c => E.view(g, c.p, c.kp));
    }).finally(() => { r.settling = null; });
  }

  function join(r, c, card, ctx) {
    const g = r.g;
    c.card = String(card || '');
    c.kp = !!r.dm && r.dm === c.me;
    if (c.kp) {
      c.p = null;
      /* 主持人可能刷新过页面，指令序号从头数：这里跟着归零，否则新序号会被当成过期指令 */
      if (r.g.fight) r.g.fight.inputSeq = 0;
      return true;
    }
    /* 一张角色卡一个参战位：同一个账号的多张卡可以各自进场 */
    let p = card ? g.players.find(x => x.user === c.me && x.card === card)
      : g.players.find(x => x.user === c.me);
    let added = false;
    if (!p) {
      if (g.players.length >= r.limit) {
        const i = g.players.findIndex(v => !v.online && ['wait', 'won', 'lost'].includes(g.phase));
        if (i < 0) return false;
        g.players.splice(i, 1);
      }
      const id = Array.from({ length: r.limit }, (_, i) => i + 1).find(i => !g.players.some(v => v.id === i));
      p = { user: c.me, id, name: Array.from(c.me).slice(0, 14).join('') };
      E.resetPlayer(p);
      g.players.push(p);
      added = true;
    }
    /* 玩家可能刷新过页面，指令序号从头数：这里跟着归零，否则新序号会被当成过期指令 */
    p.inputSeq = 0;
    if (added || !['play', 'pause'].includes(g.phase)) {
      const picked = card ? ctx.cards.find(x => x.id === card && x.ownerClientId === c.me)
        : ctx.cards.find(x => x.ownerClientId === c.me && !x.isNpc);
      E.prepare(p, picked);
      p.card = picked?.id || '';
    }
    p.online = true; p.dx = p.dy = 0;
    c.p = p;
    return true;
  }

  function leave(r, c) {
    r.clients.delete(c);
    if (c.p && ![...r.clients].some(x => x.p === c.p)) { c.p.online = false; c.p.gone = Date.now(); c.p.dx = c.p.dy = 0; }
    r.empty = Date.now();
    if (r.g.phase === 'play' && !r.g.players.some(p => p.online && !p.ghost)) r.g.phase = 'pause';
    broadcast(r, 'info', x => infoOf(r, x));
  }

  async function handle(req, res, url, forumPlayer) {
    const p = url.pathname;
    const isAction = p === '/api/duel/action' && req.method === 'POST';
    let body = {};
    if (isAction) {
      try {
        const raw = await new Promise((ok, no) => {
          let s = '';
          req.on('data', d => { s += d; if (s.length > 8192) no(new Error('too large')); });
          req.on('end', () => ok(s));
          req.on('error', no);
        });
        body = JSON.parse(raw);
      } catch { res.writeHead(400).end('bad json'); return; }
      if (!body || typeof body !== 'object') body = {};
    }
    /* 身份：页面上切过号就按页面账号算（和跑团桌其它接口一致），页面没带账号才用论坛登录头。
     * 否则主持人切到别的号进场，仍会被当成主持人而不是玩家。 */
    const me = canonAccount(isAction ? body.me : url.searchParams.get('me')) || canonAccount(forumPlayer);
    if (!me) { res.writeHead(403).end('未登录'); return; }
    const chId = String(url.searchParams.get('ch') || 'main');
    const cached = rooms.get(chId);
    /* 移动/攻击高频动作直接复用上次订阅时的上下文，不再每次全量遍历房间与消息 */
    let ctx = (p === '/api/duel/action' && cached?.ctx) ? cached.ctx : await context(chId);
    if (!ctx) { res.writeHead(404).end('频道不存在'); return; }
    const r = roomOf(chId, ctx);
    r.ctx = ctx; r.dm = ctx.dm;

    /* ---- SSE 订阅：加入战场并持续接收状态 ---- */
    if (p === '/api/duel/stream' && req.method === 'GET') {
      const c = { res, me, p: null, kp: false, bucket: 0, stamp: 0 };
      if (!join(r, c, String(url.searchParams.get('card') || ''), ctx)) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        });
        send(res, 'full', { limit: r.limit, message: '本场参与人数已满，请稍后再试或请主持人调高上限。' });
        res.end(); return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      r.clients.add(c); r.empty = 0;
      /* 新玩家加入后立即向全房间广播 info，否则主持人端在线人数/名字不刷新，
         按钮会一直停在「等待玩家进入」且不可点 */
      broadcast(r, 'info', x => infoOf(r, x));
      send(res, 'view', E.view(r.g, c.p, c.kp));
      req.on('close', () => leave(r, c));
      return;
    }

    if (!isAction) return false;
    /* ---- POST 动作 ---- */
    const act = String(body.act || '');
    const isKp = !!r.dm && r.dm === me;
    /* 动作要落到发请求的那张卡的连接上（同一账号可能同时有多张卡在场） */
    const wantCard = String(body.card || '');
    const c = [...r.clients].find(x => x.me === me && (!wantCard || x.card === wantCard))
      || { me, card: wantCard, kp: isKp, p: r.g.players.find(x => x.user === me && (!wantCard || x.card === wantCard)) };
    const now = Date.now();
    if (now - c.stamp >= 1000) { c.stamp = now; c.bucket = 0; }
    if (++c.bucket > 60) { res.writeHead(429).end('too fast'); return; }

    if (['start', 'pause', 'resume', 'end', 'auto'].includes(act)) {
      if (!isKp) { res.writeHead(403).end('只有频道主持人可操作'); return; }
      if (act === 'start' && ['wait', 'won', 'lost'].includes(r.g.phase)) {
        const previousId = r.g.id;
        settleRoom(r);
        if (r.settling) await r.settling;
        if (r.g.fight && r.g.settlement !== 'done') { res.writeHead(503).end('结算中，请稍后再开场'); return; }
        ctx = await context(chId); r.ctx = ctx;
        if (!ctx || ctx.dm !== me) { res.writeHead(403).end('主持人已变更'); return; }
        if (r.g.id !== previousId || !['wait', 'won', 'lost'].includes(r.g.phase)) { res.writeHead(409).end('本场已开场'); return; }
        if (body.enemy) r.g.enemy = String(body.enemy).slice(0, 18) || '未知怪谈';
        if (Number.isFinite(Number(body.maxPlayers))) {
          r.limit = Math.max(1, Math.min(20, Math.round(Number(body.maxPlayers))));
          r.g.maxPlayers = r.limit;
        }
        E.start(r.g, body, ctx.cards);
      } else if (act === 'pause' && r.g.phase === 'play') r.g.phase = 'pause';
      else if (act === 'resume' && r.g.phase === 'pause') r.g.phase = 'play';
      else if (act === 'end' && ['play', 'pause'].includes(r.g.phase)) { r.g.phase = 'lost'; r.g.aborted = true; }
      else if (act === 'auto' && r.g.fight) {
        r.g.fight.auto = !r.g.fight.auto;
        r.g.fight.dx = r.g.fight.dy = 0;
      }
    } else if (act === 'move' || act === 'attack' || act === 'dash') {
      /* 主持人控制黑球（Boss），玩家控制自己的角色；此前 KP 的 move/attack 一律 403。
       * 冲刺只有玩家有：冷却中没冲成就回 {"ok":0}，页面据此撤掉本地预判的那段冲刺 */
      const actor = c.kp ? r.g.fight : c.p;
      if (!actor) { res.writeHead(403).end('未加入战场'); return; }
      const cast = E.duelAction(r.g, actor, act === 'attack' ? { move: 'attack' }
        : act === 'dash' ? { move: 'dash', dx: body.dx, dy: body.dy, dash: body.dash } : { dx: body.dx, dy: body.dy, seq: body.seq }, c.kp);
      if (act === 'dash' && !cast) { res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":0}'); return; }
    } else {
      res.writeHead(400).end('unknown action'); return;
    }
    settleRoom(r);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":1}');
    if (act !== 'move') broadcast(r, 'view', x => E.view(r.g, x.p, x.kp));
    if (['start', 'pause', 'resume', 'end', 'auto'].includes(act)) broadcast(r, 'info', x => infoOf(r, x));
  }

  let last = Date.now(), frame = 0;
  setInterval(() => {
    const now = Date.now(), dt = Math.min(.15, (now - last) / 1000);
    last = now; frame++;
    for (const [id, r] of rooms) {
      settleRoom(r);
      if (!r.clients.size) { if (now - r.empty > 300000 && !r.settling && r.g.settlement !== 'retrying') rooms.delete(id); continue; }
      const phase = r.g.phase;
      E.tick(r.g, dt);
      settleRoom(r);
      if (phase === 'play' || phase !== r.g.phase || frame % 30 === 0) broadcast(r, 'view', c => E.view(r.g, c.p, c.kp));
      if (frame % 30 === 0) broadcast(r, 'info', c => infoOf(r, c));
    }
  }, TICK);

  return { handle };
}
module.exports = { createDuel };
