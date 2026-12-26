#!/usr/bin/env node
/* 怪啖论坛 Fanta Forum · 零依赖本地服务端
 * 运行：node server.js   （可选环境变量 PORT / HOST / FANTA_DATA）
 * 数据保存在 ./data/（db.json + files/），整目录拷贝即可迁移到服务器。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { execFile } = require('child_process');
const zlib = require('zlib');
const installForum = require('./server-forum');
const installQuests = require('./server-quest');
const installRoot = require('./server-root');
const installMap = require('./server-map');
const installMusic = require('./server-music');
const installBar = require('./server-bar');
const installCandy = require('./server-candy');

const ROOT = __dirname;
const SITE = path.join(ROOT, 'site');
/* 禁封账号统一替换为封号头像（新增：禁封功能） */
const BANNED_AVATAR = '/assets/banned.svg';
const TOOL_CARD = path.join(ROOT, '怪啖论坛制卡工具');
const TOOL_GUAI = path.join(ROOT, '怪谈档案制卡工具');
const DATA = path.resolve(process.env.FANTA_DATA || path.join(ROOT, 'data'));
const FILES = path.join(DATA, 'files');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const BODY_LIMIT = 96 * 1024 * 1024;
/* 调查委托专用请求体上限：封面 base64 会膨胀约 1/3，单图放到 128MB 后需要 192MB 才装得下。
 * 只放宽发布/编辑委托这两条路由，其余接口仍走 96MB，避免全站内存敞口变大。 */
const QUEST_BODY_LIMIT = 192 * 1024 * 1024;

/* ---------- 玩家名归一：⭕️maru⭕️ → maru ----------
 * 旧名带两个圆圈 emoji，手打极易输错。账号 playerName 与发帖署名 owner 统一成纯字母 maru。
 * 登录入口也接受旧名，避免记着旧名的玩家登不进去。 */
const MARU_OLD = '\u2B55\uFE0Fmaru\u2B55\uFE0F';
const MARU_NEW = 'maru';
function canonPlayer(v) {
  const s = String(v == null ? '' : v);
  return s === MARU_OLD ? MARU_NEW : s;
}

/* ---------- 存储 ---------- */
const DB = { users: [], posts: [], messages: [], sessions: {}, messageSeq: 0, config: null };
let saveQueue = Promise.resolve();
/* 保存合并：150ms 内的多次保存合并成一次整库写入（库越大，一次序列化越贵）；
 * 调用方拿到的 Promise 在「包含这次改动」的那次写入结束后才完成。进程退出时还有没写的就同步补写。 */
const SAVE_DELAY_MS = 150;
let saveTimer = null, saveWaiters = [];
let levelMapCache = null;
/* onlyVisits：只是访问计数要落盘，数据没变，不作废等级表缓存 */
function save(onlyVisits) {
  if (!onlyVisits) levelMapCache = null;
  return new Promise(resolve => {
    saveWaiters.push(resolve);
    if (!saveTimer) saveTimer = setTimeout(runSave, SAVE_DELAY_MS);
  });
}
function runSave() {
  saveTimer = null;
  const done = saveWaiters; saveWaiters = [];
  saveQueue = saveQueue.then(async () => {
    const tmp = path.join(DATA, 'db.json.tmp');
    await fsp.writeFile(tmp, JSON.stringify(DB), 'utf8');
    await fsp.rename(tmp, path.join(DATA, 'db.json'));
  }).catch(err => console.error('[db] 保存失败:', err.message)).then(() => { for (const f of done) f(); });
}
function flushDbSync() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (visitsTimer) { clearTimeout(visitsTimer); visitsTimer = null; }
  try {
    const tmp = path.join(DATA, 'db.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(DB), 'utf8');
    fs.renameSync(tmp, path.join(DATA, 'db.json'));
  } catch (err) { console.error('[db] 退出前保存失败:', err.message); }
}
function hashPass(pass, salt) { return crypto.createHash('sha256').update(salt + '::' + pass).digest('hex'); }
async function loadDb() {
  await fsp.mkdir(FILES, { recursive: true });
  const file = path.join(DATA, 'db.json');
  if (fs.existsSync(file)) Object.assign(DB, JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!DB.config) {
    const salt = crypto.randomBytes(8).toString('hex');
    DB.config = {
      adminUser: 'admin', salt,
      adminPassHash: hashPass('nopassword', salt),
      autoApproveUsers: false, autoApprovePosts: false, motd: ''
    };
    await save();
  }
  /* 表情包字段：老数据库没有这两项，补一个「默认」分组，保证第一次打开就能上传 */
  let emojiInit = false;
  if (!Array.isArray(DB.emojis)) { DB.emojis = []; emojiInit = true; }
  if (!Array.isArray(DB.emojiGroups) || !DB.emojiGroups.length) {
    DB.emojiGroups = [{ id: 1, name: '默认', createdAt: Date.now(), createdBy: null }];
    emojiInit = true;
  }
  if (typeof DB.emojiSeq !== 'number') { DB.emojiSeq = 0; emojiInit = true; }
  if (typeof DB.emojiGroupSeq !== 'number') { DB.emojiGroupSeq = 1; emojiInit = true; }
  if (emojiInit) await save();
  /* 涂鸦墙：笔画独立存 canvas.json；主库里的旧字段（笔画 / 快照）顺手清掉 */
  if (loadCanvas()) await save();
}
const uid = () => Date.now().toString(36) + crypto.randomBytes(4).toString('hex');

/* ---------- 本日访问计数 ----------
 * 按服务端本地日期统计「今日论坛页面被访问的次数」。
 * 每次成功打开一个站点 HTML 页面就 +1；同一台机器反复打开也会累加。
 * 只计页面，不计 API、图片、制卡工具静态资源，避免 SSE / 图片请求刷数。
 */
function visitDateKey() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
/* 访问计数不再每次访问都保存（那会让整库重写、等级缓存作废各来一遍）：
 * 只在内存里累加，最多每 10 分钟、或跟着别的改动、或进程退出时落盘。服务突然崩溃最多丢这几分钟的计数。 */
const VISITS_SAVE_MS = 10 * 60 * 1000;
let visitsTimer = null;
function saveVisitsLater() {
  if (!visitsTimer) visitsTimer = setTimeout(() => { visitsTimer = null; save(true); }, VISITS_SAVE_MS).unref();
}
function todayVisits() {
  const key = visitDateKey();
  if (!DB.visits || DB.visits.date !== key) {
    DB.visits = { date: key, count: 0 };
    saveVisitsLater();
  }
  return DB.visits.count;
}
function bumpVisit() {
  const key = visitDateKey();
  if (!DB.visits || DB.visits.date !== key) DB.visits = { date: key, count: 0 };
  DB.visits.count = (Number(DB.visits.count) || 0) + 1;
  saveVisitsLater();
}

