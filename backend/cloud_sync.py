"""Zero-knowledge End-to-End Encrypted (E2EE) cross-device sync engine for Acme AI Studio.

Supports two backends under one unified Account Login / Register API:
  1. `folder` — Zero-server sync via OneDrive, iCloud Drive, Dropbox, Google Drive, or Syncthing.
  2. `server` — HTTPS/HTTP sync against any Acme Sync Server (self-hosted Python or Cloudflare Workers + D1).

Security model:
  - `auth_key` = PBKDF2-HMAC-SHA256(password, "acme-auth-v1:" + email, 310000) — sent for auth ONLY.
  - `sync_enc_key`, `sync_mac_key` = derived locally from PBKDF2-HMAC-SHA256(password, "acme-e2ee-v1:" + email, 310000)
    with domain-separated HMAC subkeys — NEVER leave the device!
  - Snapshots are encrypted BEFORE upload/write using encrypt-then-MAC (`acme-cloud-sync-v1`).
  - Session credentials persist in `data/.sync_session` with sync keys encrypted by the local vault key.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import platform
import secrets
import socket
import ssl
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from backend.crypto import (
    VaultError,
    VaultLockedError,
    _atomic_write_bytes,
    _decrypt_bytes_with_subkeys,
    _encrypt_bytes_with_subkeys,
)
from backend.entitlements import TIER_ORDER, normalize_tier
from backend.sync_backend import create_sync_server
from backend.updates import APP_VERSION


SYNC_FORMAT = "acme-cloud-sync-v1"
PBKDF2_ITERATIONS = 310000
HOSTED_SYNC_SERVER_URL = "https://acme-ai-studio-sync.willemsensamuel03.workers.dev"
LOCAL_SYNC_SERVER_URL = "http://127.0.0.1:4899"
DEFAULT_SYNC_SERVER_URL = os.environ.get("ACME_SYNC_SERVER_URL", HOSTED_SYNC_SERVER_URL).rstrip("/")


class TotpRequiredError(ValueError):
    """Raised when an account has 2FA enabled and needs a valid 6-digit TOTP code."""


_EMBEDDED_SYNC_LOCK = threading.Lock()
_EMBEDDED_SYNC_SERVER: Optional[Any] = None


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def _derive_auth_key_hex(email: str, password: str) -> str:
    norm = _normalize_email(email)
    salt = f"acme-auth-v1:{norm}".encode("utf-8")
    dk = hashlib.pbkdf2_hmac("sha256", (password or "").encode("utf-8"), salt, PBKDF2_ITERATIONS, dklen=32)
    return dk.hex()


def _derive_sync_subkeys(email: str, password: str) -> Tuple[bytes, bytes]:
    norm = _normalize_email(email)
    salt = f"acme-e2ee-v1:{norm}".encode("utf-8")
    master = hashlib.pbkdf2_hmac("sha256", (password or "").encode("utf-8"), salt, PBKDF2_ITERATIONS, dklen=64)
    enc_key = hmac.new(master[:32], b"acme-sync-enc-v1", hashlib.sha256).digest()
    mac_key = hmac.new(master[32:], b"acme-sync-mac-v1", hashlib.sha256).digest()
    return enc_key, mac_key


def _hash_auth_verifier(auth_key_hex: str, salt_hex: Optional[str] = None) -> Tuple[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", auth_key_hex.encode("utf-8"), salt, 100000, dklen=32)
    return salt.hex(), digest.hex()


def _default_device_name() -> str:
    host = socket.gethostname() or "Device"
    os_name = platform.system() or "OS"
    return f"{host} ({os_name})"


def detect_cloud_folders() -> List[Dict[str, str]]:
    """Auto-detect common OneDrive, iCloud Drive, Dropbox, and Google Drive folders."""
    home = Path.home()
    candidates: List[Tuple[str, Path]] = []

    if platform.system() == "Windows":
        for env_key, label in (
            ("OneDriveCommercial", "OneDrive (Work)"),
            ("OneDriveConsumer", "OneDrive"),
            ("OneDrive", "OneDrive"),
        ):
            val = os.environ.get(env_key)
            if val:
                candidates.append((label, Path(val)))
        candidates.extend([
            ("iCloud Drive", home / "iCloudDrive"),
            ("Dropbox", home / "Dropbox"),
            ("Google Drive", home / "Google Drive"),
            ("Google Drive", home / "My Drive"),
            ("Google Drive", Path("G:/My Drive")),
        ])
    elif platform.system() == "Darwin":
        candidates.extend([
            ("iCloud Drive", home / "Library" / "Mobile Documents" / "com~apple~CloudDocs"),
            ("Dropbox", home / "Dropbox"),
            ("Google Drive", home / "Google Drive"),
            ("OneDrive", home / "OneDrive"),
        ])
        cloud_storage = home / "Library" / "CloudStorage"
        if cloud_storage.exists():
            for child in cloud_storage.iterdir():
                if child.is_dir():
                    candidates.append((child.name, child))
    else:
        candidates.extend([
            ("Dropbox", home / "Dropbox"),
            ("Nextcloud", home / "Nextcloud"),
            ("OwnCloud", home / "ownCloud"),
            ("Google Drive", home / "Google Drive"),
            ("OneDrive", home / "OneDrive"),
            ("Syncthing", home / "Sync"),
        ])

    seen = set()
    results: List[Dict[str, str]] = []
    for label, p in candidates:
        try:
            if p.exists() and p.is_dir():
                resolved = str(p.resolve())
                if resolved not in seen:
                    seen.add(resolved)
                    results.append({"label": label, "path": resolved})
        except OSError:
            continue
    return results


def _http_json(
    url: str,
    method: str = "GET",
    body: Optional[Dict[str, Any]] = None,
    token: str = "",
    timeout: float = 15.0,
) -> Tuple[int, Dict[str, Any]]:
    headers = {"Accept": "application/json", "User-Agent": f"AcmeAIStudio/{APP_VERSION}"}
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return int(resp.status), (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as exc:
        raw = ""
        try:
            raw = exc.read().decode("utf-8", errors="replace")
        except Exception:
            pass
        try:
            parsed = json.loads(raw) if raw else {}
        except Exception:
            parsed = {"error": raw or f"HTTP {exc.code}"}
        return int(exc.code), parsed


def probe_sync_server(server_url: str = DEFAULT_SYNC_SERVER_URL, timeout: float = 5.0) -> Dict[str, Any]:
    """Probe an Acme Sync Server's /v1/health endpoint and measure latency."""
    raw = (server_url or "").strip().rstrip("/")
    if not raw:
        raw = DEFAULT_SYNC_SERVER_URL
    if not raw.startswith(("http://", "https://")):
        return {
            "ok": False,
            "url": raw,
            "service": "",
            "version": "",
            "zero_knowledge": False,
            "storage": "",
            "latency_ms": 0,
            "error": "URL must start with https:// or http://",
        }
    t0 = time.perf_counter()
    try:
        code, res = _http_json(f"{raw}/v1/health", method="GET", timeout=timeout)
        latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
        if code == 200 and isinstance(res, dict) and res.get("ok"):
            return {
                "ok": True,
                "url": raw,
                "service": str(res.get("service") or "acme-sync-server"),
                "version": str(res.get("version") or ""),
                "zero_knowledge": bool(res.get("zero_knowledge", True)),
                "storage": str(res.get("storage") or "server"),
                "latency_ms": latency_ms,
                "error": "",
            }
        return {
            "ok": False,
            "url": raw,
            "service": str(res.get("service") or "") if isinstance(res, dict) else "",
            "version": str(res.get("version") or "") if isinstance(res, dict) else "",
            "zero_knowledge": False,
            "storage": "",
            "latency_ms": latency_ms,
            "error": (res.get("error") if isinstance(res, dict) else "") or f"Unexpected response (HTTP {code})",
        }
    except Exception as exc:
        latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
        return {
            "ok": False,
            "url": raw,
            "service": "",
            "version": "",
            "zero_knowledge": False,
            "storage": "",
            "latency_ms": latency_ms,
            "error": f"Could not reach {raw}: {exc}",
        }


