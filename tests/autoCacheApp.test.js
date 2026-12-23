import { describe, it, expect, vi } from 'vitest';
import { createMp3App } from '../src/mp3/app.js';
import { layoutTree } from '../src/ui/layout.js';

function makeFakeVc(width = 256, height = 512) {
  const target = {
    _listeners: new Map(),
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); },
    getBoundingClientRect() { return { left: 0, top: 0, width, height }; },
  };
  const ctx = new Proxy({}, { get() { return () => {}; }, set() { return true; } });
  return {
    width,
    height,
    displayCanvas: target,
    getContext() { return ctx; },
    invalidate() {},
  };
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

function makeCacheApi(overrides = {}) {
  return {
    audioCacheAvailable: vi.fn(() => true),
    audioCacheStats: vi.fn(async () => ({ total: 5 * 1024 * 1024, count: 2 })),
    cachedAudioIds: vi.fn(async () => new Set()),
    touchAudioCache: vi.fn(async () => {}),
    audioCacheUrl: vi.fn((id) => `https://localhost/__cache/${id}`),
    enqueueAudioCache: vi.fn(async () => true),
    trimAudioCache: vi.fn(async () => 0),
    clearAudioCache: vi.fn(async () => {}),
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

function makeApp(api, prefs = {}) {
  const vc = makeFakeVc();
  const app = createMp3App({ vc, api, autoStart: false, prefs });
  return { app, api };
}

describe('设置页自动缓存入口', () => {
  it('默认关闭；打开后显示上限、已用缓存与清除入口', async () => {
    const { app, api } = makeApp(makeCacheApi());
    app.state.settingsOpen = true;
    let tree = app.view(app.ui, 1000);
    expect(byId(tree, 'setting-autocache')).toBeTruthy();
    expect(byId(tree, 'setting-cache-limit')).toBeFalsy();
    expect(byId(tree, 'setting-clear-cache')).toBeFalsy();

    app.actions.activateSetting('setting-autocache');
    expect(app.state.autoCache).toBe(true);
    tree = app.view(app.ui, 1000);
    expect(byId(tree, 'setting-cache-limit')).toBeTruthy();
    expect(byId(tree, 'setting-cache-refresh')).toBeTruthy();
    expect(byId(tree, 'setting-clear-cache')).toBeTruthy();
    expect(api.audioCacheStats).toHaveBeenCalled();

    app.state.cacheLimitMb = 1024;
    app.actions.activateSetting('setting-cache-limit');
    await Promise.resolve();
    expect(app.state.cacheLimitMb).toBe(2048);
    expect(api.trimAudioCache).toHaveBeenCalledWith(2048);

    app.actions.activateSetting('setting-clear-cache');
    await Promise.resolve();
    expect(api.clearAudioCache).toHaveBeenCalled();
    app.destroy();
  });

  it('非原生环境隐藏自动缓存设置，不影响其它设置', () => {
    const { app } = makeApp(makeCacheApi({ audioCacheAvailable: () => false }));
    app.state.settingsOpen = true;
    const tree = app.view(app.ui, 1000);
    expect(byId(tree, 'setting-fps')).toBeTruthy();
    expect(byId(tree, 'setting-autocache')).toBeFalsy();
    app.destroy();
  });

  it('三档分辨率下开启自动缓存后的设置浮层仍在屏幕内', () => {
    for (const height of [512, 544, 576]) {
      const vc = makeFakeVc(256, height);
      const api = makeCacheApi();
      const app = createMp3App({ vc, api, autoStart: false, prefs: { autoCache: true, cacheLimitMb: 1024 } });
      app.state.settingsOpen = true;
      app.state.cacheTotal = 12 * 1024 * 1024;
      app.state.cacheCount = 3;
      const tree = app.view(app.ui, 1000);
      const root = layoutTree(tree, 256, height, { ui: app.ui, now: 1000 });
      const collect = (node, out = []) => {
        if (!node || typeof node !== 'object') return out;
        out.push(node);
        for (const child of node.children || []) collect(child, out);
        return out;
      };
      const panel = collect(root).find((n) => n.id === 'settings-panel');
      expect(panel).toBeTruthy();
      expect(panel.y).toBeGreaterThanOrEqual(0);
      expect(panel.y + panel.h).toBeLessThanOrEqual(height + 1);
      app.destroy();
    }
  });
});

describe('播放链路自动缓存', () => {
  it('开启自动缓存且未命中时，播放后把远端原始音轨加入缓存', async () => {
    const { app, api } = makeApp(makeCacheApi(), { autoCache: true, cacheLimitMb: 300 });
    app.state.tracks = [{ bvid: 'BV1', title: '测试歌曲', artist: '', duration: 10 }];
    await app.actions.playTrack(0, { autoplay: false });
    expect(api.cachedAudioIds).toHaveBeenCalled();
    expect(api.enqueueAudioCache).toHaveBeenCalledWith(
      '123', 'https://cdn.example/a.m4s', 'audio/mp4', 300,
    );
    app.destroy();
  });

  it('命中已有缓存时优先用本地缓存并更新最近播放时间，不再重复下载', async () => {
    const api = makeCacheApi({ cachedAudioIds: vi.fn(async () => new Set(['123'])) });
    const { app } = makeApp(api, { autoCache: true, cacheLimitMb: 300 });
    app.state.tracks = [{ bvid: 'BV1', title: '测试歌曲', artist: '', duration: 10 }];
    await app.actions.playTrack(0, { autoplay: false });
    expect(api.touchAudioCache).toHaveBeenCalledWith('123');
    expect(api.enqueueAudioCache).not.toHaveBeenCalled();
    app.destroy();
  });

  it('自动缓存关闭时不入队，但已有缓存仍可命中使用', async () => {
    const api = makeCacheApi({ cachedAudioIds: vi.fn(async () => new Set(['123'])) });
    const { app } = makeApp(api, { autoCache: false });
    app.state.tracks = [{ bvid: 'BV1', title: '测试歌曲', artist: '', duration: 10 }];
    await app.actions.playTrack(0, { autoplay: false });
    expect(api.touchAudioCache).toHaveBeenCalledWith('123');
    expect(api.enqueueAudioCache).not.toHaveBeenCalled();
    app.destroy();
  });
});