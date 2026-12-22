/**
 * 歌词纯函数：B 站字幕清洗、旧版 OIAPI QQ 音乐歌词检索/评分、LRC 解析与来源选择。
 *
 * 这些函数不依赖浏览器或 Node API，服务端 biliApi.mjs 与 Android 原生层 native.js 共用。
 */

export const OIAPI_QQ_LYRIC = 'https://www.oiapi.net/api/QQMusicLyric';

const NOISE = /(official|lyrics?|audio|video|m\/?v|hd|4k|8k|live|cover|remix|remaster|reimagined|suno|feat\.?|ft\.?|prod\.?|demo|hi-?res|ost|bgm|歌词|动态歌词|高音质|无损|纯享|完整版|官方|现场|翻唱|翻自|改编|原唱|伴奏|钢琴版|弹唱|直播|街唱|试听|修复|重制|超清|字幕|珍藏|节目|片段|合集|歌单|循环|精选|盘点|排行|榜单|小时|分钟|首|教学|讲解)/i;
const CJK_NOISE = /(官方版|官方MV|官方音频|官方|现场版|现场|完整版|纯享版|纯享|高音质|无损音质|无损|动态歌词|歌词版|超清|修复版|高清修复|重制版|中日字幕|双语字幕|字幕|试听|伴奏|钢琴版|翻唱|翻自|改编|原唱|纯音乐|直播弹唱|弹唱|街唱|男声|女声|原调|弱混|珍藏|教学|讲解|课程|合集|歌单|循环|精选|盘点|排行榜|榜单|一小时|小时|分钟|首|后台播放|附下载地址|下载地址)/g;
const LATIN_NOISE = /\b(official|lyrics?|audio|video|m\/?v|mv|hd|4k|8k|live|cover|remix|remaster(?:ed)?|reimagined|suno|hi-?res|ost|bgm)\b/gi;
const SEP = /[-–—_|/\\·•～~「」『』"'`*:：，,;；]/g;
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu;
const CJK_QUOTE = /[《<]([^》>]+)[》>]/g;

const TIME_TAG = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const META_LINE = /^(ti|ar|al|by|offset|kana|tool|length):/i;
const CREDIT_LINE = /^(作词|作曲|编曲|制作人|监制|混音|母带|统筹|出品|发行|OP|SP|特别鸣谢|未经.*许可|词\s*[：:]|曲\s*[：:]|演唱\s*[：:]|原唱\s*[：:]|翻唱\s*[：:]|吉他|贝斯|鼓|弦乐|录音|和声|策划|封面|PV|MV)/i;

export function cleanLyricText(input) {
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

function norm(s) {
  return String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

function uniqPush(list, value) {
  const v = String(value || '').replace(/\s+/g, ' ').trim();
  if (v.length >= 2 && !list.some((x) => norm(x) === norm(v))) list.push(v);
}

function cleanSeg(raw) {
  if (!raw) return '';
  let s = String(raw).normalize('NFKC');
  s = s.replace(/#[^\s#]+/g, ' ');
  s = s.replace(EMOJI, ' ');
  s = s.replace(/[!！?？.。]+/g, ' ');
  s = s.replace(CJK_NOISE, ' ');
  s = s.replace(LATIN_NOISE, ' ');
  s = s.replace(/\b\d+\s*(?:首|小时|分钟|mins?|hours?)\b/gi, ' ');
  s = s.replace(SEP, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export function cleanTitle(raw) {
  if (!raw) return '';
  let s = String(raw).normalize('NFKC');
  s = s.replace(CJK_QUOTE, ' $1 ');
  s = s.replace(/[【[(（]([^】\])）]*)[】\])）]/g, (_m, inner) => (NOISE.test(inner) ? ' ' : ` ${inner} `));
  return cleanSeg(s) || String(raw).trim().slice(0, 40);
}

export function quotedTitles(raw) {
  const out = [];
  const normalized = String(raw || '').normalize('NFKC');
  for (const match of normalized.matchAll(CJK_QUOTE)) {
    uniqPush(out, cleanSeg(match[1]));
  }
  return out;
}

function stripQuoted(raw) {
  return String(raw || '').normalize('NFKC').replace(CJK_QUOTE, ' ');
}

function compactKeywordParts(raw) {
  const out = [];
  const normalized = String(raw || '').normalize('NFKC');
  const parts = normalized
    .replace(CJK_QUOTE, ' $1 ')
    .split(/[【】[\]()（）]|[-–—_|/\\·•～~「」『』"'`*:：，,;；]/);
  for (const part of parts) uniqPush(out, cleanSeg(part));
  return out.filter((part) => !NOISE.test(part));
}

export function queryCandidates(raw) {
  const cands = [];
  const quotes = quotedTitles(raw);
  const context = cleanSeg(stripQuoted(raw));

  for (const title of quotes) {
    uniqPush(cands, title);
    if (context) uniqPush(cands, `${title} ${context}`);
  }
  for (const part of compactKeywordParts(raw)) uniqPush(cands, part);
  uniqPush(cands, cleanTitle(raw));

  const compact = cleanTitle(raw).split(' ').filter((token) => token.length > 1 && !NOISE.test(token));
  for (const token of compact) uniqPush(cands, token);

  return cands
    .filter((candidate) => !/^(av|bv)[\da-z]+$/i.test(candidate))
    .slice(0, 8);
}

/* ================= B 站字幕 ================= */

export function rankChineseSubtitles(subtitles) {
  const list = (subtitles || []).filter((s) => s && !s.is_lock && (s.subtitle_url || s.subtitle_url_v2));
  // 沿用旧版优先级：AI 中文字幕 > 人工中文 > 其它中文变体 > 首个可用轨道。
  const score = (s) => {
    const lan = String(s.lan || '').toLowerCase();
    if (lan.startsWith('ai-zh')) return 0;
    if (lan === 'zh-cn' || lan === 'zh-hans' || lan === 'zh') return 1;
    if (lan.startsWith('zh')) return 2;
    return 3;
  };
  return list.sort((a, b) => score(a) - score(b));
}

export function pickChineseSubtitle(subtitles) {
  return rankChineseSubtitles(subtitles)[0] || null;
}

export function isAiSubtitle(lan) {
  return /^ai(?:-|$)/i.test(String(lan || '').trim());
}

/** 清理字幕行：剥掉 ASR 的 ♪ 装饰，过滤 [音乐]（掌声）等非歌词标记。 */
export function cleanSubtitleLine(raw) {
  return String(raw ?? '')
    .replace(/^[\s♪♫♬♩]+/, '')
    .replace(/[\s♪♫♬♩]+$/, '')
    .trim();
}

export function isSubtitleMarker(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  if (/^\[.*\]$/.test(s)) return true;
  if (/^[（(].*[)）]$/.test(s)) return true;
  return false;
}

export function subtitleToLines(subJson) {
  const body = Array.isArray(subJson?.body) ? subJson.body : [];
  return body
    .map((row) => {
      const line = {
        t: Math.round(Number(row?.from || 0) * 1000),
        s: cleanLyricText(cleanSubtitleLine(row?.content)),
      };
      const end = Number(row?.to);
      if (Number.isFinite(end) && end > 0) line.e = Math.round(end * 1000);
      return line;
    })
    .filter((row) => row.s && !isSubtitleMarker(row.s))
    .sort((a, b) => a.t - b.t);
}

/* ================= LRC 解析 ================= */

export function parseLrc(lrc, { title = '' } = {}) {
  const raw = String(lrc || '');
  const out = [];
  const titleNorm = norm(cleanTitle(title));
  for (const rawLine of raw.split(/\r?\n/)) {
    TIME_TAG.lastIndex = 0;
    const times = [];
    let m;
    while ((m = TIME_TAG.exec(rawLine)) !== null) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
      times.push(min * 60 + sec + frac);
    }
    if (!times.length) continue;
    const text = cleanLyricText(rawLine.replace(TIME_TAG, '').trim());
    if (!text || META_LINE.test(text) || CREDIT_LINE.test(text)) continue;
    if (/未经.{0,12}(许可|授权)/.test(text)) continue;
    // “角色：人名”式制作名单（老生戏腔：xxx / 工程：xxx）
    if (/^[^：:]{1,12}[：:]/.test(text)) continue;
    // QQ LRC 开头常带一行“歌名 - 歌手”的标题行
    if (times[0] < 15 && /[-–—]/.test(text)) {
      const left = norm(text.split(/\s*[-–—]\s*/)[0] || '');
      if (left.length >= 2 && titleNorm.length >= 2
        && (left === titleNorm || titleNorm.includes(left) || left.includes(titleNorm))) continue;
    }
    for (const t of times) out.push({ t: Math.max(0, Math.round(t * 1000)), s: text });
  }
  return out.sort((a, b) => a.t - b.t);
}

/* ================= OIAPI 候选评分 ================= */

export function normalizeOiCandidate(item) {
  if (!item || typeof item !== 'object') return null;
  const name = String(item.name ?? item.trackName ?? item.title ?? '').trim();
  const id = item.id ?? item.songId ?? item.mid;
  if (!name || id === undefined || id === null || id === '') return null;
  const singer = Array.isArray(item.singer)
    ? item.singer.filter(Boolean).join(' / ')
    : String(item.singer ?? item.artist ?? item.artistName ?? '').trim();
  return {
    id: String(id),
    songId: id,
    mid: String(item.mid ?? ''),
    trackName: name,
    artistName: singer,
    albumName: String(item.album ?? item.albumName ?? ''),
    duration: Number(item.duration) || 0,
    image: String(item.image ?? ''),
  };
}

export function extractOiRows(json) {
  if (!json || typeof json !== 'object') return [];
  const data = json.data;
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    if (Array.isArray(data.items)) return data.items;
    if (Array.isArray(data.list)) return data.list;
    if (Array.isArray(data.songs)) return data.songs;
  }
  if (Array.isArray(json.items)) return json.items;
  return [];
}

function bigrams(s) {
  const set = new Set();
  if (s.length === 1) { set.add(s); return set; }
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}

function dice(a, b) {
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.86;
  const ba = bigrams(na);
  const bb = bigrams(nb);
  let inter = 0;
  for (const g of ba) if (bb.has(g)) inter++;
  return (2 * inter) / (ba.size + bb.size);
}

function normIncludes(haystack, needle) {
  const h = norm(haystack);
  const n = norm(needle);
  return n.length >= 2 && h.includes(n);
}

export function scoreCandidate(c, ctx) {
  const rawTitle = ctx?.rawTitle || '';
  const clean = ctx?.clean || cleanTitle(rawTitle);
  const duration = Number(ctx?.duration) || 0;
  const quoted = Array.isArray(ctx?.quoted) ? ctx.quoted : quotedTitles(rawTitle);
  const artist = String(ctx?.artist || '');

  const quotedScore = Math.max(0, ...quoted.map((q) => dice(c.trackName, q)));
  let score = 0;
  score += normIncludes(rawTitle, c.trackName) ? 360 : dice(c.trackName, clean) * 180;
  score += normIncludes(rawTitle, c.artistName) ? 280 : 0;
  if (artist && c.artistName) {
    const aa = norm(artist);
    const ca = norm(c.artistName);
    if (aa.length >= 2 && ca && (aa.includes(ca) || ca.includes(aa))) score += 140;
  }
  score += quotedScore * 300;
  score += c.albumName && normIncludes(rawTitle, c.albumName) ? 40 : 0;

  if (duration > 0 && c.duration > 0) {
    const diff = Math.abs(duration - c.duration);
    if (diff <= 4) score += 130;
    else if (diff <= 10) score += 85;
    else if (diff <= 25) score += 35;
    else score -= Math.min(diff, 240) * 1.25;
    if (duration > 900 && c.duration < 600) score -= 360;
  }

  if (/伴奏|karaoke|instrumental/i.test(c.trackName) && !/伴奏|karaoke|instrumental/i.test(rawTitle)) score -= 120;
  if (/翻唱|cover/i.test(c.trackName) && !/翻唱|cover/i.test(rawTitle)) score -= 80;
  return score;
}

export function pickBestCandidate(rows, track) {
  const ctx = {
    rawTitle: String(track?.title || ''),
    artist: String(track?.artist || ''),
    duration: Number(track?.duration) || 0,
    clean: cleanTitle(track?.title || ''),
    quoted: quotedTitles(track?.title || ''),
  };
  const candidates = (rows || []).map(normalizeOiCandidate).filter(Boolean);
  const ranked = candidates
    .map((candidate) => ({ candidate, score: scoreCandidate(candidate, ctx) }))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best) return null;
  const titleHit = normIncludes(ctx.rawTitle, best.candidate.trackName);
  if (best.score < 120 && !titleHit) return null;
  const durationOk = !(ctx.duration > 0 && best.candidate.duration > 0)
    || Math.abs(ctx.duration - best.candidate.duration) <= 8;
  const strong = best.score >= 300 && titleHit && durationOk;
  return { ...best, titleHit, durationOk, strong };
}

/** 通过注入的 search/getLyric 回调走完旧版歌词库流程，任一环节失败都静默返回 null。 */
export async function resolveQqLyric(track, { search, getLyric } = {}) {
  try {
    if (!track || !track.title || typeof search !== 'function' || typeof getLyric !== 'function') return null;
    const queries = queryCandidates(track.title).slice(0, 3);
    const seen = new Map();
    for (const q of queries) {
      const rows = await search(q, 10);
      for (const raw of rows || []) {
        const c = normalizeOiCandidate(raw);
        if (c && !seen.has(c.id)) seen.set(c.id, c);
      }
      if (seen.size >= 16) break;
    }
    const picked = pickBestCandidate([...seen.values()], track);
    if (!picked) return null;
    const content = await getLyric(picked.candidate.id);
    const lines = parseLrc(content, { title: track.title || '' });
    if (!lines.length) return null;
    return { ...picked, lines };
  } catch (_) {
    return null;
  }
}

function titleShingles(title) {
  const t = norm(cleanTitle(title));
  if (!t) return [];
  if (t.length <= 2) return [t];
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return [...out];
}

/** 歌词文本命中歌名关键词的数量：用于发现“整轨字幕串到别的视频”的异常。 */
export function titleHitCount(lines, title) {
  const shingles = titleShingles(title);
  if (!shingles.length) return 0;
  const text = norm((Array.isArray(lines) ? lines : []).map((l) => l?.s || '').join(''));
  if (!text) return 0;
  return shingles.filter((g) => text.includes(g)).length;
}

/** 字幕/歌词覆盖到的最晚时间（有 end 优先用 end），用来识别只覆盖几十秒的错轨。 */
export function lyricCoverage(lines, durationMs) {
  const dur = Number(durationMs) || 0;
  if (!(dur > 0)) return 0;
  let last = 0;
  for (const line of Array.isArray(lines) ? lines : []) {
    if (!line) continue;
    const end = Number(line.e) > 0 ? Number(line.e) : Number(line.t) || 0;
    if (end > last) last = end;
  }
  return Math.max(0, Math.min(1, last / dur));
}

/** 歌词来源选择：同视频 B 站字幕（含 AI 字幕）优先；字幕明显串轨时改用强匹配歌词库。 */
export function chooseLyricResult({ subtitleLines = [], qq = null, track = null } = {}) {
  const sub = (Array.isArray(subtitleLines) ? subtitleLines : []).filter((l) => l && l.s);
  const qqLines = qq && Array.isArray(qq.lines) && qq.lines.length ? qq.lines : null;
  // 同视频字幕和音频天然共用一条时间轴：只要 B 站有字幕（含 AI 字幕）就优先使用。
  // 但实测有账号拿到过整轨属于其他视频的字幕：字幕文本完全不含歌名关键词，而歌词库强匹配
  // 同时命中歌名；或字幕只覆盖音频开头一小段而歌词库覆盖完整时长。这两种情况判定为串轨，
  // 自动回退歌词库，避免整屏显示另一条视频的文案。
  if (sub.length > 0) {
    if (qqLines && qq?.strong) {
      const title = String(track?.title || '');
      if (title) {
        const subHits = titleHitCount(sub, title);
        const qqHits = titleHitCount(qqLines, title);
        if (qqHits > 0 && subHits === 0) {
          return { lines: qqLines, source: 'qq', reason: 'bili_title_mismatch' };
        }
      }
      const durationMs = (Number(track?.duration) || 0) * 1000;
      if (durationMs > 0
        && lyricCoverage(sub, durationMs) < 0.45
        && lyricCoverage(qqLines, durationMs) > 0.55) {
        return { lines: qqLines, source: 'qq', reason: 'bili_coverage_mismatch' };
      }
    }
    return { lines: sub, source: 'bili', reason: 'bili' };
  }
  if (qqLines) return { lines: qqLines, source: 'qq', reason: 'qq_no_subtitle' };
  return { lines: null, source: 'none', reason: 'none' };
}
