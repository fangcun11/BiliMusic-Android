/**
 * 轻量布局引擎：纯函数 + 整数像素，把声明式组件树变成带相对坐标的布局树。
 * 支持 flex 风格的 Column / Row、Stack 绝对定位、Center、Grid、ScrollView。
 */
import { measureText, fitText } from './font.js';

const FILL = 'fill';

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;
}

function isFill(v) {
  return v === FILL || v === '100%';
}

function padOf(node) {
  const p = node && node.padding !== undefined ? node.padding : (node && node.pad !== undefined ? node.pad : 0);
  if (typeof p === 'number') {
    const n = Math.max(0, Math.round(p));
    return { t: n, r: n, b: n, l: n };
  }
  if (!p || typeof p !== 'object') return { t: 0, r: 0, b: 0, l: 0 };
  return {
    t: Math.max(0, num(p.t ?? p.top) ?? 0),
    r: Math.max(0, num(p.r ?? p.right) ?? 0),
    b: Math.max(0, num(p.b ?? p.bottom) ?? 0),
    l: Math.max(0, num(p.l ?? p.left) ?? 0),
  };
}

function gapOf(node) {
  return num(node && node.gap) ?? 0;
}

function lineHeight(size) {
  // 平滑字体按真实字号占位，避免大字号文本与相邻行重叠。
  return Math.max(11, Math.ceil(size * 1.28));
}

export function flattenChildren(value) {
  const out = [];
  const walk = (v) => {
    if (v === null || v === undefined || v === false || v === true) return;
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    if (typeof v === 'object' && typeof v.type === 'string') out.push(v);
  };
  walk(value);
  return out;
}

function resolveChildren(node, env) {
  if (node.type === 'pressable' && typeof node.children === 'function') {
    const pressed = !!(env && env.ui && typeof env.ui.isPressed === 'function' && env.ui.isPressed(node.id));
    const result = node.children({ pressed, ui: env?.ui });
    return flattenChildren(result);
  }
  return flattenChildren(node.children);
}

function flexWeight(child, dir) {
  const mainProp = dir === 'column' ? child.h : child.w;
  if (num(mainProp) != null) return 0;
  const f = Number(child.flex);
  if (Number.isFinite(f) && f > 0) return f;
  return isFill(mainProp) ? 1 : 0;
}

/* ================= 测量（自然尺寸） ================= */

export function measureNode(node, availW = 0, availH = 0, env = {}) {
  if (!node || typeof node !== 'object') return { w: 0, h: 0 };
  availW = Math.max(0, num(availW) ?? 0);
  availH = Math.max(0, num(availH) ?? 0);

  const wNum = num(node.w);
  const hNum = num(node.h);
  const fillW = isFill(node.w);
  const fillH = isFill(node.h);

  switch (node.type) {
    case 'root': {
      const w = wNum ?? (fillW ? availW : (availW || 0));
      const h = hNum ?? (fillH ? availH : (availH || 0));
      return { w: Math.max(0, Math.round(w)), h: Math.max(0, Math.round(h)) };
    }
    case 'spacer':
      return { w: wNum ?? (fillW ? availW : 0), h: hNum ?? (fillH ? availH : 0) };
    case 'text': {
      const size = node.size ?? 12;
      const lh = lineHeight(size);
      const raw = String(node.text ?? '');
      const str = node.maxWidth ? fitText(raw, size, node.maxWidth) : raw;
      const tw = measureText(str, size);
      return {
        w: wNum ?? (fillW ? availW : tw),
        h: hNum ?? (fillH ? availH : lh),
      };
    }
    case 'icon': {
      const s = Math.max(1, num(node.size) ?? 16);
      return {
        w: wNum ?? (fillW ? availW : s),
        h: hNum ?? (fillH ? availH : s),
      };
    }
    case 'levels': {
      return {
        w: wNum ?? (fillW ? availW : (num(node.w) ?? 8)),
        h: hNum ?? (fillH ? availH : (num(node.h) ?? 10)),
      };
    }
    case 'box': {
      return {
        w: wNum ?? (fillW ? availW : 0),
        h: hNum ?? (fillH ? availH : 0),
      };
    }
    case 'custom': {
      if (typeof node.measure === 'function') {
        const m = node.measure({ availW, availH, ui: env?.ui }) || {};
        return {
          w: wNum ?? (fillW ? availW : (num(m.w) ?? 0)),
          h: hNum ?? (fillH ? availH : (num(m.h) ?? 0)),
        };
      }
      return {
        w: wNum ?? (fillW ? availW : 0),
        h: hNum ?? (fillH ? availH : 0),
      };
    }
    case 'column':
    case 'row':
      return measureFlex(node, availW, availH, env, node.type === 'column' ? 'column' : 'row');
    case 'stack':
    case 'pressable':
      return measureStack(node, availW, availH, env);
    case 'center': {
      const pad = padOf(node);
      const w = wNum ?? (fillW ? availW : null);
      const h = hNum ?? (fillH ? availH : null);
      const innerAvailW = Math.max(0, (w ?? availW) - pad.l - pad.r);
      const innerAvailH = Math.max(0, (h ?? availH) - pad.t - pad.b);
      let maxW = 0, maxH = 0;
      for (const c of resolveChildren(node, env)) {
        const m = measureNode(c, innerAvailW, innerAvailH, env);
        maxW = Math.max(maxW, m.w);
        maxH = Math.max(maxH, m.h);
      }
      return {
        w: w ?? (pad.l + pad.r + maxW),
        h: h ?? (pad.t + pad.b + maxH),
      };
    }
    case 'grid':
      return measureGrid(node, availW, availH, env);
    case 'scroll':
      return measureScroll(node, availW, availH, env);
    default:
      return { w: wNum ?? (fillW ? availW : 0), h: hNum ?? (fillH ? availH : 0) };
  }
}

