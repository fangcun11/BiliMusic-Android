/**
 * Android WebView 直连 B 站接口适配层。
 *
 * 原网页版依赖 Node 服务端完成 WBI 签名、音频 Range 代理；
 * 装进 Capacitor 后没有 Node 服务，因此这里直接调用 B 站接口：
 * - JSON 请求走 CapacitorHttp（原生带上 Cookie / Referer / Origin，免 CORS）；
 * - 音频流与字幕由 MainActivity 的 WebViewClient 代理补请求头；
 * - WBI 签名在浏览器端用纯 JS MD5 生成。
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import {
  OIAPI_QQ_LYRIC,
  subtitleToLines,
  pickChineseSubtitle,
  resolveQqLyric,
  chooseLyricResult,
  extractOiRows,
} from './lyrics.js';

export { pickChineseSubtitle, subtitleToLines };

const BILI_API = 'https://api.bilibili.com';
const REFERER = 'https://www.bilibili.com/';
const ORIGIN = 'https://www.bilibili.com';
const WBI_TTL = 6 * 3600 * 1000;
const RESOLVE_TTL = 5 * 60 * 1000;
const RETRY_DELAY_MS = 600;
const RETRYABLE_STATUS = new Set([408, 412, 429, 500, 502, 503, 504]);
const RETRYABLE_CODES = new Set([-352, -412, -509]);

const WBI_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
  26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
];

const cache = new Map();
let cookieCache = { value: '', at: 0 };

export function invalidateCookieCache() {
  cookieCache = { value: '', at: 0 };
}

export function isAndroidNative() {
  try {
    return Boolean(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android');
  } catch (_) {
    return false;
  }
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value, ttlMs) {
  cache.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ================= 文本 / 时长 / 音频流纯函数 ================= */

export function cleanText(input) {
  return String(input ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseDuration(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value));
  const str = String(value ?? '').trim();
  if (/^\d+(\.\d+)?$/.test(str)) return Math.max(0, Math.round(Number(str)));
  const parts = str.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  return Math.max(0, Math.round(parts.reduce((acc, n) => acc * 60 + n, 0)));
}

export function absoluteUrl(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return 'https:' + s;
  if (s.startsWith('http://')) return 'https://' + s.slice(7);
  if (s.startsWith('http')) return s;
  return '';
}

export function mapSearchItem(row) {
  if (!row || !row.bvid) return null;
  return {
    bvid: String(row.bvid),
    title: cleanText(row.title) || row.bvid,
    artist: cleanText(row.author) || '未知 UP 主',
    duration: parseDuration(row.duration),
    cover: absoluteUrl(row.pic),
  };
}

export function mapRankingItem(row) {
  if (!row || !row.bvid) return null;
  return {
    bvid: String(row.bvid),
    title: cleanText(row.title) || row.bvid,
    artist: cleanText(row?.owner?.name || row?.author) || '未知 UP 主',
    duration: parseDuration(row.duration),
    cover: absoluteUrl(row.pic),
  };
}

