#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$ROOT_DIR/gui/.venv"
REQ_FILE="$ROOT_DIR/gui/requirements.txt"

if [ ! -x "$VENV_DIR/bin/python" ]; then
  echo "[CPM Exporter] Criando ambiente virtual em $VENV_DIR..."
  python3 -m venv "$VENV_DIR"
  if command -v uv >/dev/null 2>&1; then
    uv pip install --python "$VENV_DIR/bin/python" -r "$REQ_FILE"
  else
    "$VENV_DIR/bin/pip" install --upgrade pip
    "$VENV_DIR/bin/pip" install -r "$REQ_FILE"
  fi
fi

if ! "$VENV_DIR/bin/python" -c "import PySide6" >/dev/null 2>&1; then
  echo "[CPM Exporter] Instalando dependências PySide6 no .venv..."
  if command -v uv >/dev/null 2>&1; then
    uv pip install --python "$VENV_DIR/bin/python" -r "$REQ_FILE"
  else
    "$VENV_DIR/bin/pip" install -r "$REQ_FILE"
  fi
fi

exec "$VENV_DIR/bin/python" "$ROOT_DIR/gui/main.py" "$@"
