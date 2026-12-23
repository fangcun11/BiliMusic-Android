/**
 * BiliMusic 本地偏好持久化（收藏、播放模式、音质、显示设置、上次播放位置）。
 * 纯函数 + storage 注入，便于单元测试，不影响无 localStorage 的环境。
 */
import { RESOLUTION_MODES, DEFAULT_RESOLUTION_MODE } from './resolution.js';
import { DEFAULT_CACHE_LIMIT_MB, normalizeCacheLimitMb } from '../bili/autoCache.js';
import { DEFAULT_FX_PREFS, normalizeEqPreset, presetGainList, normalizeBoostDb } from '../mp3/audioFx.js';

export const PREFS_KEY = 'bilimusic.prefs.v2';
export const LEGACY_PREFS_KEY = 'bilimusic.prefs.v1';
export const FRAME_RATES = [12, 15, 20, 30, 60];
export const BRIGHTNESS_STEPS = [0.6, 0.8, 1.0];

export const DEFAULT_PREFS = Object.freeze({
  liked: [],
  mode: 0,
  qualityPref: 2,
  autoCache: false,
  cacheLimitMb: DEFAULT_CACHE_LIMIT_MB,
  fxEnabled: DEFAULT_FX_PREFS.fxEnabled,
  loudnessLeveling: DEFAULT_FX_PREFS.loudnessLeveling,
  eqPreset: DEFAULT_FX_PREFS.eqPreset,
  boostDb: DEFAULT_FX_PREFS.boostDb,
  frameRate: 15,
  resolution: DEFAULT_RESOLUTION_MODE,
  led: Object.freeze({ bloom: true, glass: true, brightness: 1, ghosting: false }),
  last: Object.freeze({ bvid: '', posMs: 0 }),
});

export function normalizePrefs(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const liked = Array.isArray(r.liked)
    ? [...new Set(r.liked.filter((x) => typeof x === 'string' && x))]
    : [];
  const mode = Number.isInteger(r.mode) && r.mode >= 0 && r.mode <= 2 ? r.mode : DEFAULT_PREFS.mode;
  const qualityPref = Number.isInteger(r.qualityPref) && r.qualityPref >= 0 && r.qualityPref <= 2
    ? r.qualityPref
    : DEFAULT_PREFS.qualityPref;
  const autoCache = typeof r.autoCache === 'boolean' ? r.autoCache : DEFAULT_PREFS.autoCache;
  const cacheLimitMb = normalizeCacheLimitMb(r.cacheLimitMb);
  const fxEnabled = typeof r.fxEnabled === 'boolean' ? r.fxEnabled : DEFAULT_PREFS.fxEnabled;
  const loudnessLeveling = typeof r.loudnessLeveling === 'boolean'
    ? r.loudnessLeveling
    : DEFAULT_PREFS.loudnessLeveling;
  const eqPreset = normalizeEqPreset(r.eqPreset);
  const boostDb = normalizeBoostDb(r.boostDb);
  const frameRate = FRAME_RATES.includes(r.frameRate) ? r.frameRate : DEFAULT_PREFS.frameRate;
  const resolution = RESOLUTION_MODES.includes(r.resolution) ? r.resolution : DEFAULT_PREFS.resolution;

  const ledRaw = r.led && typeof r.led === 'object' ? r.led : {};
  const led = {
    bloom: typeof ledRaw.bloom === 'boolean' ? ledRaw.bloom : DEFAULT_PREFS.led.bloom,
    glass: typeof ledRaw.glass === 'boolean' ? ledRaw.glass : DEFAULT_PREFS.led.glass,
    brightness: BRIGHTNESS_STEPS.includes(ledRaw.brightness) ? ledRaw.brightness : DEFAULT_PREFS.led.brightness,
    ghosting: typeof ledRaw.ghosting === 'boolean' ? ledRaw.ghosting : DEFAULT_PREFS.led.ghosting,
  };

  const lastRaw = r.last && typeof r.last === 'object' ? r.last : {};
  const last = {
    bvid: typeof lastRaw.bvid === 'string' ? lastRaw.bvid : '',
    posMs: Number.isFinite(lastRaw.posMs) && lastRaw.posMs > 0 ? Math.round(lastRaw.posMs) : 0,
  };

  return {
    liked, mode, qualityPref, autoCache, cacheLimitMb,
    fxEnabled, loudnessLeveling, eqPreset, eqBands: presetGainList(eqPreset), boostDb,
    frameRate, resolution, led, last,
  };
}

function defaultStorage() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch (_) {
    return null;
  }
}

export function loadPrefs(storage = defaultStorage()) {
  if (!storage) return normalizePrefs(null);
  try {
    const raw = storage.getItem(PREFS_KEY);
    if (raw) return normalizePrefs(JSON.parse(raw));
    // v1 曾把“灯珠余辉”默认设为开；升级时保留其它偏好，但把余辉重置为关，避免旧存档继续拖影。
    const legacy = storage.getItem(LEGACY_PREFS_KEY);
    if (legacy) {
      const old = JSON.parse(legacy);
      if (old && typeof old === 'object') {
        old.led = { ...(old.led && typeof old.led === 'object' ? old.led : {}), ghosting: false };
      }
      return normalizePrefs(old);
    }
    return normalizePrefs(null);
  } catch (_) {
    return normalizePrefs(null);
  }
}

export function savePrefs(prefs, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.setItem(PREFS_KEY, JSON.stringify(normalizePrefs(prefs)));
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * 根据上次记录的 bvid 在新曲库中定位曲目，并把进度裁剪到合法范围内。
 * 找不到时回落到第一首、进度 0。
 */
export function restorePlayback(items, last) {
  if (!Array.isArray(items) || !items.length) return { index: 0, posMs: 0 };
  const bvid = last && typeof last.bvid === 'string' ? last.bvid : '';
  const idx = bvid ? items.findIndex((t) => t && t.bvid === bvid) : -1;
  if (idx < 0) return { index: 0, posMs: 0 };
  const durMs = Math.max(0, Number(items[idx].duration || 0) * 1000);
  let posMs = Math.max(0, Number(last.posMs) || 0);
  if (durMs > 0) posMs = Math.min(posMs, Math.max(0, durMs - 1000));
  else posMs = 0;
  return { index: idx, posMs };
}