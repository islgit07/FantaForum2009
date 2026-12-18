#!/usr/bin/env node
/* 怪啖论坛 · 工具4「缺德地图」数据接口
 * 由 server.js 通过 installMap(ctx) 注入依赖后注册路由。
 * 数据落在 FANTA_DATA 目录（与 db.json 同级）：map-places.json / map-layers.json
 *
 *   GET  /api/map/places          共享地名
 *   POST /api/map/places          新增地名
 *   POST /api/map/places/update   改名 / 改类型
 *   POST /api/map/places/delete   删除
 *   GET  /api/map/layers          工业椭圆 + 地铁线
 *   POST /api/map/layers/save     只允许改站点；线路几何与工业区由服务端固定
 */
'use strict';

module.exports = function installMap(ctx) {
  const { route, sendJSON, httpError, DATA, path, fs } = ctx;

  const PLACES_FILE = path.join(DATA, 'map-places.json');
  const LAYERS_FILE = path.join(DATA, 'map-layers.json');

  const VALID_TYPES = ['default', 'peak', 'shop', 'school', 'residential'];

  function readJsonFile(file, fallback) {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (e) {
      return fallback;
    }
  }

  function writeJsonFile(file, obj) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  function loadPlaces() {
    const list = readJsonFile(PLACES_FILE, []);
    return Array.isArray(list) ? list : [];
  }

  function loadLayers() {
    const raw = readJsonFile(LAYERS_FILE, null);
    return {
      industrial: raw && Array.isArray(raw.industrial) ? raw.industrial : [],
      metro: raw && raw.metro && Array.isArray(raw.metro.lines) ? { lines: raw.metro.lines } : { lines: [] },
    };
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 256 * 1024) {
          reject(new Error('请求体过大'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (e) { reject(new Error('JSON 解析失败')); }
      });
      req.on('error', reject);
    });
  }

  function newId(prefix) {
    return (prefix || 'p') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function cleanLabel(v) {
    return String(v == null ? '' : v).trim().slice(0, 24);
  }

  /* ---------- 地名 ---------- */

  route('GET', /^\/api\/map\/places$/, async (req, res) => {
    sendJSON(res, 200, { places: loadPlaces() });
  });

  route('POST', /^\/api\/map\/places$/, async (req, res) => {
    const body = await readBody(req);
    const label = cleanLabel(body.label);
    const x = Number(body.x);
    const y = Number(body.y);
    if (!label) return sendJSON(res, 400, { error: '地名不能为空' });
    if (!isFinite(x) || !isFinite(y)) return sendJSON(res, 400, { error: '坐标无效' });

    const places = loadPlaces();
    const place = {
      id: newId('p'),
      x, y, label,
      type: VALID_TYPES.indexOf(body.type) >= 0 ? body.type : 'default',
      note: String(body.note || '').slice(0, 120),
      createdAt: Date.now(),
    };
    places.push(place);
    writeJsonFile(PLACES_FILE, places);
    sendJSON(res, 200, { place });
  });

  route('POST', /^\/api\/map\/places\/update$/, async (req, res) => {
    const body = await readBody(req);
    const places = loadPlaces();
    const place = places.find((p) => p.id === String(body.id || ''));
    if (!place) return sendJSON(res, 404, { error: '地点不存在' });

    if (body.label !== undefined) {
      const label = cleanLabel(body.label);
      if (!label) return sendJSON(res, 400, { error: '地名不能为空' });
      place.label = label;
    }
    if (body.type !== undefined && VALID_TYPES.indexOf(body.type) >= 0) place.type = body.type;
    if (body.note !== undefined) place.note = String(body.note).slice(0, 120);

    writeJsonFile(PLACES_FILE, places);
    sendJSON(res, 200, { place });
  });

  route('POST', /^\/api\/map\/places\/delete$/, async (req, res) => {
    const body = await readBody(req);
    const id = String(body.id || '');
    const places = loadPlaces();
    const next = places.filter((p) => p.id !== id);
    if (next.length === places.length) return sendJSON(res, 404, { error: '地点不存在' });
    writeJsonFile(PLACES_FILE, next);
    sendJSON(res, 200, { ok: true });
  });

  /* ---------- 图层（工业 + 地铁） ---------- */

  route('GET', /^\/api\/map\/layers$/, async (req, res) => {
    const layers = loadLayers();
    sendJSON(res, 200, Object.assign({ readonly: false }, layers));
  });

  route('POST', /^\/api\/map\/layers\/save$/, async (req, res) => {
    const body = await readBody(req);
    const current = loadLayers();
    const incoming = body && body.metro && Array.isArray(body.metro.lines) ? body.metro.lines : [];

    const cleanStations = (arr) => (Array.isArray(arr) ? arr : [])
      .filter((s) => s && isFinite(Number(s.x)) && isFinite(Number(s.y)))
      .map((s) => ({
        id: String(s.id || newId('st')),
        x: Number(s.x), y: Number(s.y),
        name: String(s.name || '').slice(0, 24),
      }));

    /* 线路已定稿：几何、名称、颜色一律以磁盘为准，只接受站点内容变更 */
    const frozen = current.metro.lines.map((old) => {
      const inc = incoming.find((l) => l && l.id === old.id);
      return {
        id: old.id,
        name: old.name,
        color: old.color,
        points: old.points,
        stations: inc ? cleanStations(inc.stations) : old.stations,
      };
    });

    writeJsonFile(LAYERS_FILE, { industrial: current.industrial, metro: { lines: frozen } });
    sendJSON(res, 200, { ok: true });
  });

  /* 首次启动：确保文件存在（前端首次读取时是空数据而不是 500） */
  try {
    if (!fs.existsSync(PLACES_FILE)) writeJsonFile(PLACES_FILE, []);
    if (!fs.existsSync(LAYERS_FILE)) writeJsonFile(LAYERS_FILE, { industrial: [], metro: { lines: [] } });
  } catch (e) {
    console.error('[map] 初始化数据文件失败:', e.message);
  }
};