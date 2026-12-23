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
  getIconRuns,
  fillRoundRect,
} from '../ui/index.js';
import * as defaultApi from '../bili/client.js';
import { syncNativeMedia, stopNativeMedia, onNativeMediaCommand, onNativeMediaSeek } from '../native/mediaBridge.js';
import { FRAME_RATES, BRIGHTNESS_STEPS, loadPrefs, savePrefs, normalizePrefs, restorePlayback } from '../state/persist.js';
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

const WHITE = '#ffffff';
const PINK = '#ff4fd8';
const CYAN = '#3fe7ff';
const GREEN = '#34f0b0';
const INV = '#1a60e8';
const TXT2 = '#b8dcff';
const TXT3 = '#8fc3ff';
const TRACK_OFF = '#cfe6ff';
const SB_COLOR = '#8ec2ff';

const MODE_LABELS = ['顺序', '单曲', '随机'];
/* 声明式布局常量：各页统一使用 8px 页边距与 6px 区块间距。 */
const PAGE_PAD = 8;
const HEADER_H = 28;
const PAGE_GAP = 6;
const SEARCH_BAR_H = 28;
const ROW_H = 38;
const ROW_GAP = 2;
const ROW_PITCH = ROW_H + ROW_GAP;
const FOLDER_H = 44;
const FOLDER_PITCH = FOLDER_H + ROW_GAP;
const FAV_FOOTER_H = 30;
const LOGIN_POLL_MS = 2000;
const LOGIN_TTL_SEC = 180;
const LEVEL_PATTERN = [
  [4, 9, 6], [7, 4, 10], [5, 10, 5], [9, 5, 8], [6, 8, 4], [8, 6, 9],
];
const PAL = {
  blue: {
    top: '#1a263f', mid: '#101a2e', bot: '#070b15',
    glow: '#6f8fff', glowA: 0.18, glowR: 0.72, gx: 0.32, gy: 0.16, vig: 0.34,
  },
  home: {
    top: '#19203a', mid: '#0f1528', bot: '#060913',
    glow: '#8b7cff', glowA: 0.14, glowR: 0.74, gx: 0.2, gy: 0.06, vig: 0.34,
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
  S.resolutionMode = saved.resolution;
  Object.assign(S.led, saved.led);
  let pendingRestore = saved.last;
  const ownsUi = !ui;
  const pixelUi = ui || new PixelUI(vc, { fps: S.frameRate });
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
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    const img = ensureAvatarImage(src);
    if (img) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, box.x, box.y, box.w, box.h);
    } else {
      ctx.fillStyle = '#ffd76a';
      ctx.fillRect(box.x, box.y, box.w, box.h);
      const runs = getIconRuns('user', Math.max(12, Math.round(box.w * 0.64)));
      if (runs) {
        const ix = Math.round(cx - runs.w / 2);
        const iy = Math.round(cy - runs.h / 2);
        ctx.fillStyle = '#1c46b8';
        for (const [row, start, len] of runs.runs) ctx.fillRect(ix + start, iy + row, len, 1);
      }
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
    ctx.fillStyle = '#0b1633';
    for (let y = 0; y < matrix.count; y++) {
      const row = matrix.rows[y];
      for (let x = 0; x < matrix.count; x++) {
        if (row.charCodeAt(x) === 49) {
          ctx.fillRect(ox + (x + quiet) * cell, oy + (y + quiet) * cell, cell, cell);
        }
      }
    }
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

  function setFrameRate(fps) {
    if (!FRAME_RATES.includes(fps)) return;
    S.frameRate = fps;
    pixelUi.setFps(fps);
    persistNow();
    pixelUi.invalidate();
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

  function pressIconButton({ id, name, size, color, pressedColor = INV, w, h, r, onTap, pressFill = WHITE }) {
    return Pressable({
      id, w, h, r, pressFill, onTap,
      children: ({ pressed }) => Icon({
        name, size, color: pressed ? pressedColor : color, align: 'center',
      }),
    });
  }

  function pageHeader(ui, title, right = '', backTo = 'home') {
    const children = [
      pressIconButton({
        id: 'home', name: 'back', size: 18, color: CYAN, pressedColor: INV,
        w: 28, h: 28, r: 14, onTap: () => setScreen(backTo),
      }),
      Text({
        text: title, size: 24, color: WHITE, align: 'center', shadow: '#0a2f9e',
        x: 0, right: 0, w: 'fill', alignY: 'center',
      }),
    ];
    if (right) {
      children.push(Text({
        text: right, size: 10, color: TXT2, align: 'right', right: 0, alignY: 'center',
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
    let title = '加载中…';
    let artist = '哔哩哔哩音乐源';
    if (tr) {
      title = tr.title;
      artist = tr.artist;
    } else if (!S.loadingRanking && S.rankingError) {
      title = '加载失败';
      artist = '轻点重试';
    } else if (!S.loadingRanking) {
      title = '暂无歌曲';
    }
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const cardW = w - PAGE_PAD * 2;
    const titleMax = Math.max(64, cardW - 20 - 44 - 30 - 16);
    const homeTitleSize = measureText(title, 24) <= titleMax ? 24 : 12;
    const shownTitle = fitText(title, homeTitleSize, titleMax);
    const shownArtist = fitText(artist, 10, titleMax);
    const qualityText = S.qualityLabel || ['64K', '132K', '192K'][S.qualityPref];
    const liked = tr ? S.liked.has(tr.bvid) : false;

    const loggedIn = !!S.account.isLogin;
    const accountW = Math.floor((cardW - PAGE_GAP) * 2 / 3);
    const accountTextMax = Math.max(48, accountW - 16);
    const unameShown = fitText(loggedIn ? (S.account.uname || 'B站用户') : '未登录', 12, accountTextMax);
    const accountSub = loggedIn ? 'B站账号' : '点击登录 B 站';
    const accountTap = loggedIn ? () => setScreen('account') : () => goLogin('home');
    const favSub = loggedIn
      ? (S.fav.folders.length ? `${S.fav.folders.length} 个收藏夹` : 'B站收藏夹')
      : '登录后查看';

    const nowTap = () => {
      if (!S.tracks.length && S.rankingError) loadRanking();
      else setScreen('player');
    };

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        Row({
          w: 'fill', h: 26, align: 'center', gap: 6,
          children: [
            Icon({ name: 'ring13', size: 13, color: GREEN }),
            Icon({ name: 'speaker', size: 14, color: WHITE }),
            Spacer({ flex: 1 }),
            Pressable({
              id: 'settings', w: 36, h: 22, r: 5,
              stroke: '#a8d8ff', strokeWidth: 1,
              pressFill: WHITE, pressStroke: '#ffffff',
              onTap: openSettings,
              children: ({ pressed }) => Text({
                text: '设置', size: 10, color: pressed ? INV : WHITE, align: 'center',
              }),
            }),
            Text({ text: clock, size: 10, color: WHITE, align: 'right' }),
          ],
        }),
        Column({
          flex: 1, w: 'fill', gap: PAGE_GAP,
          children: [
            Row({
              flex: 11, w: 'fill', gap: PAGE_GAP,
              children: [
                Pressable({
                  id: 'account', flex: 2, r: 10, fill: '#5c8dff', fill2: '#254fc9',
                  onTap: accountTap,
                  children: () => Column({
                    w: 'fill', h: 'fill', padding: 8, align: 'center', justify: 'center', gap: 6,
                    children: [
                      avatarNode(48, loggedIn ? S.account.faceData : ''),
                      Text({ text: unameShown, size: 12, color: WHITE, align: 'center' }),
                      Text({ text: accountSub, size: 10, color: '#d7e6ff', align: 'center', maxWidth: accountTextMax }),
                    ],
                  }),
                }),
                Column({
                  flex: 1, gap: PAGE_GAP,
                  children: [
                    Pressable({
                      id: 'search', flex: 1, r: 10, fill: '#f4fbff', fill2: '#cbe8ff',
                      onTap: () => setScreen('search'),
                      children: () => Column({
                        w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 4,
                        children: [
                          Icon({ name: 'search', size: 26, color: '#1a6fe0' }),
                          Text({ text: '搜索歌曲', size: 12, color: '#1a6fe0', align: 'center' }),
                        ],
                      }),
                    }),
                    Pressable({
                      id: 'favorites', flex: 1, r: 10, fill: '#ffa3c0', fill2: '#ff5c88',
                      onTap: openFavorites,
                      children: () => Column({
                        w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 3,
                        children: [
                          Icon({ name: 'star', size: 24, color: WHITE }),
                          Text({ text: '收藏夹', size: 12, color: WHITE, align: 'center' }),
                          Text({ text: favSub, size: 10, color: '#fff0f5', align: 'center', maxWidth: 66 }),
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
                  flex: 2, r: 10, fill: '#2fe4ff', fill2: '#00b4f2',
                  onTap: () => setScreen('list'),
                  children: () => Column({
                    w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 8,
                    children: [
                      Icon({ name: 'listCircle', size: 48, color: WHITE }),
                      Text({ text: '播放列表', size: 12, color: WHITE, align: 'center' }),
                    ],
                  }),
                }),
                Column({
                  flex: 1, gap: PAGE_GAP,
                  children: [
                    Pressable({
                      flex: 1, r: 10, fill: '#ffe46e', fill2: '#f2c23a', onTap: cycleMode,
                      children: () => Column({
                        w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 4,
                        children: [
                          Text({ text: '播放模式', size: 10, color: '#6b4500', align: 'center' }),
                          Text({ text: MODE_LABELS[S.mode], size: 12, color: '#3a2500', align: 'center' }),
                        ],
                      }),
                    }),
                    Pressable({
                      flex: 1, r: 10, fill: '#a6d6ff', fill2: '#6aa8f6', onTap: cycleQuality,
                      children: () => Column({
                        w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 4,
                        children: [
                          Text({ text: '音质', size: 10, color: '#154a9c', align: 'center' }),
                          Text({ text: qualityText, size: 12, color: '#0a2f6e', align: 'center' }),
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
          id: 'now-playing', w: 'fill', h: 118, r: 10, fill: '#ffb448', fill2: '#ff8417', onTap: nowTap,
          children: () => Column({
            w: 'fill', h: 'fill', padding: { l: 10, r: 10, t: 8, b: 6 }, gap: 4,
            children: [
              Row({
                flex: 1, w: 'fill', align: 'center', gap: 8,
                children: [
                  Stack({
                    w: 44, h: 44, fill: '#ffcb78', r: 22,
                    children: [Icon({ name: 'note', size: 26, color: WHITE, align: 'center' })],
                  }),
                  Column({
                    flex: 1, gap: 1,
                    children: [
                      Text({ text: '正在播放', size: 10, color: '#6e3400' }),
                      Text({ text: shownTitle, size: homeTitleSize, color: WHITE, maxWidth: titleMax, shadow: '#b84e00' }),
                      Text({ text: shownArtist, size: 10, color: '#6e3400', maxWidth: titleMax }),
                    ],
                  }),
                  Pressable({
                    id: 'like', w: 30, h: 30, r: 15, pressFill: WHITE, onTap: toggleLike,
                    children: ({ pressed }) => Icon({
                      name: liked ? 'heart_fill' : 'heart', size: 20,
                      color: pressed ? '#ff9a2e' : WHITE, align: 'center',
                    }),
                  }),
                ],
              }),
              Row({
                w: 'fill', h: 34, align: 'center', justify: 'center', gap: 14,
                children: [
                  pressIconButton({
                    id: 'prev', name: 'prev', size: 23, color: WHITE, pressedColor: '#ff8417',
                    w: 30, h: 30, r: 15, onTap: prevTrack,
                  }),
                  pressIconButton({
                    id: 'toggle', name: S.playing ? 'pause' : 'play', size: 30, color: WHITE, pressedColor: '#ff8417',
                    w: 34, h: 34, r: 17, onTap: togglePlay,
                  }),
                  pressIconButton({
                    id: 'next', name: 'next', size: 23, color: WHITE, pressedColor: '#ff8417',
                    w: 30, h: 30, r: 15, onTap: () => nextTrack(false),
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
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const lyricMax = Math.max(120, w - PAGE_PAD * 2 - 16);
    const titleMax = Math.max(80, w - PAGE_PAD * 2 - 32 - 16 - 8);
    const titleSize = measureText(title, 24) <= titleMax ? 24 : 12;
    const counter = hasTrack
      ? String(S.cur + 1).padStart(4, '0') + '/' + String(S.tracks.length).padStart(4, '0')
      : '----/----';
    const pct = dur > 0 ? clamp(pos / dur, 0, 1) : 0;
    const liked = tr ? S.liked.has(tr.bvid) : false;

    /* 歌词区：按当前歌词索引做平滑浮动，居中偏移量由 Stack 的 dy 控制 */
    const lyricChildren = [];
    if (S.audioStatus === 'error' && hasTrack) {
      const lines = wrapLines(S.audioError || '音频加载失败', 12, 3);
      const mid = Math.floor(lines.length / 2);
      lines.forEach((line, i) => {
        const first = i === 0;
        lyricChildren.push(Text({
          text: line, size: first ? 12 : 10, color: first ? PINK : WHITE,
          align: 'center', maxWidth: lyricMax,
          shadow: first ? '#5a1170' : null,
          alignX: 'center', alignY: 'center', dy: (i - mid) * 18,
        }));
      });
    } else if (S.audioStatus === 'loading' && hasTrack) {
      lyricChildren.push(Text({
        text: S.playing || S._wantPlay ? '正在连接哔哩哔哩音源…' : '正在准备音频…',
        size: 10, color: WHITE, align: 'center', alignX: 'center', alignY: 'center',
      }));
    } else if (S.lyrics && S.lyrics.length) {
      const hi = Math.round(S.lyricFloat);
      for (let i = hi - 1; i <= hi + 1; i++) {
        if (i < 0 || i >= S.lyrics.length) continue;
        const cur = i === hi;
        lyricChildren.push(Text({
          text: S.lyrics[i].s, size: 12, color: cur ? PINK : WHITE,
          align: 'center', maxWidth: lyricMax,
          shadow: cur ? '#5a1170' : null,
          alignX: 'center', alignY: 'center',
          dy: Math.round((i - S.lyricFloat) * 62),
        }));
      }
    } else if (!hasTrack) {
      const msg = S.loadingRanking ? '正在加载音乐区榜单…' : (S.rankingError ? '音乐源连接失败' : '暂无歌曲');
      lyricChildren.push(Text({
        text: msg, size: 12, color: WHITE, align: 'center', maxWidth: lyricMax,
        alignX: 'center', alignY: 'center', dy: -8,
      }));
      if (S.rankingError) {
        lyricChildren.push(Text({
          text: '轻点播放键重试', size: 10, color: TXT2, align: 'center',
          alignX: 'center', alignY: 'center', dy: 12,
        }));
      }
    } else {
      lyricChildren.push(Text({
        text: '暂无歌词', size: 12, color: PINK, align: 'center', shadow: '#5a1170',
        alignX: 'center', alignY: 'center', dy: -8,
      }));
      lyricChildren.push(Text({
        text: 'B 站视频未提供字幕', size: 10, color: WHITE, align: 'center',
        alignX: 'center', alignY: 'center', dy: 12,
      }));
    }

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        Stack({
          w: 'fill', h: HEADER_H,
          children: [
            pressIconButton({
              id: 'home', name: 'back', size: 18, color: CYAN, pressedColor: INV,
              w: 28, h: 28, r: 14, onTap: () => setScreen('home'),
            }),
            Text({
              text: counter, size: 10, color: WHITE, align: 'center',
              x: 0, right: 0, w: 'fill', alignY: 'center',
            }),
            Icon({ name: 'battery', size: 17, color: WHITE, right: 0, alignY: 'center' }),
          ],
        }),
        Stack({ flex: 1, w: 'fill', children: lyricChildren }),
        Row({
          w: 'fill', h: 36, align: 'center', gap: 4,
          children: [
            pressIconButton({
              id: 'like', name: liked ? 'heart_fill' : 'heart', size: 22, color: WHITE, pressedColor: INV,
              w: 32, h: 32, r: 16, onTap: toggleLike,
            }),
            Text({
              text: title, size: titleSize, color: WHITE, align: 'center',
              maxWidth: titleMax, shadow: '#0a2f9e', flex: 1,
            }),
            Text({ text: 'AB', size: 10, color: WHITE, align: 'right', w: 16 }),
          ],
        }),
        Stack({
          w: 'fill', h: 42,
          children: [
            Column({
              w: 'fill', h: 'fill', justify: 'center', gap: 4,
              children: [
                Row({
                  w: 'fill', h: 12, align: 'center', justify: 'between',
                  children: [
                    Text({ text: fmtHMS(pos), size: 10, color: WHITE }),
                    Text({ text: fmtHMS(dur), size: 10, color: WHITE, align: 'right' }),
                  ],
                }),
                Custom({
                  w: 'fill', h: 18,
                  draw: (ctx, _ui, box) => {
                    const cy = Math.round(box.y + box.h / 2);
                    fillRoundRect(ctx, box.x, cy - 1, box.w, 2, 0, TRACK_OFF);
                    const tx = Math.round(box.x + box.w * pct);
                    if (tx > box.x + 1) fillRoundRect(ctx, box.x, cy - 1, tx - box.x, 2, 0, CYAN);
                    const runs = getIconRuns('knob9', 9);
                    if (runs) {
                      const ix = Math.round(tx - runs.w / 2);
                      const iy = Math.round(cy - runs.h / 2);
                      ctx.fillStyle = WHITE;
                      for (const [row, start, len] of runs.runs) ctx.fillRect(ix + start, iy + row, len, 1);
                    }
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
          w: 'fill', h: 54, align: 'center', justify: 'center', gap: 4,
          children: [
            pressIconButton({
              id: 'shuffle', name: 'shuffle', size: 20, color: S.mode === 2 ? CYAN : WHITE,
              w: 36, h: 36, r: 18, onTap: cycleMode,
            }),
            pressIconButton({
              id: 'prev', name: 'prev', size: 30, color: WHITE, pressedColor: INV,
              w: 44, h: 44, r: 22, onTap: prevTrack,
            }),
            pressIconButton({
              id: 'toggle', name: S.playing ? 'pause' : 'play', size: 44, color: WHITE, pressedColor: INV,
              w: 54, h: 54, r: 27, onTap: togglePlay,
            }),
            pressIconButton({
              id: 'next', name: 'next', size: 30, color: WHITE, pressedColor: INV,
              w: 44, h: 44, r: 22, onTap: () => nextTrack(false),
            }),
            pressIconButton({
              id: 'playlist', name: 'playlist', size: 20, color: WHITE, pressedColor: INV,
              w: 36, h: 36, r: 18, onTap: () => setScreen('list'),
            }),
          ],
        }),
      ],
    });
  }

  /* ---------- 设置浮层 ---------- */

  function settingsRows() {
    const rows = [
      { label: '刷新帧率', value: S.frameRate + ' 帧', action: 'setting-fps' },
      { label: '虚拟屏比例', value: resolutionDisplay(S.resolutionMode), action: 'setting-resolution' },
      { label: '灯珠泛光', value: S.led.bloom ? '开' : '关', action: 'setting-bloom' },
      { label: '盖板玻璃', value: S.led.glass ? '开' : '关', action: 'setting-glass' },
      { label: '屏幕亮度', value: Math.round(S.led.brightness * 100) + '%', action: 'setting-bright' },
      { label: '灯珠余辉', value: S.led.ghosting ? '开' : '关', action: 'setting-ghost' },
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
      const idx = FRAME_RATES.indexOf(S.frameRate);
      setFrameRate(FRAME_RATES[(idx + 1) % FRAME_RATES.length]);
    } else if (action === 'setting-resolution') {
      const idx = RESOLUTION_MODES.indexOf(S.resolutionMode);
      applyResolution(RESOLUTION_MODES[(idx + 1) % RESOLUTION_MODES.length]);
    } else if (action === 'setting-bloom') {
      applyLedSettings({ bloom: !S.led.bloom });
    } else if (action === 'setting-glass') {
      applyLedSettings({ glass: !S.led.glass });
    } else if (action === 'setting-bright') {
      const idx = BRIGHTNESS_STEPS.indexOf(S.led.brightness);
      applyLedSettings({ brightness: BRIGHTNESS_STEPS[(idx + 1) % BRIGHTNESS_STEPS.length] });
    } else if (action === 'setting-ghost') {
      applyLedSettings({ ghosting: !S.led.ghosting });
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

  function lyricDiagNode() {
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
    if (!tr && !S.lyricSource) return Box({ w: 'fill', h: 1, fill: '#0c2a7e' });
    return Column({
      w: 'fill', padding: { l: 6, r: 6, t: 4, b: 5 }, gap: 1,
      children: [
        Box({ w: 'fill', h: 1, fill: '#0c2a7e' }),
        Text({ text: fitText(sourceText, 10, Math.max(60, ((pixelUi && pixelUi.width) || 256) - 36)), size: 10, color: CYAN }),
        Text({ text: fitText(idText, 10, Math.max(60, ((pixelUi && pixelUi.width) || 256) - 36)), size: 10, color: TXT2 }),
      ],
    });
  }

  function settingsView(ui) {
    const rows = settingsRows();
    const rowNodes = [];
    rows.forEach((r, idx) => {
      rowNodes.push(Pressable({
        id: r.action, w: 'fill', h: 32, r: 4, pressFill: WHITE,
        padding: { l: 6, r: 6 },
        onTap: () => activateSetting(r.action),
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center',
          children: [
            Text({ text: r.label, size: 12, color: pressed ? INV : WHITE, flex: 1 }),
            Text({ text: r.value, size: 12, color: pressed ? INV : CYAN, align: 'right' }),
          ],
        }),
      }));
      if (idx < rows.length - 1) {
        rowNodes.push(Box({ w: 'fill', h: 1, fill: '#2f63cc' }));
      }
    });

    return Stack({
      w: 'fill', h: 'fill',
      children: [
        Pressable({
          id: 'settings-close', x: 0, y: 0, w: 'fill', h: 'fill',
          onTap: () => { S.settingsOpen = false; pixelUi.invalidate(); },
        }),
        Pressable({
          id: 'settings-panel', x: 12, right: 12, w: 'fill', alignY: 'center',
          r: 6, fill: '#2a62d8', fill2: '#12328e', stroke: '#a8d8ff', strokeWidth: 1,
          children: [
            Column({
              w: 'fill',
              children: [
                Stack({
                  w: 'fill', h: 36, fill: '#5a9cf8', fill2: '#2f6ee0', r: 5,
                  children: [
                    Text({
                      text: '设置', size: 24, color: WHITE, align: 'center', shadow: '#0a2f9e',
                      x: 0, right: 0, w: 'fill', alignY: 'center',
                    }),
                  ],
                }),
                Box({ w: 'fill', h: 1, fill: '#0c2a7e' }),
                Column({
                  w: 'fill', padding: { l: 6, r: 6, t: 2, b: 6 }, gap: 0,
                  children: rowNodes,
                }),
                lyricDiagNode(),
              ],
            }),
          ],
        }),
      ],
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
    const rows = fxRows();
    const rowNodes = [];
    rows.forEach((r, idx) => {
      rowNodes.push(Pressable({
        id: r.action, w: 'fill', h: 32, r: 4, pressFill: WHITE,
        padding: { l: 6, r: 6 },
        onTap: () => activateSetting(r.action),
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center',
          children: [
            Text({ text: r.label, size: 12, color: pressed ? INV : WHITE, flex: 1 }),
            Text({ text: r.value, size: 12, color: pressed ? INV : CYAN, align: 'right' }),
          ],
        }),
      }));
      if (idx < rows.length - 1) {
        rowNodes.push(Box({ w: 'fill', h: 1, fill: '#2f63cc' }));
      }
    });
    const note = !S.fxEnabled
      ? '开启后可调均衡预设、响度均衡与音量增强'
      : (S.loudnessLeveling ? '自动响度均衡已开启，会平滑拉平歌曲大小声' : '自动响度均衡已关闭，按原始响度播放');
    const width = (pixelUi && pixelUi.width) || (vc && vc.width) || 256;
    return Stack({
      w: 'fill', h: 'fill',
      children: [
        Pressable({
          id: 'fx-close', x: 0, y: 0, w: 'fill', h: 'fill',
          onTap: () => { S.fxOpen = false; S.settingsOpen = false; pixelUi.invalidate(); },
        }),
        Pressable({
          id: 'fx-panel', x: 12, right: 12, w: 'fill', alignY: 'center',
          r: 6, fill: '#2a62d8', fill2: '#12328e', stroke: '#a8d8ff', strokeWidth: 1,
          children: [
            Column({
              w: 'fill',
              children: [
                Stack({
                  w: 'fill', h: 36, fill: '#5a9cf8', fill2: '#2f6ee0', r: 5,
                  children: [
                    Text({
                      text: '声场均衡', size: 24, color: WHITE, align: 'center', shadow: '#0a2f9e',
                      x: 0, right: 0, w: 'fill', alignY: 'center',
                    }),
                  ],
                }),
                Box({ w: 'fill', h: 1, fill: '#0c2a7e' }),
                Column({
                  w: 'fill', padding: { l: 6, r: 6, t: 2, b: 2 }, gap: 0,
                  children: rowNodes,
                }),
                Box({ w: 'fill', h: 1, fill: '#2f63cc' }),
                Column({
                  w: 'fill', padding: { l: 6, r: 6, t: 4, b: 6 },
                  children: [
                    Text({
                      text: fitText(note, 10, Math.max(60, width - 48)),
                      size: 10, color: TXT2, align: 'center',
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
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
      w: 'fill', h: ROW_H, align: 'center', padding: { l: 4, r: 6 }, gap: 4, r: 6,
      fill: playing ? '#3f8cff' : null,
      fill2: playing ? '#2c74f0' : null,
      children: [
        Stack({
          w: 20, h: ROW_H,
          children: [
            showLevels
              ? Levels({ heights: LEVEL_PATTERN[f], color: CYAN, align: 'center' })
              : Text({
                text: String(i + 1).padStart(2, '0'), size: 10,
                color: playing ? CYAN : TXT2, align: 'center',
              }),
          ],
        }),
        Column({
          flex: 1, gap: 1,
          children: [
            Text({ text: tr.title, size: 12, color: WHITE, maxWidth: Math.max(40, colW) }),
            Text({ text: tr.artist, size: 10, color: TXT2, maxWidth: Math.max(40, colW - 20) }),
          ],
        }),
        Text({ text: fmtMS((tr.duration || 0) * 1000), size: 10, color: '#d9edff', align: 'right', w: 32 }),
      ],
    });
  }

  function listView(ui, now) {
    const right = S.loadingRanking && !S.tracks.length ? '加载中' : '共' + S.tracks.length + '首';
    const header = pageHeader(ui, '播放列表', right);
    if (!S.tracks.length) {
      const msg = S.loadingRanking ? '正在加载音乐区榜单…' : (S.rankingError ? '音乐源连接失败' : '还没有歌曲');
      const emptyChildren = [
        Text({ text: msg, size: 12, color: WHITE, align: 'center', maxWidth: Math.max(120, (pixelUi.width || vc.width) - 32), alignX: 'center', alignY: 'center', dy: -8 }),
      ];
      if (S.rankingError) {
        emptyChildren.push(Text({ text: '轻点返回首页重试', size: 10, color: TXT2, align: 'center', alignX: 'center', alignY: 'center', dy: 12 }));
      }
      return Column({
        w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
        children: [header, Stack({ flex: 1, w: 'fill', children: emptyChildren })],
      });
    }
    const sc = S.scroll.list;
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const colW = Math.max(60, w - PAGE_PAD * 2 - 8 - 10 - 20 - 8 - 32);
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
          flex: 1, w: 'fill', padding: { l: 4, r: 4 }, gap: ROW_GAP,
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
    const fieldInnerW = w - PAGE_PAD * 2 - 12;
    const textMax = Math.max(80, fieldInnerW - 14 - 24 - 18);
    const q = S.query;
    const blink = S.searchFocused && (now % 1100) < 620;
    const shownQ = q ? fitText(q, 12, textMax) : '';
    const showCursor = blink && (!q || measureText(shownQ, 12) < textMax - 2);

    const inputChildren = [];
    if (q) {
      inputChildren.push(Text({ text: q, size: 12, color: WHITE, maxWidth: textMax }));
      if (showCursor) inputChildren.push(Box({ w: 1, h: 16, fill: WHITE }));
    } else {
      if (showCursor) inputChildren.push(Box({ w: 1, h: 16, fill: WHITE }));
      inputChildren.push(Text({ text: '搜索歌名或歌手', size: 12, color: '#9cc9ff' }));
    }

    const fieldChildren = [
      Icon({ name: 'search', size: 14, color: WHITE }),
      Pressable({
        id: 'search-input', ime: true, flex: 1, h: 'fill',
        onTap: () => pixelUi.focusIme(),
        children: () => Row({
          w: 'fill', h: 'fill', align: 'center', gap: 1,
          children: inputChildren,
        }),
      }),
    ];
    if (q) {
      fieldChildren.push(Pressable({
        id: 'clear', w: 24, h: 28, r: 12, onTap: clearSearch,
        children: ({ pressed }) => Icon({
          name: 'close', size: 14, color: pressed ? CYAN : WHITE, align: 'center',
        }),
      }));
    }

    const field = Pressable({
      id: 'search-field', w: 'fill', h: SEARCH_BAR_H, r: 14,
      fill: '#154dd2', fill2: '#1a5be2', stroke: '#9fd4ff', strokeWidth: 1,
      padding: { l: 8, r: 4 },
      onTap: () => pixelUi.focusIme(),
      children: () => Row({ w: 'fill', h: 'fill', align: 'center', gap: 6, children: fieldChildren }),
    });

    const body = [];
    if (!q || !q.trim()) {
      body.push(Text({ text: '输入歌名或歌手名', size: 10, color: TXT2, align: 'center', alignX: 'center', alignY: 'center', dy: -8 }));
      body.push(Text({ text: '从哔哩哔哩音乐源搜索', size: 10, color: TXT3, align: 'center', alignX: 'center', alignY: 'center', dy: 10 }));
    } else if (S.searching) {
      body.push(Text({ text: '正在搜索哔哩哔哩音乐…', size: 10, color: TXT2, align: 'center', alignX: 'center', alignY: 'center' }));
    } else if (S.searchError) {
      const msgMax = Math.max(120, w - PAGE_PAD * 2 - 16);
      body.push(Text({ text: '搜索失败，请检查网络后重试', size: 10, color: PINK, align: 'center', maxWidth: msgMax, alignX: 'center', alignY: 'center', dy: -8 }));
      body.push(Text({ text: S.searchError, size: 10, color: TXT3, align: 'center', maxWidth: msgMax, alignX: 'center', alignY: 'center', dy: 10 }));
    } else if (!S.searchResults.length) {
      body.push(Text({ text: '没有找到相关歌曲', size: 10, color: TXT2, align: 'center', alignX: 'center', alignY: 'center' }));
    } else {
      const sc = clampScroll('search');
      const colW = Math.max(60, w - PAGE_PAD * 2 - 8 - 10 - 4 - 32);
      const rows = S.searchResults.map((tr) => Row({
        w: 'fill', h: ROW_H, align: 'center', padding: { l: 4, r: 6 }, gap: 4,
        children: [
          Column({
            flex: 1, gap: 1,
            children: [
              Text({ text: tr.title, size: 12, color: WHITE, maxWidth: Math.max(40, colW) }),
              Text({ text: tr.artist, size: 10, color: TXT2, maxWidth: Math.max(40, colW - 20) }),
            ],
          }),
          Text({ text: fmtMS((tr.duration || 0) * 1000), size: 10, color: '#d9edff', align: 'right', w: 32 }),
        ],
      }));
      const onTapRow = (y) => {
        const sc2 = clampScroll('search');
        const idx = Math.floor((y + sc2.offset) / ROW_PITCH);
        if (idx >= 0 && idx < S.searchResults.length) selectSearchResult(idx);
      };
      body.push(ScrollView({
        flex: 1, w: 'fill', padding: { l: 4, r: 4 }, gap: ROW_GAP,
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
    const qrSize = Math.max(120, Math.min(200, w - 56));
    const msgMax = Math.max(120, w - PAGE_PAD * 2 - 24);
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
          text: '二维码渲染失败', size: 10, color: '#12327a', align: 'center',
          alignX: 'center', alignY: 'center',
        }));
      }
      if (st.status === 'scanned') {
        stackChildren.push(Box({ x: 0, y: 0, w: qrSize, h: qrSize, r: 6, fill: '#071226', alpha: 0.78 }));
        stackChildren.push(Text({
          text: '已扫码', size: 12, color: WHITE, align: 'center',
          alignX: 'center', alignY: 'center', dy: -8,
        }));
        stackChildren.push(Text({
          text: '请在手机上确认', size: 10, color: CYAN, align: 'center',
          alignX: 'center', alignY: 'center', dy: 10,
        }));
      }
      area = Stack({ w: qrSize, h: qrSize, fill: '#f7fbff', r: 6, children: stackChildren });
      statusText = st.status === 'scanned' ? '已扫码，请在手机上确认' : '请使用 B站 App 扫码登录';
      subText = st.status === 'scanned' ? '确认后自动登录' : `B站 App → 我的 → 扫一扫 · 有效期 ${mm}:${ss}`;
    } else if (st.status === 'success') {
      area = Stack({
        w: qrSize, h: qrSize, fill: '#e6fff4', r: 6,
        children: [
          Stack({
            w: 56, h: 56, fill: '#22b978', r: 28, alignX: 'center', alignY: 'center',
            children: [Icon({ name: 'user', size: 30, color: WHITE, align: 'center' })],
          }),
        ],
      });
      statusText = '登录成功';
      subText = '正在同步账号信息…';
    } else if (st.status === 'loading') {
      area = Stack({
        w: qrSize, h: qrSize, fill: '#e4f0ff', r: 6,
        children: [
          Column({
            w: 'fill', align: 'center', alignX: 'center', alignY: 'center', gap: 8,
            children: [
              Icon({ name: 'refresh', size: 30, color: '#1a6fe0' }),
              Text({ text: '正在获取二维码…', size: 10, color: '#12327a', align: 'center' }),
            ],
          }),
        ],
      });
      statusText = '正在获取登录二维码';
      subText = '请稍候';
    } else if (st.status === 'expired') {
      area = Stack({
        w: qrSize, h: qrSize, fill: '#fff1e0', r: 6,
        children: [
          Column({
            w: 'fill', align: 'center', alignX: 'center', alignY: 'center', gap: 8,
            children: [
              Icon({ name: 'refresh', size: 30, color: '#c46a00' }),
              Text({ text: '二维码已过期', size: 12, color: '#6e3400', align: 'center' }),
              Text({ text: '轻点下方按钮刷新', size: 10, color: '#8a5a20', align: 'center' }),
            ],
          }),
        ],
      });
      statusText = '二维码已过期';
      subText = '刷新后重新使用 B站 App 扫码';
    } else {
      const errMsg = st.status === 'error' ? (st.error || '生成二维码失败，请检查网络后重试') : '生成二维码失败，请检查网络后重试';
      area = Stack({
        w: qrSize, h: qrSize, fill: '#ffe8ef', r: 6,
        children: [
          Column({
            w: 'fill', padding: 10, align: 'center', alignX: 'center', alignY: 'center', gap: 6,
            children: [
              Icon({ name: 'refresh', size: 28, color: '#c22b58' }),
              Text({ text: '生成二维码失败', size: 12, color: '#7a1b38', align: 'center' }),
              Text({ text: fitText(errMsg, 10, msgMax - 20), size: 10, color: '#7a4054', align: 'center' }),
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
          flex: 1, w: 'fill', fill: '#eef6ff', fill2: '#cfe3ff', r: 10,
          children: [
            Column({
              w: 'fill', h: 'fill', padding: 12, align: 'center', justify: 'center', gap: 8,
              children: [
                area,
                Text({ text: statusText, size: 12, color: '#12327a', align: 'center', maxWidth: msgMax }),
                Text({ text: subText, size: 10, color: '#45619c', align: 'center', maxWidth: msgMax }),
              ],
            }),
          ],
        }),
        Pressable({
          id: 'login-refresh', w: 'fill', h: 30, r: 6,
          fill: '#2d6be8', fill2: '#1541a6', pressFill: WHITE,
          onTap: () => startLogin(),
          children: ({ pressed }) => Row({
            w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
            children: [
              Icon({ name: 'refresh', size: 14, color: pressed ? INV : WHITE }),
              Text({ text: '刷新二维码', size: 12, color: pressed ? INV : WHITE }),
            ],
          }),
        }),
      ],
    });
  }

  /* ---------- 账号页（沿用旧版 Mine 的登录信息与退出） ---------- */

  function accountView(ui) {
    const loggedIn = !!S.account.isLogin;
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const nameMax = Math.max(96, w - PAGE_PAD * 2 - 32);
    const nameShown = loggedIn ? fitText(S.account.uname || 'B站用户', 24, nameMax) : '未登录';

    const actions = [];
    if (loggedIn) {
      actions.push(Pressable({
        id: 'account-fav', w: 'fill', h: 36, r: 8,
        fill: '#ffa3c0', fill2: '#ff5c88', pressFill: WHITE, onTap: openFavorites,
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
          children: [
            Icon({ name: 'star', size: 16, color: pressed ? '#ff5c88' : WHITE }),
            Text({ text: 'B站收藏夹', size: 12, color: pressed ? '#ff5c88' : WHITE }),
          ],
        }),
      }));
      actions.push(Pressable({
        id: 'account-logout', w: 'fill', h: 36, r: 8,
        fill: '#2d6be8', fill2: '#1541a6', stroke: '#9fd4ff', strokeWidth: 1,
        pressFill: WHITE, pressStroke: '#ffffff', onTap: doLogout,
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
          children: [
            Icon({ name: 'logout', size: 15, color: pressed ? INV : WHITE }),
            Text({ text: '退出登录', size: 12, color: pressed ? INV : WHITE }),
          ],
        }),
      }));
    } else {
      actions.push(Pressable({
        id: 'account-login', w: 'fill', h: 36, r: 8,
        fill: '#2d6be8', fill2: '#1541a6', pressFill: WHITE, onTap: () => goLogin('account'),
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
          children: [
            Icon({ name: 'user', size: 15, color: pressed ? INV : WHITE }),
            Text({ text: '登录 B 站账号', size: 12, color: pressed ? INV : WHITE }),
          ],
        }),
      }));
    }

    return Column({
      w: 'fill', h: 'fill', padding: PAGE_PAD, gap: PAGE_GAP,
      children: [
        pageHeader(ui, '我的账号'),
        Stack({
          flex: 1, w: 'fill', fill: '#1b439f', fill2: '#0f2668', r: 10,
          children: [
            Column({
              w: 'fill', h: 'fill', padding: 12, align: 'center', justify: 'center', gap: 8,
              children: [
                avatarNode(64, loggedIn ? S.account.faceData : ''),
                Text({ text: nameShown, size: loggedIn ? 24 : 12, color: WHITE, align: 'center', maxWidth: nameMax }),
                Text({
                  text: loggedIn ? `UID ${S.account.mid}` : '登录后可同步头像与收藏夹',
                  size: 10, color: TXT2, align: 'center', maxWidth: nameMax,
                }),
              ],
            }),
          ],
        }),
        ...actions,
      ],
    });
  }

  /* ---------- B站收藏夹：文件夹列表 ---------- */

  function favoritesView(ui) {
    const st = S.fav;
    const w = (pixelUi && pixelUi.width) || vc.width || 256;
    const msgMax = Math.max(120, w - PAGE_PAD * 2 - 24);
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
                w: 'fill', align: 'center', alignX: 'center', alignY: 'center', gap: 10,
                children: [
                  Icon({ name: 'star', size: 32, color: PINK }),
                  Text({ text: '需要登录 B站账号', size: 12, color: WHITE, align: 'center' }),
                  Pressable({
                    id: 'fav-login', w: 96, h: 30, r: 6,
                    fill: '#2d6be8', fill2: '#1541a6', pressFill: WHITE,
                    onTap: () => goLogin('favorites'),
                    children: ({ pressed }) => Text({
                      text: '去登录', size: 12, color: pressed ? INV : WHITE, align: 'center',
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
                  Levels({ heights: [4, 9, 6], color: CYAN, w: 8, h: 10 }),
                  Text({ text: '正在加载收藏夹…', size: 10, color: TXT2, align: 'center' }),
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
                  Icon({ name: 'star', size: 30, color: PINK }),
                  Text({ text: '看不到收藏夹', size: 12, color: WHITE, align: 'center' }),
                  Text({ text: fitText(st.error, 10, msgMax), size: 10, color: TXT2, align: 'center', maxWidth: msgMax }),
                  Pressable({
                    id: 'fav-retry', w: 96, h: 30, r: 6,
                    fill: '#2d6be8', fill2: '#1541a6', pressFill: WHITE,
                    onTap: () => loadFavoriteFolders(),
                    children: ({ pressed }) => Row({
                      w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 5,
                      children: [
                        Icon({ name: 'refresh', size: 13, color: pressed ? INV : WHITE }),
                        Text({ text: '重试', size: 12, color: pressed ? INV : WHITE }),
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
                  Icon({ name: 'star', size: 30, color: '#ffd76a' }),
                  Text({ text: '还没有收藏夹', size: 12, color: WHITE, align: 'center' }),
                  Text({ text: '在 B站里收藏视频后，这里会出现对应的收藏夹', size: 10, color: TXT2, align: 'center', maxWidth: msgMax }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    const sc = clampScroll('favFolders');
    const colW = Math.max(50, w - PAGE_PAD * 2 - 8 - 12 - 18 - 14);
    const rows = st.folders.map((f) => Row({
      w: 'fill', h: FOLDER_H, align: 'center', padding: { l: 6, r: 6 }, gap: 6, r: 6,
      fill: '#1b439f', fill2: '#12307a',
      children: [
        Icon({ name: 'star', size: 18, color: '#ffd76a' }),
        Column({
          flex: 1, gap: 1,
          children: [
            Text({ text: f.title, size: 12, color: WHITE, maxWidth: colW }),
            Text({ text: `${f.mediaCount} 个视频${f.private ? ' · 私密' : ''}`, size: 10, color: TXT2, maxWidth: colW }),
          ],
        }),
        Icon({ name: 'chevron', size: 14, color: TXT2 }),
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
          flex: 1, w: 'fill', padding: { l: 4, r: 4 }, gap: ROW_GAP,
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
    const msgMax = Math.max(120, w - PAGE_PAD * 2 - 24);
    const folder = st.folder || { title: '收藏夹', id: 0 };
    const right = st.songsLoading && !st.songs.length ? '加载中'
      : (st.songsError && !st.songs.length ? '加载失败' : `共${st.total || st.songs.length}首`);
    const titleShown = fitText(folder.title || '收藏夹', 24, Math.max(80, w - PAGE_PAD * 2 - 92));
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
                  Levels({ heights: [4, 9, 6], color: CYAN, w: 8, h: 10 }),
                  Text({ text: '正在加载收藏夹歌曲…', size: 10, color: TXT2, align: 'center' }),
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
                  Text({ text: '收藏夹加载失败', size: 12, color: WHITE, align: 'center' }),
                  Text({ text: fitText(st.songsError, 10, msgMax), size: 10, color: TXT2, align: 'center', maxWidth: msgMax }),
                  Pressable({
                    id: 'fav-songs-retry', w: 96, h: 30, r: 6,
                    fill: '#2d6be8', fill2: '#1541a6', pressFill: WHITE,
                    onTap: () => loadFavSongs(1, false),
                    children: ({ pressed }) => Row({
                      w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 5,
                      children: [
                        Icon({ name: 'refresh', size: 13, color: pressed ? INV : WHITE }),
                        Text({ text: '重试', size: 12, color: pressed ? INV : WHITE }),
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
                  Icon({ name: 'note', size: 28, color: TXT3 }),
                  Text({ text: '这个收藏夹还没有视频', size: 12, color: WHITE, align: 'center' }),
                  Text({ text: '在 B站 App 里收藏视频后会出现在这里', size: 10, color: TXT2, align: 'center', maxWidth: msgMax }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    const sc = clampScroll('favSongs');
    const colW = Math.max(60, w - PAGE_PAD * 2 - 8 - 10 - 20 - 8 - 32);
    const cur = currentTrack();
    const rows = st.songs.map((tr, i) => listRowNode(tr, i, now, !!cur && cur.bvid === tr.bvid, colW));
    if (st.hasMore || st.songsLoading || st.songsError) {
      const label = st.songsLoading ? '加载中…' : (st.songsError ? '加载失败，轻点重试' : '加载更多');
      const footerColor = st.songsError ? PINK : CYAN;
      rows.push(Pressable({
        id: 'fav-more', w: 'fill', h: FAV_FOOTER_H, r: 6,
        stroke: footerColor, strokeWidth: 1, pressFill: WHITE,
        onTap: () => {
          if (st.songsLoading) return;
          loadFavSongs(st.page + 1, true);
        },
        children: ({ pressed }) => Row({
          w: 'fill', h: 'fill', align: 'center', justify: 'center', gap: 6,
          children: [
            st.songsLoading
              ? Levels({ heights: [4, 9, 6], color: pressed ? INV : CYAN, w: 8, h: 10 })
              : Icon({ name: 'refresh', size: 13, color: pressed ? INV : footerColor }),
            Text({ text: label, size: 10, color: pressed ? INV : footerColor }),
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
          flex: 1, w: 'fill', padding: { l: 4, r: 4 }, gap: ROW_GAP,
          offset: Math.round(sc.offset), showScrollbar: true, scrollbarColor: SB_COLOR,
          ...scrollCallbacks('favSongs', onTapRow),
          children: rows,
        }),
      ],
    });
  }

  /* ---------- 根画布 ---------- */

  function buildView(ui, now = 0) {
    const palette = S.screen === 'home' ? PAL.home : PAL.blue;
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
      const idx = FRAME_RATES.indexOf(S.frameRate);
      setFrameRate(FRAME_RATES[(idx + 1) % FRAME_RATES.length]);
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