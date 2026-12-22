/**
 * 虚拟 LED 屏分辨率策略：按手机屏幕比例选择最接近的 32×32 模组合法分辨率，
 * 同时保留 18:9 / 19:9 / 20:9 三档手动覆盖。UI 设计画布固定 240×480，居中绘制。
 */
import { chooseResolutionForAspect } from 'led-physical-screen';

export const APP_RESOLUTIONS = Object.freeze([
  Object.freeze({ key: '256x512', width: 256, height: 512, ratio: '18:9' }),
  Object.freeze({ key: '256x544', width: 256, height: 544, ratio: '19:9' }),
  Object.freeze({ key: '256x576', width: 256, height: 576, ratio: '20:9' }),
]);

export const RESOLUTION_MODES = Object.freeze(['auto', ...APP_RESOLUTIONS.map((r) => r.key)]);
export const DEFAULT_RESOLUTION_MODE = 'auto';
export const MIN_APP_WIDTH = 240;
export const MIN_APP_HEIGHT = 480;

function viewportSize(viewport) {
  if (viewport && viewport.width > 0 && viewport.height > 0) {
    return { width: Number(viewport.width), height: Number(viewport.height) };
  }
  if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerHeight > 0) {
    return { width: window.innerWidth, height: window.innerHeight };
  }
  // 无 DOM 的测试环境给一个典型现代全面屏比例
  return { width: 424, height: 924 };
}

export function pickAppResolution(mode = DEFAULT_RESOLUTION_MODE, viewport = null) {
  const validMode = RESOLUTION_MODES.includes(mode) ? mode : DEFAULT_RESOLUTION_MODE;
  if (validMode !== 'auto') {
    const fixed = APP_RESOLUTIONS.find((r) => r.key === validMode) || APP_RESOLUTIONS[0];
    return { ...fixed, auto: false };
  }
  const { width, height } = viewportSize(viewport);
  const aspect = width / height;
  const picked = chooseResolutionForAspect(aspect, {
    minWidth: MIN_APP_WIDTH,
    minHeight: MIN_APP_HEIGHT,
    presets: APP_RESOLUTIONS,
  }) || APP_RESOLUTIONS[0];
  return { key: picked.key, width: picked.width, height: picked.height, ratio: picked.ratio, auto: true };
}

export function resolutionDisplay(mode = DEFAULT_RESOLUTION_MODE, viewport = null) {
  const r = pickAppResolution(mode, viewport);
  return r.auto ? `自动 ${r.width}×${r.height}` : `${r.width}×${r.height}`;
}
