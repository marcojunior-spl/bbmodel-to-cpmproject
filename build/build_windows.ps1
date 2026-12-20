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
} else {
    Write-Host "[INFO] signtool nao encontrado no PATH; prosseguindo com postject (--macho/--pe) direto."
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

Write-Host "=== 3. Empacotando CPMExporterGUI.exe com PyInstaller (onefile) ==="
$env:PYINSTALLER_ONEFILE = "1"
& $PyExe -m PyInstaller `
    --noconfirm --clean `
    --distpath $DistDir `
    --workpath $WorkDir `
    (Join-Path $BuildDir "cpm_exporter_gui.spec")

$ExeOut = Join-Path $DistDir "CPMExporterGUI.exe"
$ZipOut = Join-Path $DistDir "CPMExporterGUI-windows-x64.zip"
if (Test-Path $ZipOut) { Remove-Item -Force $ZipOut }
Compress-Archive -Path $ExeOut -DestinationPath $ZipOut -CompressionLevel Optimal

Write-Host "Build Windows concluido:"
Write-Host " - Executavel: $ExeOut"
Write-Host " - Pacote ZIP: $ZipOut"
