// Memorial AI — Photoshop CEP extension panel (Window › Extensions › Memorial AI).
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
// Photoshop work happens in host/index.jsx (ExtendScript); temp files use CEP's Node.js.
// Server API: server/photoshopRoutes.ts in the Memorial app.

const nodeRequire = (window.cep_node && window.cep_node.require) || (typeof require === 'function' ? require : null);
const fs = nodeRequire ? nodeRequire('fs') : null;
const os = nodeRequire ? nodeRequire('os') : null;
const pathLib = nodeRequire ? nodeRequire('path') : null;
const NodeBuffer = nodeRequire ? nodeRequire('buffer').Buffer : null;

const MAX_AI_EDGE = 2048;      // long edge of the layer image sent to the AI
const MAX_UPLOAD_BYTES = 36 * 1024 * 1024; // server JSON limit is 50 MB (base64 adds 33%)
const POLL_MS = 1500;          // how often the panel re-reads the selected layer

const $ = (id) => document.getElementById(id);

// ---------------- persistence ----------------
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('memorialAI.' + key);
      return v == null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('memorialAI.' + key, JSON.stringify(value)); } catch (e) { /* storage unavailable */ }
  },
};

// Connection settings are built into the extension (js/config.js); users never type them.
// An admin can override them on one machine from the panel's flyout menu (stored as connOverride).
const BUILT_IN = Object.assign({ serverUrl: '', accessToken: '', scriptUrl: '' }, window.MEMORIAL_CONFIG || {});
function effectiveSettings() {
  const override = store.get('connOverride', null);
  return override ? Object.assign({}, BUILT_IN, override) : Object.assign({}, BUILT_IN);
}
let settings = effectiveSettings();
let connected = false;
let session = null;   // { id, docId, docName, runs: [{ n, layerId, layerName, source, at }] }
let psState = { hasDoc: false }; // last result of mem_getState()
let busy = false;
let lastResultUrl = '';
let lastSavedFolder = '';
let lastSheetPath = '';
let printConfigCache = null;

// ---------------- UI: sliders & options ----------------
const SLIDERS = {
  // Same controls as the "Cũ" tab of the Memorial editor (components/EditorRestorationTab.tsx).
  restoreMain: [{ id: 'restorationIntensity', label: '✨ Phục hồi', value: 0, badge: 'blue' }],
  restoreColor: [{ id: 'colorizeIntensity', label: '🎨 Tô màu', value: 0, badge: 'purple' }],
  restoreSharpen: [{ id: 'sharpenIntensity', label: '🔪 Làm nét', value: 0, badge: 'teal' }],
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
        `<div class="slider-head"><span>${s.label}</span><b id="${s.id}-val"${s.badge ? ` class="badge ${s.badge}"` : ''}>${value}${s.unit || '%'}</b></div>` +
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
    colorizeIntensity: sliderValue('colorizeIntensity'),
    sharpenIntensity: sliderValue('sharpenIntensity'),
    repairDamage: sliderValue('restorationIntensity') > 0,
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
  Object.assign(o, collectMatte(), {
    keyColor: $('keyColor').value, hideSource: $('hideSource').checked,
    actionSet: $('actionSet').value.trim(), actionName: $('actionName').value.trim(), keepMask: $('keepMask').checked,
    rotateLandscape: $('rotateLandscape').checked,
  });
  store.set('options', o);
}

function restoreOptions() {
  const o = store.get('options', null);
  if (!o) return;
  ['gender', 'age', 'background', 'keyColor'].forEach((id) => { if (o[id] !== undefined) $(id).value = o[id] || ''; });
  ['isolateMainSubject', 'hideSource', 'keepMask', 'rotateLandscape'].forEach((id) => { if (typeof o[id] === 'boolean') $(id).checked = o[id]; });
  if (o.actionSet) $('actionSet').value = o.actionSet;
  if (o.actionName) $('actionName').value = o.actionName;
  if (!Array.from($('background').options).some((x) => x.value === $('background').value)) $('background').value = 'original';
  if (Array.isArray(o.subjectTweaks)) {
    document.querySelectorAll('.tweak').forEach((el) => { el.checked = o.subjectTweaks.includes(el.value); });
  }
  if (o.subjectPrompt) $('subjectPrompt').value = o.subjectPrompt;
  setGender(o.gender || '');
  if (o.customBackgroundColor) $('customBackgroundColor').value = o.customBackgroundColor;
  updateBackgroundUi();
}

function setGender(value) {
  $('gender').value = value || '';
  document.querySelectorAll('#genderSeg button').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-value') === value);
  });
}

function setSlider(id, value) {
  $(id).value = String(value);
  $(`${id}-val`).textContent = `${value}%`;
}

// "Tự động (Full)" / "Reset" — same presets as the Memorial editor.
function setRestorePreset(restore, colorize, sharpen) {
  setSlider('restorationIntensity', restore);
  setSlider('colorizeIntensity', colorize);
  setSlider('sharpenIntensity', sharpen);
  saveOptions();
}

function updateBackgroundUi() {
  $('customColorRow').classList.toggle('hidden', $('background').value !== 'custom');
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
  ['createSession', 'runAi', 'cutoutAction', 'cutoutAi', 'finish', 'saveSettings'].forEach((id) => { $(id).disabled = value; });
  if (text !== undefined) setStatus(text);
  if (!value) refreshUi();
}

