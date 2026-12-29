/**
 * PixelUI — 运行在 LED VirtualCanvas 上的声明式点阵 UI 运行时。
 *
 * 根坐标 = 当前虚拟屏逻辑分辨率（256×512 / 256×544 / 256×576...）。
 * 负责：
 * - 调用 view(ui, now) 获取声明式组件树 → layoutTree → paintTree
 * - 脏标记 + 可配置 fps 的节流调度（默认 15fps，贴近古早 MP3 的低刷新感）
 * - Pressable / ScrollView 命中测试、按压态、点击 / 拖拽 / 滚轮
 * - 隐藏输入框（IME）桥接与按布局矩形定位
 */
import { TouchPanel } from 'led-physical-screen';
import { layoutTree } from './layout.js';
import { paintTree } from './paint.js';
import { withHookRender } from './hooks.js';

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function raf(fn) {
  if (typeof globalThis.requestAnimationFrame === 'function') return globalThis.requestAnimationFrame(fn);
  return setTimeout(() => fn(nowMs()), 16);
}

function cancelRaf(id) {
  if (!id) return;
  if (typeof globalThis.cancelAnimationFrame === 'function') globalThis.cancelAnimationFrame(id);
  else clearTimeout(id);
}

/* 4×4 Bayer 有序阈值，与旧原型换页着色器保持一致。 */
function bayer2(ax, ay) {
  const x = Math.floor(ax), y = Math.floor(ay);
  const v = x * 0.5 + y * y * 0.75;
  return v - Math.floor(v);
}
function bayer4(x, y) {
  return bayer2(x * 0.5, y * 0.5) * 0.25 + bayer2(x, y);
}
const BAYER4 = new Float32Array(16);
for (let y = 0; y < 4; y++) {
  for (let x = 0; x < 4; x++) BAYER4[(y & 3) * 4 + (x & 3)] = bayer4(x, y);
}
const TRANSITION_MS = 160;

export class PixelUI {
  constructor(vc, options = {}) {
    if (!vc) throw new Error('PixelUI requires a VirtualCanvas');
    this.vc = vc;
    this.ctx = options.ctx || vc.getContext('2d');
    this.width = vc.width;
    this.height = vc.height;
    this.smooth = !!vc.smooth;
    this.fps = options.fps ?? (this.smooth ? 30 : 15);
    if (this.smooth && typeof vc === 'object') {
      vc._onLayout = () => this.invalidate();
    }

    this.pressedId = null;
    this.hits = [];
    this._pointer = null;
    this._dirty = true;
    this._running = false;
    this._rafId = 0;
    this._lastNow = nowMs();
    this._lastDraw = -Infinity;
    this._updateFn = null;
    this._viewFn = null;
    this._disposed = false;

    this._ime = null;
    this._imeRect = null;
    this._imeFocused = false;
    this._imeComposing = false;
    this._transition = null;
    this._hookScopes = new Map();

    this.touch = options.touch || new TouchPanel(vc.displayCanvas, {
      width: this.width,
      height: this.height,
      ...(options.touchOptions || {}),
    });
    this._unsubTouch = this.touch.on('touch', (payload) => this._handleTouch(payload));

    this._boundResize = () => this._syncImePosition();
    this._boundLoop = (now) => this._loop(now);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', this._boundResize);
    }

