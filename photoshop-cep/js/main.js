// ID Booth — panel CEP cho Photoshop, bản offline (không dùng AI) đi kèm web app
// ID Photo Booth (https://github.com/nhanbyboy3309-netizen/ID-photobooth).
//
// Một phiên khách:
// 1. Đơn ảnh: tích nhiều khổ (4×6, 5×5, 3×4), mỗi khổ có số lượng và màu nền riêng.
// 2. Chụp 1 lần (nguồn đang kết nối tự bật: máy ảnh qua thư mục hoặc webcam).
// 3. Ảnh LỚN NHẤT làm trước: cắt, chạy Action theo màu nền (hoặc tự tách nền), làm đẹp da,
//    Action chung → hỏi "Chỉnh tay" hay "Hoàn tất".
// 4. Hoàn tất → đẩy lên CÙNG Apps Script với web app (savePhoto): mã IPddmmyyNNN riêng cho
//    từng khổ, settings đúng định dạng app, QR giống hệt app.
// 5. Ảnh nhỏ hơn được panel tự cắt từ ảnh lớn đã hoàn tất (đổi nền nếu khác màu) → lại hỏi.
// 6. Xong hết: ghép mọi khổ lên tờ 13×18 (chân tờ có logo + QR của từng ảnh) → mở hộp thoại In.
// Bật "Tự động" thì chạy thẳng từ đầu tới cuối, không hỏi.
//
// Phần thao tác trong Photoshop nằm ở jsx/host.jsx.

const nodeRequire = (window.cep_node && window.cep_node.require) || window.require;
const fs = nodeRequire('fs');
const path = nodeRequire('path');
const os = nodeRequire('os');
const NodeBuffer = nodeRequire('buffer').Buffer;

const $ = (id) => document.getElementById(id);

// ----------------------------- KHỚP VỚI WEB APP -----------------------------

const DEFAULT_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwnM2ElqhavvBSFFm9VqLhve-VzecOyQI0lMJhYSb6NfzYVkuCypetKYlcwDxUAYA_R/exec';
const DEFAULT_APP_URL = 'https://idphotomoments.ai.studio/';

// types.ts PhotoSize (mm). Thứ tự = thứ tự làm: ảnh lớn trước.
const SIZE_ORDER = ['4x6', '5x5', '3x4'];
const SIZES = {
  '4x6': { w: 40, h: 60, label: '4×6' },
  '5x5': { w: 50, h: 50, label: '5×5' },
  '3x4': { w: 30, h: 40, label: '3×4' },
};

// PrintPreview.tsx: ô ảnh trên tờ 13×18 (4×6 nằm ngang 60×40).
const LAYOUTS = {
  '3x4': { cols: 4, cellW_mm: 30, cellH_mm: 40, rotated: false },
  '5x5': { cols: 2, cellW_mm: 50, cellH_mm: 50, rotated: false },
  '4x6': { cols: 2, cellW_mm: 60, cellH_mm: 40, rotated: true },
};
const SHEET_TOP_MM = 5;
const SHEET_BOTTOM_MM = 165; // 180 - chân tờ 15 mm

// configService.ts DEFAULT_CONFIG.backgroundConfig, dùng khi chưa đọc được cấu hình từ cloud.
const DEFAULT_BACKGROUNDS = [
  { type: 'white', label: 'Trắng (Visa/ID)', hexColor: '#ffffff' },
  { type: 'blue', label: 'Xanh (Hồ sơ)', hexColor: '#2792ff' },
  { type: 'gray', label: 'Xám (CV)', hexColor: '#d1d5db' },
];
const ORIGINAL_BG = { type: 'original', label: 'Giữ nền gốc', hexColor: '' };

// PhotoBooth.tsx: giá trị beauty mặc định.
const DEFAULT_BEAUTY = {
  smoothSkin: 0, blemishIntensity: 0, hairVolume: 0, hairStyle: 'original', makeupStyle: 'natural',
  skinToneType: 'natural', skinToneIntensity: 0, lighting: 0, contrast: 0, highlights: 0,
  shadows: 0, midtones: 0, cyan: 0, magenta: 0, yellow: 0, keyBlack: 0,
  lipstickColor: 'pink', lipstickIntensity: 0, blushColor: 'pink_soft', eyebrowIntensity: 0,
  eyelashIntensity: 0, contourIntensity: 0, blushIntensity: 0,
};

const DPI = 300;
const DERIVED_ANCHOR = 0.3; // ảnh nhỏ cắt từ ảnh lớn: bỏ 30% phần thừa ở trên, 70% ở dưới (giữ đầu)
const IMAGE_RE = /\.(jpe?g|png|tiff?)$/i;
const POLL_MS = 1000;
const SETTINGS_KEY = 'idbooth.v2.settings';
const CLOUD_KEY = 'idbooth.v2.cloudConfig';
const UPLOAD_TIMEOUT_MS = 120000;

const DEFAULTS = {
  scriptUrl: DEFAULT_SCRIPT_URL,
  appUrl: DEFAULT_APP_URL,
  tab: 'camera',
  lines: {
    '4x6': { on: false, qty: 4, bgKey: 'white' },
    '5x5': { on: false, qty: 6, bgKey: 'white' },
    '3x4': { on: true, qty: 4, bgKey: 'white' },
  },
  autoProcess: false,
  autoBg: true,
  bgActions: {},      // bgKey -> "set\u0001action"
  generalAction: '',
  watchPath: '',
  outPath: '',
  camMode: 'dcc', // 'dcc': điều khiển máy ảnh qua digiCamControl; 'folder': theo dõi thư mục (EOS Utility)
  dccUrl: 'http://localhost:5513',
  dccMirror: false,
  dccLive: true,
  autoUpdateCheck: true,
  camDeviceId: '',
  camMirror: true,
  camTimer: false,
  bigCamAuto: true,
  beautySmooth: 50,
  beautyBlemish: 50,
  beautyAuto: false,
  brushSize: 0, // 0: theo cỡ ảnh
  skinStrength: 100,
  colorMode: 'auto',  // 'auto': thông số admin | 'manual': chỉnh tay bằng thanh trượt
  colorPreset: { brightness: 0, contrast: 0, vibrance: 0, saturation: 0, warmth: 0 },
};

// Màu & ánh sáng: adjustment layer trong Photoshop (jsx IDB_COLOR).
// group: thanh trượt cơ bản (không ghi) hoặc nhóm nâng cao (Levels / Curves / Selective Color).
const COLOR_DEFS = [
  { key: 'brightness', label: 'Sáng', min: -100, max: 100 },
  { key: 'contrast', label: 'Tương phản', min: -50, max: 100 },
  { key: 'vibrance', label: 'Rực màu', min: -100, max: 100 },
  { key: 'saturation', label: 'Bão hoà', min: -100, max: 100 },
  { key: 'warmth', label: 'Ấm / Lạnh', min: -50, max: 50 },
  { key: 'levelsBlack', label: 'Điểm đen', min: 0, max: 60, group: 'Levels' },
  { key: 'levelsWhite', label: 'Điểm trắng', min: 0, max: 60, group: 'Levels', tip: 'Kéo lên: vùng sáng sáng hơn' },
  { key: 'levelsGamma', label: 'Trung tính', min: -50, max: 50, group: 'Levels', tip: 'Gamma: dương = sáng vùng giữa' },
  { key: 'curveMid', label: 'Sáng giữa', min: -40, max: 40, group: 'Curves', tip: 'Nâng / hạ điểm giữa đường cong' },
  { key: 'curveS', label: 'Độ S', min: -30, max: 30, group: 'Curves', tip: 'Đường cong chữ S: tăng tương phản mềm' },
  { key: 'scRedC', label: 'Đỏ: Cyan', min: -100, max: 100, group: 'Selective Color (da)' },
  { key: 'scRedM', label: 'Đỏ: Magenta', min: -100, max: 100, group: 'Selective Color (da)' },
  { key: 'scRedY', label: 'Đỏ: Vàng', min: -100, max: 100, group: 'Selective Color (da)' },
  { key: 'scRedK', label: 'Đỏ: Đen', min: -100, max: 100, group: 'Selective Color (da)' },
  { key: 'scYelC', label: 'Vàng: Cyan', min: -100, max: 100, group: 'Selective Color (da)' },
  { key: 'scYelM', label: 'Vàng: Magenta', min: -100, max: 100, group: 'Selective Color (da)' },
  { key: 'scYelY', label: 'Vàng: Vàng', min: -100, max: 100, group: 'Selective Color (da)' },
  { key: 'scYelK', label: 'Vàng: Đen', min: -100, max: 100, group: 'Selective Color (da)' },
];
const ZERO_COLOR = Object.fromEntries(COLOR_DEFS.map((d) => [d.key, 0]));

let settings = JSON.parse(JSON.stringify(DEFAULTS));
let cloud = null;      // cấu hình web app (getConfig)
let actionTree = [];
let busy = false;

// Phiên khách hiện tại.
// { lines: [{ size, qty, bgKey }], idx, phase: 'frame'|'ask'|'manual'|'saving'|'done',
//   results: [{ size, qty, bgKey, id, link, path, docId }], bigPath, beauty }
let session = null;
// id tài liệu Photoshop -> { sessionIdx, id } để lưu lại ảnh đã chỉnh thêm thì ghi đè đúng mã.
// Chỉ trong bộ nhớ: Photoshop đánh lại số tài liệu mỗi lần mở.
const docPhotos = {};

// ----------------------------- TIỆN ÍCH -----------------------------

function setStatus(msg, kind) {
  $('status').textContent = msg;
  $('status').className = 'status' + (kind ? ' ' + kind : '');
}

function errMsg(e) {
  const m = (e && e.message) ? e.message : String(e);
  return m === 'NO_DOC' ? 'Chưa có ảnh nào đang mở trong Photoshop.' : m;
}

function loadJson(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
}

function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* bỏ qua */ }
}

function persist() { saveJson(SETTINGS_KEY, settings); }

// Kích thước ảnh PNG đọc từ phần đầu tệp (IHDR), hoặc null nếu không phải PNG.
function pngSize(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const b = NodeBuffer.alloc(24);
    fs.readSync(fd, b, 0, 24, 0);
    fs.closeSync(fd);
    if (b.readUInt32BE(0) !== 0x89504e47) return null;
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    return w && h ? { w, h } : null;
  } catch (e) { return null; }
}

