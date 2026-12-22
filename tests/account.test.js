import { describe, it, expect, vi, afterEach } from 'vitest';
import { PixelUI } from '../src/ui/PixelUI.js';
import { layoutTree } from '../src/ui/layout.js';
import { createMp3App } from '../src/mp3/app.js';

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

function makeApi(overrides = {}) {
  return {
    getRanking: vi.fn().mockResolvedValue({ items: [] }),
    getNavInfo: vi.fn().mockResolvedValue({ isLogin: false, mid: 0, uname: '', face: '' }),
    loadAvatarDataUrl: vi.fn().mockResolvedValue(''),
    generateQrCode: vi.fn().mockResolvedValue({ url: 'https://passport.bilibili.com/qr?k=1', qrcodeKey: 'k1' }),
    pollQrCode: vi.fn().mockResolvedValue({ status: 86101, code: 86101 }),
    logout: vi.fn().mockResolvedValue({ ok: true }),
    getFavoriteFolders: vi.fn().mockResolvedValue({
      count: 1,
      list: [{ id: 1001, title: '默认收藏夹', mediaCount: 2, attr: 0, private: false }],
    }),
    getFavVideos: vi.fn().mockResolvedValue({
      items: [
        { bvid: 'BV1a', title: '晴天', artist: '周杰伦', duration: 269, cover: '' },
        { bvid: 'BV1b', title: '稻香', artist: '周杰伦', duration: 223, cover: '' },
      ],
      hasMore: false,
      total: 2,
    }),
    ...overrides,
  };
}

function makeApp(api = makeApi()) {
  const vc = makeFakeVc();
  const app = createMp3App({ vc, api, autoStart: false, prefs: {} });
  return { app, vc, api };
}

function walk(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  const children = node.children;
  if (typeof children === 'function') {
    walk(children({ pressed: false }), out);
  } else if (Array.isArray(children)) {
    for (const child of children) walk(child, out);
  }
  return out;
}

function byId(tree, id) {
  return walk(tree).find((n) => n.id === id) || null;
}

