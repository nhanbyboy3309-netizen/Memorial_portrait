// ID Booth — bản CEP (panel HTML đời cũ) cho Photoshop 2019–2024.
// Luồng giống bản UXP: thư mục ảnh chụp → mở ảnh, đặt khung theo tỉ lệ → cắt + đổi cỡ
// + chạy Action → xuất JPEG, tải lên Drive qua Google Apps Script → hiện mã QR.
// Phần thao tác trong Photoshop nằm ở jsx/host.jsx; file này lo giao diện, file, mạng.

/* global require */
const nodeRequire = (window.cep_node && window.cep_node.require) || window.require;
const fs = nodeRequire('fs');
const path = nodeRequire('path');
const os = nodeRequire('os');

const $ = (id) => document.getElementById(id);

// Kích thước tính bằng mm.
const PRESETS = [
  { id: '2x3', label: '2×3 cm (CCCD)', w: 20, h: 30 },
  { id: '3x4', label: '3×4 cm', w: 30, h: 40 },
  { id: '35x45', label: '3.5×4.5 cm (Hộ chiếu)', w: 35, h: 45 },
  { id: '4x6', label: '4×6 cm', w: 40, h: 60 },
  { id: '5x5', label: '5×5 cm (Visa Mỹ 2×2 in)', w: 50.8, h: 50.8 },
  { id: '10x15', label: '10×15 cm', w: 100, h: 150 },
  { id: '13x18', label: '13×18 cm', w: 130, h: 180 },
  { id: '20x30', label: '20×30 cm (Ảnh thờ)', w: 200, h: 300 },
  { id: 'custom', label: 'Tuỳ chỉnh…' },
];

const IMAGE_RE = /\.(jpe?g|png|tiff?)$/i;
const POLL_MS = 1000;
const SETTINGS_KEY = 'idbooth.cep.settings';

const DEFAULTS = {
  scriptUrl: '',
  qrTemplate: '{driveLink}',
  captureUrl: '',
  jpegQuality: 12,
  preset: '3x4',
  customW: 30,
  customH: 40,
  dpi: 300,
  frameScale: 100,
  actionSet: '',
  actionName: '',
  autoProcess: false,
  watchPath: '',
  outPath: '',
};

let settings = { ...DEFAULTS };
let actionTree = [];
let watching = false;
let pollTimer = null;
const known = new Set();
const pendingSize = new Map();
const queue = [];
let processingQueue = false;
let retries = 0;
let lastLink = '';
let lastQrUrl = '';
let lastId = '';

// ----------------------------- TIỆN ÍCH -----------------------------

function setStatus(msg, kind) {
  const el = $('status');
  el.textContent = msg;
  el.className = 'status' + (kind ? ' ' + kind : '');
}

function errMsg(e) {
  const m = (e && e.message) ? e.message : String(e);
  return m === 'NO_DOC' ? 'Chưa có ảnh nào đang mở.' : m;
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) settings = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch (e) { /* dùng mặc định */ }
}

function persistSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* bỏ qua */ }
}

function num(v, fallback) {
  const n = parseFloat(v);
  return isFinite(n) && n > 0 ? n : fallback;
}

function targetSize() {
  if (settings.preset === 'custom') {
    return { w: num(settings.customW, 30), h: num(settings.customH, 40), label: settings.customW + '×' + settings.customH + ' mm' };
  }
  const p = PRESETS.find((x) => x.id === settings.preset) || PRESETS[1];
  return { w: p.w, h: p.h, label: p.label };
}

function targetPixels() {
  const t = targetSize();
  const dpi = num(settings.dpi, 300);
  return {
    w: Math.round((t.w / 25.4) * dpi),
    h: Math.round((t.h / 25.4) * dpi),
    dpi,
    ratio: t.w / t.h,
    label: t.label,
  };
}

function frameScale() {
  return Math.min(num(settings.frameScale, 100), 100) / 100;
}

function localId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return 'LOCAL' + p(d.getDate()) + p(d.getMonth() + 1) + String(d.getFullYear()).slice(2) +
    '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function qrImageUrl(content, size) {
  return 'https://api.qrserver.com/v1/create-qr-code/?size=' + size + 'x' + size +
    '&data=' + encodeURIComponent(content) + '&ecc=M&margin=1';
}

// Gọi một hàm trong jsx/host.jsx. Tham số đi qua JSON nên đường dẫn Windows vẫn đúng.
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

function pickFile() {
  const res = window.cep.fs.showOpenDialogEx(false, false, 'Chọn ảnh', settings.watchPath || '',
    ['jpg', 'jpeg', 'png', 'tif', 'tiff']);
  return res && res.data && res.data.length ? res.data[0] : '';
}

function openExternal(url) {
  if (window.cep && window.cep.util) window.cep.util.openURLInDefaultBrowser(url);
}

