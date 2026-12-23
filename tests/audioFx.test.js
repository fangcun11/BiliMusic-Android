import { describe, it, expect } from 'vitest';
import {
  EQ_BANDS,
  EQ_PRESETS,
  BOOST_STEPS,
  LOUDNESS_TARGET_DB,
  createAudioFx,
  flatGains,
  normalizeEqPreset,
  normalizeEqBands,
  normalizeBoostDb,
  nextPresetKey,
  nextBoostDb,
  presetGainList,
} from '../src/mp3/audioFx.js';

function makeParam(value = 0) {
  return {
    value,
    setTargetAtTime(next) { this.value = next; },
    setValueAtTime(next) { this.value = next; },
    cancelScheduledValues() {},
  };
}

function makeNode(extra = {}) {
  return {
    connected: [],
    connect(target) { this.connected.push(target); },
    disconnect() { this.connected = []; },
    ...extra,
  };
}

function makeFakeAudioContextClass() {
  const instances = [];
  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 1;
      this.destination = makeNode();
      this.sourceEls = [];
      this.resumeCalls = 0;
      this.closed = false;
      this.analyserData = new Float32Array(2048);
      this.nodes = { gains: [], filters: [], compressors: [], analysers: [] };
      instances.push(this);
    }
    createGain() {
      const node = makeNode({ gain: makeParam(1) });
      this.nodes.gains.push(node);
      return node;
    }
    createBiquadFilter() {
      const node = makeNode({ type: 'lowpass', frequency: makeParam(350), Q: makeParam(1), gain: makeParam(0) });
      this.nodes.filters.push(node);
      return node;
    }
    createAnalyser() {
      const ctx = this;
      const node = makeNode({
        fftSize: 2048,
        smoothingTimeConstant: 0,
        getFloatTimeDomainData(buf) { buf.set(ctx.analyserData.subarray(0, buf.length)); },
      });
      this.nodes.analysers.push(node);
      return node;
    }
    createDynamicsCompressor() {
      const node = makeNode({
        threshold: makeParam(-24),
        knee: makeParam(30),
        ratio: makeParam(12),
        attack: makeParam(0.003),
        release: makeParam(0.25),
      });
      this.nodes.compressors.push(node);
      return node;
    }
    createMediaElementSource(el) {
      this.sourceEls.push(el);
      return makeNode({ media: el });
    }
    resume() {
      this.resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }
    close() {
      this.closed = true;
      this.state = 'closed';
      return Promise.resolve();
    }
  }
  return { FakeAudioContext, instances };
}

describe('音效模块纯函数', () => {
  it('预设、频段、增强与循环顺序有效且能兜底非法值', () => {
    expect(EQ_BANDS).toHaveLength(10);
    expect(EQ_PRESETS.rock.gains).toHaveLength(10);
    expect(flatGains()).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(normalizeEqPreset('rock')).toBe('rock');
    expect(normalizeEqPreset('bad')).toBe('flat');
    expect(presetGainList('vocal')).toEqual(EQ_PRESETS.vocal.gains);
    expect(normalizeEqBands([20, -20, 3.4, 'x'])).toEqual([12, -12, 3, 0, 0, 0, 0, 0, 0, 0]);
    expect(normalizeBoostDb(99)).toBe(10);
    expect(normalizeBoostDb(-3)).toBe(0);
    expect(nextPresetKey('flat')).toBe('pop');
    expect(nextPresetKey('bass')).toBe('flat');
    expect(BOOST_STEPS).toEqual([0, 2, 4, 6, 8, 10]);
    expect(nextBoostDb(0)).toBe(2);
    expect(nextBoostDb(10)).toBe(0);
  });
});

