import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  CACHE_LIMIT_OPTIONS_MB,
  cacheAvailable,
  cacheLimitBytes,
  normalizeCacheLimitMb,
  cacheUrl,
  cachedIds,
  touchCached,
  enqueueCache,
  trimCache,
  cacheStats,
  clearCache,
  invalidateCacheIndex,
  formatBytes,
  formatCacheLimit,
} from '../src/bili/autoCache.js';

const MB = 1024 * 1024;

function installPlugin(overrides = {}) {
  const plugin = {
    list: vi.fn(async () => ({ files: [], total: 0 })),
    touch: vi.fn(async () => {}),
    enqueue: vi.fn(async () => ({ id: '1', state: 'cached', size: MB })),
    trim: vi.fn(async () => ({ total: 0 })),
    clear: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    ...overrides,
  };
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: { AutoCache: plugin },
  };
  return plugin;
}

beforeEach(() => {
  invalidateCacheIndex();
});

afterEach(() => {
  delete globalThis.Capacitor;
});

describe('自动缓存上限与格式化', () => {
  it('上限档位沿用原系统 300 MB / 1 GB / 2 GB，非法值回落 1 GB', () => {
    expect(CACHE_LIMIT_OPTIONS_MB).toEqual([300, 1024, 2048]);
    expect(normalizeCacheLimitMb(300)).toBe(300);
    expect(normalizeCacheLimitMb('2048')).toBe(2048);
    expect(normalizeCacheLimitMb(123)).toBe(1024);
    expect(cacheLimitBytes(300)).toBe(300 * MB);
    expect(cacheLimitBytes(0)).toBe(1024 * MB);
    expect(cacheLimitBytes(10)).toBe(64 * MB);
    expect(formatCacheLimit(1024)).toBe('1 GB');
    expect(formatCacheLimit(300)).toBe('300 MB');
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(1536 * MB)).toBe('1.5 GB');
  });

  it('缓存地址与原系统一致：https://localhost/__cache/<cid>', () => {
    expect(cacheUrl(123456)).toBe('https://localhost/__cache/123456');
  });
});

describe('自动缓存原生桥接', () => {
  it('非 Android 原生环境不可用且静默失败', async () => {
    delete globalThis.Capacitor;
    expect(cacheAvailable()).toBe(false);
    expect(await cachedIds()).toEqual(new Set());
    expect(await enqueueCache('1', 'https://cdn.example/a.m4s', 'audio/mp4', MB)).toBe(false);
    expect(await cacheStats()).toEqual({ total: 0, count: 0 });
  });

  it('cachedIds 查询结果走短时内存缓存，enqueue / trim 后会失效', async () => {
    const plugin = installPlugin({
      list: vi.fn(async () => ({ files: [{ id: 123, size: 10 }, { id: '456', size: 20 }], total: 30 })),
    });
    expect(cacheAvailable()).toBe(true);
    const ids = await cachedIds();
    expect([...ids]).toEqual(['123', '456']);
    await cachedIds();
    expect(plugin.list).toHaveBeenCalledTimes(1);
    await enqueueCache('123', 'https://cdn.example/a.m4s', 'audio/mp4', 300 * MB);
    expect(plugin.enqueue).toHaveBeenCalledWith({
      id: '123', url: 'https://cdn.example/a.m4s', mimeType: 'audio/mp4', limitBytes: 300 * MB,
    });
    expect(await enqueueCache('789', '', 'audio/mp4', MB)).toBe(false);
    await cachedIds();
    expect(plugin.list).toHaveBeenCalledTimes(2);
    await trimCache(2048);
    expect(plugin.trim).toHaveBeenCalledWith({ limitBytes: 2048 * MB });
    await cachedIds();
    expect(plugin.list).toHaveBeenCalledTimes(3);
  });

  it('touch / stats / clear 正常转发到原生插件', async () => {
    const plugin = installPlugin({
      list: vi.fn(async () => ({ files: [{ id: '1', size: 1 * MB }, { id: '2', size: 5 * MB }], total: 6 * MB })),
    });
    await touchCached(42);
    expect(plugin.touch).toHaveBeenCalledWith({ id: '42' });
    expect(await cacheStats()).toEqual({ total: 6 * MB, count: 2 });
    await clearCache();
    expect(plugin.clear).toHaveBeenCalledTimes(1);
  });
});