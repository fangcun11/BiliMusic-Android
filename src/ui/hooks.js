/**
 * 轻量级 hooks：只在 PixelUI.render() 调用 view() 期间生效。
 *
 * 状态按「调用顺序 + 当前作用域」保存在 PixelUI 实例的槽位数组里，
 * 不依赖组件实例或外部框架。useState 的 setter 修改槽位后会调用
 * invalidate() 触发下一次重绘；useRef 修改 .current 不会触发重绘。
 *
 * 约束：
 * - 只在 view() 及其调用的普通函数顶层调用，不能放进条件分支或循环；
 * - 条件渲染的多个页面可用 withHookScope('page:home', () => ...) 隔离槽位。
 */

let active = null;

/** 由 PixelUI.render() 在调用 view 前开启 hooks 上下文，返回后关闭。 */
export function withHookRender(ui, fn) {
  const prev = active;
  active = { ui, scope: 'root', index: 0 };
  try {
    return fn();
  } finally {
    active = prev;
  }
}

export function isHooking() {
  return !!active;
}

function scopeSlots(scope) {
  const ui = active.ui;
  if (!ui._hookScopes) ui._hookScopes = new Map();
  let slots = ui._hookScopes.get(scope);
  if (!slots) {
    slots = [];
    ui._hookScopes.set(scope, slots);
  }
  return slots;
}

function nextSlot(type) {
  if (!active) {
    throw new Error('Hooks 只能在 PixelUI.render() 调用 view() 期间使用');
  }
  const slots = scopeSlots(active.scope);
  const index = active.index++;
  let slot = slots[index];
  if (!slot) {
    slot = { type };
    slots[index] = slot;
  } else if (slot.type !== type) {
    throw new Error(`Hooks 调用顺序发生变化：第 ${index + 1} 个 hook 从 ${slot.type} 变成了 ${type}`);
  }
  return slot;
}

/** 返回跨渲染持久的 { current } 对象；修改 .current 不会触发重绘。 */
export function useRef(initialValue) {
  const slot = nextSlot('ref');
  if (!('value' in slot)) slot.value = { current: initialValue };
  return slot.value;
}

/** 返回 [value, setValue]；setValue 支持值或 updater，值变化时触发 invalidate。 */
export function useState(initialValue) {
  const slot = nextSlot('state');
  if (!('value' in slot)) {
    slot.value = typeof initialValue === 'function' ? initialValue() : initialValue;
    const ui = active.ui;
    slot.setter = (next) => {
      const value = typeof next === 'function' ? next(slot.value) : next;
      if (Object.is(value, slot.value)) return;
      slot.value = value;
      if (!ui._disposed) ui.invalidate();
    };
  }
  return [slot.value, slot.setter];
}

/** deps 为数组时浅比较缓存；省略 deps 则每次渲染重新计算（与常见 hooks 语义一致）。 */
export function useMemo(factory, deps) {
  if (typeof factory !== 'function') throw new TypeError('useMemo 需要工厂函数');
  if (deps !== undefined && !Array.isArray(deps)) throw new TypeError('useMemo 的 deps 需要是数组');
  if (deps === undefined) return factory();
  const slot = nextSlot('memo');
  const prev = slot.deps;
  const changed = !prev
    || prev.length !== deps.length
    || deps.some((d, i) => !Object.is(d, prev[i]));
  if (changed) {
    slot.value = factory();
    slot.deps = deps.slice();
  }
  return slot.value;
}

/** 等价于 useMemo(() => callback, deps)，用于稳定回调引用。 */
export function useCallback(callback, deps) {
  return useMemo(() => callback, deps);
}

/**
 * 给一段 view 分配独立的 hooks 槽位；适合条件渲染的多个页面。
 * 不在渲染期间调用时直接执行 fn()。
 */
export function withHookScope(key, fn) {
  if (typeof fn !== 'function') throw new TypeError('withHookScope 需要函数');
  if (!active) return fn();
  const prevScope = active.scope;
  const prevIndex = active.index;
  active.scope = String(key);
  active.index = 0;
  try {
    return fn();
  } finally {
    active.scope = prevScope;
    active.index = prevIndex;
  }
}