function measureFlex(node, availW, availH, env, dir) {
  const pad = padOf(node);
  const gap = gapOf(node);
  const children = resolveChildren(node, env);
  const w = num(node.w) ?? (isFill(node.w) ? availW : null);
  const h = num(node.h) ?? (isFill(node.h) ? availH : null);
  const innerW = Math.max(0, (w ?? availW) - pad.l - pad.r);
  const innerH = Math.max(0, (h ?? availH) - pad.t - pad.b);
  const widthKnown = w != null || (dir === 'row' ? false : false);
  const heightKnown = h != null;
  const align = node.align || 'stretch';

  let mainSum = 0;
  let crossMax = 0;
  for (const child of children) {
    const flex = flexWeight(child, dir);
    const mainProp = dir === 'column' ? child.h : child.w;
    const crossProp = dir === 'column' ? child.w : child.h;
    const crossKnown = dir === 'column' ? (w != null) : (h != null);
    let crossSize = num(crossProp);
    if (crossSize == null) {
      if (isFill(crossProp) || (crossProp == null && align === 'stretch' && crossKnown)) {
        crossSize = dir === 'column' ? innerW : innerH;
      }
    }
    const mAvailW = dir === 'column' ? (crossSize ?? innerW) : innerW;
    const mAvailH = dir === 'row' ? (crossSize ?? innerH) : innerH;
    const m = measureNode(child, mAvailW, mAvailH, env);
    if (crossSize == null) crossSize = dir === 'column' ? m.w : m.h;
    let mainSize;
    if (num(mainProp) != null) mainSize = num(mainProp);
    else if (flex > 0) mainSize = 0;
    else mainSize = dir === 'column' ? m.h : m.w;
    mainSum += mainSize;
    crossMax = Math.max(crossMax, crossSize || 0);
  }
  const gaps = gap * Math.max(0, children.length - 1);
  const outW = w ?? (pad.l + pad.r + (dir === 'column' ? crossMax : mainSum + gaps));
  const outH = h ?? (pad.t + pad.b + (dir === 'column' ? mainSum + gaps : crossMax));
  return { w: Math.max(0, Math.round(outW)), h: Math.max(0, Math.round(outH)) };
}

function measureStack(node, availW, availH, env) {
  const pad = padOf(node);
  const children = resolveChildren(node, env);
  const w = num(node.w) ?? (isFill(node.w) ? availW : null);
  const h = num(node.h) ?? (isFill(node.h) ? availH : null);
  const innerAvailW = Math.max(0, (w ?? availW) - pad.l - pad.r);
  const innerAvailH = Math.max(0, (h ?? availH) - pad.t - pad.b);
  if (w != null && h != null) return { w, h };
  let maxW = 0;
  let maxH = 0;
  for (const child of children) {
    const m = measureNode(child, innerAvailW, innerAvailH, env);
    const cw = num(child.w) ?? (isFill(child.w) ? innerAvailW : m.w);
    const ch = num(child.h) ?? (isFill(child.h) ? innerAvailH : m.h);
    const x0 = num(child.x) ?? 0;
    const y0 = num(child.y) ?? 0;
    maxW = Math.max(maxW, x0 + cw);
    maxH = Math.max(maxH, y0 + ch);
  }
  return {
    w: w ?? (pad.l + pad.r + maxW),
    h: h ?? (pad.t + pad.b + maxH),
  };
}

