"""Authenticated encryption at rest for Acme AI Studio secrets.

Format v2 (default): v2:<base64url_nonce_12>:<base64url_ciphertext>:<base64url_gcm_tag_16>
  - NIST SP 800-38D AES-256-GCM (OpenSSL EVP_aes_256_gcm via ctypes, verified pure-Python fallback)
  - 96-bit CSPRNG nonce, 128-bit authentication tag, AAD domain binding ("v2:")
  - PBKDF2-HMAC-SHA256 (600,000 iterations per OWASP guidance) for master password & backup wraps

Format v1 (legacy read-only compatibility): v1:<base64url_nonce_16>:<base64url_ciphertext>:<base64url_hmac_sha256>
  - Transparently decrypted on read and seamlessly upgraded to v2 on write or via migrate_vault_to_v2().

Supports:
- Unprotected `.vault.key` (raw base64 32-byte master key)
- Master-password protected `.vault.key` (JSON `acme-vault-key-v2`, wrapped with AES-256-GCM)
- Portable encrypted `.acmevault` backup blobs (`acme-vault-backup-v1`)
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import stat
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from backend import aes_gcm


class VaultError(RuntimeError):
    """Raised when vault decryption or integrity verification fails."""


class VaultLockedError(VaultError):
    """Raised when an operation requires an unlocked vault."""


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_bytes(data)
    try:
        os.chmod(tmp_path, stat.S_IRUSR | stat.S_IWUSR)
    except OSError:
        pass
    os.replace(str(tmp_path), str(path))


def _derive_subkeys(master_key: bytes, context: bytes = b"devflow-vault") -> Tuple[bytes, bytes]:
    enc_key = hashlib.pbkdf2_hmac(
        "sha256", master_key, context + b"-enc-key-v1", 10000, dklen=32
    )
    mac_key = hashlib.pbkdf2_hmac(
        "sha256", master_key, context + b"-mac-key-v1", 10000, dklen=32
    )
    return enc_key, mac_key


def _derive_passphrase_subkeys(
    passphrase: str, salt: bytes, iterations: int, context: bytes
) -> Tuple[bytes, bytes]:
    pw_bytes = (passphrase or "").encode("utf-8")
    derived = hashlib.pbkdf2_hmac("sha256", pw_bytes, salt, iterations, dklen=64)
    # Mix context via HMAC so enc and mac subkeys are strictly independent
    enc_key = hmac.new(derived[:32], context + b":enc", hashlib.sha256).digest()
    mac_key = hmac.new(derived[32:], context + b":mac", hashlib.sha256).digest()
    return enc_key, mac_key


def _keystream(enc_key: bytes, nonce: bytes, length: int) -> bytes:
    out = bytearray()
    counter = 0
    while len(out) < length:
        block = hashlib.sha256(
            enc_key + nonce + counter.to_bytes(8, "big")
        ).digest()
        out.extend(block)
        counter += 1
    return bytes(out[:length])


def _encrypt_bytes_with_subkeys(
    data: bytes, enc_key: bytes, mac_key: bytes, version: str = "v2"
) -> str:
    if version == "v2":
        nonce = secrets.token_bytes(12)
        ciphertext, tag = aes_gcm.aes256_gcm_encrypt(enc_key, nonce, data, aad=b"v2:")
        b64_n = base64.urlsafe_b64encode(nonce).decode("ascii")
        b64_c = base64.urlsafe_b64encode(ciphertext).decode("ascii")
        b64_t = base64.urlsafe_b64encode(tag).decode("ascii")
        return f"v2:{b64_n}:{b64_c}:{b64_t}"

    # Legacy v1 encrypt-then-MAC (retained for backward-compat testing)
    nonce = secrets.token_bytes(16)
    stream = _keystream(enc_key, nonce, len(data))
    ciphertext = bytes(a ^ b for a, b in zip(data, stream))
    mac_input = f"{version}:".encode("ascii") + nonce + ciphertext
    tag = hmac.new(mac_key, mac_input, hashlib.sha256).digest()
    b64_n = base64.urlsafe_b64encode(nonce).decode("ascii")
    b64_c = base64.urlsafe_b64encode(ciphertext).decode("ascii")
    b64_t = base64.urlsafe_b64encode(tag).decode("ascii")
    return f"{version}:{b64_n}:{b64_c}:{b64_t}"


def _decrypt_bytes_with_subkeys(
    token: str, enc_key: bytes, mac_key: bytes, version: Optional[str] = None, err_msg: Optional[str] = None
) -> bytes:
    parts = (token or "").split(":")
    if len(parts) != 4:
        raise VaultError("Unsupported ciphertext format")
    tok_ver, b64_n, b64_c, b64_t = parts
    if tok_ver not in ("v1", "v2"):
        raise VaultError("Unsupported ciphertext format")
    try:
        nonce = base64.urlsafe_b64decode(b64_n.encode("ascii"))
        ciphertext = base64.urlsafe_b64decode(b64_c.encode("ascii"))
        tag = base64.urlsafe_b64decode(b64_t.encode("ascii"))
    except Exception as exc:
        raise VaultError("Malformed base64 ciphertext") from exc

    if tok_ver == "v2":
        try:
            return aes_gcm.aes256_gcm_decrypt(enc_key, nonce, ciphertext, tag, aad=b"v2:")
        except aes_gcm.AESGCMError as exc:
            raise VaultError(err_msg or "Vault integrity check failed (AES-256-GCM tag mismatch or wrong key)") from exc

    mac_input = b"v1:" + nonce + ciphertext
    expected = hmac.new(mac_key, mac_input, hashlib.sha256).digest()
    if not hmac.compare_digest(tag, expected):
        raise VaultError(err_msg or "Vault integrity check failed (ciphertext tampered or wrong key)")

    stream = _keystream(enc_key, nonce, len(ciphertext))
    return bytes(a ^ b for a, b in zip(ciphertext, stream))


class VaultCrypto:
    """Encrypts and decrypts secrets using a local 256-bit master key."""

    VERSION = "v2"
    KEY_FILE_FORMAT = "acme-vault-key-v2"
    BACKUP_FORMAT = "acme-vault-backup-v1"
    PBKDF2_ITERATIONS = 600000

    @classmethod
    def algorithm_name(cls) -> str:
        return aes_gcm.engine_name()

    def __init__(self, key_path: Path) -> None:
        self.key_path = Path(key_path)
        self.key_path.parent.mkdir(parents=True, exist_ok=True)
        self.is_password_protected: bool = False
        self.is_locked: bool = False
        self._public_fingerprint: str = ""
        self._key_meta: Optional[Dict[str, Any]] = None
        self._master_key: Optional[bytes] = None
        self._enc_key: Optional[bytes] = None
        self._mac_key: Optional[bytes] = None
        self._init_from_disk()

    def _init_from_disk(self) -> None:
        if self.key_path.exists():
            raw = self.key_path.read_bytes().strip()
            # Check for password-protected JSON wrapper format
            if raw.startswith(b"{"):
                try:
                    meta = json.loads(raw.decode("utf-8"))
                except Exception as exc:
                    raise VaultError(f"Corrupted master key metadata at {self.key_path}") from exc
                if meta.get("format") != self.KEY_FILE_FORMAT:
                    raise VaultError(f"Unsupported master key format: {meta.get('format')}")
                self._key_meta = meta
                self.is_password_protected = True
                self.is_locked = True
                self._public_fingerprint = str(meta.get("fingerprint") or "locked")
                self._master_key = None
                self._enc_key = None
                self._mac_key = None
                return

            # Legacy raw base64 32-byte key (unprotected, unlocked immediately)
            master: Optional[bytes] = None
            try:
                decoded = base64.b64decode(raw, validate=True)
                if len(decoded) == 32:
                    master = decoded
            except Exception:
                pass
            if master is None and len(raw) == 32:
                master = raw
            if master is None:
                raise VaultError(f"Invalid master key file at {self.key_path}")
            self._apply_unlocked_master(master)
            self.is_password_protected = False
            self._key_meta = None
            return

        # Brand new vault: generate fresh random 256-bit master key (unprotected by default)
        master = secrets.token_bytes(32)
        _atomic_write_bytes(self.key_path, base64.b64encode(master))
        self._apply_unlocked_master(master)
        self.is_password_protected = False
        self._key_meta = None

    def _apply_unlocked_master(self, master: bytes) -> None:
        enc_key, mac_key = _derive_subkeys(master)
        self._master_key = master
        self._enc_key = enc_key
        self._mac_key = mac_key
        self._public_fingerprint = hashlib.sha256(mac_key).hexdigest()[:12]
        self.is_locked = False

    def unlock(self, password: str) -> None:
        if not self.is_password_protected:
            return
        if not self._key_meta:
            raise VaultError("Master key metadata is missing")
        if not password:
            raise VaultError("Enter your master password to unlock the vault")
        try:
            salt = base64.b64decode(self._key_meta["salt"].encode("ascii"))
            iterations = int(self._key_meta.get("iterations", self.PBKDF2_ITERATIONS))
            wrapped = str(self._key_meta["wrapped_master"])
        except Exception as exc:
            raise VaultError("Corrupted master key wrapper") from exc
        wrap_enc, wrap_mac = _derive_passphrase_subkeys(
            password, salt, iterations, b"acme-master-wrap-v2"
        )
        master = _decrypt_bytes_with_subkeys(
            wrapped,
            wrap_enc,
            wrap_mac,
            version=self.VERSION,
            err_msg="Incorrect master password",
        )
        if len(master) != 32:
            raise VaultError("Unwrapped master key has invalid length")
        self._apply_unlocked_master(master)

    def lock(self) -> None:
        if not self.is_password_protected:
            raise VaultError("Set a master password before locking the vault.")
        self._master_key = None
        self._enc_key = None
        self._mac_key = None
        self.is_locked = True

    def set_password(self, new_password: str, current_password: str = "") -> None:
        new_pw = str(new_password or "")
        if len(new_pw) < 6:
            raise VaultError("Master password must be at least 6 characters long.")
        if self.is_password_protected:
            if not current_password:
                raise VaultError("Current master password is required.")
            # Verify current password (also works if currently locked)
            self.unlock(current_password)
        if self._master_key is None:
            raise VaultLockedError("Vault is locked. Enter your current master password first.")

        salt = secrets.token_bytes(16)
        iterations = self.PBKDF2_ITERATIONS
        wrap_enc, wrap_mac = _derive_passphrase_subkeys(
            new_pw, salt, iterations, b"acme-master-wrap-v2"
        )
        wrapped = _encrypt_bytes_with_subkeys(self._master_key, wrap_enc, wrap_mac, version=self.VERSION)
        meta: Dict[str, Any] = {
            "format": self.KEY_FILE_FORMAT,
            "kdf": "pbkdf2_sha256",
            "iterations": iterations,
            "salt": base64.b64encode(salt).decode("ascii"),
            "wrapped_master": wrapped,
            "fingerprint": self._public_fingerprint,
            "updated_at": _utc_now_iso(),
        }
        _atomic_write_bytes(self.key_path, json.dumps(meta, indent=2).encode("utf-8"))
        self._key_meta = meta
        self.is_password_protected = True
        self.is_locked = False

    def remove_password(self, current_password: str) -> None:
        if not self.is_password_protected:
            return
        if not current_password:
            raise VaultError("Current master password is required to remove protection.")
        self.unlock(current_password)
        if self._master_key is None:
            raise VaultLockedError("Vault is locked.")
        _atomic_write_bytes(self.key_path, base64.b64encode(self._master_key))
        self._key_meta = None
        self.is_password_protected = False
        self.is_locked = False

    def encrypt(self, plaintext: str) -> str:
        if self.is_locked or self._enc_key is None or self._mac_key is None:
            raise VaultLockedError("Vault is locked. Enter your master password to unlock.")
        if plaintext is None:
            plaintext = ""
        data = plaintext.encode("utf-8")
        return _encrypt_bytes_with_subkeys(data, self._enc_key, self._mac_key, version=self.VERSION)

    def decrypt(self, token: str) -> str:
        if not token:
            return ""
        if self.is_locked or self._enc_key is None or self._mac_key is None:
            raise VaultLockedError("Vault is locked. Enter your master password to unlock.")
        plaintext = _decrypt_bytes_with_subkeys(token, self._enc_key, self._mac_key, version=self.VERSION)
        return plaintext.decode("utf-8")

    def fingerprint(self) -> str:
        return self._public_fingerprint

    @classmethod
    def encrypt_portable_blob(cls, payload: Dict[str, Any], passphrase: str, app_version: str) -> Dict[str, Any]:
        pw = str(passphrase or "")
        if len(pw) < 6:
            raise VaultError("Backup passphrase must be at least 6 characters long.")
        salt = secrets.token_bytes(16)
        iterations = cls.PBKDF2_ITERATIONS
        enc_key, mac_key = _derive_passphrase_subkeys(pw, salt, iterations, b"acme-backup-v1")
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        token = _encrypt_bytes_with_subkeys(raw, enc_key, mac_key, version=cls.VERSION)
        return {
            "format": cls.BACKUP_FORMAT,
            "app_version": app_version,
            "created_at": _utc_now_iso(),
            "kdf": "pbkdf2_sha256",
            "iterations": iterations,
            "salt": base64.b64encode(salt).decode("ascii"),
            "payload": token,
        }

    @classmethod
    def decrypt_portable_blob(cls, blob: Dict[str, Any], passphrase: str) -> Dict[str, Any]:
        if not isinstance(blob, dict) or blob.get("format") != cls.BACKUP_FORMAT:
            raise VaultError("Invalid backup file format. Expected an .acmevault encrypted backup.")
        if not passphrase:
            raise VaultError("Enter the backup passphrase to restore.")
        try:
            salt = base64.b64decode(str(blob["salt"]).encode("ascii"))
            iterations = int(blob.get("iterations", cls.PBKDF2_ITERATIONS))
            token = str(blob["payload"])
        except Exception as exc:
            raise VaultError("Corrupted .acmevault backup header.") from exc
        enc_key, mac_key = _derive_passphrase_subkeys(passphrase, salt, iterations, b"acme-backup-v1")
        raw = _decrypt_bytes_with_subkeys(
            token,
            enc_key,
            mac_key,
            version=cls.VERSION,
            err_msg="Incorrect backup passphrase or corrupted .acmevault file.",
        )
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            raise VaultError("Decrypted backup payload is not valid JSON.") from exc
        if not isinstance(parsed, dict):
            raise VaultError("Decrypted backup payload has unexpected structure.")
        return parsed


def mask_secret(secret: str) -> str:
    """Create a readable masked preview matching DevFlow's table style."""
    val = (secret or "").strip()
    if not val:
        return "••••••••"
    if len(val) <= 8:
        return f"{val[:2]}...{val[-2:]}" if len(val) >= 4 else "••••"

    known_prefixes = (
        "github_pat_",
        "dckr_pat_",
        "sk-proj-",
        "sk-ant-",
        "sk-or-",
        "sk_live_",
        "sk_test_",
        "pc-api-",
        "pk_live_",
        "pk_test_",
        "whsec_",
        "glpat-",
        "ghp_",
        "gho_",
        "AKIA",
        "AIza",
        "xoxb-",
        "xoxp-",
        "npm_",
        "gsk_",
        "sb-",
        "re_",
        "SG.",
        "hf_",
        "r8_",
    )
    for pref in known_prefixes:
        if val.startswith(pref):
            suffix = val[-4:]
            return f"{pref}...{suffix}"

    if "-" in val[:10]:
        head = val.split("-", 1)[0] + "-"
        return f"{head}...{val[-4:]}"
    if "_" in val[:10]:
        head = val.split("_", 1)[0] + "_"
        return f"{head}...{val[-4:]}"

    return f"{val[:4]}...{val[-4:]}"


def extract_prefix(secret: str) -> str:
    val = (secret or "").strip()
    for sep in ("-", "_"):
        idx = val.find(sep)
        if 1 <= idx <= 10:
            return val[: idx + 1]
    return val[:4]
