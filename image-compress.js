'use strict';
/* 全站统一图片压缩：主论坛与跑团桌共用同一份模块（cwebp → ffmpeg 降级）
 * 参数与主站原实现保持一致：质量 82、方法 3、最长边 2048、去元数据。 */
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const WEBP_QUALITY = 82;
const WEBP_METHOD = 3;
const WEBP_MAX_EDGE = 2048;
let cwebpMissing = false;
let ffmpegMissing = false;

function httpError(code, message) { const e = new Error(message); e.code = code; return e; }

function imageDimensions(buf, ext) {
  if (ext === 'png' && buf.length >= 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (ext === 'webp' && buf.length >= 30 && buf.slice(12, 16).toString('ascii') === 'VP8X') {
    return { width: 1 + buf[24] + (buf[25] << 8) + (buf[26] << 16), height: 1 + buf[27] + (buf[28] << 8) + (buf[29] << 16) };
  }
  if (ext === 'jpeg' || ext === 'jpg') {
    let p = 2;
    while (p + 9 < buf.length) {
      if (buf[p] !== 0xff) { p++; continue; }
      const marker = buf[p + 1]; p += 2;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const size = buf.readUInt16BE(p); if (size < 2 || p + size > buf.length) break;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        return { height: buf.readUInt16BE(p + 3), width: buf.readUInt16BE(p + 5) };
      }
      p += size;
    }
  }
  return null;
}

function cwebpEncode(buf, srcExt) {
  return new Promise(resolve => {
    if (cwebpMissing && ffmpegMissing) return resolve(null);
    const tag = crypto.randomBytes(8).toString('hex');
    const src = path.join(os.tmpdir(), 'ff-upload-' + tag + '.' + (srcExt === 'jpeg' ? 'jpg' : srcExt));
    const dst = path.join(os.tmpdir(), 'ff-upload-' + tag + '.webp');
    const cleanup = () => { for (const f of [src, dst]) { try { fs.unlinkSync(f); } catch {} } };
    fs.writeFile(src, buf, err => {
      if (err) { cleanup(); return resolve(null); }
      const size = imageDimensions(buf, srcExt);
      const resize = size && Math.max(size.width, size.height) > WEBP_MAX_EDGE
        ? ['-resize', String(WEBP_MAX_EDGE), String(WEBP_MAX_EDGE)] : [];
      const finish = async e => {
        let out = null;
        if (!e) { try { out = await fsp.readFile(dst); } catch {} }
        else if (e.code === 'ENOENT') {
          cwebpMissing = true;
          const scale = size && Math.max(size.width, size.height) > WEBP_MAX_EDGE
            ? ['-vf', size.width >= size.height ? `scale=${WEBP_MAX_EDGE}:-1` : `scale=-1:${WEBP_MAX_EDGE}`] : [];
          execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, ...scale,
            '-c:v', 'libwebp', '-quality', String(WEBP_QUALITY), '-compression_level', String(WEBP_METHOD), dst], { timeout: 30000 }, async ferr => {
            if (ferr) {
              if (ferr.code === 'ENOENT') ffmpegMissing = true;
              console.warn('[img] 图片转码失败，保留原格式：' + (ferr.message || ferr));
              cleanup(); return resolve(null);
            }
            try { out = await fsp.readFile(dst); } catch {}
            cleanup(); resolve(out && out.length ? out : null);
          });
          return;
        } else {
          console.warn('[img] cwebp 转码失败，降级原格式：' + (e.message || e));
        }
        cleanup();
        resolve(out && out.length ? out : null);
      };
      execFile('cwebp', ['-quiet', '-q', String(WEBP_QUALITY), '-m', String(WEBP_METHOD),
        ...resize, '-metadata', 'none', src, '-o', dst], { timeout: 30000 }, finish);
    });
  });
}

/* 按文件头识别图片类型，不信任前端声明的 Content-Type */
function detectImageExt(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.slice(1, 4).toString('ascii') === 'PNG') return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (buf.slice(0, 6).toString('ascii') === 'GIF87a' || buf.slice(0, 6).toString('ascii') === 'GIF89a') return 'gif';
  return null;
}

/** 二进制图片统一压缩：非 WebP 用 cwebp 转码，体积更小才采用，否则保留原图 */
async function compressImageBuffer(buf, srcExt) {
  const ext = srcExt || detectImageExt(buf);
  if (!ext) throw httpError(400, '请选择 JPG、PNG 或 WebP 图片');
  if (ext === 'gif') return { buf, ext: 'gif' };
  if (ext === 'webp') return { buf, ext: 'webp' };
  if (ext === 'png' && buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a')
    throw httpError(400, 'PNG 图片已损坏，请重新选择。');
  if (ext === 'jpeg' && (buf[0] !== 0xff || buf[1] !== 0xd8))
    throw httpError(400, 'JPG 图片已损坏，请重新选择。');
  const webp = await cwebpEncode(buf, ext);
  if (webp && webp.length < buf.length) return { buf: webp, ext: 'webp' };
  return { buf, ext: ext === 'jpeg' ? 'jpg' : ext };
}

/* 解析上传的 data URL：非 WebP 一律转码，返回落盘用的 { buf, ext } */
async function decodeUpload(dataUrl) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || '').trim());
  if (!m) throw httpError(400, '图片仅支持 PNG / JPG / WebP 的 base64。');
  const raw = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!raw.length) throw httpError(400, '图片为空。');
  if (raw.length > 128 * 1024 * 1024) throw httpError(400, '图片过大（最多 128 MB）。');
  const out = await compressImageBuffer(raw, m[1]);
  return { buf: out.buf, ext: out.ext };
}

/* 圣诞贺卡专用：GIF 原样保存（保留动画），其余沿用通用图片解码 */
async function decodeXmasImage(dataUrl) {
  const m = /^data:image\/(gif|png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || '').trim());
  if (!m) throw httpError(400, '图片仅支持 GIF / PNG / JPG / WebP 的 base64。');
  if (m[1] !== 'gif') return decodeUpload(dataUrl);
  const raw = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!raw.length) throw httpError(400, '图片为空。');
  if (raw.slice(0, 6).toString('ascii') !== 'GIF87a' && raw.slice(0, 6).toString('ascii') !== 'GIF89a')
    throw httpError(400, '这不是有效的 GIF 动图。');
  return { buf: raw, ext: 'gif' };
}

module.exports = { WEBP_QUALITY, WEBP_METHOD, WEBP_MAX_EDGE, imageDimensions,
  cwebpEncode, detectImageExt, compressImageBuffer, decodeUpload, decodeXmasImage };
