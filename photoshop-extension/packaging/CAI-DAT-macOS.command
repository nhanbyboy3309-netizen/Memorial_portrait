#!/bin/bash
# Cài extension "Memorial AI" cho Photoshop (2019 - 2025+) trên macOS.
# Nhấp đúp file này (lần đầu: chuột phải › Open nếu macOS chặn).
cd "$(dirname "$0")" || exit 1
SRC="$PWD/com.memorialportrait.airestore"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/com.memorialportrait.airestore"

if [ ! -f "$SRC/CSXS/manifest.xml" ]; then
  echo "[LỖI] Không thấy thư mục com.memorialportrait.airestore cạnh file này. Hãy giải nén file .zip trước."
  read -r -p "Nhấn Enter để đóng..." _
  exit 1
fi

echo "Đang cài Memorial AI vào: $DEST"
# Cho phép extension chưa ký chạy (CSXS.9 = PS 2019 ... CSXS.12 = PS 2025)
for v in 9 10 11 12; do defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1; done
rm -rf "$DEST"
mkdir -p "$DEST"
cp -R "$SRC/." "$DEST/"
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true

echo
echo "Xong!"
echo " 1. Tắt hẳn Photoshop (⌘Q) rồi mở lại."
echo " 2. Vào menu: Window › Extensions (Legacy) › Memorial AI"
read -r -p "Nhấn Enter để đóng..." _
