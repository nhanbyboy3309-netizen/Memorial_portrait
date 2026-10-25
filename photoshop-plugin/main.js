// ID Booth — plugin UXP cho Photoshop.
// Luồng: máy chụp lưu ảnh vào "hot folder" → plugin mở ảnh, đặt khung theo tỉ lệ
// → cắt + đổi cỡ + chạy Photoshop Action → lưu JPEG, tải lên Drive qua Google Apps
// Script (action "savePhoto", cùng backend với web app) → hiện mã QR tải ảnh.

const { app, core, action } = require('photoshop');
const uxp = require('uxp');
const fs = uxp.storage.localFileSystem;
const formats = uxp.storage.formats;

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
const SETTINGS_KEY = 'idbooth.settings';
const WATCH_TOKEN_KEY = 'idbooth.watchToken';
const OUT_TOKEN_KEY = 'idbooth.outToken';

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
};

let settings = { ...DEFAULTS };
let watchFolder = null;
let outFolder = null;
let watching = false;
let pollTimer = null;
let scanning = false;
const known = new Set();       // file đã thấy / đã xử lý
const pendingSize = new Map(); // file đang được ghi: tên -> kích thước lần quét trước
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
  return (e && e.message) ? e.message : String(e);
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

// Kích thước đích (mm) của khổ ảnh đang chọn.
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

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function toBase64(bytes) {
  const parts = [];
  let chunk = '';
  let i = 0;
  const len = bytes.length;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    chunk += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
    if (chunk.length >= 65536) { parts.push(chunk); chunk = ''; }
  }
  const rest = len - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    chunk += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + '==';
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    chunk += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + '=';
  }
  parts.push(chunk);
  return parts.join('');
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

function modal(name, fn) {
  return core.executeAsModal(fn, { commandName: 'ID Booth: ' + name });
}

// ----------------------------- THƯ MỤC -----------------------------

async function restoreFolder(key) {
  const token = localStorage.getItem(key);
  if (!token) return null;
  try {
    return await fs.getEntryForPersistentToken(token);
  } catch (e) {
    localStorage.removeItem(key);
    return null;
  }
}

async function pickFolder(key) {
  const folder = await fs.getFolder();
  if (!folder) return null;
  try {
    localStorage.setItem(key, await fs.createPersistentToken(folder));
  } catch (e) { /* vẫn dùng được trong phiên này */ }
  return folder;
}

function showFolders() {
  $('watchPath').textContent = watchFolder ? watchFolder.nativePath : 'Chưa chọn';
  $('outPath').textContent = outFolder ? outFolder.nativePath : 'Chưa chọn (chỉ tải lên Drive)';
}

// ----------------------------- THEO DÕI HOT FOLDER -----------------------------

async function scanFolder(initial) {
  if (!watchFolder || scanning) return;
  scanning = true;
  try {
    const entries = await watchFolder.getEntries();
    for (const e of entries) {
      if (!e.isFile || !IMAGE_RE.test(e.name) || known.has(e.name)) continue;
      if (initial) { known.add(e.name); continue; } // ảnh có sẵn trước khi bắt đầu: bỏ qua
      const meta = await e.getMetadata();
      const size = meta.size;
      // Chỉ nhận ảnh khi kích thước đứng yên qua 2 lần quét (máy chụp đã ghi xong).
      if (size > 0 && pendingSize.get(e.name) === size) {
        pendingSize.delete(e.name);
        known.add(e.name);
        queue.push(e);
      } else {
        pendingSize.set(e.name, size);
      }
    }
  } catch (e) {
    setStatus('Lỗi đọc thư mục: ' + errMsg(e), 'error');
  } finally {
    scanning = false;
  }
  runQueue();
}