function layoutById(root, id) {
  const stack = [root];
  while (stack.length) {
    const n = stack.shift();
    if (!n) continue;
    if (n.id === id) return n;
    for (const c of n.children || []) stack.push(c);
  }
  return null;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('首页账号 / 收藏夹布局', () => {
  it('默认启动页为首页而不是播放页', () => {
    const vc = makeFakeVc();
    const api = makeApi();
    const app = createMp3App({ vc, api, autoStart: false, prefs: {} });
    expect(app.state.screen).toBe('home');
    const tree = app.view(app.ui, 1000);
    expect(byId(tree, 'account')).toBeTruthy();
    expect(byId(tree, 'now-playing')).toBeTruthy();
    app.destroy();
  });

  it('初始播放队列为空，点播放也不会偷偷加载音乐区榜单', () => {
    const { app, api } = makeApp();
    expect(app.state.tracks).toEqual([]);
    app.actions.togglePlay();
    expect(api.getRanking).not.toHaveBeenCalled();
    expect(app.state.tracks).toEqual([]);
    app.destroy();
  });

  it('首页包含账号块、搜索块、收藏块，以及合并后的底部音乐块', () => {
    const { app } = makeApp();
    app.state.screen = 'home';
    const tree = app.view(app.ui, 1000);
    expect(byId(tree, 'account')).toBeTruthy();
    expect(byId(tree, 'search')).toBeTruthy();
    expect(byId(tree, 'favorites')).toBeTruthy();
    const now = byId(tree, 'now-playing');
    expect(now).toBeTruthy();
    const nowIds = new Set(walk(now).map((n) => n.id).filter(Boolean));
    for (const id of ['prev', 'toggle', 'next', 'like']) expect(nowIds.has(id)).toBe(true);
    app.destroy();
  });

  it('三档分辨率下各首页块都在虚拟屏内且可点击区域大于 0', () => {
    for (const height of [512, 544, 576]) {
      const vc = makeFakeVc(256, height);
      const api = makeApi();
      const app = createMp3App({ vc, api, autoStart: false, prefs: {} });
      app.state.screen = 'home';
      const tree = app.view(app.ui, 1000);
      const root = layoutTree(tree, 256, height, { ui: app.ui, now: 1000 });
      const account = layoutById(root, 'account');
      const search = layoutById(root, 'search');
      const fav = layoutById(root, 'favorites');
      const now = layoutById(root, 'now-playing');
      for (const box of [account, search, fav, now]) {
        expect(box).toBeTruthy();
        expect(box.w).toBeGreaterThan(0);
        expect(box.h).toBeGreaterThan(0);
        expect(box.y + box.h).toBeLessThanOrEqual(height + 1);
      }
      expect(search.y + search.h).toBeLessThanOrEqual(fav.y);
      expect(account.h).toBeGreaterThan(search.h);
      expect(now.y + now.h).toBeLessThanOrEqual(height + 1);
      app.destroy();
    }
  });

  it('未登录点击账号块或收藏夹进入登录页并生成二维码', async () => {
    vi.useFakeTimers();
    const api = makeApi();
    const { app } = makeApp(api);
    app.state.screen = 'home';
    app.actions.goLogin('home');
    await vi.advanceTimersByTimeAsync(0);
    expect(app.state.screen).toBe('login');
    expect(app.state.login.status).toBe('waiting');
    expect(app.state.login.qrKey).toBe('k1');
    expect(api.generateQrCode).toHaveBeenCalledTimes(1);
    app.actions.handleBack();
    expect(app.state.screen).toBe('home');
    app.destroy();
  });
});

describe('账号与扫码登录流程', () => {
  it('refreshAccount 拉取登录信息与头像，退出后清空账号与收藏夹状态', async () => {
    const logged = {
      isLogin: true, mid: 42, uname: '测试用户', face: 'https://i0.hdslb.com/face.jpg',
    };
    const api = makeApi({
      getNavInfo: vi.fn().mockResolvedValue(logged),
      loadAvatarDataUrl: vi.fn().mockResolvedValue('data:image/png;base64,ok'),
    });
    const { app } = makeApp(api);
    await app.actions.refreshAccount();
    await Promise.resolve();
    await Promise.resolve();
    expect(app.state.account.isLogin).toBe(true);
    expect(app.state.account.mid).toBe(42);
    expect(app.state.account.uname).toBe('测试用户');
    expect(app.state.account.faceData).toBe('data:image/png;base64,ok');

    app.state.screen = 'account';
    await app.actions.doLogout();
    expect(api.logout).toHaveBeenCalledTimes(1);
    expect(app.state.account.isLogin).toBe(false);
    expect(app.state.screen).toBe('home');
    app.destroy();
  });

  it('扫码轮询经历已扫码到成功，自动刷新账号并返回来源页', async () => {
    vi.useFakeTimers();
    let poll = { status: 86101, code: 86101 };
    let logged = false;
    const api = makeApi({
      getNavInfo: vi.fn().mockImplementation(() => Promise.resolve(logged
        ? { isLogin: true, mid: 77, uname: '扫码用户', face: '' }
        : { isLogin: false, mid: 0, uname: '', face: '' })),
      pollQrCode: vi.fn().mockImplementation(() => Promise.resolve(poll)),
    });
    const { app } = makeApp(api);
    app.state.screen = 'home';
    app.actions.goLogin('favorites');
    await vi.advanceTimersByTimeAsync(0);
    expect(app.state.login.status).toBe('waiting');

    poll = { status: 86090, code: 86090 };
    await vi.advanceTimersByTimeAsync(2000);
    expect(app.state.login.status).toBe('scanned');

    poll = { status: 0, code: 0 };
    logged = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(app.state.login.status).toBe('success');

    await vi.advanceTimersByTimeAsync(700);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.state.account.isLogin).toBe(true);
    expect(app.state.account.uname).toBe('扫码用户');
    expect(app.state.screen).toBe('favorites');
    expect(api.getFavoriteFolders).toHaveBeenCalledWith(77);
    app.destroy();
  });

  it('二维码过期后停止轮询并标记过期', async () => {
    vi.useFakeTimers();
    const api = makeApi({
      pollQrCode: vi.fn().mockResolvedValue({ status: 86038, code: 86038 }),
    });
    const { app } = makeApp(api);
    app.actions.goLogin('home');
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(app.state.login.status).toBe('expired');
    const calls = api.pollQrCode.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.pollQrCode.mock.calls.length).toBe(calls);
    app.destroy();
  });
});