// ---------------- server ----------------
function serverBase() {
  const base = (settings.serverUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Extension chưa được cài địa chỉ máy chủ Memorial (js/config.js).');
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

// The panel talks to one of two kinds of Memorial server:
//  - 'ps':      a server with the extension routes (/api/ps/*, server/photoshopRoutes.ts);
//  - 'classic': a Memorial server without them (the app as deployed before the extension).
//               The panel then uses what the Memorial web app itself uses: /api/gemini/process
//               (same prompt as the editor), Google Apps Script (config + savePhoto) and
//               /api/photos. The AI cut-out is keyed in the panel (js/chromakey.js).
let backendMode = null;

// GET/POST returning { ok, status, json, data } without throwing on HTTP errors or HTML pages.
async function rawRequest(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (settings.accessToken) headers['x-memorial-token'] = settings.accessToken.trim();
  const res = await fetch(serverBase() + path, {
    method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* HTML page (SPA fallback) or empty */ }
  return { ok: res.ok, status: res.status, json: data !== null && typeof data === 'object', data: data || {} };
}

async function callAppsScript(action, payload, timeoutMs) {
  let url = (settings.scriptUrl || (window.MEMORIAL_DEFAULTS || {}).googleScriptUrl || '').trim();
  // Deployment cũ (chạy script cũ, Sheet bị hỏng) -> dùng deployment hiện tại.
  // Cả hai deployment đã thay thế (script cũ / Sheet cũ) -> dùng deployment hiện tại.
  const REPLACED = [
    'https://script.google.com/macros/s/AKfycbzYupbe7DhcLUGPUUJ3VbkRkpMj1ioRyfn2LlPYwPt0t_VUao4Wl_XT8-vxbojU39Nl/exec',
    'https://script.google.com/macros/s/AKfycbzKEwBbRgsg5JHSt4ZBN96OxXLt3ZNq1G4NslgjcPM-0dmGwQ9PrTgIiwiXrbmJBsSZ/exec',
  ];
  if (REPLACED.indexOf(url) !== -1) {
    url = 'https://script.google.com/macros/s/AKfycbyu8Bth1lX3ZBsaC4a42LNo1zZNZKjcwU3XXwvWygkeDRElhK_rEu8oty6VTSsw19WU/exec';
  }
  if (!url) return { success: false, error: 'Thiếu Google Apps Script URL' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action }, payload, { _t: Date.now() })),
      redirect: 'follow',
      signal: controller.signal,
    });
    const text = (await res.text()).trim();
    if (!text || text.charAt(0) === '<') return { success: false, error: 'Apps Script trả về trang HTML thay vì JSON' };
    return JSON.parse(text);
  } catch (e) {
    return { success: false, error: e && e.name === 'AbortError' ? 'Hết thời gian chờ Apps Script' : String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}

function applyOptionLists(data) {
  fillSelect('clothing', data.clothingOptions || [], true, (c) => [c.prompt, `${c.gender === 'female' ? 'Nữ' : 'Nam'} · ${c.label}`]);
  fillSelect('lipstickColor', (data.lipstickOptions || []).filter((x) => x.id !== 'none'), true, (x) => [x.id, x.label]);
  fillSelect('blushColor', (data.blushOptions || []).filter((x) => x.id !== 'none'), true, (x) => [x.id, x.label]);
  fillSelect('hairColor', (data.hairColorOptions || []).filter((x) => x.id !== 'original'), true, (x) => [x.id, x.label]);
}

async function loadClassicOptions() {
  const defaults = window.MEMORIAL_DEFAULTS || {};
  const result = await callAppsScript('getConfig', {}, 12000);
  const cloud = result && result.success && result.config ? result.config : null;
  const pick = (key) => (cloud && Array.isArray(cloud[key]) && cloud[key].length ? cloud[key] : defaults[key] || []);
  return {
    source: cloud ? 'cloud' : 'default',
    clothingOptions: pick('clothingOptions'),
    lipstickOptions: pick('lipstickOptions'),
    blushOptions: pick('blushOptions'),
    hairColorOptions: pick('hairColorOptions'),
  };
}

async function loadServerOptions() {
  const query = settings.scriptUrl ? `?surl=${encodeURIComponent(settings.scriptUrl)}` : '';
  const ps = await rawRequest('/api/ps/options' + query);
  let data;
  if (ps.ok && ps.json && Array.isArray(ps.data.clothingOptions)) {
    backendMode = 'ps';
    data = ps.data;
  } else if (ps.status === 401) {
    throw new Error(ps.data.error || 'Sai mã truy cập máy chủ (401).');
  } else {
    const health = await rawRequest('/api/health');
    if (!(health.ok && health.json && health.data.status === 'ok')) {
      throw new Error(`Địa chỉ ${serverBase()} không phải máy chủ Memorial (không có /api/health).`);
    }
    backendMode = 'classic';
    data = await loadClassicOptions();
  }
  applyOptionLists(data);
  connected = true;
  $('connDot').className = 'dot ok';
  $('connDot').title = `Đã kết nối Memorial${backendMode === 'classic' ? ' (chế độ tương thích)' : ''} · ${data.source === 'cloud' ? 'cấu hình Memorial' : 'cấu hình mặc định'}`;
}

// ---- backend operations ----
const newSessionId = () => Array.from({ length: 8 }, () => '0123456789ABCDEF'.charAt(Math.floor(Math.random() * 16))).join('');

async function backendCreateSession(state) {
  if (backendMode === 'classic') return { id: newSessionId() };
  const data = await api('/api/ps/sessions', { documentName: state.docName, width: state.width, height: state.height });
  return { id: data.session.id };
}

const CLASSIC_TWEAKS = {
  hair_tidy: 'Tidy stray and flyaway hairs while keeping exactly the same hairstyle, parting, length and hairline.',
  clothes_neat: 'Make the existing clothing look clean and neatly pressed without changing its design, colour or cut.',
  even_light: 'Even out harsh or one-sided lighting on the face and body into soft, frontal studio light, without changing any feature.',
  posture_upright: 'Level tilted shoulders and straighten the collar slightly so the portrait looks upright and formal; keep head pose, gaze and expression unchanged.',
};

// Runs the AI on one exported layer. Returns { image (data URL), transparent, run }.
async function backendProcess(options, imageDataUrl, keyColorChoice, matte) {
  if (backendMode !== 'classic') {
    return api(`/api/ps/sessions/${session.id}/process`, {
      imageBase64: imageDataUrl, options, keyColor: keyColorChoice, matte, surl: settings.scriptUrl || undefined,
    });
  }

  const K = window.MemorialKey;
  const transparent = options.background === 'transparent';
  let key = null;
  if (transparent) {
    key = K.KEY_COLORS[keyColorChoice] ? keyColorChoice : K.suggestKeyColor(await K.decode(imageDataUrl));
  }
  const beauty = {
    smoothSkin: options.smoothSkin, blemishIntensity: options.blemishIntensity,
    restorationIntensity: options.restorationIntensity, colorizeIntensity: options.colorizeIntensity,
    sharpenIntensity: options.sharpenIntensity,
    skinToneType: 'natural', skinToneIntensity: 0, lighting: 0, contrast: 0,
    lipstickColor: options.lipstickColor || 'none', lipstickIntensity: options.lipstickIntensity,
    blushColor: options.blushColor || 'none', blushIntensity: options.blushIntensity,
    eyebrowIntensity: options.eyebrowIntensity, eyelashIntensity: options.eyelashIntensity,
    contourIntensity: options.contourIntensity,
    hairVolume: 50, hairColor: options.hairColor || 'original', makeupStyle: 'natural',
    restorationGender: options.gender, restorationAge: options.age,
    highlightIntensity: 0, shadowIntensity: 0, midtoneIntensity: 0,
  };
  const notes = (options.subjectTweaks || []).map((t) => CLASSIC_TWEAKS[t]).filter(Boolean);
  if (transparent) {
    const hex = K.KEY_COLORS[key].hex;
    notes.push(`CUT-OUT MODE: ${options.isolateMainSubject
      ? 'the subject is the ONE main person (largest / most central face); every other person, object, text, stamp, frame or paper border is background.'
      : 'the subject is every person together with what they hold or wear; everything else is background.'} Replace the ENTIRE background with one perfectly flat pure ${hex} colour: no gradient, shadow, vignette, texture or border. Keep hair edges crisp and do not use ${hex}-like colours anywhere on the subject.`);
  }
  if (options.subjectPrompt) notes.push(options.subjectPrompt);
  const customAiPrompt = notes.join(' ').trim() || undefined;
  const complex = !!(options.clothingPrompt || customAiPrompt || beauty.restorationIntensity || beauty.colorizeIntensity ||
    beauty.sharpenIntensity || beauty.smoothSkin || beauty.blemishIntensity || beauty.lipstickIntensity ||
    beauty.blushIntensity || beauty.eyebrowIntensity || beauty.eyelashIntensity || beauty.contourIntensity ||
    beauty.hairColor !== 'original');

  const data = await api('/api/gemini/process', {
    imageBase64: imageDataUrl,
    bgType: transparent ? 'custom' : options.background,
    customColor: transparent ? K.KEY_COLORS[key].hex : (options.background === 'custom' ? options.customBackgroundColor : undefined),
    clothingPrompt: options.clothingPrompt,
    beauty,
    customAiPrompt,
    model: complex ? 'gemini-3-pro-image' : 'gemini-3.1-flash-image',
  });
  if (!data.image) throw new Error('AI không trả về ảnh.');
  let image = data.image;
  if (transparent) {
    const cut = K.keyOut(await K.decode(image), key, matte);
    K.markCorners(cut);
    image = K.encodePng(cut);
  }
  return { image, transparent, keyColor: key, run: session.runs.length + 1 };
}

function memorialPhotoSettings(size, sessionId) {
  return {
    size,
    background: 'original',
    info: { enabled: false, text: '', alignment: 'center', fontSize: 20, color: '#000000' },
    beauty: {
      smoothSkin: 0, blemishIntensity: 0, restorationIntensity: 0, colorizeIntensity: 0, sharpenIntensity: 0,
      skinToneType: 'natural', skinToneIntensity: 0, lighting: 0, contrast: 0,
      lipstickColor: 'none', lipstickIntensity: 0, blushColor: 'none', blushIntensity: 0,
      eyebrowIntensity: 0, eyelashIntensity: 0, contourIntensity: 0, hairVolume: 0, makeupStyle: 'natural',
      highlightIntensity: 0, shadowIntensity: 0, midtoneIntensity: 0,
      cyanIntensity: 0, magentaIntensity: 0, yellowIntensity: 0, keyIntensity: 0,
    },
    printQuantity: 1,
    origin: 'photoshop',
    psSessionId: sessionId,
  };
}

// Pushes the finished photo. Returns { id, savedToCloud, cloudError, viewerPath }.
async function backendComplete(dataUrl, size) {
  if (backendMode !== 'classic') {
    return api(`/api/ps/sessions/${session.id}/complete`, { dataUrl, size, googleScriptUrl: settings.scriptUrl || undefined });
  }
  const timestamp = Date.now();
  const photoSettings = memorialPhotoSettings(size, session.id);
  let id = session.photoId;
  let savedToCloud = false;
  let cloudError;
  setStatus('Đang lưu ảnh lên Memorial (Google Drive)...');
  const cloud = await callAppsScript('savePhoto', { id, autoId: !id, dataUrl, settings: photoSettings, timestamp }, 90000);
  if (cloud && cloud.success && cloud.id) {
    id = String(cloud.id);
    savedToCloud = true;
  } else {
    cloudError = (cloud && cloud.error) || 'Apps Script không lưu được ảnh';
  }
  setStatus('Đang lưu ảnh lên máy chủ Memorial...');
  try {
    const local = await api('/api/photos', { id, dataUrl, settings: photoSettings, timestamp });
    if (!id && local.id) id = String(local.id);
  } catch (e) {
    if (!savedToCloud) throw new Error(`Không lưu được ảnh (Drive: ${cloudError}; máy chủ: ${e.message})`);
  }
  if (!id) throw new Error('Không nhận được mã ảnh.');
  session.photoId = id;
  return { success: true, id, savedToCloud, cloudError, viewerPath: `/?photoId=${encodeURIComponent(id)}` };
}

// Connects (or reconnects) to the built-in server. Returns true when connected.
async function connect(quiet) {
  try {
    await loadServerOptions();
    if (!quiet) setStatus('Đã kết nối máy chủ Memorial.');
    return true;
  } catch (e) {
    connected = false;
    $('connDot').className = 'dot err';
    $('connDot').title = 'Chưa kết nối được máy chủ Memorial';
    setStatus('Không kết nối được máy chủ Memorial: ' + e.message, true);
    return false;
  }
}

// ---------------- Photoshop (ExtendScript bridge) ----------------
function evalHost(fnName, args) {
  return new Promise((resolve, reject) => {
    if (!window.__adobe_cep__) return reject(new Error('Chỉ chạy được bên trong Photoshop.'));
    const script = `${fnName}(${args === undefined ? '' : JSON.stringify(args)})`;
    window.__adobe_cep__.evalScript(script, (result) => {
      if (!result || result === 'EvalScript error.') return reject(new Error(`Lỗi ExtendScript khi gọi ${fnName}.`));
      let data;
      try { data = JSON.parse(result); } catch (e) { return reject(new Error(`Kết quả không hợp lệ từ ${fnName}: ${result}`)); }
      if (data && data.error) return reject(new Error(data.error));
      resolve(data);
    });
  });
}

function tempPath(name) {
  if (!fs) throw new Error('Extension cần Node.js của CEP (--enable-nodejs trong CSXS/manifest.xml).');
  const dir = pathLib.join(os.tmpdir(), 'memorial-ai');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return pathLib.join(dir, name);
}

const readDataUrl = (file, mime) => `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;

// The single selected layer of the session's document, or an explanation why there is none.
function selectedLayer() {
  if (!psState.hasDoc) return { error: 'Chưa mở ảnh nào trong Photoshop.' };
  if (session && psState.docId !== session.docId) return { error: `Phiên đang gắn với "${session.docName}". Hãy chuyển về tài liệu đó.` };
  if (psState.selectedCount === 0 || !psState.layer) {
    return { error: psState.selectedCount > 1 ? 'Chỉ chọn MỘT layer để AI xử lý.' : 'Chưa chọn layer nào.' };
  }
  const l = psState.layer;
  if (l.right - l.left < 8 || l.bottom - l.top < 8) return { error: `Layer "${l.name}" trống hoặc nằm ngoài khung ảnh.` };
  return { layer: l };
}

async function refreshState() {
  try { psState = await evalHost('mem_getState'); } catch (e) { psState = { hasDoc: false }; }
  return psState;
}

async function sessionDocOpen() {
  if (!session) return false;
  try { return (await evalHost('mem_listDocIds')).ids.includes(session.docId); } catch (e) { return false; }
}

// ---------------- actions ----------------
// ---------------- auto-update ----------------
const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;
let currentVersion = '';
let pendingUpdate = null;

function readCurrentVersion() {
  try {
    const U = window.MemorialUpdater;
    currentVersion = U.installedVersion(U.extensionDir());
  } catch (e) {
    currentVersion = '';
  }
  $('appVersion').textContent = currentVersion ? `v${currentVersion}` : '';
}

// Looks for a newer version. manual = from the flyout menu (reports "up to date" / errors).
async function checkForUpdates(manual) {
  const url = (BUILT_IN.updateUrl || '').trim();
  if (!url || !window.MemorialUpdater || !currentVersion) {
    if (manual) setStatus('Bản cài này chưa hỗ trợ cập nhật tự động.', true);
    return;
  }
  try {
    const res = await window.MemorialUpdater.check(url, currentVersion);
    if (res.available) {
      pendingUpdate = res.latest;
      $('updateTitle').textContent = `🔔 Có bản mới v${res.latest.version} (đang dùng v${currentVersion})`;
      $('updateNotes').textContent = res.latest.notes || '';
      $('installUpdate').classList.remove('hidden');
      $('installUpdate').disabled = false;
      $('reloadPanel').classList.add('hidden');
      $('updateBox').classList.remove('hidden');
    } else if (manual) {
      setStatus(`Đang dùng bản mới nhất (v${currentVersion}).`);
    }
  } catch (e) {
    if (manual) setStatus('Không kiểm tra được bản cập nhật: ' + e.message, true);
  }
}

async function onInstallUpdate() {
  if (!pendingUpdate) return;
  if (busy) return setStatus('Đợi thao tác hiện tại xong rồi cập nhật.', true);
  $('installUpdate').disabled = true;
  try {
    const U = window.MemorialUpdater;
    const version = await U.install(pendingUpdate, U.extensionDir(), (msg) => setStatus(msg));
    pendingUpdate = null;
    $('updateTitle').textContent = `✅ Đã cập nhật lên v${version}`;
    $('updateNotes').textContent = 'Khởi động lại Photoshop để dùng bản mới (hoặc bấm "Tải lại panel" nếu chỉ thay đổi giao diện).';
    $('installUpdate').classList.add('hidden');
    $('reloadPanel').classList.remove('hidden');
    setStatus(`Đã cài bản v${version}. Khởi động lại Photoshop để dùng bản mới.`);
  } catch (e) {
    $('installUpdate').disabled = false;
    setStatus('Cập nhật thất bại: ' + e.message, true);
  }
}

// ---- admin connection settings (flyout menu only) ----
function openAdmin() {
  $('serverUrl').value = settings.serverUrl || '';
  $('accessToken').value = settings.accessToken || '';
  $('scriptUrl').value = settings.scriptUrl || '';
  $('adminBox').classList.remove('hidden');
  window.scrollTo(0, 0);
}

function closeAdmin() { $('adminBox').classList.add('hidden'); }

async function onSaveSettings() {
  store.set('connOverride', {
    serverUrl: $('serverUrl').value.trim(),
    accessToken: $('accessToken').value.trim(),
    scriptUrl: $('scriptUrl').value.trim(),
  });
  settings = effectiveSettings();
  setBusy(true, 'Đang kiểm tra kết nối...');
  try {
    if (await connect(false)) closeAdmin();
  } finally {
    setBusy(false);
  }
}

async function onResetSettings() {
  store.set('connOverride', null);
  settings = effectiveSettings();
  openAdmin();
  setBusy(true, 'Đang kiểm tra kết nối...');
  try {
    if (await connect(false)) closeAdmin();
  } finally {
    setBusy(false);
  }
}

function setupFlyoutMenu() {
  const cep = window.__adobe_cep__;
  if (!cep || !cep.invokeSync) return;
  try {
    cep.invokeSync('setPanelFlyoutMenu',
      '<Menu><MenuItem Id="reconnect" Label="Kết nối lại máy chủ Memorial"/>'
      + '<MenuItem Id="update" Label="Kiểm tra cập nhật"/>'
      + '<MenuItem Id="admin" Label="Cài đặt kết nối (quản trị)..."/></Menu>');
    cep.addEventListener('com.adobe.csxs.events.flyoutMenuClicked', (event) => {
      let data = event && event.data;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = { menuId: data }; } }
      const id = data && (data.menuId || data.menuName);
      if (id === 'admin') openAdmin();
      else if (id === 'reconnect') connect(false);
      else if (id === 'update') checkForUpdates(true);
    });
  } catch (e) { /* flyout menu unsupported */ }
}

async function onCreateSession() {
  const state = await refreshState();
  if (!state.hasDoc) return setStatus('Hãy mở ảnh trong Photoshop trước khi tạo phiên.', true);
  if (!connected && !(await connect(true))) return;
  setBusy(true, 'Đang tạo phiên...');
  try {
    const created = await backendCreateSession(state);
    const rgb = await evalHost('mem_ensureRGB', { docId: state.docId });
    session = { id: created.id, backend: backendMode, docId: state.docId, docName: state.docName, runs: [] };
    store.set('session', session);
    $('resultBox').classList.add('hidden');
    setStatus(`Đã tạo phiên ${session.id}.${rgb.converted ? ' Ảnh đã được chuyển sang RGB.' : ''} Chọn layer cần xử lý rồi bấm "Chạy AI".`);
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

// Makes sure the server is reachable and the session belongs to the current server mode.
async function ensureBackend() {
  if (!connected && !(await connect(true))) return false;
  if (session && session.backend && session.backend !== backendMode) {
    session = null;
    store.set('session', null);
    refreshUi();
    setStatus('Máy chủ Memorial đã được cập nhật — hãy tạo phiên mới.', true);
    return false;
  }
  return true;
}

async function onRunAi() {
  if (!session || !(await ensureBackend())) return;
  await refreshState();
  const sel = selectedLayer();
  if (sel.error) return setStatus(sel.error, true);
  const options = collectOptions();
  if (options.background === 'custom' && !/^#[0-9a-fA-F]{6}$/.test(options.customBackgroundColor)) {
    return setStatus('Mã màu nền phải có dạng #RRGGBB.', true);
  }
  saveOptions();
  const layer = sel.layer;
  setBusy(true, `Đang xuất layer "${layer.name}"...`);
  try {
    const inPath = tempPath('layer.png');
    await evalHost('mem_exportLayer', { docId: session.docId, layerId: layer.id, path: inPath, maxEdge: MAX_AI_EDGE });
    setStatus(`AI đang xử lý layer "${layer.name}"... (20–90 giây)`);
    const result = await backendProcess(options, readDataUrl(inPath, 'image/png'), $('keyColor').value, collectMatte());

    setStatus('Đang thêm layer kết quả...');
    const isPng = result.image.startsWith('data:image/png');
    const outPath = tempPath(`result_${Date.now()}.${isPng ? 'png' : 'jpg'}`);
    fs.writeFileSync(outPath, NodeBuffer.from(result.image.slice(result.image.indexOf(',') + 1), 'base64'));
    const label = `Memorial AI #${result.run}`;
    const placed = await evalHost('mem_placeResult', {
      docId: session.docId, layerId: layer.id, path: outPath, label,
      left: layer.left, top: layer.top, right: layer.right, bottom: layer.bottom,
      hideSource: $('hideSource').checked,
    });
    session.runs.push({ n: result.run, layerId: placed.id, layerName: placed.name, source: layer.name, at: Date.now() });
    store.set('session', session);
    setStatus(`Xong: đã thêm layer "${placed.name}". Chỉnh tiếp trong Photoshop, xong thì bấm "Hoàn thành".`);
  } catch (e) {
    setStatus('Lỗi: ' + e.message, true);
  } finally {
    setBusy(false);
  }
}

