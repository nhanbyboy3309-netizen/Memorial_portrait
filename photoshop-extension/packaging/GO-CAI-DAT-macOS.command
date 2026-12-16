#!/bin/bash
# Gỡ bỏ extension "Memorial AI" khỏi Photoshop.
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/com.memorialportrait.airestore"
if [ -d "$DEST" ]; then rm -rf "$DEST"; echo "Đã gỡ Memorial AI. Khởi động lại Photoshop."; else echo "Memorial AI chưa được cài."; fi
read -r -p "Nhấn Enter để đóng..." _
