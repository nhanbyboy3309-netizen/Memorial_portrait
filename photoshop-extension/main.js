// Memorial AI — Photoshop (UXP) panel.
//
// Flow:
//   1. "Tạo phiên"  — opens a session on the Memorial server for the active document.
//   2. "Chạy AI"    — exports ONLY the selected layer, sends it to the server, which restores /
//                     edits the subject with Gemini (same options as the Memorial editor) and,
//                     by default, returns the subject on a transparent background. The result
//                     is placed as a NEW layer above the source layer, aligned to it, so the
//                     user can keep editing in Photoshop. Can be run as many times as needed.
//   3. "Hoàn thành" — exports the finished document and pushes it to Memorial (cloud + ID + QR).
//
// Server API: server/photoshopRoutes.ts in the Memorial app.

const { app, core, action, constants } = require('photoshop');
const uxp = require('uxp');
const lfs = uxp.storage.localFileSystem;
const formats = uxp.storage.formats;

const MAX_AI_EDGE = 2048;      // long edge of the layer image sent to the AI
const MAX_EXPORT_EDGE = 3600;  // long edge of the finished photo pushed to Memorial

const $ = (id) => document.getElementById(id);

// ---------------- persistence ----------------
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('memorialAI.' + key);
      return v == null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  },
  set(key, value) { localStorage.setItem('memorialAI.' + key, JSON.stringify(value)); },
};

let settings = store.get('settings', { serverUrl: '', accessToken: '', scriptUrl: '' });
let session = null;   // { id, docId, docName, runs: [{ n, layerId, layerName, at }] }
let busy = false;
let lastResultUrl = '';

// ---------------- UI: sliders & options ----------------
const SLIDERS = {
  restoreSliders: [
    { id: 'restorationIntensity', label: 'Phục hồi (phai màu, nhiễu)', value: 60 },
    { id: 'faceDetailIntensity', label: 'Chi tiết khuôn mặt', value: 50 },
    { id: 'colorizeIntensity', label: 'Tô màu (ảnh đen trắng)', value: 0 },
    { id: 'sharpenIntensity', label: 'Làm nét', value: 30 },
  ],
  beautySliders: [
    { id: 'smoothSkin', label: 'Làm mịn da', value: 0 },
    { id: 'blemishIntensity', label: 'Làm sạch mụn / vết ố', value: 0 },
    { id: 'eyebrowIntensity', label: 'Vẽ chân mày', value: 0 },
    { id: 'eyelashIntensity', label: 'Làm dày lông mi', value: 0 },
    { id: 'contourIntensity', label: 'Tạo khối', value: 0 },
  ],
  colorSliders: [
    { id: 'lipstickIntensity', label: 'Độ đậm màu môi', value: 0 },
    { id: 'blushIntensity', label: 'Độ đậm má hồng', value: 0 },
  ],
  matteSliders: [
    { id: 'tolerance', label: 'Độ nhạy tách nền', value: 35, step: 5 },
    { id: 'softness', label: 'Độ mềm viền', value: 40, step: 5 },
    { id: 'despill', label: 'Khử ám màu ở tóc/viền', value: 80, step: 5 },
    { id: 'choke', label: 'Thu viền', value: 1, max: 5, step: 1, unit: 'px' },
    { id: 'feather', label: 'Làm mờ viền', value: 1, max: 5, step: 1, unit: 'px' },
  ],
};

function buildSliders() {
  const saved = store.get('options', {});
  Object.keys(SLIDERS).forEach((containerId) => {
    const container = $(containerId);
    SLIDERS[containerId].forEach((s) => {
      const value = typeof saved[s.id] === 'number' ? saved[s.id] : s.value;
      const wrap = document.createElement('div');
      wrap.className = 'slider';
      wrap.innerHTML =
        `<div class="slider-head"><span>${s.label}</span><b id="${s.id}-val">${value}${s.unit || '%'}</b></div>` +
        `<input type="range" id="${s.id}" min="0" max="${s.max || 100}" step="${s.step || 10}" value="${value}" />`;
      container.appendChild(wrap);
      const input = wrap.querySelector('input');
      input.addEventListener('input', () => {
        $(`${s.id}-val`).textContent = `${input.value}${s.unit || '%'}`;
      });
      input.addEventListener('change', saveOptions);
    });
  });
}

