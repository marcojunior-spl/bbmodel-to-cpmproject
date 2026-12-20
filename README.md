# `.bbmodel` to `.cpmproject` Exporter (Standalone CLI & Native Qt 6 GUI)

A lightweight, standalone converter from **Blockbench** (`.bbmodel`) to **Customizable Player Models** (`.cpmproject`) without launching Blockbench, Electron, a browser, or a GPU.

Built to export large models on 16 GB laptops using minimal RAM and time while faithfully following the official CPM plugin conversion logic (`tom5454/CustomPlayerModels`, `master` branch, version `0.6.28a` / `0.6.28_pre1`), paired with a native **Python 3 + PySide6 (Qt 6)** desktop interface for Linux (Wayland & X11) and Windows 10/11.

---

## CLI Installation & Requirements

- **Node.js `>= 18.0.0`** (tested on Node.js `v24.19.0`).
- **Zero external npm dependencies**: the entire Node.js pipeline (`.bbmodel` parsing, streaming PNG/CRC32 validation, Molang evaluator, CPM conversion, and streaming ZIP output via `zlib.createDeflateRaw`) relies solely on built-in Node.js modules (`fs`, `path`, `zlib`, `perf_hooks`).

```bash
git clone https://github.com/marcojunior-spl/bbmodel-to-cpmproject.git
cd bbmodel-to-cpmproject
node exportar.js --help
```

Optionally, install the `bb2cpm` binary defined in `package.json`:

```bash
npm link
bb2cpm input.bbmodel output.cpmproject
```

---

## CLI Usage

```bash
node exportar.js <input.bbmodel> [output] [options]
```

### Arguments
- `input.bbmodel`: path to the Blockbench `.bbmodel` file.
- `output`: destination `.cpmproject` path or filename *(optional; defaults to `<input>.cpmproject`)*. If it points to an existing directory, `<input>.cpmproject` is written inside it.

### Options
- `-o, --out-dir <dir>`: output directory (combined with `output` filename or `<input>.cpmproject`).
- `-v, --verbose`: verbose mode — prints pipeline steps, element/texture/animation stats, and all warnings.
- `--validate` (or `--strict`): strict validation mode — fails with exit code `1` on any warning (unsupported elements like `mesh`, unknown Molang expressions, mismatched textures, etc.).
- `--json`: emits structured JSON output on `stdout` (redirecting `--verbose` logs to `stderr`), used by the desktop GUI and automation scripts.
- `-h, --help`: prints CLI help.

### Examples

```bash
# Simple export (writes model.cpmproject next to model.bbmodel)
node exportar.js model.bbmodel

# Explicit output path and verbose logs
node exportar.js character.bbmodel ./build/character.cpmproject -v

# Fixed output folder and strict validation
node exportar.js character.bbmodel -o ./exports --validate
```

After each successful export, the CLI prints a summary of groups/cubes/textures/animations, **total elapsed time**, and **peak physical memory (`RSS` / `VmHWM` on Linux)**.

---

## Project Architecture