export function extractAudioStreams(playData) {
  const dash = playData?.dash || {};
  const raw = [];
  for (const a of (dash.audio || [])) raw.push(a);
  if (dash?.flac?.audio) raw.push(dash.flac.audio);
  if (dash?.dolby?.audio && Array.isArray(dash.dolby.audio)) raw.push(...dash.dolby.audio);

  const seen = new Set();
  const streams = [];
  for (const a of raw) {
    const urls = [a.baseUrl || a.base_url, ...(a.backupUrl || a.backup_url || [])].map(absoluteUrl).filter(Boolean);
    if (!urls.length) continue;
    const key = `${a.id ?? 'x'}:${a.bandwidth ?? 0}:${urls[0].slice(0, 80)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bandwidth = Number(a.bandwidth || 0);
    streams.push({
      id: Number(a.id ?? 0),
      bandwidth,
      kbps: bandwidth > 0 ? Math.round(bandwidth / 1000) : 0,
      codecs: a.codecs || '',
      mimeType: a.mimeType || a.mime_type || '',
      urls,
    });
  }
  streams.sort((a, b) => (Number(a.bandwidth || 0) || 1) - (Number(b.bandwidth || 0) || 1));

  if (!streams.length && Array.isArray(playData?.durl)) {
    for (const d of playData.durl) {
      const urls = [d.url, ...(d.backup_url || [])].map(absoluteUrl).filter(Boolean);
      if (!urls.length) continue;
      streams.push({ id: 0, bandwidth: 0, kbps: 0, codecs: '', mimeType: 'video/mp4', urls });
    }
  }
  return streams;
}

/* ================= WBI 签名（纯 JS MD5） ================= */

export function md5(str) {
  const rol = (x, c) => (x << c) | (x >>> (32 - c));
  const add = (x, y) => {
    const x4 = x & 0x40000000, y4 = y & 0x40000000, x8 = x & 0x80000000, y8 = y & 0x80000000;
    const r = (x & 0x3fffffff) + (y & 0x3fffffff);
    if (x4 & y4) return r ^ 0x80000000 ^ x8 ^ y8;
    if (x4 | y4) return (r & 0x40000000) ? (r ^ 0xc0000000 ^ x8 ^ y8) : (r ^ 0x40000000 ^ x8 ^ y8);
    return r ^ x8 ^ y8;
  };
  const F = (x, y, z) => (x & y) | (~x & z);
  const G = (x, y, z) => (x & z) | (y & ~z);
  const H = (x, y, z) => x ^ y ^ z;
  const I = (x, y, z) => y ^ (x | ~z);
  const FF = (a, b, c, d, x, s, t) => add(rol(add(a, add(add(F(b, c, d), x), t)), s), b);
  const GG = (a, b, c, d, x, s, t) => add(rol(add(a, add(add(G(b, c, d), x), t)), s), b);
  const HH = (a, b, c, d, x, s, t) => add(rol(add(a, add(add(H(b, c, d), x), t)), s), b);
  const II = (a, b, c, d, x, s, t) => add(rol(add(a, add(add(I(b, c, d), x), t)), s), b);
  const toWords = (s) => {
    const len = s.length;
    const nWords = (((len + 8 - ((len + 8) % 64)) / 64) + 1) * 16;
    const w = new Array(nWords - 1).fill(0);
    let b = 0;
    while (b < len) { w[(b - (b % 4)) / 4] |= (s.charCodeAt(b) & 0xff) << ((b % 4) * 8); b++; }
    w[(b - (b % 4)) / 4] |= 0x80 << ((b % 4) * 8);
    w[nWords - 2] = len << 3;
    w[nWords - 1] = len >>> 29;
    return w;
  };
  const toHex = (n) => {
    let s = '';
    for (let i = 0; i <= 3; i++) { const byte = (n >>> (i * 8)) & 255; s += ('0' + byte.toString(16)).slice(-2); }
    return s;
  };
  const x = toWords(str);
  let a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476;
  for (let k = 0; k < x.length; k += 16) {
    const AA = a, BB = b, CC = c, DD = d;
    a = FF(a, b, c, d, x[k], 7, 0xd76aa478); d = FF(d, a, b, c, x[k + 1], 12, 0xe8c7b756); c = FF(c, d, a, b, x[k + 2], 17, 0x242070db); b = FF(b, c, d, a, x[k + 3], 22, 0xc1bdceee);
    a = FF(a, b, c, d, x[k + 4], 7, 0xf57c0faf); d = FF(d, a, b, c, x[k + 5], 12, 0x4787c62a); c = FF(c, d, a, b, x[k + 6], 17, 0xa8304613); b = FF(b, c, d, a, x[k + 7], 22, 0xfd469501);
    a = FF(a, b, c, d, x[k + 8], 7, 0x698098d8); d = FF(d, a, b, c, x[k + 9], 12, 0x8b44f7af); c = FF(c, d, a, b, x[k + 10], 17, 0xffff5bb1); b = FF(b, c, d, a, x[k + 11], 22, 0x895cd7be);
    a = FF(a, b, c, d, x[k + 12], 7, 0x6b901122); d = FF(d, a, b, c, x[k + 13], 12, 0xfd987193); c = FF(c, d, a, b, x[k + 14], 17, 0xa679438e); b = FF(b, c, d, a, x[k + 15], 22, 0x49b40821);
    a = GG(a, b, c, d, x[k + 1], 5, 0xf61e2562); d = GG(d, a, b, c, x[k + 6], 9, 0xc040b340); c = GG(c, d, a, b, x[k + 11], 14, 0x265e5a51); b = GG(b, c, d, a, x[k], 20, 0xe9b6c7aa);
    a = GG(a, b, c, d, x[k + 5], 5, 0xd62f105d); d = GG(d, a, b, c, x[k + 10], 9, 0x02441453); c = GG(c, d, a, b, x[k + 15], 14, 0xd8a1e681); b = GG(b, c, d, a, x[k + 4], 20, 0xe7d3fbc8);
    a = GG(a, b, c, d, x[k + 9], 5, 0x21e1cde6); d = GG(d, a, b, c, x[k + 14], 9, 0xc33707d6); c = GG(c, d, a, b, x[k + 3], 14, 0xf4d50d87); b = GG(b, c, d, a, x[k + 8], 20, 0x455a14ed);
    a = GG(a, b, c, d, x[k + 13], 5, 0xa9e3e905); d = GG(d, a, b, c, x[k + 2], 9, 0xfcefa3f8); c = GG(c, d, a, b, x[k + 7], 14, 0x676f02d9); b = GG(b, c, d, a, x[k + 12], 20, 0x8d2a4c8a);
    a = HH(a, b, c, d, x[k + 5], 4, 0xfffa3942); d = HH(d, a, b, c, x[k + 8], 11, 0x8771f681); c = HH(c, d, a, b, x[k + 11], 16, 0x6d9d6122); b = HH(b, c, d, a, x[k + 14], 23, 0xfde5380c);
    a = HH(a, b, c, d, x[k + 1], 4, 0xa4beea44); d = HH(d, a, b, c, x[k + 4], 11, 0x4bdecfa9); c = HH(c, d, a, b, x[k + 7], 16, 0xf6bb4b60); b = HH(b, c, d, a, x[k + 10], 23, 0xbebfbc70);
    a = HH(a, b, c, d, x[k + 13], 4, 0x289b7ec6); d = HH(d, a, b, c, x[k], 11, 0xeaa127fa); c = HH(c, d, a, b, x[k + 3], 16, 0xd4ef3085); b = HH(b, c, d, a, x[k + 6], 23, 0x04881d05);
    a = HH(a, b, c, d, x[k + 9], 4, 0xd9d4d039); d = HH(d, a, b, c, x[k + 12], 11, 0xe6db99e5); c = HH(c, d, a, b, x[k + 15], 16, 0x1fa27cf8); b = HH(b, c, d, a, x[k + 2], 23, 0xc4ac5665);
    a = II(a, b, c, d, x[k], 6, 0xf4292244); d = II(d, a, b, c, x[k + 7], 10, 0x432aff97); c = II(c, d, a, b, x[k + 14], 15, 0xab9423a7); b = II(b, c, d, a, x[k + 5], 21, 0xfc93a039);
    a = II(a, b, c, d, x[k + 12], 6, 0x655b59c3); d = II(d, a, b, c, x[k + 3], 10, 0x8f0ccc92); c = II(c, d, a, b, x[k + 10], 15, 0xffeff47d); b = II(b, c, d, a, x[k + 1], 21, 0x85845dd1);
    a = II(a, b, c, d, x[k + 8], 6, 0x6fa87e4f); d = II(d, a, b, c, x[k + 15], 10, 0xfe2ce6e0); c = II(c, d, a, b, x[k + 6], 15, 0xa3014314); b = II(b, c, d, a, x[k + 13], 21, 0x4e0811a1);
    a = II(a, b, c, d, x[k + 4], 6, 0xf7537e82); d = II(d, a, b, c, x[k + 11], 10, 0xbd3af235); c = II(c, d, a, b, x[k + 2], 15, 0x2ad7d2bb); b = II(b, c, d, a, x[k + 9], 21, 0xeb86d391);
    a = add(a, AA); b = add(b, BB); c = add(c, CC); d = add(d, DD);
  }
  return (toHex(a) + toHex(b) + toHex(c) + toHex(d)).toLowerCase();
}

export function mixinKey(imgKey, subKey) {
  const raw = imgKey + subKey;
  let out = '';
  for (const idx of WBI_TAB) out += raw.charAt(idx);
  return out.slice(0, 32);
}

export function signedQuery(params, mixin) {
  const keys = Object.keys(params).sort();
  const query = keys.map((key) => {
    const value = String(params[key]).replace(/[!'()*]/g, '');
    return `${key}=${encodeURIComponent(value)}`;
  }).join('&');
  const wRid = md5(query + mixin);
  return `${query}&w_rid=${wRid}`;
}

/* ================= 原生 HTTP ================= */

async function nativeCookie() {
  const now = Date.now();
  if (now - cookieCache.at < 5000) return cookieCache.value;
  let value = '';
  try {
    const bridge = globalThis?.Capacitor?.Plugins?.MediaBridge;
    const result = await bridge?.getBiliCookie?.();
    if (typeof result?.cookie === 'string') value = result.cookie;
  } catch (_) { /* ignore */ }
  cookieCache = { value, at: now };
  return value;
}

async function nativeGet(url, referer = REFERER) {
  const headers = {
    Referer: referer,
    Origin: ORIGIN,
    Accept: '*/*',
  };
  const cookie = await nativeCookie();
  if (cookie) headers.Cookie = cookie;
  return CapacitorHttp.get({
    url,
    headers,
    responseType: 'text',
    shouldEncodeUrlParams: false,
    connectTimeout: 15000,
    readTimeout: 25000,
  });
}

async function requestJson(url, { referer = REFERER, allowCodes = [] } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await nativeGet(url, referer);
    } catch (_) {
      lastErr = new Error('网络连接失败，请检查网络后重试');
      if (attempt === 0) { await delay(RETRY_DELAY_MS); continue; }
      throw lastErr;
    }

    const status = Number(response?.status || 0);
    if (status < 200 || status >= 300) {
      lastErr = new Error(status === 412 || status === 429
        ? `B 站暂时拒绝了请求（HTTP ${status}），请稍后重试`
        : `B 站请求失败（HTTP ${status}），请稍后重试`);
      if (attempt === 0 && RETRYABLE_STATUS.has(status)) { await delay(RETRY_DELAY_MS); continue; }
      throw lastErr;
    }

    let json;
    try {
      json = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      if (!json || typeof json !== 'object' || typeof json.code !== 'number') throw new Error('Invalid envelope');
    } catch (_) {
      lastErr = new Error('B 站返回了非预期内容，请稍后重试');
      if (attempt === 0) { await delay(RETRY_DELAY_MS); continue; }
      throw lastErr;
    }

    if (json.code !== 0 && !allowCodes.includes(json.code)) {
      lastErr = new Error(json.code === -412 || json.code === -352
        ? 'B 站暂时拒绝了请求，请稍后重试'
        : (json.message || `B 站接口错误（${json.code}）`));
      lastErr.code = json.code;
      if (attempt === 0 && RETRYABLE_CODES.has(json.code)) { await delay(RETRY_DELAY_MS); continue; }
      throw lastErr;
    }
    return json;
  }
  throw lastErr || new Error('B 站接口请求失败');
}

/* ================= 接口实现 ================= */

function parseB64UrlName(url) {
  return String(url || '').split('/').pop().split('.')[0] || '';
}

export async function getWbiKeys() {
  const cached = cacheGet('wbi');
  if (cached) return cached;
  const json = await requestJson(`${BILI_API}/x/web-interface/nav`, { allowCodes: [-101] });
  const imgUrl = json?.data?.wbi_img?.img_url;
  const subUrl = json?.data?.wbi_img?.sub_url;
  const img = parseB64UrlName(imgUrl);
  const sub = parseB64UrlName(subUrl);
  if (!/^[a-f\d]{32}$/i.test(img) || !/^[a-f\d]{32}$/i.test(sub)) {
    throw new Error('无法获取 B 站搜索签名，请稍后重试');
  }
  return cacheSet('wbi', { img, sub }, WBI_TTL);
}

async function encodeWbi(params) {
  const wbi = await getWbiKeys();
  const mixin = mixinKey(wbi.img, wbi.sub);
  return signedQuery({ ...params, wts: Math.floor(Date.now() / 1000) }, mixin);
}

export async function getRanking(limit = 30) {
  const size = Math.max(1, Math.min(100, Number(limit) || 30));
  const key = `ranking:${size}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  let rows = [];
  try {
    const json = await requestJson(`${BILI_API}/x/web-interface/ranking/v2?rid=3&type=all`);
    rows = json?.data?.list || [];
  } catch (err) {
    const json = await requestJson(`${BILI_API}/x/web-interface/ranking/region?rid=3&day=3`);
    rows = Array.isArray(json?.data) ? json.data : (json?.data?.list || []);
    if (!rows.length) throw err;
  }
  const items = rows.map(mapRankingItem).filter(Boolean).slice(0, size);
  if (!items.length) throw new Error('音乐区榜单为空');
  return cacheSet(key, { items, total: items.length }, 10 * 60 * 1000);
}

export async function searchTracks(query, limit = 20) {
  const q = String(query || '').trim();
  if (!q) return { items: [], total: 0 };
  const size = Math.max(1, Math.min(30, Number(limit) || 20));
  const signed = await encodeWbi({
    search_type: 'video',
    keyword: q,
    page: 1,
    page_size: size,
  });
  const json = await requestJson(`${BILI_API}/x/web-interface/wbi/search/type?${signed}`);
  const rows = json?.data?.result || [];
  const items = rows.map(mapSearchItem).filter(Boolean).slice(0, size);
  return { items, total: Number(json?.data?.numResults || items.length) };
}

async function pageList(bvid) {
  const json = await requestJson(`${BILI_API}/x/player/pagelist?bvid=${encodeURIComponent(bvid)}`);
  return json?.data || [];
}

export async function resolveTrack(bvid, cid = null, page = 1) {
  const safeBvid = String(bvid || '').trim();
  if (!/^BV[0-9A-Za-z]+$/i.test(safeBvid)) throw new Error('无效的 BV 号');
  let useCid = Number(cid) || 0;
  let duration = 0;
  if (!useCid) {
    const pages = await pageList(safeBvid);
    const idx = Math.max(0, Math.min(pages.length - 1, (Number(page) || 1) - 1));
    if (!pages[idx]) throw new Error('视频没有可播放分 P');
    useCid = Number(pages[idx].cid);
    duration = Number(pages[idx].duration || 0);
  }
  const key = `resolve:${safeBvid}:${useCid}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const playUrl = (fnval, qn) =>
    `${BILI_API}/x/player/playurl?bvid=${encodeURIComponent(safeBvid)}&cid=${useCid}&fnver=0&fnval=${fnval}&qn=${qn}&fourk=1`;

  let data = null;
  try {
    data = (await requestJson(playUrl(4048, 80))).data || {};
  } catch (_) { data = null; }
  if (!data || !data.dash) {
    try {
      data = (await requestJson(playUrl(16, 80))).data || {};
    } catch (err) {
      if (!data) throw err;
    }
  }
  let streams = extractAudioStreams(data);
  if (!streams.length) {
    try {
      const mp4 = (await requestJson(playUrl(1, 16))).data || {};
      streams = extractAudioStreams(mp4);
    } catch (_) { /* ignore */ }
  }
  if (!streams.length) throw new Error('该视频没有可用的音频流');
  const result = { bvid: safeBvid, cid: useCid, duration, streams };
  return cacheSet(key, result, RESOLVE_TTL);
}

async function oiFetchJson(url) {
  try {
    const res = await CapacitorHttp.get({
      url,
      headers: { Accept: 'application/json' },
      responseType: 'text',
      shouldEncodeUrlParams: false,
      connectTimeout: 8000,
      readTimeout: 9000,
    });
    const status = Number(res?.status || 0);
    if (status < 200 || status >= 300) return null;
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  } catch (_) {
    return null;
  }
}

async function oiSearch(keyword, limit = 10) {
  const url = `${OIAPI_QQ_LYRIC}?keyword=${encodeURIComponent(keyword)}`
    + `&page=1&limit=${encodeURIComponent(limit)}&type=json`;
  const json = await oiFetchJson(url);
  return extractOiRows(json);
}

async function oiGetLyric(id) {
  const url = `${OIAPI_QQ_LYRIC}?id=${encodeURIComponent(id)}&format=lrc&type=json`;
  const json = await oiFetchJson(url);
  if (!json || Number(json.code) !== 1) return '';
  const data = json.data;
  if (typeof data === 'string') return data;
  if (data && typeof data === 'object') return data.content || data.conteng || data.lyric || '';
  return typeof json.message === 'string' && json.message.includes('[') ? json.message : '';
}

/** 校验 player/v2 返回确实属于当前视频，避免接口缓存或异常响应把别的视频字幕带进来。 */
export function playerPayloadMatches(json, bvid, cid) {
  const d = json?.data;
  if (!d) return false;
  const gotCid = Number(d.cid) || 0;
  if (gotCid && gotCid !== Number(cid)) return false;
  const gotBvid = String(d.bvid || '').trim();
  if (gotBvid && gotBvid !== String(bvid || '').trim()) return false;
  return true;
}

export async function getLyrics(bvid, cid = null, track = null) {
  const safeBvid = String(bvid || '').trim();
  if (!safeBvid) return { lines: null };
  let useCid = Number(cid) || 0;
  if (!useCid) {
    try {
      const pages = await pageList(safeBvid);
      useCid = Number(pages[0]?.cid) || 0;
    } catch (_) { /* ignore */ }
  }
  if (!useCid) return { lines: null };

  // 旧版玩法：优先同视频字幕（平台 AI 中文优先），QQ 歌词库只在无字幕时兜底
  const qqPromise = track?.title
    ? resolveQqLyric(track, { search: oiSearch, getLyric: oiGetLyric })
    : Promise.resolve(null);

  let subtitles = [];
  try {
    const json = await requestJson(`${BILI_API}/x/player/v2?bvid=${encodeURIComponent(safeBvid)}&cid=${useCid}`);
    if (playerPayloadMatches(json, safeBvid, useCid)) {
      subtitles = json?.data?.subtitle?.subtitles || [];
    }
  } catch (_) { /* ignore */ }
  if (!pickChineseSubtitle(subtitles)) {
    try {
      const wbi = await getWbiKeys();
      const signed = signedQuery({
        bvid: safeBvid,
        cid: useCid,
        wts: Math.floor(Date.now() / 1000),
      }, mixinKey(wbi.img, wbi.sub));
      const json = await requestJson(`${BILI_API}/x/player/wbi/v2?${signed}`);
      if (playerPayloadMatches(json, safeBvid, useCid)) {
        subtitles = json?.data?.subtitle?.subtitles || [];
      }
    } catch (_) { /* ignore */ }
  }

  const chosen = pickChineseSubtitle(subtitles);
  let subtitleLines = [];
  if (chosen) {
    const subUrl = absoluteUrl(chosen.subtitle_url || chosen.subtitle_url_v2);
    if (subUrl) {
      try {
        const res = await nativeGet(subUrl, `https://www.bilibili.com/video/${safeBvid}`);
        if (res && Number(res.status) >= 200 && Number(res.status) < 300) {
          const subJson = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
          subtitleLines = subtitleToLines(subJson);
        }
      } catch (_) { /* ignore */ }
    }
  }
  const qq = await qqPromise;
  const picked = chooseLyricResult({ subtitleLines, qq });
  const meta = {
    bvid: safeBvid,
    cid: useCid,
    lang: chosen?.lan || '',
    locked: Boolean(chosen?.is_lock),
    subCount: subtitleLines.length,
    subLastMs: subtitleLines.reduce((m, l) => Math.max(m, Number(l.t) || 0), 0),
    reason: picked.reason || '',
  };
  return picked.lines ? { lines: picked.lines, source: picked.source, reason: picked.reason || '', meta } : { lines: null };
}

