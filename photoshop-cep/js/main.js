// ID Booth — panel CEP cho Photoshop, bản offline (không dùng AI) đi kèm web app
// ID Photo Booth (https://github.com/nhanbyboy3309-netizen/ID-photobooth).
//
// 1. Lấy ảnh: máy ảnh Canon qua thư mục (EOS Utility / digiCamControl), webcam, hoặc ảnh có sẵn.
// 2. Chọn khổ 3×4 / 4×6 / 5×5, màu nền (lấy từ cấu hình của web app), số lượng in.
// 3. Cắt đúng tỉ lệ, chạy Action theo màu nền (hoặc tự tách nền bằng Select Subject) và Action
//    chỉnh ảnh chung; người dùng chỉnh tay tiếp trong Photoshop.
// 4. Hoàn tất: gửi ảnh lên CÙNG Apps Script với web app (savePhoto) → mã IPddmmyyNNN, ảnh trên
//    Drive + Sheet, settings đúng định dạng của app → app mở được ảnh, QR giống hệt app.
// 5. Tạo tờ in 13×18 cm đúng bố cục của app, mở hộp thoại Print để chọn máy in.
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

// types.ts PhotoSize + ManualCropper RATIO_BY_SIZE (kích thước ảnh, mm).
const SIZES = {
  '3x4': { w: 30, h: 40, label: '3×4' },
  '4x6': { w: 40, h: 60, label: '4×6' },
  '5x5': { w: 50, h: 50, label: '5×5' },
};

// PrintPreview.tsx: bố cục tờ 13×18 cm.
const LAYOUTS = {
  '3x4': { cols: 4, rows: 4, photoW_mm: 30, photoH_mm: 40, rotated: false, maxOnSheet: 16 },
  '5x5': { cols: 2, rows: 3, photoW_mm: 50, photoH_mm: 50, rotated: false, maxOnSheet: 6 },
  '4x6': { cols: 2, rows: 4, photoW_mm: 60, photoH_mm: 40, rotated: true, maxOnSheet: 8 },
};

// configService.ts DEFAULT_CONFIG.backgroundConfig, dùng khi chưa đọc được cấu hình từ cloud.
const DEFAULT_BACKGROUNDS = [
  { type: 'white', label: 'Trắng (Visa/ID)', hexColor: '#ffffff' },
  { type: 'blue', label: 'Xanh (Hồ sơ)', hexColor: '#2792ff' },
  { type: 'gray', label: 'Xám (CV)', hexColor: '#d1d5db' },
];
const ORIGINAL_BG = { type: 'original', label: 'Giữ nền gốc', hexColor: '' };

// PhotoBooth.tsx: giá trị beauty mặc định (bản offline không chỉnh bằng AI).
const DEFAULT_BEAUTY = {
  smoothSkin: 0, blemishIntensity: 0, hairVolume: 0, hairStyle: 'original', makeupStyle: 'natural',
  skinToneType: 'natural', skinToneIntensity: 0, lighting: 0, contrast: 0, highlights: 0,
  shadows: 0, midtones: 0, cyan: 0, magenta: 0, yellow: 0, keyBlack: 0,
  lipstickColor: 'pink', lipstickIntensity: 0, blushColor: 'pink_soft', eyebrowIntensity: 0,
  eyelashIntensity: 0, contourIntensity: 0, blushIntensity: 0,
};

const DPI = 300;
const IMAGE_RE = /\.(jpe?g|png|tiff?)$/i;
const POLL_MS = 1000;
const SETTINGS_KEY = 'idbooth.v2.settings';
const CLOUD_KEY = 'idbooth.v2.cloudConfig';
const UPLOAD_TIMEOUT_MS = 90000;

const DEFAULTS = {
  scriptUrl: DEFAULT_SCRIPT_URL,
  appUrl: DEFAULT_APP_URL,
  tab: 'camera',
  size: '3x4',
  bgKey: 'white',
  quantity: 4,
  autoProcess: false,
  autoBg: true,
  bgActions: {},      // bgKey -> "set\u0001action"
  generalAction: '',  // "set\u0001action"
  watchPath: '',
  outPath: '',
  captureUrl: '',
  camDeviceId: '',
  camMirror: true,
  camTimer: false,
  beautySmooth: 40,
  beautyBlemish: 50,
  beautyAuto: false,
};

