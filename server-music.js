/* 怪啖论坛 · GR4VES 音像店（页面 /music，数据接口 /api/music*，音频流 /music-files/）
 * - 曲库全部数据驱动：DATA/music/ 下的音频文件 + index.json（店藏与用户上传混在一
 *   个列表里，用 builtin 标记区分）。店藏由店长选品（部署时种子导入）。
 * - 店长：玩家名「鬼」（两个账号都算）。店长可下架店藏与任意用户上传；
 *   普通用户只能下架自己上架的；管理后台仍保留同等能力但页面文案只提「店长」。
 * - 上传：登入且过审的用户，单曲 ≤15MB。
 * - 播放：/music-files/<file> 支持 Range（206），手机浏览器拖进度条全靠它。
 * - 信箱：/api/music/mailbox 读写留言，免登录（任意 id + 内容），落盘 music/mailbox.json。
 */
'use strict';

module.exports = function installMusic(deps) {
  const { DB, route, sessionUser, isAdmin, httpError, sendJSON, readJSON, DATA, SITE, path, fs, fsp } = deps;

  const MUSIC_DIR = path.join(DATA, 'music');
  const INDEX_FILE = path.join(MUSIC_DIR, 'index.json');
  const MAILBOX_FILE = path.join(MUSIC_DIR, 'mailbox.json');
  const MAILBOX_MAX = 500; /* 信箱最多留 500 封，满了丢最早的 */
  const MAX_BYTES = 15 * 1024 * 1024;
  const QUOTA_BYTES = Number(process.env.MUSIC_QUOTA_BYTES) || 1024 * 1024 * 1024; /* 音像店总容量 1GB（可用 MUSIC_QUOTA_BYTES 覆盖） */
  function fmtSize(n) {
    n = Number(n) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + 'G';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + 'M';
    return Math.round(n / 1024) + 'K';
  }
  function usedBytes() {
    return list.reduce((s, x) => s + (Number(x.size) || 0), 0);
  }
  const EXTS = ['.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.flac'];
  const MIME = {
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
    '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac',
  };
  /* 店长 = 玩家「鬼」（该玩家的所有账号都算）。音像店名字叫 GR4VES 只是店名，
   * 与任何角色卡无关，判定只看论坛账号的 playerName。 */
  const KEEPER_PLAYER_NAME = '鬼';
  let list = [];
  let mailbox = []; /* 音像店信箱：免登录留言，{id, text, at} */

  function isKeeper(u) {
    return !!u && u.status === 'approved'
      && String(u.playerName || '').trim() === KEEPER_PLAYER_NAME;
  }

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
      list = Array.isArray(raw) ? raw.filter(x => x && x.file) : [];
    } catch { list = []; }
  }

  function save() {
    const tmp = INDEX_FILE + '.tmp';
    fsp.mkdir(MUSIC_DIR, { recursive: true })
      .then(() => fsp.writeFile(tmp, JSON.stringify(list), 'utf8'))
      .then(() => fsp.rename(tmp, INDEX_FILE))
      .catch(err => console.error('[music] 索引保存失败:', err.message));
  }

  /* ---- 信箱：独立于曲库的留言本，免登录，落盘到 music/mailbox.json ---- */
  function loadMailbox() {
    try {
      const raw = JSON.parse(fs.readFileSync(MAILBOX_FILE, 'utf8'));
      mailbox = Array.isArray(raw) ? raw : [];
    } catch { mailbox = []; }
  }
  let mbSaving = false;
  function saveMailbox() {
    if (mbSaving) return;
    mbSaving = true;
    const tmp = MAILBOX_FILE + '.tmp';
    fsp.mkdir(MUSIC_DIR, { recursive: true })
      .then(() => fsp.writeFile(tmp, JSON.stringify(mailbox), 'utf8'))
      .then(() => fsp.rename(tmp, MAILBOX_FILE))
      .catch(err => console.error('[music] 信箱保存失败:', err.message))
      .then(() => { mbSaving = false; });
  }
  /* 只保留可见字符、去首尾空白，压长度；前端还会 esc 转义 */
  function cleanMail(s, max) {
    return String(s == null ? '' : s)
      .replace(/[\x00-\x1f\x7f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  function safeName(name) {
    const base = String(name || '').trim().slice(0, 140);
    const ext = path.extname(base).toLowerCase();
    if (!EXTS.includes(ext)) return null;
    const stem = path.basename(base, ext).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 100);
    if (!stem) return null;
    return stem + ext;
  }

  /* 上传是二进制体（最大 15MB），不走论坛的 readJSON */
  function readRaw(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', c => {
        size += c.length;
        if (size > limit) { reject(httpError(413, '文件过大（单曲上限 15MB）')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  /** 音频流式播放：Range 必须，206 分段输出 */
  async function serveMusicFile(req, res, rawRel) {
    let rel;
    try { rel = decodeURIComponent(rawRel || ''); } catch { return notFoundPlain(res); }
    if (!rel || rel.includes('/') || rel.includes('\\') || rel.includes('..')) return notFoundPlain(res);
    const ext = path.extname(rel).toLowerCase();
    if (!EXTS.includes(ext)) return notFoundPlain(res);
    const full = path.join(MUSIC_DIR, rel);
    let st;
    try { st = await fsp.stat(full); } catch { return notFoundPlain(res); }
    if (!st.isFile()) return notFoundPlain(res);
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable',
    };
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
    if (m && (m[1] !== '' || m[2] !== '')) {
      let start;
      let end;
      if (m[1] === '') {
        const n = Math.min(Number(m[2]) || 0, st.size);
        start = st.size - n;
        end = st.size - 1;
      } else {
        start = Number(m[1]);
        end = m[2] === '' ? st.size - 1 : Math.min(Number(m[2]), st.size - 1);
      }
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
        return res.end();
      }
      res.writeHead(206, Object.assign({}, headers, {
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Content-Length': end - start + 1,
      }));
      fs.createReadStream(full, { start, end }).pipe(res);
      return;
    }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    fs.createReadStream(full).pipe(res);
  }

  function notFoundPlain(res) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  }

  /* 店藏集中排在前面，其余按上架先后；Array.sort 稳定，组内顺序不变 */
  function sorted() {
    return list.slice().sort((a, b) => (b.builtin ? 1 : 0) - (a.builtin ? 1 : 0));
  }

  route('GET', /^\/api\/music$/, async (req, res) => {
    const u = sessionUser(req);
    sendJSON(res, 200, {
      list: sorted(),
      you: u ? (u.nickname || u.playerName || '') : null,
      youId: u ? u.id : null,
      admin: isAdmin(req),
      keeper: isKeeper(u),
      used: usedBytes(),
      quota: QUOTA_BYTES,
    });
  });

  /* 信箱：读取留言（免登录），最新的排前面 */
  route('GET', /^\/api\/music\/mailbox$/, async (req, res) => {
    sendJSON(res, 200, { list: mailbox.slice().reverse(), max: MAILBOX_MAX });
  });

  /* 信箱：投递留言（免登录）。填任意 id + 内容即可；轻量频率限制防刷屏 */
  const mbRecent = new Map(); /* ip -> [timestamps] */
  route('POST', /^\/api\/music\/mailbox$/, async (req, res) => {
    const ip = String(req.socket && req.socket.remoteAddress || '').slice(-64);
    const now = Date.now();
    const hits = (mbRecent.get(ip) || []).filter(t => now - t < 10000);
    if (hits.length >= 5) throw httpError(429, '写得太急了，缓十秒再投。');
    const body = await readJSON(req, 8192);
    const id = cleanMail(body.id, 24);
    const text = cleanMail(body.text, 300);
    if (!id) throw httpError(400, '留个 ID（随便填）吧。');
    if (!text) throw httpError(400, '留言内容不能是空的。');
    hits.push(now);
    mbRecent.set(ip, hits);
    const item = { id, text, at: now };
    mailbox.push(item);
    if (mailbox.length > MAILBOX_MAX) mailbox = mailbox.slice(-MAILBOX_MAX);
    saveMailbox();
    sendJSON(res, 200, { item, total: mailbox.length });
  });

  route('POST', /^\/api\/music\/upload$/, async (req, res, m, url) => {
    const u = sessionUser(req);
    if (!u || u.status !== 'approved') throw httpError(403, '登入并通过审核后才能进货上传。');
    const safe = safeName(url.searchParams.get('name'));
    if (!safe) throw httpError(400, `只支持这些格式：${EXTS.join(' / ')}`);
    const buf = await readRaw(req, MAX_BYTES);
    if (!buf.length) throw httpError(400, '空文件。');
    /* 总容量 1GB：算上这首会超就拒收 */
    const used = usedBytes();
    if (used + buf.length > QUOTA_BYTES) {
      throw httpError(413, '货架空间不够了（已用 ' + fmtSize(used) + ' / 总容量 ' + fmtSize(QUOTA_BYTES) + '），先下架一些唱片吧。');
    }
    /* 同名曲目：加时间戳前缀区分，两个都能留 */
    const file = list.some(x => x.name === safe) ? `${Date.now()}-${safe}` : safe;
    await fsp.mkdir(MUSIC_DIR, { recursive: true });
    await fsp.writeFile(path.join(MUSIC_DIR, file), buf);
    /* 店长上传的一律算店藏：以后店长进货不用再手动改标记。
       店藏的展示名去掉扩展名，和既有店藏保持一致。 */
    const keeper = isKeeper(u);
    const item = {
      file,
      name: keeper ? safe.replace(/\.[^.]+$/, '') : safe,
      size: buf.length,
      byId: u.id,
      by: keeper ? '店长' : (u.nickname || u.playerName || '匿名'),
      at: Date.now(),
      builtin: keeper || undefined,
    };
    list = list.filter(x => x.file !== file).concat(item);
    save();
    sendJSON(res, 200, { item, list: sorted(), used: usedBytes(), quota: QUOTA_BYTES });
  });

  route('POST', /^\/api\/music\/delete$/, async (req, res) => {
    const body = await readJSON(req);
    const item = list.find(x => x.file === String(body.file || ''));
    if (!item) throw httpError(404, '唱片不存在。');
    const u = sessionUser(req);
    const boss = isAdmin(req) || isKeeper(u);
    /* 店藏：只有店长（和管理后台）能动；用户上架：本人、店长、管理后台 */
    if (item.builtin) {
      if (!boss) throw httpError(403, '店藏唱片只有店长能下架。');
    } else if (!boss && (!u || item.byId !== u.id)) {
      throw httpError(403, '只能下架自己上架的唱片（店长可下架任意）。');
    }
    try { await fsp.unlink(path.join(MUSIC_DIR, item.file)); } catch { /* 文件已不在也照常清索引 */ }
    list = list.filter(x => x.file !== item.file);
    save();
    sendJSON(res, 200, { list: sorted() });
  });

  load();
  loadMailbox();

  return { serveMusicFile };
};