    this._boundWheel = (e) => {
      if (this._disposed) return;
      const canvas = this.vc.displayCanvas;
      if (!canvas || typeof canvas.getBoundingClientRect !== 'function') return;
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const x = ((e.clientX - r.left) / r.width) * this.width;
      const y = ((e.clientY - r.top) / r.height) * this.height;
      const hit = this._hitAt(x, y);
      if (hit && typeof hit.onWheel === 'function') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        hit.onWheel({ x, y, deltaX: e.deltaX, deltaY: e.deltaY, hit, ui: this });
        this.invalidate();
      }
    };
    const target = this.vc.displayCanvas;
    if (target && typeof target.addEventListener === 'function') {
      target.addEventListener('wheel', this._boundWheel, { passive: false });
    }
  }

  get design() {
    return { width: this.width, height: this.height, ox: 0, oy: 0 };
  }

  getResolution() {
    return { width: this.width, height: this.height };
  }

  /** 虚拟屏逻辑分辨率变化后：同步根坐标、触摸尺寸并重绘。 */
  setResolution(width, height) {
    const w = Math.max(1, Math.round(Number(width) || this.width));
    const h = Math.max(1, Math.round(Number(height) || this.height));
    if (w === this.width && h === this.height) return this.getResolution();
    this.width = w;
    this.height = h;
    if (this.touch && typeof this.touch.setResolution === 'function') this.touch.setResolution(w, h);
    this.hits = [];
    this._pointer = null;
    this.pressedId = null;
    this._transition = null;
    this._imeRect = null;
    this.invalidate();
    return this.getResolution();
  }

  /** 挂载声明式页面：view(ui, now) 返回 RootCanvas 组件树。 */
  mount({ update = null, view = null } = {}) {
    this._updateFn = update;
    this._viewFn = view;
    this._hookScopes = new Map();
    this.invalidate();
    return this;
  }

  setFps(fps) {
    const n = Number(fps);
    if (Number.isFinite(n) && n >= 1 && n <= 120) {
      this.fps = n;
      this.invalidate();
    }
    return this.fps;
  }

  isPressed(id) {
    return id !== null && id !== undefined && this.pressedId === id;
  }

  invalidate() {
    this._dirty = true;
    return this;
  }

  start() {
    if (this._disposed || this._running) return this;
    this._running = true;
    this._lastNow = nowMs();
    this._lastDraw = -Infinity;
    this._rafId = raf(this._boundLoop);
    return this;
  }

  stop() {
    this._running = false;
    if (this._rafId) {
      cancelRaf(this._rafId);
      this._rafId = 0;
    }
    return this;
  }

  _loop(now) {
    if (!this._running || this._disposed) return;
    const dt = Math.min(0.05, Math.max(0.0001, (now - this._lastNow) / 1000 || 0.016));
    this._lastNow = now;
    if (this._updateFn) {
      const active = this._updateFn(dt, now);
      if (active) this._dirty = true;
    }
    const interval = 1000 / Math.max(1, this.fps);
    if (this._dirty && (this._lastDraw < 0 || now - this._lastDraw >= interval - 2)) {
      this.render(now);
    }
    this._rafId = raf(this._boundLoop);
  }

  /** 换页前抓取当前帧，下一次渲染开始 160ms Bayer 溶解转场（旧原型效果）。 */
  beginTransition() {
    if (this._disposed || this._transition || this.smooth) return false;
    const w = this.width, h = this.height;
    let prev = null;
    try {
      if (typeof this.ctx.getImageData === 'function') prev = this.ctx.getImageData(0, 0, w, h);
    } catch (_) { prev = null; }
    if (!prev || !prev.data || prev.data.length !== w * h * 4) return false;
    this._transition = { prev, start: null };
    this.invalidate();
    return true;
  }

  /** 立即绘制一帧。 */
  render(now = nowMs()) {
    if (this._disposed) return;
    const ctx = this.ctx;
    this._dirty = false;
    this._lastDraw = now;
    const sx = this.smooth ? (this.vc._scaleX || 1) : 1;
    const sy = this.smooth ? (this.vc._scaleY || 1) : 1;
    ctx.save();
    if (typeof ctx.setTransform === 'function') {
      if (this.smooth) ctx.setTransform(sx, 0, 0, sy, 0, 0);
      else ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = this.smooth;
    ctx.clearRect(0, 0, this.width, this.height);
    let hits = [];
    let imeRect = null;
    if (this._viewFn) {
      const env = { ui: this, now };
      const root = withHookRender(this, () => this._viewFn(this, now));
      if (root) {
        const laid = layoutTree(root, this.width, this.height, env);
        const painted = paintTree(ctx, laid, env);
        hits = painted.hits || [];
        imeRect = painted.imeRect || null;
      }
    }
    ctx.restore();
    this.hits = hits;
    this._imeRect = imeRect;
    if (!this.smooth) this._compositeTransition(now);
    this._syncImePosition();
  }

  _compositeTransition(now) {
    const tr = this._transition;
    if (!tr) return;
    if (tr.start === null) tr.start = now;
    const elapsed = now - tr.start;
    const trans = Math.min(1, Math.floor((elapsed / TRANSITION_MS) * 16) / 16);
    if (trans >= 1 || elapsed >= TRANSITION_MS) {
      this._transition = null;
      return;
    }
    const ctx = this.ctx;
    const w = this.width, h = this.height;
    let cur = null;
    try { cur = ctx.getImageData(0, 0, w, h); } catch (_) { cur = null; }
    if (!cur || !cur.data || cur.data.length !== tr.prev.data.length) {
      this._transition = null;
      return;
    }
    const out = cur.data;
    const prev = tr.prev.data;
    for (let y = 0; y < h; y++) {
      const row = (y & 3) * 4;
      for (let x = 0; x < w; x++) {
        const cut = BAYER4[row + (x & 3)] + 0.03125;
        if (trans < cut) {
          const i = (y * w + x) * 4;
          out[i] = prev[i];
          out[i + 1] = prev[i + 1];
          out[i + 2] = prev[i + 2];
          out[i + 3] = prev[i + 3];
        }
      }
    }
    ctx.putImageData(cur, 0, 0);
    this._dirty = true;
  }

  /* ---------------- 触摸 / 鼠标事件 ---------------- */

  _toRoot(payload) {
    const canvas = this.vc.displayCanvas;
    if (payload.pointerType !== 'synthetic' && canvas && typeof canvas.getBoundingClientRect === 'function' && Number.isFinite(Number(payload.clientX))) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          x: ((Number(payload.clientX) - rect.left) / rect.width) * this.width,
          y: ((Number(payload.clientY) - rect.top) / rect.height) * this.height,
        };
      }
    }
    return { x: Number(payload.x) || 0, y: Number(payload.y) || 0 };
  }

  _hitAt(x, y) {
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i];
      if (!h || x < h.x || x >= h.x + h.w || y < h.y || y >= h.y + h.h) continue;
      if (h.clip && (x < h.clip.x || x >= h.clip.x + h.clip.w || y < h.clip.y || y >= h.clip.y + h.clip.h)) continue;
      return h;
    }
    return null;
  }

  _handleTouch(payload) {
    if (!payload || this._disposed) return;
    const type = payload.type;
    const id = payload.id ?? 1;
    const now = Number.isFinite(payload.time) ? payload.time : nowMs();
    const p = this._toRoot(payload);

    if (type === 'down') {
      if (this._pointer) return;
      const hit = this._hitAt(p.x, p.y);
      // 点到新的可输入区域时不要先 blur 再 focus；点其它区域照旧收起键盘
      if (this._imeFocused && this._ime && payload.pointerType !== 'synthetic' && !(hit && hit.ime)) {
        this._ime.blur();
      }
      this._pointer = {
        id, sx: p.x, sy: p.y, x: p.x, y: p.y,
        t0: now, hit, moved: false,
      };
      if (hit) {
        this.pressedId = hit.id ?? null;
        if (typeof hit.onDown === 'function') {
          hit.onDown({ x: p.x, y: p.y, time: now, hit, ui: this });
        }
        this.invalidate();
      }
      return;
    }

    if (type === 'move') {
      const ptr = this._pointer;
      if (!ptr || ptr.id !== id) return;
      const prevX = ptr.x;
      const prevY = ptr.y;
      if (!ptr.moved && Math.hypot(p.x - ptr.sx, p.y - ptr.sy) > 4) {
        ptr.moved = true;
        this.pressedId = null;
      }
      ptr.x = p.x;
      ptr.y = p.y;
      if (ptr.hit && typeof ptr.hit.onDrag === 'function') {
        ptr.hit.onDrag({
          x: p.x, y: p.y,
          dx: p.x - prevX, dy: p.y - prevY,
          startX: ptr.sx, startY: ptr.sy,
          moved: ptr.moved,
          duration: now - ptr.t0,
          time: now,
          hit: ptr.hit,
          ui: this,
        });
        this.invalidate();
      }
      return;
    }

    if (type === 'up' || type === 'cancel') {
      const ptr = this._pointer;
      if (!ptr || ptr.id !== id) return;
      const prevX = ptr.x;
      const prevY = ptr.y;
      ptr.x = p.x;
      ptr.y = p.y;
      const cancelled = type === 'cancel';
      const duration = Math.max(0, now - ptr.t0);
      const hit = ptr.hit;
      if (hit) {
        if (typeof hit.onDrag === 'function') {
          hit.onDrag({
            x: p.x, y: p.y,
            dx: p.x - prevX, dy: p.y - prevY,
            startX: ptr.sx, startY: ptr.sy,
            moved: ptr.moved,
            duration,
            time: now,
            hit,
            ui: this,
          });
        }
        if (typeof hit.onUp === 'function') {
          hit.onUp({ x: p.x, y: p.y, moved: ptr.moved, duration, cancelled, time: now, hit, ui: this });
        }
        const tapAllowed = !cancelled && !ptr.moved && duration < 650;
        if (tapAllowed && typeof hit.onTap === 'function') {
          hit.onTap({ x: p.x, y: p.y, duration, time: now, hit, ui: this });
        }
      }
      this.pressedId = null;
      this._pointer = null;
      this.invalidate();
    }
  }

  /* ---------------- IME 隐藏输入框桥接 ---------------- */

  attachIme({ onChange, onFocus, onBlur, onEnter } = {}) {
    if (this._ime || typeof document === 'undefined') return this._ime;
    const input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.autocorrect = 'off';
    input.autocapitalize = 'off';
    input.spellcheck = false;
    input.setAttribute('enterkeyhint', 'done');
    input.className = 'pixel-ime';
    input.style.cssText = 'position:fixed;left:0;top:0;opacity:0;border:0;padding:0;margin:0;background:transparent;color:transparent;caret-color:transparent;font-size:16px;outline:none;z-index:10;display:none;';
    document.body.appendChild(input);
    input.addEventListener('compositionstart', () => { this._imeComposing = true; });
    input.addEventListener('compositionend', () => {
      this._imeComposing = false;
      if (typeof onChange === 'function') onChange(input.value);
    });
    input.addEventListener('focus', () => {
      this._imeFocused = true;
      if (typeof onFocus === 'function') onFocus(true);
      this.invalidate();
    });
    input.addEventListener('blur', () => {
      this._imeFocused = false;
      if (typeof onBlur === 'function') onBlur(false);
      this.invalidate();
    });
    input.addEventListener('input', () => {
      if (this._imeComposing) return;
      if (typeof onChange === 'function') onChange(input.value);
      this.invalidate();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (typeof onEnter === 'function') onEnter(input.value);
        else input.blur();
      }
    });
    this._ime = input;
    return input;
  }

  setImeValue(value) {
    if (!this._ime || this._imeComposing) return;
    const v = value ?? '';
    if (this._ime.value !== v) this._ime.value = v;
  }

  getImeValue() {
    return this._ime ? this._ime.value : '';
  }

  isImeFocused() {
    return this._imeFocused;
  }

  focusIme() {
    if (this._ime && document.activeElement !== this._ime) {
      try { this._ime.focus({ preventScroll: true }); } catch (_) { this._ime.focus(); }
    }
  }

  blurIme() {
    if (this._ime && document.activeElement === this._ime) this._ime.blur();
  }

  /** 手动指定 IME 浮层矩形（根坐标）；声明式页面通常由 Pressable({ ime: true }) 自动提供。 */
  setImeRect(rect) {
    if (rect && rect.visible !== false) {
      this._imeRect = { x: rect.x || 0, y: rect.y || 0, w: rect.w || 1, h: rect.h || 1, visible: true };
    } else {
      this._imeRect = null;
    }
    this._syncImePosition();
  }

  _syncImePosition() {
    const input = this._ime;
    if (!input) return;
    const rect = this._imeRect;
    if (!rect || !rect.visible) {
      input.style.display = 'none';
      return;
    }
    const canvas = this.vc.displayCanvas;
    if (!canvas || typeof canvas.getBoundingClientRect !== 'function') return;
    const cr = canvas.getBoundingClientRect();
    const sx = cr.width / this.width;
    const sy = cr.height / this.height;
    input.style.display = 'block';
    input.style.left = (cr.left + rect.x * sx) + 'px';
    input.style.top = (cr.top + rect.y * sy) + 'px';
    input.style.width = Math.max(1, rect.w * sx) + 'px';
    input.style.height = Math.max(1, rect.h * sy) + 'px';
  }

  /* ---------------- 生命周期 ---------------- */

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.stop();
    if (this._unsubTouch) this._unsubTouch();
    this._unsubTouch = null;
    if (this.touch && typeof this.touch.dispose === 'function') this.touch.dispose();
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', this._boundResize);
    }
    const target = this.vc.displayCanvas;
    if (target && this._boundWheel && typeof target.removeEventListener === 'function') {
      target.removeEventListener('wheel', this._boundWheel);
    }
    if (this._ime && this._ime.parentNode) this._ime.parentNode.removeChild(this._ime);
    this._ime = null;
    if (this._hookScopes) this._hookScopes.clear();
    this._hookScopes = null;
  }
}