/**
 * 1-bit 像素图标：从古早 MP3 原型移植，保持整数像素格与原始造型。
 * 每个图标按尺寸生成一次位图，再压缩成逐行 run（fillRect）缓存。
 */
class Pix {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.d = new Uint8Array(w * h);
  }
  set(x, y) {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && x < this.w && y >= 0 && y < this.h) this.d[y * this.w + x] = 1;
  }
  get(x, y) {
    return (x >= 0 && x < this.w && y >= 0 && y < this.h) ? this.d[y * this.w + x] : 0;
  }
  rect(x, y, w, h) {
    x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j);
  }
  ink(x0, y0, x1, y1, t) {
    t = t || 2;
    const len = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    const n = Math.max(1, Math.ceil(len * 2));
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      const x = Math.round(x0 + (x1 - x0) * k - (t - 1) / 2);
      const y = Math.round(y0 + (y1 - y0) * k - (t - 1) / 2);
      this.rect(x, y, t, t);
    }
  }
  fillCircle(cx, cy, r) {
    const R = r + 0.25, R2 = R * R;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= R2) this.set(x, y);
    }
  }
  fillEllipse(cx, cy, rx, ry) {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1.08) this.set(x, y);
    }
  }
  ring(cx, cy, r, thick) {
    const ro = r + 0.25, ri = Math.max(0, r - thick + 0.25);
    const ro2 = ro * ro, ri2 = ri * ri;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
      if (d2 <= ro2 && d2 > ri2) this.set(x, y);
    }
  }
  arc(cx, cy, r, thick, a0, a1) {
    const ro = r + 0.3, ri = Math.max(0, r - thick + 0.3);
    const ro2 = ro * ro, ri2 = ri * ri;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
      if (d2 > ro2 || d2 < ri2) continue;
      const a = Math.atan2(dy, dx);
      if (a >= a0 && a <= a1) this.set(x, y);
    }
  }
  poly(pts) {
    let minX = this.w, maxX = 0, minY = this.h, maxY = 0;
    for (const p of pts) {
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
    }
    minX = Math.max(0, Math.floor(minX)); maxX = Math.min(this.w - 1, Math.ceil(maxX));
    minY = Math.max(0, Math.floor(minY)); maxY = Math.min(this.h - 1, Math.ceil(maxY));
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
      }
      if (inside) this.set(x, y);
    }
  }
  sdRoundRect(cx, cy, hw, hh, rad, thick) {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const qx = Math.abs(x - cx) - hw + rad, qy = Math.abs(y - cy) - hh + rad;
      const d = Math.sqrt(Math.max(qx, 0) * Math.max(qx, 0) + Math.max(qy, 0) * Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
      if (d <= 0.1 && (thick <= 0 || d > -thick + 0.1)) this.set(x, y);
    }
  }
}

function flipX(p) {
  const q = new Pix(p.w, p.h);
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) q.d[y * p.w + x] = p.d[y * p.w + (p.w - 1 - x)];
  return q;
}

function heartPix(s, fill) {
  const p = new Pix(s, s), c = (s - 1) / 2, sc = (s - 1) / 2.75;
  const mask = new Uint8Array(s * s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const X = (x - c) / sc, Y = -(y - c) / sc + 0.06;
    const v = Math.pow(X * X + Y * Y - 1, 3) - X * X * Y * Y * Y;
    if (v <= 0) mask[y * s + x] = 1;
  }
  if (fill) { p.d.set(mask); return p; }
  const offs = [[-2, 0], [2, 0], [0, -2], [0, 2], [-1, -1], [1, -1], [-1, 1], [1, 1]];
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    if (!mask[y * s + x]) continue;
    let inner = true;
    for (const o of offs) {
      const xx = x + o[0], yy = y + o[1];
      if (xx < 0 || yy < 0 || xx >= s || yy >= s || !mask[yy * s + xx]) { inner = false; break; }
    }
    if (!inner) p.d[y * s + x] = 1;
  }
  return p;
}

function pixRows(rows) {
  const p = new Pix(rows[0].length, rows.length);
  for (let y = 0; y < rows.length; y++) for (let x = 0; x < rows[0].length; x++) if (rows[y][x] === '#') p.set(x, y);
  return p;
}