const sliderValue = (id) => Number($(id).value);

function collectOptions() {
  const tweaks = [];
  document.querySelectorAll('.tweak').forEach((el) => { if (el.checked) tweaks.push(el.value); });
  return {
    restorationIntensity: sliderValue('restorationIntensity'),
    faceDetailIntensity: sliderValue('faceDetailIntensity'),
    colorizeIntensity: sliderValue('colorizeIntensity'),
    sharpenIntensity: sliderValue('sharpenIntensity'),
    repairDamage: $('repairDamage').checked,
    gender: $('gender').value || undefined,
    age: $('age').value || undefined,
    isolateMainSubject: $('isolateMainSubject').checked,
    subjectTweaks: tweaks,
    clothingPrompt: $('clothing').value || undefined,
    subjectPrompt: $('subjectPrompt').value.trim() || undefined,
    smoothSkin: sliderValue('smoothSkin'),
    blemishIntensity: sliderValue('blemishIntensity'),
    lipstickColor: $('lipstickColor').value,
    lipstickIntensity: sliderValue('lipstickIntensity'),
    blushColor: $('blushColor').value,
    blushIntensity: sliderValue('blushIntensity'),
    eyebrowIntensity: sliderValue('eyebrowIntensity'),
    eyelashIntensity: sliderValue('eyelashIntensity'),
    contourIntensity: sliderValue('contourIntensity'),
    hairColor: $('hairColor').value,
    background: $('background').value,
    customBackgroundColor: $('customBackgroundColor').value.trim(),
  };
}

function collectMatte() {
  return {
    tolerance: sliderValue('tolerance'),
    softness: sliderValue('softness'),
    despill: sliderValue('despill'),
    choke: sliderValue('choke'),
    feather: sliderValue('feather'),
  };
}

function saveOptions() {
  const o = collectOptions();
  Object.assign(o, collectMatte(), { keyColor: $('keyColor').value, hideSource: $('hideSource').checked });
  store.set('options', o);
}

function restoreOptions() {
  const o = store.get('options', null);
  if (!o) return;
  ['gender', 'age', 'background', 'keyColor'].forEach((id) => { if (o[id] !== undefined) $(id).value = o[id] || ''; });
  ['repairDamage', 'isolateMainSubject', 'hideSource'].forEach((id) => { if (typeof o[id] === 'boolean') $(id).checked = o[id]; });
  if (Array.isArray(o.subjectTweaks)) {
    document.querySelectorAll('.tweak').forEach((el) => { el.checked = o.subjectTweaks.includes(el.value); });
  }
  if (o.subjectPrompt) $('subjectPrompt').value = o.subjectPrompt;
  if (o.customBackgroundColor) $('customBackgroundColor').value = o.customBackgroundColor;
  updateBackgroundUi();
}

function updateBackgroundUi() {
  const bg = $('background').value;
  $('customColorRow').classList.toggle('hidden', bg !== 'custom');
  $('keyOptions').classList.toggle('hidden', bg !== 'transparent');
}

function fillSelect(id, items, keepFirst, toOption) {
  const select = $(id);
  const previous = select.value;
  while (select.options.length > (keepFirst ? 1 : 0)) select.remove(select.options.length - 1);
  items.forEach((item) => {
    const [value, label] = toOption(item);
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    select.appendChild(opt);
  });
  const saved = store.get('options', {})[id];
  const wanted = saved !== undefined ? saved : previous;
  if (Array.from(select.options).some((o) => o.value === wanted)) select.value = wanted;
}

