/**
 * 平滑 2D 绘制基础：圆角矩形、渐变、纸/木/皮革纹理与背景。
 * 保留旧导出（getRoundRectSpans / drawScene）兼容历史调用；
 * 当前声明式界面走 fillRoundRect / strokeRoundRect / drawBackdrop 的平滑路径。
 */
import { drawPixelText } from './font.js';
import { drawSmartIcon } from './smartIcons.js';

const spanCache = new Map();
const MAX_SPAN_CACHE = 800;
const patternCache = new WeakMap();

function hexToRgba(hex, alpha = 1) {
  let h = String(hex || '#000000').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = Number.parseInt(h, 16);
  if (!Number.isFinite(n) || h.length !== 6) return `rgba(0,0,0,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** 供 core 测试使用：返回圆角矩形逐行像素 span。保留旧实现避免无谓改动。 */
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

export function roundRectPath(ctx, x, y, w, h, radius = 0) {
  const r = Math.max(0, Math.min(Number(radius) || 0, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  if (r <= 0.001) {
    ctx.rect(x, y, w, h);
    return;
  }
  if (typeof ctx.arcTo === 'function') {
    // 真圆弧圆角：圆形旋钮、胶囊按钮与 Smartisan 实体按键保持一致。
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function fillRoundRect(ctx, x, y, w, h, radius, fill, fill2 = null, alpha = 1) {
  w = Math.max(0, Number(w) || 0);
  h = Math.max(0, Number(h) || 0);
  if (!w || !h || !fill || alpha <= 0) return;
  ctx.save();
  if (alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
  roundRectPath(ctx, x, y, w, h, radius || 0);
  if (fill2 && fill2 !== fill) {
    let grad = null;
    try { grad = ctx.createLinearGradient(0, y, 0, y + h); } catch (_) { grad = null; }
    if (grad && typeof grad.addColorStop === 'function') {
      grad.addColorStop(0, fill);
      grad.addColorStop(0.52, fill);
      grad.addColorStop(1, fill2);
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = fill;
    }
  } else {
    ctx.fillStyle = fill;
  }
  ctx.fill();
  ctx.restore();
}

export function strokeRoundRect(ctx, x, y, w, h, radius, thickness, stroke, alpha = 1) {
  w = Math.max(0, Number(w) || 0);
  h = Math.max(0, Number(h) || 0);
  const t = Math.max(0.75, Number(thickness) || 1);
  if (!w || !h || !stroke || alpha <= 0) return;
  ctx.save();
  if (alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = t;
  roundRectPath(ctx, x + t / 2, y + t / 2, Math.max(0, w - t), Math.max(0, h - t), Math.max(0, (radius || 0) - t / 2));
  ctx.stroke();
  ctx.restore();
}

/* ---------------- 材质纹理 ---------------- */

function makeTile(kind) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  const S = 160;
  canvas.width = S;
  canvas.height = S;
  const c = canvas.getContext('2d');
  if (!c) return null;
  let seed = kind === 'wood' ? 90713 : kind === 'leather' ? 41027 : kind === 'linen' ? 77101 : 12017;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  if (kind === 'wood') {
    // 纵向木纹：深浅相间的长纤维与细微导管
    for (let i = 0; i < 46; i++) {
      const x0 = rand() * S;
      const amp = 1.5 + rand() * 4;
      const freq = 0.018 + rand() * 0.025;
      const phase = rand() * Math.PI * 2;
      c.strokeStyle = rand() > 0.5
        ? `rgba(18,8,4,${0.05 + rand() * 0.09})`
        : `rgba(235,190,130,${0.025 + rand() * 0.045})`;
      c.lineWidth = 0.6 + rand() * 1.8;
      c.beginPath();
      for (let y = -4; y <= S + 4; y += 4) {
        const x = x0 + Math.sin(y * freq + phase) * amp;
        if (y === -4) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    }
    for (let i = 0; i < 260; i++) {
      c.fillStyle = `rgba(20,10,5,${0.03 + rand() * 0.06})`;
      c.fillRect(rand() * S, rand() * S, 0.7 + rand(), 2 + rand() * 7);
    }
  } else if (kind === 'leather') {
    for (let i = 0; i < 2600; i++) {
      const x = rand() * S, y = rand() * S;
      const light = rand() > 0.5;
      c.fillStyle = light
        ? `rgba(255,240,215,${0.025 + rand() * 0.04})`
        : `rgba(20,10,5,${0.035 + rand() * 0.06})`;
      c.beginPath();
      c.ellipse(x, y, 0.6 + rand() * 1.8, 0.4 + rand() * 1.2, rand() * 3.14, 0, Math.PI * 2);
      c.fill();
    }
  } else if (kind === 'linen') {
    for (let i = 0; i < S; i += 3) {
      c.fillStyle = `rgba(60,40,20,${0.028 + rand() * 0.02})`;
      c.fillRect(i + rand() * 0.6, 0, 0.7, S);
      c.fillStyle = `rgba(255,248,232,${0.03 + rand() * 0.025})`;
      c.fillRect(0, i + rand() * 0.6, S, 0.7);
    }
  } else {
    // 纸张：细纤维与暖色斑点
    for (let i = 0; i < 1100; i++) {
      const x = rand() * S, y = rand() * S;
      const len = 2 + rand() * 12;
      const ang = rand() * Math.PI;
      c.strokeStyle = rand() > 0.45
        ? `rgba(95,65,35,${0.025 + rand() * 0.035})`
        : `rgba(255,252,240,${0.06 + rand() * 0.08})`;
      c.lineWidth = 0.55 + rand() * 0.5;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      c.stroke();
    }
    for (let i = 0; i < 420; i++) {
      c.fillStyle = `rgba(80,52,26,${0.025 + rand() * 0.04})`;
      c.fillRect(rand() * S, rand() * S, 0.8 + rand() * 1.2, 0.8 + rand() * 1.2);
    }
  }
  return canvas;
}

export function getTexturePattern(ctx, kind = 'paper') {
  if (!ctx || typeof ctx.createPattern !== 'function') return null;
  let bucket = patternCache.get(ctx);
  if (!bucket) {
    bucket = new Map();
    patternCache.set(ctx, bucket);
  }
  if (bucket.has(kind)) return bucket.get(kind);
  const tile = makeTile(kind);
  let pattern = null;
  if (tile) {
    try { pattern = ctx.createPattern(tile, 'repeat'); } catch (_) { pattern = null; }
  }
  bucket.set(kind, pattern);
  return pattern;
}

function fillTexture(ctx, kind, x, y, w, h, alpha = 1) {
  const pat = getTexturePattern(ctx, kind);
  if (!pat) return;
  ctx.save();
  ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
  ctx.fillStyle = pat;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

export function drawBackdrop(ctx, node, width, height) {
  ctx.save();
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, node.top || '#1a60e8');
  grad.addColorStop(0.48, node.mid || node.top || '#1a60e8');
  grad.addColorStop(1, node.bot || '#0c39c4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  if (node.texture) {
    fillTexture(ctx, node.texture, 0, 0, width, height, node.textureAlpha ?? 1);
  }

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

  // Smartisan 8「知微光照」：斜向掠过界面的柔和光带。
  if (node.beam) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const b = ctx.createLinearGradient(width * 0.05, 0, width * 0.95, height * 0.52);
    b.addColorStop(0, 'rgba(255,255,255,0)');
    b.addColorStop(0.34, 'rgba(255,255,255,0.02)');
    b.addColorStop(0.48, `rgba(255,255,255,${node.beam})`);
    b.addColorStop(0.6, 'rgba(255,255,255,0.02)');
    b.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = b;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  if (node.vig > 0) {
    ctx.save();
    ctx.translate(width * 0.5, height * 0.46);
    ctx.scale(width, height);
    const v = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.78);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(0.6, `rgba(28,38,58,${node.vig * 0.10})`);
    v.addColorStop(1, `rgba(28,38,58,${Math.min(0.6, node.vig * 0.42)})`);
    ctx.fillStyle = v;
    ctx.fillRect(-0.5, -0.46, 1, 1);
    ctx.restore();
  }

  // 顶部柔光，做出冷白玻璃面板的通透层次。
  if (node.sheen !== false) {
    const sheen = ctx.createLinearGradient(0, 0, 0, height * 0.22);
    sheen.addColorStop(0, `rgba(255,255,255,${node.sheenAlpha ?? 0.5})`);
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, width, height * 0.22);
  }
  ctx.restore();
}

function drawIconLegacy(ctx, node) {
  const size = node.size || 16;
  const x = node.cx ?? 0;
  const y = node.cy ?? 0;
  drawSmartIcon(ctx, node.name, x, y, size, node.color || '#2b2118', { alpha: node.alpha });
}

/** 旧场景协议绘制（保留供历史调用/降级测试使用）。 */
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
        }
        break;
      case 'text': {
        const text = node.str ?? node.text ?? '';
        if (!text) break;
        ctx.save();
        if (node.alpha !== undefined && node.alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * node.alpha;
        drawPixelText(ctx, text, node.x, node.y, {
          size: node.size || 12,
          color: node.color || '#2b2118',
          align: node.align || 'left',
          maxWidth: node.maxWidth || 0,
          shadow: node.shadow || null,
        });
        ctx.restore();
        break;
      }
      case 'icon':
        drawIconLegacy(ctx, node);
        break;
      case 'levels': {
        const hs = node.heights || [4, 9, 6];
        ctx.save();
        ctx.fillStyle = node.color || '#b0733a';
        for (let i = 0; i < 3; i++) {
          const hgt = Math.max(1, Math.round(hs[i] || 1));
          fillRoundRect(ctx, Math.round(node.x + i * 3), Math.round(node.y - hgt), 2, hgt, 1, node.color || '#b0733a');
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