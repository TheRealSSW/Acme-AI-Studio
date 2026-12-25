#!/usr/bin/env bash
set -euo pipefail

# Build native zero-Python macOS .dmg + .zip (bundles Mach-O PyInstaller backend)
# Must be executed on macOS.
if [ "$(uname -s)" != "Darwin" ]; then
  echo "ERROR: Native macOS (.dmg + zero-Python Mach-O backend) builds require macOS."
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
npx electron-builder --mac

echo ""
echo "Built native macOS artifacts in: ${ROOT}/release"
ls -lh "${ROOT}/release"/*.dmg "${ROOT}/release"/*.zip 2>/dev/null || true
