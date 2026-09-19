#!/usr/bin/env bash
# macOS/Linux developer convenience: point the app at Homebrew's qpdf and the
# installed LibreOffice.app so every tool can be exercised during development.
# (The Windows installer is staged with scripts/fetch-helpers.ps1.)
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p helpers
if command -v qpdf >/dev/null 2>&1; then
  mkdir -p helpers/qpdf/bin
  ln -sf "$(command -v qpdf)" helpers/qpdf/bin/qpdf
  echo "qpdf → $(command -v qpdf)"
else
  echo "qpdf not found — install with: brew install qpdf"
fi
if [ -d "/Applications/LibreOffice.app" ]; then
  ln -sfn /Applications/LibreOffice.app helpers/LibreOffice.app
  echo "LibreOffice → /Applications/LibreOffice.app"
else
  echo "LibreOffice not found — install with: brew install --cask libreoffice"
fi