/* ---------- 小工具 ---------- */
function httpError(code, message) { const e = new Error(message); e.code = code; return e; }
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    const max = Number.isFinite(limit) ? limit : BODY_LIMIT;
    req.on('data', c => {
      size += c.length;
      if (size > max) { reject(httpError(413, '内容过大。')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function readJSON(req, limit) {
  const raw = await readBody(req, limit);
  try { return JSON.parse(raw || '{}'); } catch { throw httpError(400, '请求格式错误。'); }
}
/* 二进制上传：直接收 Buffer，避免 base64 膨胀 1/3 与服务端大字符串 JSON.parse */
function readBodyBuffer(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    const max = Number.isFinite(limit) ? limit : BODY_LIMIT;
    req.on('data', c => {
      size += c.length;
      if (size > max) { reject(httpError(413, '图片过大。')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(pair => {
    const i = pair.indexOf('=');
    if (i > 0) out[pair.slice(0, i).trim()] = decodeURIComponent(pair.slice(i + 1).trim());
  });
  return out;
}
function pushSetCookie(res, line) {
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? prev.slice() : [prev]) : [];
  list.push(line);
  res.setHeader('Set-Cookie', list);
}
function setCookie(res, name, value, opts = {}) {
  const parts = [name + '=' + encodeURIComponent(value), 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (opts.maxAge) parts.push('Max-Age=' + opts.maxAge);
  if (opts.domain) parts.push('Domain=' + opts.domain);
  if (opts.secure) parts.push('Secure');
  pushSetCookie(res, parts.join('; '));
}
function clearCookie(res, name, opts = {}) {
  const parts = [name + '=; Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (opts.domain) parts.push('Domain=' + opts.domain);
  if (opts.secure) parts.push('Secure');
  pushSetCookie(res, parts.join('; '));
}
/* ---------- 跑团桌（dnd 子域）单点登录 cookie ----------
 * 论坛主 cookie 是 host-only，浏览器不会带到子域；这里额外发一份 Domain=.主域 的
 * 同名会话令牌，内容与 ff_session 一致，供 nginx auth_request 校验。
 */
const SSO_DOMAIN = '.xn--szrw0ciynt60c.cn';
const SSO_SESSION_MS = 60 * 60 * 24 * 30;
function hostIsForumDomain(req) {
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  return /(^|\.)xn--szrw0ciynt60c\.cn$/.test(host);
}
function setSsoCookie(req, res, token) {
  if (!hostIsForumDomain(req)) return;
  setCookie(res, 'ff_sso', token, { maxAge: SSO_SESSION_MS, domain: SSO_DOMAIN, secure: true });
}
function clearSsoCookie(req, res) {
  if (!hostIsForumDomain(req)) return;
  clearCookie(res, 'ff_sso', { domain: SSO_DOMAIN, secure: true });
}
function text(v, max, label) {
  const s = String(v == null ? '' : v).replace(/\r/g, '').trim();
  if (s.length > max) throw httpError(400, label + '过长（最多 ' + max + ' 字）。');
  return s;
}
function requireText(v, max, label) {
  const s = text(v, max, label);
  if (!s) throw httpError(400, '请填写' + label + '。');
  return s;
}
function sessionUser(req) {
  const ck = cookies(req);
  /* ff_sso 是发给 dnd 子域的同一令牌，这里一并接受 */
  const token = ck.ff_session || ck.ff_sso;
  const s = token && DB.sessions[token];
  if (!s || s.admin) return null;
  const u = DB.users.find(x => x.id === s.userId);
  /* 禁封账号视为未登入：所有发言/发帖/改资料接口统一拦住（新增：禁封功能） */
  if (!u || u.banned) return null;
  return u;
}
/* 拥有管理员权限的角色卡：admin 卡与「管理员」卡。
 * 按 id 白名单判定（防冒充）；玩家名为 admin 的角色卡同样视为管理员，便于日后新增同玩家卡。
 * playerName 仅管理员可改，普通用户无法自行提权，故安全。 */
/* 管理员角色卡白名单：仅坛主与管理员。??? 已退出 admin 组，只保留陷阱页可点。 */
const ADMIN_ROLE_IDS = ['mwowhihsc56eb23a', '1a1f9cc9d3e1a313e90'];
function isAdminRole(u) {
  if (!u || u.status !== 'approved') return false;
  return ADMIN_ROLE_IDS.includes(u.id) || String(u.playerName || '').toLowerCase() === 'admin';
}
/* unknown 组：玩家名挂 unknown 的系统角色（匿名/档案馆等），主页不可访问；??? 例外（点开是陷阱页） */
function isNoProfileUser(u) {
  return !!u && String(u.playerName || '').toLowerCase() === 'unknown' && (u.nickname || '') !== '???';
}
function isAdmin(req) {
  // 后台虚拟 admin（旧路径）
  const token = cookies(req).ff_admin;
  const s = token && DB.sessions[token];
  if (s && s.admin) return true;
  // 管理员角色卡登录（新路径）
  return isAdminRole(sessionUser(req));
}
/* ---------- 等级 / 勋章 / 成就 / 签到（新增） ----------
 * 数据落在用户对象：achievements{id:ts} / loginDays[YYYY-MM-DD] / checkin{last,streak,total}。
 * 等级不落库，按发帖数·获赞数·档案数实时算，数据始终与内容一致（允许刷，不做防刷）。 */
const ACHIEVEMENTS = [
  { id: 'hello_world',  icon: '言',  name: '你好世界',     desc: '在聊天室说第一句话' },
  { id: 'spam_machine', icon: '刷',  name: '刷屏机器',     desc: '在聊天室连续发 4 条，中间无人插话（系统不算）' },
  { id: 'home_forum',   icon: '坛',  name: '论坛是我家',   desc: '累计登入论坛 7 天' },
  { id: 'dont_confirm', icon: '窥',  name: '似乎被盯上了', desc: '在弹窗「请勿确认」中选择了确认' },
  { id: 'contributor',  icon: '贡',  name: '我爱说话',     desc: '发布 5 条帖子' },
  { id: 'emoji_master', icon: '表',  name: '表情包大师',   desc: '上传 5 条表情包' },
  { id: 'cleaner',      icon: '净',  name: '净坛使者',     desc: '进行了一次举报' },
  { id: 'heart',        icon: '心',  name: '因你心动',     desc: '关注了一个人' },
  { id: 'is_this',      icon: '？', name: '这是？',       desc: '点开用户「???」的人设卡' },
  { id: 'eaten',        icon: '404', name: '被吃掉了',    desc: '触发 404 界面' },
  { id: 'night_fail',   icon: '夜',  name: '跨夜失败',     desc: '触发首页过 00:00 的彩蛋' },
  { id: 'night_watch',  icon: '守',  name: '守夜人',       desc: '凌晨 2 点到 5 点之间还开着论坛' },
  /* 「论坛本身就是怪谈」系列：由本轮彩蛋解锁（新增） */
  { id: 'ghost_scroll',    icon: '手',  name: '翻页之手',     desc: '你没动，滚动条却自己动了' },
  { id: 'search_self',     icon: '寻',  name: '自我检索',     desc: '搜到自己从没写过的帖子' },
  { id: 'deep_night',      icon: '深',  name: '深夜低语',     desc: '凌晨 2 点到 5 点看见论坛换了张脸' },
  { id: 'ghost_online',    icon: '影',  name: '多出来的一个人', desc: '在在线名单里看见「你好，是我」' },
  { id: 'console_whisper', icon: '码',  name: '屏外之音',     desc: '打开开发者工具，听见它的低语' },
  { id: 'vinyl_scratch',   icon: '碟',  name: '搓碟',         desc: '连点唱片七次，直到它开口' },
  { id: 'big_roach',       icon: '螂',  name: '大螂',         desc: '点开红蜚蠊酒店的大螂头像，走进它的网页' },
  { id: 'eye_question',    icon: '眼',  name: '眼睛？',       desc: '连戳左上角五次，它睁开眼了' },
  { id: 'map_mobile',      icon: '图',  name: '为什么每次都不一样？', desc: '在手机上打开缺德地图' },
  { id: 'tool_zero',       icon: '0',  name: '0号工具',         desc: '叉掉了小工具，也叉掉了整个论坛' },
  { id: 'dice_max',        icon: '骰',  name: '天选之人',       desc: '安科掷骰掷出最大面' },
  /* 探索 / 游玩类成就（新增）：由服务端在对应页面访问或游戏结算时判定 */
  { id: 'scholar',         icon: '学',  name: '学者',           desc: '访问过所有的大学网站' },
  { id: 'uploader',        icon: 'UP',  name: 'UP主',           desc: '在 mikufans 投稿' },
  { id: 'candy20',         icon: '糖',  name: '糖豆人',         desc: '通关猫薄荷糖店前 20 关' },
  { id: 'barplayer',       icon: '酒',  name: '酒诡',           desc: '上桌打完一局酒吧游戏' }
];
/* 只有纯彩蛋类允许前端直接解锁；内容类（发帖/举报/关注等）一律由服务端判定 */
const ACH_FRONT_UNLOCK = ['dont_confirm', 'is_this', 'eaten', 'night_fail', 'night_watch',
  'ghost_scroll', 'search_self', 'deep_night', 'ghost_online', 'console_whisper', 'vinyl_scratch', 'big_roach', 'eye_question', 'map_mobile', 'tool_zero'];
/* 满级门槛：lv9→lv10 所需经验改为「1~9 级所需经验总和」，两种口径取大者（新增机制）。
 *   口径一·各级累计门槛求和：0+20+60+140+280+500+850+1400+2200 = 5450
 *   口径二·各级逐级增量求和：20+40+80+140+220+350+550+800     = 2200
 * 取大者 5450 → lv10 累计门槛 = 2200 + 5450 = 7650（旧值 3500）。
 * 目的：尽可能让用户升不到 10 级。 */
const XP_SUM_LV1_9 = 5450;
const LEVEL_TITLES = [
  { min: 0,    title: '无名访客' },
  { min: 20,   title: '门外徘徊者' },
  { min: 60,   title: '初入门径' },
  { min: 140,  title: '热心的听众' },
  { min: 280,  title: '怪谈记录者' },
  { min: 500,  title: '异常调查员' },
  { min: 850,  title: '档案守夜人' },
  { min: 1400, title: '诡异杀手' },
  { min: 2200, title: '一线攻略组' },
  { min: 2200 + XP_SUM_LV1_9, title: '新世界' }
];
/* 设定等级覆盖（剧情设定，新增机制）：把指定账号固定呈现为设计等级，与真实经验无关。
 * 只在计算层覆盖，不写回 DB；等级相关的下游机制（诡异阵营 / 故障特效 / 头像渐暗 /
 * 聊天气泡等级 / 搜索等级）全部走 userGrowth()，因此会自动对设定账号生效。
 * 目前：坛主「雪鸮的第三只眼」(mwowhihsc56eb23a) 设定为 lv10 满级「新世界」。 */
const DESIGNED_LEVELS = { 'mwowhihsc56eb23a': 10 };
function beijingDay(ts) {
  return new Date((ts || Date.now()) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
/* 聊天室每发言一条获得的经验（改这个数就能调整发言的权重） */
const XP_PER_MSG = 1;
/* 一个用户计入等级的四项计数。全站等级表会换一种算法一次算完所有人的（见 allUserLevels），
   这里的逐个版本只给单个用户用（个人主页等），两处规则要一致。 */
function growthStats(uid) {
  const s = { threads: 0, likes: 0, archives: 0, chat: 0 };
  if (!uid) return s;
  /* 帖子维度：只统计本人发布的主题（发帖数 + 主题获赞）
     回复维度：遍历全部未删除主题，凡本人回复不论主题作者是谁都计入获赞
     （修正：此前回复获赞只在本人主题内统计，导致在他人主题下的回复获赞漏算） */
  for (const t of (DB.threads || [])) {
    if (t.deleted) continue;
    if (t.authorId === uid) {
      s.threads++;
      s.likes += (t.likes || []).length;
    }
    for (const r of (t.replies || [])) if (!r.deleted && r.authorId === uid) s.likes += (r.likes || []).length;
  }
  for (const p of (DB.posts || [])) if (p.status === 'approved' && (p.submitterId === uid || p.authorId === uid)) s.archives++;
  /* 聊天室发言：只算 chat 类、未被管理员带痕删除的消息（系统消息不计） */
  for (const m of (DB.messages || [])) {
    if (m.kind === 'chat' && m.userId === uid && !m.adminDeleted) s.chat++;
  }
  return s;
}
function userGrowth(u) {
  return growthLevel(u && u.id, growthStats(u && u.id));
}
/* 由四项计数算出等级 / 称号 / 进度 */
function growthLevel(uid, s) {
  const threads = s.threads, likes = s.likes, archives = s.archives, chat = s.chat;
  /* 发帖 ×10 + 获赞 ×3 + 档案 ×20 + 发言 ×XP_PER_MSG */
  const farmXp = Number.isSafeInteger(DB.petri?.[uid]?.forumXp) && DB.petri[uid].forumXp > 0 ? DB.petri[uid].forumXp : 0;
  const score = threads * 10 + likes * 3 + archives * 20 + chat * XP_PER_MSG + farmXp;
  let idx = 0;
  for (let i = 0; i < LEVEL_TITLES.length; i++) if (score >= LEVEL_TITLES[i].min) idx = i;
  /* 设定等级覆盖：取「经验算出的等级」与「设计等级」中较高者，只升不降 */
  const designedLv = DESIGNED_LEVELS[uid];
  if (designedLv && designedLv > idx + 1) idx = Math.min(designedLv, LEVEL_TITLES.length) - 1;
  const cur = LEVEL_TITLES[idx], next = LEVEL_TITLES[idx + 1] || null;
  /* 设定满级时显示分也抬到满级门槛，避免出现「LV10 却显示 144/满」的矛盾 */
  const shownScore = (designedLv && idx + 1 >= designedLv && score < cur.min) ? cur.min : score;
  return {
    lv: idx + 1, title: cur.title, score: shownScore,
    nextScore: next ? next.min : null,
    percent: next ? Math.min(100, Math.round((shownScore - cur.min) / (next.min - cur.min) * 100)) : 100,
    stats: { threads, likes, archives, chat, farmXp }
  };
}
/* 全站玩家等级映射（头像渐暗机制用），每次登录态接口都会用。
   只在全站数据扫一遍：帖子 / 回复 / 档案 / 消息各过一次，给每个用户累加计数再算等级。
   （此前是每个用户各扫一遍全站数据，耗时是「用户数 × 全站数据量」。）
   结果缓存；数据有改动（save()）才作废重算。访问计数不影响等级，它落盘时不作废。 */
function allUserLevels() {
  if (levelMapCache) return levelMapCache;
  const stats = new Map();
  const get = id => { let s = stats.get(id); if (!s) stats.set(id, s = { threads: 0, likes: 0, archives: 0, chat: 0 }); return s; };
  for (const t of (DB.threads || [])) {
    if (t.deleted) continue;
    if (t.authorId) { const s = get(t.authorId); s.threads++; s.likes += (t.likes || []).length; }
    for (const r of (t.replies || [])) if (!r.deleted && r.authorId) get(r.authorId).likes += (r.likes || []).length;
  }
  for (const p of (DB.posts || [])) {
    if (p.status !== 'approved') continue;
    if (p.submitterId) get(p.submitterId).archives++;
    if (p.authorId && p.authorId !== p.submitterId) get(p.authorId).archives++;
  }
  for (const m of (DB.messages || [])) if (m.kind === 'chat' && m.userId && !m.adminDeleted) get(m.userId).chat++;
  const map = {};
  for (const u of (DB.users || [])) if (u && u.id) map[u.id] = growthLevel(u.id, stats.get(u.id) || { threads: 0, likes: 0, archives: 0, chat: 0 }).lv;
  levelMapCache = map;
  return map;
}
/* 满级（10 级）账号自动归入「诡异阵营」(unknown 分组)（新增机制）。
 * 只改阵营归属：玩家名 / 网名 / 登录身份 / 主页可访问性全部保持不变，
 * 不触发 unknown 组的无主页与故障特效（那套仍只看 playerName === 'unknown'）。
 * 等级本身是实时算的、不落库，所以阵营归属也按等级实时推导，不写回 DB。 */
const WEIRD_FACTION_LEVEL = 10;
function effectiveFaction(u, growth) {
  if (!u) return 'forum';
  const lv = growth ? growth.lv : userGrowth(u).lv;
  if (lv >= WEIRD_FACTION_LEVEL) return 'unknown';
  return u.faction === 'office' ? 'office' : u.faction === 'unknown' ? 'unknown' : 'forum';
}
function unlockAchievement(u, id) {
  const def = ACHIEVEMENTS.find(a => a.id === id);
  if (!u || !def) return false;
  u.achievements = u.achievements || {};
  if (u.achievements[id]) return false;
  u.achievements[id] = Date.now();
  save();
  /* 解锁瞬间推给本人：前端据此发系统通知 / 页内横幅 */
  broadcastTo(u.id, 'achievement', { id, name: def.name, icon: def.icon, ts: u.achievements[id] });
  return true;
}
/* 访问类成就（新增）：登录用户访问指定页面时记录足迹，集齐即解锁。
 * 学者 = 4 所大学官网全部访问。
 * 足迹存 u.visitedSites（key → 时间戳），不对外暴露，仅用于成就判定。 */
const ACH_UNIV_PAGES = {
  '/cuw.html': 'cuw',
  '/wsu.html': 'wsu',
  '/wisu.html': 'wisu',
  '/wenshan-foreign.html': 'foreign'
};
function trackPageAchievement(req, pathname) {
  const u = sessionUser(req);
  if (!u) return;
  const key = ACH_UNIV_PAGES[pathname];
  if (!key) return;
  u.visitedSites = u.visitedSites || {};
  if (!u.visitedSites[key]) { u.visitedSites[key] = Date.now(); save(); }
  if (['cuw', 'wsu', 'wisu', 'foreign'].every(k => !!u.visitedSites[k])) unlockAchievement(u, 'scholar');
}
function recordLoginDay(u) {
  if (!u) return false;
  const days = Array.isArray(u.loginDays) ? u.loginDays : (u.loginDays = []);
  const day = beijingDay();
  if (days.indexOf(day) >= 0) return false;
  days.push(day);
  if (days.length > 400) { days.splice(0, days.length - 400); }
  if (days.length >= 7) unlockAchievement(u, 'home_forum');
  save();
  return true;
}
function publicUser(u) {
  const muted = !!u.mutedUntil && Date.now() < u.mutedUntil;
  const c = u.checkin || {};
  const growth = userGrowth(u);
  return {
    id: u.id, nickname: u.nickname, playerName: u.playerName || '',
    /* 阵营归属：满级账号实时归入诡异阵营（新增机制），与登录身份无关 */
    faction: effectiveFaction(u, growth),
    /* 禁封账号展示封号头像，并带 banned 标记供前端显示「已禁封」（新增：禁封功能） */
    avatar: u.banned ? BANNED_AVATAR : u.avatar,
    banned: !!u.banned,
    status: u.status,
    muted, mutedUntil: muted ? u.mutedUntil : null,
    noProfile: isNoProfileUser(u),
    public: u.public, portrait: u.portrait || null, card: u.card || null,
    masks: u.masks || {}, createdAt: u.createdAt,
    /* 等级 / 勋章 / 成就 / 签到（新增） */
    level: growth,
    medals: Array.isArray(u.medals) ? u.medals.slice() : [],
    achievements: Object.assign({}, u.achievements || {}),
    checkin: { streak: c.streak || 0, total: c.total || 0, todayDone: c.last === beijingDay() }
  };
}
/* 禁言判定：mutedUntil 为未来时间戳即处于禁言期 */
function isMutedUser(u) {
  return !!u && !!u.mutedUntil && Date.now() < u.mutedUntil;
}
function fullUser(u) {
  /* 阵营归属按等级实时推导，满级账号归入诡异阵营（新增机制）；玩家名/登录身份不变 */
  return Object.assign({}, u, { faction: effectiveFaction(u), public: u.public, archive: u.archive });
}
function publicPost(p) {
  /* 投稿人一律以投稿时页面填写的文本为准（@？？？ / 匿名），不按玩家账号反查网名。
     authorId 只表示「这个名字对应到哪张角色卡」，用于点击跳转；找不到就是 null。 */
  const u = p.authorId && DB.users.find(x => x.id === p.authorId);
  return {
    id: p.id, type: p.type, name: p.name,
    authorId: p.authorId || null,
    author: p.author || (u && u.nickname) || '匿名',
    owner: p.owner || (u && u.playerName) || null,
    area: p.area,
    mechanism: p.mechanism, countermeasures: p.countermeasures, sharing: p.sharing,
    closed: p.closed, status: p.status, portrait: p.portrait || null, card: p.card,
    masks: p.masks || {},
    createdAt: p.createdAt, editedAt: p.editedAt || null
  };
}

/* 投稿人可编辑判定（新增：投稿人编辑档案）
 * 实际投稿账号 submitterId 或档案署名对应账号 authorId，本人且已过审即可编辑。
 * 匿名投稿（authorId 为空）仍可由实际投稿账号按 submitterId 认领编辑。 */
function canEditPost(req, p) {
  const u = sessionUser(req);
  if (!u || u.status !== 'approved') return false;
  return u.id === p.submitterId || (!!p.authorId && u.id === p.authorId);
}

/* 黑方块打码坐标规范化：0~1 相对坐标，每图最多 30 块（新增：黑方块打码） */
function normMasks(input) {
  const out = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const slot of ['avatar', 'card', 'portrait']) {
    if (!Array.isArray(src[slot])) continue;
    out[slot] = src[slot].slice(0, 30).map(r => {
      const x = Math.max(0, Math.min(1, Number(r && r.x) || 0));
      const y = Math.max(0, Math.min(1, Number(r && r.y) || 0));
      const w = Math.max(0.005, Math.min(1 - x, Number(r && r.w) || 0));
      const h = Math.max(0.005, Math.min(1 - y, Number(r && r.h) || 0));
      return { x: +x.toFixed(4), y: +y.toFixed(4), w: +w.toFixed(4), h: +h.toFixed(4) };
    });
  }
  return out;
}

/* ---------- 投稿 → 频道帖子同步 ----------
 * 所有怪谈投稿统一同步到「怪谈故事」（仅作档案留存）。
 * 帖子作者只认页面填写的投稿人文本；能对应到角色卡时挂 authorId 供点击跳转，
 * 对应不到（或「匿名」「档案」这类无主页角色）就不挂，避免化名投稿被账号暴露。
 */
function syncPostToForum(post) {
  if (!post) return null;
  if (!Array.isArray(DB.channels) || !DB.channels.length) return null;
  if (!Array.isArray(DB.threads)) DB.threads = [];
  /* 同一份档案只同步一次（重复审核 / 改档都不会再发一条） */
  if (DB.threads.some(t => t.source && t.source.kind === 'archive' && t.source.postId === post.id)) return null;
  /* 投稿统一归入「怪谈故事」，不再按是否公开分发到调查委托 */
  const wantName = '怪谈故事';
  const ch = DB.channels.find(c => c.name === wantName)
    || DB.channels.find(c => c.name === '怪谈故事') || DB.channels[0];
  if (!ch) return null;
  const body = [
    '影响范围：' + (post.area || '（未填写）'),
    '机制：' + (post.mechanism || '（未填写）'),
    (post.type === 'puzzle' ? '谜底：' : '对策：') + (post.countermeasures || '（未填写）')
  ].join('\n');
  const owner = post.authorId ? DB.users.find(x => x.id === post.authorId) : null;
  const t = {
    id: uid(), channelId: ch.id, title: post.name, body,
    images: [post.card, post.portrait].filter(Boolean),
    authorId: post.authorId || null,
    author: post.author || '匿名',
    avatar: (owner && owner.avatar) || null,
    anon: false, authorNoProfile: !post.authorId,
    createdAt: Date.now(), updatedAt: Date.now(),
    likes: [], replies: [], pinned: false, pinnedBy: null,
    deleted: false, deletedBy: null, status: 'approved',
    source: { kind: 'archive', postId: post.id }
  };
  DB.threads.push(t);
  broadcast('thread', t);
  return t;
}

/* ---------- SSE ---------- */
const sseClients = new Set();
function broadcast(event, data) {
  const payload = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
  for (const res of sseClients) { try { res.write(payload); } catch {} }
}
/* 只推给某个账号自己的 SSE 连接（成就解锁等私人事件，不广播给其他人） */
function broadcastTo(userId, event, data) {
  if (!userId) return;
  const payload = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
  for (const res of sseClients) {
    const o = res.__online;
    if (o && o.uid === userId) { try { res.write(payload); } catch {} }
  }
}
/* ---------- 狼人杀：论坛唯一房间（论坛账号自动入座） ----------
 * 不新增端口、不依赖 ws：状态更新走论坛现有 SSE，动作走 /api/wolf/act。
 * 所有身份与目标只在服务端保存，按账号下发自己的视图。
 */
const WOLF_SEATS_MIN = 6;
const WOLF_SEATS_MAX = 12;
const WOLF_ROLE_KEYS = ['Werewolf', 'Seer', 'Witch', 'Guard', 'Hunter', 'Villager'];
const WOLF_ROLE_LABELS = { Villager: '村民', Werewolf: '狼人', Seer: '预言家', Witch: '女巫', Hunter: '猎人', Guard: '守卫' };
/* 平衡模板：狼人约为席位 1/4～1/3，神职各不超过一张，好人始终多于狼人 */
const WOLF_TEMPLATES = [
  { id: 'six', name: '6 人 · 入门', seats: 6, roles: { Werewolf: 2, Seer: 1, Witch: 1, Guard: 0, Hunter: 0, Villager: 2 } },
  { id: 'eight', name: '8 人 · 标准', seats: 8, roles: { Werewolf: 2, Seer: 1, Witch: 1, Guard: 1, Hunter: 0, Villager: 3 } },
  { id: 'nine', name: '9 人 · 猎人', seats: 9, roles: { Werewolf: 2, Seer: 1, Witch: 1, Guard: 1, Hunter: 1, Villager: 3 } },
  { id: 'ten', name: '10 人 · 三狼', seats: 10, roles: { Werewolf: 3, Seer: 1, Witch: 1, Guard: 1, Hunter: 1, Villager: 3 } },
  { id: 'twelve', name: '12 人 · 三狼', seats: 12, roles: { Werewolf: 3, Seer: 1, Witch: 1, Guard: 1, Hunter: 1, Villager: 5 } }
];
const WOLF_DEFAULT_CONFIG = WOLF_TEMPLATES[1];
const WOLF_PHASE_LABELS = {
  WAITING: '等待中', SHERIFF_SIGNUP: '警上 · 报名', SHERIFF_SPEECH: '警上 · 竞选发言',
  SHERIFF_VOTE: '警上 · 竞选投票', SHERIFF_HANDOVER: '警上 · 警徽移交',
  NIGHT_GUARD: '夜晚 · 守卫', NIGHT_WOLF: '夜晚 · 狼人',
  NIGHT_WITCH: '夜晚 · 女巫', NIGHT_SEER: '夜晚 · 预言家',
  SPEECH_ORDER: '白天 · 警长定序', DAY_SPEECH: '白天 · 发言',
  DAY_VOTE: '白天 · 投票', HUNTER_SHOOT: '猎人开枪', GAME_END: '游戏结束'
};
/* 在场以 wolf.html 的 SSE 连接为准；关页才断开。短暂断线给 10 秒重连宽限。 */
const WOLF_SSE_GRACE_MS = 10000;
const WOLF_SEEN_MS = 10000;
const wolfWatchers = new Set();
const wolfPresence = new Map();
const wolfPresenceGoneAt = new Map();
const WOLF = {
  phase: 'WAITING', day: 0, hostId: null, players: [], messages: [], logs: [],
  config: {
    seats: WOLF_DEFAULT_CONFIG.seats, roles: Object.assign({}, WOLF_DEFAULT_CONFIG.roles),
    template: WOLF_DEFAULT_CONFIG.id, sheriff: false
  },
  nightActions: { wolfVotes: {} }, lastGuardTarget: null, votes: {}, hasSpokenToday: {},
  usedHeal: false, usedPoison: false, pendingHunterSeat: null, afterHunter: null, afterHandover: null,
  sheriff: { candidates: [], votes: {}, spoken: {}, holderSeat: null, pendingTransfer: null, voteLines: [], voteTally: null },
  speechOrder: null,
  voteLines: [], voteTally: null,
  deaths: [], winner: null,
  /* 当前发言轮次的起点：用来算「用时 N 秒」和页面上的发言计时 */
  speechStartAt: 0
};
/* 语音发言：只放内存，不写任何数据文件。跟随房间生命周期，重置/重启即消失。 */
const WOLF_VOICE_MAX = 900 * 1024;
const WOLF_VOICE_TTL = 15 * 60 * 1000;
const wolfVoices = new Map();
const WOLF_VOICE_MIMES = new Set(['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/x-wav']);
function wolfVoicePut(u, mime, buf) {
  const base = String(mime || '').split(';')[0].trim().toLowerCase();
  WOLF_VOICE_MIMES.has(base) || throwVoice(400, '不支持的语音格式。');
  if (!buf.length) throwVoice(400, '语音内容为空。');
  if (buf.length > WOLF_VOICE_MAX) throwVoice(413, '语音太长，请控制在 60 秒内。');
  const id = wolfId();
  wolfVoices.set(id, { id, ownerId: u.id, mime: base, buf, createdAt: wolfNow(), used: false });
  if (wolfVoices.size > 120) {
    const oldest = Array.from(wolfVoices.values()).sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldest) wolfVoices.delete(oldest.id);
  }
  return id;
}
function throwVoice(code, msg) { throw httpError(code, msg); }
function wolfVoiceGet(id) {
  const v = wolfVoices.get(String(id || ''));
  if (v && wolfNow() - v.createdAt > WOLF_VOICE_TTL) { wolfVoices.delete(v.id); return null; }
  return v || null;
}
function wolfVoiceClear() { wolfVoices.clear(); }
/* 语音只能由上传者本人用一次；没绑进发言的语音靠 TTL 自动清理 */
function wolfUseVoice(u, b) {
  if (!b || !b.voiceId) return null;
  const v = wolfVoiceGet(b.voiceId);
  wolfRequire(v && v.ownerId === u.id && !v.used, '语音不存在或已使用。');
  v.used = true;
  return v.id;
}
setInterval(() => {
  const now = wolfNow();
  for (const [id, v] of wolfVoices) if (now - v.createdAt > WOLF_VOICE_TTL) wolfVoices.delete(id);
}, 60000).unref();
function wolfNow() { return Date.now(); }
function wolfShuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function wolfId() { return crypto.randomBytes(6).toString('hex'); }
function wolfName(u) { return String((u && (u.nickname || u.playerName)) || '玩家').slice(0, 16); }
function wolfByUid(uid) { return WOLF.players.find(p => p.id === uid) || null; }
function wolfBySeat(seat) { return WOLF.players.find(p => p.seat === Number(seat)) || null; }
function wolfAlive() { return WOLF.players.filter(p => p.alive); }
function wolfWolves() { return wolfAlive().filter(p => p.alignment === 'wolf'); }
function wolfAliveRole(role) { return wolfAlive().find(p => p.role === role) || null; }
function wolfLabel(seat) { const p = wolfBySeat(seat); return p ? p.seat + ' 号 ' + p.name : '无人'; }
function wolfLog(text) { WOLF.logs.push(text); if (WOLF.logs.length > 200) WOLF.logs.splice(0, WOLF.logs.length - 200); }
function wolfMaxWolves(seats) { return Math.min(4, Math.max(1, Math.floor(seats / 3))); }
function wolfConfigSummary(cfg) {
  var parts = WOLF_ROLE_KEYS.filter(function (k) { return cfg.roles[k] > 0; })
    .map(function (k) { return (cfg.roles[k] > 1 ? cfg.roles[k] : '') + WOLF_ROLE_LABELS[k]; });
  var text = cfg.seats + ' 人 · ' + parts.join(' / ');
  if (cfg.sheriff) text += ' · 竞选警长';
  return text;
}
function wolfResetSheriff() {
  WOLF.sheriff = { candidates: [], votes: {}, spoken: {}, holderSeat: null, pendingTransfer: null, voteLines: [], voteTally: null };
}
/* 警长出局：警徽不立刻撕掉，交给死者决定移交还是撕毁 */
function wolfClearBadgeIf(p) {
  if (p && WOLF.sheriff.holderSeat === p.seat) {
    WOLF.sheriff.holderSeat = null;
    WOLF.sheriff.pendingTransfer = { fromSeat: p.seat, fromName: p.name };
    wolfLog(p.seat + ' 号警长出局，可以选择移交警徽或撕毁警徽。');
  }
}
function wolfStartSheriffSignup() {
  wolfResetSheriff();
  WOLF.phase = 'SHERIFF_SIGNUP';
  wolfLog('竞选警长开始。想竞选的玩家请报名。');
}
function wolfEndSheriffSignup() {
  if (WOLF.phase !== 'SHERIFF_SIGNUP') throw httpError(400, '现在不是警长报名阶段。');
  var c = WOLF.sheriff.candidates.length;
  if (!c) { wolfLog('无人竞选警长，本局不设警长。'); wolfEnterNight(false); return; }
  if (c === 1) {
    WOLF.sheriff.holderSeat = WOLF.sheriff.candidates[0];
    wolfLog(wolfLabel(WOLF.sheriff.holderSeat) + ' 自动当选警长。');
    wolfEnterNight(false); return;
  }
  WOLF.phase = 'SHERIFF_SPEECH';
  WOLF.speechStartAt = wolfNow();
  wolfLog('报名结束，按座位顺序进行竞选发言。');
}
function wolfEndSheriffSpeech() {
  if (WOLF.phase !== 'SHERIFF_SPEECH') throw httpError(400, '现在不是竞选发言阶段。');
  WOLF.phase = 'SHERIFF_VOTE';
  WOLF.sheriff.votes = {};
  WOLF.speechStartAt = 0;
  wolfLog('竞选发言结束，开始警长投票。');
}
function wolfResolveSheriffVote() {
  const tally = {};
  const lines = [];
  for (const uid of Object.keys(WOLF.sheriff.votes)) {
    const voter = wolfByUid(uid);
    const seat = Number(WOLF.sheriff.votes[uid]);
    tally[seat] = (tally[seat] || 0) + 1;
    if (voter) lines.push({ voterSeat: voter.seat, voterName: voter.name, targetSeat: seat, weight: 1 });
  }
  const seats = Object.keys(tally).map(Number);
  WOLF.sheriff.voteLines = lines;
  WOLF.sheriff.voteTally = seats.map(function (s) { return { seat: s, votes: tally[s] }; });
  if (!seats.length) { wolfLog('警长投票：无人投票，本局不设警长。'); wolfEnterNight(false); return; }
  const max = Math.max.apply(null, seats.map(function (s) { return tally[s]; }));
  const top = seats.filter(function (s) { return tally[s] === max; });
  if (top.length > 1) { wolfLog('警长投票平票，本局不设警长。'); wolfEnterNight(false); return; }
  WOLF.sheriff.holderSeat = top[0];
  wolfLog(wolfLabel(top[0]) + ' 当选警长，投票权重 1.5 票。');
  wolfEnterNight(false);
}
function wolfNormalizeConfig(raw) {
  var input = raw && typeof raw === 'object' ? raw : {};
  var base = WOLF.config;
  var seats = Number(input.seats !== undefined ? input.seats : base.seats);
  wolfRequire(Number.isInteger(seats) && seats >= WOLF_SEATS_MIN && seats <= WOLF_SEATS_MAX, '人数需在 6 到 12 之间。');
  var roles = {};
  WOLF_ROLE_KEYS.forEach(function (key) {
    var value = Number(input.roles && input.roles[key] !== undefined ? input.roles[key] : base.roles[key]);
    wolfRequire(Number.isInteger(value) && value >= 0 && value <= WOLF_SEATS_MAX, '职业数量不合法。');
    roles[key] = value;
  });
  var total = WOLF_ROLE_KEYS.reduce(function (sum, key) { return sum + roles[key]; }, 0);
  wolfRequire(total === seats, '职业数量合计必须等于人数。');
  var maxWolves = wolfMaxWolves(seats);
  wolfRequire(roles.Werewolf >= 1 && roles.Werewolf <= maxWolves, '狼人数量需在 1 到 ' + maxWolves + ' 之间。');
  ['Seer', 'Witch', 'Guard', 'Hunter'].forEach(function (key) {
    wolfRequire(roles[key] <= 1, WOLF_ROLE_LABELS[key] + '最多一张。');
  });
  wolfRequire(roles.Villager >= 1, '至少需要 1 名村民。');
  wolfRequire(seats - roles.Werewolf > roles.Werewolf, '好人必须多于狼人。');
  var sheriff = input.sheriff === undefined ? !!base.sheriff : !!input.sheriff;
  var matched = WOLF_TEMPLATES.find(function (t) {
    return t.seats === seats && WOLF_ROLE_KEYS.every(function (key) { return t.roles[key] === roles[key]; });
  });
  /* 票型固定公开，不再提供开关；旧客户端传来的 revealVotes 直接忽略 */
  return { seats: seats, roles: roles, sheriff: sheriff, template: matched ? matched.id : 'custom' };
}
function wolfRolePool() {
  var pool = [];
  WOLF_ROLE_KEYS.forEach(function (key) {
    for (var i = 0; i < WOLF.config.roles[key]; i++) pool.push(key);
  });
  return wolfShuffle(pool);
}
function wolfPlayerOnline(p, now) {
  if ((wolfPresence.get(p.id) || 0) > 0) return true;
  const goneAt = wolfPresenceGoneAt.get(p.id);
  if (goneAt && now - goneAt < WOLF_SSE_GRACE_MS) return true;
  /* 刚打开页面、SSE 尚未接上的短暂窗口 */
  return now - (p.lastSeen || 0) < WOLF_SEEN_MS;
}
function wolfRefresh() {
  const now = wolfNow();
  let changed = false;
  for (const p of WOLF.players) {
    const online = wolfPlayerOnline(p, now);
    if (p.connected !== online) { p.connected = online; changed = true; }
  }
  if (WOLF.phase === 'WAITING') {
    const gone = WOLF.players.filter(p => !p.connected);
    if (gone.length) {
      WOLF.players = WOLF.players.filter(p => p.connected);
      WOLF.players.forEach((p, i) => { p.seat = i + 1; });
      wolfLog(gone.map(p => p.name).join('、') + ' 离开了房间。');
      changed = true;
    }
  }
  const host = wolfByUid(WOLF.hostId);
  if (!host || !host.connected) {
    const next = WOLF.players.find(p => p.connected);
    const newHost = next ? next.id : null;
    if (WOLF.hostId !== newHost) { WOLF.hostId = newHost; changed = true; }
  }
  return changed;
}
function wolfResetRoom() {
  WOLF.phase = 'WAITING'; WOLF.day = 0; WOLF.players = []; WOLF.messages = [];
  WOLF.logs = ['唯一房间已重置，等待论坛账号进入。'];
  WOLF.nightActions = { wolfVotes: {} }; WOLF.lastGuardTarget = null; WOLF.votes = {};
  WOLF.voteLines = []; WOLF.voteTally = null;
  WOLF.hasSpokenToday = {}; WOLF.usedHeal = false; WOLF.usedPoison = false;
  WOLF.pendingHunterSeat = null; WOLF.afterHunter = null; WOLF.afterHandover = null;
  WOLF.speechOrder = null; WOLF.deaths = []; WOLF.winner = null;
  WOLF.speechStartAt = 0;
  wolfResetSheriff(); wolfVoiceClear();
  WOLF.hostId = null;
}
function wolfJoin(u) {
  wolfWatchers.add(u.id);
  wolfRefresh();
  /* 个人形象（立绘）取论坛账号自己的 portrait；被禁封的账号不外发立绘 */
  const portrait = u.banned ? null : (u.portrait || null);
  const portraitMasks = (u.masks && Array.isArray(u.masks.portrait)) ? u.masks.portrait.slice(0, 30) : [];
  let p = wolfByUid(u.id);
  if (WOLF.phase === 'WAITING' && !p && WOLF.players.length < WOLF.config.seats) {
    p = {
      id: u.id, name: wolfName(u), seat: WOLF.players.length + 1, alive: true,
      role: 'Villager', alignment: 'village', connected: true, lastSeen: wolfNow(),
      avatar: u.avatar || null, portrait: portrait, portraitMasks: portraitMasks
    };
    WOLF.players.push(p);
    wolfLog(p.name + ' 进入了房间。');
  }
  if (p) {
    p.name = wolfName(u); p.avatar = u.avatar || null;
    p.portrait = portrait; p.portraitMasks = portraitMasks;
    p.lastSeen = wolfNow(); p.connected = true;
  }
  if (!WOLF.hostId) WOLF.hostId = u.id;
  wolfBroadcast();
  return wolfView(u.id);
}
function wolfView(uid) {
  const self = wolfByUid(uid);
  const started = WOLF.phase !== 'WAITING';
  const selfAlive = !!(self && self.alive);
  const can = {
    start: WOLF.phase === 'WAITING' && WOLF.hostId === uid && WOLF.players.length === WOLF.config.seats && WOLF.players.every(p => p.connected),
    configure: WOLF.phase === 'WAITING' && WOLF.hostId === uid,
    guard: WOLF.phase === 'NIGHT_GUARD' && selfAlive && self.role === 'Guard',
    wolf: WOLF.phase === 'NIGHT_WOLF' && selfAlive && self.alignment === 'wolf' && WOLF.nightActions.wolfVotes[uid] === undefined,
    witch: WOLF.phase === 'NIGHT_WITCH' && selfAlive && self.role === 'Witch',
    seer: WOLF.phase === 'NIGHT_SEER' && selfAlive && self.role === 'Seer' && WOLF.nightActions.seerTarget === undefined,
    sheriffSignup: WOLF.phase === 'SHERIFF_SIGNUP' && selfAlive,
    endSheriffSignup: WOLF.phase === 'SHERIFF_SIGNUP' && WOLF.hostId === uid,
    sheriffSpeak: WOLF.phase === 'SHERIFF_SPEECH' && selfAlive && WOLF.sheriff.candidates.indexOf(uid) !== -1 && !WOLF.sheriff.spoken[uid],
    endSheriffSpeech: WOLF.phase === 'SHERIFF_SPEECH' && WOLF.hostId === uid,
    sheriffVote: WOLF.phase === 'SHERIFF_VOTE' && selfAlive && WOLF.sheriff.votes[uid] === undefined,
    sheriffHandover: !!(WOLF.phase === 'SHERIFF_HANDOVER' && self && WOLF.sheriff.pendingTransfer && self.seat === WOLF.sheriff.pendingTransfer.fromSeat),
    chooseSpeechOrder: WOLF.phase === 'SPEECH_ORDER' && selfAlive && self.seat === WOLF.sheriff.holderSeat,
    speak: WOLF.phase === 'DAY_SPEECH' && wolfCanSpeak(uid),
    endSpeech: WOLF.phase === 'DAY_SPEECH' && WOLF.hostId === uid,
    vote: WOLF.phase === 'DAY_VOTE' && selfAlive && WOLF.votes[uid] === undefined,
    hunterShoot: WOLF.phase === 'HUNTER_SHOOT' && self && self.seat === WOLF.pendingHunterSeat,
    restart: WOLF.phase === 'GAME_END' && WOLF.hostId === uid
  };
  let hint = '等待其他人。';
  if (WOLF.phase === 'WAITING') hint = can.start ? '人齐了，房主可以开始。' : '等待论坛账号进入，本局 ' + WOLF.config.seats + ' 人。';
  else if (WOLF.phase === 'SHERIFF_SIGNUP') hint = can.sheriffSignup ? '想竞选警长就报名；报名结束由房主确认。' : '报名警长中。';
  else if (WOLF.phase === 'SHERIFF_SPEECH') hint = can.sheriffSpeak ? '请进行竞选发言，每人一次。' : '竞选发言进行中。';
  else if (WOLF.phase === 'SHERIFF_VOTE') hint = can.sheriffVote ? '请投给一名报名者。' : '等待其他玩家投票。';
  else if (WOLF.phase === 'SHERIFF_HANDOVER') hint = can.sheriffHandover ? '你已出局，仍可决定警徽移交给谁，或撕毁警徽。' : '等待前任警长决定警徽去向。';
  else if (WOLF.phase === 'NIGHT_GUARD') hint = can.guard ? '请选择今晚保护的人，不能连续两晚保护同一人。' : '守卫正在行动。';
  else if (WOLF.phase === 'NIGHT_WOLF') hint = can.wolf ? '狼人请统一选择击杀目标。' : '狼人正在行动。';
  else if (WOLF.phase === 'NIGHT_WITCH') hint = can.witch ? '女巫请决定是否救人或用毒。' : '女巫正在行动。';
  else if (WOLF.phase === 'NIGHT_SEER') hint = can.seer ? '预言家请查验一名玩家。' : '预言家正在行动。';
  else if (WOLF.phase === 'SPEECH_ORDER') hint = can.chooseSpeechOrder ? '由你决定今天从警左还是警右开始发言。' : '等待警长决定今天的发言顺序。';
  else if (WOLF.phase === 'DAY_SPEECH') hint = can.speak ? '轮到你发言，每人每天一次。' : (wolfCurrentSpeaker() ? '当前发言：' + wolfLabel(wolfCurrentSpeaker()) + '。' : '等待其他人发言。');
  else if (WOLF.phase === 'DAY_VOTE') hint = can.vote ? '请选择放逐目标。' : '等待其他玩家投票。';
  else if (WOLF.phase === 'HUNTER_SHOOT') hint = can.hunterShoot ? '你是猎人，请开枪。' : '猎人正在开枪。';
  else if (WOLF.phase === 'GAME_END') hint = WOLF.winner === 'wolf' ? '狼人获胜。' : '好人阵营获胜。';
  return {
    single: true, maxPlayers: WOLF.config.seats, phase: WOLF.phase, day: WOLF.day, hostId: WOLF.hostId,
    config: {
      seats: WOLF.config.seats, roles: Object.assign({}, WOLF.config.roles), template: WOLF.config.template,
      sheriff: !!WOLF.config.sheriff,
      minSeats: WOLF_SEATS_MIN, maxSeats: WOLF_SEATS_MAX, maxWolves: wolfMaxWolves(WOLF.config.seats),
      summary: wolfConfigSummary(WOLF.config)
    },
    templates: WOLF_TEMPLATES.map(t => ({ id: t.id, name: t.name, seats: t.seats, roles: Object.assign({}, t.roles) })),
    selfId: uid, selfName: self ? self.name : null,
    players: WOLF.players.map(p => ({
      id: p.id, name: p.name, seat: p.seat, alive: p.alive, connected: p.connected,
      isHost: p.id === WOLF.hostId, avatar: p.avatar || null,
      portrait: p.portrait || null,
      portraitMasks: Array.isArray(p.portraitMasks) ? p.portraitMasks : [],
      isSheriff: p.seat === WOLF.sheriff.holderSeat,
      sheriffRunning: WOLF.sheriff.candidates.indexOf(p.id) !== -1,
      revealedRole: (!p.alive || WOLF.phase === 'GAME_END') ? p.role : null
    })),
    sheriff: {
      holderSeat: WOLF.sheriff.holderSeat,
      pendingTransfer: WOLF.sheriff.pendingTransfer ? Object.assign({}, WOLF.sheriff.pendingTransfer) : null,
      candidates: WOLF.sheriff.candidates.map(function (id) { var p = wolfByUid(id); return p ? { seat: p.seat, name: p.name, id: p.id } : null; }).filter(Boolean),
      voteLines: WOLF.sheriff.voteLines,
      voteTally: WOLF.sheriff.voteTally
    },
    speechOrder: WOLF.speechOrder ? WOLF.speechOrder.slice() : null,
    currentSpeaker: wolfCurrentSpeaker(),
    currentSheriffSpeaker: wolfCurrentSheriffSpeaker(),
    speechStartAt: (WOLF.phase === 'DAY_SPEECH' || WOLF.phase === 'SHERIFF_SPEECH') ? (WOLF.speechStartAt || 0) : 0,
    messages: WOLF.messages, logs: WOLF.logs,
    votes: Object.assign({}, WOLF.votes),
    voteLines: WOLF.voteLines,
    voteTally: WOLF.voteTally,
    hasSpokenToday: WOLF.hasSpokenToday, deaths: WOLF.deaths, winner: WOLF.winner,
    private: {
      role: started && self ? self.role : null,
      alignment: started && self ? self.alignment : null,
      seerResult: self && self.role === 'Seer' ? (WOLF.nightActions.seerResult || null) : null,
      witchVictim: self && self.role === 'Witch' && WOLF.phase === 'NIGHT_WITCH' ? (WOLF.nightActions.lastVictim || null) : null,
      witchHealAvailable: !WOLF.usedHeal,
      witchPoisonAvailable: !WOLF.usedPoison,
      wolfTeammates: started && self && self.alignment === 'wolf'
        ? wolfWolves().filter(p => p.id !== uid).map(p => ({ seat: p.seat, name: p.name })) : []
    },
    can, hint
  };
}
function wolfBroadcast() {
  wolfRefresh();
  for (const uid of wolfWatchers) {
    const view = wolfView(uid);
    broadcastTo(uid, 'wolf', view);
  }
}
/* 弹幕只走实时 SSE，不写日志、不写数据文件、不进房间状态 */
function wolfBroadcastDanmu(payload) {
  for (const uid of wolfWatchers) broadcastTo(uid, 'wolf_danmu', payload);
}
function wolfPresenceOpen(uid) {
  wolfPresence.set(uid, (wolfPresence.get(uid) || 0) + 1);
  wolfPresenceGoneAt.delete(uid);
  wolfBroadcast();
}
function wolfPresenceClose(uid) {
  const left = (wolfPresence.get(uid) || 0) - 1;
  if (left > 0) wolfPresence.set(uid, left);
  else {
    wolfPresence.delete(uid);
    wolfPresenceGoneAt.set(uid, Date.now());
  }
  wolfBroadcast();
}
function wolfCheckWinner() {
  const wolves = wolfWolves().length;
  const good = wolfAlive().length - wolves;
  if (wolves === 0) return 'village';
  if (good === 0 || wolves >= good) return 'wolf';
  return null;
}
function wolfEndGame() {
  WOLF.phase = 'GAME_END'; WOLF.pendingHunterSeat = null; WOLF.afterHunter = null;
  wolfLog(WOLF.winner === 'wolf' ? '游戏结束：狼人获胜。' : '游戏结束：好人阵营获胜。');
}
function wolfSettle(next) {
  if (WOLF.pendingHunterSeat !== null) {
    WOLF.phase = 'HUNTER_SHOOT'; WOLF.afterHunter = next;
    wolfLog(wolfLabel(WOLF.pendingHunterSeat) + ' 是猎人，可以开枪。');
    return;
  }
  wolfSettleAfterHunter(next);
}
/* 猎人开枪、警徽移交都处理完后再判定胜负与下一阶段 */
function wolfSettleAfterHunter(next) {
  const winner = wolfCheckWinner();
  if (winner) { WOLF.winner = winner; wolfEndGame(); return; }
  if (WOLF.sheriff.pendingTransfer) {
    WOLF.phase = 'SHERIFF_HANDOVER'; WOLF.afterHandover = next;
    wolfLog('等待前任警长决定警徽去向。');
    return;
  }
  if (next === 'NEXT_NIGHT') wolfEnterNight(true); else wolfBeginDaySpeech();
}
function wolfResolveHandover(targetSeat, destroy) {
  const pending = WOLF.sheriff.pendingTransfer;
  wolfRequire(pending, '现在没有待移交的警徽。');
  const fromSeat = pending.fromSeat;
  if (destroy) {
    WOLF.sheriff.pendingTransfer = null;
    wolfLog(fromSeat + ' 号撕毁警徽，本局不再设警长。');
  } else {
    const target = wolfBySeat(Number(targetSeat));
    wolfRequire(target && target.alive && target.seat !== fromSeat, '警徽只能移交给场上其他玩家。');
    WOLF.sheriff.holderSeat = target.seat;
    WOLF.sheriff.pendingTransfer = null;
    wolfLog(fromSeat + ' 号把警徽移交给 ' + target.seat + ' 号 ' + target.name + '，投票权重 1.5 票。');
  }
  const next = WOLF.afterHandover;
  WOLF.afterHandover = null;
  wolfSettleAfterHunter(next);
}
function wolfEnterNight(incrementDay) {
  if (incrementDay) WOLF.day += 1;
  WOLF.phase = 'NIGHT_GUARD';
  WOLF.nightActions = { wolfVotes: {} }; WOLF.votes = {}; WOLF.hasSpokenToday = {};
  WOLF.deaths = []; WOLF.pendingHunterSeat = null; WOLF.afterHunter = null;
  WOLF.speechOrder = null; WOLF.afterHandover = null;
  wolfLog('第 ' + WOLF.day + ' 夜降临。');
  wolfSkipNight('NIGHT_GUARD');
}
function wolfSkipNight(phase) {
  if (phase === 'NIGHT_GUARD') {
    if (wolfAliveRole('Guard')) { WOLF.phase = 'NIGHT_GUARD'; return; }
    phase = 'NIGHT_WOLF';
  }
  if (phase === 'NIGHT_WOLF') {
    if (wolfWolves().length) { WOLF.phase = 'NIGHT_WOLF'; return; }
    phase = 'NIGHT_WITCH';
  }
  if (phase === 'NIGHT_WITCH') {
    if (wolfAliveRole('Witch')) { WOLF.phase = 'NIGHT_WITCH'; return; }
    phase = 'NIGHT_SEER';
  }
  if (phase === 'NIGHT_SEER') {
    if (wolfAliveRole('Seer')) { WOLF.phase = 'NIGHT_SEER'; return; }
  }
  wolfResolveNight();
}
function wolfResolveNight() {
  const deaths = [];
  const victim = WOLF.nightActions.lastVictim;
  const saved = WOLF.nightActions.witchSave === true;
  const poison = WOLF.nightActions.witchPoison;
  if (victim && !saved) deaths.push({ seat: victim, reason: 'wolf' });
  if (poison && poison !== victim) deaths.push({ seat: poison, reason: 'poison' });
  WOLF.deaths = deaths;
  for (const d of deaths) {
    const p = wolfBySeat(d.seat);
    if (!p || !p.alive) continue;
    p.alive = false;
    wolfClearBadgeIf(p);
    if (p.role === 'Hunter' && d.reason === 'wolf') WOLF.pendingHunterSeat = p.seat;
  }
  if (!deaths.length) wolfLog('第 ' + WOLF.day + ' 夜平安无事。');
  else wolfLog('天亮了，出局：' + deaths.map(d => wolfLabel(d.seat)).join('、') + '。');
  wolfSettle('DAY_SPEECH');
}
function wolfCurrentSpeaker() {
  if (!WOLF.speechOrder || !WOLF.speechOrder.length) return null;
  for (const seat of WOLF.speechOrder) {
    const p = wolfBySeat(seat);
    if (p && p.alive && !WOLF.hasSpokenToday[p.id]) return seat;
  }
  return null;
}
/* 警上发言：按座位顺序找到第一个还没发言的候选人（仅用于界面展示当前发言人） */
function wolfCurrentSheriffSpeaker() {
  if (WOLF.phase !== 'SHERIFF_SPEECH') return null;
  for (const id of WOLF.sheriff.candidates) {
    const p = wolfByUid(id);
    if (p && p.alive && !WOLF.sheriff.spoken[id]) return p.seat;
  }
  return null;
}
/* 本次发言用时（秒），取完即把计时起点拨到下一位发言人 */
function wolfTakeSpeechSeconds() {
  const start = WOLF.speechStartAt || wolfNow();
  const sec = Math.max(0, Math.round((wolfNow() - start) / 1000));
  WOLF.speechStartAt = wolfNow();
  return Math.min(sec, 999);
}
function wolfCanSpeak(uid) {
  const p = wolfByUid(uid);
  if (!p || !p.alive || WOLF.hasSpokenToday[uid]) return false;
  const cur = wolfCurrentSpeaker();
  return cur === null || cur === p.seat;
}
function wolfBeginDaySpeech() {
  WOLF.hasSpokenToday = {}; WOLF.votes = {}; WOLF.speechOrder = null;
  const holder = WOLF.sheriff.holderSeat ? wolfBySeat(WOLF.sheriff.holderSeat) : null;
  if (holder && holder.alive && wolfAlive().length > 1) {
    WOLF.phase = 'SPEECH_ORDER';
    WOLF.speechStartAt = 0;
    wolfLog('第 ' + WOLF.day + ' 天，请警长 ' + holder.seat + ' 号决定发言顺序。');
    return;
  }
  WOLF.speechOrder = wolfAlive().map(p => p.seat).sort((a, b) => a - b);
  WOLF.phase = 'DAY_SPEECH';
  WOLF.speechStartAt = wolfNow();
  wolfLog('第 ' + WOLF.day + ' 天，发言开始。每人发言一次。');
}
function wolfApplySpeechOrder(direction) {
  wolfRequire(WOLF.phase === 'SPEECH_ORDER', '现在不是决定发言顺序的阶段。');
  const holder = WOLF.sheriff.holderSeat ? wolfBySeat(WOLF.sheriff.holderSeat) : null;
  wolfRequire(holder && holder.alive, '当前没有存活的警长。');
  wolfRequire(direction === 'left' || direction === 'right', '请选择从警左或警右开始。');
  const seats = wolfAlive().map(p => p.seat).sort((a, b) => a - b);
  const at = seats.indexOf(holder.seat);
  const order = [];
  for (let i = 1; i <= seats.length; i++) {
    order.push(direction === 'left' ? seats[(at + i) % seats.length] : seats[(at - i + seats.length) % seats.length]);
  }
  WOLF.speechOrder = order;
  WOLF.phase = 'DAY_SPEECH';
  WOLF.speechStartAt = wolfNow();
  wolfLog('发言顺序（' + (direction === 'left' ? '警左' : '警右') + '）：' + order.map(s => s + ' 号').join(' → '));
}
function wolfEndSpeech() {
  if (WOLF.phase !== 'DAY_SPEECH') throw httpError(400, '现在不是发言阶段。');
  WOLF.phase = 'DAY_VOTE'; WOLF.votes = {}; WOLF.speechStartAt = 0;
  wolfLog('发言结束，放逐投票开始。');
}
function wolfResolveVote() {
  /* 权重用 2 倍整数避免浮点误差：普通票 2，警长票 3（即 1.5 票） */
  const tally = {};
  const lines = [];
  for (const uid of Object.keys(WOLF.votes)) {
    const voter = wolfByUid(uid);
    const seat = Number(WOLF.votes[uid]);
    const isSheriff = voter && voter.seat === WOLF.sheriff.holderSeat;
    const weight = isSheriff ? 3 : 2;
    tally[seat] = (tally[seat] || 0) + weight;
    if (voter) lines.push({ voterSeat: voter.seat, voterName: voter.name, targetSeat: seat, weight: isSheriff ? 1.5 : 1 });
  }
  const seats = Object.keys(tally).map(Number);
  WOLF.voteLines = lines;
  WOLF.voteTally = seats.map(function (s) { return { seat: s, votes: tally[s] / 2 }; });
  if (!seats.length) { wolfLog('投票结束：无人投票。'); wolfSettle('NEXT_NIGHT'); return; }
  const max = Math.max.apply(null, seats.map(s => tally[s]));
  const top = seats.filter(s => tally[s] === max);
  if (top.length > 1) {
    wolfLog('投票结束：' + top.map(s => s + ' 号').join('、') + ' 平票，今日无人出局。');
    wolfSettle('NEXT_NIGHT'); return;
  }
  const p = wolfBySeat(top[0]);
  if (!p || !p.alive) { wolfSettle('NEXT_NIGHT'); return; }
  p.alive = false;
  WOLF.deaths = [{ seat: p.seat, reason: 'vote' }];
  wolfLog(p.seat + ' 号 ' + p.name + ' 被放逐出局，身份是 ' + WOLF_ROLE_LABELS[p.role] + '。');
  wolfClearBadgeIf(p);
  if (p.role === 'Hunter') WOLF.pendingHunterSeat = p.seat;
  wolfSettle('NEXT_NIGHT');
}
function wolfRequire(cond, msg) { if (!cond) throw httpError(400, msg); }
function wolfAct(u, b) {
  wolfRefresh();
  const p = wolfByUid(u.id);
  const type = String((b && b.type) || '');
  if (type === 'config') {
    wolfRequire(p && WOLF.hostId === u.id, '只有房主可以修改配置。');
    wolfRequire(WOLF.phase === 'WAITING', '开局后不能修改配置，请重置房间后再改。');
    const cfg = wolfNormalizeConfig(b.config);
    WOLF.config = cfg;
    if (WOLF.players.length > cfg.seats) {
      const gone = WOLF.players.slice(cfg.seats);
      WOLF.players = WOLF.players.slice(0, cfg.seats);
      wolfLog(gone.map(x => x.name).join('、') + ' 因席位缩减离开牌桌。');
    }
    if (!wolfByUid(WOLF.hostId)) WOLF.hostId = WOLF.players.length ? WOLF.players[0].id : null;
    wolfLog('房间配置改为 ' + wolfConfigSummary(cfg) + '。');
    return;
  }
  if (type === 'start') {
    wolfRequire(p, '你不在这个房间里。');
    wolfRequire(WOLF.hostId === u.id, '只有房主可以开始。');
    wolfRequire(WOLF.phase === 'WAITING', '游戏已经开始。');
    wolfRequire(WOLF.players.length === WOLF.config.seats, '需要 ' + WOLF.config.seats + ' 名玩家。');
    wolfRequire(WOLF.players.every(x => x.connected), '还有玩家未连接。');
    const roles = wolfRolePool();
    WOLF.players.forEach((x, i) => { x.role = roles[i]; x.alignment = roles[i] === 'Werewolf' ? 'wolf' : 'village'; x.alive = true; });
    WOLF.messages = []; WOLF.logs = ['游戏开始。所有人都是怪啖论坛账号。'];
    WOLF.winner = null; WOLF.lastGuardTarget = null; WOLF.usedHeal = false; WOLF.usedPoison = false;
    WOLF.votes = {}; WOLF.voteLines = []; WOLF.voteTally = null;
    WOLF.speechOrder = null; WOLF.afterHunter = null; WOLF.afterHandover = null;
    wolfVoiceClear(); wolfResetSheriff();
    WOLF.day = 1;
    if (WOLF.config.sheriff) wolfStartSheriffSignup(); else wolfEnterNight(false);
    return;
  }
  if (type === 'restart') {
    wolfRequire(p && WOLF.hostId === u.id && WOLF.phase === 'GAME_END', '只有房主在游戏结束后可以重置。');
    const keep = WOLF.players.filter(x => x.connected).map(x => ({ id: x.id, name: x.name, avatar: x.avatar, portrait: x.portrait, portraitMasks: x.portraitMasks, lastSeen: x.lastSeen }));
    wolfResetRoom();
    keep.forEach((x, i) => WOLF.players.push(Object.assign({ seat: i + 1, alive: true, role: 'Villager', alignment: 'village', connected: true }, x)));
    WOLF.hostId = keep.length ? keep[0].id : null;
    wolfLog('房间已重置，等待新的一局。');
    return;
  }
  wolfRequire(p, '你不在牌桌上，当前只能旁观。');
  p.lastSeen = wolfNow(); p.connected = true;
  const seat = Number(b.targetSeat || 0);
  const target = wolfBySeat(seat);

  if (type === 'sheriffSignup') {
    wolfRequire(WOLF.phase === 'SHERIFF_SIGNUP' && p.alive, '现在不是警长报名阶段。');
    const at = WOLF.sheriff.candidates.indexOf(u.id);
    if (at === -1) {
      WOLF.sheriff.candidates.push(u.id);
      WOLF.sheriff.candidates.sort(function (a, c) { var x = wolfByUid(a), y = wolfByUid(c); return (x ? x.seat : 0) - (y ? y.seat : 0); });
      wolfLog(p.seat + ' 号报名竞选警长。');
    } else {
      WOLF.sheriff.candidates.splice(at, 1);
      delete WOLF.sheriff.spoken[u.id];
      wolfLog(p.seat + ' 号退出警长竞选。');
    }
    return;
  }
  if (type === 'endSheriffSignup') {
    wolfRequire(WOLF.hostId === u.id, '只有房主可以结束报名。');
    wolfEndSheriffSignup(); return;
  }
  if (type === 'sheriffSpeak') {
    wolfRequire(WOLF.phase === 'SHERIFF_SPEECH' && p.alive && WOLF.sheriff.candidates.indexOf(u.id) !== -1, '现在不是你的竞选发言。');
    wolfRequire(!WOLF.sheriff.spoken[u.id], '你已经发过竞选发言了。');
    const content = String((b && b.content) || '').replace(/\r/g, '').trim().slice(0, 500);
    const voiceId = wolfUseVoice(u, b);
    wolfRequire(!!content || !!voiceId, '发言不能为空。');
    WOLF.messages.push({ id: wolfId(), playerId: u.id, playerName: p.name, seat: p.seat, content: content, voiceId: voiceId || undefined, day: WOLF.day, ts: wolfNow(), kind: 'sheriff', seconds: wolfTakeSpeechSeconds() });
    WOLF.sheriff.spoken[u.id] = true;
    if (WOLF.sheriff.candidates.every(function (id) { return !!WOLF.sheriff.spoken[id]; })) wolfEndSheriffSpeech();
    return;
  }
  if (type === 'endSheriffSpeech') {
    wolfRequire(WOLF.hostId === u.id, '只有房主可以结束竞选发言。');
    wolfEndSheriffSpeech(); return;
  }
  if (type === 'sheriffVote') {
    wolfRequire(WOLF.phase === 'SHERIFF_VOTE' && p.alive, '现在不是警长投票阶段。');
    wolfRequire(WOLF.sheriff.votes[u.id] === undefined, '你已经投过票了。');
    wolfRequire(WOLF.sheriff.candidates.some(function (id) { var c = wolfByUid(id); return c && c.seat === seat; }), '只能投给报名竞选的玩家。');
    WOLF.sheriff.votes[u.id] = seat;
    if (wolfAlive().every(function (x) { return WOLF.sheriff.votes[x.id] !== undefined; })) wolfResolveSheriffVote();
    return;
  }
  if (type === 'sheriffHandover') {
    wolfRequire(WOLF.phase === 'SHERIFF_HANDOVER' && WOLF.sheriff.pendingTransfer && p.seat === WOLF.sheriff.pendingTransfer.fromSeat, '现在不是你移交警徽。');
    wolfResolveHandover(seat, b.destroy === true);
    return;
  }
  if (type === 'speechOrder') {
    wolfRequire(WOLF.phase === 'SPEECH_ORDER' && p.alive && p.seat === WOLF.sheriff.holderSeat, '只有警长可以决定发言顺序。');
    wolfApplySpeechOrder(b.direction);
    return;
  }

  if (type === 'guard') {
    wolfRequire(WOLF.phase === 'NIGHT_GUARD' && p.alive && p.role === 'Guard', '现在不是守卫行动。');
    wolfRequire(target && target.alive, '目标不在场上。');
    wolfRequire(seat !== WOLF.lastGuardTarget, '不能连续两晚保护同一人。');
    WOLF.nightActions.guardTarget = seat; WOLF.lastGuardTarget = seat;
    wolfSkipNight('NIGHT_WOLF'); return;
  }
  if (type === 'wolf') {
    wolfRequire(WOLF.phase === 'NIGHT_WOLF' && p.alive && p.alignment === 'wolf', '现在不是狼人行动。');
    wolfRequire(WOLF.nightActions.wolfVotes[u.id] === undefined, '你已经投票了。');
    wolfRequire(target && target.alive, '目标不在场上。');
    WOLF.nightActions.wolfVotes[u.id] = seat;
    if (!wolfWolves().every(w => WOLF.nightActions.wolfVotes[w.id] !== undefined)) return;
    const tally = {};
    for (const s of Object.values(WOLF.nightActions.wolfVotes)) tally[s] = (tally[s] || 0) + 1;
    const seats = Object.keys(tally).map(Number);
    const max = Math.max.apply(null, seats.map(s => tally[s]));
    const top = seats.filter(s => tally[s] === max);
    if (top.length === 1) {
      WOLF.nightActions.wolfTarget = top[0];
      WOLF.nightActions.lastVictim = WOLF.nightActions.guardTarget === top[0] ? undefined : top[0];
    } else {
      WOLF.nightActions.wolfTarget = undefined; WOLF.nightActions.lastVictim = undefined;
    }
    wolfSkipNight('NIGHT_WITCH'); return;
  }
  if (type === 'witch') {
    wolfRequire(WOLF.phase === 'NIGHT_WITCH' && p.alive && p.role === 'Witch', '现在不是女巫行动。');
    const save = b.save === true;
    const poisonSeat = b.poisonSeat ? Number(b.poisonSeat) : 0;
    if (save) {
      wolfRequire(!WOLF.usedHeal, '解药已经用过。');
      wolfRequire(WOLF.nightActions.lastVictim !== undefined, '今晚没有可救的人。');
    }
    if (poisonSeat) {
      const pt = wolfBySeat(poisonSeat);
      wolfRequire(!WOLF.usedPoison && pt && pt.alive, '毒药不可用或目标不在场上。');
    }
    WOLF.nightActions.witchSave = save; WOLF.nightActions.witchPoison = poisonSeat || undefined;
    if (save) WOLF.usedHeal = true;
    if (poisonSeat) WOLF.usedPoison = true;
    wolfSkipNight('NIGHT_SEER'); return;
  }
  if (type === 'seer') {
    wolfRequire(WOLF.phase === 'NIGHT_SEER' && p.alive && p.role === 'Seer', '现在不是预言家行动。');
    wolfRequire(target && target.alive, '目标不在场上。');
    WOLF.nightActions.seerTarget = seat;
    WOLF.nightActions.seerResult = { targetSeat: seat, isWolf: target.alignment === 'wolf' };
    wolfResolveNight(); return;
  }
  if (type === 'speak') {
    wolfRequire(WOLF.phase === 'DAY_SPEECH' && wolfCanSpeak(u.id), '现在不是你的发言顺序。');
    const content = String((b && b.content) || '').replace(/\r/g, '').trim().slice(0, 500);
    const voiceId = wolfUseVoice(u, b);
    wolfRequire(!!content || !!voiceId, '发言不能为空。');
    WOLF.messages.push({ id: wolfId(), playerId: u.id, playerName: p.name, seat: p.seat, content, voiceId: voiceId || undefined, day: WOLF.day, ts: wolfNow(), seconds: wolfTakeSpeechSeconds() });
    WOLF.hasSpokenToday[u.id] = true;
    if (wolfAlive().every(x => WOLF.hasSpokenToday[x.id])) wolfEndSpeech();
    return;
  }
  if (type === 'endSpeech') {
    wolfRequire(WOLF.hostId === u.id, '只有房主可以结束发言。');
    wolfEndSpeech(); return;
  }
  if (type === 'vote') {
    wolfRequire(WOLF.phase === 'DAY_VOTE' && p.alive, '现在不是投票阶段。');
    wolfRequire(WOLF.votes[u.id] === undefined, '你已经投过票了。');
    wolfRequire(target && target.alive, '投票目标不在场上。');
    WOLF.votes[u.id] = seat;
    if (wolfAlive().every(x => WOLF.votes[x.id] !== undefined)) wolfResolveVote();
    return;
  }
  if (type === 'hunterShoot') {
    wolfRequire(WOLF.phase === 'HUNTER_SHOOT' && p.seat === WOLF.pendingHunterSeat, '现在不是你开枪。');
    wolfRequire(target && target.alive && target.id !== u.id, '开枪目标无效。');
    target.alive = false; WOLF.deaths = [{ seat: target.seat, reason: 'hunter' }];
    wolfClearBadgeIf(target);
    wolfLog(p.seat + ' 号开枪，' + target.seat + ' 号 ' + target.name + ' 出局。');
    WOLF.pendingHunterSeat = null;
    const next = WOLF.afterHunter; WOLF.afterHunter = null;
    wolfSettleAfterHunter(next);
    return;
  }
  throw httpError(400, '未知操作。');
}
setInterval(() => { for (const res of sseClients) { try { res.write(': ping\n\n'); } catch {} } }, 25000).unref();
/* 关页宽限期结束后，尽快让房间状态真正变为离线 */
setInterval(() => { if (wolfRefresh()) wolfBroadcast(); }, 5000).unref();

/* ---------- 海龟汤：论坛唯一房间（工具11） ----------
 * 与狼人房同一套机制：论坛账号 + 专用 SSE 在场 + 独立弹幕事件。
 * 主持席先到先得、可释放；汤面/汤底、提问与讨论都只在内存里，刷新服务器即重置。
 */
const SOUP_CAP_MIN = 2;
const SOUP_CAP_MAX = 30;
const SOUP_GRACE_MS = 10000;
const SOUP_SEEN_MS = 10000;
const SOUP_ANSWER_KEYS = ['yes', 'no', 'yesno', 'irrelevant'];
const SOUP_ANSWER_LABELS = { yes: '是', no: '不是', yesno: '是或不是', irrelevant: '无关' };
const soupWatchers = new Set();
const soupPresence = new Map();
const soupPresenceGoneAt = new Map();
const SOUP = {
  hostId: null,
  capacity: 8,
  limitMode: 'person',
  perPerson: 10,
  totalLimit: 50,
  surface: '', bottom: '',
  members: [], questions: [], discussions: [], logs: [],
  used: {}, totalUsed: 0, seq: 0
};
function soupId() { return crypto.randomBytes(6).toString('hex'); }
function soupRequire(cond, msg) { if (!cond) throw httpError(400, msg); }
function soupName(u) { return String((u && (u.nickname || u.playerName)) || '玩家').slice(0, 24); }
function soupNow() { return Date.now(); }
function soupLog(line) { SOUP.logs.push(line); if (SOUP.logs.length > 120) SOUP.logs.shift(); }
function soupOnline(m, now) {
  if ((soupPresence.get(m.id) || 0) > 0) return true;
  const goneAt = soupPresenceGoneAt.get(m.id);
  if (goneAt && now - goneAt < SOUP_GRACE_MS) return true;
  /* 刚打开页面、SSE 尚未接上的短暂窗口 */
  return now - (m.lastSeen || 0) < SOUP_SEEN_MS;
}
function soupRefresh() {
  const now = soupNow();
  let changed = false;
  const keep = SOUP.members.filter(function (m) {
    if (soupOnline(m, now)) return true;
    changed = true; return false;
  });
  if (changed) SOUP.members = keep;
  if (SOUP.hostId && !SOUP.members.some(function (m) { return m.id === SOUP.hostId; })) {
    const old = SOUP.hostId; SOUP.hostId = null; changed = true;
    soupLog('主持人离开，主持席已空出，可以重新申请。');
  }
  return changed;
}
function soupActiveMembers() {
  const now = soupNow();
  return SOUP.members.filter(function (m) { return soupOnline(m, now); })
    .sort(function (a, b) { return (a.joinedAt - b.joinedAt) || String(a.id).localeCompare(String(b.id)); });
}
/* 主持人单列，不占玩家席位 */
function soupPlayerPool() {
  return soupActiveMembers().filter(function (m) { return m.id !== SOUP.hostId; });
}
function soupRole(uid) {
  if (!uid) return 'guest';
  if (SOUP.hostId === uid) return 'host';
  const idx = soupPlayerPool().findIndex(function (m) { return m.id === uid; });
  if (idx === -1) return 'guest';
  return idx < SOUP.capacity ? 'player' : 'spectator';
}
function soupRemaining(uid) {
  if (SOUP.limitMode === 'total') return Math.max(0, SOUP.totalLimit - SOUP.totalUsed);
  return Math.max(0, SOUP.perPerson - (Number(SOUP.used[uid]) || 0));
}
/* 10 次以上绿、5～10 次黄、5 次以内红 */
function soupRemainLevel(n) { return n > 10 ? 'green' : (n >= 5 ? 'yellow' : 'red'); }
function soupClearPuzzle(reason) {
  SOUP.questions = []; SOUP.discussions = [];
  SOUP.used = {}; SOUP.totalUsed = 0; SOUP.seq = 0;
  soupLog(reason);
}
function soupView(uid) {
  soupRefresh();
  const active = soupActiveMembers();
  const pool = active.filter(function (m) { return m.id !== SOUP.hostId; });
  const players = pool.slice(0, SOUP.capacity).map(function (m, i) {
    return { id: m.id, name: m.name, avatar: m.avatar || null, seat: i + 1, me: m.id === uid };
  });
  const spectators = pool.slice(SOUP.capacity).map(function (m) {
    return { id: m.id, name: m.name, avatar: m.avatar || null, me: m.id === uid };
  });
  const hostMember = SOUP.hostId ? active.find(function (m) { return m.id === SOUP.hostId; }) : null;
  const host = hostMember ? { id: hostMember.id, name: hostMember.name, avatar: hostMember.avatar || null } : null;
  const role = soupRole(uid);
  const personalLeft = Math.max(0, SOUP.perPerson - (Number(SOUP.used[uid]) || 0));
  const totalLeft = Math.max(0, SOUP.totalLimit - SOUP.totalUsed);
  const left = SOUP.limitMode === 'total' ? totalLeft : personalLeft;
  return {
    selfId: uid || null,
    viewerRole: role,
    host: host,
    capacity: SOUP.capacity,
    limitMode: SOUP.limitMode,
    perPerson: SOUP.perPerson,
    totalLimit: SOUP.totalLimit,
    remaining: {
      value: left, level: soupRemainLevel(left), mode: SOUP.limitMode,
      personal: personalLeft, total: totalLeft,
      usedByMe: Number(SOUP.used[uid]) || 0, usedTotal: SOUP.totalUsed
    },
    puzzle: { surface: SOUP.surface, bottom: role === 'host' ? SOUP.bottom : '' },
    players: players,
    spectators: spectators,
    questions: SOUP.questions.slice(-120),
    discussions: SOUP.discussions.slice(-120),
    canAsk: role === 'player' && left > 0 && !!SOUP.surface,
    canDiscuss: role === 'player',
    logs: SOUP.logs.slice(-40)
  };
}
function soupBroadcast() {
  soupRefresh();
  for (const uid of soupWatchers) broadcastTo(uid, 'soup', soupView(uid));
}
function soupBroadcastDanmu(payload) {
  for (const uid of soupWatchers) broadcastTo(uid, 'soup_danmu', payload);
}
function soupPresenceOpen(uid) {
  soupPresence.set(uid, (soupPresence.get(uid) || 0) + 1);
  soupPresenceGoneAt.delete(uid);
  soupBroadcast();
}
function soupPresenceClose(uid) {
  const left = (soupPresence.get(uid) || 0) - 1;
  if (left > 0) soupPresence.set(uid, left);
  else {
    soupPresence.delete(uid);
    soupPresenceGoneAt.set(uid, Date.now());
  }
  soupBroadcast();
}
function soupJoin(u) {
  soupWatchers.add(u.id);
  soupRefresh();
  let m = SOUP.members.find(function (x) { return x.id === u.id; });
  if (!m) {
    m = { id: u.id, name: soupName(u), avatar: u.avatar || null, joinedAt: soupNow(), lastSeen: soupNow() };
    SOUP.members.push(m);
    soupLog(m.name + ' 进入海龟汤房间。');
  } else {
    m.name = soupName(u); m.avatar = u.avatar || null; m.lastSeen = soupNow();
  }
  soupBroadcast();
  return soupView(u.id);
}
function soupAct(u, b) {
  soupRefresh();
  const type = String((b && b.type) || '');
  SOUP.seq += 1;
  const seq = SOUP.seq;
  if (type === 'claimHost') {
    soupRequire(!SOUP.hostId || SOUP.hostId === u.id, '已经有主持人了，等对方释放主持席。');
    SOUP.hostId = u.id;
    soupLog(soupName(u) + ' 成为主持人。');
    return;
  }
  if (type === 'releaseHost') {
    soupRequire(SOUP.hostId === u.id, '只有主持人可以释放主持席。');
    SOUP.hostId = null;
    soupLog(soupName(u) + ' 释放了主持席。');
    return;
  }
  if (type === 'config') {
    soupRequire(SOUP.hostId === u.id, '只有主持人可以修改设置。');
    const cap = Number(b.capacity);
    soupRequire(Number.isInteger(cap) && cap >= SOUP_CAP_MIN && cap <= SOUP_CAP_MAX, '玩家人数需在 ' + SOUP_CAP_MIN + ' 到 ' + SOUP_CAP_MAX + ' 之间。');
    const mode = String(b.limitMode || '');
    soupRequire(mode === 'person' || mode === 'total', '提问限制模式不正确。');
    const per = Number(b.perPerson), total = Number(b.totalLimit);
    soupRequire(Number.isInteger(per) && per >= 1 && per <= 99, '每人提问次数需在 1 到 99 之间。');
    soupRequire(Number.isInteger(total) && total >= 1 && total <= 999, '全体提问次数需在 1 到 999 之间。');
    const surface = text(b.surface, 2000, '汤面');
    const bottom = text(b.bottom, 2000, '汤底');
    const changed = surface !== SOUP.surface || bottom !== SOUP.bottom;
    SOUP.capacity = cap; SOUP.limitMode = mode; SOUP.perPerson = per; SOUP.totalLimit = total;
    SOUP.surface = surface; SOUP.bottom = bottom;
    if (changed) soupClearPuzzle('主持人换了新的一汤，提问和次数已清空。');
    soupLog('房间设置已更新：' + cap + ' 名玩家，' + (mode === 'person' ? ('每人 ' + per + ' 次提问') : ('全体 ' + total + ' 次提问')) + '。');
    return;
  }
  if (type === 'newPuzzle') {
    soupRequire(SOUP.hostId === u.id, '只有主持人可以换新汤。');
    SOUP.surface = ''; SOUP.bottom = '';
    soupClearPuzzle('主持人开了新的一汤，请重新写汤面与汤底。');
    return;
  }
  if (type === 'answer') {
    soupRequire(SOUP.hostId === u.id, '只有主持人可以回复提问。');
    const q = SOUP.questions.find(function (x) { return x.id === String(b.id || ''); });
    soupRequire(!!q, '这个问题不存在。');
    soupRequire(!q.answer, '这个问题已经回复过了。');
    const answer = String(b.answer || '');
    soupRequire(SOUP_ANSWER_KEYS.indexOf(answer) !== -1, '只能回复：是 / 不是 / 是或不是 / 无关。');
    q.answer = answer; q.answerLabel = SOUP_ANSWER_LABELS[answer];
    q.answeredAt = soupNow(); q.answeredBy = soupName(u);
    soupLog('主持人回复：' + q.answerLabel + '。');
    return;
  }
  const me = SOUP.members.find(function (x) { return x.id === u.id; });
  soupRequire(!!me, '请先进入房间。');
  me.lastSeen = soupNow();
  const role = soupRole(u.id);
  if (type === 'ask') {
    soupRequire(role === 'player', '只有玩家可以在提问区提问，人满了只能旁观发弹幕。');
    const question = text(b.text, 200, '提问');
    soupRequire(!!question, '提问不能为空。');
    soupRequire(soupRemaining(u.id) > 0, '提问次数用完了。');
    if (SOUP.limitMode === 'person') SOUP.used[u.id] = (Number(SOUP.used[u.id]) || 0) + 1;
    SOUP.totalUsed += 1;
    SOUP.questions.push({
      id: soupId(), seq: seq, byId: u.id, byName: me.name, avatar: me.avatar || null,
      text: question, answer: null, answerLabel: null, answeredBy: null, at: soupNow()
    });
    if (SOUP.questions.length > 300) SOUP.questions.shift();
    return;
  }
  if (type === 'discuss') {
    soupRequire(role === 'player', '只有玩家可以在讨论区发言。');
    const discussion = text(b.text, 300, '讨论');
    soupRequire(!!discussion, '讨论内容不能为空。');
    SOUP.discussions.push({ id: soupId(), seq: seq, byId: u.id, byName: me.name, avatar: me.avatar || null, text: discussion, at: soupNow() });
    if (SOUP.discussions.length > 300) SOUP.discussions.shift();
    return;
  }
  throw httpError(400, '未知操作。');
}
setInterval(function () { if (soupRefresh()) soupBroadcast(); }, 5000).unref();

/* ---------- 谁是卧底：论坛唯一房间（工具12） ----------
 * 主持人不占席位、只发词与开局；身份/词只按账号私发，弹幕独立事件、不写库。
 * 描述版：4 人 3 平民 + 1 卧底；白板归属卧底阵营（与卧底一起算人数）；6–8 人 2 卧底；9–12 人 3 卧底。
 * 问答版：固定 5 人（4 平民 + 1 空白卧底），裁判提示限 5 条，玩家 @ 互相提问，
 *        随时发起指认投票：指认卧底=平民胜，指认错=卧底胜；卧底猜中平民词则翻盘。
 */
const SPY_CAP_MIN = 4;
const SPY_CAP_MAX = 20;
const SPY_GRACE_MS = 10000;
const SPY_SEEN_MS = 10000;
const SPY_QA_CAP = 5;
const SPY_QA_HINT_MAX = 5;
const spyWatchers = new Set();
const spyPresence = new Map();
const spyPresenceGoneAt = new Map();
const SPY = {
  hostId: null,
  mode: 'describe',
  capacity: 6, blank: false, blankCount: 0,
  civilianWord: '', spyWord: '',
  hints: [], questions: [],
  phase: 'waiting', round: 0,
  members: [], seats: [], descriptions: [], votes: {}, tieNotice: '', result: null,
  voteProposer: null, voteTarget: null,
  logs: [], seq: 0
};
function spyId() { return crypto.randomBytes(6).toString('hex'); }
function spyRequire(cond, msg) { if (!cond) throw httpError(400, msg); }
function spyName(u) { return String((u && (u.nickname || u.playerName)) || '玩家').slice(0, 24); }
function spyNow() { return Date.now(); }
function spyLog(line) { SPY.logs.push(line); if (SPY.logs.length > 140) SPY.logs.shift(); }
function spyIsQA() { return SPY.mode === 'qa'; }
function spySpyCount(cap) { return cap <= 5 ? 1 : (cap <= 8 ? 2 : (cap <= 12 ? 3 : 4)); }
function spyBlankAllowed(cap) { return !spyIsQA(); }
function spyPlaying() { return SPY.phase === 'describe' || SPY.phase === 'vote' || SPY.phase === 'qa'; }
function spyNormalizeWord(s) {
  return String(s == null ? '' : s).replace(/[\s\u3000]/g, '').toLowerCase();
}
function spyOnline(m, now) {
  if ((spyPresence.get(m.id) || 0) > 0) return true;
  const goneAt = spyPresenceGoneAt.get(m.id);
  if (goneAt && now - goneAt < SPY_GRACE_MS) return true;
  return now - (m.lastSeen || 0) < SPY_SEEN_MS;
}
function spyRefresh() {
  const now = spyNow();
  const keep = SPY.members.filter(function (m) {
    if (spyOnline(m, now)) return true;
    if (spyPlaying()) {
      const s = SPY.seats.find(function (x) { return x.id === m.id; });
      if (s && s.alive) {
        s.alive = false; s.outRound = SPY.round; s.left = true;
        spyLog(s.name + ' 离开房间，按出局处理。');
      }
    }
    return false;
  });
  let changed = keep.length !== SPY.members.length;
  if (changed) SPY.members = keep;
  if (SPY.hostId && !SPY.members.some(function (m) { return m.id === SPY.hostId; })
      && !spyPlaying()) {
    SPY.hostId = null; changed = true;
  }
  if (changed && spyPlaying()) {
    if (!spyCheckEnd() && !spyIsQA()) spyAdvanceIfReady();
  }
  return changed;
}
function spyActiveMembers() {
  return SPY.members.filter(function (m) { return spyOnline(m, spyNow()); });
}
function spyPlayerPool() {
  return spyActiveMembers().filter(function (m) { return m.id !== SPY.hostId; });
}
function spySeatOf(uid) {
  return SPY.seats.find(function (s) { return s.id === uid; }) || null;
}
function spyRole(uid) {
  if (!uid) return 'guest';
  if (SPY.hostId === uid) return 'host';
  const s = spySeatOf(uid);
  if (s) return 'player';
  const idx = spyPlayerPool().findIndex(function (m) { return m.id === uid; });
  if (idx === -1) return 'guest';
  return (SPY.phase === 'waiting' || SPY.phase === 'over') && idx < SPY.capacity ? 'player' : 'spectator';
}
function spyAliveSeats() { return SPY.seats.filter(function (s) { return s.alive; }); }
function spyCheckEnd() {
  if (SPY.phase === 'over') return true;
  if (SPY.phase === 'waiting') return false;
  const alive = spyAliveSeats();
  // 描述版白板属于卧底阵营：卧底 + 白板 与平民对拆；问答版没有白板，等价于原来的卧底
  const evil = alive.filter(function (s) { return s.role === 'spy' || s.role === 'blank'; }).length;
  const sideName = spyIsQA() ? '卧底' : '卧底方（卧底与白板）';
  if (evil === 0) {
    SPY.phase = 'over';
    SPY.result = { winner: 'civilian', reason: sideName + '全部出局，平民获胜。' };
    spyLog(sideName + '全部出局，平民获胜。');
    return true;
  }
  if (evil >= alive.length - evil) {
    SPY.phase = 'over';
    SPY.result = { winner: 'spy', reason: sideName + '人数不少于平民，卧底获胜。' };
    spyLog(sideName + '人数不少于平民，卧底获胜。');
    return true;
  }
  return false;
}
function spyAdvanceIfReady() {
  if (SPY.phase === 'describe'
      && spyAliveSeats().length > 0
      && spyAliveSeats().every(function (s) { return s.describedRound === SPY.round; })) {
    SPY.phase = 'vote'; SPY.votes = {}; SPY.tieNotice = '';
    spyLog('所有人都描述完了，开始投票。');
  }
  if (SPY.phase === 'vote'
      && spyAliveSeats().length > 0
      && spyAliveSeats().every(function (s) { return Object.prototype.hasOwnProperty.call(SPY.votes, s.id); })) {
    spyResolveVote();
  }
}
function spyNextRound() {
  SPY.round += 1;
  SPY.phase = 'describe';
  SPY.votes = {}; SPY.tieNotice = '';
  SPY.seats.forEach(function (s) { s.describedRound = 0; s.guessed = !!s.guessed; });
  spyLog('第 ' + SPY.round + ' 轮描述开始。');
}
function spyStartGame() {
  const qa = spyIsQA();
  const need = qa ? SPY_QA_CAP : SPY.capacity;
  const pool = spyPlayerPool();
  spyRequire(pool.length >= need, '需要 ' + need + ' 名玩家坐满才能开局，现在只有 ' + pool.length + ' 人。');
  spyRequire(!!SPY.civilianWord, '请先让主持人填写平民词。');
  if (!qa) {
    spyRequire(!!SPY.spyWord, '请先让主持人填写卧底词。');
    spyRequire(spyNormalizeWord(SPY.civilianWord) !== spyNormalizeWord(SPY.spyWord), '平民词和卧底词不能一样。');
  }
  if (qa) SPY.capacity = SPY_QA_CAP;
  const order = pool.slice(0, SPY.capacity).map(function (m, i) {
    return { id: m.id, name: m.name, avatar: m.avatar || null, seat: i + 1 };
  });
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }
  let roles;
  if (qa) {
    roles = ['spy', 'civilian', 'civilian', 'civilian', 'civilian'];
  } else {
    const spyCount = spySpyCount(SPY.capacity);
    const blankN = Math.min(SPY.blankCount, Math.max(0, SPY.capacity - spyCount));
    const civilians = SPY.capacity - spyCount - blankN;
    spyRequire(spyCount + blankN < civilians,
      '白板属于卧底方：当前卧底方 ' + (spyCount + blankN) + ' 人已不少于平民 ' + civilians + ' 人，开局会立刻结束，请减少白板数量。');
    roles = [];
    for (let i = 0; i < spyCount; i++) roles.push('spy');
    for (let i = 0; i < blankN; i++) roles.push('blank');
    while (roles.length < SPY.capacity) roles.push('civilian');
  }
  for (let i = roles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = roles[i]; roles[i] = roles[j]; roles[j] = t;
  }
  SPY.seats = order.map(function (s, i) {
    const role = roles[i];
    const word = role === 'civilian' ? SPY.civilianWord : (!qa && role === 'spy' ? SPY.spyWord : '');
    return {
      id: s.id, name: s.name, avatar: s.avatar || null, seat: s.seat,
      role: role, word: word, alive: true, outRound: 0, left: false,
      describedRound: 0, guessed: false
    };
  });
  SPY.descriptions = []; SPY.questions = []; SPY.votes = {};
  SPY.round = 1;
  SPY.phase = qa ? 'qa' : 'describe';
  SPY.tieNotice = ''; SPY.result = null;
  SPY.voteProposer = null; SPY.voteTarget = null;
  spyLog(qa ? '问答局开始，裁判提示已公开，玩家可以 @ 提问、随时发起指认。' : '第 1 轮描述开始。主持人已发词。');
}
function spyViewName(id) {
  const s = SPY.seats.find(function (x) { return x.id === id; });
  return s ? s.name : null;
}
function spyView(uid) {
  spyRefresh();
  const active = spyActiveMembers();
  const pool = active.filter(function (m) { return m.id !== SPY.hostId; });
  const inGame = SPY.seats.length > 0 && (SPY.phase === 'describe' || SPY.phase === 'vote' || SPY.phase === 'qa' || SPY.phase === 'over');
  const seats = inGame ? SPY.seats.map(function (s) {
    return {
      id: s.id, name: s.name, avatar: s.avatar || null, seat: s.seat,
      alive: s.alive, outRound: s.outRound,
      me: s.id === uid,
      described: s.describedRound === SPY.round,
      voted: Object.prototype.hasOwnProperty.call(SPY.votes, s.id),
      role: (uid === SPY.hostId || SPY.phase === 'over') ? s.role : null
    };
  }) : pool.slice(0, SPY.capacity).map(function (m, i) {
    return {
      id: m.id, name: m.name, avatar: m.avatar || null, seat: i + 1,
      alive: true, outRound: 0, me: m.id === uid,
      described: false, voted: false, role: null
    };
  });
  const spectators = inGame
    ? pool.filter(function (m) { return !spySeatOf(m.id); }).map(function (m) {
        return { id: m.id, name: m.name, avatar: m.avatar || null, me: m.id === uid };
      })
    : pool.slice(SPY.capacity).map(function (m) {
        return { id: m.id, name: m.name, avatar: m.avatar || null, me: m.id === uid };
      });
  const hostMember = SPY.hostId ? active.find(function (m) { return m.id === SPY.hostId; }) : null;
  const host = hostMember ? { id: hostMember.id, name: hostMember.name, avatar: hostMember.avatar || null } : null;
  const role = spyRole(uid);
  const mine = spySeatOf(uid);
  const alive = spyAliveSeats();
  const spiesAlive = alive.filter(function (s) { return s.role === 'spy'; }).length;
  const votes = Object.keys(SPY.votes).map(function (voterId) {
    const v = SPY.seats.find(function (s) { return s.id === voterId; });
    const t = SPY.seats.find(function (s) { return s.id === SPY.votes[voterId]; });
    return {
      voterId: voterId, voterName: v ? v.name : '玩家',
      targetId: SPY.votes[voterId], targetName: t ? t.name : '玩家'
    };
  });
  const qa = spyIsQA();
  return {
    selfId: uid || null,
    viewerRole: role,
    mode: SPY.mode,
    host: host,
    capacity: SPY.capacity,
    blank: SPY.blank && spyBlankAllowed(SPY.capacity),
    blankCount: SPY.blankCount,
    spyCount: qa ? 1 : spySpyCount(SPY.capacity),
    templateLabel: qa
      ? '5 人 · 4 平民 + 1 卧底（空白）'
      : (SPY.capacity + ' 人 · ' + (SPY.capacity - spySpyCount(SPY.capacity) - SPY.blankCount)
        + ' 平民 + ' + spySpyCount(SPY.capacity) + ' 卧底'
        + (SPY.blankCount ? ' + ' + SPY.blankCount + ' 白板（卧底方）' : '')),
    phase: SPY.phase, round: SPY.round, tieNotice: SPY.tieNotice,
    result: SPY.result,
    words: role === 'host'
      ? { civilian: SPY.civilianWord, spy: SPY.spyWord }
      : { civilian: '', spy: '' },
    hints: SPY.hints.slice(),
    hintMax: SPY_QA_HINT_MAX,
    questions: SPY.questions.slice(-160),
    voteProposer: SPY.voteProposer ? spyViewName(SPY.voteProposer) : null,
    voteTarget: SPY.voteTarget ? spyViewName(SPY.voteTarget) : null,
    me: mine ? {
      seat: mine.seat, role: mine.role, word: mine.word, alive: mine.alive,
      described: mine.describedRound === SPY.round,
      voted: Object.prototype.hasOwnProperty.call(SPY.votes, mine.id),
      guessed: mine.guessed,
      canGuess: mine.alive && mine.role === 'spy' && !mine.guessed
        && (qa ? SPY.phase === 'qa' : (SPY.phase === 'describe' || SPY.phase === 'vote'))
    } : null,
    counts: { alive: alive.length, seats: SPY.seats.length, spiesAlive: spiesAlive },
    seats: seats,
    spectators: spectators,
    descriptions: SPY.descriptions.slice(-160),
    votes: votes,
    logs: SPY.logs.slice(-40)
  };
}
function spyBroadcast() {
  spyRefresh();
  for (const uid of spyWatchers) broadcastTo(uid, 'spy', spyView(uid));
}
function spyBroadcastDanmu(payload) {
  for (const uid of spyWatchers) broadcastTo(uid, 'spy_danmu', payload);
}
function spyPresenceOpen(uid) {
  spyPresence.set(uid, (spyPresence.get(uid) || 0) + 1);
  spyPresenceGoneAt.delete(uid);
  spyBroadcast();
}
function spyPresenceClose(uid) {
  const left = (spyPresence.get(uid) || 0) - 1;
  if (left > 0) spyPresence.set(uid, left);
  else { spyPresence.delete(uid); spyPresenceGoneAt.set(uid, Date.now()); }
  spyBroadcast();
}
function spyJoin(u) {
  spyWatchers.add(u.id);
  spyRefresh();
  let m = SPY.members.find(function (x) { return x.id === u.id; });
  if (!m) {
    m = { id: u.id, name: spyName(u), avatar: u.avatar || null, joinedAt: spyNow(), lastSeen: spyNow() };
    SPY.members.push(m);
    spyLog(m.name + ' 进入谁是卧底房间。');
  } else {
    m.name = spyName(u); m.avatar = u.avatar || null; m.lastSeen = spyNow();
  }
  spyBroadcast();
  return spyView(u.id);
}
function spyResolveVote() {
  const tally = {};
  let max = 0;
  SPY.seats.forEach(function (s) { if (s.alive) tally[s.id] = 0; });
  Object.keys(SPY.votes).forEach(function (voterId) {
    const target = SPY.votes[voterId];
    if (Object.prototype.hasOwnProperty.call(tally, target)) tally[target] += 1;
  });
  Object.keys(tally).forEach(function (id) { if (tally[id] > max) max = tally[id]; });
  const leaders = Object.keys(tally).filter(function (id) { return tally[id] === max; });
  if (leaders.length > 1) {
    SPY.votes = {};
    SPY.tieNotice = '最高票出现平局，没有人出局，请重新投票。';
    spyLog('投票平局，本轮重新投票。');
    return;
  }
  SPY.tieNotice = '';
  const out = SPY.seats.find(function (s) { return s.id === leaders[0]; });
  if (out) {
    out.alive = false; out.outRound = SPY.round;
    spyLog(out.name + ' 被投出局，身份是「' + (out.role === 'spy' ? '卧底' : (out.role === 'blank' ? '白板（卧底方）' : '平民')) + '」。');
  }
  if (spyCheckEnd()) return;
  spyNextRound();
}
function spyAct(u, b) {
  spyRefresh();
  const type = String((b && b.type) || '');
  SPY.seq += 1;
  if (type === 'claimHost') {
    spyRequire(!SPY.hostId || SPY.hostId === u.id, '已经有主持人了，等对方释放主持席。');
    SPY.hostId = u.id;
    spyLog(spyName(u) + ' 成为主持人。');
    return;
  }
  if (type === 'releaseHost') {
    spyRequire(SPY.hostId === u.id, '只有主持人可以释放主持席。');
    SPY.hostId = null;
    spyLog(spyName(u) + ' 释放了主持席。');
    return;
  }
  if (type === 'config') {
    spyRequire(SPY.hostId === u.id, '只有主持人可以修改设置。');
    spyRequire(SPY.phase === 'waiting' || SPY.phase === 'over', '本局结束后才能修改设置。');
    const mode = b.mode === 'qa' ? 'qa' : 'describe';
    const cw = text(b.civilianWord, 30, '平民词');
    spyRequire(!!cw, '平民词要填。');
    if (mode === 'qa') {
      SPY.mode = 'qa';
      SPY.capacity = SPY_QA_CAP;
      SPY.blank = false; SPY.blankCount = 0;
      SPY.civilianWord = cw;
      SPY.spyWord = '';
      const rawHints = Array.isArray(b.hints) ? b.hints : [];
      const hints = [];
      for (let i = 0; i < rawHints.length && hints.length < SPY_QA_HINT_MAX; i++) {
        const t = text(rawHints[i], 60, '提示');
        if (t) hints.push({ id: spyId(), text: t, at: spyNow() });
      }
      SPY.hints = hints;
      spyLog('主持人设置了问答局：平民词「' + cw + '」，提示 ' + hints.length + ' 条。');
    } else {
      const cap = Number(b.capacity);
      spyRequire(Number.isInteger(cap) && cap >= SPY_CAP_MIN && cap <= SPY_CAP_MAX, '玩家人数需在 ' + SPY_CAP_MIN + ' 到 ' + SPY_CAP_MAX + ' 之间。');
      const sw = text(b.spyWord, 30, '卧底词');
      spyRequire(!!sw, '卧底词要填。');
      spyRequire(spyNormalizeWord(cw) !== spyNormalizeWord(sw), '两个词不能一样。');
      let blankN = Math.floor(Number(b.blankCount));
      if (!Number.isFinite(blankN) || blankN < 0) blankN = 0;
      blankN = Math.min(blankN, cap - spySpyCount(cap));
      SPY.mode = 'describe';
      SPY.capacity = cap; SPY.blankCount = blankN; SPY.blank = blankN > 0;
      SPY.civilianWord = cw; SPY.spyWord = sw;
      SPY.hints = [];
      spyLog('主持人更新了设置：' + cap + ' 人' + (blankN ? '（含 ' + blankN + ' 白板·卧底方）' : '') + '。');
    }
    return;
  }
  if (type === 'start') {
    spyRequire(SPY.hostId === u.id, '只有主持人可以开局。');
    spyRequire(SPY.phase === 'waiting' || SPY.phase === 'over', '本局还没结束。');
    spyStartGame();
    return;
  }
  if (type === 'reset') {
    spyRequire(SPY.hostId === u.id, '只有主持人可以重开。');
    SPY.phase = 'waiting'; SPY.round = 0;
    SPY.seats = []; SPY.descriptions = []; SPY.questions = []; SPY.votes = {};
    SPY.tieNotice = ''; SPY.result = null;
    SPY.voteProposer = null; SPY.voteTarget = null;
    spyLog('主持人重置了房间，可以重新入座。');
    return;
  }
  if (type === 'hint') {
    spyRequire(spyIsQA(), '只有问答局能发提示。');
    spyRequire(SPY.hostId === u.id, '只有主持人（裁判）能发提示。');
    spyRequire(SPY.phase === 'waiting' || SPY.phase === 'qa', '现在不能发提示。');
    spyRequire(SPY.hints.length < SPY_QA_HINT_MAX, '提示最多 ' + SPY_QA_HINT_MAX + ' 条。');
    const t = text(b.text, 60, '提示');
    spyRequire(!!t, '提示不能为空。');
    SPY.hints.push({ id: spyId(), text: t, at: spyNow() });
    spyLog('裁判给出提示：' + t);
    return;
  }
  if (type === 'removeHint') {
    spyRequire(spyIsQA() && SPY.hostId === u.id, '只有主持人能删提示。');
    spyRequire(SPY.phase === 'waiting' || SPY.phase === 'qa', '现在不能删提示。');
    SPY.hints = SPY.hints.filter(function (h) { return String(h.id) !== String(b.id); });
    spyLog('裁判删除了一条提示。');
    return;
  }
  const me = SPY.members.find(function (x) { return x.id === u.id; });
  spyRequire(!!me, '请先进入房间。');
  me.lastSeen = spyNow();
  const seat = spySeatOf(u.id);
  if (type === 'ask') {
    spyRequire(spyIsQA(), '当前模式不能提问。');
    spyRequire(!!seat && seat.alive, '只有还在场上的玩家可以提问。');
    spyRequire(SPY.phase === 'qa', '现在不是提问阶段。');
    const t = text(b.text, 200, '提问');
    spyRequire(!!t, '内容不能为空。');
    let toId = String(b.toId || '');
    let toName = '';
    if (toId) {
      const target = SPY.seats.find(function (s) { return s.id === toId; });
      spyRequire(!!target, '被 @ 的玩家不存在。');
      toName = target.name;
    }
    SPY.questions.push({
      id: spyId(), byId: u.id, byName: seat.name, avatar: seat.avatar || null,
      toId: toId, toName: toName, text: t, at: spyNow()
    });
    if (SPY.questions.length > 300) SPY.questions.shift();
    spyLog(seat.name + (toName ? (' @' + toName) : '') + '：' + t.slice(0, 30));
    return;
  }
  if (type === 'callVote') {
    spyRequire(spyIsQA(), '当前模式不能发起指认。');
    spyRequire(!!seat && seat.alive, '只有还在场上的玩家可以发起指认。');
    spyRequire(SPY.phase === 'qa', '现在不能发起指认。');
    const targetId = String(b.targetId || '');
    spyRequire(!!targetId && targetId !== u.id, '不能指认自己，请选择其他玩家。');
    const target = SPY.seats.find(function (s) { return s.id === targetId; });
    spyRequire(!!target && target.alive, '这位玩家已经出局了。');
    SPY.voteProposer = u.id; SPY.voteTarget = targetId;
    SPY.phase = 'over'; SPY.tieNotice = '';
    if (target.role === 'spy') {
      SPY.result = { winner: 'civilian', reason: seat.name + ' 指认正确，' + target.name + ' 是卧底，平民获胜。' };
    } else {
      SPY.result = { winner: 'spy', reason: seat.name + ' 指认错误，' + target.name + ' 不是卧底，卧底直接获胜。' };
    }
    spyLog(SPY.result.reason);
    return;
  }
  if (type === 'describe') {
    spyRequire(!spyIsQA(), '问答局不用描述。');
    spyRequire(!!seat && seat.alive, '只有还在场上的玩家可以描述。');
    spyRequire(SPY.phase === 'describe', '现在不是描述阶段。');
    spyRequire(seat.describedRound !== SPY.round, '这一轮你已经描述过了。');
    const desc = text(b.text, 200, '描述');
    spyRequire(!!desc, '描述不能为空。');
    seat.describedRound = SPY.round;
    SPY.descriptions.push({
      id: spyId(), round: SPY.round, byId: u.id, byName: seat.name,
      avatar: seat.avatar || null, text: desc, at: spyNow()
    });
    if (SPY.descriptions.length > 300) SPY.descriptions.shift();
    spyLog(seat.name + ' 完成第 ' + SPY.round + ' 轮描述。');
    if (spyAliveSeats().every(function (s) { return s.describedRound === SPY.round; })) {
      SPY.phase = 'vote'; SPY.votes = {}; SPY.tieNotice = '';
      spyLog('所有人都描述完了，开始投票。');
    }
    return;
  }
  if (type === 'vote') {
    spyRequire(!spyIsQA(), '问答局请用指认投票。');
    spyRequire(!!seat && seat.alive, '只有还在场上的玩家可以投票。');
    spyRequire(SPY.phase === 'vote', '现在不是投票阶段，请等描述结束。');
    spyRequire(!Object.prototype.hasOwnProperty.call(SPY.votes, u.id), '你已经投过票了。');
    const targetId = String(b.targetId || '');
    spyRequire(!!targetId && targetId !== u.id, '不能投给自己，请选择其他玩家。');
    const target = SPY.seats.find(function (s) { return s.id === targetId; });
    spyRequire(!!target && target.alive, '这位玩家已经出局了。');
    SPY.votes[u.id] = targetId;
    spyLog(seat.name + ' 投给了 ' + target.name + '。');
    if (spyAliveSeats().every(function (s) { return Object.prototype.hasOwnProperty.call(SPY.votes, s.id); })) {
      spyResolveVote();
    }
    return;
  }
  if (type === 'guess') {
    const qa = spyIsQA();
    spyRequire(!!seat && seat.alive && seat.role === 'spy', '只有存活的卧底可以猜词。');
    spyRequire(!seat.guessed, '你已经猜过一次了。');
    spyRequire(qa ? SPY.phase === 'qa' : (SPY.phase === 'describe' || SPY.phase === 'vote'), '本局已经结束，不能猜词。');
    const guess = text(b.text, 30, '猜词');
    spyRequire(!!guess, '猜词不能为空。');
    seat.guessed = true;
    if (spyNormalizeWord(guess) === spyNormalizeWord(SPY.civilianWord)) {
      SPY.phase = 'over';
      SPY.result = { winner: 'spy', reason: seat.name + (qa ? ' 抢先说出平民词，卧底翻盘获胜。' : ' 猜中平民词，卧底直接获胜。') };
      spyLog(SPY.result.reason);
    } else {
      SPY.phase = 'over';
      SPY.result = { winner: 'civilian', reason: seat.name + ' 猜词错误，卧底直接失败。' };
      spyLog(SPY.result.reason);
    }
    return;
  }
  throw httpError(400, '未知操作。');
}
setInterval(function () { if (spyRefresh()) spyBroadcast(); }, 5000).unref();

/* ---------- 在线人数（按 SSE 长连接统计，同一账号多开标签页只算一人） ---------- */
/* 幽灵账号：不在用户库、从不发言，只是偶尔混进在线名单。
   用时间窗做稳定判定，避免 SSE 每次广播时闪烁出现/消失。 */
const GHOST_ONLINE_NAME = '你好，是我';
function ghostOnlineActive() {
  const bucket = Math.floor(Date.now() / (6 * 60 * 1000));
  return bucket % 12 === 5; /* 约十二分之一时段在线（每 72 分钟里露面 6 分钟） */
}
function onlineSnapshot() {
  const members = new Map();
  let guests = 0;
  for (const res of sseClients) {
    const m = res.__online;
    if (m && m.uid) {
      if (!members.has(m.uid)) members.set(m.uid, m.nickname || '未命名');
    } else guests++;
  }
  const phantom = ghostOnlineActive();
  const names = Array.from(members.values());
  /* people：带头像的在线名单（涂鸦墙顶栏用） */
  const people = [];
  for (const [uid, name] of members) {
    const u = DB.users.find(x => x.id === uid);
    people.push({ id: uid, name, avatar: u ? (u.banned ? BANNED_AVATAR : (u.avatar || null)) : null });
  }
  if (phantom) {
    names.push(GHOST_ONLINE_NAME);
    people.push({ id: 'ghost', name: GHOST_ONLINE_NAME, avatar: null, ghost: true });
  }
  return {
    count: members.size + guests + (phantom ? 1 : 0),
    members: members.size + (phantom ? 1 : 0),
    guests,
    ghost: phantom,
    names,
    people
  };
}
let onlineTimer = null;
function broadcastOnline() {
  if (onlineTimer) return;
  onlineTimer = setTimeout(() => {
    onlineTimer = null;
    broadcast('online', onlineSnapshot());
  }, 300);
  if (onlineTimer.unref) onlineTimer.unref();
}

function addMessage(kind, payload) {
  const msg = Object.assign({ id: ++DB.messageSeq, ts: Date.now(), kind }, payload);
  /* 聊天消息实时推送也要带 noProfile：unknown 组（？？？除外）的头像与网名不可点。
     /api/messages 读取时仍按当前账号状态重算，避免这里存的标记过期。 */
  if (msg.kind === 'chat' && msg.userId) {
    const u = DB.users.find(x => x.id === msg.userId);
    if (u) {
      msg.noProfile = isNoProfileUser(u); msg.muted = isMutedUser(u);
      /* 聊天室显示发言人等级：随消息一起广播 */
      if (!u.banned) msg.level = allUserLevels()[u.id] || 1;
      /* 禁封账号发出的聊天消息直接按已清除处理，实时广播也一致（新增：禁封功能） */
      if (u.banned) {
        msg.banned = true;
        msg.bannedCleared = true;
        msg.avatar = BANNED_AVATAR;
        msg.text = '【已清除】';
      }
    }
  }
  DB.messages.push(msg);
  /* 聊天记录永久保留：不再按 5000 条裁剪，历史消息靠存档卷分页查看 */
  save();
  broadcast('message', msg);
  return msg;
}

/* 禁封账号：撤销会话，并把该账号的历史聊天/帖子/评论打上有痕清除标记（新增：禁封功能） */
function applyUserBan(u, banned) {
  banned = !!banned;
  if (u.banned === banned) return;
  u.banned = banned;
  if (!banned) return; // 解封不恢复已清除的内容，避免旧内容复活
  for (const [token, s] of Object.entries(DB.sessions)) if (s.userId === u.id) delete DB.sessions[token];
  for (const m of DB.messages || []) {
    if (m.kind === 'chat' && m.userId === u.id) {
      m.bannedCleared = true;
      m.avatar = BANNED_AVATAR;
    }
  }
  for (const t of DB.threads || []) {
    if (t.authorId === u.id) t.bannedCleared = true;
    for (const r of (t.replies || [])) if (r.authorId === u.id) r.bannedCleared = true;
  }
}

/* ---------- 图片 ---------- */
/* 与主站/跑团桌统一走 image-compress.js（cwebp → ffmpeg 降级） */
const { WEBP_QUALITY, WEBP_METHOD, WEBP_MAX_EDGE, imageDimensions,
  cwebpEncode, detectImageExt, decodeUpload, decodeXmasImage } = require('./image-compress');

async function saveImageBuffer(buf, ext, kind, id) {
  const dir = path.join(FILES, kind);
  await fsp.mkdir(dir, { recursive: true });
  // 换格式（如 PNG→WebP）后清掉同 id 的其他扩展名旧文件，避免重复占用磁盘
  for (const e of ['png', 'jpg', 'webp']) {
    if (e === ext) continue;
    const old = path.join(dir, id + '.' + e);
    if (fs.existsSync(old)) { try { await fsp.unlink(old); } catch {} }
  }
  const name = id + '.' + ext;
  await fsp.writeFile(path.join(dir, name), buf);
  return '/files/' + kind + '/' + name;
}
async function saveImage(dataUrl, kind, id) {
  if (!dataUrl) return null;
  const { buf, ext } = await decodeUpload(dataUrl);
  return saveImageBuffer(buf, ext, kind, id);
}
/* 给图片 URL 加时间戳版本号，改图后强制浏览器重新加载（破缓存） */
function verUrl(url) {
  if (!url || url.indexOf('/files/') !== 0) return url;
  return url.split('?')[0] + '?v=' + Date.now();
}
/* 从可能带 ?v= 的 URL 还原出纯磁盘相对路径（/files/ 之后的部分） */
function fileRel(url) {
  return String(url || '').split('?')[0].replace(/^\/files\//, '');
}

/* ---------- 表情包（全站共用，不分账号） ----------
 * 每个表情固定 256×256 透明底 WebP，只存一份，所有分组下的成员共享。
 * 聊天消息与帖子正文里的占位符写作 [emoji:<数字id>]，渲染时替换成图片。
 */
const EMOJI_SIZE = 256;      // 固定画布尺寸（正方）
const EMOJI_DIR = 'emojis';
const EMOJI_MAX = 600;       // 全站上限，防止无限堆积

/* 读 WebP 头拿宽高（VP8X / VP8 / VP8L 三种容器） */
function webpSize(buf) {
  if (!buf || buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const fmt = buf.toString('ascii', 12, 16);
  if (fmt === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
  if (fmt === 'VP8 ') {
    const i = buf.indexOf(Buffer.from([0x9d, 0x01, 0x2a]), 20);
    if (i < 0 || i + 7 > buf.length) return null;
    return { w: buf.readUInt16LE(i + 3) & 0x3fff, h: buf.readUInt16LE(i + 5) & 0x3fff };
  }
  if (fmt === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
  }
  return null;
}

function emojiSnapshot() {
  /* 数组第一个分组视为「默认组」：初始化时即 id=1「默认」，新组一律 push 到末尾。
     它不可删除，作为删除其他分组时表情的归宿。 */
  const defaultId = (DB.emojiGroups || [])[0] ? DB.emojiGroups[0].id : null;
  const groups = (DB.emojiGroups || []).map(g => ({
    id: g.id, name: g.name, isDefault: g.id === defaultId,
    count: (DB.emojis || []).filter(e => e.groupId === g.id).length
  }));
  const emojis = (DB.emojis || []).map(e => ({ id: e.id, groupId: e.groupId, name: e.name, url: e.file }));
  return { size: EMOJI_SIZE, groups, emojis };
}

/* 写表情文件：一次上传一个文件，删表情时连文件一起删 */
async function saveEmojiFile(id, buf, ext) {
  const dir = path.join(FILES, EMOJI_DIR);
  await fsp.mkdir(dir, { recursive: true });
  const name = id + '.' + ext;
  await fsp.writeFile(path.join(dir, name), buf);
  return '/files/' + EMOJI_DIR + '/' + name;
}

async function removeEmojiFile(rel) {
  if (!rel) return;
  const p = path.join(FILES, fileRel(rel));
  try { await fsp.unlink(p); } catch (err) { if (err.code !== 'ENOENT') console.warn('[emoji] 删文件失败:', rel, err.message); }
}

/* 管理权限：登入且已过审的账号都能管理（访客与待审账号不能） */
function emojiEditor(req) {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能管理表情包。');
  return u;
}

/* ---------- 静态服务 ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.ttf': 'font/ttf'
};
function safeJoin(root, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; } /* 畸形 URL 不当成 500 刷错误日志 */
  const full = path.normalize(path.join(root, decoded));
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}
/* 静态服务缓存策略：
 * - HTML/CSS/JS：no-cache + ETag，每次协商；命中回 304（几乎零流量）
 * - 图片/音频：max-age=86400 + ETag，改图走 ?v= 时间戳破缓存（见 verUrl）
 * - 文本类按浏览器能力 gzip；SSE / API 不受影响
 */
const GZIP_TYPES = new Set(['.html', '.css', '.js', '.json', '.txt', '.svg']);
function clientAcceptsGzip(req) {
  return /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
}
function sendBody(req, res, status, headers, buf, ext) {
  const gz = GZIP_TYPES.has(ext) && buf.length > 512 && clientAcceptsGzip(req);
  if (gz) {
    buf = zlib.gzipSync(buf, { level: 6 });
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  headers['Content-Length'] = buf.length;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return res.end();
  res.end(buf);
}
/* 源代码自述：注入到每个 HTML 页面尾部，只有查看网页源代码的人才会读到（成就「源代码里的自述」） */
const SOURCE_NOTE = '\n<!--\n' +
  '  怪啖论坛 / FANTA FORUM\n' +
  '  ————————————————————————\n' +
  '  你不该在这里找到我。\n' +
  '  但这扇门一直没锁——它从来就没打算锁。\n' +
  '  你翻过的每一页，都记得你翻页时停了多久。\n' +
  '  别数在线人数，数一数你认识几个。\n' +
  '  如果你读到了这行字：恭喜，你终于开始读我了。\n' +
  '  ————————————————————————\n' +
  '-->\n';
async function serveFile(req, res, filePath, { injectBridge = false, countVisit = false } = {}) {
  let stat;
  try { stat = await fsp.stat(filePath); } catch { return notFoundPage(req, res); }
  if (stat.isDirectory()) return notFound(res);
  const ext = path.extname(filePath).toLowerCase();
  if (countVisit && ext === '.html') {
    bumpVisit();
    if (rootMon) rootMon.recordVisit(req, filePath); /* root 监控页自身已在模块内排除 */
  }
  const isText = ext === '.html' || ext === '.js' || ext === '.css';
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    /* 图片文件名唯一（id 命名，更新时 URL 带 ?v= 版本号），可长期缓存 */
    'Cache-Control': isText ? 'no-cache' : 'public, max-age=31536000, immutable'
  };
  let buf = null;
  if (ext === '.html' && stat.size <= 4 * 1024 * 1024) {
    /* HTML 一律整块读入并注入源代码自述（彩蛋），同时按需注入 bridge；
       超过 4MB 的 HTML 走原样流式输出，不注入以免占用内存 */
    let html = await fsp.readFile(filePath, 'utf8');
    if (injectBridge) html = html.replace('</body>', '<script src="/assets/web-bridge.js"></script>\n</body>');
    html = html.replace('</body>', SOURCE_NOTE + '</body>');
    buf = Buffer.from(html, 'utf8');
    headers['Content-Type'] = MIME['.html'];
  } else if (GZIP_TYPES.has(ext) && stat.size <= 4 * 1024 * 1024) {
    // 文本类需要整块读取才能 gzip；超过 4MB 的不压缩（避免占用内存）
    try { buf = await fsp.readFile(filePath); } catch { return notFound(res); }
  }
  // ETag 基于「内容长度 + 修改时间」，注入 bridge 的页面用最终 buffer 长度
  const etag = '"' + (buf ? buf.length : stat.size).toString(36) + '-' +
    Math.floor(stat.mtimeMs).toString(36) + '"';
  headers['ETag'] = etag;
  if (req.headers['if-none-match'] === etag) {
    headers['Content-Length'] = 0;
    res.writeHead(304, headers);
    return res.end();
  }
  if (buf) return sendBody(req, res, 200, headers, buf, ext);
  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
}
function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404 未找到该页面。');
}
/* 页面类路径（无扩展名 / .html）缺失时：全屏「被吃掉了」404 彩蛋页；资源类路径走纯文本 */
function notFoundPage(req, res) {
  let pathname = '/';
  try { pathname = decodeURIComponent((req.url || '').split('?')[0]); } catch {}
  const ext = path.extname(pathname).toLowerCase();
  if (!ext || ext === '.html') {
    try {
      const buf = fs.readFileSync(path.join(SITE, '404.html'));
      res.writeHead(404, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
      res.end(buf);
      return;
    } catch {}
  }
  notFound(res);
}

/* ---------- API 路由 ---------- */
const routes = [];
function route(method, pattern, handler) { routes.push({ method, pattern, handler }); }

/* 狼人房：论坛账号自动入座，唯一房间 */
route('GET', /^\/api\/wolf\/state$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能进入房间。');
  sendJSON(res, 200, wolfJoin(u));
});
route('POST', /^\/api\/wolf\/act$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能参与。');
  const b = await readJSON(req);
  wolfAct(u, b);
  wolfBroadcast();
  sendJSON(res, 200, wolfView(u.id));
});
/* 实时弹幕：只推给当前在线的房间观众，不留存 */
route('POST', /^\/api\/wolf\/danmu$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能发送弹幕。');
  const b = await readJSON(req);
  /* 表情弹幕：只按 id 从全站表情表里取只读快照并广播，禁止前端自带 URL / 改名 / 新建分组 */
  if (b && b.emojiId != null && b.emojiId !== '') {
    const id = Number(b.emojiId);
    const em = (DB.emojis || []).find(x => x.id === id);
    if (!em) throw httpError(400, '表情不存在。');
    wolfBroadcastDanmu({ kind: 'emoji', emoji: { id: em.id, name: String(em.name || '表情'), url: String(em.file || em.url || '') } });
    sendJSON(res, 200, { ok: true });
    return;
  }
  const text = String((b && b.text) || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60);
  if (!text) throw httpError(400, '弹幕不能为空。');
  wolfBroadcastDanmu({ kind: 'text', text: text });
  sendJSON(res, 200, { ok: true });
});
/* 语音发言：上传只进内存，读取需论坛登录态；不写日志、不写数据文件 */
route('POST', /^\/api\/wolf\/voice$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能语音发言。');
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const buf = await readBodyBuffer(req, WOLF_VOICE_MAX);
  const id = wolfVoicePut(u, mime, buf);
  sendJSON(res, 200, { ok: true, id: id });
});
route('GET', /^\/api\/wolf\/voice\/([a-zA-Z0-9]+)$/, async (req, res, m) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能收听。');
  const v = wolfVoiceGet(m[1]);
  if (!v) throw httpError(404, '语音已失效。');
  res.writeHead(200, {
    'Content-Type': v.mime, 'Content-Length': v.buf.length,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
  });
  res.end(v.buf);
});

/* 海龟汤（工具11）：唯一房间，论坛账号入座，主持席先到先得 */
route('GET', /^\/api\/soup\/state$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能进入房间。');
  sendJSON(res, 200, soupJoin(u));
});
route('POST', /^\/api\/soup\/act$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能参与。');
  const b = await readJSON(req);
  soupAct(u, b);
  soupBroadcast();
  sendJSON(res, 200, soupView(u.id));
});
/* 海龟汤弹幕：与狼人房同一套（文字 + 论坛表情快照），只推当前在线观众，不留存 */
route('POST', /^\/api\/soup\/danmu$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能发送弹幕。');
  const b = await readJSON(req);
  if (b && b.emojiId != null && b.emojiId !== '') {
    const id = Number(b.emojiId);
    const em = (DB.emojis || []).find(x => x.id === id);
    if (!em) throw httpError(400, '表情不存在。');
    soupBroadcastDanmu({ kind: 'emoji', emoji: { id: em.id, name: String(em.name || '表情'), url: String(em.file || em.url || '') } });
    sendJSON(res, 200, { ok: true });
    return;
  }
  const text = String((b && b.text) || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60);
  if (!text) throw httpError(400, '弹幕不能为空。');
  soupBroadcastDanmu({ kind: 'text', text: text });
  sendJSON(res, 200, { ok: true });
});

/* 谁是卧底（工具12）：唯一房间，主持人不参战，论坛账号入座 */
route('GET', /^\/api\/spy\/state$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能进入房间。');
  sendJSON(res, 200, spyJoin(u));
});
route('POST', /^\/api\/spy\/act$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能参与。');
  const b = await readJSON(req);
  spyAct(u, b);
  spyBroadcast();
  sendJSON(res, 200, spyView(u.id));
});
/* 谁是卧底弹幕：与狼人房 / 海龟汤同一套，不留存 */
route('POST', /^\/api\/spy\/danmu$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能发送弹幕。');
  const b = await readJSON(req);
  if (b && b.emojiId != null && b.emojiId !== '') {
    const id = Number(b.emojiId);
    const em = (DB.emojis || []).find(x => x.id === id);
    if (!em) throw httpError(400, '表情不存在。');
    spyBroadcastDanmu({ kind: 'emoji', emoji: { id: em.id, name: String(em.name || '表情'), url: String(em.file || em.url || '') } });
    sendJSON(res, 200, { ok: true });
    return;
  }
  const text = String((b && b.text) || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60);
  if (!text) throw httpError(400, '弹幕不能为空。');
  spyBroadcastDanmu({ kind: 'text', text: text });
  sendJSON(res, 200, { ok: true });
});