// ---- "✂ Tách nền trong suốt" (separate from "Chạy AI") ----

// Photoshop: a copy of the selected layer with its background removed — the built-in Remove
// Background (Select Subject + mask, applied so the pixels are really transparent unless
// "Giữ layer mask"), or the user's own recorded Action.
async function onCutoutAction() {
  if (!session) return;
  await refreshState();
  const sel = selectedLayer();
  if (sel.error) return setStatus(sel.error, true);
  saveOptions();
  const actionName = $('actionName').value.trim();
  const actionSet = $('actionSet').value.trim();
  if (actionName && !actionSet) return setStatus('Nhập cả tên Bộ Action (Set) chứa Action.', true);
  setBusy(true, actionName ? `Đang chạy Action "${actionName}"...` : `Photoshop đang tách nền layer "${sel.layer.name}"...`);
  try {
    const done = await evalHost('mem_cutoutLayer', {
      docId: session.docId, layerId: sel.layer.id, duplicate: true,
      label: `${sel.layer.name} (tách nền)`, hideSource: $('hideSource').checked,
      actionSet, actionName, applyMask: !$('keepMask').checked,
      historyLabel: 'Memorial: tách nền (Action)',
    });
    session.runs.push({ n: session.runs.length + 1, layerId: done.id, layerName: done.name, source: sel.layer.name, at: Date.now() });
    store.set('session', session);
    setStatus(`Xong: đã tạo layer "${done.name}" nền trong suốt${!actionName && $('keepMask').checked ? ' (có layer mask để sửa viền)' : ''}.`);
  } catch (e) {
    setStatus('Lỗi tách nền: ' + e.message, true);
  } finally {
    setBusy(false);
  }
}