- [exportar.js](exportar.js): CLI entrypoint, argument/path resolution, pipeline orchestration, timing, and peak memory reporting.
- [src/bbmodel_reader.js](src/bbmodel_reader.js): `.bbmodel` reader and validator (Blockbench `5.0+` and pre-5.0 compatibility), base64/disk texture resolution (including pre-4.10 relative-path fallback), and outliner/animation tree builder.
- [src/bb_shim.js](src/bb_shim.js): minimal Blockbench compatibility shim (`compareVersions`, `applyBbmodelCompatibility`, `BBGroup`, `BBCube`, `interpolateChannel` for `linear`/`step`/`catmullrom`/`bezier`, `interpolateVisible`).
- [src/molang.js](src/molang.js): pre-5.0 expression inversion (`invertMolang`) and recursive-descent Molang evaluator (`evalMolang`) with degree-based trig (`math.sin`, `math.cos`, `math.tan`, etc.), `query.anim_time`/`q.anim_time`, `this`, ternaries, and explicit warning callbacks for unsupported expressions.
- [src/png_validator.js](src/png_validator.js): streaming PNG validator (`zlib.createInflate()`) checking signature, `IHDR`, max dimensions (`<= 8192x8192`), chunk CRC32s, `IEND`, and `IDAT` inflation without allocating an RGBA pixel framebuffer.
- [src/cpm_constants.js](src/cpm_constants.js): CPM enums, override tables (`PlayerPartValues`, `RootModelValues`, `TextureSheetType`, `ItemSlot`, `ScalingOptions`, `VanillaPose`, `AnimationType`), and rounding helpers.
- [src/cpm_converter.js](src/cpm_converter.js): faithful implementation of `BlockbenchExport.java`, `ProjectData.java`, `CubeData.java`, `GroupData.java`, and `ProjectIO.java`.
- [src/cpm_writer.js](src/cpm_writer.js): streaming ZIP writer (`zlib.createDeflateRaw` level 9, incremental CRC32, data descriptors, atomic `.tmp` rename).
- [ANALISE.md](ANALISE.md): detailed step-by-step analysis (in Portuguese) of the official `cpm_plugin.js` flow, Blockbench APIs, and `.cpmproject` internal schema.
- **Desktop GUI (`gui/`):**
  - [gui/main.py](gui/main.py) & [gui/app/main_window.py](gui/app/main_window.py): native Qt 6 (`PySide6`) interface with drag-and-drop queue, **Projects Folder** default input directory, per-item & single-file output renaming, conflict policy selector (`Ask` / `Overwrite` / `Rename`), Watch Mode (500ms debounce), 1-click recent re-export, summary cards, and Warnings/Errors/collapsible Log panels.
  - [gui/app/engine.py](gui/app/engine.py): automatic engine resolution (`bundled binary` → `node on PATH` → `custom path`), cross-platform path validation, incremental conflict naming (`_1`, `_2`...), and `--json` output parser.
  - [gui/app/runner.py](gui/app/runner.py): async `QProcess` batch runner (forced UTF-8 and Windows `CREATE_NO_WINDOW`) + `WatchDebouncer`.
  - [gui/app/config.py](gui/app/config.py): OS-standard preferences and recents persistence via `QStandardPaths` (`~/.config` on Linux, `%APPDATA%` on Windows).
- **Offline Installers (`installer/`):**
  - [installer/config/config.xml](installer/config/config.xml) & [installer/config/controlscript.qs](installer/config/controlscript.qs): non-admin Qt Installer Framework configuration (`~/Applications/CPMExporter` on Linux, `%LOCALAPPDATA%\CPMExporter` on Windows).
  - [installer/packages/com.cpmexporter.app/meta/package.xml](installer/packages/com.cpmexporter.app/meta/package.xml) & [installscript.qs](installer/packages/com.cpmexporter.app/meta/installscript.qs): managed `MaintenanceTool` registration/uninstallation of shortcuts and icons (`.desktop` + PNG on Linux; Start Menu + optional Desktop shortcut on Windows).

---

## Native Desktop GUI (Linux & Windows)

The desktop GUI uses **Python 3 + PySide6 (Qt 6)** — no Electron, Chromium, or WebView — reusing the validated Node.js conversion engine (`exportar.js` + `src/`).

Key UI features:
- **Projects Folder:** persisted default `.bbmodel` directory in `AppConfigStore` with **Select...** and quick **Open** buttons. Both `Add file(s)...` and `Add folder...` open directly in this folder.
- **Output Renaming:** **Rename output...** button, double-click, or right-click context menu per queued item (plus a synchronized single-file field), automatically appending/preserving `.cpmproject` and validating against invalid Linux/Windows filename characters.
- **Conflict Resolution:** persisted policy selector with `Ask` (default), `Overwrite automatically`, and `Rename automatically` (incremental `_1`, `_2`... suffixes). In `Ask` mode, the conflict dialog offers **Overwrite**, **Overwrite all**, **Rename** (editable pre-filled suggestion), **Rename all**, **Skip**, and **Cancel queue**.
- **Watch Mode & Batch Queue:** auto-export on save with 500ms debounce, async `QProcess` batch execution with safe cancellation, and recent projects history with 1-click re-export.

### Running Locally on Linux (Arch / CachyOS / Ubuntu / Fedora)

Requirements: **Python 3.10+** and **Node.js 18+**.