const ICON_BUILDERS = {
  ring13() {
    return pixRows([
      '....#####....', '..#########..', '.###.....###.', '.##.......##.',
      '###.......###', '##.........##', '##.........##', '##.........##',
      '###.......###', '.##.......##.', '.###.....###.', '..#########..',
      '....#####....',
    ]);
  },
  knob9() {
    return pixRows([
      '...###...', '..#####..', '.#######.', '#########', '#########',
      '#########', '.#######.', '..#####..', '...###...',
    ]);
  },
  back(s) {
    const p = new Pix(s, s), u = s / 18;
    p.ink(11.5 * u, 4.2 * u, 5.5 * u, 9.2 * u, 2);
    p.ink(5.5 * u, 9.2 * u, 11.5 * u, 14.2 * u, 2);
    p.ink(6 * u, 9.2 * u, 11 * u, 9.2 * u, 2);
    p.arc(11.2 * u, 13.2 * u, 4 * u, 2, -Math.PI / 2, 0.12);
    return p;
  },
  battery(s) {
    const p = new Pix(s, s), u = s / 17;
    const R = (x, y, w, h) => p.rect(Math.round(x * u), Math.round(y * u), Math.max(1, Math.round(w * u)), Math.max(1, Math.round(h * u)));
    R(1, 5, 13, 2); R(1, 10, 13, 2); R(1, 5, 2, 7); R(12, 5, 2, 7);
    R(14, 7, 2, 4);
    R(3, 8, 4, 2); R(8, 8, 3, 2);
    return p;
  },
  user(s) {
    const p = new Pix(s, s), u = s / 18;
    p.fillCircle(9 * u, 6.2 * u, 3.1 * u);
    p.fillEllipse(9 * u, 15.2 * u, 6 * u, 3.8 * u);
    return p;
  },
  star(s) {
    const p = new Pix(s, s), c = (s - 1) / 2;
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const r = (i % 2 === 0 ? 0.46 : 0.2) * s;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      pts.push([c + Math.cos(a) * r, c + Math.sin(a) * r]);
    }
    p.poly(pts);
    return p;
  },
  chevron(s) {
    const p = new Pix(s, s), u = s / 18;
    p.ink(6.5 * u, 4 * u, 12.5 * u, 9 * u, Math.max(2, Math.round(s * 0.11)));
    p.ink(12.5 * u, 9 * u, 6.5 * u, 14 * u, Math.max(2, Math.round(s * 0.11)));
    return p;
  },
  refresh(s) {
    const p = new Pix(s, s), u = s / 18;
    p.arc(9 * u, 9 * u, 5.6 * u, Math.max(2, Math.round(s * 0.11)), -Math.PI * 0.35, Math.PI * 1.35);
    p.poly([[12.2 * u, 1.8 * u], [13.4 * u, 6.2 * u], [9.2 * u, 5.2 * u]]);
    return p;
  },
  logout(s) {
    const p = new Pix(s, s), u = s / 18, t = Math.max(2, Math.round(s * 0.11));
    p.ink(4 * u, 3 * u, 4 * u, 15 * u, t);
    p.ink(4 * u, 3 * u, 9 * u, 3 * u, t);
    p.ink(4 * u, 15 * u, 9 * u, 15 * u, t);
    p.ink(8 * u, 9 * u, 15 * u, 9 * u, t);
    p.ink(12 * u, 6 * u, 15 * u, 9 * u, t);
    p.ink(12 * u, 12 * u, 15 * u, 9 * u, t);
    return p;
  },
  heart(s) { return heartPix(s, false); },
  heart_fill(s) { return heartPix(s, true); },
  shuffle(s) {
    const p = new Pix(s, s), u = s / 20;
    const I = (a, b, c, d, t) => p.ink(a * u, b * u, c * u, d * u, t || 2);
    I(1.5, 5, 4.5, 5); I(4.5, 5, 10.5, 12); I(10.5, 12, 14, 12);
    I(12.4, 9.2, 15.5, 12); I(12.4, 14.8, 15.5, 12);
    I(1.5, 14, 4.5, 14); I(4.5, 14, 7.2, 11.2);
    I(9.2, 9.4, 11.6, 5); I(11.6, 5, 13.6, 5);
    I(12.2, 2.2, 15.3, 5); I(12.2, 7.8, 15.3, 5);
    return p;
  },
  prev(s) {
    const p = new Pix(s, s), c = (s - 1) / 2;
    const th = Math.max(2, Math.round(s * 0.075));
    p.ring(c, c, s / 2 - 2.2, th);
    const h = Math.round(s * 0.44), y0 = Math.round(c - h / 2);
    const bw = Math.max(2, Math.round(s * 0.10));
    const xb = Math.round(c - s * 0.20);
    p.rect(xb, y0, bw, h);
    const baseX = xb + bw + Math.round(s * 0.24), tipX = xb + bw - 1 + Math.round(s * 0.02);
    p.poly([[baseX, y0], [baseX, y0 + h - 1], [tipX, c]]);
    return p;
  },
  next(s) {
    const p = new Pix(s, s), c = (s - 1) / 2;
    const th = Math.max(2, Math.round(s * 0.075));
    p.ring(c, c, s / 2 - 2.2, th);
    const h = Math.round(s * 0.44), y0 = Math.round(c - h / 2);
    const bw = Math.max(2, Math.round(s * 0.10));
    const xb = Math.round(c + s * 0.20) - bw;
    p.rect(xb, y0, bw, h);
    const baseX = xb - Math.round(s * 0.24), tipX = xb + bw - 1 - Math.round(s * 0.02);
    p.poly([[baseX, y0], [baseX, y0 + h - 1], [tipX, c]]);
    return p;
  },
  play(s) {
    const p = new Pix(s, s), c = (s - 1) / 2;
    p.ring(c, c, s / 2 - 2.2, Math.max(2, Math.round(s * 0.075)));
    p.poly([[c - 0.18 * s, c - 0.25 * s], [c - 0.18 * s, c + 0.25 * s], [c + 0.30 * s, c]]);
    return p;
  },
  pause(s) {
    const p = new Pix(s, s), c = (s - 1) / 2;
    p.ring(c, c, s / 2 - 2.2, Math.max(2, Math.round(s * 0.075)));
    const bw = Math.round(s * 0.15), bh = Math.round(s * 0.48), gap = Math.round(s * 0.13);
    const y0 = Math.round(c - bh / 2);
    p.rect(Math.round(c - gap / 2 - bw), y0, bw, bh);
    p.rect(Math.round(c + gap / 2), y0, bw, bh);
    return p;
  },
  playlist(s) {
    const p = new Pix(s, s), u = s / 20;
    for (const y of [4.5, 10, 15.5]) {
      p.fillCircle(3.4 * u, y * u, 1.35 * u);
      p.rect(7 * u, (y - 1) * u, 11.2 * u, 2 * u);
    }
    return p;
  },
  listCircle(s) {
    const p = new Pix(s, s), c = (s - 1) / 2;
    p.ring(c, c, s / 2 - 2.3, Math.max(2, Math.round(s * 0.062)));
    const rows = [Math.round(c - 8), Math.round(c), Math.round(c + 8)];
    const dotX = Math.round(s * 0.30), lineX = Math.round(s * 0.43), lineW = Math.round(s * 0.29);
    for (const y of rows) {
      p.fillCircle(dotX, y, Math.max(1.2, s * 0.04));
      p.rect(lineX, y - 1, lineW, 2);
    }
    return p;
  },
  search(s) {
    const p = new Pix(s, s);
    const cx = s * 0.40, cy = s * 0.40, r = s * 0.27;
    const th = Math.max(2, Math.round(s * 0.085));
    p.ring(cx, cy, r, th);
    p.ink(cx + r * 0.72, cy + r * 0.72, s * 0.86, s * 0.86, Math.max(2, Math.round(s * 0.11)));
    return p;
  },
  close(s) {
    const p = new Pix(s, s);
    p.ink(3, 3, s - 4, s - 4, 2);
    p.ink(s - 4, 3, 3, s - 4, 2);
    return p;
  },
  disc(s) {
    const p = new Pix(s, s), c = (s - 1) / 2;
    p.sdRoundRect(c, c, s / 2 - 2.5, s / 2 - 2.5, s * 0.2, Math.max(2, Math.round(s * 0.07)));
    p.ring(c, c, s * 0.25, Math.max(2, Math.round(s * 0.065)));
    p.fillCircle(c, c, s * 0.065);
    return p;
  },
  note(s) {
    const p = new Pix(s, s);
    const stemW = Math.max(2, Math.round(s * 0.085));
    const stemX = Math.round(s * 0.38);
    const top = Math.round(s * 0.15), bottom = Math.round(s * 0.76);
    p.rect(stemX, top, stemW, bottom - top + 1);
    p.fillEllipse(stemX - stemW * 0.5, bottom, s * 0.17, s * 0.12);
    const flagW = Math.round(s * 0.25);
    p.rect(stemX, top, flagW + stemW, stemW);
    p.rect(stemX + flagW, top, stemW, Math.max(stemW + 1, Math.round(s * 0.14)));
    return p;
  },
  speaker(s) {
    const p = new Pix(s, s), u = s / 14;
    p.rect(1 * u, 5 * u, 3 * u, 4 * u);
    p.poly([[3.4 * u, 4.8 * u], [7.2 * u, 1.8 * u], [7.2 * u, 12.2 * u], [3.4 * u, 9.2 * u]]);
    p.arc(7 * u, 7 * u, 4.1 * u, 1.5, -0.95, 0.95);
    p.arc(7 * u, 7 * u, 6.6 * u, 1.5, -0.8, 0.8);
    return p;
  },
};

const iconRunCache = new Map();

/** 返回图标在指定尺寸下的逐行像素 run：[y, x, w]。 */
export function getIconRuns(name, size) {
  const s = Math.max(1, Math.round(size));
  const key = `${name}|${s}`;
  if (iconRunCache.has(key)) return iconRunCache.get(key);
  const builder = ICON_BUILDERS[name];
  if (!builder) return null;
  const pix = builder(s);
  const runs = [];
  for (let y = 0; y < pix.h; y++) {
    let x = 0;
    while (x < pix.w) {
      if (!pix.d[y * pix.w + x]) { x++; continue; }
      const start = x;
      while (x < pix.w && pix.d[y * pix.w + x]) x++;
      runs.push([y, start, x - start]);
    }
  }
  const out = { w: s, h: s, runs };
  iconRunCache.set(key, out);
  return out;
}

export const ICON_NAMES = Object.freeze(Object.keys(ICON_BUILDERS));
export { Pix, flipX, heartPix, pixRows };