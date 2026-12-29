/**
 * 布局树绘制后端：把 layoutTree 生成的布局树画到平滑 2D Canvas，
 * 同时收集 Pressable / ScrollView 的命中区域、IME 目标矩形。
 *
 * 视觉层采用锤子 Smartisan OS 拟物语言：
 * - 暖纸/木纹/皮革背景与柔和落影
 * - 圆角实体卡片、顶部高光与底部压暗、缝线描边
 * - 平滑无衬线文字与矢量图标
 */
import { fillRoundRect, strokeRoundRect, drawBackdrop, roundRectPath, getTexturePattern } from './draw.js';
import { drawPixelText, fitText } from './font.js';
import { drawSmartIcon } from './smartIcons.js';

function padOf(node) {
  const p = node && node.padding !== undefined ? node.padding : 0;
  if (typeof p === 'number') return { t: p, r: p, b: p, l: p };
  if (!p || typeof p !== 'object') return { t: 0, r: 0, b: 0, l: 0 };
  return { t: p.t ?? p.top ?? 0, r: p.r ?? p.right ?? 0, b: p.b ?? p.bottom ?? 0, l: p.l ?? p.left ?? 0 };
}

function intersection(a, b) {
  if (!a) return b;
  if (!b) return a;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const btm = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, r - x), h: Math.max(0, btm - y) };
}