function measureGrid(node, availW, availH, env) {
  const pad = padOf(node);
  const gap = gapOf(node);
  const cols = Math.max(1, num(node.columns) ?? 2);
  const children = resolveChildren(node, env);
  const w = num(node.w) ?? (isFill(node.w) ? availW : null);
  const h = num(node.h) ?? (isFill(node.h) ? availH : null);
  const innerW = Math.max(0, (w ?? availW) - pad.l - pad.r);
  const innerH = Math.max(0, (h ?? availH) - pad.t - pad.b);
  const cellW = Math.max(0, Math.floor((innerW - gap * (cols - 1)) / cols));
  const rows = Math.max(1, Math.ceil(children.length / cols));
  const rowHeights = new Array(rows).fill(0);
  let maxW = 0;
  children.forEach((child, i) => {
    const m = measureNode(child, cellW, innerH, env);
    const r = Math.floor(i / cols);
    rowHeights[r] = Math.max(rowHeights[r], m.h);
    maxW = Math.max(maxW, m.w);
  });
  const naturalH = rowHeights.reduce((a, b) => a + b, 0) + gap * Math.max(0, rows - 1) + pad.t + pad.b;
  const naturalW = pad.l + pad.r + cellW * cols + gap * (cols - 1);
  return { w: w ?? naturalW, h: h ?? Math.max(naturalH, h ?? 0) };
}

function measureScroll(node, availW, availH, env) {
  const pad = padOf(node);
  const gap = gapOf(node);
  const children = resolveChildren(node, env);
  const w = num(node.w) ?? (isFill(node.w) ? availW : null);
  const h = num(node.h) ?? (isFill(node.h) ? availH : null);
  const innerW = Math.max(0, (w ?? availW) - pad.l - pad.r);
  let contentH = 0;
  let maxW = 0;
  for (const child of children) {
    let cw = num(child.w);
    if (cw == null) {
      if (isFill(child.w) || child.w == null) cw = innerW;
      else cw = measureNode(child, innerW, 0, env).w;
    }
    const m = measureNode(child, cw, 0, env);
    const ch = num(child.h) ?? m.h;
    contentH += ch;
    maxW = Math.max(maxW, cw);
  }
  contentH += gap * Math.max(0, children.length - 1);
  const natural = pad.t + pad.b + contentH;
  return {
    w: w ?? (pad.l + pad.r + maxW),
    h: h ?? (availH > 0 ? Math.min(natural, availH) : natural),
  };
}

/* ================= 布局（给定盒子） ================= */

export function layoutTree(root, width, height, env = {}) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const laid = layoutNode(root, w, h, env);
  laid.x = 0;
  laid.y = 0;
  return laid;
}

export function layoutNode(node, width, height, env = {}) {
  const w = Math.max(0, Math.round(width));
  const h = Math.max(0, Math.round(height));
  const base = { ...node, w, h, children: [] };
  switch (node.type) {
    case 'root':
      base.children = layoutStackChildren(node, w, h, env);
      return base;
    case 'column':
      base.children = layoutFlexChildren(node, w, h, env, 'column');
      return base;
    case 'row':
      base.children = layoutFlexChildren(node, w, h, env, 'row');
      return base;
    case 'stack':
    case 'pressable':
      base.children = layoutStackChildren(node, w, h, env);
      return base;
    case 'center':
      base.children = layoutCenterChildren(node, w, h, env);
      return base;
    case 'grid':
      base.children = layoutGridChildren(node, w, h, env);
      return base;
    case 'scroll': {
      const content = layoutScrollContent(node, w, h, env);
      base.content = content;
      return base;
    }
    default:
      return base;
  }
}

