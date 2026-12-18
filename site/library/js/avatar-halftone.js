/**
 * 【图像处理模块 v2.2】固态二值化网点位图生成器（消除跨组件缩放摩尔纹）
 * 核心机制：
 * - 统一在 BITMAP_SIZE = 80×80 标准像素网格上完成灰度、边缘增强与有序网点计算，直接烘焙输出固态 80×80 PNG 位图 DataURL；
 * - 小队面板头像框 (80×80) 与发帖导出大图头像框 (80×80) 均以 1:1 原生像素直贴，零缩放采样失真；
 * - 工作坊预览框 (160×160) 使用严格 2× 整数倍最近邻绘制同一张 80×80 位图，确保所有界面每一颗网点 100% 完全一致。
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.modules.avatarHalftone = (function () {
  const BITMAP_SIZE = 80; // 最终固态位图尺寸（小队卡与导出图 1:1 原尺寸直贴）
  const PREVIEW_SIZE = 160; // 工作坊严格 2× 放大预览尺寸

  const BAYER_4X4 = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5]
  ];

  const BAYER_2X2 = [
    [0, 2],
    [3, 1]
  ];

  function hexToRgb(hex) {
    const clean = (hex || "#1B4696").replace("#", "").trim();
    const full =
      clean.length === 3
        ? clean.split("").map((c) => c + c).join("")
        : clean.padEnd(6, "0").slice(0, 6);
    const num = parseInt(full, 16);
    return {
      r: (num >> 16) & 255,
      g: (num >> 8) & 255,
      b: num & 255
    };
  }

  function svgStringToDataUrl(svgStr) {
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgStr);
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = (err) => reject(err);
      img.src = src;
    });
  }

  /**
   * 计算并钳制在边长为 boxSize 的正方形裁剪框内的绘制矩形
   * cropPanX / cropPanY 统一以 PREVIEW_SIZE (160) 为基准坐标系存储
   */
  function computeClampedCropRect(img, boxSize, opts = {}) {
    const sw = img.naturalWidth || img.width || PREVIEW_SIZE;
    const sh = img.naturalHeight || img.height || PREVIEW_SIZE;
    const zoom = Math.max(0.6, Math.min(5, Number(opts.cropZoom || opts.zoom || 1)));
    const baseScale = Math.max(boxSize / sw, boxSize / sh);
    const dw = sw * baseScale * zoom;
    const dh = sh * baseScale * zoom;

    const maxPanX = Math.max(0, Math.abs(dw - boxSize) / 2);
    const maxPanY = Math.max(0, Math.abs(dh - boxSize) / 2);

    const ratio = boxSize / PREVIEW_SIZE;
    const rawPanX = Number(opts.cropPanX ?? opts.offsetX ?? 0) * ratio;
    const rawPanY = Number(opts.cropPanY ?? opts.offsetY ?? 0) * ratio;

    const clampedPanX = Math.max(-maxPanX, Math.min(maxPanX, rawPanX));
    const clampedPanY = Math.max(-maxPanY, Math.min(maxPanY, rawPanY));

    return {
      dx: (boxSize - dw) / 2 + clampedPanX,
      dy: (boxSize - dh) / 2 + clampedPanY,
      dw,
      dh,
      normalizedPanX: clampedPanX / ratio,
      normalizedPanY: clampedPanY / ratio
    };
  }

  /**
   * 在左侧交互裁剪框 Canvas (160×160) 上实时绘制彩色原图取景
   */
  function drawCroppedRawToCanvas(canvas, img, opts = {}) {
    if (!canvas || !img) return { panX: 0, panY: 0 };
    const size = canvas.width;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = "#eef2f8";
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    const rect = computeClampedCropRect(img, size, opts);
    ctx.drawImage(img, rect.dx, rect.dy, rect.dw, rect.dh);
    return {
      panX: rect.normalizedPanX,
      panY: rect.normalizedPanY
    };
  }

  /**
   * 生成 80×80 固态二值化网点 Canvas，并可直接导出 PNG 位图 DataURL
   */
  function buildHalftoneBitmapCanvas(img, opts = {}) {
    const inkRgb = hexToRgb(opts.color || "#1B4696");
    const paperRgb = hexToRgb(opts.paperHex || "#EEF2F8");
    const mode = opts.mode || "bayer4";
    const thresholdBias = (typeof opts.threshold === "number" ? opts.threshold : 128) - 128;
    const contrast = typeof opts.contrast === "number" ? opts.contrast : 1.22;
    const edgeStrength = typeof opts.edgeStrength === "number" ? opts.edgeStrength : 0.65;

    // 先在 160×160 中间画布做高质量双线性平滑抗锯齿缩图，再按 2×2 盒式均值采样至 80×80，杜绝原图细线断线
    const hiCanvas = document.createElement("canvas");
    hiCanvas.width = PREVIEW_SIZE;
    hiCanvas.height = PREVIEW_SIZE;
    const hiCtx = hiCanvas.getContext("2d", { willReadFrequently: true });
    hiCtx.fillStyle = "#eef2f8";
    hiCtx.fillRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    hiCtx.imageSmoothingEnabled = true;
    hiCtx.imageSmoothingQuality = "high";

    const rect = computeClampedCropRect(img, PREVIEW_SIZE, opts);
    hiCtx.drawImage(img, rect.dx, rect.dy, rect.dw, rect.dh);
    const hiData = hiCtx.getImageData(0, 0, PREVIEW_SIZE, PREVIEW_SIZE).data;

    const S = BITMAP_SIZE;
    const lum = new Float32Array(S * S);

    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        // 2×2 超采样均值灰度
        let sumL = 0;
        for (let sy = 0; sy < 2; sy++) {
          for (let sx = 0; sx < 2; sx++) {
            const idx = ((y * 2 + sy) * PREVIEW_SIZE + (x * 2 + sx)) * 4;
            sumL += 0.299 * hiData[idx] + 0.587 * hiData[idx + 1] + 0.114 * hiData[idx + 2];
          }
        }
        let l = sumL * 0.25;
        l = (l - 128) * contrast + 128 - thresholdBias * 0.65;
        lum[y * S + x] = Math.max(0, Math.min(255, l));
      }
    }

    // Sobel 边缘提取（保住立绘五官与发丝轮廓）
    const edgeMap = new Float32Array(S * S);
    for (let y = 1; y < S - 1; y++) {
      for (let x = 1; x < S - 1; x++) {
        const tl = lum[(y - 1) * S + (x - 1)];
        const tc = lum[(y - 1) * S + x];
        const tr = lum[(y - 1) * S + (x + 1)];
        const ml = lum[y * S + (x - 1)];
        const mr = lum[y * S + (x + 1)];
        const bl = lum[(y + 1) * S + (x - 1)];
        const bc = lum[(y + 1) * S + x];
        const br = lum[(y + 1) * S + (x + 1)];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        edgeMap[y * S + x] = Math.sqrt(gx * gx + gy * gy);
      }
    }

    const outCanvas = document.createElement("canvas");
    outCanvas.width = S;
    outCanvas.height = S;
    const outCtx = outCanvas.getContext("2d");
    const outImgData = outCtx.createImageData(S, S);
    const dst = outImgData.data;

    const edgeCutoff = 148 - edgeStrength * 92;

    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const v = lum[p] / 255;

        let ditherThreshold = 0.5;
        if (mode === "bayer2") {
          ditherThreshold = (BAYER_2X2[y % 2][x % 2] + 0.5) / 4;
        } else if (mode === "halftone45") {
          const freq = 1.45;
          const rx = (x * 0.7071 - y * 0.7071) * freq;
          const ry = (x * 0.7071 + y * 0.7071) * freq;
          const wave = (Math.sin(rx) * Math.cos(ry) + 1) * 0.5;
          ditherThreshold = 0.12 + wave * 0.76;
        } else {
          ditherThreshold = (BAYER_4X4[y % 4][x % 4] + 0.5) / 16;
        }

        let isInk = 0;
        if (v < 0.14) {
          isInk = 1;
        } else if (v > 0.9) {
          isInk = 0;
        } else {
          isInk = v < ditherThreshold ? 1 : 0;
        }

        if (edgeStrength > 0.05 && edgeMap[p] > edgeCutoff) {
          isInk = 1;
        }

        const idx = p * 4;
        if (isInk === 1) {
          dst[idx] = inkRgb.r;
          dst[idx + 1] = inkRgb.g;
          dst[idx + 2] = inkRgb.b;
          dst[idx + 3] = 255;
        } else {
          dst[idx] = paperRgb.r;
          dst[idx + 1] = paperRgb.g;
          dst[idx + 2] = paperRgb.b;
          dst[idx + 3] = 255;
        }
      }
    }

    outCtx.putImageData(outImgData, 0, 0);
    return outCanvas;
  }

  /**
   * 直接输出 80×80 固态二值化 PNG 位图 DataURL，并可选同步将严格 2× 像素绘制到预览 Canvas
   */
  function processImageToHalftone(img, opts = {}, previewCanvas = null) {
    const bmpCanvas = buildHalftoneBitmapCanvas(img, opts);
    if (previewCanvas) {
      const pCtx = previewCanvas.getContext("2d");
      pCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
      pCtx.imageSmoothingEnabled = false;
      pCtx.drawImage(bmpCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
    }
    return bmpCanvas.toDataURL("image/png");
  }

  async function renderFromSourceUrl(srcUrl, opts = {}) {
    const img = await loadImage(srcUrl);
    return processImageToHalftone(img, opts);
  }

  return {
    WORK_SIZE: PREVIEW_SIZE,
    BITMAP_SIZE,
    PREVIEW_SIZE,
    svgStringToDataUrl,
    loadImage,
    computeClampedCropRect,
    drawCroppedRawToCanvas,
    buildHalftoneBitmapCanvas,
    processImageToHalftone,
    renderFromSourceUrl
  };
})();
