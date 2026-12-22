import './styles.css';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { VirtualCanvas } from 'led-physical-screen';
import { initPixelFont } from './ui/index.js';
import { createMp3App } from './mp3/app.js';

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
  statusEl.textContent = '虚拟屏启动失败\n' + message;
  console.error('[BiliMusic] boot error:', err);
}

async function loadPixelFonts() {
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    await Promise.all([
      document.fonts.load('12px ArkPixel', '国Aa0'),
      document.fonts.load('10px ArkPixel10', '国Aa0'),
    ]);
    await document.fonts.ready;
  } catch (err) {
    console.warn('[BiliMusic] 像素字体加载失败，继续使用回退字体', err);
  }
}

function setupNativeChrome() {
  if (!isAndroidNative()) return;
  document.documentElement.classList.add('native-android');
  try {
    const ret = SystemBars.setStyle({ style: SystemBarsStyle.Dark });
    if (ret && typeof ret.catch === 'function') ret.catch(() => {});
  } catch (_) { /* 老版本壳或插件缺失时静默降级 */ }
}

function setupBackButton(app) {
  if (!isAndroidNative()) return;
  let disposed = false;
  let handle = null;
  Promise.resolve(CapApp.addListener('backButton', () => {
    const S = app.state;
    if (S.settingsOpen) {
      S.settingsOpen = false;
      app.ui.invalidate();
      return;
    }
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
    const qualityParam = params.get('quality');
    const quality = ['low', 'medium', 'high'].includes(qualityParam || '') ? qualityParam : 'medium';

    // 256×512：满足 LED 库 32 倍数与 ≤128 模组约束；UI 设计画布 240×480 居中。
    // 2D 盖板模式，不启用任何 3D PBR / 环境贴图 / 视角拖拽。
    const vc = new VirtualCanvas(canvas, {
      width: 256,
      height: 512,
      coverMode: '2d',
      quality,
      autoLayout: false,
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

    const app = createMp3App({ vc });
    window.__biliMp3 = app;
    setupBackButton(app);
  } catch (err) {
    showBootError(err);
  }
}

boot();