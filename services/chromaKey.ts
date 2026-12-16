// Server-side subject matting for the Photoshop extension (photoshop-extension/).
//
// Gemini's image models cannot return an alpha channel, so the AI is asked to put the
// restored subject on one flat chroma-key colour (green/magenta/blue) and this module
// turns that colour into transparency:
//   1. measure how strongly each pixel leans towards the key colour ("key-ness"),
//      normalised by the key-ness measured on the image border (the AI's "pure green"
//      is rarely exactly #00FF00),
//   2. map key-ness to alpha with a tolerance/softness ramp,
//   3. remove the key colour's spill (tint) from the subject's edges,
//   4. optionally choke (erode) and feather (blur) the alpha edge.
// Pure TypeScript on RGBA buffers, plus PNG/JPEG decode and PNG encode via pngjs/jpeg-js.

import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';

export type KeyColorId = 'green' | 'magenta' | 'blue';

export const KEY_COLORS: Record<KeyColorId, { hex: string; rgb: [number, number, number] }> = {
  green: { hex: '#00FF00', rgb: [0, 255, 0] },
  magenta: { hex: '#FF00FF', rgb: [255, 0, 255] },
  blue: { hex: '#0000FF', rgb: [0, 0, 255] },
};

export interface MatteOptions {
  tolerance: number; // 0..100 — higher removes more of the colours close to the key
  softness: number;  // 0..100 — width of the partially transparent ramp at the edge
  choke: number;     // 0..5 px — shrink the subject edge to cut off a leftover fringe
  feather: number;   // 0..5 px — blur the alpha edge
  despill: number;   // 0..100 — remove the key colour's tint from hair/skin edges
}

export const DEFAULT_MATTE: MatteOptions = { tolerance: 35, softness: 40, choke: 1, feather: 1, despill: 80 };

export interface RgbaImage { width: number; height: number; data: Uint8Array }

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Sanitises matte options coming from a client. */
export const normalizeMatte = (m: Partial<MatteOptions> | undefined): MatteOptions => ({
  tolerance: num(m?.tolerance, 0, 100, DEFAULT_MATTE.tolerance),
  softness: num(m?.softness, 0, 100, DEFAULT_MATTE.softness),
  choke: Math.round(num(m?.choke, 0, 5, DEFAULT_MATTE.choke)),
  feather: Math.round(num(m?.feather, 0, 5, DEFAULT_MATTE.feather)),
  despill: num(m?.despill, 0, 100, DEFAULT_MATTE.despill),
});

// ---------- codecs ----------

const parseDataUrl = (dataUrl: string): { mime: string; bytes: Buffer } => {
  const m = /^data:([\w/.+-]+);base64,/.exec(dataUrl);
  const b64 = m ? dataUrl.slice(m[0].length) : dataUrl;
  return { mime: m ? m[1] : '', bytes: Buffer.from(b64, 'base64') };
};

/** Decodes a PNG or JPEG data URL (or bare base64) into RGBA pixels. */
export const decodeImage = (dataUrl: string): RgbaImage => {
  const { bytes } = parseDataUrl(dataUrl);
  const isPng = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
  if (isPng) {
    const png = PNG.sync.read(bytes);
    return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length) };
  }
  if (isJpeg) {
    const img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
    return { width: img.width, height: img.height, data: img.data };
  }
  throw new Error('UNSUPPORTED_IMAGE_FORMAT');
};

export const encodePngDataUrl = (img: RgbaImage): string => {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length);
  return `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
};

// ---------- keying ----------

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
const despillPixel = (key: KeyColorId, px: Uint8Array, i: number, amount: number) => {
  const r = px[i], g = px[i + 1], b = px[i + 2];
  if (key === 'green') {
    const limit = r > b ? r : b;
    if (g > limit) px[i + 1] = Math.round(g - (g - limit) * amount);
  } else if (key === 'blue') {
    const limit = r > g ? r : g;
    if (b > limit) px[i + 2] = Math.round(b - (b - limit) * amount);
  } else {
    const m = r < b ? r : b;
    if (m > g) { px[i] = Math.round(r - (m - g) * amount); px[i + 2] = Math.round(b - (m - g) * amount); }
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

// Median key-ness of the clearly-keyed pixels in the outer 3% band of the image.
const borderKeyness = (img: RgbaImage, key: KeyColorId): number => {
  const { width: w, height: h, data: px } = img;
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  const step = Math.max(1, Math.floor(Math.max(w, h) / 600));
  const ks: number[] = [];
  for (let y = 0; y < h; y += step) {
    const inBandY = y < band || y >= h - band;
    for (let x = 0; x < w; x += step) {
      if (!inBandY && x >= band && x < w - band) continue;
      const i = (y * w + x) * 4;
      const k = keyness(key, px[i], px[i + 1], px[i + 2]);
      if (k > 0.3) ks.push(k);
    }
  }
  if (ks.length < 20) return 1;
  ks.sort((a, b) => a - b);
  return Math.max(0.35, ks[Math.floor(ks.length / 2)]);
};

/** Subject on a flat key colour → same-size RGBA image with a transparent background. */
export const keyOut = (img: RgbaImage, key: KeyColorId, matteIn?: Partial<MatteOptions>): RgbaImage => {
  const matte = normalizeMatte(matteIn);
  const { width: w, height: h, data: src } = img;
  const bgK = borderKeyness(img, key);
  const hi = 1 - clamp01(matte.tolerance / 100) * 0.7;                         // key-ness at/above which alpha = 0
  const lo = Math.max(0.01, hi - 0.02 - clamp01(matte.softness / 100) * 0.7);  // at/below which alpha = 1
  const n = w * h;
  const alpha = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const k = Math.min(1, keyness(key, src[i], src[i + 1], src[i + 2]) / bgK);
    alpha[p] = k >= hi ? 0 : k <= lo ? 1 : 1 - (k - lo) / (hi - lo);
  }
  erodeAlpha(alpha, w, h, matte.choke);
  blurAlpha(alpha, w, h, matte.feather);

  const out = new Uint8Array(n * 4);
  const despill = clamp01(matte.despill / 100);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const a = alpha[p];
    if (a <= 0.004) continue; // fully transparent (all zeros)
    // Colours are kept as observed and only despilled: un-mixing with the estimated
    // alpha left a pink fringe whenever alpha was slightly off.
    out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2];
    out[i + 3] = Math.round(a * 255);
    if (despill > 0) despillPixel(key, out, i, despill);
  }
  return { width: w, height: h, data: out };
};

/**
 * Picks the key colour least likely to collide with the subject: green unless the photo
 * already contains a lot of green (jade, uniforms, foliage…), then magenta, then blue.
 */
export const suggestKeyColor = (img: RgbaImage): KeyColorId => {
  const { width: w, height: h, data: px } = img;
  const step = Math.max(1, Math.floor(Math.max(w, h) / 256));
  const order: KeyColorId[] = ['green', 'magenta', 'blue'];
  const hits = [0, 0, 0];
  let total = 0;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      if (px[i + 3] < 128) continue;
      total++;
      order.forEach((key, k) => { if (keyness(key, px[i], px[i + 1], px[i + 2]) > 0.3) hits[k]++; });
    }
  }
  if (!total) return 'green';
  const share = hits.map(v => v / total);
  const firstClean = share.findIndex(s => s < 0.01);
  return firstClean >= 0 ? order[firstClean] : order[share.indexOf(Math.min(...share))];
};
