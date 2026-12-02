#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This build must be run on macOS."
  read -r -p "Press Return to close..."
  exit 1
fi

echo "Building the AFilm Viewer universal macOS app..."
npm install
npm run dist:mac

echo
echo "Build complete. The DMG installer and ZIP app are in the dist folder."
open dist
read -r -p "Press Return to close..."
