import { describe, it, expect } from 'vitest';
import {
  PREFS_KEY,
  LEGACY_PREFS_KEY,
  DEFAULT_PREFS,
  normalizePrefs,
  loadPrefs,
  savePrefs,
  restorePlayback,
} from '../src/state/persist.js';

function memStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    _dump: () => Object.fromEntries(map),
  };
}

describe('本地偏好规范化与持久化', () => {
  it('无数据或非法输入时回落默认值', () => {
    expect(normalizePrefs(null)).toEqual({
      liked: [],
      mode: 0,
      qualityPref: 2,
      autoCache: false,
      cacheLimitMb: 1024,
      fxEnabled: false,
      loudnessLeveling: true,
      eqPreset: 'flat',
      eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      boostDb: 0,
      frameRate: 15,
      resolution: 'auto',
      led: { bloom: true, glass: true, brightness: 1, ghosting: false },
      last: { bvid: '', posMs: 0 },
    });
    const p = normalizePrefs({
      mode: 9, qualityPref: -1, autoCache: 'yes', cacheLimitMb: 123,
      fxEnabled: 'yes', loudnessLeveling: 'no', eqPreset: 'unknown', boostDb: 99,
      frameRate: 99, resolution: 'bad', led: { brightness: 0.5, bloom: 'yes' }, last: { posMs: -50 },
    });
    expect(p.mode).toBe(DEFAULT_PREFS.mode);
    expect(p.qualityPref).toBe(2);
    expect(p.autoCache).toBe(false);
    expect(p.cacheLimitMb).toBe(1024);
    expect(p.fxEnabled).toBe(false);
    expect(p.loudnessLeveling).toBe(true);
    expect(p.eqPreset).toBe('flat');
    expect(p.eqBands).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(p.boostDb).toBe(10);
    expect(p.frameRate).toBe(15);
    expect(p.resolution).toBe('auto');
    expect(p.led).toEqual({ bloom: true, glass: true, brightness: 1, ghosting: false });
    expect(p.last).toEqual({ bvid: '', posMs: 0 });
  });

  it('点赞 bvid 去重并过滤非法值', () => {
    const p = normalizePrefs({ liked: ['BV1', 'BV1', '', 3, null, 'BV2'] });
    expect(p.liked).toEqual(['BV1', 'BV2']);
  });

  it('savePrefs / loadPrefs 往返一致，损坏 JSON 回退默认', () => {
    const st = memStorage();
    const prefs = {
      liked: ['BV1', 'BV9'],
      mode: 2,
      qualityPref: 1,
      autoCache: true,
      cacheLimitMb: 2048,
      fxEnabled: true,
      loudnessLeveling: false,
      eqPreset: 'rock',
      eqBands: [3, 3, 2, 0, -1, 0, 1, 2, 3, 3],
      boostDb: 6,
      frameRate: 30,
      resolution: '256x544',
      led: { bloom: false, glass: true, brightness: 0.8, ghosting: false },
      last: { bvid: 'BV9', posMs: 12345 },
    };
    expect(savePrefs(prefs, st)).toBe(true);
    expect(loadPrefs(st)).toEqual(prefs);
    st.setItem(PREFS_KEY, '{bad json');
    expect(loadPrefs(st)).toEqual(normalizePrefs(null));
  });

  it('从 v1 旧存档迁移时保留其它偏好，但把默认开启的灯珠余辉重置为关', () => {
    const st = memStorage();
    st.setItem(LEGACY_PREFS_KEY, JSON.stringify({
      liked: ['BV1'], mode: 2, frameRate: 30,
      led: { bloom: false, glass: true, brightness: 0.8, ghosting: true },
      last: { bvid: 'BV1', posMs: 5000 },
    }));
    const p = loadPrefs(st);
    expect(p.liked).toEqual(['BV1']);
    expect(p.mode).toBe(2);
    expect(p.autoCache).toBe(false);
    expect(p.cacheLimitMb).toBe(1024);
    expect(p.fxEnabled).toBe(false);
    expect(p.loudnessLeveling).toBe(true);
    expect(p.eqPreset).toBe('flat');
    expect(p.boostDb).toBe(0);
    expect(p.frameRate).toBe(30);
    expect(p.led).toEqual({ bloom: false, glass: true, brightness: 0.8, ghosting: false });
    expect(p.last).toEqual({ bvid: 'BV1', posMs: 5000 });
  });

  it('storage 不可用时不抛错', () => {
    const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    expect(loadPrefs(broken)).toEqual(normalizePrefs(null));
    expect(savePrefs(DEFAULT_PREFS, broken)).toBe(false);
    expect(savePrefs(DEFAULT_PREFS, null)).toBe(false);
  });
});

describe('播放位置恢复', () => {
  const items = [
    { bvid: 'BV1', duration: 15 },
    { bvid: 'BV2', duration: 200 },
  ];

  it('按 bvid 定位并裁剪到时长以内', () => {
    expect(restorePlayback(items, { bvid: 'BV2', posMs: 30000 })).toEqual({ index: 1, posMs: 30000 });
    // 200s 歌曲最多恢复到 199s，避免一打开就播完
    expect(restorePlayback(items, { bvid: 'BV2', posMs: 999999 })).toEqual({ index: 1, posMs: 199000 });
  });

  it('找不到曲目或列表为空时回落第一首', () => {
    expect(restorePlayback(items, { bvid: 'BV404', posMs: 5000 })).toEqual({ index: 0, posMs: 0 });
    expect(restorePlayback(items, null)).toEqual({ index: 0, posMs: 0 });
    expect(restorePlayback([], { bvid: 'BV1', posMs: 5000 })).toEqual({ index: 0, posMs: 0 });
  });

  it('零时长曲目不恢复进度', () => {
    expect(restorePlayback([{ bvid: 'BV0', duration: 0 }], { bvid: 'BV0', posMs: 5000 })).toEqual({ index: 0, posMs: 0 });
  });
});