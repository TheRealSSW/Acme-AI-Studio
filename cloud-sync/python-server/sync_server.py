#!/usr/bin/env python3
"""Self-hostable Zero-Knowledge Sync Server for Acme AI Studio.

Thin CLI wrapper around `backend.sync_backend` so standalone server launches
and the packaged desktop app share the exact same backend implementation.

Usage:
    python sync_server.py --host 0.0.0.0 --port 4899 --data-dir ./sync_data
"""

from __future__ import annotations

import sys
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from backend.sync_backend import SyncStore, create_sync_server, hash_auth_key, main, make_handler, utc_now

__all__ = ["SyncStore", "create_sync_server", "hash_auth_key", "main", "make_handler", "utc_now"]

if __name__ == "__main__":
    main()