let settings = { ...DEFAULTS };
let cloud = null;            // cấu hình web app đọc từ Apps Script (getConfig)
let actionTree = [];
// id tài liệu Photoshop -> mã ảnh đã cấp (lưu lại thì ghi đè đúng mã đó). Chỉ giữ trong bộ nhớ:
// Photoshop đánh lại số tài liệu mỗi lần mở, lưu lâu dài sẽ ghi đè nhầm ảnh của khách khác.
const docPhotos = {};
const docBeauty = {};         // id tài liệu -> { smooth, blemish } đã áp dụng (ghi vào settings.beauty của app)
let lastPhoto = null;        // { id, path, size, quantity, link }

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

function tmpDir() {
  const d = path.join(os.tmpdir(), 'idbooth');
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

function size() { return SIZES[settings.size] || SIZES['3x4']; }

function target() {
  const s = size();
  return {
    w: Math.round((s.w / 25.4) * DPI),
    h: Math.round((s.h / 25.4) * DPI),
    ratio: s.w / s.h,
  };
}

function backgrounds() {
  const list = (cloud && Array.isArray(cloud.backgroundConfig) && cloud.backgroundConfig.length)
    ? cloud.backgroundConfig : DEFAULT_BACKGROUNDS;
  return list.concat([ORIGINAL_BG]);
}

function bgKey(b) { return b.id || (b.type === 'original' ? 'original' : b.type + ':' + (b.hexColor || '').toLowerCase()); }

function currentBg() {
  const list = backgrounds();
  return list.find((b) => bgKey(b) === settings.bgKey)
    || list.find((b) => b.type === settings.bgKey) // giá trị mặc định 'white'
    || list[0];
}

function appBaseUrl() {
  return (settings.appUrl || DEFAULT_APP_URL).trim().split('?')[0];
}

function photoLink(id) { return appBaseUrl() + '?photoId=' + id; }

function qrImageUrl(content, px) {
  return 'https://api.qrserver.com/v1/create-qr-code/?size=' + px + 'x' + px +
    '&data=' + encodeURIComponent(content) + '&ecc=H';
}

// Gọi một hàm trong jsx/host.jsx. Tham số đi qua JSON (đường dẫn Windows, tiếng Việt vẫn đúng).
function host(fn, ...args) {
  return new Promise((resolve, reject) => {
    const code = fn + '(' + args.map((a) => JSON.stringify(a === undefined ? null : a)).join(',') + ')';
    window.__adobe_cep__.evalScript(code, (r) => {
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

function setOnline(ok, text) {
  $('cloudBadge').textContent = ok ? '● ID Photo Booth' : '● ' + (text || 'offline');
  $('cloudBadge').className = 'badge ' + (ok ? 'on' : 'off');
}

async function syncConfig(showStatus) {
  try {
    const r = await callAppsScript('getConfig');
    if (r && r.success && r.config) {
      cloud = r.config;
      saveJson(CLOUD_KEY, cloud);
      setOnline(true);
      renderBackgrounds();
      renderBgActions();
      if (showStatus) setStatus('Đã kết nối ID Photo Booth, đồng bộ ' + backgrounds().length + ' màu nền.', 'ok');
      return true;
    }
    // Chưa có cấu hình trên cloud vẫn coi là kết nối được nếu ping OK.
    const p = await callAppsScript('ping');
    setOnline(!!(p && p.success));
    if (showStatus) setStatus(p && p.success ? 'Đã kết nối (chưa có cấu hình trên cloud, dùng nền mặc định).' : 'Apps Script không phản hồi.', p && p.success ? 'ok' : 'error');
    return !!(p && p.success);
  } catch (e) {
    setOnline(false);
    if (showStatus) setStatus('Không kết nối được ID Photo Booth: ' + errMsg(e), 'error');
    return false;
  }
}

// ----------------------------- 1. NGUỒN ẢNH -----------------------------

function selectTab(tab) {
  settings.tab = tab;
  persist();
  document.querySelectorAll('#sourceTabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  ['camera', 'webcam', 'file'].forEach((t) => $('tab-' + t).classList.toggle('hidden', t !== tab));
  if (tab !== 'webcam') stopCam();
}

// --- Máy ảnh: theo dõi thư mục ---
let watching = false;
let pollTimer = null;
const known = new Set();
const pendingSize = new Map();
const queue = [];
let processingQueue = false;
let retries = 0;

function scanFolder(initial) {
  const dir = settings.watchPath;
  if (!dir) return;
  let names;
  try { names = fs.readdirSync(dir); } catch (e) {
    setStatus('Lỗi đọc thư mục: ' + errMsg(e), 'error');
    return;
  }
  for (const name of names) {
    if (!IMAGE_RE.test(name) || known.has(name)) continue;
    if (initial) { known.add(name); continue; } // ảnh có từ trước: bỏ qua
    let sz = 0;
    try {
      const st = fs.statSync(path.join(dir, name));
      if (!st.isFile()) continue;
      sz = st.size;
    } catch (e) { continue; }
    // Chỉ nhận khi kích thước đứng yên qua 2 lần quét (máy ảnh đã ghi xong file).
    if (sz > 0 && pendingSize.get(name) === sz) {
      pendingSize.delete(name);
      known.add(name);
      queue.push(path.join(dir, name));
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
      const file = queue[0];
      try {
        await handleNewPhoto(file);
        queue.shift();
        retries = 0;
      } catch (e) {
        if (++retries > 15) {
          queue.shift();
          retries = 0;
          setStatus('Bỏ qua ' + path.basename(file) + ': ' + errMsg(e), 'error');
          continue;
        }
        setStatus('Chờ Photoshop rảnh để mở ' + path.basename(file) + '… (' + errMsg(e) + ')', 'error');
        await new Promise((r) => setTimeout(r, 2000));
        if (!watching) { queue.length = 0; break; }
      }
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
  $('toggleWatch').textContent = 'Dừng nhận ảnh';
  $('toggleWatch').className = 'active grow';
  setStatus('Đang chờ ảnh mới từ máy ảnh (' + path.basename(settings.watchPath) + ')…', 'ok');
}

function stopWatching() {
  watching = false;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  $('toggleWatch').textContent = 'Bắt đầu nhận ảnh';
  $('toggleWatch').className = 'primary grow';
  setStatus('Đã dừng nhận ảnh.');
}

async function triggerCapture() {
  if (!settings.captureUrl) return setStatus('Chưa cài URL lệnh chụp digiCamControl. Hãy bấm chụp trên máy ảnh / EOS Utility.', 'error');
  try {
    await fetch(settings.captureUrl);
    setStatus('Đã gửi lệnh chụp. Đang chờ ảnh…', 'ok');
  } catch (e) {
    setStatus('Không gửi được lệnh chụp: ' + errMsg(e), 'error');
  }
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
    const id = $('camDevice').value;
    camStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        deviceId: id ? { exact: id } : undefined,
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
    });
    const v = $('camVideo');
    v.srcObject = camStream;
    await v.play().catch(() => {});
    settings.camDeviceId = id;
    persist();
    $('camToggle').textContent = 'Tắt';
    $('camShoot').disabled = false;
    await listCams(); // có quyền rồi mới đọc được tên thiết bị
    setStatus('Webcam đang bật. Căn mặt vào khung rồi bấm Chụp.', 'ok');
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

// Khung tỉ lệ ảnh thẻ vẽ đè lên hình webcam.
function layoutCamFrame() {
  const v = $('camVideo');
  const box = $('camBox');
  const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
  box.style.aspectRatio = vw + ' / ' + vh;
  const ratio = target().ratio;
  let fw = 1, fh = (vw / vh) / ratio; // tỉ lệ so với khung hình
  if (fh > 1) { fh = 1; fw = ratio / (vw / vh); }
  const f = $('camFrame');
  f.style.width = (fw * 100) + '%';
  f.style.height = (fh * 100) + '%';
  v.style.transform = settings.camMirror ? 'scaleX(-1)' : '';
}

async function shootCam() {
  const v = $('camVideo');
  if (!camStream || !v.videoWidth) return;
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
  try {
    await handleNewPhoto(file);
  } catch (e) {
    setStatus('Không mở được ảnh webcam: ' + errMsg(e), 'error');
  }
}

async function openManual() {
  const file = pickImage();
  if (!file) return;
  try { await handleNewPhoto(file); } catch (e) { setStatus('Không mở được ảnh: ' + errMsg(e), 'error'); }
}

// ----------------------------- 2. KHỔ, NỀN, SỐ LƯỢNG -----------------------------

function renderSizes() {
  const seg = $('sizeSeg');
  seg.innerHTML = '';
  Object.keys(SIZES).forEach((k) => {
    const b = document.createElement('button');
    b.textContent = SIZES[k].label;
    b.className = k === settings.size ? 'active' : '';
    b.addEventListener('click', () => {
      settings.size = k;
      persist();
      renderSizes();
      renderSheetInfo();
      layoutCamFrame();
    });
    seg.appendChild(b);
  });
}

function renderBackgrounds() {
  const box = $('bgList');
  box.innerHTML = '';
  const cur = bgKey(currentBg());
  backgrounds().forEach((b) => {
    const k = bgKey(b);
    const el = document.createElement('button');
    el.className = 'bg-item' + (k === cur ? ' active' : '');
    el.title = b.label;
    const sw = document.createElement('span');
    sw.className = 'swatch' + (b.type === 'original' ? ' original' : '');
    if (b.hexColor) sw.style.backgroundColor = b.hexColor;
    const tx = document.createElement('span');
    tx.textContent = b.label;
    el.appendChild(sw);
    el.appendChild(tx);
    el.addEventListener('click', () => {
      settings.bgKey = k;
      persist();
      renderBackgrounds();
    });
    box.appendChild(el);
  });
}

function renderSheetInfo() {
  const L = LAYOUTS[settings.size];
  const n = Math.max(1, Math.ceil(settings.quantity / L.maxOnSheet));
  $('sheetInfo').textContent = '→ ' + n + ' tờ 13×18 (' + L.maxOnSheet + ' ảnh/tờ)';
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

async function loadActions() {
  try {
    actionTree = (await host('idb_listActions')) || [];
  } catch (e) {
    actionTree = [];
    setStatus('Không đọc được danh sách action: ' + errMsg(e), 'error');
  }
  renderBgActions();
  const n = actionTree.reduce((a, x) => a + x.actions.length, 0);
  if (n) setStatus('Đã tải ' + n + ' action từ Photoshop.', 'ok');
}

// ----------------------------- 3. CHỈNH ẢNH -----------------------------

function processOptions() {
  const t = target();
  const b = currentBg();
  let bg = { mode: 'none' };
  if (b.type !== 'original') {
    const mapped = settings.bgActions[bgKey(b)];
    if (actionExists(mapped)) {
      const [set, name] = mapped.split(SEP);
      bg = { mode: 'action', set, name };
    } else if (settings.autoBg) {
      bg = { mode: 'auto', hex: b.hexColor };
    }
  }
  let general = null;
  if (actionExists(settings.generalAction)) {
    const [set, name] = settings.generalAction.split(SEP);
    general = { set, name };
  }
  const beauty = settings.beautyAuto && (settings.beautySmooth || settings.beautyBlemish)
    ? { smooth: settings.beautySmooth, blemish: settings.beautyBlemish } : null;
  return { ratio: t.ratio, w: t.w, h: t.h, dpi: DPI, bg, beauty, general };
}

async function rememberBeauty(smooth, blemish) {
  try {
    const info = await host('idb_docInfo');
    if (info && info.hasDoc) docBeauty[info.id] = { smooth, blemish };
  } catch (e) { /* chỉ để ghi vào settings */ }
}

async function runProcess() {
  const o = processOptions();
  const r = await host('idb_process', o);
  if (r && r.ran && r.ran.includes('Lam dep da')) await rememberBeauty(o.beauty.smooth, o.beauty.blemish);
  const t = target();
  return 'Đã cắt ' + size().label + ' (' + t.w + '×' + t.h + ' px, ' + DPI + ' DPI)' +
    (r && r.ran && r.ran.length ? ', đã chạy: ' + r.ran.join(' → ') : '') + '.';
}

async function handleNewPhoto(file) {
  const name = path.basename(file);
  setStatus('Đang mở ' + name + '…');
  await host('idb_open', file, target().ratio, 1);
  hideResult(); // khách mới
  if (settings.autoProcess) {
    setStatus('Đang xử lý ' + name + '…');
    setStatus((await runProcess()) + ' Chỉnh thêm nếu cần, rồi bấm Hoàn tất.', 'ok');
  } else {
    setStatus('Đã mở ' + name + '. Kéo khung tới chỗ đẹp rồi bấm “Cắt & chạy action”.', 'ok');
  }
}

async function processActive() {
  setStatus('Đang cắt & chạy action…');
  try {
    setStatus((await runProcess()) + ' Chỉnh thêm nếu cần, rồi bấm Hoàn tất.', 'ok');
  } catch (e) {
    setStatus('Lỗi xử lý: ' + errMsg(e), 'error');
  }
}

async function beautyActive() {
  const btn = $('beautyBtn');
  btn.disabled = true;
  setStatus('Đang làm đẹp da…');
  try {
    const r = await host('idb_beauty', settings.beautySmooth, settings.beautyBlemish);
    if (!r.ran) return setStatus('Mịn da và Xoá mụn đang ở 0: không có gì để làm.', 'error');
    await rememberBeauty(settings.beautySmooth, settings.beautyBlemish);
    setStatus(r.mask === 'skin'
      ? 'Đã làm đẹp da (mịn ' + settings.beautySmooth + ', xoá mụn ' + settings.beautyBlemish + '). Nốt mụn to: bấm 🩹 Chấm mụn.'
      : 'Không nhận ra vùng da nên đã áp nhẹ lên cả người. Kiểm tra mặt nạ nhóm “Lam dep da”.', 'ok');
  } catch (e) {
    setStatus('Lỗi làm đẹp da: ' + errMsg(e), 'error');
  } finally {
    btn.disabled = false;
  }
}

async function spotHeal() {
  try {
    await host('idb_tool', 'spotHealingBrushTool');
    setStatus('Đã chọn Spot Healing Brush: chỉnh cỡ cọ vừa nốt mụn ([ và ]) rồi bấm lên từng nốt. Nhớ chọn lớp trên cùng và tích Sample All Layers.', 'ok');
  } catch (e) {
    setStatus('Không chọn được công cụ: ' + errMsg(e), 'error');
  }
}

async function frameActive() {
  try {
    await host('idb_frame', target().ratio, 1);
    setStatus('Đã đặt khung ' + size().label + '. Kéo khung rồi bấm “Cắt & chạy action”.', 'ok');
  } catch (e) {
    setStatus('Lỗi đặt khung: ' + errMsg(e), 'error');
  }
}

// ----------------------------- 4. HOÀN TẤT + ĐỒNG BỘ -----------------------------

// PhotoSettings của web app (types.ts), để app mở / in lại ảnh này như ảnh chụp trên web.
function appSettings(docId) {
  const b = currentBg();
  const applied = docBeauty[docId];
  return {
    size: settings.size,
    background: b.type,
    backgroundHex: b.type === 'original' ? undefined : b.hexColor,
    beauty: { ...DEFAULT_BEAUTY, smoothSkin: applied ? applied.smooth : 0, blemishIntensity: applied ? applied.blemish : 0 },
    printQuantity: settings.quantity,
    phoneNumber: cloud && cloud.contactZalo ? cloud.contactZalo : undefined,
    source: 'photoshop-cep',
  };
}

async function finish() {
  const btn = $('finishBtn');
  btn.disabled = true;
  try {
    const info = await host('idb_docInfo');
    if (!info || !info.hasDoc) throw new Error('NO_DOC');

    setStatus('Đang xuất ảnh…');
    const tmp = path.join(tmpDir(), 'export_' + Date.now() + '.png');
    const ex = await host('idb_exportPng', tmp);
    const t = target();
    if (Math.abs(ex.width / ex.height - t.ratio) > 0.02) {
      throw new Error('Ảnh chưa đúng tỉ lệ ' + size().label + ' (' + ex.width + '×' + ex.height + ' px). Bấm “Cắt & chạy action” trước.');
    }
    const buf = fs.readFileSync(tmp);

    // Cùng một ảnh lưu lại lần nữa (sau khi chỉnh thêm) → ghi đè đúng mã cũ, không cấp mã mới.
    const existingId = docPhotos[info.id];
    setStatus((existingId ? 'Đang cập nhật ' + existingId : 'Đang lưu lên ID Photo Booth') +
      '… (' + Math.round(buf.length / 1024) + ' KB)');
    const r = await callAppsScript('savePhoto', {
      id: existingId,
      autoId: !existingId,
      dataUrl: 'data:image/png;base64,' + buf.toString('base64'),
      settings: appSettings(info.id),
      timestamp: Date.now(),
    }, UPLOAD_TIMEOUT_MS);
    if (!r || !r.success || !r.id) throw new Error((r && r.error) || 'Lưu thất bại.');
    setOnline(true);

    const id = String(r.id);
    docPhotos[info.id] = id;

    const finalPath = path.join(tmpDir(), id + '.png');
    fs.copyFileSync(tmp, finalPath);
    try { fs.unlinkSync(tmp); } catch (e) { /* bỏ qua */ }
    if (settings.outPath) {
      try { fs.copyFileSync(finalPath, path.join(settings.outPath, id + '.png')); } catch (e) { /* vẫn có trên Drive */ }
    }

    const link = photoLink(id);
    lastPhoto = { id, path: finalPath, size: settings.size, quantity: settings.quantity, link };
    showResult();
    setStatus('Đã lưu ' + id + ' lên ID Photo Booth (Drive + Sheet). Khách quét QR để xem & tải ảnh.', 'ok');
    showBigQr();
  } catch (e) {
    setStatus('Lỗi khi lưu: ' + errMsg(e), 'error');
  } finally {
    btn.disabled = false;
  }
}

function showResult() {
  $('photoId').textContent = lastPhoto.id;
  $('qrImg').src = qrImageUrl(lastPhoto.link, 360);
  $('result').className = '';
}

function hideResult() {
  lastPhoto = null;
  $('result').className = 'hidden';
}

function showBigQr() {
  if (!lastPhoto) return;
  $('qrBig').src = qrImageUrl(lastPhoto.link, 600);
  $('qrDialogId').textContent = lastPhoto.id;
  $('qrDialog').className = 'overlay';
}

// ----------------------------- 5. IN -----------------------------

async function buildSheets() {
  const btn = $('sheetBtn');
  btn.disabled = true;
  try {
    if (!lastPhoto) {
      setStatus('Ảnh chưa được lưu: đang Hoàn tất trước khi tạo tờ in…');
      await finish();
      if (!lastPhoto) return;
    }
    setStatus('Đang tạo tờ in…');
    const p = lastPhoto;
    const showQr = !cloud || cloud.printShowQr !== false;
    const showLogo = !cloud || cloud.printShowLogo !== false;

    let qrPath = '';
    if (showQr) {
      try { qrPath = await download(qrImageUrl(p.link, 300), path.join(tmpDir(), p.id + '_qr.png')); } catch (e) { qrPath = ''; }
    }
    let logoPath = '';
    if (showLogo && cloud && cloud.logoUrl) {
      try { logoPath = await download(cloud.logoUrl, path.join(tmpDir(), 'logo_' + Date.now() + '.png')); } catch (e) { logoPath = ''; }
    }

    const r = await host('idb_buildSheets', {
      photoPath: p.path,
      id: p.id,
      quantity: p.quantity,
      layout: LAYOUTS[p.size],
      logoPath,
      qrPath,
      outDir: settings.outPath || '',
    });
    const n = r.sheets.length;
    setStatus('Đã tạo ' + n + ' tờ in (' + p.quantity + ' ảnh ' + SIZES[p.size].label + ')' +
      (settings.outPath ? ', đã lưu vào ' + settings.outPath : '') +
      (showQr && !qrPath ? '. Không tải được QR (mất mạng?)' : '') +
      '. Bấm “In…” để chọn máy in' + (n > 1 ? ' (in lần lượt từng tờ).' : '.'), 'ok');
  } catch (e) {
    setStatus('Lỗi tạo tờ in: ' + errMsg(e), 'error');
  } finally {
    btn.disabled = false;
  }
}

async function printActive() {
  try {
    await host('idb_print');
    setStatus('Đã mở hộp thoại In của Photoshop.', 'ok');
  } catch (e) {
    setStatus('Không mở được hộp thoại In: ' + errMsg(e), 'error');
  }
}

// ----------------------------- GIAO DIỆN -----------------------------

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
  settings.captureUrl = $('captureUrl').value.trim();
  settings.autoBg = $('autoBg').checked;
  settings.generalAction = $('generalAction').value;
  persist();
}

function initForm() {
  $('scriptUrl').value = settings.scriptUrl;
  $('appUrl').value = settings.appUrl;
  $('captureUrl').value = settings.captureUrl;
  $('autoBg').checked = !!settings.autoBg;
  $('autoProcess').checked = !!settings.autoProcess;
  $('quantity').value = settings.quantity;
  $('camMirror').checked = !!settings.camMirror;
  $('camTimer').checked = !!settings.camTimer;
  $('beautySmooth').value = settings.beautySmooth;
  $('beautyBlemish').value = settings.beautyBlemish;
  $('beautyAuto').checked = !!settings.beautyAuto;
  showBeautyValues();
  renderSizes();
  renderBackgrounds();
  renderSheetInfo();
  showPaths();
  selectTab(settings.tab);
}

function bind() {
  document.querySelectorAll('#sourceTabs .tab').forEach((b) => b.addEventListener('click', () => {
    selectTab(b.dataset.tab);
    if (b.dataset.tab === 'webcam') listCams();
  }));

  $('pickWatch').addEventListener('click', () => {
    const p = pickFolder('Chọn thư mục máy ảnh lưu ảnh', settings.watchPath);
    if (!p) return;
    if (watching) stopWatching();
    settings.watchPath = p;
    persist();
    showPaths();
  });
  $('toggleWatch').addEventListener('click', () => (watching ? stopWatching() : startWatching()));
  $('captureBtn').addEventListener('click', triggerCapture);

  $('camToggle').addEventListener('click', () => (camStream ? stopCam() : startCam()));
  $('camDevice').addEventListener('change', () => { if (camStream) startCam(); });
  $('camVideo').addEventListener('loadedmetadata', layoutCamFrame);
  $('camMirror').addEventListener('change', () => { settings.camMirror = $('camMirror').checked; persist(); layoutCamFrame(); });
  $('camTimer').addEventListener('change', () => { settings.camTimer = $('camTimer').checked; persist(); });
  $('camShoot').addEventListener('click', shootCam);
  $('openManual').addEventListener('click', openManual);

  $('quantity').addEventListener('change', () => {
    const n = Math.round(parseFloat($('quantity').value));
    settings.quantity = Math.min(Math.max(isFinite(n) ? n : 4, 1), 96);
    $('quantity').value = settings.quantity;
    persist();
    renderSheetInfo();
  });
  $('autoProcess').addEventListener('change', () => { settings.autoProcess = $('autoProcess').checked; persist(); });
  $('frameBtn').addEventListener('click', frameActive);
  ['beautySmooth', 'beautyBlemish'].forEach((id) => $(id).addEventListener('input', () => {
    settings[id] = parseInt($(id).value, 10) || 0;
    showBeautyValues();
    persist();
  }));
  $('beautyAuto').addEventListener('change', () => { settings.beautyAuto = $('beautyAuto').checked; persist(); });
  $('beautyBtn').addEventListener('click', beautyActive);
  $('spotBtn').addEventListener('click', spotHeal);
  $('processBtn').addEventListener('click', processActive);

  $('finishBtn').addEventListener('click', finish);
  $('showQrBig').addEventListener('click', showBigQr);
  $('openLink').addEventListener('click', () => { if (lastPhoto) openExternal(lastPhoto.link); });
  $('closeQr').addEventListener('click', () => { $('qrDialog').className = 'overlay hidden'; });

  $('sheetBtn').addEventListener('click', buildSheets);
  $('printBtn').addEventListener('click', printActive);

  $('settingsToggle').addEventListener('click', () => {
    const s = $('settings');
    s.className = s.className === 'hidden' ? '' : 'hidden';
  });
  $('autoBg').addEventListener('change', readSettingsForm);
  $('generalAction').addEventListener('change', readSettingsForm);
  $('reloadActions').addEventListener('click', loadActions);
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

function init() {
  applyTheme();
  settings = { ...DEFAULTS, ...loadJson(SETTINGS_KEY, {}) };
  settings.bgActions = settings.bgActions || {};
  cloud = loadJson(CLOUD_KEY, null);
  initForm();
  bind();
  loadActions();
  syncConfig(false);
}

init();
