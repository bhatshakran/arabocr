@echo off
setlocal
cd /d "%~dp0"

set "NUQTA_MODEL=hf.co/SalahALHaismawi/Nuqta-Arabic-OCR-0.8B-GGUF:Q4_K_M"

echo CaptionReader Arabic OCR setup
echo --------------------------------
echo This downloads Nuqta 0.8B once and keeps it on this computer.
echo Expected download: about 765 MB. Recommended free RAM: about 2 GB.
echo.

where ollama >nul 2>nul
if errorlevel 1 (
  echo Ollama is not installed.
  echo Install Ollama for Windows from https://ollama.com/download/windows
  echo Then run this setup file again.
  pause
  exit /b 1
)

ollama list >nul 2>nul
if errorlevel 1 (
  echo Starting the local Ollama service...
  start "Ollama" /min ollama serve
  timeout /t 4 /nobreak >nul
)

echo Downloading or updating Nuqta 0.8B...
ollama pull "%NUQTA_MODEL%"
if errorlevel 1 (
  echo.
  echo Nuqta could not be downloaded. Check your internet connection and confirm Ollama is running.
  pause
  exit /b 1
)

echo.
echo Nuqta is ready. Start CaptionReader with start-windows.bat.
echo In Vocabulary settings, choose "Nuqta local only" and click "Check Nuqta".
pause
