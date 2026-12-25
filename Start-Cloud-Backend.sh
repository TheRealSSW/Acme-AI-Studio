#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

DATA_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/acme-ai-studio/data/cloud_backend"
mkdir -p "$DATA_DIR"

echo "============================================================"
echo " Acme AI Studio - Cloud Sync Backend (Linux)"
echo "============================================================"
echo " Local URL : http://127.0.0.1:4899"
echo " LAN Access: http://<your-Linux-IP>:4899"
echo " Database  : ${DATA_DIR}/sync_server.db"
echo "============================================================"
echo ""

if command -v python3 >/dev/null 2>&1; then
  PY="python3"
elif command -v python >/dev/null 2>&1; then
  PY="python"
else
  echo "Python 3.9+ is required. Install with: sudo apt install python3"
  exit 1
fi

exec "$PY" cloud-sync/python-server/sync_server.py --host 0.0.0.0 --port 4899 --data-dir "$DATA_DIR"
