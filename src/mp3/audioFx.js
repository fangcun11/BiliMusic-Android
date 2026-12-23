/**
 * LED 版重写的音效与均衡器链路：
 * <audio> → MediaElementSource → 前置余量 → 10 段 peaking EQ → 自动响度均衡
 *        → 音量增强 → 限幅器 → 输出。
 *
 * 两个要点：
 * 1. 只有开启音效时才创建 AudioContext 并接入当前唯一的 audioEl；同一媒体元素只绑定一次。
 * 2. 自动响度均衡用 AnalyserNode 取时域 RMS，按约 0.6 秒窗口缓慢修正增益，
 *    对音量偏小/偏大的音源做平滑拉平；静音段不参与计算，避免把底噪抬起来。
 */

/** 10 段均衡器的中心频率（Hz），沿用原系统听感频点。 */
export const EQ_BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_GAIN_RANGE = 12;
export const BOOST_RANGE = 10;
export const BOOST_STEPS = [0, 2, 4, 6, 8, 10];

/** 常用预设，幅度保持保守，手机外放不易发糊。 */
export const EQ_PRESETS = {
  flat: { label: '默认', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  pop: { label: '流行', gains: [1, 2, 3, 3, 1, 0, -1, 0, 1, 1] },
  rock: { label: '摇滚', gains: [3, 3, 2, 0, -1, 0, 1, 2, 3, 3] },
  jazz: { label: '爵士', gains: [2, 2, 1, 0, 0, 0, 1, 2, 2, 2] },
  classical: { label: '古典', gains: [0, 0, 0, 1, 1, 0, 1, 2, 2, 3] },
  vocal: { label: '人声', gains: [-2, -1, 0, 2, 3, 3, 2, 1, 0, -1] },
  bass: { label: '低音增强', gains: [5, 4, 3, 1, 0, 0, 0, 0, 0, 0] },
};

export const EQ_PRESET_KEYS = Object.keys(EQ_PRESETS);

/** 自动响度均衡参数：目标 RMS、最大修正范围。 */
export const LOUDNESS_TARGET_DB = -17;
export const LOUDNESS_RANGE_DB = 8;
const LOUDNESS_MEASURE_SEC = 2.0;
const LOUDNESS_DEADBAND_DB = 1.2;
const LOUDNESS_MIN_RMS = 0.008;
const LIMITER_THRESHOLD_DB = -2.5;

export const DEFAULT_FX_PREFS = Object.freeze({
  fxEnabled: false,
  loudnessLeveling: true,
  eqPreset: 'flat',
  eqBands: Object.freeze([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  boostDb: 0,
});

export function flatGains() {
  return new Array(EQ_BANDS.length).fill(0);
}

export function presetGainList(key) {
  const preset = EQ_PRESETS[normalizeEqPreset(key)];
  return preset ? [...preset.gains] : flatGains();
}

export function normalizeEqPreset(key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(EQ_PRESETS, key) ? key : 'flat';
}

export function normalizeEqBands(raw) {
  const src = Array.isArray(raw) ? raw : [];
  return EQ_BANDS.map((_, i) => {
    const n = Number(src[i]);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-EQ_GAIN_RANGE, Math.min(EQ_GAIN_RANGE, Math.round(n)));
  });
}

export function normalizeBoostDb(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(BOOST_RANGE, Math.round(n)));
}

export function nextPresetKey(key) {
  const current = normalizeEqPreset(key);
  const idx = EQ_PRESET_KEYS.indexOf(current);
  return EQ_PRESET_KEYS[(idx + 1) % EQ_PRESET_KEYS.length];
}

export function nextBoostDb(current) {
  const value = normalizeBoostDb(current);
  let idx = BOOST_STEPS.indexOf(value);
  if (idx < 0) {
    idx = BOOST_STEPS.findIndex((step) => step > value);
    if (idx < 0) return BOOST_STEPS[0];
    return BOOST_STEPS[idx];
  }
  return BOOST_STEPS[(idx + 1) % BOOST_STEPS.length];
}

export function createAudioFx({ AudioContextCtor = null } = {}) {
  let ctx = null;
  let source = null;
  let attachedEl = null;
  let preamp = null;
  let filters = [];
  let levelGain = null;
  let analyser = null;
  let boostGain = null;
  let limiter = null;
  let timeBuffer = null;
  let byteBuffer = null;

  let enabled = false;
  let loudnessLeveling = true;
  let preset = 'flat';
  let gains = flatGains();
  let boostDb = 0;

  let currentGainDb = 0;
  let accumTime = 0;
  let accumPower = 0;
  let accumCount = 0;
  let lastMeasuredDb = null;
  let trackLocked = false;

  function resolveCtor() {
    return AudioContextCtor || globalThis.AudioContext || globalThis.webkitAudioContext || null;
  }

  function supported() {
    return typeof resolveCtor() === 'function';
  }

  function setParam(param, value, timeConstant = 0) {
    if (!param) return;
    try {
      if (timeConstant > 0 && typeof param.setTargetAtTime === 'function' && ctx) {
        param.setTargetAtTime(value, ctx.currentTime || 0, timeConstant);
        return;
      }
    } catch (_) { /* fall through */ }
    try { param.value = value; } catch (_) { /* ignore */ }
  }

  function snapParam(param, value) {
    if (!param) return;
    try {
      if (typeof param.cancelScheduledValues === 'function' && ctx) param.cancelScheduledValues(ctx.currentTime || 0);
      if (typeof param.setValueAtTime === 'function' && ctx) {
        param.setValueAtTime(value, ctx.currentTime || 0);
        return;
      }
    } catch (_) { /* fall through */ }
    try { param.value = value; } catch (_) { /* ignore */ }
  }

  function buildGraph(c) {
    preamp = c.createGain();
    filters = EQ_BANDS.map((frequency) => {
      const filter = c.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = frequency;
      filter.Q.value = 1;
      filter.gain.value = 0;
      return filter;
    });
    levelGain = c.createGain();
    analyser = c.createAnalyser();
    try {
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.2;
    } catch (_) { /* ignore */ }
    boostGain = c.createGain();
    limiter = c.createDynamicsCompressor();

    preamp.connect(filters[0]);
    for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
    filters[filters.length - 1].connect(levelGain);
    levelGain.connect(analyser);
    analyser.connect(boostGain);
    boostGain.connect(limiter);
    limiter.connect(c.destination);
  }

  function ensureContext() {
    if (ctx && ctx.state !== 'closed') return ctx;
    const Ctor = resolveCtor();
    if (typeof Ctor !== 'function') return null;
    try {
      ctx = new Ctor();
      buildGraph(ctx);
    } catch (_) {
      try { if (ctx && typeof ctx.close === 'function') ctx.close(); } catch (_) { /* ignore */ }
      ctx = null;
      return null;
    }
    applyConfig();
    return ctx;
  }

  function applyConfig() {
    if (!ctx) return;
    const activeGains = enabled ? gains : flatGains();
    filters.forEach((filter, i) => setParam(filter.gain, activeGains[i] || 0, 0.02));
    const maxPositive = enabled ? Math.max(0, ...activeGains) : 0;
    // 正向 EQ 增益容易让峰值超过 0 dBFS，这里先让出部分余量，剩余交给限幅器。
    const preampDb = -maxPositive * 0.6;
    setParam(preamp.gain, Math.pow(10, preampDb / 20), 0.03);
    setParam(boostGain.gain, Math.pow(10, (enabled ? boostDb : 0) / 20), 0.03);

    const levelTarget = enabled && loudnessLeveling ? Math.pow(10, currentGainDb / 20) : 1;
    setParam(levelGain.gain, levelTarget, 0.15);

    const limiting = enabled && (boostDb > 0 || maxPositive > 0 || loudnessLeveling);
    setParam(limiter.threshold, limiting ? LIMITER_THRESHOLD_DB : 0, 0.02);
    setParam(limiter.knee, limiting ? 4 : 0, 0.02);
    setParam(limiter.ratio, limiting ? 10 : 1, 0.02);
    setParam(limiter.attack, 0.003, 0);
    setParam(limiter.release, limiting ? 0.2 : 0.25, 0);
  }

  function attach(el) {
    if (!el) return false;
    if (attachedEl === el && source) return true;
    if (attachedEl && attachedEl !== el) return false;
    const c = ensureContext();
    if (!c) return false;
    try {
      source = c.createMediaElementSource(el);
      source.connect(preamp);
      attachedEl = el;
      applyConfig();
      return true;
    } catch (_) {
      source = null;
      return false;
    }
  }

  function resume() {
    if (!ctx || ctx.state === 'running' || typeof ctx.resume !== 'function') return;
    try {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_) { /* ignore */ }
  }

  function isAttached() {
    return Boolean(attachedEl && source);
  }

  function resetTrack() {
    currentGainDb = 0;
    accumTime = 0;
    accumPower = 0;
    accumCount = 0;
    lastMeasuredDb = null;
    trackLocked = false;
    if (ctx && levelGain) snapParam(levelGain.gain, 1);
  }

  function setEnabled(value) {
    const next = Boolean(value);
    if (enabled === next) {
      applyConfig();
      return;
    }
    enabled = next;
    accumTime = 0;
    accumPower = 0;
    accumCount = 0;
    if (enabled) {
      trackLocked = false;
      resume();
    } else {
      currentGainDb = 0;
      lastMeasuredDb = null;
      trackLocked = false;
    }
    applyConfig();
  }

  function setGains(list) {
    gains = normalizeEqBands(list);
    applyConfig();
  }

  function setPreset(key) {
    preset = normalizeEqPreset(key);
    gains = presetGainList(preset);
    applyConfig();
  }

  function setBoost(db) {
    boostDb = normalizeBoostDb(db);
    applyConfig();
  }

  function setLoudnessLeveling(value) {
    const next = Boolean(value);
    if (loudnessLeveling === next) {
      applyConfig();
      return;
    }
    loudnessLeveling = next;
    currentGainDb = 0;
    accumTime = 0;
    accumPower = 0;
    accumCount = 0;
    lastMeasuredDb = null;
    trackLocked = false;
    if (ctx && levelGain) snapParam(levelGain.gain, 1);
    applyConfig();
  }

  function resetAll() {
    preset = 'flat';
    gains = flatGains();
    boostDb = 0;
    loudnessLeveling = true;
    currentGainDb = 0;
    accumTime = 0;
    accumPower = 0;
    accumCount = 0;
    lastMeasuredDb = null;
    trackLocked = false;
    if (ctx && levelGain) snapParam(levelGain.gain, 1);
    applyConfig();
  }

  function readRms() {
    if (!analyser) return 0;
    const size = Number(analyser.fftSize) || 1024;
    let sum = 0;
    if (typeof analyser.getFloatTimeDomainData === 'function') {
      if (!timeBuffer || timeBuffer.length !== size) timeBuffer = new Float32Array(size);
      analyser.getFloatTimeDomainData(timeBuffer);
      for (let i = 0; i < size; i++) {
        const v = timeBuffer[i] || 0;
        sum += v * v;
      }
    } else if (typeof analyser.getByteTimeDomainData === 'function') {
      if (!byteBuffer || byteBuffer.length !== size) byteBuffer = new Uint8Array(size);
      analyser.getByteTimeDomainData(byteBuffer);
      for (let i = 0; i < size; i++) {
        const v = ((byteBuffer[i] || 128) - 128) / 128;
        sum += v * v;
      }
    } else {
      return 0;
    }
    return Math.sqrt(sum / size);
  }

  /**
   * 由主循环按帧调用。每首歌只测一次静态响度：累计约 2 秒有效声音后算出
   * 整首固定增益并锁定，不在播放过程中追着段落跑，避免把副歌和主歌的动态压平。
   */
  function tick(dt = 0.06) {
    if (!enabled || !loudnessLeveling || trackLocked || !ctx || !analyser || !levelGain) return;
    if (ctx.state === 'suspended') {
      resume();
      return;
    }
    const rms = readRms();
    if (rms < LOUDNESS_MIN_RMS) return;
    accumPower += rms * rms;
    accumCount += 1;
    accumTime += Math.max(0.01, Number(dt) || 0.06);
    if (accumTime < LOUDNESS_MEASURE_SEC || !accumCount) return;

    const avgRms = Math.sqrt(accumPower / accumCount);
    accumTime = 0;
    accumPower = 0;
    accumCount = 0;
    if (!(avgRms > 0)) return;
    const measuredDb = 20 * Math.log10(avgRms);
    lastMeasuredDb = measuredDb;
    const diff = LOUDNESS_TARGET_DB - measuredDb;
    trackLocked = true;
    if (Math.abs(diff) <= LOUDNESS_DEADBAND_DB) return;
    const targetGain = Math.max(-LOUDNESS_RANGE_DB, Math.min(LOUDNESS_RANGE_DB, diff));
    currentGainDb = targetGain;
    // 用 0.8 秒时间常数平滑过渡到整首的固定增益，不瞬间跳变。
    setParam(levelGain.gain, Math.pow(10, currentGainDb / 20), 0.8);
  }

  function dispose() {
    try { if (source && typeof source.disconnect === 'function') source.disconnect(); } catch (_) { /* ignore */ }
    try {
      for (const node of [preamp, ...filters, levelGain, analyser, boostGain, limiter]) {
        if (node && typeof node.disconnect === 'function') node.disconnect();
      }
    } catch (_) { /* ignore */ }
    try { if (ctx && typeof ctx.close === 'function' && ctx.state !== 'closed') ctx.close(); } catch (_) { /* ignore */ }
    source = null;
    attachedEl = null;
    filters = [];
    preamp = levelGain = analyser = boostGain = limiter = null;
    ctx = null;
  }

  function getState() {
    return {
      supported: supported(),
      attached: Boolean(attachedEl && source),
      ctxState: ctx?.state || 'none',
      enabled,
      loudnessLeveling,
      preset,
      boostDb,
      gains: [...gains],
      gainDb: currentGainDb,
      lastMeasuredDb,
    };
  }

  return {
    supported,
    attach,
    isAttached,
    resume,
    resetTrack,
    setEnabled,
    setGains,
    setPreset,
    setBoost,
    setLoudnessLeveling,
    resetAll,
    tick,
    dispose,
    getState,
  };
}