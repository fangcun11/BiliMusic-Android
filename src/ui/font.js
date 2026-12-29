/**
 * 平滑字体测量与绘制。
 *
 * 锤子风格界面使用 Inter + 系统中文字体，字体绘制交给 Canvas 原生抗锯齿。
 * 布局测量使用按字符类别估算的宽度（中文 1em、拉丁字母约 0.52–0.62em），
 * 在 Node 测试环境也能稳定得到结果，不依赖 DOM。
 */
export const FONT_FAMILY = "Inter, 'Noto Sans SC', 'Source Han Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif";
export const FONT_FAMILY_10 = FONT_FAMILY;

const advanceCache = new Map();

/** 字体加载完成后调用：触发 Inter 各字重就绪；保留旧导出名兼容。 */
export function initPixelFont() {
  if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') return;
  try {
    document.fonts.load('500 12px Inter', 'BiliMusic 0123');
    document.fonts.load('600 12px Inter', 'BiliMusic 0123');
    document.fonts.load('700 24px Inter', 'BiliMusic 0123');
  } catch (_) { /* ignore */ }
}

export const initSmoothFont = initPixelFont;

export function fontWeightFor(size = 12, weight) {
  if (weight !== undefined && weight !== null) return Number(weight) || 500;
  if (size >= 24) return 700;
  if (size >= 14) return 600;
  return 500;
}

export function fontSpec(size = 12, weight) {
  const px = Math.max(1, Number(size) || 12);
  const w = fontWeightFor(px, weight);
  return {
    px,
    size: px,
    weight: w,
    k: 1,
    font: `${w} ${px}px ${FONT_FAMILY}`,
    m: { asc: px * 0.78, desc: px * 0.22 },
  };
}

function isWideChar(code) {
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xffef) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    code === 0x2014 || code === 0x2026
  );
}

function charAdvance(ch, px, weight) {
  const key = `${px}|${weight >= 600 ? 1 : 0}|${ch}`;
  const cached = advanceCache.get(key);
  if (cached !== undefined) return cached;
  const code = ch.codePointAt(0);
  let ratio;
  if (ch === ' ') ratio = 0.28;
  else if (isWideChar(code)) ratio = 1;
  else if ("ilI.,:;'!|".includes(ch)) ratio = 0.3;
  else if (ch === '·' || ch === '•') ratio = 0.5;
  else if (ch >= '0' && ch <= '9') ratio = 0.6;
  else if (ch >= 'A' && ch <= 'Z') ratio = (ch === 'W' || ch === 'M' ? 0.82 : 0.66);
  else if (ch >= 'a' && ch <= 'z') ratio = 0.54;
  else if ('%@&'.includes(ch)) ratio = 0.78;
  else ratio = 0.58;
  if (weight >= 600) ratio *= 1.02;
  const w = px * ratio;
  if (advanceCache.size > 4000) advanceCache.clear();
  advanceCache.set(key, w);
  return w;
}

export function measureText(str, size = 12, weight) {
  if (!str) return 0;
  const px = Math.max(1, Number(size) || 12);
  const w = fontWeightFor(px, weight);
  let total = 0;
  for (const ch of String(str)) total += charAdvance(ch, px, w);
  return Math.round(total * 10) / 10;
}

export function fitText(str, size = 12, maxW = 0, weight) {
  const s = String(str ?? '');
  if (!maxW || measureText(s, size, weight) <= maxW) return s;
  let out = '';
  for (const ch of s) {
    if (measureText(out + ch + '…', size, weight) > maxW) break;
    out += ch;
  }
  return out + '…';
}

/**
 * 绘制一行平滑文字；y 为字母基线。返回文字宽度。
 * options: { size, weight, color, align, maxWidth, shadow, alpha }
 */
export function drawPixelText(ctx, text, x, baseline, options = {}) {
  if (text === null || text === undefined) return 0;
  let str = String(text);
  if (!str) return 0;
  const size = options.size || 12;
  const weight = fontWeightFor(size, options.weight);
  const color = options.color || '#2b2118';
  const align = options.align || 'left';
  const alpha = options.alpha === undefined ? 1 : options.alpha;
  if (options.maxWidth) str = fitText(str, size, options.maxWidth, weight);
  const total = measureText(str, size, weight);

  const paint = (fill, dx = 0, dy = 0) => {
    try {
      ctx.font = options.font || `${weight} ${size}px ${FONT_FAMILY}`;
      ctx.textAlign = align;
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = fill;
      ctx.fillText(str, x + dx, baseline + dy, options.maxWidth || undefined);
    } catch (_) {
      try {
        ctx.font = options.font || `${weight} ${size}px ${FONT_FAMILY}`;
        ctx.textAlign = align;
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = fill;
        ctx.fillText(str, x + dx, baseline + dy);
      } catch (__) { /* 测试替身无文本能力时忽略 */ }
    }
  };

  ctx.save();
  if (alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
  if (options.shadow) {
    const sc = String(options.shadow);
    const shadowFill = sc.startsWith('#') ? sc : 'rgba(20,10,4,0.35)';
    ctx.save();
    ctx.globalAlpha = (ctx.globalAlpha ?? 1) * (options.shadowAlpha ?? 0.55);
    paint(shadowFill, Math.max(0.8, size * 0.055), Math.max(0.8, size * 0.075));
    ctx.restore();
  }
  paint(color);
  ctx.restore();
  return total;
}

/** 测试辅助：清空文字宽度缓存。 */
export function clearFontCache() {
  advanceCache.clear();
}