/**
 * 古早 MP3 仿真界面（哔哩哔哩音乐源，2D 盖板，无 3D）。
 * 界面层只依赖 PixelUI + VirtualCanvas，音频播放走同源 /api/bili 服务端代理。
 */
import { PixelUI, h, measureText } from '../ui/index.js';
import * as defaultApi from '../bili/client.js';
import { syncNativeMedia, stopNativeMedia, onNativeMediaCommand, onNativeMediaSeek } from '../native/mediaBridge.js';
import { FRAME_RATES, BRIGHTNESS_STEPS, loadPrefs, savePrefs, normalizePrefs, restorePlayback } from '../state/persist.js';
import { RESOLUTION_MODES, pickAppResolution, resolutionDisplay } from '../state/resolution.js';

const W = 240, H = 480;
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
const LIST_TOP = 40, LIST_VIEW = 432, LIST_ROW = 40;
const SRCH_TOP = 78, SRCH_VIEW = 392, SRCH_ROW = 40;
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

function rr(x, y, w, hh, r, top, bot, alpha) {
  return h.box({ x, y, w, h: hh, r, fill: top, fill2: bot || null, alpha: alpha ?? 1 });
}

function ring(x, y, w, hh, r, thick, color, alpha) {
  return h.box({ x, y, w, h: hh, r, stroke: color, strokeWidth: thick, alpha: alpha ?? 1 });
}

function circle(cx, cy, r, color, alpha) {
  return rr(Math.round(cx - r), Math.round(cy - r), Math.round(2 * r), Math.round(2 * r), r, color, null, alpha);
}

function iconBtn(ui, isP, name, cx, cy, size, color, pr, invColor) {
  if (isP) {
    return [
      circle(cx, cy, pr, WHITE),
      h.icon(name, cx, cy, size, invColor),
    ];
  }
  return [h.icon(name, cx, cy, size, color)];
}

function textShadow(str, x, baseline, opts, shadowColor) {
  return [
    h.text(str, x + 1, baseline + 1, { ...opts, color: shadowColor }),
    h.text(str, x, baseline, opts),
  ];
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
    screen: 'player',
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
    liked: new Set(),
    lyricFloat: 0,
    lyrics: null,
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
    },
    settingsOpen: false,
    frameRate: 15,
    resolutionMode: 'auto',
    led: { bloom: true, glass: true, brightness: 1, ghosting: true },
  };
}