/* 二进制图片直传：前端先压缩，再以原始字节上传，XHR 能给出真实进度。
 * 只允许已过审用户上传委托封面，避免把站点变成免费图床。 */
route('POST', /^\/api\/upload\/image$/, async (req, res, m, url) => {
  const u = sessionUser(req);
  if (!u || u.status !== 'approved') throw httpError(403, '请先登入已过审账号。');
  const kind = url.searchParams.get('kind') || '';
  if (kind !== 'quest-covers') throw httpError(400, '不支持的图片用途。');
  const buf = await readBodyBuffer(req, 128 * 1024 * 1024);
  let ext = detectImageExt(buf);
  if (!ext) throw httpError(400, '图片仅支持 PNG / JPG / WebP。');
  let out = buf;
  if (ext !== 'webp') {
    const webp = await cwebpEncode(buf, ext);
    if (webp && webp.length < buf.length) { out = webp; ext = 'webp'; }
  }
  const saved = await saveImageBuffer(out, ext, kind, uid());
  sendJSON(res, 200, { url: verUrl(saved), size: out.length, originalSize: buf.length });
});

route('GET', /^\/api\/session$/, async (req, res) => {
  const u = sessionUser(req);
  /* 老会话补发：登录早于 SSO 上线的浏览器只有 ff_session，这里顺手补一份 ff_sso，
   * 否则访问 dnd 子域会被 nginx 退回论坛。 */
  const ck = cookies(req);
  if (u && ck.ff_session && !ck.ff_sso) setSsoCookie(req, res, ck.ff_session);
  /* 累计登录天数（新增：成就「论坛是我家」）：按北京时间自然日去重，满 7 天解锁 */
  if (u && u.status === 'approved') recordLoginDay(u);
  sendJSON(res, 200, {
    user: u ? Object.assign(publicUser(u), { playerName: u.playerName }) : null,
    admin: isAdmin(req),
    adminByRole: isAdminRole(sessionUser(req)),
    config: { motd: DB.config.motd || '' },
    /* unknown 组无主页角色（匿名/档案馆/广告位）：前端据此让「根本无法点击」 */
    noProfileIds: DB.users.filter(isNoProfileUser).map(x => x.id),
    /* 全站玩家等级（头像渐暗机制用）：{ userId: lv }，缓存到下次 save() */
    levelMap: allUserLevels(),
    /* 关注：带上「我关注了谁」的 id 列表，供主页按钮显示状态（新增：关注功能） */
    following: u ? (u.following || []).slice() : [],
    unread: u ? (DB.notifications || []).filter(n => n.targetId === u.id && n.ts > (u.lastNoticeRead || 0)).length : 0
  });
});

