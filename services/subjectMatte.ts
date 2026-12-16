// Client-side subject matting for the AI restore flow.
//
// Gemini's image models cannot return an alpha channel, so the restore flow asks the AI
// to put the restored subject on one flat chroma-key colour (green/magenta/blue) and
// turns that colour into transparency here, in the browser:
//   1. measure how strongly each pixel leans towards the key colour ("key-ness"),
//      normalised by the key-ness actually measured on the image border (the AI's
//      "pure green" is rarely exactly #00FF00),
//   2. map key-ness to alpha with a tolerance/softness ramp,
//   3. remove the key colour's spill (tint) from the subject's edges,
//   4. optionally choke (erode) and feather (blur) the alpha edge.
// Everything runs on cached pixel data, so the refine sliders update instantly.

import type { CSSProperties } from 'react';

export type KeyColorId = 'green' | 'magenta' | 'blue';

export const KEY_COLORS: Record<KeyColorId, { hex: string; label: string; rgb: [number, number, number] }> = {
  green: { hex: '#00FF00', label: 'Xanh lá', rgb: [0, 255, 0] },
  magenta: { hex: '#FF00FF', label: 'Hồng tím', rgb: [255, 0, 255] },
  blue: { hex: '#0000FF', label: 'Xanh dương', rgb: [0, 0, 255] },
};

export interface MatteOptions {
  tolerance: number; // 0..100 — higher removes more of the colours close to the key
  softness: number;  // 0..100 — width of the partially transparent ramp at the edge
  choke: number;     // 0..5 px — shrink the subject edge to cut off a leftover fringe
  feather: number;   // 0..5 px — blur the alpha edge
  despill: number;   // 0..100 — remove the key colour's tint from hair/skin edges
}

export const DEFAULT_MATTE: MatteOptions = { tolerance: 35, softness: 40, choke: 1, feather: 1, despill: 80 };

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

const imageToCanvas = (img: HTMLImageElement, maxEdge?: number): HTMLCanvasElement => {
  const scale = maxEdge ? Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight)) : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
};

// How strongly an RGB pixel leans towards the key colour, 0 (not at all) .. ~1 (pure key).
// Relative to the pixel's own brightness, so dark/shaded key areas still count, but damped
// near black where tiny channel differences are only noise.
const keyness = (key: KeyColorId, r: number, g: number, b: number): number => {
  let main: number, other: number;
  if (key === 'green') { main = g; other = r > b ? r : b; }
  else if (key === 'blue') { main = b; other = r > g ? r : g; }
  else { main = r < b ? r : b; other = g; } // magenta: red AND blue high, green low
  const diff = main - other;
  if (diff <= 0 || main <= 0) return 0;
  return (diff / main) * clamp01(diff / 48);
};

// Remove the key colour's tint by pulling the key channel(s) down towards the others.
const despillPixel = (key: KeyColorId, px: Uint8ClampedArray, i: number, amount: number) => {
  const r = px[i], g = px[i + 1], b = px[i + 2];
  if (key === 'green') {
    const limit = r > b ? r : b;
    if (g > limit) px[i + 1] = g - (g - limit) * amount;
  } else if (key === 'blue') {
    const limit = r > g ? r : g;
    if (b > limit) px[i + 2] = b - (b - limit) * amount;
  } else {
    const m = r < b ? r : b;
    if (m > g) { px[i] = r - (m - g) * amount; px[i + 2] = b - (m - g) * amount; }
  }
};

// Separable min (erode) / box-blur filters on an alpha plane.
const erodeAlpha = (alpha: Float32Array, w: number, h: number, radius: number) => {
  if (radius <= 0) return;
  const tmp = new Float32Array(alpha.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = 1;
      const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
      for (let k = x0; k <= x1; k++) { const v = alpha[row + k]; if (v < m) m = v; }
      tmp[row + x] = m;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 1;
      const y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
      for (let k = y0; k <= y1; k++) { const v = tmp[k * w + x]; if (v < m) m = v; }
      alpha[y * w + x] = m;
    }
  }
};

const blurAlpha = (alpha: Float32Array, w: number, h: number, radius: number) => {
  if (radius <= 0) return;
  const tmp = new Float32Array(alpha.length);
  const span = radius * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) s += alpha[row + Math.min(w - 1, Math.max(0, x + k))];
      tmp[row + x] = s / span;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) s += tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x];
      alpha[y * w + x] = s / span;
    }
  }
};