```bash
# 1) Launch directly (automatically creates gui/.venv and installs PySide6 on first run)
./run_gui.sh

# 2) Optional: install icon + application menu shortcut (KDE/GNOME/XFCE)
./install_linux_desktop.sh
```

After running `./install_linux_desktop.sh`, **CPM Exporter** appears in your system launcher on both Wayland and X11.

### Running Locally on Windows 10 / 11

Requirements: **Python 3.10+** and **Node.js 18+**.

- Double-click `run_gui.bat` (or run `.\run_gui.bat` in Command Prompt / PowerShell).
- On first launch, it creates `gui\.venv`, installs `PySide6`, and starts the window via `pythonw.exe` (with `CREATE_NO_WINDOW` applied to child Node.js runs so no console window flashes).

### Headless GUI Unit Tests

```bash
QT_QPA_PLATFORM=offscreen gui/.venv/bin/python -m unittest discover -s gui/tests -p "test_*.py" -v
```

---

## Self-Contained Packaging & Offline Installers

Release builds bundle the Node.js exporter into a single executable via **Node SEA** ([build/bundle_sea.js](build/bundle_sea.js)) together with the Qt 6 GUI via **PyInstaller** ([build/cpm_exporter_gui.spec](build/cpm_exporter_gui.spec)), requiring neither Python nor Node.js on the end user's machine (with automatic fallback to `exportar.js` + `src/` if no SEA binary is present).

### Portable Builds (AppImage & Windows EXE/ZIP)

```bash
# Linux universal x86_64 AppImage
gui/.venv/bin/pip install pyinstaller
chmod +x build/build_linux_appimage.sh
./build/build_linux_appimage.sh
# Output: dist/CPMExporterGUI-x86_64.AppImage
```

```powershell
# Windows portable EXE & ZIP
gui\.venv\Scripts\pip.exe install pyinstaller
.\build\build_windows.ps1
# Outputs: dist\CPMExporterGUI.exe and dist\CPMExporterGUI-windows-x64.zip
```

### Offline Graphical Installers (Qt Installer Framework)

Offline installers (`--offline-only`) install cleanly into user space without administrator/root privileges:
- **Linux default:** `~/Applications/CPMExporter` (registers `~/.local/share/applications/cpm-exporter.desktop` and `cpm-exporter.png`; automatically removed by `MaintenanceTool` on uninstall).
- **Windows default:** `%USERPROFILE%\AppData\Local\CPMExporter` (creates a Start Menu shortcut and an optional Desktop shortcut checked by default; both removed by `MaintenanceTool` on uninstall).
- **Linux `glibc` compatibility:** `PySide6` PyPI wheels (`manylinux_2_34_x86_64`) require `glibc >= 2.34` and Node 24 binaries require `glibc >= 2.28`. Therefore the Linux CI build runs on **`ubuntu-22.04`** (`glibc 2.35`), supporting Ubuntu 22.04+, Debian 12+, Fedora 36+, and Arch/CachyOS.

Requires **PyInstaller** + **Qt Installer Framework** (`binarycreator` in `PATH` or installed via `aqtinstall`):

```bash
# Linux (.run)
gui/.venv/bin/pip install pyinstaller aqtinstall
gui/.venv/bin/aqt install-tool -O ./Qt linux desktop tools_ifw
export BINARYCREATOR_BIN="$(find ./Qt -type f -name binarycreator | head -n 1)"
./build/build_installer_linux.sh
# Output: dist/CPMExporter-Setup-linux-x86_64.run
# (Optional: pass --stage-only to validate staging without binarycreator)
```

```powershell
# Windows (.exe)
gui\.venv\Scripts\pip.exe install pyinstaller aqtinstall
gui\.venv\Scripts\aqt.exe install-tool -O .\Qt windows desktop tools_ifw
$env:BINARYCREATOR_BIN = (Get-ChildItem .\Qt -Filter binarycreator.exe -Recurse | Select-Object -First 1).FullName
.\build\build_installer_windows.ps1
# Output: dist\CPMExporter-Setup-windows-x86_64.exe
```

### Automated GitHub Actions Releases

