/**
 * 自动缓存（Android 私有目录，对应原生 AutoCachePlugin）。
 *
 * 与「下载」不同：自动缓存写 App 私有目录，按容量上限淘汰最久未播放的条目，卸载即清空。
 * 播放时优先用已缓存文件；开启自动缓存后边听边存；缓存失败静默回退在线音源。
 * 原系统玩法迁移：默认关闭，默认上限 1 GB，可选 300 MB / 1 GB / 2 GB。
 */

export const CACHE_LIMIT_OPTIONS_MB = Object.freeze([300, 1024, 2048]);
export const DEFAULT_CACHE_LIMIT_MB = 1024;
const INDEX_TTL = 4000;
/** 换歌链路不能被跨桥查询拖住：超时按「未缓存」继续播放，下次再查。 */
const QUERY_TIMEOUT = 1000;
let cachedIndex = null;

function nativeCache() {
  try {
    const cap = globalThis?.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
    if (typeof cap.getPlatform === 'function' && cap.getPlatform() !== 'android') return null;
    const plugin = cap.Plugins?.AutoCache;
    return plugin && typeof plugin.enqueue === 'function' ? plugin : null;
  } catch (_) {
    return null;
  }
}

export function cacheAvailable() {
  return Boolean(nativeCache());
}

function withTimeout(promise, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });
}

export function normalizeCacheLimitMb(value) {
  const n = Number(value);
  if (CACHE_LIMIT_OPTIONS_MB.includes(n)) return n;
  return DEFAULT_CACHE_LIMIT_MB;
}

/** 与原系统一致：最小 64 MB，非法值回落 1024 MB；设置页只提供 300/1024/2048 三档。 */
export function cacheLimitBytes(mb) {
  return Math.max(64, Math.round(Number(mb) || DEFAULT_CACHE_LIMIT_MB)) * 1024 * 1024;
}

export function cacheUrl(id) {
  return `https://localhost/__cache/${encodeURIComponent(String(id))}`;
}

export function invalidateCacheIndex() {
  cachedIndex = null;
}

/** 已缓存的 cid 集合；4 秒内的重复查询走内存，避免切歌时反复跨桥。 */
export async function cachedIds(force = false) {
  const plugin = nativeCache();
  if (!plugin) return new Set();
  const now = Date.now();
  if (!force && cachedIndex && now - cachedIndex.at < INDEX_TTL) return cachedIndex.ids;
  const result = await withTimeout(plugin.list(), QUERY_TIMEOUT);
  // 超时或失败都不写缓存：否则会把「暂时查不到」当成「没有缓存」，后面一直走在线音源
  if (!result) return new Set();
  const ids = new Set((result.files || []).map((file) => String(file.id)));
  cachedIndex = { ids, at: now };
  return ids;
}

export async function touchCached(id) {
  const plugin = nativeCache();
  if (!plugin) return;
  try {
    await plugin.touch({ id: String(id) });
  } catch (_) {
    // 统计失败不影响播放
  }
}

export async function removeCached(id) {
  const plugin = nativeCache();
  if (!plugin) return;
  try {
    await plugin.remove({ id: String(id) });
  } catch (_) { /* ignore */ }
  invalidateCacheIndex();
}

/** 后台缓存一段音轨；失败静默，下次播放会再试。 */
export async function enqueueCache(id, url, mimeType, limitBytes) {
  const plugin = nativeCache();
  if (!plugin || !url) return false;
  try {
    const result = await plugin.enqueue({ id: String(id), url, mimeType, limitBytes });
    invalidateCacheIndex();
    return result?.state === 'cached';
  } catch (_) {
    return false;
  }
}

export async function trimCache(limitMb) {
  const plugin = nativeCache();
  if (!plugin) return 0;
  try {
    const result = await plugin.trim({ limitBytes: cacheLimitBytes(limitMb) });
    invalidateCacheIndex();
    return Number(result?.total) || 0;
  } catch (_) {
    return 0;
  }
}

export async function cacheStats() {
  const plugin = nativeCache();
  if (!plugin) return { total: 0, count: 0 };
  try {
    const result = await plugin.list();
    const files = result.files || [];
    return {
      total: files.reduce((sum, file) => sum + (Number(file.size) || 0), 0),
      count: files.length,
    };
  } catch (_) {
    return { total: 0, count: 0 };
  }
}

export async function clearCache() {
  const plugin = nativeCache();
  if (!plugin) return;
  try {
    await plugin.clear();
  } catch (_) {
    // 清除失败保留原状，下次再清
  }
  invalidateCacheIndex();
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 MB';
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
  return `${Math.round(n / 1024 / 1024)} MB`;
}

export function formatCacheLimit(mb) {
  const safe = normalizeCacheLimitMb(mb);
  return safe >= 1024 ? `${safe / 1024} GB` : `${safe} MB`;
}