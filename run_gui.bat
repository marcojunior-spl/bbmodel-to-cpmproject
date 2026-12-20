@echo off
setlocal enabledelayedexpansion

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "VENV_DIR=%ROOT_DIR%\gui\.venv"
set "REQ_FILE=%ROOT_DIR%\gui\requirements.txt"

if not exist "%VENV_DIR%\Scripts\python.exe" (
    echo [CPM Exporter] Criando ambiente virtual em "%VENV_DIR%"...
    where py >nul 2>nul
    if %errorlevel%==0 (
        py -3 -m venv "%VENV_DIR%"
    ) else (
        python -m venv "%VENV_DIR%"
    )
    if errorlevel 1 (
        echo [ERRO] Nao foi possivel criar o ambiente virtual Python. Verifique se o Python 3.10+ esta instalado.
        pause
        exit /b 1
    )
    "%VENV_DIR%\Scripts\python.exe" -m pip install --upgrade pip
    "%VENV_DIR%\Scripts\pip.exe" install -r "%REQ_FILE%"
)

"%VENV_DIR%\Scripts\python.exe" -c "import PySide6" >nul 2>nul
if errorlevel 1 (
    echo [CPM Exporter] Instalando PySide6 no ambiente virtual...
    "%VENV_DIR%\Scripts\pip.exe" install -r "%REQ_FILE%"
)

start "" "%VENV_DIR%\Scripts\pythonw.exe" "%ROOT_DIR%\gui\main.py" %*
endlocal
