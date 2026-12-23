import { describe, it, expect, vi, afterEach } from 'vitest';
import { createMp3App } from '../src/mp3/app.js';
import { layoutTree } from '../src/ui/layout.js';
import { EQ_PRESETS } from '../src/mp3/audioFx.js';

function makeFakeVc(width = 256, height = 512) {
  const target = {
    addEventListener() {}, removeEventListener() {},
    getBoundingClientRect() { return { left: 0, top: 0, width, height }; },
  };
  const ctx = new Proxy({}, { get() { return () => {}; }, set() { return true; } });
  return { width, height, displayCanvas: target, getContext() { return ctx; }, invalidate() {} };
}

function walk(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  const children = node.children;
  if (typeof children === 'function') walk(children({ pressed: false }), out);
  else if (Array.isArray(children)) for (const child of children) walk(child, out);
  return out;
}

function byId(tree, id) {
  return walk(tree).find((n) => n.id === id) || null;
}

function makeFakeAudio() {
  return {
    preload: '', style: {}, dataset: {}, src: '', paused: true, readyState: 0, currentTime: 0, duration: NaN,
    addEventListener() {}, removeEventListener() {},
    load() {}, pause() { this.paused = true; },
    play() { this.paused = false; return Promise.resolve(); },
  };
}

function makeParam(value = 0) {
  return {
    value,
    setTargetAtTime(next) { this.value = next; },
    setValueAtTime(next) { this.value = next; },
    cancelScheduledValues() {},
  };
}

function makeNode(extra = {}) {
  const node = {
    connected: [],
    connect(target) { this.connected.push(target); },
    disconnect() { this.connected = []; },
    ...extra,
  };
  return node;
}

function makeFakeAudioContextClass() {
  const instances = [];
  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 1;
      this.destination = makeNode();
      this.sourceEls = [];
      this.resumeCalls = 0;
      this.analyserData = new Float32Array(2048);
      this.nodes = { gains: [], filters: [], analysers: [], compressors: [] };
      instances.push(this);
    }
    createGain() { const n = makeNode({ gain: makeParam(1) }); this.nodes.gains.push(n); return n; }
    createBiquadFilter() {
      const n = makeNode({ type: 'lowpass', frequency: makeParam(350), Q: makeParam(1), gain: makeParam(0) });
      this.nodes.filters.push(n);
      return n;
    }
    createAnalyser() {
      const ctx = this;
      const n = makeNode({
        fftSize: 2048, smoothingTimeConstant: 0,
        getFloatTimeDomainData(buf) { buf.set(ctx.analyserData.subarray(0, buf.length)); },
      });
      this.nodes.analysers.push(n);
      return n;
    }
    createDynamicsCompressor() {
      const n = makeNode({
        threshold: makeParam(-24), knee: makeParam(30), ratio: makeParam(12),
        attack: makeParam(0.003), release: makeParam(0.25),
      });
      this.nodes.compressors.push(n);
      return n;
    }
    createMediaElementSource(el) { this.sourceEls.push(el); return makeNode(); }
    resume() { this.resumeCalls += 1; this.state = 'running'; return Promise.resolve(); }
    close() { this.closed = true; this.state = 'closed'; return Promise.resolve(); }
  }
  return { FakeAudioContext, instances };
}

function makeApi(overrides = {}) {
  return {
    audioCacheAvailable: vi.fn(() => false),
    audioCacheStats: vi.fn(async () => ({ total: 0, count: 0 })),
    resolveTrack: vi.fn(async () => ({
      bvid: 'BV1', cid: 123, duration: 10,
      streams: [{ id: 30280, kbps: 192, mimeType: 'audio/mp4', urls: ['https://cdn.example/a.m4s'] }],
    })),
    getLyrics: vi.fn(async () => ({ lines: null })),
    buildAudioCandidates: vi.fn(() => [{ url: 'https://localhost/__bili_audio?u=x', streamIndex: 0, urlIndex: 0 }]),
    qualityLabel: vi.fn(() => '192K'),
    ...overrides,
  };
}

afterEach(() => {
  delete globalThis.AudioContext;
});

