#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if command -v python3 >/dev/null 2>&1; then
  exec python3 devflow.py "$@"
elif command -v python >/dev/null 2>&1; then
  exec python devflow.py "$@"
else
  echo "Python 3.9+ is required to run DevFlow Studio."
  exit 1
fi
