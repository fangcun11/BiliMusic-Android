/**
 * Smartisan 风格平滑矢量图标。
 * 所有图标基于 24×24 视口绘制，通过颜色与尺寸缩放复用；
 * 与旧 1-bit 点阵图标共用同一批名称，另补充 settings 等常用图标。
 */

const TAU = Math.PI * 2;

function starPath(ctx, cx = 12, cy = 12.4, outer = 9.4, inner = 4.1) {
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function heartPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(12, 20.6);
  ctx.bezierCurveTo(10.5, 19.4, 3.2, 14.7, 3.2, 8.8);
  ctx.bezierCurveTo(3.2, 5.5, 5.8, 3.4, 8.6, 3.4);
  ctx.bezierCurveTo(10.2, 3.4, 11.4, 4.2, 12, 5.3);
  ctx.bezierCurveTo(12.6, 4.2, 13.8, 3.4, 15.4, 3.4);
  ctx.bezierCurveTo(18.2, 3.4, 20.8, 5.5, 20.8, 8.8);
  ctx.bezierCurveTo(20.8, 14.7, 13.5, 19.4, 12, 20.6);
  ctx.closePath();
}

function drawGlyph(ctx, name, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (name) {
    case 'ring13':
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(12, 12, 8.2, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(12, 12, 3.2, 0, TAU);
      ctx.fill();
      break;

    case 'knob9':
      ctx.beginPath();
      ctx.arc(12, 12, 9, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,248,235,0.45)';
      ctx.beginPath();
      ctx.arc(9.4, 8.8, 2.8, 0, TAU);
      ctx.fill();
      break;

    case 'back':
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(14.8, 5.2);
      ctx.lineTo(8.0, 12);
      ctx.lineTo(14.8, 18.8);
      ctx.stroke();
      break;

    case 'chevron':
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(9.2, 5.5);
      ctx.lineTo(15.8, 12);
      ctx.lineTo(9.2, 18.5);
      ctx.stroke();
      break;

    case 'close':
      ctx.lineWidth = 2.3;
      ctx.beginPath();
      ctx.moveTo(6, 6);
      ctx.lineTo(18, 18);
      ctx.moveTo(18, 6);
      ctx.lineTo(6, 18);
      ctx.stroke();
      break;

    case 'battery':
      ctx.lineWidth = 1.7;
      roundRectPath(ctx, 2.4, 7.2, 16.4, 9.6, 2.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(21, 10.2);
      ctx.lineTo(21, 13.8);
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.fillRect(5.2, 9.6, 4, 4.8);
      ctx.fillRect(10.2, 9.6, 3.2, 4.8);
      break;

    case 'user':
      ctx.beginPath();
      ctx.arc(12, 8.1, 4.1, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(12, 19.2, 7.4, 4.4, 0, 0, Math.PI);
      ctx.quadraticCurveTo(12, 20.4, 4.6, 19.2);
      ctx.fill();
      break;

    case 'star':
      ctx.beginPath();
      starPath(ctx, 12, 12.4, 9.6, 4.2);
      ctx.fill();
      break;

    case 'refresh':
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(12, 12, 7.2, -Math.PI * 0.55, Math.PI * 1.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(17.8, 4.5);
      ctx.lineTo(18.3, 9.8);
      ctx.lineTo(13.1, 8.7);
      ctx.closePath();
      ctx.fill();
      break;

    case 'logout':
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(9.5, 4.2);
      ctx.lineTo(5.2, 4.2);
      ctx.quadraticCurveTo(3.8, 4.2, 3.8, 5.6);
      ctx.lineTo(3.8, 18.4);
      ctx.quadraticCurveTo(3.8, 19.8, 5.2, 19.8);
      ctx.lineTo(9.5, 19.8);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(10.2, 12);
      ctx.lineTo(20.4, 12);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(17.2, 8.4);
      ctx.lineTo(20.8, 12);
      ctx.lineTo(17.2, 15.6);
      ctx.stroke();
      break;

    case 'heart':
      heartPath(ctx);
      ctx.lineWidth = 1.9;
      ctx.stroke();
      break;

    case 'heart_fill':
      heartPath(ctx);
      ctx.fill();
      break;

    case 'shuffle':
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(3.2, 6.2);
      ctx.lineTo(7.0, 6.2);
      ctx.lineTo(17.0, 17.8);
      ctx.lineTo(20.8, 17.8);
      ctx.moveTo(3.2, 17.8);
      ctx.lineTo(7.0, 17.8);
      ctx.lineTo(11.0, 13.2);
      ctx.moveTo(13.4, 10.4);
      ctx.lineTo(17.0, 6.2);
      ctx.lineTo(20.8, 6.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(18.1, 3.3);
      ctx.lineTo(21.2, 6.2);
      ctx.lineTo(18.1, 9.1);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(18.1, 14.9);
      ctx.lineTo(21.2, 17.8);
      ctx.lineTo(18.1, 20.7);
      ctx.closePath();
      ctx.fill();
      break;

    case 'prev':
      ctx.fillRect(4.4, 5.4, 2.4, 13.2);
      ctx.beginPath();
      ctx.moveTo(19.2, 5.2);
      ctx.lineTo(8.0, 12);
      ctx.lineTo(19.2, 18.8);
      ctx.closePath();
      ctx.fill();
      break;

    case 'next':
      ctx.fillRect(17.2, 5.4, 2.4, 13.2);
      ctx.beginPath();
      ctx.moveTo(4.8, 5.2);
      ctx.lineTo(16.0, 12);
      ctx.lineTo(4.8, 18.8);
      ctx.closePath();
      ctx.fill();
      break;

    case 'play':
      ctx.beginPath();
      ctx.moveTo(8.2, 5.2);
      ctx.lineTo(19.0, 12);
      ctx.lineTo(8.2, 18.8);
      ctx.closePath();
      ctx.fill();
      break;

    case 'pause':
      roundRectPath(ctx, 6.6, 5.2, 4.0, 13.6, 1.2);
      ctx.fill();
      roundRectPath(ctx, 13.4, 5.2, 4.0, 13.6, 1.2);
      ctx.fill();
      break;

    case 'playlist':
      ctx.lineWidth = 2.0;
      for (const y of [5.6, 12, 18.4]) {
        ctx.beginPath();
        ctx.arc(4.8, y, 1.3, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(8.6, y);
        ctx.lineTo(20.4, y);
        ctx.stroke();
      }
      break;

    case 'listCircle':
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(12, 12, 9.0, 0, TAU);
      ctx.stroke();
      ctx.lineWidth = 1.8;
      for (const y of [7.8, 12, 16.2]) {
        ctx.beginPath();
        ctx.arc(8.3, y, 1.15, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(11.4, y);
        ctx.lineTo(16.6, y);
        ctx.stroke();
      }
      break;

    case 'search':
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(10.4, 10.4, 6.0, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(15.0, 15.0);
      ctx.lineTo(20.2, 20.2);
      ctx.stroke();
      break;

    case 'disc':
      ctx.beginPath();
      ctx.arc(12, 12, 9.8, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.20)';
      ctx.lineWidth = 1.0;
      for (const r of [8.0, 6.4, 4.8]) {
        ctx.beginPath();
        ctx.arc(12, 12, r, 0, TAU);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.beginPath();
      ctx.arc(12, 12, 2.5, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(30,20,12,0.55)';
      ctx.beginPath();
      ctx.arc(12, 12, 0.9, 0, TAU);
      ctx.fill();
      break;

    case 'note':
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(10.1, 17.2);
      ctx.lineTo(10.1, 5.4);
      ctx.lineTo(18.4, 3.8);
      ctx.lineTo(18.4, 15.4);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(7.6, 17.7, 3.0, 2.3, -0.25, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(15.9, 15.9, 3.0, 2.3, -0.25, 0, TAU);
      ctx.fill();
      break;

    case 'speaker':
      ctx.beginPath();
      ctx.moveTo(3.2, 9.4);
      ctx.lineTo(7.0, 9.4);
      ctx.lineTo(12.6, 5.0);
      ctx.lineTo(12.6, 19.0);
      ctx.lineTo(7.0, 14.6);
      ctx.lineTo(3.2, 14.6);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(12.4, 12, 4.6, -0.9, 0.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(12.4, 12, 7.8, -0.8, 0.8);
      ctx.stroke();
      break;

    case 'settings': {
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.arc(12, 12, 3.0, 0, TAU);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(12 + Math.cos(a) * 5.4, 12 + Math.sin(a) * 5.4);
        ctx.lineTo(12 + Math.cos(a) * 8.8, 12 + Math.sin(a) * 8.8);
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(12, 12, 7.6, 0, TAU);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      break;
    }

    case 'signal':
      ctx.lineWidth = 2.0;
      for (let i = 0; i < 5; i++) {
        const h = 4 + i * 2.6;
        roundRectPath(ctx, 3.2 + i * 3.9, 19.5 - h, 2.5, h, 1.0);
        ctx.fill();
      }
      break;

    case 'musicList':
      ctx.lineWidth = 2.0;
      for (const y of [6.2, 12, 17.8]) {
        ctx.beginPath();
        ctx.moveTo(4.2, y);
        ctx.lineTo(19.8, y);
        ctx.stroke();
      }
      break;

    default:
      ctx.beginPath();
      ctx.arc(12, 12, 8, 0, TAU);
      ctx.lineWidth = 2;
      ctx.stroke();
      break;
  }
}

export function drawSmartIcon(ctx, name, cx, cy, size, color = '#2b2118', options = {}) {
  const s = Math.max(1, Number(size) || 16);
  const alpha = options.alpha === undefined ? 1 : options.alpha;
  if (alpha <= 0) return;
  ctx.save();
  if (alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
  // 轻量投影，让浅色图标在深色皮革/木纹上呈现压印质感。
  if (options.shadow !== false) {
    const shadowColor = options.shadowColor || 'rgba(28,16,8,0.30)';
    ctx.save();
    ctx.translate(cx - s / 2 + s * 0.035, cy - s / 2 + s * 0.045);
    ctx.scale(s / 24, s / 24);
    drawGlyph(ctx, name, shadowColor);
    ctx.restore();
  }
  ctx.translate(cx - s / 2, cy - s / 2);
  ctx.scale(s / 24, s / 24);
  drawGlyph(ctx, name, color);
  ctx.restore();
}

export const SMART_ICON_NAMES = Object.freeze([
  'ring13', 'knob9', 'back', 'battery', 'user', 'star', 'chevron', 'refresh',
  'logout', 'heart', 'heart_fill', 'shuffle', 'prev', 'next', 'play', 'pause',
  'playlist', 'listCircle', 'search', 'close', 'disc', 'note', 'speaker',
  'settings', 'signal', 'musicList',
]);