describe('LED 版重写音效设置', () => {
  it('支持时显示声场均衡入口，进入子面板可开关、切预设、切增强、切响度、重置', () => {
    const { FakeAudioContext, instances } = makeFakeAudioContextClass();
    globalThis.AudioContext = FakeAudioContext;
    const audio = makeFakeAudio();
    const app = createMp3App({ vc: makeFakeVc(), audio, api: makeApi(), autoStart: false, prefs: {} });

    app.state.settingsOpen = true;
    let tree = app.view(app.ui, 1000);
    expect(byId(tree, 'setting-fx')).toBeTruthy();
    app.actions.activateSetting('setting-fx');
    expect(app.state.fxOpen).toBe(true);
    tree = app.view(app.ui, 1000);
    expect(byId(tree, 'fx-panel')).toBeTruthy();
    expect(byId(tree, 'fx-enabled')).toBeTruthy();
    expect(byId(tree, 'fx-loudness')).toBeFalsy();

    app.actions.activateSetting('fx-enabled');
    expect(app.state.fxEnabled).toBe(true);
    expect(instances).toHaveLength(1);
    expect(instances[0].sourceEls).toEqual([audio]);
    tree = app.view(app.ui, 1000);
    for (const id of ['fx-loudness', 'fx-preset', 'fx-boost', 'fx-reset', 'fx-back']) {
      expect(byId(tree, id)).toBeTruthy();
    }
    expect(app.state.eqPreset).toBe('flat');
    expect(app.state.boostDb).toBe(0);

    app.actions.activateSetting('fx-preset');
    expect(app.state.eqPreset).toBe('pop');
    expect(instances[0].nodes.filters[1].gain.value).toBe(EQ_PRESETS.pop.gains[1]);
    app.actions.activateSetting('fx-boost');
    expect(app.state.boostDb).toBe(2);
    expect(instances[0].nodes.gains[2].gain.value).toBeCloseTo(Math.pow(10, 2 / 20), 5);
    app.actions.activateSetting('fx-loudness');
    expect(app.state.loudnessLeveling).toBe(false);
    app.actions.activateSetting('fx-reset');
    expect(app.state.eqPreset).toBe('flat');
    expect(app.state.boostDb).toBe(0);
    expect(app.state.loudnessLeveling).toBe(true);

    app.actions.handleBack();
    expect(app.state.fxOpen).toBe(false);
    expect(app.state.settingsOpen).toBe(true);
    app.actions.handleBack();
    expect(app.state.settingsOpen).toBe(false);
    app.destroy();
  });

  it('无 AudioContext 时隐藏入口，不影响其它设置', () => {
    const app = createMp3App({ vc: makeFakeVc(), api: makeApi(), autoStart: false, prefs: {} });
    app.state.settingsOpen = true;
    const tree = app.view(app.ui, 1000);
    expect(byId(tree, 'setting-fps')).toBeTruthy();
    expect(byId(tree, 'setting-fx')).toBeFalsy();
    app.destroy();
  });

  it('三档分辨率下设置主面板与音效子面板都在屏幕内', () => {
    const { FakeAudioContext } = makeFakeAudioContextClass();
    globalThis.AudioContext = FakeAudioContext;
    for (const height of [512, 544, 576]) {
      const audio = makeFakeAudio();
      const app = createMp3App({
        vc: makeFakeVc(256, height), audio, api: makeApi({ audioCacheAvailable: () => true }),
        autoStart: false, prefs: { autoCache: true, fxEnabled: true, eqPreset: 'rock', boostDb: 4 },
      });
      app.state.settingsOpen = true;
      app.state.cacheTotal = 12 * 1024 * 1024;
      app.state.cacheCount = 3;
      for (const panelId of ['settings-panel', 'fx-panel']) {
        app.state.fxOpen = panelId === 'fx-panel';
        const tree = app.view(app.ui, 1000);
        const root = layoutTree(tree, 256, height, { ui: app.ui, now: 1000 });
        const collect = (node, out = []) => {
          if (!node || typeof node !== 'object') return out;
          out.push(node);
          for (const child of node.children || []) collect(child, out);
          return out;
        };
        const panel = collect(root).find((n) => n.id === panelId);
        expect(panel).toBeTruthy();
        expect(panel.y).toBeGreaterThanOrEqual(0);
        expect(panel.y + panel.h).toBeLessThanOrEqual(height + 1);
      }
      app.destroy();
    }
  });
});

describe('LED 版音效播放接入', () => {
  it('启动时按已保存偏好接入音效链路；切换歌曲重置响度修正并恢复上下文', async () => {
    const { FakeAudioContext, instances } = makeFakeAudioContextClass();
    globalThis.AudioContext = FakeAudioContext;
    const audio = makeFakeAudio();
    const app = createMp3App({
      vc: makeFakeVc(), audio, api: makeApi(), autoStart: false,
      prefs: { fxEnabled: true, eqPreset: 'bass', boostDb: 4, loudnessLeveling: true },
    });
    expect(app.state.fxEnabled).toBe(true);
    expect(instances).toHaveLength(1);
    const ctx = instances[0];
    expect(ctx.sourceEls).toEqual([audio]);
    expect(ctx.nodes.filters[0].gain.value).toBe(EQ_PRESETS.bass.gains[0]);
    expect(ctx.nodes.compressors[0].ratio.value).toBe(10);

    app.state.tracks = [{ bvid: 'BV1', title: '测试歌曲', artist: '', duration: 10 }];
    ctx.state = 'suspended';
    const before = ctx.resumeCalls;
    await app.actions.playTrack(0, { autoplay: true });
    expect(ctx.resumeCalls).toBeGreaterThan(before);
    expect(ctx.state).toBe('running');
    expect(app.state.playing).toBe(true);
    app.destroy();
  });
});