#!/bin/bash
# Cài extension Memorial AI cho Photoshop (CEP) trên macOS.
set -e
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/com.memorialportrait.airestore"
echo "Đang cài Memorial AI vào: $DEST"
# Cho phép extension chưa ký (unsigned) chạy trong Photoshop CC 2019 - 2024+
for v in 9 10 11 12; do defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1; done
rm -rf "$DEST"
mkdir -p "$DEST"
cp -R "$SRC/." "$DEST/"
echo "Xong! Khởi động lại Photoshop, rồi mở: Window › Extensions (Legacy) › Memorial AI"
