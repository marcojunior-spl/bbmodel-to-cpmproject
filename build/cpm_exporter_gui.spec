# -*- mode: python ; coding: utf-8 -*-
"""
Spec universal do PyInstaller para empacotar a GUI nativa (Linux AppImage / Windows EXE).
Use `PYINSTALLER_ONEFILE=1` para gerar executável único (recomendado no Windows),
ou o padrão `PYINSTALLER_ONEFILE=0` (`onedir`) para montar AppDir/AppImage no Linux.
"""

import os
import sys
from pathlib import Path

SPEC_DIR = Path(SPECPATH).resolve()
ROOT_DIR = SPEC_DIR.parent
GUI_DIR = ROOT_DIR / "gui"
ASSETS_DIR = GUI_DIR / "assets"
BUILD_BIN_DIR = SPEC_DIR / "bin"

is_windows = sys.platform == "win32"
onefile_mode = os.environ.get("PYINSTALLER_ONEFILE", "1" if is_windows else "0") == "1"

datas = [
    (str(ASSETS_DIR / "cpm_exporter.svg"), "gui/assets"),
]
for extra_icon in ("cpm_exporter.png", "cpm_exporter.ico"):
    icon_file = ASSETS_DIR / extra_icon
    if icon_file.is_file():
        datas.append((str(icon_file), "gui/assets"))

binaries = []
sea_name = "cpm-exporter.exe" if is_windows else "cpm-exporter"
sea_bin = BUILD_BIN_DIR / sea_name
if sea_bin.is_file():
    # Colocado em bin/ para ser localizado prioritariamente por engine.locate_engine()
    binaries.append((str(sea_bin), "bin"))
else:
    # Fallback documentado caso o build seja feito sem SEA (usa exportar.js + src/ com Node instalado)
    datas.append((str(ROOT_DIR / "exportar.js"), "engine"))
    datas.append((str(ROOT_DIR / "src"), "engine/src"))

icon_path = None
if is_windows and (ASSETS_DIR / "cpm_exporter.ico").is_file():
    icon_path = str(ASSETS_DIR / "cpm_exporter.ico")
elif (ASSETS_DIR / "cpm_exporter.png").is_file():
    icon_path = str(ASSETS_DIR / "cpm_exporter.png")

a = Analysis(
    [str(GUI_DIR / "main.py")],
    pathex=[str(GUI_DIR)],
    binaries=binaries,
    datas=datas,
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "unittest", "test"],
    noarchive=False,
)
pyz = PYZ(a.pure)

if onefile_mode:
    exe = EXE(
        pyz,
        a.scripts,
        a.binaries,
        a.datas,
        [],
        name="CPMExporterGUI",
        debug=False,
        bootloader_ignore_signals=False,
        strip=False,
        upx=False,
        console=False,
        disable_windowed_traceback=False,
        argv_emulation=False,
        target_arch=None,
        codesign_identity=None,
        entitlements_file=None,
        icon=icon_path,
    )
else:
    exe = EXE(
        pyz,
        a.scripts,
        [],
        exclude_binaries=True,
        name="CPMExporterGUI",
        debug=False,
        bootloader_ignore_signals=False,
        strip=False,
        upx=False,
        console=False,
        disable_windowed_traceback=False,
        argv_emulation=False,
        target_arch=None,
        codesign_identity=None,
        entitlements_file=None,
        icon=icon_path,
    )
    coll = COLLECT(
        exe,
        a.binaries,
        a.datas,
        strip=False,
        upx=False,
        name="CPMExporterGUI",
    )
