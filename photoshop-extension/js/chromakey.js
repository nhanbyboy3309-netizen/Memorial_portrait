// Chroma-key cut-out in the panel (same algorithm as services/chromaKey.ts on the server).
// Used when the Memorial server has no /api/ps routes: the AI puts the subject on a flat key
// colour through the regular /api/gemini/process endpoint and the panel turns that colour
// into transparency here.
(function () {
  'use strict';

  const KEY_COLORS = {
    green: { hex: '#00FF00' },
    magenta: { hex: '#FF00FF' },
    blue: { hex: '#0000FF' },
  };
  const DEFAULT_MATTE = { tolerance: 35, softness: 40, choke: 1, feather: 1, despill: 80 };

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const num = (v, min, max, fallback) =>
    (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);

  function normalizeMatte(m) {
    m = m || {};
    return {
      tolerance: num(m.tolerance, 0, 100, DEFAULT_MATTE.tolerance),
      softness: num(m.softness, 0, 100, DEFAULT_MATTE.softness),
      choke: Math.round(num(m.choke, 0, 5, DEFAULT_MATTE.choke)),
      feather: Math.round(num(m.feather, 0, 5, DEFAULT_MATTE.feather)),
      despill: num(m.despill, 0, 100, DEFAULT_MATTE.despill),
    };
  }

  // ---------- codecs (canvas) ----------
  function decode(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
        resolve({ width: d.width, height: d.height, data: d.data });
      };
      img.onerror = () => reject(new Error('Không đọc được ảnh AI trả về.'));
      img.src = dataUrl;
    });
  }

  function encodePng(img) {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    const d = ctx.createImageData(img.width, img.height);
    d.data.set(img.data);
    ctx.putImageData(d, 0, 0);
    return canvas.toDataURL('image/png');
  }

  // ---------- keying ----------
  function keyness(key, r, g, b) {
    let main, other;
    if (key === 'green') { main = g; other = r > b ? r : b; }
    else if (key === 'blue') { main = b; other = r > g ? r : g; }
    else { main = r < b ? r : b; other = g; }
    const diff = main - other;
    if (diff <= 0 || main <= 0) return 0;
    return (diff / main) * clamp01(diff / 48);
  }

  function despillPixel(key, px, i, amount) {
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
  }

  function erodeAlpha(alpha, w, h, radius) {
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
  }

  function blurAlpha(alpha, w, h, radius) {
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
  }

  function borderKeyness(img, key) {
    const w = img.width, h = img.height, px = img.data;
    const band = Math.max(2, Math.round(Math.min(w, h) * 0.03));
    const step = Math.max(1, Math.floor(Math.max(w, h) / 600));
    const ks = [];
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
  }

  // Subject on a flat key colour → same-size RGBA with a transparent background.
  function keyOut(img, key, matteIn) {
    const matte = normalizeMatte(matteIn);
    const w = img.width, h = img.height, src = img.data;
    const bgK = borderKeyness(img, key);
    const hi = 1 - clamp01(matte.tolerance / 100) * 0.7;
    const lo = Math.max(0.01, hi - 0.02 - clamp01(matte.softness / 100) * 0.7);
    const n = w * h;
    const alpha = new Float32Array(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const k = Math.min(1, keyness(key, src[i], src[i + 1], src[i + 2]) / bgK);
      alpha[p] = k >= hi ? 0 : k <= lo ? 1 : 1 - (k - lo) / (hi - lo);
    }
    erodeAlpha(alpha, w, h, matte.choke);
    blurAlpha(alpha, w, h, matte.feather);

    const out = new Uint8ClampedArray(n * 4);
    const despill = clamp01(matte.despill / 100);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const a = alpha[p];
      if (a <= 0.004) continue;
      out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2];
      out[i + 3] = Math.round(a * 255);
      if (despill > 0) despillPixel(key, out, i, despill);
    }
    return { width: w, height: h, data: out };
  }

  // Corner pixels get alpha >= 1 so Photoshop's bounds of the placed layer are the whole image.
  function markCorners(img) {
    const w = img.width, h = img.height, d = img.data;
    [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].forEach(([x, y]) => {
      const i = (y * w + x) * 4;
      if (d[i + 3] === 0) d[i + 3] = 1;
    });
  }

  // Key colour least likely to collide with the subject: green, else magenta, else blue.
  function suggestKeyColor(img) {
    const w = img.width, h = img.height, px = img.data;
    const step = Math.max(1, Math.floor(Math.max(w, h) / 256));
    const order = ['green', 'magenta', 'blue'];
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
    const share = hits.map((v) => v / total);
    const firstClean = share.findIndex((s) => s < 0.01);
    return firstClean >= 0 ? order[firstClean] : order[share.indexOf(Math.min.apply(null, share))];
  }

  window.MemorialKey = { KEY_COLORS, decode, encodePng, keyOut, markCorners, suggestKeyColor };
})();
