/**
 * 布局树绘制后端：把 layoutTree 生成的布局树画到 2D Canvas，
 * 同时收集 Pressable / ScrollView 的命中区域、IME 目标矩形。
 */
import { fillRoundRect, strokeRoundRect, drawBackdrop } from './draw.js';
import { drawPixelText, fitText, fontSpec } from './font.js';
import { getIconRuns } from './icons.js';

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

function paintDecoration(ctx, node, x, y, w, h, pressed) {
  const fill = pressed && node.pressFill ? node.pressFill : node.fill;
  const fill2 = pressed && node.pressFill ? null : node.fill2;
  const stroke = pressed && node.pressStroke ? node.pressStroke : node.stroke;
  const alpha = node.alpha ?? 1;
  if (fill || fill2) {
    fillRoundRect(ctx, x, y, w, h, node.r || 0, fill || fill2, fill2, alpha);
  }
  if (stroke) {
    strokeRoundRect(ctx, x, y, w, h, node.r || 0, node.strokeWidth || 1, stroke, alpha);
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
          fillRoundRect(ctx, vx + vw - 2, ty, 2, Math.min(vh, th), 0, node.scrollbarColor || '#8ec2ff', null, 1);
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
        const f = fontSpec(size);
        const asc = Math.round(f.m.asc * f.k);
        const lineH = size >= 24 ? 24 : (size <= 10 ? 10 : 12);
        const baseline = y + Math.round((h - lineH) / 2) + asc;
        let anchorX = x;
        if (node.align === 'center') anchorX = x + Math.floor(w / 2);
        else if (node.align === 'right') anchorX = x + w;
        ctx.save();
        if (node.alpha !== undefined && node.alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * node.alpha;
        drawPixelText(ctx, text, anchorX, baseline, {
          size,
          color: node.color || '#ffffff',
          align: node.align || 'left',
          maxWidth: node.maxWidth || 0,
          shadow: node.shadow || null,
        });
        ctx.restore();
        break;
      }
      case 'icon': {
        const runs = getIconRuns(node.name, node.size ?? 16);
        if (!runs) break;
        const ix = Math.round(x + w / 2 - runs.w / 2);
        const iy = Math.round(y + h / 2 - runs.h / 2);
        ctx.save();
        if (node.alpha !== undefined && node.alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * node.alpha;
        ctx.fillStyle = node.color || '#ffffff';
        for (const [row, start, len] of runs.runs) ctx.fillRect(ix + start, iy + row, len, 1);
        ctx.restore();
        break;
      }
      case 'levels': {
        const hs = node.heights || [4, 9, 6];
        ctx.save();
        ctx.fillStyle = node.color || '#3fe7ff';
        for (let i = 0; i < 3; i++) {
          const bh = Math.max(1, Math.round(hs[i] || 1));
          ctx.fillRect(Math.round(x + i * 3), Math.round(y + h - bh), 2, bh);
        }
        ctx.restore();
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
  const f = fontSpec(size);
  const asc = Math.round(f.m.asc * f.k);
  const lineH = size >= 24 ? 24 : (size <= 10 ? 10 : 12);
  return box.y + Math.round((box.h - lineH) / 2) + asc;
}

export { fitText };