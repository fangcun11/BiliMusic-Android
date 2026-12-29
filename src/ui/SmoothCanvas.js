/**
 * SmoothCanvas — 高 DPI 平滑 2D 画布，替代 LED 物理屏渲染管线。
 *
 * 对外接口与 VirtualCanvas 保持兼容（width/height/getContext/displayCanvas/
 * layout/setResolution/invalidate），供 PixelUI 与 TouchPanel 直接复用。
 * 逻辑坐标仍然是 256×512 / 544 / 576，绘制时按设备像素比放大，
 * 因此圆角、阴影、文字与矢量图标都能以高分辨率抗锯齿呈现。
 */
export class SmoothCanvas {
  constructor(canvas, options = {}) {
    if (!canvas) throw new Error('SmoothCanvas requires a canvas element');
    this.canvas = canvas;
    this.displayCanvas = canvas;
    this.smooth = true;
    this.led = null;
    this.width = Math.max(1, Math.round(Number(options.width) || 256));
    this.height = Math.max(1, Math.round(Number(options.height) || 512));
    this._ctx = canvas.getContext('2d', { alpha: false });
    this._hostW = 0;
    this._hostH = 0;
    this._dpr = 1;
    this._cssW = 0;
    this._cssH = 0;
    this._scaleX = 1;
    this._scaleY = 1;
    this._onLayout = null;
    if (!this._ctx) throw new Error('无法创建 2D 画布上下文');
  }

  getContext(type) {
    return type === '2d' ? this._ctx : null;
  }

  invalidate() {
    if (typeof this._onLayout === 'function') {
      try { this._onLayout(); } catch (_) { /* ignore */ }
    }
  }

  /** 切换逻辑分辨率，保持当前宿主区域重新计算缩放。 */
  setResolution(width, height) {
    const w = Math.max(1, Math.round(Number(width) || this.width));
    const h = Math.max(1, Math.round(Number(height) || this.height));
    if (w === this.width && h === this.height) return this;
    this.width = w;
    this.height = h;
    this._applySize();
    return this;
  }

  /** 宿主区域变化时调用：按逻辑比例等比适配并重设画布像素尺寸。 */
  layout(hostW, hostH, dpr = 1) {
    this._hostW = Math.max(1, Math.floor(Number(hostW) || 1));
    this._hostH = Math.max(1, Math.floor(Number(hostH) || 1));
    this._dpr = Math.min(3, Math.max(1, Number(dpr) || 1));
    this._applySize();
    return this;
  }

  _applySize() {
    const hostW = this._hostW;
    const hostH = this._hostH;
    if (!hostW || !hostH) return;
    const aspect = this.width / this.height;
    let cssW = hostW;
    let cssH = cssW / aspect;
    if (cssH > hostH) {
      cssH = hostH;
      cssW = cssH * aspect;
    }
    const pixelW = Math.max(1, Math.round(cssW * this._dpr));
    const pixelH = Math.max(1, Math.round(cssH * this._dpr));
    const style = this.canvas.style;
    if (style) {
      style.width = `${Math.round(cssW)}px`;
      style.height = `${Math.round(cssH)}px`;
    }
    if (this.canvas.width !== pixelW) this.canvas.width = pixelW;
    if (this.canvas.height !== pixelH) this.canvas.height = pixelH;
    this._cssW = cssW;
    this._cssH = cssH;
    this._scaleX = pixelW / this.width;
    this._scaleY = pixelH / this.height;
    if (typeof this._onLayout === 'function') {
      try { this._onLayout(); } catch (_) { /* ignore */ }
    }
  }

  /** 供事件坐标换算和调试使用。 */
  getMetrics() {
    return {
      width: this.width,
      height: this.height,
      cssWidth: this._cssW,
      cssHeight: this._cssH,
      scaleX: this._scaleX,
      scaleY: this._scaleY,
    };
  }
}