The workflow [.github/workflows/build-release.yml](.github/workflows/build-release.yml) runs native jobs on `ubuntu-22.04` and `windows-latest`, installs `tools_ifw` via `aqtinstall`, executes all Node.js (`npm test`) and GUI (`unittest`) tests, and publishes:
- **Linux (`ubuntu-22.04`, `glibc >= 2.35`)**: `CPMExporterGUI-x86_64.AppImage` and `CPMExporter-Setup-linux-x86_64.run`
- **Windows (`windows-latest`)**: `CPMExporterGUI.exe`, `CPMExporterGUI-windows-x64.zip`, and `CPMExporter-Setup-windows-x86_64.exe`

---

## Memory & Performance

Blockbench + the CPM plugin hold an active WebGL/Three.js scene, decoded `ImageBitmap`/`Canvas` textures, and GWT/JVM heap in RAM. This exporter avoids those bottlenecks:

1. **Single-pass texture validation & immediate release:** each texture is read (base64 or disk) once, validated/written straight into the ZIP stream, and dropped (`rawTex.source = undefined` and buffer release) without allocating an RGBA pixel matrix.
2. **Streaming ZIP output:** every JSON and PNG entry is compressed via `zlib.createDeflateRaw` directly into the `.tmp` output `WriteStream`.
3. **Zero DOM / Canvas / Electron / WebGL.**

Benchmark result ([test/bench_large.js](test/bench_large.js) — **2,000 cubes, 100 groups, 2048×2048 + 1024×1024 PNG textures, and a 40-bone animation**):
- Input `.bbmodel`: `3.67 MB`
- Output `.cpmproject`: `1.18 MB`
- Elapsed time: **`0.34s`** (observed range across runs: `0.261s`–`0.369s`)
- Peak memory (`RSS`/`VmHWM`): **`145.48 MB`** (observed range across runs: `144.93`–`148.04 MB`)

---

## Validation & Comparison Against Official `cpm_plugin.js`

Run the full Node.js test suite with:

```bash
npm test
# or
node test/run_tests.js
```

The suite ([test/run_tests.js](test/run_tests.js)) verifies:
1. CLI export & structural validation for Blockbench `5.0+`, pre-5.0 (`4.8` nested outliner + keyframe inversion), and external disk textures (including pre-4.10 relative-path fallback).
2. **Direct field-by-field comparison against the official `cpm_plugin.js` (`0.6.28_pre1`)** executed headlessly in `vm` ([test/official_plugin_runner.js](test/official_plugin_runner.js)):
   - **`modelo_pequeno.bbmodel`**: **0 differences** — 100% equivalent output.
   - **`modelo_medio.bbmodel`** (complex hierarchy, rotation subgroups, PerFaceUV + UV Decimal Fixer, `cape`, `head_dup`, `cpm_copy_transform`, `itemRenderer`, `catmullrom`, `bezier`, `cpm_visibility`, `cpm_color`, and Molang): **13 JSON differences**, all accounted for by **3 real behavioral differences** between the compiled GWT bundle and the Java/Blockbench source intent:
     1. **Shared rotation subgroups (`chifre_esq_ponta_r1`, 10 diff fields):** in Java (`BlockbenchExport.java`), the source writes `g.rotation.equals(cube.rotation)` and `g.origin.equals(cube.origin)`. Because `JsVec3` is a native JS Array, GWT compiles `.equals()` to `kb(a, b)` (`a === b`, reference equality), so `cpm_plugin.js` never merges two separate cubes that share the same rotation/origin values. The standalone exporter compares by **value** (`vec3Equal`), grouping both cubes under `chifre_esq_ponta_r1` as intended in the Java source (rendering identically in CPM).
     2. **`removeArmorOffset` in `config.json` (`false` vs `true`, 1 diff):** in official `cpm_plugin.js`, `ProjectData.flush()` writes `"removeArmorOffset": false`, but the `ProjectData()` constructor (`q8b`) omits reading this field from `Project.cpm_data`, leaving the default `true`. The standalone exporter reads `pd.removeArmorOffset` accurately.
     3. **`query.anim_time` in `efeito_molang` (2 diffs at `0.1s` and `0.2s`):** during baking, `BlockbenchExport` (`Animation.java`) does not advance `Timeline.time`, leaving `query.anim_time` at `0` in headless export. The standalone exporter passes each frame's `ftime` to `query.anim_time`, properly evaluating `math.sin(query.anim_time * 90) * 2` over time.
