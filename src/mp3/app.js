/**
 * 古早 MP3 仿真界面（哔哩哔哩音乐源，2D 盖板，无 3D）。
 * 界面层只依赖 PixelUI + VirtualCanvas，音频播放走同源 /api/bili 服务端代理。
 */
import qrcode from 'qrcode-generator';
import {
  PixelUI,
  RootCanvas,
  Column,
  Row,
  Stack,
  ScrollView,
  Spacer,
  Box,
  Text,
  Icon,
  Levels,
  Custom,
  Pressable,
  withHookScope,
  measureText,
  fitText,
  drawSmartIcon,
  drawPixelText,
  fillRoundRect,
  roundRectPath,
} from '../ui/index.js';
import * as defaultApi from '../bili/client.js';
import { syncNativeMedia, stopNativeMedia, onNativeMediaCommand, onNativeMediaSeek } from '../native/mediaBridge.js';
import { FRAME_RATES, loadPrefs, savePrefs, normalizePrefs, restorePlayback } from '../state/persist.js';
import { RESOLUTION_MODES, pickAppResolution, resolutionDisplay } from '../state/resolution.js';
import {
  CACHE_LIMIT_OPTIONS_MB,
  normalizeCacheLimitMb,
  formatCacheLimit,
  formatBytes as formatCacheBytes,
} from '../bili/autoCache.js';
import {
  createAudioFx,
  EQ_PRESETS,
  flatGains,
  presetGainList,
  nextPresetKey,
  nextBoostDb,
} from './audioFx.js';

/* 锤子 Smartisan OS 7/8 现代拟物主题：冷白玻璃、轻阴影、黑胶唱片与 Smartisan 蓝。 */
const WHITE = '#20242b'; // 主文字（石墨黑）
const PINK = '#3f63ea'; // Smartisan 蓝强调色
const CYAN = '#3f63ea'; // 数值/链接强调色
const GREEN = '#3f9b6e'; // 辅助绿
const INV = '#ffffff'; // 深色底上的纯白反色文字
const TXT2 = '#69717d';
const TXT3 = '#9aa1ab';
const TRACK_OFF = '#dde2ea';
const SB_COLOR = '#b8c0cc';

const CREAM = '#ffffff';
const INK = '#20242b';
const BRASS = '#3f63ea';
const BRASS_LIGHT = '#7f99f7';
const PAPER_CARD = '#ffffff';
const PAPER_CARD2 = '#f2f4f7';
const PAPER_EDGE = '#d9dee7';
const PAPER_KNOB = { fill: '#ffffff', fill2: '#e9edf3', stroke: '#d2d8e2' };
const DARK_KNOB = { fill: '#fbfcfe', fill2: '#e4e9f1', stroke: '#cfd5df' };
const ORANGE_KNOB = { fill: '#6d89f8', fill2: '#3f63e2', stroke: '#9db1ff' };
const GLASS_CARD = { fill: 'rgba(255,255,255,0.86)', fill2: 'rgba(240,243,248,0.92)', stroke: 'rgba(255,255,255,0.95)' };

const MODE_LABELS = ['顺序', '单曲', '随机'];
/* 声明式布局常量：锤子风格用更舒展的 10px 页边距与 8px 区块间距。 */
const PAGE_PAD = 10;
const HEADER_H = 32;
const PAGE_GAP = 8;
const SEARCH_BAR_H = 34;
const ROW_H = 42;
const ROW_GAP = 4;
const ROW_PITCH = ROW_H + ROW_GAP;
const FOLDER_H = 48;
const FOLDER_PITCH = FOLDER_H + ROW_GAP;
const FAV_FOOTER_H = 34;
const LOGIN_POLL_MS = 2000;
const LOGIN_TTL_SEC = 180;
const LEVEL_PATTERN = [
  [4, 9, 6], [7, 4, 10], [5, 10, 5], [9, 5, 8], [6, 8, 4], [8, 6, 9],
];
const PAL = {
  blue: {
    top: '#f8f9fb', mid: '#f1f3f7', bot: '#e7ebf1',
    glow: '#ffffff', glowA: 0.85, glowR: 0.9, gx: 0.2, gy: 0.02, vig: 0.12,
    beam: 0.34,
  },
  home: {
    top: '#f7f8fb', mid: '#eef1f6', bot: '#e3e8f0',
    glow: '#ffffff', glowA: 0.9, glowR: 0.92, gx: 0.18, gy: 0.0, vig: 0.13,
    beam: 0.4,
  },
  player: {
    top: '#fbfcfe', mid: '#f3f5f9', bot: '#e9edf3',
    glow: '#ffffff', glowA: 0.95, glowR: 0.9, gx: 0.24, gy: 0.04, vig: 0.1,
    beam: 0.36,
  },
};

export function fmtHMS(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
}

export function fmtMS(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

export function lineAt(pos, lines) {
  if (!lines || !lines.length) return 0;
  // 第一句开始之前返回 -1，避免前奏阶段把第一句当成“当前行”提前高亮。
  if (pos < lines[0].t) return -1;
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= pos) idx = i;
    else break;
  }
  return idx;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function wrapLines(str, maxChars = 12, maxLines = 3) {
  const s = String(str || '');
  const lines = [];
  for (let i = 0; i < s.length && lines.length < maxLines; i += maxChars) {
    lines.push(s.slice(i, i + maxChars));
  }
  if (s.length > maxChars * maxLines && lines.length) {
    lines[lines.length - 1] = lines[lines.length - 1].slice(0, Math.max(1, maxChars - 1)) + '…';
  }
  return lines;
}

export function createInitialState() {
  return {
    screen: 'home',
    tracks: [],
    cur: 0,
    playing: false,
    pos: 0,
    durationMs: 0,
    mode: 0,
    qualityPref: 2,
    quality: 2,
    qualityLabel: '',
    streams: [],
    autoCache: false,
    cacheLimitMb: 1024,
    cacheTotal: 0,
    cacheCount: 0,
    cacheBusy: false,
    fxEnabled: false,
    loudnessLeveling: true,
    eqPreset: 'flat',
    eqBands: flatGains(),
    boostDb: 0,
    fxOpen: false,
    liked: new Set(),
    lyricFloat: 0,
    lyrics: null,
    lyricSource: '',
    lyricReason: '',
    lyricMeta: null,
    query: '',
    searchFocused: false,
    searching: false,
    searchError: '',
    searchResults: [],
    loadingRanking: false,
    rankingError: '',
    audioStatus: 'idle', // idle | loading | ready | error
    audioError: '',
    scroll: {
      list: { offset: 0, vel: 0, dragging: false, lastT: 0 },
      search: { offset: 0, vel: 0, dragging: false, lastT: 0 },
      favFolders: { offset: 0, vel: 0, dragging: false, lastT: 0 },
      favSongs: { offset: 0, vel: 0, dragging: false, lastT: 0 },
    },
    account: {
      loaded: false, loading: false, isLogin: false, mid: 0, uname: '', face: '', faceData: '',
    },
    fav: {
      loading: false, loaded: false, error: '',
      folders: [], folder: null,
      songs: [], songsLoading: false, songsError: '',
      page: 1, hasMore: false, total: 0,
    },
    login: {
      returnTo: 'home', status: 'idle', qrUrl: '', qrKey: '', error: '', countdown: LOGIN_TTL_SEC,
    },
    settingsOpen: false,
    frameRate: 15,
    resolutionMode: 'auto',
    led: { bloom: true, glass: true, brightness: 1, ghosting: false },
  };
}

