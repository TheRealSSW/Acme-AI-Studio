"""Zero-dependency HTTP API and static asset server for DevFlow Studio."""

from __future__ import annotations

import json
import mimetypes
import os
import platform
import subprocess
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
from urllib.parse import parse_qs, unquote, urlparse

from backend import ai_engine, billing, db_studio, passwords as password_tools, playground, security_tools, storage_editor, workflows_engine
from backend.cloud_sync import CloudSyncManager, TotpRequiredError, probe_sync_server
from backend.crypto import VaultError, VaultLockedError
from backend.db import DevFlowStore
from backend.entitlements import PLAN_BY_ID, SUBSCRIPTIONS_ENABLED, PlanRestrictionError, get_entitlements, normalize_tier
from backend.updates import APP_VERSION, get_update_info


mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


def _native_pick(mode: str = "folder") -> Optional[str]:
    """Open native OS folder/file picker in a short-lived subprocess (thread-safe)."""
    if getattr(sys, "frozen", False):
        # Never re-spawn a frozen PyInstaller binary with -c; Electron handles native pickers via IPC.
        try:
            import tkinter as tk
            from tkinter import filedialog

            r = tk.Tk()
            r.withdraw()
            r.attributes("-topmost", True)
            if mode == "file":
                chosen = filedialog.askopenfilename(
                    title="Select SQLite or Project File",
                    filetypes=[("SQLite DB", "*.db *.sqlite *.sqlite3"), ("All Files", "*.*")],
                )
            else:
                chosen = filedialog.askdirectory(title="Select Project Directory")
            r.destroy()
            return chosen.strip() if chosen else None
        except Exception:
            return None

    if mode == "file":
        script = (
            "import tkinter as tk; from tkinter import filedialog; "
            "r = tk.Tk(); r.withdraw(); r.attributes('-topmost', True); "
            "p = filedialog.askopenfilename(title='Select SQLite or Project File', "
            "filetypes=[('SQLite DB','*.db *.sqlite *.sqlite3'),('All Files','*.*')]); "
            "print(p or ''); r.destroy()"
        )
    else:
        script = (
            "import tkinter as tk; from tkinter import filedialog; "
            "r = tk.Tk(); r.withdraw(); r.attributes('-topmost', True); "
            "p = filedialog.askdirectory(title='Select Project Directory'); "
            "print(p or ''); r.destroy()"
        )
    try:
        proc = subprocess.run(
            [sys.executable, "-c", script],
            capture_output=True,
            text=True,
            timeout=120,
        )
        chosen = (proc.stdout or "").strip()
        return chosen if chosen else None
    except Exception:
        return None


def _open_in_os(path_str: str) -> bool:
    p = Path(path_str)
    if not p.exists():
        return False
    system = platform.system()
    try:
        if system == "Windows":
            os.startfile(str(p))  # type: ignore[attr-defined]
        elif system == "Darwin":
            subprocess.Popen(["open", str(p)])
        else:
            subprocess.Popen(["xdg-open", str(p)])
        return True
    except Exception:
        return False


def _list_directory_entries(path_str: str) -> Dict[str, Any]:
    p = Path(path_str)
    if not p.exists() or not p.is_dir():
        return {
            "exists": False,
            "path": path_str,
            "entries": [
                {"name": "src", "is_dir": True, "size": 0},
                {"name": "api", "is_dir": True, "size": 0},
                {"name": ".env.example", "is_dir": False, "size": 482},
                {"name": "README.md", "is_dir": False, "size": 2140},
                {"name": "docker-compose.yml", "is_dir": False, "size": 1280},
            ],
            "note": "Directory path not found on this machine — showing template preview.",
        }
    entries = []
    try:
        items = sorted(p.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))
        for item in items[:80]:
            try:
                size = 0 if item.is_dir() else item.stat().st_size
            except OSError:
                size = 0
            entries.append({"name": item.name, "is_dir": item.is_dir(), "size": size})
    except OSError as exc:
        return {"exists": False, "path": str(p), "entries": [], "note": str(exc)}
    return {"exists": True, "path": str(p), "entries": entries, "note": ""}


