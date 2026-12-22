import { describe, it, expect, vi } from 'vitest';
import { PixelUI } from '../src/ui/PixelUI.js';
import { h } from '../src/ui/nodes.js';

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
    get(_t, prop) {
      if (prop === 'setTransform' || prop === 'clearRect' || prop === 'fillRect' || prop === 'drawImage') {
        return () => {};
      }
      return () => {};
    },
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

describe('PixelUI 触摸路由', () => {
  it('按设计画布偏移命中，并派发 down/tap', () => {
    const vc = makeFakeVc();
    const ui = new PixelUI(vc, { designWidth: 240, designHeight: 480 });
    const calls = [];
    const scene = [];
    ui.mount({
      update: () => false,
      draw: () => [
        h.hit({ x: 10, y: 20, w: 100, h: 50, id: 'box', onDown: () => calls.push('down'), onTap: () => calls.push('tap') }),
        ...scene,
      ],
    });
    ui.render(1000);
    // 设计坐标 (50,40) 在 256×512 画布上的偏移为 (8,16)
    ui.touch.inject('down', 58, 56, { time: 1000 });
    expect(ui.isPressed('box')).toBe(true);
    expect(calls).toEqual(['down']);
    ui.touch.inject('up', 58, 56, { time: 1100 });
    expect(ui.isPressed('box')).toBe(false);
    expect(calls).toEqual(['down', 'tap']);
    ui.render(1200);
    // 画布外的点不命中
    ui.touch.inject('down', 2, 2, { time: 1300 });
    ui.touch.inject('up', 2, 2, { time: 1350 });
    expect(calls).toEqual(['down', 'tap']);
    ui.dispose();
  });

  it('运行中切换分辨率后重新计算居中偏移并保持触摸命中', () => {
    const vc = makeFakeVc(256, 512);
    const ui = new PixelUI(vc, { designWidth: 240, designHeight: 480 });
    expect(ui.ox).toBe(8);
    expect(ui.oy).toBe(16);
    ui.setResolution(256, 544);
    expect(ui.width).toBe(256);
    expect(ui.height).toBe(544);
    expect(ui.ox).toBe(8);
    expect(ui.oy).toBe(32);
    expect(ui.touch.width).toBe(256);
    expect(ui.touch.height).toBe(544);
    const calls = [];
    ui.mount({
      update: () => false,
      draw: () => [h.hit({ x: 10, y: 20, w: 100, h: 50, id: 'box', onTap: () => calls.push('tap') })],
    });
    ui.render(1000);
    ui.touch.inject('down', 8 + 50, 32 + 40, { time: 1100 });
    ui.touch.inject('up', 8 + 50, 32 + 40, { time: 1200 });
    expect(calls).toEqual(['tap']);
    ui.dispose();
  });

  it('拖动超过阈值不触发 tap，触发 drag 与 move 标记', () => {
    const vc = makeFakeVc();
    const ui = new PixelUI(vc, { designWidth: 240, designHeight: 480 });
    const events = [];
    ui.mount({
      update: () => false,
      draw: () => [
        h.hit({
          x: 0, y: 0, w: 240, h: 480, id: 'scroll',
          onDown: () => events.push('down'),
          onDrag: (e) => events.push('drag:' + e.dy),
          onUp: (e) => events.push('up:' + e.moved),
          onTap: () => events.push('tap'),
        }),
      ],
    });
    ui.render(1000);
    ui.touch.inject('down', 8 + 100, 16 + 400, { time: 1000 });
    ui.touch.inject('move', 8 + 100, 16 + 360, { time: 1060 });
    ui.touch.inject('up', 8 + 100, 16 + 360, { time: 1120 });
    expect(events[0]).toBe('down');
    expect(events.some((e) => e.startsWith('drag:'))).toBe(true);
    expect(events).toContain('up:true');
    expect(events).not.toContain('tap');
    ui.dispose();
  });
});

describe('PixelUI 帧率节流与场景绘制', () => {
  it('render 先 clear、再 translate 到居中偏移，并收集 hit', () => {
    const vc = makeFakeVc();
    const ops = [];
    const ctx = new Proxy({}, {
      get(_t, prop) {
        return (...args) => { ops.push([prop, ...args]); };
      },
      set() { return true; },
    });
    vc.getContext = () => ctx;
    const ui = new PixelUI(vc, { designWidth: 240, designHeight: 480, fps: 15 });
    ui.mount({
      update: () => false,
      draw: () => [h.hit({ x: 10, y: 20, w: 30, h: 40, id: 'a' })],
    });
    ui.render(1000);
    const setTransformIdx = ops.findIndex((o) => o[0] === 'setTransform');
    const clearIdx = ops.findIndex((o) => o[0] === 'clearRect');
    expect(setTransformIdx).toBeGreaterThanOrEqual(0);
    expect(ops[setTransformIdx]).toEqual(['setTransform', 1, 0, 0, 1, 0, 0]);
    expect(clearIdx).toBeGreaterThan(setTransformIdx);
    expect(ops[clearIdx]).toEqual(['clearRect', 0, 0, 256, 512]);
    expect(ops.some((o) => o[0] === 'translate' && o[1] === 8 && o[2] === 16)).toBe(true);
    expect(ui.hits.map((x) => x.id)).toEqual(['a']);
    // 节流：15fps 间隔 66.7ms，间隔不足 60ms 时不重绘，超过后重绘
    const before = ops.length;
    ui._running = true;
    ui._dirty = true;
    ui._lastNow = 1000;
    ui._lastDraw = 1000;
    ui._loop(1050);
    expect(ops.length).toBe(before);
    expect(ui._dirty).toBe(true);
    ui._lastNow = 1050;
    ui._loop(1080);
    expect(ops.length).toBeGreaterThan(before);
    ui.stop();
    ui.dispose();
  });
});