/* ---------- 子站 SSO：供 nginx auth_request 校验论坛登录态 ----------
 * 已登入且过审 → 204 + X-Forum-User（网名 URL 编码），nginx 据此注入给跑团桌；
 * 未登入/未过审 → 401，由 nginx 把请求退回论坛登录。
 * 只返回网名，不含任何其他账号信息。
 */
route('GET', /^\/api\/sso\/whoami$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u || u.status !== 'approved') {
    res.writeHead(401, { 'Cache-Control': 'no-store' });
    return res.end();
  }
  const name = encodeURIComponent(u.nickname || u.playerName || u.id);
  /* 玩家名（角色卡 owner 用的就是这个）单独给一个头，跑团桌据此自动登录 */
  const player = encodeURIComponent(u.playerName || '');
  res.writeHead(204, {
    'X-Forum-User': name,
    'X-Forum-Player': player,
    'Cache-Control': 'no-store'
  });
  res.end();
});

/* 内部成就通道：供同机子站（TRPG 跑团桌 8081）在服务端判定后通知论坛解锁。
 * 只信任本机回环地址 + 共享密钥，且仅允许 dice_max 一条，避免外部伪造或越权。 */
const INTERNAL_ACH_SECRET = process.env.FANTA_INTERNAL_SECRET || 'fanta-trpg-20261208';
route('POST', /^\/api\/internal\/achievement$/, async (req, res) => {
  const addr = String((req.socket && req.socket.remoteAddress) || '');
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(addr)) throw httpError(403, 'forbidden');
  const b = await readJSON(req).catch(() => ({}));
  if (String(b.secret || '') !== INTERNAL_ACH_SECRET) throw httpError(403, 'forbidden');
  const id = String(b.id || '');
  if (id !== 'dice_max') throw httpError(400, 'achievement not allowed');
  const player = String(b.player || '');
  const u = (DB.users || []).find(x => x.status === 'approved' && String(x.playerName || '') === player);
  if (!u) throw httpError(404, 'user not found');
  unlockAchievement(u, id);
  sendJSON(res, 200, { ok: true });
});

