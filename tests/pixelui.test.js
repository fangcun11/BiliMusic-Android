import { describe, it, expect } from 'vitest';
import { PixelUI } from '../src/ui/PixelUI.js';
import { RootCanvas, Stack, Pressable, Box } from '../src/ui/components.js';

function makeFakeVc(width = 256, height = 512) {
  const target = {
    _listeners: new Map(),
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); },
    getBoundingClientRect() { return { left: 0, top: 0, width: this._w || 256, height: this._h || 512 }; },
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

describe('PixelUI 声明式触摸路由', () => {
  it('根坐标命中 Pressable，回调拿到组件局部坐标并派发 down/tap', () => {
    const vc = makeFakeVc(256, 512);
    const ui = new PixelUI(vc);
    const calls = [];
    ui.mount({
      update: () => false,
      view: () => RootCanvas({
        children: [
          Pressable({
            id: 'box', x: 10, y: 20, w: 100, h: 50,
            onDown: (e) => calls.push(['down', e.x, e.y]),
            onTap: (e) => calls.push(['tap', e.x, e.y]),
          }),
        ],
      }),
    });
    ui.render(1000);
    ui.touch.inject('down', 30, 40, { time: 1000 });
    expect(ui.isPressed('box')).toBe(true);
    expect(calls).toEqual([['down', 20, 20]]);
    ui.touch.inject('up', 32, 44, { time: 1100 });
    expect(ui.isPressed('box')).toBe(false);
    expect(calls).toEqual([['down', 20, 20], ['tap', 22, 24]]);
    // 画布外 / 未命中区域不触发
    ui.touch.inject('down', 2, 2, { time: 1300 });
    ui.touch.inject('up', 2, 2, { time: 1350 });
    expect(calls).toHaveLength(2);
    ui.dispose();
  });

  it('嵌套 Pressable 子按钮命中优先于外层卡片', () => {
    const vc = makeFakeVc();
    const ui = new PixelUI(vc);
    const calls = [];
    ui.mount({
      update: () => false,
      view: () => RootCanvas({
        children: [
          Pressable({
            id: 'card', x: 0, y: 0, w: 200, h: 100,
            onTap: () => calls.push('card'),
            children: [
              Pressable({
                id: 'inner', x: 50, y: 20, w: 40, h: 40,
                onTap: () => calls.push('inner'),
                children: [Box({ w: 'fill', h: 'fill' })],
              }),
            ],
          }),
        ],
      }),
    });
    ui.render(0);
    ui.touch.inject('down', 60, 30, { time: 10 });
    ui.touch.inject('up', 60, 30, { time: 50 });
    expect(calls).toEqual(['inner']);
    ui.touch.inject('down', 10, 10, { time: 70 });
    ui.touch.inject('up', 10, 10, { time: 90 });
    expect(calls).toEqual(['inner', 'card']);
    ui.dispose();
  });

  it('运行中切换分辨率后根画布尺寸与触摸区域同步变化', () => {
    const vc = makeFakeVc(256, 512);
    const ui = new PixelUI(vc);
    ui.mount({
      update: () => false,
      view: (u) => RootCanvas({
        children: [
          Pressable({
            id: 'bottom', x: 0, y: u.height - 40, w: 'fill', h: 40,
            onTap: () => { ui._tapped = (ui._tapped || 0) + 1; },
          }),
        ],
      }),
    });
    ui.setResolution(256, 544);
    expect(ui.width).toBe(256);
    expect(ui.height).toBe(544);
    expect(ui.touch.width).toBe(256);
    expect(ui.touch.height).toBe(544);
    ui.render(1000);
    // 544 高度下底部热区在 y=504..544，原 512 高度的旧热区位置不再命中
    ui.touch.inject('down', 100, 480, { time: 1100 });
    ui.touch.inject('up', 100, 480, { time: 1150 });
    expect(ui._tapped || 0).toBe(0);
    ui.touch.inject('down', 100, 520, { time: 1200 });
    ui.touch.inject('up', 100, 520, { time: 1250 });
    expect(ui._tapped).toBe(1);
    ui.dispose();
  });

  it('拖动超过阈值不触发 tap，触发 drag 与 move 标记', () => {
    const vc = makeFakeVc();
    const ui = new PixelUI(vc);
    const events = [];
    const dragTimes = [];
    ui.mount({
      update: () => false,
      view: () => RootCanvas({
        children: [
          Pressable({
            id: 'scroll', x: 0, y: 0, w: 'fill', h: 'fill',
            onDown: () => events.push('down'),
            onDrag: (e) => {
              events.push('drag:' + Math.round(e.dy));
              dragTimes.push([e.dy, e.time]);
            },
            onUp: (e) => events.push('up:' + e.moved),
            onTap: () => events.push('tap'),
          }),
        ],
      }),
    });
    ui.render(1000);
    ui.touch.inject('down', 100, 400, { time: 1000 });
    ui.touch.inject('move', 100, 360, { time: 1060 });
    ui.touch.inject('up', 100, 360, { time: 1120 });
    expect(events[0]).toBe('down');
    expect(events.some((e) => e.startsWith('drag:'))).toBe(true);
    expect(events).toContain('up:true');
    expect(events).not.toContain('tap');
    // 抬起时补发的 drag 也必须带 time，否则惯性速度会算成 NaN
    expect(dragTimes.length).toBeGreaterThanOrEqual(2);
    for (const [, t] of dragTimes) expect(Number.isFinite(t)).toBe(true);
    expect(dragTimes[dragTimes.length - 1][1]).toBe(1120);
    ui.dispose();
  });

  it('ScrollView 裁剪内容、传递局部坐标并在视口外不命中', () => {
    const vc = makeFakeVc();
    const ui = new PixelUI(vc);
    const taps = [];
    ui.mount({
      update: () => false,
      view: () => RootCanvas({
        children: [
          Stack({
            w: 'fill', h: 'fill',
            children: [
              Pressable({
                id: 'list', x: 0, y: 80, w: 'fill', h: 200,
                onDown: () => {},
                onTap: (e) => taps.push(e.y),
              }),
            ],
          }),
        ],
      }),
    });
    ui.render(0);
    ui.touch.inject('down', 50, 120, { time: 10 });
    ui.touch.inject('up', 50, 120, { time: 30 });
    expect(taps).toEqual([40]);
    ui.touch.inject('down', 50, 20, { time: 40 });
    ui.touch.inject('up', 50, 20, { time: 60 });
    expect(taps).toEqual([40]);
    ui.dispose();
  });
});

