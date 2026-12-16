/* ID Booth - cửa sổ chụp lớn (CEP Modeless).
 * Panel mở cửa sổ này, gửi cấu hình (camera, khổ ảnh, lật gương); chụp xong lưu JPEG vào thư mục
 * tạm, báo đường dẫn về panel rồi tự đóng. */
'use strict';

const nodeRequire = window.cep_node && window.cep_node.require ? window.cep_node.require : window.require;
const fs = nodeRequire('fs');
const path = nodeRequire('path');
const os = nodeRequire('os');
const NodeBuffer = nodeRequire('buffer').Buffer;

const EV = {
  ready: 'com.idbooth.cam.ready',
  config: 'com.idbooth.cam.config',
  captured: 'com.idbooth.cam.captured',
  closed: 'com.idbooth.cam.closed',
  close: 'com.idbooth.cam.close',
};

const $ = (id) => document.getElementById(id);
let cfg = { source: 'webcam', dccUrl: '', deviceId: '', mirror: true, timer: false, ratio: 2 / 3, label: '', tmpDir: '' };
let dccLive = false; // máy ảnh qua digiCamControl: live view là ảnh JPEG lấy liên tục
let stream = null;
let done = false;
let shooting = false;

function dispatch(type, data) {
  const cep = window.__adobe_cep__;
  if (!cep) return;
  let appId = '';
  try { appId = JSON.parse(cep.getHostEnvironment()).appId; } catch (e) { /* bỏ qua */ }
  cep.dispatchEvent({
    type,
    scope: 'APPLICATION',
    appId,
    extensionId: cep.getExtensionId ? cep.getExtensionId() : '',
    data: JSON.stringify(data || {}),
  });
}

function listen(type, fn) {
  if (!window.__adobe_cep__) return;
  window.__adobe_cep__.addEventListener(type, (ev) => {
    let d = ev && ev.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = {}; } }
    fn(d || {});
  });
}

function status(t) { $('bcStatus').textContent = t; }

async function listCams() {
  const sel = $('bcDevice');
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  sel.innerHTML = '';
  devices.forEach((d, i) => {
    const o = document.createElement('option');
    o.value = d.deviceId;
    o.textContent = d.label || ('Camera ' + (i + 1));
    sel.appendChild(o);
  });
  if (devices.some((d) => d.deviceId === cfg.deviceId)) sel.value = cfg.deviceId;
}

function stopCam() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  dccLive = false;
}

async function startDcc() {
  $('bcVideo').classList.add('hidden');
  $('bcImg').classList.remove('hidden');
  $('bcDevice').classList.add('hidden');
  try {
    const r = await IDBDcc.status(cfg.dccUrl);
    if (!r.cameras.length) throw new Error('digiCamControl chưa nhận máy ảnh.');
    $('bcDevice').innerHTML = '';
  } catch (e) {
    status((e && e.message) || String(e));
    return;
  }
  dccLive = true;
  $('bcShoot').disabled = false;
  status('Căn mặt vào khung (mặt trong hình bầu dục) rồi bấm Chụp hoặc phím Space.');
  const img = $('bcImg');
  let fails = 0;
  while (dccLive && !done) {
    const ok = await new Promise((res) => {
      img.onload = () => res(true);
      img.onerror = () => res(false);
      img.src = IDBDcc.liveUrl(cfg.dccUrl);
    });
    if (ok) { fails = 0; layout(); await new Promise((r) => setTimeout(r, 50)); }
    else { fails++; status('Đang chờ live view từ máy ảnh…'); await new Promise((r) => setTimeout(r, Math.min(3000, 400 * fails))); }
  }
}