function tmpDir() {
  const d = path.join(os.tmpdir(), 'idbooth');
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

function target(size) {
  const s = SIZES[size];
  return { w: Math.round((s.w / 25.4) * DPI), h: Math.round((s.h / 25.4) * DPI), ratio: s.w / s.h };
}

function backgrounds() {
  const list = (cloud && Array.isArray(cloud.backgroundConfig) && cloud.backgroundConfig.length)
    ? cloud.backgroundConfig : DEFAULT_BACKGROUNDS;
  return list.concat([ORIGINAL_BG]);
}

function bgKey(b) { return b.id || (b.type === 'original' ? 'original' : b.type + ':' + (b.hexColor || '').toLowerCase()); }

function bgByKey(key) {
  const list = backgrounds();
  return list.find((b) => bgKey(b) === key) || list.find((b) => b.type === key) || list[0];
}

function enabledLines() {
  return SIZE_ORDER.filter((k) => settings.lines[k] && settings.lines[k].on)
    .map((k) => ({ size: k, qty: settings.lines[k].qty, bgKey: bgKey(bgByKey(settings.lines[k].bgKey)) }));
}

function photoLink(id) { return (settings.appUrl || DEFAULT_APP_URL).trim().split('?')[0] + '?photoId=' + id; }

function qrImageUrl(content, px) {
  return 'https://api.qrserver.com/v1/create-qr-code/?size=' + px + 'x' + px +
    '&data=' + encodeURIComponent(content) + '&ecc=H';
}

// Gọi một hàm trong jsx/host.jsx. Tham số đi qua JSON (đường dẫn Windows, tiếng Việt vẫn đúng).
// Photoshop không trả lời (đang có hộp thoại, đang tô dở...): báo lỗi thay vì treo panel.
const HOST_TIMEOUT_MS = 180000;

function host(fn, ...args) {
  return hostT(HOST_TIMEOUT_MS, fn, ...args);
}

function hostT(timeoutMs, fn, ...args) {
  return new Promise((resolve, reject) => {
    const code = fn + '(' + args.map((a) => JSON.stringify(a === undefined ? null : a)).join(',') + ')';
    const timer = setTimeout(() => reject(new Error(
      'Photoshop không phản hồi. Đóng hộp thoại đang mở trong Photoshop (nếu có), nhấn Enter/Esc rồi bấm lại.')), timeoutMs);
    window.__adobe_cep__.evalScript(code, (r) => {
      clearTimeout(timer);
      if (r === undefined || r === null || r === 'EvalScript error.') {
        return reject(new Error('Photoshop đang bận (đang mở hộp thoại?) hoặc script lỗi.'));
      }
      if (r.indexOf('ERR:') === 0) return reject(new Error(r.slice(4)));
      try { resolve(r ? JSON.parse(r) : null); } catch (e) { resolve(r); }
    });
  });
}

function pickFolder(title, current) {
  const res = window.cep.fs.showOpenDialogEx(false, true, title, current || '');
  return res && res.data && res.data.length ? res.data[0] : '';
}

function pickImage() {
  const res = window.cep.fs.showOpenDialogEx(false, false, 'Chọn ảnh', settings.watchPath || '',
    ['jpg', 'jpeg', 'png', 'tif', 'tiff']);
  return res && res.data && res.data.length ? res.data[0] : '';
}

function openExternal(url) {
  if (window.cep && window.cep.util) window.cep.util.openURLInDefaultBrowser(url);
}

async function download(url, file) {
  if (url.indexOf('data:') === 0) {
    fs.writeFileSync(file, NodeBuffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    return file;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  fs.writeFileSync(file, NodeBuffer.from(await res.arrayBuffer()));
  return file;
}

// Chạy một bước, khoá các nút trong lúc chạy và báo lỗi lên thanh trạng thái.
async function run(label, fn) {
  if (busy) return setStatus('Đang xử lý việc trước, chờ xong rồi bấm lại…');
  busy = true;
  render();
  try {
    await fn();
  } catch (e) {
    setStatus(label + ': ' + errMsg(e), 'error');
  } finally {
    busy = false;
    render();
  }
}

// ----------------------------- APPS SCRIPT (cùng backend với web app) -----------------------------

async function callAppsScript(action, payload, timeoutMs) {
  const url = (settings.scriptUrl || '').trim();
  if (!url) throw new Error('Chưa nhập URL Apps Script trong ⚙ Cài đặt.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 20000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, ...(payload || {}), _t: Date.now() }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    try { return JSON.parse(text); } catch (e) {
      throw new Error('Apps Script trả về không phải JSON (kiểm tra URL /exec và quyền "Anyone").');
    }
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Hết thời gian chờ Apps Script.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function setOnline(ok) {
  $('cloudBadge').textContent = ok ? '● ID Photo Booth' : '● offline';
  $('cloudBadge').className = 'badge ' + (ok ? 'on' : 'off');
}

async function syncConfig(showStatus) {
  try {
    const r = await callAppsScript('getConfig');
    if (r && r.success && r.config) {
      cloud = r.config;
      saveJson(CLOUD_KEY, cloud);
      setOnline(true);
      renderOrder();
      renderBrand();
      renderBgActions();
      if (showStatus) setStatus('Đã kết nối ID Photo Booth, đồng bộ ' + (backgrounds().length - 1) + ' màu nền.', 'ok');
      return;
    }
    const p = await callAppsScript('ping');
    setOnline(!!(p && p.success));
    if (showStatus) setStatus(p && p.success ? 'Đã kết nối (chưa có cấu hình trên cloud, dùng nền mặc định).' : 'Apps Script không phản hồi.', p && p.success ? 'ok' : 'error');
  } catch (e) {
    setOnline(false);
    if (showStatus) setStatus('Không kết nối được ID Photo Booth: ' + errMsg(e), 'error');
  }
}

// ----------------------------- 1. ĐƠN ẢNH -----------------------------

function renderOrder() {
  const box = $('orderLines');
  box.innerHTML = '';
  SIZE_ORDER.forEach((k) => {
    const line = settings.lines[k];
    const row = document.createElement('div');
    row.className = 'order-line' + (line.on ? ' on' : '');

    const chk = document.createElement('label');
    chk.className = 'order-size';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = line.on;
    cb.addEventListener('change', () => { line.on = cb.checked; persist(); renderOrder(); scheduleBigCam(); });
    chk.appendChild(cb);
    chk.appendChild(document.createTextNode(' ' + SIZES[k].label));

    const qty = document.createElement('input');
    qty.type = 'number';
    qty.min = 1;
    qty.max = 96;
    qty.value = line.qty;
    qty.className = 'qty';
    qty.title = 'Số lượng ảnh in';
    qty.disabled = !line.on;
    qty.addEventListener('change', () => {
      const n = Math.round(parseFloat(qty.value));
      line.qty = Math.min(Math.max(isFinite(n) ? n : 1, 1), 96);
      qty.value = line.qty;
      persist();
      renderSheetInfo();
      scheduleBigCam();
    });

    const b = bgByKey(line.bgKey);
    const sw = document.createElement('span');
    sw.className = 'swatch' + (b.type === 'original' ? ' original' : '');
    if (b.hexColor) sw.style.backgroundColor = b.hexColor;

    const sel = document.createElement('select');
    sel.className = 'grow';
    sel.disabled = !line.on;
    backgrounds().forEach((bg) => {
      const o = document.createElement('option');
      o.value = bgKey(bg);
      o.textContent = bg.label;
      sel.appendChild(o);
    });
    sel.value = bgKey(b);
    sel.addEventListener('change', () => { line.bgKey = sel.value; persist(); renderOrder(); scheduleBigCam(); });

    row.appendChild(chk);
    row.appendChild(qty);
    row.appendChild(sw);
    row.appendChild(sel);
    box.appendChild(row);
  });
  renderSheetInfo();
  layoutCamFrame();
}

// Xếp các khổ thành từng hàng trên tờ 13×18 (ảnh lớn trước), sang tờ mới khi hết chỗ.
function packSheets(lines) {
  const sheets = [];
  let rows = [];
  let y = SHEET_TOP_MM;
  lines.forEach((l, item) => {
    const L = LAYOUTS[l.size];
    let left = l.qty;
    while (left > 0) {
      if (y + L.cellH_mm > SHEET_BOTTOM_MM + 0.01) {
        sheets.push(rows);
        rows = [];
        y = SHEET_TOP_MM;
      }
      const count = Math.min(L.cols, left);
      rows.push({ item, count, y_mm: y });
      y += L.cellH_mm;
      left -= count;
    }
  });
  if (rows.length) sheets.push(rows);
  return sheets;
}

function renderSheetInfo() {
  const lines = enabledLines();
  if (!lines.length) {
    $('sheetInfo').textContent = 'Chưa chọn khổ nào.';
    $('sheetInfo').className = 'hint warn';
    return;
  }
  const n = packSheets(lines).length;
  $('sheetInfo').className = 'hint';
  $('sheetInfo').textContent = 'Thứ tự làm: ' + lines.map((l) => SIZES[l.size].label + '×' + l.qty).join(' → ') +
    '  ·  In trên ' + n + ' tờ 13×18';
}

// ----------------------------- 2. CHỤP ẢNH -----------------------------

function selectTab(tab) {
  settings.tab = tab;
  persist();
  document.querySelectorAll('#sourceTabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  ['camera', 'webcam', 'file'].forEach((t) => $('tab-' + t).classList.toggle('hidden', t !== tab));
  if (tab !== 'webcam') stopCam();
  if (tab !== 'camera' && watching) stopWatching(true);
  updateDccLive();
}

// --- Máy ảnh: theo dõi thư mục ---
let watching = false;
let pollTimer = null;
const known = new Set();
const pendingSize = new Map();
const queue = [];
let processingQueue = false;
let retries = 0;

// Ảnh trong thư mục và thư mục con mới (EOS Utility lưu vào thư mục con theo ngày, vd. 2026_12_12).
const SUBDIR_DEPTH = 2;
const SUBDIR_RECENT_MS = 3 * 24 * 3600 * 1000;

function listImages(dir, depth, rel, out) {
  let names;
  try { names = fs.readdirSync(dir); } catch (e) {
    if (!rel) throw e;
    return out;
  }
  for (const name of names) {
    const r = rel ? rel + '/' + name : name;
    if (IMAGE_RE.test(name)) { out.push(r); continue; }
    if (depth <= 0 || name[0] === '.' || /\.[a-z0-9]{2,4}$/i.test(name)) continue;
    try {
      const st = fs.statSync(path.join(dir, name));
      if (st.isDirectory && st.isDirectory() && Date.now() - st.mtimeMs < SUBDIR_RECENT_MS) {
        listImages(path.join(dir, name), depth - 1, r, out);
      }
    } catch (e) { /* bỏ qua */ }
  }
  return out;
}

function scanFolder(initial) {
  const dir = settings.watchPath;
  if (!dir) return;
  let names;
  try { names = listImages(dir, SUBDIR_DEPTH, '', []); } catch (e) {
    setStatus('Lỗi đọc thư mục máy ảnh: ' + errMsg(e), 'error');
    return;
  }
  for (const name of names) {
    if (known.has(name)) continue;
    if (initial) { known.add(name); continue; }
    let sz = 0;
    try {
      const st = fs.statSync(path.join(dir, ...name.split('/')));
      if (!st.isFile()) continue;
      sz = st.size;
    } catch (e) { continue; }
    // Chỉ nhận khi kích thước đứng yên qua 2 lần quét (máy ảnh đã ghi xong file).
    if (sz > 0 && pendingSize.get(name) === sz) {
      pendingSize.delete(name);
      known.add(name);
      queue.push(path.join(dir, ...name.split('/')));
    } else {
      pendingSize.set(name, sz);
    }
  }
  runQueue();
}

async function runQueue() {
  if (processingQueue) return;
  processingQueue = true;
  try {
    while (queue.length) {
      if (busy) { await new Promise((r) => setTimeout(r, 500)); continue; }
      const file = queue.shift();
      // Chụp liên tiếp nhiều tấm: chỉ lấy tấm mới nhất.
      if (queue.length) continue;
      await startSession(file);
    }
  } finally {
    processingQueue = false;
  }
}

function startWatching() {
  if (!settings.watchPath) {
    const p = pickFolder('Chọn thư mục máy ảnh lưu ảnh');
    if (!p) return;
    settings.watchPath = p;
    persist();
    showPaths();
  }
  if (!fs.existsSync(settings.watchPath)) return setStatus('Không tìm thấy thư mục: ' + settings.watchPath, 'error');
  known.clear();
  pendingSize.clear();
  scanFolder(true);
  watching = true;
  pollTimer = setInterval(() => scanFolder(false), POLL_MS);
  $('toggleWatch').textContent = '■ Dừng nhận ảnh';
  $('toggleWatch').className = 'active grow';
  setStatus('Máy ảnh sẵn sàng: chụp là ảnh tự vào Photoshop.', 'ok');
}

function stopWatching(silent) {
  watching = false;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  $('toggleWatch').textContent = '▶ Bắt đầu nhận ảnh';
  $('toggleWatch').className = 'primary grow';
  if (!silent) setStatus('Đã dừng nhận ảnh.');
}

// --- Máy ảnh qua digiCamControl (js/dcc.js) ---
let dccOk = false;
let dccLiveRunning = false;
let dccShooting = false;

function selectCamMode(mode) {
  settings.camMode = mode;
  persist();
  document.querySelectorAll('#camModeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  $('camMode-dcc').classList.toggle('hidden', mode !== 'dcc');
  $('camMode-folder').classList.toggle('hidden', mode !== 'folder');
  if (mode === 'dcc') {
    if (watching) stopWatching(true);
    dccConnect();
  } else {
    updateDccLive();
    if (settings.watchPath && !watching && fs.existsSync(settings.watchPath)) startWatching();
  }
}

function setDccState(ok, text) {
  dccOk = ok;
  $('dccState').textContent = ok ? '● đã kết nối' : '● chưa kết nối';
  $('dccState').className = 'badge ' + (ok ? 'on' : 'off');
  $('dccCams').textContent = text || '';
  $('dccShoot').disabled = !ok;
  if (!ok) $('dccHelp').open = true;
}

async function dccConnect(showStatus) {
  try {
    const r = await IDBDcc.status(settings.dccUrl);
    if (!r.cameras.length) {
      setDccState(false, 'digiCamControl chạy nhưng chưa thấy máy ảnh');
      if (showStatus) setStatus('digiCamControl chưa nhận máy ảnh: cắm USB, bật máy, tắt EOS Utility.', 'error');
    } else {
      setDccState(true, 'Máy: ' + r.cameras.join(', '));
      if (showStatus) setStatus('Đã kết nối máy ảnh qua digiCamControl.', 'ok');
    }
  } catch (e) {
    setDccState(false, '');
    if (showStatus || settings.tab === 'camera') setStatus(errMsg(e), 'error');
  }
  updateDccLive();
  return dccOk;
}

// Live view chạy khi: tab Máy ảnh + chế độ digiCamControl + đã kết nối + không có khung lớn
// + không đang làm ảnh cho khách (đỡ tốn pin máy ảnh khi đang chỉnh ảnh).
function dccLiveWanted() {
  return settings.tab === 'camera' && settings.camMode === 'dcc' && dccOk && settings.dccLive &&
    !bigCamOpen && !dccShooting && (!session || session.phase === 'done');
}

function updateDccLive() {
  if (dccLiveWanted() && !dccLiveRunning) dccLiveLoop();
  if (!dccLiveWanted()) $('dccMsg').textContent = !dccOk ? 'Chưa kết nối digiCamControl'
    : bigCamOpen ? 'Đang chụp ở khung lớn' : dccShooting ? 'Đang chụp…' : 'Live view đang tạm dừng';
  $('dccMsg').classList.toggle('hidden', dccLiveWanted());
}

async function dccLiveLoop() {
  dccLiveRunning = true;
  const img = $('dccLive');
  let fails = 0;
  while (dccLiveWanted()) {
    const ok = await new Promise((done) => {
      img.onload = () => done(true);
      img.onerror = () => done(false);
      img.src = IDBDcc.liveUrl(settings.dccUrl);
    });
    if (ok) {
      fails = 0;
      $('dccMsg').classList.add('hidden');
      layoutDccFrame();
      await new Promise((r) => setTimeout(r, 60));
    } else {
      fails++;
      $('dccMsg').textContent = 'Đang chờ live view từ máy ảnh…';
      $('dccMsg').classList.remove('hidden');
      await new Promise((r) => setTimeout(r, Math.min(3000, 400 * fails)));
      if (fails === 8) dccConnect(false);
    }
  }
  dccLiveRunning = false;
  updateDccLive();
}

function layoutDccFrame() {
  const img = $('dccLive');
  const vw = img.naturalWidth || 3, vh = img.naturalHeight || 2;
  $('dccBox').style.aspectRatio = vw + ' / ' + vh;
  const lines = enabledLines();
  const ratio = target(lines.length ? lines[0].size : '3x4').ratio;
  let fw = 1, fh = (vw / vh) / ratio;
  if (fh > 1) { fh = 1; fw = ratio / (vw / vh); }
  $('dccFrame').style.width = (fw * 100) + '%';
  $('dccFrame').style.height = (fh * 100) + '%';
  img.style.transform = settings.dccMirror ? 'scaleX(-1)' : '';
}

async function shootDcc() {
  if (dccShooting || busy) return;
  if (session && session.phase !== 'done') return setStatus('Đang làm ảnh cho khách: Hoàn tất xong rồi mới chụp ảnh mới.', 'error');
  if (settings.camTimer) {
    const c = $('dccCount');
    c.classList.remove('hidden');
    for (let n = 3; n > 0; n--) { c.textContent = n; await new Promise((r) => setTimeout(r, 1000)); }
    c.classList.add('hidden');
  }
  dccShooting = true;
  updateDccLive();
  let file = '';
  try {
    setStatus('Đang chụp…');
    file = await IDBDcc.capture(settings.dccUrl, path.join(tmpDir(), 'dcc'));
  } catch (e) {
    setStatus(errMsg(e), 'error');
  } finally {
    dccShooting = false;
  }
  if (file) await startSession(file);
  updateDccLive();
}

// --- Webcam ---
let camStream = null;

async function listCams() {
  const sel = $('camDevice');
  try {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    sel.innerHTML = '';
    devices.forEach((d, i) => {
      const o = document.createElement('option');
      o.value = d.deviceId;
      o.textContent = d.label || ('Camera ' + (i + 1));
      sel.appendChild(o);
    });
    if (!devices.length) {
      const o = document.createElement('option');
      o.textContent = 'Không tìm thấy webcam';
      o.value = '';
      sel.appendChild(o);
    }
    if (devices.some((d) => d.deviceId === settings.camDeviceId)) sel.value = settings.camDeviceId;
  } catch (e) {
    setStatus('Không đọc được danh sách webcam: ' + errMsg(e), 'error');
  }
}

async function startCam() {
  stopCam();
  try {
    const id = $('camDevice').value || settings.camDeviceId;
    const want = (devId) => ({ audio: false, video: { deviceId: devId ? { exact: devId } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    try {
      camStream = await navigator.mediaDevices.getUserMedia(want(id));
    } catch (e) {
      if (!id) throw e;
      camStream = await navigator.mediaDevices.getUserMedia(want('')); // webcam đã lưu không còn cắm: dùng webcam khác
    }
    const v = $('camVideo');
    v.srcObject = camStream;
    await v.play().catch(() => {});
    const track = camStream.getVideoTracks()[0];
    const used = track && track.getSettings ? track.getSettings().deviceId : id;
    settings.camDeviceId = used || id;
    persist();
    $('camToggle').textContent = 'Tắt';
    $('camShoot').disabled = false;
    await listCams();
    setStatus('Webcam sẵn sàng: căn mặt vào khung rồi bấm 📸 Chụp.', 'ok');
  } catch (e) {
    setStatus('Không bật được webcam: ' + errMsg(e), 'error');
  }
}

function stopCam() {
  if (camStream) camStream.getTracks().forEach((t) => t.stop());
  camStream = null;
  $('camVideo').srcObject = null;
  $('camToggle').textContent = 'Bật';
  $('camShoot').disabled = true;
}

// Khung của khổ lớn nhất trong đơn, vẽ đè lên hình webcam.
function layoutCamFrame() {
  const v = $('camVideo');
  const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
  $('camBox').style.aspectRatio = vw + ' / ' + vh;
  const lines = enabledLines();
  const ratio = target(lines.length ? lines[0].size : '3x4').ratio;
  let fw = 1, fh = (vw / vh) / ratio;
  if (fh > 1) { fh = 1; fw = ratio / (vw / vh); }
  $('camFrame').style.width = (fw * 100) + '%';
  $('camFrame').style.height = (fh * 100) + '%';
  v.style.transform = settings.camMirror ? 'scaleX(-1)' : '';
}

async function shootCam() {
  const v = $('camVideo');
  if (!camStream || !v.videoWidth || busy) return;
  if (settings.camTimer) {
    const c = $('camCount');
    c.classList.remove('hidden');
    for (let n = 3; n > 0; n--) {
      c.textContent = n;
      await new Promise((r) => setTimeout(r, 1000));
    }
    c.classList.add('hidden');
  }
  const canvas = document.createElement('canvas');
  canvas.width = v.videoWidth;
  canvas.height = v.videoHeight;
  // Ảnh lưu không lật gương (đúng chiều thật như ảnh từ máy ảnh).
  canvas.getContext('2d').drawImage(v, 0, 0);
  const data = canvas.toDataURL('image/jpeg', 0.95);
  const file = path.join(tmpDir(), 'webcam_' + Date.now() + '.jpg');
  fs.writeFileSync(file, NodeBuffer.from(data.slice(data.indexOf(',') + 1), 'base64'));
  await startSession(file);
}

// --- Khung chụp lớn: cửa sổ riêng (CEP Modeless), chụp xong tự đóng ---
const CAM_EXT_ID = 'com.idphotobooth.booth.cep.camera';
const CAM_EV = {
  ready: 'com.idbooth.cam.ready',
  config: 'com.idbooth.cam.config',
  captured: 'com.idbooth.cam.captured',
  closed: 'com.idbooth.cam.closed',
  close: 'com.idbooth.cam.close',
};
let bigCamOpen = false;

function cepDispatch(type, data) {
  const cep = window.__adobe_cep__;
  if (!cep || !cep.dispatchEvent) return;
  let appId = '';
  try { appId = JSON.parse(cep.getHostEnvironment()).appId; } catch (e) { /* bỏ qua */ }
  cep.dispatchEvent({
    type, scope: 'APPLICATION', appId,
    extensionId: cep.getExtensionId ? cep.getExtensionId() : '',
    data: JSON.stringify(data || {}),
  });
}

function cepListen(type, fn) {
  const cep = window.__adobe_cep__;
  if (!cep || !cep.addEventListener) return;
  cep.addEventListener(type, (ev) => {
    let d = ev && ev.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = {}; } }
    fn(d || {});
  });
}

function bigCamSource() {
  return settings.tab === 'camera' && settings.camMode === 'dcc' ? 'dcc' : 'webcam';
}

function bigCamConfig() {
  const lines = enabledLines();
  const big = lines.length ? lines[0] : { size: '3x4' };
  const dcc = bigCamSource() === 'dcc';
  return {
    source: dcc ? 'dcc' : 'webcam',
    dccUrl: settings.dccUrl,
    deviceId: settings.camDeviceId,
    mirror: dcc ? !!settings.dccMirror : !!settings.camMirror,
    timer: !!settings.camTimer,
    ratio: target(big.size).ratio,
    label: lines.map((l) => SIZES[l.size].label + ' ×' + l.qty).join(' + '),
    tmpDir: tmpDir(),
    logoUrl: (cloud && cloud.logoUrl) || '',
  };
}

function renderBigCam() {
  $('camBigNote').classList.toggle('hidden', !bigCamOpen);
  ['camBig', 'dccBig'].forEach((id) => { $(id).textContent = bigCamOpen ? '↻ Đưa khung lớn lên trước' : '🔍 Khung chụp lớn'; });
}

function openBigCam() {
  const cep = window.__adobe_cep__;
  if (!cep || !cep.requestOpenExtension) return setStatus('Photoshop không mở được cửa sổ chụp lớn.', 'error');
  if (session && session.phase !== 'done') {
    return setStatus('Đang làm ảnh cho khách: Hoàn tất xong rồi mới chụp ảnh mới.', 'error');
  }
  if (bigCamSource() === 'dcc' && !dccOk) return setStatus('Chưa kết nối digiCamControl: bấm ⟳ để kiểm tra.', 'error');
  stopCam(); // một webcam chỉ mở được ở một nơi
  bigCamOpen = true;
  renderBigCam();
  updateDccLive();
  cep.requestOpenExtension(CAM_EXT_ID, '');
  cepDispatch(CAM_EV.config, bigCamConfig()); // nếu cửa sổ đã mở sẵn
}

function bigCamBack(d) {
  bigCamOpen = false;
  const dcc = d && d.source === 'dcc';
  if (d && d.deviceId && !dcc) settings.camDeviceId = d.deviceId;
  if (d && d.mirror !== undefined) settings[dcc ? 'dccMirror' : 'camMirror'] = !!d.mirror;
  if (d && d.timer !== undefined) settings.camTimer = !!d.timer;
  persist();
  $('camMirror').checked = !!settings.camMirror;
  $('camTimer').checked = !!settings.camTimer;
  $('dccMirror').checked = !!settings.dccMirror;
  $('dccTimer').checked = !!settings.camTimer;
  renderBigCam();
  updateDccLive();
}

function initBigCam() {
  cepListen(CAM_EV.ready, () => { if (bigCamOpen) cepDispatch(CAM_EV.config, bigCamConfig()); });
  cepListen(CAM_EV.captured, async (d) => {
    bigCamBack(d);
    if (settings.tab === 'webcam') startCam(); // thu gọn: hình nhỏ trong panel chạy lại
    if (d.path) await startSession(d.path);
  });
  cepListen(CAM_EV.closed, (d) => {
    bigCamBack(d);
    if (settings.tab === 'webcam') startCam();
  });  renderBigCam();
}

// Chọn xong đơn (tích khổ / đổi nền / số lượng): tự mở khung chụp lớn.
let bigCamTimer = null;
function scheduleBigCam() {
  clearTimeout(bigCamTimer);
  if (!settings.bigCamAuto || bigCamOpen) return;
  if (!(settings.tab === 'webcam' || (settings.tab === 'camera' && settings.camMode === 'dcc' && dccOk))) return;
  if (session && session.phase !== 'done') return;
  if (!enabledLines().length) return;
  bigCamTimer = setTimeout(openBigCam, 1500);
}

async function openManual() {
  const file = pickImage();
  if (file) await startSession(file);
}

// Mở panel: bật lại nguồn ảnh đã dùng lần trước.
async function autoStartSource() {
  if (settings.tab === 'webcam') {
    await listCams();
    await startCam();
  } else if (settings.tab === 'camera') {
    selectCamMode(settings.camMode === 'folder' ? 'folder' : 'dcc');
  }
}

// ----------------------------- ACTION -----------------------------

const SEP = '\u0001';

function actionExists(v) {
  if (!v) return false;
  const [set, name] = v.split(SEP);
  const s = actionTree.find((x) => x.name === set);
  return !!(s && s.actions.includes(name));
}

function fillActionSelect(sel, current, emptyLabel) {
  sel.innerHTML = '';
  const none = document.createElement('option');
  none.value = '';
  none.textContent = emptyLabel;
  sel.appendChild(none);
  actionTree.forEach((s) => {
    const g = document.createElement('optgroup');
    g.label = s.name;
    s.actions.forEach((a) => {
      const o = document.createElement('option');
      o.value = s.name + SEP + a;
      o.textContent = a;
      g.appendChild(o);
    });
    sel.appendChild(g);
  });
  sel.value = actionExists(current) ? current : '';
}

function renderBgActions() {
  const box = $('bgActions');
  box.innerHTML = '';
  backgrounds().filter((b) => b.type !== 'original').forEach((b) => {
    const k = bgKey(b);
    const row = document.createElement('div');
    row.className = 'row';
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.backgroundColor = b.hexColor;
    sw.title = b.label;
    const sel = document.createElement('select');
    sel.className = 'grow';
    fillActionSelect(sel, settings.bgActions[k], b.label + ': tự tách nền');
    sel.addEventListener('change', () => {
      if (sel.value) settings.bgActions[k] = sel.value; else delete settings.bgActions[k];
      persist();
    });
    row.appendChild(sw);
    row.appendChild(sel);
    box.appendChild(row);
  });
  fillActionSelect($('generalAction'), settings.generalAction, '— Không chạy —');
  $('noActions').classList.toggle('hidden', actionTree.length > 0);
}

async function loadActions(showStatus) {
  try {
    actionTree = (await host('idb_listActions')) || [];
  } catch (e) {
    actionTree = [];
    setStatus('Không đọc được danh sách action: ' + errMsg(e), 'error');
  }
  renderBgActions();
  if (showStatus) {
    const n = actionTree.reduce((a, x) => a + x.actions.length, 0);
    setStatus(n ? 'Đã tải ' + n + ' action từ Photoshop.' : 'Photoshop chưa có action nào.', n ? 'ok' : 'error');
  }
}

// Nền của một khổ: action đã gắn, hoặc tự tách nền, hoặc giữ nguyên.
function bgOption(key) {
  const b = bgByKey(key);
  if (b.type === 'original') return { mode: 'none' };
  const mapped = settings.bgActions[bgKey(b)];
  if (actionExists(mapped)) {
    const [set, name] = mapped.split(SEP);
    return { mode: 'action', set, name };
  }
  return settings.autoBg ? { mode: 'auto', hex: b.hexColor } : { mode: 'none' };
}

// ----------------------------- PHIÊN KHÁCH -----------------------------

function current() { return session && session.lines[session.idx]; }

function label(line) { return SIZES[line.size].label; }

async function startSession(file) {
  const lines = enabledLines();
  if (!lines.length) return setStatus('Chưa chọn khổ ảnh nào ở mục 1. Đơn ảnh.', 'error');
  hideAsk();
  session = { lines, idx: 0, phase: 'frame', results: [], bigPath: '', beauty: null };
  await run('Không mở được ảnh', async () => {
    setStatus('Đang mở ảnh ' + path.basename(file) + '…');
    await host('idb_open', file, target(lines[0].size).ratio, 1, 0.5);
    setStatus('Kéo khung ' + label(lines[0]) + ' tới chỗ đẹp rồi bấm ✂ Cắt & chạy action.', 'ok');
  });
  if (session.phase === 'frame' && settings.autoProcess) await processCurrent();
}

// Cắt + xử lý khổ hiện tại. Ảnh lớn: nền, làm đẹp da, action chung. Ảnh nhỏ: chỉ đổi nền nếu khác.
async function processCurrent() {
  const line = current();
  if (!line) return;
  await run('Lỗi xử lý', async () => {
    const t = target(line.size);
    const isBig = session.idx === 0;
    let o;
    if (isBig) {
      // Tự động hoàn toàn không có ai tô da: không tạo lớp làm đẹp da.
      const beauty = settings.beautyAuto && !settings.autoProcess && (settings.beautySmooth || settings.beautyBlemish)
        ? { smooth: settings.beautySmooth, blemish: settings.beautyBlemish } : null;
      const color = (settings.colorMode === 'auto' || settings.autoProcess) ? { ...settings.colorPreset } : null;
      session.color = color ? { ...color } : { ...ZERO_COLOR };
      let general = null;
      if (actionExists(settings.generalAction)) {
        const [set, name] = settings.generalAction.split(SEP);
        general = { set, name };
      }
      o = { ratio: t.ratio, w: t.w, h: t.h, dpi: DPI, bg: bgOption(line.bgKey), color, beauty, general };
    } else {
      session.color = { ...ZERO_COLOR }; // ảnh nhỏ cắt từ ảnh lớn đã chỉnh màu: chỉ chỉnh thêm nếu cần
      const same = line.bgKey === session.lines[0].bgKey || bgByKey(line.bgKey).type === 'original';
      o = { ratio: t.ratio, w: t.w, h: t.h, dpi: DPI, bg: same ? { mode: 'none' } : bgOption(line.bgKey), beauty: null, general: null };
    }
    setStatus('Đang xử lý ảnh ' + label(line) + '…');
    const r = await host('idb_process', o);
    if (isBig) session.bigColor = { ...session.color };
    if (isBig && o.beauty && r.ran && r.ran.includes('Lop lam dep da')) session.beauty = o.beauty;
    // Lớp tô da: tạo sẵn ở ảnh lớn, hoặc có sẵn trong ảnh nhỏ cắt từ PSD của ảnh lớn.
    painting = (r.ran && r.ran.includes('Lop lam dep da')) || (!isBig && session.beauty) ? { paint: true } : null;
    renderPaint();
    session.phase = 'ask';
    const done = 'Ảnh ' + label(line) + ' đã xử lý' + (r.ran && r.ran.length ? ' (' + r.ran.join(' → ') + ')' : '') + '.';
    setStatus(done, 'ok');
  });
  if (session.phase !== 'ask') return;
  if (settings.autoProcess) return finishCurrent();
  renderColorSliders();
  // Chế độ chỉnh tay: vào thẳng bước chỉnh, không hỏi.
  if (session.idx === 0 && settings.colorMode === 'manual') return chooseManual();
  showAsk();
}

// Bước tiếp theo sau khi chạy action.
function showAsk() {
  const line = current();
  const n = session.lines.length;
  $('askTitle').textContent = 'Ảnh ' + label(line) + (n > 1 ? ' (' + (session.idx + 1) + '/' + n + ')' : '');
  $('askText').textContent = session.idx === 0
    ? 'Đã cắt và chạy action. Xem ảnh trong Photoshop rồi chọn:'
    : 'Đã tự cắt từ ảnh ' + label(session.lines[0]) + '. Xem ảnh rồi chọn:';
  $('askRecrop').classList.toggle('hidden', session.idx === 0);
  $('askDialog').className = 'overlay';
}

function hideAsk() { $('askDialog').className = 'overlay hidden'; }

function chooseManual() {
  hideAsk();
  session.phase = 'manual';
  render();
  setStatus('Chỉnh màu bằng thanh trượt, tô da nếu cần, xong bấm ✅ Hoàn tất ảnh ' + label(current()) + '.', 'ok');
}

// Mở một bản sao riêng của ảnh lớn (đủ lớp): mỗi ảnh nhỏ là một tài liệu riêng trong Photoshop.
async function openBig(line) {
  const ext = path.extname(session.bigPath) || '.psd';
  const copy = path.join(tmpDir(), session.results[0].id + '_' + line.size + '_' + Date.now() + ext);
  let p = session.bigPath;
  try { fs.copyFileSync(session.bigPath, copy); p = copy; } catch (e) { /* mở bản gốc */ }
  return host('idb_open', p, target(line.size).ratio, 1, DERIVED_ANCHOR);
}

async function recrop() {
  hideAsk();
  const line = current();
  await run('Không mở lại được ảnh', async () => {
    if (session.results.length) await openBig(line);
    else await host('idb_open', session.bigPath, target(line.size).ratio, 1, DERIVED_ANCHOR);
    session.phase = 'frame';
    setStatus('Kéo khung ' + label(line) + ' tới chỗ đẹp rồi bấm ✂ Cắt & chạy action.', 'ok');
  });
}

function clamp50(v) { return Math.max(-50, Math.min(50, Math.round(v || 0))); }

// PhotoSettings của web app (types.ts), để app mở / in lại ảnh như ảnh chụp trên web.
function appSettings(line) {
  const b = bgByKey(line.bgKey);
  const beauty = session && session.beauty;
  return {
    size: line.size,
    background: b.type,
    backgroundHex: b.type === 'original' ? undefined : b.hexColor,
    beauty: {
      ...DEFAULT_BEAUTY,
      smoothSkin: beauty ? beauty.smooth : 0,
      blemishIntensity: beauty ? beauty.blemish : 0,
      lighting: clamp50(session && session.bigColor ? session.bigColor.brightness / 2 : 0),
      contrast: clamp50(session && session.bigColor ? session.bigColor.contrast / 2 : 0),
    },
    printQuantity: line.qty,
    phoneNumber: cloud && cloud.contactZalo ? cloud.contactZalo : undefined,
    source: 'photoshop-cep',
  };
}

// Xuất ảnh đang mở, đẩy lên ID Photo Booth. existingId: ghi đè mã cũ thay vì cấp mã mới.
async function upload(line, existingId) {
  const info = await host('idb_docInfo');
  if (!info || !info.hasDoc) throw new Error('NO_DOC');
  const tmp = path.join(tmpDir(), 'export_' + Date.now() + '.png');
  setStatus('Đang xuất ảnh ' + label(line) + '…');
  const ex = await host('idb_exportPng', tmp);
  const dim = fs.existsSync(tmp) ? pngSize(tmp) : null;
  if (!ex || !dim) {
    throw new Error('Photoshop chưa xuất được ảnh. Bấm Hoàn tất lại. [' +
      (typeof ex === 'string' ? ex.slice(0, 120) : JSON.stringify(ex || null)) + ' | ' + tmp + ' | có file: ' + fs.existsSync(tmp) + ']');
  }
  ex.width = dim.w;
  ex.height = dim.h;
  const t = target(line.size);
  if (Math.abs(ex.width / ex.height - t.ratio) > 0.02) {
    throw new Error('Ảnh đang mở không đúng tỉ lệ ' + label(line) + ' (' + ex.width + '×' + ex.height + ' px). Hãy chọn đúng ảnh trong Photoshop.');
  }
  const buf = fs.readFileSync(tmp);
  const msg = (existingId ? 'Đang cập nhật ' + existingId : 'Đang lưu ảnh ' + label(line) + ' lên ID Photo Booth') +
    '… (' + Math.round(buf.length / 1024) + ' KB)';
  const t0 = Date.now();
  setStatus(msg);
  const tick = setInterval(() => setStatus(msg + ' ' + Math.round((Date.now() - t0) / 1000) + ' giây'), 1000);
  let r;
  try {
    r = await callAppsScript('savePhoto', {
      id: existingId || undefined,
      autoId: !existingId,
      dataUrl: 'data:image/png;base64,' + buf.toString('base64'),
      settings: appSettings(line),
      timestamp: Date.now(),
    }, UPLOAD_TIMEOUT_MS);
  } catch (e) {
    setOnline(false);
    throw new Error(errMsg(e) + ' Kiểm tra mạng / URL Apps Script (⚙ Cài đặt › Kiểm tra kết nối) rồi bấm Hoàn tất lại.');
  } finally {
    clearInterval(tick);
  }
  if (!r || !r.success || !r.id) throw new Error((r && r.error) || 'Lưu thất bại.');
  setOnline(true);
  const id = String(r.id);
  const finalPath = path.join(tmpDir(), id + '.png');
  fs.copyFileSync(tmp, finalPath);
  try { fs.unlinkSync(tmp); } catch (e) { /* bỏ qua */ }
  // Bản PSD giữ nguyên các lớp đã chỉnh (nền, màu, làm đẹp da...): ảnh nhỏ và tờ in dùng bản này.
  let psdPath = '';
  try {
    const p = path.join(tmpDir(), id + '.psd');
    await host('idb_savePsd', p);
    psdPath = p;
  } catch (e) { psdPath = ''; }
  if (settings.outPath) {
    try { fs.copyFileSync(finalPath, path.join(settings.outPath, id + '.png')); } catch (e) { /* vẫn có trên Drive */ }
    if (psdPath) { try { fs.copyFileSync(psdPath, path.join(settings.outPath, id + '.psd')); } catch (e) { /* bỏ qua */ } }
  }
  return { id, path: finalPath, psdPath, docId: info.id, link: photoLink(id) };
}

async function finishCurrent() {
  const line = current();
  if (!line) return;
  hideAsk();
  let ok = false;
  await run('Lỗi khi lưu', async () => {
    session.phase = 'saving';
    const u = await upload(line);
    session.results.push({ size: line.size, qty: line.qty, bgKey: line.bgKey, ...u });
    docPhotos[u.docId] = { id: u.id, idx: session.results.length - 1 };
    if (session.idx === 0) session.bigPath = u.psdPath || u.path;
    session.idx++;
    setStatus('Đã lưu ảnh ' + label(line) + ': ' + u.id + '.', 'ok');
    ok = true;
  });
  if (!ok) {
    session.phase = 'manual'; // lưu lỗi: sửa xong bấm Hoàn tất lại
    render();
    return;
  }
  if (session.idx < session.lines.length) await deriveNext();
  else await completeSession();
}

// Ảnh nhỏ: panel tự cắt từ ảnh lớn đã hoàn tất.
async function deriveNext() {
  const line = current();
  await run('Không cắt được ảnh ' + label(line), async () => {
    setStatus('Đang cắt ảnh ' + label(line) + ' từ ảnh ' + label(session.lines[0]) + '…');
    await openBig(line);
    session.phase = 'frame';
  });
  if (session.phase === 'frame') await processCurrent();
}

async function completeSession() {
  session.phase = 'done';
  render();
  await buildSheets();
  showBigQr();
  if (session.sheetsBuilt) await printActive();
}

// Bấm Hoàn tất khi phiên đã xong: lưu lại ảnh đang mở (đã chỉnh thêm) đè lên đúng mã cũ.
async function resaveActive() {
  await run('Lỗi khi lưu lại', async () => {
    const info = await host('idb_docInfo');
    const known = info && info.hasDoc ? docPhotos[info.id] : null;
    if (!known || !session) throw new Error('Ảnh đang mở không thuộc phiên này. Chụp ảnh mới để bắt đầu.');
    const res = session.results[known.idx];
    const u = await upload(res, known.id);
    Object.assign(res, u);
    if (known.idx === 0) session.bigPath = u.psdPath || u.path;
    setStatus('Đã cập nhật ' + u.id + ' trên ID Photo Booth. Bấm 🧾 Ghép tờ in để in lại.', 'ok');
  });
}

// ----------------------------- IN -----------------------------

async function buildSheets() {
  if (!session || !session.results.length) return setStatus('Chưa có ảnh nào hoàn tất để in.', 'error');
  await run('Lỗi ghép tờ in', async () => {
    setStatus('Đang ghép tờ in…');
    const results = session.results;
    const showQr = !cloud || cloud.printShowQr !== false;
    const showLogo = !cloud || cloud.printShowLogo !== false;
    const qrPaths = [];
    const qrLabels = [];
    if (showQr) {
      for (const r of results) {
        try {
          qrPaths.push(await download(qrImageUrl(r.link, 300), path.join(tmpDir(), r.id + '_qr.png')));
          qrLabels.push(r.id);
        } catch (e) { /* mất mạng */ }
      }
    }
    let logoPath = '';
    if (showLogo && cloud && cloud.logoUrl) {
      try { logoPath = await download(cloud.logoUrl, path.join(tmpDir(), 'logo_' + Date.now() + '.png')); } catch (e) { logoPath = ''; }
    }
    const packed = packSheets(results);
    const base = results[0].id;
    const r = await host('idb_buildSheets', {
      items: results.map((x) => ({
        photoPath: x.psdPath && fs.existsSync(x.psdPath) ? x.psdPath : x.path,
        label: x.size + ' - ' + x.id,
        ...LAYOUTS[x.size],
      })),
      sheets: packed.map((rows, i) => ({ name: base + '_to_in_' + (i + 1), rows })),
      qrPaths,
      qrLabels,
      logoPath,
      outDir: settings.outPath || '',
    });
    session.sheetsBuilt = r.sheets.length;
    const total = results.reduce((a, x) => a + x.qty, 0);
    setStatus('Đã ghép ' + total + ' ảnh trên ' + r.sheets.length + ' tờ 13×18' +
      (showQr && qrPaths.length < results.length ? ' (thiếu QR: mất mạng?)' : '') +
      (r.sheets.length > 1 ? '. In lần lượt từng tờ.' : '.'), 'ok');
  });
}

// Bấm Ctrl+P (⌘P) giúp người dùng: đưa cửa sổ Photoshop lên trước rồi gửi phím.
// Photoshop không cho script mở lệnh In khi lệnh được gọi từ panel ("menu item not available").
function pressPrintKeys() {
  return new Promise((resolve, reject) => {
    let cp;
    try { cp = nodeRequire('child_process'); } catch (e) { return reject(e); }
    const done = (err) => (err ? reject(err) : resolve());
    const plat = os.platform();
    if (plat === 'win32') {
      const ps = "$p = Get-Process Photoshop -ErrorAction SilentlyContinue | Select-Object -First 1; " +
        '$w = New-Object -ComObject WScript.Shell; ' +
        'if ($p) { [void]$w.AppActivate($p.Id) }; Start-Sleep -Milliseconds 500; ' +
        "$w.SendKeys('^p')";
      cp.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', ps],
        { windowsHide: true, timeout: 15000 }, done);
    } else if (plat === 'darwin') {
      cp.execFile('osascript', [
        '-e', 'tell application "System Events" to set frontmost of (first process whose name contains "Photoshop") to true',
        '-e', 'delay 0.4',
        '-e', 'tell application "System Events" to keystroke "p" using command down',
      ], { timeout: 15000 }, done);
    } else reject(new Error('Hệ điều hành không hỗ trợ'));
  });
}

async function printActive() {
  await run('Không mở được hộp thoại In', async () => {
    // Tờ in vừa ghép đang mở: cho Photoshop một chút rồi bấm Ctrl+P như người dùng.
    await host('idb_prepPrint').catch(() => null);
    // Phím phải tới Photoshop, không tới nút đang được chọn trong panel.
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    await new Promise((ok) => setTimeout(ok, 400));
    try {
      await pressPrintKeys();
      setStatus('Đã bấm Ctrl+P cho Photoshop: chọn máy in rồi bấm Print. Không thấy hộp thoại In thì tự bấm Ctrl+P.', 'ok');
    } catch (e) {
      // Không gửi được phím: thử lệnh menu của Photoshop.
      const r = await host('idb_print').catch(() => null);
      if (r && r.ok) setStatus('Đã mở hộp thoại In.', 'ok');
      else setStatus('Không tự mở được hộp thoại In: bấm Ctrl+P (File › Print) với tờ in đang mở.', 'error');
    }
  });
}

// ----------------------------- MÀU & ÁNH SÁNG -----------------------------

// Thanh trượt dùng chung cho ảnh đang chỉnh và thông số admin.
const advOpen = {}; // nhớ khung nâng cao đang mở / đóng theo từng nơi (ảnh / admin)

function buildSliders(box, values, onInput) {
  box.innerHTML = '';
  let adv = null;
  let lastGroup = '';
  COLOR_DEFS.forEach((d) => {
    let parent = box;
    if (d.group) {
      if (!adv) {
        adv = document.createElement('details');
        adv.className = 'adv-color';
        adv.open = !!advOpen[box.id] || COLOR_DEFS.some((x) => x.group && values[x.key]);
        adv.addEventListener('toggle', () => { advOpen[box.id] = adv.open; });
        const sum = document.createElement('summary');
        sum.textContent = 'Levels · Curves · Selective Color';
        adv.appendChild(sum);
        box.appendChild(adv);
      }
      parent = adv;
      if (d.group !== lastGroup) {
        const h = document.createElement('div');
        h.className = 'adv-title';
        h.textContent = d.group;
        adv.appendChild(h);
        lastGroup = d.group;
      }
    }
    const row = document.createElement('div');
    if (d.tip) row.title = d.tip;
    row.className = 'slider-row';
    const name = document.createElement('span');
    name.textContent = d.label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = d.min;
    input.max = d.max;
    input.step = 1;
    input.value = values[d.key] || 0;
    const val = document.createElement('b');
    val.textContent = values[d.key] || 0;
    input.addEventListener('input', () => {
      values[d.key] = parseInt(input.value, 10) || 0;
      val.textContent = values[d.key];
      onInput();
    });
    input.addEventListener('dblclick', () => { // nháy đúp: về 0
      input.value = 0;
      values[d.key] = 0;
      val.textContent = 0;
      onInput();
    });
    row.appendChild(name);
    row.appendChild(input);
    row.appendChild(val);
    parent.appendChild(row);
  });
}

function renderColorSliders() {
  if (!session) return;
  session.color = session.color || { ...ZERO_COLOR };
  buildSliders($('colorSliders'), session.color, () => {
    if (session.idx === 0 && settings.colorMode !== 'manual') { settings.colorMode = 'manual'; persist(); renderColorMode(); }
    applyColorSoon();
  });
}

function renderColorMode() {
  document.querySelectorAll('#colorModeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === settings.colorMode));
}

// Áp giá trị thanh trượt lên Photoshop (gộp các lần kéo liên tiếp, không chạy chồng lệnh).
let colorTimer = null;
let colorRunning = false;
let colorPending = false;
function applyColorSoon() {
  clearTimeout(colorTimer);
  colorTimer = setTimeout(applyColorNow, 180);
}

async function applyColorNow() {
  if (!session || !session.color) return;
  if (colorRunning) { colorPending = true; return; }
  colorRunning = true;
  try {
    const r = await host('idb_color', session.color);
    if (session.idx === 0) session.bigColor = { ...session.color };
    if (r && r.errors && r.errors.length) setStatus('Một số lớp màu chưa áp được: ' + r.errors.join('; '), 'error');
  } catch (e) {
    setStatus('Lỗi chỉnh màu: ' + errMsg(e), 'error');
  } finally {
    colorRunning = false;
    if (colorPending) { colorPending = false; applyColorNow(); }
  }
}

function setColorValues(v) {
  if (!session) return;
  session.color = { ...v };
  renderColorSliders();
  applyColorNow();
}

// --- Admin: thông số tự động ---
let presetDraft = null;

function adminPassword() { return cloud && cloud.adminPassword ? String(cloud.adminPassword) : ''; }

function unlockAdmin() {
  const need = adminPassword();
  if (need && $('adminPass').value !== need) return setStatus('Sai mật khẩu admin.', 'error');
  $('adminPass').value = '';
  $('adminLock').classList.add('hidden');
  $('adminBox').classList.remove('hidden');
  presetDraft = { ...settings.colorPreset };
  buildSliders($('presetSliders'), presetDraft, () => {});
  setStatus(need ? 'Đã mở khoá thông số admin.' : 'Web app chưa đặt mật khẩu admin: phần này đang để mở.', 'ok');
}

function lockAdmin() {
  $('adminLock').classList.remove('hidden');
  $('adminBox').classList.add('hidden');
  presetDraft = null;
}

// ----------------------------- LÀM ĐẸP DA -----------------------------

// ----- Tô da: lớp "Lam dep da" có mặt nạ đen, người dùng tô trắng lên vùng da -----
let painting = null; // { paint: true|false } khi đang có lớp tô da trên ảnh đang mở

async function beautyActive() {
  await run('Lỗi làm đẹp da', async () => {
    setStatus('Đang tạo lớp làm đẹp da…');
    const r = await host('idb_beauty', settings.beautySmooth, settings.beautyBlemish);
    if (!r.ran) return setStatus('Mịn da và Xoá mụn đang ở 0: không có gì để làm.', 'error');
    if (session && session.idx === 0) session.beauty = { smooth: settings.beautySmooth, blemish: settings.beautyBlemish };
    painting = { paint: true };
    if (settings.brushSize) await host('idb_skin', { size: settings.brushSize });
    else if (r.brush) settings.brushSize = r.brush;
    await host('idb_skin', { strength: settings.skinStrength });
    renderPaint();
    setStatus('Sẵn sàng tô: rê chuột trên ảnh trong Photoshop, tô lên vùng da (má, trán, mũi, cằm).', 'ok');
  });
}

async function setPaint(paint) {
  await run('Không chọn được cọ', async () => {
    await host('idb_skin', { paint, size: settings.brushSize || 0 });
    painting = { paint };
    renderPaint();
    setStatus(paint ? 'Cọ TÔ DA: tô lên vùng da.' : 'Cọ XOÁ: tô lên chỗ bị lố (mắt, tóc, viền) để trả lại ảnh gốc.', 'ok');
  });
}

function renderPaint() {
  $('paintBar').classList.toggle('hidden', !painting);
  $('beautyHint').classList.toggle('hidden', !!painting);
  $('beautyBtn').textContent = painting ? '↺ Tạo lại lớp tô da' : '🖌 Tạo lớp tô da';
  document.querySelectorAll('#paintSeg button').forEach((b) =>
    b.classList.toggle('active', !!painting && (b.dataset.paint === '1') === painting.paint));
  $('brushSize').value = settings.brushSize || 40;
  $('brushSizeVal').textContent = settings.brushSize || 'tự';
  $('skinStrength').value = settings.skinStrength;
  $('skinStrengthVal').textContent = settings.skinStrength;
}

const skinSend = {};
function sendSkinDebounced(key, o) {
  clearTimeout(skinSend[key]);
  skinSend[key] = setTimeout(() => {
    host('idb_skin', o).catch((e) => setStatus('Lỗi tô da: ' + errMsg(e), 'error'));
  }, 150);
}

async function compareSkin(on) {
  if (!painting) return;
  try { await host('idb_skin', { compare: on }); } catch (e) { /* bỏ qua */ }
}

async function editEdge() {
  setStatus('Đang mở Select and Mask: quét Refine Edge Brush (R) dọc viền tóc, chỉnh Smooth/Shift Edge nếu cần, xong bấm OK.', 'ok');
  await run('Không sửa được viền', async () => {
    await hostT(30 * 60000, 'idb_editMask');
    setStatus('Đã cập nhật viền tách nền.', 'ok');
  });
}

async function addAdjust(kind) {
  await run('Không thêm được lớp chỉnh', async () => {
    const r = await host('idb_addAdjust', kind);
    setStatus('Đã thêm lớp ' + r.name + (r.person ? ' (chỉ áp lên người)' : '') +
      ': chỉnh trong bảng Properties của Photoshop (Window › Properties).', 'ok');
  });
}

async function spotHeal() {
  painting = null; // cọ chấm mụn tô lên điểm ảnh, không tô mặt nạ da
  renderPaint();
  await run('Không chọn được cọ chấm mụn', async () => {
    await host('idb_spot');
    setStatus('Đã chọn Spot Healing Brush trên lớp "Cham mun": chỉnh cỡ cọ bằng phím [ ] (to hơn nốt mụn một chút) rồi bấm lên từng nốt.', 'ok');
  });
}

// ----------------------------- GIAO DIỆN -----------------------------

const ICONS = { wait: '○', frame: '✂', ask: '?', manual: '✋', saving: '⏳', done: '✅' };

// Vẽ lại tiến trình + bật/tắt nút theo bước hiện tại: mỗi lúc chỉ một nút chính.
function render() {
  if (typeof updateDccLive === 'function' && $('dccMsg')) updateDccLive();
  const prog = $('progress');
  prog.innerHTML = '';
  const lines = session ? session.lines : enabledLines();
  lines.forEach((l, i) => {
    let st = 'wait';
    if (session) {
      if (i < session.results.length) st = 'done';
      else if (i === session.idx && session.phase !== 'done') st = session.phase;
    }
    const b = bgByKey(l.bgKey);
    const row = document.createElement('div');
    row.className = 'prog-row ' + st;
    const res = session && session.results[i];
    row.innerHTML = '<span class="prog-ico"></span><b></b><span class="swatch"></span><span class="prog-text"></span>';
    row.children[0].textContent = ICONS[st] || '○';
    row.children[1].textContent = SIZES[l.size].label + ' ×' + l.qty;
    row.children[2].style.backgroundColor = b.hexColor || 'transparent';
    if (b.type === 'original') row.children[2].classList.add('original');
    row.children[3].textContent = res ? res.id : ({
      wait: session ? 'chờ' : 'chờ chụp', frame: 'kéo khung', ask: 'chờ chọn', manual: 'đang chỉnh tay', saving: 'đang lưu…',
    }[st] || '');
    prog.appendChild(row);
  });
  if (!lines.length) prog.innerHTML = '<p class="hint warn">Chọn ít nhất một khổ ở mục 1.</p>';

  const phase = session ? session.phase : 'none';
  const canFrame = phase === 'frame';
  const editing = phase === 'ask' || phase === 'manual';
  $('editCard').classList.toggle('hidden', !editing);
  $('colorModeSeg').classList.toggle('hidden', !(session && session.idx === 0));
  $('colorPreset').classList.toggle('hidden', !(session && session.idx === 0));
  if (editing) renderColorMode();
  $('frameBtn').classList.toggle('hidden', !canFrame);
  $('processBtn').classList.toggle('hidden', !canFrame);
  $('finishBtn').classList.toggle('hidden', !(phase === 'manual' || phase === 'ask' || phase === 'done'));
  $('finishBtn').textContent = phase === 'done' ? '💾 Lưu lại ảnh đang mở (đè mã cũ)' : '✅ Hoàn tất ảnh ' + (current() ? label(current()) : '');
  $('finishBtn').className = phase === 'done' ? 'wide' : 'primary wide';
  $('processHint').textContent = {
    none: 'Chụp ảnh (mục 2) để bắt đầu. Ảnh tự mở trong Photoshop kèm khung đúng tỉ lệ.',
    frame: 'Kéo khung (vùng chọn) tới chỗ đẹp rồi bấm ✂ Cắt & chạy action.',
    ask: 'Chọn Chỉnh tay hoặc Hoàn tất.',
    manual: 'Chỉnh tay trong Photoshop, xong bấm ✅ Hoàn tất.',
    saving: 'Đang lưu…',
    done: 'Xong phiên khách. Chụp ảnh mới để làm khách tiếp theo.',
  }[phase] || '';

  const hasResults = !!(session && session.results.length);
  $('showQrBig').disabled = !hasResults;
  $('sheetBtn').disabled = !hasResults;
  renderResults();
  document.body.classList.toggle('busy', busy);
}

function renderResults() {
  const box = $('results');
  box.innerHTML = '';
  if (!session || !session.results.length) {
    box.innerHTML = '<p class="hint">Mã ảnh và QR sẽ hiện ở đây sau khi hoàn tất.</p>';
    return;
  }
  session.results.forEach((r) => {
    const card = document.createElement('div');
    card.className = 'result-card';
    const img = document.createElement('img');
    img.src = qrImageUrl(r.link, 240);
    img.title = 'Mở trên web';
    img.addEventListener('click', () => openExternal(r.link));
    const cap = document.createElement('div');
    cap.className = 'result-cap';
    cap.textContent = SIZES[r.size].label + ' · ' + r.id;
    card.appendChild(img);
    card.appendChild(cap);
    box.appendChild(card);
  });
}

function showBigQr() {
  if (!session || !session.results.length) return;
  const list = $('qrBigList');
  list.innerHTML = '';
  session.results.forEach((r) => {
    const card = document.createElement('div');
    card.className = 'qr-big-card';
    const h = document.createElement('h1');
    h.textContent = SIZES[r.size].label;
    const img = document.createElement('img');
    img.src = qrImageUrl(r.link, 600);
    const id = document.createElement('div');
    id.className = 'id';
    id.textContent = r.id;
    card.appendChild(h);
    card.appendChild(img);
    card.appendChild(id);
    list.appendChild(card);
  });
  list.classList.toggle('two', session.results.length > 1);
  $('qrDialog').className = 'overlay';
}

function applyTheme() {
  try {
    const env = JSON.parse(window.__adobe_cep__.getHostEnvironment());
    const c = env.appSkinInfo.panelBackgroundColor.color;
    document.body.style.backgroundColor = 'rgb(' + Math.round(c.red) + ',' + Math.round(c.green) + ',' + Math.round(c.blue) + ')';
    document.body.classList.toggle('light', (c.red + c.green + c.blue) / 3 > 128);
  } catch (e) { /* giữ màu mặc định */ }
}

function showPaths() {
  $('watchPath').textContent = settings.watchPath || 'Chưa chọn thư mục';
  $('watchPath').title = settings.watchPath || '';
  $('outPath').textContent = settings.outPath || 'Chưa chọn';
  $('outPath').title = settings.outPath || '';
}

function showBeautyValues() {
  $('beautySmoothVal').textContent = settings.beautySmooth;
  $('beautyBlemishVal').textContent = settings.beautyBlemish;
}

function readSettingsForm() {
  settings.scriptUrl = $('scriptUrl').value.trim() || DEFAULT_SCRIPT_URL;
  settings.appUrl = $('appUrl').value.trim() || DEFAULT_APP_URL;
  settings.dccUrl = $('dccUrl').value.trim() || 'http://localhost:5513';
  persist();
}

function initForm() {
  $('scriptUrl').value = settings.scriptUrl;
  $('appUrl').value = settings.appUrl;
  $('dccUrl').value = settings.dccUrl;
  $('autoBg').checked = !!settings.autoBg;
  $('autoProcess').checked = !!settings.autoProcess;
  $('camMirror').checked = !!settings.camMirror;
  $('camTimer').checked = !!settings.camTimer;
  $('beautySmooth').value = settings.beautySmooth;
  $('beautyBlemish').value = settings.beautyBlemish;
  $('beautyAuto').checked = !!settings.beautyAuto;
  showBeautyValues();
  renderPaint();
  renderColorMode();
  renderOrder();
  showPaths();
  selectTab(settings.tab);
  render();
}

function bind() {
  document.querySelectorAll('#sourceTabs .tab').forEach((b) => b.addEventListener('click', async () => {
    selectTab(b.dataset.tab);
    if (b.dataset.tab === 'webcam') { await listCams(); await startCam(); }
    if (b.dataset.tab === 'camera') selectCamMode(settings.camMode === 'folder' ? 'folder' : 'dcc');
  }));

  $('pickWatch').addEventListener('click', () => {
    const p = pickFolder('Chọn thư mục máy ảnh lưu ảnh', settings.watchPath);
    if (!p) return;
    if (watching) stopWatching(true);
    settings.watchPath = p;
    persist();
    showPaths();
    startWatching();
  });
  $('toggleWatch').addEventListener('click', () => (watching ? stopWatching() : startWatching()));
  document.querySelectorAll('#camModeSeg button').forEach((b) => b.addEventListener('click', () => selectCamMode(b.dataset.mode)));
  $('dccCheck').addEventListener('click', () => dccConnect(true));
  $('dccShoot').addEventListener('click', shootDcc);
  $('dccBig').addEventListener('click', openBigCam);
  $('dccMirror').checked = !!settings.dccMirror;
  $('dccTimer').checked = !!settings.camTimer;
  $('dccLiveOn').checked = !!settings.dccLive;
  $('dccMirror').addEventListener('change', () => { settings.dccMirror = $('dccMirror').checked; persist(); layoutDccFrame(); });
  $('dccTimer').addEventListener('change', () => { settings.camTimer = $('dccTimer').checked; $('camTimer').checked = settings.camTimer; persist(); });
  $('dccLiveOn').addEventListener('change', () => { settings.dccLive = $('dccLiveOn').checked; persist(); updateDccLive(); });

  $('camToggle').addEventListener('click', () => (camStream ? stopCam() : startCam()));
  $('camDevice').addEventListener('change', () => { settings.camDeviceId = $('camDevice').value; if (camStream) startCam(); });
  $('camVideo').addEventListener('loadedmetadata', layoutCamFrame);
  $('camMirror').addEventListener('change', () => { settings.camMirror = $('camMirror').checked; persist(); layoutCamFrame(); });
  $('camTimer').addEventListener('change', () => { settings.camTimer = $('camTimer').checked; persist(); });
  $('camShoot').addEventListener('click', shootCam);
  $('pickPictures').addEventListener('click', () => {
    const p = path.join(os.homedir(), 'Pictures');
    if (!fs.existsSync(p)) return setStatus('Không thấy thư mục ' + p, 'error');
    settings.watchPath = p;
    persist();
    showPaths();
    if (watching) stopWatching(true);
    startWatching();
  });
  $('camBig').addEventListener('click', openBigCam);
  $('bigCamAuto').checked = !!settings.bigCamAuto;
  $('bigCamAuto').addEventListener('change', () => { settings.bigCamAuto = $('bigCamAuto').checked; persist(); });
  initBigCam();
  $('openManual').addEventListener('click', openManual);

  $('autoProcess').addEventListener('change', () => { settings.autoProcess = $('autoProcess').checked; persist(); });
  $('frameBtn').addEventListener('click', () => run('Lỗi đặt khung', async () => {
    const line = current();
    if (!line) return;
    await host('idb_frame', target(line.size).ratio, 1, session.idx === 0 ? 0.5 : DERIVED_ANCHOR);
  }));
  $('processBtn').addEventListener('click', processCurrent);
  $('finishBtn').addEventListener('click', () => (session && session.phase === 'done' ? resaveActive() : finishCurrent()));

  $('askFinish').addEventListener('click', finishCurrent);
  $('askManual').addEventListener('click', chooseManual);
  $('askBeauty').addEventListener('click', async () => { chooseManual(); await beautyActive(); });
  document.querySelectorAll('#paintSeg button').forEach((b) =>
    b.addEventListener('click', () => setPaint(b.dataset.paint === '1')));
  $('brushSize').addEventListener('input', () => {
    settings.brushSize = parseInt($('brushSize').value, 10) || 40;
    $('brushSizeVal').textContent = settings.brushSize;
    persist();
    sendSkinDebounced('size', { size: settings.brushSize });
  });
  $('skinStrength').addEventListener('input', () => {
    settings.skinStrength = parseInt($('skinStrength').value, 10) || 0;
    $('skinStrengthVal').textContent = settings.skinStrength;
    persist();
    sendSkinDebounced('strength', { strength: settings.skinStrength });
  });
  const cmp = $('compareBtn');
  cmp.addEventListener('mousedown', () => compareSkin(true));
  ['mouseup', 'mouseleave'].forEach((ev) => cmp.addEventListener(ev, () => compareSkin(false)));
  $('askRecrop').addEventListener('click', recrop);

  $('autoBg').addEventListener('change', () => { settings.autoBg = $('autoBg').checked; persist(); });
  $('generalAction').addEventListener('change', () => { settings.generalAction = $('generalAction').value; persist(); });
  $('reloadActions').addEventListener('click', () => loadActions(true));
  ['beautySmooth', 'beautyBlemish'].forEach((id) => $(id).addEventListener('input', () => {
    settings[id] = parseInt($(id).value, 10) || 0;
    showBeautyValues();
    persist();
  }));
  $('beautyAuto').addEventListener('change', () => { settings.beautyAuto = $('beautyAuto').checked; persist(); });
  $('beautyBtn').addEventListener('click', beautyActive);
  $('spotBtn').addEventListener('click', spotHeal);
  $('edgeBtn').addEventListener('click', editEdge);
  document.querySelectorAll('.adj-row button').forEach((b) => b.addEventListener('click', () => addAdjust(b.dataset.adj)));

  document.querySelectorAll('#colorModeSeg button').forEach((b) => b.addEventListener('click', () => {
    settings.colorMode = b.dataset.mode;
    persist();
    renderColorMode();
    if (session && session.idx === 0 && settings.colorMode === 'auto') setColorValues(settings.colorPreset);
  }));
  $('colorPreset').addEventListener('click', () => setColorValues(settings.colorPreset));
  $('colorZero').addEventListener('click', () => setColorValues(ZERO_COLOR));
  $('adminUnlock').addEventListener('click', unlockAdmin);
  $('adminPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') unlockAdmin(); });
  $('presetFromPhoto').addEventListener('click', () => {
    if (!session || !session.color) return setStatus('Chưa có ảnh nào đang chỉnh.', 'error');
    presetDraft = { ...(session.bigColor || session.color) };
    buildSliders($('presetSliders'), presetDraft, () => {});
  });
  $('presetSave').addEventListener('click', () => {
    settings.colorPreset = { ...ZERO_COLOR, ...presetDraft };
    persist();
    lockAdmin();
    setStatus('Đã lưu thông số tự động. Ảnh chụp tiếp theo sẽ dùng thông số này.', 'ok');
  });
  $('showQrBig').addEventListener('click', showBigQr);
  $('closeQr').addEventListener('click', () => { $('qrDialog').className = 'overlay hidden'; });
  $('sheetBtn').addEventListener('click', buildSheets);
  $('printBtn').addEventListener('click', printActive);

  $('settingsToggle').addEventListener('click', () => {
    const s = $('settings');
    s.className = s.className === 'hidden' ? '' : 'hidden';
  });
  $('pickOut').addEventListener('click', () => {
    const p = pickFolder('Chọn thư mục lưu ảnh & tờ in', settings.outPath);
    if (!p) return;
    settings.outPath = p;
    persist();
    showPaths();
  });
  $('saveSettings').addEventListener('click', () => { readSettingsForm(); setStatus('Đã lưu cài đặt.', 'ok'); });
  $('testConn').addEventListener('click', () => { readSettingsForm(); syncConfig(true); });
}

function loadSettings() {
  const saved = loadJson(SETTINGS_KEY, {});
  settings = { ...JSON.parse(JSON.stringify(DEFAULTS)), ...saved };
  settings.bgActions = settings.bgActions || {};
  settings.colorPreset = { ...ZERO_COLOR, ...(settings.colorPreset || {}) };
  // Bản trước chưa có digiCamControl: ai đang theo dõi thư mục thì giữ chế độ thư mục.
  if (!saved.camMode && saved.watchPath) settings.camMode = 'folder';
  // Bản trước chỉ có 1 khổ (size / quantity / bgKey).
  const lines = JSON.parse(JSON.stringify(DEFAULTS.lines));
  if (saved.lines) SIZE_ORDER.forEach((k) => { if (saved.lines[k]) lines[k] = { ...lines[k], ...saved.lines[k] }; });
  else if (saved.size && lines[saved.size]) {
    SIZE_ORDER.forEach((k) => { lines[k].on = k === saved.size; });
    if (saved.quantity) lines[saved.size].qty = saved.quantity;
    if (saved.bgKey) SIZE_ORDER.forEach((k) => { lines[k].bgKey = saved.bgKey; });
  }
  settings.lines = lines;
}

// ----------------------------- LOGO -----------------------------

// Logo của ID Photo Booth (admin tải lên trong web app, có trong getConfig): đầu panel,
// cửa sổ chụp, và biểu tượng panel trong Photoshop (có hiệu lực từ lần mở Photoshop sau).
function renderBrand() {
  const url = cloud && cloud.logoUrl;
  const img = $('brandLogo');
  if (url) {
    img.src = url;
    img.classList.remove('hidden');
    $('brandText').classList.add('hidden');
  } else {
    img.classList.add('hidden');
    $('brandText').classList.remove('hidden');
  }
  updatePanelIcons(url).catch(() => { /* giữ biểu tượng cũ */ });
}

function extensionDir() {
  const cep = window.__adobe_cep__;
  if (!cep || !cep.getSystemPath) return '';
  let p = decodeURI(cep.getSystemPath('extension') || '');
  p = p.replace(/^file:\/\/\/(?=[A-Za-z]:)/, '').replace(/^file:\/\//, '');
  return p;
}

function loadImage(src) {
  return new Promise((ok, fail) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = () => fail(new Error('Không tải được logo'));
    im.src = src;
  });
}

let iconsDoneFor = '';

async function updatePanelIcons(url) {
  if (!url || iconsDoneFor === url) return;
  iconsDoneFor = url; // mỗi lần mở panel vẽ lại một lần (cài lại panel sẽ ghi đè biểu tượng)
  const dir = extensionDir();
  if (!dir) return;
  // Ảnh trên mạng: tải về file trước để vẽ được lên canvas.
  const src = url.indexOf('data:') === 0 ? url
    : 'file:///' + (await download(url, path.join(tmpDir(), 'panel_logo'))).replace(/\\/g, '/').replace(/^\//, '');
  const im = await loadImage(src);
  const iconDir = path.join(dir, 'icons');
  if (!fs.existsSync(iconDir)) fs.mkdirSync(iconDir, { recursive: true });
  [['icon_normal.png', 23, 1], ['icon_rollover.png', 23, 1], ['icon_dark.png', 23, 1], ['icon_dark_rollover.png', 23, 1]].forEach(([name, size]) => {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const k = Math.min(size / im.width, size / im.height);
    const w = im.width * k, h = im.height * k;
    c.getContext('2d').drawImage(im, (size - w) / 2, (size - h) / 2, w, h);
    const data = c.toDataURL('image/png');
    fs.writeFileSync(path.join(iconDir, name), NodeBuffer.from(data.slice(data.indexOf(',') + 1), 'base64'));
  });
}

// ----------------------------- CẬP NHẬT (js/update.js) -----------------------------

let updateInfo = null;

function showUpdateBar() {
  $('updateBar').classList.toggle('hidden', !updateInfo);
  if (updateInfo) {
    $('updateText').textContent = 'Có bản mới v' + updateInfo.version + ' (đang dùng v' + IDBUpdate.current() + ').';
    $('updateText').title = updateInfo.notes || '';
  }
}

async function checkUpdate(manual) {
  $('appVersion').textContent = 'Đang dùng v' + IDBUpdate.current();
  try {
    updateInfo = await IDBUpdate.check();
    showUpdateBar();
    if (manual) {
      if (updateInfo) setStatus('Có bản mới v' + updateInfo.version + ': bấm ⬇ Cập nhật ở đầu panel.', 'ok');
      else setStatus('Đang dùng bản mới nhất (v' + IDBUpdate.current() + ').', 'ok');
    }
  } catch (e) {
    if (manual) setStatus('Không kiểm tra được bản mới: ' + errMsg(e), 'error');
  }
}

async function installUpdate() {
  if (!updateInfo) return;
  if (session && session.phase !== 'done') return setStatus('Đang làm ảnh cho khách: Hoàn tất xong rồi hãy cập nhật.', 'error');
  await run('Cập nhật lỗi', async () => {
    const ext = await IDBUpdate.install(updateInfo, (m) => setStatus(m));
    localStorage.setItem('idbooth.v2.justUpdated', updateInfo.version);
    // Nạp lại phần chạy trong Photoshop (host.jsx) rồi tải lại panel.
    const jsx = path.join(ext, 'jsx', 'host.jsx').replace(/\\/g, '/');
    await new Promise((ok) => window.__adobe_cep__.evalScript('$.evalFile(new File(' + JSON.stringify(jsx) + '))', () => ok()));
    setStatus('Đã cài bản v' + updateInfo.version + '. Đang tải lại panel…', 'ok');
    setTimeout(() => location.reload(), 800);
  });
}

function initUpdate() {
  $('appVersion').textContent = 'Đang dùng v' + IDBUpdate.current();
  $('autoUpdateCheck').checked = !!settings.autoUpdateCheck;
  $('autoUpdateCheck').addEventListener('change', () => { settings.autoUpdateCheck = $('autoUpdateCheck').checked; persist(); });
  $('checkUpdate').addEventListener('click', () => checkUpdate(true));
  $('updateNow').addEventListener('click', installUpdate);
  $('updateLater').addEventListener('click', () => { updateInfo = null; showUpdateBar(); });
  const just = localStorage.getItem('idbooth.v2.justUpdated');
  if (just) {
    localStorage.removeItem('idbooth.v2.justUpdated');
    // Báo ở thanh đầu panel (dòng trạng thái còn bị các bước khởi động ghi đè).
    $('updateText').textContent = '✓ Đã cập nhật lên v' + just + '. Có lỗi thì tắt và mở lại Photoshop.';
    $('updateNow').classList.add('hidden');
    $('updateLater').textContent = 'OK';
    $('updateBar').classList.remove('hidden');
    setTimeout(() => { $('updateNow').classList.remove('hidden'); $('updateLater').textContent = 'Để sau'; showUpdateBar(); }, 15000);
  }
  if (settings.autoUpdateCheck) setTimeout(() => checkUpdate(false), 4000);
}

async function init() {
  applyTheme();
  loadSettings();
  cloud = loadJson(CLOUD_KEY, null);
  initForm();
  renderBrand();
  bind();
  initUpdate();
  loadActions(false);
  syncConfig(false);
  autoStartSource();
}

init();