function layoutFlexChildren(node, w, h, env, dir) {
  const pad = padOf(node);
  const gap = gapOf(node);
  const innerW = Math.max(0, w - pad.l - pad.r);
  const innerH = Math.max(0, h - pad.t - pad.b);
  const innerMain = dir === 'column' ? innerH : innerW;
  const innerCross = dir === 'column' ? innerW : innerH;
  const children = resolveChildren(node, env);
  const n = children.length;
  if (!n) return [];
  const align = node.align || 'stretch';

  const items = children.map((child) => {
    const flex = flexWeight(child, dir);
    const mainProp = dir === 'column' ? child.h : child.w;
    const crossProp = dir === 'column' ? child.w : child.h;
    let crossSize = num(crossProp);
    if (crossSize == null && (isFill(crossProp) || (crossProp == null && align === 'stretch'))) {
      crossSize = innerCross;
    }
    const mAvailW = dir === 'column' ? (crossSize ?? innerCross) : innerMain;
    const mAvailH = dir === 'row' ? (crossSize ?? innerCross) : innerMain;
    const m = measureNode(child, mAvailW, mAvailH, env);
    if (crossSize == null) crossSize = dir === 'column' ? m.w : m.h;
    let mainSize = null;
    const mNum = num(mainProp);
    if (mNum != null) mainSize = mNum;
    else if (flex <= 0) mainSize = dir === 'column' ? m.h : m.w;
    return { child, flex, crossSize: Math.max(0, Math.round(crossSize)), mainSize };
  });

  const gapTotal = gap * Math.max(0, n - 1);
  const fixed = items.reduce((s, it) => s + (it.mainSize ?? 0), 0);
  const flexItems = items.filter((it) => it.flex > 0);
  const remaining = Math.max(0, innerMain - gapTotal - fixed);
  if (flexItems.length) {
    const totalFlex = flexItems.reduce((s, it) => s + it.flex, 0);
    const shares = flexItems.map((it) => Math.floor((remaining * it.flex) / totalFlex));
    let rest = remaining - shares.reduce((s, v) => s + v, 0);
    // 取整余数按顺序补到前面的弹性项，保证主轴精确填满且不把余数全堆到最后一项
    flexItems.forEach((it, idx) => {
      it.mainSize = Math.max(0, shares[idx] + (rest > 0 ? 1 : 0));
      if (rest > 0) rest--;
    });
  } else {
    for (const it of items) if (it.mainSize == null) it.mainSize = 0;
  }

  const usedMain = items.reduce((s, it) => s + (it.mainSize ?? 0), 0) + gapTotal;
  const leftover = Math.max(0, innerMain - usedMain);
  const justify = node.justify || 'start';
  let startPad = 0;
  let between = 0;
  if (!flexItems.length && leftover > 0) {
    if (justify === 'center') startPad = Math.floor(leftover / 2);
    else if (justify === 'end') startPad = leftover;
    else if (justify === 'between' && n > 1) between = Math.floor(leftover / (n - 1));
    else if (justify === 'around') {
      const sp = Math.floor(leftover / (2 * n));
      startPad = sp;
      between = sp;
    }
  }

  let cursor = (dir === 'column' ? pad.t : pad.l) + startPad;
  const crossStart = dir === 'column' ? pad.l : pad.t;
  const laid = [];
  for (const it of items) {
    let crossPos = crossStart;
    if (it.crossSize < innerCross) {
      if (align === 'center') crossPos += Math.floor((innerCross - it.crossSize) / 2);
      else if (align === 'end' || align === 'right' || align === 'bottom') crossPos += innerCross - it.crossSize;
    }
    const mainSize = Math.max(0, Math.round(it.mainSize ?? 0));
    const cw = dir === 'column' ? it.crossSize : mainSize;
    const ch = dir === 'column' ? mainSize : it.crossSize;
    const childLaid = layoutNode(it.child, cw, ch, env);
    childLaid.x = Math.round(dir === 'column' ? crossPos : cursor);
    childLaid.y = Math.round(dir === 'column' ? cursor : crossPos);
    laid.push(childLaid);
    cursor += mainSize + gap + between;
  }
  return laid;
}

function stackChildMetrics(child, innerW, innerH, env) {
  const x0 = num(child.x);
  const y0 = num(child.y);
  const r0 = num(child.right);
  const b0 = num(child.bottom);
  const m0 = measureNode(child, innerW, innerH, env);

  let cw;
  if (num(child.w) != null) cw = num(child.w);
  else if (isFill(child.w)) {
    if (x0 != null && r0 != null) cw = innerW - x0 - r0;
    else if (x0 != null) cw = innerW - x0;
    else if (r0 != null) cw = innerW - r0;
    else cw = innerW;
  } else cw = m0.w;
  cw = Math.max(0, Math.round(cw));

  const m = measureNode(child, cw, innerH, env);
  let ch;
  if (num(child.h) != null) ch = num(child.h);
  else if (isFill(child.h)) {
    if (y0 != null && b0 != null) ch = innerH - y0 - b0;
    else if (y0 != null) ch = innerH - y0;
    else if (b0 != null) ch = innerH - b0;
    else ch = innerH;
  } else ch = m.h;
  ch = Math.max(0, Math.round(ch));

  const align = child.align;
  const alignX = child.alignX ?? (align === 'center' ? 'center' : align === 'right' ? 'right' : 'left');
  const alignY = child.alignY ?? (align === 'center' ? 'center' : align === 'bottom' ? 'bottom' : 'top');

  let px;
  if (x0 != null) px = x0;
  else if (r0 != null) px = innerW - r0 - cw;
  else if (alignX === 'center') px = Math.floor((innerW - cw) / 2);
  else if (alignX === 'right') px = innerW - cw;
  else px = 0;

  let py;
  if (y0 != null) py = y0;
  else if (b0 != null) py = innerH - b0 - ch;
  else if (alignY === 'center') py = Math.floor((innerH - ch) / 2);
  else if (alignY === 'bottom') py = innerH - ch;
  else py = 0;

  px += num(child.dx) ?? 0;
  py += num(child.dy) ?? 0;
  return { cw, ch, px: Math.round(px), py: Math.round(py) };
}

