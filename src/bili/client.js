/**
 * 浏览器端 B 站音乐源客户端：
 * - Web / 开发环境：走同源 /api/bili（Vite 中间件或 Node 服务代理，避免 CORS 与 Referer 限制）；
 * - Android Capacitor：走 native.js 直连 B 站（CapacitorHttp + 原生 WebView 代理）。
 */
import * as native from './native.js';
import * as autoCache from './autoCache.js';

async function requestJson(path, params = {}) {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
  }
  const suffix = qs.toString();
  let res;
  try {
    res = await fetch(`/api/bili/${path}${suffix ? '?' + suffix : ''}`, {
      headers: { Accept: 'application/json' },
    });
  } catch (_) {
    throw new Error('网络连接失败，请检查网络后重试');
  }
  let json = null;
  try { json = await res.json(); } catch (_) { /* ignore */ }
  if (!res.ok) {
    const err = new Error(json?.error || `接口请求失败（HTTP ${res.status}）`);
    if (json && json.code !== null && json.code !== undefined) err.code = json.code;
    throw err;
  }
  return json;
}

export function getRanking(limit = 30) {
  if (native.isAndroidNative()) return native.getRanking(limit);
  return requestJson('ranking', { limit });
}

export function searchTracks(query, limit = 20) {
  if (native.isAndroidNative()) return native.searchTracks(query, limit);
  return requestJson('search', { q: query, limit });
}

export function resolveTrack(bvid, cid = null, page = 1) {
  if (native.isAndroidNative()) return native.resolveTrack(bvid, cid, page);
  return requestJson('resolve', { bvid, cid, p: page });
}

export function getLyrics(bvid, cid = null, track = null) {
  if (native.isAndroidNative()) return native.getLyrics(bvid, cid, track);
  return requestJson('lyrics', {
    bvid,
    cid,
    title: track?.title || '',
    artist: track?.artist || '',
    duration: track?.duration || '',
  });
}

export function getHealth() {
  if (native.isAndroidNative()) return Promise.resolve({ ok: true, native: true });
  return requestJson('health');
}

export function getNavInfo() {
  if (native.isAndroidNative()) return native.getNavInfo();
  return requestJson('nav');
}

export function getFavoriteFolders(mid) {
  if (native.isAndroidNative()) return native.getFavoriteFolders(mid);
  return requestJson('fav/folders', { mid });
}

export function getFavVideos(mediaId, page = 1, pageSize = 20) {
  if (native.isAndroidNative()) return native.getFavVideos(mediaId, page, pageSize);
  return requestJson('fav/list', { media_id: mediaId, pn: page, ps: pageSize });
}

export function generateQrCode() {
  if (native.isAndroidNative()) return native.generateQrCode();
  return requestJson('qr/generate');
}

export function pollQrCode(qrcodeKey) {
  if (native.isAndroidNative()) return native.pollQrCode(qrcodeKey);
  return requestJson('qr/poll', { key: qrcodeKey });
}

export function logout() {
  if (native.isAndroidNative()) return native.logout();
  return requestJson('logout');
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('头像读取失败'));
    reader.readAsDataURL(blob);
  });
}

/** 获取可安全绘入 Canvas 的头像 dataURL（Web 走同源代理，Android 走 WebView 代理）。 */
export async function loadAvatarDataUrl(face) {
  const url = String(face || '').trim();
  if (!url) return '';
  if (native.isAndroidNative()) return native.fetchAvatarDataUrl(url);
  try {
    const res = await fetch(`/api/bili/avatar?url=${encodeURIComponent(url)}`);
    if (!res.ok) return '';
    return await blobToDataUrl(await res.blob());
  } catch (_) {
    return '';
  }
}

export function buildAudioUrl(bvid, cid, streamIndex, stream = null) {
  if (native.isAndroidNative()) return native.buildAudioProxyUrl(stream?.urls?.[0] || '');
  const qs = new URLSearchParams({ bvid, cid: String(cid), stream: String(streamIndex) });
  return `/api/bili/audio?${qs.toString()}`;
}

/**
 * 播放候选列表：当前音质的主地址 → 同音质备用 CDN → 相邻音质。
 * Web 端由 /api/bili/audio 在服务端自行轮询 backupUrl，这里只需一个同源地址。
 */
export function buildAudioCandidates(bvid, cid, streamIndex, streams = []) {
  const list = Array.isArray(streams) ? streams : [];
  const selected = Math.max(0, Math.min(Number(streamIndex) || 0, Math.max(0, list.length - 1)));
  if (!native.isAndroidNative()) {
    return [{ url: buildAudioUrl(bvid, cid, selected, list[selected] || null), streamIndex: selected, urlIndex: 0 }];
  }
  const seen = new Set();
  const out = [];
  const rest = list.map((_, i) => i)
    .filter((i) => i !== selected)
    .sort((a, b) => Math.abs(a - selected) - Math.abs(b - selected) || b - a);
  for (const si of [selected, ...rest]) {
    const stream = list[si];
    if (!stream) continue;
    (stream.urls || []).forEach((raw, urlIndex) => {
      const url = native.buildAudioProxyUrl(raw);
      if (!url || seen.has(url)) return;
      seen.add(url);
      out.push({ url, streamIndex: si, urlIndex });
    });
  }
  return out;
}

/* ================= 自动缓存（原系统 AutoCache 插件） ================= */

export function audioCacheAvailable() {
  return autoCache.cacheAvailable();
}

export function cacheLimitOptions() {
  return autoCache.CACHE_LIMIT_OPTIONS_MB;
}

export function normalizeCacheLimitMb(mb) {
  return autoCache.normalizeCacheLimitMb(mb);
}

export function cacheLimitLabel(mb) {
  return autoCache.formatCacheLimit(mb);
}

export function cacheLimitBytes(mb) {
  return autoCache.cacheLimitBytes(mb);
}

export function audioCacheUrl(id) {
  return autoCache.cacheUrl(id);
}

export function cachedAudioIds(force = false) {
  return autoCache.cachedIds(force);
}

export function touchAudioCache(id) {
  return autoCache.touchCached(id);
}

export function removeAudioCache(id) {
  return autoCache.removeCached(id);
}

export function enqueueAudioCache(id, url, mimeType, limitMb) {
  return autoCache.enqueueCache(id, url, mimeType, autoCache.cacheLimitBytes(limitMb));
}

export function trimAudioCache(limitMb) {
  return autoCache.trimCache(limitMb);
}

export function audioCacheStats() {
  return autoCache.cacheStats();
}

export function clearAudioCache() {
  return autoCache.clearCache();
}

export function formatCacheBytes(bytes) {
  return autoCache.formatBytes(bytes);
}

export function qualityLabel(stream) {
  if (!stream) return '自动';
  const map = {
    30216: '64K',
    30232: '132K',
    30280: '192K',
    30250: '杜比',
    30251: 'Hi-Res',
    0: 'MP4',
  };
  if (stream.id === 30250 || stream.id === 30251) return map[stream.id];
  if (stream.kbps) return `${stream.kbps}K`;
  if (map[stream.id]) return map[stream.id];
  return stream.id ? `流${stream.id}` : '自动';
}