// ---------------- status ----------------
function setStatus(text, isError) {
  const el = $('status');
  el.textContent = text || '';
  el.classList.toggle('error', !!isError);
}

function setBusy(value, text) {
  busy = value;
  ['createSession', 'runAi', 'finish', 'saveSettings'].forEach((id) => { $(id).disabled = value; });
  if (text !== undefined) setStatus(text);
  if (!value) refreshUi();
}

// ---------------- server ----------------
function serverBase() {
  const base = (settings.serverUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Chưa nhập địa chỉ máy chủ Memorial (mục Kết nối).');
  return base;
}

async function api(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (settings.accessToken) headers['x-memorial-token'] = settings.accessToken.trim();
  const res = await fetch(serverBase() + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* non-JSON error page */ }
  if (!res.ok) {
    if (res.status === 429) throw new Error('AI đang quá tải hoặc hết hạn mức (429). Thử lại sau ít phút.');
    if (res.status === 403) throw new Error('Lỗi quyền truy cập AI (403): kiểm tra GEMINI_API_KEY trên máy chủ.');
    throw new Error(data.error || `Máy chủ trả lỗi ${res.status}`);
  }
  return data;
}

async function loadServerOptions() {
  const query = settings.scriptUrl ? `?surl=${encodeURIComponent(settings.scriptUrl)}` : '';
  const data = await api('/api/ps/options' + query);
  fillSelect('clothing', data.clothingOptions || [], true, (c) => [c.prompt, `${c.gender === 'female' ? 'Nữ' : 'Nam'} · ${c.label}`]);
  fillSelect('lipstickColor', (data.lipstickOptions || []).filter((x) => x.id !== 'none'), true, (x) => [x.id, x.label]);
  fillSelect('blushColor', (data.blushOptions || []).filter((x) => x.id !== 'none'), true, (x) => [x.id, x.label]);
  fillSelect('hairColor', (data.hairColorOptions || []).filter((x) => x.id !== 'original'), true, (x) => [x.id, x.label]);
  $('connDot').className = 'dot ok';
  $('connDot').title = `Đã kết nối (${data.source === 'cloud' ? 'cấu hình Memorial' : 'cấu hình mặc định'})`;
}

// ---------------- base64 ----------------
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();

function bytesToBase64(bytes) {
  const parts = [];
  const CHUNK = 3 * 16384;
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(bytes.length, start + CHUNK);
    let out = '';
    for (let i = start; i < end; i += 3) {
      const a = bytes[i], b = i + 1 < end ? bytes[i + 1] : 0, c = i + 2 < end ? bytes[i + 2] : 0;
      const n = (a << 16) | (b << 8) | c;
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] +
        (i + 1 < end ? B64[(n >> 6) & 63] : '=') + (i + 2 < end ? B64[n & 63] : '=');
    }
    parts.push(out);
  }
  return parts.join('');
}

function base64ToBytes(b64) {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const len = Math.floor((clean.length * 3) / 4) - (clean.length % 4 === 0 ? pad : 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = (B64_LOOKUP[clean.charCodeAt(i)] << 18) | (B64_LOOKUP[clean.charCodeAt(i + 1)] << 12) |
      (B64_LOOKUP[clean.charCodeAt(i + 2)] << 6) | B64_LOOKUP[clean.charCodeAt(i + 3)];
    if (o < len) out[o++] = (n >> 16) & 255;
    if (o < len) out[o++] = (n >> 8) & 255;
    if (o < len) out[o++] = n & 255;
  }
  return out;
}

async function readFileAsDataUrl(file, mime) {
  const buffer = await file.read({ format: formats.binary });
  return `data:${mime};base64,${bytesToBase64(new Uint8Array(buffer))}`;
}

// ---------------- Photoshop helpers ----------------
function activeDocument() {
  try { return app.activeDocument || null; } catch (e) { return null; }
}

function findDocument(id) {
  const docs = app.documents;
  for (let i = 0; i < docs.length; i++) if (docs[i].id === id) return docs[i];
  return null;
}