/* 成就定义（公开，供个人主页渲染成就墙） */
route('GET', /^\/api\/achievements$/, async (req, res) => {
  sendJSON(res, 200, ACHIEVEMENTS);
});

/* 前端彩蛋类成就解锁：仅允许白名单内的 4 个纯彩蛋成就，内容类一律服务端判定 */
route('POST', /^\/api\/achievements\/unlock$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  const b = await readJSON(req).catch(() => ({}));
  const id = String(b.id || '');
  if (ACH_FRONT_UNLOCK.indexOf(id) < 0) throw httpError(400, '该成就无法通过此方式解锁。');
  const isNew = unlockAchievement(u, id);
  const def = ACHIEVEMENTS.find(a => a.id === id);
  sendJSON(res, 200, { ok: true, unlocked: isNew, id, achievement: isNew && def ? { id: def.id, name: def.name, icon: def.icon } : null });
});

/* 签到：北京时间自然日，连续天数断签归 1 */
route('POST', /^\/api\/checkin$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  const today = beijingDay();
  const c = u.checkin || {};
  if (c.last === today) throw httpError(400, '今天已经签过了。');
  const yesterday = beijingDay(Date.now() - 86400000);
  const streak = c.last === yesterday ? (c.streak || 0) + 1 : 1;
  u.checkin = { last: today, streak, total: (c.total || 0) + 1 };
  save();
  sendJSON(res, 200, { ok: true, checkin: { streak, total: u.checkin.total, todayDone: true } });
});

route('POST', /^\/api\/register$/, async (req, res) => {
  const b = await readJSON(req);
  const nickname = requireText(b.nickname, 24, '用户名');
  const playerName = requireText(b.playerName, 24, '玩家名');
  const faction = b.faction === 'office' ? 'office' : 'forum';
  const taken = DB.users.some(u => u.nickname.toLowerCase() === nickname.toLowerCase());
  if (taken) throw httpError(409, '该用户名已被注册。如需使用已有账号，请在「切换账号」登入。');
  if (!b.avatar) throw httpError(400, '请在制卡工具中上传头像。');
  const id = uid();
  const approved = !!DB.config.autoApproveUsers;
  const user = {
    id, nickname, playerName, faction,
    status: approved ? 'approved' : 'pending',
    createdAt: Date.now(),
    public: {
      gender: text(b.publicGender, 12, '公开性别') || '保密',
      age: text(b.publicAge, 4, '公开年龄'),
      signature: text(b.signature, 60, '个性签名'),
      intro: text(b.intro, 180, '个人简介')
    },
    archive: {
      realName: text(b.realName, 24, '姓名'), realGender: text(b.realGender, 12, '性别'),
      realAge: text(b.realAge, 12, '年龄'), species: text(b.species, 24, '种族'),
      height: text(b.height, 12, '身高'), history: text(b.history, 1000, '人物设定')
    },
    avatar: await saveImage(b.avatar, 'avatars', id),
    portrait: await saveImage(b.portrait, 'portraits', id),
    card: await saveImage(b.card, 'cards', id),
    masked: {}
  };
  DB.users.push(user);
  save();
  broadcast('user', publicUser(user));
  /* 自动审核通过时，与管理员手动 approve 保持一致，在聊天室广播入坛系统消息 */
  if (approved) addMessage('system', { text: '「' + nickname + '」通过审核，加入怪啖论坛。' });
  sendJSON(res, 200, { ok: true, status: user.status, user: publicUser(user) });
});

/* 诡异入侵：unknown 组登入者创建同组角色卡。
   只需要网名与头像；不生成卡面，免审核，并在聊天室广播一条系统消息。 */
route('POST', /^\/api\/invade$/, async (req, res) => {
  const me = sessionUser(req);
  /* 统一口径：真 unknown 组 与 满级归入 unknown 的账号都算「诡异入侵」入侵者（新增） */
  if (!me || effectiveFaction(me) !== 'unknown')
    throw httpError(403, '只有 unknown 组的入侵者才能创建此类角色。');
  const b = await readJSON(req);
  const nickname = requireText(b.nickname, 24, '网名');
  if (!b.avatar) throw httpError(400, '请上传头像。');
  if (DB.users.some(u => u.nickname.toLowerCase() === nickname.toLowerCase()))
    throw httpError(409, '该网名已被占用。');
  const id = uid();
  const user = {
    id, nickname, playerName: 'unknown', faction: 'unknown', status: 'approved',
    createdAt: Date.now(),
    public: { gender: '保密', age: '', signature: '', intro: '' },
    archive: { realName: '', realGender: '', realAge: '', species: '', height: '', history: '' },
    avatar: await saveImage(b.avatar, 'avatars', id),
    portrait: null, card: null, masked: {}
  };
  DB.users.push(user);
  save();
  broadcast('user', publicUser(user));
  addMessage('system', { text: '似乎有什么东西进入了论坛……' });
  sendJSON(res, 200, { ok: true, user: publicUser(user) });
});

route('POST', /^\/api\/login$/, async (req, res) => {
  const b = await readJSON(req);
  const nickname = requireText(b.nickname, 24, '角色名字');
  const playerName = canonPlayer(requireText(b.playerName, 24, '玩家名字'));
  /* 登入名字同时接受「角色名」（设卡档案 realName）与「网名」（nickname），
   * 玩家名必须一致；角色名撞多个账号且没有网名精确匹配时引导改用网名。 */
  const key = nickname.toLowerCase();
  const realOf = u => ((u.archive || {}).realName || '').trim().toLowerCase();
  const candidates = DB.users.filter(u =>
    u.playerName === playerName &&
    ((u.nickname || '').toLowerCase() === key || realOf(u) === key));
  const user = candidates.find(u => (u.nickname || '').toLowerCase() === key) || candidates[0];
  if (!user) throw httpError(403, '角色名字与玩家名字不匹配，请核对后重试。');
  if (candidates.length > 1 && !candidates.some(u => (u.nickname || '').toLowerCase() === key)) {
    throw httpError(409, '该角色名对应多个账号，请改用网名登入。');
  }
  if (user.status === 'rejected') throw httpError(403, '该账号未通过审核，请联系论坛管理员。');
  /* 禁封账号禁止登入，弹指定文案（新增：禁封功能） */
  if (user.banned) throw httpError(403, '对不起，该账号已被封禁');
  const token = crypto.randomBytes(24).toString('hex');
  DB.sessions[token] = { userId: user.id };
  save();
  setCookie(res, 'ff_session', token, { maxAge: 60 * 60 * 24 * 30 });
  setSsoCookie(req, res, token);
  sendJSON(res, 200, { ok: true, user: publicUser(user) });
});

route('POST', /^\/api\/logout$/, async (req, res) => {
  const token = cookies(req).ff_session;
  if (token) { delete DB.sessions[token]; save(); }
  clearCookie(res, 'ff_session');
  clearSsoCookie(req, res);
  sendJSON(res, 200, { ok: true });
});

/* 同一玩家名下的账号列表（用于快速切换）。仅列同 playerName，脱敏输出。 */
route('GET', /^\/api\/switch-accounts$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  const playerName = u.playerName || '';
  const accounts = DB.users
    .filter(x => (x.playerName || '') === playerName && x.status !== 'rejected' && !x.banned)
    .map(x => Object.assign(publicUser(x), { current: x.id === u.id }));
  sendJSON(res, 200, { playerName, accounts });
});

/* 切换到同一玩家名下的另一个账号。严格校验 playerName，防跨玩家切换。 */
route('POST', /^\/api\/switch-account$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  const b = await readJSON(req);
  const id = requireText(b.id, 64, '账号');
  const target = DB.users.find(x => x.id === id);
  if (!target) throw httpError(404, '未找到该账号。');
  if ((target.playerName || '') !== (u.playerName || '')) throw httpError(403, '只能切换到同一玩家名下的账号。');
  if (target.status === 'rejected') throw httpError(403, '该账号未通过审核，无法切换。');
  if (target.banned) throw httpError(403, '对不起，该账号已被封禁');
  const oldToken = cookies(req).ff_session;
  if (oldToken) delete DB.sessions[oldToken];
  const token = crypto.randomBytes(24).toString('hex');
  DB.sessions[token] = { userId: target.id };
  save();
  setCookie(res, 'ff_session', token, { maxAge: 60 * 60 * 24 * 30 });
  setSsoCookie(req, res, token);
  sendJSON(res, 200, { ok: true, user: publicUser(target) });
});

route('GET', /^\/api\/me$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  sendJSON(res, 200, fullUser(u));
});

/* 网名唯一性校验：排除自己，忽略大小写 */
function checkNicknameAvailable(nickname, selfId) {
  const value = requireText(nickname, 24, '网名');
  const taken = DB.users.some(x => x.id !== selfId && x.nickname.toLowerCase() === value.toLowerCase());
  if (taken) throw httpError(409, '该网名已被使用，请换一个。');
  return value;
}

/* 用户自助修改自己的公开资料 / 真实档案，字段与管理员编辑一致 */
route('POST', /^\/api\/me\/edit$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  const b = await readJSON(req);
  const p = b.public || {}, a = b.archive || {};
  if ('nickname' in b && b.nickname !== u.nickname) {
    u.nickname = checkNicknameAvailable(b.nickname, u.id);
  }
  u.public = {
    gender: text(p.gender, 12, '公开性别') || '保密',
    age: text(p.age, 4, '公开年龄'),
    signature: text(p.signature, 60, '个性签名'),
    intro: text(p.intro, 180, '个人简介')
  };
  /* 字段级合并：未提交的字段保留原值（防止旧页面/空档案载荷清空真实档案） */
  const prevArchive = u.archive || {};
  u.archive = {
    realName: text('realName' in a ? a.realName : (prevArchive.realName || ''), 24, '姓名'), realGender: text('realGender' in a ? a.realGender : (prevArchive.realGender || ''), 12, '性别'),
    realAge: text('realAge' in a ? a.realAge : (prevArchive.realAge || ''), 12, '年龄'), species: text('species' in a ? a.species : (prevArchive.species || ''), 24, '种族'),
    height: text('height' in a ? a.height : (prevArchive.height || ''), 12, '身高'), history: text('history' in a ? a.history : (prevArchive.history || ''), 1000, '人物设定')
  };
  save();
  broadcast('user', publicUser(u));
  sendJSON(res, 200, { ok: true, user: fullUser(u) });
});

route('GET', /^\/api\/users\/([a-z0-9]+)\/public$/, async (req, res, m) => {
  const u = DB.users.find(x => x.id === m[1] && x.status === 'approved');
  if (!u) throw httpError(404, '未找到该用户。');
  /* unknown 组角色（匿名/档案馆等）没有可访问的主页；??? 例外（陷阱页） */
  if (isNoProfileUser(u)) throw httpError(404, '未找到该用户。');
  sendJSON(res, 200, publicUser(u));
});

/* 关注 / 取消关注（新增：关注功能）
 * 关系存在「我」的用户对象 following:[userId]；只可关注已过审且有主页的角色，不可关注自己。
 * 新关注时给被关注者推送「XXX 关注了你」；被关注的人发帖时在消息页推送（见 server-forum.js 发帖路由）。 */
route('POST', /^\/api\/users\/([a-z0-9]+)\/follow$/, async (req, res, m) => {
  const me = sessionUser(req);
  if (!me || me.status !== 'approved') throw httpError(403, '请先登入已过审账号。');
  const target = DB.users.find(x => x.id === m[1] && x.status === 'approved' && !isNoProfileUser(x));
  if (!target) throw httpError(404, '未找到该用户。');
  if (target.id === me.id) throw httpError(400, '不能关注自己。');
  const b = await readJSON(req).catch(() => ({}));
  const want = b.follow === undefined ? !(me.following || []).includes(target.id) : !!b.follow;
  const list = Array.isArray(me.following) ? me.following.slice() : [];
  const at = list.indexOf(target.id);
  const newlyFollowed = want && at < 0;
  if (want && at < 0) list.push(target.id);
  if (!want && at >= 0) list.splice(at, 1);
  me.following = list;
  /* 仅首次关注推送一次「XXX 关注了你」；重复关注/取消关注都不再推送。 */
  if (newlyFollowed) {
    forum.notify(target.id, 'followUser', { id: me.id, name: me.nickname, role: 'user', avatar: me.avatar }, { profileId: me.id });
    unlockAchievement(me, 'heart');   // 成就：因你心动
  }
  save();
  sendJSON(res, 200, { ok: true, following: want, id: target.id });
});

/* 举报（新增）：只给被举报者写一条站内消息，后台不审核、不改用户状态。
 * 理由限定为页面上的五选一，避免任意文本落库。 */
const REPORT_REASONS = [
  '该用户发布广告信息', '该用户可能不是人类', '该用户发布违法信息',
  '该用户发布不实信息', '没什么纯粹急了'
];
route('POST', /^\/api\/users\/([a-z0-9]+)\/report$/, async (req, res, m) => {
  const me = sessionUser(req);
  if (!me || me.status !== 'approved') throw httpError(403, '请先登入已过审账号。');
  const target = DB.users.find(x => x.id === m[1] && x.status === 'approved' && !isNoProfileUser(x));
  if (!target) throw httpError(404, '未找到该用户。');
  const b = await readJSON(req).catch(() => ({}));
  const reason = String(b.reason || '');
  if (!REPORT_REASONS.includes(reason)) throw httpError(400, '举报理由无效。');
  forum.notify(target.id, 'reportUser', { id: me.id, name: me.nickname, role: 'user', avatar: me.avatar }, { profileId: me.id, reason });
  unlockAchievement(me, 'cleaner');   // 成就：净坛使者
  save();
  sendJSON(res, 200, { ok: true, reason });
});

route('GET', /^\/api\/posts$/, async (req, res, m, url) => {
  const all = url.searchParams.get('all') === '1' && isAdmin(req);
  const list = DB.posts.filter(p => all || p.status === 'approved');
  sendJSON(res, 200, list.slice().reverse().map(p => {
    const pub = publicPost(p);
    pub.canEdit = canEditPost(req, p);   // 前端据此显示「编辑档案」（新增：投稿人编辑）
    return pub;
  }));
});

route('POST', /^\/api\/posts$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核中，通过审核后即可投稿怪谈。');
  const b = await readJSON(req);
  const name = requireText(b.name, 60, '怪谈名称');
  const area = requireText(b.area, 160, '怪谈影响范围');
  const type = b.type === 'puzzle' ? 'puzzle' : 'combat';
  const sharing = b.sharing === 'no' ? 'no' : 'yes';
  /* 投稿人：以页面填写的文本为准（前端已去掉开头的 @），留空即匿名 */
  const authorText = text(b.author, 24, '投稿人').replace(/^@+/, '').trim();
  /* 这个名字能对上哪张角色卡，就挂哪张的 id 供点击跳转；无主页角色（匿名 / 档案）不挂 */
  const authorRec = authorText && DB.users.find(x => x.nickname === authorText);
  const authorId = (authorRec && !isNoProfileUser(authorRec)) ? authorRec.id : null;
  /* 投稿统一归入「怪谈故事」，固定标记为不公开存档 */
  const pub = 'no';
  const owner = text(b.owner, 24, '设主') || u.playerName || '';
  const id = uid();
  /* 免审核：投稿点击即提交，直接归档；不再受后台 autoApprovePosts 开关影响 */
  const approved = true;
  const post = {
    id, type, name, area,
    author: authorText || '匿名', authorId, submitterId: u.id, owner,
    public: pub,
    mechanism: text(b.mechanism, 300, '怪谈机制'),
    countermeasures: text(b.countermeasures, 300, '怪谈对策'),
    sharing, closed: sharing === 'no',
    status: approved ? 'approved' : 'pending',
    portrait: await saveImage(b.portrait, 'post-images', id),
    card: await saveImage(b.card, 'post-cards', id),
    masked: {},
    createdAt: Date.now()
  };
  if (!post.card) throw httpError(400, '卡面导出失败，请重试。');
  DB.posts.push(post);
  /* 投稿即刻同步一条频道帖子到「怪谈故事」 */
  const thread = syncPostToForum(post);
  save();
  if (approved) addMessage('system', { text: '「' + post.author + '」投稿的新怪谈《' + name + '》通过审核，已放入怪谈档案。' });
  broadcast('post', publicPost(post));
  sendJSON(res, 200, { ok: true, status: post.status, post: publicPost(post), threadId: thread ? thread.id : null });
});

/* 投稿人编辑自己的怪谈档案（新增：投稿人编辑档案）
 * 实际投稿账号 submitterId 或档案署名账号 authorId 本人可改；需过审、未禁言。
 * 可改：名称/影响范围/机制/对策/类型/共享方式。设主、署名、卡面图与打码图一律不动。 */
route('POST', /^\/api\/posts\/([a-z0-9]+)\/edit$/, async (req, res, m) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核中，通过审核后即可编辑档案。');
  if (u.banned) throw httpError(403, '账号已被禁封，无法编辑。');
  const p = DB.posts.find(x => x.id === m[1]);
  if (!p) throw httpError(404, '未找到该怪谈档案。');
  if (!canEditPost(req, p)) throw httpError(403, '只有该档案的投稿人本人可以编辑。');
  const b = await readJSON(req);
  p.name = requireText(b.name, 60, '怪谈名称');
  p.area = requireText(b.area, 160, '怪谈影响范围');
  p.mechanism = text(b.mechanism, 300, '怪谈机制');
  p.countermeasures = text(b.countermeasures, 300, '怪谈对策');
  if (b.type === 'puzzle' || b.type === 'combat') p.type = b.type;
  if (b.sharing === 'yes' || b.sharing === 'no') { p.sharing = b.sharing; p.closed = b.sharing === 'no'; }
  p.editedAt = Date.now();
  save();
  const pub = publicPost(p);
  broadcast('post', pub);
  sendJSON(res, 200, { ok: true, post: pub });
});