// AI: only removes the background (no restoration or edits) and returns a transparent layer.
async function onCutoutAi() {
  if (!session || !(await ensureBackend())) return;
  await refreshState();
  const sel = selectedLayer();
  if (sel.error) return setStatus(sel.error, true);
  saveOptions();
  const options = Object.assign(collectOptions(), {
    restorationIntensity: 0, colorizeIntensity: 0, sharpenIntensity: 0, repairDamage: false,
    gender: undefined, age: undefined, subjectTweaks: [], clothingPrompt: undefined, subjectPrompt: undefined,
    smoothSkin: 0, blemishIntensity: 0, lipstickColor: 'none', lipstickIntensity: 0, blushColor: 'none',
    blushIntensity: 0, eyebrowIntensity: 0, eyelashIntensity: 0, contourIntensity: 0, hairColor: 'original',
    background: 'transparent', customBackgroundColor: '',
  });
  const layer = sel.layer;
  setBusy(true, `Đang xuất layer "${layer.name}"...`);
  try {
    const inPath = tempPath('layer.png');
    await evalHost('mem_exportLayer', { docId: session.docId, layerId: layer.id, path: inPath, maxEdge: MAX_AI_EDGE });
    setStatus(`AI đang tách nền layer "${layer.name}"... (20–90 giây)`);
    const result = await backendProcess(options, readDataUrl(inPath, 'image/png'), $('keyColor').value, collectMatte());
    const outPath = tempPath(`cutout_${Date.now()}.png`);
    fs.writeFileSync(outPath, NodeBuffer.from(result.image.slice(result.image.indexOf(',') + 1), 'base64'));
    setStatus('Đang thêm layer nền trong suốt...');
    const placed = await evalHost('mem_placeResult', {
      docId: session.docId, layerId: layer.id, path: outPath, label: `${layer.name} (tách nền AI)`,
      left: layer.left, top: layer.top, right: layer.right, bottom: layer.bottom,
      hideSource: $('hideSource').checked,
    });
    session.runs.push({ n: result.run, layerId: placed.id, layerName: placed.name, source: layer.name, at: Date.now() });
    store.set('session', session);
    setStatus(`Xong: đã tạo layer "${placed.name}" nền trong suốt.`);
  } catch (e) {
    setStatus('Lỗi tách nền AI: ' + e.message, true);
  } finally {
    setBusy(false);
  }
}

