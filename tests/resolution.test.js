import { describe, it, expect } from 'vitest';
import {
  APP_RESOLUTIONS,
  RESOLUTION_MODES,
  pickAppResolution,
  resolutionDisplay,
} from '../src/state/resolution.js';

describe('虚拟屏比例选择', () => {
  it('按手机视口比例自动选择最接近的分辨率', () => {
    expect(pickAppResolution('auto', { width: 424, height: 924 })).toMatchObject({
      key: '256x544', width: 256, height: 544, auto: true,
    });
    expect(pickAppResolution('auto', { width: 1080, height: 2400 })).toMatchObject({
      key: '256x576', width: 256, height: 576, auto: true,
    });
    expect(pickAppResolution('auto', { width: 1080, height: 1920 })).toMatchObject({
      key: '256x512', width: 256, height: 512, auto: true,
    });
  });

  it('支持手动三档覆盖，并过滤非法模式', () => {
    expect(RESOLUTION_MODES).toEqual(['auto', '256x512', '256x544', '256x576']);
    expect(APP_RESOLUTIONS).toHaveLength(3);
    expect(pickAppResolution('256x512', { width: 424, height: 924 })).toMatchObject({ width: 256, height: 512, auto: false });
    expect(pickAppResolution('256x576', { width: 1080, height: 1920 })).toMatchObject({ width: 256, height: 576, auto: false });
    expect(pickAppResolution('bogus', { width: 424, height: 924 })).toMatchObject({ key: '256x544', auto: true });
  });

  it('设置项文案自动显示当前实际分辨率', () => {
    expect(resolutionDisplay('auto', { width: 424, height: 924 })).toBe('自动 256×544');
    expect(resolutionDisplay('256x576', { width: 424, height: 924 })).toBe('256×576');
  });
});
