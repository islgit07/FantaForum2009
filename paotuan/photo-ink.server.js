'use strict';
const fs = require('fs/promises');
const path = require('path');

// One append-only overlay per image. Reads, writes and retirement share the
// same queue so that the history and live events always have the same order.
module.exports = function createInk({ store, directory, photoPath, json }) {
  const boards = new Map();
  function enqueue(file, work) {
    let board = boards.get(file);
    if (!board) {
      board = { viewers: new Set(), tail: Promise.resolve(), path: path.join(directory, file + '.ink') };
      boards.set(file, board);
    }
    const task = board.tail.then(() => work(board));
    board.tail = task.catch(() => {}).finally(() => {
      if (!board.viewers.size && board.tail === tail) boards.delete(file);
    });
    const tail = board.tail;
    return task;
  }

  function retire(file) {
    return enqueue(file, async board => {
      for (const viewer of board.viewers) viewer.end('event: retired\ndata: {}\n\n');
      await fs.unlink(board.path).catch(err => {
        if (err.code !== 'ENOENT') console.warn('[photo] 标注清理失败', err.message);
      });
    });
  }

  async function handle(req, res, url, player) {
    const q = url.searchParams;
    const me = String(player || q.get('me') || '').trim();
    const photo = q.get('photo'), file = photoPath.exec(photo)?.[1];
    if (!file) return json(res, 400, { error: '无效图片' });
    if (!me) return json(res, 403, { error: '请先选择玩家身份' });
    let line;
    if (req.method === 'POST') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) return json(res, 413, { error: '单次笔迹过长' });
        chunks.push(chunk);
      }
      let data;
      try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
      const { id, tool, points } = data || {};
      if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) ||
          !['pen','erase'].includes(tool) || !Array.isArray(points) ||
          !points.length || points.length > 512 || points.length % 2 ||
          !points.every(v => Number.isInteger(v) && v >= 0 && v <= 65535)) {
        return json(res, 400, { error: '无效笔迹' });
      }
      line = JSON.stringify({id, tool, points});
    } else if (req.method !== 'GET') return json(res, 405, { error: '不支持的操作' });

    return enqueue(file, async board => {
      const room = await store.loadState();
      const channel = room.channels.find(c => c.id === q.get('channel'));
      if (channel?.sharedPhoto?.url !== photo) return json(res, 409, { error: '图片已更换或撤下' });
      if (line) {
        const stat = await fs.stat(board.path).catch(err => {
          if (err.code !== 'ENOENT') throw err;
        });
        if ((stat?.size || 0) + line.length > 8 * 1024 * 1024) {
          return json(res, 413, { error: '标注已满，请主持人重新发图' });
        }
        await fs.appendFile(board.path, line + '\n');
        for (const viewer of board.viewers) {
          if (viewer.writableLength > 10 * 1024 * 1024) viewer.destroy();
          else viewer.write('data: ' + line + '\n\n');
        }
        return json(res, 200, { ok: true });
      }

      const history = await fs.readFile(board.path, 'utf8').catch(err => {
        if (err.code !== 'ENOENT') throw err;
        return '';
      });
      if (res.destroyed) return;
      res.writeHead(200, { 'Content-Type':'text/event-stream; charset=utf-8',
        'Cache-Control':'no-cache, no-transform', 'X-Accel-Buffering':'no' });
      board.viewers.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      res.on('close', () => {
        clearInterval(ping);
        board.viewers.delete(res);
        if (boards.get(file) === board) enqueue(file, () => {});
      });
      res.write('event: history\ndata: [' + history.trim().replace(/\n/g, ',') + ']\n\n');
    });
  }
  return { handle, retire };
};
