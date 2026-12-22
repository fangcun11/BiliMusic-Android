/**
 * 哔哩哔哩音乐源服务端适配：
 * - WBI 签名搜索 / 音乐区榜单
 * - 分 P + DASH 音频流解析
 * - 带桌面 UA + Referer 的音频 Range 代理（浏览器 cannot 直接带 B 站要求的请求头）
 * - 可选字幕歌词（配置 BILI_COOKIE 后可取 AI/CC 字幕）
 */
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import {
  OIAPI_QQ_LYRIC,
  subtitleToLines,
  pickChineseSubtitle,
  resolveQqLyric,
  chooseLyricResult,
  extractOiRows,
} from '../src/bili/lyrics.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REFERER = 'https://www.bilibili.com/';
const ORIGIN = 'https://www.bilibili.com';
const WBI_TAB = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52];
const WBI_TTL = 6 * 3600 * 1000;
const STREAM_HOSTS = ['bilivideo.com', 'bilivideo.cn', 'szbdyd.com', 'nexitech.cn', 'akamaized.net', 'hdslb.com'];

const cache = new Map();
const sessionCookies = new Map();

function mergedCookie() {
  const parts = [];
  const envCookie = (process.env.BILI_COOKIE || '').trim();
  if (envCookie) parts.push(envCookie.replace(/;+$/, ''));
  if (sessionCookies.size) {
    parts.push([...sessionCookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '));
  }
  return parts.join('; ');
}

function cookieHeader() {
  const c = mergedCookie();
  return c ? { Cookie: c } : {};
}

function captureSetCookies(res) {
  let list = [];
  try {
    list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  } catch (_) { list = []; }
  for (const line of list || []) {
    const pair = String(line || '').split(';')[0].trim();
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    sessionCookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

function apiHeaders(extra = {}) {
  return {
    'User-Agent': UA,
    Referer: REFERER,
    Origin: ORIGIN,
    ...cookieHeader(),
    ...extra,
  };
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

function absoluteUrl(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return 'https:' + s;
  if (s.startsWith('http://')) return 'https://' + s.slice(7);
  if (s.startsWith('http')) return s;
  return '';
}

async function fetchUpstream(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 12000);
  try {
    return await fetch(url, {
      ...options,
      headers: { ...apiHeaders(), ...(options.headers || {}) },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, options = {}) {
  const res = await fetchUpstream(url, options);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (_) {
    throw new Error(`Bilibili 返回非 JSON（HTTP ${res.status}）: ${text.slice(0, 120)}`);
  }
  if (json && typeof json.code === 'number' && json.code !== 0) {
    const err = new Error(json.message || `Bilibili API error ${json.code}`);
    err.code = json.code;
    err.upstream = json;
    throw err;
  }
  return json;
}

function parseB64UrlName(url) {
  return String(url || '').split('/').pop().split('.')[0] || '';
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
  const wRid = crypto.createHash('md5').update(query + mixin).digest('hex');
  return `${query}&w_rid=${wRid}`;
}

export async function getWbiKeys() {
  const cached = cacheGet('wbi');
  if (cached) return cached;
  const res = await fetchUpstream('https://api.bilibili.com/x/web-interface/nav');
  const text = await res.text();
  let nav = null;
  try { nav = JSON.parse(text); } catch (_) { /* ignore */ }
  const imgUrl = nav?.data?.wbi_img?.img_url;
  const subUrl = nav?.data?.wbi_img?.sub_url;
  if (!imgUrl || !subUrl) throw new Error('无法获取 B 站 WBI 密钥');
  const keys = { img: parseB64UrlName(imgUrl), sub: parseB64UrlName(subUrl) };
  return cacheSet('wbi', keys, WBI_TTL);
}

export function mapSearchItem(row) {
  if (!row || !row.bvid) return null;
  const title = cleanText(row.title) || row.bvid;
  const artist = cleanText(row.author) || '未知 UP 主';
  return {
    bvid: String(row.bvid),
    title,
    artist,
    duration: parseDuration(row.duration),
    cover: absoluteUrl(row.pic),
  };
}

export function mapRankingItem(row) {
  if (!row || !row.bvid) return null;
  return {
    bvid: String(row.bvid),
    title: cleanText(row.title) || row.bvid,
    artist: cleanText(row?.owner?.name) || '未知 UP 主',
    duration: parseDuration(row.duration),
    cover: absoluteUrl(row.pic),
  };
}

async function searchVideos(query, limit = 20) {
  const q = String(query || '').trim();
  if (!q) return { items: [], total: 0 };
  const wbi = await getWbiKeys();
  const size = Math.max(1, Math.min(30, Number(limit) || 20));
  const signed = signedQuery({
    search_type: 'video',
    keyword: q,
    page: 1,
    page_size: size,
    wts: Math.floor(Date.now() / 1000),
  }, mixinKey(wbi.img, wbi.sub));
  const json = await fetchJson('https://api.bilibili.com/x/web-interface/wbi/search/type?' + signed);
  const rows = json?.data?.result || [];
  const items = rows.map(mapSearchItem).filter(Boolean).slice(0, size);
  return { items, total: Number(json?.data?.numResults || items.length) };
}

async function rankingVideos(limit = 30) {
  const size = Math.max(1, Math.min(100, Number(limit) || 30));
  const key = `ranking:${size}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const json = await fetchJson('https://api.bilibili.com/x/web-interface/ranking/v2?rid=3&type=all');
  const rows = json?.data?.list || [];
  const items = rows.map(mapRankingItem).filter(Boolean).slice(0, size);
  return cacheSet(key, { items, total: items.length }, 10 * 60 * 1000);
}

async function pageList(bvid) {
  const json = await fetchJson('https://api.bilibili.com/x/player/pagelist?bvid=' + encodeURIComponent(bvid));
  return json?.data || [];
}

function streamRank(stream) {
  const b = Number(stream.bandwidth || 0);
  if (b > 0) return b;
  return 1;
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
  streams.sort((a, b) => streamRank(a) - streamRank(b));

  if (!streams.length && Array.isArray(playData?.durl)) {
    for (const d of playData.durl) {
      const urls = [d.url, ...(d.backup_url || [])].map(absoluteUrl).filter(Boolean);
      if (!urls.length) continue;
      streams.push({ id: 0, bandwidth: 0, kbps: 0, codecs: '', mimeType: 'video/mp4', urls });
    }
  }
  return streams;
}

async function resolveTrack(bvid, cid = null, page = 1) {
  const safeBvid = String(bvid || '').trim();
  if (!/^BV[0-9A-Za-z]+$/i.test(safeBvid)) throw Object.assign(new Error('无效的 BV 号'), { status: 400 });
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
  const url = `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(safeBvid)}&cid=${useCid}&fnval=16&qn=80&fourk=1`;
  const json = await fetchJson(url);
  const streams = extractAudioStreams(json?.data || {});
  if (!streams.length) throw new Error('该视频没有可用的音频流');
  const result = { bvid: safeBvid, cid: useCid, duration, streams };
  return cacheSet(key, result, 5 * 60 * 1000);
}

function pickStream(streams, selector) {
  if (!streams.length) return null;
  const s = String(selector ?? '').trim();
  if (s && s !== 'auto') {
    const num = Number(s);
    if (Number.isFinite(num)) {
      if (s.startsWith('id:')) {
        const byId = streams.find((x) => x.id === num);
        if (byId) return byId;
      }
      if (Number.isInteger(num) && num >= 0 && num < streams.length) return streams[num];
      const byId = streams.find((x) => x.id === num);
      if (byId) return byId;
      const byKbps = streams.find((x) => x.kbps >= num);
      if (byKbps) return byKbps;
    }
  }
  return streams[streams.length - 1];
}

async function proxyAudio(req, res, urls) {
  let upstream = null;
  let lastStatus = 502;
  let parsed = null;
  for (const rawUrl of urls) {
    let candidate;
    try {
      candidate = new URL(rawUrl);
    } catch (_) { continue; }
    const hostOk = STREAM_HOSTS.some((h) => candidate.hostname === h || candidate.hostname.endsWith('.' + h));
    if (candidate.protocol !== 'https:' || !hostOk) continue;
    const headers = {
      'User-Agent': UA,
      Referer: REFERER,
      Origin: ORIGIN,
      Accept: '*/*',
    };
    if (req.headers.range) headers.Range = req.headers.range;
    try {
      const resp = await fetch(candidate.href, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers, redirect: 'follow' });
      if (resp.ok || resp.status === 206) {
        upstream = resp;
        parsed = candidate;
        break;
      }
      lastStatus = resp.status;
    } catch (_) { /* 尝试下一个 backupUrl */ }
  }
  if (!upstream) {
    res.writeHead(lastStatus === 416 ? 416 : 502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: `音频 CDN 不可用（${lastStatus}）` }));
    return;
  }
  const isFlac = parsed.pathname.toLowerCase().endsWith('.flac') || /flac/i.test(upstream.headers.get('content-type') || '');
  const outHeaders = {
    'Content-Type': isFlac ? 'audio/flac' : 'audio/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  for (const name of ['content-length', 'content-range']) {
    const val = upstream.headers.get(name);
    if (val) outHeaders[name === 'content-length' ? 'Content-Length' : 'Content-Range'] = val;
  }
  res.writeHead(upstream.status, outHeaders);
  if (req.method === 'HEAD' || !upstream.body) {
    res.end();
    return;
  }
  Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
}

async function oiFetch(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function oiSearch(keyword, limit = 10) {
  const url = `${OIAPI_QQ_LYRIC}?keyword=${encodeURIComponent(keyword)}`
    + `&page=1&limit=${encodeURIComponent(limit)}&type=json`;
  return extractOiRows(await oiFetch(url));
}

async function oiGetLyric(id) {
  const url = `${OIAPI_QQ_LYRIC}?id=${encodeURIComponent(id)}&format=lrc&type=json`;
  const json = await oiFetch(url);
  if (!json || Number(json.code) !== 1) return '';
  const data = json.data;
  if (typeof data === 'string') return data;
  if (data && typeof data === 'object') return data.content || data.conteng || data.lyric || '';
  return typeof json.message === 'string' && json.message.includes('[') ? json.message : '';
}

function playerPayloadMatches(json, bvid, cid) {
  const d = json?.data;
  if (!d) return false;
  const gotCid = Number(d.cid) || 0;
  if (gotCid && gotCid !== Number(cid)) return false;
  const gotBvid = String(d.bvid || '').trim();
  if (gotBvid && gotBvid !== String(bvid || '').trim()) return false;
  return true;
}

async function fetchLyrics(bvid, cid, track = null) {
  if (!cid) {
    const pages = await pageList(bvid);
    cid = pages[0]?.cid;
  }
  if (!cid) return { lines: null };
  // 旧版玩法：同视频字幕优先，QQ 音乐歌词库只在视频无字幕时兜底
  const qqPromise = track?.title
    ? resolveQqLyric(track, { search: oiSearch, getLyric: oiGetLyric })
    : Promise.resolve(null);

  let subtitleLines = [];
  let chosen = null;
  try {
    let json = await fetchJson(`https://api.bilibili.com/x/player/v2?bvid=${encodeURIComponent(bvid)}&cid=${cid}`);
    let subtitles = playerPayloadMatches(json, bvid, cid) ? (json?.data?.subtitle?.subtitles || []) : [];
    chosen = pickChineseSubtitle(subtitles);
    if (!chosen) {
      try {
        const wbi = await getWbiKeys();
        const params = signedQuery({
          bvid,
          cid,
          wts: Math.floor(Date.now() / 1000),
        }, mixinKey(wbi.img, wbi.sub));
        json = await fetchJson('https://api.bilibili.com/x/player/wbi/v2?' + params);
        subtitles = playerPayloadMatches(json, bvid, cid) ? (json?.data?.subtitle?.subtitles || []) : [];
        chosen = pickChineseSubtitle(subtitles);
      } catch (_) { /* WBI 兜底失败按无字幕处理 */ }
    }
    if (chosen) {
      const subUrl = absoluteUrl(chosen.subtitle_url || chosen.subtitle_url_v2);
      if (subUrl) {
        const subRes = await fetchUpstream(subUrl);
        if (subRes.ok) {
          const subJson = await subRes.json();
          subtitleLines = subtitleToLines(subJson);
        }
      }
    }
  } catch (_) { /* 字幕接口异常时继续尝试歌词库 */ }

  const qq = await qqPromise;
  const picked = chooseLyricResult({ subtitleLines, qq });
  return picked.lines
    ? { lines: picked.lines, source: picked.source, reason: picked.reason || '' }
    : { lines: null };
}

async function fetchNavInfo() {
  const res = await fetchUpstream('https://api.bilibili.com/x/web-interface/nav');
  captureSetCookies(res);
  let json = null;
  try { json = await res.json(); } catch (_) { /* ignore */ }
  const d = json?.data;
  if (json?.code === 0 && d?.isLogin) {
    return {
      isLogin: true,
      mid: Number(d.mid) || 0,
      uname: cleanText(d.uname),
      face: absoluteUrl(d.face),
    };
  }
  return { isLogin: false, mid: 0, uname: '', face: '' };
}

async function fetchFavoriteFolders(mid) {
  const json = await fetchJson(`https://api.bilibili.com/x/v3/fav/folder/created/list-all?up_mid=${encodeURIComponent(mid)}`);
  const list = (json?.data?.list || []).map((f) => ({
    id: Number(f.id) || 0,
    title: cleanText(f.title) || '未命名收藏夹',
    mediaCount: Number(f.media_count) || 0,
    attr: Number(f.attr) || 0,
    private: Boolean((Number(f.attr) || 0) & 1),
  }));
  return { count: Number(json?.data?.count) || list.length, list };
}

async function fetchFavVideos(mediaId, pn, ps) {
  const json = await fetchJson(
    `https://api.bilibili.com/x/v3/fav/resource/list?media_id=${encodeURIComponent(mediaId)}`
    + `&pn=${encodeURIComponent(pn)}&ps=${encodeURIComponent(ps)}&order=mtime&type=0&platform=web`,
  );
  const rows = json?.data?.medias || [];
  const items = rows.filter((m) => m && m.bvid).map((m) => ({
    bvid: String(m.bvid),
    title: cleanText(m.title) || String(m.bvid),
    artist: cleanText(m?.upper?.name) || 'B站',
    duration: Number(m.duration) || 0,
    cover: absoluteUrl(m.cover),
  }));
  return {
    items,
    hasMore: Boolean(json?.data?.has_more),
    total: Number(json?.data?.info?.media_count) || items.length,
  };
}

async function qrGenerate() {
  let res;
  try {
    res = await fetchUpstream('https://passport.bilibili.com/x/passport-login/web/qrcode/generate', {
      headers: { Referer: 'https://passport.bilibili.com/login', Origin: 'https://passport.bilibili.com' },
    });
  } catch (_) {
    throw new Error('无法连接 B站登录服务，请检查网络后重试');
  }
  captureSetCookies(res);
  let json = null;
  try { json = await res.json(); } catch (_) { /* ignore */ }
  if (json?.code !== 0 || !json?.data) {
    throw new Error(json?.message && json.message !== '0' ? json.message : '生成登录二维码失败');
  }
  return { url: json.data.url, qrcodeKey: json.data.qrcode_key };
}

async function qrPoll(qrcodeKey) {
  const res = await fetchUpstream(
    `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(qrcodeKey)}`,
    { headers: { Referer: 'https://passport.bilibili.com/login', Origin: 'https://passport.bilibili.com' } },
  );
  captureSetCookies(res);
  const json = await res.json();
  const d = json?.data || {};
  const status = Number(d.code ?? json?.code ?? 0);
  return { status, code: status, message: d.message || json?.message || '', url: d.url || '' };
}

async function proxyAvatar(req, res, url) {
  const raw = url.searchParams.get('url') || '';
  let parsed;
  try { parsed = new URL(raw); } catch (_) { parsed = null; }
  const hostOk = parsed && (parsed.hostname.endsWith('.hdslb.com') || parsed.hostname.endsWith('.bilibili.com'));
  if (!parsed || !hostOk || parsed.protocol !== 'https:') {
    sendJson(res, 400, { error: '无效头像地址' });
    return;
  }
  const upstream = await fetch(parsed.href, {
    headers: { 'User-Agent': UA, Referer: REFERER, Accept: 'image/*,*/*' },
  });
  if (!upstream.ok) {
    sendJson(res, 502, { error: `头像加载失败（HTTP ${upstream.status}）` });
    return;
  }
  res.writeHead(200, {
    'Content-Type': upstream.headers.get('content-type') || 'image/jpeg',
    'Cache-Control': 'public, max-age=3600',
    'Access-Control-Allow-Origin': '*',
  });
  if (!upstream.body) { res.end(); return; }
  Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(payload));
}

export async function handleBiliApi(req, res, url) {
  const path = url.pathname.replace(/^\/api\/bili\//, '');
  try {
    if (path === 'health') {
      sendJson(res, 200, { ok: true, cookie: Boolean(mergedCookie()) });
      return;
    }
    if (path === 'nav') {
      sendJson(res, 200, await fetchNavInfo());
      return;
    }
    if (path === 'qr/generate') {
      sendJson(res, 200, await qrGenerate());
      return;
    }
    if (path === 'qr/poll') {
      sendJson(res, 200, await qrPoll(url.searchParams.get('key') || ''));
      return;
    }
    if (path === 'logout') {
      sessionCookies.clear();
      sendJson(res, 200, { ok: true });
      return;
    }
    if (path === 'avatar') {
      await proxyAvatar(req, res, url);
      return;
    }
    if (path === 'fav/folders') {
      const mid = Number(url.searchParams.get('mid') || 0);
      if (!mid) { sendJson(res, 400, { error: '缺少账号 mid' }); return; }
      sendJson(res, 200, await fetchFavoriteFolders(mid));
      return;
    }
    if (path === 'fav/list') {
      const mediaId = url.searchParams.get('media_id') || '';
      if (!mediaId) { sendJson(res, 400, { error: '缺少收藏夹 id' }); return; }
      const pn = Math.max(1, Number(url.searchParams.get('pn') || 1));
      const ps = Math.max(1, Math.min(50, Number(url.searchParams.get('ps') || 20)));
      sendJson(res, 200, await fetchFavVideos(mediaId, pn, ps));
      return;
    }
    if (path === 'ranking') {
      const data = await rankingVideos(Number(url.searchParams.get('limit') || 30));
      sendJson(res, 200, data);
      return;
    }
    if (path === 'search') {
      const data = await searchVideos(url.searchParams.get('q') || '', Number(url.searchParams.get('limit') || 20));
      sendJson(res, 200, data);
      return;
    }
    if (path === 'track') {
      const bvid = url.searchParams.get('bvid') || '';
      const pages = await pageList(bvid);
      const page = Math.max(1, Number(url.searchParams.get('p') || 1));
      const cur = pages[page - 1] || pages[0];
      if (!cur) throw Object.assign(new Error('找不到视频分 P'), { status: 404 });
      sendJson(res, 200, {
        bvid,
        cid: cur.cid,
        page: cur.page,
        title: cleanText(cur.part),
        duration: Number(cur.duration || 0),
        pages: pages.map((p) => ({ page: p.page, cid: p.cid, part: cleanText(p.part), duration: Number(p.duration || 0) })),
      });
      return;
    }
    if (path === 'resolve') {
      const data = await resolveTrack(url.searchParams.get('bvid') || '', url.searchParams.get('cid') || null, url.searchParams.get('p') || 1);
      sendJson(res, 200, {
        bvid: data.bvid,
        cid: data.cid,
        duration: data.duration,
        streams: data.streams.map((s, index) => ({
          index,
          id: s.id,
          bandwidth: s.bandwidth,
          kbps: s.kbps,
          codecs: s.codecs,
          mimeType: s.mimeType,
        })),
      });
      return;
    }
    if (path === 'audio') {
      const bvid = url.searchParams.get('bvid') || '';
      const cid = url.searchParams.get('cid') || null;
      const page = url.searchParams.get('p') || 1;
      const selector = url.searchParams.get('stream') ?? url.searchParams.get('q');
      const data = await resolveTrack(bvid, cid, page);
      const stream = pickStream(data.streams, selector);
      if (!stream) throw new Error('没有匹配的音频流');
      await proxyAudio(req, res, stream.urls);
      return;
    }
    if (path === 'lyrics') {
      const track = {
        title: url.searchParams.get('title') || '',
        artist: url.searchParams.get('artist') || '',
        duration: Number(url.searchParams.get('duration')) || 0,
      };
      const data = await fetchLyrics(url.searchParams.get('bvid') || '', url.searchParams.get('cid') || null, track);
      sendJson(res, 200, data);
      return;
    }
    sendJson(res, 404, { error: '未知接口' });
  } catch (err) {
    if (res.headersSent) {
      res.destroy(err);
      return;
    }
    const status = err && Number.isInteger(err.status) ? err.status : (err && err.code === -412 ? 429 : 502);
    sendJson(res, status, { error: err?.message || 'B 站接口请求失败', code: err?.code ?? null });
  }
}

/** Connect-style middleware，可挂到 Vite dev/preview server 或独立 Node 服务器。 */
export function createBiliMiddleware() {
  return (req, res, next) => {
    if (!req.url || !req.url.startsWith('/api/bili/')) {
      if (next) next();
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Range, Content-Type',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      });
      res.end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    handleBiliApi(req, res, url);
  };
}