function showFolders() {
  $('watchPath').textContent = settings.watchPath || 'Chưa chọn';
  $('watchPath').title = settings.watchPath || '';
  $('outPath').textContent = settings.outPath || 'Chưa chọn (chỉ tải lên Drive)';
  $('outPath').title = settings.outPath || '';
}

// ----------------------------- THEO DÕI THƯ MỤC -----------------------------

function scanFolder(initial) {
  const dir = settings.watchPath;
  if (!dir) return;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    setStatus('Lỗi đọc thư mục: ' + errMsg(e), 'error');
    return;
  }
  for (const name of names) {
    if (!IMAGE_RE.test(name) || known.has(name)) continue;
    if (initial) { known.add(name); continue; } // ảnh có sẵn trước khi bắt đầu: bỏ qua
    let size = 0;
    try {
      const st = fs.statSync(path.join(dir, name));
      if (!st.isFile()) continue;
      size = st.size;
    } catch (e) { continue; }
    // Chỉ nhận ảnh khi kích thước đứng yên qua 2 lần quét (máy chụp đã ghi xong).
    if (size > 0 && pendingSize.get(name) === size) {
      pendingSize.delete(name);
      known.add(name);
      queue.push(path.join(dir, name));
    } else {
      pendingSize.set(name, size);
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
    const p = pickFolder('Chọn thư mục ảnh chụp');
    if (!p) return;
    settings.watchPath = p;
    persistSettings();
    showFolders();
  }
  if (!fs.existsSync(settings.watchPath)) {
    setStatus('Không tìm thấy thư mục: ' + settings.watchPath, 'error');
    return;
  }
  known.clear();
  pendingSize.clear();
  scanFolder(true);
  watching = true;
  pollTimer = setInterval(() => scanFolder(false), POLL_MS);
  $('toggleWatch').textContent = 'Dừng theo dõi';
  $('toggleWatch').className = 'active grow';
  setStatus('Đang chờ ảnh mới trong ' + path.basename(settings.watchPath) + '…', 'ok');
}

function stopWatching() {
  watching = false;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  $('toggleWatch').textContent = 'Bắt đầu theo dõi';
  $('toggleWatch').className = 'primary grow';
  setStatus('Đã dừng theo dõi.');
}

// ----------------------------- XỬ LÝ ẢNH -----------------------------

async function cropResizeRun() {
  const t = targetPixels();
  const act = findAction(settings.actionSet, settings.actionName);
  return host('idb_process', t.ratio, t.w, t.h, t.dpi,
    act ? settings.actionSet : '', act ? settings.actionName : '');
}

async function handleNewPhoto(file) {
  const name = path.basename(file);
  setStatus('Đang mở ' + name + '…');
  const t = targetPixels();
  await host('idb_open', file, t.ratio, frameScale());
  if (settings.autoProcess) {
    const r = await cropResizeRun();
    setStatus('Đã xử lý ' + name + (r && r.action ? ' (action: ' + r.action + ')' : '') + '. Bấm Lưu để tạo QR.', 'ok');
  } else {
    setStatus('Đã mở ' + name + '. Kéo khung rồi bấm “Cắt & chạy action”.', 'ok');
  }
}

async function processActive() {
  try {
    const r = await cropResizeRun();
    const t = targetPixels();
    setStatus('Đã cắt ' + t.w + '×' + t.h + ' px @' + t.dpi + 'dpi' +
      (r && r.action ? ', chạy action “' + r.action + '”.' : ' (không chọn action).'), 'ok');
  } catch (e) {
    setStatus('Lỗi xử lý: ' + errMsg(e), 'error');
  }
}

async function frameActive() {
  try {
    await host('idb_frame', targetPixels().ratio, frameScale());
    setStatus('Đã đặt khung ' + targetSize().label + '.', 'ok');
  } catch (e) {
    setStatus('Lỗi đặt khung: ' + errMsg(e), 'error');
  }
}

async function openManual() {
  const file = pickFile();
  if (!file) return;
  try {
    await handleNewPhoto(file);
  } catch (e) {
    setStatus('Không mở được ảnh: ' + errMsg(e), 'error');
  }
}

async function triggerCapture() {
  if (!settings.captureUrl) {
    setStatus('Chưa cài “URL lệnh chụp”. Hãy chụp bằng máy ảnh / phần mềm tether.', 'error');
    return;
  }
  try {
    await fetch(settings.captureUrl);
    setStatus('Đã gửi lệnh chụp. Đang chờ ảnh…', 'ok');
  } catch (e) {
    setStatus('Không gửi được lệnh chụp: ' + errMsg(e), 'error');
  }
}

// ----------------------------- ACTION -----------------------------

function findAction(setName, actName) {
  if (!setName || !actName) return null;
  const set = actionTree.find((s) => s.name === setName);
  return set && set.actions.includes(actName) ? actName : null;
}

