#!/usr/bin/env bash
set -euo pipefail

# Build native zero-Python Linux .AppImage + .deb + .tar.gz (bundles ELF PyInstaller backend)
# Must be executed on Linux.
if [ "$(uname -s)" != "Linux" ]; then
  echo "ERROR: Native Linux (.AppImage/.deb + zero-Python ELF backend) builds require Linux."
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/electron"

if [ ! -d "node_modules/electron-builder" ]; then
  echo "Installing Electron dependencies..."
  npm install
fi

export CSC_IDENTITY_AUTO_DISCOVERY="false"
npm run build:icons
npm run build:backend
npx electron-builder --linux

echo ""
echo "Built native Linux artifacts in: ${ROOT}/release"
ls -lh "${ROOT}/release"/*.AppImage "${ROOT}/release"/*.deb "${ROOT}/release"/*.tar.gz 2>/dev/null || true