def make_handler(store: DevFlowStore, frontend_dir: Path, sync_manager: Optional[CloudSyncManager] = None):
    frontend_root = frontend_dir.resolve()
    _non_mutating_roots = {"native", "sync", "updates"}
    _non_mutating_actions = {"reveal", "generate", "generate-ssh", "totp", "totp-all", "launch-web", "login", "start", "stop", "ping", "open-os", "export-encrypted", "lock", "unlock", "password", "health", "match", "fill"}

    class DevFlowHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        _req_method: str = ""
        _req_parts: list = []

        def log_message(self, format: str, *args: Any) -> None:
            # Keep terminal output quiet unless debugging
            if os.environ.get("DEVFLOW_DEBUG"):
                super().log_message(format, *args)

        def _maybe_notify_sync(self, status: int) -> None:
            if not sync_manager or status < 200 or status >= 300:
                return
            if self._req_method not in ("POST", "PUT", "DELETE"):
                return
            parts = self._req_parts or []
            if not parts:
                return
            if parts[0] in _non_mutating_roots:
                return
            if parts[0] == "vault" and (len(parts) < 2 or parts[1] != "import-encrypted"):
                return
            if parts[-1] in _non_mutating_actions:
                return
            sync_manager.notify_local_change()

        def _add_ext_cors_headers(self) -> None:
            origin = (self.headers.get("Origin") or "").strip()
            if origin and (
                origin.startswith("chrome-extension://")
                or origin.startswith("moz-extension://")
                or origin.startswith("edge-extension://")
                or origin.startswith("http://127.0.0.1")
                or origin.startswith("http://localhost")
            ):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Acme-Ext-Token")

        def _send_json(self, payload: Any, status: int = 200) -> None:
            self._maybe_notify_sync(status)
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if self._req_parts and self._req_parts[0] == "ext":
                self._add_ext_cors_headers()
            self.end_headers()
            self.wfile.write(body)

        def _send_text(self, text: str, content_type: str = "text/plain; charset=utf-8", status: int = 200, filename: Optional[str] = None) -> None:
            body = text.encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if filename:
                self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            return json.loads(raw.decode("utf-8"))

        def _serve_static(self, req_path: str) -> None:
            rel = unquote(req_path).lstrip("/")
            if not rel:
                rel = "index.html"
            target = (frontend_root / rel).resolve()
            if not str(target).startswith(str(frontend_root)):
                self._send_json({"error": "Forbidden"}, 403)
                return
            if not target.exists() or target.is_dir():
                target = frontend_root / "index.html"
            data = target.read_bytes()
            ctype, _ = mimetypes.guess_type(str(target))
            self.send_response(200)
            self.send_header("Content-Type", f"{ctype or 'application/octet-stream'}")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(data)

        def _route(self, method: str) -> None:
            parsed = urlparse(self.path)
            path = parsed.path.rstrip("/") or "/"
            qs = parse_qs(parsed.query)

            if not path.startswith("/api/"):
                if method == "GET":
                    self._serve_static(parsed.path)
                    return
                self._send_json({"error": "Method not allowed"}, 405)
                return

            parts = [unquote(p) for p in path.split("/") if p][1:]  # strip 'api'
            self._req_method = method
            self._req_parts = parts

            try:
                # Enforce forced login gate on all API routes while signed out
                auth_public_routes = {
                    ("GET", ("bootstrap",)),
                    ("GET", ("sync", "status")),
                    ("POST", ("sync", "login")),
                    ("POST", ("sync", "register")),
                    ("POST", ("sync", "recover")),
                    ("POST", ("sync", "test-server")),
                    ("PUT", ("sync", "default-server")),
                    ("GET", ("vault", "status")),
                    ("POST", ("vault", "unlock")),
                    ("POST", ("native", "pick-folder")),
                    ("GET", ("ext", "health")),
                }
                if sync_manager is not None and not sync_manager.is_logged_in and (method, tuple(parts)) not in auth_public_routes:
                    self._send_json(
                        {"error": "Sign in required. Please log in to Acme AI Studio.", "auth_required": True},
                        401,
                    )
                    return

                # Enforce vault lock on all API routes except status, bootstrap, unlock, and sign-in/account auth routes
                public_routes = {
                    ("GET", ("bootstrap",)),
                    ("GET", ("vault", "status")),
                    ("POST", ("vault", "unlock")),
                    ("GET", ("sync", "status")),
                    ("POST", ("sync", "login")),
                    ("POST", ("sync", "register")),
                    ("POST", ("sync", "recover")),
                    ("POST", ("sync", "logout")),
                    ("POST", ("sync", "test-server")),
                    ("PUT", ("sync", "default-server")),
                    ("POST", ("native", "pick-folder")),
                    ("GET", ("ext", "health")),
                }
                if store.crypto.is_locked and (method, tuple(parts)) not in public_routes:
                    self._send_json({"error": "Vault is locked. Enter your master password to unlock.", "locked": True}, 423)
                    return

                # ---- Companion Browser Extension API (Chrome/Edge/Brave) ----
                if parts and parts[0] == "ext":
                    provided_tok = (self.headers.get("X-Acme-Ext-Token") or "").strip()
                    expected_tok = store.get_extension_token()
                    if not provided_tok or provided_tok != expected_tok:
                        self._send_json({"error": "Invalid or missing extension pairing token. Copy it from Acme AI Studio → Settings → Browser Extension."}, 401)
                        return
                    if method == "GET" and parts == ["ext", "health"]:
                        self._send_json({
                            "ok": True,
                            "service": "acme-ai-studio",
                            "version": APP_VERSION,
                            "locked": store.crypto.is_locked or (sync_manager is not None and not sync_manager.is_logged_in),
                            "auth_required": bool(sync_manager is not None and not sync_manager.is_logged_in),
                        })
                        return
                    if method == "GET" and parts == ["ext", "match"]:
                        domain = qs.get("domain", [""])[0]
                        self._send_json({"matches": store.match_passwords_for_domain(domain)})
                        return
                    if method == "POST" and len(parts) == 3 and parts[1] == "fill":
                        rev = store.reveal_password(parts[2])
                        totp_obj = rev.get("totp")
                        self._send_json({
                            "id": rev["id"],
                            "title": rev["title"],
                            "username": rev["username"],
                            "password": rev["password"],
                            "totp_code": totp_obj["code"] if totp_obj else "",
                            "totp_remaining": totp_obj["seconds_remaining"] if totp_obj else 0,
                        })
                        return
                    if method == "POST" and parts == ["ext", "capture-password"]:
                        b = self._read_json()
                        created = store.create_password({
                            "title": b.get("title") or b.get("domain") or "Saved Login",
                            "website_url": b.get("website_url") or "",
                            "username": b.get("username") or "",
                            "password": b.get("password") or "",
                            "category": b.get("category") or "Logins",
                            "notes": b.get("notes") or "Saved via browser extension",
                        })
                        self._send_json({"ok": True, "password": created}, 201)
                        return
                    if method == "POST" and parts == ["ext", "capture-key"]:
                        b = self._read_json()
                        store.check_key_create_quota(b.get("workspace_id") or "ws_acme_studio")
                        created = store.create_key({
                            "name": b.get("name") or "",
                            "provider": b.get("provider") or "custom",
                            "secret": b.get("secret") or "",
                            "environment": b.get("environment") or "Production",
                            "notes": b.get("notes") or "Captured via browser extension",
                        })
                        self._send_json({"ok": True, "key": created}, 201)
                        return
                    self._send_json({"error": "Unknown extension endpoint"}, 404)
                    return

                # ---- Cross-Device Account & E2EE Cloud Sync ----
                if parts and parts[0] == "sync" and sync_manager is not None:
                    if method == "GET" and parts == ["sync", "status"]:
                        self._send_json(sync_manager.get_status())
                        return
                    if method == "POST" and parts == ["sync", "register"]:
                        b = self._read_json()
                        self._send_json(
                            sync_manager.register(
                                email=b.get("email", ""),
                                password=b.get("password", ""),
                                display_name=b.get("display_name", ""),
                                mode=b.get("mode", "server"),
                                server_url=b.get("server_url", ""),
                                sync_folder=b.get("sync_folder", ""),
                                device_name=b.get("device_name", ""),
                                remember_device=bool(b.get("remember_device", False)),
                            ),
                            201,
                        )
                        return
                    if method == "POST" and parts == ["sync", "login"]:
                        b = self._read_json()
                        try:
                            self._send_json(
                                sync_manager.login(
                                    email=b.get("email", ""),
                                    password=b.get("password", ""),
                                    mode=b.get("mode", "server"),
                                    server_url=b.get("server_url", ""),
                                    sync_folder=b.get("sync_folder", ""),
                                    device_name=b.get("device_name", ""),
                                    remember_device=bool(b.get("remember_device", False)),
                                    totp_code=str(b.get("totp_code", "")),
                                )
                            )
                        except TotpRequiredError as exc:
                            self._send_json({"error": str(exc), "totp_required": True}, 403)
                        return
                    if method == "POST" and parts == ["sync", "recover"]:
                        b = self._read_json()
                        self._send_json(
                            sync_manager.recover_account(
                                email=b.get("email", ""),
                                recovery_key=b.get("recovery_key", ""),
                                new_password=b.get("new_password", ""),
                                mode=b.get("mode", "server"),
                                server_url=b.get("server_url", ""),
                                sync_folder=b.get("sync_folder", ""),
                                device_name=b.get("device_name", ""),
                                remember_device=bool(b.get("remember_device", False)),
                            )
                        )
                        return
                    if method == "POST" and parts == ["sync", "change-password"]:
                        b = self._read_json()
                        self._send_json(
                            sync_manager.change_account_password(
                                str(b.get("current_password") or ""),
                                str(b.get("new_password") or ""),
                            )
                        )
                        return
                    if method == "POST" and parts == ["sync", "recovery-kit"]:
                        self._send_json(sync_manager.generate_recovery_kit())
                        return
                    if method == "POST" and parts == ["sync", "2fa", "setup"]:
                        self._send_json(sync_manager.setup_2fa())
                        return
                    if method == "POST" and parts == ["sync", "2fa", "enable"]:
                        b = self._read_json()
                        self._send_json(sync_manager.enable_2fa(str(b.get("code") or "")))
                        return
                    if method == "POST" and parts == ["sync", "2fa", "disable"]:
                        b = self._read_json()
                        self._send_json(
                            sync_manager.disable_2fa(
                                totp_code=str(b.get("code") or ""),
                                password=str(b.get("password") or ""),
                            )
                        )
                        return
                    if method == "POST" and parts == ["sync", "logout"]:
                        self._send_json(sync_manager.logout())
                        return
                    if method == "POST" and parts == ["sync", "now"]:
                        b = self._read_json()
                        self._send_json(sync_manager.sync_now(direction=b.get("direction", "auto")))
                        return
                    if method == "POST" and parts == ["sync", "test-server"]:
                        b = self._read_json()
                        target_url = str(b.get("server_url") or sync_manager.get_effective_default_server_url())
                        self._send_json(probe_sync_server(target_url, timeout=5.0))
                        return
                    if method == "PUT" and parts == ["sync", "default-server"]:
                        b = self._read_json()
                        self._send_json(sync_manager.set_default_server_url(str(b.get("server_url") or "")))
                        return
                    if method == "PUT" and parts == ["sync", "settings"]:
                        self._send_json(sync_manager.update_settings(self._read_json()))
                        return
                    if method == "GET" and parts == ["sync", "devices"]:
                        self._send_json({"devices": sync_manager.list_devices()})
                        return
                    if method == "DELETE" and len(parts) == 3 and parts[1] == "devices":
                        sync_manager.revoke_device(parts[2])
                        self._send_json({"ok": True})
                        return

                # ---- Vault Security, Master Password & Encrypted Backup ----
                if parts and parts[0] == "vault":
                    if method == "GET" and parts == ["vault", "status"]:
                        self._send_json(store.get_vault_status())
                        return
                    if method == "POST" and parts == ["vault", "unlock"]:
                        body = self._read_json()
                        try:
                            store.crypto.unlock(body.get("password", ""))
                        except VaultError as exc:
                            self._send_json({"error": str(exc)}, 401)
                            return
                        if sync_manager is not None:
                            try:
                                sync_manager.on_vault_unlocked()
                            except Exception:
                                pass
                        self._send_json({"ok": True, "vault": store.get_vault_status()})
                        return
                    if method == "POST" and parts == ["vault", "lock"]:
                        try:
                            store.crypto.lock()
                        except VaultError as exc:
                            self._send_json({"error": str(exc)}, 400)
                            return
                        self._send_json({"ok": True, "vault": store.get_vault_status()})
                        return
                    if method == "POST" and parts == ["vault", "password"]:
                        body = self._read_json()
                        current_pw = body.get("current_password", "")
                        new_pw = body.get("new_password", "")
                        try:
                            if new_pw:
                                store.crypto.set_password(new_pw, current_pw)
                                msg = "Master password enabled" if not current_pw else "Master password updated"
                            else:
                                store.crypto.remove_password(current_pw)
                                msg = "Master password removed"
                        except VaultError as exc:
                            self._send_json({"error": str(exc)}, 400)
                            return
                        self._send_json({"ok": True, "message": msg, "vault": store.get_vault_status()})
                        return
                    if method == "POST" and parts == ["vault", "migrate-v2"]:
                        try:
                            migrated = store.migrate_vault_to_v2()
                        except VaultError as exc:
                            self._send_json({"error": str(exc)}, 400)
                            return
                        if sync_manager is not None and migrated > 0:
                            sync_manager.notify_local_change()
                        self._send_json({"ok": True, "migrated": migrated, "vault": store.get_vault_status()})
                        return
                    if method == "POST" and parts == ["vault", "export-encrypted"]:
                        body = self._read_json()
                        try:
                            blob = store.export_encrypted_vault(body.get("passphrase", ""))
                        except VaultError as exc:
                            self._send_json({"error": str(exc)}, 400)
                            return
                        self._send_json(blob)
                        return
                    if method == "POST" and parts == ["vault", "import-encrypted"]:
                        body = self._read_json()
                        try:
                            counts = store.import_encrypted_vault(
                                body.get("backup_data"),
                                body.get("passphrase", ""),
                                body.get("mode", "merge"),
                            )
                        except VaultError as exc:
                            self._send_json({"error": str(exc)}, 400)
                            return
                        self._send_json({"ok": True, "restored": counts})
                        return

                # ---- Bootstrap & Workspaces ----
                if method == "GET" and parts == ["bootstrap"]:
                    if sync_manager is not None and not sync_manager.is_logged_in:
                        with store._lock, store._connect() as conn:
                            db_settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
                        settings = {**store.DEFAULT_SETTINGS, **db_settings}
                        minimal_settings = {
                            k: settings.get(k, store.DEFAULT_SETTINGS.get(k, ""))
                            for k in ("surface_theme", "accent_color", "ui_density", "font_scale")
                        }
                        self._send_json({
                            "auth_required": True,
                            "locked": False,
                            "app_version": APP_VERSION,
                            "settings": minimal_settings,
                            "sync": sync_manager.get_status(),
                            "vault": {"password_protected": store.crypto.is_password_protected},
                        })
                        return
                    ws_id = qs.get("workspace_id", [None])[0]
                    boot = store.get_bootstrap(ws_id)
                    boot["auth_required"] = False
                    if sync_manager is not None:
                        boot["sync"] = sync_manager.get_status()
                    self._send_json(boot)
                    return

                if method == "POST" and parts == ["workspaces"]:
                    body = self._read_json()
                    ws = store.create_workspace(
                        body.get("name", ""), body.get("team_name", ""), body.get("default_env", "Production")
                    )
                    self._send_json(ws, 201)
                    return

                if method == "PUT" and len(parts) == 2 and parts[0] == "workspaces":
                    ws = store.update_workspace(parts[1], self._read_json())
                    self._send_json(ws)
                    return

                if method == "POST" and parts == ["workspace", "clear"]:
                    body = self._read_json()
                    store.clear_workspace_data(body.get("workspace_id", "ws_acme_studio"))
                    self._send_json({"ok": True})
                    return

                if method == "POST" and parts == ["updates", "acknowledge"]:
                    settings = store.update_settings({"last_seen_version": APP_VERSION})
                    info = get_update_info(
                        settings.get("last_seen_version", APP_VERSION),
                        settings.get("show_update_popups", "true").lower() == "true",
                    )
                    self._send_json({"ok": True, "update_info": info})
                    return

                if method == "GET" and parts == ["activity"]:
                    data = store.get_bootstrap()
                    self._send_json({"logs": data["activity_logs"]})
                    return

                if method == "PUT" and parts == ["settings"]:
                    settings = store.update_settings(self._read_json())
                    self._send_json({"settings": settings})
                    return

                if method == "POST" and parts == ["settings", "rotate-ext-token"]:
                    tok = store.rotate_extension_token()
                    self._send_json({"extension_token": tok})
                    return

                if method == "GET" and parts == ["backup", "export"]:
                    self._send_text(
                        json.dumps(store.export_backup(), indent=2),
                        "application/json; charset=utf-8",
                        200,
                        "devflow-workspace-backup.json",
                    )
                    return

                # ---- Native OS pickers ----
                if method == "POST" and parts == ["native", "pick-folder"]:
                    chosen = _native_pick("folder")
                    self._send_json({"path": chosen})
                    return

                if method == "POST" and parts == ["native", "pick-file"]:
                    chosen = _native_pick("file")
                    self._send_json({"path": chosen})
                    return

                # ---- Password Manager (Free Tier — available to all plans) ----
                if parts and parts[0] == "passwords":
                    if method == "GET" and len(parts) == 1:
                        ws_id = qs.get("workspace_id", ["ws_acme_studio"])[0]
                        self._send_json({"passwords": store.list_passwords(ws_id)})
                        return
                    if method == "POST" and len(parts) == 1:
                        self._send_json(store.create_password(self._read_json()), 201)
                        return
                    if method == "POST" and parts == ["passwords", "generate"]:
                        b = self._read_json()
                        self._send_json(
                            password_tools.generate_password(
                                length=int(b.get("length") or 20),
                                upper=bool(b.get("upper", True)),
                                lower=bool(b.get("lower", True)),
                                digits=bool(b.get("digits", True)),
                                symbols=bool(b.get("symbols", True)),
                                passphrase=bool(b.get("passphrase", False)),
                                words=int(b.get("words") or 4),
                            )
                        )
                        return
                    if method == "POST" and parts in (["passwords", "import-csv"], ["passwords", "import"]):
                        b = self._read_json()
                        created = store.import_passwords_csv(
                            b.get("csv_text", b.get("text", "")),
                            b.get("workspace_id", "ws_acme_studio"),
                            filename=str(b.get("filename") or ""),
                        )
                        self._send_json({"imported": len(created), "passwords": created}, 201)
                        return
                    if method == "GET" and parts == ["passwords", "export-csv"]:
                        ws_id = qs.get("workspace_id", ["ws_acme_studio"])[0]
                        self._send_text(store.export_passwords_csv(ws_id), "text/csv; charset=utf-8", 200, "acme-passwords.csv")
                        return
                    if method == "POST" and parts == ["passwords", "breach-audit"]:
                        b = self._read_json()
                        ws_id = b.get("workspace_id") or "ws_acme_studio"
                        self._send_json(store.check_all_passwords_breaches(ws_id))
                        return
                    if method == "GET" and parts == ["passwords", "totp-all"]:
                        ws_id = qs.get("workspace_id", ["ws_acme_studio"])[0]
                        self._send_json(store.get_all_password_totps(ws_id))
                        return
                    if len(parts) == 2:
                        pid = parts[1]
                        if method == "PUT":
                            self._send_json(store.update_password(pid, self._read_json()))
                            return
                        if method == "DELETE":
                            store.delete_password(pid)
                            self._send_json({"ok": True})
                            return
                    if len(parts) == 3 and parts[2] == "reveal" and method == "POST":
                        self._send_json(store.reveal_password(parts[1]))
                        return
                    if len(parts) == 3 and parts[2] == "totp" and method == "GET":
                        self._send_json(store.get_password_totp(parts[1]))
                        return
                    if len(parts) == 3 and parts[2] == "breach-check" and method == "POST":
                        self._send_json(store.check_password_breach(parts[1]))
                        return

                # ---- Encrypted Secure Notes, Recovery Codes & SSH Keys (Free Tier) ----
                if parts and parts[0] == "notes":
                    if method == "GET" and len(parts) == 1:
                        ws_id = qs.get("workspace_id", ["ws_acme_studio"])[0]
                        self._send_json({"notes": store.list_notes(ws_id)})
                        return
                    if method == "POST" and len(parts) == 1:
                        self._send_json(store.create_note(self._read_json()), 201)
                        return
                    if method == "POST" and parts == ["notes", "import-ssh"]:
                        b = self._read_json()
                        ws_id = b.get("workspace_id") or "ws_acme_studio"
                        ssh_dir = b.get("ssh_dir") or None
                        self._send_json(store.import_local_ssh_keys(ws_id, ssh_dir))
                        return
                    if method == "POST" and parts == ["notes", "generate-ssh"]:
                        b = self._read_json()
                        try:
                            self._send_json(store.generate_ssh_keypair(b.get("comment") or "acme-ai-studio"))
                        except RuntimeError as exc:
                            self._send_json({"error": str(exc)}, 400)
                        return
                    if len(parts) == 2:
                        nid = parts[1]
                        if method == "PUT":
                            self._send_json(store.update_note(nid, self._read_json()))
                            return
                        if method == "DELETE":
                            store.delete_note(nid)
                            self._send_json({"ok": True})
                            return
                    if len(parts) == 3 and parts[2] == "reveal" and method == "POST":
                        self._send_json(store.reveal_note(parts[1]))
                        return

                # ---- API Keys ----
                if parts and parts[0] == "keys":
                    if method == "GET" and parts == ["keys", "export-env"]:
                        self._send_text(store.export_env(), "text/plain; charset=utf-8", 200, "devflow.env")
                        return
                    if method == "POST" and parts == ["keys", "import-env"]:
                        body = self._read_json()
                        created = store.import_env(
                            body.get("env_text", ""),
                            body.get("environment", "Development"),
                            body.get("workspace_id", "ws_acme_studio"),
                        )
                        self._send_json({"imported": len(created), "keys": created}, 201)
                        return
                    if method == "POST" and len(parts) == 1:
                        body = self._read_json()
                        store.check_key_create_quota(body.get("workspace_id") or "ws_acme_studio")
                        self._send_json(store.create_key(body), 201)
                        return
                    if len(parts) == 2:
                        kid = parts[1]
                        if method == "PUT":
                            self._send_json(store.update_key(kid, self._read_json()))
                            return
                        if method == "DELETE":
                            store.delete_key(kid)
                            self._send_json({"ok": True})
                            return
                    if len(parts) == 3 and method == "GET" and parts[2] == "snippets":
                        store.require_feature("code_snippets_env_sync")
                        inc = qs.get("include_secret", ["false"])[0].lower() == "true"
                        self._send_json(store.get_key_snippets(parts[1], include_secret=inc))
                        return
                    if len(parts) == 3 and method == "GET" and parts[2] == "rotations":
                        self._send_json({"rotations": store.get_key_rotations(parts[1])})
                        return
                    if len(parts) == 3 and method == "POST":
                        kid, action = parts[1], parts[2]
                        if action == "reveal":
                            self._send_json(store.reveal_key(kid))
                            return
                        if action == "test":
                            self._send_json(store.test_key(kid))
                            return
                        if action == "rotate":
                            self._send_json(store.rotate_key(kid, self._read_json()))
                            return

                # ---- Databases ----
                if parts and parts[0] == "databases":
                    if method == "POST" and len(parts) == 1:
                        self._send_json(store.create_database(self._read_json()), 201)
                        return
                    if len(parts) == 2:
                        did = parts[1]
                        if method == "GET":
                            self._send_json(store.get_database(did, include_schema=False))
                            return
                        if method == "PUT":
                            self._send_json(store.update_database(did, self._read_json()))
                            return
                        if method == "DELETE":
                            store.delete_database(did)
                            self._send_json({"ok": True})
                            return
                    if len(parts) == 3:
                        did, action = parts[1], parts[2]
                        db_rec = store.get_database(did, include_schema=True)
                        if method == "POST" and action == "test":
                            res = db_studio.test_connection(db_rec)
                            updates: Dict[str, Any] = {
                                "status": res.get("status", db_rec["status"]),
                                "health_label": res.get("health_label", db_rec["health_label"]),
                            }
                            if res.get("latency_ms"):
                                updates["latency_ms"] = res["latency_ms"]
                            if res.get("metric_label"):
                                updates["metric_label"] = res["metric_label"]
                            if res.get("ok"):
                                store.update_database(did, updates)
                            self._send_json(res)
                            return
                        if method == "GET" and action == "tables":
                            self._send_json(db_studio.list_tables(db_rec))
                            return
                        if method == "POST" and action == "query":
                            body = self._read_json()
                            self._send_json(db_studio.execute_query(db_rec, body.get("sql", "")))
                            return
                    if len(parts) == 4 and parts[2] == "tables" and method == "GET":
                        did, tname = parts[1], parts[3]
                        db_rec = store.get_database(did, include_schema=True)
                        limit = int(qs.get("limit", ["100"])[0])
                        offset = int(qs.get("offset", ["0"])[0])
                        search = qs.get("search", [""])[0]
                        self._send_json(db_studio.get_table_rows(db_rec, tname, limit, offset, search))
                        return
                    if len(parts) == 5 and parts[2] == "tables" and parts[4] == "rows":
                        did, tname = parts[1], parts[3]
                        db_rec = store.get_database(did, include_schema=True)
                        body = self._read_json()
                        if method == "POST":
                            res, new_schema = db_studio.insert_row(db_rec, tname, body.get("values") or {})
                            if new_schema is not None:
                                store.update_database(did, {"schema": new_schema})
                            self._send_json(res, 201)
                            return
                        if method == "PUT":
                            res, new_schema = db_studio.update_row(
                                db_rec,
                                tname,
                                body.get("pk_column", "id"),
                                body.get("pk_value"),
                                body.get("values") or {},
                            )
                            if new_schema is not None:
                                store.update_database(did, {"schema": new_schema})
                            self._send_json(res)
                            return
                        if method == "DELETE":
                            res, new_schema = db_studio.delete_row(
                                db_rec, tname, body.get("pk_column", "id"), body.get("pk_value")
                            )
                            if new_schema is not None:
                                store.update_database(did, {"schema": new_schema})
                            self._send_json(res)
                            return

                # ---- Projects & Cloud Storage ----
                if parts and parts[0] == "projects":
                    if method == "POST" and len(parts) == 1:
                        body = self._read_json()
                        store.check_project_create_quota(
                            body.get("workspace_id") or "ws_acme_studio",
                            body.get("kind") or "local",
                        )
                        self._send_json(store.create_project(body), 201)
                        return
                    if len(parts) == 2:
                        pid = parts[1]
                        if method == "PUT":
                            existing = store.get_project(pid)
                            body = self._read_json()
                            new_kind = (body.get("kind") or existing.get("kind") or "local").lower()
                            if existing.get("kind") == "cloud" or new_kind == "cloud":
                                store.require_feature("edit_storage")
                            self._send_json(store.update_project(pid, body))
                            return
                        if method == "DELETE":
                            existing = store.get_project(pid)
                            if existing.get("kind") == "cloud":
                                store.require_feature("edit_storage")
                            store.delete_project(pid)
                            self._send_json({"ok": True})
                            return
                    if len(parts) == 3:
                        pid, action = parts[1], parts[2]
                        proj = store.get_project(pid)
                        if method == "GET" and action == "files":
                            subpath = qs.get("path", [""])[0]
                            self._send_json(store.list_project_storage(pid, subpath))
                            return
                        if method == "GET" and action == "file":
                            store.require_feature("storage_editor")
                            rel = qs.get("path", [""])[0]
                            try:
                                self._send_json(store.read_project_file(pid, rel))
                            except FileNotFoundError as exc:
                                self._send_json({"error": str(exc)}, 404)
                            return
                        if method == "PUT" and action == "file":
                            store.require_feature("storage_editor")
                            body = self._read_json()
                            self._send_json(store.write_project_file(pid, body.get("path", ""), body.get("content", "")))
                            return
                        if method == "DELETE" and action == "file":
                            store.require_feature("storage_editor")
                            rel = qs.get("path", [""])[0]
                            try:
                                self._send_json(store.delete_project_storage(pid, rel))
                            except FileNotFoundError as exc:
                                self._send_json({"error": str(exc)}, 404)
                            return
                        if method == "POST" and action == "mkdir":
                            store.require_feature("storage_editor")
                            body = self._read_json()
                            self._send_json(store.mkdir_project_storage(pid, body.get("path", "")), 201)
                            return
                        if method == "POST" and action == "rename":
                            store.require_feature("storage_editor")
                            body = self._read_json()
                            try:
                                self._send_json(store.rename_project_storage(pid, body.get("old_path", ""), body.get("new_path", "")))
                            except FileNotFoundError as exc:
                                self._send_json({"error": str(exc)}, 404)
                            return
                        if method == "POST" and action == "upload":
                            store.require_feature("storage_editor")
                            body = self._read_json()
                            self._send_json(store.upload_project_file(pid, body.get("path", ""), body.get("content_base64", "")), 201)
                            return
                        if method == "GET" and action == "env-export":
                            env_text = store.export_env(project_id=pid)
                            self._send_text(env_text, "text/plain; charset=utf-8", 200, f"{proj['name']}.env")
                            return
                        if method == "POST" and action == "open-os":
                            ok = _open_in_os(proj["path_or_bucket"])
                            self._send_json({"ok": ok, "path": proj["path_or_bucket"]})
                            return
                        if method == "POST" and action == "sync-env":
                            store.require_feature("code_snippets_env_sync")
                            body = self._read_json()
                            self._send_json(store.sync_project_env_file(pid, bool(body.get("ensure_gitignore"))))
                            return

                # ---- Workflows ----
                if parts and parts[0] == "workflows":
                    if method == "POST" and len(parts) == 1:
                        self._send_json(store.create_workflow(self._read_json()), 201)
                        return
                    if len(parts) == 2:
                        wid = parts[1]
                        if method == "PUT":
                            self._send_json(store.update_workflow(wid, self._read_json()))
                            return
                        if method == "DELETE":
                            store.delete_workflow(wid)
                            self._send_json({"ok": True})
                            return
                    if len(parts) == 3 and parts[2] == "run" and method == "POST":
                        self._send_json(store.run_workflow(parts[1]))
                        return

                # ---- Billing, Subscriptions & Stripe Checkout (hidden while in beta) ----
                if SUBSCRIPTIONS_ENABLED and parts and parts[0] == "billing":
                    if method == "GET" and parts == ["billing", "state"]:
                        self._send_json(store.get_billing_state())
                        return
                    if method == "PUT" and parts == ["billing", "stripe-config"]:
                        self._send_json(store.save_stripe_config(self._read_json()))
                        return
                    if method == "POST" and parts == ["billing", "checkout"]:
                        b = self._read_json()
                        tier = normalize_tier(b.get("plan_tier", "PRO"))
                        cycle = "yearly" if str(b.get("billing_cycle", "monthly")).lower() == "yearly" else "monthly"
                        use_trial = bool(b.get("use_trial", True))
                        req_mode = str(b.get("mode") or "auto").lower()
                        cfg = store.get_stripe_runtime_config()
                        price_id = cfg["prices"].get(f"{tier}_{cycle}", "")
                        if tier != "Free" and req_mode != "sandbox" and cfg["secret_key"] and price_id:
                            plan_info = PLAN_BY_ID[tier]
                            session = billing.create_stripe_checkout_session(
                                secret_key=cfg["secret_key"],
                                price_id=price_id,
                                customer_email=str(b.get("customer_email") or ""),
                                tier=tier,
                                cycle=cycle,
                                trial_days=int(plan_info.get("trial_days") or 7) if use_trial else 0,
                            )
                            self._send_json({"mode": "stripe", "checkout_url": session["url"], "session_id": session["id"]})
                            return
                        res = store.activate_subscription(tier, cycle, use_trial=use_trial, provider="sandbox")
                        if sync_manager:
                            sync_manager.sync_plan_tier(store.get_plan_tier())
                        self._send_json({"mode": "sandbox", **res})
                        return
                    if method == "POST" and parts == ["billing", "portal"]:
                        b_state = store.get_billing_state()
                        cust_id = b_state["subscription"].get("stripe_customer_id") or ""
                        cfg = store.get_stripe_runtime_config()
                        if cust_id and cfg["secret_key"]:
                            portal = billing.create_stripe_portal_session(cfg["secret_key"], cust_id)
                            self._send_json({"mode": "stripe", "url": portal["url"]})
                            return
                        self._send_json({"mode": "sandbox", "url": ""})
                        return
                    if method == "POST" and parts == ["billing", "cancel"]:
                        b = self._read_json()
                        res = store.cancel_subscription(immediate=bool(b.get("immediate")))
                        if sync_manager:
                            sync_manager.sync_plan_tier(store.get_plan_tier())
                        self._send_json(res)
                        return
                    if method == "POST" and parts == ["billing", "reactivate"]:
                        res = store.reactivate_subscription()
                        if sync_manager:
                            sync_manager.sync_plan_tier(store.get_plan_tier())
                        self._send_json(res)
                        return
                    if method == "POST" and parts == ["billing", "stripe-webhook"]:
                        length = int(self.headers.get("Content-Length", "0") or "0")
                        raw_bytes = self.rfile.read(length) if length > 0 else b"{}"
                        sig = self.headers.get("Stripe-Signature", "")
                        cfg = store.get_stripe_runtime_config()
                        if cfg["webhook_secret"]:
                            if not billing.verify_stripe_signature(raw_bytes, sig, cfg["webhook_secret"]):
                                self._send_json({"error": "Invalid Stripe-Signature"}, 400)
                                return
                        ev = json.loads(raw_bytes.decode("utf-8"))
                        etype = ev.get("type", "")
                        obj = (ev.get("data") or {}).get("object") or {}
                        meta = obj.get("metadata") or {}
                        if etype == "checkout.session.completed":
                            store.activate_subscription(
                                meta.get("plan_tier", "PRO"),
                                meta.get("billing_cycle", "monthly"),
                                use_trial=False,
                                provider="stripe",
                                stripe_customer_id=str(obj.get("customer") or ""),
                                stripe_subscription_id=str(obj.get("subscription") or ""),
                            )
                        elif etype == "customer.subscription.deleted":
                            store.activate_subscription("Free", "monthly", use_trial=False, provider="stripe")
                        self._send_json({"received": True, "type": etype})
                        return

                # ---- PRO & MAX Early Access Labs ----
                if parts and parts[0] == "early-access":
                    if method == "POST" and parts == ["early-access", "enhance-prompt"]:
                        store.require_feature("early_access_pro")
                        b = self._read_json()
                        self._send_json(billing.enhance_prompt_locally(b.get("prompt", "")))
                        return
                    if method == "GET" and parts == ["early-access", "env-drift"]:
                        store.require_feature("early_access_pro")
                        pid = qs.get("project_id", [""])[0]
                        self._send_json(store.check_project_env_drift(pid))
                        return
                    if method == "GET" and parts == ["early-access", "rotation-plan"]:
                        store.require_feature("early_access_max")
                        self._send_json(store.get_rotation_advisor_plan())
                        return

                # ---- Plan Entitlements & Billing Switcher ----
                if parts and parts[0] == "entitlements":
                    if method == "GET" and len(parts) == 1:
                        self._send_json(get_entitlements(store.get_plan_tier(), store.is_tier_enforcement_enabled()))
                        return
                    if SUBSCRIPTIONS_ENABLED and method == "PUT" and parts == ["entitlements", "plan"]:
                        body = self._read_json()
                        updates: Dict[str, Any] = {}
                        if "plan_tier" in body:
                            updates["plan_tier"] = body["plan_tier"]
                        if "enforce_tiers" in body:
                            updates["enforce_tiers"] = "true" if body["enforce_tiers"] else "false"
                        store.update_settings(updates)
                        if sync_manager:
                            sync_manager.sync_plan_tier(store.get_plan_tier())
                        self._send_json(get_entitlements(store.get_plan_tier(), store.is_tier_enforcement_enabled()))
                        return

                # ---- Analytics & Spend Dashboard ----
                if method == "GET" and parts == ["analytics"]:
                    store.require_feature("analytics_dashboard")
                    ws_id = qs.get("workspace_id", ["ws_acme_studio"])[0]
                    self._send_json(store.get_analytics(ws_id))
                    return

                # ---- API Playground ----
                if parts and parts[0] == "playground":
                    if method == "POST" and parts == ["playground", "send"]:
                        store.require_feature("api_playground")
                        body = self._read_json()
                        res = playground.execute_playground_request(body, store.resolve_key_secret_by_ref)
                        if body.get("save_id"):
                            try:
                                store.save_request({**body, "id": body["save_id"], "last_status": res["status_code"], "last_latency_ms": res["latency_ms"]})
                            except Exception:
                                pass
                        self._send_json(res)
                        return
                    if parts == ["playground", "requests"]:
                        if method == "GET":
                            self._send_json({"requests": store.list_saved_requests()})
                            return
                        if method == "POST":
                            store.require_feature("api_playground")
                            self._send_json(store.save_request(self._read_json()), 201)
                            return
                    if len(parts) == 3 and parts[1] == "requests" and method == "DELETE":
                        store.delete_saved_request(parts[2])
                        self._send_json({"ok": True})
                        return

                # ---- Security Center, Secret Scanner & One-Time Shares ----
                if parts and parts[0] == "security":
                    if method == "GET" and parts == ["security", "hygiene"]:
                        self._send_json(store.get_hygiene_audit())
                        return
                    if method == "POST" and parts == ["security", "scan"]:
                        store.require_feature("security_scanner")
                        body = self._read_json()
                        self._send_json(security_tools.scan_directory_for_secrets(body.get("directory", "")))
                        return
                    if method == "POST" and parts == ["security", "verify-all"]:
                        self._send_json(store.verify_all_keys())
                        return
                    if method == "POST" and parts == ["security", "share"]:
                        store.require_feature("one_time_share")
                        body = self._read_json()
                        kid = body.get("key_id") or ""
                        rev = store.reveal_key(kid)
                        ttl = int(body.get("ttl_minutes") or 60)
                        blob = security_tools.create_encrypted_share_payload(rev["name"], rev["secret"], body.get("passphrase", ""), ttl)
                        remote = sync_manager.create_remote_share(blob, ttl) if sync_manager else None
                        self._send_json({"blob": blob, "remote_share": remote, "name": rev["name"], "ttl_minutes": ttl})
                        return

                # ---- Shared Team Vaults & Compliance Audit ----
                if parts and parts[0] == "teams":
                    if method == "GET" and parts == ["teams", "audit-export"]:
                        self._send_text(store.export_compliance_audit_csv(), "text/csv; charset=utf-8", 200, "acme-compliance-audit.csv")
                        return
                    if parts == ["teams"]:
                        if method == "GET":
                            self._send_json({"teams": store.list_team_vaults()})
                            return
                        if method == "POST":
                            store.require_feature("team_vaults")
                            self._send_json(store.create_team_vault(self._read_json()), 201)
                            return
                    if len(parts) == 2 and method == "DELETE":
                        store.require_feature("team_vaults")
                        store.delete_team_vault(parts[1])
                        self._send_json({"ok": True})
                        return
                    if len(parts) == 3 and parts[2] == "members" and method == "POST":
                        store.require_feature("team_vaults")
                        self._send_json(store.add_team_member(parts[1], self._read_json()), 201)
                        return
                    if len(parts) == 4 and parts[2] == "members" and method == "DELETE":
                        store.require_feature("team_vaults")
                        store.remove_team_member(parts[1], parts[3])
                        self._send_json({"ok": True})
                        return

                # ---- Revision Time-Machine (Local + Cloud) ----
                if parts and parts[0] == "revisions":
                    if method == "GET" and parts == ["revisions"]:
                        local_revs = store.list_local_revisions()
                        cloud_revs = sync_manager.list_revisions() if sync_manager else []
                        self._send_json({"revisions": cloud_revs + local_revs})
                        return
                    if method == "POST" and parts == ["revisions", "snapshot"]:
                        body = self._read_json()
                        self._send_json(store.create_local_revision(body.get("note", "Manual snapshot")), 201)
                        return
                    if method == "POST" and len(parts) == 3 and parts[2] == "restore":
                        store.require_feature("cloud_revision_history")
                        rid = parts[1]
                        if rid.startswith("cloud:") and sync_manager:
                            counts = sync_manager.restore_revision(int(rid.split(":", 1)[1]))
                        else:
                            counts = store.restore_local_revision(rid)
                        self._send_json({"ok": True, "restored": counts})
                        return

                # ---- Unified AI Hub (Local Agents, Cloud Accounts, Chats, Compare, Prompts, Context) ----
                if parts and parts[0] == "ai":
                    if method == "GET" and parts == ["ai", "local-servers", "discover"]:
                        self._send_json({"servers": ai_engine.discover_local_servers()})
                        return
                    if method == "POST" and parts == ["ai", "accounts", "sync-from-vault"]:
                        body = self._read_json()
                        self._send_json(store.sync_vault_keys_to_ai_accounts(body.get("workspace_id", "ws_acme_studio")))
                        return
                    if method == "POST" and len(parts) == 4 and parts[1] == "chats" and parts[3] == "stream":
                        cid = parts[2]
                        body = self._read_json()
                        chat = store.get_ai_chat(cid)
                        aid = body.get("account_id") or chat.get("account_id") or ""
                        if not aid:
                            raise ValueError("Select a Local Agent or Cloud AI Account first.")
                        acc, secret = store.get_ai_account_with_secret(aid)
                        model = body.get("model") or chat.get("model") or acc.get("default_model") or ""
                        prompt_text = (body.get("prompt") or "").strip()
                        attachments = body.get("attachments") or []
                        sys_prompt = body.get("system_prompt") or chat.get("system_prompt") or acc.get("system_prompt") or ""
                        if not prompt_text:
                            raise ValueError("Prompt cannot be empty")
                        history = store.list_ai_messages(cid)
                        user_msg = store.add_ai_message(cid, "user", prompt_text, attachments=attachments)
                        if (chat.get("title") or "New Chat").strip() == "New Chat":
                            auto_title = prompt_text.replace("\n", " ").strip()[:46]
                            store.update_ai_chat(cid, {"title": auto_title})
                        augmented_user = prompt_text
                        if attachments:
                            blocks = [f"--- Context ({a.get('kind')}: {a.get('label')}) ---\n{a.get('content', '')}" for a in attachments]
                            augmented_user = "\n\n".join(blocks) + f"\n\n--- User Prompt ---\n{prompt_text}"
                        api_msgs = [{"role": m["role"], "content": m["content"]} for m in history] + [{"role": "user", "content": augmented_user}]

                        self.send_response(200)
                        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                        self.send_header("Cache-Control", "no-cache")
                        self.send_header("Connection", "close")
                        self.end_headers()

                        def _sse(ev_name: str, payload_obj: Any) -> None:
                            chunk = f"event: {ev_name}\ndata: {json.dumps(payload_obj)}\n\n".encode("utf-8")
                            self.wfile.write(chunk)
                            self.wfile.flush()

                        _sse("user", {"user_message": user_msg})
                        try:
                            for ev in ai_engine.stream_prompt(
                                acc, secret, model, api_msgs,
                                system_prompt=sys_prompt,
                                temperature=float(body.get("temperature", chat.get("temperature", 0.7))),
                                max_tokens=int(body.get("max_tokens", chat.get("max_tokens", 2048))),
                                session_id=chat.get("cli_session_id", ""),
                            ):
                                if ev["type"] == "delta":
                                    _sse("delta", {"text": ev["text"]})
                                elif ev["type"] == "done":
                                    if ev.get("session_id"):
                                        store.update_ai_chat(cid, {"cli_session_id": ev["session_id"]})
                                    assistant_msg = store.add_ai_message(
                                        cid, "assistant", ev["content"],
                                        model=ev["model"], account_name=acc["name"],
                                        input_tokens=ev["input_tokens"], output_tokens=ev["output_tokens"],
                                        cost_usd=ev["cost_usd"], latency_ms=ev["latency_ms"],
                                    )
                                    store.record_ai_usage(
                                        chat["workspace_id"], aid, acc["name"], acc["provider"],
                                        ev["model"], cid, ev["input_tokens"], ev["output_tokens"],
                                        ev["cost_usd"], ev["latency_ms"],
                                    )
                                    if sync_manager:
                                        sync_manager.notify_local_change()
                                    _sse("done", {"assistant_message": assistant_msg, "chat": store.get_ai_chat(cid)})
                        except Exception as stream_exc:
                            _sse("error", {"error": str(stream_exc)})
                        return
                    # Zero-API-Key Subscription CLIs detection & OAuth login launcher
                    if method == "GET" and parts == ["ai", "subscription-clis"]:
                        self._send_json({"clis": ai_engine.detect_subscription_clis()})
                        return
                    if method == "POST" and len(parts) == 4 and parts[1] == "subscription-clis" and parts[3] == "login":
                        res = ai_engine.launch_cli_login(parts[2])
                        self._send_json(res)
                        return

                    # Accounts & Local Agents
                    if len(parts) >= 2 and parts[1] == "accounts":
                        if method == "POST" and len(parts) == 2:
                            b = self._read_json()
                            if (b.get("kind") or "") == "local_agent":
                                store.require_feature("manage_local_agents")
                            self._send_json(store.create_ai_account(b), 201)
                            return
                        if len(parts) == 3:
                            aid = parts[2]
                            if method == "PUT":
                                b = self._read_json()
                                existing_acc, _ = store.get_ai_account_with_secret(aid)
                                if (b.get("kind") or existing_acc.get("kind")) == "local_agent":
                                    store.require_feature("manage_local_agents")
                                self._send_json(store.update_ai_account(aid, b))
                                return
                            if method == "DELETE":
                                store.delete_ai_account(aid)
                                self._send_json({"ok": True})
                                return
                        if len(parts) == 4:
                            aid, act = parts[2], parts[3]
                            acc, secret = store.get_ai_account_with_secret(aid)
                            if method == "POST" and act == "ping":
                                res = ai_engine.ping_account(acc, secret)
                                upd = {"status": res["status"], "latency_ms": res["latency_ms"]}
                                if res.get("models"):
                                    upd["models"] = res["models"]
                                    if not acc.get("default_model"):
                                        upd["default_model"] = res["models"][0]
                                store.update_ai_account(aid, upd)
                                self._send_json(res)
                                return
                            if method == "POST" and act == "start":
                                st = ai_engine.process_manager.start(aid, acc.get("start_command", ""), acc.get("working_dir", ""))
                                store.update_ai_account(aid, {"status": "Running"})
                                store.log_activity(acc["workspace_id"], "ai", "Started Agent", acc["name"], f"PID {st.get('pid')}", "success")
                                self._send_json(st)
                                return
                            if method == "POST" and act == "stop":
                                st = ai_engine.process_manager.stop(aid)
                                store.update_ai_account(aid, {"status": "Stopped"})
                                store.log_activity(acc["workspace_id"], "ai", "Stopped Agent", acc["name"], "Process terminated", "warning")
                                self._send_json(st)
                                return
                            if method == "GET" and act == "logs":
                                self._send_json(ai_engine.process_manager.status(aid))
                                return
                            if method == "POST" and act == "launch-web":
                                res = ai_engine.launch_web_account(acc, store.data_dir)
                                store.update_ai_account(aid, {"status": "Signed-In Web App"})
                                store.log_activity(acc["workspace_id"], "ai", "Opened Account", acc["name"], res.get("url") or "Desktop IDE", "success")
                                self._send_json(res)
                                return
                            if method == "POST" and act == "reset-usage":
                                self._send_json(store.reset_ai_account_usage(aid))
                                return
                            if method == "POST" and act == "quick-prompt":
                                body = self._read_json()
                                prompt_text = (body.get("prompt") or "").strip()
                                model = body.get("model") or acc.get("default_model") or ""
                                res = ai_engine.send_prompt(acc, secret, model, [{"role": "user", "content": prompt_text}], system_prompt=body.get("system_prompt", ""))
                                store.record_ai_usage(acc["workspace_id"], aid, acc["name"], acc["provider"], res["model"], "", res["input_tokens"], res["output_tokens"], res["cost_usd"], res["latency_ms"])
                                self._send_json(res)
                                return

                    # AI Projects
                    if len(parts) >= 2 and parts[1] == "projects":
                        if method == "POST" and len(parts) == 2:
                            self._send_json(store.create_ai_project(self._read_json()), 201)
                            return
                        if len(parts) == 3:
                            if method == "PUT":
                                self._send_json(store.update_ai_project(parts[2], self._read_json()))
                                return
                            if method == "DELETE":
                                store.delete_ai_project(parts[2])
                                self._send_json({"ok": True})
                                return

                    # Chats & Messages
                    if len(parts) >= 2 and parts[1] == "chats":
                        if method == "POST" and len(parts) == 2:
                            self._send_json(store.create_ai_chat(self._read_json()), 201)
                            return
                        if len(parts) == 3:
                            cid = parts[2]
                            if method == "PUT":
                                self._send_json(store.update_ai_chat(cid, self._read_json()))
                                return
                            if method == "DELETE":
                                store.delete_ai_chat(cid)
                                self._send_json({"ok": True})
                                return
                        if len(parts) == 4:
                            cid, act = parts[2], parts[3]
                            if method == "GET" and act == "messages":
                                self._send_json({"chat": store.get_ai_chat(cid), "messages": store.list_ai_messages(cid)})
                                return
                            if method == "GET" and act == "export":
                                fmt = (qs.get("format", ["md"])[0] or "md").lower()
                                chat = store.get_ai_chat(cid)
                                safe_title = "".join(c if c.isalnum() or c in "-_" else "_" for c in chat["title"])[:40] or "chat"
                                if fmt == "json":
                                    payload = {"chat": chat, "messages": store.list_ai_messages(cid)}
                                    self._send_text(json.dumps(payload, indent=2), "application/json; charset=utf-8", 200, f"{safe_title}.json")
                                else:
                                    self._send_text(store.export_chat_markdown(cid), "text/markdown; charset=utf-8", 200, f"{safe_title}.md")
                                return
                            if method == "POST" and act == "save-message":
                                body = self._read_json()
                                msg = store.add_ai_message(
                                    cid,
                                    body.get("role", "assistant"),
                                    body.get("content", ""),
                                    attachments=body.get("attachments"),
                                    model=body.get("model", ""),
                                    account_name=body.get("account_name", ""),
                                    input_tokens=int(body.get("input_tokens") or 0),
                                    output_tokens=int(body.get("output_tokens") or 0),
                                    cost_usd=float(body.get("cost_usd") or 0.0),
                                    latency_ms=int(body.get("latency_ms") or 0),
                                )
                                self._send_json({"message": msg}, 201)
                                return
                            if method == "POST" and act == "send":
                                body = self._read_json()
                                chat = store.get_ai_chat(cid)
                                aid = body.get("account_id") or chat.get("account_id") or ""
                                if not aid:
                                    raise ValueError("Select a Local Agent or Cloud AI Account first.")
                                acc, secret = store.get_ai_account_with_secret(aid)
                                model = body.get("model") or chat.get("model") or acc.get("default_model") or ""
                                user_text = (body.get("content") or "").strip()
                                attachments = body.get("attachments") or []
                                if not user_text:
                                    raise ValueError("Prompt cannot be empty")
                                # Build augmented prompt with attached project files / DB schemas
                                augmented_user = user_text
                                if attachments:
                                    ctx_blocks = []
                                    for att in attachments:
                                        ctx_blocks.append(f"--- Context ({att.get('kind', 'file')}: {att.get('label', '')}) ---\n{att.get('content', '')}")
                                    augmented_user = "\n\n".join(ctx_blocks) + f"\n\n--- Prompt ---\n{user_text}"
                                history = store.list_ai_messages(cid)
                                user_msg = store.add_ai_message(cid, "user", user_text, attachments=[{"kind": a.get("kind"), "label": a.get("label")} for a in attachments])
                                if chat["title"] == "New Chat":
                                    store.update_ai_chat(cid, {"title": user_text[:48].strip() or "New Chat", "account_id": aid, "model": model})
                                else:
                                    store.update_ai_chat(cid, {"account_id": aid, "model": model})
                                sys_prompt = body.get("system_prompt") or chat.get("system_prompt") or acc.get("system_prompt") or ""
                                auth_mode = (acc.get("auth_mode") or "api_key").lower()
                                if auth_mode == "web_account":
                                    clip_text = f"{sys_prompt}\n\n{augmented_user}" if sys_prompt else augmented_user
                                    launch_res = {"ok": True, "url": acc.get("web_url") or "", "message": "Prompt prepared for signed-in account window"}
                                    if not body.get("no_launch"):
                                        launch_res = ai_engine.launch_web_account(acc, store.data_dir)
                                    self._send_json({
                                        "mode": "web_handoff",
                                        "clipboard_text": clip_text,
                                        "web_url": launch_res.get("url") or acc.get("web_url") or "",
                                        "account_name": acc["name"],
                                        "model": model or "web-account",
                                        "message": launch_res.get("message", "Opened account window"),
                                        "user_message": user_msg,
                                        "chat": store.get_ai_chat(cid),
                                    })
                                    return
                                api_msgs = [{"role": m["role"], "content": m["content"]} for m in history]
                                api_msgs.append({"role": "user", "content": augmented_user})
                                res = ai_engine.send_prompt(
                                    acc, secret, model, api_msgs,
                                    system_prompt=sys_prompt,
                                    temperature=float(body.get("temperature", chat.get("temperature", 0.7))),
                                    max_tokens=int(body.get("max_tokens", chat.get("max_tokens", 2048))),
                                    session_id=chat.get("cli_session_id", ""),
                                )
                                if res.get("session_id"):
                                    store.update_ai_chat(cid, {"cli_session_id": res["session_id"]})
                                assistant_msg = store.add_ai_message(
                                    cid, "assistant", res["content"],
                                    model=res["model"], account_name=acc["name"],
                                    input_tokens=res["input_tokens"], output_tokens=res["output_tokens"],
                                    cost_usd=res["cost_usd"], latency_ms=res["latency_ms"],
                                )
                                store.record_ai_usage(
                                    chat["workspace_id"], aid, acc["name"], acc["provider"],
                                    res["model"], cid, res["input_tokens"], res["output_tokens"],
                                    res["cost_usd"], res["latency_ms"],
                                )
                                self._send_json({"mode": "direct", "user_message": user_msg, "assistant_message": assistant_msg, "chat": store.get_ai_chat(cid)})
                                return

                    # Side-by-Side Compare
                    if method == "POST" and parts == ["ai", "compare"]:
                        body = self._read_json()
                        aid_a = body.get("account_a_id") or ""
                        aid_b = body.get("account_b_id") or ""
                        if not aid_a or not aid_b:
                            raise ValueError("Select both AI Target A and Target B to compare.")
                        acc_a, sec_a = store.get_ai_account_with_secret(aid_a)
                        acc_b, sec_b = store.get_ai_account_with_secret(aid_b)
                        prompt_text = (body.get("prompt") or "").strip()
                        attachments = body.get("attachments") or []
                        if not prompt_text:
                            raise ValueError("Prompt cannot be empty")
                        full_prompt = prompt_text
                        if attachments:
                            blocks = [f"--- Context ({a.get('kind')}: {a.get('label')}) ---\n{a.get('content', '')}" for a in attachments]
                            full_prompt = "\n\n".join(blocks) + f"\n\n--- Prompt ---\n{prompt_text}"
                        msgs = [{"role": "user", "content": full_prompt}]
                        cmp_res = ai_engine.run_compare(
                            {"account": acc_a, "api_key": sec_a, "model": body.get("model_a") or acc_a.get("default_model")},
                            {"account": acc_b, "api_key": sec_b, "model": body.get("model_b") or acc_b.get("default_model")},
                            msgs,
                            system_prompt=body.get("system_prompt") or "",
                            temperature=float(body.get("temperature", 0.7)),
                            max_tokens=int(body.get("max_tokens", 2048)),
                        )
                        if cmp_res["a"]["ok"]:
                            ra = cmp_res["a"]
                            store.record_ai_usage(acc_a["workspace_id"], aid_a, acc_a["name"], acc_a["provider"], ra["model"], body.get("chat_id", ""), ra["input_tokens"], ra["output_tokens"], ra["cost_usd"], ra["latency_ms"])
                        if cmp_res["b"]["ok"]:
                            rb = cmp_res["b"]
                            store.record_ai_usage(acc_b["workspace_id"], aid_b, acc_b["name"], acc_b["provider"], rb["model"], body.get("chat_id", ""), rb["input_tokens"], rb["output_tokens"], rb["cost_usd"], rb["latency_ms"])
                        cmp_res["a"]["account_name"] = acc_a["name"]
                        cmp_res["b"]["account_name"] = acc_b["name"]
                        cmp_res["prompt"] = prompt_text
                        self._send_json(cmp_res)
                        return

                    # Prompt Library
                    if len(parts) >= 2 and parts[1] == "prompts":
                        if method == "POST" and len(parts) == 2:
                            self._send_json(store.create_ai_prompt(self._read_json()), 201)
                            return
                        if len(parts) == 3:
                            if method == "PUT":
                                self._send_json(store.update_ai_prompt(parts[2], self._read_json()))
                                return
                            if method == "DELETE":
                                store.delete_ai_prompt(parts[2])
                                self._send_json({"ok": True})
                                return

                    # Context Attachments (Project File & DB Schema)
                    if method == "GET" and parts == ["ai", "context", "file"]:
                        pid = qs.get("project_id", [""])[0]
                        rel_path = qs.get("rel_path", [""])[0].lstrip("/\\")
                        proj = store.get_project(pid)
                        root = Path(proj["path_or_bucket"]).resolve()
                        target = (root / rel_path).resolve()
                        if not str(target).startswith(str(root)) or not target.exists() or not target.is_file():
                            raise ValueError("File not found or outside project directory")
                        content = target.read_bytes()[:24576].decode("utf-8", errors="replace")
                        self._send_json({"kind": "file", "label": f"{proj['name']}/{rel_path}", "content": content, "size": len(content)})
                        return

                    if method == "GET" and parts == ["ai", "context", "db-schema"]:
                        did = qs.get("db_id", [""])[0]
                        db_rec = store.get_database(did, include_schema=True)
                        tinfo = db_studio.list_tables(db_rec)
                        lines = [f"Database: {db_rec['name']} ({db_rec['engine'].upper()})"]
                        for t in tinfo.get("tables", []):
                            cols_str = ", ".join(f"{c['name']} {c['type']}{' PK' if c.get('pk') else ''}" for c in t.get("columns", []))
                            lines.append(f"- {t['name']} ({t.get('row_count', 0)} rows): {cols_str}")
                        schema_text = "\n".join(lines)
                        self._send_json({"kind": "db_schema", "label": f"Schema: {db_rec['name']}", "content": schema_text, "size": len(schema_text)})
                        return

                self._send_json({"error": f"Not found: {path}"}, 404)
            except PlanRestrictionError as exc:
                self._send_json({"error": str(exc), "required_tier": exc.required_tier, "feature": exc.feature}, 402)
            except VaultLockedError as exc:
                self._send_json({"error": str(exc), "locked": True}, 423)
            except KeyError as exc:
                self._send_json({"error": str(exc)}, 404)
            except ValueError as exc:
                self._send_json({"error": str(exc)}, 400)
            except Exception as exc:
                traceback.print_exc()
                self._send_json({"error": f"Internal error: {exc}"}, 500)

        def do_GET(self) -> None:
            self._route("GET")

        def do_POST(self) -> None:
            self._route("POST")

        def do_PUT(self) -> None:
            self._route("PUT")

        def do_DELETE(self) -> None:
            self._route("DELETE")

        def do_OPTIONS(self) -> None:
            parsed = urlparse(self.path)
            if parsed.path.startswith("/api/ext/"):
                self.send_response(204)
                self._add_ext_cors_headers()
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()

    return DevFlowHandler


def create_server(host: str, port: int, data_dir: Path, frontend_dir: Path) -> Tuple[ThreadingHTTPServer, DevFlowStore]:
    store = DevFlowStore(data_dir)
    sync_manager = CloudSyncManager(store)
    handler = make_handler(store, frontend_dir, sync_manager=sync_manager)
    server = ThreadingHTTPServer((host, port), handler)
    server.daemon_threads = True
    server.sync_manager = sync_manager  # type: ignore[attr-defined]
    return server, store