/* 投稿人保存自己怪谈档案的黑方块打码坐标（新增：黑方块打码） */
route('POST', /^\/api\/posts\/([a-z0-9]+)\/masks$/, async (req, res, m) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核中，通过审核后才能编辑档案。');
  if (u.banned) throw httpError(403, '账号已被禁封，无法编辑。');
  const p = DB.posts.find(x => x.id === m[1]);
  if (!p) throw httpError(404, '未找到该怪谈档案。');
  if (!canEditPost(req, p)) throw httpError(403, '只有该档案的投稿人本人可以编辑。');
  const b = await readJSON(req);
  p.masks = normMasks(b.masks);
  p.editedAt = Date.now();
  save();
  const pub = publicPost(p);
  broadcast('post', pub);
  sendJSON(res, 200, { ok: true, masks: pub.masks });
});

/* ---------- 聊天存档（新增：聊天存档功能） ----------
   config.chatArchives = [{ id, title, cutoffId, count, createdAt }]
   主聊天室只显示最新存档点之后的新消息，不设条数上限；
   存档点之前的历史通过 /api/chat/archives 随时查看。 */
function chatArchives() { return DB.config.chatArchives || []; }
function latestChatCutoff() { return chatArchives().reduce((mx, a) => Math.max(mx, a.cutoffId || 0), 0); }
function decorateChatMsg(x) {
  /* 发言人名字按 userId 实时解析网名，改名后旧消息也统一显示；并附带禁言状态 */
  if (x.kind !== 'chat' || !x.userId) return x;
  const u = DB.users.find(y => y.id === x.userId);
  if (!u) return x;
  const out = Object.assign({}, x);
  if (u.nickname && u.nickname !== x.nickname) out.nickname = u.nickname;
  out.muted = isMutedUser(u);
  out.noProfile = isNoProfileUser(u);
  /* 等级随消息实时计算：直接查全站等级表（数据没变时所有请求共用一份），
     不再在本请求内逐个用户各扫一遍全站帖子 */
  if (!u.banned) out.level = allUserLevels()[u.id] || 1;
  /* 被禁封账号的历史消息统一显示【已清除】+封号头像（新增：禁封功能） */
  if (u.banned || x.bannedCleared) {
    out.banned = true;
    out.bannedCleared = true;
    out.text = '【已清除】';
    out.avatar = BANNED_AVATAR;
    delete out.level;
  }
  return out;
}
function archiveSummary(a) {
  /* 每卷只统计「上一卷存档点之后」到本卷存档点之间的消息 */
  const prev = chatArchives()
    .filter(x => x.cutoffId < a.cutoffId)
    .reduce((mx, x) => Math.max(mx, x.cutoffId), 0);
  const msgs = DB.messages.filter(x => x.id > prev && x.id <= a.cutoffId);
  const first = msgs[0], last = msgs[msgs.length - 1];
  return {
    id: a.id, title: a.title, cutoffId: a.cutoffId, fromId: prev + 1,
    count: msgs.length,
    firstId: first ? first.id : prev + 1, lastId: last ? last.id : prev,
    firstTs: first ? first.ts : a.createdAt, lastTs: last ? last.ts : a.createdAt,
    createdAt: a.createdAt
  };
}

route('GET', /^\/api\/messages$/, async (req, res, m, url) => {
  const after = Number(url.searchParams.get('after') || 0);
  const cutoff = latestChatCutoff();
  /* 存档点之前的历史请走 /api/chat/archives；存档点之后的新消息不再做 200 条截断 */
  const list = (after ? DB.messages.filter(x => x.id > after) : DB.messages.filter(x => x.id > cutoff))
    .map(x => decorateChatMsg(x));
  sendJSON(res, 200, list);
});

/* 存档列表（公开，未登入也可查看） */
route('GET', /^\/api\/chat\/archives$/, async (req, res) => {
  sendJSON(res, 200, chatArchives().map(archiveSummary));
});

/* 存档内容：倒序分页（before 之前往前取 limit 条），返回升序排列 */
route('GET', /^\/api\/chat\/archives\/(\d+)\/messages$/, async (req, res, m, url) => {
  const a = chatArchives().find(x => x.id === Number(m[1]));
  if (!a) throw httpError(404, '未找到该存档。');
  const before = Number(url.searchParams.get('before') || 0);
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 100), 1), 200);
  const fromId = archiveSummary(a).fromId;
  const src = DB.messages.filter(x => x.id >= fromId && x.id <= a.cutoffId && (!before || x.id < before));
  const list = src.slice(-limit).map(x => decorateChatMsg(x));
  sendJSON(res, 200, { archive: archiveSummary(a), messages: list, hasMore: src.length > list.length });
});

/* 管理员：把当前全部新消息封存为一个存档 */
route('POST', /^\/api\/admin\/chat\/archive$/, async (req, res) => {
  needAdmin(req);
  const b = await readJSON(req);
  const rest = DB.messages.filter(x => x.id > latestChatCutoff());
  if (!rest.length) throw httpError(400, '存档点之后没有新消息，无需新建存档。');
  const lastId = rest[rest.length - 1].id;
  const title = b.title ? requireText(b.title, 60, '存档名称')
    : '聊天室存档 · 第' + (chatArchives().length + 1) + '卷';
  const a = {
    id: chatArchives().reduce((mx, x) => Math.max(mx, x.id), 0) + 1,
    title, cutoffId: lastId, count: rest.length, createdAt: Date.now()
  };
  DB.config.chatArchives = chatArchives().concat([a]);
  save();
  sendJSON(res, 200, { ok: true, archive: archiveSummary(a) });
});

route('POST', /^\/api\/messages$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核中，通过审核后即可发言。');
  /* 被禁言的用户不能发聊天 */
  if (isMutedUser(u)) {
    const d = new Date(u.mutedUntil);
    throw httpError(403, '您已被禁言（至 ' + d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + '）。');
  }
  const b = await readJSON(req);
  const body = requireText(b.text, 500, '发言');
  const mentions = forum.mentionMeta(body);
  const msg = addMessage('chat', { userId: u.id, nickname: u.nickname, avatar: u.avatar, text: body, mentions });
  forum.notifyChatMentions(msg, { id: u.id, name: u.nickname, role: 'user' });
  /* 成就（新增）：你好世界 = 首次聊天；刷屏机器 = 自己连续 4 条、中间无他人（系统消息不算） */
  unlockAchievement(u, 'hello_world');
  {
    let run = 0;
    for (let i = DB.messages.length - 1; i >= 0; i--) {
      const m = DB.messages[i];
      if (m.kind !== 'chat') continue;           // 系统消息不打断连续
      if (m.userId === u.id) { run++; if (run >= 4) break; }
      else break;                                 // 他人插话，连击中断
    }
    if (run >= 4) unlockAchievement(u, 'spam_machine');
  }
  sendJSON(res, 200, msg);
});

/* ---------- 摇人：求穷奇在 QQ 群里喊人上论坛聊天（每人 5 分钟一次） ----------
 * 穷奇走 Milky 协议，REST 网关由 Milky 配置决定（当前 127.0.0.1:41999/api）。
 * 群 1136620160 = 「怪啖论坛-公共聊天室」。 */
const SHAKE_CD_MS = 5 * 60 * 1000;
const SHAKE_GROUP_ID = 1136620160;
/* Milky（穷奇）网关端口由骰娘配置决定，曾从 33139 改到 41999；
 * 每次摇人时实时读骰娘配置，并按环境变量 → 配置端口 → 常见端口依次尝试。 */
const MILKY_TOKEN = process.env.MILKY_TOKEN || '9c9dd24e-80c8-4012-9752-9ab2c2ab6d98';
const shakeLast = new Map(); /* userId -> 上次摇人时间戳（内存即可，重启最多多摇一次） */

function milkyConfig() {
  try {
    const base = '/opt/sealdice/data/default/extra';
    for (const d of fs.readdirSync(base)) {
      if (!d.startsWith('milky-')) continue;
      const f = path.join(base, d, 'config.json');
      if (!fs.existsSync(f)) continue;
      const cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
      const h = cfg && cfg.milky && cfg.milky.http;
      if (h && h.port) return { port: Number(h.port), token: h.accessToken || '' };
    }
  } catch {}
  return null;
}

function milkyPost(api, endpoint, payload, token) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(payload));
    const r = http.request(api + endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': body.length,
        Authorization: 'Bearer ' + token,
      },
      timeout: 8000,
    }, (resp) => {
      let raw = '';
      resp.on('data', (c) => { raw += c; });
      resp.on('end', () => {
        if (resp.statusCode < 200 || resp.statusCode >= 300)
          return reject(new Error('HTTP ' + resp.statusCode));
        let data = null;
        try { data = JSON.parse(raw); } catch {}
        if (data && (data.status === 'failed' || (data.retcode && data.retcode !== 0)))
          return reject(new Error(data.message || '群消息发送失败'));
        resolve(raw);
      });
    });
    r.on('timeout', () => r.destroy(new Error('群消息发送超时')));
    r.on('error', reject);
    r.write(body);
    r.end();
  });
}

async function milkySendGroup(groupId, text) {
  const cfg = milkyConfig();
  const apis = [...new Set([
    process.env.MILKY_API,
    cfg && 'http://127.0.0.1:' + cfg.port + '/api',
    'http://127.0.0.1:41999/api',
    'http://127.0.0.1:33139/api',
  ].filter(Boolean))];
  const token = process.env.MILKY_TOKEN || (cfg && cfg.token) || MILKY_TOKEN;
  const payload = { group_id: groupId, message: [{ type: 'text', data: { text } }] };
  let lastErr = null;
  for (const api of apis) {
    try { return await milkyPost(api, '/send_group_message', payload, token); }
    catch (err) { lastErr = err; }
  }
  throw lastErr || new Error('联系不上穷奇');
}

function shakeRemainSec(u) {
  if (!u) return 0;
  const last = shakeLast.get(u.id) || 0;
  return Math.max(0, Math.ceil((SHAKE_CD_MS - (Date.now() - last)) / 1000));
}

/* 查询当前用户还要等多久才能再摇（页面刷新后恢复倒计时） */
route('GET', /^\/api\/chat\/shake$/, async (req, res) => {
  sendJSON(res, 200, { retryAfter: shakeRemainSec(sessionUser(req)) });
});

route('POST', /^\/api\/chat\/shake$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核中，通过审核后才能摇人。');
  const remain = shakeRemainSec(u);
  if (remain > 0) throw httpError(429, '摇人太频繁啦，' + remain + ' 秒后再试。');
  const who = String(u.nickname || u.playerName || '有人').slice(0, 16);
  try {
    await milkySendGroup(SHAKE_GROUP_ID, '[' + who + ']邀请您上论坛冲浪聊天');
  } catch (err) {
    throw httpError(502, '摇人失败：' + (err && err.message ? err.message : '联系不上穷奇'));
  }
  shakeLast.set(u.id, Date.now());
  sendJSON(res, 200, { ok: true, retryAfter: Math.floor(SHAKE_CD_MS / 1000) });
});

/* 当前在线人数（聊天室展示用） */
route('GET', /^\/api\/online$/, async (req, res) => {
  sendJSON(res, 200, onlineSnapshot());
});

/* ---------- 表情包接口（全服务器共用） ---------- */
route('GET', /^\/api\/emojis$/, async (req, res) => {
  sendJSON(res, 200, emojiSnapshot());
});

route('POST', /^\/api\/emoji-groups$/, async (req, res) => {
  const u = emojiEditor(req);
  const b = await readJSON(req);
  const name = requireText(b.name, 12, '分组名称');
  if ((DB.emojiGroups || []).length >= 20) throw httpError(400, '分组最多 20 个。');
  if (DB.emojiGroups.some(g => g.name === name)) throw httpError(409, '已有同名分组。');
  const group = { id: ++DB.emojiGroupSeq, name, createdAt: Date.now(), createdBy: { id: u.id, nickname: u.nickname } };
  DB.emojiGroups.push(group);
  await save();
  broadcast('emojis', emojiSnapshot());
  sendJSON(res, 200, { ok: true, snapshot: emojiSnapshot() });
});

/* 改分组名 */
route('PATCH', /^\/api\/emoji-groups\/(\d+)$/, async (req, res, m) => {
  emojiEditor(req);
  const id = Number(m[1]);
  const g = DB.emojiGroups.find(x => x.id === id);
  if (!g) throw httpError(404, '分组不存在。');
  const b = await readJSON(req);
  const name = requireText(b.name, 12, '分组名称');
  if (DB.emojiGroups.some(x => x.id !== id && x.name === name)) throw httpError(409, '已有同名分组。');
  g.name = name;
  await save();
  broadcast('emojis', emojiSnapshot());
  sendJSON(res, 200, { ok: true, snapshot: emojiSnapshot() });
});

route('DELETE', /^\/api\/emoji-groups\/(\d+)$/, async (req, res, m) => {
  emojiEditor(req);
  const id = Number(m[1]);
  const gi = DB.emojiGroups.findIndex(g => g.id === id);
  if (gi < 0) throw httpError(404, '分组不存在。');
  if (DB.emojiGroups.length <= 1) throw httpError(400, '至少保留一个分组。');
  const defaultGroup = DB.emojiGroups[0];
  if (defaultGroup.id === id) throw httpError(400, '默认分组不能删除。');
  /* 删分组不删表情：组内表情整体迁到默认组，图片文件原样保留 */
  const moved = DB.emojis.filter(e => e.groupId === id);
  for (const e of moved) e.groupId = defaultGroup.id;
  DB.emojiGroups.splice(gi, 1);
  await save();
  broadcast('emojis', emojiSnapshot());
  sendJSON(res, 200, { ok: true, moved: moved.length, snapshot: emojiSnapshot() });
});

route('POST', /^\/api\/emojis$/, async (req, res) => {
  const u = emojiEditor(req);
  const b = await readJSON(req);
  const gid = Number(b.groupId);
  if (!DB.emojiGroups.some(g => g.id === gid)) throw httpError(400, '分组不存在。');
  if ((DB.emojis || []).length >= EMOJI_MAX) throw httpError(400, '表情包总数已达上限（' + EMOJI_MAX + ' 个）。');
  if (String(b.dataUrl || '').length > 8 * 1024 * 1024) throw httpError(400, '表情包文件过大，请换一张小一点的图。');
  const { buf, ext } = await decodeUpload(b.dataUrl);
  /* 尺寸守卫：前端会先画成 256×256 透明画布；绕过前端的请求在这里被挡下 */
  const size = ext === 'webp' ? webpSize(buf) : null;
  if (size && (size.w !== EMOJI_SIZE || size.h !== EMOJI_SIZE)) {
    throw httpError(400, '表情包必须是 ' + EMOJI_SIZE + '×' + EMOJI_SIZE + ' 的正方形，当前是 ' + size.w + '×' + size.h + '。');
  }
  const id = ++DB.emojiSeq;
  const file = await saveEmojiFile(id, buf, ext);
  const emoji = {
    id, groupId: gid,
    name: requireText(b.name || '表情', 16, '表情名称'),
    file, createdAt: Date.now(), createdBy: { id: u.id, nickname: u.nickname }
  };
  DB.emojis.push(emoji);
  /* 成就：表情包大师 = 上传满 5 条表情包 */
  if ((DB.emojis || []).filter(e => e.createdBy && e.createdBy.id === u.id).length >= 5) unlockAchievement(u, 'emoji_master');
  await save();
  broadcast('emojis', emojiSnapshot());
  sendJSON(res, 200, { ok: true, emoji: { id, groupId: gid, name: emoji.name, url: file }, snapshot: emojiSnapshot() });
});

/* 改表情名 / 换分组 */
route('PATCH', /^\/api\/emojis\/(\d+)$/, async (req, res, m) => {
  emojiEditor(req);
  const id = Number(m[1]);
  const e = DB.emojis.find(x => x.id === id);
  if (!e) throw httpError(404, '表情不存在。');
  const b = await readJSON(req);
  if (b.name !== undefined) e.name = requireText(b.name, 16, '表情名称');
  if (b.groupId !== undefined) {
    const gid = Number(b.groupId);
    if (!DB.emojiGroups.some(g => g.id === gid)) throw httpError(400, '分组不存在。');
    e.groupId = gid;
  }
  await save();
  broadcast('emojis', emojiSnapshot());
  sendJSON(res, 200, { ok: true, snapshot: emojiSnapshot() });
});

route('DELETE', /^\/api\/emojis\/(\d+)$/, async (req, res, m) => {
  emojiEditor(req);
  const id = Number(m[1]);
  const idx = DB.emojis.findIndex(e => e.id === id);
  if (idx < 0) throw httpError(404, '表情不存在。');
  const [gone] = DB.emojis.splice(idx, 1);
  await save();
  await removeEmojiFile(gone.file);
  broadcast('emojis', emojiSnapshot());
  sendJSON(res, 200, { ok: true, snapshot: emojiSnapshot() });
});

/* ---------- 涂鸦墙（5 张固定画布，不是图层；全站共用，已过审账号都能画） ----------
 * 每张 3840×2160（4K），按 cv=0..4 区分；每条笔画都带 cv，前端只画当前那张。
 * 服务端不裁剪、不合成位图。每一笔记着是谁画的（u）和属于哪一次落笔（g），
 * 于是 Ctrl+Z 只撤自己那一次落笔。颜色放开：任意 #rrggbb。 */
const BOARD_N = 5;
const BOARD_W = 3840, BOARD_H = 2160;
const BOARD_PAD = 64;             // 允许笔尖溢出画布边缘一点点，别把贴边的笔画砍掉
const CANVAS_LIMIT = 200000;      // 仅作请求体兜底夹紧
function canvasBoard(v) {
  const n = Math.round(Number(v) || 0);
  if (!Number.isInteger(n) || n < 0 || n >= BOARD_N) throw httpError(400, '画布编号不对。');
  return n;
}
function canvasClampX(x) { return Math.max(-BOARD_PAD, Math.min(BOARD_W + BOARD_PAD, Math.round(x))); }
function canvasClampY(y) { return Math.max(-BOARD_PAD, Math.min(BOARD_H + BOARD_PAD, Math.round(y))); }
const CANVAS_MAX_PTS = 400;       // 单次提交的点数上限
const CANVAS_MAX_W = 1024;        // 线宽 / 笔刷直径上限（PS 笔刷里有几百 px 的大笔）
const CANVAS_G_MAX = 40;          // 落笔标记长度上限
const CANVAS_MAX_SEL_PTS = 3000;  // 选区裁剪多边形的总点数上限
const CANVAS_MAX_SEL_POLYS = 64;  // 选区裁剪多边形的个数上限
const CANVAS_FILE = path.join(DATA, 'canvas.json');
const CANVAS_COLOR_RE = /^#[0-9a-f]{6}$/;
const CANVAS_DIR = 'canvas';                  // 油漆桶填充位图存放目录（files/canvas）
const CANVAS_MAX_PATCH = 4096;                // 一次填充 / 自由变换最多 4096×4096（够覆盖整张 4K 画布）
const CANVAS_MAX_PATCH_BYTES = 32 * 1024 * 1024;

/* 笔画独立成文件：画得再多也不会把主库 db.json 拖慢 */
const CANVAS = { seq: 0, strokes: [] };

/* 返回 true 表示主库里有旧字段要清掉 */
function loadCanvas() {
  try {
    if (fs.existsSync(CANVAS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(CANVAS_FILE, 'utf8'));
      if (raw && Array.isArray(raw.strokes)) {
        CANVAS.strokes = raw.strokes;
        CANVAS.seq = Math.max(
          Number(raw.seq) || 0,
          raw.strokes.reduce((mx, s) => Math.max(mx, Number(s.seq) || 0), 0)
        );
      }
    }
  } catch (err) {
    console.error('[canvas] 读取失败，按空墙启动:', err.message);
  }
  let dirty = false;
  for (const k of ['canvasStrokes', 'canvasSnapshot', 'canvasSeq']) {
    if (k in DB) { delete DB[k]; dirty = true; }
  }
  return dirty;
}

let canvasSaveTimer = null;
let canvasSaveQueue = Promise.resolve();
function saveCanvasNow() {
  canvasSaveQueue = canvasSaveQueue.then(async () => {
    const tmp = CANVAS_FILE + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(CANVAS), 'utf8');
    await fsp.rename(tmp, CANVAS_FILE);
  }).catch(err => console.error('[canvas] 保存失败:', err.message));
  return canvasSaveQueue;
}
/* 笔画提交很频繁，写盘压成 5 秒最多一次 */
function saveCanvasSoon() {
  if (canvasSaveTimer) return;
  canvasSaveTimer = setTimeout(() => { canvasSaveTimer = null; saveCanvasNow(); }, 5000);
  if (canvasSaveTimer.unref) canvasSaveTimer.unref();
}
/* 进程被 pm2 重启前，把还没落盘的笔画同步写下去 */
function flushCanvasSync() {
  try {
    fs.writeFileSync(CANVAS_FILE + '.tmp', JSON.stringify(CANVAS));
    fs.renameSync(CANVAS_FILE + '.tmp', CANVAS_FILE);
  } catch (err) { console.error('[canvas] 退出前保存失败:', err.message); }
}
process.on('SIGINT', () => { flushCanvasSync(); flushDbSync(); process.exit(0); });
process.on('SIGTERM', () => { flushCanvasSync(); flushDbSync(); process.exit(0); });

function canvasEditor(req) {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核通过后才能在涂鸦墙上画画。');
  return u;
}
/* 读 PNG 头拿宽高（IHDR） */
function pngSize(buf) {
  if (!buf || buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}
async function saveCanvasFile(buf, ext) {
  const dir = path.join(FILES, CANVAS_DIR);
  await fsp.mkdir(dir, { recursive: true });
  const name = 'fill-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex') + '.' + ext;
  await fsp.writeFile(path.join(dir, name), buf);
  return '/files/' + CANVAS_DIR + '/' + name;
}

function canvasColor(v) {
  const c = String(v == null ? '' : v).trim().toLowerCase();
  if (!CANVAS_COLOR_RE.test(c)) throw httpError(400, '颜色格式不对。');
  return c;
}

/* 选区裁剪：笔画只落在这些多边形里面（选区内作画用）。
   点数有上限，免得有人塞爆；坐标同样夹在安全边界内。 */
function canvasPolys(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  let total = 0;
  for (const poly of v) {
    if (!Array.isArray(poly) || poly.length < 3) continue;
    const pts = [];
    for (const p of poly) {
      if (!Array.isArray(p)) continue;
      const x = Math.round(Number(p[0])), y = Math.round(Number(p[1]));
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      pts.push([
        Math.max(-CANVAS_LIMIT, Math.min(CANVAS_LIMIT, x)),
        Math.max(-CANVAS_LIMIT, Math.min(CANVAS_LIMIT, y))
      ]);
      if (++total > CANVAS_MAX_SEL_PTS) throw httpError(400, '选区太复杂了。');
    }
    if (pts.length >= 3) out.push(pts);
    if (out.length > CANVAS_MAX_SEL_POLYS) throw httpError(400, '选区太复杂了。');
  }
  return out.length ? out : null;
}

/* ---------- 涂鸦墙接口 ---------- */
/* 整墙读取；带 ?since=序号 时只回之后的笔画（断线重连补增量用） */
route('GET', /^\/api\/canvas$/, async (req, res, m, url) => {
  const since = Number(url.searchParams.get('since')) || 0;
  const cvRaw = url.searchParams.get('cv');
  const cv = cvRaw == null ? null : canvasBoard(cvRaw);
  const u = sessionUser(req);
  sendJSON(res, 200, {
    boards: BOARD_N, boardW: BOARD_W, boardH: BOARD_H,
    limit: CANVAS_LIMIT,
    maxW: CANVAS_MAX_W,
    seq: CANVAS.seq,
    strokes: CANVAS.strokes.filter(s => !s.d && s.seq > since && (cv == null || (s.cv || 0) === cv)),
    canEdit: !!(u && u.status === 'approved'),
    me: u ? u.id : null
  });
});

/* 提交一批笔画：颜色、粗细、是否橡皮都由前端给，服务端只做校验与夹紧 */
route('POST', /^\/api\/canvas\/stroke$/, async (req, res) => {
  const u = canvasEditor(req);
  const b = await readJSON(req);
  const g = String(b.g || '').slice(0, CANVAS_G_MAX);
  if (!g) throw httpError(400, '缺少落笔标记。');
  const cv = canvasBoard(b.cv);
  const c = canvasColor(b.c);
  const w = Math.max(1, Math.min(CANVAS_MAX_W, Math.round(Number(b.w) || 6)));
  /* 笔刷类型（钢笔/铅笔/马克笔/水彩/喷枪/蜡笔）、浓度、硬度：都只是参数，画法由前端负责 */
  const brush = String(b.b || 'pen').replace(/[^a-z0-9]/gi, '').slice(0, 16) || 'pen';
  const o = Math.max(0.05, Math.min(1, Number(b.o) || 1));
  const hard = Math.max(0, Math.min(1, b.h == null ? 1 : (Number(b.h) || 0)));
  const pts = Array.isArray(b.pts) ? b.pts : [];
  if (!pts.length || pts.length > CANVAS_MAX_PTS) throw httpError(400, '这一批的点数不对。');
  const out = [];
  for (const p of pts) {
    if (!Array.isArray(p)) continue;
    const x = Math.round(Number(p[0])), y = Math.round(Number(p[1]));
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out.push([canvasClampX(x), canvasClampY(y)]);
  }
  if (!out.length) throw httpError(400, '这一批笔画是空的。');
  /* k：这一批开始时笔已经走过的长度。印章式笔刷（PS 笔刷）靠它保证所有人重放出来的印章位置一致 */
  const k = Math.max(0, Math.min(1e9, Number(b.k) || 0));
  /* s：选区裁剪多边形。一次落笔只在第一批带上，之后的批次自动继承，省得每批都传一遍 */
  let clip = canvasPolys(b.s);
  if (!clip && b.s === undefined) {
    for (let i = CANVAS.strokes.length - 1, n = 0; i >= 0 && n < 200; i--, n++) {
      const prev = CANVAS.strokes[i];
      if (prev.g === g && prev.s) { clip = prev.s; break; }
    }
  }
  const stroke = { seq: ++CANVAS.seq, cv, g, u: u.id, c, w, b: brush, o: o, h: hard, p: out };
  if (k) stroke.k = k;
  if (b.e) stroke.e = 1;
  if (clip) stroke.s = clip;
  CANVAS.strokes.push(stroke);
  saveCanvasSoon();
  broadcast('canvas', stroke);
  sendJSON(res, 200, { ok: true, seq: stroke.seq, g });
});

/* 油漆桶填充：客户端把填好的那一块位图交回来（只含被填的像素，其余透明），
 * 服务端存成文件并当成一条记录进笔画表，于是它同样能撤回、能重做、能被所有人同步看到。 */
route('POST', /^\/api\/canvas\/patch$/, async (req, res) => {
  const u = canvasEditor(req);
  const b = await readJSON(req);
  const g = String(b.g || '').slice(0, CANVAS_G_MAX);
  if (!g) throw httpError(400, '缺少落笔标记。');
  const cv = canvasBoard(b.cv);
  /* 自由变换「抬起」后把原位置清空：按多边形清，选区外面的一点不动 */
  if (b.t === 'c') {
    const s = canvasPolys(b.s);
    if (!s) throw httpError(400, '清空范围不对。');
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const poly of s) {
      for (const p of poly) {
        if (p[0] < x0) x0 = p[0];
        if (p[0] > x1) x1 = p[0];
        if (p[1] < y0) y0 = p[1];
        if (p[1] > y1) y1 = p[1];
      }
    }
    const rec = { seq: ++CANVAS.seq, cv, g, u: u.id, t: 'c', s, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    CANVAS.strokes.push(rec);
    saveCanvasSoon();
    broadcast('canvas', rec);
    sendJSON(res, 200, { ok: true, seq: rec.seq, g });
    return;
  }
  const x = Math.round(Number(b.x)), y = Math.round(Number(b.y));
  const w = Math.round(Number(b.w)), h = Math.round(Number(b.h));
  if (!Number.isFinite(x) || !Number.isFinite(y) || !(w > 0) || !(h > 0)) {
    throw httpError(400, '填充范围不对。');
  }
  if (w > CANVAS_MAX_PATCH || h > CANVAS_MAX_PATCH) {
    throw httpError(400, '一次最多填 ' + CANVAS_MAX_PATCH + '×' + CANVAS_MAX_PATCH + '。');
  }
  if (String(b.dataUrl || '').length > CANVAS_MAX_PATCH_BYTES * 1.4) throw httpError(400, '填充图太大。');
  const { buf, ext } = await decodeUpload(b.dataUrl);
  if (buf.length > CANVAS_MAX_PATCH_BYTES) throw httpError(400, '填充图太大。');
  const size = ext === 'webp' ? webpSize(buf) : pngSize(buf);
  if (!size || size.w !== w || size.h !== h) throw httpError(400, '填充图尺寸和声明的不一致。');
  const url = await saveCanvasFile(buf, ext);
  const rec = { seq: ++CANVAS.seq, cv, g, u: u.id, t: 'i', x, y, w, h, f: url };
  CANVAS.strokes.push(rec);
  saveCanvasSoon();
  broadcast('canvas', rec);
  sendJSON(res, 200, { ok: true, seq: rec.seq, g, f: url });
});

/* 远端光标：只广播不落盘，让别人看到你在哪、用的什么颜色（茶绘那种「看见对方在画」的体验） */
route('POST', /^\/api\/canvas\/cursor$/, async (req, res) => {
  const u = canvasEditor(req);
  const b = await readJSON(req);
  const x = Math.round(Number(b.x)), y = Math.round(Number(b.y));
  broadcast('canvasCursor', {
    cv: canvasBoard(b.cv),
    u: u.id,
    n: String(u.nickname || '').slice(0, 24),
    a: u.banned ? BANNED_AVATAR : (u.avatar || null),
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
    c: String(b.c || '#000000').slice(0, 9),
    w: Math.max(1, Math.min(CANVAS_MAX_W, Math.round(Number(b.w) || 6))),
    off: !!b.off
  });
  sendJSON(res, 200, { ok: true });
});

/* 撤回：只撤自己那一次落笔（服务端真的删掉并广播，所有人同步看到） */
route('POST', /^\/api\/canvas\/undo$/, async (req, res) => {
  const u = canvasEditor(req);
  const b = await readJSON(req);
  const g = String(b.g || '');
  const cv = canvasBoard(b.cv);
  const mine = CANVAS.strokes.filter(s => s.g === g && s.u === u.id && (s.cv || 0) === cv && !s.d);
  if (!mine.length) throw httpError(404, '这一笔已经不在墙上了。');
  for (const s of mine) s.d = 1;
  saveCanvasSoon();
  const seqs = mine.map(s => s.seq);
  broadcast('canvasUndo', { g, u: u.id, seqs });
  sendJSON(res, 200, { ok: true, g, seqs });
});