describe('PixelUI 帧率节流与绘制', () => {
  it('render 先 clear，按根画布坐标绘制并收集 hit，无旧居中 translate', () => {
    const vc = makeFakeVc();
    const ops = [];
    const ctx = new Proxy({}, {
      get(_t, prop) {
        return (...args) => { ops.push([prop, ...args]); };
      },
      set() { return true; },
    });
    vc.getContext = () => ctx;
    const ui = new PixelUI(vc, { fps: 15 });
    ui.mount({
      update: () => false,
      view: () => RootCanvas({
        children: [Pressable({ id: 'a', x: 10, y: 20, w: 30, h: 40 })],
      }),
    });
    ui.render(1000);
    const setTransformIdx = ops.findIndex((o) => o[0] === 'setTransform');
    const clearIdx = ops.findIndex((o) => o[0] === 'clearRect');
    expect(setTransformIdx).toBeGreaterThanOrEqual(0);
    expect(ops[setTransformIdx]).toEqual(['setTransform', 1, 0, 0, 1, 0, 0]);
    expect(clearIdx).toBeGreaterThan(setTransformIdx);
    expect(ops[clearIdx]).toEqual(['clearRect', 0, 0, 256, 512]);
    expect(ops.some((o) => o[0] === 'translate')).toBe(false);
    expect(ui.hits.map((x) => x.id)).toEqual(['a']);
    expect(ui.hits[0]).toMatchObject({ x: 10, y: 20, w: 30, h: 40 });

    // 节流：15fps 间隔约 66.7ms，间隔不足时保留脏标记不下帧，超过后重绘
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