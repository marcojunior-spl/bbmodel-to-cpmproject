param(
    [switch]$StageOnly
)

$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BuildDir = Join-Path $RootDir "build"
$BinDir = Join-Path $BuildDir "bin"
$DistDir = Join-Path $RootDir "dist"
$WorkDir = Join-Path $BuildDir "pyinstaller-work-win"

New-Item -ItemType Directory -Force -Path $BinDir, $DistDir | Out-Null

Write-Host "=== 1. Gerando bundle Node SEA e cpm-exporter.exe ==="
node (Join-Path $BuildDir "bundle_sea.js")
node --experimental-sea-config (Join-Path $BuildDir "dist-sea\sea-config.json")

$NodeExe = (Get-Command node).Source
$SeaExe = Join-Path $BinDir "cpm-exporter.exe"
Copy-Item -Force $NodeExe $SeaExe

$SignTool = Get-Command signtool -ErrorAction SilentlyContinue
if ($SignTool) {
    & $SignTool.Source remove /s $SeaExe | Out-Null
}
npx --yes postject $SeaExe NODE_SEA_BLOB (Join-Path $BuildDir "dist-sea\sea-prep.blob") `
    --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2

Write-Host "=== 2. Gerando icones raster (.png / .ico) ==="
$PyExe = Join-Path $RootDir "gui\.venv\Scripts\python.exe"
if (-not (Test-Path $PyExe)) {
    $PyExe = (Get-Command python).Source
}
$env:QT_QPA_PLATFORM = "offscreen"
& $PyExe (Join-Path $BuildDir "generate_icons.py")

Write-Host "=== 3. Empacotando GUI com PyInstaller (onedir para instalador) ==="
$OnedirPayload = Join-Path $DistDir "CPMExporterGUI"
if (Test-Path $OnedirPayload) { Remove-Item -Recurse -Force $OnedirPayload }
$env:PYINSTALLER_ONEFILE = "0"
& $PyExe -m PyInstaller `
    --noconfirm --clean `
    --distpath $DistDir `
    --workpath $WorkDir `
    (Join-Path $BuildDir "cpm_exporter_gui.spec")

Write-Host "=== 4. Preparando staging limpo do Qt IFW ==="
& $PyExe (Join-Path $BuildDir "stage_installer.py") `
    --os windows `
    --payload $OnedirPayload

$StagingDir = Join-Path $BuildDir "installer-staging"
$OutSetup = Join-Path $DistDir "CPMExporter-Setup-windows-x86_64.exe"

if ($StageOnly) {
    Write-Host "Modo -StageOnly concluido. Staging em: $StagingDir"
    exit 0
}

$BinaryCreator = if ($env:BINARYCREATOR_BIN) { $env:BINARYCREATOR_BIN } else { (Get-Command binarycreator -ErrorAction SilentlyContinue).Source }
if (-not $BinaryCreator) {
    throw "binarycreator.exe (Qt Installer Framework) nao encontrado no PATH. Instale tools_ifw via aqtinstall ou defina BINARYCREATOR_BIN."
}

Write-Host "=== 5. Gerando instalador offline (.exe) com binarycreator ==="
if (Test-Path $OutSetup) { Remove-Item -Force $OutSetup }
& $BinaryCreator --offline-only `
    -c (Join-Path $StagingDir "config\config.xml") `
    -p (Join-Path $StagingDir "packages") `
    $OutSetup

Write-Host "Instalador offline Windows gerado: $OutSetup"