/* ================= 账号 / 扫码登录 / 收藏夹 ================= */

function mapFolder(f) {
  return {
    id: Number(f?.id) || 0,
    title: cleanText(f?.title) || '未命名收藏夹',
    mediaCount: Number(f?.media_count) || 0,
    attr: Number(f?.attr) || 0,
    private: Boolean((Number(f?.attr) || 0) & 1),
  };
}

function mapFavMedia(m) {
  return {
    bvid: String(m?.bvid || ''),
    title: cleanText(m?.title) || String(m?.bvid || ''),
    artist: cleanText(m?.upper?.name) || 'B站',
    duration: Number(m?.duration) || 0,
    cover: absoluteUrl(m?.cover),
  };
}

export async function getNavInfo() {
  const json = await requestJson(`${BILI_API}/x/web-interface/nav`, { allowCodes: [-101] });
  const d = json?.data || {};
  if (json?.code !== 0 || !d.isLogin) {
    return { isLogin: false, mid: 0, uname: '', face: '' };
  }
  return {
    isLogin: true,
    mid: Number(d.mid) || 0,
    uname: cleanText(d.uname),
    face: absoluteUrl(d.face),
  };
}

export async function getFavoriteFolders(mid) {
  const id = Number(mid) || 0;
  if (!id) throw new Error('缺少账号 mid');
  const json = await requestJson(`${BILI_API}/x/v3/fav/folder/created/list-all?up_mid=${encodeURIComponent(id)}`);
  const list = (json?.data?.list || []).map(mapFolder).filter((f) => f.id);
  return { count: Number(json?.data?.count) || list.length, list };
}