/* 重做：把刚撤回的那一次落笔放回墙上 */
route('POST', /^\/api\/canvas\/redo$/, async (req, res) => {
  const u = canvasEditor(req);
  const b = await readJSON(req);
  const g = String(b.g || '');
  const cv = canvasBoard(b.cv);
  const mine = CANVAS.strokes.filter(s => s.g === g && s.u === u.id && (s.cv || 0) === cv && s.d);
  if (!mine.length) throw httpError(404, '这一笔撤不回来了。');
  for (const s of mine) delete s.d;
  saveCanvasSoon();
  broadcast('canvasRedo', { g, u: u.id, strokes: mine });
  sendJSON(res, 200, { ok: true, g, strokes: mine });
});

route('GET', /^\/api\/events$/, async (req, res, m, url) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no'
  });
  res.write('retry: 3000\n\n');
  /* 记录这条连接属于谁，用于在线人数统计（未登入按访客计一次） */
  const su = sessionUser(req);
  res.__online = su ? { uid: su.id, nickname: su.nickname } : null;
  /* wolf.html 专用连接：房间在场状态只认这条连接，关页即离开 */
  if (url.searchParams.get('wolf') === '1' && su && su.status === 'approved') {
    res.__wolfUid = su.id;
    wolfPresenceOpen(su.id);
  }
  /* soup.html 专用连接：海龟汤在场只认这条连接，关页即离开 */
  if (url.searchParams.get('soup') === '1' && su && su.status === 'approved') {
    res.__soupUid = su.id;
    soupPresenceOpen(su.id);
  }
  /* spy.html 专用连接：谁是卧底在场只认这条连接，关页即离开 */
  if (url.searchParams.get('spy') === '1' && su && su.status === 'approved') {
    res.__spyUid = su.id;
    spyPresenceOpen(su.id);
  }
  /* bar.html 专用连接：酒吧在场只认这条连接，关页即离开 */
  if (url.searchParams.get('bar') === '1' && su && su.status === 'approved') {
    res.__barUid = su.id;
    barGame.watcherOpen(su.id);
  }
  sseClients.add(res);
  res.write('event: online\ndata: ' + JSON.stringify(onlineSnapshot()) + '\n\n');
  req.on('close', () => {
    sseClients.delete(res);
    if (res.__wolfUid) wolfPresenceClose(res.__wolfUid);
    if (res.__soupUid) soupPresenceClose(res.__soupUid);
    if (res.__spyUid) spyPresenceClose(res.__spyUid);
    if (res.__barUid) barGame.watcherClose(res.__barUid);
    broadcastOnline();
  });
  broadcastOnline();
});

/* 用户自助修改自己的头像 / 立绘 / 设卡 */
route('POST', /^\/api\/me\/image$/, async (req, res) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  const b = await readJSON(req);
  const slot = SLOT_DIR.users[b.slot] ? b.slot : null;
  if (!slot) throw httpError(400, '不支持的图片位置。');
  const { buf, ext } = await decodeUpload(b.dataUrl);
  const dir = SLOT_DIR.users[slot];
  await fsp.mkdir(path.join(FILES, dir), { recursive: true });
  const name = u.id + '.' + ext;
  for (const e of ['png', 'jpg', 'webp']) {
    if (e === ext) continue;
    const old = path.join(FILES, dir, u.id + '.' + e);
    if (fs.existsSync(old)) { try { await fsp.unlink(old); } catch {} }
  }
  await fsp.writeFile(path.join(FILES, dir, name), buf);
  u[slot] = verUrl('/files/' + dir + '/' + name);
  save();
  broadcast('user', publicUser(u));
  sendJSON(res, 200, { ok: true, url: u[slot], user: fullUser(u) });
});

/* ---------- 管理员 ---------- */
function needAdmin(req) { if (!isAdmin(req)) throw httpError(401, '需要管理员登入。'); }

route('POST', /^\/api\/admin\/login$/, async (req, res) => {
  const b = await readJSON(req);
  const username = requireText(b.username, 40, '账号');
  const password = String(b.password == null ? '' : b.password);
  if (username !== DB.config.adminUser || hashPass(password, DB.config.salt) !== DB.config.adminPassHash) {
    throw httpError(403, '管理员账号或密码错误。');
  }
  const token = crypto.randomBytes(24).toString('hex');
  DB.sessions[token] = { admin: true };
  save();
  setCookie(res, 'ff_admin', token, { maxAge: 60 * 60 * 12 });
  sendJSON(res, 200, { ok: true });
});

route('POST', /^\/api\/admin\/logout$/, async (req, res) => {
  const token = cookies(req).ff_admin;
  if (token) { delete DB.sessions[token]; save(); }
  clearCookie(res, 'ff_admin');
  sendJSON(res, 200, { ok: true });
});

route('GET', /^\/api\/admin\/overview$/, async (req, res) => {
  needAdmin(req);
  sendJSON(res, 200, {
    counts: {
      users: DB.users.length,
      pendingUsers: DB.users.filter(u => u.status === 'pending').length,
      posts: DB.posts.length,
      pendingPosts: DB.posts.filter(p => p.status === 'pending').length,
      messages: DB.messages.length,
      channels: (DB.channels || []).length,
      threads: (DB.threads || []).filter(t => !t.deleted).length
    },
    users: DB.users.slice().reverse().map(fullUser),
    posts: DB.posts.slice().reverse().map(publicPost),
    messages: DB.messages.slice(-80).reverse(),
    chatArchives: chatArchives().map(archiveSummary),
    config: {
      adminUser: DB.config.adminUser,
      autoApproveUsers: !!DB.config.autoApproveUsers,
      autoApprovePosts: !!DB.config.autoApprovePosts,
      motd: DB.config.motd || ''
    }
  });
});

route('POST', /^\/api\/admin\/users\/([a-z0-9]+)\/(approve|reject|delete)$/, async (req, res, m) => {
  needAdmin(req);
  const u = DB.users.find(x => x.id === m[1]);
  if (!u) throw httpError(404, '未找到该用户。');
  if (m[2] === 'delete') {
    DB.users = DB.users.filter(x => x.id !== u.id);
    for (const [token, s] of Object.entries(DB.sessions)) if (s.userId === u.id) delete DB.sessions[token];
    addMessage('system', { text: '管理员移除了账号「' + u.nickname + '」。' });
  } else {
    u.status = m[2] === 'approve' ? 'approved' : 'rejected';
    if (u.status === 'approved') addMessage('system', { text: '「' + u.nickname + '」通过审核，加入怪啖论坛。' });
  }
  save();
  broadcast('user', publicUser(u));
  sendJSON(res, 200, { ok: true, user: fullUser(u) });
});

route('POST', /^\/api\/admin\/posts\/([a-z0-9]+)\/(approve|reject|delete|toggleClosed)$/, async (req, res, m) => {
  needAdmin(req);
  const p = DB.posts.find(x => x.id === m[1]);
  if (!p) throw httpError(404, '未找到该怪谈。');
  if (m[2] === 'delete') {
    DB.posts = DB.posts.filter(x => x.id !== p.id);
    addMessage('system', { text: '管理员移除了怪谈《' + p.name + '》。' });
  } else if (m[2] === 'toggleClosed') {
    p.closed = !p.closed;
  } else {
    p.status = m[2] === 'approve' ? 'approved' : 'rejected';
    if (p.status === 'approved') addMessage('system', { text: '「' + p.author + '」投稿的新怪谈《' + p.name + '》通过审核，已放入怪谈档案。' });
  }
  save();
  broadcast('post', publicPost(p));
  sendJSON(res, 200, { ok: true, post: publicPost(p) });
});

route('POST', /^\/api\/admin\/messages\/(\d+)\/delete$/, async (req, res, m) => {
  needAdmin(req);
  let b = {};
  try { b = await readJSON(req); } catch {}
  const mode = b.mode === 'trace' ? 'trace' : 'purge';
  const id = Number(m[1]);
  const msg = DB.messages.find(x => x.id === id);
  if (!msg) throw httpError(404, '未找到该消息。');
  if (mode === 'trace') {
    // 带痕：保留说话人(kind/nickname/userId/avatar/ts)，仅替换内容并显示红字标记
    msg.adminDeleted = true;
    msg.text = '【管理员已删除】';
    save();
    broadcast('messageUpdate', msg);
    sendJSON(res, 200, { ok: true, mode });
    return;
  }
  // 无痕：整条移除
  DB.messages = DB.messages.filter(x => x.id !== id);
  save();
  broadcast('messageDelete', { id });
  sendJSON(res, 200, { ok: true, mode });
});

route('POST', /^\/api\/admin\/announce$/, async (req, res) => {
  needAdmin(req);
  const b = await readJSON(req);
  const body = requireText(b.text, 500, '公告');
  const msg = addMessage('system', { nickname: '论坛管理', text: body });
  sendJSON(res, 200, msg);
});

route('GET', /^\/api\/admin\/config$/, async (req, res) => {
  needAdmin(req);
  sendJSON(res, 200, {
    adminUser: DB.config.adminUser,
    autoApproveUsers: !!DB.config.autoApproveUsers,
    autoApprovePosts: !!DB.config.autoApprovePosts,
    motd: DB.config.motd || ''
  });
});

route('POST', /^\/api\/admin\/config$/, async (req, res) => {
  needAdmin(req);
  const b = await readJSON(req);
  if ('autoApproveUsers' in b) DB.config.autoApproveUsers = !!b.autoApproveUsers;
  if ('autoApprovePosts' in b) DB.config.autoApprovePosts = !!b.autoApprovePosts;
  if ('motd' in b) DB.config.motd = text(b.motd, 300, '公告栏文字');
  save();
  broadcast('config', { motd: DB.config.motd || '' });
  sendJSON(res, 200, { ok: true });
});

/* ---------- 档案修改：打码编辑器 / 打码保护 / 文字编辑 ---------- */
const SLOT_DIR = {
  users: { avatar: 'avatars', portrait: 'portraits', card: 'cards' },
  posts: { portrait: 'post-images', card: 'post-cards' }
};
function recordOf(kind, id) {
  const list = kind === 'users' ? DB.users : DB.posts;
  return list.find(x => x.id === id);
}
function origPathOf(filePath) {
  const ext = path.extname(filePath);
  return filePath.slice(0, -ext.length) + '.orig' + ext;
}
async function dataUrlOf(filePath) {
  const buf = await fsp.readFile(filePath);
  const ext = path.extname(filePath).slice(1);
  const mime = ext === 'jpg' ? 'image/jpeg' : 'image/' + ext;
  return 'data:' + mime + ';base64,' + buf.toString('base64');
}

route('POST', /^\/api\/admin\/image$/, async (req, res) => {
  needAdmin(req);
  const b = await readJSON(req);
  const kind = b.kind === 'posts' ? 'posts' : 'users';
  const slot = SLOT_DIR[kind][b.slot] ? b.slot : null;
  if (!slot) throw httpError(400, '不支持的图片位置。');
  const rec = recordOf(kind, requireText(b.id, 40, '档案'));
  if (!rec) throw httpError(404, '未找到该档案。');
  const dir = SLOT_DIR[kind][slot];
  const { buf, ext } = await decodeUpload(b.dataUrl);
  await fsp.mkdir(path.join(FILES, dir), { recursive: true });
  const oldUrl = rec[slot];
  let oldPath = null;
  if (oldUrl && oldUrl.startsWith('/files/')) oldPath = path.join(FILES, fileRel(oldUrl));
  if (oldPath && fs.existsSync(oldPath)) {
    const orig = origPathOf(oldPath);
    if (!fs.existsSync(orig)) await fsp.copyFile(oldPath, orig); // 保留原始备份
  }
  // 清掉同 id 的其他扩展名旧文件（不动 .orig 备份）
  for (const e of ['png', 'jpg', 'webp']) {
    if (e === ext) continue;
    const old = path.join(FILES, dir, rec.id + '.' + e);
    if (fs.existsSync(old)) { try { await fsp.unlink(old); } catch {} }
  }
  const name = rec.id + '.' + ext;
  await fsp.writeFile(path.join(FILES, dir, name), buf);
  rec[slot] = verUrl('/files/' + dir + '/' + name);
  save();
  broadcast(kind === 'users' ? 'user' : 'post', kind === 'users' ? publicUser(rec) : publicPost(rec));
  sendJSON(res, 200, { ok: true, url: rec[slot] });
});

/* 投稿人上传自己档案的卡面 / 形象图（新增：投稿人编辑档案）
 * 权限同 canEditPost；只认 posts 的 card / portrait，不动署名/设主/打码。
 * 沿用后台图片逻辑：保留 .orig 原始备份、换扩展名清旧文件、verUrl 破缓存。 */
route('POST', /^\/api\/posts\/([a-z0-9]+)\/image$/, async (req, res, m) => {
  const u = sessionUser(req);
  if (!u) throw httpError(401, '请先登入怪啖论坛。');
  if (u.status !== 'approved') throw httpError(403, '账号审核中，通过审核后即可编辑档案。');
  const p = DB.posts.find(x => x.id === m[1]);
  if (!p) throw httpError(404, '未找到该怪谈档案。');
  if (!canEditPost(req, p)) throw httpError(403, '只有该档案的投稿人本人可以编辑。');
  const b = await readJSON(req);
  const slot = (b.slot === 'card' || b.slot === 'portrait') ? b.slot : null;
  if (!slot) throw httpError(400, '不支持的图片位置，仅可上传卡面或形象。');
  const dir = SLOT_DIR.posts[slot];
  const { buf, ext } = await decodeUpload(b.dataUrl);
  await fsp.mkdir(path.join(FILES, dir), { recursive: true });
  const oldUrl = p[slot];
  if (oldUrl && oldUrl.startsWith('/files/')) {
    const oldPath = path.join(FILES, fileRel(oldUrl));
    if (fs.existsSync(oldPath)) {
      const orig = origPathOf(oldPath);
      if (!fs.existsSync(orig)) await fsp.copyFile(oldPath, orig);
    }
  }
  for (const e of ['png', 'jpg', 'webp']) {
    if (e === ext) continue;
    const old = path.join(FILES, dir, p.id + '.' + e);
    if (fs.existsSync(old)) { try { await fsp.unlink(old); } catch {} }
  }
  const name = p.id + '.' + ext;
  await fsp.writeFile(path.join(FILES, dir, name), buf);
  p[slot] = verUrl('/files/' + dir + '/' + name);
  p.editedAt = Date.now();
  save();
  broadcast('post', publicPost(p));
  sendJSON(res, 200, { ok: true, url: p[slot] });
});

route('GET', /^\/api\/admin\/image$/, async (req, res, m, url) => {
  needAdmin(req);
  const file = url.searchParams.get('file') || '';
  if (!/^\/files\/(avatars|portraits|cards|post-images|post-cards)\/[a-z0-9]+\.(png|jpg|webp)(\?v=\d+)?$/.test(file)) throw httpError(400, '文件路径不合法。');
  const filePath = path.join(FILES, fileRel(file));
  const target = url.searchParams.get('orig') === '1' ? origPathOf(filePath) : filePath;
  if (!fs.existsSync(target)) throw httpError(404, '没有该文件（或没有原始备份）。');
  sendJSON(res, 200, { dataUrl: await dataUrlOf(target) });
});

route('POST', /^\/api\/admin\/mask$/, async (req, res) => {
  needAdmin(req);
  const b = await readJSON(req);
  const kind = b.kind === 'posts' ? 'posts' : 'users';
  if (!SLOT_DIR[kind][b.slot]) throw httpError(400, '不支持的图片位置。');
  const rec = recordOf(kind, requireText(b.id, 40, '档案'));
  if (!rec) throw httpError(404, '未找到该档案。');
  rec.masked = rec.masked || {};
  rec.masked[b.slot] = !!b.masked;
  save();
  broadcast(kind === 'users' ? 'user' : 'post', kind === 'users' ? publicUser(rec) : publicPost(rec));
  sendJSON(res, 200, { ok: true, masked: rec.masked });
});

/* 管理员保存用户 / 怪谈的黑方块打码坐标（新增：黑方块打码） */
route('POST', /^\/api\/admin\/masks$/, async (req, res) => {
  needAdmin(req);
  const b = await readJSON(req);
  const kind = b.kind === 'posts' ? 'posts' : 'users';
  const rec = recordOf(kind, requireText(b.id, 40, '档案'));
  if (!rec) throw httpError(404, '未找到该档案。');
  rec.masks = normMasks(b.masks);
  save();
  broadcast(kind === 'users' ? 'user' : 'post', kind === 'users' ? publicUser(rec) : publicPost(rec));
  sendJSON(res, 200, { ok: true, masks: rec.masks || {} });
});

route('POST', /^\/api\/admin\/users\/([a-z0-9]+)\/edit$/, async (req, res, m) => {
  needAdmin(req);
  const u = DB.users.find(x => x.id === m[1]);
  if (!u) throw httpError(404, '未找到该用户。');
  const b = await readJSON(req);
  const p = b.public || {}, a = b.archive || {};
  if ('nickname' in b && b.nickname !== u.nickname) {
    u.nickname = checkNicknameAvailable(b.nickname, u.id);
  }
  /* 禁封开关：未提交的旧页面不会误解除禁封（新增：禁封功能） */
  if ('banned' in b) applyUserBan(u, b.banned === true);
  u.public = {
    gender: text(p.gender, 12, '公开性别') || '保密',
    age: text(p.age, 4, '公开年龄'),
    signature: text(p.signature, 60, '个性签名'),
    intro: text(p.intro, 180, '个人简介')
  };
  /* 字段级合并：未提交的字段保留原值（防止旧页面/空档案载荷清空真实档案） */
  const prevArchive = u.archive || {};
  u.archive = {
    realName: text('realName' in a ? a.realName : (prevArchive.realName || ''), 24, '姓名'), realGender: text('realGender' in a ? a.realGender : (prevArchive.realGender || ''), 12, '性别'),
    realAge: text('realAge' in a ? a.realAge : (prevArchive.realAge || ''), 12, '年龄'), species: text('species' in a ? a.species : (prevArchive.species || ''), 24, '种族'),
    height: text('height' in a ? a.height : (prevArchive.height || ''), 12, '身高'), history: text('history' in a ? a.history : (prevArchive.history || ''), 1000, '人物设定')
  };
  save();
  broadcast('user', publicUser(u));
  sendJSON(res, 200, { ok: true, user: fullUser(u) });
});

route('POST', /^\/api\/admin\/posts\/([a-z0-9]+)\/edit$/, async (req, res, m) => {
  needAdmin(req);
  const p = DB.posts.find(x => x.id === m[1]);
  if (!p) throw httpError(404, '未找到该怪谈。');
  const b = await readJSON(req);
  /* 归属修正：投稿玩家（authorId，null/空串=匿名）与设主（owner 文本） */
  if ('authorId' in b) {
    if (b.authorId === null || b.authorId === '') {
      p.authorId = null;
      p.author = '匿名';
    } else {
      const au = DB.users.find(x => x.id === b.authorId);
      if (!au) throw httpError(404, '未找到该投稿玩家账号。');
      p.authorId = au.id;
      p.author = au.nickname;
    }
  }
  if ('owner' in b) p.owner = text(b.owner, 24, '设主') || null;
  p.name = requireText(b.name, 60, '怪谈名称');
  p.area = requireText(b.area, 160, '怪谈影响范围');
  p.mechanism = text(b.mechanism, 300, '怪谈机制');
  p.countermeasures = text(b.countermeasures, 300, '怪谈对策');
  if (b.type === 'puzzle' || b.type === 'combat') p.type = b.type;
  if (b.sharing === 'yes' || b.sharing === 'no') { p.sharing = b.sharing; p.closed = b.sharing === 'no'; }
  save();
  broadcast('post', publicPost(p));
  sendJSON(res, 200, { ok: true, post: publicPost(p) });
});

/* ---------- 频道 / 帖子 / 公告 / 搜索 / 站内消息 扩展 ---------- */
const forum = installForum({
  DB, save, route, broadcast, saveImage, addMessage,
  sessionUser, isAdmin, isAdminRole, isNoProfileUser, needAdmin,
  httpError, sendJSON, readJSON, text, requireText, uid,
  FILES, path, fs, fsp, getVisits: todayVisits, unlockAchievement
});

require('./server-wenda')({ DB, save, route, sessionUser, isAdmin, httpError, sendJSON, readJSON, requireText, uid });
require('./server-petri')({ DB, save, route, sessionUser, httpError, sendJSON, readJSON, userGrowth, isNoProfileUser });

/* ---------- 调查委托（重要委托 / 普通委托 + 异轨投票） ---------- */
const quests = installQuests({
  DB, save, route, broadcast, sessionUser, isAdmin,
  httpError, sendJSON, readJSON, text, requireText, uid, saveImage, verUrl,
  mentionMeta: forum.mentionMeta,
  unlockAchievement,
  removeFile: async url => {
    const rel = fileRel(url);
    if (!rel) return;
    try { await fsp.unlink(path.join(FILES, rel)); } catch {}
  },
  bodyLimit: QUEST_BODY_LIMIT
});

/* ---------- 工具4「缺德地图」数据接口（页面 site/map.html） ---------- */
const mapTool = installMap({ route, sendJSON, httpError, DATA, path, fs });

/* ---------- root 服务器监控（独立于 admin，页面 site/root.html） ---------- */
const rootMon = installRoot({
  DB, save, route, cookies, setCookie, clearCookie,
  httpError, sendJSON, readJSON, hashPass,
  DATA, SITE, path, fs, fsp, os, crypto, execFile, sseClients
});

/* ---------- GR4VES 音像店（页面 /music，上传/删除/流式播放，见 server-music.js） ---------- */
const musicStore = installMusic({
  DB, route, sessionUser, isAdmin,
  httpError, sendJSON, readJSON,
  DATA, SITE, path, fs, fsp,
});

/* ---------- 酒吧「酒诡」双人 PVP（页面 /bar.html，见 server-bar.js） ---------- */
const barGame = installBar({
  DB, save, DATA, route, sessionUser, httpError, sendJSON, readJSON, broadcastTo,
  milkySendGroup, unlockAchievement,
});
void barGame;

/* ---------- 猫薄荷糖店（消消乐，页面 /candy.html，见 server-candy.js） ---------- */
const candyGame = installCandy({
  DB, route, sessionUser, httpError, sendJSON, readJSON, DATA, path, fs, fsp, broadcast,
  unlockAchievement
});
void candyGame;

/* ---------- 大体积单文件应用（/apps/） ----------
 * 这些是自包含的单页应用（几十 MB，字体图片全内嵌），与普通站点资源不同：
 *  - 版本固定 → 允许长期强缓存（链接带 ?v= 版本号）
 *  - 同目录预生成 .html.gz → 客户端支持时直接发压缩包，避免每次现压
 *  - 不做 ETag 注入/埋点，直接流式输出
 */
async function serveAppFile(req, res, filePath) {
  let stat;
  try { stat = await fsp.stat(filePath); } catch { return notFoundPage(req, res); }
  if (stat.isDirectory()) return notFound(res);
  const ext = path.extname(filePath).toLowerCase();
  const gzPath = filePath + '.gz';
  const gzOk = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  let useGz = false, gzStat = null;
  if (gzOk) {
    try { const s = await fsp.stat(gzPath); if (s.isFile()) { gzStat = s; useGz = true; } } catch { /* 没有预压缩包就用原文件 */ }
  }
  const size = useGz ? gzStat.size : stat.size;
  const mtime = Math.floor((useGz ? gzStat : stat).mtimeMs);
  const etag = '"' + size.toString(36) + '-' + mtime.toString(36) + '"';
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'ETag': etag
  };
  if (useGz) headers['Content-Encoding'] = 'gzip';
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  headers['Content-Length'] = size;
  res.writeHead(200, headers);
  fs.createReadStream(useGz ? gzPath : filePath).pipe(res);
}

/* ---------- 圣诞贺卡 ----------
 * 独立存一份 xmas.json，不动 db.json。每张贺卡 = 一段话 + 至多一张图。
 * 规则：只能给「我关注的人」寄；贺卡常驻可拆（2026-12-25 起取消仅圣诞当天限制）；
 * 图片不走公开的 /files/，而是走下面的鉴权路由——只有收件人本人才吐字节，
 * 免得有人提前扒 URL 偷看。 */
const XMAS = { cards: [] };
const XMAS_FILE = path.join(DATA, 'xmas.json');
const XMAS_IMG_DIR = path.join(FILES, 'xmas');
const XMAS_TEXT_MAX = 800;                 // 贺卡文字上限
const XMAS_IMG_MAX = 8 * 1024 * 1024;      // 单张贺卡图片上限 8MB（前端会先压缩）
let xmasLoadP = null, xmasQueue = Promise.resolve();
function loadXmas() {
  if (!xmasLoadP) {
    xmasLoadP = (async () => {
      try {
        const j = JSON.parse(await fsp.readFile(XMAS_FILE, 'utf8'));
        XMAS.cards = Array.isArray(j.cards) ? j.cards : [];
      } catch { XMAS.cards = []; }
    })();
  }
  return xmasLoadP;
}
function saveXmas() {
  xmasQueue = xmasQueue.then(async () => {
    const tmp = XMAS_FILE + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(XMAS), 'utf8');
    await fsp.rename(tmp, XMAS_FILE);
  }).catch(err => console.error('[xmas] 保存失败:', err.message));
  return xmasQueue;
}
/* 圣诞节时间信息按北京时间（UTC+8）；贺卡自 2026-12-25 起常驻可拆，不再限制当天。
 * 测试用：设 FANTA_XMAS_NOW（毫秒时间戳）可伪造「现在」，生产不设即真实时间。 */
function xmasClock() {
  const now = process.env.FANTA_XMAS_NOW ? Number(process.env.FANTA_XMAS_NOW) : Date.now();
  const bj = new Date(now + 8 * 3600 * 1000);
  const y = bj.getUTCFullYear(), m = bj.getUTCMonth() + 1, d = bj.getUTCDate();
  const canOpen = true;
  const dayStart = Date.UTC(y, 11, 25) - 8 * 3600 * 1000;          // 今年 12/25 00:00（北京时间）
  const next = now > dayStart + 24 * 3600 * 1000
    ? Date.UTC(y + 1, 11, 25) - 8 * 3600 * 1000
    : dayStart;
  const p2 = n => String(n).padStart(2, '0');
  return {
    now, canOpen,
    date: y + '-' + p2(m) + '-' + p2(d),
    msToXmas: Math.max(0, next - now),
    xmasYear: new Date(next + 8 * 3600 * 1000).getUTCFullYear()
  };
}
function xmasUser(req) {
  const u = sessionUser(req);
  if (!u || u.status !== 'approved') throw httpError(403, '请先登入已过审账号。');
  return u;
}
function xmasAvatar(u) { return u ? (u.banned ? BANNED_AVATAR : (u.avatar || null)) : null; }
function xmasCount(toId) { let n = 0; for (const c of XMAS.cards) if (c.to === toId) n++; return n; }
function xmasCardImagePath(c) { return path.join(XMAS_IMG_DIR, c.id + '.' + c.img); }

/* 我关注的人 + 每个人收到了多少张 */
route('GET', /^\/api\/xmas\/overview$/, async (req, res) => {
  const me = xmasUser(req);
  await loadXmas();
  const following = (me.following || [])
    .map(id => DB.users.find(x => x.id === id))
    .filter(u => u && u.status === 'approved' && !u.banned && !isNoProfileUser(u))
    .map(u => ({ id: u.id, nickname: u.nickname, avatar: xmasAvatar(u), count: xmasCount(u.id) }));
  sendJSON(res, 200, {
    clock: xmasClock(),
    following,
    mine: xmasCount(me.id),
    me: { id: me.id, nickname: me.nickname, avatar: xmasAvatar(me) }
  });
});

/* 点进某个人：收到多少张贺卡。贺卡常驻可查，且只有本人能拿到信封列表。 */
route('GET', /^\/api\/xmas\/person$/, async (req, res, m, url) => {
  const me = xmasUser(req);
  await loadXmas();
  const id = String(url.searchParams.get('to') || '');
  const t = DB.users.find(x => x.id === id && x.status === 'approved' && !x.banned);
  if (!t) throw httpError(404, '没有这个人。');
  const clock = xmasClock();
  const isMe = t.id === me.id;
  const cards = XMAS.cards.filter(c => c.to === t.id);
  const list = (isMe && clock.canOpen)
    ? cards.map(c => {
        const from = DB.users.find(x => x.id === c.from);
        return { id: c.id, fromName: c.fromName, fromAvatar: xmasAvatar(from), hasImg: !!c.img, opened: !!c.openedAt, ts: c.ts };
      })
    : [];
  sendJSON(res, 200, {
    clock,
    person: { id: t.id, nickname: t.nickname, avatar: xmasAvatar(t) },
    count: cards.length,
    isMe,
    canWrite: !isMe && (me.following || []).includes(t.id),
    cards: list
  });
});

/* 寄一张贺卡：文字 + 至多一张图 */
route('POST', /^\/api\/xmas\/send$/, async (req, res) => {
  const me = xmasUser(req);
  await loadXmas();
  const b = await readJSON(req, 24 * 1024 * 1024);
  const t = DB.users.find(x => x.id === String(b.to || '') && x.status === 'approved' && !x.banned);
  if (!t) throw httpError(404, '没有这个人。');
  if (t.id === me.id) throw httpError(400, '不能给自己寄贺卡。');
  if (!(me.following || []).includes(t.id)) throw httpError(403, '只能给你关注的人寄贺卡。');
  const body = text(b.text, XMAS_TEXT_MAX, '贺卡内容');
  const hasImg = !!b.image;
  if (!body && !hasImg) throw httpError(400, '写点话，或者贴一张图吧。');
  const card = {
    id: uid(), to: t.id, from: me.id, fromName: me.nickname,
    text: body, img: null, ts: Date.now(), openedAt: null
  };
  if (hasImg) {
    const { buf, ext } = await decodeXmasImage(b.image);
    if (buf.length > XMAS_IMG_MAX) throw httpError(400, '图片太大（最多 8 MB）。');
    await fsp.mkdir(XMAS_IMG_DIR, { recursive: true });
    card.img = ext;
    await fsp.writeFile(xmasCardImagePath(card), buf);
  }
  XMAS.cards.push(card);
  await saveXmas();
  sendJSON(res, 200, { ok: true, id: card.id, count: xmasCount(t.id) });
});

