#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_ID="cpm-exporter-gui"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_SVG_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
ICON_PNG_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/256x256/apps"
DESKTOP_FILE="$APPS_DIR/$APP_ID.desktop"

chmod +x "$ROOT_DIR/run_gui.sh"

# Garante que os ícones PNG/ICO existem usando o Python do .venv ou do sistema
PY_BIN="$ROOT_DIR/gui/.venv/bin/python"
if [ ! -x "$PY_BIN" ]; then
  PY_BIN="$(command -v python3 || true)"
fi

if [ -n "$PY_BIN" ] && "$PY_BIN" -c "import PySide6" >/dev/null 2>&1; then
  QT_QPA_PLATFORM=offscreen "$PY_BIN" "$ROOT_DIR/build/generate_icons.py"
fi

mkdir -p "$APPS_DIR" "$ICON_SVG_DIR" "$ICON_PNG_DIR"

cp "$ROOT_DIR/gui/assets/cpm_exporter.svg" "$ICON_SVG_DIR/$APP_ID.svg"
if [ -f "$ROOT_DIR/gui/assets/cpm_exporter.png" ]; then
  cp "$ROOT_DIR/gui/assets/cpm_exporter.png" "$ICON_PNG_DIR/$APP_ID.png"
fi

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=CPM Exporter
GenericName=Blockbench to CPM Converter
Comment=Exportador nativo de modelos .bbmodel para .cpmproject
Exec="$ROOT_DIR/run_gui.sh" %F
Path=$ROOT_DIR
Icon=$APP_ID
Terminal=false
Categories=Graphics;3DGraphics;Utility;
Keywords=blockbench;bbmodel;cpm;cpmproject;minecraft;
StartupNotify=true
StartupWMClass=$APP_ID
EOF

chmod 644 "$DESKTOP_FILE"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor" || true
fi

echo "Atalho instalado com sucesso em: $DESKTOP_FILE"
echo "Ícone SVG instalado em: $ICON_SVG_DIR/$APP_ID.svg"