3. Explicit error handling (missing input, malformed JSON, corrupted PNG CRC without leaving partial output, missing disk texture, deduplicated warnings for unsupported `mesh` / unknown Molang with animation, bone, and timestamp, `--validate` rejection, and `--json` output).

---

## Known Limitations

- **Unsupported Blockbench elements:** `mesh`, `locator`, `null_object`, `billboard`, and `spline` emit a clear warning (or fail under `--validate`) and are skipped, matching the official CPM plugin (`Group` and `Cube` only).
- **Complex Molang expressions:** arbitrary Bedrock/Blockbench custom variables (`variable.*`, `v.*`, loops, or queries outside `anim_time`/`time`/`this`) are not evaluated; they emit an explicit warning naming the animation, bone, and timestamp and default to `0`.
- **Procedural / UI-generated textures:** `tex.<sheet>.anim` definitions in `cpm_data` are preserved in `textures/<sheet>.json`, but procedural textures not saved as base64 or PNG files on disk require Blockbench.
- **Non-CPM root group names:** unrecognized root groups outside standard CPM player/armor/elytra/item/parrot parts (or `_dup`) emit a warning and are skipped, matching the official plugin.
- **Max texture dimensions:** honors CPM's `MAX_TEX_SIZE = 8192`; if the UV Decimal Fixer needs `16x` scaling and `size * 16 >= 16384`, it is not applied (matching `BlockbenchExport.java`).

---

## License & Official Sources

This project is licensed under the **MIT License** (see [LICENSE](LICENSE)), honoring the MIT licenses of the upstream reference projects.

### Official Sources Referenced

1. **Official Blockbench Documentation (`.bbmodel` format)** — https://blockbench.net/wiki/docs/bbmodel/ and `JannisX11/blockbench` (`MIT` License):
   - Used for `.bbmodel` JSON schema (`meta.format_version`, `resolution`, `elements`, `groups`, `outliner`, `textures`, `animations`), Blockbench 5.0 separation of `groups` and `outliner`, texture resolution (`source`, `relative_path`, `path`, pre-4.10 fallback), pre-5.0 `processCompatibility` (`position.x`, `rotation.x/y`, legacy `resolution`, `shade -> mirror_uv`), and Molang inversion/interpolation (`invertMolang`, `linear`, `step`, `catmullrom`, `bezier`).
2. **`tom5454/CustomPlayerModels` (`master` branch)** — https://github.com/tom5454/CustomPlayerModels (`MIT` License, Copyright (c) 2021 tom5454):
   - **`Blockbench/cpm_plugin.js`** (`0.6.28_pre1`, matching `cpmweb.tom5454.com/blockbench/new/cpm_plugin.js`): behavioral baseline and live comparison suite target.
   - **`Blockbench/README.MD` and `Blockbench/old/README.MD`**: used to confirm the current plugin source location (`Web/`) vs legacy `old/`.
   - **`Web/src/blockbench/java/com/tom/cpm/blockbench/convert/` (`BlockbenchExport.java`, `ProjectConvert.java`) & `format/` (`ProjectData.java`, `CubeData.java`, `GroupData.java`, `CPMCodec.java`, `AnimationData.java`)**: reference for bone hierarchy, loose root cubes, rotation subgroups, `offset`/`pos`/`rotation` math, UV Decimal Fixer, `cpm_*`/`cpm_data` fields, and animation frame sampling.
   - **`CustomPlayerModels/src/shared/java/com/tom/cpm/shared/` (`ProjectIO.java`, `ProjectWriter.java`, `loaders/*`, `ModelElement.java`, `StoreIDGen.java`, `PlayerPartValues.java`, `RootModelValues.java`, `DirectParts.java`, `Cube.java`, `Animation.java`)**: exact `.cpmproject` JSON schemas (`config.json`, `description.json`, `animations/*.json`, `textures/*.json`) and Minecraft player/pose constants.
3. **Official CPM Wiki** — https://github.com/tom5454/CustomPlayerModels/wiki:
   - `Modelling`, `Texturing`, `Animations`, and `Exporting` pages used to confirm root part naming conventions, texture sheet names, and expected `.cpmproject` layout.