async function onFinish() {
  if (!session || !(await ensureBackend())) return;
  if (!(await sessionDocOpen())) return setStatus(`Tài liệu "${session.docName}" đã đóng.`, true);
  const format = $('exportFormat').value;
  setBusy(true, 'Đang xuất ảnh hoàn chỉnh...');
  try {
    const outPath = tempPath(`final.${format}`);
    // Full document, exact canvas and resolution: the layout stays exactly as designed in Photoshop.
    const exported = await evalHost('mem_exportDocument', { docId: session.docId, path: outPath, format, maxEdge: 0 });
    if (fs.statSync(outPath).size > MAX_UPLOAD_BYTES) {
      throw new Error(`Ảnh ${exported.width}×${exported.height}px quá nặng để tải lên${format === 'png' ? ' — chọn định dạng JPG' : ''}.`);
    }
    setStatus('Đang đẩy ảnh lên Memorial...');
    const result = await backendComplete(readDataUrl(outPath, format === 'png' ? 'image/png' : 'image/jpeg'), $('photoSize').value);
    lastResultUrl = serverBase() + result.viewerPath;
    setStatus(`Đang kiểm tra ảnh ${result.id} trên Memorial...`);
    const verify = await verifyPublished(result.id);
    let savedNote = '';
    lastSavedFolder = '';
    if ($('saveLocal').checked) {
      setStatus('Đang lưu ảnh và file PSD vào máy...');
      try {
        const folder = saveLocalCopies(result.id, outPath, format, exported.folder);
        await evalHost('mem_savePsdCopy', { docId: session.docId, path: pathLib.join(folder, `${result.id}.psd`) });
        lastSavedFolder = folder;
        savedNote = `\nĐã lưu ${result.id}.${format} + ${result.id}.psd vào: ${folder}`;
      } catch (e) {
        savedNote = `\nChưa lưu được vào máy: ${e.message}`;
      }
    }
    $('openFolder').classList.toggle('hidden', !lastSavedFolder);

    // QR + A4 print page, exactly like the Memorial print step.
    const qrUrl = window.MemorialPrint.qrImageUrl(lastResultUrl);
    $('resultQr').src = qrUrl;
    $('resultQr').classList.remove('hidden');
    let printNote = '';
    lastSheetPath = '';
    $('sheetPreview').classList.add('hidden');
    if ($('openPrint').checked) {
      setStatus('Đang ghép ảnh vào trang in A4...');
      try {
        const printCfg = Object.assign({}, await loadPrintConfig());
        if (printCfg.logoUrl) printCfg.logoUrl = await resolveImage(printCfg.logoUrl);
        const sheet = await window.MemorialPrint.buildSheet({
          photoDataUrl: readDataUrl(outPath, format === 'png' ? 'image/png' : 'image/jpeg'),
          size: $('photoSize').value,
          rotateLandscape: $('rotateLandscape').checked,
          config: printCfg,
          qrUrl: await resolveImage(qrUrl),
        });
        const sheetPath = pathLib.join(lastSavedFolder || tempPath(''), `${result.id}_trang-in-A4.png`);
        fs.writeFileSync(sheetPath, NodeBuffer.from(sheet.dataUrl.slice(sheet.dataUrl.indexOf(',') + 1), 'base64'));
        lastSheetPath = sheetPath;
        $('sheetPreview').src = sheet.dataUrl;
        $('sheetPreview').classList.remove('hidden');
        setStatus('Đang mở trang in trong Photoshop...');
        await evalHost('mem_openPrintSheet', { path: sheetPath, dpi: window.MemorialPrint.DPI });
        printNote = `\nĐã mở trang in A4 dọc (300 DPI) trong Photoshop: File › Print để in.` +
          (sheet.rotated ? ' Ảnh ngang đã được xoay thành dọc.' : '') +
          (sheet.qrLoaded ? '' : ' Chưa tải được mã QR (kiểm tra Internet) — trang in chưa có QR.');
      } catch (e) {
        printNote = `\nChưa ghép được trang in: ${e.message}`;
      }
    }
    $('openPrintAgain').classList.toggle('hidden', !lastSheetPath);
    $('resultId').textContent = result.id;
    $('resultNote').textContent = verify.text +
      (!result.savedToCloud && result.cloudError ? `\nLỗi lưu Google Drive: ${result.cloudError}` : '') +
      `\n${lastResultUrl}` + savedNote + printNote;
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

// Copies the exported image next to the source PSD (folder "Memorial"), or to Pictures/Memorial AI
// for an unsaved document. Returns the folder.
function saveLocalCopies(id, exportedPath, format, docFolder) {
  const folder = docFolder
    ? pathLib.join(docFolder, 'Memorial')
    : pathLib.join(os.homedir(), 'Pictures', 'Memorial AI');
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(exportedPath, pathLib.join(folder, `${id}.${format}`));
  return folder;
}

// Downloads an image through CEP's Node.js (no browser CORS limits, follows redirects such as
// Google Drive links) and returns it as a data URL. Falls back to the URL itself.
function resolveImage(url, depth) {
  depth = depth || 0;
  if (!url || /^data:/.test(url) || !nodeRequire) return Promise.resolve(url);
  return new Promise((resolve) => {
    let lib;
    try { lib = nodeRequire(/^https:/i.test(url) ? 'https' : 'http'); } catch (e) { return resolve(url); }
    if (!lib || !lib.get) return resolve(url);
    const req = lib.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 MemorialAI' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 5) {
        res.resume();
        resolve(resolveImage(new URL(res.headers.location, url).href, depth + 1));
        return;
      }
      const type = String(res.headers['content-type'] || '').split(';')[0];
      if (res.statusCode !== 200 || !/^image\//.test(type)) { res.resume(); resolve(url); return; }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(`data:${type};base64,${NodeBuffer.concat(chunks).toString('base64')}`));
    });
    req.on('error', () => resolve(url));
    req.setTimeout(15000, () => { req.destroy(); resolve(url); });
  });
}

