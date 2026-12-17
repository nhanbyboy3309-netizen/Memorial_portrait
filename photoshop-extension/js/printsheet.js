// Memorial print page (A4, 300 DPI) for the finished photo — the same layout as the Memorial
// app's print step (components/PrintPreview.tsx › generateSheetCanvas):
//   - 20x30: one 200x300 mm photo centred on the A4 sheet, with the identity row
//            (logo + shop name on the left, QR code of the photo on the right) in the bottom 20 mm;
//   - 3x4 / 4x6 / 5x5: the photo tiled over the sheet with cutting guides and a small footer.
// Difference: the photo is fitted WITHOUT distortion (contain) so the Photoshop layout is kept
// exactly; for a document of the size's own aspect ratio this is identical to Memorial.
// The sheet is always A4 portrait; a landscape photo is rotated to portrait (rotateLandscape).
(function () {
  'use strict';

  const DPI = 300;
  const MM = DPI / 25.4;
  const SHEET_W_MM = 210, SHEET_H_MM = 297;
  const TILE_MM = { '3x4': [30, 40], '4x6': [40, 60], '5x5': [50, 50] };

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Không tải được ảnh: ' + String(src).slice(0, 60)));
      img.src = src;
    });
  }

  // Draws img inside the box keeping its aspect ratio, centred.
  function drawContain(ctx, img, x, y, w, h) {
    const s = Math.min(w / img.width, h / img.height);
    const dw = img.width * s, dh = img.height * s;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  // A landscape photo going into a portrait frame is turned 90° clockwise so it fills the frame
  // (the A4 sheet itself is always portrait). Square frames (5x5) and portrait photos are untouched.
  function orientFor(img, boxW, boxH, enabled) {
    if (!enabled || !(img.width > img.height) || !(boxH > boxW)) return img;
    const c = document.createElement('canvas');
    c.width = img.height;
    c.height = img.width;
    const cx = c.getContext('2d');
    cx.translate(c.width, 0);
    cx.rotate(Math.PI / 2);
    cx.drawImage(img, 0, 0);
    return c;
  }

  function qrImageUrl(viewerUrl) {
    // Same QR service and parameters as the Memorial print page.
    return `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(viewerUrl)}&ecc=H`;
  }

  function drawIdentityRow(ctx, canvas, photoX, photoW, config, logoImg, qrImg) {
    const rowH = 20 * MM;
    const rowY = canvas.height - rowH;
    if (!config.printQrFooterTransparent) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(photoX, rowY, photoW, rowH);
    }
    const pad = 5 * MM;
    const left = photoX + pad;
    const right = photoX + photoW - pad;
    const shopName = config.shopName || '';

    if (logoImg) {
      const logoH = 10 * MM;
      const logoW = logoImg.width * (logoH / logoImg.height);
      const nameSize = rowH * 0.10;
      ctx.font = `bold ${nameSize}px sans-serif`;
      const nameW = ctx.measureText(shopName).width;
      const maxW = Math.max(logoW, nameW);
      const gap = 2 * MM;
      const groupH = logoH + gap + nameSize;
      const groupY = rowY + (rowH - groupH) / 2;
      const cx = left + maxW / 2;
      ctx.drawImage(logoImg, cx - logoW / 2, groupY, logoW, logoH);
      ctx.fillStyle = '#000000';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(shopName, cx, groupY + logoH + gap);
    } else {
      ctx.fillStyle = '#000000';
      ctx.font = `bold ${6 * MM}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(shopName, left, rowY + rowH / 2);
    }

    if (qrImg) {
      const qr = 12 * MM;
      ctx.drawImage(qrImg, right - qr, rowY + (rowH - qr) / 2, qr, qr);
    }
  }

  // Returns a PNG data URL of the A4 print page.
  async function buildSheet(opts) {
    const config = opts.config || {};
    const [photo, logo, qr] = await Promise.all([
      loadImage(opts.photoDataUrl),
      config.logoUrl ? loadImage(config.logoUrl).catch(() => null) : null,
      opts.qrUrl ? loadImage(opts.qrUrl).catch(() => null) : null,
    ]);

    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(SHEET_W_MM * MM);
    canvas.height = Math.ceil(SHEET_H_MM * MM);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const tile = TILE_MM[opts.size];
    const autoRotate = opts.rotateLandscape !== false;
    let rotated = false;
    if (!tile) {
      // 20x30: single photo centred on the sheet (as in Memorial: 200x300 mm on A4).
      const photoW = 200 * MM, photoH = 300 * MM;
      const photoX = (canvas.width - photoW) / 2;
      const photoY = (canvas.height - photoH) / 2;
      const img = orientFor(photo, photoW, photoH, autoRotate);
      rotated = img !== photo;
      drawContain(ctx, img, photoX, photoY, photoW, photoH);
      if (config.showPrintQrFooter !== false) drawIdentityRow(ctx, canvas, photoX, photoW, config, logo, qr);
    } else {
      const itemW = tile[0] * MM, itemH = tile[1] * MM;
      const gap = 2 * MM, margin = 10 * MM;
      const img = orientFor(photo, itemW, itemH, autoRotate);
      rotated = img !== photo;
      const cols = Math.floor((canvas.width - margin * 2 + gap) / (itemW + gap));
      const rows = Math.floor((canvas.height - margin * 2 + gap) / (itemH + gap));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = margin + c * (itemW + gap);
          const y = margin + r * (itemH + gap);
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 1;
          ctx.strokeRect(x, y, itemW, itemH);
          drawContain(ctx, img, x, y, itemW, itemH);
        }
      }
      ctx.fillStyle = '#000000';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${config.shopName || ''} - ${opts.size} - ${new Date().toLocaleString('vi-VN')}`, canvas.width / 2, canvas.height - 20);
    }
    return { dataUrl: canvas.toDataURL('image/png'), qrLoaded: !!qr, rotated, width: canvas.width, height: canvas.height };
  }

  window.MemorialPrint = { buildSheet, qrImageUrl, DPI };
})();