async function runQueue() {
  if (processingQueue) return;
  processingQueue = true;
  try {
    while (queue.length) {
      const entry = queue[0];
      try {
        await handleNewPhoto(entry);
        queue.shift();
        retries = 0;
      } catch (e) {
        // Photoshop đang bận (đang mở hộp thoại, đang chạy lệnh…): thử lại sau vài giây.
        // Lỗi quá nhiều lần (vd: file hỏng) thì bỏ qua ảnh đó.
        if (++retries > 15) {
          queue.shift();
          retries = 0;
          setStatus('Bỏ qua ' + entry.name + ': ' + errMsg(e), 'error');
          continue;
        }
        setStatus('Chờ Photoshop rảnh để mở ' + entry.name + '… (' + errMsg(e) + ')', 'error');
        await new Promise((r) => setTimeout(r, 2000));
        if (!watching) { queue.length = 0; break; }
      }
    }
  } finally {
    processingQueue = false;
  }
}

async function startWatching() {
  if (!watchFolder) {
    watchFolder = await pickFolder(WATCH_TOKEN_KEY);
    showFolders();
    if (!watchFolder) return;
  }
  known.clear();
  pendingSize.clear();
  await scanFolder(true);
  watching = true;
  pollTimer = setInterval(() => scanFolder(false), POLL_MS);
  $('toggleWatch').textContent = 'Dừng theo dõi';
  $('toggleWatch').className = 'active grow';
  setStatus('Đang chờ ảnh mới trong ' + watchFolder.name + '…', 'ok');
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

async function getSelectionBounds() {
  const res = await action.batchPlay([{
    _obj: 'get',
    _target: [{ _property: 'selection' }, { _ref: 'document', _enum: 'ordinal', _value: 'targetEnum' }],
  }], {});
  const sel = res && res[0] && res[0].selection;
  if (!sel || !sel.top) return null;
  return { top: sel.top._value, left: sel.left._value, bottom: sel.bottom._value, right: sel.right._value };
}

async function selectRect(r) {
  const px = (v) => ({ _unit: 'pixelsUnit', _value: Math.round(v) });
  await action.batchPlay([
    {
      _obj: 'set',
      _target: [{ _ref: 'channel', _property: 'selection' }],
      to: { _obj: 'rectangle', top: px(r.top), left: px(r.left), bottom: px(r.bottom), right: px(r.right) },
    },
    // Công cụ Marquee: kéo bên trong vùng chọn để di chuyển khung.
    { _obj: 'select', _target: [{ _ref: 'marqueeRectTool' }] },
  ], {});
}

// Khung lớn nhất đúng tỉ lệ, nhân theo % khung, đặt quanh tâm (cx, cy) và nằm trong ảnh.
function ratioRect(docW, docH, ratio, scale, cx, cy, maxW) {
  let w = Math.min(docW, maxW || docW);
  let h = w / ratio;
  if (h > docH) { h = docH; w = h * ratio; }
  w *= scale; h *= scale;
  let left = Math.min(Math.max(cx - w / 2, 0), docW - w);
  let top = Math.min(Math.max(cy - h / 2, 0), docH - h);
  return { left, top, right: left + w, bottom: top + h };
}

// Đặt khung (vùng chọn) đúng tỉ lệ ở giữa ảnh. Gọi bên trong executeAsModal.
async function placeFrame(doc) {
  const t = targetPixels();
  const scale = Math.min(num(settings.frameScale, 100), 100) / 100;
  const r = ratioRect(doc.width, doc.height, t.ratio, scale, doc.width / 2, doc.height / 2);
  await selectRect(r);
}

// Cắt theo khung, đổi cỡ đúng khổ + DPI, rồi chạy action. Gọi bên trong executeAsModal.
async function cropResizeRun(doc) {
  const t = targetPixels();
  let sel = await getSelectionBounds();
  if (!sel) {
    await placeFrame(doc);
    sel = await getSelectionBounds();
  }
  // Người dùng có thể đã kéo giãn vùng chọn lệch tỉ lệ: chỉnh lại cho đúng tỉ lệ,
  // giữ nguyên tâm và bề rộng của vùng chọn.
  const r = ratioRect(doc.width, doc.height, t.ratio, 1,
    (sel.left + sel.right) / 2, (sel.top + sel.bottom) / 2, sel.right - sel.left);
  await selectRect(r);
  await action.batchPlay([{ _obj: 'crop', delete: true }], {});
  await action.batchPlay([{ _obj: 'set', _target: [{ _ref: 'channel', _property: 'selection' }], to: { _enum: 'ordinal', _value: 'none' } }], {});
  await doc.resizeImage(t.w, t.h, t.dpi);

  const act = findAction(settings.actionSet, settings.actionName);
  if (act) await act.play();
  return act;
}

async function handleNewPhoto(entry) {
  setStatus('Đang mở ' + entry.name + '…');
  let ranAction = null;
  await modal('mở ảnh mới', async () => {
    const doc = await app.open(entry);
    await placeFrame(doc);
    if (settings.autoProcess) ranAction = await cropResizeRun(doc);
  });
  if (settings.autoProcess) {
    setStatus('Đã xử lý ' + entry.name + (ranAction ? ' (action: ' + ranAction.name + ')' : '') + '. Bấm Lưu để tạo QR.', 'ok');
  } else {
    setStatus('Đã mở ' + entry.name + '. Kéo khung rồi bấm “Cắt & chạy action”.', 'ok');
  }
}

async function processActive() {
  const doc = app.activeDocument;
  if (!doc) return setStatus('Chưa có ảnh nào đang mở.', 'error');
  try {
    let ran = null;
    await modal('cắt & chạy action', async () => { ran = await cropResizeRun(doc); });
    const t = targetPixels();
    setStatus('Đã cắt ' + t.w + '×' + t.h + ' px @' + t.dpi + 'dpi' + (ran ? ', chạy action “' + ran.name + '”.' : ' (không chọn action).'), 'ok');
  } catch (e) {
    setStatus('Lỗi xử lý: ' + errMsg(e), 'error');
  }
}

async function frameActive() {
  const doc = app.activeDocument;
  if (!doc) return setStatus('Chưa có ảnh nào đang mở.', 'error');
  try {
    await modal('đặt khung', () => placeFrame(doc));
    setStatus('Đã đặt khung ' + targetSize().label + '.', 'ok');
  } catch (e) {
    setStatus('Lỗi đặt khung: ' + errMsg(e), 'error');
  }
}

async function openManual() {
  const file = await fs.getFileForOpening({ types: ['jpg', 'jpeg', 'png', 'tif', 'tiff'] });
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
  const set = app.actionTree.find((s) => s.name === setName);
  return set ? set.actions.find((a) => a.name === actName) || null : null;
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

function loadActionSets() {
  const names = app.actionTree.map((s) => s.name);
  fillSelect($('actionSet'), names, settings.actionSet, '— Không chạy action —');
  settings.actionSet = $('actionSet').value;
  loadActions();
}

function loadActions() {
  const set = app.actionTree.find((s) => s.name === settings.actionSet);
  const names = set ? set.actions.map((a) => a.name) : [];
  fillSelect($('actionName'), names, settings.actionName, set ? '— Chọn action —' : '—');
  settings.actionName = $('actionName').value;
}

// ----------------------------- LƯU + DRIVE + QR -----------------------------

async function uploadToDrive(bytes) {
  const t = targetPixels();
  const body = JSON.stringify({
    action: 'savePhoto',
    autoId: true,
    dataUrl: 'data:image/jpeg;base64,' + toBase64(bytes),
    timestamp: Date.now(),
    settings: {
      source: 'photoshop-plugin',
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

async function writeOut(name, data) {
  if (!outFolder) return;
  const f = await outFolder.createFile(name, { overwrite: true });
  await f.write(data, { format: formats.binary });
}

async function saveAndShare() {
  const doc = app.activeDocument;
  if (!doc) return setStatus('Chưa có ảnh nào đang mở.', 'error');
  if (!settings.scriptUrl && !outFolder) {
    return setStatus('Hãy nhập URL Apps Script hoặc chọn thư mục lưu trong ⚙ Cài đặt.', 'error');
  }
  const btn = $('saveBtn');
  btn.disabled = true;
  try {
    setStatus('Đang xuất JPEG…');
    const tmpDir = await fs.getTemporaryFolder();
    const tmp = await tmpDir.createFile('idbooth_export.jpg', { overwrite: true });
    const quality = Math.min(Math.max(Math.round(num(settings.jpegQuality, 12)), 1), 12);
    await modal('xuất JPEG', () => doc.saveAs.jpg(tmp, { quality, embedColorProfile: true }, true));
    const buf = await tmp.read({ format: formats.binary });

    let id = localId();
    let link = '';
    if (settings.scriptUrl) {
      setStatus('Đang tải lên Google Drive… (' + Math.round(buf.byteLength / 1024) + ' KB)');
      const r = await uploadToDrive(new Uint8Array(buf));
      id = r.id;
      link = r.driveLink;
    }

    await writeOut(id + '.jpg', buf);
    lastId = id;
    $('photoId').textContent = id;

    if (link) {
      lastLink = (settings.qrTemplate || '{driveLink}')
        .split('{driveLink}').join(link)
        .split('{id}').join(id);
      lastQrUrl = qrImageUrl(lastLink, 600);
      $('qrImg').src = qrImageUrl(lastLink, 360);
      $('result').className = '';
      if (outFolder) {
        try {
          const qrRes = await fetch(lastQrUrl);
          await writeOut(id + '_QR.png', await qrRes.arrayBuffer());
        } catch (e) { /* QR vẫn hiện trên panel */ }
      }
      setStatus('Đã lưu ' + id + ' lên Drive. Khách quét QR để tải ảnh.', 'ok');
      showBigQr();
    } else {
      $('result').className = 'hidden';
      setStatus('Đã lưu ' + id + '.jpg vào ' + outFolder.name + ' (chưa cài Apps Script nên không có QR).', 'ok');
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
  const dlg = $('qrDialog');
  if (dlg.uxpShowModal) {
    dlg.uxpShowModal({ title: 'Mã QR tải ảnh', resize: 'none', size: { width: 520, height: 620 } });
  } else {
    dlg.showModal();
  }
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

  $('pickWatch').addEventListener('click', async () => {
    const f = await pickFolder(WATCH_TOKEN_KEY);
    if (f) {
      if (watching) stopWatching();
      watchFolder = f;
      showFolders();
    }
  });
  $('pickOut').addEventListener('click', async () => {
    const f = await pickFolder(OUT_TOKEN_KEY);
    if (f) { outFolder = f; showFolders(); }
  });
  $('toggleWatch').addEventListener('click', () => (watching ? stopWatching() : startWatching()));
  $('captureBtn').addEventListener('click', triggerCapture);
  $('openManual').addEventListener('click', openManual);
  $('frameBtn').addEventListener('click', frameActive);
  $('processBtn').addEventListener('click', processActive);
  $('saveBtn').addEventListener('click', saveAndShare);
  $('showQrBig').addEventListener('click', showBigQr);
  $('openLink').addEventListener('click', () => { if (lastLink) uxp.shell.openExternal(lastLink); });
  $('closeQr').addEventListener('click', () => $('qrDialog').close());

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

async function init() {
  loadSettings();
  initForm();
  bind();
  try { loadActionSets(); } catch (e) { setStatus('Không đọc được danh sách action: ' + errMsg(e), 'error'); }
  watchFolder = await restoreFolder(WATCH_TOKEN_KEY);
  outFolder = await restoreFolder(OUT_TOKEN_KEY);
  showFolders();
}

init();