// Shows the Memorial app logo (Admin › logo) in the panel header; keeps the built-in logo otherwise.
async function showAppLogo() {
  try {
    const cfg = await loadPrintConfig();
    if (cfg.shopName) $('appLogo').title = cfg.shopName;
    if (!cfg.logoUrl) return;
    const src = await resolveImage(cfg.logoUrl);
    const img = $('appLogo');
    img.onerror = () => { img.onerror = null; img.src = 'icons/logo.png'; img.classList.remove('custom'); };
    img.src = src;
    img.classList.add('custom');
  } catch (e) { /* keep the built-in logo */ }
}

// Reads the photo back the way the Memorial viewer page (QR link) does: Google Apps Script
// getPhoto (Drive + Sheet) and the server's /api/photos/:id. Returns { cloud, server, text }.
async function verifyPublished(id) {
  const [cloud, server] = await Promise.all([
    callAppsScript('getPhoto', { id }, 30000).then((r) => !!(r && r.success && r.photo && String(r.photo.id) === id), () => false),
    rawRequest(`/api/photos/${encodeURIComponent(id)}`).then((r) => !!(r.ok && r.json && r.data.success && r.data.photo), () => false),
  ]);
  const text = cloud || server
    ? `✅ Đã kiểm tra: ảnh ${id} có trên Memorial — Google Drive ${cloud ? '✓' : '✗'} · máy chủ ${server ? '✓' : '✗'}. Quét QR hoặc mở link để xem.`
    : `⚠️ Chưa đọc lại được ảnh ${id} trên Memorial (Google Drive ✗ · máy chủ ✗). Thử mở link bên dưới; nếu không thấy ảnh, bấm Hoàn thành lại.`;
  return { cloud, server, text };
}

