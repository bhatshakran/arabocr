#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

MODEL="hf.co/SalahALHaismawi/Nuqta-Arabic-OCR-0.8B-GGUF:Q4_K_M"

echo "CaptionReader Arabic OCR setup"
echo "--------------------------------"
echo "This downloads Nuqta 0.8B once and keeps it on this computer."
echo "Expected download: about 765 MB. Recommended free RAM: about 2 GB."
echo

if ! command -v ollama >/dev/null 2>&1; then
  echo "Ollama is not installed. Install it from https://ollama.com/download and run this script again."
  exit 1
fi

if ! ollama list >/dev/null 2>&1; then
  echo "Starting the local Ollama service..."
  nohup ollama serve >/tmp/captionreader-ollama.log 2>&1 &
  sleep 4
fi

echo "Downloading or updating Nuqta 0.8B..."
ollama pull "$MODEL"
echo
echo "Nuqta is ready. Start CaptionReader with ./start-mac-linux.sh."
echo "In Vocabulary settings, choose 'Nuqta local only' and click 'Check Nuqta'."
