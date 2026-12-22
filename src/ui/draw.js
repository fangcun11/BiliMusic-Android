/**
 * PixelUI 场景绘制后端：把声明式场景树画到 VirtualCanvas 的 2D 上下文，
 * 同时收集所有 hit 节点供事件路由做倒序命中测试。
 */
import { drawPixelText } from './font.js';
import { getIconRuns } from './icons.js';

const spanCache = new Map();
const MAX_SPAN_CACHE = 800;

/** 硬边圆角矩形的逐行像素 span 缓存（1 行 = 1 条 fillRect）。 */
export function getRoundRectSpans(w, h, radius) {
  w = Math.max(0, Math.round(w));
  h = Math.max(0, Math.round(h));
  const r = Math.max(0, Math.min(radius || 0, Math.min(w, h) / 2));
  const key = `${w}|${h}|${r}`;
  const cached = spanCache.get(key);
  if (cached) return cached;
  const spans = [];
  for (let j = 0; j < h; j++) {
    const yc = j + 0.5;
    let hw;
    if (r <= 0) {
      hw = w / 2;
    } else {
      const dy = Math.abs(yc - h / 2);
      if (dy <= h / 2 - r) {
        hw = w / 2;
      } else {
        const dyc = dy - (h / 2 - r);
        if (dyc >= r) continue;
        hw = (w / 2 - r) + Math.sqrt(Math.max(0, r * r - dyc * dyc));
      }
    }
    if (hw <= 0) continue;
    const i0 = Math.max(0, Math.ceil(w / 2 - hw - 0.5));
    const i1 = Math.min(w - 1, Math.floor(w / 2 + hw - 0.5));
    if (i0 <= i1) spans.push([j, i0, i1 + 1]);
  }
  if (spanCache.size >= MAX_SPAN_CACHE) spanCache.delete(spanCache.keys().next().value);
  spanCache.set(key, spans);
  return spans;
}