// Print page settings (shop name, logo, QR footer) from the Memorial cloud config, else defaults.
async function loadPrintConfig() {
  if (printConfigCache) return printConfigCache;
  const d = window.MEMORIAL_DEFAULTS || {};
  const result = await callAppsScript('getConfig', {}, 12000);
  const c = result && result.success && result.config ? result.config : {};
  printConfigCache = {
    shopName: c.shopName || d.shopName || '',
    logoUrl: c.logoUrl !== undefined ? c.logoUrl : d.logoUrl,
    showPrintQrFooter: c.showPrintQrFooter !== undefined ? c.showPrintQrFooter : d.showPrintQrFooter,
    printQrFooterTransparent: c.printQrFooterTransparent !== undefined ? c.printQrFooterTransparent : d.printQrFooterTransparent,
  };
  return printConfigCache;
}

async function openPrintAgain() {
  if (!lastSheetPath) return;
  try {
    await evalHost('mem_openPrintSheet', { path: lastSheetPath, dpi: window.MemorialPrint.DPI });
    setStatus('Đã mở trang in A4 trong Photoshop.');
  } catch (e) {
    setStatus('Không mở được trang in: ' + e.message, true);
  }
}

function openFolder() {
  if (!lastSavedFolder || !nodeRequire) return;
  const cp = nodeRequire('child_process');
  const cmd = os.platform() === 'win32' ? 'explorer' : 'open';
  cp.spawn(cmd, [lastSavedFolder], { detached: true, stdio: 'ignore' }).unref();
}

