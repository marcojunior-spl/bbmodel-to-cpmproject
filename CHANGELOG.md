# Changelog

All notable changes to **bbmodel-to-cpmproject** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- Fixed `DIRECT_PARTS.elytra_right.rot` Z-axis sign in `src/cpm_constants.js` (`+15°` instead of `-15°`, matching `DirectParts.java`) so unrotated `elytra_right` groups export with `rotation.z = 0` instead of `30`, with a regression test verified against the official CPM plugin.

## [1.0.0] - 2026-12-20

### Added
- **Standalone Node.js Exporter (`exportar.js` & `src/`):**
  - Zero-dependency `.bbmodel` to `.cpmproject` converter supporting Blockbench `5.0+` (`groups` separated from `outliner`, non-inverted keyframes) and legacy pre-5.0 formats (nested `outliner` groups, pre-5.0 keyframe inversion, legacy `resolution`, `shade: false` UV mirroring).
  - Full hierarchy conversion: standard vanilla/CPM root parts, `_dup` duplicated roots, rotation subgroups, loose root cubes, `box_uv`, `PerFaceUV` (with CPM `east`/`west` mapping and `up`/`down` `+180°` face rotation), and **UV Decimal Fixer**.
  - Support for CPM metadata and properties: `cpm_glow`, `cpm_recolor`, `cpm_extrude`, `cpm_hidden`, `cpm_dva`, `cpm_copy_transform`, `cpm_hideHeadIfSkull`, `cpm_removeBedOffset`, `cpm_invisGlow`, and `cpm_data` (`scaling`, `left_hand`, `right_hand`, `modelId`, `removeArmorOffset`, `tex.*.anim`, `desc`, `anims`, `item`, `extrude`).
  - Full animation baking across `position`, `rotation`, `scale`, `cpm_visibility`, and `cpm_color` channels with `linear`, `step`, `catmullrom`, and `bezier` interpolations, vanilla poses, `gesture`, `custom_pose`, `value_layer`, `setup`/`finish`, loops (`once`/`hold`/`loop`), and Molang math evaluation with explicit warnings for unsupported expressions.
  - Streaming single-pass PNG validator (`png_validator.js`) with immediate buffer release (no RGBA framebuffer allocation) and streaming ZIP writer (`cpm_writer.js`) with atomic `.tmp` output and peak RSS/`VmHWM` reporting.
  - Structured `--json` output mode (routing `--verbose` logs to `stderr`) and `--validate` strict mode.
- **Cross-Platform Desktop GUI (`gui/`):**
  - Native **Python 3 + PySide6 (Qt 6)** desktop app (no Electron, Chromium, or WebView) compatible with Linux (Wayland & X11) and Windows 10/11.
  - Drag-and-drop file/folder queue, **Projects Folder** default directory setting with quick-open button, per-item and single-file output renaming with Linux/Windows filename validation, and conflict resolution policy (`Ask` with Overwrite/Rename/Skip/Cancel dialog, `Overwrite automatically`, `Rename automatically` with `_1`/`_2` suffixes).
  - **Watch Mode** (500ms debounce tracking file and parent directory for atomic saves), persistent recent projects list (`QStandardPaths`) with 1-click re-export, async `QProcess` execution (`CREATE_NO_WINDOW` on Windows, forced UTF-8), summary metric cards, and tabbed Warnings/Errors + collapsible Full Log panel.
  - Custom vector SVG icon (`gui/assets/cpm_exporter.svg`) with automated `.png` and multi-resolution `.ico` generation (`build/generate_icons.py`).
  - Launchers (`run_gui.sh`, `run_gui.bat`) and Linux desktop entry installer (`install_linux_desktop.sh`).
- **Offline Installers, Packaging & CI (`build/`, `installer/`, `.github/workflows/`):**
  - Zero-dependency Node.js Single Executable Application (SEA) bundler (`build/bundle_sea.js`) and PyInstaller spec (`build/cpm_exporter_gui.spec`) with JS fallback.
  - Linux AppImage (`build/build_linux_appimage.sh`) and Windows portable EXE/ZIP (`build/build_windows.ps1`) packaging scripts.
  - Cross-platform **Qt Installer Framework** (`installer/`) offline installer configs and build scripts (`build/build_installer_linux.sh`, `build/build_installer_windows.ps1`) supporting non-root user-space installs and clean `MaintenanceTool` uninstallation of shortcuts/icons.
  - GitHub Actions workflow (`.github/workflows/build-release.yml`) building and testing natively on `ubuntu-22.04` (`glibc >= 2.35`) and `windows-latest`.
- **Tests & Documentation:**
  - Automated Node.js test suite (`test/run_tests.js`) including live comparison against the official `cpm_plugin.js` (`0.6.28_pre1`), error handling tests, and a 2,000-cube memory benchmark (`test/bench_large.js`).
  - Headless Qt 6 GUI unit/integration test suite (`gui/tests/test_gui_core.py`) and technical plugin flow breakdown (`ANALISE.md`).