export async function getFavVideos(mediaId, pn = 1, ps = 20) {
  if (!mediaId) throw new Error('缺少收藏夹 id');
  const page = Math.max(1, Number(pn) || 1);
  const size = Math.max(1, Math.min(50, Number(ps) || 20));
  const json = await requestJson(
    `${BILI_API}/x/v3/fav/resource/list?media_id=${encodeURIComponent(mediaId)}`
    + `&pn=${page}&ps=${size}&order=mtime&type=0&platform=web`,
  );
  const items = (json?.data?.medias || []).map(mapFavMedia).filter((m) => m.bvid);
  return {
    items,
    hasMore: Boolean(json?.data?.has_more),
    total: Number(json?.data?.info?.media_count) || items.length,
  };
}

/** 扫码登录请求直接走 WebView 网络栈，MainActivity 会把 Set-Cookie 写入 CookieManager / BiliCookieStore。 */
export async function generateQrCode() {
  const res = await fetch('https://passport.bilibili.com/x/passport-login/web/qrcode/generate', {
    credentials: 'include',
    headers: { Referer: 'https://passport.bilibili.com/login', Accept: 'application/json' },
  });
  const json = await res.json();
  if (json?.code !== 0 || !json?.data) throw new Error(json?.message || '生成登录二维码失败');
  return { url: json.data.url, qrcodeKey: json.data.qrcode_key };
}

