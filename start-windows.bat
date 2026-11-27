@echo off
setlocal
cd /d "%~dp0"

set "PYTHON_CMD="
where py >nul 2>nul && set "PYTHON_CMD=py"
if not defined PYTHON_CMD where python >nul 2>nul && set "PYTHON_CMD=python"

if not defined PYTHON_CMD (
  echo Python 3 was not found.
  echo Install Python 3 from python.org, then run this file again.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Creating CaptionReader local environment...
  %PYTHON_CMD% -m venv .venv
  if errorlevel 1 goto :install_error
)

set "VENV_PY=.venv\Scripts\python.exe"
if not exist ".venv\.captionreader-deps-v3-ok" (
  echo Installing the PDF renderer, page OCR providers, and Arabic rereader. This is required only once...
  "%VENV_PY%" -m pip install --disable-pip-version-check -r requirements.txt
  if errorlevel 1 goto :install_error
  echo ready> ".venv\.captionreader-deps-v3-ok"
)

start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:8765'"
"%VENV_PY%" server.py
exit /b

:install_error
echo.
echo CaptionReader could not install its PDF renderer and OCR providers.
echo Check your internet connection, then delete the .venv folder and run this file again.
pause
exit /b 1