function openResult() {
  if (!lastResultUrl) return;
  if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) window.cep.util.openURLInDefaultBrowser(lastResultUrl);
  else window.open(lastResultUrl);
}

// ---------------- refresh ----------------
function refreshUi() {
  const hasSession = !!session;
  $('noSession').classList.toggle('hidden', hasSession);
  $('sessionBox').classList.toggle('hidden', !hasSession);
  $('aiSection').classList.toggle('hidden', !hasSession);
  $('cutoutSection').classList.toggle('hidden', !hasSession);
  $('finishSection').classList.toggle('hidden', !hasSession && $('resultBox').classList.contains('hidden'));
  $('finish').classList.toggle('hidden', !hasSession);

  if (hasSession) {
    $('sessId').textContent = session.id;
    $('sessDoc').textContent = `Tài liệu: ${session.docName} · đã xử lý ${session.runs.length} lần`;
    const sel = selectedLayer();
    const box = $('layerBox');
    box.classList.toggle('warn', !!sel.error);
    box.textContent = sel.error
      ? sel.error
      : `Layer đang chọn: ${sel.layer.name}${sel.layer.isGroup ? ' (nhóm)' : ''} (${sel.layer.right - sel.layer.left}×${sel.layer.bottom - sel.layer.top}px)`;
    $('runAi').disabled = busy || !!sel.error;
    $('cutoutAction').disabled = busy || !!sel.error;
    $('cutoutAi').disabled = busy || !!sel.error;
    $('finish').disabled = busy;

    const runs = $('runs');
    runs.innerHTML = '';
    session.runs.slice().reverse().forEach((r) => {
      const row = document.createElement('div');
      row.className = 'run';
      const name = document.createElement('span');
      name.textContent = r.layerName;
      const src = document.createElement('span');
      src.textContent = r.source;
      row.appendChild(name);
      row.appendChild(src);
      runs.appendChild(row);
    });
  }
}

// Keep "Layer đang chọn" in sync with Photoshop while the panel is visible.
async function poll() {
  if (!busy && document.visibilityState !== 'hidden') {
    await refreshState();
    if (!busy) refreshUi();
  }
  setTimeout(poll, POLL_MS);
}

// ---------------- init ----------------
async function init() {
  buildSliders();
  restoreOptions();
  setGender(store.get('options', {}).gender || '');

  setupFlyoutMenu();
  $('saveSettings').addEventListener('click', onSaveSettings);
  $('resetSettings').addEventListener('click', onResetSettings);
  $('closeSettings').addEventListener('click', closeAdmin);
  $('createSession').addEventListener('click', onCreateSession);
  $('cancelSession').addEventListener('click', onCancelSession);
  $('runAi').addEventListener('click', onRunAi);
  $('cutoutAction').addEventListener('click', onCutoutAction);
  $('cutoutAi').addEventListener('click', onCutoutAi);
  $('finish').addEventListener('click', onFinish);
  $('openResult').addEventListener('click', openResult);
  $('openFolder').addEventListener('click', openFolder);
  $('openPrintAgain').addEventListener('click', openPrintAgain);
  $('background').addEventListener('change', () => { updateBackgroundUi(); saveOptions(); });
  ['age', 'clothing', 'lipstickColor', 'blushColor', 'hairColor', 'keyColor', 'hideSource',
    'isolateMainSubject', 'subjectPrompt', 'customBackgroundColor', 'actionSet', 'actionName', 'keepMask', 'rotateLandscape']
    .forEach((id) => $(id).addEventListener('change', saveOptions));
  document.querySelectorAll('.tweak').forEach((el) => el.addEventListener('change', saveOptions));
  document.querySelectorAll('#genderSeg button').forEach((b) => b.addEventListener('click', () => {
    const v = b.getAttribute('data-value');
    setGender($('gender').value === v ? '' : v);
    saveOptions();
  }));
  $('restoreAuto').addEventListener('click', () => setRestorePreset(30, 20, 20));
  $('restoreReset').addEventListener('click', () => setRestorePreset(0, 0, 0));

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.tab-body').forEach((body) => {
        body.classList.toggle('hidden', body.id !== `tab-${tab.getAttribute('data-tab')}`);
      });
    });
  });

  if (!fs) setStatus('Không tải được Node.js của CEP — kiểm tra CSXS/manifest.xml (--enable-nodejs).', true);

  // Resume a session from a previous panel load if its document is still open.
  session = store.get('session', null);
  if (session && !(await sessionDocOpen())) { session = null; store.set('session', null); }

  connect(true).then(showAppLogo);
  readCurrentVersion();
  $('installUpdate').addEventListener('click', onInstallUpdate);
  $('reloadPanel').addEventListener('click', () => window.location.reload());
  checkForUpdates(false);
  setInterval(() => checkForUpdates(false), UPDATE_EVERY_MS);
  refreshUi();
  poll();
}

init();
