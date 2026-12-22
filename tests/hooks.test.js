import { describe, it, expect } from 'vitest';
import { PixelUI } from '../src/ui/PixelUI.js';
import { RootCanvas, Text } from '../src/ui/components.js';
import { useRef, useState, useMemo, useCallback, withHookScope } from '../src/ui/hooks.js';

function makeFakeVc(width = 256, height = 512) {
  const target = {
    _listeners: new Map(),
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); },
    getBoundingClientRect() { return { left: 0, top: 0, width: 256, height: 512 }; },
  };
  const ctx = new Proxy({}, {
    get() { return () => {}; },
    set() { return true; },
  });
  return {
    width,
    height,
    displayCanvas: target,
    getContext() { return ctx; },
    invalidate() {},
  };
}

describe('PixelUI 轻量级 hooks', () => {
  it('useRef 跨渲染、跨分辨率切换返回同一个 {current} 对象，且不触发重绘', () => {
    const ui = new PixelUI(makeFakeVc());
    const seen = [];
    let renders = 0;
    ui.mount({
      update: () => false,
      view: () => {
        renders++;
        const r = useRef(0);
        seen.push(r);
        return RootCanvas({ children: [] });
      },
    });
    ui.render(1000);
    ui.render(1100);
    expect(renders).toBe(2);
    expect(seen[0]).toBe(seen[1]);
    seen[0].current = 42;
    expect(ui._dirty).toBe(false);
    ui.setResolution(256, 544);
    ui.render(1200);
    expect(seen[2]).toBe(seen[0]);
    expect(seen[2].current).toBe(42);
    ui.dispose();
  });

  it('useState 支持惰性初始值、值/updater 更新、setter 稳定且同值不触发重绘', () => {
    const ui = new PixelUI(makeFakeVc());
    let initCalls = 0;
    let renders = 0;
    let setCount = null;
    let firstSetter = null;
    const seen = [];
    ui.mount({
      update: () => false,
      view: () => {
        renders++;
        const [n, setN] = useState(() => { initCalls++; return 1; });
        seen.push(n);
        if (!firstSetter) firstSetter = setN;
        expect(setN).toBe(firstSetter);
        setCount = setN;
        return RootCanvas({ children: [Text({ text: String(n) })] });
      },
    });
    ui.render(1000);
    expect(seen).toEqual([1]);
    expect(initCalls).toBe(1);
    expect(ui._dirty).toBe(false);

    setCount(2);
    expect(ui._dirty).toBe(true);
    ui.render(1100);
    expect(seen).toEqual([1, 2]);

    setCount((v) => v + 3);
    ui.render(1200);
    expect(seen).toEqual([1, 2, 5]);
    expect(initCalls).toBe(1);

    ui.render(1300);
    expect(ui._dirty).toBe(false);
    setCount(5);
    expect(ui._dirty).toBe(false);
    expect(renders).toBe(4);
    ui.dispose();
  });

  it('不在 view 内调用 hook 或改变 hook 调用顺序时给出明确错误', () => {
    expect(() => useState(0)).toThrow(/只能在 PixelUI\.render/);
    expect(() => useRef(0)).toThrow(/只能在 PixelUI\.render/);

    const ui = new PixelUI(makeFakeVc());
    let phase = 0;
    ui.mount({
      update: () => false,
      view: () => {
        if (phase === 0) useState(0);
        else useRef(0);
        return RootCanvas({ children: [] });
      },
    });
    ui.render(1000);
    phase = 1;
    expect(() => ui.render(1100)).toThrow(/Hooks 调用顺序发生变化/);
    // 抛错后 hooks 上下文必须关闭，避免污染下一次渲染
    expect(() => useState(0)).toThrow(/只能在 PixelUI\.render/);
    ui.dispose();
  });

  it('useMemo / useCallback 按 deps 浅比较缓存，deps 变化后重新计算', () => {
    const ui = new PixelUI(makeFakeVc());
    let computes = 0;
    let dep = 1;
    let value = null;
    let cb = null;
    let freeComputes = 0;
    let freeValue = null;
    ui.mount({
      update: () => false,
      view: () => {
        value = useMemo(() => { computes++; return { dep }; }, [dep]);
        cb = useCallback(() => dep, [dep]);
        freeValue = useMemo(() => ++freeComputes);
        return RootCanvas({ children: [] });
      },
    });
    ui.render(1000);
    const v1 = value;
    const c1 = cb;
    expect(computes).toBe(1);
    expect(freeComputes).toBe(1);
    ui.render(1100);
    expect(computes).toBe(1);
    expect(value).toBe(v1);
    expect(cb).toBe(c1);
    expect(freeComputes).toBe(2);
    expect(freeValue).toBe(2);

    dep = 2;
    ui.render(1200);
    expect(computes).toBe(2);
    expect(value).not.toBe(v1);
    expect(value.dep).toBe(2);
    expect(cb).not.toBe(c1);
    expect(cb()).toBe(2);
    ui.dispose();
  });

  it('withHookScope 隔离条件渲染页面的槽位，切页后状态互不串位且各自保留', () => {
    const ui = new PixelUI(makeFakeVc());
    let scope = 'home';
    let homeSet = null;
    let playerSet = null;
    const vals = {};
    ui.mount({
      update: () => false,
      view: () => {
        if (scope === 'home') {
          withHookScope('page:home', () => {
            const [v, set] = useState(10);
            vals.home = v;
            homeSet = set;
          });
        } else {
          withHookScope('page:player', () => {
            const [v, set] = useState(20);
            vals.player = v;
            playerSet = set;
          });
        }
        return RootCanvas({ children: [] });
      },
    });
    ui.render(1000);
    expect(vals.home).toBe(10);
    expect(vals.player).toBeUndefined();

    homeSet(11);
    scope = 'player';
    ui.render(1100);
    expect(vals.player).toBe(20);

    playerSet(21);
    scope = 'home';
    ui.render(1200);
    expect(vals.home).toBe(11);

    scope = 'player';
    ui.render(1300);
    expect(vals.player).toBe(21);
    ui.dispose();
  });

  it('重新 mount 会重置 hook 槽位', () => {
    const ui = new PixelUI(makeFakeVc());
    let set = null;
    let val = null;
    const view = () => {
      const [n, setN] = useState(0);
      val = n;
      set = setN;
      return RootCanvas({ children: [] });
    };
    ui.mount({ update: () => false, view });
    ui.render(1000);
    set(5);
    ui.render(1100);
    expect(val).toBe(5);
    ui.mount({ update: () => false, view });
    ui.render(1200);
    expect(val).toBe(0);
    ui.dispose();
  });
});