function fillSelect(sel, values, current, emptyLabel) {
  sel.innerHTML = '';
  const none = document.createElement('option');
  none.value = '';
  none.textContent = emptyLabel;
  sel.appendChild(none);
  for (const v of values) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = v;
    sel.appendChild(o);
  }
  sel.value = values.includes(current) ? current : '';
}

async function loadActionSets() {
  try {
    actionTree = (await host('idb_listActions')) || [];
  } catch (e) {
    actionTree = [];
    setStatus('Không đọc được danh sách action: ' + errMsg(e), 'error');
  }
  fillSelect($('actionSet'), actionTree.map((s) => s.name), settings.actionSet, '— Không chạy action —');
  settings.actionSet = $('actionSet').value;
  loadActions();
}

function loadActions() {
  const set = actionTree.find((s) => s.name === settings.actionSet);
  fillSelect($('actionName'), set ? set.actions : [], settings.actionName, set ? '— Chọn action —' : '—');
  settings.actionName = $('actionName').value;
}

// ----------------------------- LƯU + DRIVE + QR -----------------------------

async function uploadToDrive(base64) {
  const t = targetPixels();
  const body = JSON.stringify({
    action: 'savePhoto',
    autoId: true,
    dataUrl: 'data:image/jpeg;base64,' + base64,
    timestamp: Date.now(),
    settings: {
      source: 'photoshop-cep',
      size: t.label,
      pixels: t.w + 'x' + t.h,
      dpi: t.dpi,
      action: settings.actionName || '',
    },
  });
  // text/plain để Apps Script nhận nguyên chuỗi JSON trong e.postData.contents.
  const res = await fetch(settings.scriptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) {
    throw new Error('Apps Script trả về không phải JSON (kiểm tra URL /exec và quyền truy cập “Anyone”).');
  }
  if (!json.success) throw new Error(json.error || 'Lưu thất bại.');
  return json; // { id, driveLink, fileId }
}

function writeOut(name, buffer) {
  if (!settings.outPath) return;
  fs.writeFileSync(path.join(settings.outPath, name), buffer);
}

async function saveAndShare() {
  if (!settings.scriptUrl && !settings.outPath) {
    return setStatus('Hãy nhập URL Apps Script hoặc chọn thư mục lưu trong ⚙ Cài đặt.', 'error');
  }
  const btn = $('saveBtn');
  btn.disabled = true;
  try {
    setStatus('Đang xuất JPEG…');
    const tmp = path.join(os.tmpdir(), 'idbooth_export.jpg');
    try { fs.unlinkSync(tmp); } catch (e) { /* chưa có */ }
    const quality = Math.min(Math.max(Math.round(num(settings.jpegQuality, 12)), 1), 12);
    await host('idb_exportJpeg', tmp, quality);
    const buf = fs.readFileSync(tmp);

    let id = localId();
    let link = '';
    if (settings.scriptUrl) {
      setStatus('Đang tải lên Google Drive… (' + Math.round(buf.length / 1024) + ' KB)');
      const r = await uploadToDrive(buf.toString('base64'));
      id = r.id;
      link = r.driveLink;
    }

    writeOut(id + '.jpg', buf);
    lastId = id;
    $('photoId').textContent = id;

    if (link) {
      lastLink = (settings.qrTemplate || '{driveLink}')
        .split('{driveLink}').join(link)
        .split('{id}').join(id);
      lastQrUrl = qrImageUrl(lastLink, 600);
      $('qrImg').src = qrImageUrl(lastLink, 360);
      $('result').className = '';
      if (settings.outPath) {
        try {
          const qrRes = await fetch(lastQrUrl);
          writeOut(id + '_QR.png', Buffer.from(await qrRes.arrayBuffer()));
        } catch (e) { /* QR vẫn hiện trên panel */ }
      }
      setStatus('Đã lưu ' + id + ' lên Drive. Khách quét QR để tải ảnh.', 'ok');
      showBigQr();
    } else {
      $('result').className = 'hidden';
      setStatus('Đã lưu ' + id + '.jpg vào ' + settings.outPath + ' (chưa cài Apps Script nên không có QR).', 'ok');
    }
  } catch (e) {
    setStatus('Lỗi khi lưu: ' + errMsg(e), 'error');
  } finally {
    btn.disabled = false;
  }
}

function showBigQr() {
  if (!lastQrUrl) return;
  $('qrBig').src = lastQrUrl;
  $('qrDialogId').textContent = lastId;
  $('qrDialog').className = 'overlay';
}

