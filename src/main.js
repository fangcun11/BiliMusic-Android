import './styles.css';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { SmoothCanvas, initPixelFont } from './ui/index.js';
import { createMp3App } from './mp3/app.js';
import { loadPrefs } from './state/persist.js';
import { pickAppResolution } from './state/resolution.js';

const statusEl = document.getElementById('boot-status');
const canvas = document.getElementById('screen');
const stageInner = document.getElementById('stage-inner');

function isAndroidNative() {
  try {
    return Boolean(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android');
  } catch (_) {
    return false;
  }
}

function showBootError(err) {
  if (!statusEl) return;
  statusEl.hidden = false;
  const message = err && err.message ? err.message : String(err || '未知错误');
  statusEl.textContent = '界面启动失败\n' + message;
  console.error('[BiliMusic] boot error:', err);
}

async function loadPixelFonts() {
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    await Promise.all([
      document.fonts.load('500 12px Inter', 'BiliMusic 0123'),
      document.fonts.load('600 12px Inter', 'BiliMusic 0123'),
      document.fonts.load('700 24px Inter', 'BiliMusic 0123'),
    ]);
    await document.fonts.ready;
  } catch (err) {
    console.warn('[BiliMusic] 字体加载失败，继续使用系统回退字体', err);
  }
}

function parseForcedResolution(raw) {
  const m = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(String(raw || '').trim());
  if (!m) return null;
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  return { width, height };
}

function hideNativeSystemBars() {
  try {
    const ret = SystemBars.hide();
    if (ret && typeof ret.catch === 'function') ret.catch(() => {});
  } catch (_) { /* 浏览器/老壳没有 SystemBars 时静默降级 */ }
}

function setupNativeChrome() {
  if (!isAndroidNative()) return;
  document.documentElement.classList.add('native-android');
  try {
    const ret = SystemBars.setStyle({ style: SystemBarsStyle.Dark });
    if (ret && typeof ret.catch === 'function') ret.catch(() => {});
  } catch (_) { /* 老版本壳或插件缺失时静默降级 */ }
  // 沉浸式全屏：隐藏顶部状态栏与底部手势导航条
  hideNativeSystemBars();
  try {
    const p = CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) hideNativeSystemBars();
    });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (_) { /* ignore */ }
  // 退出软键盘 / 旋转屏幕 / 回到页面时，系统栏可能短暂重新出现，再收一次
  window.addEventListener('focusout', () => setTimeout(hideNativeSystemBars, 180));
  window.addEventListener('orientationchange', () => setTimeout(hideNativeSystemBars, 180));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') hideNativeSystemBars();
  });
  // 部分机型软键盘收起后会残留导航条，等动画结束再隐藏
  if (window.visualViewport) {
    let lastH = window.visualViewport.height;
    window.visualViewport.addEventListener('resize', () => {
      const h = window.visualViewport.height;
      if (h > lastH + 40) setTimeout(hideNativeSystemBars, 160);
      lastH = h;
    });
  }
}

function setupBackButton(app) {
  if (!isAndroidNative()) return;
  let disposed = false;
  let handle = null;
  Promise.resolve(CapApp.addListener('backButton', () => {
    const S = app.state;
    if (typeof app.actions.handleBack === 'function' && app.actions.handleBack()) return;
    if (S.screen === 'home') {
      if (typeof CapApp.minimizeApp === 'function') {
        const p = CapApp.minimizeApp();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      return;
    }
    app.actions.setScreen('home');
  })).then((created) => {
    if (disposed) {
      if (created && typeof created.remove === 'function') created.remove();
    } else {
      handle = created;
    }
  }).catch(() => {});
  window.addEventListener('pagehide', () => {
    disposed = true;
    if (handle && typeof handle.remove === 'function') {
      try { handle.remove(); } catch (_) { /* ignore */ }
    }
  }, { once: true });
}

async function boot() {
  try {
    if (!canvas) throw new Error('未找到画布元素');
    const native = isAndroidNative();
    setupNativeChrome();

    const params = new URLSearchParams(location.search);

    // 锤子风格界面使用高 DPI 平滑画布；逻辑分辨率仍按手机屏幕比例自动选择
    // 256×512 / 256×544 / 256×576，也支持 ?res=256x544 强制指定。
    const prefs = loadPrefs();
    const forced = parseForcedResolution(params.get('res') || '');
    const resolution = forced && forced.width >= 240 && forced.height >= 480
      ? { key: `${forced.width}x${forced.height}`, width: forced.width, height: forced.height }
      : pickAppResolution(prefs.resolution);
    const vc = new SmoothCanvas(canvas, {
      width: resolution.width,
      height: resolution.height,
    });

    const fitStage = () => {
      const el = stageInner || canvas.parentElement;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      vc.layout(w, h, window.devicePixelRatio || 1);
    };
    fitStage();
    if (typeof ResizeObserver !== 'undefined' && (stageInner || canvas.parentElement)) {
      const ro = new ResizeObserver(fitStage);
      ro.observe(stageInner || canvas.parentElement);
    } else {
      window.addEventListener('resize', fitStage);
      window.addEventListener('orientationchange', () => setTimeout(fitStage, 120));
    }

    await loadPixelFonts();
    initPixelFont();

    const app = createMp3App({ vc, prefs, onResolutionChange: fitStage });
    window.__biliMp3 = app;
    setupBackButton(app);
  } catch (err) {
    showBootError(err);
  }
}

boot();