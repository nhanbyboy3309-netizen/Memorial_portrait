// Auto-update for the Memorial AI panel.
//
// The update channel is a small JSON file (release/update.json, written by build-package.sh):
//   { "version": "1.3.0", "url": "<zip>", "sha256": "<hex>", "size": 12345, "notes": "..." }
// The panel checks it on start (and every few hours). When a newer version exists it offers
// "Cập nhật ngay": the zip is downloaded with CEP's Node.js, verified (sha256, manifest
// version) and its extension folder is written over the installed one. Photoshop then loads
// the new version on its next start (or after "Tải lại panel" for panel-only changes).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require);
  else root.MemorialUpdater = factory((root.cep_node && root.cep_node.require) || (typeof require === 'function' ? require : null));
})(typeof window !== 'undefined' ? window : this, function (nodeRequire) {
  'use strict';

  const EXT_FOLDER = 'com.memorialportrait.airestore';

  function mod(name) {
    if (!nodeRequire) throw new Error('Cần Node.js của CEP để cập nhật.');
    return nodeRequire(name);
  }

  function rmrf(target) {
    const fs = mod('fs'), pathLib = mod('path');
    if (fs.rmSync) { fs.rmSync(target, { recursive: true, force: true }); return; }
    if (!fs.existsSync(target)) return;
    if (fs.lstatSync(target).isDirectory()) {
      fs.readdirSync(target).forEach((n) => rmrf(pathLib.join(target, n)));
      fs.rmdirSync(target);
    } else fs.unlinkSync(target);
  }

  // "1.10.0" > "1.9.3"
  function compareVersions(a, b) {
    const pa = String(a || '0').split('.').map((x) => parseInt(x, 10) || 0);
    const pb = String(b || '0').split('.').map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  // GET with redirects → Buffer.
  function download(url, depth) {
    depth = depth || 0;
    return new Promise((resolve, reject) => {
      const lib = mod(/^https:/i.test(url) ? 'https' : 'http');
      const sep = url.indexOf('?') >= 0 ? '&' : '?';
      const req = lib.get(depth ? url : url + sep + '_t=' + Date.now(), { headers: { 'User-Agent': 'MemorialAI-Updater', 'Cache-Control': 'no-cache' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 5) {
          res.resume();
          resolve(download(new URL(res.headers.location, url).href, depth + 1));
          return;
        }
        if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.setTimeout(60000, () => req.destroy(new Error('Hết thời gian chờ tải')));
    });
  }

  // Minimal ZIP reader (stored / deflate entries, no zip64) → [{ name, data }].
  function readZip(buf) {
    const zlib = mod('zlib');
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('File cập nhật không phải zip hợp lệ.');
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    const entries = [];
    for (let n = 0; n < count; n++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('File cập nhật bị hỏng.');
      const method = buf.readUInt16LE(p + 10);
      const csize = buf.readUInt32LE(p + 20);
      const usize = buf.readUInt32LE(p + 24);
      const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
      const local = buf.readUInt32LE(p + 42);
      const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
      p += 46 + nlen + elen + clen;
      if (name.endsWith('/')) continue;
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const raw = buf.slice(start, start + csize);
      const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : null;
      if (!data || data.length !== usize) throw new Error(`Không giải nén được "${name}".`);
      entries.push({ name, data });
    }
    return entries;
  }

  // Folder this extension runs from (CEP system path), as a plain file-system path.
  function extensionDir() {
    const cep = typeof window !== 'undefined' && window.__adobe_cep__;
    if (!cep || !cep.getSystemPath) throw new Error('Không xác định được thư mục extension.');
    let p = decodeURI(cep.getSystemPath('extension'));
    p = mod('os').platform() === 'win32' ? p.replace(/^file:\/\/\//, '') : p.replace(/^file:\/\//, '');
    return p;
  }

  function installedVersion(extDir) {
    const fs = mod('fs');
    const xml = fs.readFileSync(mod('path').join(extDir, 'CSXS', 'manifest.xml'), 'utf8');
    const m = /ExtensionBundleVersion="([^"]+)"/.exec(xml);
    return m ? m[1] : '0.0.0';
  }

  // → { available, current, latest: {version, url, sha256, notes} }
  async function check(updateUrl, currentVersion) {
    const info = JSON.parse((await download(updateUrl)).toString('utf8'));
    if (!info || !info.version || !info.url) throw new Error('Thông tin cập nhật không hợp lệ.');
    return { available: compareVersions(info.version, currentVersion) > 0, current: currentVersion, latest: info };
  }

  // Downloads, verifies and writes the new version over extDir. Returns the installed version.
  async function install(latest, extDir, onProgress) {
    const fs = mod('fs'), pathLib = mod('path'), crypto = mod('crypto');
    if (onProgress) onProgress(`Đang tải bản ${latest.version}...`);
    const zip = await download(latest.url);
    if (latest.sha256) {
      const sum = crypto.createHash('sha256').update(zip).digest('hex');
      if (sum !== String(latest.sha256).toLowerCase()) throw new Error('File tải về không khớp mã kiểm tra (sha256). Thử lại sau.');
    }
    if (onProgress) onProgress('Đang giải nén...');
    const files = [];
    readZip(zip).forEach((e) => {
      const parts = e.name.split('/');
      const i = parts.indexOf(EXT_FOLDER);
      if (i < 0 || i === parts.length - 1) return;
      const rel = parts.slice(i + 1);
      if (rel.some((s) => !s || s === '..' || s === '.')) throw new Error(`Đường dẫn không hợp lệ trong gói: ${e.name}`);
      files.push({ rel, data: e.data });
    });
    const manifest = files.find((f) => f.rel.join('/') === 'CSXS/manifest.xml');
    if (!manifest) throw new Error('Gói cập nhật thiếu CSXS/manifest.xml.');
    const m = /ExtensionBundleVersion="([^"]+)"/.exec(manifest.data.toString('utf8'));
    if (!m || m[1] !== latest.version) throw new Error('Phiên bản trong gói không khớp thông tin cập nhật.');

    if (onProgress) onProgress('Đang cài bản mới...');
    // Write to a staging folder first, then copy over the installed files.
    const staging = extDir + '.update';
    rmrf(staging);
    files.forEach((f) => {
      const dest = pathLib.join(staging, ...f.rel);
      fs.mkdirSync(pathLib.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.data);
    });
    try {
      files.forEach((f) => {
        const dest = pathLib.join(extDir, ...f.rel);
        fs.mkdirSync(pathLib.dirname(dest), { recursive: true });
        fs.copyFileSync(pathLib.join(staging, ...f.rel), dest);
      });
    } catch (e) {
      throw new Error(`Không ghi được vào thư mục extension (${e.code || e.message}). Hãy tải gói cài mới và chạy CAI-DAT.`);
    } finally {
      rmrf(staging);
    }
    return latest.version;
  }

  return { compareVersions, download, readZip, extensionDir, installedVersion, check, install };
});
