/**
 * 声明式点阵 UI 组件构造器。
 *
 * 所有组件都是纯函数，只返回普通对象（vnode），不依赖 React / DOM。
 * 坐标与尺寸以 LED 虚拟屏逻辑像素为单位；RootCanvas 的尺寸由 PixelUI
 * 按当前虚拟分辨率传入。
 */

function withDefaults(type, defaults, props) {
  const p = props && typeof props === 'object' ? props : {};
  const node = { ...defaults, ...p, type };
  if (node.children === undefined) node.children = [];
  return node;
}

/** 根画布：铺满整块虚拟屏，可带渐变背景，子节点按 Stack 方式覆盖。 */
export function RootCanvas(props = {}) {
  const node = withDefaults('root', { background: null, children: [] }, props);
  return node;
}

/** 纵向弹性布局。 */
export function Column(props = {}) {
  return withDefaults('column', {
    gap: 0, padding: 0, align: 'stretch', justify: 'start', children: [],
  }, props);
}

/** 横向弹性布局。 */
export function Row(props = {}) {
  return withDefaults('row', {
    gap: 0, padding: 0, align: 'stretch', justify: 'start', children: [],
  }, props);
}

/**
 * 层叠布局。子节点支持 x / y / right / bottom、alignX / alignY、dx / dy。
 * alignX: left | center | right；alignY: top | center | bottom。
 */
export function Stack(props = {}) {
  return withDefaults('stack', { padding: 0, children: [] }, props);
}

/** 居中容器。 */
export function Center(props = {}) {
  return withDefaults('center', { padding: 0, children: [] }, props);
}

/** 等宽网格布局。 */
export function Grid(props = {}) {
  return withDefaults('grid', { columns: 2, gap: 4, padding: 0, children: [] }, props);
}

/** 可滚动裁剪容器，子节点纵向排列，内容可超出视口。 */
export function ScrollView(props = {}) {
  return withDefaults('scroll', {
    offset: 0, padding: 0, gap: 0, showScrollbar: false,
    scrollbarColor: '#8ec2ff', children: [],
  }, props);
}

/** 弹性空白占位。 */
export function Spacer(props = {}) {
  return withDefaults('spacer', { flex: 1 }, props);
}

/** 纯色 / 渐变 / 描边矩形（叶子节点）。 */
export function Box(props = {}) {
  return withDefaults('box', {}, props);
}

/** 点阵文字（叶子节点）。 */
export function Text(props = {}) {
  const p = props && typeof props === 'object' ? props : {};
  const text = p.text !== undefined ? p.text : (typeof p.children === 'string' ? p.children : '');
  return withDefaults('text', {
    text: String(text ?? ''), size: 12, color: '#ffffff', align: 'left', maxWidth: 0,
  }, p);
}

/** 位图图标（叶子节点）。 */
export function Icon(props = {}) {
  return withDefaults('icon', { name: '', size: 16, color: '#ffffff' }, props);
}

/** 三柱电平/跳动条（叶子节点）。 */
export function Levels(props = {}) {
  return withDefaults('levels', { heights: [4, 9, 6], color: '#3fe7ff', w: 8, h: 10 }, props);
}

/** 自定义绘制节点；draw(ctx, ui, box, node, now)。 */
export function Custom(props = {}) {
  return withDefaults('custom', {}, props);
}

/**
 * 可点击 / 可拖拽容器（Stack 语义）。
 * children 可以是节点数组，也可以是 ({ pressed, ui }) => nodes 的函数。
 */
export function Pressable(props = {}) {
  return withDefaults('pressable', { padding: 0, children: [] }, props);
}