function hexToRgba(hex, alpha = 1) {
  let h = String(hex || '#000000').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = Number.parseInt(h, 16);
  if (!Number.isFinite(n) || h.length !== 6) return `rgba(0,0,0,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

export function fillRoundRect(ctx, x, y, w, h, radius, fill, fill2 = null, alpha = 1) {
  x = Math.round(x); y = Math.round(y); w = Math.max(0, Math.round(w)); h = Math.max(0, Math.round(h));
  if (!w || !h || !fill) return;
  if (alpha <= 0) return;
  const spans = getRoundRectSpans(w, h, radius || 0);
  ctx.save();
  if (alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
  if (fill2 && fill2 !== fill) {
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, fill);
    grad.addColorStop(1, fill2);
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = fill;
  }
  for (const [j, i0, i1] of spans) ctx.fillRect(x + i0, y + j, i1 - i0, 1);
  ctx.restore();
}

export function strokeRoundRect(ctx, x, y, w, h, radius, thickness, stroke, alpha = 1) {
  x = Math.round(x); y = Math.round(y); w = Math.max(0, Math.round(w)); h = Math.max(0, Math.round(h));
  const t = Math.max(1, Math.round(thickness || 1));
  if (!w || !h || !stroke || alpha <= 0) return;
  const outer = getRoundRectSpans(w, h, radius || 0);
  const innerW = w - 2 * t;
  const innerH = h - 2 * t;
  const inner = innerW > 0 && innerH > 0 ? getRoundRectSpans(innerW, innerH, Math.max(0, (radius || 0) - t)) : [];
  const innerByRow = new Map(inner.map(([j, a, b]) => [j + t, [a + t, b + t]]));
  ctx.save();
  if (alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
  ctx.fillStyle = stroke;
  for (const [j, i0, i1] of outer) {
    const hole = innerByRow.get(j);
    if (!hole) {
      ctx.fillRect(x + i0, y + j, i1 - i0, 1);
      continue;
    }
    const [h0, h1] = hole;
    if (h0 > i0) ctx.fillRect(x + i0, y + j, Math.min(h0, i1) - i0, 1);
    const rightStart = Math.max(h1, i0);
    if (i1 > rightStart) ctx.fillRect(x + rightStart, y + j, i1 - rightStart, 1);
  }
  ctx.restore();
}

export function drawBackdrop(ctx, node, width, height) {
  ctx.save();
  if (typeof ctx.setTransform === 'function') ctx.setTransform(1, 0, 0, 1, 0, 0);
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, node.top || '#1a60e8');
  grad.addColorStop(0.46, node.mid || '#1a60e8');
  grad.addColorStop(1, node.bot || '#0c39c4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  if (node.glow && node.glowA > 0) {
    const gx = node.gx ?? 0.32;
    const gy = node.gy ?? 0.17;
    const r = Math.max(0.001, node.glowR ?? 0.6);
    ctx.save();
    ctx.translate(gx * width, gy * height);
    ctx.scale(width, height);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, hexToRgba(node.glow, node.glowA));
    g.addColorStop(0.55, hexToRgba(node.glow, node.glowA * 0.36));
    g.addColorStop(1, hexToRgba(node.glow, 0));
    ctx.fillStyle = g;
    ctx.fillRect(-gx, -gy, 1, 1);
    ctx.restore();
  }

  if (node.vig > 0) {
    ctx.save();
    ctx.translate(width * 0.5, height * 0.45);
    ctx.scale(width, height);
    const v = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.72);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(0.6, `rgba(0,0,0,${node.vig * 0.12})`);
    v.addColorStop(1, `rgba(0,0,0,${Math.min(0.65, node.vig * 0.55)})`);
    ctx.fillStyle = v;
    ctx.fillRect(-0.5, -0.45, 1, 1);
    ctx.restore();
  }
  ctx.restore();
}

function drawIcon(ctx, node) {
  const runs = getIconRuns(node.name, node.size);
  if (!runs) return;
  const x = Math.round(node.cx - runs.w / 2);
  const y = Math.round(node.cy - runs.h / 2);
  ctx.save();
  if (node.alpha !== undefined && node.alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * node.alpha;
  ctx.fillStyle = node.color || '#ffffff';
  for (const [row, start, len] of runs.runs) ctx.fillRect(x + start, y + row, len, 1);
  ctx.restore();
}

/**
 * 绘制场景并返回本帧 hit 列表。
 * 支持嵌套数组与 group；节点类型：backdrop / box / text / icon / custom / hit。
 */
export function drawScene(ctx, scene, ui, width = 0, height = 0) {
  const hits = [];
  const walk = (node) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    switch (node.type) {
      case 'group':
        walk(node.children);
        break;
      case 'backdrop':
        drawBackdrop(ctx, node, node.w || width, node.h || height);
        break;
      case 'box':
        if (node.fill || node.fill2) {
          fillRoundRect(ctx, node.x, node.y, node.w, node.h, node.r || 0, node.fill || node.fill2, node.fill2, node.alpha ?? 1);
        } else if (node.stroke) {
          strokeRoundRect(ctx, node.x, node.y, node.w, node.h, node.r || 0, node.strokeWidth || 1, node.stroke, node.alpha ?? 1);
        } else if (node.fill === null && node.stroke) {
          strokeRoundRect(ctx, node.x, node.y, node.w, node.h, node.r || 0, node.strokeWidth || 1, node.stroke, node.alpha ?? 1);
        }
        break;
      case 'text': {
        const text = node.str ?? node.text ?? '';
        if (!text) break;
        ctx.save();
        if (node.alpha !== undefined && node.alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * node.alpha;
        drawPixelText(ctx, text, node.x, node.y, {
          size: node.size || 12,
          color: node.color || '#ffffff',
          align: node.align || 'left',
          maxWidth: node.maxWidth || 0,
          shadow: node.shadow || null,
        });
        ctx.restore();
        break;
      }
      case 'icon':
        drawIcon(ctx, node);
        break;
      case 'levels': {
        const hs = node.heights || [4, 9, 6];
        ctx.save();
        ctx.fillStyle = node.color || '#3fe7ff';
        for (let i = 0; i < 3; i++) {
          const hgt = Math.max(1, Math.round(hs[i] || 1));
          ctx.fillRect(Math.round(node.x + i * 3), Math.round(node.y - hgt), 2, hgt);
        }
        ctx.restore();
        break;
      }
      case 'custom':
        if (typeof node.draw === 'function') node.draw(ctx, ui);
        break;
      case 'clip':
        ctx.save();
        ctx.beginPath();
        ctx.rect(node.x, node.y, node.w, node.h);
        ctx.clip();
        walk(node.children);
        ctx.restore();
        break;
      case 'hit':
        hits.push(node);
        break;
      default:
        break;
    }
  };
  walk(scene);
  return hits;
}