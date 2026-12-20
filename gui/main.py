"""Ponto de entrada da GUI desktop nativa (Qt 6 / PySide6)."""

from __future__ import annotations

import sys
from pathlib import Path

_GUI_DIR = Path(__file__).resolve().parent
if str(_GUI_DIR) not in sys.path:
    sys.path.insert(0, str(_GUI_DIR))

from PySide6.QtGui import QGuiApplication
from PySide6.QtWidgets import QApplication

from app import APP_ID, APP_NAME, ORG_NAME, __version__
from app.icons import load_app_icon
from app.main_window import MainWindow


def main(argv: list[str] | None = None) -> int:
    args = sys.argv if argv is None else argv
    app = QApplication(args)
    app.setApplicationName(APP_NAME)
    app.setOrganizationName(ORG_NAME)
    app.setApplicationVersion(__version__)
    # Necessário no Linux/Wayland para associar ícone e janela ao arquivo .desktop
    desktop_id = APP_ID
    xdg_apps = Path.home() / ".local" / "share" / "applications"
    if (xdg_apps / "cpm-exporter.desktop").is_file() and not (xdg_apps / f"{APP_ID}.desktop").is_file():
        desktop_id = "cpm-exporter"
    QGuiApplication.setDesktopFileName(desktop_id)

    icon = load_app_icon()
    if not icon.isNull():
        app.setWindowIcon(icon)

    win = MainWindow()

    # Permite passar arquivo(s) .bbmodel como argumento (ex.: "Abrir com..." no gerenciador de arquivos)
    initial_files = [Path(a).resolve() for a in args[1:] if Path(a).is_file() and a.lower().endswith(".bbmodel")]
    if initial_files:
        win.add_files_to_queue(initial_files)

    win.show()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