export async function pollQrCode(qrcodeKey) {
  const res = await fetch(
    `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(qrcodeKey)}`,
    {
      credentials: 'include',
      headers: { Referer: 'https://passport.bilibili.com/login', Accept: 'application/json' },
    },
  );
  const json = await res.json();
  const d = json?.data || {};
  const status = Number(d.code ?? json?.code ?? 0);
  if (status === 0) {
    invalidateCookieCache();
    cache.clear();
  }
  return { status, code: status, message: d.message || json?.message || '', url: d.url || '' };
}

export async function logout() {
  try {
    const bridge = globalThis?.Capacitor?.Plugins?.MediaBridge;
    await bridge?.clearBiliCookie?.();
  } catch (_) { /* ignore */ }
  invalidateCookieCache();
  cache.clear();
}

/** 头像经 WebView 代理同源化后转 dataURL，避免 Canvas 被跨域图片污染导致 LED 纹理上传失败。 */
export async function fetchAvatarDataUrl(face) {
  const url = absoluteUrl(face);
  if (!url) return '';
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('头像加载失败');
  const blob = await res.blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('头像读取失败'));
    reader.readAsDataURL(blob);
  });
}

export function buildAudioUrl(stream) {
  return stream?.urls?.[0] || '';
}

/**
 * Android 音频统一走本地占位地址，由 MainActivity 的 shouldInterceptRequest
 * 以原生请求拉流：强制补 Referer/UA/Origin、纠正 CDN 的 octet-stream MIME，
 * 并把 Range 流直接透传给 WebView 媒体管线。
 */
export function buildAudioProxyUrl(targetUrl) {
  const target = absoluteUrl(targetUrl);
  if (!target) return '';
  return `https://localhost/__bili_audio?u=${encodeURIComponent(target)}`;
}