export function createMp3App({ vc, ui, audio, api = defaultApi, autoStart = true, prefs = null, onResolutionChange = null } = {}) {
  const S = createInitialState();
  const saved = normalizePrefs(prefs || loadPrefs());
  S.liked = new Set(saved.liked);
  S.mode = saved.mode;
  S.qualityPref = saved.qualityPref;
  S.frameRate = saved.frameRate;
  S.resolutionMode = saved.resolution;
  Object.assign(S.led, saved.led);
  let pendingRestore = saved.last;
  const ownsUi = !ui;
  const pixelUi = ui || new PixelUI(vc, { designWidth: W, designHeight: H, fps: S.frameRate });
  const client = api;

  let audioEl = audio || null;
  let audioOwned = !audio;
  if (!audioEl && typeof Audio !== 'undefined') {
    audioEl = new Audio();
    audioEl.preload = 'auto';
    audioEl.style.display = 'none';
    if (typeof document !== 'undefined' && document.body) document.body.appendChild(audioEl);
  }

  let loadToken = 0;
  let searchTimer = 0;
  let searchToken = 0;
  let progressDragging = false;
  let destroyed = false;
  let sincePersist = 0;
  let lastMediaSec = -1;

  function currentTrack() {
    return S.tracks[S.cur] || null;
  }

  function persistNow() {
    if (destroyed) return;
    savePrefs({
      liked: [...S.liked],
      mode: S.mode,
      qualityPref: S.qualityPref,
      frameRate: S.frameRate,
      resolution: S.resolutionMode,
      led: S.led,
      last: {
        bvid: currentTrack()?.bvid || '',
        posMs: Math.max(0, Math.round(S.pos || 0)),
      },
    });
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

  function scrollMax(key) {
    if (key === 'list') return Math.max(0, S.tracks.length * LIST_ROW - LIST_VIEW);
    return Math.max(0, S.searchResults.length * SRCH_ROW - SRCH_VIEW);
  }

  function clampScroll(key) {
    const sc = S.scroll[key];
    const max = scrollMax(key);
    if (sc.offset < 0) sc.offset = 0;
    if (sc.offset > max) sc.offset = max;
    return sc;
  }

  /* ================= 音频播放 ================= */

  function updateDurationFromAudio() {
    if (!audioEl) return;
    if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      S.durationMs = Math.round(audioEl.duration * 1000);
    }
  }

  function playAudioNow() {
    if (!audioEl) return Promise.resolve(false);
    S._wantPlay = true;
    S.playing = true;
    pixelUi.invalidate();
    const p = audioEl.play();
    if (!p || typeof p.then !== 'function') return Promise.resolve(true);
    return p.then(() => true).catch((err) => {
      if (destroyed) return false;
      if (err && err.name === 'NotAllowedError') {
        S._wantPlay = false;
        S.playing = false;
        S.audioStatus = 'ready';
      } else if (err && err.name === 'AbortError') {
        // 被新的加载/暂停打断，不当作错误
      } else {
        S.audioStatus = 'error';
        S.audioError = '音频播放失败：' + (err?.message || '未知错误');
        S.playing = false;
      }
      pixelUi.invalidate();
      return false;
    });
  }

  async function loadLyrics(bvid, cid, token) {
    if (bvid == null || cid == null) return;
    try {
      const res = await client.getLyrics(bvid, cid);
      if (token !== loadToken || destroyed) return;
      const lines = Array.isArray(res?.lines) ? res.lines : null;
      S.lyrics = lines;
      S.lyricFloat = lineAt(S.pos, lines);
      pixelUi.invalidate();
    } catch (_) {
      if (token !== loadToken || destroyed) return;
      S.lyrics = null;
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
      if (audioEl) {
        const url = client.buildAudioUrl(track.bvid, resolved.cid, streamIndex, stream);
        if (S._pendingSeekMs != null) audioEl.dataset.pendingSeek = String(S._pendingSeekMs);
        else delete audioEl.dataset.pendingSeek;
        audioEl.src = url;
        audioEl.load();
        if (autoplay) {
          const ok = await playAudioNow();
          if (!ok && token !== loadToken) return;
        }
      }
      persistNow();
      loadLyrics(track.bvid, resolved.cid, token);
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
    if (!S.tracks.length) {
      if (!S.loadingRanking) loadRanking();
      return;
    }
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

  function setProgressFromX(x) {
    const dur = S.durationMs || 0;
    const frac = clamp((x - 66) / (182 - 66), 0, 1);
    S.pos = Math.round(frac * dur);
    if (S.lyrics) S.lyricFloat = lineAt(S.pos, S.lyrics);
    pixelUi.invalidate();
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
      ghosting: S.led.ghosting ? 1 : 0,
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
    pixelUi.beginTransition();
    S.screen = sc;
    S.settingsOpen = false;
    if (sc !== 'search') {
      S.searchFocused = false;
      pixelUi.blurIme();
    }
    syncImePlacement();
    pixelUi.invalidate();
  }

  function syncImePlacement() {
    pixelUi.setImeRect(S.screen === 'search'
      ? { visible: true, x: 36, y: 43, w: 164, h: 22 }
      : null);
  }

  function openSettings() {
    S.settingsOpen = true;
    pixelUi.invalidate();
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

  /* ================= 场景：首页 ================= */

  function drawHomeScene(ui, now) {
    const scene = [];
    scene.push(h.icon('ring13', 18, 16, 13, GREEN));
    scene.push(h.icon('speaker', 68, 15, 14, WHITE));
    const d = new Date();
    const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
    const clock = wd + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (ui.isPressed('settings')) {
      scene.push(rr(97, 5, 36, 21, 5, WHITE));
      scene.push(h.text('设置', 115, 20, { size: 10, color: INV, align: 'center' }));
    } else {
      scene.push(ring(97, 5, 36, 21, 5, 1, '#a8d8ff'));
      scene.push(h.text('设置', 115, 20, { size: 10, color: WHITE, align: 'center' }));
    }
    scene.push(h.hit({ x: 94, y: 2, w: 42, h: 28, id: 'settings', onTap: openSettings }));
    scene.push(h.text(clock, 230, 20, { size: 10, color: WHITE, align: 'right' }));

    /* 粉色：音乐 */
    scene.push(rr(8, 36, 146, 150, 10, '#ff8ba8', '#ff5582'));
    scene.push(h.hit({ x: 8, y: 36, w: 146, h: 150, onTap: () => setScreen('player') }));
    scene.push(h.icon('disc', 36, 72, 42, WHITE));
    scene.push(h.icon('note', 138, 54, 14, WHITE));
    scene.push(rr(18, 104, 126, 1, 0, WHITE));
    scene.push(iconBtn(ui, ui.isPressed('prev'), 'prev', 39, 146, 25, WHITE, 16, '#ff6388'));
    scene.push(iconBtn(ui, ui.isPressed('toggle'), S.playing ? 'pause' : 'play', 81, 146, 34, WHITE, 21, '#ff6388'));
    scene.push(iconBtn(ui, ui.isPressed('next'), 'next', 123, 146, 25, WHITE, 16, '#ff6388'));
    scene.push(h.hit({ x: 25, y: 128, w: 29, h: 34, id: 'prev', onTap: prevTrack }));
    scene.push(h.hit({ x: 60, y: 122, w: 42, h: 42, id: 'toggle', onTap: togglePlay }));
    scene.push(h.hit({ x: 108, y: 128, w: 29, h: 34, id: 'next', onTap: () => nextTrack(false) }));

    /* 白色：搜索 */
    scene.push(rr(160, 36, 72, 150, 10, '#f4fbff', '#cbe8ff'));
    scene.push(h.hit({ x: 160, y: 36, w: 72, h: 150, onTap: () => setScreen('search') }));
    scene.push(h.icon('search', 196, 88, 36, '#1a6fe0'));
    scene.push(h.text('搜索歌曲', 196, 150, { size: 12, color: '#1a6fe0', align: 'center' }));

    /* 青色：播放列表 */
    scene.push(rr(8, 194, 146, 136, 10, '#2fe4ff', '#00b4f2'));
    scene.push(h.hit({ x: 8, y: 194, w: 146, h: 136, onTap: () => setScreen('list') }));
    scene.push(h.icon('listCircle', 81, 246, 48, WHITE));
    scene.push(h.text('播放列表', 81, 304, { size: 12, color: WHITE, align: 'center' }));

    /* 黄色：播放模式 */
    scene.push(rr(160, 194, 72, 64, 10, '#ffe46e', '#f2c23a'));
    scene.push(h.hit({ x: 160, y: 194, w: 72, h: 64, onTap: cycleMode }));
    scene.push(h.text('播放模式', 196, 214, { size: 10, color: '#6b4500', align: 'center' }));
    scene.push(h.text(MODE_LABELS[S.mode], 196, 241, { size: 12, color: '#3a2500', align: 'center' }));

    /* 浅蓝：音质 */
    scene.push(rr(160, 266, 72, 64, 10, '#a6d6ff', '#6aa8f6'));
    scene.push(h.hit({ x: 160, y: 266, w: 72, h: 64, onTap: cycleQuality }));
    scene.push(h.text('音质', 196, 286, { size: 10, color: '#154a9c', align: 'center' }));
    const qualityText = S.qualityLabel || ['64K', '132K', '192K'][S.qualityPref];
    scene.push(h.text(qualityText, 196, 314, { size: 12, color: '#0a2f6e', align: 'center' }));

    /* 橙色：正在播放 */
    const tr = currentTrack();
    scene.push(rr(8, 340, 224, 118, 10, '#ffb448', '#ff8417'));
    scene.push(h.hit({
      x: 8, y: 340, w: 224, h: 118,
      onTap: () => {
        if (!S.tracks.length && S.rankingError) loadRanking();
        else setScreen('player');
      },
    }));
    scene.push(circle(44, 399, 27, '#ffcb78'));
    scene.push(h.icon('note', 44, 399, 30, WHITE));
    scene.push(h.text('正在播放', 80, 375, { size: 10, color: '#6e3400' }));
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
    const homeTitleSize = measureText(title, 24) <= 122 ? 24 : 12;
    scene.push(...textShadow(
      title, 80, homeTitleSize === 24 ? 401 : 399,
      { size: homeTitleSize, color: WHITE, maxWidth: 122 }, '#b84e00',
    ));
    scene.push(h.text(artist, 80, 421, { size: 10, color: '#6e3400', maxWidth: 122 }));
    const liked = tr ? S.liked.has(tr.bvid) : false;
    scene.push(iconBtn(ui, ui.isPressed('like'), liked ? 'heart_fill' : 'heart', 219, 399, 22, WHITE, 16, '#ff9a2e'));
    scene.push(h.hit({ x: 203, y: 382, w: 28, h: 34, id: 'like', onTap: toggleLike }));
    return scene;
  }

  /* ================= 场景：播放页 ================= */

  function drawPlayerScene(ui, now) {
    const scene = [];
    const tr = currentTrack();
    const hasTrack = !!tr;
    const dur = hasTrack ? Math.max(0, S.durationMs || Number(tr.duration || 0) * 1000) : 0;
    const pos = Math.min(Math.max(0, S.pos), dur || 0);
    const title = tr ? tr.title : (S.loadingRanking ? '加载中…' : (S.rankingError ? '加载失败' : '暂无歌曲'));
    const artist = tr ? tr.artist : '哔哩哔哩音乐源';

    scene.push(iconBtn(ui, ui.isPressed('home'), 'back', 20, 18, 18, CYAN, 14, INV));
    scene.push(h.hit({ x: 4, y: 4, w: 32, h: 30, id: 'home', onTap: () => setScreen('home') }));
    const counter = hasTrack
      ? String(S.cur + 1).padStart(4, '0') + '/' + String(S.tracks.length).padStart(4, '0')
      : '----/----';
    scene.push(h.text(counter, 120, 22, { size: 10, color: WHITE, align: 'center' }));
    scene.push(h.icon('battery', 222, 18, 17, WHITE));

    /* 歌词区 */
    const centerY = 170, lineH = 62;
    if (S.audioStatus === 'error' && hasTrack) {
      const lines = wrapLines(S.audioError || '音频加载失败', 12, 3);
      lines.forEach((line, i) => {
        const yy = centerY + (i - Math.floor(lines.length / 2)) * 18;
        if (i === 0) scene.push(...textShadow(line, 120, yy + 4, { size: 12, color: PINK, align: 'center', maxWidth: 224 }, '#5a1170'));
        else scene.push(h.text(line, 120, yy + 4, { size: 10, color: WHITE, align: 'center', maxWidth: 224 }));
      });
    } else if (S.audioStatus === 'loading' && hasTrack) {
      scene.push(h.text(S.playing || S._wantPlay ? '正在连接哔哩哔哩音源…' : '正在准备音频…', 120, centerY + 4, { size: 10, color: WHITE, align: 'center' }));
    } else if (S.lyrics && S.lyrics.length) {
      const hi = Math.round(S.lyricFloat);
      for (let i = hi - 1; i <= hi + 1; i++) {
        if (i < 0 || i >= S.lyrics.length) continue;
        const yy = Math.round(centerY + (i - S.lyricFloat) * lineH);
        if (i === hi) {
          scene.push(...textShadow(S.lyrics[i].s, 120, yy + 4, { size: 12, color: PINK, align: 'center', maxWidth: 224 }, '#5a1170'));
        } else {
          scene.push(h.text(S.lyrics[i].s, 120, yy + 4, { size: 12, color: WHITE, align: 'center', maxWidth: 224 }));
        }
      }
    } else if (!hasTrack) {
      const msg = S.loadingRanking ? '正在加载音乐区榜单…' : (S.rankingError ? '音乐源连接失败' : '暂无歌曲');
      scene.push(h.text(msg, 120, centerY + 4, { size: 12, color: WHITE, align: 'center', maxWidth: 224 }));
      if (S.rankingError) scene.push(h.text('轻点播放键重试', 120, centerY + 24, { size: 10, color: TXT2, align: 'center' }));
    } else {
      scene.push(...textShadow('暂无歌词', 120, centerY + 4, { size: 12, color: PINK, align: 'center' }, '#5a1170'));
      scene.push(h.text('B 站视频未提供字幕', 120, centerY + 26, { size: 10, color: WHITE, align: 'center' }));
    }

    /* 歌名行 */
    const liked = tr ? S.liked.has(tr.bvid) : false;
    scene.push(iconBtn(ui, ui.isPressed('like'), liked ? 'heart_fill' : 'heart', 22, 338, 22, WHITE, 15, INV));
    scene.push(h.hit({ x: 6, y: 322, w: 32, h: 32, id: 'like', onTap: toggleLike }));
    const titleSize = measureText(title, 24) <= 150 ? 24 : 12;
    scene.push(...textShadow(
      title, 120, titleSize === 24 ? 346 : 344,
      { size: titleSize, color: WHITE, align: 'center', maxWidth: 164 }, '#0a2f9e',
    ));
    scene.push(h.text('AB', 230, 340, { size: 10, color: WHITE, align: 'right' }));

    /* 进度 */
    const pct = dur > 0 ? pos / dur : 0;
    scene.push(h.text(fmtHMS(pos), 10, 373, { size: 10, color: WHITE }));
    scene.push(h.text(fmtHMS(dur), 230, 373, { size: 10, color: WHITE, align: 'right' }));
    const lx0 = 66, lx1 = 182, ly = 370;
    scene.push(rr(lx0, ly - 1, lx1 - lx0, 2, 0, TRACK_OFF));
    const tx = Math.round(lx0 + (lx1 - lx0) * pct);
    if (tx > lx0 + 1) scene.push(rr(lx0, ly - 1, tx - lx0, 2, 0, CYAN));
    scene.push(h.icon('knob9', tx, ly, 9, WHITE));
    scene.push(h.hit({
      x: 8, y: 354, w: 224, h: 30,
      onDown: ({ x }) => { if (dur > 0) { progressDragging = true; setProgressFromX(x); } },
      onDrag: ({ x }) => { if (dur > 0) { progressDragging = true; setProgressFromX(x); } },
      onUp: () => {
        if (progressDragging) {
          progressDragging = false;
          commitSeek();
        }
      },
    }));

    /* 底部五个图标 */
    const cy = 432;
    scene.push(iconBtn(ui, ui.isPressed('shuffle'), 'shuffle', 28, cy, 20, S.mode === 2 ? CYAN : WHITE, 15, INV));
    scene.push(h.hit({ x: 12, y: 414, w: 32, h: 36, id: 'shuffle', onTap: cycleMode }));
    scene.push(iconBtn(ui, ui.isPressed('prev'), 'prev', 77, cy, 30, WHITE, 18, INV));
    scene.push(h.hit({ x: 56, y: 410, w: 42, h: 44, id: 'prev', onTap: prevTrack }));
    scene.push(iconBtn(ui, ui.isPressed('toggle'), S.playing ? 'pause' : 'play', 120, cy, 44, WHITE, 25, INV));
    scene.push(h.hit({ x: 92, y: 404, w: 56, h: 56, id: 'toggle', onTap: togglePlay }));
    scene.push(iconBtn(ui, ui.isPressed('next'), 'next', 163, cy, 30, WHITE, 18, INV));
    scene.push(h.hit({ x: 142, y: 410, w: 42, h: 44, id: 'next', onTap: () => nextTrack(false) }));
    scene.push(iconBtn(ui, ui.isPressed('playlist'), 'playlist', 212, cy, 20, WHITE, 15, INV));
    scene.push(h.hit({ x: 196, y: 414, w: 32, h: 36, id: 'playlist', onTap: () => setScreen('list') }));
    return scene;
  }

  /* ================= 场景：公共顶栏 / 设置 ================= */

  function drawHeaderScene(ui, title, right) {
    const scene = [];
    scene.push(iconBtn(ui, ui.isPressed('home'), 'back', 20, 18, 18, CYAN, 14, INV));
    scene.push(h.hit({ x: 4, y: 4, w: 32, h: 30, id: 'home', onTap: () => setScreen('home') }));
    scene.push(...textShadow(title, 120, 26, { size: 24, color: WHITE, align: 'center' }, '#0a2f9e'));
    if (right) scene.push(h.text(right, 232, 22, { size: 10, color: TXT2, align: 'right' }));
    return scene;
  }

  function settingsRows() {
    return [
      { label: '刷新帧率', value: S.frameRate + ' 帧', action: 'setting-fps' },
      { label: '虚拟屏比例', value: resolutionDisplay(S.resolutionMode), action: 'setting-resolution' },
      { label: '灯珠泛光', value: S.led.bloom ? '开' : '关', action: 'setting-bloom' },
      { label: '盖板玻璃', value: S.led.glass ? '开' : '关', action: 'setting-glass' },
      { label: '屏幕亮度', value: Math.round(S.led.brightness * 100) + '%', action: 'setting-bright' },
      { label: '灯珠余辉', value: S.led.ghosting ? '开' : '关', action: 'setting-ghost' },
    ];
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
    }
    pixelUi.invalidate();
  }

  function drawSettingsScene(ui) {
    const scene = [];
    scene.push(h.hit({ x: -1000, y: -1000, w: 2000, h: 3000, id: 'settings-close', onTap: () => { S.settingsOpen = false; pixelUi.invalidate(); } }));
    scene.push(h.hit({ x: 18, y: 104, w: 204, h: 264 }));
    scene.push(rr(18, 104, 204, 264, 6, '#2a62d8', '#12328e'));
    scene.push(ring(18, 104, 204, 264, 6, 1, '#a8d8ff'));
    scene.push(rr(18, 104, 204, 36, 6, '#5a9cf8', '#2f6ee0'));
    scene.push(rr(19, 139, 202, 1, 0, '#0c2a7e'));
    scene.push(...textShadow('显示设置', 120, 129, { size: 24, color: WHITE, align: 'center' }, '#0a2f9e'));
    let y = 148;
    for (const r of settingsRows()) {
      const isP = ui.isPressed(r.action);
      if (isP) scene.push(rr(25, y, 190, 31, 4, WHITE));
      scene.push(rr(28, y + 32, 184, 1, 0, isP ? '#6ea8f8' : '#2f63cc'));
      scene.push(h.text(r.label, 32, y + 21, { size: 12, color: isP ? INV : WHITE }));
      scene.push(h.text(r.value, 206, y + 21, { size: 12, color: isP ? INV : CYAN, align: 'right' }));
      scene.push(h.hit({ x: 22, y: y + 1, w: 196, h: 32, id: r.action, onTap: () => activateSetting(r.action) }));
      y += 34;
    }
    return scene;
  }

  /* ================= 场景：播放列表 ================= */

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

  function drawListScene(ui, now) {
    const scene = drawHeaderScene(ui, '播放列表', S.loadingRanking && !S.tracks.length ? '加载中' : '共' + S.tracks.length + '首');
    if (!S.tracks.length) {
      const msg = S.loadingRanking ? '正在加载音乐区榜单…' : (S.rankingError ? '音乐源连接失败' : '还没有歌曲');
      scene.push(h.text(msg, 120, 168, { size: 12, color: WHITE, align: 'center', maxWidth: 224 }));
      if (S.rankingError) {
        scene.push(h.text('轻点返回首页重试', 120, 190, { size: 10, color: TXT2, align: 'center' }));
      }
      return scene;
    }
    const sc = S.scroll.list;
    const off = Math.round(sc.offset);
    const n = S.tracks.length;
    const content = [];
    for (let i = 0; i < n; i++) {
      const y = LIST_TOP + i * LIST_ROW - off;
      if (y + LIST_ROW <= LIST_TOP || y >= LIST_TOP + LIST_VIEW) continue;
      const tr = S.tracks[i];
      const playing = i === S.cur;
      if (playing) content.push(rr(6, y + 2, 228, LIST_ROW - 4, 6, '#3f8cff', '#2c74f0'));
      if (playing && S.playing) {
        const f = Math.floor(now / 150) % LEVEL_PATTERN.length;
        content.push(h.levels(13, y + 27, LEVEL_PATTERN[f], CYAN));
      } else {
        content.push(h.text(String(i + 1).padStart(2, '0'), 16, y + 23, { size: 10, color: playing ? CYAN : TXT2 }));
      }
      content.push(h.text(tr.title, 36, y + 17, { size: 12, color: WHITE, maxWidth: 148 }));
      content.push(h.text(tr.artist, 36, y + 32, { size: 10, color: TXT2, maxWidth: 120 }));
      content.push(h.text(fmtMS((tr.duration || 0) * 1000), 226, y + 19, { size: 10, color: '#d9edff', align: 'right' }));
    }
    const max = scrollMax('list');
    if (max > 0) {
      const th = Math.max(24, Math.round(LIST_VIEW * LIST_VIEW / (n * LIST_ROW)));
      const ty = LIST_TOP + Math.round((off / max) * (LIST_VIEW - th));
      content.push(rr(235, ty, 2, th, 0, SB_COLOR));
    }
    scene.push(h.clip(0, LIST_TOP, W, LIST_VIEW, content));
    scene.push(h.hit({
      x: 0, y: LIST_TOP, w: W, h: LIST_VIEW,
      ...scrollCallbacks('list', (y) => {
        const sc2 = clampScroll('list');
        const row = Math.floor((y - LIST_TOP + sc2.offset) / LIST_ROW);
        if (row >= 0 && row < S.tracks.length) {
          setScreen('player');
          playTrack(row, { autoplay: true });
        }
      }),
    }));
    return scene;
  }

  /* ================= 场景：搜索 ================= */

  function drawSearchScene(ui, now) {
    let right = '';
    if (S.query) right = S.searching ? '搜索中' : (S.searchError ? '搜索失败' : '找到' + S.searchResults.length + '首');
    const scene = drawHeaderScene(ui, '搜索', right);

    const bx = 10, by = 40, bw = 220, bh = 28, br = 14;
    scene.push(rr(bx, by, bw, bh, br, '#154dd2', '#1a5be2'));
    scene.push(ring(bx, by, bw, bh, br, 1, '#9fd4ff'));
    scene.push(h.icon('search', 25, 54, 14, WHITE));
    const q = S.query;
    if (q) {
      const tw = Math.min(measureText(q, 12), 152);
      scene.push(h.text(q, 37, 58, { size: 12, color: WHITE, maxWidth: 152 }));
      if (S.searchFocused && (now % 1100) < 620) {
        const cursorX = 37 + tw + 1;
        if (cursorX < 200) scene.push(rr(cursorX, 46, 1, 16, 0, WHITE));
      }
      scene.push(h.icon('close', 218, 54, 14, ui.isPressed('clear') ? CYAN : WHITE));
      scene.push(h.hit({ x: 204, y: by, w: 26, h: bh, id: 'clear', onTap: clearSearch }));
    } else {
      scene.push(h.text('搜索歌名或歌手', 37, 58, { size: 12, color: '#9cc9ff' }));
      if (S.searchFocused && (now % 1100) < 620) scene.push(rr(38, 46, 1, 16, 0, WHITE));
    }

    if (!q || !q.trim()) {
      scene.push(h.text('输入歌名或歌手名', 120, 104, { size: 10, color: TXT2, align: 'center' }));
      scene.push(h.text('从哔哩哔哩音乐源搜索', 120, 122, { size: 10, color: TXT3, align: 'center' }));
      return scene;
    }
    if (S.searching) {
      scene.push(h.text('正在搜索哔哩哔哩音乐…', 120, 104, { size: 10, color: TXT2, align: 'center' }));
      return scene;
    }
    if (S.searchError) {
      scene.push(h.text('搜索失败，请检查网络后重试', 120, 104, { size: 10, color: PINK, align: 'center', maxWidth: 220 }));
      scene.push(h.text(S.searchError, 120, 122, { size: 10, color: TXT3, align: 'center', maxWidth: 220 }));
      return scene;
    }
    const res = S.searchResults;
    if (!res.length) {
      scene.push(h.text('没有找到相关歌曲', 120, 104, { size: 10, color: TXT2, align: 'center' }));
      return scene;
    }
    const sc = clampScroll('search');
    const off = Math.round(sc.offset);
    const content = [];
    for (let i = 0; i < res.length; i++) {
      const y = SRCH_TOP + i * SRCH_ROW - off;
      if (y + SRCH_ROW <= SRCH_TOP || y >= SRCH_TOP + SRCH_VIEW) continue;
      const tr = res[i];
      content.push(h.text(tr.title, 16, y + 17, { size: 12, color: WHITE, maxWidth: 150 }));
      content.push(h.text(tr.artist, 16, y + 32, { size: 10, color: TXT2, maxWidth: 140 }));
      content.push(h.text(fmtMS((tr.duration || 0) * 1000), 226, y + 19, { size: 10, color: '#d9edff', align: 'right' }));
    }
    const max = scrollMax('search');
    if (max > 0) {
      const th = Math.max(24, Math.round(SRCH_VIEW * SRCH_VIEW / (res.length * SRCH_ROW)));
      const ty = SRCH_TOP + Math.round((off / max) * (SRCH_VIEW - th));
      content.push(rr(235, ty, 2, th, 0, SB_COLOR));
    }
    scene.push(h.clip(0, SRCH_TOP, W, SRCH_VIEW, content));
    scene.push(h.hit({
      x: 0, y: SRCH_TOP, w: W, h: SRCH_VIEW,
      ...scrollCallbacks('search', (y) => {
        const sc2 = clampScroll('search');
        const idx = Math.floor((y - SRCH_TOP + sc2.offset) / SRCH_ROW);
        if (idx >= 0 && idx < S.searchResults.length) selectSearchResult(idx);
      }),
    }));
    return scene;
  }

  /* ================= 主绘制 / 更新 ================= */

  function draw(ui, now = performance.now()) {
    const palette = S.screen === 'home' ? PAL.home : PAL.blue;
    const scene = [];
    scene.push(h.backdrop({ ...palette, w: vc.width, h: vc.height }));
    if (S.screen === 'home') scene.push(drawHomeScene(ui, now));
    else if (S.screen === 'player') scene.push(drawPlayerScene(ui, now));
    else if (S.screen === 'list') scene.push(drawListScene(ui, now));
    else scene.push(drawSearchScene(ui, now));
    if (S.settingsOpen) scene.push(drawSettingsScene(ui));
    syncImePlacement();
    return scene;
  }

  function update(dt) {
    let active = false;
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
    for (const key of ['list', 'search']) {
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
  const onAudioPlay = () => { S.playing = true; updateMediaPlaybackState(); pixelUi.invalidate(); };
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
    S.audioStatus = 'error';
    S.audioError = '音频加载失败，轻点播放重试';
    S.playing = false;
    S._wantPlay = false;
    updateMediaPlaybackState();
    pixelUi.invalidate();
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
  };

  const onKeyDown = (e) => {
    if (pixelUi.isImeFocused()) return;
    if (!e || !e.code) return;
    if (S.settingsOpen) {
      if (e.code === 'Escape' || e.code === 'ArrowLeft') {
        S.settingsOpen = false;
        pixelUi.invalidate();
        return;
      }
    }
    if (e.code === 'Space') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      togglePlay();
    } else if (e.code === 'Escape' || e.code === 'ArrowLeft') {
      setScreen('home');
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

  pixelUi.mount({ update, draw });
  syncImePlacement();
  applyLedSettings({}, { persist: false });
  if (autoStart) {
    pixelUi.start();
    loadRanking();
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
      cycleQuality,
      cycleMode,
      toggleLike,
      setFrameRate,
      applyLedSettings,
      applyResolution,
      setScreen,
      openSettings,
      clearSearch,
      onSearchInput,
      selectSearchResult,
      loadRanking,
      activateSetting,
    },
    update,
    draw,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      loadToken++;
      searchToken++;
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