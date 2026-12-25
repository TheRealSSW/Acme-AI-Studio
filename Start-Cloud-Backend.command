#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

DATA_DIR="${HOME}/Library/Application Support/acme-ai-studio/data/cloud_backend"
mkdir -p "$DATA_DIR"

echo "============================================================"
echo " Acme AI Studio - Cloud Sync Backend (macOS)"
echo "============================================================"
echo " Local URL : http://127.0.0.1:4899"
echo " LAN Access: http://<your-Mac-IP>:4899"
echo " Database  : ${DATA_DIR}/sync_server.db"
echo "============================================================"
echo ""

if command -v python3 >/dev/null 2>&1; then
  PY="python3"
elif [ -x /opt/homebrew/bin/python3 ]; then
  PY="/opt/homebrew/bin/python3"
elif [ -x /usr/local/bin/python3 ]; then
  PY="/usr/local/bin/python3"
else
  echo "Python 3.9+ is required. Install with: brew install python3"
  exit 1
fi

exec "$PY" cloud-sync/python-server/sync_server.py --host 0.0.0.0 --port 4899 --data-dir "$DATA_DIR"
