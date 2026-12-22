/**
 * 浏览器端 B 站音乐源客户端：
 * - Web / 开发环境：走同源 /api/bili（Vite 中间件或 Node 服务代理，避免 CORS 与 Referer 限制）；
 * - Android Capacitor：走 native.js 直连 B 站（CapacitorHttp + 原生 WebView 代理）。
 */
import * as native from './native.js';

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
    throw new Error(json?.error || `接口请求失败（HTTP ${res.status}）`);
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

export function getLyrics(bvid, cid = null) {
  if (native.isAndroidNative()) return native.getLyrics(bvid, cid);
  return requestJson('lyrics', { bvid, cid });
}

export function getHealth() {
  if (native.isAndroidNative()) return Promise.resolve({ ok: true, native: true });
  return requestJson('health');
}

export function buildAudioUrl(bvid, cid, streamIndex, stream = null) {
  if (native.isAndroidNative()) return native.buildAudioUrl(stream);
  const qs = new URLSearchParams({ bvid, cid: String(cid), stream: String(streamIndex) });
  return `/api/bili/audio?${qs.toString()}`;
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