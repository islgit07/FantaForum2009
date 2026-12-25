#!/usr/bin/env node
/* 怪啖论坛 · 调查委托模块
 * 由 server.js 通过 installQuests(ctx) 注入依赖后注册路由。
 *
 * 数据模型（落在同一个 db.json 的 DB.quests）：
 *   { id, seq, title, kind:'main'|'side', cover, desc,
 *     place, when, requirements, status:'open'|'closed',
 *     authorId, author, anon, threadId, votes:[{id,label,voters:[]}],
 *     voteOpenAt, voteCloseAt,   // 投票开放时间窗（ms，null = 立即开放 / 不设截止）
 *     createdAt, updatedAt, deleted }
 *
 * 重要委托（main）= 主线，红色标记；普通委托（side）= 支线，白色标记，由用户自行发布。
 * 两种委托都可以自选是否带投票；投票是否可投由 voteOpenAt / voteCloseAt 决定。
 */
'use strict';

const DEFAULT_COVER = '/assets/quest-default.webp';

module.exports = function installQuests(ctx) {
  const {
    DB, save, route, broadcast, sessionUser, isAdmin,
    httpError, sendJSON, readJSON, text, requireText, uid, saveImage, verUrl, removeFile, bodyLimit, mentionMeta, unlockAchievement
  } = ctx;

  /* ---------- 数据初始化 ---------- */
  function ensureShape() {
    if (!Array.isArray(DB.quests)) DB.quests = [];
    if (!('questSeq' in DB)) DB.questSeq = 0;
    if (!Array.isArray(DB.questComments)) DB.questComments = [];
    if (!('questCommentSeq' in DB)) DB.questCommentSeq = 0;
    for (const q of DB.quests) {
      if (!Array.isArray(q.votes)) q.votes = [];
      q.votes.forEach(v => { if (!Array.isArray(v.voters)) v.voters = []; });
      if (!q.status) q.status = 'open';
      if (typeof q.deleted !== 'boolean') q.deleted = false;
      /* 投票时间窗：老数据没有这两个字段，视为「立即开放、不设截止」 */
      if (!('voteOpenAt' in q) || !Number.isFinite(q.voteOpenAt)) q.voteOpenAt = null;
      if (!('voteCloseAt' in q) || !Number.isFinite(q.voteCloseAt)) q.voteCloseAt = null;
      /* 多轮投票：第 1 轮沿用 q.votes / q.voteOpenAt / q.voteCloseAt；第 2 轮起存进 voteRounds */
      if (!Array.isArray(q.voteRounds)) q.voteRounds = [];
      for (const r of q.voteRounds) {
        if (!Array.isArray(r.options)) r.options = [];
        r.options.forEach(v => { if (!Array.isArray(v.voters)) v.voters = []; });
        if (!r.id) r.id = 'r' + Date.now().toString(36);
        if (!Number.isFinite(r.openAt)) r.openAt = null;
        if (!Number.isFinite(r.closeAt)) r.closeAt = null;
        if (!Number.isFinite(r.createdAt)) r.createdAt = Date.now();
      }
      /* 报名名单：[{userId, name, ts}] */
      if (!Array.isArray(q.participants)) q.participants = [];
      q.participants = q.participants.filter(p => p && p.userId);
      /* 玩法模式：normal 普通 / anko 安科（作者出选项、掷骰决定）/ anka 安价（读者出主意、作者按楼层执行） */
      if (q.playMode !== 'anko' && q.playMode !== 'anka') q.playMode = 'normal';
      if (!q.ankoResult || typeof q.ankoResult !== 'object') q.ankoResult = null;
      if (!q.ankaResult || typeof q.ankaResult !== 'object') q.ankaResult = null;
      /* 安价：每一轮（页）的采纳都留档，旧数据把当前采纳补进历史 */
      if (!Array.isArray(q.ankaPicks)) q.ankaPicks = [];
      q.ankaPicks = q.ankaPicks.filter(p => p && p.commentId);
      if (q.ankaResult && q.ankaResult.commentId &&
          !q.ankaPicks.some(p => p.commentId === q.ankaResult.commentId)) {
        q.ankaPicks.push({ ...q.ankaResult });
      }
      q.ankaPicks.sort((a, b) => (a.at || 0) - (b.at || 0));
      if (q.ankaPicks.length > 200) q.ankaPicks = q.ankaPicks.slice(-200);
      /* 多轮安科：第 1 轮沿用 q.votes / q.ankoResult；第 2 轮起存进 ankoRounds */
      if (!Array.isArray(q.ankoRounds)) q.ankoRounds = [];
      for (const r of q.ankoRounds) {
        if (!Array.isArray(r.options)) r.options = [];
        if (!r.id) r.id = 'a' + Date.now().toString(36);
        if (!Number.isFinite(r.createdAt)) r.createdAt = Date.now();
        if (r.result && typeof r.result !== 'object') r.result = null;
      }
    }
  }
  ensureShape();

  /* ---------- 工具 ---------- */
  function findQuest(id) {
    return DB.quests.find(q => q.id === id && !q.deleted) || null;
  }
  /* 只认 https 图片地址，避免 data:/javascript: 混进封面 */
  function safeImageUrl(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (s.length < 12 || s.length > 1200) return null;
    if (!/^https:\/\/[^\s"'<>\\]+$/i.test(s)) return null;
    if (!/\.(png|jpe?g|gif|webp|avif)(\?[^\s"'<>]*)?$/i.test(s)) return null;
    return s;
  }
  /* 站内直传封面：只接受本模块自己写入的目录，避免把任意 /files/ 路径当封面 */
  function localCoverUrl(raw) {
    const s = String(raw == null ? '' : raw).trim();
    return /^\/files\/quest-covers\/[A-Za-z0-9_-]+\.(png|jpe?g|webp)(\?v=\d+)?$/i.test(s) ? s : null;
  }
  function excerptOf(s, n) {
    return String(s == null ? '' : s)
      .replace(/<img\b[^>]*>/gi, '〔图片〕')
      .replace(/\[emoji:\d+\]/g, '〔表情〕')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, n || 96);
  }
  /* 委托评论：网名与头像实时取用户档案，改名/换头像后旧评论同步更新 */
  // 依照入库顺序分轮编号。保留已删除玩家的楼号，兼容旧的全局楼号。
  function pageFloors(q) {
    const counts = new Map(), floors = new Map();
    for (const c of DB.questComments) {
      if (c.questId !== q.id || (q.authorId && c.authorId === q.authorId)) continue;
      const page = c.page || 1;
      const floor = (counts.get(page) || 0) + 1;
      counts.set(page, floor);
      floors.set(c.id, floor);
    }
    return { counts, floors };
  }
  function commentsOf(qid, meId, adminView = false) {
    const q = DB.quests.find(x => x.id === qid);
    const { floors } = pageFloors(q);
    return DB.questComments
      .filter(c => c.questId === qid && !c.deleted)
      /* 同一毫秒多条留言时按入库顺序稳定排序，保证列表顺序与 pageFloors 楼号完全一致 */
      .map((c, i) => ({ c, i }))
      .sort((a, b) => (a.c.createdAt - b.c.createdAt) || (a.i - b.i))
      .map(({ c }) => {
        const u = c.authorId && DB.users.find(x => x.id === c.authorId);
        return {
          id: c.id,
          author: u ? u.nickname : c.author,
          authorId: c.authorId || null,
          avatar: (u && u.avatar) || c.avatar || null,
          noProfile: !!u && c.noProfile,
          text: c.text,
          markdown: c.markdown === true,
          createdAt: c.createdAt,
          floor: floors.get(c.id) || 0,
          page: c.page || 1,
          images: Array.isArray(c.images) ? c.images : [],
          isOwner: !!(q && q.authorId && c.authorId === q.authorId),
          editedAt: c.editedAt || 0,
          canEdit: !!adminView || (!!meId && c.authorId === meId),
          canDelete: !!meId && c.authorId === meId
        };
      });
  }
  function commentCountOf(qid) {
    return DB.questComments.filter(c => c.questId === qid && !c.deleted).length;
  }
  /* 评论当前页：取现存评论里最大的页码，新评论默认落在这一页 */
  function maxCommentPage(qid) {
    return DB.questComments.reduce((m, c) =>
      (c.questId === qid && !c.deleted ? Math.max(m, c.page || 1) : m), 1);
  }

  /* 统一的多轮视图：第 1 轮是 q.votes 的镜像，第 2 轮起来自 q.voteRounds。
   * options 保留原数组引用，写入 voters 会直接落到 DB 对象上。 */
  function roundsOf(q) {
    const rounds = [];
    if ((q.votes || []).length) {
      rounds.push({
        id: 'r1', index: 1, title: q.voteTitle || '', options: q.votes,
        openAt: q.voteOpenAt || null, closeAt: q.voteCloseAt || null,
        createdAt: q.createdAt || 0
      });
    }
    (q.voteRounds || []).forEach((r, i) => {
      rounds.push({
        id: r.id || ('r' + (i + 2)), index: rounds.length + 1, title: r.title || '',
        options: r.options || [], openAt: r.openAt || null, closeAt: r.closeAt || null,
        createdAt: r.createdAt || 0
      });
    });
    return rounds;
  }
  /* 多轮安科统一视图：第 1 轮是 q.votes + q.ankoResult 的镜像，第 2 轮起来自 q.ankoRounds。
   * 每一轮各自持有自己的选项与掷骰结果，历史全部保留。 */
  function ankoRoundsOf(q) {
    const rounds = [];
    if ((q.votes || []).length) {
      rounds.push({
        id: 'a1', index: 1, title: q.voteTitle || '', options: q.votes,
        result: q.ankoResult || null, createdAt: q.createdAt || 0
      });
    }
    (q.ankoRounds || []).forEach((r, i) => {
      rounds.push({
        id: r.id || ('a' + (i + 2)), index: rounds.length + 1, title: r.title || '',
        options: r.options || [], result: r.result || null, createdAt: r.createdAt || 0
      });
    });
    return rounds;
  }
  /* 单轮状态：none 无选项 / pending 未开放 / open 进行中 / closed 已结束 */
  function roundState(r, q) {
    if (!(r.options || []).length) return 'none';
    if (q.status === 'closed') return 'closed';
    const n = Date.now();
    if (Number.isFinite(r.openAt) && n < r.openAt) return 'pending';
    if (Number.isFinite(r.closeAt) && n >= r.closeAt) return 'closed';
    return 'open';
  }
  function voteTotal(q) {
    return roundsOf(q).reduce((a, r) => a + (r.options || []).reduce((x, v) => x + (v.voters || []).length, 0), 0);
  }
  /* 投票开放时间：接受 ms 数字 / ISO / datetime-local 字符串；空值 = 不设限 */
  function parseMoment(raw, label) {
    if (raw == null || raw === '') return null;
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
    const n = Date.parse(String(raw));
    if (!Number.isFinite(n)) throw httpError(400, label + '格式不正确。');
    return n;
  }
  /* 报名名单：昵称与头像实时取档案，改名/换头像后自动跟随 */
  function participantsOf(q) {
    return (q.participants || [])
      .map(p => {
        const u = p.userId && DB.users.find(x => x.id === p.userId);
        return {
          userId: p.userId,
          name: u ? u.nickname : (p.name || '匿名'),
          avatar: (u && u.avatar) || null,
          ts: p.ts || 0
        };
      })
      .sort((a, b) => a.ts - b.ts);
  }

  /* 整体投票状态（列表用）：none 无投票 / pending 未开放 / open 进行中 / closed 已结束 */
  function voteState(q) {
    const rounds = roundsOf(q);
    if (!rounds.length) return 'none';
    if (q.status === 'closed') return 'closed';
    const states = rounds.map(r => roundState(r, q));
    if (states.includes('open')) return 'open';
    if (states.includes('pending')) return 'pending';
    return 'closed';
  }
  function publicQuest(q, meId, full, adminView) {
    const author = DB.users.find(u => u.id === q.authorId);
    const out = {
      id: q.id,
      title: q.title,
      kind: q.kind,
      status: q.status,
      playMode: q.playMode || 'normal',
      ankoResult: q.ankoResult || null,
      ankaResult: q.ankaResult && !(q.authorId && DB.questComments.some(c =>
        c.questId === q.id && c.id === q.ankaResult.commentId && c.authorId === q.authorId))
        ? { ...q.ankaResult, floor: pageFloors(q).floors.get(q.ankaResult.commentId) || q.ankaResult.floor } : null,
      /* 安价历史：每一轮采纳都保留（含楼层与采纳时的文字快照）。
       * 老数据 / 启动时 DB 尚未加载完的情况，用当前采纳补出第一条历史。 */
      ankaPicks: ((q.ankaPicks && q.ankaPicks.length) ? q.ankaPicks
        : (q.ankaResult && q.ankaResult.commentId ? [q.ankaResult] : []))
        .filter(p => !(q.authorId && DB.questComments.some(c =>
          c.questId === q.id && c.id === p.commentId && c.authorId === q.authorId)))
        .map(p => ({ ...p, floor: pageFloors(q).floors.get(p.commentId) || p.floor || 0 })),
      cover: q.cover || DEFAULT_COVER,
      place: q.place || '',
      when: q.when || '',
      author: q.anon ? '匿名' : (author ? author.nickname : (q.author || '')),
      authorId: q.anon ? null : q.authorId,
      avatar: q.anon ? null : (author && author.avatar) || null,
      anon: !!q.anon,
      createdAt: q.createdAt,
      updatedAt: q.updatedAt,
      threadId: q.threadId || null,
      voteTotal: voteTotal(q),
      voteState: voteState(q),
      voteOpenAt: q.voteOpenAt || null,
      voteCloseAt: q.voteCloseAt || null,
      participantCount: participantsOf(q).length,
      joined: !!meId && (q.participants || []).some(p => p.userId === meId),
      commentCount: commentCountOf(q.id),
      excerpt: excerptOf(q.desc, 96)
    };
    if (full) {
      /* 标题里的 @提及：解析成可点进个人主页的链接元数据（沿用聊天/帖子的提及口径） */
      out.titleMentions = typeof mentionMeta === 'function' ? mentionMeta(q.title) : [];
      out.desc = q.desc || '';
      out.markdown = q.markdown === true;
      out.requirements = q.requirements || '';
      out.votes = (q.votes || []).map(v => ({
        id: v.id,
        label: v.label,
        count: (v.voters || []).length,
        mine: !!(meId && (v.voters || []).includes(meId))
      }));
      out.myVote = meId ? ((q.votes.find(v => (v.voters || []).includes(meId)) || {}).id || null) : null;
      out.canVote = !!meId && voteState(q) === 'open';
      out.participants = participantsOf(q);
      out.editable = !!meId && q.authorId === meId && !q.anon;
      out.canManage = out.editable || !!adminView;
      /* 安科掷骰 / 安价采纳：只有委托人（非匿名）或管理员可操作 */
      out.canRoll = out.canManage && q.playMode === 'anko';
      out.canPick = out.canManage && q.playMode === 'anka';
      /* 多轮投票：逐轮独立状态、票数、我的选择；委托人可在结案前追加下一轮 */
      out.voteRounds = roundsOf(q).map(r => {
        const total = (r.options || []).reduce((a, v) => a + (v.voters || []).length, 0);
        const st = roundState(r, q);
        return {
          id: r.id,
          index: r.index,
          title: r.title || ('第 ' + r.index + ' 轮'),
          state: st,
          openAt: r.openAt || null,
          closeAt: r.closeAt || null,
          total,
          options: (r.options || []).map(v => ({
            id: v.id,
            label: v.label,
            count: (v.voters || []).length,
            mine: !!(meId && (v.voters || []).includes(meId))
          })),
          myVote: meId ? (((r.options || []).find(v => (v.voters || []).includes(meId)) || {}).id || null) : null,
          canVote: !!meId && st === 'open'
        };
      });
      out.canAddRound = !!(out.canManage && q.playMode === 'normal' && q.status === 'open' && (q.votes || []).length);
      /* 多轮安科：逐轮独立的选项与掷骰结果（历史全留）；委托人可在结案前追加下一轮 */
      out.ankoRounds = ankoRoundsOf(q).map(r => ({
        id: r.id,
        index: r.index,
        title: r.title || ('第 ' + r.index + ' 轮'),
        options: (r.options || []).map(v => ({ id: v.id, label: v.label })),
        result: r.result
          ? { face: r.result.face, index: r.result.index, label: r.result.label, at: r.result.at || 0 }
          : null
      }));
      out.canAddAnkoRound = !!(out.canManage && q.playMode === 'anko' && q.status === 'open' && (q.votes || []).length);
      /* 后台编辑委托人时用得到：即使匿名也给出真实作者 id */
      if (adminView) out.rawAuthorId = q.authorId || null;
      out.comments = commentsOf(q.id, meId, adminView);
      out.commentTotal = commentCountOf(q.id);
      out.maxPage = maxCommentPage(q.id);
    }
    return out;
  }
  function requireUser(req, msg) {
    const u = sessionUser(req);
    if (!u) throw httpError(401, msg || '请先登入怪啖论坛。');
    if (u.mutedUntil && Date.now() < u.mutedUntil) throw httpError(403, '你当前处于禁言状态，暂时不能发布委托。');
    return u;
  }
  /* 投票选项：2~6 项，空项丢掉 */
  function parseOptions(raw) {
    const list = (Array.isArray(raw) ? raw : [])
      .map(x => text(x, 40, '选项'))
      .filter(Boolean);
    if (list.length < 2) throw httpError(400, '开启投票至少需要填写两个选项。');
    if (list.length > 6) throw httpError(400, '投票选项最多 6 个。');
    return list.map((label, i) => ({ id: 'opt' + (i + 1), label, voters: [] }));
  }

  /* ---------- 列表 ---------- */
  route('GET', /^\/api\/quests$/, async (req, res, m, url) => {
    const me = sessionUser(req);
    const kind = url.searchParams.get('kind') || '';
    const status = url.searchParams.get('status') || '';
    const list = DB.quests
      .filter(q => !q.deleted)
      .filter(q => !kind || q.kind === kind)
      .filter(q => !status || status === 'all' || q.status === status)
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'main' ? -1 : 1;   // 重要委托置顶
        return b.createdAt - a.createdAt;
      });
    sendJSON(res, 200, {
      quests: list.map(q => publicQuest(q, me && me.id)),
      mainCount: DB.quests.filter(q => !q.deleted && q.kind === 'main' && q.status === 'open').length,
      sideCount: DB.quests.filter(q => !q.deleted && q.kind === 'side' && q.status === 'open').length
    });
  });

  /* ---------- 详情 ---------- */
  route('GET', /^\/api\/quests\/([a-z0-9]+)$/, async (req, res, m) => {
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    const me = sessionUser(req);
    sendJSON(res, 200, { quest: publicQuest(q, me && me.id, true, isAdmin(req)) });
  });

  /* ---------- 发布委托 ---------- */
  route('POST', /^\/api\/quests$/, async (req, res) => {
    const admin = isAdmin(req);
    const u = admin ? null : requireUser(req);
    const b = await readJSON(req, bodyLimit);
    const kind = b.kind === 'main' ? 'main' : 'side';
    if (kind === 'main' && !admin) throw httpError(403, '重要委托（主线）只能由管理员发布。');
    /* 管理员会话不是玩家会话（u 为 null），后台也能直接发布普通委托 */

    const title = requireText(b.title, 80, '委托标题');
    const desc = requireText(b.desc, 10000, '委托描述');
    const place = text(b.place, 120, '委托地点');
    const when = text(b.when == null ? b.time : b.when, 120, '委托时间');
    const requirements = text(b.requirements, 600, '委托要求');
    /* 取消玩家匿名委托：登录玩家发布一律实名；仅重要委托/管理员代发保留「委托发布处」官方署名 */
    const anon = (!u || kind === 'main') ? true : false;
    const threadId = b.threadId ? String(b.threadId) : null;
    if (threadId && !DB.threads.some(t => t.id === threadId)) throw httpError(400, '关联的帖子不存在。');

    const id = uid();
    let cover = null;
    if (b.image) {
      const local = localCoverUrl(b.image);
      const ext = local || safeImageUrl(b.image);
      if (ext) cover = ext;
      else if (/^data:image\/(png|jpeg|webp);base64,/i.test(String(b.image))) {
        cover = verUrl(await saveImage(b.image, 'quest-covers', id));
      } else throw httpError(400, '委托图片只支持上传 PNG / JPG / WebP，或 https 图片直链。');
    }

    /* 玩法模式：normal 普通 / anko 安科（作者出选项、掷骰决定）/ anka 安价（读者出主意、按楼层执行） */
    const playMode = b.playMode === 'anko' ? 'anko' : (b.playMode === 'anka' ? 'anka' : 'normal');
    /* 投票 / 安科选项：传了选项或显式 vote=true 才建 */
    const rawOptions = Array.isArray(b.options) ? b.options : [];
    const wantsVote = rawOptions.length > 0 || !!b.vote;
    const votes = wantsVote ? parseOptions(rawOptions) : [];
    if (playMode === 'anko' && votes.length < 2) throw httpError(400, '安科模式需要填写至少两个选项。');
    let voteOpenAt = votes.length ? parseMoment(b.voteOpenAt, '投票开放时间') : null;
    let voteCloseAt = votes.length ? parseMoment(b.voteCloseAt, '投票截止时间') : null;
    if (voteOpenAt && voteCloseAt && voteCloseAt <= voteOpenAt) {
      throw httpError(400, '投票截止时间必须晚于开放时间。');
    }
    if (playMode === 'anko') { voteOpenAt = null; voteCloseAt = null; }

    const quest = {
      id,
      seq: ++DB.questSeq,
      title, kind, cover, playMode,
      ankoResult: null,
      ankaResult: null,
      desc, place, when, requirements,
      markdown: b.markdown === true,
      status: 'open',
      authorId: u ? u.id : null,
      author: !u ? '委托发布处' : (anon ? (kind === 'main' ? '委托发布处' : '匿名') : (u.nickname || '')),
      anon,
      threadId,
      /* 投票可选：给了选项或显式 vote=true 才建投票；时间窗可留空 */
      votes: votes.length ? votes : [],
      voteTitle: votes.length ? text(b.voteTitle, 60, '投票题目') : '',
      voteOpenAt: votes.length ? voteOpenAt : null,
      voteCloseAt: votes.length ? voteCloseAt : null,
      participants: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      deleted: false
    };
    DB.quests.push(quest);
    await save();
    broadcast('quest', { questId: id, action: 'new' });
    sendJSON(res, 200, { quest: publicQuest(quest, u && u.id, true, admin) });
  });

  /* ---------- 编辑委托（委托人本人或管理员） ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/edit$/, async (req, res, m) => {
    const admin = isAdmin(req);
    const u = admin ? null : requireUser(req);
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (!admin && (!u || q.authorId !== u.id)) throw httpError(403, '只有委托人或管理员可以编辑这条委托。');
    if (q.anon && !admin) throw httpError(403, '匿名委托不能由发布者编辑，请联系管理员。');
    const b = await readJSON(req, bodyLimit);

    if ('title' in b) q.title = requireText(b.title, 80, '委托标题');
    if ('desc' in b) q.desc = requireText(b.desc, 10000, '委托描述');
    if (typeof b.markdown === 'boolean') q.markdown = b.markdown;
    if ('place' in b) q.place = text(b.place, 120, '委托地点');
    if ('when' in b) q.when = text(b.when, 120, '委托时间');
    if ('requirements' in b) q.requirements = text(b.requirements, 600, '委托要求');
    if ('kind' in b) q.kind = b.kind === 'main' ? 'main' : 'side';
    if ('status' in b) q.status = b.status === 'closed' ? 'closed' : 'open';
    /* 已取消玩家匿名委托：不再接受 anon 字段。管理员如需设官方署名，用下方 authorId=null */

    /* 委托人：仅管理员可改（含改为「委托发布处」官方署名） */
    if (admin && 'authorId' in b) {
      const aid = b.authorId ? String(b.authorId) : null;
      if (aid) {
        const au = DB.users.find(x => x.id === aid);
        if (!au) throw httpError(400, '指定的委托人账号不存在。');
        q.authorId = au.id;
        q.author = au.nickname || au.playerName || '';
        q.anon = false;
      } else {
        q.authorId = null;
        q.author = '委托发布处';
        q.anon = true;
      }
    }

    /* 封面：不传=保持；空串=清空回默认图标；https=外链；data:=上传 */
    if ('cover' in b) {
      if (!b.cover) q.cover = null;
      else {
        const url = localCoverUrl(b.cover) || safeImageUrl(b.cover);
        if (url) q.cover = url;
        else if (/^data:image\/(png|jpeg|webp);base64,/i.test(String(b.cover))) q.cover = verUrl(await saveImage(b.cover, 'quest-covers', q.id));
        else throw httpError(400, '封面只支持上传 PNG / JPG / WebP，或 https 图片直链。');
      }
    }

    /* 投票选项：已有投票记录时只能改文字，不能增删 */
    if (Array.isArray(b.options)) {
      const labels = b.options
        .map(x => (typeof x === 'string' ? x : x && x.label))
        .map(x => text(x, 40, '选项'))
        .filter(Boolean);
      if (labels.length === 1) throw httpError(400, '投票选项要么留空，要么至少两项。');
      if (labels.length > 6) throw httpError(400, '投票选项最多 6 个。');
      const old = q.votes || [];
      const voted = old.some(v => (v.voters || []).length);
      if (voted && labels.length !== old.length) {
        throw httpError(400, '该委托已有投票记录，只能修改选项文字，不能增删选项。');
      }
      q.votes = labels.map((label, i) => {
        const prev = old[i];
        return { id: (prev && prev.id) || ('opt' + (i + 1)), label, voters: (prev && prev.voters) || [] };
      });
    }

    /* 第 1 轮题目与时间窗（空 = 立即开放 / 不设截止） */
    if ('voteTitle' in b) q.voteTitle = text(b.voteTitle, 60, '投票题目');
    if ('voteOpenAt' in b) q.voteOpenAt = parseMoment(b.voteOpenAt, '投票开放时间');
    if ('voteCloseAt' in b) q.voteCloseAt = parseMoment(b.voteCloseAt, '投票截止时间');
    if (!(q.votes || []).length) {
      q.voteOpenAt = null;
      q.voteCloseAt = null;
    } else if (q.voteOpenAt && q.voteCloseAt && q.voteCloseAt <= q.voteOpenAt) {
      throw httpError(400, '投票截止时间必须晚于开放时间。');
    }

    q.updatedAt = Date.now();
    await save();
    broadcast('quest', { questId: q.id, action: 'edit' });
    sendJSON(res, 200, { quest: publicQuest(q, u && u.id, true, admin) });
  });

  /* ---------- 委托评论 ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/comments$/, async (req, res, m) => {
    const u = requireUser(req, '请先登入后再发表评论。');
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    const b = await readJSON(req);
    /* 文字与图片至少有一项：允许只发图 */
    const txt = text(b.text, 5000, '评论');
    const imgs = Array.isArray(b.images) ? b.images.slice(0, 6) : [];
    if (!txt && !imgs.length) throw httpError(400, '请填写评论内容或选择图片。');
    /* 页码 = 轮次：只有委托人或管理员能勾选开新页，普通评论落在正在查看的页 */
    const admin = isAdmin(req);
    const owner = q.authorId && q.authorId === u.id;
    if (b.newPage && !(owner || admin)) throw httpError(403, '只有委托人（非匿名）或管理员可以开启新一页。');
    const newPage = !!b.newPage;
    const latest = maxCommentPage(q.id);
    const requested = b.page ?? latest;
    const changed = '页码已变动（最新第 ' + latest + ' 页），请确认最新页后再发送。';
    if (!Number.isSafeInteger(requested) || requested < 1 || requested > latest ||
        (newPage && requested !== latest) || (b.seenLatest != null && b.seenLatest !== latest))
      throw httpError(409, changed);
    const page = newPage ? latest + 1 : requested;
    const id = (++DB.questCommentSeq).toString(36) + Date.now().toString(36);
    const images = [];
    for (let i = 0; i < imgs.length; i++) {
      if (typeof imgs[i] !== 'string' || imgs[i].indexOf('data:image/') !== 0)
        throw httpError(400, '图片格式不正确。');
      images.push(await saveImage(imgs[i], 'quest-comment-images', id + '-' + (i + 1)));
    }
    if (maxCommentPage(q.id) !== latest) {
      for (const image of images) await removeFile(image);
      throw httpError(409, changed);
    }
    const floor = q.authorId === u.id ? 0 : (pageFloors(q).counts.get(page) || 0) + 1;
    const c = {
      id,
      questId: q.id,
      authorId: u.id,
      author: u.nickname || '',
      avatar: u.avatar || null,
      noProfile: false,
      text: txt,
      markdown: b.markdown === true,
      createdAt: Date.now(),
      floor,
      page,
      images,
      deleted: false
    };
    DB.questComments.push(c);
    q.updatedAt = Date.now();
    await save();
    broadcast('quest', { questId: q.id, action: 'comment', commentTotal: commentCountOf(q.id), page });
    sendJSON(res, 200, {
      comments: commentsOf(q.id, u.id, admin),
      commentTotal: commentCountOf(q.id),
      page,
      maxPage: maxCommentPage(q.id)
    });
  });

  route('POST', /^\/api\/quests\/comments\/([a-z0-9]+)\/edit$/, async (req, res, m) => {
    const admin = isAdmin(req);
    const u = admin ? sessionUser(req) : requireUser(req);
    const c = DB.questComments.find(x => x.id === m[1] && !x.deleted);
    const q = c && findQuest(c.questId);
    if (!q) throw httpError(404, '评论或委托已删除。');
    if (!admin && c.authorId !== u.id) throw httpError(403, '只有评论作者和管理员可以编辑。');
    const b = await readJSON(req, bodyLimit);
    const version = c.editedAt || 0;
    const conflict = () => httpError(409, '评论已变动。请复制草稿，重新打开编辑框后再保存。');
    if (b.version !== version || c.deleted || q.deleted) throw conflict();
    const txt = text(b.text, 5000, '评论');
    const old = c.images || [];
    const selected = b.images === undefined ? old : b.images;
    if (!Array.isArray(selected) || selected.length > 6) throw httpError(400, '一条评论最多 6 张图。');
    if (!txt && !selected.length) throw httpError(400, '请保留文字或图片。');
    const images = [], added = [];
    try {
      for (const img of selected) {
        if (old.includes(img)) { images.push(img); continue; }
        if (typeof img !== 'string' || !img.startsWith('data:image/')) throw httpError(400, '图片格式不正确。');
        const url = await saveImage(img, 'quest-comment-images', c.id + '-' + uid());
        added.push(url); images.push(url);
      }
      if (c.deleted || q.deleted || (c.editedAt || 0) !== version) throw conflict();
    } catch (err) {
      await Promise.allSettled(added.map(url => removeFile(url)));
      throw err;
    }
    c.text = txt;
    c.images = images;
    if (typeof b.markdown === 'boolean') c.markdown = b.markdown;
    c.editedAt = Math.max(Date.now(), version + 1);
    // 安价结果保留采纳当时的文字快照。
    await save();
    await Promise.allSettled(old.filter(url => !images.includes(url)).map(url => removeFile(url)));
    broadcast('quest', {questId:q.id, action:'comment-edit'});
    sendJSON(res, 200, { quest: publicQuest(q, u && u.id, true, admin) });
  });

  route('POST', /^\/api\/quests\/comments\/([a-z0-9]+)\/delete$/, async (req, res, m) => {
    const admin = isAdmin(req);
    const u = admin ? null : requireUser(req);
    const c = DB.questComments.find(x => x.id === m[1] && !x.deleted);
    if (!c) throw httpError(404, '未找到该评论。');
    if (!admin && (!u || c.authorId !== u.id)) throw httpError(403, '只能删除自己的评论。');
    c.deleted = true;
    c.deletedBy = admin ? 'admin' : (u && u.id) || null;
    /* 同步清掉这条评论的图片文件，避免留下孤立文件 */
    for (const u2 of (c.images || [])) await removeFile(u2);
    await save();
    broadcast('quest', { questId: c.questId, action: 'comment-delete', commentTotal: commentCountOf(c.questId) });
    const meId = admin ? null : (u && u.id);
    sendJSON(res, 200, { comments: commentsOf(c.questId, meId, admin), commentTotal: commentCountOf(c.questId) });
  });

  /* ---------- 报名 / 撤回（我宣布参与调查 / 我害怕了，退出了） ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/join$/, async (req, res, m) => {
    const u = requireUser(req, '请先登入后再报名参与调查。');
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (q.status === 'closed') throw httpError(400, '该委托已结案，报名已结束。');
    if (!Array.isArray(q.participants)) q.participants = [];
    if (!q.participants.some(p => p.userId === u.id)) {
      q.participants.push({ userId: u.id, name: u.nickname || '', ts: Date.now() });
      q.updatedAt = Date.now();
      await save();
      broadcast('quest', { questId: q.id, action: 'join', participantCount: q.participants.length });
    }
    sendJSON(res, 200, { quest: publicQuest(q, u.id, true) });
  });

  route('POST', /^\/api\/quests\/([a-z0-9]+)\/leave$/, async (req, res, m) => {
    const u = requireUser(req, '请先登入后再操作。');
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (!Array.isArray(q.participants)) q.participants = [];
    const before = q.participants.length;
    q.participants = q.participants.filter(p => p.userId !== u.id);
    if (q.participants.length !== before) {
      q.updatedAt = Date.now();
      await save();
      broadcast('quest', { questId: q.id, action: 'leave', participantCount: q.participants.length });
    }
    sendJSON(res, 200, { quest: publicQuest(q, u.id, true) });
  });

  /* ---------- 投票（重要 / 普通委托都可开；roundId 缺省为第 1 轮） ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/vote$/, async (req, res, m) => {
    const u = requireUser(req, '请先登入后再参与投票。');
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (!(q.votes || []).length) throw httpError(400, '这条委托没有开启投票。');
    if (q.playMode === 'anko') throw httpError(400, '安科委托由掷骰决定，不能投票。');
    const b = await readJSON(req);
    const roundId = b.roundId || 'r1';
    const r = roundsOf(q).find(x => x.id === roundId);
    if (!r) throw httpError(400, '未找到该投票轮次。');
    const st = roundState(r, q);
    if (st === 'pending') throw httpError(400, '这一轮投票尚未开放。');
    if (st === 'closed') throw httpError(400, q.status === 'closed' ? '该委托已结案，投票已关闭。' : '这一轮投票已结束。');
    const opt = (r.options || []).find(v => v.id === b.optionId);
    if (!opt) throw httpError(400, '请选择一个有效的选项。');
    /* 同一轮内一人一票、改票即换边；不同轮互不影响 */
    for (const v of r.options) v.voters = (v.voters || []).filter(x => x !== u.id);
    opt.voters.push(u.id);
    q.updatedAt = Date.now();
    await save();
    broadcast('quest', { questId: q.id, action: 'vote', voteTotal: voteTotal(q) });
    sendJSON(res, 200, { quest: publicQuest(q, u.id, true) });
  });

  /* ---------- 开启下一轮投票（委托人本人 / 管理员） ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/vote-rounds$/, async (req, res, m) => {
    const admin = isAdmin(req);
    const u = admin ? null : requireUser(req, '请先登入后再开启投票。');
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (!admin && (!u || q.authorId !== u.id)) throw httpError(403, '只有委托人或管理员可以开启新一轮投票。');
    if (q.anon && !admin) throw httpError(403, '匿名委托不能开启新一轮投票。');
    if (q.playMode === 'anko') throw httpError(400, '安科委托由掷骰决定，不能开启投票。');
    if (q.status === 'closed') throw httpError(400, '该委托已结案，不能开启新一轮投票。');
    if (!(q.votes || []).length) throw httpError(400, '这条委托还没有开启第 1 轮投票。');
    const b = await readJSON(req);
    const title = text(b.title, 60, '轮次标题');
    const options = parseOptions(b.options);
    const openAt = parseMoment(b.openAt, '开放时间');
    const closeAt = parseMoment(b.closeAt, '截止时间');
    if (openAt && closeAt && closeAt <= openAt) throw httpError(400, '截止时间必须晚于开放时间。');
    if (!Array.isArray(q.voteRounds)) q.voteRounds = [];
    /* 第 1 轮固定 r1，后续 id 从 r2 递增并避开已用值 */
    const used = new Set(['r1'].concat(q.voteRounds.map(r => r.id)));
    let n = q.voteRounds.length + 2;
    while (used.has('r' + n)) n++;
    q.voteRounds.push({ id: 'r' + n, title, options, openAt, closeAt, createdAt: Date.now() });
    q.updatedAt = Date.now();
    await save();
    broadcast('quest', { questId: q.id, action: 'vote-round' });
    sendJSON(res, 200, { quest: publicQuest(q, u && u.id, true, admin) });
  });

  /* ---------- 安科：掷骰决定（委托人/管理员，roundId 缺省为第 1 轮） ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/anko\/roll$/, async (req, res, m) => {
    const admin = isAdmin(req);
    const u = admin ? null : requireUser(req, '请先登入后再掷骰。');
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (q.playMode !== 'anko') throw httpError(400, '这条委托不是安科模式。');
    if (!admin && (!u || q.authorId !== u.id)) throw httpError(403, '只有委托人可以掷骰。');
    const b = await readJSON(req);
    const roundId = b.roundId || 'a1';
    const r = ankoRoundsOf(q).find(x => x.id === roundId);
    if (!r) throw httpError(400, '未找到该安科轮次。');
    const opts = r.options || [];
    if (opts.length < 2) throw httpError(400, '这一轮请先设置至少两个安科选项。');
    const idx = Math.floor(Math.random() * opts.length);
    const result = { face: idx + 1, index: idx, label: opts[idx].label, at: Date.now() };
    /* 成就「天选之人」：服务端判定掷出最大面（管理员代掷不计入） */
    if (u && idx === opts.length - 1) unlockAchievement(u, 'dice_max');
    /* 第 1 轮写回 q.ankoResult，后续轮写回各自的 ankoRounds 项，历史互不影响 */
    if (r.id === 'a1') q.ankoResult = result;
    else {
      const target = (q.ankoRounds || []).find(x => x.id === r.id);
      if (target) target.result = result;
    }
    q.updatedAt = Date.now();
    await save();
    broadcast('quest', { questId: q.id, action: 'anko-roll' });
    sendJSON(res, 200, { quest: publicQuest(q, u && u.id, true, admin) });
  });

  /* ---------- 开启下一轮安科（委托人本人 / 管理员） ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/anko\/rounds$/, async (req, res, m) => {
    const admin = isAdmin(req);
    const u = admin ? null : requireUser(req, '请先登入后再开启安科。');
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (!admin && (!u || q.authorId !== u.id)) throw httpError(403, '只有委托人或管理员可以开启新一轮安科。');
    if (q.anon && !admin) throw httpError(403, '匿名委托不能开启新一轮安科。');
    if (q.playMode !== 'anko') throw httpError(400, '这条委托不是安科模式。');
    if (q.status === 'closed') throw httpError(400, '该委托已结案，不能开启新一轮安科。');
    if (!(q.votes || []).length) throw httpError(400, '这条委托还没有设置第 1 轮安科选项。');
    const b = await readJSON(req);
    const title = text(b.title, 60, '轮次标题');
    const options = parseOptions(b.options);
    if (!Array.isArray(q.ankoRounds)) q.ankoRounds = [];
    /* 第 1 轮固定 a1，后续 id 从 a2 递增并避开已用值 */
    const used = new Set(['a1'].concat(q.ankoRounds.map(r => r.id)));
    let n = q.ankoRounds.length + 2;
    while (used.has('a' + n)) n++;
    q.ankoRounds.push({ id: 'a' + n, title, options, result: null, createdAt: Date.now() });
    q.updatedAt = Date.now();
    await save();
    broadcast('quest', { questId: q.id, action: 'anko-round' });
    sendJSON(res, 200, { quest: publicQuest(q, u && u.id, true, admin) });
  });

  /* ---------- 安价：采纳指定楼层（委托人/管理员） ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/anka\/pick$/, async (req, res, m) => {
    const admin = isAdmin(req);
    const u = admin ? null : requireUser(req, '请先登入后再操作。');
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (q.playMode !== 'anka') throw httpError(400, '这条委托不是安价模式。');
    if (!admin && (!u || q.authorId !== u.id)) throw httpError(403, '只有委托人可以选择安价楼层。');
    const b = await readJSON(req);
    const c = DB.questComments.find(x => x.id === b.commentId && !x.deleted && x.questId === q.id);
    if (!c) throw httpError(400, '请选择一条有效的安价回复。');
    if (q.authorId && c.authorId === q.authorId) throw httpError(400, '不能采纳委托人自己的发言。');
    if ((c.page || 1) !== maxCommentPage(q.id)) throw httpError(409, '仅可采纳最新页的玩家留言。');
    const floor = pageFloors(q).floors.get(c.id);
    const pick = { commentId: c.id, floor, page: c.page || 1, text: c.text, markdown: c.markdown === true, at: Date.now() };
    /* 每轮采纳都留档；同一楼层重新采纳只更新时间，不重复堆记录。
     * 老数据首次采纳时先把当前采纳补进历史，再追加新的一条。 */
    if (!Array.isArray(q.ankaPicks) || !q.ankaPicks.length) {
      q.ankaPicks = q.ankaResult && q.ankaResult.commentId ? [{ ...q.ankaResult }] : [];
    }
    q.ankaPicks = q.ankaPicks.filter(p => p && p.commentId !== c.id);
    q.ankaPicks.push(pick);
    if (q.ankaPicks.length > 200) q.ankaPicks = q.ankaPicks.slice(-200);
    q.ankaResult = pick;
    q.updatedAt = Date.now();
    await save();
    broadcast('quest', { questId: q.id, action: 'anka-pick' });
    sendJSON(res, 200, { quest: publicQuest(q, u && u.id, true, admin) });
  });

  /* ---------- 结案 / 重开（作者本人或管理员） ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/status$/, async (req, res, m) => {
    const admin = isAdmin(req);
    const u = admin ? null : requireUser(req);
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (!admin && (!u || q.authorId !== u.id)) throw httpError(403, '只有委托人或管理员可以改变委托状态。');
    const b = await readJSON(req);
    const status = b.status === 'closed' ? 'closed' : 'open';
    q.status = status;
    q.updatedAt = Date.now();
    await save();
    broadcast('quest', { questId: q.id, action: 'status', status });
    sendJSON(res, 200, { quest: publicQuest(q, u && u.id, true, admin) });
  });

  /* ---------- 删除（本人或管理员，软删） ---------- */
  route('POST', /^\/api\/quests\/([a-z0-9]+)\/delete$/, async (req, res, m) => {
    const admin = isAdmin(req);
    const u = admin ? null : requireUser(req);
    const q = findQuest(m[1]);
    if (!q) throw httpError(404, '未找到该委托。');
    if (!admin && (!u || q.authorId !== u.id)) throw httpError(403, '只有委托人或管理员可以删除。');
    q.deleted = true;
    q.updatedAt = Date.now();
    await save();
    broadcast('quest', { questId: q.id, action: 'delete' });
    sendJSON(res, 200, { ok: true });
  });

  return { ensureShape, DEFAULT_COVER };
};