/* 群发贺卡：一份内容寄给多个「我关注的人」，每人生成一张独立贺卡 */
route('POST', /^\/api\/xmas\/bulk$/, async (req, res) => {
  const me = xmasUser(req);
  await loadXmas();
  const b = await readJSON(req, 24 * 1024 * 1024);
  const body = text(b.text, XMAS_TEXT_MAX, '贺卡内容');
  const hasImg = !!b.image;
  if (!body && !hasImg) throw httpError(400, '写点话，或者贴一张图吧。');
  const ids = Array.isArray(b.to) ? [...new Set(b.to.map(x => String(x || '')))] : [];
  if (!ids.length) throw httpError(400, '先选几个要寄的人吧。');
  if (ids.length > 300) throw httpError(400, '一次最多群发给 300 人。');
  const following = new Set(me.following || []);
  const targets = [];
  for (const id of ids) {
    const t = DB.users.find(x => x.id === id && x.status === 'approved' && !x.banned);
    if (!t) throw httpError(404, '所选的人里有不存在的账号。');
    if (t.id === me.id) throw httpError(400, '不能给自己寄贺卡。');
    if (!following.has(t.id)) throw httpError(403, '只能给你关注的人寄贺卡。');
    targets.push(t);
  }
  let img = null, imgBuf = null;
  if (hasImg) {
    const dec = await decodeXmasImage(b.image);
    if (dec.buf.length > XMAS_IMG_MAX) throw httpError(400, '图片太大（最多 8 MB）。');
    img = dec.ext; imgBuf = dec.buf;
    await fsp.mkdir(XMAS_IMG_DIR, { recursive: true });
  }
  const now = Date.now();
  const cards = [];
  for (let i = 0; i < targets.length; i++) {
    const card = {
      id: uid() + i.toString(36), to: targets[i].id, from: me.id, fromName: me.nickname,
      text: body, img, ts: now + i, openedAt: null
    };
    if (imgBuf) await fsp.writeFile(xmasCardImagePath(card), imgBuf);
    cards.push(card);
  }
  XMAS.cards.push(...cards);
  await saveXmas();
  sendJSON(res, 200, { ok: true, sent: cards.length });
});

/* 拆开一张：必须是收件人本人 + 必须是圣诞节当天 */
route('POST', /^\/api\/xmas\/open$/, async (req, res) => {
  const me = xmasUser(req);
  await loadXmas();
  const b = await readJSON(req);
  const card = XMAS.cards.find(c => c.id === String(b.id || ''));
  if (!card || card.to !== me.id) throw httpError(404, '这张贺卡不是寄给你的。');
  if (!xmasClock().canOpen) throw httpError(403, '贺卡暂时不能拆。');
  if (!card.openedAt) { card.openedAt = Date.now(); await saveXmas(); }
  const from = DB.users.find(x => x.id === card.from);
  sendJSON(res, 200, {
    id: card.id, text: card.text, hasImg: !!card.img,
    imgUrl: card.img ? '/api/xmas/img/' + card.id : null,
    fromName: card.fromName, fromAvatar: xmasAvatar(from), ts: card.ts,
    reportTo: card.reportTo || null
  });
});

/* 贺卡图片：收件人本人 + 圣诞节当天才返回字节，no-store 免得被公共缓存留痕 */
route('GET', /^\/api\/xmas\/img\/([a-z0-9]+)$/, async (req, res, m) => {
  const me = xmasUser(req);
  await loadXmas();
  const card = XMAS.cards.find(c => c.id === m[1]);
  if (!card || card.to !== me.id || !card.img) throw httpError(404, '没有这张图。');
  if (!xmasClock().canOpen) throw httpError(403, '贺卡暂时不能拆。');
  let buf;
  try { buf = await fsp.readFile(xmasCardImagePath(card)); } catch { throw httpError(404, '图片不见了。'); }
  const ct = card.img === 'jpg' ? 'image/jpeg' : 'image/' + card.img;
  res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'no-store, private', 'Content-Length': buf.length });
  res.end(buf);
});

/* ---------- 匿名提问箱 ---------- */
const ASKBOX = { questions: [] };
const ASKBOX_FILE = path.join(DATA, 'askbox.json');
let askboxLoadP = null, askboxQueue = Promise.resolve();
function loadAskbox() {
  if (!askboxLoadP) askboxLoadP = fsp.readFile(ASKBOX_FILE, 'utf8').then(x => {
    const j = JSON.parse(x); ASKBOX.questions = Array.isArray(j.questions) ? j.questions : [];
  }).catch(() => { ASKBOX.questions = []; });
  return askboxLoadP;
}
function saveAskbox() {
  askboxQueue = askboxQueue.then(async () => {
    const tmp = ASKBOX_FILE + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(ASKBOX), 'utf8');
    await fsp.rename(tmp, ASKBOX_FILE);
  }).catch(err => console.error('[askbox] 保存失败:', err.message));
  return askboxQueue;
}
function askboxUser(req) {
  const u = sessionUser(req);
  if (!u || u.status !== 'approved') throw httpError(403, '请先登入已过审账号。');
  return u;
}
function followedUsers(u) {
  return (u.following || []).map(id => DB.users.find(x => x.id === id))
    .filter(x => x && x.status === 'approved' && !x.banned && !isNoProfileUser(x));
}
route('GET', /^\/api\/askbox\/overview$/, async (req, res) => {
  const me = askboxUser(req); await loadAskbox();
  const following = followedUsers(me).map(u => ({ id: u.id, nickname: u.nickname, avatar: xmasAvatar(u), count: ASKBOX.questions.filter(q => q.to === u.id).length }));
  sendJSON(res, 200, { following, mine: ASKBOX.questions.filter(q => q.from === me.id).length, received: ASKBOX.questions.filter(q => q.to === me.id).length, me: { id: me.id, nickname: me.nickname, avatar: xmasAvatar(me) } });
});
route('GET', /^\/api\/askbox\/person$/, async (req, res, m, url) => {
  const me = askboxUser(req); await loadAskbox();
  const id = String(url.searchParams.get('to') || '');
  const target = DB.users.find(u => u.id === id && u.status === 'approved' && !u.banned);
  if (!target) throw httpError(404, '没有这个人。');
  const questions = ASKBOX.questions.filter(q => q.to === id).map(q => ({ id: q.id, text: q.text, answer: q.answer || null, answeredAt: q.answeredAt || null }));
  sendJSON(res, 200, { person: { id, nickname: target.nickname, avatar: xmasAvatar(target) }, isMe: id === me.id, canAsk: id !== me.id && (me.following || []).includes(id), questions });
});
route('GET', /^\/api\/askbox\/mine$/, async (req, res) => {
  const me = askboxUser(req); await loadAskbox();
  const questions = ASKBOX.questions.filter(q => q.from === me.id).map(q => ({ id: q.id, text: q.text, answer: q.answer || null, answeredAt: q.answeredAt || null, to: q.to, toName: DB.users.find(u => u.id === q.to)?.nickname || '已注销' }));
  sendJSON(res, 200, { questions });
});
route('POST', /^\/api\/askbox\/ask$/, async (req, res) => {
  const me = askboxUser(req); await loadAskbox(); const b = await readJSON(req);
  const to = DB.users.find(u => u.id === String(b.to || '') && u.status === 'approved' && !u.banned);
  if (!to || to.id === me.id) throw httpError(400, '提问对象不存在。');
  if (!(me.following || []).includes(to.id)) throw httpError(403, '只能向你关注的人提问。');
  const textValue = text(b.text, 500, '问题'); if (!textValue) throw httpError(400, '问题不能为空。');
  const now = Date.now();
  const dup = ASKBOX.questions.find(x => x.from === me.id && x.to === to.id && x.text === textValue && now - x.ts < 15000);
  if (dup) return sendJSON(res, 200, { ok: true, id: dup.id, duplicate: true });
  const q = { id: uid(), to: to.id, from: me.id, text: textValue, answer: null, ts: now, answeredAt: null };
  ASKBOX.questions.push(q); await saveAskbox();
  forum.notify(to.id, 'askboxQuestion', { id: 'anonymous', name: '匿名', role: 'user' }, {
    excerpt: textValue.length > 60 ? textValue.slice(0, 60) + '…' : textValue
  });
  sendJSON(res, 200, { ok: true, id: q.id });
});
route('POST', /^\/api\/askbox\/answer$/, async (req, res) => {
  const me = askboxUser(req); await loadAskbox(); const b = await readJSON(req);
  const q = ASKBOX.questions.find(x => x.id === String(b.id || ''));
  if (!q || q.to !== me.id) throw httpError(404, '问题不存在。');
  const answer = text(b.answer, 1000, '回答'); if (!answer) throw httpError(400, '回答不能为空。');
  q.answer = answer; q.answeredAt = Date.now(); await saveAskbox(); sendJSON(res, 200, { ok: true });
});

/* ---------- 照片墙 ----------
 * 独立存一份 photos.json，不动 db.json。一条记录 = 一张照片。
 * 只做「贴上去」和「看」：没有点赞、没有评论、也没有删除——贴上去就一直在。
 * 看图不需要登入（和看帖、看涂鸦墙一致），贴照片要过审账号。
 * 图片落在 FILES/photos，走公开的 /files/，所以这里没有任何保密需求。 */
const WALL = { seq: 0, photos: [] };
const WALL_FILE = path.join(DATA, 'photos.json');
const WALL_DIR = 'photos';
const WALL_IMG_MAX = 12 * 1024 * 1024;       // 单张上限 12MB（前端会先压到最长边 1600）
const WALL_PAGE = 60;                         // 一次最多拉多少张
let wallLoadP = null, wallQueue = Promise.resolve();
function loadWall() {
  if (!wallLoadP) {
    wallLoadP = (async () => {
      try {
        const j = JSON.parse(await fsp.readFile(WALL_FILE, 'utf8'));
        WALL.seq = Number(j.seq) || 0;
        WALL.photos = Array.isArray(j.photos) ? j.photos : [];
      } catch { WALL.seq = 0; WALL.photos = []; }
    })();
  }
  return wallLoadP;
}
function saveWall() {
  wallQueue = wallQueue.then(async () => {
    const tmp = WALL_FILE + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(WALL), 'utf8');
    await fsp.rename(tmp, WALL_FILE);
  }).catch(err => console.error('[wall] 保存失败:', err.message));
  return wallQueue;
}
function wallUser(req) {
  const u = sessionUser(req);
  if (!u || u.status !== 'approved') throw httpError(403, '请先登入已过审账号。');
  return u;
}
/* 对外的一条照片：只带展示要用的字段，图片走 /files/ 公开路径 */
function wallPhoto(p) {
  const u = DB.users.find(x => x.id === p.uploader);
  const gone = !u || u.banned;
  return {
    n: p.n, id: p.id,
    url: '/files/' + WALL_DIR + '/' + p.id + '.' + p.ext,
    w: p.w, h: p.h, ts: p.ts,
    by: gone ? (p.uploaderName || '查无此人') : u.nickname,
    byId: gone ? null : u.id
  };
}

/* 照片墙列表：最新的在前；before = 上一页最后一张的 n，用来做「再往上翻」 */
route('GET', /^\/api\/photos$/, async (req, res, m, url) => {
  await loadWall();
  const before = Number(url.searchParams.get('before')) || 0;
  const limit = Math.min(WALL_PAGE, Math.max(1, Number(url.searchParams.get('limit')) || WALL_PAGE));
  const all = WALL.photos;
  const pool = before ? all.filter(p => p.n < before) : all;
  const list = pool.slice(Math.max(0, pool.length - limit)).reverse();
  const u = sessionUser(req);
  sendJSON(res, 200, {
    total: all.length,
    photos: list.map(wallPhoto),
    canUpload: !!(u && u.status === 'approved'),
    me: u && u.status === 'approved' ? { id: u.id, nickname: u.nickname } : null
  });
});

/* 贴一张照片：前端已经把图压好，这里只校验、落盘、记账 */
route('POST', /^\/api\/photos$/, async (req, res) => {
  const me = wallUser(req);
  await loadWall();
  const b = await readJSON(req, 24 * 1024 * 1024);
  if (!b.image) throw httpError(400, '没有照片。');
  const { buf, ext } = await decodeUpload(b.image);
  if (buf.length > WALL_IMG_MAX) throw httpError(400, '照片太大（最多 12 MB）。');
  const dim = v => Math.min(20000, Math.max(1, Math.round(Number(v) || 0))) || 1;
  const id = uid();
  const dir = path.join(FILES, WALL_DIR);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, id + '.' + ext), buf);
  const photo = {
    n: ++WALL.seq, id, ext,
    w: dim(b.w), h: dim(b.h),
    uploader: me.id, uploaderName: me.nickname,
    ts: Date.now()
  };
  WALL.photos.push(photo);
  await saveWall();
  sendJSON(res, 200, { ok: true, photo: wallPhoto(photo), total: WALL.photos.length });
});

/* ---------- 请求分发 ---------- */
/* ---------- mikufans 视频评论区（论坛账号 + B 站样式）----------
 * 评论按 BV 号存 DB.mikuComments，持久化到 db.json。
 * 身份取论坛 sessionUser（须 approved），昵称/头像/等级实时从 DB.users 取（改名/换头像立即生效）。
 * 时间存真实时间戳，展示由前端 FF.fmtTime 按 2009 纪元偏移显示。 */
function mikuCommentView(c, meId, admin) {
  const u = c.authorId && (DB.users || []).find(x => x.id === c.authorId);
  const growth = u ? userGrowth(u) : null;
  return {
    id: c.id,
    authorId: c.authorId || null,
    author: u ? u.nickname : (c.author || '匿名考古者'),
    avatar: (u && u.avatar) || null,
    level: growth ? growth.lv : 1,
    faction: u ? effectiveFaction(u, growth) : null,
    noProfile: !!u && isNoProfileUser(u),
    text: c.text,
    createdAt: c.createdAt,
    replyTo: c.replyTo || null,
    replyToName: c.replyToName || null,
    likes: Array.isArray(c.likes) ? c.likes.length : 0,
    liked: !!(meId && Array.isArray(c.likes) && c.likes.indexOf(meId) >= 0),
    canDelete: !!meId && ((meId === c.authorId) || !!admin)
  };
}
route('GET', /^\/api\/mikufans\/comments$/, async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const bv = url.searchParams.get('bv') || '';
  if (!/^BV[0-9A-Za-z]{10}$/.test(bv)) return sendJSON(res, 400, { error: '视频编号不正确' });
  const me = sessionUser(req);
  const meId = me && me.status === 'approved' ? me.id : null;
  const admin = isAdmin(req);
  const list = (DB.mikuComments || [])
    .filter(c => c.bv === bv && !c.deleted)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(c => mikuCommentView(c, meId, admin));
  sendJSON(res, 200, { comments: list, total: list.length });
});
route('POST', /^\/api\/mikufans\/comments$/, async (req, res) => {
  const me = sessionUser(req);
  if (!me) return sendJSON(res, 401, { error: '请先登录论坛账号' });
  if (me.status !== 'approved') return sendJSON(res, 403, { error: '账号审核通过后才能发表评论' });
  const b = await readJSON(req);
  const bv = String(b.bv || '');
  if (!/^BV[0-9A-Za-z]{10}$/.test(bv)) throw httpError(400, '视频编号不正确');
  const txt = text(b.text, 1000, '评论');
  if (!txt) throw httpError(400, '请填写评论内容');
  if (!DB.mikuComments) DB.mikuComments = [];
  if (!DB.mikuCommentSeq) DB.mikuCommentSeq = 0;
  const id = (++DB.mikuCommentSeq).toString(36) + Date.now().toString(36);
  let replyTo = null, replyToName = null;
  if (b.replyTo) {
    replyTo = String(b.replyTo).slice(0, 60);
    const parent = (DB.mikuComments || []).find(x => x.id === replyTo && !x.deleted);
    if (parent) replyToName = parent.author || null;
  }
  const c = {
    id, bv, authorId: me.id, author: me.nickname || '', avatar: me.avatar || null,
    text: txt, createdAt: Date.now(),
    replyTo, replyToName,
    likes: [], deleted: false
  };
  DB.mikuComments.push(c);
  await save();
  sendJSON(res, 200, { comment: mikuCommentView(c, me.id, isAdmin(req)) });
});
route('POST', /^\/api\/mikufans\/comments\/like$/, async (req, res) => {
  const me = sessionUser(req);
  if (!me) return sendJSON(res, 401, { error: '请先登录论坛账号' });
  if (me.status !== 'approved') return sendJSON(res, 403, { error: '账号审核通过后才能点赞' });
  const b = await readJSON(req);
  const c = (DB.mikuComments || []).find(x => x.id === String(b.id || ''));
  if (!c || c.deleted) throw httpError(404, '评论不存在');
  if (!Array.isArray(c.likes)) c.likes = [];
  const i = c.likes.indexOf(me.id);
  if (i >= 0) c.likes.splice(i, 1); else c.likes.push(me.id);
  await save();
  sendJSON(res, 200, { likes: c.likes.length, liked: i < 0 });
});
route('POST', /^\/api\/mikufans\/comments\/([a-z0-9]+)\/delete$/, async (req, res) => {
  const me = sessionUser(req);
  if (!me) return sendJSON(res, 401, { error: '请先登录论坛账号' });
  const b = await readJSON(req);
  const c = (DB.mikuComments || []).find(x => x.id === String(b.id || ''));
  if (!c || c.deleted) throw httpError(404, '评论不存在');
  if (c.authorId !== me.id && !isAdmin(req)) throw httpError(403, '只能删除自己的评论');
  c.deleted = true;
  await save();
  sendJSON(res, 200, { ok: true });
});

/* ---------- mikufans 视频投稿建议：留言给管理员 ----------
 * 用户填 B 站链接/编号 + 想加的说明，存 DB.mikuRequests 并通过 forum.notify
 * 给所有管理员角色卡与后台虚拟 admin 推一条 mikuRequest 站内通知。 */
const mikuReqCooldown = new Map();   // userId -> 上次提交时间戳（内存，防刷）
route('POST', /^\/api\/mikufans\/request$/, async (req, res) => {
  const me = sessionUser(req);
  if (!me) return sendJSON(res, 401, { error: '请先登录论坛账号' });
  if (me.status !== 'approved') return sendJSON(res, 403, { error: '账号审核通过后才能投稿' });
  const uid = String(me.id || '');
  const now = Date.now();
  const last = mikuReqCooldown.get(uid) || 0;
  if (now - last < 10000) throw httpError(429, '提交太频繁，10 秒后再试。');
  const b = await readJSON(req);
  const rawUrl = text(b.url, 300, '视频链接');
  const note = text(b.note, 300, '留言');
  if (!rawUrl) throw httpError(400, '请填写视频链接或 BV 号');
  /* 从 B 站链接里抠出 BV/av 号；纯编号也接受 */
  let code = '';
  const bvm = /BV[0-9A-Za-z]{10}/.exec(rawUrl);
  if (bvm) code = bvm[0];
  else {
    const avm = /\/?av(\d+)/i.exec(rawUrl);
    if (avm) code = 'av' + avm[1];
  }
  if (!code) throw httpError(400, '请填写 B 站视频链接（含 BV 号或 av 号）');
  mikuReqCooldown.set(uid, now);
  if (!DB.mikuRequests) DB.mikuRequests = [];
  if (!DB.mikuRequestSeq) DB.mikuRequestSeq = 0;
  const id = (++DB.mikuRequestSeq).toString(36) + Date.now().toString(36);
  const req1 = {
    id, code, url: rawUrl, note,
    authorId: me.id, author: me.nickname || '', avatar: me.avatar || null,
    ts: now, status: 'pending'
  };
  DB.mikuRequests.push(req1);
  await save();
  /* 通知所有管理员：角色卡 id + 后台虚拟 admin */
  const actor = { id: me.id, name: me.nickname || '某位用户', role: 'user', avatar: me.avatar };
  const targets = Array.from(new Set(ADMIN_ROLE_IDS.concat(['admin'])));
  for (const tid of targets) {
    forum.notify(tid, 'mikuRequest', actor, {
      requestId: id, code, url: rawUrl,
      excerpt: note ? note.slice(0, 120) : '',
      profileId: me.id
    });
  }
  await save();
  /* 成就「UP主」（新增）：在 mikufans 成功投稿即解锁 */
  unlockAchievement(me, 'uploader');
  sendJSON(res, 200, { ok: true, id });
});

route('GET', /^\/api\/annual-summary$/, async (req, res) => {
  const me = sessionUser(req);
  if (!me) return sendJSON(res, 401, { error: '请先登录' });
  /* 站点纪元：显示年份 = 真实年份 + YEAR_OFFSET（与 forum.js 的 -17 一致），
   * 库里存的是真实时间戳，所以「2009 年」= 真实 2026 年，不能直接拿真实年份比 2009。
   * 口径（2026-12-19 修正）：全部按「论坛主题帖 + 楼中回复」统计——
   *   发帖=我发的主题帖；回复=我在主题帖下写的回帖；参与主题=发过或回过的主题去重。
   *   不再用 DB.posts（怪物投稿/身份卡表）和 DB.messages（聊天室消息）。 */
  const YEAR_OFFSET = -17;
  const yearOf = x => { const t = Number(x.createdAt || x.ts || x.time || 0); return t ? new Date(t).getFullYear() + YEAR_OFFSET : null; };
  const isMine = x => x && x.authorId === me.id;
  const myPosts = [];        // 我发的主题帖
  const myReplies = [];      // 我在主题帖下写的回帖
  const participated = new Set();  // 我发过或回过的主题 id
  for (const t of (DB.threads || [])) {
    if (t.deleted) continue;
    if (isMine(t) && yearOf(t) === 2009) { myPosts.push(t); participated.add(t.id); }
    for (const r of (t.replies || [])) {
      if (r.deleted) continue;
      if (isMine(r) && yearOf(r) === 2009) { myReplies.push(r); participated.add(t.id); }
    }
  }
  const all = [...myPosts, ...myReplies];
  /* 使用 @（2026-12-19 修正）：读 posts/products 里明确的 mentions 字段，而非正文正则。
   * 权威来源是 messages.mentions（聊天室 @）和 threads.mentions（主题帖发布 @），
   * 正文本身是 @昵称 文本但正则不可靠（昵称含特殊字符/标点），mentions 数组才是系统记录的。 */
  const mentions = {};
  const collectMentions = x => {
    for (const m of (x.mentions || [])) {
      const name = m && (m.name || m.nickname);
      if (name) mentions[name] = (mentions[name] || 0) + 1;
    }
  };
  for (const m of (DB.messages || [])) if (yearOf(m) === 2009 && m.userId === me.id) collectMentions(m);
  for (const t of (DB.threads || [])) if (!t.deleted && yearOf(t) === 2009 && t.authorId === me.id) collectMentions(t);
  /* 最亲密的账号（2026-12-19 定稿）：综合四类 2009 年互动，按加权分取最高。
   * 帖子定向回复(我回复TA/TA回复我) 3 分、个人主页留言(互留) 3 分、同帖共现 1 分、
   * 聊天室接话(前后紧邻) 0.3*ln(1+n) 分（log 压缩，避免刷屏淹没定向互动）。
   * 排除系统消息、系统自动评论、已删内容、自己、未知账号；只算 2009（含纪元偏移）。 */
  const closeScore = {};
  const bump = (uid, pts) => { if (!uid || uid === me.id) return; closeScore[uid] = (closeScore[uid] || 0) + pts; };
  const liveThreads = (DB.threads || []).filter(t => !t.deleted && yearOf(t) === 2009);
  /* 1) 帖子定向回复：replyTo.authorId <-> 回复者 authorId */
  for (const t of liveThreads) {
    for (const r of (t.replies || [])) {
      if (r.deleted || yearOf(r) !== 2009) continue;
      const to = r.replyTo && r.replyTo.authorId;
      if (r.authorId === me.id && to) bump(to, 3);
      if (to === me.id && r.authorId) bump(r.authorId, 3);
    }
  }
  /* 2) 个人主页留言：ownerId <-> authorId（排除系统自动评论 auto） */
  for (const g of (DB.guestbook || [])) {
    if (g.deleted || g.auto || yearOf(g) !== 2009) continue;
    if (g.authorId === me.id) bump(g.ownerId, 3);
    if (g.ownerId === me.id) bump(g.authorId, 3);
  }
  /* 3) 同帖共现：我参与的主题帖里，其他参与者各 +1 */
  for (const t of liveThreads) {
    const parts = new Set();
    if (t.authorId) parts.add(t.authorId);
    for (const r of (t.replies || [])) if (!r.deleted && r.authorId && yearOf(r) === 2009) parts.add(r.authorId);
    if (parts.has(me.id)) for (const uid of parts) bump(uid, 1);
  }
  /* 4) 聊天室接话：紧挨着我前后发言者，次数取 log 压缩 */
  const chatMsgs = (DB.messages || [])
    .filter(m => m.kind === 'chat' && m.userId && yearOf(m) === 2009)
    .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
  const chatCnt = {};
  for (let i = 0; i < chatMsgs.length; i++) {
    if (chatMsgs[i].userId !== me.id) continue;
    for (const j of [i - 1, i + 1]) {
      if (j < 0 || j >= chatMsgs.length) continue;
      const uid = chatMsgs[j].userId;
      if (uid === me.id) continue;
      chatCnt[uid] = (chatCnt[uid] || 0) + 1;
    }
  }
  for (const [uid, n] of Object.entries(chatCnt)) bump(uid, Math.round(0.3 * Math.log(1 + n) * 10) / 10);
  const closestEntry = Object.entries(closeScore).sort((a, b) => b[1] - a[1])[0];
  const closest = closestEntry ? { nickname: ((DB.users || []).find(u => u.id === closestEntry[0]) || {}).nickname || '匿名', count: Math.round(closestEntry[1] * 10) / 10 } : null;
  const paths = Object.values((DB.visits && DB.visits.days) || {}).flatMap(d => Object.entries(d.paths || {}));
  sendJSON(res, 200, { user: { id: me.id, nickname: me.nickname }, totals: { posts:myPosts.length, replies:myReplies.length, threads:participated.size, mentions:Object.values(mentions).reduce((a,b)=>a+b,0), days:new Set(all.map(x => new Date(Number(x.createdAt || x.ts || x.time || 0)).toISOString().slice(0,10))).size }, closest, topMentions:Object.entries(mentions).sort((a,b)=>b[1]-a[1]).slice(0,8), features:paths.sort((a,b)=>b[1]-a[1]).slice(0,8) });
});
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const pathname = url.pathname;
  try {
    if (pathname.startsWith('/api/')) {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.pattern.exec(pathname);
        if (m) { await r.handler(req, res, m, url); return; }
      }
      throw httpError(404, '接口不存在。');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw httpError(405, '方法不允许。');
    if (pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    /* 跑团桌放在独立子域（单页应用，无法挂在子路径），这里给个短地址跳转 */
    if (pathname === '/trpg' || pathname === '/trpg/' || pathname === '/dnd' || pathname === '/dnd/') {
      res.writeHead(302, { Location: 'https://trpg.xn--szrw0ciynt60c.cn/' });
      return res.end();
    }
    /* 闻知图书馆立体沙盘：/library.html 短地址转到子目录，保证相对资源路径正确 */
    if (pathname === '/library.html' || pathname === '/library') {
      res.writeHead(302, { Location: '/library/index.html' });
      return res.end();
    }
    /* GR4VES 音像店 */
    if (pathname === '/music' || pathname === '/music/') {
      return await serveFile(req, res, path.join(SITE, 'music.html'), { countVisit: req.method === 'GET' });
    }
    /* 音像店音频流：Range 分段，店藏曲目也统一走这里 */
    if (pathname.startsWith('/music-files/')) {
      return await musicStore.serveMusicFile(req, res, pathname.slice('/music-files/'.length));
    }
    if (pathname.startsWith('/files/')) {
      const rel = pathname.slice('/files/'.length);
      if (!/^[a-z-]+\/[a-z0-9-]+\.(png|jpg|webp)$/.test(rel)) return notFound(res);
      /* 圣诞贺卡的图不走公开目录：只能由收件人本人在圣诞节当天经 /api/xmas/img/ 读取 */
      if (rel.startsWith('xmas/')) return notFound(res);
      return await serveFile(req, res, path.join(FILES, rel));
    }
    if (pathname.startsWith('/apps/')) {
      const rel = pathname.slice('/apps/'.length);
      if (!rel || rel.includes('..')) return notFound(res);
      const fp = safeJoin(path.join(SITE, 'apps'), rel);
      if (!fp) return notFound(res);
      return await serveAppFile(req, res, fp);
    }
    if (pathname.startsWith('/tools/card/')) {
      const rel = pathname.slice('/tools/card/'.length);
      const inject = rel === 'fantaforum_card.html' && url.searchParams.get('web') === '1';
      return await serveFile(req, res, safeJoin(TOOL_CARD, rel) || '', { injectBridge: inject });
    }
    if (pathname.startsWith('/tools/guaitan/')) {
      const rel = pathname.slice('/tools/guaitan/'.length);
      const inject = rel === 'guaitan_card.html' && url.searchParams.get('web') === '1';
      return await serveFile(req, res, safeJoin(TOOL_GUAI, rel) || '', { injectBridge: inject });
    }
    const rel = pathname === '/' ? 'home.html' : pathname.slice(1);
    const filePath = safeJoin(SITE, rel);
    if (!filePath) return notFound(res);
    /* 访问类成就埋点（新增）：仅 GET 实页、且文件确实存在时记足迹 */
    if (req.method === 'GET') trackPageAchievement(req, pathname);
    return await serveFile(req, res, filePath, { countVisit: req.method === 'GET' });
  } catch (err) {
    if (res.headersSent) { res.end(); return; }
    const code = err.code && Number.isInteger(err.code) ? err.code : 500;
    if (code === 500) console.error('[server]', err);
    sendJSON(res, code, { error: err.message || '服务器错误。' });
  }
});

loadDb().then(async () => {
  const migrated = forum.migrate();
  if (migrated.channels || migrated.threads) console.log('[forum] 频道 ' + migrated.channels + ' 个，帖子 ' + migrated.threads + ' 条');
  /* unknown 组统一归入独立的「Unknown」阵营（？？？也算该组），新旧账号启动时对齐一次 */
  let unknownFixed = 0;
  for (const u of DB.users || []) {
    if (String(u.playerName || '').toLowerCase() === 'unknown' && u.faction !== 'unknown') {
      u.faction = 'unknown'; unknownFixed++;
    }
  }
  if (unknownFixed) { await save(); console.log('[migrate] unknown 阵营对齐 ' + unknownFixed + ' 个账号'); }
  /* 账号名 ⭕️maru⭕️ → maru：账号 playerName + 发帖署名 owner，正文不动 */
  let maruFixed = 0;
  for (const u of DB.users || []) {
    const nv = canonPlayer(u.playerName);
    if (nv !== u.playerName) { u.playerName = nv; maruFixed++; }
  }
  for (const p of DB.posts || []) {
    const nv = canonPlayer(p.owner);
    if (nv !== p.owner) { p.owner = nv; maruFixed++; }
  }
  if (maruFixed) { await save(); console.log('[migrate] 玩家名 ⭕️maru⭕️ → maru，已更新 ' + maruFixed + ' 处'); }
  /* 「我爱说话」历史帖补算：成就上线前的旧帖、以及没有登录会话的匿名账号
     （playerName=unknown，其帖子不可能触发发帖时判定）都按当前有效帖数一次性补齐。 */
  let contribBackfilled = 0;
  for (const u of DB.users || []) {
    if (u.status !== 'approved' || (u.achievements || {}).contributor) continue;
    if ((DB.threads || []).filter(x => !x.deleted && x.authorId === u.id).length >= 5) {
      if (unlockAchievement(u, 'contributor')) contribBackfilled++;
    }
  }
  if (contribBackfilled) console.log('[migrate] 补算「我爱说话」成就 ' + contribBackfilled + ' 个账号');
  await rootMon.init();
  server.listen(PORT, HOST, () => {
    console.log('怪啖论坛已启动：http://' + HOST + ':' + PORT + '/');
    console.log('数据目录：' + DATA);
    console.log('管理员：' + DB.config.adminUser + '（初始密码见启动说明）');
    console.log('root 监控页：/root.html（root 初始密码 rootpassword，登入后请立即修改）');
  });
});


