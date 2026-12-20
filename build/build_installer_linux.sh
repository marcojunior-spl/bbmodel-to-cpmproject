#!/usr/bin/env bash
set -euo pipefail

STAGE_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --stage-only) STAGE_ONLY=1 ;;
  esac
done

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="$ROOT_DIR/build"
BIN_DIR="$BUILD_DIR/bin"
DIST_DIR="$ROOT_DIR/dist"
WORK_DIR="$BUILD_DIR/pyinstaller-work"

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
  echo "[AVISO] npx/postject indisponível; removendo binário SEA incompleto para usar fallback exportar.js + src/."
  rm -f "$SEA_OUT"
fi

echo "=== 2. Gerando ícones raster (.png / .ico) ==="
QT_QPA_PLATFORM=offscreen "$PY_BIN" "$BUILD_DIR/generate_icons.py"

echo "=== 3. Empacotando GUI com PyInstaller (onedir) ==="
rm -rf "$DIST_DIR/CPMExporterGUI"
PYINSTALLER_ONEFILE=0 "$PY_BIN" -m PyInstaller \
  --noconfirm --clean \
  --distpath "$DIST_DIR" \
  --workpath "$WORK_DIR" \
  "$BUILD_DIR/cpm_exporter_gui.spec"

echo "=== 4. Preparando staging limpo do Qt IFW ==="
"$PY_BIN" "$BUILD_DIR/stage_installer.py" \
  --os linux \
  --payload "$DIST_DIR/CPMExporterGUI"

STAGING_DIR="$BUILD_DIR/installer-staging"
OUT_RUN="$DIST_DIR/CPMExporter-Setup-linux-x86_64.run"

if [ "$STAGE_ONLY" -eq 1 ]; then
  echo "Modo --stage-only concluído. Staging em: $STAGING_DIR"
  exit 0
fi

BINARYCREATOR="${BINARYCREATOR_BIN:-$(command -v binarycreator || true)}"
if [ -z "$BINARYCREATOR" ]; then
  echo "[ERRO] 'binarycreator' (Qt Installer Framework) não encontrado no PATH." >&2
  echo "Instale via Qt IFW / aqtinstall (aqt install-tool linux desktop tools_ifw) ou defina BINARYCREATOR_BIN." >&2
  exit 1
fi

echo "=== 5. Gerando instalador offline (.run) com binarycreator ==="
rm -f "$OUT_RUN"
"$BINARYCREATOR" --offline-only \
  -c "$STAGING_DIR/config/config.xml" \
  -p "$STAGING_DIR/packages" \
  "$OUT_RUN"
chmod +x "$OUT_RUN"

echo "Instalador offline Linux gerado: $OUT_RUN"