def check_backend_health(server_url: str = DEFAULT_SYNC_SERVER_URL, timeout: float = 0.8) -> bool:
    """Return True if an Acme Cloud Sync backend responds healthy at /v1/health."""
    url = (server_url or DEFAULT_SYNC_SERVER_URL).strip().rstrip("/")
    if not url.startswith(("http://", "https://")):
        return False
    try:
        code, res = _http_json(f"{url}/v1/health", method="GET", timeout=timeout)
        return code == 200 and bool(res.get("ok"))
    except Exception:
        return False


def ensure_local_sync_backend(data_dir: Path, server_url: str = DEFAULT_SYNC_SERVER_URL) -> bool:
    """Ensure a local Acme Cloud Sync backend is reachable at 127.0.0.1/localhost.

    If an external backend is already listening (e.g. Start-Cloud-Backend.bat or daemon),
    reuses it immediately. Otherwise starts an embedded ThreadingHTTPServer sharing
    `<data_dir>/cloud_backend/sync_server.db` so login works effortlessly with zero setup.
    """
    global _EMBEDDED_SYNC_SERVER
    url = (server_url or DEFAULT_SYNC_SERVER_URL).strip().rstrip("/")
    if check_backend_health(url, timeout=0.5):
        return True
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if host not in ("127.0.0.1", "localhost"):
        return False
    port = int(parsed.port or 4899)
    with _EMBEDDED_SYNC_LOCK:
        if check_backend_health(url, timeout=0.4):
            return True
        if _EMBEDDED_SYNC_SERVER is None:
            try:
                backend_dir = Path(data_dir) / "cloud_backend"
                srv = create_sync_server("127.0.0.1", port, backend_dir)
                _EMBEDDED_SYNC_SERVER = srv
                t = threading.Thread(target=srv.serve_forever, daemon=True, name="acme-embedded-sync")
                t.start()
            except OSError:
                # Port may have just been bound by another instance
                pass
    for _ in range(10):
        if check_backend_health(url, timeout=0.3):
            return True
        time.sleep(0.1)
    return False


