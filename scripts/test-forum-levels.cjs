/* 论坛服务端 · 全站等级表测试：新算法（全站扫一遍）算出的等级必须和逐个用户算的完全一致，
   且缓存只在数据改动时作废、访问计数落盘不作废。用的是 server.js 里真实的代码。运行：node scripts/test-forum-levels.cjs
 */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const between = (from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a >= 0 && b > a, '找不到代码段 ' + from); return source.slice(a, b); };
const DB = { users: [], threads: [], posts: [], messages: [], petri: {} };
const context = { DB, console, setTimeout, clearTimeout, path, fs, fsp: { writeFile: async () => {}, rename: async () => {} }, DATA: '' };
vm.createContext(context);
vm.runInContext(between('const XP_SUM_LV1_9 =', 'function growthStats(') + between('function growthStats(', '/* 满级（10 级）') + between('let saveQueue', 'function hashPass('), context);
const c = context, levels = c.allUserLevels;
const getCache = () => vm.runInContext('levelMapCache', context);   // let 声明不挂在上下文对象上
const LEVEL_TITLES = vm.runInContext('LEVEL_TITLES', context), DESIGNED_LEVELS = vm.runInContext('DESIGNED_LEVELS', context);

/* 随机造一批数据，覆盖：删帖 / 删回复 / 他人帖下的回复获赞 / 待审档案 / 提交者与作者不同 / 非聊天消息 / 被删消息 / 农场经验 */
let seed = 20261226; const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n; const pick = a => a[rnd(a.length)];
const ids = []; for (let i = 0; i < 40; i++) { const id = 'u' + i; ids.push(id); DB.users.push({ id }); if (rnd(4) === 0) DB.petri[id] = { forumXp: rnd(300) }; }
for (let i = 0; i < 300; i++) {
  const t = { authorId: pick(ids), deleted: rnd(8) === 0, likes: Array.from({ length: rnd(6) }, () => 'x'), replies: [] };
  for (let j = rnd(5); j > 0; j--) t.replies.push({ authorId: pick(ids), deleted: rnd(7) === 0, likes: Array.from({ length: rnd(5) }, () => 'x') });
  DB.threads.push(t);
}
for (let i = 0; i < 200; i++) { const a = pick(ids); DB.posts.push({ status: rnd(4) ? 'approved' : 'pending', submitterId: a, authorId: rnd(3) ? a : pick(ids) }); }
for (let i = 0; i < 400; i++) DB.messages.push({ kind: rnd(5) ? 'chat' : 'system', userId: pick(ids), adminDeleted: rnd(6) === 0 });

const expect = {};
for (const u of DB.users) {                       /* 逐个用户算（与个人主页用的是同一个函数） */
  let threads = 0, likes = 0, archives = 0, chat = 0;
  for (const t of DB.threads) { if (t.deleted) continue; if (t.authorId === u.id) { threads++; likes += t.likes.length; } for (const r of t.replies) if (!r.deleted && r.authorId === u.id) likes += r.likes.length; }
  for (const p of DB.posts) if (p.status === 'approved' && (p.submitterId === u.id || p.authorId === u.id)) archives++;
  for (const m of DB.messages) if (m.kind === 'chat' && m.userId === u.id && !m.adminDeleted) chat++;
  const score = threads * 10 + likes * 3 + archives * 20 + chat + ((DB.petri[u.id] && DB.petri[u.id].forumXp) || 0);
  let lv = 1; for (let i = 0; i < LEVEL_TITLES.length; i++) if (score >= LEVEL_TITLES[i].min) lv = i + 1;
  const designed = DESIGNED_LEVELS[u.id]; if (designed && designed > lv) lv = Math.min(designed, LEVEL_TITLES.length);
  expect[u.id] = lv;
}
const got = levels();
assert.deepEqual({ ...got }, expect, '全站等级表应与逐个计算的一致');   // 展开成当前环境的对象，避免跨 vm 的原型比较
for (const u of DB.users) assert.equal(got[u.id], c.userGrowth(u).lv, '和个人主页的等级一致：' + u.id);
const spread = new Set(Object.values(got)).size;
console.log('PASS level table matches per-user results on random data (' + DB.users.length + ' users · ' + DB.threads.length + ' threads · ' + DB.messages.length + ' messages · ' + spread + ' distinct levels)');

/* 缓存：数据改动后作废重算；访问计数落盘不作废 */
DB.messages.push({ kind: 'chat', userId: 'u0' });
c.save(); assert.equal(getCache(), null, 'save() 应作废缓存');
const again = levels(); assert.notEqual(again, got, '作废后应重算出新对象');
c.DB.visits = { date: 'x', count: 1 };
c.save(true); assert.equal(getCache(), again, '访问计数落盘不应作废缓存'); assert.equal(levels(), again);
console.log('PASS cache invalidated by data saves only, kept across visit-counter saves');
process.exit(0);