function findLayer(layers, id) {
  for (let i = 0; i < layers.length; i++) {
    if (layers[i].id === id) return layers[i];
    if (layers[i].layers) {
      const inner = findLayer(layers[i].layers, id);
      if (inner) return inner;
    }
  }
  return null;
}

// The single selected layer of the session's document, or an explanation why there is none.
function selectedLayer() {
  const doc = activeDocument();
  if (!doc) return { error: 'Chưa mở ảnh nào trong Photoshop.' };
  if (session && doc.id !== session.docId) return { error: `Phiên đang gắn với "${session.docName}". Hãy chuyển về tài liệu đó.` };
  const layers = doc.activeLayers;
  if (!layers || layers.length === 0) return { doc, error: 'Chưa chọn layer nào.' };
  if (layers.length > 1) return { doc, error: 'Chỉ chọn MỘT layer để AI xử lý.' };
  const layer = layers[0];
  const b = layer.bounds;
  const box = {
    left: Math.max(0, Math.round(b.left)), top: Math.max(0, Math.round(b.top)),
    right: Math.min(doc.width, Math.round(b.right)), bottom: Math.min(doc.height, Math.round(b.bottom)),
  };
  if (box.right - box.left < 8 || box.bottom - box.top < 8) return { doc, layer, error: `Layer "${layer.name}" trống hoặc nằm ngoài khung ảnh.` };
  return { doc, layer, box };
}

// Exports only `layer` (its pixels inside the canvas, trimmed to its bounds, on white,
// long edge ≤ MAX_AI_EDGE) as a PNG data URL, via a temporary document.
async function exportLayer(doc, layer) {
  const folder = await lfs.getTemporaryFolder();
  const file = await folder.createFile('memorial_ai_layer.png', { overwrite: true });
  await core.executeAsModal(async () => {
    const tmp = await app.documents.add({
      name: 'memorial_ai_tmp',
      width: doc.width,
      height: doc.height,
      resolution: doc.resolution,
      mode: constants.NewDocumentMode.RGB,
      fill: constants.DocumentFill.TRANSPARENT,
    });
    try {
      const copy = await layer.duplicate(tmp);
      copy.visible = true;
      copy.opacity = 100;
      await tmp.trim(constants.TrimType.TRANSPARENT, true, true, true, true);
      await tmp.flatten();
      const scale = Math.min(1, MAX_AI_EDGE / Math.max(tmp.width, tmp.height));
      if (scale < 1) await tmp.resizeImage(Math.round(tmp.width * scale), Math.round(tmp.height * scale));
      await tmp.saveAs.png(file, { compression: 6 }, true);
    } finally {
      await tmp.closeWithoutSaving();
      app.activeDocument = doc;
    }
  }, { commandName: 'Memorial AI: xuất layer' });
  return readFileAsDataUrl(file, 'image/png');
}

