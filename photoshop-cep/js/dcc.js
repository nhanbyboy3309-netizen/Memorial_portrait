/* ID Booth - điều khiển máy ảnh qua digiCamControl (Windows, miễn phí).
 * digiCamControl giữ kết nối USB với máy ảnh; panel nói chuyện với nó qua web server nội bộ
 * (mặc định http://localhost:5513, bật trong digiCamControl: Settings › Webserver › Use web server).
 *  - Live view: /liveviewwebcam.jpg (tự bật live view và thu nhỏ cửa sổ digiCamControl).
 *  - Chụp: /?slc=capture&param1=<thư mục>\<tên file không đuôi>  (trả "OK" khi máy chụp xong).
 *  - Máy đang nối: /?slc=list&param1=cameras  (mỗi dòng một số serial).
 * Dùng chung cho panel (main.js) và cửa sổ chụp lớn (camera.js). */
'use strict';

(function () {
  const req = window.cep_node && window.cep_node.require ? window.cep_node.require : window.require;
  const fs = req('fs');
  const path = req('path');

  const IMG_RE = /\.(jpe?g|png|tiff?)$/i;

  function base(url) { return String(url || 'http://localhost:5513').replace(/\/+$/, ''); }

  async function get(url, timeoutMs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs || 5000);
    try {
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      return { ok: res.ok, status: res.status, text: await res.text() };
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('digiCamControl không trả lời (quá thời gian).');
      throw new Error('Không kết nối được digiCamControl. Mở digiCamControl và bật Settings › Webserver › Use web server.');
    } finally {
      clearTimeout(t);
    }
  }

  // { cameras: [serial...] } hoặc lỗi.
  async function status(url) {
    const r = await get(base(url) + '/?slc=list&param1=cameras&t=' + Date.now(), 4000);
    if (!r.ok) throw new Error('digiCamControl trả lỗi HTTP ' + r.status + '.');
    const text = r.text.trim();
    // Lệnh web bị tắt: digiCamControl trả trang web của nó thay vì kết quả lệnh.
    if (text[0] === '<') throw new Error('digiCamControl chưa cho điều khiển từ web: bật Settings › Webserver › Allow webserver actions rồi mở lại digiCamControl.');
    if (/not allowed|disabled/i.test(text)) throw new Error('digiCamControl chưa cho phép điều khiển từ web (Settings › Webserver › Allow webserver actions).');
    const cams = text && text !== 'OK' ? text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
    return { cameras: cams };
  }

  function liveUrl(url) { return base(url) + '/liveviewwebcam.jpg?t=' + Date.now(); }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  // Chụp một tấm, lưu vào dir; trả về đường dẫn file khi máy đã ghi xong.
  async function capture(url, dir) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const prefix = 'dcc_' + Date.now();
    const target = path.join(dir, prefix);
    const r = await get(base(url) + '/?slc=capture&param1=' + encodeURIComponent(target), 45000);
    const text = (r.text || '').trim();
    if (!r.ok || (text && text !== 'OK')) {
      throw new Error('Máy ảnh không chụp được: ' + (text || ('HTTP ' + r.status)) + '. Kiểm tra máy ảnh đã lấy nét / còn pin / đang ở chế độ chụp.');
    }
    // Chờ file xuất hiện và ghi xong (kích thước đứng yên).
    let last = -1;
    for (let i = 0; i < 120; i++) {
      await sleep(250);
      let names = [];
      try { names = fs.readdirSync(dir).filter((n) => n.indexOf(prefix) === 0 && IMG_RE.test(n)); } catch (e) { /* thử lại */ }
      if (!names.length) continue;
      const file = path.join(dir, names[0]);
      let size = 0;
      try { size = fs.statSync(file).size; } catch (e) { continue; }
      if (size > 0 && size === last) return file;
      last = size;
    }
    throw new Error('Máy đã chụp nhưng chưa thấy ảnh JPEG trong ' + dir + '. Đặt máy chụp JPEG (không chỉ RAW) và chọn "Save to PC" trong digiCamControl.');
  }

  window.IDBDcc = { status, liveUrl, capture, base };
})();
