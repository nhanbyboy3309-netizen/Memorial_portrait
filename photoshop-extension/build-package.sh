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

# Nội dung extension (chỉ những file Photoshop cần)
cp -R "$HERE/CSXS" "$HERE/host" "$HERE/css" "$HERE/js" "$HERE/index.html" "$HERE/.debug" "$EXT/"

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
