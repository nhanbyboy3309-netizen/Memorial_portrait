#!/bin/bash
# ID Booth (CEP) - installer for Photoshop on macOS. Double-click to run.
set -e
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/com.idphotobooth.booth.cep"
rm -rf "$DEST" "$HOME/Library/Application Support/Adobe/CEP/extensions/com.memorialportrait.idbooth.cep"
mkdir -p "$DEST"
cp -R "$SRC/CSXS" "$SRC/jsx" "$SRC/js" "$SRC/icons" "$SRC/index.html" "$SRC/styles.css" "$SRC/camera.html" "$SRC/camera.css" "$DEST/"
for v in 9 10 11 12; do defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1; done
echo "Done. Restart Photoshop, then open: Window > Extensions (legacy) > ID Booth"
