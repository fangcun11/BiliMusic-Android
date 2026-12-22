/**
 * ArkPixel 像素字体 1-bit 渲染缓存。
 * 字形先按原字号栅格化并阈值化为硬边位图，再按颜色缓存 tinted canvas；
 * 24px / 36px 大标题用 12px 字形整数倍最近邻放大，复刻原型的点阵感。
 */
export const FONT_FAMILY = 'ArkPixel';
export const FONT_FAMILY_10 = 'ArkPixel10';

const METRICS = {
  12: { font: `12px ${FONT_FAMILY}, monospace`, asc: 9, desc: 3, inited: false },
  10: { font: `10px ${FONT_FAMILY_10}, monospace`, asc: 8, desc: 2, inited: false },
};

let measureCanvas = null;
let measureCtx = null;
const advanceCache = new Map();
const glyphCanvasCache = new Map();
const MAX_GLYPH_CACHE = 2400;

function ensureMeasure() {
  if (measureCtx) return;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
  measureCanvas = document.createElement('canvas');
  measureCanvas.width = 8;
  measureCanvas.height = 8;
  measureCtx = measureCanvas.getContext('2d');
}

/** 字体加载完成后调用：测量 '国' 的真实 ascent / descent。 */
export function initPixelFont() {
  ensureMeasure();
  if (!measureCtx) return;
  measureCtx.textBaseline = 'alphabetic';
  for (const px of [12, 10]) {
    const m = METRICS[px];
    m.font = `${px}px ${px === 10 ? FONT_FAMILY_10 : FONT_FAMILY}, monospace`;
    measureCtx.font = m.font;
    const tm = measureCtx.measureText('国');
    m.asc = Math.round(tm.actualBoundingBoxAscent || (px === 10 ? 8 : 9));
    m.desc = Math.round(tm.actualBoundingBoxDescent || (px === 10 ? 2 : 3));
    m.inited = true;
  }
}

export function fontSpec(size = 12) {
  if (size <= 10) return { px: 10, k: 1, m: METRICS[10] };
  if (size >= 24) return { px: 12, k: Math.max(1, Math.round(size / 12)), m: METRICS[12] };
  return { px: 12, k: 1, m: METRICS[12] };
}

function getAdvance(ch, px) {
  const key = `${px}|${ch}`;
  if (advanceCache.has(key)) return advanceCache.get(key);
  ensureMeasure();
  if (!measureCtx) return px === 12 ? 12 : 10;
  const m = METRICS[px];
  if (!m.inited) initPixelFont();
  measureCtx.font = m.font;
  const adv = Math.max(0, Math.round(measureCtx.measureText(ch).width));
  advanceCache.set(key, adv);
  return adv;
}

export function measureText(str, size = 12) {
  if (!str) return 0;
  const f = fontSpec(size);
  let w = 0;
  for (const ch of String(str)) w += getAdvance(ch, f.px) * f.k;
  return w;
}

export function fitText(str, size = 12, maxW = 0) {
  const s = String(str ?? '');
  if (!maxW || measureText(s, size) <= maxW) return s;
  let out = '';
  for (const ch of s) {
    if (measureText(out + ch + '…', size) > maxW) break;
    out += ch;
  }
  return out + '…';
}

function parseHexColor(color) {
  let h = String(color || '#ffffff').trim();
  if (h[0] !== '#') return [255, 255, 255];
  h = h.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6) return [255, 255, 255];
  const n = Number.parseInt(h, 16);
  if (!Number.isFinite(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function getGlyphCanvas(ch, px, color) {
  const key = `${px}|${ch}|${color}`;
  const cached = glyphCanvasCache.get(key);
  if (cached !== undefined) return cached;

  ensureMeasure();
  if (!measureCtx || typeof document === 'undefined') return null;
  const m = METRICS[px];
  if (!m.inited) initPixelFont();
  const adv = getAdvance(ch, px);
  if (ch === ' ' || adv <= 0 || adv > 96) {
    glyphCanvasCache.set(key, null);
    return null;
  }
  const w = adv + 2;
  const h = m.asc + m.desc + 2;
  const mask = document.createElement('canvas');
  mask.width = w;
  mask.height = h;
  const mctx = mask.getContext('2d', { willReadFrequently: true });
  if (!mctx) return null;
  mctx.font = m.font;
  mctx.textBaseline = 'alphabetic';
  mctx.fillStyle = '#ffffff';
  mctx.fillText(ch, 1, 1 + m.asc);

  const img = mctx.getImageData(0, 0, w, h);
  const data = img.data;
  const [r, g, b] = parseHexColor(color);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 110) {
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    } else {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
    }
  }
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d');
  if (!octx) return null;
  octx.putImageData(img, 0, 0);

  if (glyphCanvasCache.size >= MAX_GLYPH_CACHE) {
    const first = glyphCanvasCache.keys().next().value;
    glyphCanvasCache.delete(first);
  }
  glyphCanvasCache.set(key, out);
  return out;
}

/** 绘制一行像素文字；y 为字母基线（与原型 drawText 一致）。返回文字宽度。 */
export function drawPixelText(ctx, text, x, baseline, options = {}) {
  if (text === null || text === undefined) return 0;
  let str = String(text);
  if (!str) return 0;
  const size = options.size || 12;
  const f = fontSpec(size);
  const k = f.k;
  const color = options.color || '#ffffff';
  const shadow = options.shadow || null;
  if (options.maxWidth) str = fitText(str, size, options.maxWidth);
  const total = measureText(str, size);
  let cx = Math.round(x);
  if (options.align === 'center') cx = Math.round(x - total / 2);
  else if (options.align === 'right') cx = Math.round(x - total);
  const by = Math.round(baseline);

  const prevSmoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;

  const paint = (offsetX, offsetY, paintColor) => {
    let pxCursor = cx + offsetX;
    for (const ch of str) {
      const adv = getAdvance(ch, f.px);
      if (ch !== ' ' && adv > 0) {
        const glyph = getGlyphCanvas(ch, f.px, paintColor);
        if (glyph) {
          ctx.drawImage(
            glyph,
            pxCursor - k,
            by + offsetY - (1 + f.m.asc) * k,
            glyph.width * k,
            glyph.height * k,
          );
        }
      }
      pxCursor += adv * k;
    }
  };

  if (shadow) paint(1, 1, shadow);
  paint(0, 0, color);
  ctx.imageSmoothingEnabled = prevSmoothing;
  return total;
}

/** 测试辅助：清空字形缓存。 */
export function clearFontCache() {
  advanceCache.clear();
  glyphCanvasCache.clear();
  for (const px of [12, 10]) METRICS[px].inited = false;
  measureCanvas = null;
  measureCtx = null;
}