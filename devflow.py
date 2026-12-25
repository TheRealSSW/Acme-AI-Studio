#!/usr/bin/env python3
"""DevFlow Studio — Cross-platform launcher (Windows, macOS, Linux).

Zero third-party dependencies required (Python 3.9+ stdlib).
Usage:
    python devflow.py                 # Starts local API + opens native desktop window
    python devflow.py --port 4821     # Custom localhost port
    python devflow.py --server-only   # Headless server mode (for Electron / browser)
"""

from __future__ import annotations

import argparse
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from pathlib import Path
from typing import Optional

APP_ROOT = Path(__file__).resolve().parent
if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))

from backend.server import create_server


DATA_DIR = APP_ROOT / "data"
FRONTEND_DIR = APP_ROOT / "frontend"


def _find_chromium_binary() -> Optional[str]:
    system = platform.system()
    candidates = []
    if system == "Windows":
        program_files = os.environ.get("ProgramFiles", r"C:\Program Files")
        program_files_x86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        local_app = os.environ.get("LOCALAPPDATA", "")
        candidates = [
            rf"{program_files_x86}\Microsoft\Edge\Application\msedge.exe",
            rf"{program_files}\Microsoft\Edge\Application\msedge.exe",
            rf"{program_files}\Google\Chrome\Application\chrome.exe",
            rf"{program_files_x86}\Google\Chrome\Application\chrome.exe",
            rf"{local_app}\Google\Chrome\Application\chrome.exe",
            rf"{local_app}\BraveSoftware\Brave-Browser\Application\brave.exe",
        ]
    elif system == "Darwin":
        candidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
    else:
        for cmd in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"):
            found = shutil.which(cmd)
            if found:
                candidates.append(found)

    for c in candidates:
        if c and Path(c).exists():
            return c
    return None


def _launch_desktop_window(url: str) -> None:
    """Open DevFlow Studio as a native-feeling app window."""
    # 1. Try pywebview if installed
    try:
        import webview  # type: ignore

        webview.create_window(
            "Acme AI Studio",
            url,
            width=1440,
            height=860,
            min_size=(1120, 680),
            background_color="#0d0f14",
        )
        webview.start()
        return
    except Exception:
        pass

    # 2. Launch Chrome/Edge/Chromium in frameless --app mode
    browser_bin = _find_chromium_binary()
    if browser_bin:
        profile_dir = Path(tempfile.gettempdir()) / "devflow-studio-profile"
        profile_dir.mkdir(parents=True, exist_ok=True)
        args = [
            browser_bin,
            f"--app={url}",
            "--window-size=1440,860",
            f"--user-data-dir={profile_dir}",
            "--no-first-run",
            "--no-default-browser-check",
        ]
        try:
            proc = subprocess.Popen(args)
            proc.wait()
            return
        except Exception:
            pass

    # 3. Fallback to default browser
    webbrowser.open(url)
    print(f"DevFlow Studio running at {url}. Press Ctrl+C to stop.")
    try:
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        pass


def _find_electron_binary() -> Optional[Path]:
    electron_dir = APP_ROOT / "electron" / "node_modules"
    candidates = []
    if platform.system() == "Windows":
        candidates.append(electron_dir / "electron" / "dist" / "electron.exe")
    bin_dir = electron_dir / ".bin"
    candidates.extend([bin_dir / "electron.cmd", bin_dir / "electron"])
    for c in candidates:
        if c.exists():
            return c
    return None


def _default_data_dir() -> Path:
    env_dir = os.environ.get("ACME_DATA_DIR")
    if env_dir:
        return Path(env_dir)
    if getattr(sys, "frozen", False):
        system = platform.system()
        if system == "Windows":
            base = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir())
            return base / "AcmeAIStudio" / "data"
        if system == "Darwin":
            return Path.home() / "Library" / "Application Support" / "AcmeAIStudio" / "data"
        xdg = os.environ.get("XDG_DATA_HOME")
        base = Path(xdg) if xdg else (Path.home() / ".local" / "share")
        return base / "AcmeAIStudio" / "data"
    return APP_ROOT / "data"


def _default_frontend_dir() -> Path:
    env_dir = os.environ.get("ACME_FRONTEND_DIR")
    if env_dir:
        return Path(env_dir)
    return APP_ROOT / "frontend"


def main() -> None:
    parser = argparse.ArgumentParser(description="Acme AI Studio Desktop App")
    parser.add_argument("--host", default="127.0.0.1", help="Bind address (default 127.0.0.1)")
    parser.add_argument("--port", type=int, default=4821, help="HTTP port (default 4821)")
    parser.add_argument("--data-dir", default=None, help="Directory for SQLite database and vault key")
    parser.add_argument("--frontend-dir", default=None, help="Directory containing static frontend assets")
    parser.add_argument("--server-only", action="store_true", help="Run HTTP server without launching a window")
    parser.add_argument("--no-browser", action="store_true", help="Alias for --server-only")
    parser.add_argument("--browser", action="store_true", help="Force Chrome/Edge app window instead of Electron")
    args = parser.parse_args()

    # Prefer the real Electron desktop app when installed so in-app Claude/Gemini/ChatGPT embedding works
    if not getattr(sys, "frozen", False) and not args.server_only and not args.no_browser and not args.browser:
        electron_bin = _find_electron_binary()
        if electron_bin is not None:
            print(f"Launching Acme AI Studio in Electron desktop mode ({electron_bin})...")
            env = os.environ.copy()
            env.pop("ELECTRON_RUN_AS_NODE", None)
            cmd = [str(electron_bin)]
            if platform.system() == "Windows":
                cmd.append("--no-sandbox")
            cmd.append(str(APP_ROOT / "electron"))
            use_shell = platform.system() == "Windows" and electron_bin.suffix.lower() in (".cmd", ".bat")
            proc = subprocess.Popen(cmd, shell=use_shell, env=env)
            proc.wait()
            return

    data_dir = Path(args.data_dir) if args.data_dir else _default_data_dir()
    frontend_dir = Path(args.frontend_dir) if args.frontend_dir else _default_frontend_dir()
    server, store = create_server(args.host, args.port, data_dir, frontend_dir)
    url = f"http://{args.host}:{args.port}"
    print(f"ACME_SERVER_READY:{args.port}", flush=True)
    print(f"DevFlow Studio backend listening on {url}", flush=True)
    print(f"Encrypted vault fingerprint: {store.crypto.fingerprint()}", flush=True)

    if args.server_only or args.no_browser:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down DevFlow Studio...")
        finally:
            if hasattr(server, "sync_manager"):
                server.sync_manager.stop()
            server.server_close()
        return

    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    try:
        _launch_desktop_window(url)
    finally:
        if hasattr(server, "sync_manager"):
            server.sync_manager.stop()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
