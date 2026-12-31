"""Self-hostable & embeddable Zero-Knowledge Sync Backend for Acme AI Studio.

Zero third-party dependencies (Python 3.9+ stdlib + SQLite).
Stores ONLY salted auth verifiers, opaque session tokens, and client-side E2EE vault envelopes.
Bundled inside `acme-backend.exe` so Acme AI Studio works out of the box with zero setup.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
from urllib.parse import unquote, urlparse


from backend.passwords import generate_totp_secret, verify_totp


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def hash_auth_key(auth_key: str, salt_hex: Optional[str] = None) -> Tuple[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", auth_key.encode("utf-8"), salt, 100000, dklen=32)
    return salt.hex(), dk.hex()


class SyncStore:
    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    email TEXT UNIQUE NOT NULL,
                    display_name TEXT NOT NULL DEFAULT '',
                    plan_tier TEXT NOT NULL DEFAULT 'Free',
                    auth_salt TEXT NOT NULL,
                    auth_verifier TEXT NOT NULL,
                    totp_secret TEXT NOT NULL DEFAULT '',
                    totp_enabled INTEGER NOT NULL DEFAULT 0,
                    recovery_salt TEXT NOT NULL DEFAULT '',
                    recovery_verifier TEXT NOT NULL DEFAULT '',
                    recovery_blob_json TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS devices (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    platform TEXT NOT NULL DEFAULT '',
                    token_hash TEXT UNIQUE NOT NULL,
                    last_seen_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS vaults (
                    user_id TEXT PRIMARY KEY,
                    revision INTEGER NOT NULL DEFAULT 0,
                    envelope_json TEXT NOT NULL DEFAULT '',
                    updated_by_device TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS vault_revisions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    envelope_json TEXT NOT NULL,
                    updated_by_device TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS one_time_shares (
                    id TEXT PRIMARY KEY,
                    encrypted_blob_json TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )
            # Non-destructive column migrations for existing local sync DBs
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
            for col_name, col_def in (
                ("totp_secret", "TEXT NOT NULL DEFAULT ''"),
                ("totp_enabled", "INTEGER NOT NULL DEFAULT 0"),
                ("recovery_salt", "TEXT NOT NULL DEFAULT ''"),
                ("recovery_verifier", "TEXT NOT NULL DEFAULT ''"),
                ("recovery_blob_json", "TEXT NOT NULL DEFAULT ''"),
            ):
                if col_name not in cols:
                    conn.execute(f"ALTER TABLE users ADD COLUMN {col_name} {col_def}")

    @staticmethod
    def _token_hash(token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def register(self, email: str, auth_key: str, display_name: str, device_name: str, plat: str) -> Dict[str, Any]:
        norm = (email or "").strip().lower()
        if not norm or "@" not in norm or len(auth_key or "") < 32:
            raise ValueError("Invalid email or auth key")
        uid = f"usr_{secrets.token_hex(8)}"
        dev_id = f"dev_{secrets.token_hex(6)}"
        token = secrets.token_urlsafe(32)
        salt_hex, verifier_hex = hash_auth_key(auth_key)
        now = utc_now()
        with self._lock, self._connect() as conn:
            if conn.execute("SELECT id FROM users WHERE email = ?", (norm,)).fetchone():
                raise ValueError("An account with this email already exists")
            conn.execute(
                "INSERT INTO users (id, email, display_name, plan_tier, auth_salt, auth_verifier, created_at) VALUES (?, ?, ?, 'Free', ?, ?, ?)",
                (uid, norm, display_name or norm.split("@")[0], salt_hex, verifier_hex, now),
            )
            conn.execute(
                "INSERT INTO devices (id, user_id, name, platform, token_hash, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (dev_id, uid, device_name or "Device", plat or "", self._token_hash(token), now, now),
            )
            conn.execute(
                "INSERT INTO vaults (user_id, revision, envelope_json, updated_by_device, updated_at) VALUES (?, 0, '', '', ?)",
                (uid, now),
            )
        return {
            "token": token,
            "device_id": dev_id,
            "revision": 0,
            "user": {"id": uid, "email": norm, "display_name": display_name or norm.split("@")[0], "plan_tier": "Free"},
        }

    def login(self, email: str, auth_key: str, device_name: str, plat: str, totp_code: str = "") -> Tuple[int, Dict[str, Any]]:
        norm = (email or "").strip().lower()
        with self._lock, self._connect() as conn:
            user = conn.execute("SELECT * FROM users WHERE email = ?", (norm,)).fetchone()
            if not user:
                return 401, {"error": "Invalid email or password"}
            _s, expected = hash_auth_key(auth_key or "", user["auth_salt"])
            if not hmac.compare_digest(expected, user["auth_verifier"]):
                return 401, {"error": "Invalid email or password"}
            if int(user["totp_enabled"] or 0) == 1 and user["totp_secret"]:
                code = str(totp_code or "").strip()
                if not code:
                    return 403, {"error": "Two-factor authentication code required", "totp_required": True}
                if not verify_totp(user["totp_secret"], code, window=1):
                    return 401, {"error": "Invalid 2FA authenticator code", "totp_required": True}
            dev_id = f"dev_{secrets.token_hex(6)}"
            token = secrets.token_urlsafe(32)
            now = utc_now()
            conn.execute(
                "INSERT INTO devices (id, user_id, name, platform, token_hash, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (dev_id, user["id"], device_name or "Device", plat or "", self._token_hash(token), now, now),
            )
            vault = conn.execute("SELECT revision FROM vaults WHERE user_id = ?", (user["id"],)).fetchone()
        return 200, {
            "token": token,
            "device_id": dev_id,
            "revision": int(vault["revision"]) if vault else 0,
            "user": {
                "id": user["id"],
                "email": user["email"],
                "display_name": user["display_name"],
                "plan_tier": user["plan_tier"],
                "totp_enabled": int(user["totp_enabled"] or 0) == 1,
                "has_recovery_kit": bool(user["recovery_blob_json"]),
            },
        }

    def change_password(self, user_id: str, current_auth_key: str, new_auth_key: str) -> Tuple[int, Dict[str, Any]]:
        if len(current_auth_key or "") < 32 or len(new_auth_key or "") < 32:
            return 400, {"error": "Invalid current or new auth key"}
        with self._lock, self._connect() as conn:
            user = conn.execute("SELECT auth_salt, auth_verifier FROM users WHERE id = ?", (user_id,)).fetchone()
            if not user:
                return 404, {"error": "User not found"}
            _s, expected = hash_auth_key(current_auth_key, user["auth_salt"])
            if not hmac.compare_digest(expected, user["auth_verifier"]):
                return 401, {"error": "Current password is incorrect"}
            new_salt, new_ver = hash_auth_key(new_auth_key)
            conn.execute(
                "UPDATE users SET auth_salt = ?, auth_verifier = ?, recovery_salt = '', recovery_verifier = '', recovery_blob_json = '' WHERE id = ?",
                (new_salt, new_ver, user_id),
            )
        return 200, {"ok": True}

    def setup_2fa(self, user_id: str, email: str) -> Dict[str, Any]:
        from urllib.parse import quote

        secret = generate_totp_secret(20)
        with self._lock, self._connect() as conn:
            conn.execute("UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?", (secret, user_id))
        label = quote(f"Acme AI Studio:{email}")
        uri = f"otpauth://totp/{label}?secret={secret}&issuer={quote('Acme AI Studio')}&algorithm=SHA1&digits=6&period=30"
        return {"ok": True, "secret": secret, "otpauth_uri": uri}

    def enable_2fa(self, user_id: str, code: str) -> Tuple[int, Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT totp_secret FROM users WHERE id = ?", (user_id,)).fetchone()
            if not row or not row["totp_secret"]:
                return 400, {"error": "Run 2FA setup first"}
            if not verify_totp(row["totp_secret"], code, window=1):
                return 400, {"error": "Invalid 6-digit authenticator code"}
            conn.execute("UPDATE users SET totp_enabled = 1 WHERE id = ?", (user_id,))
        return 200, {"ok": True, "totp_enabled": True}

    def disable_2fa(self, user_id: str, code: str = "", auth_key: str = "") -> Tuple[int, Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT totp_secret, totp_enabled, auth_salt, auth_verifier FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
            if not row:
                return 404, {"error": "User not found"}
            verified = False
            if code and row["totp_secret"]:
                verified = verify_totp(row["totp_secret"], code, window=1)
            if not verified and auth_key:
                _s, expected = hash_auth_key(auth_key, row["auth_salt"])
                verified = hmac.compare_digest(expected, row["auth_verifier"])
            if not verified and int(row["totp_enabled"] or 0) == 1:
                return 401, {"error": "Provide a valid 2FA code or your account password to disable 2FA"}
            conn.execute("UPDATE users SET totp_secret = '', totp_enabled = 0 WHERE id = ?", (user_id,))
        return 200, {"ok": True, "totp_enabled": False}

    def save_recovery_kit(self, user_id: str, recovery_auth_key: str, recovery_blob_json: str) -> Tuple[int, Dict[str, Any]]:
        if len(recovery_auth_key or "") < 32 or not recovery_blob_json:
            return 400, {"error": "Recovery auth key and wrapped blob are required"}
        salt_hex, verifier_hex = hash_auth_key(recovery_auth_key)
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE users SET recovery_salt = ?, recovery_verifier = ?, recovery_blob_json = ? WHERE id = ?",
                (salt_hex, verifier_hex, recovery_blob_json, user_id),
            )
        return 200, {"ok": True, "has_recovery_kit": True}

    def recover(self, email: str, recovery_auth_key: str, new_auth_key: str, device_name: str, plat: str) -> Tuple[int, Dict[str, Any]]:
        norm = (email or "").strip().lower()
        if not norm or "@" not in norm or len(recovery_auth_key or "") < 32 or len(new_auth_key or "") < 32:
            return 400, {"error": "Valid email, recovery key, and new password are required"}
        with self._lock, self._connect() as conn:
            user = conn.execute("SELECT * FROM users WHERE email = ?", (norm,)).fetchone()
            if not user or not user["recovery_salt"] or not user["recovery_verifier"]:
                return 401, {"error": "No recovery kit configured for this account"}
            _s, expected = hash_auth_key(recovery_auth_key, user["recovery_salt"])
            if not hmac.compare_digest(expected, user["recovery_verifier"]):
                return 401, {"error": "Invalid email or recovery key"}
            new_salt, new_ver = hash_auth_key(new_auth_key)
            dev_id = f"dev_{secrets.token_hex(6)}"
            token = secrets.token_urlsafe(32)
            now = utc_now()
            conn.execute("UPDATE users SET auth_salt = ?, auth_verifier = ? WHERE id = ?", (new_salt, new_ver, user["id"]))
            conn.execute(
                "INSERT INTO devices (id, user_id, name, platform, token_hash, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (dev_id, user["id"], device_name or "Device", plat or "", self._token_hash(token), now, now),
            )
            vault = conn.execute("SELECT revision FROM vaults WHERE user_id = ?", (user["id"],)).fetchone()
        return 200, {
            "token": token,
            "device_id": dev_id,
            "revision": int(vault["revision"]) if vault else 0,
            "recovery_blob_json": user["recovery_blob_json"] or "",
            "user": {
                "id": user["id"],
                "email": user["email"],
                "display_name": user["display_name"],
                "plan_tier": user["plan_tier"],
                "totp_enabled": int(user["totp_enabled"] or 0) == 1,
                "has_recovery_kit": bool(user["recovery_blob_json"]),
            },
        }

    def auth_device(self, token: str) -> Optional[Dict[str, Any]]:
        if not token:
            return None
        th = self._token_hash(token)
        now = utc_now()
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT d.id AS device_id, d.user_id, d.name AS device_name, u.email, u.display_name, u.plan_tier,
                       u.totp_enabled, u.recovery_blob_json
                FROM devices d JOIN users u ON u.id = d.user_id
                WHERE d.token_hash = ?
                """,
                (th,),
            ).fetchone()
            if not row:
                return None
            conn.execute("UPDATE devices SET last_seen_at = ? WHERE id = ?", (now, row["device_id"]))
            return dict(row)

    def logout(self, device_id: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM devices WHERE id = ?", (device_id,))

    def list_devices(self, user_id: str):
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT id, name, platform, last_seen_at, created_at FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC",
                (user_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def revoke_device(self, user_id: str, device_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM devices WHERE id = ? AND user_id = ?", (device_id, user_id))
            return cur.rowcount > 0

    def get_meta(self, user_id: str) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT revision, updated_at, updated_by_device FROM vaults WHERE user_id = ?", (user_id,)).fetchone()
            if not row:
                return {"revision": 0, "updated_at": "", "updated_by_device": ""}
            return dict(row)

    def get_snapshot(self, user_id: str) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT revision, envelope_json, updated_at, updated_by_device FROM vaults WHERE user_id = ?", (user_id,)).fetchone()
            if not row or not row["envelope_json"]:
                return {"revision": 0, "envelope": None, "updated_at": "", "updated_by_device": ""}
            return {
                "revision": int(row["revision"]),
                "envelope": json.loads(row["envelope_json"]),
                "updated_at": row["updated_at"],
                "updated_by_device": row["updated_by_device"],
            }

    def put_snapshot(self, user_id: str, device_id: str, base_revision: int, envelope: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        now = utc_now()
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT revision, envelope_json, updated_at FROM vaults WHERE user_id = ?", (user_id,)).fetchone()
            cur_rev = int(row["revision"]) if row else 0
            if base_revision != cur_rev:
                existing_env = json.loads(row["envelope_json"]) if (row and row["envelope_json"]) else None
                return 409, {"error": "Revision conflict", "revision": cur_rev, "envelope": existing_env}
            new_rev = cur_rev + 1
            env_str = json.dumps(envelope)
            conn.execute(
                """
                INSERT INTO vaults (user_id, revision, envelope_json, updated_by_device, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    revision = excluded.revision,
                    envelope_json = excluded.envelope_json,
                    updated_by_device = excluded.updated_by_device,
                    updated_at = excluded.updated_at
                """,
                (user_id, new_rev, env_str, device_id, now),
            )
            conn.execute(
                "INSERT INTO vault_revisions (user_id, revision, envelope_json, updated_by_device, updated_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, new_rev, env_str, device_id, now),
            )
            conn.execute(
                "DELETE FROM vault_revisions WHERE user_id = ? AND id NOT IN (SELECT id FROM vault_revisions WHERE user_id = ? ORDER BY revision DESC LIMIT 365)",
                (user_id, user_id),
            )
            return 200, {"revision": new_rev, "updated_at": now}

    def list_revisions(self, user_id: str):
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT revision, updated_by_device, updated_at FROM vault_revisions WHERE user_id = ? ORDER BY revision DESC LIMIT 100",
                (user_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_revision(self, user_id: str, revision: int) -> Optional[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT revision, envelope_json, updated_by_device, updated_at FROM vault_revisions WHERE user_id = ? AND revision = ?",
                (user_id, revision),
            ).fetchone()
            if not row:
                return None
            return {
                "revision": int(row["revision"]),
                "envelope": json.loads(row["envelope_json"]),
                "updated_by_device": row["updated_by_device"],
                "updated_at": row["updated_at"],
            }

    def create_share(self, blob: Dict[str, Any], ttl_minutes: int = 60) -> Dict[str, Any]:
        sid = f"shr_{secrets.token_urlsafe(12)}"
        now_dt = datetime.now(timezone.utc)
        exp_str = (now_dt + timedelta(minutes=max(5, min(10080, int(ttl_minutes or 60))))).strftime("%Y-%m-%dT%H:%M:%SZ")
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO one_time_shares (id, encrypted_blob_json, expires_at, created_at) VALUES (?, ?, ?, ?)",
                (sid, json.dumps(blob), exp_str, now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")),
            )
        return {"id": sid, "expires_at": exp_str}

    def consume_share(self, sid: str) -> Optional[Dict[str, Any]]:
        now_str = utc_now()
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT encrypted_blob_json, expires_at FROM one_time_shares WHERE id = ?", (sid,)).fetchone()
            if not row:
                return None
            conn.execute("DELETE FROM one_time_shares WHERE id = ?", (sid,))
            if row["expires_at"] < now_str:
                return None
            return json.loads(row["encrypted_blob_json"])

    def update_plan_tier(self, email: str, tier: str) -> bool:
        norm = (email or "").strip().lower()
        clean_tier = tier if tier in ("Free", "PLUS", "PRO", "MAX") else "Free"
        with self._lock, self._connect() as conn:
            cur = conn.execute("UPDATE users SET plan_tier = ? WHERE email = ?", (clean_tier, norm))
            return cur.rowcount > 0


def make_handler(store: SyncStore):
    class SyncHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            pass

        def _send(self, payload: Any, status: int = 200) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            return json.loads(self.rfile.read(length).decode("utf-8"))

        def _bearer(self) -> str:
            auth = self.headers.get("Authorization", "")
            return auth[7:].strip() if auth.startswith("Bearer ") else ""

        def do_OPTIONS(self) -> None:
            self._send({"ok": True}, 200)

        def _route(self, method: str) -> None:
            path = urlparse(self.path).path.rstrip("/") or "/"
            parts = [unquote(p) for p in path.split("/") if p]
            try:
                if method == "GET" and parts == ["v1", "health"]:
                    self._send({"ok": True, "service": "acme-sync-server", "version": "3.1.0", "zero_knowledge": True, "storage": "sqlite"})
                    return

                if method == "POST" and parts == ["v1", "auth", "register"]:
                    b = self._read_json()
                    res = store.register(
                        b.get("email", ""), b.get("auth_key", ""), b.get("display_name", ""),
                        b.get("device_name", ""), b.get("platform", ""),
                    )
                    self._send(res, 201)
                    return

                if method == "POST" and parts == ["v1", "auth", "login"]:
                    b = self._read_json()
                    status, res = store.login(
                        b.get("email", ""), b.get("auth_key", ""),
                        b.get("device_name", ""), b.get("platform", ""),
                        totp_code=b.get("totp_code", ""),
                    )
                    self._send(res, status)
                    return

                if method == "POST" and parts == ["v1", "auth", "recover"]:
                    b = self._read_json()
                    status, res = store.recover(
                        b.get("email", ""), b.get("recovery_auth_key", ""), b.get("new_auth_key", ""),
                        b.get("device_name", ""), b.get("platform", ""),
                    )
                    self._send(res, status)
                    return

                if method == "GET" and len(parts) == 3 and parts[:2] == ["v1", "shares"]:
                    blob = store.consume_share(parts[2])
                    if not blob:
                        self._send({"error": "Share not found, expired, or already viewed"}, 404)
                        return
                    self._send({"blob": blob})
                    return

                if method == "POST" and parts == ["v1", "billing", "webhook"]:
                    length = int(self.headers.get("Content-Length", "0") or "0")
                    raw_bytes = self.rfile.read(length) if length > 0 else b"{}"
                    wh_secret = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
                    if wh_secret:
                        sig_hdr = self.headers.get("Stripe-Signature", "")
                        ts, sigs = "", []
                        for part in sig_hdr.split(","):
                            if "=" in part:
                                k, v = part.split("=", 1)
                                if k.strip() == "t":
                                    ts = v.strip()
                                elif k.strip() == "v1":
                                    sigs.append(v.strip())
                        if not ts or not sigs or abs(int(time.time()) - int(ts or 0)) > 300:
                            self._send({"error": "Invalid Stripe-Signature"}, 400)
                            return
                        expected = hmac.new(wh_secret.encode("utf-8"), f"{ts}.".encode("utf-8") + raw_bytes, hashlib.sha256).hexdigest()
                        if not any(hmac.compare_digest(expected, s) for s in sigs):
                            self._send({"error": "Invalid Stripe-Signature"}, 400)
                            return
                    b = json.loads(raw_bytes.decode("utf-8"))
                    etype = b.get("type", "")
                    if etype == "checkout.session.completed":
                        obj = (b.get("data") or {}).get("object") or {}
                        email = obj.get("customer_email") or (obj.get("metadata") or {}).get("email", "")
                        tier = (obj.get("metadata") or {}).get("plan_tier", "PRO")
                        ok = store.update_plan_tier(email, tier)
                    elif etype == "customer.subscription.deleted":
                        obj = (b.get("data") or {}).get("object") or {}
                        email = (obj.get("metadata") or {}).get("email", "")
                        ok = store.update_plan_tier(email, "Free")
                    else:
                        ok = store.update_plan_tier(b.get("email", ""), b.get("plan_tier", "Free"))
                    self._send({"ok": ok})
                    return

                ctx = store.auth_device(self._bearer())
                if not ctx:
                    self._send({"error": "Unauthorized or revoked device session"}, 401)
                    return

                if method == "POST" and parts == ["v1", "auth", "change-password"]:
                    b = self._read_json()
                    status, res = store.change_password(
                        ctx["user_id"],
                        str(b.get("current_auth_key_hex") or b.get("current_auth_key") or ""),
                        str(b.get("new_auth_key_hex") or b.get("new_auth_key") or ""),
                    )
                    self._send(res, status)
                    return

                if method == "POST" and parts == ["v1", "auth", "2fa", "setup"]:
                    self._send(store.setup_2fa(ctx["user_id"], ctx["email"]))
                    return

                if method == "POST" and parts == ["v1", "auth", "2fa", "enable"]:
                    b = self._read_json()
                    status, res = store.enable_2fa(ctx["user_id"], str(b.get("code") or ""))
                    self._send(res, status)
                    return

                if method == "POST" and parts == ["v1", "auth", "2fa", "disable"]:
                    b = self._read_json()
                    status, res = store.disable_2fa(
                        ctx["user_id"], str(b.get("code") or ""), str(b.get("auth_key") or ""),
                    )
                    self._send(res, status)
                    return

                if method == "PUT" and parts == ["v1", "auth", "recovery"]:
                    b = self._read_json()
                    status, res = store.save_recovery_kit(
                        ctx["user_id"],
                        str(b.get("recovery_auth_key") or ""),
                        str(b.get("recovery_blob_json") or ""),
                    )
                    self._send(res, status)
                    return

                if method == "GET" and parts == ["v1", "billing", "plan"]:
                    self._send({"email": ctx["email"], "plan_tier": ctx["plan_tier"]})
                    return

                if method == "PUT" and parts == ["v1", "billing", "plan"]:
                    b = self._read_json()
                    raw_tier = str(b.get("plan_tier", "Free") or "Free")
                    clean_tier = raw_tier if raw_tier in ("Free", "PLUS", "PRO", "MAX") else "Free"
                    store.update_plan_tier(ctx["email"], clean_tier)
                    self._send({"email": ctx["email"], "plan_tier": clean_tier})
                    return

                if method == "POST" and parts == ["v1", "shares"]:
                    b = self._read_json()
                    res = store.create_share(b.get("blob") or {}, int(b.get("ttl_minutes") or 60))
                    self._send(res, 201)
                    return

                if method == "GET" and parts == ["v1", "vault", "revisions"]:
                    self._send({"revisions": store.list_revisions(ctx["user_id"])})
                    return

                if method == "GET" and len(parts) == 4 and parts[:3] == ["v1", "vault", "revisions"]:
                    rev = store.get_revision(ctx["user_id"], int(parts[3]))
                    if not rev:
                        self._send({"error": "Revision not found"}, 404)
                        return
                    self._send(rev)
                    return

                if method == "POST" and parts == ["v1", "auth", "logout"]:
                    store.logout(ctx["device_id"])
                    self._send({"ok": True})
                    return

                if method == "GET" and parts == ["v1", "vault", "meta"]:
                    self._send(store.get_meta(ctx["user_id"]))
                    return

                if method == "GET" and parts == ["v1", "vault", "snapshot"]:
                    self._send(store.get_snapshot(ctx["user_id"]))
                    return

                if method == "PUT" and parts == ["v1", "vault", "snapshot"]:
                    b = self._read_json()
                    env = b.get("envelope")
                    if not isinstance(env, dict) or not env.get("ciphertext"):
                        self._send({"error": "Encrypted envelope required"}, 400)
                        return
                    status, res = store.put_snapshot(
                        ctx["user_id"], ctx["device_id"], int(b.get("base_revision") or 0), env
                    )
                    self._send(res, status)
                    return

                if method == "GET" and parts == ["v1", "devices"]:
                    self._send({"devices": store.list_devices(ctx["user_id"])})
                    return

                if method == "DELETE" and len(parts) == 3 and parts[:2] == ["v1", "devices"]:
                    ok = store.revoke_device(ctx["user_id"], parts[2])
                    self._send({"ok": ok}, 200 if ok else 404)
                    return

                self._send({"error": f"Not found: {path}"}, 404)
            except ValueError as exc:
                self._send({"error": str(exc)}, 400)
            except Exception as exc:
                self._send({"error": f"Internal error: {exc}"}, 500)

        def do_GET(self) -> None:
            self._route("GET")

        def do_POST(self) -> None:
            self._route("POST")

        def do_PUT(self) -> None:
            self._route("PUT")

        def do_DELETE(self) -> None:
            self._route("DELETE")

    return SyncHandler


def create_sync_server(host: str, port: int, data_dir: Path) -> ThreadingHTTPServer:
    store = SyncStore(Path(data_dir) / "sync_server.db")
    srv = ThreadingHTTPServer((host, port), make_handler(store))
    srv.daemon_threads = True
    return srv


def main() -> None:
    parser = argparse.ArgumentParser(description="Acme AI Studio Zero-Knowledge Sync Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4899)
    parser.add_argument("--data-dir", default="./sync_data")
    args = parser.parse_args()

    srv = create_sync_server(args.host, args.port, Path(args.data_dir))
    print(f"Acme Sync Server listening on http://{args.host}:{args.port}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Acme Sync Server...")
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