function layoutStackChildren(node, w, h, env) {
  const pad = padOf(node);
  const innerW = Math.max(0, w - pad.l - pad.r);
  const innerH = Math.max(0, h - pad.t - pad.b);
  const children = resolveChildren(node, env);
  const laid = [];
  for (const child of children) {
    const m = stackChildMetrics(child, innerW, innerH, env);
    const childLaid = layoutNode(child, m.cw, m.ch, env);
    childLaid.x = pad.l + m.px;
    childLaid.y = pad.t + m.py;
    laid.push(childLaid);
  }
  return laid;
}

function layoutCenterChildren(node, w, h, env) {
  const pad = padOf(node);
  const innerW = Math.max(0, w - pad.l - pad.r);
  const innerH = Math.max(0, h - pad.t - pad.b);
  const children = resolveChildren(node, env);
  const laid = [];
  for (const child of children) {
    const m0 = measureNode(child, innerW, innerH, env);
    const cw = num(child.w) ?? (isFill(child.w) ? innerW : m0.w);
    const ch = num(child.h) ?? (isFill(child.h) ? innerH : m0.h);
    const m = measureNode(child, cw, innerH, env);
    const finalH = num(child.h) ?? (isFill(child.h) ? innerH : m.h);
    const childLaid = layoutNode(child, cw, finalH, env);
    childLaid.x = pad.l + Math.floor((innerW - cw) / 2);
    childLaid.y = pad.t + Math.floor((innerH - finalH) / 2);
    laid.push(childLaid);
  }
  return laid;
}

function layoutGridChildren(node, w, h, env) {
  const pad = padOf(node);
  const gap = gapOf(node);
  const cols = Math.max(1, num(node.columns) ?? 2);
  const innerW = Math.max(0, w - pad.l - pad.r);
  const innerH = Math.max(0, h - pad.t - pad.b);
  const children = resolveChildren(node, env);
  const laid = [];
  if (!children.length) return laid;
  const rows = Math.max(1, Math.ceil(children.length / cols));
  const baseCol = Math.floor((innerW - gap * (cols - 1)) / cols);
  const baseRow = Math.floor((innerH - gap * (rows - 1)) / rows);
  const colRem = (innerW - gap * (cols - 1)) - baseCol * cols;
  const rowRem = (innerH - gap * (rows - 1)) - baseRow * rows;
  const colEdges = [];
  let cx = pad.l;
  for (let c = 0; c < cols; c++) {
    const cw = baseCol + (c === cols - 1 ? colRem : 0);
    colEdges.push({ x: cx, w: cw });
    cx += cw + gap;
  }
  children.forEach((child, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const ch = baseRow + (r === rows - 1 ? rowRem : 0);
    const cell = colEdges[c];
    const cw = num(child.w) ?? cell.w;
    const childH = num(child.h) ?? ch;
    const childLaid = layoutNode(child, cw, childH, env);
    childLaid.x = cell.x;
    childLaid.y = pad.t + r * (baseRow + gap);
    laid.push(childLaid);
  });
  return laid;
}

function layoutScrollContent(node, w, h, env) {
  const pad = padOf(node);
  const gap = gapOf(node);
  const innerW = Math.max(0, w - pad.l - pad.r);
  const children = resolveChildren(node, env);
  const laid = [];
  let cursor = 0;
  for (const child of children) {
    let cw = num(child.w);
    if (cw == null) {
      if (isFill(child.w) || child.w == null) cw = innerW;
      else cw = measureNode(child, innerW, 0, env).w;
    }
    const m = measureNode(child, cw, 0, env);
    const ch = Math.max(0, Math.round(num(child.h) ?? m.h));
    const childLaid = layoutNode(child, Math.max(0, Math.round(cw)), ch, env);
    childLaid.x = 0;
    childLaid.y = cursor;
    laid.push(childLaid);
    cursor += ch + gap;
  }
  const contentH = Math.max(0, cursor - (children.length ? gap : 0));
  return { w: innerW, h: contentH, children: laid };
}