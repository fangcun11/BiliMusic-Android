/**
 * Android 前台播放通知桥：
 * - 把播放态同步给原生 MediaPlaybackService（通知栏 / 锁屏控制走系统 MediaSession）；
 * - 接收通知栏按钮与拖动进度回传的命令事件。
 * 非 Android WebView 环境为空实现。
 */
export const MEDIA_COMMAND_EVENT = 'bilimusic:media-command';
const MEDIA_SEEK_EVENT = 'bilimusic:media-seek';

function bridge() {
  try {
    const C = globalThis?.Capacitor;
    if (!C || !C.isNativePlatform?.() || C.getPlatform?.() !== 'android') return null;
    return C.Plugins?.MediaBridge || null;
  } catch (_) {
    return null;
  }
}

export function syncNativeMedia(state) {
  const b = bridge();
  if (!b || typeof b.syncState !== 'function') return;
  try {
    const p = b.syncState(state);
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (_) { /* 通知权限被关闭等场景静默降级 */ }
}

export function stopNativeMedia() {
  const b = bridge();
  if (!b || typeof b.stop !== 'function') return;
  try {
    const p = b.stop();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (_) { /* ignore */ }
}

export function onNativeMediaCommand(handler) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
  const listener = (e) => {
    const cmd = e?.detail;
    if (cmd === 'play' || cmd === 'pause' || cmd === 'next' || cmd === 'prev') handler(cmd);
  };
  window.addEventListener(MEDIA_COMMAND_EVENT, listener);
  return () => window.removeEventListener(MEDIA_COMMAND_EVENT, listener);
}

export function onNativeMediaSeek(handler) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
  const listener = (e) => {
    const position = e?.detail;
    if (typeof position === 'number' && Number.isFinite(position)) handler(Math.max(0, position));
  };
  window.addEventListener(MEDIA_SEEK_EVENT, listener);
  return () => window.removeEventListener(MEDIA_SEEK_EVENT, listener);
}