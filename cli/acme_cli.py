#!/usr/bin/env python3
"""Companion `acme` CLI for Acme AI Studio (zero third-party dependencies).

Inject secrets into child processes in memory without ever writing plaintext `.env` files to disk.

Examples:
    python cli/acme_cli.py list
    python cli/acme_cli.py list --env Production
    python cli/acme_cli.py get "Prod OpenAI"
    python cli/acme_cli.py run --env Production -- npm start
    python cli/acme_cli.py scan .
"""

from __future__ import annotations

import argparse
import getpass
import os
import platform
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.db import DevFlowStore
from backend.security_tools import scan_directory_for_secrets


def _default_data_dir() -> Path:
    system = platform.system()
    if system == "Windows":
        pkg_dir = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "AcmeAIStudio" / "data"
    elif system == "Darwin":
        pkg_dir = Path.home() / "Library" / "Application Support" / "AcmeAIStudio" / "data"
    else:
        xdg = os.environ.get("XDG_DATA_HOME")
        base = Path(xdg) if xdg else (Path.home() / ".local" / "share")
        pkg_dir = base / "AcmeAIStudio" / "data"
    if (pkg_dir / "devflow.db").exists():
        return pkg_dir
    dev_dir = ROOT / "data"
    if (dev_dir / "devflow.db").exists():
        return dev_dir
    return pkg_dir


def _open_store(data_dir: Path) -> DevFlowStore:
    store = DevFlowStore(data_dir)
    if store.crypto.is_locked:
        pw = os.environ.get("ACME_MASTER_PASSWORD") or getpass.getpass("Acme Vault Master Password: ")
        store.crypto.unlock(pw)
    return store


def _env_var_name(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "_", (name or "API_KEY").upper()).strip("_") or "API_KEY"


def main() -> None:
    parser = argparse.ArgumentParser(prog="acme", description="Acme AI Studio Companion CLI")
    parser.add_argument("--data-dir", default=None, help="Override vault data directory")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_list = sub.add_parser("list", help="List masked API keys & PATs")
    p_list.add_argument("--env", default=None, help="Filter by environment (Production/Staging/Development)")

    p_get = sub.add_parser("get", help="Print a decrypted secret value")
    p_get.add_argument("key", help="Key name or ID")

    p_run = sub.add_parser("run", help="Run a command with vault keys injected in memory")
    p_run.add_argument("--env", default=None, help="Filter injected keys by environment")
    p_run.add_argument("--project", default=None, help="Only inject keys linked to this project name")
    p_run.add_argument("command", nargs=argparse.REMAINDER, help="Command to execute after --")

    p_scan = sub.add_parser("scan", help="Scan a directory for hardcoded API keys/PATs")
    p_scan.add_argument("directory", nargs="?", default=".", help="Directory to scan")

    args = parser.parse_args()
    if args.cmd == "scan":
        res = scan_directory_for_secrets(args.directory)
        print(f"Scanned {res['files_scanned']} files in {res['directory']}")
        print(f".env present: {res['has_env_file']} | .env gitignored: {res['env_gitignored']}")
        if not res["findings"]:
            print("No leaked secrets detected.")
            return
        for f in res["findings"]:
            print(f"[{f['severity'].upper()}] {f['file']}:{f['line']} — {f['kind']} ({f['preview']})")
        sys.exit(1 if res["critical_count"] > 0 else 0)

    data_dir = Path(args.data_dir) if args.data_dir else _default_data_dir()
    store = _open_store(data_dir)
    boot = store.get_bootstrap()
    keys = boot.get("api_keys") or []

    if args.cmd == "list":
        for k in keys:
            if args.env and k["environment"].lower() != args.env.lower():
                continue
            print(f"{k['name']:30s} {k['provider']:12s} {k['environment']:12s} {k['key_preview']}  [{k['status']}]")
        return

    if args.cmd == "get":
        print(store.resolve_key_secret_by_ref(args.key))
        return

    if args.cmd == "run":
        cmd = list(args.command)
        if cmd and cmd[0] == "--":
            cmd = cmd[1:]
        if not cmd:
            parser.error("Provide a command to run after --")
        allowed_ids = None
        if args.project:
            proj = next((p for p in (boot.get("projects") or []) if p["name"].lower() == args.project.lower()), None)
            if not proj:
                raise SystemExit(f"Project not found: {args.project}")
            allowed_ids = set(proj.get("linked_key_ids") or [])
        child_env = os.environ.copy()
        injected = 0
        for k in keys:
            if allowed_ids is not None and k["id"] not in allowed_ids:
                continue
            if args.env and k["environment"].lower() != args.env.lower():
                continue
            var = _env_var_name(k["name"])
            child_env[var] = store.reveal_key(k["id"])["secret"]
            injected += 1
        print(f"[acme] Injected {injected} secret(s) into memory — running command...", file=sys.stderr)
        proc = subprocess.run(cmd, env=child_env)
        sys.exit(proc.returncode)


if __name__ == "__main__":
    main()