async function startCam() {
  stopCam();
  try {
    const id = $('bcDevice').value || cfg.deviceId;
    const want = (devId) => ({ audio: false, video: { deviceId: devId ? { exact: devId } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    try {
      stream = await navigator.mediaDevices.getUserMedia(want(id));
    } catch (e) {
      if (!id) throw e;
      stream = await navigator.mediaDevices.getUserMedia(want(''));
    }
    const v = $('bcVideo');
    v.srcObject = stream;
    await v.play().catch(() => {});
    const tr = stream.getVideoTracks()[0];
    if (tr && tr.getSettings) cfg.deviceId = tr.getSettings().deviceId || id;
    await listCams();
    $('bcShoot').disabled = false;
    status('Căn mặt vào khung (mặt trong hình bầu dục) rồi bấm Chụp hoặc phím Space.');
  } catch (e) {
    status('Không bật được camera: ' + (e && e.message ? e.message : e) + '. Tắt webcam ở chương trình khác rồi chọn lại.');
  }
}

// Khung đúng tỉ lệ khổ ảnh lớn nhất, đè lên hình; hộp hình vừa khít vùng giữa cửa sổ.
function layout() {
  const v = $('bcVideo');
  const im = $('bcImg');
  const dcc = cfg.source === 'dcc';
  const vw = (dcc ? im.naturalWidth : v.videoWidth) || (dcc ? 3 : 16);
  const vh = (dcc ? im.naturalHeight : v.videoHeight) || (dcc ? 2 : 9);
  const box = $('bcBox');
  const stage = $('bcStage');
  const sw = stage.clientWidth - 24, sh = stage.clientHeight;
  let w = sw, h = sw * vh / vw;
  if (h > sh) { h = sh; w = sh * vw / vh; }
  box.style.width = Math.max(100, w) + 'px';
  box.style.height = Math.max(60, h) + 'px';
  let fw = 1, fh = (vw / vh) / cfg.ratio;
  if (fh > 1) { fh = 1; fw = cfg.ratio / (vw / vh); }
  $('bcFrame').style.width = (fw * 100) + '%';
  $('bcFrame').style.height = (fh * 100) + '%';
  v.style.transform = cfg.mirror ? 'scaleX(-1)' : '';
  im.style.transform = cfg.mirror ? 'scaleX(-1)' : '';
}

function tmpDir() {
  const d = cfg.tmpDir || path.join(os.tmpdir(), 'idbooth');
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

async function shoot() {
  const v = $('bcVideo');
  if (cfg.source === 'dcc') return shootDcc();
  if (!stream || !v.videoWidth || shooting || done) return;
  shooting = true;
  $('bcShoot').disabled = true;
  try {
    if (cfg.timer) {
      const c = $('bcCount');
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
    $('bcFlash').classList.remove('hidden');
    const data = canvas.toDataURL('image/jpeg', 0.95);
    const file = path.join(tmpDir(), 'webcam_' + Date.now() + '.jpg');
    fs.writeFileSync(file, NodeBuffer.from(data.slice(data.indexOf(',') + 1), 'base64'));
    done = true;
    stopCam();
    dispatch(EV.captured, { path: file, deviceId: cfg.deviceId, mirror: cfg.mirror, timer: cfg.timer });
    setTimeout(closeSelf, 150);
  } catch (e) {
    status('Lỗi khi chụp: ' + (e && e.message ? e.message : e));
    $('bcShoot').disabled = false;
  } finally {
    shooting = false;
  }
}

async function countdown() {
  if (!cfg.timer) return;
  const c = $('bcCount');
  c.classList.remove('hidden');
  for (let n = 3; n > 0; n--) {
    c.textContent = n;
    await new Promise((r) => setTimeout(r, 1000));
  }
  c.classList.add('hidden');
}

// Máy ảnh qua digiCamControl: chụp ảnh thật (độ phân giải đầy đủ), không phải khung live view.
async function shootDcc() {
  if (!dccLive || shooting || done) return;
  shooting = true;
  $('bcShoot').disabled = true;
  try {
    await countdown();
    dccLive = false; // dừng live view trong lúc máy chụp
    status('Đang chụp…');
    $('bcFlash').classList.remove('hidden');
    const file = await IDBDcc.capture(cfg.dccUrl, path.join(tmpDir(), 'dcc'));
    done = true;
    dispatch(EV.captured, { path: file, source: 'dcc', mirror: cfg.mirror, timer: cfg.timer });
    setTimeout(closeSelf, 150);
  } catch (e) {
    $('bcFlash').classList.add('hidden');
    status((e && e.message) || String(e));
    $('bcShoot').disabled = false;
    shooting = false;
    startDcc();
    return;
  }
  shooting = false;
}

function closeSelf() {
  stopCam();
  if (!done) { done = true; dispatch(EV.closed, { source: cfg.source, deviceId: cfg.deviceId, mirror: cfg.mirror, timer: cfg.timer }); }
  if (window.__adobe_cep__ && window.__adobe_cep__.closeExtension) window.__adobe_cep__.closeExtension();
  else window.close();
}

function applyConfig(c) {
  cfg = Object.assign(cfg, c || {});
  $('bcTitle').textContent = cfg.label ? 'Chụp ảnh ' + cfg.label : 'Khung chụp';
  if (cfg.logoUrl) { $('bcLogo').src = cfg.logoUrl; $('bcLogo').classList.remove('hidden'); }
  $('bcMirror').checked = !!cfg.mirror;
  $('bcTimer').checked = !!cfg.timer;
  layout();
}

let started = false;
listen(EV.config, async (c) => {
  applyConfig(c);
  if (started) return;
  started = true;
  if (cfg.source === 'dcc') startDcc();
  else { await listCams().catch(() => {}); await startCam(); }
});
listen(EV.close, closeSelf);

$('bcShoot').addEventListener('click', shoot);
$('bcClose').addEventListener('click', closeSelf);
$('bcVideo').addEventListener('loadedmetadata', layout);
$('bcDevice').addEventListener('change', () => { cfg.deviceId = $('bcDevice').value; startCam(); });
$('bcMirror').addEventListener('change', () => { cfg.mirror = $('bcMirror').checked; layout(); });
$('bcTimer').addEventListener('change', () => { cfg.timer = $('bcTimer').checked; });
window.addEventListener('resize', layout);
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); shoot(); }
  if (e.code === 'Escape') closeSelf();
});
window.addEventListener('beforeunload', () => {
  stopCam();
  if (!done) { done = true; dispatch(EV.closed, { source: cfg.source, deviceId: cfg.deviceId, mirror: cfg.mirror, timer: cfg.timer }); }
});

// Báo panel là cửa sổ đã sẵn sàng để nhận cấu hình (nếu không có panel: tự bật camera).
dispatch(EV.ready, {});
setTimeout(() => { if (!started && !done) { started = true; listCams().then(startCam).catch(() => startCam()); } }, 1500);
