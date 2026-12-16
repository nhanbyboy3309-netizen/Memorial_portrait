#!/bin/bash
# Đóng gói extension Memorial AI thành file .zip cài đặt nhanh:
#   release/MemorialAI-Photoshop-v<version>.zip
# Chạy: npm run package:ps   (hoặc bash photoshop-extension/build-package.sh)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
VERSION="$(sed -n 's/.*ExtensionBundleVersion="\([^"]*\)".*/\1/p' "$HERE/CSXS/manifest.xml" | head -1)"
NAME="MemorialAI-Photoshop-v$VERSION"
OUT_DIR="$ROOT/release"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

PKG="$STAGE/$NAME"
EXT="$PKG/com.memorialportrait.airestore"
mkdir -p "$EXT"

# Danh sách tuỳ chọn mặc định (trang phục, màu môi...) lấy từ cấu hình của app Memorial
if [ -d "$ROOT/node_modules/tsx" ]; then
  (cd "$ROOT" && npx --no-install tsx photoshop-extension/tools/gen-defaults.ts >/dev/null)
fi

# Nội dung extension (chỉ những file Photoshop cần)
cp -R "$HERE/CSXS" "$HERE/host" "$HERE/css" "$HERE/js" "$HERE/icons" "$HERE/index.html" "$HERE/.debug" "$EXT/"

# Cấu hình kết nối cài sẵn: biến môi trường (nếu có) ghi đè giá trị trong js/config.js
#   MEMORIAL_SERVER_URL=https://... PS_EXTENSION_TOKEN=... MEMORIAL_SCRIPT_URL=... npm run package:ps
node - "$EXT/js/config.js" <<'NODE'
const fs = require('fs');
const file = process.argv[2];
const sandbox = { window: {} };
new Function('window', fs.readFileSync(file, 'utf8'))(sandbox.window);
const cfg = Object.assign({}, sandbox.window.MEMORIAL_CONFIG);
const env = { serverUrl: 'MEMORIAL_SERVER_URL', accessToken: 'PS_EXTENSION_TOKEN', scriptUrl: 'MEMORIAL_SCRIPT_URL' };
let changed = false;
for (const [key, name] of Object.entries(env)) {
  if (process.env[name]) { cfg[key] = process.env[name].trim(); changed = true; }
}
if (changed) {
  fs.writeFileSync(file, '// Cấu hình kết nối cài sẵn (tạo khi đóng gói).\nwindow.MEMORIAL_CONFIG = ' + JSON.stringify(cfg, null, 2) + ';\n');
}
if (!cfg.serverUrl) console.warn('CẢNH BÁO: chưa có địa chỉ máy chủ Memorial (js/config.js hoặc MEMORIAL_SERVER_URL).');
else console.log('Máy chủ Memorial cài sẵn: ' + cfg.serverUrl);
NODE

# Trình cài đặt + hướng dẫn
to_crlf() { sed 's/\r$//; s/$/\r/' "$1" > "$2"; }
for f in CAI-DAT-Windows.bat GO-CAI-DAT-Windows.bat TAO-FILE-ZXP-Windows.bat; do
  to_crlf "$HERE/packaging/$f" "$PKG/$f"
done
for f in CAI-DAT-macOS.command GO-CAI-DAT-macOS.command; do
  sed 's/\r$//' "$HERE/packaging/$f" > "$PKG/$f"
  chmod 755 "$PKG/$f"
done
# Hướng dẫn: UTF-8 có BOM + CRLF để Notepad (Windows) hiển thị đúng tiếng Việt
{ printf '\xef\xbb\xbf'; sed "s/__VERSION__/$VERSION/" "$HERE/packaging/HUONG-DAN-CAI-DAT.txt" | sed 's/\r$//; s/$/\r/'; } > "$PKG/HUONG-DAN-CAI-DAT.txt"

# Thời gian cố định để file zip ổn định giữa các lần build
find "$PKG" -exec touch -h -t 202601010000 {} +

mkdir -p "$OUT_DIR"
rm -f "$OUT_DIR/$NAME.zip"
(cd "$STAGE" && find "$NAME" | LC_ALL=C sort | zip -q -X -9 "$OUT_DIR/$NAME.zip" -@)
echo "Đã tạo: release/$NAME.zip ($(du -h "$OUT_DIR/$NAME.zip" | cut -f1))"

# Kênh cập nhật tự động: release/update.json (panel đọc từ nhánh main trên GitHub)
UPDATE_BASE="${MEMORIAL_UPDATE_BASE:-https://raw.githubusercontent.com/nhanbyboy3309-netizen/Memorial_portrait/main/release}"
node - "$OUT_DIR/$NAME.zip" "$VERSION" "$UPDATE_BASE/$NAME.zip" "$HERE/CHANGELOG.md" "$OUT_DIR/update.json" <<'NODE'
const fs = require('fs'), crypto = require('crypto');
const [zip, version, url, changelog, out] = process.argv.slice(2);
const buf = fs.readFileSync(zip);
let notes = '';
if (fs.existsSync(changelog)) {
  const text = fs.readFileSync(changelog, 'utf8');
  const start = text.indexOf('## ' + version + '\n');
  if (start >= 0) {
    const rest = text.slice(start + version.length + 4);
    const end = rest.search(/^## /m);
    notes = (end >= 0 ? rest.slice(0, end) : rest).trim();
  }
}
const info = { version, url, sha256: crypto.createHash('sha256').update(buf).digest('hex'), size: buf.length, notes };
fs.writeFileSync(out, JSON.stringify(info, null, 2) + '\n');
console.log('Đã tạo: release/update.json (v' + version + ')');
NODE