// Places the AI result as a new layer right above `sourceLayer`, fitted (same proportions,
// centred) into the source layer's box, rasterized, as one history step.
async function placeResult(doc, sourceLayer, box, dataUrl, label, hideSource) {
  const folder = await lfs.getTemporaryFolder();
  const isPng = dataUrl.startsWith('data:image/png');
  const file = await folder.createFile(`memorial_ai_${Date.now()}.${isPng ? 'png' : 'jpg'}`, { overwrite: true });
  const bytes = base64ToBytes(dataUrl.slice(dataUrl.indexOf(',') + 1));
  await file.write(bytes.buffer, { format: formats.binary });

  return core.executeAsModal(async (ctx) => {
    app.activeDocument = doc;
    const suspension = await ctx.hostControl.suspendHistory({ documentID: doc.id, name: label });
    try {
      await action.batchPlay([{
        _obj: 'select',
        _target: [{ _ref: 'layer', _id: sourceLayer.id }],
        makeVisible: false,
      }], {});
      const token = lfs.createSessionToken(file);
      await action.batchPlay([{
        _obj: 'placeEvent',
        null: { _path: token, _kind: 'local' },
        freeTransformCenterState: { _enum: 'quadCenterState', _value: 'QCSAverage' },
        offset: {
          _obj: 'offset',
          horizontal: { _unit: 'pixelsUnit', _value: 0 },
          vertical: { _unit: 'pixelsUnit', _value: 0 },
        },
      }], {});
      const placed = doc.activeLayers[0];

      // The server marks the image corners with alpha 1/255, so these bounds are the whole
      // image even when the background is transparent.
      let b = placed.bounds;
      const pw = b.right - b.left, ph = b.bottom - b.top;
      const tw = box.right - box.left, th = box.bottom - box.top;
      const s = Math.min(tw / pw, th / ph) * 100;
      await placed.scale(s, s, constants.AnchorPosition.MIDDLECENTER);
      b = placed.bounds;
      await placed.translate(
        Math.round((box.left + box.right) / 2 - (b.left + b.right) / 2),
        Math.round((box.top + box.bottom) / 2 - (b.top + b.bottom) / 2)
      );
      await placed.rasterize(constants.RasterizeType.ENTIRELAYER);
      placed.name = label;
      if (hideSource) sourceLayer.visible = false;
      return { id: placed.id, name: label };
    } finally {
      await ctx.hostControl.resumeHistory(suspension);
    }
  }, { commandName: 'Memorial AI: thêm layer kết quả' });
}

// Exports the whole document as it looks now (visible layers), long edge ≤ MAX_EXPORT_EDGE.
async function exportDocument(doc, format) {
  const folder = await lfs.getTemporaryFolder();
  const file = await folder.createFile(`memorial_final.${format}`, { overwrite: true });
  await core.executeAsModal(async () => {
    const copy = await doc.duplicate('memorial_final', false);
    try {
      if (copy.mode !== constants.DocumentMode.RGB) await copy.changeMode(constants.ChangeMode.RGB);
      if (copy.bitsPerChannel !== constants.BitsPerChannelType.EIGHT) copy.bitsPerChannel = constants.BitsPerChannelType.EIGHT;
      const scale = Math.min(1, MAX_EXPORT_EDGE / Math.max(copy.width, copy.height));
      if (scale < 1) await copy.resizeImage(Math.round(copy.width * scale), Math.round(copy.height * scale));
      if (format === 'png') {
        await copy.saveAs.png(file, { compression: 6 }, true);
      } else {
        await copy.flatten();
        await copy.saveAs.jpg(file, { quality: 11 }, true);
      }
    } finally {
      await copy.closeWithoutSaving();
      app.activeDocument = doc;
    }
  }, { commandName: 'Memorial AI: xuất ảnh hoàn chỉnh' });
  return readFileAsDataUrl(file, format === 'png' ? 'image/png' : 'image/jpeg');
}

// ---------------- actions ----------------
async function onSaveSettings() {
  settings = {
    serverUrl: $('serverUrl').value.trim(),
    accessToken: $('accessToken').value.trim(),
    scriptUrl: $('scriptUrl').value.trim(),
  };
  store.set('settings', settings);
  setBusy(true, 'Đang kiểm tra kết nối...');
  try {
    await loadServerOptions();
    setStatus('Đã kết nối máy chủ Memorial.');
  } catch (e) {
    $('connDot').className = 'dot err';
    setStatus('Không kết nối được: ' + e.message, true);
  } finally {
    setBusy(false);
  }
}