async function testConnection() {
  readSettingsForm();
  if (!settings.scriptUrl) return setStatus('Chưa nhập URL Apps Script.', 'error');
  try {
    const res = await fetch(settings.scriptUrl + (settings.scriptUrl.includes('?') ? '&' : '?') + 'action=ping');
    const json = JSON.parse(await res.text());
    if (json.success) setStatus('Kết nối Apps Script OK (' + (json.status || 'online') + ').', 'ok');
    else setStatus('Apps Script báo lỗi: ' + json.error, 'error');
  } catch (e) {
    setStatus('Không kết nối được Apps Script: ' + errMsg(e), 'error');
  }
}

// ----------------------------- GIAO DIỆN -----------------------------

// Lấy màu nền của Photoshop để panel hợp với giao diện (tối/sáng).
function applyTheme() {
  try {
    const env = JSON.parse(window.__adobe_cep__.getHostEnvironment());
    const c = env.appSkinInfo.panelBackgroundColor.color;
    const rgb = 'rgb(' + Math.round(c.red) + ',' + Math.round(c.green) + ',' + Math.round(c.blue) + ')';
    document.body.style.backgroundColor = rgb;
    const light = (c.red + c.green + c.blue) / 3 > 128;
    document.body.classList.toggle('light', light);
  } catch (e) { /* giữ màu mặc định */ }
}

function readSettingsForm() {
  settings.scriptUrl = $('scriptUrl').value.trim();
  settings.qrTemplate = $('qrTemplate').value.trim() || '{driveLink}';
  settings.captureUrl = $('captureUrl').value.trim();
  settings.jpegQuality = num($('jpegQuality').value, 12);
  persistSettings();
}

function readProcessForm() {
  settings.preset = $('sizePreset').value;
  settings.customW = num($('customW').value, 30);
  settings.customH = num($('customH').value, 40);
  settings.dpi = num($('dpi').value, 300);
  settings.frameScale = num($('frameScale').value, 100);
  settings.autoProcess = $('autoProcess').checked;
  $('customSize').className = settings.preset === 'custom' ? 'row' : 'row hidden';
  persistSettings();
}

function initForm() {
  const sel = $('sizePreset');
  for (const p of PRESETS) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.label;
    sel.appendChild(o);
  }
  sel.value = settings.preset;
  $('customW').value = settings.customW;
  $('customH').value = settings.customH;
  $('dpi').value = settings.dpi;
  $('frameScale').value = settings.frameScale;
  $('autoProcess').checked = !!settings.autoProcess;
  $('customSize').className = settings.preset === 'custom' ? 'row' : 'row hidden';

  $('scriptUrl').value = settings.scriptUrl;
  $('qrTemplate').value = settings.qrTemplate;
  $('captureUrl').value = settings.captureUrl;
  $('jpegQuality').value = settings.jpegQuality;
  if (!settings.scriptUrl) $('settings').className = '';
}

function bind() {
  ['sizePreset', 'customW', 'customH', 'dpi', 'frameScale', 'autoProcess']
    .forEach((id) => $(id).addEventListener('change', readProcessForm));

  $('actionSet').addEventListener('change', () => {
    settings.actionSet = $('actionSet').value;
    settings.actionName = '';
    loadActions();
    persistSettings();
  });
  $('actionName').addEventListener('change', () => {
    settings.actionName = $('actionName').value;
    persistSettings();
  });
  $('reloadActions').addEventListener('click', loadActionSets);

  $('pickWatch').addEventListener('click', () => {
    const p = pickFolder('Chọn thư mục ảnh chụp', settings.watchPath);
    if (p) {
      if (watching) stopWatching();
      settings.watchPath = p;
      persistSettings();
      showFolders();
    }
  });
  $('pickOut').addEventListener('click', () => {
    const p = pickFolder('Chọn thư mục lưu ảnh thành phẩm', settings.outPath);
    if (p) {
      settings.outPath = p;
      persistSettings();
      showFolders();
    }
  });
  $('toggleWatch').addEventListener('click', () => (watching ? stopWatching() : startWatching()));
  $('captureBtn').addEventListener('click', triggerCapture);
  $('openManual').addEventListener('click', openManual);
  $('frameBtn').addEventListener('click', frameActive);
  $('processBtn').addEventListener('click', processActive);
  $('saveBtn').addEventListener('click', saveAndShare);
  $('showQrBig').addEventListener('click', showBigQr);
  $('openLink').addEventListener('click', () => { if (lastLink) openExternal(lastLink); });
  $('closeQr').addEventListener('click', () => { $('qrDialog').className = 'overlay hidden'; });

  $('settingsToggle').addEventListener('click', () => {
    const s = $('settings');
    s.className = s.className === 'hidden' ? '' : 'hidden';
  });
  $('saveSettings').addEventListener('click', () => {
    readSettingsForm();
    setStatus('Đã lưu cài đặt.', 'ok');
  });
  $('testConn').addEventListener('click', testConnection);
}

function init() {
  applyTheme();
  loadSettings();
  initForm();
  bind();
  showFolders();
  loadActionSets();
}

init();
