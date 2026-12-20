"""Script auxiliar para gerar os ícones raster (.png e .ico) a partir do SVG."""

from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GUI_DIR = ROOT / "gui"
if str(GUI_DIR) not in sys.path:
    sys.path.insert(0, str(GUI_DIR))

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PySide6.QtGui import QGuiApplication  # noqa: E402
from app.icons import ensure_raster_icons  # noqa: E402


def main() -> int:
    _app = QGuiApplication(sys.argv)
    png_out, ico_out = ensure_raster_icons(GUI_DIR / "assets")
    print(f"Ícones gerados: {png_out} e {ico_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