async function onCreateSession() {
  const doc = activeDocument();
  if (!doc) return setStatus('Hãy mở ảnh trong Photoshop trước khi tạo phiên.', true);
  setBusy(true, 'Đang tạo phiên...');
  try {
    if (doc.mode !== constants.DocumentMode.RGB) {
      // Old scans are often Grayscale: the AI result (colourised) needs an RGB document.
      await core.executeAsModal(() => doc.changeMode(constants.ChangeMode.RGB), { commandName: 'Memorial AI: chuyển sang RGB' });
    }
    const data = await api('/api/ps/sessions', { documentName: doc.title, width: doc.width, height: doc.height });
    session = { id: data.session.id, docId: doc.id, docName: doc.title, runs: [] };
    store.set('session', session);
    $('resultBox').classList.add('hidden');
    setStatus(`Đã tạo phiên ${session.id}. Chọn layer cần xử lý rồi bấm "Chạy AI".`);
    loadServerOptions().catch(() => {});
  } catch (e) {
    setStatus('Không tạo được phiên: ' + e.message, true);
  } finally {
    setBusy(false);
  }
}

function onCancelSession() {
  session = null;
  store.set('session', null);
  setStatus('Đã huỷ phiên.');
  refreshUi();
}

async function onRunAi() {
  if (!session) return;
  const sel = selectedLayer();
  if (sel.error) return setStatus(sel.error, true);
  const options = collectOptions();
  if (options.background === 'custom' && !/^#[0-9a-fA-F]{6}$/.test(options.customBackgroundColor)) {
    return setStatus('Mã màu nền phải có dạng #RRGGBB.', true);
  }
  saveOptions();
  const { doc, layer, box } = sel;
  const sourceName = layer.name;
  setBusy(true, `Đang xuất layer "${sourceName}"...`);
  try {
    const imageBase64 = await exportLayer(doc, layer);
    setStatus(`AI đang xử lý layer "${sourceName}"... (20–90 giây)`);
    const result = await api(`/api/ps/sessions/${session.id}/process`, {
      imageBase64,
      options,
      keyColor: $('keyColor').value,
      matte: collectMatte(),
      surl: settings.scriptUrl || undefined,
    });
    setStatus('Đang thêm layer kết quả...');
    const label = `Memorial AI #${result.run}${result.transparent ? ' (tách nền)' : ''}`;
    // Re-find the source layer: the document may have changed while waiting for the AI.
    const source = findLayer(doc.layers, layer.id);
    if (!source) throw new Error('Layer gốc đã bị xoá trong lúc AI xử lý.');
    const placed = await placeResult(doc, source, box, result.image, label, $('hideSource').checked);
    session.runs.push({ n: result.run, layerId: placed.id, layerName: placed.name, source: sourceName, at: Date.now() });
    store.set('session', session);
    setStatus(`Xong: đã thêm layer "${placed.name}". Chỉnh tiếp trong Photoshop, xong thì bấm "Hoàn thành".`);
  } catch (e) {
    setStatus('Lỗi: ' + e.message, true);
  } finally {
    setBusy(false);
  }
}

async function onFinish() {
  if (!session) return;
  const doc = findDocument(session.docId);
  if (!doc) return setStatus(`Tài liệu "${session.docName}" đã đóng.`, true);
  const format = $('exportFormat').value;
  setBusy(true, 'Đang xuất ảnh hoàn chỉnh...');
  try {
    const dataUrl = await exportDocument(doc, format);
    setStatus('Đang đẩy ảnh lên Memorial...');
    const result = await api(`/api/ps/sessions/${session.id}/complete`, {
      dataUrl,
      size: $('photoSize').value,
      googleScriptUrl: settings.scriptUrl || undefined,
    });
    lastResultUrl = serverBase() + result.viewerPath;
    $('resultId').textContent = result.id;
    $('resultNote').textContent = result.savedToCloud
      ? 'Đã lưu lên Memorial (Google Drive) và máy chủ.'
      : `Đã lưu trên máy chủ Memorial; chưa lưu được lên Google Drive${result.cloudError ? ` (${result.cloudError})` : ''}.`;
    $('resultBox').classList.remove('hidden');
    setStatus(`Hoàn thành phiên ${session.id} → mã ảnh ${result.id}.`);
    session = null;
    store.set('session', null);
  } catch (e) {
    setStatus('Không đẩy được ảnh: ' + e.message, true);
  } finally {
    setBusy(false);
  }
}

