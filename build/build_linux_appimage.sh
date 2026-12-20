#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="$ROOT_DIR/build"
BIN_DIR="$BUILD_DIR/bin"
DIST_DIR="$ROOT_DIR/dist"
WORK_DIR="$BUILD_DIR/pyinstaller-work"
APPDIR="$BUILD_DIR/AppDir"

PY_BIN="${PYTHON_BIN:-$ROOT_DIR/gui/.venv/bin/python}"
if [ ! -x "$PY_BIN" ]; then
  PY_BIN="$(command -v python3)"
fi

echo "=== 1. Gerando bundle Node SEA e executável cpm-exporter ==="
mkdir -p "$BIN_DIR" "$DIST_DIR"
node "$BUILD_DIR/bundle_sea.js"
node --experimental-sea-config "$BUILD_DIR/dist-sea/sea-config.json"

NODE_BIN="$(command -v node)"
SEA_OUT="$BIN_DIR/cpm-exporter"
cp "$NODE_BIN" "$SEA_OUT"
chmod +x "$SEA_OUT"

if command -v npx >/dev/null 2>&1; then
  npx --yes postject "$SEA_OUT" NODE_SEA_BLOB "$BUILD_DIR/dist-sea/sea-prep.blob" \
    --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
else
  echo "[AVISO] npx/postject indisponível; removendo cpm-exporter incompleto para usar fallback exportar.js + src/."
  rm -f "$SEA_OUT"
fi

echo "=== 2. Gerando ícones raster (.png / .ico) ==="
QT_QPA_PLATFORM=offscreen "$PY_BIN" "$BUILD_DIR/generate_icons.py"

echo "=== 3. Empacotando GUI com PyInstaller (onedir) ==="
rm -rf "$APPDIR" "$DIST_DIR/CPMExporterGUI"
PYINSTALLER_ONEFILE=0 "$PY_BIN" -m PyInstaller \
  --noconfirm --clean \
  --distpath "$DIST_DIR" \
  --workpath "$WORK_DIR" \
  "$BUILD_DIR/cpm_exporter_gui.spec"

echo "=== 4. Montando AppDir e AppImage x86_64 ==="
mkdir -p "$APPDIR/usr/bin" "$APPDIR/usr/share/applications" \
  "$APPDIR/usr/share/icons/hicolor/scalable/apps" \
  "$APPDIR/usr/share/icons/hicolor/256x256/apps"

cp -a "$DIST_DIR/CPMExporterGUI/." "$APPDIR/usr/bin/"
cp "$ROOT_DIR/gui/assets/cpm_exporter.svg" "$APPDIR/cpm-exporter-gui.svg"
cp "$ROOT_DIR/gui/assets/cpm_exporter.svg" "$APPDIR/usr/share/icons/hicolor/scalable/apps/cpm-exporter-gui.svg"
if [ -f "$ROOT_DIR/gui/assets/cpm_exporter.png" ]; then
  cp "$ROOT_DIR/gui/assets/cpm_exporter.png" "$APPDIR/cpm-exporter-gui.png"
  cp "$ROOT_DIR/gui/assets/cpm_exporter.png" "$APPDIR/.DirIcon"
  cp "$ROOT_DIR/gui/assets/cpm_exporter.png" "$APPDIR/usr/share/icons/hicolor/256x256/apps/cpm-exporter-gui.png"
fi

cat > "$APPDIR/cpm-exporter-gui.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Version=1.0
Name=CPM Exporter
GenericName=Blockbench to CPM Converter
Comment=Exportador nativo de modelos .bbmodel para .cpmproject
Exec=CPMExporterGUI %F
Icon=cpm-exporter-gui
Terminal=false
Categories=Graphics;3DGraphics;Utility;
StartupNotify=true
StartupWMClass=cpm-exporter-gui
EOF
cp "$APPDIR/cpm-exporter-gui.desktop" "$APPDIR/usr/share/applications/cpm-exporter-gui.desktop"

cat > "$APPDIR/AppRun" <<'EOF'
#!/usr/bin/env bash
SELF_DIR="$(dirname "$(readlink -f "$0")")"
export PATH="$SELF_DIR/usr/bin:$PATH"
exec "$SELF_DIR/usr/bin/CPMExporterGUI" "$@"
EOF
chmod +x "$APPDIR/AppRun"

APPIMAGETOOL="${APPIMAGETOOL_BIN:-$(command -v appimagetool || true)}"
if [ -z "$APPIMAGETOOL" ]; then
  APPIMAGETOOL="$BUILD_DIR/appimagetool-x86_64.AppImage"
  if [ ! -x "$APPIMAGETOOL" ]; then
    echo "=== Baixando appimagetool-x86_64.AppImage ==="
    curl -fsSL -o "$APPIMAGETOOL" \
      "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage"
    chmod +x "$APPIMAGETOOL"
  fi
fi

ARCH=x86_64 "$APPIMAGETOOL" --appimage-extract-and-run "$APPDIR" "$DIST_DIR/CPMExporterGUI-x86_64.AppImage"
echo "AppImage gerado com sucesso: $DIST_DIR/CPMExporterGUI-x86_64.AppImage"
