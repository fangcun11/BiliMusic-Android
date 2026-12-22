/** 场景节点构造器：轻量、无状态，返回普通对象。 */
export const h = {
  backdrop(props) {
    return { type: 'backdrop', ...props };
  },
  box(props) {
    return { type: 'box', ...props };
  },
  text(str, x, y, options = {}) {
    return { type: 'text', str, x, y, ...options };
  },
  icon(name, cx, cy, size, color, alpha) {
    return alpha === undefined
      ? { type: 'icon', name, cx, cy, size, color }
      : { type: 'icon', name, cx, cy, size, color, alpha };
  },
  levels(x, y, heights, color) {
    return { type: 'levels', x, y, heights, color };
  },
  hit(props) {
    return { type: 'hit', ...props };
  },
  custom(draw) {
    return { type: 'custom', draw };
  },
  clip(x, y, w, h, children) {
    return { type: 'clip', x, y, w, h, children };
  },
  group(children) {
    return { type: 'group', children };
  },
};