describe('重写音效链路', () => {
  it('无 AudioContext 时不可用且 attach 失败', () => {
    const fx = createAudioFx({ AudioContextCtor: null });
    expect(fx.supported()).toBe(false);
    expect(fx.attach({})).toBe(false);
    expect(fx.getState().ctxState).toBe('none');
  });

  it('关闭时链路直通，开启后应用预设、增强和限幅器', () => {
    const { FakeAudioContext, instances } = makeFakeAudioContextClass();
    const fx = createAudioFx({ AudioContextCtor: FakeAudioContext });
    const el = { id: 'audio' };
    expect(fx.supported()).toBe(true);
    expect(fx.attach(el)).toBe(true);
    expect(instances).toHaveLength(1);
    const ctx = instances[0];
    expect(ctx.sourceEls).toHaveLength(1);
    expect(ctx.nodes.filters).toHaveLength(10);
    // 前置 → 10 段 EQ → 响度增益 → 分析器 → 增强 → 限幅 → 输出
    expect(ctx.nodes.analysers[0].connected).toContain(ctx.nodes.gains[2]);
    expect(ctx.nodes.compressors[0].connected).toContain(ctx.destination);
    expect(ctx.nodes.compressors[0].ratio.value).toBe(1);

    fx.setEnabled(true);
    fx.setPreset('rock');
    fx.setBoost(6);
    fx.setLoudnessLeveling(true);
    expect(ctx.nodes.filters[0].gain.value).toBe(3);
    expect(ctx.nodes.filters[3].gain.value).toBe(0);
    expect(ctx.nodes.compressors[0].ratio.value).toBe(10);
    expect(ctx.nodes.compressors[0].threshold.value).toBeLessThan(0);
    // 前置余量与 +6 dB 增强都在链路里生效
    expect(ctx.nodes.gains[0].gain.value).toBeLessThan(1);
    expect(ctx.nodes.gains[2].gain.value).toBeCloseTo(Math.pow(10, 6 / 20), 5);

    fx.setEnabled(false);
    expect(ctx.nodes.filters[0].gain.value).toBe(0);
    expect(ctx.nodes.gains[2].gain.value).toBe(1);
    expect(ctx.nodes.compressors[0].ratio.value).toBe(1);
  });

  it('同一音频元素只绑定一次 MediaElementSource，不重复接入', () => {
    const { FakeAudioContext, instances } = makeFakeAudioContextClass();
    const fx = createAudioFx({ AudioContextCtor: FakeAudioContext });
    const el = { id: 'a' };
    expect(fx.attach(el)).toBe(true);
    expect(fx.attach(el)).toBe(true);
    expect(instances[0].sourceEls).toHaveLength(1);
    expect(fx.attach({ id: 'b' })).toBe(false);
  });

  it('自动响度均衡：偏小音源缓慢提高增益，偏大音源降低增益，静音段不动作', () => {
    const { FakeAudioContext, instances } = makeFakeAudioContextClass();
    const fx = createAudioFx({ AudioContextCtor: FakeAudioContext });
    fx.attach({ id: 'a' });
    fx.setEnabled(true);
    fx.setLoudnessLeveling(true);
    const ctx = instances[0];
    const levelGain = ctx.nodes.gains[1];

    // 低于门限的输入不参与检测
    ctx.analyserData.fill(0.004);
    for (let i = 0; i < 20; i++) fx.tick(0.1);
    expect(fx.getState().gainDb).toBe(0);

    // 输入 RMS=0.1 ≈ -20 dBFS，累计 2 秒有效声音后给出整首 +3 dB 固定补偿
    ctx.analyserData.fill(0.1);
    for (let i = 0; i < 10; i++) fx.tick(0.1);
    expect(fx.getState().gainDb).toBe(0);
    for (let i = 0; i < 10; i++) fx.tick(0.1);
    expect(fx.getState().gainDb).toBeCloseTo(3, 5);
    expect(fx.getState().lastMeasuredDb).toBeCloseTo(20 * Math.log10(0.1), 4);
    expect(levelGain.gain.value).toBeCloseTo(Math.pow(10, 3 / 20), 5);
    // 锁定后不会因为后续段落变化继续追着改
    ctx.analyserData.fill(0.5);
    for (let i = 0; i < 30; i++) fx.tick(0.1);
    expect(fx.getState().gainDb).toBeCloseTo(3, 5);

    // 新曲目重置修正值
    fx.resetTrack();
    expect(fx.getState().gainDb).toBe(0);
    expect(levelGain.gain.value).toBe(1);

    // 输入 RMS=0.5 ≈ -6 dBFS，高于目标，整首降低到最大修正 -8 dB
    ctx.analyserData.fill(0.5);
    for (let i = 0; i < 20; i++) fx.tick(0.1);
    const loudGain = fx.getState().gainDb;
    expect(loudGain).toBeCloseTo(-8, 5);
    expect(loudGain).toBeGreaterThanOrEqual(-8);
    expect(LOUDNESS_TARGET_DB).toBe(-17);

    // 关闭响度均衡后不再修正，增益归零
    fx.setLoudnessLeveling(false);
    expect(fx.getState().gainDb).toBe(0);
    ctx.analyserData.fill(0.1);
    for (let i = 0; i < 20; i++) fx.tick(0.1);
    expect(fx.getState().gainDb).toBe(0);
  });

  it('挂起时 resume 并释放资源', () => {
    const { FakeAudioContext, instances } = makeFakeAudioContextClass();
    const fx = createAudioFx({ AudioContextCtor: FakeAudioContext });
    fx.attach({ id: 'a' });
    instances[0].state = 'suspended';
    fx.resume();
    expect(instances[0].resumeCalls).toBe(1);
    expect(fx.getState().ctxState).toBe('running');
    fx.dispose();
    expect(instances[0].closed).toBe(true);
    expect(fx.getState().attached).toBe(false);
  });
});