describe('B站收藏夹层级', () => {
  it('已登录进入收藏夹、打开文件夹加载歌曲，返回键逐级返回', async () => {
    const api = makeApi({
      getNavInfo: vi.fn().mockResolvedValue({ isLogin: true, mid: 42, uname: '用户', face: '' }),
    });
    const { app } = makeApp(api);
    await app.actions.refreshAccount();
    app.actions.openFavorites();
    await vi.waitFor(() => expect(app.state.fav.loaded).toBe(true));
    expect(app.state.screen).toBe('favorites');
    expect(app.state.fav.folders).toHaveLength(1);

    app.actions.openFavFolder(app.state.fav.folders[0]);
    await vi.waitFor(() => expect(app.state.fav.songs.length).toBe(2));
    expect(app.state.screen).toBe('favSongs');
    expect(app.state.fav.folder.title).toBe('默认收藏夹');

    expect(app.actions.handleBack()).toBe(true);
    expect(app.state.screen).toBe('favorites');
    expect(app.actions.handleBack()).toBe(true);
    expect(app.state.screen).toBe('home');
    expect(app.actions.handleBack()).toBe(false);
    app.destroy();
  });

  it('未登录点击收藏夹块跳转登录页并记住来源', () => {
    vi.useFakeTimers();
    const api = makeApi();
    const { app } = makeApp(api);
    app.state.screen = 'home';
    app.actions.openFavorites();
    expect(app.state.screen).toBe('login');
    expect(app.state.login.returnTo).toBe('favorites');
    app.destroy();
  });

  it('收藏夹接口返回未登录错误时页面显示可读提示', async () => {
    const api = makeApi({
      getNavInfo: vi.fn().mockResolvedValue({ isLogin: true, mid: 42, uname: '用户', face: '' }),
      getFavoriteFolders: vi.fn().mockRejectedValue(Object.assign(new Error('账号未登录'), { code: -101 })),
    });
    const { app } = makeApp(api);
    await app.actions.refreshAccount();
    app.actions.openFavorites();
    await vi.waitFor(() => expect(app.state.fav.loading).toBe(false));
    expect(app.state.fav.error).toContain('需要登录 B站账号');
    app.destroy();
  });
});


describe('音频播放失败回退', () => {
  class FakeAudio {
    constructor() {
      this.src = '';
      this.dataset = {};
      this.error = { code: 4 };
      this.paused = true;
      this.currentTime = 0;
      this.duration = 10;
      this.readyState = 0;
      this._listeners = new Map();
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    load() {}
    pause() { this.paused = true; }
    play() {
      if (this.src.includes('cdn1')) {
        const err = new Error('Failed to load because no supported source was found.');
        err.name = 'NotSupportedError';
        return Promise.reject(err);
      }
      this.paused = false;
      return Promise.resolve();
    }
  }

  function playbackApi(streams) {
    return makeApi({
      resolveTrack: vi.fn().mockResolvedValue({ bvid: 'BV1', cid: 10, duration: 10, streams }),
      getLyrics: vi.fn().mockResolvedValue({ lines: null }),
      qualityLabel: () => '192K',
      buildAudioCandidates: (bvid, cid, streamIndex, list) => {
        const out = [];
        for (const si of [streamIndex, ...list.map((_, i) => i).filter((i) => i !== streamIndex)]) {
          (list[si]?.urls || []).forEach((u, ui) => out.push({ url: u, streamIndex: si, urlIndex: ui }));
        }
        return out;
      },
    });
  }

  it('主音源加载失败时自动切换备用 CDN 并继续播放', async () => {
    const audio = new FakeAudio();
    const api = playbackApi([
      { id: 30280, kbps: 192, urls: ['https://cdn1/192.m4s', 'https://cdn2/192.m4s'], mimeType: 'audio/mp4', codecs: 'mp4a.40.2' },
    ]);
    const app = createMp3App({ vc: makeFakeVc(), api, audio, autoStart: false, prefs: { qualityPref: 0 } });
    app.state.tracks = [{ bvid: 'BV1', title: '测试歌曲', artist: '测试', duration: 10 }];
    app.state.cur = 0;
    await app.actions.playTrack(0, { autoplay: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(audio.src).toBe('https://cdn2/192.m4s');
    expect(app.state.audioStatus).not.toBe('error');
    expect(app.state.audioError).toBe('');
    app.destroy();
  });

  it('所有音源都失败时给出明确错误并停止播放', async () => {
    const audio = new FakeAudio();
    const api = playbackApi([
      { id: 30280, kbps: 192, urls: ['https://cdn1/192.m4s'], mimeType: 'audio/mp4', codecs: 'mp4a.40.2' },
    ]);
    const app = createMp3App({ vc: makeFakeVc(), api, audio, autoStart: false, prefs: { qualityPref: 0 } });
    app.state.tracks = [{ bvid: 'BV1', title: '测试歌曲', artist: '测试', duration: 10 }];
    app.state.cur = 0;
    await app.actions.playTrack(0, { autoplay: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(app.state.audioStatus).toBe('error');
    expect(app.state.audioError).toContain('音频播放失败');
    expect(app.state.playing).toBe(false);
    app.destroy();
  });
});
