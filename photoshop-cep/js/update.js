/* ID Booth - tự kiểm tra và cài bản mới từ GitHub.
 * Nguồn 1 (chính): nhánh phát triển của repo. Panel đọc photoshop-cep/CSXS/manifest.xml trên nhánh;
 *   số phiên bản lớn hơn bản đang chạy thì tải zip của cả nhánh và lấy thư mục photoshop-cep.
 *   => chỉ cần đẩy code (đã tăng ExtensionBundleVersion) lên nhánh là các máy tự cập nhật.
 * Nguồn 2 (phụ): GitHub Releases có tệp id-booth-cep-vX.Y.Z.zip.
 * Cài: giải nén, chép đè vào thư mục extension đang chạy, nạp lại host.jsx và panel. */
'use strict';

(function () {
  const req = window.cep_node && window.cep_node.require ? window.cep_node.require : window.require;
  const fs = req('fs');
  const path = req('path');
  const os = req('os');

  const REPO = 'nhanbyboy3309-netizen/Memorial_portrait';
  const API = 'https://api.github.com/repos/' + REPO + '/releases/latest';
  const PAGE = 'https://github.com/' + REPO + '/releases/latest';
  const BUNDLE_ID = 'com.idphotobooth.booth.cep';
  const BRANCH = 'claude/adobe-photoshop-extension-71f74f-50v5pc';
  const RAW_MANIFEST = 'https://raw.githubusercontent.com/' + REPO + '/' + BRANCH + '/photoshop-cep/CSXS/manifest.xml';
  const BRANCH_ZIP = 'https://codeload.github.com/' + REPO + '/zip/refs/heads/' + BRANCH;
  const BRANCH_PAGE = 'https://github.com/' + REPO + '/tree/' + BRANCH + '/photoshop-cep';

  function extensionDir() {
    const cep = window.__adobe_cep__;
    if (!cep || !cep.getSystemPath) return '';
    let p = decodeURI(cep.getSystemPath('extension') || '');
    p = p.replace(/^file:\/\/\/(?=[A-Za-z]:)/, '').replace(/^file:\/\//, '');
    return p;
  }

  function manifestVersion(dir) {
    try {
      const xml = fs.readFileSync(path.join(dir, 'CSXS', 'manifest.xml'), 'utf8');
      const id = /ExtensionBundleId="([^"]+)"/.exec(xml);
      const v = /ExtensionBundleVersion="([^"]+)"/.exec(xml);
      return { id: id ? id[1] : '', version: v ? v[1] : '0.0.0' };
    } catch (e) {
      return { id: '', version: '0.0.0' };
    }
  }

  function current() { return manifestVersion(extensionDir()).version; }

  // So sánh "2.10.0" > "2.9.3".
  function newer(a, b) {
    const pa = String(a).replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
    const pb = String(b).replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    }
    return false;
  }

  async function getWithTimeout(url, headers) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    try {
      return await fetch(url, { signal: ctrl.signal, cache: 'no-store', headers: headers || {} });
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Hết thời gian chờ GitHub.');
      throw e;
    } finally {
      clearTimeout(t);
    }
  }

  // Bản trên nhánh phát triển: { version, notes, zipUrl, page } hoặc null.
  async function checkBranch() {
    const res = await getWithTimeout(RAW_MANIFEST + '?t=' + Date.now());
    if (!res.ok) throw new Error('GitHub trả lỗi HTTP ' + res.status);
    const xml = await res.text();
    const id = /ExtensionBundleId="([^"]+)"/.exec(xml);
    const v = /ExtensionBundleVersion="([^"]+)"/.exec(xml);
    if (!v || !id || id[1] !== BUNDLE_ID) return null;
    return { version: v[1], notes: '', zipUrl: BRANCH_ZIP, page: BRANCH_PAGE };
  }

  // Bản trên GitHub Releases: { version, notes, zipUrl, page } hoặc null.
  async function checkRelease() {
    const res = await getWithTimeout(API, { Accept: 'application/vnd.github+json' });
    if (res.status === 404) return null; // chưa có bản phát hành nào
    if (!res.ok) throw new Error('GitHub trả lỗi HTTP ' + res.status);
    const rel = await res.json();
    const version = String(rel.tag_name || '').replace(/^v/i, '');
    const asset = (rel.assets || []).find((a) => /^id-booth-cep.*\.zip$/i.test(a.name));
    if (!version || !asset) return null;
    return { version, notes: String(rel.body || '').trim(), zipUrl: asset.browser_download_url, page: rel.html_url || PAGE };
  }

  // Bản mới nhất trong hai nguồn, hoặc null nếu đang dùng bản mới nhất.
  async function check() {
    const found = [];
    let lastErr = null;
    for (const f of [checkBranch, checkRelease]) {
      try { const r = await f(); if (r) found.push(r); } catch (e) { lastErr = e; }
    }
    if (!found.length && lastErr) throw lastErr;
    let best = null;
    for (const r of found) if (!best || newer(r.version, best.version)) best = r;
    if (!best || !newer(best.version, current())) return null;
    return best;
  }

  function run(cmd, args) {
    return new Promise((resolve, reject) => {
      req('child_process').execFile(cmd, args, { windowsHide: true, timeout: 120000 }, (err, so, se) => {
        if (err) reject(new Error((se && String(se).trim()) || err.message));
        else resolve();
      });
    });
  }

  async function unzip(zip, dest) {
    if (os.platform() === 'win32') {
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
        "Expand-Archive -LiteralPath '" + zip.replace(/'/g, "''") + "' -DestinationPath '" + dest.replace(/'/g, "''") + "' -Force"]);
    } else {
      await run('ditto', ['-x', '-k', zip, dest]);
    }
  }

  // Thư mục chứa CSXS/manifest.xml bên trong bản giải nén.
  function findRoot(dir, depth) {
    if (fs.existsSync(path.join(dir, 'CSXS', 'manifest.xml'))) return dir;
    if (depth <= 0) return '';
    for (const n of fs.readdirSync(dir)) {
      const p = path.join(dir, n);
      try { if (fs.statSync(p).isDirectory()) { const r = findRoot(p, depth - 1); if (r) return r; } } catch (e) { /* bỏ qua */ }
    }
    return '';
  }

  function copyTree(src, dst) {
    if (!fs.existsSync(dst)) fs.mkdirSync(dst, { recursive: true });
    for (const n of fs.readdirSync(src)) {
      const s = path.join(src, n), d = path.join(dst, n);
      if (fs.statSync(s).isDirectory()) copyTree(s, d);
      else fs.copyFileSync(s, d);
    }
  }

  // Tải, giải nén, chép đè. Trả về thư mục extension đã cập nhật.
  async function install(info, onProgress) {
    const ext = extensionDir();
    if (!ext) throw new Error('Không tìm được thư mục extension.');
    const work = path.join(os.tmpdir(), 'idbooth', 'update_' + info.version + '_' + Date.now());
    fs.mkdirSync(work, { recursive: true });
    const zip = path.join(work, 'update.zip');
    onProgress && onProgress('Đang tải bản ' + info.version + '…');
    const res = await fetch(info.zipUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error('Tải bản cập nhật lỗi HTTP ' + res.status);
    fs.writeFileSync(zip, req('buffer').Buffer.from(await res.arrayBuffer()));
    onProgress && onProgress('Đang giải nén…');
    const out = path.join(work, 'files');
    fs.mkdirSync(out, { recursive: true });
    await unzip(zip, out);
    const root = findRoot(out, 4);
    if (!root) throw new Error('Bản cập nhật không đúng cấu trúc (thiếu CSXS/manifest.xml).');
    const m = manifestVersion(root);
    if (m.id !== BUNDLE_ID) throw new Error('Bản cập nhật không phải ID Booth (' + m.id + ').');
    onProgress && onProgress('Đang cài bản ' + m.version + '…');
    try {
      copyTree(root, ext);
    } catch (e) {
      throw new Error('Không ghi được vào ' + ext + ' (' + e.message + '). Tải bản mới và chạy install-windows.bat.');
    }
    return ext;
  }

  window.IDBUpdate = { check, install, current, extensionDir, PAGE };
})();
