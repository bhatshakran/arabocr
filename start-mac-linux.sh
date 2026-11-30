#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

PYTHON_CMD=""
if command -v python3 >/dev/null 2>&1; then
  PYTHON_CMD="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON_CMD="python"
else
  echo "Python 3 was not found. Install Python 3 and run this file again."
  exit 1
fi

if [ ! -x ".venv/bin/python" ]; then
  echo "Creating CaptionReader local environment..."
  "$PYTHON_CMD" -m venv .venv
fi

if [ ! -f ".venv/.captionreader-deps-v3-ok" ]; then
  echo "Installing the PDF renderer, page OCR providers, and Arabic rereader. This is required only once..."
  .venv/bin/python -m pip install --disable-pip-version-check -r requirements.txt
  printf 'ready\n' > .venv/.captionreader-deps-v3-ok
fi

(
  sleep 2
  if command -v xdg-open >/dev/null 2>&1; then xdg-open http://localhost:8765 >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then open http://localhost:8765 >/dev/null 2>&1 || true
  fi
) &

exec .venv/bin/python server.py