function applyGrain(ctx, node, x, y, w, h, r) {
  const kind = node.grain;
  if (!kind) return;
  const pat = getTexturePattern(ctx, typeof kind === 'string' ? kind : 'leather');
  if (!pat) return;
  const strength = typeof node.grainAlpha === 'number' ? node.grainAlpha : 0.9;
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  ctx.globalAlpha = (ctx.globalAlpha ?? 1) * strength;
  ctx.fillStyle = pat;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function applyBevel(ctx, x, y, w, h, r, strength = 1) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  const grad = ctx.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, `rgba(255,255,255,${0.30 * strength})`);
  grad.addColorStop(0.16, `rgba(255,255,255,${0.10 * strength})`);
  grad.addColorStop(0.55, 'rgba(255,255,255,0)');
  grad.addColorStop(0.88, 'rgba(24,36,58,0)');
  grad.addColorStop(1, `rgba(24,36,58,${0.10 * strength})`);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function paintDecoration(ctx, node, x, y, w, h, pressed) {
  const radius = Math.max(0, Math.min(Number(node.r) || 0, w / 2, h / 2));
  const alpha = node.alpha ?? 1;
  const fill = pressed && node.pressFill ? node.pressFill : (node.fill || node.fill2 || null);
  const fill2 = pressed && node.pressFill ? null : node.fill2;
  const stroke = pressed && node.pressStroke ? node.pressStroke : node.stroke;
  const rounded = radius >= 2.5;
  const big = rounded && w >= 40 && h >= 28;
  const isCard = rounded && w < 250 && h < 440 && h > 12;

  if ((fill || fill2) && alpha > 0) {
    const wantShadow = node.shadow !== false && isCard && node.shadow !== null;
    if (wantShadow) {
      ctx.save();
      ctx.shadowColor = node.shadowColor || 'rgba(40,56,86,0.18)';
      ctx.shadowBlur = node.shadowBlur ?? (big ? 5.5 : 3);
      ctx.shadowOffsetX = node.shadowX ?? 0;
      ctx.shadowOffsetY = node.shadowY ?? (big ? 2.4 : 1.4);
      fillRoundRect(ctx, x, y, w, h, radius, fill, fill2, alpha);
      ctx.restore();
    } else {
      fillRoundRect(ctx, x, y, w, h, radius, fill, fill2, alpha);
    }

    if (rounded && (big || node.bevel)) {
      ctx.save();
      if (alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
      applyBevel(ctx, x, y, w, h, radius, node.bevel === false ? 0 : (node.bevelStrength ?? 1));
      ctx.restore();
    }
    if (node.grain) applyGrain(ctx, node, x, y, w, h, radius);
    if (pressed && !node.pressFill) {
      ctx.save();
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.fillStyle = 'rgba(18,9,3,0.16)';
      ctx.fill();
      ctx.restore();
    }
  }

  if (stroke && alpha > 0) {
    strokeRoundRect(ctx, x, y, w, h, radius, node.strokeWidth || 1, stroke, alpha);
  }

  if (node.stitch && rounded && w > 24 && h > 16) {
    ctx.save();
    if (alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
    ctx.strokeStyle = node.stitch;
    ctx.lineWidth = node.stitchWidth || 0.8;
    ctx.setLineDash(node.stitchDash || [2.4, 2.0]);
    const inset = node.stitchInset ?? 3.2;
    roundRectPath(ctx, x + inset, y + inset, Math.max(0, w - inset * 2), Math.max(0, h - inset * 2), Math.max(0, radius - inset * 0.7));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  if (node.innerTop) {
    ctx.save();
    ctx.strokeStyle = node.innerTop;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x + radius + 2, y + 1.2);
    ctx.lineTo(x + w - radius - 2, y + 1.2);
    ctx.stroke();
    ctx.restore();
  }
}

function wrapHitCallbacks(node, originX, originY, w, h, clip) {
  const wrap = (fn) => {
    if (typeof fn !== 'function') return undefined;
    return (ev) => fn({
      ...ev,
      x: (ev.x ?? 0) - originX,
      y: (ev.y ?? 0) - originY,
      rootX: ev.x,
      rootY: ev.y,
    });
  };
  return {
    id: node.id ?? null,
    x: originX,
    y: originY,
    w,
    h,
    clip: clip ? { ...clip } : null,
    ime: !!node.ime,
    onDown: wrap(node.onDown),
    onDrag: wrap(node.onDrag),
    onUp: wrap(node.onUp),
    onTap: wrap(node.onTap),
    onWheel: wrap(node.onWheel),
  };
}

function isLegacyVc(ui) {
  return !ui || !ui.vc || !ui.vc.smooth;
}

/**
 * 绘制布局树。
 * 返回 { hits, imeRect }；hits 按绘制顺序保存，PixelUI 倒序做命中测试。
 */
export function paintTree(ctx, root, env = {}) {
  const hits = [];
  let imeRect = null;
  const ui = env.ui;
  const now = env.now ?? 0;

  const paintNode = (node, originX, originY, clip) => {
    if (!node) return;
    const x = originX + (node.x || 0);
    const y = originY + (node.y || 0);
    const w = node.w || 0;
    const h = node.h || 0;

    switch (node.type) {
      case 'root': {
        if (node.background) {
          drawBackdrop(ctx, { ...node.background, w, h }, w, h);
        }
        for (const child of node.children || []) paintNode(child, x, y, clip);
        break;
      }
      case 'column':
      case 'row':
      case 'grid':
      case 'center': {
        paintDecoration(ctx, node, x, y, w, h, false);
        for (const child of node.children || []) paintNode(child, x, y, clip);
        break;
      }
      case 'stack': {
        paintDecoration(ctx, node, x, y, w, h, false);
        for (const child of node.children || []) paintNode(child, x, y, clip);
        break;
      }
      case 'pressable': {
        const pressed = !!(ui && ui.isPressed && ui.isPressed(node.id));
        paintDecoration(ctx, node, x, y, w, h, pressed);
        if (node.id || node.onTap || node.onDown || node.onDrag || node.onUp || node.onWheel) {
          hits.push(wrapHitCallbacks(node, x, y, w, h, clip));
        }
        if (node.ime) imeRect = { x, y, w, h, visible: true };
        for (const child of node.children || []) paintNode(child, x, y, clip);
        break;
      }
      case 'scroll': {
        const pad = padOf(node);
        const vx = x + pad.l;
        const vy = y + pad.t;
        const vw = Math.max(0, w - pad.l - pad.r);
        const vh = Math.max(0, h - pad.t - pad.b);
        const vp = { x: vx, y: vy, w: vw, h: vh };
        paintDecoration(ctx, node, x, y, w, h, false);
        if (node.id || node.onTap || node.onDown || node.onDrag || node.onUp || node.onWheel) {
          hits.push(wrapHitCallbacks(node, vx, vy, vw, vh, clip));
        }
        const innerClip = intersection(clip, vp);
        const content = node.content;
        const offset = Math.round(Number(node.offset) || 0);
        if (content && content.children && content.children.length) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(vx, vy, vw, vh);
          ctx.clip();
          for (const child of content.children) {
            paintNode(child, vx, vy - offset, innerClip);
          }
          ctx.restore();
        }
        if (node.showScrollbar && content && content.h > vh && vh > 0) {
          const max = Math.max(1, content.h - vh);
          const clamped = Math.max(0, Math.min(offset, max));
          const th = Math.max(24, Math.round((vh * vh) / content.h));
          const ty = vy + Math.round((clamped / max) * Math.max(0, vh - th));
          fillRoundRect(ctx, vx + vw - 2.2, ty, 2.2, Math.min(vh, th), 1.1, node.scrollbarColor || '#a98b66', null, 0.85);
        }
        break;
      }
      case 'box': {
        paintDecoration(ctx, node, x, y, w, h, false);
        break;
      }
      case 'text': {
        const text = node.text ?? '';
        if (!text) break;
        const size = node.size ?? 12;
        // 平滑文字以视觉中心对齐：基线约在中心下方 0.35em。
        const baseline = y + h / 2 + size * 0.35;
        let anchorX = x;
        if (node.align === 'center') anchorX = x + w / 2;
        else if (node.align === 'right') anchorX = x + w;
        ctx.save();
        if (node.alpha !== undefined && node.alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * node.alpha;
        drawPixelText(ctx, text, anchorX, baseline, {
          size,
          weight: node.weight,
          color: node.color || '#2b2118',
          align: node.align || 'left',
          maxWidth: node.maxWidth || 0,
          shadow: node.shadow || null,
          shadowAlpha: node.shadowAlpha,
          letterSpacing: node.letterSpacing,
        });
        ctx.restore();
        break;
      }
      case 'icon': {
        const size = node.size ?? 16;
        const cx = x + w / 2;
        const cy = y + h / 2;
        ctx.save();
        if (node.alpha !== undefined && node.alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * node.alpha;
        drawSmartIcon(ctx, node.name, cx, cy, size, node.color || '#2b2118', {
          shadow: node.shadow === undefined ? true : node.shadow,
          shadowColor: node.shadowColor,
        });
        ctx.restore();
        break;
      }
      case 'levels': {
        const hs = node.heights || [4, 9, 6];
        const bw = 2.2, gap = 1.5;
        const totalW = bw * 3 + gap * 2;
        const sx = x + (w - totalW) / 2;
        for (let i = 0; i < 3; i++) {
          const bh = Math.max(2, Math.min(h, hs[i] || 2));
          fillRoundRect(ctx, sx + i * (bw + gap), y + h - bh, bw, bh, 1.1, node.color || '#b0733a');
        }
        break;
      }
      case 'custom': {
        if (typeof node.draw === 'function') {
          ctx.save();
          node.draw(ctx, ui, { x, y, w, h }, node, now);
          ctx.restore();
        }
        break;
      }
      case 'spacer':
      default:
        break;
    }
  };

  paintNode(root, 0, 0, null);
  return { hits, imeRect };
}

/** 供组件/测试导出：按盒子高度计算单行文字应在的基线。 */
export function baselineForBox(box, size = 12) {
  return box.y + box.h / 2 + size * 0.35;
}

export { fitText };