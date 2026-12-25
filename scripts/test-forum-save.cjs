/* 论坛服务端 · 保存合并测试：多次保存合并成一次整库写入，访问计数不再每次都写，退出前补写。
 * 用的是 server.js 里真实的保存代码（按标记截取），数据写进临时目录。运行：node scripts/test-forum-save.cjs
 */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const between = (from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a >= 0 && b > a, '找不到代码段 ' + from); return source.slice(a, b); };
const saveCode = between('const DB = { users:', 'function hashPass(') + between('function visitDateKey()', '/* ---------- 小工具')
  .replace('SAVE_DELAY_MS = 150', 'SAVE_DELAY_MS = 60')             // 测试里把间隔缩短，不用真的等
  .replace('VISITS_SAVE_MS = 10 * 60 * 1000', 'VISITS_SAVE_MS = 900');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-save-'));
const DATA = path.join(dir, 'data'); fs.mkdirSync(DATA);
let writes = 0; const fsp = { writeFile: async (...a) => { writes++; return fs.promises.writeFile(...a); }, rename: async (...a) => fs.promises.rename(...a) };
const context = { DATA, fs, fsp, path, console, setTimeout, clearTimeout, DB: null };
vm.createContext(context);
vm.runInContext(saveCode, context);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const onDisk = () => JSON.parse(fs.readFileSync(path.join(DATA, 'db.json'), 'utf8'));
const delay = vm.runInContext('SAVE_DELAY_MS', context), cap = vm.runInContext('VISITS_SAVE_MS', context);
(async () => {
  const c = context; c.DB = vm.runInContext('DB', context);   // const 声明不挂在上下文对象上，单独取
  /* 1. 连续 100 次保存只写一次，每个调用方都在写完后才完成 */
  let settled = 0;
  const ps = []; for (let i = 0; i < 100; i++) { c.DB.users.push({ id: i }); ps.push(c.save().then(() => settled++)); }
  await sleep(delay / 2);
  assert.equal(writes, 0, '合并窗口内还不该写'); assert.equal(settled, 0, '写入结束前调用方不应完成');
  await Promise.all(ps);
  assert.equal(writes, 1, '100 次保存应合并成 1 次写入'); assert.equal(settled, 100);
  assert.equal(onDisk().users.length, 100, '写下的是最后一次改动之后的内容');
  /* 2. 窗口过后的保存照常再写一次 */
  await sleep(delay); c.DB.posts.push(1); await c.save(); assert.equal(writes, 2); assert.deepEqual(onDisk().posts, [1]);
  /* 3. 保存出错不卡死后续：调用方照常完成，下一次保存继续 */
  c.DB.messages = { bad: 1n }; await c.save();                       // BigInt 无法序列化 → 这次写入失败
  c.DB.messages = [{ ok: 1 }]; await c.save(); assert.equal(onDisk().messages[0].ok, 1, '失败之后的保存仍要写进去');
  /* 4. 访问计数：很多次访问也不触发写入；到时间才落一次盘 */
  writes = 0;
  for (let i = 0; i < 500; i++) c.bumpVisit();
  await sleep(delay * 2); assert.equal(writes, 0, '访问计数不应每次访问都保存'); assert.equal(c.todayVisits(), 500);
  c.DB.visits.date = '2000-01-01'; c.bumpVisit(); assert.equal(c.todayVisits(), 1, '跨天后从 0 重新计');
  await sleep(cap + delay * 3); assert.equal(writes, 1, '到时间落一次盘'); assert.equal(onDisk().visits.count, 1);
  /* 5. 退出时还有没写的（合并窗口内 / 等访问计时的）就同步补写 */
  c.bumpVisit(); c.bumpVisit(); c.DB.posts.push(2); c.save();
  assert.equal(onDisk().visits.count, 1, '还没到落盘时间');
  c.flushDbSync(); assert.equal(onDisk().visits.count, 3, '退出前把访问计数补写进去'); assert.deepEqual(onDisk().posts, [1, 2]);
  /* 6. 别的改动照常保存时，顺带把访问计数写下去，不用再等 10 分钟 */
  c.bumpVisit(); c.DB.posts.push(3); await c.save(); assert.equal(onDisk().visits.count, 4); assert.deepEqual(onDisk().posts, [1, 2, 3]);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('PASS saves are coalesced, callers resolve after their write, errors do not stall the queue');
  console.log('PASS visit counter is throttled, flushed by other saves and written on exit');
})().catch(err => { console.error(err); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} process.exit(1); });
