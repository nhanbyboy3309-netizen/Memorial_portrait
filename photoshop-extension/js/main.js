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
const MAX_EXPORT_EDGE = 3600;  // long edge of the finished photo pushed to Memorial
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

let settings = store.get('settings', { serverUrl: '', accessToken: '', scriptUrl: '' });
let session = null;   // { id, docId, docName, runs: [{ n, layerId, layerName, source, at }] }
let psState = { hasDoc: false }; // last result of mem_getState()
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
  const state = await refreshState();
  if (!state.hasDoc) return setStatus('Hãy mở ảnh trong Photoshop trước khi tạo phiên.', true);
  setBusy(true, 'Đang tạo phiên...');
  try {
    const data = await api('/api/ps/sessions', { documentName: state.docName, width: state.width, height: state.height });
    const rgb = await evalHost('mem_ensureRGB', { docId: state.docId });
    session = { id: data.session.id, docId: state.docId, docName: state.docName, runs: [] };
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

async function onRunAi() {
  if (!session) return;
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
    const result = await api(`/api/ps/sessions/${session.id}/process`, {
      imageBase64: readDataUrl(inPath, 'image/png'),
      options,
      keyColor: $('keyColor').value,
      matte: collectMatte(),
      surl: settings.scriptUrl || undefined,
    });

    setStatus('Đang thêm layer kết quả...');
    const isPng = result.image.startsWith('data:image/png');
    const outPath = tempPath(`result_${Date.now()}.${isPng ? 'png' : 'jpg'}`);
    fs.writeFileSync(outPath, NodeBuffer.from(result.image.slice(result.image.indexOf(',') + 1), 'base64'));
    const label = `Memorial AI #${result.run}${result.transparent ? ' (tách nền)' : ''}`;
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

async function onFinish() {
  if (!session) return;
  if (!(await sessionDocOpen())) return setStatus(`Tài liệu "${session.docName}" đã đóng.`, true);
  const format = $('exportFormat').value;
  setBusy(true, 'Đang xuất ảnh hoàn chỉnh...');
  try {
    const outPath = tempPath(`final.${format}`);
    await evalHost('mem_exportDocument', { docId: session.docId, path: outPath, format, maxEdge: MAX_EXPORT_EDGE });
    setStatus('Đang đẩy ảnh lên Memorial...');
    const result = await api(`/api/ps/sessions/${session.id}/complete`, {
      dataUrl: readDataUrl(outPath, format === 'png' ? 'image/png' : 'image/jpeg'),
      size: $('photoSize').value,
      googleScriptUrl: settings.scriptUrl || undefined,
    });
    lastResultUrl = serverBase() + result.viewerPath;
    $('resultId').textContent = result.id;
    $('resultNote').textContent = (result.savedToCloud
      ? 'Đã lưu lên Memorial (Google Drive) và máy chủ.'
      : `Đã lưu trên máy chủ Memorial; chưa lưu được lên Google Drive${result.cloudError ? ` (${result.cloudError})` : ''}.`) +
      `\n${lastResultUrl}`;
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
      : `Layer đang chọn: ${sel.layer.name}${sel.layer.isGroup ? ' (nhóm)' : ''} (${sel.layer.right - sel.layer.left}×${sel.layer.bottom - sel.layer.top}px)`;
    $('runAi').disabled = busy || !!sel.error;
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
  $('openResult').addEventListener('click', openResult);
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

  if (!fs) setStatus('Không tải được Node.js của CEP — kiểm tra CSXS/manifest.xml (--enable-nodejs).', true);

  // Resume a session from a previous panel load if its document is still open.
  session = store.get('session', null);
  if (session && !(await sessionDocOpen())) { session = null; store.set('session', null); }

  if (settings.serverUrl) loadServerOptions().catch((e) => {
    $('connDot').className = 'dot err';
    setStatus('Chưa kết nối được máy chủ Memorial: ' + e.message, true);
  });
  refreshUi();
  poll();
}

init();
