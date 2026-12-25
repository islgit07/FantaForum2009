/* 全站统一前端图片压缩：主论坛与跑团桌共用。
 * 小图（≤1.5MB）原样直传，省掉编解码等待；大图用 createImageBitmap + OffscreenCanvas
 * 在后台线程缩放压缩，避免 toDataURL 把主线程卡住。返回 blob 供 XHR 直传。 */
window.ImageCompress = (() => {
  const IMAGE_MIME = ['image/png', 'image/jpeg', 'image/webp'];
  const nextPaint = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  async function prepareImage(file, maxEdge, onStage) {
    if (!file || !IMAGE_MIME.includes(file.type) || file.size > 128 * 1024 * 1024)
      throw new Error('请选择 128 MB 以内的 PNG / JPG / WebP 图片。');
    const rawExt = file.type.split('/')[1];
    if (file.size <= 1.5 * 1024 * 1024) return { blob: file, ext: rawExt, skipped: true };
    if (onStage) { onStage('正在处理图片…'); await nextPaint(); }
    let bmp = null, img = null, objUrl = '';
    try {
      if (typeof createImageBitmap === 'function') {
        try { bmp = await createImageBitmap(file); } catch (e) {}
      }
      if (!bmp) {
        objUrl = URL.createObjectURL(file);
        img = new Image();
        await new Promise((res, rej) => {
          img.onload = res;
          img.onerror = () => rej(new Error('图片无法打开。'));
          img.src = objUrl;
        });
      }
      const sw = bmp ? bmp.width : img.naturalWidth;
      const sh = bmp ? bmp.height : img.naturalHeight;
      const scale = Math.min(1, (maxEdge || 4096) / Math.max(sw, sh));
      const w = Math.max(1, Math.round(sw * scale));
      const h = Math.max(1, Math.round(sh * scale));
      const source = bmp || img;
      let blob = null;
      if (typeof OffscreenCanvas === 'function') {
        try {
          const oc = new OffscreenCanvas(w, h);
          oc.getContext('2d').drawImage(source, 0, 0, w, h);
          blob = await oc.convertToBlob({ type: 'image/webp', quality: 0.9 });
          if (blob.type !== 'image/webp') blob = null;
        } catch (e) {}
      }
      if (!blob) {
        try {
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          c.getContext('2d').drawImage(source, 0, 0, w, h);
          blob = await new Promise(r => c.toBlob(r, 'image/webp', 0.9));
          if (blob && blob.type !== 'image/webp') blob = null;
        } catch (e) {}
      }
      if (!blob || blob.size >= file.size) return { blob: file, ext: rawExt, skipped: true };
      return { blob, ext: 'webp', skipped: false };
    } finally {
      if (bmp && bmp.close) bmp.close();
      if (objUrl) URL.revokeObjectURL(objUrl);
    }
  }
  return { prepareImage };
})();