// ---------------- refresh ----------------
function refreshUi() {
  const hasSession = !!session;
  $('noSession').classList.toggle('hidden', hasSession);
  $('sessionBox').classList.toggle('hidden', !hasSession);
  $('aiSection').classList.toggle('hidden', !hasSession);
  $('finishSection').classList.toggle('hidden', !hasSession && $('resultBox').classList.contains('hidden'));
  $('finish').classList.toggle('hidden', !hasSession);

  if (hasSession) {
    $('sessId').textContent = session.id;
    $('sessDoc').textContent = `Tài liệu: ${session.docName} · AI đã chạy ${session.runs.length} lần`;
    const sel = selectedLayer();
    const box = $('layerBox');
    box.classList.toggle('warn', !!sel.error);
    box.textContent = sel.error
      ? sel.error
      : `Layer đang chọn: ${sel.layer.name} (${sel.box.right - sel.box.left}×${sel.box.bottom - sel.box.top}px)`;
    $('runAi').disabled = busy || !!sel.error;
    $('finish').disabled = busy || !findDocument(session.docId);

    const runs = $('runs');
    runs.innerHTML = '';
    session.runs.slice().reverse().forEach((r) => {
      const row = document.createElement('div');
      row.className = 'run';
      row.innerHTML = `<span>${r.layerName}</span><span>${r.source}</span>`;
      runs.appendChild(row);
    });
  }
}

let refreshTimer = null;
function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { refreshTimer = null; if (!busy) refreshUi(); }, 150);
}

// ---------------- init ----------------
function init() {
  buildSliders();
  restoreOptions();

  $('serverUrl').value = settings.serverUrl || '';
  $('accessToken').value = settings.accessToken || '';
  $('scriptUrl').value = settings.scriptUrl || '';
  if (!settings.serverUrl) {
    $('settingsBody').classList.remove('hidden');
    $('settingsArrow').textContent = '▾';
  }

  $('settingsToggle').addEventListener('click', () => {
    const body = $('settingsBody');
    body.classList.toggle('hidden');
    $('settingsArrow').textContent = body.classList.contains('hidden') ? '▸' : '▾';
  });
  $('saveSettings').addEventListener('click', onSaveSettings);
  $('createSession').addEventListener('click', onCreateSession);
  $('cancelSession').addEventListener('click', onCancelSession);
  $('runAi').addEventListener('click', onRunAi);
  $('finish').addEventListener('click', onFinish);
  $('openResult').addEventListener('click', () => { if (lastResultUrl) uxp.shell.openExternal(lastResultUrl); });
  $('background').addEventListener('change', () => { updateBackgroundUi(); saveOptions(); });
  ['gender', 'age', 'clothing', 'lipstickColor', 'blushColor', 'hairColor', 'keyColor', 'hideSource',
    'repairDamage', 'isolateMainSubject', 'subjectPrompt', 'customBackgroundColor']
    .forEach((id) => $(id).addEventListener('change', saveOptions));
  document.querySelectorAll('.tweak').forEach((el) => el.addEventListener('change', saveOptions));

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.tab-body').forEach((body) => {
        body.classList.toggle('hidden', body.id !== `tab-${tab.getAttribute('data-tab')}`);
      });
    });
  });

  // Keep "Layer đang chọn" in sync with Photoshop.
  action.addNotificationListener(['select', 'make', 'delete', 'close', 'open', 'set', 'move', 'placeEvent'], scheduleRefresh);
  document.addEventListener('mouseenter', scheduleRefresh);

  // Resume a session from a previous panel load if its document is still open.
  const saved = store.get('session', null);
  if (saved && findDocument(saved.docId)) session = saved;

  if (settings.serverUrl) loadServerOptions().catch((e) => {
    $('connDot').className = 'dot err';
    setStatus('Chưa kết nối được máy chủ Memorial: ' + e.message, true);
  });
  refreshUi();
}

init();
