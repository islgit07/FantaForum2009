'use strict';
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const photoPath = /^\/shared-photos\/([a-f0-9]{32}\.(?:png|jpg|webp|gif))$/;
const types = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const LIMIT = 8 * 1024 * 1024;

function normalizePhoto(photo) {
  if (!photo || !photoPath.test(String(photo.url || ''))) return null;
  return { url: photo.url, name: String(photo.name || '主持人图片').slice(0, 120),
    by: String(photo.by || '').slice(0, 80), at: String(photo.at || '').slice(0, 40) };
}

function createSharedPhoto({ store, directory }) {
  const json = (res, status, value) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(value));
  };
  const ink = require('./photo-ink.server')({store, directory, photoPath, json});
  async function removeFiles(old) {
    const file = photoPath.exec(old.url)[1];
    await ink.retire(file);
    await fs.unlink(path.join(directory, file)).catch(() => {});
  }
  async function handle(req, res, url, player) {
    if (url.pathname === '/api/shared-photo/ink') return ink.handle(req, res, url, player);
    if (url.pathname.startsWith('/shared-photos/')) {
      const match = photoPath.exec(url.pathname);
      if (!match || !['GET', 'HEAD'].includes(req.method)) return json(res, 404, { error: '图片不存在' });
      try {
        const data = await fs.readFile(path.join(directory, match[1]));
        res.writeHead(200, { 'Content-Type': types[path.extname(match[1]).slice(1)],
          'Content-Length': data.length, 'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, max-age=3600' });
        return res.end(req.method === 'HEAD' ? undefined : data);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        return json(res, 404, { error: '图片已撤下' });
      }
    }
    if (!['POST', 'DELETE'].includes(req.method)) return json(res, 405, { error: '不支持的操作' });
    const channel = String(url.searchParams.get('channel') || 'main');
    const me = String(player || url.searchParams.get('me') || '').trim();
    let room = await store.loadState();
    let ch = room.channels.find(c => c.id === channel);
    if (!ch) return json(res, 404, { error: '频道不存在' });
    if (!me || ch.dm?.clientId !== me) return json(res, 403, { error: '只有本频道主持人可以发图' });
    if (req.method === 'DELETE') {
      const old = normalizePhoto(ch.sharedPhoto);
      ch.sharedPhoto = null;
      await store.saveState(room);
      if (old) await removeFiles(old);
      return json(res, 200, { photo: null });
    }
    if (Number(req.headers['content-length']) > LIMIT) return json(res, 413, { error: '图片不能超过 8 MB' });
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > LIMIT) return json(res, 413, { error: '图片不能超过 8 MB' });
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    let ext = '';
    if (data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ext = 'png';
    else if (data[0] === 255 && data[1] === 216 && data[2] === 255) ext = 'jpg';
    else if (/^GIF8[79]a/.test(data.subarray(0,6).toString('ascii'))) ext = 'gif';
    else if (data.subarray(0,4).toString() === 'RIFF' && data.subarray(8,12).toString() === 'WEBP') ext = 'webp';
    if (!ext) return json(res, 400, { error: '请选择 JPG、PNG、WebP 或 GIF 图片' });
    /* 上传期间可能换主持人；保存前重新取频道，避免覆盖其它房间更新。 */
    room = await store.loadState(); ch = room.channels.find(c => c.id === channel);
    if (!ch || ch.dm?.clientId !== me) return json(res, 403, { error: '主持人已变更，请刷新页面' });
    const old = normalizePhoto(ch.sharedPhoto);
    const filename = crypto.randomBytes(16).toString('hex') + '.' + ext;
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, filename), data, { flag: 'wx' });
    const photo = { url: '/shared-photos/' + filename, name: String(url.searchParams.get('name') || '主持人图片').slice(0,120),
      by: me, at: new Date().toISOString() };
    ch.sharedPhoto = photo;
    try { await store.saveState(room); }
    catch (err) { await fs.unlink(path.join(directory, filename)).catch(() => {}); throw err; }
    if (old) await removeFiles(old);
    return json(res, 200, { photo });
  }
  return { handle, removeFiles };
}
module.exports = { createSharedPhoto, normalizePhoto };