export interface Keyer {
  width: number;
  height: number;
  /** Draws the keyed (transparent-background) subject into `target`, resizing it to the image. */
  renderTo: (target: HTMLCanvasElement, key: KeyColorId, matte: MatteOptions) => void;
  /** Returns the keyed subject as a PNG data URL. */
  toDataUrl: (key: KeyColorId, matte: MatteOptions) => string;
}

/** Loads an AI output (subject on a flat key colour) once and keys it as often as needed. */
export const createKeyer = async (src: string): Promise<Keyer> => {
  const img = await loadImage(src);
  const source = imageToCanvas(img, 4096);
  const w = source.width, h = source.height;
  const srcPx = source.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;

  // Border statistics per key colour: the actual background colour and its key-ness,
  // measured on pixels in the outer 3% band that clearly belong to the key background.
  const borderCache = new Map<KeyColorId, { k: number; rgb: [number, number, number] }>();
  const borderStats = (key: KeyColorId) => {
    const cached = borderCache.get(key);
    if (cached) return cached;
    const band = Math.max(2, Math.round(Math.min(w, h) * 0.03));
    const ks: number[] = [];
    let sr = 0, sg = 0, sb = 0, n = 0;
    const step = Math.max(1, Math.floor(Math.max(w, h) / 600));
    for (let y = 0; y < h; y += step) {
      const inBandY = y < band || y >= h - band;
      for (let x = 0; x < w; x += step) {
        if (!inBandY && x >= band && x < w - band) continue;
        const i = (y * w + x) * 4;
        const k = keyness(key, srcPx[i], srcPx[i + 1], srcPx[i + 2]);
        if (k > 0.3) { ks.push(k); sr += srcPx[i]; sg += srcPx[i + 1]; sb += srcPx[i + 2]; n++; }
      }
    }
    let result: { k: number; rgb: [number, number, number] };
    if (n < 20) {
      result = { k: 1, rgb: KEY_COLORS[key].rgb };
    } else {
      ks.sort((a, b) => a - b);
      result = { k: Math.max(0.35, ks[Math.floor(ks.length / 2)]), rgb: [sr / n, sg / n, sb / n] };
    }
    borderCache.set(key, result);
    return result;
  };

  const compute = (key: KeyColorId, matte: MatteOptions): ImageData => {
    const { k: bgK } = borderStats(key);
    const hi = 1 - (clamp01(matte.tolerance / 100)) * 0.7;          // key-ness at/above which alpha = 0
    const lo = Math.max(0.01, hi - 0.02 - clamp01(matte.softness / 100) * 0.7); // at/below which alpha = 1
    const n = w * h;
    const alpha = new Float32Array(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const k = Math.min(1, keyness(key, srcPx[i], srcPx[i + 1], srcPx[i + 2]) / bgK);
      alpha[p] = k >= hi ? 0 : k <= lo ? 1 : 1 - (k - lo) / (hi - lo);
    }
    erodeAlpha(alpha, w, h, Math.round(matte.choke));
    blurAlpha(alpha, w, h, Math.round(matte.feather));

    const out = new ImageData(w, h);
    const px = out.data;
    const despill = clamp01(matte.despill / 100);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const a = alpha[p];
      if (a <= 0.004) { px[i + 3] = 0; continue; }
      // Edge pixels are a mix of subject and key colour; despill (below) removes the key
      // tint. A full un-mix with the estimated alpha was tried and left a pink fringe
      // whenever alpha was slightly off, so colours are kept as observed.
      const r = srcPx[i], g = srcPx[i + 1], b = srcPx[i + 2];
      px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a * 255;
      if (despill > 0) despillPixel(key, px, i, despill);
    }
    return out;
  };

  const renderTo = (target: HTMLCanvasElement, key: KeyColorId, matte: MatteOptions) => {
    if (target.width !== w) target.width = w;
    if (target.height !== h) target.height = h;
    target.getContext('2d')!.putImageData(compute(key, matte), 0, 0);
  };

  return {
    width: w,
    height: h,
    renderTo,
    toDataUrl: (key, matte) => {
      const c = document.createElement('canvas');
      renderTo(c, key, matte);
      return c.toDataURL('image/png');
    },
  };
};

/** One-shot keying: subject on a flat key colour → transparent PNG data URL. */
export const keyOutBackground = async (src: string, key: KeyColorId, matte: MatteOptions = DEFAULT_MATTE): Promise<string> =>
  (await createKeyer(src)).toDataUrl(key, matte);