export function createMp3App({ vc, ui, audio, api = defaultApi, autoStart = true, prefs = null, onResolutionChange = null } = {}) {
  const S = createInitialState();
  const smoothMode = Boolean(vc && vc.smooth);
  const saved = normalizePrefs(prefs || loadPrefs());
  S.liked = new Set(saved.liked);
  S.mode = saved.mode;
  S.qualityPref = saved.qualityPref;
  S.autoCache = Boolean(saved.autoCache);
  S.cacheLimitMb = normalizeCacheLimitMb(saved.cacheLimitMb);
  S.fxEnabled = Boolean(saved.fxEnabled);
  S.loudnessLeveling = Boolean(saved.loudnessLeveling);
  S.eqPreset = saved.eqPreset;
  S.eqBands = presetGainList(S.eqPreset);
  S.boostDb = saved.boostDb;
  S.frameRate = saved.frameRate;
  if (smoothMode && S.frameRate < 30) S.frameRate = 30;
  S.resolutionMode = saved.resolution;
  Object.assign(S.led, saved.led);
  let pendingRestore = saved.last;
  const ownsUi = !ui;
  const pixelUi = ui || new PixelUI(vc, { fps: smoothMode ? Math.max(30, S.frameRate) : S.frameRate });
  const client = api;
  const fx = createAudioFx();

  let audioEl = audio || null;
  let audioOwned = !audio;
  if (!audioEl && typeof Audio !== 'undefined') {
    audioEl = new Audio();
    audioEl.preload = 'auto';
    audioEl.style.display = 'none';
    if (typeof document !== 'undefined' && document.body) document.body.appendChild(audioEl);
  }

  let loadToken = 0;
  let audioCandidates = [];
  let audioCandidateIdx = -1;
  let audioAttempt = 0;
  let searchTimer = 0;
  let searchToken = 0;
  let progressDragging = false;
  let destroyed = false;
  let sincePersist = 0;
  let lastMediaSec = -1;
  let fxResumeTimer = 0;

  function currentTrack() {
    return S.tracks[S.cur] || null;
  }

  function persistNow() {
    if (destroyed) return;
    savePrefs({
      liked: [...S.liked],
      mode: S.mode,
      qualityPref: S.qualityPref,
      autoCache: S.autoCache,
      cacheLimitMb: S.cacheLimitMb,
      fxEnabled: S.fxEnabled,
      loudnessLeveling: S.loudnessLeveling,
      eqPreset: S.eqPreset,
      eqBands: S.eqBands,
      boostDb: S.boostDb,
      frameRate: S.frameRate,
      resolution: S.resolutionMode,
      led: S.led,
      last: {
        bvid: currentTrack()?.bvid || '',
        posMs: Math.max(0, Math.round(S.pos || 0)),
      },
    });
  }

  /* ================= 账号 / 扫码登录 / 收藏夹 ================= */

  let loginPollTimer = 0;
  let loginCountdownTimer = 0;
  let loginFinishTimer = 0;
  let loginToken = 0;
  const avatarCache = new Map();
  let qrCache = { text: '', count: 0, rows: null };

  function ensureAvatarImage(src) {
    if (!src) return null;
    let entry = avatarCache.get(src);
    if (entry) return entry.loaded ? entry.img : null;
    entry = { img: null, loaded: false, failed: false };
    avatarCache.set(src, entry);
    if (typeof Image === 'function') {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth === 0) {
          entry.failed = true;
        } else {
          entry.img = img;
          entry.loaded = true;
        }
        pixelUi.invalidate();
      };
      img.onerror = () => {
        entry.failed = true;
        pixelUi.invalidate();
      };
      img.src = src;
      entry.img = img;
    }
    return null;
  }

  function drawAvatar(ctx, box, src) {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const r = Math.min(box.w, box.h) / 2;
    ctx.save();
    // 冷白金属细环 + 柔和投影，贴合 Smartisan 的银白质感
    ctx.save();
    ctx.shadowColor = 'rgba(34,48,74,0.22)';
    ctx.shadowBlur = Math.max(2, r * 0.16);
    ctx.shadowOffsetY = Math.max(1, r * 0.06);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    let ringGrad = null;
    try { ringGrad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r); } catch (_) { ringGrad = null; }
    if (ringGrad && typeof ringGrad.addColorStop === 'function') {
      ringGrad.addColorStop(0, '#ffffff');
      ringGrad.addColorStop(0.5, '#e6ebf2');
      ringGrad.addColorStop(1, '#bfc8d6');
      ctx.fillStyle = ringGrad;
    } else {
      ctx.fillStyle = '#e6ebf2';
    }
    ctx.fill();
    ctx.restore();

    const innerR = Math.max(1, r - 2.2);
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.clip();
    const img = ensureAvatarImage(src);
    if (img) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, cx - innerR, cy - innerR, innerR * 2, innerR * 2);
    } else {
      const bg = ctx.createLinearGradient(cx, cy - innerR, cx, cy + innerR);
      bg.addColorStop(0, '#f7f9fd');
      bg.addColorStop(1, '#d7e0ef');
      ctx.fillStyle = bg;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      drawSmartIcon(ctx, 'user', cx, cy + innerR * 0.08, innerR * 1.36, '#5a6f92', { shadow: false });
    }
    ctx.restore();
  }

  function avatarNode(size, src) {
    return Custom({
      w: size, h: size,
      draw: (ctx, ui, box) => drawAvatar(ctx, box, src),
    });
  }

  function qrMatrixFor(text) {
    if (!text) return null;
    if (qrCache.text === text) return qrCache;
    try {
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      const count = qr.getModuleCount();
      const rows = [];
      for (let y = 0; y < count; y++) {
        let row = '';
        for (let x = 0; x < count; x++) row += qr.isDark(y, x) ? '1' : '0';
        rows.push(row);
      }
      qrCache = { text, count, rows };
      return qrCache;
    } catch (_) {
      return null;
    }
  }

  function drawQrCode(ctx, box, matrix) {
    if (!matrix || !matrix.count) return;
    const quiet = 2;
    const total = matrix.count + quiet * 2;
    const cell = Math.max(1, Math.floor(Math.min(box.w, box.h) / total));
    const size = cell * total;
    const ox = Math.round(box.x + (box.w - size) / 2);
    const oy = Math.round(box.y + (box.h - size) / 2);
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(ox, oy, size, size);
    ctx.fillStyle = '#20242b';
    for (let y = 0; y < matrix.count; y++) {
      const row = matrix.rows[y];
      for (let x = 0; x < matrix.count; x++) {
        if (row.charCodeAt(x) === 49) {
          ctx.fillRect(ox + (x + quiet) * cell, oy + (y + quiet) * cell, cell, cell);
        }
      }
    }
    // 冷灰蓝四角，像一张极简二维码卡片
    ctx.strokeStyle = 'rgba(63,99,234,0.45)';
    ctx.lineWidth = 1;
    const c = 8;
    const x0 = ox + 2, y0 = oy + 2, x1 = ox + size - 2, y1 = oy + size - 2;
    ctx.beginPath();
    ctx.moveTo(x0, y0 + c); ctx.lineTo(x0, y0); ctx.lineTo(x0 + c, y0);
    ctx.moveTo(x1 - c, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + c);
    ctx.moveTo(x0, y1 - c); ctx.lineTo(x0, y1); ctx.lineTo(x0 + c, y1);
    ctx.moveTo(x1 - c, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - c);
    ctx.stroke();
    ctx.restore();
  }

  /** 首页/播放器使用的 Smartisan 风格黑胶唱片（银白标签 + 细腻纹路）。 */
  function vinylNode(size, withShadow = true, pos = {}) {
    return Custom({
      w: size, h: size, ...pos,
      draw: (ctx, _ui, box) => {
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        const R = Math.min(box.w, box.h) / 2 - (withShadow ? 1.5 : 0);
        ctx.save();
        if (withShadow) {
          ctx.shadowColor = 'rgba(28,40,64,0.28)';
          ctx.shadowBlur = Math.max(3, size * 0.12);
          ctx.shadowOffsetY = Math.max(1.2, size * 0.06);
        }
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        let discGrad = null;
        try { discGrad = ctx.createRadialGradient(cx - R * 0.32, cy - R * 0.36, R * 0.08, cx, cy, R); } catch (_) { discGrad = null; }
        if (discGrad && typeof discGrad.addColorStop === 'function') {
          discGrad.addColorStop(0, '#33373d');
          discGrad.addColorStop(0.45, '#1d2024');
          discGrad.addColorStop(1, '#0e1013');
          ctx.fillStyle = discGrad;
        } else {
          ctx.fillStyle = '#1c1f23';
        }
        ctx.fill();
        ctx.restore();

        ctx.save();
        // 细密唱片纹路
        for (let i = 0; i < 7; i++) {
          const k = 0.9 - i * 0.08;
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(255,255,255,0.075)' : 'rgba(0,0,0,0.34)';
          ctx.lineWidth = i === 0 ? 0.7 : 0.5;
          ctx.beginPath();
          ctx.arc(cx, cy, R * k, 0, Math.PI * 2);
          ctx.stroke();
        }
        // 冷白反光弧
        ctx.strokeStyle = 'rgba(235,243,255,0.36)';
        ctx.lineWidth = Math.max(1, R * 0.075);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx, cy, R * 0.73, -2.28, -1.72);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(180,205,255,0.22)';
        ctx.lineWidth = Math.max(0.8, R * 0.045);
        ctx.beginPath();
        ctx.arc(cx, cy, R * 0.76, 0.72, 1.05);
        ctx.stroke();
        ctx.lineCap = 'butt';

        // 中心银白标签
        const lr = R * 0.39;
        ctx.beginPath();
        ctx.arc(cx, cy, lr, 0, Math.PI * 2);
        let labelGrad = null;
        try { labelGrad = ctx.createLinearGradient(cx, cy - lr, cx, cy + lr); } catch (_) { labelGrad = null; }
        if (labelGrad && typeof labelGrad.addColorStop === 'function') {
          labelGrad.addColorStop(0, '#ffffff');
          labelGrad.addColorStop(0.55, '#eef2f8');
          labelGrad.addColorStop(1, '#d5ddeb');
          ctx.fillStyle = labelGrad;
        } else {
          ctx.fillStyle = '#f2f5fa';
        }
        ctx.fill();
        ctx.strokeStyle = 'rgba(63,99,234,0.42)';
        ctx.lineWidth = Math.max(0.7, R * 0.025);
        ctx.stroke();

        // 内圈细蓝环
        ctx.strokeStyle = 'rgba(63,99,234,0.16)';
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.arc(cx, cy, lr * 0.78, 0, Math.PI * 2);
        ctx.stroke();

        drawSmartIcon(ctx, 'note', cx, cy - lr * 0.04, lr * 0.9, '#3f63ea', { shadow: false });

        ctx.fillStyle = '#252b35';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.2, R * 0.075), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0.6, R * 0.032), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      },
    });
  }

  function accountErrorText(err, fallback = '操作失败，请检查网络后重试') {
    const code = Number(err?.code);
    const msg = String(err?.message || '');
    if (code === -101 || msg.includes('-101') || msg.includes('账号未登录')) return '需要登录 B站账号';
    if (code === -403 || msg.includes('-403')) return '这个收藏夹是私密的，当前账号没有权限';
    if (code === -412 || msg.includes('412') || msg.includes('限流')) return '请求被 B站限流了，稍后重试';
    if (code === -352) return 'B站暂时拒绝了请求，稍后重试';
    return msg && !/^HTTP\s+\d+/.test(msg) ? msg : fallback;
  }

  function resetFavState() {
    S.fav = {
      loading: false, loaded: false, error: '',
      folders: [], folder: null,
      songs: [], songsLoading: false, songsError: '',
      page: 1, hasMore: false, total: 0,
    };
  }

  async function refreshAccount() {
    if (S.account.loading) return S.account;
    S.account.loading = true;
    try {
      const info = await client.getNavInfo();
      if (destroyed) return S.account;
      if (info && info.isLogin) {
        const face = info.face || '';
        const keepFace = S.account.face === face ? S.account.faceData : '';
        S.account = {
          loaded: true, loading: false, isLogin: true,
          mid: Number(info.mid) || 0,
          uname: info.uname || 'B站用户',
          face, faceData: keepFace,
        };
        if (face && !keepFace) {
          client.loadAvatarDataUrl(face).then((data) => {
            if (destroyed || !data || S.account.face !== face) return;
            S.account.faceData = data;
            pixelUi.invalidate();
          }).catch(() => {});
        }
      } else {
        S.account = { loaded: true, loading: false, isLogin: false, mid: 0, uname: '', face: '', faceData: '' };
        resetFavState();
      }
    } catch (_) {
      if (destroyed) return S.account;
      S.account.loading = false;
      S.account.loaded = true;
      if (!S.account.isLogin) {
        S.account = { loaded: true, loading: false, isLogin: false, mid: 0, uname: '', face: '', faceData: '' };
      }
    }
    pixelUi.invalidate();
    return S.account;
  }

  function clearLoginWatch() {
    if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = 0; }
    if (loginCountdownTimer) { clearInterval(loginCountdownTimer); loginCountdownTimer = 0; }
  }

  function stopLoginTimers() {
    clearLoginWatch();
    if (loginFinishTimer) { clearTimeout(loginFinishTimer); loginFinishTimer = 0; }
  }

  function cancelLogin() {
    loginToken++;
    stopLoginTimers();
  }

  async function onLoginSuccess(token) {
    if (destroyed || token !== loginToken) return;
    await refreshAccount();
    if (destroyed || token !== loginToken) return;
    const to = S.login.returnTo || 'home';
    if (to === 'favorites') {
      setScreen('favorites');
      loadFavoriteFolders();
    } else if (to === 'account') {
      setScreen('account');
    } else {
      setScreen('home');
    }
  }

  function startLoginPolling(token) {
    clearLoginWatch();
    loginCountdownTimer = setInterval(() => {
      if (destroyed || token !== loginToken) { clearLoginWatch(); return; }
      if (S.login.status !== 'waiting' && S.login.status !== 'scanned') return;
      S.login.countdown = Math.max(0, S.login.countdown - 1);
      if (S.login.countdown <= 0) {
        S.login.status = 'expired';
        clearLoginWatch();
      }
      pixelUi.invalidate();
    }, 1000);

    const poll = async () => {
      if (destroyed || token !== loginToken) return;
      if (S.login.status !== 'waiting' && S.login.status !== 'scanned') return;
      const key = S.login.qrKey;
      if (!key) return;
      try {
        const res = await client.pollQrCode(key);
        if (destroyed || token !== loginToken) return;
        const status = Number(res?.status ?? res?.code ?? 0);
        if (status === 0) {
          S.login.status = 'success';
          clearLoginWatch();
          pixelUi.invalidate();
          loginFinishTimer = setTimeout(() => {
            loginFinishTimer = 0;
            onLoginSuccess(token);
          }, 650);
        } else if (status === 86090) {
          if (S.login.status !== 'scanned') {
            S.login.status = 'scanned';
            pixelUi.invalidate();
          }
        } else if (status === 86038) {
          S.login.status = 'expired';
          clearLoginWatch();
          pixelUi.invalidate();
        }
      } catch (_) { /* 网络抖动继续轮询 */ }
    };
    loginPollTimer = setInterval(poll, LOGIN_POLL_MS);
  }

  async function startLogin() {
    cancelLogin();
    const token = loginToken;
    S.login = {
      ...S.login,
      status: 'loading', qrUrl: '', qrKey: '', error: '', countdown: LOGIN_TTL_SEC,
    };
    pixelUi.invalidate();
    try {
      const data = await client.generateQrCode();
      if (destroyed || token !== loginToken || S.screen !== 'login') return;
      const qrUrl = String(data?.url || '');
      const qrKey = String(data?.qrcodeKey || '');
      if (!qrUrl || !qrKey) throw new Error('登录二维码为空');
      S.login.qrUrl = qrUrl;
      S.login.qrKey = qrKey;
      S.login.status = 'waiting';
      S.login.countdown = LOGIN_TTL_SEC;
      pixelUi.invalidate();
      startLoginPolling(token);
    } catch (err) {
      if (destroyed || token !== loginToken || S.screen !== 'login') return;
      S.login.status = 'error';
      const rawMsg = String(err?.message || '');
      S.login.error = /fetch|network|failed to fetch/i.test(rawMsg)
        ? '网络连接失败，请检查网络后重试'
        : (rawMsg || '生成二维码失败，请检查网络后重试');
      pixelUi.invalidate();
    }
  }

  function goLogin(returnTo = 'home') {
    S.login.returnTo = returnTo;
    setScreen('login');
    startLogin();
  }

  async function loadFavoriteFolders() {
    if (S.fav.loading) return;
    if (!S.account.isLogin) await refreshAccount();
    if (destroyed) return;
    if (!S.account.isLogin) {
      S.fav.loading = false;
      S.fav.loaded = true;
      S.fav.error = '需要登录 B站账号才能查看收藏夹';
      pixelUi.invalidate();
      return;
    }
    S.fav.loading = true;
    S.fav.loaded = false;
    S.fav.error = '';
    S.fav.folders = [];
    S.fav.folder = null;
    S.scroll.favFolders.offset = 0;
    S.scroll.favFolders.vel = 0;
    pixelUi.invalidate();
    try {
      const res = await client.getFavoriteFolders(S.account.mid);
      if (destroyed) return;
      S.fav.folders = Array.isArray(res?.list) ? res.list : [];
      S.fav.loaded = true;
    } catch (err) {
      if (destroyed) return;
      S.fav.error = accountErrorText(err, '收藏夹加载失败，检查网络后重试');
    } finally {
      if (!destroyed) {
        S.fav.loading = false;
        pixelUi.invalidate();
      }
    }
  }

  function openFavorites() {
    if (!S.account.isLogin) {
      goLogin('favorites');
      return;
    }
    setScreen('favorites');
    loadFavoriteFolders();
  }

  function openFavFolder(folder) {
    if (!folder || !folder.id) return;
    S.fav.folder = folder;
    S.fav.songs = [];
    S.fav.songsError = '';
    S.fav.page = 1;
    S.fav.hasMore = false;
    S.fav.total = 0;
    S.scroll.favSongs.offset = 0;
    S.scroll.favSongs.vel = 0;
    setScreen('favSongs');
    loadFavSongs(1, false);
  }

  async function loadFavSongs(page = 1, append = false) {
    const folder = S.fav.folder;
    if (!folder || S.fav.songsLoading) return;
    S.fav.songsLoading = true;
    S.fav.songsError = '';
    pixelUi.invalidate();
    try {
      const res = await client.getFavVideos(folder.id, page, 20);
      if (destroyed || S.fav.folder?.id !== folder.id) return;
      const items = Array.isArray(res?.items) ? res.items : [];
      S.fav.songs = append ? S.fav.songs.concat(items) : items;
      S.fav.page = page;
      S.fav.hasMore = Boolean(res?.hasMore);
      S.fav.total = Number(res?.total) || S.fav.songs.length;
      if (!append) {
        S.scroll.favSongs.offset = 0;
        S.scroll.favSongs.vel = 0;
      }
    } catch (err) {
      if (destroyed) return;
      S.fav.songsError = accountErrorText(err, '收藏夹加载失败，检查网络后重试');
    } finally {
      if (!destroyed) {
        S.fav.songsLoading = false;
        pixelUi.invalidate();
      }
    }
  }

  async function doLogout() {
    try { await client.logout(); } catch (_) { /* ignore */ }
    if (destroyed) return;
    S.account = { loaded: true, loading: false, isLogin: false, mid: 0, uname: '', face: '', faceData: '' };
    resetFavState();
    if (S.screen !== 'home') setScreen('home');
    else pixelUi.invalidate();
  }

  /* ================= 系统媒体控制（Media Session） ================= */

  function hasMediaSession() {
    return typeof navigator !== 'undefined' && navigator && 'mediaSession' in navigator;
  }

  function syncNativeMediaState() {
    const track = currentTrack();
    syncNativeMedia({
      title: track?.title || 'BiliMusic',
      artist: track?.artist || '哔哩哔哩音乐源',
      coverUrl: '',
      playing: !!S.playing,
      position: Math.max(0, (S.pos || 0) / 1000),
      duration: Math.max(0, (S.durationMs || 0) / 1000),
    });
  }

  function updateMediaMetadata(track) {
    syncNativeMediaState();
    if (!hasMediaSession() || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track?.title || 'BiliMusic',
        artist: track?.artist || '哔哩哔哩音乐源',
        album: 'BiliMusic',
        // 封面域名有防盗链，直接交给浏览器会触发 403；界面本身也不展示封面，故不设置 artwork。
        artwork: [],
      });
    } catch (_) { /* ignore */ }
  }

  function updateMediaPlaybackState() {
    syncNativeMediaState();
    if (!hasMediaSession()) return;
    try { navigator.mediaSession.playbackState = S.playing ? 'playing' : 'paused'; } catch (_) { /* ignore */ }
  }

  function updateMediaPosition() {
    syncNativeMediaState();
    if (!hasMediaSession() || typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!(S.durationMs > 0)) return;
    try {
      const dur = S.durationMs / 1000;
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: 1,
        position: Math.min(Math.max(0, (S.pos || 0) / 1000), dur),
      });
    } catch (_) { /* ignore */ }
  }

  let offNativeMedia = null;

  function setupMediaSession() {
    const offCmd = onNativeMediaCommand((cmd) => {
      if (cmd === 'play') { if (!S.playing) togglePlay(); }
      else if (cmd === 'pause') { if (S.playing) togglePlay(); }
      else if (cmd === 'next') nextTrack(false);
      else if (cmd === 'prev') prevTrack();
    });
    const offSeek = onNativeMediaSeek((seconds) => {
      S.pos = Math.max(0, Math.round(seconds * 1000));
      commitSeek();
    });
    offNativeMedia = () => { offCmd(); offSeek(); };
    if (!hasMediaSession()) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => { if (!S.playing) togglePlay(); });
      navigator.mediaSession.setActionHandler('pause', () => { if (S.playing) togglePlay(); });
      navigator.mediaSession.setActionHandler('previoustrack', () => prevTrack());
      navigator.mediaSession.setActionHandler('nexttrack', () => nextTrack(false));
      navigator.mediaSession.setActionHandler('seekto', (d) => {
        if (!d || !Number.isFinite(d.seekTime)) return;
        S.pos = Math.round(d.seekTime * 1000);
        commitSeek();
      });
      navigator.mediaSession.setActionHandler('seekbackward', (d) => {
        S.pos = Math.max(0, (S.pos || 0) - (d?.seekOffset ? d.seekOffset * 1000 : 10000));
        commitSeek();
      });
      navigator.mediaSession.setActionHandler('seekforward', (d) => {
        S.pos = Math.min(S.durationMs || S.pos || 0, (S.pos || 0) + (d?.seekOffset ? d.seekOffset * 1000 : 10000));
        commitSeek();
      });
    } catch (_) { /* ignore */ }
  }

  /** 列表 / 搜索滚动视口高度由根画布高度和页面固定区块推导，不随分辨率硬编码。 */
  function listViewportH() {
    const h = (pixelUi && pixelUi.height) || vc.height;
    return Math.max(0, h - PAGE_PAD * 2 - HEADER_H - PAGE_GAP);
  }

  function searchViewportH() {
    const h = (pixelUi && pixelUi.height) || vc.height;
    return Math.max(0, h - PAGE_PAD * 2 - HEADER_H - SEARCH_BAR_H - PAGE_GAP * 2);
  }

  function listContentH() {
    const n = S.tracks.length;
    return n > 0 ? n * ROW_H + (n - 1) * ROW_GAP : 0;
  }

  function searchContentH() {
    const n = S.searchResults.length;
    return n > 0 ? n * ROW_H + (n - 1) * ROW_GAP : 0;
  }

  function favFoldersContentH() {
    const n = S.fav.folders.length;
    return n > 0 ? n * FOLDER_H + (n - 1) * ROW_GAP : 0;
  }

  function favSongsContentH() {
    const n = S.fav.songs.length;
    let h = n > 0 ? n * ROW_H + (n - 1) * ROW_GAP : 0;
    if (S.fav.hasMore || S.fav.songsError || (S.fav.songsLoading && n > 0)) {
      h += (n ? ROW_GAP : 0) + FAV_FOOTER_H;
    }
    return h;
  }

  function scrollMax(key) {
    if (key === 'list') return Math.max(0, listContentH() - listViewportH());
    if (key === 'favFolders') return Math.max(0, favFoldersContentH() - listViewportH());
    if (key === 'favSongs') return Math.max(0, favSongsContentH() - listViewportH());
    return Math.max(0, searchContentH() - searchViewportH());
  }

  function clampScroll(key) {
    const sc = S.scroll[key];
    const max = scrollMax(key);
    if (sc.offset < 0) sc.offset = 0;
    if (sc.offset > max) sc.offset = max;
    return sc;
  }

  /* ================= 自动缓存（原系统 AutoCache） ================= */

  let cacheStatsToken = 0;

  function cacheSupported() {
    try {
      return typeof client.audioCacheAvailable === 'function' && Boolean(client.audioCacheAvailable());
    } catch (_) {
      return false;
    }
  }

  async function refreshCacheStats() {
    if (!cacheSupported() || typeof client.audioCacheStats !== 'function') {
      S.cacheTotal = 0;
      S.cacheCount = 0;
      return;
    }
    const token = ++cacheStatsToken;
    try {
      const stat = await client.audioCacheStats();
      if (destroyed || token !== cacheStatsToken) return;
      S.cacheTotal = Math.max(0, Number(stat?.total) || 0);
      S.cacheCount = Math.max(0, Number(stat?.count) || 0);
      pixelUi.invalidate();
    } catch (_) { /* 统计失败不影响播放 */ }
  }

  /** 启动时按当前上限裁剪一次，避免上次退出前缓存已超出后来调小的容量。 */
  async function initAutoCache() {
    if (!cacheSupported()) return;
    try {
      if (typeof client.trimAudioCache === 'function') await client.trimAudioCache(S.cacheLimitMb);
    } catch (_) { /* ignore */ }
    if (!destroyed) refreshCacheStats();
  }

  function toggleAutoCache() {
    if (!cacheSupported()) return;
    S.autoCache = !S.autoCache;
    persistNow();
    if (S.autoCache) refreshCacheStats();
    pixelUi.invalidate();
  }

  async function cycleCacheLimit() {
    const idx = CACHE_LIMIT_OPTIONS_MB.indexOf(S.cacheLimitMb);
    S.cacheLimitMb = CACHE_LIMIT_OPTIONS_MB[(idx + 1) % CACHE_LIMIT_OPTIONS_MB.length];
    persistNow();
    pixelUi.invalidate();
    try {
      if (typeof client.trimAudioCache === 'function') await client.trimAudioCache(S.cacheLimitMb);
    } catch (_) { /* ignore */ }
    await refreshCacheStats();
  }

  async function clearAudioCacheAction() {
    if (!cacheSupported() || S.cacheBusy) return;
    S.cacheBusy = true;
    pixelUi.invalidate();
    try {
      if (typeof client.clearAudioCache === 'function') await client.clearAudioCache();
    } catch (_) { /* ignore */ }
    S.cacheBusy = false;
    await refreshCacheStats();
    pixelUi.invalidate();
  }

  /* ================= 音效与均衡器（重写版） ================= */

  function fxSupported() {
    try {
      return typeof fx.supported === 'function' && fx.supported();
    } catch (_) {
      return false;
    }
  }

  function fxAttached() {
    try {
      return fxSupported() && typeof fx.isAttached === 'function' && fx.isAttached();
    } catch (_) {
      return false;
    }
  }

  /** Web 预览时远端音频与页面不同源；接上 Web Audio 后必须带 CORS，否则输出静音。 */
  function needsAudioCors(url) {
    if (!url || !/^https?:/i.test(String(url))) return false;
    try {
      const loc = globalThis.location;
      if (!loc || !loc.origin) return false;
      return new URL(String(url), loc.href).origin !== loc.origin;
    } catch (_) {
      return false;
    }
  }

  function stopFxResumeTimer() {
    if (!fxResumeTimer) return;
    try { clearInterval(fxResumeTimer); } catch (_) { /* ignore */ }
    fxResumeTimer = 0;
  }

  function ensureFxResumeTimer() {
    if (fxResumeTimer || typeof setInterval !== 'function') return;
    fxResumeTimer = setInterval(() => {
      // 一旦接入过 Web Audio，即使后来关掉音效直通，也仍经过 AudioContext；
      // 后台 WebView 把它挂起时同样需要唤回，否则会出现进度在走但没声。
      if (!destroyed && S.playing && fxAttached()) fx.resume();
    }, 1800);
    if (fxResumeTimer && typeof fxResumeTimer.unref === 'function') fxResumeTimer.unref();
  }

  /** 把当前状态同步给音效链路；开启时必须确保当前 audioEl 已接入。 */
  function applyFxSettings() {
    if (!fxSupported()) return false;
    if (S.fxEnabled) {
      if (!audioEl || !fx.attach(audioEl)) return false;
    }
    fx.setPreset(S.eqPreset);
    fx.setLoudnessLeveling(S.loudnessLeveling);
    fx.setBoost(S.boostDb);
    fx.setEnabled(S.fxEnabled);
    if (S.fxEnabled) {
      fx.resume();
      ensureFxResumeTimer();
    }
    return true;
  }

  function toggleFxEnabled() {
    if (!fxSupported()) return;
    if (S.fxEnabled) {
      S.fxEnabled = false;
      fx.setEnabled(false);
      persistNow();
      pixelUi.invalidate();
      return;
    }
    if (!audioEl || !fx.attach(audioEl)) return;
    const currentUrl = audioEl.currentSrc || audioEl.src || '';
    const reloadForCors = needsAudioCors(currentUrl) && audioEl.crossOrigin !== 'anonymous';
    S.fxEnabled = true;
    fx.resetTrack();
    applyFxSettings();
    if (reloadForCors) {
      // 已经用非 CORS 方式加载过的远端音源只能重新载入一次，否则 Web Audio 拿到的是静音。
      try { audioEl.crossOrigin = 'anonymous'; } catch (_) { /* ignore */ }
      S._pendingSeekMs = Math.max(0, Math.round((audioEl.currentTime || S.pos / 1000 || 0) * 1000));
      attachAudioCandidate(loadToken, Boolean(S._wantPlay)).catch(() => {});
    }
    persistNow();
    pixelUi.invalidate();
  }

  function toggleLoudnessLeveling() {
    S.loudnessLeveling = !S.loudnessLeveling;
    applyFxSettings();
    persistNow();
    pixelUi.invalidate();
  }

  function cycleEqPreset() {
    S.eqPreset = nextPresetKey(S.eqPreset);
    S.eqBands = presetGainList(S.eqPreset);
    applyFxSettings();
    persistNow();
    pixelUi.invalidate();
  }

  function cycleFxBoost() {
    S.boostDb = nextBoostDb(S.boostDb);
    applyFxSettings();
    persistNow();
    pixelUi.invalidate();
  }

  function resetFx() {
    S.eqPreset = 'flat';
    S.eqBands = presetGainList('flat');
    S.boostDb = 0;
    S.loudnessLeveling = true;
    applyFxSettings();
    if (fxSupported() && fx.isAttached()) fx.resetTrack();
    persistNow();
    pixelUi.invalidate();
  }

  /* ================= 音频播放 ================= */

  function updateDurationFromAudio() {
    if (!audioEl) return;
    if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      S.durationMs = Math.round(audioEl.duration * 1000);
    }
  }

  function failCurrentAudio(token, attempt, message) {
    if (destroyed || token !== loadToken || attempt !== audioAttempt) return false;
    // 缓存文件损坏/被清理时移除坏条目，随后按候选列表回退到在线音源
    const failedCandidate = audioCandidates[audioCandidateIdx];
    if (failedCandidate?.cached && failedCandidate.cacheId && typeof client.removeAudioCache === 'function') {
      Promise.resolve(client.removeAudioCache(failedCandidate.cacheId)).catch(() => {});
    }
    // 优先切换同一首歌的备用 CDN 地址，再降级到相邻音质；全部失败才展示错误
    if (audioCandidateIdx + 1 < audioCandidates.length) {
      audioCandidateIdx += 1;
      const shouldPlay = Boolean(S._wantPlay);
      attachAudioCandidate(token, shouldPlay).catch(() => {});
      return true;
    }
    S.audioStatus = 'error';
    S.audioError = '音频播放失败：' + (message || '音源不可用');
    S.playing = false;
    S._wantPlay = false;
    updateMediaPlaybackState();
    pixelUi.invalidate();
    return false;
  }

  async function attachAudioCandidate(token, autoplay) {
    if (destroyed || token !== loadToken || !audioEl) return false;
    const candidate = audioCandidates[audioCandidateIdx];
    if (!candidate) {
      S.audioStatus = 'error';
      S.audioError = '音频播放失败：没有可用音源';
      S.playing = false;
      S._wantPlay = false;
      pixelUi.invalidate();
      return false;
    }
    const attempt = ++audioAttempt;
    const stream = S.streams[candidate.streamIndex];
    if (stream) {
      S.quality = candidate.streamIndex;
      S.qualityLabel = client.qualityLabel(stream);
    }
    if (S._pendingSeekMs != null) audioEl.dataset.pendingSeek = String(S._pendingSeekMs);
    else delete audioEl.dataset.pendingSeek;
    audioEl.dataset.candidate = String(audioCandidateIdx);
    try {
      if ((S.fxEnabled || fxAttached()) && needsAudioCors(candidate.url)) audioEl.crossOrigin = 'anonymous';
      else if (audioEl.crossOrigin) audioEl.crossOrigin = null;
    } catch (_) { /* ignore */ }
    audioEl.src = candidate.url;
    try { audioEl.load(); } catch (_) { /* ignore */ }
    if (autoplay) return playAudioNow(attempt, token);
    S.audioStatus = 'loading';
    pixelUi.invalidate();
    return true;
  }

  function playAudioNow(attempt = audioAttempt, token = loadToken) {
    if (!audioEl) return Promise.resolve(false);
    S._wantPlay = true;
    S.playing = true;
    pixelUi.invalidate();
    if (fxAttached()) fx.resume();
    let p;
    try {
      p = audioEl.play();
    } catch (err) {
      p = Promise.reject(err);
    }
    if (!p || typeof p.then !== 'function') return Promise.resolve(true);
    return p.then(() => true).catch((err) => {
      if (destroyed || token !== loadToken || attempt !== audioAttempt) return false;
      if (err && err.name === 'NotAllowedError') {
        S._wantPlay = false;
        S.playing = false;
        S.audioStatus = 'ready';
      } else if (err && err.name === 'AbortError') {
        // 被新的加载/暂停打断，不当作错误
      } else {
        const msg = err?.name === 'NotSupportedError' ? '音源不可用（格式不支持或加载失败）' : (err?.message || '未知错误');
        failCurrentAudio(token, attempt, msg);
      }
      pixelUi.invalidate();
      return false;
    });
  }

  async function loadLyrics(bvid, cid, token, track = null) {
    if (bvid == null || cid == null) return;
    try {
      const res = await client.getLyrics(bvid, cid, track ? {
        title: track.title || '',
        artist: track.artist || '',
        duration: Number(track.duration) || 0,
      } : null);
      if (token !== loadToken || destroyed) return;
      const lines = Array.isArray(res?.lines) ? res.lines : null;
      S.lyrics = lines;
      S.lyricSource = res?.source || (lines ? '' : 'none');
      S.lyricReason = res?.reason || '';
      S.lyricMeta = res?.meta || null;
      S.lyricFloat = lineAt(S.pos, lines);
      pixelUi.invalidate();
    } catch (_) {
      if (token !== loadToken || destroyed) return;
      S.lyrics = null;
      S.lyricSource = '';
      S.lyricReason = '';
      S.lyricMeta = null;
      S.lyricFloat = 0;
      pixelUi.invalidate();
    }
  }

  async function playTrack(index, { autoplay = true, keepPosMs = 0, forceResolve = false } = {}) {
    if (!S.tracks.length) return;
    const idx = ((Number(index) || 0) % S.tracks.length + S.tracks.length) % S.tracks.length;
    const track = S.tracks[idx];
    const token = ++loadToken;
    S.cur = idx;
    S.pos = Math.max(0, Number(keepPosMs) || 0);
    S.lyricFloat = 0;
    S.lyrics = null;
    S.lyricSource = '';
    S.lyricReason = '';
    S.lyricMeta = null;
    S.streams = [];
    S.qualityLabel = '';
    S.audioError = '';
    S.rankingError = '';
    S.audioStatus = 'loading';
    S._wantPlay = autoplay;
    S.playing = autoplay;
    S._pendingSeekMs = keepPosMs > 0 ? keepPosMs : null;
    S.durationMs = Math.max(0, Number(track.duration || 0) * 1000);
    updateMediaMetadata(track);
    updateMediaPlaybackState();

    if (fxAttached()) {
      fx.resume();
      fx.resetTrack();
    } else if (S.fxEnabled && fxSupported() && audioEl && fx.attach(audioEl)) {
      fx.resume();
      fx.resetTrack();
    }
    if (audioEl) {
      try { audioEl.pause(); } catch (_) { /* ignore */ }
    }
    pixelUi.invalidate();

    try {
      let resolved = forceResolve ? null : track.__resolved;
      if (!resolved) {
        resolved = await client.resolveTrack(track.bvid);
        track.__resolved = resolved;
      }
      if (token !== loadToken || destroyed) return;
      if (resolved.duration) track.duration = resolved.duration;
      track.cid = resolved.cid;
      S.streams = resolved.streams || [];
      if (!S.streams.length) throw new Error('该视频没有可用的音频流');
      if (resolved.duration) S.durationMs = resolved.duration * 1000;
      const streamIndex = Math.min(S.qualityPref, S.streams.length - 1);
      const stream = S.streams[streamIndex];
      S.quality = streamIndex;
      S.qualityLabel = client.qualityLabel(stream);
      const cacheId = String(resolved.cid);
      let cacheHit = false;
      if (cacheSupported() && typeof client.cachedAudioIds === 'function') {
        try {
          const ids = await client.cachedAudioIds();
          if (token !== loadToken || destroyed) return;
          if (ids && typeof ids.has === 'function' && ids.has(cacheId)) {
            cacheHit = true;
            if (typeof client.touchAudioCache === 'function') {
              Promise.resolve(client.touchAudioCache(cacheId)).catch(() => {});
            }
          }
        } catch (_) { /* 缓存查询失败按未缓存继续 */ }
      }
      let onlineCandidates = typeof client.buildAudioCandidates === 'function'
        ? client.buildAudioCandidates(track.bvid, resolved.cid, streamIndex, S.streams)
        : [{ url: client.buildAudioUrl(track.bvid, resolved.cid, streamIndex, stream), streamIndex, urlIndex: 0 }];
      onlineCandidates = (onlineCandidates || []).filter((c) => c && c.url);
      if (!onlineCandidates.length) throw new Error('该视频没有可用的音频流');
      audioCandidates = cacheHit && typeof client.audioCacheUrl === 'function'
        ? [{ url: client.audioCacheUrl(cacheId), streamIndex, urlIndex: 0, cached: true, cacheId }, ...onlineCandidates]
        : onlineCandidates;
      audioCandidateIdx = 0;
      if (audioEl) {
        await attachAudioCandidate(token, autoplay);
        if (token !== loadToken || destroyed) return;
      }
      // 边听边存：只缓存远端原始音轨，已命中缓存时不重复入队
      const rawAudioUrl = stream?.urls?.[0] || '';
      if (S.autoCache && !cacheHit && rawAudioUrl && typeof client.enqueueAudioCache === 'function') {
        Promise.resolve(client.enqueueAudioCache(
          cacheId, rawAudioUrl, stream?.mimeType || 'audio/mp4', S.cacheLimitMb,
        )).then((ok) => {
          if (ok && !destroyed) refreshCacheStats();
        }).catch(() => {});
      }
      persistNow();
      loadLyrics(track.bvid, resolved.cid, token, track);
    } catch (err) {
      if (token !== loadToken || destroyed) return;
      delete track.__resolved;
      S.audioStatus = 'error';
      S.audioError = err?.message || '音频解析失败';
      S.playing = false;
      S._wantPlay = false;
      updateMediaPlaybackState();
      pixelUi.invalidate();
    }
  }

  function togglePlay() {
    if (!S.tracks.length) return;
    if (S.playing) {
      S._wantPlay = false;
      S.playing = false;
      if (audioEl) { try { audioEl.pause(); } catch (_) { /* ignore */ } }
      updateMediaPlaybackState();
      persistNow();
      pixelUi.invalidate();
      return;
    }
    const track = currentTrack();
    if (!audioEl || !track?.__resolved || S.audioStatus === 'error' || !audioEl.src) {
      playTrack(S.cur, { autoplay: true, keepPosMs: S.pos, forceResolve: S.audioStatus === 'error' });
      return;
    }
    S.audioError = '';
    playAudioNow();
  }

  function nextTrack(auto = false) {
    if (!S.tracks.length) return;
    if (auto && S.mode === 1) {
      playTrack(S.cur, { autoplay: true });
      return;
    }
    let target;
    if (S.mode === 2 && S.tracks.length > 1) {
      target = S.cur;
      while (target === S.cur) target = Math.floor(Math.random() * S.tracks.length);
    } else {
      target = (S.cur + 1) % S.tracks.length;
    }
    playTrack(target, { autoplay: true });
  }

  function prevTrack() {
    if (!S.tracks.length) return;
    playTrack((S.cur - 1 + S.tracks.length) % S.tracks.length, { autoplay: true });
  }

  function commitSeek() {
    const dur = S.durationMs || 0;
    const ms = clamp(S.pos, 0, dur || S.pos);
    S.pos = ms;
    if (S.lyrics) S.lyricFloat = lineAt(ms, S.lyrics);
    if (audioEl && audioEl.src) {
      if (audioEl.readyState >= 1) {
        try { audioEl.currentTime = ms / 1000; } catch (_) { /* ignore */ }
      } else {
        audioEl.dataset.pendingSeek = String(ms);
      }
    }
    updateMediaPosition();
    persistNow();
    pixelUi.invalidate();
  }

  function setProgressFraction(frac) {
    const dur = S.durationMs || 0;
    S.pos = Math.round(clamp(frac, 0, 1) * dur);
    if (S.lyrics) S.lyricFloat = lineAt(S.pos, S.lyrics);
    pixelUi.invalidate();
  }

  /** 兼容旧接口：按旧 240×480 设计稿的进度条 x 区间换算。 */
  function setProgressFromX(x) {
    setProgressFraction((x - 66) / (182 - 66));
  }

  function seekFromLocal(x, width) {
    if (width > 0) setProgressFraction(x / width);
  }

  function cycleQuality() {
    S.qualityPref = (S.qualityPref + 1) % 3;
    persistNow();
    const track = currentTrack();
    if (track?.__resolved && audioEl && audioEl.src) {
      const wantPlay = S.playing;
      const pos = S.pos;
      playTrack(S.cur, { autoplay: wantPlay, keepPosMs: pos });
    } else {
      pixelUi.invalidate();
    }
  }

  function cycleMode() {
    S.mode = (S.mode + 1) % MODE_LABELS.length;
    persistNow();
    pixelUi.invalidate();
  }

  function toggleLike() {
    const track = currentTrack();
    if (!track) return;
    const key = track.bvid;
    if (S.liked.has(key)) S.liked.delete(key); else S.liked.add(key);
    persistNow();
    pixelUi.invalidate();
  }

  /* ================= 设置 ================= */

  function applyLedSettings(patch, { persist = true } = {}) {
    Object.assign(S.led, patch);
    // led-physical-screen 默认把制造公差 / 驱动 IC / Mura / IR 压降 / 玻璃脏污等都设为 1，
    // 整屏会出现肉眼可见的色块和明暗不均；本项目按「干净的好面板」显示，只保留
    // 灯珠、泛光、余辉和盖板玻璃这些主观效果开关。
    const hardware = {
      tolerance: 0,
      seam: 0,
      viewAngle: 0,
      driverIC: 0,
      lowDrive: 0,
      thermal: 0,
      irDrop: 0,
      ripple: 0,
      driverDelay: 0,
      assembly: 0,
      mura: 0,
      glassDirt: 0,
      bloom: S.led.bloom ? 1 : 0,
      glass: S.led.glass ? 1 : 0,
      brightness: S.led.brightness,
      ghosting: S.led.ghosting ? 0.35 : 0,
      responseMs: 16,
    };
    try {
      if (vc?.led && typeof vc.led.setHardware === 'function') vc.led.setHardware(hardware);
    } catch (_) { /* ignore */ }
    if (persist) persistNow();
    pixelUi.invalidate();
  }

  function applyResolution(mode) {
    const nextMode = RESOLUTION_MODES.includes(mode) ? mode : 'auto';
    S.resolutionMode = nextMode;
    const next = pickAppResolution(nextMode);
    if (next.width !== vc.width || next.height !== vc.height) {
      if (typeof vc.setResolution === 'function') {
        vc.setResolution(next.width, next.height);
      }
      if (pixelUi && typeof pixelUi.setResolution === 'function') {
        pixelUi.setResolution(vc.width, vc.height);
      }
      clampScroll('list');
      clampScroll('search');
      clampScroll('favFolders');
      clampScroll('favSongs');
      if (typeof onResolutionChange === 'function') {
        try { onResolutionChange(next); } catch (_) { /* ignore */ }
      }
    }
    persistNow();
    pixelUi.invalidate();
    return next;
  }

  function frameRateOptions() {
    return smoothMode ? FRAME_RATES.filter((f) => f >= 30) : FRAME_RATES;
  }

  function setFrameRate(fps) {
    const options = frameRateOptions();
    const next = options.includes(fps) ? fps : (smoothMode ? 30 : fps);
    if (!options.includes(next)) return;
    S.frameRate = next;
    pixelUi.setFps(next);
    persistNow();
    pixelUi.invalidate();
  }

  function cycleFrameRate() {
    const options = frameRateOptions();
    const idx = options.indexOf(S.frameRate);
    setFrameRate(options[(idx + 1) % options.length]);
  }

  /* ================= 页面导航 ================= */

  function setScreen(sc) {
    if (S.screen === sc) return;
    if (S.screen === 'login' && sc !== 'login') cancelLogin();
    pixelUi.beginTransition();
    S.screen = sc;
    S.settingsOpen = false;
    S.fxOpen = false;
    if (sc !== 'search') {
      S.searchFocused = false;
      pixelUi.blurIme();
    }
    pixelUi.invalidate();
  }

  function openSettings() {
    S.settingsOpen = true;
    S.fxOpen = false;
    if (cacheSupported()) void refreshCacheStats();
    pixelUi.invalidate();
  }

  function handleBack() {
    if (S.settingsOpen) {
      if (S.fxOpen) S.fxOpen = false;
      else S.settingsOpen = false;
      pixelUi.invalidate();
      return true;
    }
    if (S.screen === 'home') return false;
    if (S.screen === 'favSongs') {
      setScreen('favorites');
      return true;
    }
    setScreen('home');
    return true;
  }

  /* ================= 搜索 ================= */

  function clearSearch() {
    searchToken++;
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = 0; }
    S.query = '';
    S.searching = false;
    S.searchError = '';
    S.searchResults = [];
    S.scroll.search.offset = 0;
    S.scroll.search.vel = 0;
    S.scroll.search.dragging = false;
    pixelUi.setImeValue('');
    pixelUi.invalidate();
  }

  function onSearchInput(value) {
    const q = String(value ?? '');
    S.query = q;
    S.scroll.search.offset = 0;
    S.scroll.search.vel = 0;
    S.searchResults = [];
    S.searchError = '';
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = 0; }
    const token = ++searchToken;
    if (!q.trim()) {
      S.searching = false;
      pixelUi.invalidate();
      return;
    }
    S.searching = true;
    pixelUi.invalidate();
    searchTimer = setTimeout(async () => {
      searchTimer = 0;
      try {
        const res = await client.searchTracks(q.trim(), 20);
        if (token !== searchToken || destroyed) return;
        S.searchResults = Array.isArray(res?.items) ? res.items : [];
        S.searching = false;
        S.searchError = '';
      } catch (err) {
        if (token !== searchToken || destroyed) return;
        S.searching = false;
        S.searchError = err?.message || '搜索失败';
      }
      pixelUi.invalidate();
    }, 350);
  }

  function selectSearchResult(index) {
    const item = S.searchResults[index];
    if (!item) return;
    S.tracks = S.searchResults.slice();
    S.cur = index;
    S.scroll.list.offset = 0;
    S.scroll.list.vel = 0;
    setScreen('player');
    playTrack(index, { autoplay: true });
  }

  /* ================= 加载 B 站音乐区榜单 ================= */

  async function loadRanking() {
    if (S.loadingRanking) return;
    S.loadingRanking = true;
    S.rankingError = '';
    pixelUi.invalidate();
    try {
      const res = await client.getRanking(30);
      if (destroyed) return;
      const items = Array.isArray(res?.items) ? res.items : [];
      if (!items.length) throw new Error('音乐区榜单为空');
      const restored = restorePlayback(items, pendingRestore);
      pendingRestore = { bvid: '', posMs: 0 };
      S.tracks = items;
      S.cur = restored.index;
      S.loadingRanking = false;
      S.audioStatus = 'idle';
      S.durationMs = Math.max(0, Number(items[restored.index].duration || 0) * 1000);
      S.pos = restored.posMs;
      S.lyrics = null;
      pixelUi.invalidate();
      playTrack(restored.index, { autoplay: false, keepPosMs: restored.posMs });
    } catch (err) {
      if (destroyed) return;
      S.loadingRanking = false;
      S.rankingError = err?.message || '榜单加载失败';
      pixelUi.invalidate();
    }
  }

  /* ================= 声明式页面视图 ================= */

  function pressIconButton({
    id, name, size = 18, color = INK, pressedColor = INV,
    w = 30, h = 30, r, onTap,
    fill = null, fill2 = null, stroke = null, strokeWidth = 1,
    pressFill = null, pressStroke = null,
    shadow = true, shadowColor, shadowBlur, shadowY, grain = null,
    iconShadow = true,
  }) {
    return Pressable({
      id, w, h, r: r ?? Math.min(w, h) / 2,
      fill, fill2, stroke, strokeWidth: stroke ? strokeWidth : undefined,
      pressFill, pressStroke, shadow, shadowColor, shadowBlur, shadowY, grain,
      onTap,
      children: ({ pressed }) => Icon({
        name, size, color: pressed ? pressedColor : color, align: 'center', shadow: iconShadow,
      }),
    });
  }

  function pageHeader(ui, title, right = '', backTo = 'home') {
    const children = [
      pressIconButton({
        id: 'home', name: 'back', size: 15, color: '#3a4556', pressedColor: PINK,
        w: 28, h: 28, onTap: () => setScreen(backTo),
        ...PAPER_KNOB, shadowBlur: 3, shadowY: 1.4, iconShadow: false,
      }),
      Text({
        text: title, size: 20, weight: 700, color: INK, align: 'center',
        x: 0, right: 0, w: 'fill', alignY: 'center', maxWidth: Math.max(80, ((pixelUi && pixelUi.width) || 256) - 100),
      }),
    ];
    if (right) {
      children.push(Text({
        text: right, size: 9, weight: 500, color: TXT2, align: 'right', right: 0, alignY: 'center',
      }));
    }
    return Stack({ w: 'fill', h: HEADER_H, children });
  }

  /* ---------- 首页 ---------- */

  function homeView(ui, now) {
    const d = new Date();
    const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
    const clock = wd + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const tr = currentTrack();
    let title = '暂无歌曲';
    let artist = '哔哩哔哩音乐源';
    if (tr) {
      title = tr.title;
      artist = tr.artist;
    } else if (S.loadingRanking) {
      title = '加载中…';
      artist = '哔哩哔哩音乐源';
    } else if (!S.loadingRanking && S.rankingError) {
      title = '加载失败';
      artist = '轻点重试';
    }
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const cardW = w - PAGE_PAD * 2;
    const titleMax = Math.max(64, cardW - 18 - 46 - 8 - 32 - 8);
    const homeTitleSize = measureText(title, 20, 700) <= titleMax ? 20 : 12;
    const shownTitle = fitText(title, homeTitleSize, titleMax, homeTitleSize >= 20 ? 700 : 600);
    const shownArtist = fitText(artist, 10, titleMax);
    const qualityText = S.qualityLabel || ['64K', '132K', '192K'][S.qualityPref];
    const liked = tr ? S.liked.has(tr.bvid) : false;

    const loggedIn = !!S.account.isLogin;
    const accountW = Math.floor((cardW - PAGE_GAP) * 2 / 3);
    const accountTextMax = Math.max(48, accountW - 16);
    const unameShown = fitText(loggedIn ? (S.account.uname || 'B站用户') : '未登录', 12, accountTextMax, 600);
    const accountSub = loggedIn ? 'B站账号' : '点击登录';
    const accountTap = loggedIn ? () => setScreen('account') : () => goLogin('home');
    const favSub = loggedIn
      ? (S.fav.folders.length ? `${S.fav.folders.length} 个收藏夹` : 'B站收藏夹')
      : '登录后查看';

    const nowTap = () => {
      if (!S.tracks.length && S.rankingError) loadRanking();
      else setScreen('player');
    };

    const glassTile = {
      fill: '#ffffff', fill2: '#edf0f5', stroke: '#e3e7ee', strokeWidth: 1,
      shadowColor: 'rgba(45,62,92,0.16)', shadowBlur: 5, shadowY: 2.4,
    };
    const softBlue = {
      fill: '#5d7cf6', fill2: '#3c5dde', stroke: 'rgba(255,255,255,0.46)', strokeWidth: 1,
      shadowColor: 'rgba(38,68,175,0.30)', shadowBlur: 7, shadowY: 3.2,
    };
    const softYellow = {
      fill: '#f8e28e', fill2: '#ebcd65', stroke: 'rgba(255,247,213,0.92)', strokeWidth: 1,
      shadowColor: 'rgba(112,92,28,0.22)', shadowBlur: 6, shadowY: 2.6,
    };

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        Row({
          w: 'fill', h: 24, align: 'center', gap: 6,
          children: [
            Icon({ name: 'signal', size: 13, color: '#7d8796', shadow: false }),
            Text({ text: 'BiliMusic', size: 10, weight: 700, color: '#2c3340' }),
            Spacer({ flex: 1 }),
            Pressable({
              id: 'settings', w: 50, h: 24, r: 12,
              ...GLASS_CARD, shadowBlur: 2.5, shadowY: 1.2, shadowColor: 'rgba(45,62,92,0.14)',
              pressFill: '#e7ecf5', pressStroke: '#cfd6e2',
              onTap: openSettings,
              children: ({ pressed }) => Row({
                w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 3,
                children: [
                  Icon({ name: 'settings', size: 11, color: pressed ? PINK : '#4c5666', shadow: false }),
                  Text({ text: '设置', size: 9, weight: 600, color: pressed ? PINK : '#394253' }),
                ],
              }),
            }),
            Text({ text: clock, size: 9, weight: 600, color: '#4c5666', align: 'right' }),
          ],
        }),
        Column({
          flex: 1, w: 'fill', gap: PAGE_GAP,
          children: [
            Row({
              flex: 11, w: 'fill', gap: PAGE_GAP,
              children: [
                Pressable({
                  id: 'account', flex: 2, r: 16,
                  ...softBlue,
                  onTap: accountTap,
                  children: () => Column({
                    w: 'fill', h: 'fill', padding: 8, align: 'center', justify: 'center', gap: 5,
                    children: [
                      avatarNode(46, loggedIn ? S.account.faceData : ''),
                      Text({ text: unameShown, size: 12, weight: 700, color: '#ffffff', align: 'center', maxWidth: accountTextMax, shadow: 'rgba(28,48,120,0.35)' }),
                      Text({ text: accountSub, size: 9, weight: 500, color: 'rgba(255,255,255,0.83)', align: 'center', maxWidth: accountTextMax }),
                    ],
                  }),
                }),
                Column({
                  flex: 1, gap: PAGE_GAP,
                  children: [
                    Pressable({
                      id: 'search', flex: 1, r: 16,
                      ...glassTile,
                      pressFill: '#e9eef7', pressStroke: '#cfd6e2',
                      onTap: () => setScreen('search'),
                      children: () => Column({
                        w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 3,
                        children: [
                          Icon({ name: 'search', size: 22, color: '#3f63ea', shadow: false }),
                          Text({ text: '搜索歌曲', size: 11, weight: 600, color: '#252b35', align: 'center' }),
                          Text({ text: 'B站曲库', size: 8, weight: 500, color: TXT3, align: 'center' }),
                        ],
                      }),
                    }),
                    Pressable({
                      id: 'favorites', flex: 1, r: 16,
                      ...softYellow,
                      pressFill: '#efd87d', pressStroke: '#dfc460',
                      onTap: openFavorites,
                      children: () => Column({
                        w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 2,
                        children: [
                          Icon({ name: 'star', size: 20, color: '#6d5a23', align: 'center', shadowColor: 'rgba(255,255,255,0.4)' }),
                          Text({ text: '收藏夹', size: 11, weight: 700, color: '#3a321c', align: 'center' }),
                          Text({ text: favSub, size: 8, weight: 500, color: 'rgba(58,50,28,0.68)', align: 'center', maxWidth: 68 }),
                        ],
                      }),
                    }),
                  ],
                }),
              ],
            }),
            Row({
              flex: 10, w: 'fill', gap: PAGE_GAP,
              children: [
                Pressable({
                  flex: 2, r: 16,
                  fill: '#e9effa', fill2: '#d6e0f2', stroke: '#ffffff', strokeWidth: 1,
                  shadowColor: 'rgba(54,74,112,0.16)', shadowBlur: 6, shadowY: 2.6,
                  pressFill: '#d9e3f5', pressStroke: '#ffffff',
                  onTap: () => setScreen('list'),
                  children: () => Column({
                    w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
                    children: [
                      Icon({ name: 'listCircle', size: 42, color: '#3f63ea', align: 'center', shadowColor: 'rgba(255,255,255,0.7)' }),
                      Text({ text: '播放列表', size: 12, weight: 700, color: '#273247', align: 'center' }),
                    ],
                  }),
                }),
                Column({
                  flex: 1, gap: PAGE_GAP,
                  children: [
                    Pressable({
                      flex: 1, r: 16,
                      ...glassTile,
                      pressFill: '#e9eef7', pressStroke: '#cfd6e2',
                      onTap: cycleMode,
                      children: () => Column({
                        w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 4,
                        children: [
                          Text({ text: '播放模式', size: 9, weight: 500, color: TXT2, align: 'center' }),
                          Text({ text: MODE_LABELS[S.mode], size: 12, weight: 700, color: '#252b35', align: 'center' }),
                        ],
                      }),
                    }),
                    Pressable({
                      flex: 1, r: 16,
                      ...glassTile,
                      pressFill: '#e9eef7', pressStroke: '#cfd6e2',
                      onTap: cycleQuality,
                      children: () => Column({
                        w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 4,
                        children: [
                          Text({ text: '音质', size: 9, weight: 500, color: TXT2, align: 'center' }),
                          Text({ text: qualityText, size: 12, weight: 700, color: '#252b35', align: 'center' }),
                        ],
                      }),
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
        Pressable({
          id: 'now-playing', w: 'fill', h: 122, r: 16,
          ...softYellow,
          shadowColor: 'rgba(96,80,26,0.25)', shadowBlur: 9, shadowY: 4,
          onTap: nowTap,
          children: () => Column({
            w: 'fill', h: 'fill', padding: { l: 12, r: 10, t: 9, b: 7 }, gap: 4,
            children: [
              Row({
                flex: 1, w: 'fill', align: 'center', gap: 8,
                children: [
                  vinylNode(46),
                  Column({
                    flex: 1, gap: 2,
                    children: [
                      Text({ text: '正在播放', size: 9, weight: 600, color: 'rgba(64,54,24,0.72)' }),
                      Text({ text: shownTitle, size: homeTitleSize, weight: homeTitleSize >= 20 ? 700 : 600, color: '#2e2a1d', maxWidth: titleMax }),
                      Text({ text: shownArtist, size: 9, weight: 500, color: 'rgba(64,54,24,0.72)', maxWidth: titleMax }),
                    ],
                  }),
                  Pressable({
                    id: 'like', w: 32, h: 32, r: 16,
                    fill: 'rgba(255,255,255,0.74)', fill2: 'rgba(255,255,255,0.54)',
                    stroke: 'rgba(255,255,255,0.95)', shadow: false,
                    pressFill: 'rgba(235,222,172,0.9)', pressStroke: '#ffffff',
                    onTap: toggleLike,
                    children: () => Icon({
                      name: liked ? 'heart_fill' : 'heart', size: 17,
                      color: liked ? '#e2554c' : '#4f4528', align: 'center', shadow: false,
                    }),
                  }),
                ],
              }),
              Row({
                w: 'fill', h: 36, align: 'center', justify: 'center', gap: 18,
                children: [
                  pressIconButton({
                    id: 'prev', name: 'prev', size: 17, color: '#3c3422', pressedColor: PINK,
                    w: 32, h: 32, onTap: prevTrack,
                    ...DARK_KNOB, shadowColor: 'rgba(90,75,25,0.22)', shadowBlur: 3, shadowY: 1.5, iconShadow: false,
                  }),
                  pressIconButton({
                    id: 'toggle', name: S.playing ? 'pause' : 'play', size: 20, color: '#ffffff',
                    w: 38, h: 38, onTap: togglePlay,
                    ...ORANGE_KNOB, shadowColor: 'rgba(38,68,175,0.35)', shadowBlur: 5, shadowY: 2.2, iconShadow: true,
                  }),
                  pressIconButton({
                    id: 'next', name: 'next', size: 17, color: '#3c3422', pressedColor: PINK,
                    w: 32, h: 32, onTap: () => nextTrack(false),
                    ...DARK_KNOB, shadowColor: 'rgba(90,75,25,0.22)', shadowBlur: 3, shadowY: 1.5, iconShadow: false,
                  }),
                ],
              }),
            ],
          }),
        }),
      ],
    });
  }

  /* ---------- 播放页 ---------- */

  function playerView(ui, now) {
    const tr = currentTrack();
    const hasTrack = !!tr;
    const dur = hasTrack ? Math.max(0, S.durationMs || Number(tr.duration || 0) * 1000) : 0;
    const pos = Math.min(Math.max(0, S.pos), dur || 0);
    const title = tr ? tr.title : (S.loadingRanking ? '加载中…' : (S.rankingError ? '加载失败' : '暂无歌曲'));
    const artist = tr ? (tr.artist || '哔哩哔哩音乐源') : 'BiliMusic';
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const lyricMax = Math.max(120, w - PAGE_PAD * 2 - 30);
    const titleMax = Math.max(80, w - PAGE_PAD * 2 - 32 - 16 - 8);
    const titleSize = measureText(title, 18, 700) <= titleMax ? 18 : 12;
    const counter = hasTrack
      ? String(S.cur + 1).padStart(4, '0') + '/' + String(S.tracks.length).padStart(4, '0')
      : '----/----';
    const pct = dur > 0 ? clamp(pos / dur, 0, 1) : 0;
    const liked = tr ? S.liked.has(tr.bvid) : false;

    const lyricChildren = [];
    if (S.audioStatus === 'error' && hasTrack) {
      const lines = wrapLines(S.audioError || '音频加载失败', 12, 3);
      const mid = Math.floor(lines.length / 2);
      lines.forEach((line, i) => {
        const first = i === 0;
        lyricChildren.push(Text({
          text: line, size: first ? 12 : 10, weight: first ? 600 : 500,
          color: first ? PINK : TXT2,
          align: 'center', maxWidth: lyricMax,
          alignX: 'center', alignY: 'center', dy: (i - mid) * 18,
        }));
      });
    } else if (S.audioStatus === 'loading' && hasTrack) {
      lyricChildren.push(Text({
        text: S.playing || S._wantPlay ? '正在连接哔哩哔哩音源…' : '正在准备音频…',
        size: 11, weight: 500, color: TXT2, align: 'center', alignX: 'center', alignY: 'center',
      }));
    } else if (S.lyrics && S.lyrics.length) {
      const hi = Math.round(S.lyricFloat);
      for (let i = hi - 1; i <= hi + 1; i++) {
        if (i < 0 || i >= S.lyrics.length) continue;
        const cur = i === hi;
        lyricChildren.push(Text({
          text: S.lyrics[i].s, size: cur ? 14 : 12, weight: cur ? 700 : 500,
          color: cur ? PINK : '#8b93a0',
          align: 'center', maxWidth: lyricMax,
          alignX: 'center', alignY: 'center',
          dy: Math.round((i - S.lyricFloat) * 62),
        }));
      }
    } else if (!hasTrack) {
      const msg = S.loadingRanking ? '正在加载音乐区榜单…' : (S.rankingError ? '音乐源连接失败' : '暂无歌曲');
      lyricChildren.push(Text({
        text: msg, size: 12, weight: 600, color: INK, align: 'center', maxWidth: lyricMax,
        alignX: 'center', alignY: 'center', dy: -8,
      }));
      if (S.rankingError) {
        lyricChildren.push(Text({
          text: '轻点播放键重试', size: 9, weight: 500, color: TXT2, align: 'center',
          alignX: 'center', alignY: 'center', dy: 12,
        }));
      }
    } else {
      lyricChildren.push(Text({
        text: '暂无歌词', size: 13, weight: 700, color: PINK,
        align: 'center', alignX: 'center', alignY: 'center', dy: -8,
      }));
      lyricChildren.push(Text({
        text: 'B 站视频未提供字幕', size: 10, weight: 500, color: TXT2, align: 'center',
        alignX: 'center', alignY: 'center', dy: 12,
      }));
    }

    const turnTable = Stack({
      w: 'fill', h: 126,
      children: [
        vinylNode(122, true, { alignX: 'center', alignY: 'center', dx: -5, dy: 2 }),
        Custom({
          x: 0, y: 0, w: 'fill', h: 'fill',
          draw: (ctx, _ui, box) => {
            // Smartisan 标志性唱臂：右上银色转轴，弧形金属臂与白色唱头
            const cx = box.x + box.w / 2 - 5;
            const cy = box.y + box.h / 2 + 2;
            const R = 59;
            const px = cx + R * 0.9;
            const py = box.y + 11;
            const ex = cx + R * 0.46;
            const ey = cy + R * 0.76;
            ctx.save();

            // 转轴底座阴影
            ctx.save();
            ctx.shadowColor = 'rgba(30,44,70,0.26)';
            ctx.shadowBlur = 5;
            ctx.shadowOffsetY = 2;
            ctx.beginPath();
            ctx.arc(px, py, 9.2, 0, Math.PI * 2);
            let baseGrad = null;
            try { baseGrad = ctx.createLinearGradient(px - 8, py - 8, px + 8, py + 8); } catch (_) { baseGrad = null; }
            if (baseGrad && typeof baseGrad.addColorStop === 'function') {
              baseGrad.addColorStop(0, '#ffffff');
              baseGrad.addColorStop(0.55, '#e7ecf4');
              baseGrad.addColorStop(1, '#c0c9d7');
              ctx.fillStyle = baseGrad;
            } else {
              ctx.fillStyle = '#e7ecf4';
            }
            ctx.fill();
            ctx.restore();
            ctx.strokeStyle = '#aeb9c9';
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.arc(px, py, 9.2, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(px, py, 4.0, 0, Math.PI * 2);
            ctx.fillStyle = '#d7dee9';
            ctx.fill();
            ctx.strokeStyle = '#b6c0cf';
            ctx.stroke();

            // 弧形唱臂
            const armPath = () => {
              ctx.beginPath();
              ctx.moveTo(px, py + 4);
              ctx.bezierCurveTo(px + 1.5, py + 38, px - 2, py + 68, ex + 5, ey - 4);
            };
            ctx.lineCap = 'round';
            ctx.save();
            ctx.shadowColor = 'rgba(28,40,64,0.24)';
            ctx.shadowBlur = 3;
            ctx.shadowOffsetY = 1.5;
            ctx.strokeStyle = '#aeb8c8';
            ctx.lineWidth = 3.6;
            armPath();
            ctx.stroke();
            ctx.restore();
            ctx.strokeStyle = '#f7f9fc';
            ctx.lineWidth = 1.6;
            armPath();
            ctx.stroke();

            // 唱头（白色唱头壳 + 唱针）
            ctx.save();
            ctx.translate(ex + 4, ey - 4);
            ctx.rotate(0.62);
            ctx.shadowColor = 'rgba(28,40,64,0.28)';
            ctx.shadowBlur = 3.5;
            ctx.shadowOffsetY = 1.6;
            fillRoundRect(ctx, -7, -3.4, 15, 7.4, 3.0, '#ffffff', '#dbe2ed');
            ctx.restore();
            ctx.save();
            ctx.translate(ex + 4, ey - 4);
            ctx.rotate(0.62);
            ctx.strokeStyle = '#aeb9c9';
            ctx.lineWidth = 0.7;
            roundRectPath(ctx, -7, -3.4, 15, 7.4, 3.0);
            ctx.stroke();
            // 唱头蓝色标线与唱针
            ctx.fillStyle = '#3f63ea';
            ctx.fillRect(-3.4, -1.0, 4.6, 2.0);
            ctx.fillStyle = '#4a5464';
            ctx.fillRect(-6.6, 1.8, 2.2, 2.2);
            ctx.restore();

            // 唱臂压在唱片上的柔和阴影
            ctx.save();
            ctx.globalAlpha = 0.12;
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(px - 2, py + 10);
            ctx.bezierCurveTo(px - 1, py + 42, px - 4, py + 70, ex + 7, ey - 1);
            ctx.stroke();
            ctx.restore();
            ctx.restore();
          },
        }),
      ],
    });

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: 6,
      children: [
        Stack({
          w: 'fill', h: 30,
          children: [
            pressIconButton({
              id: 'home', name: 'back', size: 14, color: '#3a4556', pressedColor: PINK,
              w: 28, h: 28, onTap: () => setScreen('home'),
              ...PAPER_KNOB, shadowBlur: 3, shadowY: 1.5, shadowColor: 'rgba(45,62,92,0.16)', iconShadow: false,
            }),
            Text({
              text: counter, size: 9, weight: 600, color: TXT2, align: 'center',
              x: 0, right: 0, w: 'fill', alignY: 'center',
            }),
            Icon({ name: 'battery', size: 16, color: '#8f9aab', right: 0, alignY: 'center', shadow: false }),
          ],
        }),
        turnTable,
        Row({
          w: 'fill', h: 42, align: 'center', gap: 4,
          children: [
            pressIconButton({
              id: 'like', name: liked ? 'heart_fill' : 'heart', size: 17,
              color: liked ? '#e2554c' : '#566273', pressedColor: PINK,
              w: 32, h: 32, onTap: toggleLike,
              ...PAPER_KNOB, shadowBlur: 3, shadowY: 1.5, shadowColor: 'rgba(45,62,92,0.16)', iconShadow: false,
            }),
            Column({
              flex: 1, gap: 2,
              children: [
                Text({
                  text: title, size: titleSize, weight: 700, color: INK, align: 'center',
                  maxWidth: titleMax,
                }),
                Text({
                  text: fitText(artist, 9, titleMax), size: 9, weight: 500,
                  color: TXT2, align: 'center', maxWidth: titleMax,
                }),
              ],
            }),
            Text({ text: 'AB', size: 9, weight: 700, color: TXT3, align: 'right', w: 18 }),
          ],
        }),
        Stack({
          flex: 1, w: 'fill',
          fill: 'rgba(255,255,255,0.78)', fill2: 'rgba(243,246,250,0.9)', stroke: 'rgba(255,255,255,0.98)', strokeWidth: 1,
          r: 18, shadowColor: 'rgba(50,70,110,0.12)', shadowBlur: 10, shadowY: 3,
          children: lyricChildren,
        }),
        Stack({
          w: 'fill', h: 40,
          children: [
            Column({
              w: 'fill', h: 'fill', justify: 'center', gap: 2,
              children: [
                Row({
                  w: 'fill', h: 12, align: 'center', justify: 'between',
                  children: [
                    Text({ text: fmtHMS(pos), size: 9, weight: 500, color: TXT2 }),
                    Text({ text: fmtHMS(dur), size: 9, weight: 500, color: TXT3, align: 'right' }),
                  ],
                }),
                Custom({
                  w: 'fill', h: 22,
                  draw: (ctx, _ui, box) => {
                    const cy = box.y + box.h / 2;
                    const tx = box.x + box.w * pct;
                    // 极细浅灰轨道
                    fillRoundRect(ctx, box.x, cy - 1.6, box.w, 3.2, 1.6, '#dfe4ec', '#d5dbe6');
                    if (tx > box.x + 1.6) {
                      fillRoundRect(ctx, box.x, cy - 1.6, Math.max(3.2, tx - box.x), 3.2, 1.6, '#6d89f8', '#3f63e2');
                    }
                    // 纯白圆形滑块
                    ctx.save();
                    ctx.shadowColor = 'rgba(40,58,96,0.26)';
                    ctx.shadowBlur = 4;
                    ctx.shadowOffsetY = 1.4;
                    ctx.beginPath();
                    ctx.arc(tx, cy, 5.8, 0, Math.PI * 2);
                    let g = null;
                    try { g = ctx.createLinearGradient(tx, cy - 6, tx, cy + 6); } catch (_) { g = null; }
                    if (g && typeof g.addColorStop === 'function') {
                      g.addColorStop(0, '#ffffff');
                      g.addColorStop(1, '#e7ecf3');
                      ctx.fillStyle = g;
                    } else {
                      ctx.fillStyle = '#ffffff';
                    }
                    ctx.fill();
                    ctx.restore();
                    ctx.save();
                    ctx.strokeStyle = '#bcc5d3';
                    ctx.lineWidth = 0.8;
                    ctx.beginPath();
                    ctx.arc(tx, cy, 5.8, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                  },
                }),
              ],
            }),
            Pressable({
              id: 'progress', w: 'fill', h: 'fill',
              onDown: ({ x, hit }) => {
                if (dur > 0) { progressDragging = true; seekFromLocal(x, hit.w); }
              },
              onDrag: ({ x, hit }) => {
                if (dur > 0) { progressDragging = true; seekFromLocal(x, hit.w); }
              },
              onUp: () => {
                if (progressDragging) { progressDragging = false; commitSeek(); }
              },
            }),
          ],
        }),
        Row({
          w: 'fill', h: 54, align: 'center', justify: 'center', gap: 6,
          children: [
            pressIconButton({
              id: 'shuffle', name: 'shuffle', size: 16, color: S.mode === 2 ? PINK : TXT2,
              w: 34, h: 34, onTap: cycleMode,
              ...PAPER_KNOB, stroke: S.mode === 2 ? '#aebeff' : '#d4dae4',
              shadowBlur: 3, shadowY: 1.5, shadowColor: 'rgba(45,62,92,0.16)', iconShadow: false,
            }),
            pressIconButton({
              id: 'prev', name: 'prev', size: 22, color: '#333e4e', pressedColor: PINK,
              w: 42, h: 42, onTap: prevTrack,
              ...PAPER_KNOB, shadowBlur: 4, shadowY: 1.8, shadowColor: 'rgba(45,62,92,0.18)', iconShadow: false,
            }),
            pressIconButton({
              id: 'toggle', name: S.playing ? 'pause' : 'play', size: 26, color: '#ffffff', pressedColor: '#ffffff',
              w: 54, h: 54, onTap: togglePlay,
              ...ORANGE_KNOB, shadowColor: 'rgba(38,68,175,0.34)', shadowBlur: 7, shadowY: 3.0, iconShadow: true,
            }),
            pressIconButton({
              id: 'next', name: 'next', size: 22, color: '#333e4e', pressedColor: PINK,
              w: 42, h: 42, onTap: () => nextTrack(false),
              ...PAPER_KNOB, shadowBlur: 4, shadowY: 1.8, shadowColor: 'rgba(45,62,92,0.18)', iconShadow: false,
            }),
            pressIconButton({
              id: 'playlist', name: 'playlist', size: 16, color: TXT2, pressedColor: PINK,
              w: 34, h: 34, onTap: () => setScreen('list'),
              ...PAPER_KNOB, shadowBlur: 3, shadowY: 1.5, shadowColor: 'rgba(45,62,92,0.16)', iconShadow: false,
            }),
          ],
        }),
      ],
    });
  }

  /* ---------- 设置浮层 ---------- */

  function settingsRows() {
    const rows = [
      { label: '界面刷新率', value: S.frameRate + ' 帧', action: 'setting-fps' },
      { label: '屏幕比例', value: resolutionDisplay(S.resolutionMode), action: 'setting-resolution' },
    ];
    if (fxSupported()) {
      const presetLabel = EQ_PRESETS[S.eqPreset]?.label || '默认';
      rows.push({
        label: '声场均衡',
        value: S.fxEnabled ? `开·${presetLabel}` : '关',
        action: 'setting-fx',
      });
    }
    if (cacheSupported()) {
      rows.push({ label: '自动缓存', value: S.autoCache ? '开' : '关', action: 'setting-autocache' });
      if (S.autoCache) {
        rows.push({ label: '缓存上限', value: formatCacheLimit(S.cacheLimitMb), action: 'setting-cache-limit' });
        rows.push({
          label: '已用缓存',
          value: `${formatCacheBytes(S.cacheTotal)}·${S.cacheCount}首`,
          action: 'setting-cache-refresh',
        });
        rows.push({ label: '清除缓存', value: S.cacheBusy ? '处理中…' : '清除', action: 'setting-clear-cache' });
      }
    }
    return rows;
  }

  function activateSetting(action) {
    if (action === 'setting-fps') {
      cycleFrameRate();
    } else if (action === 'setting-resolution') {
      const idx = RESOLUTION_MODES.indexOf(S.resolutionMode);
      applyResolution(RESOLUTION_MODES[(idx + 1) % RESOLUTION_MODES.length]);
    } else if (action === 'setting-fx') {
      S.fxOpen = true;
    } else if (action === 'fx-enabled') {
      toggleFxEnabled();
    } else if (action === 'fx-loudness') {
      toggleLoudnessLeveling();
    } else if (action === 'fx-preset') {
      cycleEqPreset();
    } else if (action === 'fx-boost') {
      cycleFxBoost();
    } else if (action === 'fx-reset') {
      resetFx();
    } else if (action === 'fx-back') {
      S.fxOpen = false;
    } else if (action === 'setting-autocache') {
      toggleAutoCache();
    } else if (action === 'setting-cache-limit') {
      void cycleCacheLimit();
    } else if (action === 'setting-cache-refresh') {
      void refreshCacheStats();
    } else if (action === 'setting-clear-cache') {
      void clearAudioCacheAction();
    }
    pixelUi.invalidate();
  }

  function lyricDiagNode(width) {
    const tr = currentTrack();
    const meta = S.lyricMeta || {};
    let sourceText = '歌词：暂无';
    if (S.lyricSource === 'bili') {
      const lang = meta.lang ? ` ${meta.lang}` : '';
      const locked = meta.locked ? '·已锁定' : '';
      sourceText = `歌词：B站字幕${lang}${locked}·${meta.subCount || 0}行`;
    } else if (S.lyricSource === 'qq') {
      sourceText = '歌词：歌词库（无B站字幕）';
    }
    const idText = tr ? `${tr.bvid} / ${meta.cid || tr.cid || '-'}` : '';
    if (!tr && !S.lyricSource) return Box({ w: 'fill', h: 1, fill: '#e8ecf2' });
    const maxW = Math.max(80, width - 36);
    return Column({
      w: 'fill', padding: { l: 12, r: 12, t: 6, b: 10 }, gap: 2,
      children: [
        Text({ text: fitText(sourceText, 9, maxW), size: 9, weight: 500, color: TXT3 }),
        Text({ text: fitText(idText, 9, maxW), size: 9, weight: 500, color: '#b0b8c4' }),
      ],
    });
  }

  function settingRowsNodes(rows) {
    const nodes = [];
    rows.forEach((r, idx) => {
      nodes.push(Pressable({
        id: r.action, w: 'fill', h: 36, r: 8,
        fill: null, pressFill: '#eef2f8', shadow: false, bevel: false,
        padding: { l: 12, r: 8 },
        onTap: () => activateSetting(r.action),
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center', gap: 4,
          children: [
            Text({ text: r.label, size: 12, weight: pressed ? 600 : 500, color: INK, flex: 1 }),
            Text({ text: r.value, size: 11, weight: 600, color: pressed ? '#2b49b8' : CYAN, align: 'right' }),
            Icon({ name: 'chevron', size: 9, color: '#b2bac7', shadow: false }),
          ],
        }),
      }));
      if (idx < rows.length - 1) {
        nodes.push(Box({ w: 'fill', h: 1, fill: '#e8ecf2' }));
      }
    });
    return nodes;
  }

  function overlayPanel({ panelId, closeId, title, rows, note = '', withDiag = false, width }) {
    const panelChildren = [
      Stack({
        w: 'fill', h: 48,
        children: [
          Text({
            text: title, size: 18, weight: 700, color: INK, align: 'center',
            x: 0, right: 0, w: 'fill', alignY: 'center',
          }),
        ],
      }),
      Box({ w: 'fill', h: 1, fill: '#e9edf3' }),
      Column({
        w: 'fill', padding: { l: 8, r: 8, t: 4, b: 4 }, gap: 0,
        children: settingRowsNodes(rows),
      }),
    ];
    if (note) {
      panelChildren.push(Box({ w: 'fill', h: 1, fill: '#e8ecf2' }));
      panelChildren.push(Column({
        w: 'fill', padding: { l: 14, r: 14, t: 8, b: 10 },
        children: [
          Text({
            text: fitText(note, 9, Math.max(80, width - 44)),
            size: 9, weight: 500, color: TXT2, align: 'center',
          }),
        ],
      }));
    }
    if (withDiag) panelChildren.push(lyricDiagNode(width));

    return Stack({
      w: 'fill', h: 'fill',
      children: [
        Pressable({
          id: closeId, x: 0, y: 0, w: 'fill', h: 'fill',
          fill: 'rgba(36,50,76,0.34)', shadow: false,
          onTap: () => {
            if (panelId === 'fx-panel') S.fxOpen = false;
            S.settingsOpen = false;
            pixelUi.invalidate();
          },
        }),
        Pressable({
          id: panelId, x: 14, right: 14, w: 'fill', alignY: 'center',
          r: 20, fill: 'rgba(255,255,255,0.97)', fill2: 'rgba(246,248,252,0.97)', stroke: 'rgba(255,255,255,0.98)', strokeWidth: 1,
          shadowColor: 'rgba(22,36,64,0.30)', shadowBlur: 24, shadowY: 10,
          children: [
            Column({ w: 'fill', children: panelChildren }),
          ],
        }),
      ],
    });
  }

  function settingsView(ui) {
    const width = (pixelUi && pixelUi.width) || (vc && vc.width) || 256;
    return overlayPanel({
      panelId: 'settings-panel', closeId: 'settings-close', title: '设置',
      rows: settingsRows(), width, withDiag: true,
    });
  }

  /* ---------- 音效与均衡器面板 ---------- */

  function fxRows() {
    const rows = [
      { label: '音效开关', value: S.fxEnabled ? '开' : '关', action: 'fx-enabled' },
    ];
    if (S.fxEnabled) {
      rows.push({ label: '自动响度均衡', value: S.loudnessLeveling ? '开' : '关', action: 'fx-loudness' });
      rows.push({ label: '均衡预设', value: EQ_PRESETS[S.eqPreset]?.label || '默认', action: 'fx-preset' });
      rows.push({ label: '音量增强', value: S.boostDb > 0 ? `+${S.boostDb} dB` : '关闭', action: 'fx-boost' });
      rows.push({ label: '恢复默认', value: '重置', action: 'fx-reset' });
    }
    rows.push({ label: '返回设置', value: '设置', action: 'fx-back' });
    return rows;
  }

  function fxView(ui) {
    const note = !S.fxEnabled
      ? '开启后可调均衡预设、响度均衡与音量增强'
      : (S.loudnessLeveling ? '自动响度均衡已开启，会平滑拉平歌曲大小声' : '自动响度均衡已关闭，按原始响度播放');
    const width = (pixelUi && pixelUi.width) || (vc && vc.width) || 256;
    return overlayPanel({
      panelId: 'fx-panel', closeId: 'fx-close', title: '声场均衡',
      rows: fxRows(), note, width,
    });
  }

  /* ---------- 滚动交互 ---------- */

  function scrollCallbacks(key, onTapRow) {
    return {
      onDown: ({ time }) => {
        const sc = S.scroll[key];
        sc.dragging = true;
        sc.vel = 0;
        sc.lastT = time;
      },
      onDrag: ({ dy, time }) => {
        const sc = S.scroll[key];
        const dtm = Math.max(1, time - (sc.lastT || time)) / 1000;
        sc.lastT = time;
        const d = -dy;
        sc.offset = clamp(sc.offset + d, 0, scrollMax(key));
        sc.vel = sc.vel * 0.7 + (d / dtm) * 0.3;
      },
      onUp: ({ moved, cancelled }) => {
        const sc = S.scroll[key];
        sc.dragging = false;
        if (moved) {
          if (Math.abs(sc.vel) < 40) sc.vel = 0;
          if (!cancelled && Math.abs(sc.vel) > 560) sc.vel = Math.sign(sc.vel) * 560;
        } else {
          sc.vel = 0;
        }
      },
      onTap: ({ y }) => onTapRow(y),
      onWheel: ({ deltaY }) => {
        const sc = S.scroll[key];
        sc.offset = clamp(sc.offset + deltaY * 0.35, 0, scrollMax(key));
        sc.vel = 0;
        pixelUi.invalidate();
      },
    };
  }

  /* ---------- 播放列表页 ---------- */

  function listRowNode(tr, i, now, playing, colW) {
    const showLevels = playing && S.playing;
    const f = Math.floor(now / 150) % LEVEL_PATTERN.length;
    return Row({
      w: 'fill', h: ROW_H, align: 'center', padding: { l: 6, r: 8 }, gap: 6, r: 10,
      fill: playing ? '#e9efff' : '#ffffff',
      fill2: playing ? '#dbe5ff' : '#f1f3f7',
      stroke: playing ? '#bfd0ff' : '#e3e7ee', strokeWidth: 0.9,
      shadowColor: playing ? 'rgba(46,78,175,0.18)' : 'rgba(45,62,92,0.14)',
      shadowBlur: 3.2, shadowY: 1.5,
      children: [
        Stack({
          w: 22, h: ROW_H,
          children: [
            showLevels
              ? Levels({ heights: LEVEL_PATTERN[f], color: playing ? PINK : CYAN, w: 8, h: 12 })
              : Text({
                text: String(i + 1).padStart(2, '0'), size: 9, weight: 600,
                color: playing ? '#5c78d6' : TXT3, align: 'center',
              }),
          ],
        }),
        Column({
          flex: 1, gap: 1,
          children: [
            Text({ text: tr.title, size: 12, weight: 600, color: playing ? '#233f9c' : INK, maxWidth: Math.max(40, colW) }),
            Text({ text: tr.artist, size: 9, weight: 500, color: playing ? '#5c78d6' : TXT2, maxWidth: Math.max(40, colW - 20) }),
          ],
        }),
        Text({ text: fmtMS((tr.duration || 0) * 1000), size: 9, weight: 500, color: playing ? '#4a68c9' : TXT3, align: 'right', w: 30 }),
      ],
    });
  }

  function listView(ui, now) {
    const right = S.loadingRanking && !S.tracks.length ? '加载中' : '共' + S.tracks.length + '首';
    const header = pageHeader(ui, '播放列表', right);
    if (!S.tracks.length) {
      const msg = S.loadingRanking ? '正在加载音乐区榜单…' : (S.rankingError ? '音乐源连接失败' : '还没有歌曲');
      const emptyChildren = [
        Text({ text: msg, size: 12, weight: 600, color: INK, align: 'center', maxWidth: Math.max(120, (pixelUi.width || vc.width) - 40), alignX: 'center', alignY: 'center', dy: -8 }),
      ];
      if (S.rankingError) {
        emptyChildren.push(Text({ text: '轻点返回首页重试', size: 9, weight: 500, color: TXT2, align: 'center', alignX: 'center', alignY: 'center', dy: 12 }));
      }
      return Column({
        w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
        children: [header, Stack({ flex: 1, w: 'fill', children: emptyChildren })],
      });
    }
    const sc = S.scroll.list;
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const colW = Math.max(60, w - PAGE_PAD * 2 - 6 - 8 - 22 - 6 - 30 - 6 - 4);
    const rows = S.tracks.map((tr, i) => listRowNode(tr, i, now, i === S.cur, colW));
    const onTapRow = (y) => {
      const sc2 = clampScroll('list');
      const row = Math.floor((y + sc2.offset) / ROW_PITCH);
      if (row >= 0 && row < S.tracks.length) {
        setScreen('player');
        playTrack(row, { autoplay: true });
      }
    };
    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        header,
        ScrollView({
          flex: 1, w: 'fill', padding: { l: 3, r: 3 }, gap: ROW_GAP,
          offset: Math.round(sc.offset), showScrollbar: true, scrollbarColor: SB_COLOR,
          ...scrollCallbacks('list', onTapRow),
          children: rows,
        }),
      ],
    });
  }

  /* ---------- 搜索页 ---------- */

  function searchView(ui, now) {
    let right = '';
    if (S.query) {
      right = S.searching ? '搜索中' : (S.searchError ? '搜索失败' : '找到' + S.searchResults.length + '首');
    }
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const fieldInnerW = w - PAGE_PAD * 2 - 16;
    const textMax = Math.max(80, fieldInnerW - 16 - 24 - 18);
    const q = S.query;
    const blink = S.searchFocused && (now % 1100) < 620;
    const shownQ = q ? fitText(q, 12, textMax) : '';
    const showCursor = blink && (!q || measureText(shownQ, 12) < textMax - 2);

    const inputChildren = [];
    if (q) {
      inputChildren.push(Text({ text: q, size: 12, weight: 500, color: INK, maxWidth: textMax }));
      if (showCursor) inputChildren.push(Box({ w: 1.4, h: 16, r: 0.7, fill: PINK, shadow: false }));
    } else {
      inputChildren.push(Text({ text: '搜索歌名或歌手', size: 12, weight: 500, color: '#9aa1ab' }));
      if (showCursor) inputChildren.push(Box({ w: 1.4, h: 16, r: 0.7, fill: PINK, shadow: false }));
    }

    const fieldChildren = [
      Icon({ name: 'search', size: 15, color: CYAN, shadow: false }),
      Pressable({
        id: 'search-input', ime: true, flex: 1, h: 'fill',
        onTap: () => pixelUi.focusIme(),
        children: () => Row({
          w: 'fill', h: 'fill', align: 'center', gap: 2,
          children: inputChildren,
        }),
      }),
    ];
    if (q) {
      fieldChildren.push(Pressable({
        id: 'clear', w: 24, h: 24, r: 12,
        fill: '#eef1f6', fill2: '#ffffff', stroke: '#dfe4ec', shadow: false,
        onTap: clearSearch,
        children: ({ pressed }) => Icon({
          name: 'close', size: 11, color: pressed ? INK : '#64707f', align: 'center', shadow: false,
        }),
      }));
    }

    const field = Pressable({
      id: 'search-field', w: 'fill', h: SEARCH_BAR_H, r: 17,
      fill: '#f3f5f8', fill2: '#eef1f6',
      stroke: S.searchFocused ? PINK : '#dde3ec', strokeWidth: 1.1,
      shadowColor: 'rgba(45,62,92,0.12)', shadowBlur: 3, shadowY: 1.2,
      padding: { l: 10, r: 6 },
      onTap: () => pixelUi.focusIme(),
      children: () => Row({ w: 'fill', h: 'fill', align: 'center', gap: 6, children: fieldChildren }),
    });

    const body = [];
    if (!q || !q.trim()) {
      body.push(Text({ text: '输入歌名或歌手名', size: 12, weight: 600, color: INK, align: 'center', alignX: 'center', alignY: 'center', dy: -8 }));
      body.push(Text({ text: '从哔哩哔哩音乐源搜索', size: 9, weight: 500, color: TXT2, align: 'center', alignX: 'center', alignY: 'center', dy: 12 }));
    } else if (S.searching) {
      body.push(Text({ text: '正在搜索哔哩哔哩音乐…', size: 10, weight: 500, color: TXT2, align: 'center', alignX: 'center', alignY: 'center' }));
    } else if (S.searchError) {
      const msgMax = Math.max(120, w - PAGE_PAD * 2 - 16);
      body.push(Text({ text: '搜索失败，请检查网络后重试', size: 10, weight: 600, color: PINK, align: 'center', maxWidth: msgMax, alignX: 'center', alignY: 'center', dy: -8 }));
      body.push(Text({ text: S.searchError, size: 9, weight: 500, color: TXT3, align: 'center', maxWidth: msgMax, alignX: 'center', alignY: 'center', dy: 10 }));
    } else if (!S.searchResults.length) {
      body.push(Text({ text: '没有找到相关歌曲', size: 12, weight: 600, color: INK, align: 'center', alignX: 'center', alignY: 'center' }));
    } else {
      const sc = clampScroll('search');
      const colW = Math.max(60, w - PAGE_PAD * 2 - 6 - 8 - 18 - 6 - 30 - 6 - 4);
      const rows = S.searchResults.map((tr) => Row({
        w: 'fill', h: ROW_H, align: 'center', padding: { l: 8, r: 8 }, gap: 6, r: 10,
        fill: '#ffffff', fill2: '#f1f3f7', stroke: '#e3e7ee', strokeWidth: 0.9,
        shadowColor: 'rgba(45,62,92,0.14)', shadowBlur: 3.2, shadowY: 1.5,
        children: [
          Icon({ name: 'note', size: 14, color: PINK, shadow: false }),
          Column({
            flex: 1, gap: 1,
            children: [
              Text({ text: tr.title, size: 12, weight: 600, color: INK, maxWidth: Math.max(40, colW) }),
              Text({ text: tr.artist, size: 9, weight: 500, color: TXT2, maxWidth: Math.max(40, colW - 20) }),
            ],
          }),
          Text({ text: fmtMS((tr.duration || 0) * 1000), size: 9, weight: 500, color: TXT3, align: 'right', w: 30 }),
        ],
      }));
      const onTapRow = (y) => {
        const sc2 = clampScroll('search');
        const idx = Math.floor((y + sc2.offset) / ROW_PITCH);
        if (idx >= 0 && idx < S.searchResults.length) selectSearchResult(idx);
      };
      body.push(ScrollView({
        flex: 1, w: 'fill', padding: { l: 3, r: 3 }, gap: ROW_GAP,
        offset: Math.round(sc.offset), showScrollbar: true, scrollbarColor: SB_COLOR,
        ...scrollCallbacks('search', onTapRow),
        children: rows,
      }));
    }

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        pageHeader(ui, '搜索', right),
        field,
        Stack({ flex: 1, w: 'fill', children: body }),
      ],
    });
  }

  /* ---------- 扫码登录页 ---------- */

  function loginView(ui) {
    const st = S.login;
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const qrSize = Math.max(124, Math.min(188, w - 68));
    const msgMax = Math.max(120, w - PAGE_PAD * 2 - 32);
    const mm = String(Math.floor((st.countdown || 0) / 60)).padStart(1, '0');
    const ss = String((st.countdown || 0) % 60).padStart(2, '0');

    let area = null;
    let statusText = '';
    let subText = '';
    if (st.status === 'waiting' || st.status === 'scanned') {
      const matrix = qrMatrixFor(st.qrUrl);
      const stackChildren = [];
      if (matrix) {
        stackChildren.push(Custom({
          x: 0, y: 0, w: qrSize, h: qrSize,
          draw: (ctx, ui2, box) => drawQrCode(ctx, box, matrix),
        }));
      } else {
        stackChildren.push(Text({
          text: '二维码渲染失败', size: 10, weight: 600, color: TXT2, align: 'center',
          alignX: 'center', alignY: 'center',
        }));
      }
      if (st.status === 'scanned') {
        stackChildren.push(Box({ x: 0, y: 0, w: qrSize, h: qrSize, r: 8, fill: 'rgba(28,40,64,0.72)', shadow: false }));
        stackChildren.push(Text({
          text: '已扫码', size: 13, weight: 700, color: CREAM, align: 'center',
          alignX: 'center', alignY: 'center', dy: -9,
        }));
        stackChildren.push(Text({
          text: '请在手机上确认', size: 9, weight: 500, color: '#c9d8ff', align: 'center',
          alignX: 'center', alignY: 'center', dy: 11,
        }));
      }
      area = Stack({
        w: qrSize, h: qrSize, fill: '#ffffff', r: 10, stroke: '#e3e7ee', strokeWidth: 1,
        shadowColor: 'rgba(45,62,92,0.14)', shadowBlur: 4, shadowY: 2,
        children: stackChildren,
      });
      statusText = st.status === 'scanned' ? '已扫码，请在手机上确认' : '请使用 B站 App 扫码登录';
      subText = st.status === 'scanned' ? '确认后自动登录' : `B站 App → 我的 → 扫一扫 · 有效期 ${mm}:${ss}`;
    } else if (st.status === 'success') {
      area = Stack({
        w: qrSize, h: qrSize, fill: '#eef8f3', r: 10, stroke: '#cfe8db', strokeWidth: 1,
        children: [
          Stack({
            w: 58, h: 58, fill: '#54b283', fill2: '#348c62', stroke: '#8fd6b2', r: 29,
            alignX: 'center', alignY: 'center',
            shadowColor: 'rgba(30,90,60,0.26)', shadowBlur: 5, shadowY: 2.5,
            children: [Icon({ name: 'user', size: 28, color: CREAM, align: 'center', shadow: false })],
          }),
        ],
      });
      statusText = '登录成功';
      subText = '正在同步账号信息…';
    } else if (st.status === 'loading') {
      area = Stack({
        w: qrSize, h: qrSize, fill: '#f4f6f9', r: 10, stroke: '#e2e6ee', strokeWidth: 1,
        children: [
          Column({
            w: 'fill', align: 'center', alignX: 'center', alignY: 'center', gap: 8,
            children: [
              Icon({ name: 'refresh', size: 30, color: CYAN, shadow: false }),
              Text({ text: '正在获取二维码…', size: 10, weight: 500, color: TXT2, align: 'center' }),
            ],
          }),
        ],
      });
      statusText = '正在获取登录二维码';
      subText = '请稍候';
    } else if (st.status === 'expired') {
      area = Stack({
        w: qrSize, h: qrSize, fill: '#fff8e9', r: 10, stroke: '#f1dfb4', strokeWidth: 1,
        children: [
          Column({
            w: 'fill', align: 'center', alignX: 'center', alignY: 'center', gap: 8,
            children: [
              Icon({ name: 'refresh', size: 30, color: '#c98a24', shadow: false }),
              Text({ text: '二维码已过期', size: 13, weight: 700, color: '#57421d', align: 'center' }),
              Text({ text: '轻点下方按钮刷新', size: 9, weight: 500, color: '#8c7446', align: 'center' }),
            ],
          }),
        ],
      });
      statusText = '二维码已过期';
      subText = '刷新后重新使用 B站 App 扫码';
    } else {
      const errMsg = st.status === 'error' ? (st.error || '生成二维码失败，请检查网络后重试') : '生成二维码失败，请检查网络后重试';
      area = Stack({
        w: qrSize, h: qrSize, fill: '#fdf1ef', r: 10, stroke: '#f1cbc6', strokeWidth: 1,
        children: [
          Column({
            w: 'fill', padding: 10, align: 'center', alignX: 'center', alignY: 'center', gap: 6,
            children: [
              Icon({ name: 'refresh', size: 28, color: '#d0473c', shadow: false }),
              Text({ text: '生成二维码失败', size: 13, weight: 700, color: '#7d2e27', align: 'center' }),
              Text({ text: fitText(errMsg, 9, msgMax - 20), size: 9, weight: 500, color: '#9a5a51', align: 'center' }),
            ],
          }),
        ],
      });
      statusText = '生成二维码失败';
      subText = '检查网络后轻点下方刷新';
    }

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        pageHeader(ui, 'B站登录'),
        Stack({
          flex: 1, w: 'fill', fill: '#ffffff', fill2: '#f1f4f9',
          stroke: '#ffffff', strokeWidth: 1, r: 18,
          shadowColor: 'rgba(45,62,92,0.16)', shadowBlur: 9, shadowY: 3.5,
          children: [
            Column({
              w: 'fill', h: 'fill', padding: 12, align: 'center', justify: 'center', gap: 9,
              children: [
                area,
                Text({ text: statusText, size: 12, weight: 600, color: INK, align: 'center', maxWidth: msgMax }),
                Text({ text: subText, size: 9, weight: 500, color: TXT2, align: 'center', maxWidth: msgMax }),
              ],
            }),
          ],
        }),
        Pressable({
          id: 'login-refresh', w: 'fill', h: 38, r: 14,
          ...ORANGE_KNOB, shadowBlur: 5, shadowY: 2.2,
          onTap: () => startLogin(),
          children: ({ pressed }) => Row({
            w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
            children: [
              Icon({ name: 'refresh', size: 15, color: '#ffffff', shadow: false }),
              Text({ text: '刷新二维码', size: 12, weight: 600, color: '#ffffff' }),
            ],
          }),
        }),
      ],
    });
  }

  /* ---------- 账号页 ---------- */

  function accountView(ui) {
    const loggedIn = !!S.account.isLogin;
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const nameMax = Math.max(96, w - PAGE_PAD * 2 - 36);
    const nameShown = loggedIn ? fitText(S.account.uname || 'B站用户', 24, nameMax, 700) : '未登录';

    const actions = [];
    if (loggedIn) {
      actions.push(Pressable({
        id: 'account-fav', w: 'fill', h: 38, r: 14,
        ...ORANGE_KNOB, shadowColor: 'rgba(38,68,175,0.30)', shadowBlur: 6, shadowY: 2.4, onTap: openFavorites,
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
          children: [
            Icon({ name: 'star', size: 15, color: '#ffffff', shadow: false }),
            Text({ text: 'B站收藏夹', size: 12, weight: 600, color: '#ffffff' }),
          ],
        }),
      }));
      actions.push(Pressable({
        id: 'account-logout', w: 'fill', h: 38, r: 13,
        ...PAPER_KNOB, shadowBlur: 3, shadowY: 1.5, onTap: doLogout,
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
          children: [
            Icon({ name: 'logout', size: 15, color: '#4f5b6d', shadow: false }),
            Text({ text: '退出登录', size: 12, weight: 600, color: '#4f5b6d' }),
          ],
        }),
      }));
    } else {
      actions.push(Pressable({
        id: 'account-login', w: 'fill', h: 38, r: 13,
        ...ORANGE_KNOB, shadowBlur: 5, shadowY: 2.2, onTap: () => goLogin('account'),
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
          children: [
            Icon({ name: 'user', size: 15, color: '#ffffff', shadow: false }),
            Text({ text: '登录 B 站账号', size: 12, weight: 600, color: '#ffffff' }),
          ],
        }),
      }));
    }

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        pageHeader(ui, '我的账号'),
        Stack({
          w: 'fill', h: 224, fill: '#ffffff', fill2: '#eaf0fa',
          stroke: '#ffffff', strokeWidth: 1.1, r: 20,
          shadowColor: 'rgba(42,62,100,0.16)', shadowBlur: 12, shadowY: 4,
          children: [
            Column({
              w: 'fill', h: 'fill', padding: 14, align: 'center', justify: 'center', gap: 9,
              children: [
                avatarNode(66, loggedIn ? S.account.faceData : ''),
                Text({
                  text: nameShown, size: loggedIn ? 24 : 14, weight: 700, color: INK,
                  align: 'center', maxWidth: nameMax,
                }),
                Text({
                  text: loggedIn ? `UID ${S.account.mid}` : '登录后可同步头像与收藏夹',
                  size: 10, weight: 500, color: TXT2, align: 'center', maxWidth: nameMax,
                }),
              ],
            }),
          ],
        }),
        ...actions,
        Spacer({ flex: 1 }),
      ],
    });
  }

  /* ---------- B站收藏夹：文件夹列表 ---------- */

  function favoritesView(ui) {
    const st = S.fav;
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const msgMax = Math.max(120, w - PAGE_PAD * 2 - 28);
    const right = st.loading ? '加载中' : (st.error ? '加载失败' : `${st.folders.length}个`);
    const header = pageHeader(ui, 'B站收藏夹', S.account.isLogin ? right : '', 'home');

    if (!S.account.isLogin) {
      return Column({
        w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
        children: [
          header,
          Stack({
            flex: 1, w: 'fill',
            children: [
              Column({
                w: 'fill', align: 'center', alignX: 'center', alignY: 'center', gap: 11,
                children: [
                  Icon({ name: 'star', size: 34, color: PINK, shadow: false }),
                  Text({ text: '需要登录 B站账号', size: 13, weight: 600, color: INK, align: 'center' }),
                  Pressable({
                    id: 'fav-login', w: 104, h: 36, r: 14,
                    ...ORANGE_KNOB, shadowBlur: 4, shadowY: 2,
                    onTap: () => goLogin('favorites'),
                    children: ({ pressed }) => Text({
                      text: '去登录', size: 12, weight: 600, color: '#ffffff', align: 'center',
                    }),
                  }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    if (st.loading) {
      return Column({
        w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
        children: [
          header,
          Stack({
            flex: 1, w: 'fill',
            children: [
              Column({
                w: 'fill', align: 'center', alignX: 'center', alignY: 'center', gap: 8,
                children: [
                  Levels({ heights: [4, 9, 6], color: CYAN, w: 8, h: 12 }),
                  Text({ text: '正在加载收藏夹…', size: 10, weight: 500, color: TXT2, align: 'center' }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    if (st.error) {
      return Column({
        w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
        children: [
          header,
          Stack({
            flex: 1, w: 'fill',
            children: [
              Column({
                w: 'fill', padding: 10, align: 'center', alignX: 'center', alignY: 'center', gap: 8,
                children: [
                  Icon({ name: 'star', size: 30, color: PINK, shadow: false }),
                  Text({ text: '看不到收藏夹', size: 13, weight: 600, color: INK, align: 'center' }),
                  Text({ text: fitText(st.error, 10, msgMax), size: 10, weight: 500, color: TXT2, align: 'center', maxWidth: msgMax }),
                  Pressable({
                    id: 'fav-retry', w: 104, h: 36, r: 14,
                    ...ORANGE_KNOB, shadowBlur: 4, shadowY: 2,
                    onTap: () => loadFavoriteFolders(),
                    children: ({ pressed }) => Row({
                      w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 5,
                      children: [
                        Icon({ name: 'refresh', size: 13, color: '#ffffff', shadow: false }),
                        Text({ text: '重试', size: 12, weight: 600, color: '#ffffff' }),
                      ],
                    }),
                  }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    if (!st.folders.length) {
      return Column({
        w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
        children: [
          header,
          Stack({
            flex: 1, w: 'fill',
            children: [
              Column({
                w: 'fill', padding: 10, align: 'center', alignX: 'center', alignY: 'center', gap: 8,
                children: [
                  Icon({ name: 'star', size: 30, color: '#b5bfd1', shadow: false }),
                  Text({ text: '还没有收藏夹', size: 13, weight: 600, color: INK, align: 'center' }),
                  Text({ text: '在 B站里收藏视频后，这里会出现对应的收藏夹', size: 10, weight: 500, color: TXT2, align: 'center', maxWidth: msgMax }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    const sc = clampScroll('favFolders');
    const colW = Math.max(50, w - PAGE_PAD * 2 - 6 - 16 - 18 - 8 - 14 - 4);
    const rows = st.folders.map((f) => Row({
      w: 'fill', h: FOLDER_H, align: 'center', padding: { l: 8, r: 8 }, gap: 8, r: 11,
      fill: '#ffffff', fill2: '#f1f3f7', stroke: '#e3e7ee', strokeWidth: 0.9,
      shadowColor: 'rgba(45,62,92,0.14)', shadowBlur: 3.4, shadowY: 1.6,
      children: [
        Icon({ name: 'star', size: 18, color: PINK, shadow: false }),
        Column({
          flex: 1, gap: 1,
          children: [
            Text({ text: f.title, size: 12, weight: 600, color: INK, maxWidth: colW }),
            Text({ text: `${f.mediaCount} 个视频${f.private ? ' · 私密' : ''}`, size: 9, weight: 500, color: TXT2, maxWidth: colW }),
          ],
        }),
        Icon({ name: 'chevron', size: 12, color: '#b2bac7', shadow: false }),
      ],
    }));
    const onTapRow = (y) => {
      const sc2 = clampScroll('favFolders');
      const idx = Math.floor((y + sc2.offset) / FOLDER_PITCH);
      const folder = st.folders[idx];
      if (folder) openFavFolder(folder);
    };

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        header,
        ScrollView({
          flex: 1, w: 'fill', padding: { l: 3, r: 3 }, gap: ROW_GAP,
          offset: Math.round(sc.offset), showScrollbar: true, scrollbarColor: SB_COLOR,
          ...scrollCallbacks('favFolders', onTapRow),
          children: rows,
        }),
      ],
    });
  }

  /* ---------- B站收藏夹：文件夹内歌曲 ---------- */

  function favSongsView(ui, now) {
    const st = S.fav;
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const msgMax = Math.max(120, w - PAGE_PAD * 2 - 28);
    const folder = st.folder || { title: '收藏夹', id: 0 };
    const right = st.songsLoading && !st.songs.length ? '加载中'
      : (st.songsError && !st.songs.length ? '加载失败' : `共${st.total || st.songs.length}首`);
    const titleShown = fitText(folder.title || '收藏夹', 20, Math.max(80, w - PAGE_PAD * 2 - 96), 700);
    const header = pageHeader(ui, titleShown, right, 'favorites');

    if (st.songsLoading && !st.songs.length) {
      return Column({
        w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
        children: [
          header,
          Stack({
            flex: 1, w: 'fill',
            children: [
              Column({
                w: 'fill', align: 'center', alignX: 'center', alignY: 'center', gap: 8,
                children: [
                  Levels({ heights: [4, 9, 6], color: CYAN, w: 8, h: 12 }),
                  Text({ text: '正在加载收藏夹歌曲…', size: 10, weight: 500, color: TXT2, align: 'center' }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    if (st.songsError && !st.songs.length) {
      return Column({
        w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
        children: [
          header,
          Stack({
            flex: 1, w: 'fill',
            children: [
              Column({
                w: 'fill', padding: 10, align: 'center', alignX: 'center', alignY: 'center', gap: 8,
                children: [
                  Text({ text: '收藏夹加载失败', size: 13, weight: 600, color: INK, align: 'center' }),
                  Text({ text: fitText(st.songsError, 10, msgMax), size: 10, weight: 500, color: TXT2, align: 'center', maxWidth: msgMax }),
                  Pressable({
                    id: 'fav-songs-retry', w: 104, h: 36, r: 14,
                    ...ORANGE_KNOB, shadowBlur: 4, shadowY: 2,
                    onTap: () => loadFavSongs(1, false),
                    children: ({ pressed }) => Row({
                      w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 5,
                      children: [
                        Icon({ name: 'refresh', size: 13, color: '#ffffff', shadow: false }),
                        Text({ text: '重试', size: 12, weight: 600, color: '#ffffff' }),
                      ],
                    }),
                  }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    if (!st.songs.length) {
      return Column({
        w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
        children: [
          header,
          Stack({
            flex: 1, w: 'fill',
            children: [
              Column({
                w: 'fill', padding: 10, align: 'center', alignX: 'center', alignY: 'center', gap: 8,
                children: [
                  Icon({ name: 'note', size: 28, color: TXT3, shadow: false }),
                  Text({ text: '这个收藏夹还没有视频', size: 13, weight: 600, color: INK, align: 'center' }),
                  Text({ text: '在 B站 App 里收藏视频后会出现在这里', size: 10, weight: 500, color: TXT2, align: 'center', maxWidth: msgMax }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    const sc = clampScroll('favSongs');
    const colW = Math.max(60, w - PAGE_PAD * 2 - 6 - 8 - 22 - 6 - 30 - 6 - 4);
    const cur = currentTrack();
    const rows = st.songs.map((tr, i) => listRowNode(tr, i, now, !!cur && cur.bvid === tr.bvid, colW));
    if (st.hasMore || st.songsLoading || st.songsError) {
      const label = st.songsLoading ? '加载中…' : (st.songsError ? '加载失败，轻点重试' : '加载更多');
      const footerColor = st.songsError ? PINK : CYAN;
      rows.push(Pressable({
        id: 'fav-more', w: 'fill', h: FAV_FOOTER_H, r: 12,
        fill: '#ffffff', fill2: '#f1f4f9', stroke: '#e3e7ee', strokeWidth: 1,
        shadowColor: 'rgba(45,62,92,0.12)', shadowBlur: 2.4, shadowY: 1.2,
        onTap: () => {
          if (st.songsLoading) return;
          loadFavSongs(st.page + 1, true);
        },
        children: () => Row({
          w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
          children: [
            st.songsLoading
              ? Levels({ heights: [4, 9, 6], color: footerColor, w: 8, h: 12 })
              : Icon({ name: 'refresh', size: 13, color: footerColor, shadow: false }),
            Text({ text: label, size: 10, weight: 600, color: footerColor }),
          ],
        }),
      }));
    }
    const onTapRow = (y) => {
      const sc2 = clampScroll('favSongs');
      const idx = Math.floor((y + sc2.offset) / ROW_PITCH);
      if (idx >= 0 && idx < st.songs.length) {
        S.tracks = st.songs.slice();
        S.cur = idx;
        S.scroll.list.offset = 0;
        S.scroll.list.vel = 0;
        setScreen('player');
        playTrack(idx, { autoplay: true });
        return;
      }
      if (idx === st.songs.length && (st.hasMore || st.songsError) && !st.songsLoading) {
        loadFavSongs(st.page + 1, true);
      }
    };

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        header,
        ScrollView({
          flex: 1, w: 'fill', padding: { l: 3, r: 3 }, gap: ROW_GAP,
          offset: Math.round(sc.offset), showScrollbar: true, scrollbarColor: SB_COLOR,
          ...scrollCallbacks('favSongs', onTapRow),
          children: rows,
        }),
      ],
    });
  }

  /* ---------- 根画布 ---------- */

  function buildView(ui, now = 0) {
    const palette = S.screen === 'home' ? PAL.home : (S.screen === 'player' ? PAL.player : PAL.blue);
    let page;
    if (S.screen === 'home') page = withHookScope('page:home', () => homeView(ui, now));
    else if (S.screen === 'player') page = withHookScope('page:player', () => playerView(ui, now));
    else if (S.screen === 'list') page = withHookScope('page:list', () => listView(ui, now));
    else if (S.screen === 'search') page = withHookScope('page:search', () => searchView(ui, now));
    else if (S.screen === 'login') page = withHookScope('page:login', () => loginView(ui));
    else if (S.screen === 'account') page = withHookScope('page:account', () => accountView(ui));
    else if (S.screen === 'favorites') page = withHookScope('page:favorites', () => favoritesView(ui));
    else if (S.screen === 'favSongs') page = withHookScope('page:favSongs', () => favSongsView(ui, now));
    else page = withHookScope('page:home', () => homeView(ui, now));
    const children = [page];
    if (S.settingsOpen) children.push(withHookScope('overlay:settings', () => (S.fxOpen ? fxView(ui) : settingsView(ui))));
    return RootCanvas({ background: palette, children });
  }

  /* ================= 主视图 / 更新 ================= */

  /** 兼容旧导出名：现在返回声明式 RootCanvas 组件树，而不是场景数组。 */
  function draw(ui, now = 0) {
    return buildView(ui, now);
  }

  function update(dt) {
    let active = false;
    if (S.playing && S.fxEnabled && fxSupported()) fx.tick(dt);
    if (audioEl && !progressDragging && S.playing && !audioEl.paused && audioEl.readyState >= 2) {
      const p = Math.round(audioEl.currentTime * 1000);
      if (Math.abs(p - S.pos) >= 1) {
        S.pos = p;
        active = true;
      }
      if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
        const d = Math.round(audioEl.duration * 1000);
        if (Math.abs(d - S.durationMs) > 200) {
          S.durationMs = d;
          active = true;
        }
      }
    }
    if (S.lyrics && S.lyrics.length) {
      const li = lineAt(S.pos, S.lyrics);
      if (Math.abs(li - S.lyricFloat) > 0.002) {
        S.lyricFloat += (li - S.lyricFloat) * Math.min(1, dt * 12);
        if (Math.abs(li - S.lyricFloat) < 0.002) S.lyricFloat = li;
        active = true;
      }
    } else if (S.lyricFloat !== 0) {
      S.lyricFloat = 0;
    }
    for (const key of ['list', 'search', 'favFolders', 'favSongs']) {
      const sc = S.scroll[key];
      if (!sc.dragging && Math.abs(sc.vel) > 5) {
        const max = scrollMax(key);
        sc.offset = clamp(sc.offset + sc.vel * dt, 0, max);
        sc.vel *= Math.exp(-4.2 * dt);
        if (sc.offset <= 0 || sc.offset >= max || Math.abs(sc.vel) < 8) {
          sc.vel = 0;
          sc.offset = Math.round(sc.offset);
        }
        active = true;
      }
      clampScroll(key);
    }
    if (S.playing) {
      active = true;
      sincePersist += dt;
      if (sincePersist >= 3) {
        sincePersist = 0;
        persistNow();
      }
    }
    if (S.audioStatus === 'loading' && S.playing) active = true;
    if (S.screen === 'search' && S.searchFocused) active = true;
    if (S.loadingRanking) active = true;
    return active;
  }

  /* ================= 音频事件绑定 ================= */

  const onAudioLoadedMetadata = () => {
    if (destroyed) return;
    updateDurationFromAudio();
    const pending = audioEl.dataset?.pendingSeek;
    if (pending !== undefined && pending !== '') {
      const ms = Number(pending);
      delete audioEl.dataset.pendingSeek;
      if (Number.isFinite(ms) && ms > 0) {
        try { audioEl.currentTime = Math.min(ms / 1000, (audioEl.duration || ms / 1000)); } catch (_) { /* ignore */ }
      }
    }
    if (S.audioStatus === 'loading' && !S._wantPlay) {
      S.audioStatus = 'ready';
    }
    updateMediaPosition();
    pixelUi.invalidate();
  };
  const onAudioDurationChange = () => { updateDurationFromAudio(); pixelUi.invalidate(); };
  const onAudioTimeUpdate = () => {
    if (destroyed || progressDragging) return;
    if (audioEl && Number.isFinite(audioEl.currentTime)) {
      const p = Math.round(audioEl.currentTime * 1000);
      if (Math.abs(p - S.pos) >= 1) {
        S.pos = p;
        const sec = Math.floor(p / 1000);
        if (sec !== lastMediaSec) {
          lastMediaSec = sec;
          updateMediaPosition();
        }
        pixelUi.invalidate();
      }
    }
  };
  const onAudioPlay = () => {
    S.playing = true;
    if (fxAttached()) {
      fx.resume();
      ensureFxResumeTimer();
    }
    updateMediaPlaybackState();
    pixelUi.invalidate();
  };
  const onAudioPlaying = () => {
    S.audioStatus = 'ready';
    S.audioError = '';
    S.playing = true;
    updateMediaMetadata(currentTrack());
    updateMediaPlaybackState();
    updateMediaPosition();
    pixelUi.invalidate();
  };
  const onAudioPause = () => {
    if (S.audioStatus === 'loading' && S._wantPlay) return;
    S.playing = false;
    updateMediaPlaybackState();
    persistNow();
    pixelUi.invalidate();
  };
  const onAudioCanPlay = () => {
    if (S.audioStatus === 'loading' && !S._wantPlay) S.audioStatus = 'ready';
    pixelUi.invalidate();
  };
  const onAudioError = () => {
    if (destroyed || !audioEl || !audioEl.src) return;
    if (!audioCandidates.length) return;
    if (Number(audioEl.dataset?.candidate) !== audioCandidateIdx) return;
    const code = audioEl.error?.code;
    const msg = code === 4 ? '音源不可用（格式不支持或加载失败）'
      : code === 2 ? '网络连接中断'
      : '音频加载失败';
    failCurrentAudio(loadToken, audioAttempt, msg);
  };
  const onAudioEnded = () => {
    if (destroyed) return;
    if (S.mode === 1) {
      if (audioEl) { try { audioEl.currentTime = 0; } catch (_) { /* ignore */ } }
      playAudioNow();
    } else {
      nextTrack(true);
    }
  };

  if (audioEl) {
    audioEl.addEventListener('loadedmetadata', onAudioLoadedMetadata);
    audioEl.addEventListener('durationchange', onAudioDurationChange);
    audioEl.addEventListener('timeupdate', onAudioTimeUpdate);
    audioEl.addEventListener('play', onAudioPlay);
    audioEl.addEventListener('playing', onAudioPlaying);
    audioEl.addEventListener('pause', onAudioPause);
    audioEl.addEventListener('canplay', onAudioCanPlay);
    audioEl.addEventListener('error', onAudioError);
    audioEl.addEventListener('ended', onAudioEnded);
  }

  /* ================= IME / 键盘 ================= */

  pixelUi.attachIme({
    onChange: onSearchInput,
    onFocus: (focused) => { S.searchFocused = focused; pixelUi.invalidate(); },
    onBlur: () => { S.searchFocused = false; pixelUi.invalidate(); },
    onEnter: () => pixelUi.blurIme(),
  });

  setupMediaSession();

  const onPageHide = () => { persistNow(); };
  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') persistNow();
    if (fxAttached()) fx.resume();
  };

  const onKeyDown = (e) => {
    if (pixelUi.isImeFocused()) return;
    if (!e || !e.code) return;
    if (S.settingsOpen) {
      if (e.code === 'Escape' || e.code === 'ArrowLeft') {
        if (S.fxOpen) S.fxOpen = false;
        else S.settingsOpen = false;
        pixelUi.invalidate();
        return;
      }
    }
    if (e.code === 'Space') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      togglePlay();
    } else if (e.code === 'Escape' || e.code === 'ArrowLeft') {
      handleBack();
    } else if (e.code === 'ArrowRight' && S.screen === 'home') {
      setScreen('player');
    } else if (e.code === 'KeyF') {
      cycleFrameRate();
    }
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  /* ================= 启动 ================= */

  if (S.fxEnabled && fxSupported()) {
    if (!applyFxSettings()) {
      S.fxEnabled = false;
      persistNow();
    }
  }
  if (fxAttached()) ensureFxResumeTimer();
  pixelUi.mount({ update, view: buildView });
  applyLedSettings({}, { persist: false });
  if (autoStart) {
    pixelUi.start();
    refreshAccount();
    initAutoCache();
  }

  const app = {
    ui: pixelUi,
    vc,
    state: S,
    api: client,
    audio: audioEl,
    get currentTrack() { return currentTrack(); },
    actions: {
      playTrack,
      togglePlay,
      nextTrack,
      prevTrack,
      commitSeek,
      setProgressFromX,
      setProgressFraction,
      cycleQuality,
      cycleMode,
      toggleLike,
      setFrameRate,
      applyLedSettings,
      applyResolution,
      setScreen,
      openSettings,
      handleBack,
      refreshAccount,
      goLogin,
      startLogin,
      openFavorites,
      loadFavoriteFolders,
      openFavFolder,
      loadFavSongs,
      doLogout,
      clearSearch,
      onSearchInput,
      selectSearchResult,
      loadRanking,
      activateSetting,
      toggleAutoCache,
      cycleCacheLimit,
      clearAudioCacheAction,
      refreshCacheStats,
      initAutoCache,
      toggleFxEnabled,
      toggleLoudnessLeveling,
      cycleEqPreset,
      cycleFxBoost,
      resetFx,
    },
    update,
    view: buildView,
    draw,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopFxResumeTimer();
      fx.dispose();
      cancelLogin();
      loadToken++;
      searchToken++;
      avatarCache.clear();
      qrCache = { text: '', count: 0, rows: null };
      if (searchTimer) clearTimeout(searchTimer);
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('beforeunload', onPageHide);
      }
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (offNativeMedia) {
        offNativeMedia();
        offNativeMedia = null;
      }
      stopNativeMedia();
      if (hasMediaSession()) {
        try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } catch (_) { /* ignore */ }
      }
      if (audioEl) {
        audioEl.removeEventListener('loadedmetadata', onAudioLoadedMetadata);
        audioEl.removeEventListener('durationchange', onAudioDurationChange);
        audioEl.removeEventListener('timeupdate', onAudioTimeUpdate);
        audioEl.removeEventListener('play', onAudioPlay);
        audioEl.removeEventListener('playing', onAudioPlaying);
        audioEl.removeEventListener('pause', onAudioPause);
        audioEl.removeEventListener('canplay', onAudioCanPlay);
        audioEl.removeEventListener('error', onAudioError);
        audioEl.removeEventListener('ended', onAudioEnded);
        try { audioEl.pause(); } catch (_) { /* ignore */ }
        if (audioOwned && audioEl.parentNode) audioEl.parentNode.removeChild(audioEl);
      }
      if (ownsUi) pixelUi.dispose();
    },
  };
  return app;
}