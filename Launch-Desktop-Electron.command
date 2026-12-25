#!/usr/bin/env bash
set -euo pipefail
unset ELECTRON_RUN_AS_NODE
cd "$(dirname "$0")/electron"
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js 18+ is required for in-app Claude, Gemini & ChatGPT embedded login."
  echo "Install from https://nodejs.org/ and re-run."
  exit 1
fi
if [ ! -d "node_modules/electron" ]; then
  echo "Installing Electron dependencies (first launch only)..."
  npm install
fi
exec npm start