/** Flattens a transparent PNG onto a solid colour (e.g. the key colour before sending it to the AI). */
export const flattenOnColor = async (src: string, color: string): Promise<string> => {
  const img = await loadImage(src);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL('image/png');
};

/**
 * Picks the key colour least likely to collide with the subject: green unless the photo
 * already contains a lot of green (jade, uniforms, foliage…), then magenta, then blue.
 */
export const suggestKeyColor = async (src: string): Promise<KeyColorId> => {
  try {
    const canvas = imageToCanvas(await loadImage(src), 256);
    const px = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height).data;
    const order: KeyColorId[] = ['green', 'magenta', 'blue'];
    const share = order.map(key => {
      let hits = 0;
      for (let i = 0; i < px.length; i += 4) if (keyness(key, px[i], px[i + 1], px[i + 2]) > 0.3) hits++;
      return hits / (px.length / 4);
    });
    const firstClean = order.findIndex((_, i) => share[i] < 0.01);
    if (firstClean >= 0) return order[firstClean];
    return order[share.indexOf(Math.min(...share))];
  } catch {
    return 'green';
  }
};

// ---------- Background painting (solid colours and CSS linear-gradients) ----------

const splitTopLevel = (s: string): string[] => {
  const parts: string[] = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
};

const SIDE_ANGLES: Record<string, number> = {
  'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270,
  'to top right': 45, 'to right top': 45, 'to bottom right': 135, 'to right bottom': 135,
  'to bottom left': 225, 'to left bottom': 225, 'to top left': 315, 'to left top': 315,
};

/**
 * Paints a background — a CSS colour or a CSS `linear-gradient(...)` as configured in
 * Admin › Backgrounds — onto a canvas. Other gradient kinds fall back to their first colour.
 */
export const paintBackground = (ctx: CanvasRenderingContext2D, w: number, h: number, background: string) => {
  const value = (background || '').trim();
  const lg = /^(?:repeating-)?linear-gradient\((.*)\)$/i.exec(value);
  if (lg) {
    const parts = splitTopLevel(lg[1]);
    let angleDeg = 180;
    const first = parts[0]?.toLowerCase() || '';
    const deg = /^(-?[\d.]+)(deg|turn|rad|grad)$/.exec(first);
    if (deg) {
      const v = parseFloat(deg[1]);
      angleDeg = deg[2] === 'turn' ? v * 360 : deg[2] === 'rad' ? (v * 180) / Math.PI : deg[2] === 'grad' ? v * 0.9 : v;
      parts.shift();
    } else if (first.startsWith('to ')) {
      angleDeg = SIDE_ANGLES[first.replace(/\s+/g, ' ')] ?? 180;
      parts.shift();
    }
    const a = (angleDeg * Math.PI) / 180;
    const len = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a));
    const dx = (Math.sin(a) * len) / 2, dy = (-Math.cos(a) * len) / 2;
    const grad = ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
    const stops = parts.map(p => {
      const m = /^(.*?)\s+(-?[\d.]+)%$/.exec(p);
      return m ? { color: m[1], pos: parseFloat(m[2]) / 100 } : { color: p, pos: NaN };
    });
    stops.forEach((s, i) => {
      const pos = isNaN(s.pos) ? (stops.length === 1 ? 0 : i / (stops.length - 1)) : s.pos;
      try { grad.addColorStop(clamp01(pos), s.color); } catch { /* ignore unparsable stop */ }
    });
    ctx.fillStyle = grad;
  } else {
    const colorMatch = /(#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\))/i.exec(value);
    ctx.fillStyle = value.includes('gradient(') ? (colorMatch ? colorMatch[1] : '#ffffff') : (value || '#ffffff');
  }
  ctx.fillRect(0, 0, w, h);
};

/** CSS for a transparency checkerboard, for previews. */
export const CHECKERBOARD_CSS: CSSProperties = {
  backgroundColor: '#ffffff',
  backgroundImage:
    'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
  backgroundSize: '20px 20px',
  backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
};

/**
 * Preview style for a cut-out subject's backdrop: a CSS colour, a CSS gradient, or null for
 * the transparency checkerboard. Always sets the same longhand properties so React can
 * switch between them without shorthand/longhand conflicts.
 */
export const backdropStyle = (value: string | null): CSSProperties => {
  if (!value) return CHECKERBOARD_CSS;
  const isGradient = value.includes('gradient(');
  return {
    backgroundColor: isGradient ? '#ffffff' : value,
    backgroundImage: isGradient ? value : 'none',
    backgroundSize: 'auto',
    backgroundPosition: '0 0',
  };
};