class CloudSyncManager:
    """Manages account login, E2EE snapshot encryption, and automatic background sync."""

    POLL_INTERVAL_SECONDS = 25.0
    DEBOUNCE_SECONDS = 2.0

    def __init__(self, store: Any) -> None:
        self.store = store
        self.session_path = Path(store.data_dir) / ".sync_session"
        self.hint_path = Path(store.data_dir) / ".sync_hint"
        self.conflict_dir = Path(store.data_dir) / "sync_conflicts"
        self._lock = threading.RLock()
        self._session: Optional[Dict[str, Any]] = None
        self._hint: Dict[str, str] = {}
        self._sync_keys: Optional[Tuple[bytes, bytes]] = None
        self._dirty: bool = False
        self._syncing: bool = False
        self._last_error: str = ""
        self._pull_seq: int = 0
        self._pending_unlock_sync: Optional[Dict[str, Any]] = None
        self._debounce_timer: Optional[threading.Timer] = None
        self._stop_event = threading.Event()
        self._load_hint_from_disk()
        try:
            eff = self.get_effective_default_server_url()
            parsed = urlparse(eff)
            if (parsed.hostname or "").lower() in ("127.0.0.1", "localhost"):
                ensure_local_sync_backend(Path(store.data_dir), eff)
        except Exception:
            pass
        self._load_session_from_disk()
        self._poll_thread = threading.Thread(target=self._poll_loop, daemon=True, name="acme-cloud-sync")
        self._poll_thread.start()

    @property
    def is_logged_in(self) -> bool:
        with self._lock:
            return self._session is not None

    # ------------------------------------------------------------------
    # Session persistence (strictly gated by remember_device!)
    # ------------------------------------------------------------------
    def _load_hint_from_disk(self) -> None:
        if not self.hint_path.exists():
            return
        try:
            data = json.loads(self.hint_path.read_text("utf-8"))
            if isinstance(data, dict):
                self._hint = {
                    "last_email": str(data.get("last_email") or ""),
                    "last_mode": str(data.get("last_mode") or "server"),
                    "last_server_url": str(data.get("last_server_url") or ""),
                    "last_sync_folder": str(data.get("last_sync_folder") or ""),
                    "configured_server_url": str(data.get("configured_server_url") or "").strip().rstrip("/"),
                }
        except Exception:
            self._hint = {}

    def _save_hint_to_disk(self, session_obj: Optional[Dict[str, Any]] = None) -> None:
        if session_obj is not None:
            self._hint["last_email"] = str(session_obj.get("email") or "")
            self._hint["last_mode"] = str(session_obj.get("mode") or "server")
            self._hint["last_server_url"] = str(session_obj.get("server_url") or "")
            self._hint["last_sync_folder"] = str(session_obj.get("sync_folder") or "")
        try:
            _atomic_write_bytes(self.hint_path, json.dumps(self._hint, indent=2).encode("utf-8"))
        except Exception:
            pass

    def get_effective_default_server_url(self) -> str:
        env_url = os.environ.get("ACME_SYNC_SERVER_URL", "").strip().rstrip("/")
        if env_url:
            return env_url
        cfg = (self._hint.get("configured_server_url") or "").strip().rstrip("/")
        if cfg:
            return cfg
        return DEFAULT_SYNC_SERVER_URL

    def set_default_server_url(self, server_url: str) -> Dict[str, Any]:
        clean = (server_url or "").strip().rstrip("/")
        if clean and not clean.startswith(("http://", "https://")):
            raise ValueError("Sync Server URL must start with https:// or http://")
        with self._lock:
            self._hint["configured_server_url"] = clean
            if clean:
                self._hint["last_server_url"] = clean
            self._save_hint_to_disk(None)
        try:
            self.store.update_settings({"default_sync_server_url": clean})
        except Exception:
            pass
        eff = self.get_effective_default_server_url()
        parsed = urlparse(eff)
        if (parsed.hostname or "").lower() in ("127.0.0.1", "localhost"):
            ensure_local_sync_backend(Path(self.store.data_dir), eff)
        return self.get_status()

    def _load_session_from_disk(self) -> None:
        if not self.session_path.exists():
            return
        try:
            data = json.loads(self.session_path.read_text("utf-8"))
            if isinstance(data, dict) and data.get("email"):
                self._save_hint_to_disk(data)
                if bool(data.get("remember_device")) is True:
                    self._session = data
                    self._try_decrypt_sync_keys()
                else:
                    # Legacy session or non-remembered session — enforce login on startup
                    self._session = None
                    try:
                        self.session_path.unlink()
                    except OSError:
                        pass
        except Exception:
            self._session = None

    def _try_decrypt_sync_keys(self) -> bool:
        if self._sync_keys is not None:
            return True
        if not self._session or not self._session.get("sync_keys_enc"):
            return False
        if self.store.crypto.is_locked:
            return False
        try:
            raw = self.store.crypto.decrypt(self._session["sync_keys_enc"])
            parts = raw.split(":")
            if len(parts) == 2:
                self._sync_keys = (base64.b64decode(parts[0]), base64.b64decode(parts[1]))
                return True
        except Exception:
            pass
        return False

    def _save_session_to_disk(self) -> None:
        if not self._session:
            if self.session_path.exists():
                try:
                    self.session_path.unlink()
                except OSError:
                    pass
            return
        self._save_hint_to_disk(self._session)
        if not bool(self._session.get("remember_device")):
            if self.session_path.exists():
                try:
                    self.session_path.unlink()
                except OSError:
                    pass
            return
        if self._sync_keys is not None and not self.store.crypto.is_locked:
            raw_keys = (
                base64.b64encode(self._sync_keys[0]).decode("ascii")
                + ":"
                + base64.b64encode(self._sync_keys[1]).decode("ascii")
            )
            self._session["sync_keys_enc"] = self.store.crypto.encrypt(raw_keys)
        _atomic_write_bytes(self.session_path, json.dumps(self._session, indent=2).encode("utf-8"))

    # ------------------------------------------------------------------
    # E2EE helpers
    # ------------------------------------------------------------------
    def _encrypt_snapshot(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        if not self._try_decrypt_sync_keys() or self._sync_keys is None:
            raise VaultLockedError("Unlock your local vault to sync.")
        enc_key, mac_key = self._sync_keys
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        ciphertext = _encrypt_bytes_with_subkeys(raw, enc_key, mac_key, version="v2")
        return {
            "format": SYNC_FORMAT,
            "cipher": "AES-256-GCM",
            "app_version": APP_VERSION,
            "encrypted_at": _utc_now_iso(),
            "ciphertext": ciphertext,
        }

    def _decrypt_snapshot(self, envelope: Dict[str, Any]) -> Dict[str, Any]:
        if not self._try_decrypt_sync_keys() or self._sync_keys is None:
            raise VaultLockedError("Unlock your local vault to decrypt cloud snapshot.")
        if not isinstance(envelope, dict) or envelope.get("format") != SYNC_FORMAT:
            raise VaultError("Unsupported cloud snapshot format.")
        enc_key, mac_key = self._sync_keys
        raw = _decrypt_bytes_with_subkeys(
            str(envelope.get("ciphertext") or ""),
            enc_key,
            mac_key,
            version=None,
            err_msg="Could not decrypt cloud vault (wrong account password or corrupted snapshot).",
        )
        parsed = json.loads(raw.decode("utf-8"))
        if not isinstance(parsed, dict):
            raise VaultError("Decrypted cloud snapshot is invalid.")
        return parsed

    # ------------------------------------------------------------------
    # Folder backend helpers
    # ------------------------------------------------------------------
    @staticmethod
    def _account_dir(sync_folder: str, email: str) -> Path:
        slug = hashlib.sha256(_normalize_email(email).encode("utf-8")).hexdigest()[:16]
        return Path(sync_folder) / f"acme-cloud-{slug}"

    def _folder_read_account(self, sync_folder: str, email: str) -> Optional[Dict[str, Any]]:
        p = self._account_dir(sync_folder, email) / "account.json"
        if not p.exists():
            return None
        return json.loads(p.read_text("utf-8"))

    def _folder_write_account(self, sync_folder: str, email: str, data: Dict[str, Any]) -> None:
        acc_dir = self._account_dir(sync_folder, email)
        acc_dir.mkdir(parents=True, exist_ok=True)
        _atomic_write_bytes(acc_dir / "account.json", json.dumps(data, indent=2).encode("utf-8"))

    def _folder_read_vault(self, sync_folder: str, email: str) -> Optional[Dict[str, Any]]:
        p = self._account_dir(sync_folder, email) / "vault.acmecloud"
        if not p.exists():
            return None
        return json.loads(p.read_text("utf-8"))

    def _folder_write_vault(self, sync_folder: str, email: str, data: Dict[str, Any]) -> None:
        acc_dir = self._account_dir(sync_folder, email)
        acc_dir.mkdir(parents=True, exist_ok=True)
        _atomic_write_bytes(acc_dir / "vault.acmecloud", json.dumps(data).encode("utf-8"))
        # Keep revision snapshot for Time-Machine rollback
        rev = int(data.get("revision") or 0)
        if rev > 0:
            rev_dir = acc_dir / "revisions"
            rev_dir.mkdir(parents=True, exist_ok=True)
            _atomic_write_bytes(rev_dir / f"rev-{rev:05d}.acmecloud", json.dumps(data).encode("utf-8"))

    def list_revisions(self) -> List[Dict[str, Any]]:
        with self._lock:
            s = self._session
        if not s:
            return []
        if s.get("mode") == "folder":
            rev_dir = self._account_dir(s["sync_folder"], s["email"]) / "revisions"
            if not rev_dir.exists():
                return []
            out = []
            for p in sorted(rev_dir.glob("rev-*.acmecloud"), reverse=True)[:100]:
                try:
                    doc = json.loads(p.read_text("utf-8"))
                    rev = int(doc.get("revision") or 0)
                    out.append({
                        "id": f"cloud:{rev}",
                        "source": "cloud_folder",
                        "revision": rev,
                        "note": "Auto-synced cloud revision",
                        "device_name": doc.get("updated_by_device", ""),
                        "created_at": doc.get("updated_at", ""),
                    })
                except Exception:
                    continue
            return out
        code, res = _http_json(f"{s['server_url']}/v1/vault/revisions", method="GET", token=s["token"])
        if code != 200:
            return []
        return [
            {
                "id": f"cloud:{r['revision']}",
                "source": "cloud_server",
                "revision": r["revision"],
                "note": "Cloud revision snapshot",
                "device_name": r.get("updated_by_device", ""),
                "created_at": r.get("updated_at", ""),
            }
            for r in (res.get("revisions") or [])
        ]

    def restore_revision(self, revision: int) -> Dict[str, int]:
        with self._lock:
            s = self._session
        if not s:
            raise VaultError("Sign in to restore a cloud revision.")
        if s.get("mode") == "folder":
            p = self._account_dir(s["sync_folder"], s["email"]) / "revisions" / f"rev-{int(revision):05d}.acmecloud"
            if not p.exists():
                raise KeyError(f"Cloud revision #{revision} not found")
            doc = json.loads(p.read_text("utf-8"))
            envelope = doc["envelope"]
        else:
            code, res = _http_json(f"{s['server_url']}/v1/vault/revisions/{int(revision)}", method="GET", token=s["token"])
            if code != 200 or not res.get("envelope"):
                raise KeyError(res.get("error") or f"Cloud revision #{revision} not found")
            envelope = res["envelope"]
        payload = self._decrypt_snapshot(envelope)
        counts = self.store.apply_full_snapshot(payload, mode="replace")
        with self._lock:
            self._pull_seq += 1
        self.push_now()
        return counts

    def create_remote_share(self, blob: Dict[str, Any], ttl_minutes: int = 60) -> Optional[Dict[str, Any]]:
        with self._lock:
            s = self._session
        if not s or s.get("mode") != "server" or not s.get("server_url"):
            return None
        code, res = _http_json(
            f"{s['server_url']}/v1/shares",
            method="POST",
            body={"blob": blob, "ttl_minutes": ttl_minutes},
            token=s["token"],
        )
        if code in (200, 201) and res.get("id"):
            return {**res, "url": f"{s['server_url']}/v1/shares/{res['id']}"}
        return None

    # ------------------------------------------------------------------
    # Public status & settings
    # ------------------------------------------------------------------
    def get_status(self) -> Dict[str, Any]:
        eff_default = self.get_effective_default_server_url()
        cfg_server = (self._hint.get("configured_server_url") or "").strip().rstrip("/")
        with self._lock:
            active_url = (self._session.get("server_url") if self._session else "") or eff_default
        backend_online = check_backend_health(active_url, timeout=0.6)
        with self._lock:
            s = self._session
            if not s:
                return {
                    "logged_in": False,
                    "status": "signed_out",
                    "default_server_url": eff_default,
                    "hosted_server_url": HOSTED_SYNC_SERVER_URL,
                    "local_server_url": LOCAL_SYNC_SERVER_URL,
                    "configured_server_url": cfg_server,
                    "backend_online": backend_online,
                    "pull_seq": self._pull_seq,
                    "detected_folders": detect_cloud_folders(),
                    "last_email": self._hint.get("last_email", ""),
                    "last_mode": self._hint.get("last_mode", "server"),
                    "last_server_url": self._hint.get("last_server_url", ""),
                    "last_sync_folder": self._hint.get("last_sync_folder", ""),
                }
            if self._syncing:
                st = "syncing"
            elif self._last_error:
                st = "error"
            elif self._dirty:
                st = "pending"
            else:
                st = "synced"
            return {
                "logged_in": True,
                "status": st,
                "mode": s.get("mode", "server"),
                "server_url": s.get("server_url", ""),
                "default_server_url": eff_default,
                "hosted_server_url": HOSTED_SYNC_SERVER_URL,
                "local_server_url": LOCAL_SYNC_SERVER_URL,
                "configured_server_url": cfg_server,
                "backend_online": backend_online,
                "sync_folder": s.get("sync_folder", ""),
                "email": s.get("email", ""),
                "display_name": s.get("display_name", ""),
                "plan_tier": s.get("plan_tier", "Free"),
                "totp_enabled": bool(s.get("totp_enabled", False)),
                "has_recovery_kit": bool(s.get("has_recovery_kit", False)),
                "device_id": s.get("device_id", ""),
                "device_name": s.get("device_name", ""),
                "remote_revision": int(s.get("remote_revision") or 0),
                "last_synced_at": s.get("last_synced_at", ""),
                "auto_sync": bool(s.get("auto_sync", True)),
                "remember_device": bool(s.get("remember_device", False)),
                "dirty": self._dirty,
                "last_error": self._last_error,
                "pull_seq": self._pull_seq,
                "detected_folders": detect_cloud_folders(),
            }

    def sync_plan_tier(self, tier: str) -> None:
        """Persist plan tier changes to the connected sync backend without failing offline."""
        clean_tier = normalize_tier(tier)
        with self._lock:
            s = self._session
            if not s:
                return
            s["plan_tier"] = clean_tier
            try:
                self._save_session_to_disk()
            except Exception:
                pass
        try:
            if s.get("mode") == "server" and s.get("server_url") and s.get("token"):
                _http_json(
                    f"{s['server_url']}/v1/billing/plan",
                    method="PUT",
                    body={"plan_tier": clean_tier},
                    token=s["token"],
                    timeout=5.0,
                )
            elif s.get("mode") == "folder" and s.get("sync_folder") and s.get("email"):
                acc_doc = self._folder_read_account(s["sync_folder"], s["email"])
                if acc_doc is not None:
                    acc_doc["plan_tier"] = clean_tier
                    self._folder_write_account(s["sync_folder"], s["email"], acc_doc)
        except Exception:
            pass

    def update_settings(self, values: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            if not self._session:
                raise VaultError("Sign in to configure cloud sync settings.")
            if "auto_sync" in values:
                self._session["auto_sync"] = bool(values["auto_sync"])
            if "remember_device" in values:
                self._session["remember_device"] = bool(values["remember_device"])
            if "device_name" in values and str(values["device_name"]).strip():
                self._session["device_name"] = str(values["device_name"]).strip()
            self._save_session_to_disk()
        return self.get_status()

    # ------------------------------------------------------------------
    # Register / Login / Logout
    # ------------------------------------------------------------------
    def register(
        self,
        email: str,
        password: str,
        display_name: str = "",
        mode: str = "server",
        server_url: str = "",
        sync_folder: str = "",
        device_name: str = "",
        remember_device: bool = False,
    ) -> Dict[str, Any]:
        norm_email = _normalize_email(email)
        if not norm_email or "@" not in norm_email:
            raise ValueError("Enter a valid email address.")
        if len(password or "") < 8:
            raise ValueError("Account password must be at least 8 characters long.")
        mode_clean = "folder" if str(mode).lower() == "folder" else "server"
        dev_name = (device_name or "").strip() or _default_device_name()
        dev_id = f"dev_{secrets.token_hex(6)}"
        disp = (display_name or "").strip() or norm_email.split("@")[0]

        auth_key_hex = _derive_auth_key_hex(norm_email, password)
        enc_key, mac_key = _derive_sync_subkeys(norm_email, password)

        if mode_clean == "folder":
            folder = (sync_folder or "").strip()
            if not folder:
                raise ValueError("Choose a cloud-synced folder (OneDrive, iCloud, Dropbox, Google Drive, or custom path).")
            folder_path = Path(folder)
            if not folder_path.exists():
                folder_path.mkdir(parents=True, exist_ok=True)
            if self._folder_read_account(folder, norm_email) is not None:
                raise ValueError("An account for this email already exists in that folder. Please sign in instead.")
            salt_hex, verifier_hex = _hash_auth_verifier(auth_key_hex)
            now = _utc_now_iso()
            local_tier = normalize_tier(self.store.get_plan_tier())
            acc_doc = {
                "email": norm_email,
                "display_name": disp,
                "plan_tier": local_tier,
                "auth_salt": salt_hex,
                "auth_verifier": verifier_hex,
                "created_at": now,
                "devices": [{"id": dev_id, "name": dev_name, "platform": platform.system(), "last_seen_at": now}],
            }
            self._folder_write_account(folder, norm_email, acc_doc)
            session_obj = {
                "mode": "folder",
                "server_url": "",
                "sync_folder": str(folder_path.resolve()),
                "email": norm_email,
                "display_name": disp,
                "plan_tier": local_tier,
                "token": "local-folder",
                "device_id": dev_id,
                "device_name": dev_name,
                "remote_revision": 0,
                "last_synced_at": "",
                "auto_sync": True,
                "remember_device": bool(remember_device),
            }
        else:
            srv = (server_url or "").strip().rstrip("/") or self.get_effective_default_server_url()
            if not srv.startswith(("http://", "https://")):
                raise ValueError("Enter a valid Sync Server URL starting with http:// or https://")
            ensure_local_sync_backend(Path(self.store.data_dir), srv)
            try:
                code, res = _http_json(
                    f"{srv}/v1/auth/register",
                    method="POST",
                    body={
                        "email": norm_email,
                        "auth_key": auth_key_hex,
                        "display_name": disp,
                        "device_name": dev_name,
                        "platform": platform.system(),
                    },
                )
            except (urllib.error.URLError, OSError):
                raise ValueError(f"Could not reach Acme Cloud Backend at {srv}. Make sure the server is running.")
            if code not in (200, 201):
                raise ValueError(res.get("error") or f"Registration failed (HTTP {code})")
            session_obj = {
                "mode": "server",
                "server_url": srv,
                "sync_folder": "",
                "email": norm_email,
                "display_name": res.get("user", {}).get("display_name") or disp,
                "plan_tier": res.get("user", {}).get("plan_tier") or "Free",
                "token": res["token"],
                "device_id": res["device_id"],
                "device_name": dev_name,
                "remote_revision": int(res.get("revision") or 0),
                "last_synced_at": "",
                "auto_sync": True,
                "remember_device": bool(remember_device),
            }

        with self._lock:
            self._session = session_obj
            self._sync_keys = (enc_key, mac_key)
            self._last_error = ""
            self._save_session_to_disk()

        # Sync local non-Free plan tier to the new account
        local_tier = normalize_tier(self.store.get_plan_tier())
        if local_tier != "Free":
            self.sync_plan_tier(local_tier)

        # Immediately push current workspace as revision 1 (or defer until local vault is unlocked)
        if self.store.crypto.is_locked:
            with self._lock:
                self._pending_unlock_sync = {"action": "register"}
                self._dirty = True
            return self.get_status()
        self.push_now()
        return self.get_status()

    def login(
        self,
        email: str,
        password: str,
        mode: str = "server",
        server_url: str = "",
        sync_folder: str = "",
        device_name: str = "",
        remember_device: bool = False,
        totp_code: str = "",
    ) -> Dict[str, Any]:
        norm_email = _normalize_email(email)
        if not norm_email or not password:
            raise ValueError("Email and password are required.")
        mode_clean = "folder" if str(mode).lower() == "folder" else "server"
        dev_name = (device_name or "").strip() or _default_device_name()

        auth_key_hex = _derive_auth_key_hex(norm_email, password)
        enc_key, mac_key = _derive_sync_subkeys(norm_email, password)

        if mode_clean == "folder":
            folder = (sync_folder or "").strip()
            if not folder:
                raise ValueError("Choose the cloud-synced folder holding your account.")
            acc_doc = self._folder_read_account(folder, norm_email)
            if not acc_doc:
                raise ValueError("No account found for that email in the selected folder.")
            _s, expected = _hash_auth_verifier(auth_key_hex, acc_doc["auth_salt"])
            if not hmac.compare_digest(expected, acc_doc["auth_verifier"]):
                raise ValueError("Incorrect email or password.")
            dev_id = f"dev_{secrets.token_hex(6)}"
            now = _utc_now_iso()
            devices = acc_doc.get("devices") or []
            devices.append({"id": dev_id, "name": dev_name, "platform": platform.system(), "last_seen_at": now})
            acc_doc["devices"] = devices
            self._folder_write_account(folder, norm_email, acc_doc)
            vault_doc = self._folder_read_vault(folder, norm_email)
            remote_rev = int((vault_doc or {}).get("revision") or 0)
            cloud_tier = normalize_tier(acc_doc.get("plan_tier") or "Free")
            session_obj = {
                "mode": "folder",
                "server_url": "",
                "sync_folder": str(Path(folder).resolve()),
                "email": norm_email,
                "display_name": acc_doc.get("display_name") or norm_email.split("@")[0],
                "plan_tier": cloud_tier,
                "token": "local-folder",
                "device_id": dev_id,
                "device_name": dev_name,
                "remote_revision": 0,
                "last_synced_at": "",
                "auto_sync": True,
                "remember_device": bool(remember_device),
            }
        else:
            srv = (server_url or "").strip().rstrip("/") or self.get_effective_default_server_url()
            if not srv.startswith(("http://", "https://")):
                raise ValueError("Enter a valid Sync Server URL starting with http:// or https://")
            ensure_local_sync_backend(Path(self.store.data_dir), srv)
            try:
                code, res = _http_json(
                    f"{srv}/v1/auth/login",
                    method="POST",
                    body={
                        "email": norm_email,
                        "auth_key": auth_key_hex,
                        "device_name": dev_name,
                        "platform": platform.system(),
                        "totp_code": (totp_code or "").strip(),
                    },
                )
            except (urllib.error.URLError, OSError):
                raise ValueError(f"Could not reach Acme Cloud Backend at {srv}. Make sure the server is running.")
            if code in (401, 403) and res.get("totp_required"):
                raise TotpRequiredError(res.get("error") or "Two-factor authentication code required")
            if code != 200:
                raise ValueError(res.get("error") or f"Sign-in failed (HTTP {code})")
            remote_rev = int(res.get("revision") or 0)
            user_obj = res.get("user") or {}
            cloud_tier = normalize_tier(user_obj.get("plan_tier") or "Free")
            session_obj = {
                "mode": "server",
                "server_url": srv,
                "sync_folder": "",
                "email": norm_email,
                "display_name": user_obj.get("display_name") or norm_email.split("@")[0],
                "plan_tier": cloud_tier,
                "totp_enabled": bool(user_obj.get("totp_enabled", False)),
                "has_recovery_kit": bool(user_obj.get("has_recovery_kit", False)),
                "token": res["token"],
                "device_id": res["device_id"],
                "device_name": dev_name,
                "remote_revision": 0,
                "last_synced_at": "",
                "auto_sync": True,
                "remember_device": bool(remember_device),
            }

        with self._lock:
            self._session = session_obj
            self._sync_keys = (enc_key, mac_key)
            self._last_error = ""
            self._save_session_to_disk()

        # Reconcile plan tier so paid tiers follow the user across devices
        local_tier = normalize_tier(self.store.get_plan_tier())
        if TIER_ORDER.get(cloud_tier, 0) > TIER_ORDER.get(local_tier, 0):
            self.store.update_settings({"plan_tier": cloud_tier})
        elif TIER_ORDER.get(local_tier, 0) > TIER_ORDER.get(cloud_tier, 0):
            self.sync_plan_tier(local_tier)

        # Reconcile local & remote so nothing is ever lost on either device
        if self.store.crypto.is_locked:
            with self._lock:
                self._pending_unlock_sync = {
                    "action": "login",
                    "remote_rev": remote_rev,
                    "cloud_tier": cloud_tier,
                }
            return self.get_status()
        local_has_data = self.store.has_user_data()
        if remote_rev > 0:
            merge_mode = "merge" if local_has_data else "replace"
            self.pull_now(mode=merge_mode)
            if local_has_data:
                self.push_now()
        elif local_has_data:
            self.push_now()

        return self.get_status()

    def logout(self) -> Dict[str, Any]:
        with self._lock:
            s = self._session
            if s and s.get("mode") == "server" and s.get("server_url") and s.get("token"):
                try:
                    _http_json(f"{s['server_url']}/v1/auth/logout", method="POST", token=s["token"], timeout=5.0)
                except Exception:
                    pass
            elif s and s.get("mode") == "folder":
                try:
                    acc_doc = self._folder_read_account(s["sync_folder"], s["email"])
                    if acc_doc:
                        acc_doc["devices"] = [d for d in (acc_doc.get("devices") or []) if d.get("id") != s.get("device_id")]
                        self._folder_write_account(s["sync_folder"], s["email"], acc_doc)
                except Exception:
                    pass
            if self._debounce_timer:
                self._debounce_timer.cancel()
                self._debounce_timer = None
            self._session = None
            self._sync_keys = None
            self._dirty = False
            self._pending_unlock_sync = None
            self._last_error = ""
            self._save_session_to_disk()
        return self.get_status()

    # ------------------------------------------------------------------
    # Device management
    # ------------------------------------------------------------------
    def list_devices(self) -> List[Dict[str, Any]]:
        with self._lock:
            s = self._session
        if not s:
            return []
        cur_id = s.get("device_id", "")
        if s.get("mode") == "folder":
            acc_doc = self._folder_read_account(s["sync_folder"], s["email"])
            devs = (acc_doc or {}).get("devices") or []
        else:
            code, res = _http_json(f"{s['server_url']}/v1/devices", method="GET", token=s["token"])
            if code != 200:
                raise ValueError(res.get("error") or f"Failed to load devices (HTTP {code})")
            devs = res.get("devices") or []
        for d in devs:
            d["is_current"] = d.get("id") == cur_id
        return devs

    def revoke_device(self, device_id: str) -> None:
        with self._lock:
            s = self._session
        if not s:
            raise VaultError("Not signed in.")
        if s.get("mode") == "folder":
            acc_doc = self._folder_read_account(s["sync_folder"], s["email"])
            if acc_doc:
                acc_doc["devices"] = [d for d in (acc_doc.get("devices") or []) if d.get("id") != device_id]
                self._folder_write_account(s["sync_folder"], s["email"], acc_doc)
        else:
            code, res = _http_json(
                f"{s['server_url']}/v1/devices/{device_id}",
                method="DELETE",
                token=s["token"],
            )
            if code != 200:
                raise ValueError(res.get("error") or f"Failed to revoke device (HTTP {code})")
        if device_id == s.get("device_id"):
            self.logout()

    # ------------------------------------------------------------------
    # Push / Pull / Sync Now / Background Auto-Sync
    # ------------------------------------------------------------------
    def _save_conflict_backup(self) -> None:
        try:
            self.conflict_dir.mkdir(parents=True, exist_ok=True)
            snap = self.store.export_full_snapshot()
            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            out = self.conflict_dir / f"pre-sync-{stamp}.json"
            out.write_text(json.dumps(snap), "utf-8")
        except Exception:
            pass

    def _remote_meta(self) -> int:
        s = self._session
        if not s:
            return 0
        if s.get("mode") == "folder":
            doc = self._folder_read_vault(s["sync_folder"], s["email"])
            return int((doc or {}).get("revision") or 0)
        code, res = _http_json(f"{s['server_url']}/v1/vault/meta", method="GET", token=s["token"], timeout=8.0)
        if code == 401:
            raise VaultError("Sync session expired or revoked. Please sign in again.")
        if code != 200:
            raise ValueError(res.get("error") or f"Sync server error (HTTP {code})")
        return int(res.get("revision") or 0)

    def push_now(self) -> Dict[str, Any]:
        with self._lock:
            s = self._session
            if not s or self.store.crypto.is_locked:
                return self.get_status()
            if self._syncing:
                return self.get_status()
            self._syncing = True
            self._last_error = ""

        try:
            snapshot = self.store.export_full_snapshot()
            envelope = self._encrypt_snapshot(snapshot)
            base_rev = int(s.get("remote_revision") or 0)
            now = _utc_now_iso()

            if s.get("mode") == "folder":
                existing = self._folder_read_vault(s["sync_folder"], s["email"])
                cur_rev = int((existing or {}).get("revision") or 0)
                if cur_rev > base_rev and existing and existing.get("envelope"):
                    # Merge remote changes first so nothing is overwritten
                    self._save_conflict_backup()
                    remote_snap = self._decrypt_snapshot(existing["envelope"])
                    self.store.apply_full_snapshot(remote_snap, mode="merge")
                    self._pull_seq += 1
                    snapshot = self.store.export_full_snapshot()
                    envelope = self._encrypt_snapshot(snapshot)
                    base_rev = cur_rev
                new_rev = base_rev + 1
                self._folder_write_vault(
                    s["sync_folder"],
                    s["email"],
                    {
                        "revision": new_rev,
                        "updated_at": now,
                        "updated_by_device": s.get("device_id", ""),
                        "envelope": envelope,
                    },
                )
                # Touch device last_seen_at
                acc_doc = self._folder_read_account(s["sync_folder"], s["email"])
                if acc_doc:
                    for d in acc_doc.get("devices") or []:
                        if d.get("id") == s.get("device_id"):
                            d["last_seen_at"] = now
                    self._folder_write_account(s["sync_folder"], s["email"], acc_doc)
            else:
                code, res = _http_json(
                    f"{s['server_url']}/v1/vault/snapshot",
                    method="PUT",
                    body={"base_revision": base_rev, "envelope": envelope},
                    token=s["token"],
                )
                if code == 409:
                    # Remote is ahead — merge remote then retry push once
                    self._save_conflict_backup()
                    remote_env = res.get("envelope")
                    cur_rev = int(res.get("revision") or base_rev)
                    if remote_env:
                        remote_snap = self._decrypt_snapshot(remote_env)
                        self.store.apply_full_snapshot(remote_snap, mode="merge")
                        self._pull_seq += 1
                        snapshot = self.store.export_full_snapshot()
                        envelope = self._encrypt_snapshot(snapshot)
                    code2, res2 = _http_json(
                        f"{s['server_url']}/v1/vault/snapshot",
                        method="PUT",
                        body={"base_revision": cur_rev, "envelope": envelope},
                        token=s["token"],
                    )
                    if code2 != 200:
                        raise ValueError(res2.get("error") or f"Push conflict retry failed (HTTP {code2})")
                    new_rev = int(res2.get("revision") or (cur_rev + 1))
                elif code == 401:
                    raise VaultError("Sync session expired or revoked. Please sign in again.")
                elif code != 200:
                    raise ValueError(res.get("error") or f"Push failed (HTTP {code})")
                else:
                    new_rev = int(res.get("revision") or (base_rev + 1))

            with self._lock:
                if self._session:
                    self._session["remote_revision"] = new_rev
                    self._session["last_synced_at"] = now
                    self._save_session_to_disk()
                self._dirty = False
                self._last_error = ""
        except Exception as exc:
            with self._lock:
                self._last_error = str(exc)
            raise
        finally:
            with self._lock:
                self._syncing = False
        return self.get_status()

    def pull_now(self, mode: str = "replace") -> Dict[str, Any]:
        with self._lock:
            s = self._session
            if not s or self.store.crypto.is_locked:
                return self.get_status()
            if self._syncing:
                return self.get_status()
            self._syncing = True
            self._last_error = ""

        try:
            if s.get("mode") == "folder":
                doc = self._folder_read_vault(s["sync_folder"], s["email"])
                if not doc or not doc.get("envelope"):
                    return self.get_status()
                remote_rev = int(doc.get("revision") or 0)
                envelope = doc["envelope"]
            else:
                code, res = _http_json(f"{s['server_url']}/v1/vault/snapshot", method="GET", token=s["token"])
                if code == 401:
                    raise VaultError("Sync session expired or revoked. Please sign in again.")
                if code != 200:
                    raise ValueError(res.get("error") or f"Pull failed (HTTP {code})")
                remote_rev = int(res.get("revision") or 0)
                envelope = res.get("envelope")
                if not envelope:
                    return self.get_status()

            payload = self._decrypt_snapshot(envelope)
            self.store.apply_full_snapshot(payload, mode=mode)
            now = _utc_now_iso()
            with self._lock:
                if self._session:
                    self._session["remote_revision"] = remote_rev
                    self._session["last_synced_at"] = now
                    self._save_session_to_disk()
                self._dirty = False
                self._pull_seq += 1
                self._last_error = ""
        except Exception as exc:
            with self._lock:
                self._last_error = str(exc)
            raise
        finally:
            with self._lock:
                self._syncing = False
        return self.get_status()

    def sync_now(self, direction: str = "auto") -> Dict[str, Any]:
        if direction == "pull":
            return self.pull_now(mode="replace")
        if direction == "push":
            return self.push_now()
        with self._lock:
            s = self._session
        if not s or self.store.crypto.is_locked:
            return self.get_status()
        remote_rev = self._remote_meta()
        local_rev = int(s.get("remote_revision") or 0)
        if remote_rev > local_rev and self._dirty:
            self._save_conflict_backup()
            self.pull_now(mode="merge")
            return self.push_now()
        if remote_rev > local_rev:
            return self.pull_now(mode="replace")
        if self._dirty or local_rev == 0:
            return self.push_now()
        with self._lock:
            if self._session:
                self._session["last_synced_at"] = _utc_now_iso()
                self._save_session_to_disk()
        return self.get_status()

    def notify_local_change(self) -> None:
        """Called automatically after any mutating API call to debounce-push changes."""
        with self._lock:
            if not self._session or not self._session.get("auto_sync", True):
                return
            self._dirty = True
            if self._debounce_timer:
                self._debounce_timer.cancel()
            self._debounce_timer = threading.Timer(self.DEBOUNCE_SECONDS, self._debounced_push)
            self._debounce_timer.daemon = True
            self._debounce_timer.start()

    def _debounced_push(self) -> None:
        try:
            with self._lock:
                if not self._session or not self._dirty or self.store.crypto.is_locked:
                    return
            self.push_now()
        except Exception:
            # Keep _dirty=True so the background poll retries automatically when back online
            pass

    def _poll_loop(self) -> None:
        while not self._stop_event.wait(self.POLL_INTERVAL_SECONDS):
            try:
                with self._lock:
                    s = self._session
                    if not s or not s.get("auto_sync", True) or self.store.crypto.is_locked or self._syncing:
                        continue
                self.sync_now(direction="auto")
            except Exception:
                # Error recorded in self._last_error; will retry next cycle
                pass

    def stop(self) -> None:
        self._stop_event.set()
        with self._lock:
            if self._debounce_timer:
                self._debounce_timer.cancel()
                self._debounce_timer = None

    # ------------------------------------------------------------------
    # Account Security: 2FA (TOTP), Change Password & Emergency Recovery Kit
    # ------------------------------------------------------------------
    @staticmethod
    def _format_recovery_key() -> str:
        raw = secrets.token_hex(16).upper()
        groups = [raw[i : i + 4] for i in range(0, len(raw), 4)]
        return "ACME-" + "-".join(groups)

    @staticmethod
    def _normalize_recovery_key(key: str) -> str:
        return "".join(ch for ch in (key or "").upper() if ch.isalnum())

    @classmethod
    def _derive_recovery_auth_key(cls, email: str, recovery_key: str) -> str:
        norm_rk = cls._normalize_recovery_key(recovery_key)
        salt = f"acme-rec-auth-v1:{_normalize_email(email)}".encode("utf-8")
        return hashlib.pbkdf2_hmac("sha256", norm_rk.encode("utf-8"), salt, 100000, dklen=32).hex()

    @classmethod
    def _derive_recovery_wrap_subkeys(cls, email: str, recovery_key: str) -> Tuple[bytes, bytes]:
        norm_rk = cls._normalize_recovery_key(recovery_key)
        salt = f"acme-rec-wrap-v1:{_normalize_email(email)}".encode("utf-8")
        master = hashlib.pbkdf2_hmac("sha256", norm_rk.encode("utf-8"), salt, 200000, dklen=64)
        return master[:32], master[32:]

    def setup_2fa(self) -> Dict[str, Any]:
        with self._lock:
            s = self._session
        if not s or s.get("mode") != "server":
            raise ValueError("Account 2FA requires a connected Acme Cloud Server (Cloudflare Workers or self-hosted).")
        code, res = _http_json(f"{s['server_url']}/v1/auth/2fa/setup", method="POST", body={}, token=s["token"])
        if code != 200:
            raise ValueError(res.get("error") or f"2FA setup failed (HTTP {code})")
        return res

    def enable_2fa(self, totp_code: str) -> Dict[str, Any]:
        with self._lock:
            s = self._session
        if not s or s.get("mode") != "server":
            raise ValueError("Account 2FA requires a connected Acme Cloud Server.")
        code, res = _http_json(
            f"{s['server_url']}/v1/auth/2fa/enable",
            method="POST",
            body={"code": (totp_code or "").strip()},
            token=s["token"],
        )
        if code != 200:
            raise ValueError(res.get("error") or "Invalid 6-digit authenticator code.")
        with self._lock:
            if self._session:
                self._session["totp_enabled"] = True
                self._save_session_to_disk()
        return self.get_status()

    def disable_2fa(self, totp_code: str = "", password: str = "") -> Dict[str, Any]:
        with self._lock:
            s = self._session
        if not s or s.get("mode") != "server":
            raise ValueError("Account 2FA requires a connected Acme Cloud Server.")
        auth_key = _derive_auth_key_hex(s["email"], password) if password else ""
        code, res = _http_json(
            f"{s['server_url']}/v1/auth/2fa/disable",
            method="POST",
            body={"code": (totp_code or "").strip(), "auth_key": auth_key},
            token=s["token"],
        )
        if code != 200:
            raise ValueError(res.get("error") or "Could not disable 2FA.")
        with self._lock:
            if self._session:
                self._session["totp_enabled"] = False
                self._save_session_to_disk()
        return self.get_status()

    def change_account_password(self, current_password: str, new_password: str) -> Dict[str, Any]:
        if len(new_password or "") < 8:
            raise ValueError("New password must be at least 8 characters long.")
        with self._lock:
            s = self._session
        if not s:
            raise ValueError("Sign in first to change your account password.")
        email = s["email"]
        cur_auth = _derive_auth_key_hex(email, current_password)
        new_auth = _derive_auth_key_hex(email, new_password)
        new_enc, new_mac = _derive_sync_subkeys(email, new_password)

        if s.get("mode") == "server":
            code, res = _http_json(
                f"{s['server_url']}/v1/auth/change-password",
                method="POST",
                body={"current_auth_key_hex": cur_auth, "new_auth_key_hex": new_auth},
                token=s["token"],
            )
            if code != 200:
                raise ValueError(res.get("error") or "Current password is incorrect.")
        else:
            acc_doc = self._folder_read_account(s["sync_folder"], email)
            if not acc_doc:
                raise ValueError("Account metadata not found in sync folder.")
            _s, expected = _hash_auth_verifier(cur_auth, acc_doc["auth_salt"])
            if not hmac.compare_digest(expected, acc_doc["auth_verifier"]):
                raise ValueError("Current password is incorrect.")
            new_salt, new_ver = _hash_auth_verifier(new_auth)
            acc_doc["auth_salt"] = new_salt
            acc_doc["auth_verifier"] = new_ver
            self._folder_write_account(s["sync_folder"], email, acc_doc)

        with self._lock:
            self._sync_keys = (new_enc, new_mac)
            # Clear stale recovery kit status because sync keys changed (user should regenerate a fresh kit)
            if self._session:
                self._session["has_recovery_kit"] = False
            self._save_session_to_disk()
        self.push_now()
        return self.get_status()

    def generate_recovery_kit(self) -> Dict[str, Any]:
        with self._lock:
            s = self._session
        if not s:
            raise ValueError("Sign in first to generate an Emergency Recovery Kit.")
        if not self._try_decrypt_sync_keys() or self._sync_keys is None:
            raise VaultLockedError("Unlock your local vault to generate a Recovery Kit.")
        email = s["email"]
        recovery_key = self._format_recovery_key()
        rec_auth_key = self._derive_recovery_auth_key(email, recovery_key)
        wrap_enc, wrap_mac = self._derive_recovery_wrap_subkeys(email, recovery_key)
        raw_keys = (
            base64.b64encode(self._sync_keys[0]).decode("ascii")
            + ":"
            + base64.b64encode(self._sync_keys[1]).decode("ascii")
        ).encode("utf-8")
        wrapped_token = _encrypt_bytes_with_subkeys(raw_keys, wrap_enc, wrap_mac, version="v2")
        created_at = _utc_now_iso()
        blob_json = json.dumps({"format": "acme-recovery-v1", "wrapped_sync_keys": wrapped_token, "created_at": created_at})

        if s.get("mode") == "server":
            code, res = _http_json(
                f"{s['server_url']}/v1/auth/recovery",
                method="PUT",
                body={"recovery_auth_key": rec_auth_key, "recovery_blob_json": blob_json},
                token=s["token"],
            )
            if code != 200:
                raise ValueError(res.get("error") or "Failed to save recovery kit to sync backend.")
        else:
            acc_doc = self._folder_read_account(s["sync_folder"], email)
            if not acc_doc:
                raise ValueError("Account metadata not found in sync folder.")
            salt_hex, ver_hex = _hash_auth_verifier(rec_auth_key)
            acc_doc["recovery_salt"] = salt_hex
            acc_doc["recovery_verifier"] = ver_hex
            acc_doc["recovery_blob_json"] = blob_json
            self._folder_write_account(s["sync_folder"], email, acc_doc)

        with self._lock:
            if self._session:
                self._session["has_recovery_kit"] = True
                self._save_session_to_disk()

        server_info = s.get("server_url") if s.get("mode") == "server" else f"Folder: {s.get('sync_folder')}"
        kit_text = (
            "========================================================\n"
            "  ACME AI STUDIO — EMERGENCY RECOVERY KIT\n"
            "========================================================\n"
            f"Account Email : {email}\n"
            f"Sync Backend  : {server_info}\n"
            f"Generated At  : {created_at}\n"
            "--------------------------------------------------------\n"
            f"Recovery Key  : {recovery_key}\n"
            "--------------------------------------------------------\n"
            "Store this file offline (printed or in a safe place).\n"
            "If you forget your account password, use 'Forgot password?\n"
            "Use Recovery Key' on the Sign In screen to regain access\n"
            "to your zero-knowledge encrypted cloud vault.\n"
        )
        return {
            "ok": True,
            "email": email,
            "recovery_key": recovery_key,
            "created_at": created_at,
            "kit_text": kit_text,
            "status": self.get_status(),
        }

    def recover_account(
        self,
        email: str,
        recovery_key: str,
        new_password: str,
        mode: str = "server",
        server_url: str = "",
        sync_folder: str = "",
        device_name: str = "",
        remember_device: bool = False,
    ) -> Dict[str, Any]:
        norm_email = _normalize_email(email)
        if not norm_email or "@" not in norm_email:
            raise ValueError("Enter a valid account email.")
        if not (recovery_key or "").strip():
            raise ValueError("Enter your Emergency Recovery Key (ACME-...).")
        if len(new_password or "") < 8:
            raise ValueError("New password must be at least 8 characters long.")
        mode_clean = "folder" if str(mode).lower() == "folder" else "server"
        dev_name = (device_name or "").strip() or _default_device_name()

        rec_auth_key = self._derive_recovery_auth_key(norm_email, recovery_key)
        wrap_enc, wrap_mac = self._derive_recovery_wrap_subkeys(norm_email, recovery_key)
        new_auth_key = _derive_auth_key_hex(norm_email, new_password)
        new_enc, new_mac = _derive_sync_subkeys(norm_email, new_password)

        if mode_clean == "folder":
            folder = (sync_folder or "").strip()
            if not folder:
                raise ValueError("Choose the cloud-synced folder holding your account.")
            acc_doc = self._folder_read_account(folder, norm_email)
            if not acc_doc or not acc_doc.get("recovery_salt") or not acc_doc.get("recovery_verifier"):
                raise ValueError("No recovery kit configured for this account.")
            _s, expected = _hash_auth_verifier(rec_auth_key, acc_doc["recovery_salt"])
            if not hmac.compare_digest(expected, acc_doc["recovery_verifier"]):
                raise ValueError("Invalid email or recovery key.")
            blob_json = acc_doc.get("recovery_blob_json") or ""
            new_salt, new_ver = _hash_auth_verifier(new_auth_key)
            dev_id = f"dev_{secrets.token_hex(6)}"
            now = _utc_now_iso()
            acc_doc["auth_salt"] = new_salt
            acc_doc["auth_verifier"] = new_ver
            devices = acc_doc.get("devices") or []
            devices.append({"id": dev_id, "name": dev_name, "platform": platform.system(), "last_seen_at": now})
            acc_doc["devices"] = devices
            self._folder_write_account(folder, norm_email, acc_doc)
            vault_doc = self._folder_read_vault(folder, norm_email)
            remote_rev = int((vault_doc or {}).get("revision") or 0)
            session_obj = {
                "mode": "folder",
                "server_url": "",
                "sync_folder": str(Path(folder).resolve()),
                "email": norm_email,
                "display_name": acc_doc.get("display_name") or norm_email.split("@")[0],
                "plan_tier": normalize_tier(acc_doc.get("plan_tier") or "Free"),
                "totp_enabled": False,
                "has_recovery_kit": bool(blob_json),
                "token": "local-folder",
                "device_id": dev_id,
                "device_name": dev_name,
                "remote_revision": 0,
                "last_synced_at": "",
                "auto_sync": True,
                "remember_device": bool(remember_device),
            }
        else:
            srv = (server_url or "").strip().rstrip("/") or self.get_effective_default_server_url()
            if not srv.startswith(("http://", "https://")):
                raise ValueError("Enter a valid Sync Server URL starting with http:// or https://")
            ensure_local_sync_backend(Path(self.store.data_dir), srv)
            code, res = _http_json(
                f"{srv}/v1/auth/recover",
                method="POST",
                body={
                    "email": norm_email,
                    "recovery_auth_key": rec_auth_key,
                    "new_auth_key": new_auth_key,
                    "device_name": dev_name,
                    "platform": platform.system(),
                },
            )
            if code != 200:
                raise ValueError(res.get("error") or f"Recovery failed (HTTP {code})")
            blob_json = res.get("recovery_blob_json") or ""
            remote_rev = int(res.get("revision") or 0)
            user_obj = res.get("user") or {}
            session_obj = {
                "mode": "server",
                "server_url": srv,
                "sync_folder": "",
                "email": norm_email,
                "display_name": user_obj.get("display_name") or norm_email.split("@")[0],
                "plan_tier": normalize_tier(user_obj.get("plan_tier") or "Free"),
                "totp_enabled": bool(user_obj.get("totp_enabled", False)),
                "has_recovery_kit": bool(user_obj.get("has_recovery_kit", False)),
                "token": res["token"],
                "device_id": res["device_id"],
                "device_name": dev_name,
                "remote_revision": 0,
                "last_synced_at": "",
                "auto_sync": True,
                "remember_device": bool(remember_device),
            }

        old_sync_keys = None
        if blob_json:
            blob = json.loads(blob_json)
            raw_keys = _decrypt_bytes_with_subkeys(
                str(blob.get("wrapped_sync_keys") or ""),
                wrap_enc,
                wrap_mac,
                version=None,
                err_msg="Recovery key could not decrypt your vault backup.",
            ).decode("utf-8")
            p0, p1 = raw_keys.split(":", 1)
            old_sync_keys = (base64.b64decode(p0), base64.b64decode(p1))

        with self._lock:
            self._session = session_obj
            self._sync_keys = old_sync_keys or (new_enc, new_mac)
            self._last_error = ""
            self._save_session_to_disk()

        if self.store.crypto.is_locked:
            with self._lock:
                self._pending_unlock_sync = {
                    "action": "recover",
                    "remote_rev": remote_rev,
                    "old_sync_keys": old_sync_keys,
                    "new_sync_keys": (new_enc, new_mac),
                }
                self._dirty = True
            return self.get_status()
        if remote_rev > 0 and old_sync_keys is not None:
            local_has_data = self.store.has_user_data()
            self.pull_now(mode="merge" if local_has_data else "replace")
        with self._lock:
            self._sync_keys = (new_enc, new_mac)
            # Clear stale recovery kit status because sync keys changed (user should regenerate a fresh kit)
            if self._session:
                self._session["has_recovery_kit"] = False
            self._save_session_to_disk()
        self.push_now()
        return self.get_status()

    def on_vault_unlocked(self) -> None:
        """Persist encrypted session and run any sync deferred while local vault was locked."""
        with self._lock:
            pending = self._pending_unlock_sync
            self._pending_unlock_sync = None
            if not self._session:
                return
            self._save_session_to_disk()
        if not pending:
            if self._dirty:
                self.push_now()
            return
        action = pending.get("action")
        if action == "register":
            self.push_now()
        elif action == "login":
            remote_rev = int(pending.get("remote_rev") or 0)
            local_has_data = self.store.has_user_data()
            if remote_rev > 0:
                self.pull_now(mode="merge" if local_has_data else "replace")
                if local_has_data:
                    self.push_now()
            elif local_has_data:
                self.push_now()
        elif action == "recover":
            remote_rev = int(pending.get("remote_rev") or 0)
            old_sync_keys = pending.get("old_sync_keys")
            new_sync_keys = pending.get("new_sync_keys")
            if old_sync_keys is not None:
                with self._lock:
                    self._sync_keys = old_sync_keys
            if remote_rev > 0 and old_sync_keys is not None:
                local_has_data = self.store.has_user_data()
                self.pull_now(mode="merge" if local_has_data else "replace")
            if new_sync_keys is not None:
                with self._lock:
                    self._sync_keys = new_sync_keys
                    if self._session:
                        self._session["has_recovery_kit"] = False
                    self._save_session_to_disk()
            self.push_now()
