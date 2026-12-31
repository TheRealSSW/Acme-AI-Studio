"""Pure-stdlib Password Manager utilities: CSPRNG generator, strength scoring, TOTP 2FA & CSV parser."""

from __future__ import annotations

import base64
import csv
import hashlib
import hmac
import io
import math
import re
import secrets
import string
import struct
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse


_PASSPHRASE_WORDS = [
    "anchor", "atlas", "aurora", "badger", "beacon", "birch", "bison", "blade",
    "bloom", "boulder", "breeze", "bridge", "brook", "cactus", "canyon", "carbon",
    "cedar", "cipher", "cliff", "cloud", "clover", "cobalt", "comet", "copper",
    "coral", "cosmos", "crane", "crest", "crystal", "cypress", "dagger", "delta",
    "desert", "drift", "ember", "falcon", "fern", "fjord", "flame", "flint",
    "forest", "forge", "frost", "galaxy", "glacier", "granite", "grove", "harbor",
    "harvest", "hawk", "hazel", "horizon", "indigo", "island", "ivory", "jasper",
    "juniper", "kernel", "lagoon", "lantern", "larch", "laurel", "ledger", "linden",
    "lotus", "lunar", "magnet", "maple", "marble", "meadow", "meteor", "mineral",
    "mosaic", "nebula", "nectar", "nova", "oak", "obsidian", "ocean", "olive",
    "onyx", "orbit", "orchid", "osprey", "otter", "oxygen", "palm", "pebble",
    "pepper", "phoenix", "pine", "pixel", "planet", "prism", "pulse", "quartz",
    "quiver", "radar", "raven", "reef", "ridge", "ripple", "river", "rocket",
    "saffron", "sage", "saturn", "scout", "shadow", "shield", "silver", "signal",
    "solar", "spruce", "star", "stone", "storm", "stream", "summit", "sunset",
    "swift", "thistle", "thunder", "tiger", "timber", "topaz", "tundra", "valley",
    "vector", "velvet", "vertex", "violet", "voyage", "willow", "winter", "zephyr",
]

_COMMON_SUBSTRINGS = (
    "password", "qwerty", "123456", "admin", "letmein", "welcome", "iloveyou",
    "dragon", "monkey", "baseball", "football", "abc123", "pass123",
)


def extract_domain(url: str) -> str:
    raw = (url or "").strip()
    if not raw:
        return ""
    if "://" not in raw:
        raw = "https://" + raw
    try:
        parsed = urlparse(raw)
        host = (parsed.hostname or "").lower()
        return host[4:] if host.startswith("www.") else host
    except Exception:
        return ""


def evaluate_password_strength(password: str) -> Dict[str, Any]:
    pw = password or ""
    if not pw:
        return {"score": 0, "label": "Weak", "entropy_bits": 0.0}

    pool = 0
    has_lower = any(c in string.ascii_lowercase for c in pw)
    has_upper = any(c in string.ascii_uppercase for c in pw)
    has_digit = any(c in string.digits for c in pw)
    has_sym = any(c not in string.ascii_letters and c not in string.digits for c in pw)
    if has_lower:
        pool += 26
    if has_upper:
        pool += 26
    if has_digit:
        pool += 10
    if has_sym:
        pool += 32

    entropy = len(pw) * math.log2(pool) if pool > 0 else 0.0

    # Penalties for common patterns, short length, or low character diversity
    lower = pw.lower()
    penalty = 0.0
    if any(sub in lower for sub in _COMMON_SUBSTRINGS):
        penalty += 35.0
    if len(set(pw)) <= max(2, len(pw) // 3):
        penalty += 22.0
    if len(pw) < 8:
        penalty += 30.0
    elif len(pw) < 12:
        penalty += 12.0

    # Map entropy (~0..100 bits) cleanly onto 0..100
    raw_score = min(100.0, entropy * 1.15) - penalty
    score = int(max(0, min(100, round(raw_score))))
    if score >= 80:
        label = "Strong"
    elif score >= 60:
        label = "Good"
    elif score >= 35:
        label = "Fair"
    else:
        label = "Weak"

    return {
        "score": score,
        "label": label,
        "entropy_bits": round(entropy, 1),
    }


def generate_password(
    length: int = 20,
    upper: bool = True,
    lower: bool = True,
    digits: bool = True,
    symbols: bool = True,
    passphrase: bool = False,
    words: int = 4,
) -> Dict[str, Any]:
    if passphrase:
        wc = max(3, min(10, int(words or 4)))
        chosen = [secrets.choice(_PASSPHRASE_WORDS) for _ in range(wc)]
        if upper:
            chosen = [w.capitalize() for w in chosen]
        sep = "-"
        suffix = f"{secrets.randbelow(90) + 10}" if digits else ""
        pw = sep.join(chosen) + (f"{sep}{suffix}" if suffix else "")
        return {"password": pw, "strength": evaluate_password_strength(pw)}

    length_clamped = max(8, min(128, int(length or 20)))
    groups: List[str] = []
    if lower:
        groups.append(string.ascii_lowercase)
    if upper:
        groups.append(string.ascii_uppercase)
    if digits:
        groups.append(string.digits)
    if symbols:
        groups.append("!@#$%^&*()-_=+[]{};:,.?")
    if not groups:
        groups = [string.ascii_lowercase, string.ascii_uppercase, string.digits]

    alphabet = "".join(groups)
    chars = [secrets.choice(g) for g in groups if len(groups) <= length_clamped]
    while len(chars) < length_clamped:
        chars.append(secrets.choice(alphabet))
    # Fisher-Yates shuffle using CSPRNG
    for i in range(len(chars) - 1, 0, -1):
        j = secrets.randbelow(i + 1)
        chars[i], chars[j] = chars[j], chars[i]

    pw = "".join(chars[:length_clamped])
    return {"password": pw, "strength": evaluate_password_strength(pw)}


def _normalize_base32_secret(secret: str) -> bytes:
    cleaned = re.sub(r"[\s\-]+", "", (secret or "").strip().upper())
    # Accept otpauth://totp/...?secret=XXXX URIs too
    if cleaned.startswith("OTPAUTH://"):
        m = re.search(r"SECRET=([A-Z2-7=]+)", cleaned)
        if m:
            cleaned = m.group(1)
    if not cleaned:
        raise ValueError("TOTP secret cannot be empty.")
    pad_len = (-len(cleaned)) % 8
    cleaned += "=" * pad_len
    try:
        return base64.b32decode(cleaned, casefold=True)
    except Exception as exc:
        raise ValueError("Invalid Base32 TOTP secret.") from exc


def generate_totp(
    secret: str,
    interval: int = 30,
    digits: int = 6,
    for_time: Optional[int] = None,
) -> Dict[str, Any]:
    key = _normalize_base32_secret(secret)
    period = max(15, min(120, int(interval or 30)))
    dig = max(6, min(8, int(digits or 6)))
    now = int(time.time() if for_time is None else for_time)
    counter = now // period
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    code = str(code_int % (10 ** dig)).zfill(dig)
    seconds_remaining = period - (now % period)
    return {
        "code": code,
        "seconds_remaining": int(seconds_remaining),
        "period": period,
    }


def verify_totp(secret: str, code: str, interval: int = 30, digits: int = 6, window: int = 1) -> bool:
    """Verify an RFC 6238 TOTP code in constant time within ±window steps."""
    clean = re.sub(r"\s+", "", str(code or ""))
    if not clean.isdigit() or len(clean) != digits or not secret:
        return False
    period = max(15, min(120, int(interval or 30)))
    now = int(time.time())
    for delta in range(-window, window + 1):
        try:
            candidate = generate_totp(secret, interval=period, digits=digits, for_time=now + delta * period)["code"]
        except ValueError:
            return False
        if hmac.compare_digest(candidate, clean):
            return True
    return False


def generate_totp_secret(n_bytes: int = 20) -> str:
    return base64.b32encode(secrets.token_bytes(n_bytes)).decode("ascii").rstrip("=")


def _pick_col(row_lower: Dict[str, str], keys: tuple[str, ...]) -> str:
    for k in keys:
        val = row_lower.get(k)
        if val is not None and str(val).strip():
            return str(val).strip()
    return ""


def parse_passwords_csv(csv_text: str) -> List[Dict[str, Any]]:
    """Parse Chrome, Bitwarden, 1Password, or generic CSV password exports."""
    text = (csv_text or "").lstrip("\ufeff").strip()
    if not text:
        return []
    reader = csv.DictReader(io.StringIO(text))
    items: List[Dict[str, Any]] = []
    for row in reader:
        if not row:
            continue
        low = {(k or "").strip().lower(): (v or "") for k, v in row.items()}
        title = _pick_col(low, ("name", "title", "service", "site", "label"))
        url = _pick_col(low, ("url", "website", "website_url", "login_uri", "uri"))
        username = _pick_col(low, ("username", "email", "login_username", "user", "login"))
        password = _pick_col(low, ("password", "login_password", "pass"))
        notes = _pick_col(low, ("notes", "note", "comment"))
        totp = _pick_col(low, ("totp", "login_totp", "totp_secret", "otp", "2fa"))
        category = _pick_col(low, ("category", "folder", "group")) or "Logins"
        if not title:
            title = extract_domain(url) or username or "Untitled Login"
        if not password and not username and not url:
            continue
        items.append({
            "title": title,
            "website_url": url,
            "username": username,
            "password": password,
            "notes": notes,
            "totp_secret": totp,
            "category": category,
        })
    return items


def parse_bitwarden_json(raw_text: str) -> List[Dict[str, Any]]:
    """Parse Bitwarden JSON exports (type 1 login items + folders)."""
    import json

    data = json.loads((raw_text or "").lstrip("\ufeff"))
    folder_map = {f.get("id"): f.get("name", "Logins") for f in (data.get("folders") or []) if isinstance(f, dict)}
    items: List[Dict[str, Any]] = []
    for entry in (data.get("items") or []):
        if not isinstance(entry, dict) or entry.get("type", 1) != 1:
            continue
        login = entry.get("login") or {}
        uris = login.get("uris") or []
        url = ""
        if uris and isinstance(uris[0], dict):
            url = str(uris[0].get("uri") or "")
        title = str(entry.get("name") or "").strip() or extract_domain(url) or str(login.get("username") or "") or "Untitled Login"
        items.append({
            "title": title,
            "website_url": url,
            "username": str(login.get("username") or ""),
            "password": str(login.get("password") or ""),
            "notes": str(entry.get("notes") or ""),
            "totp_secret": str(login.get("totp") or ""),
            "category": str(folder_map.get(entry.get("folderId")) or "Logins"),
        })
    return items


def parse_keepass_xml(raw_text: str) -> List[Dict[str, Any]]:
    """Parse KeePass 2.x XML exports (<KeePassFile><Root><Group>...<Entry>)."""
    import xml.etree.ElementTree as ET

    root = ET.fromstring((raw_text or "").lstrip("\ufeff").strip())
    items: List[Dict[str, Any]] = []

    def walk_group(group_el: Any, group_name: str) -> None:
        gname_el = group_el.find("Name")
        cur_cat = (gname_el.text or "").strip() if (gname_el is not None and gname_el.text) else group_name
        for entry in group_el.findall("Entry"):
            fields: Dict[str, str] = {}
            for s_el in entry.findall("String"):
                k_el = s_el.find("Key")
                v_el = s_el.find("Value")
                if k_el is not None and k_el.text:
                    fields[k_el.text.strip().lower()] = (v_el.text or "") if v_el is not None else ""
            title = fields.get("title", "").strip()
            url = fields.get("url", "").strip()
            username = fields.get("username", "").strip()
            password = fields.get("password", "")
            notes = fields.get("notes", "")
            totp = fields.get("otp") or fields.get("totp") or fields.get("timeotp-secret-base32") or ""
            if not title and not url and not username and not password:
                continue
            items.append({
                "title": title or extract_domain(url) or username or "Untitled Login",
                "website_url": url,
                "username": username,
                "password": password,
                "notes": notes,
                "totp_secret": totp,
                "category": cur_cat or "Logins",
            })
        for child_g in group_el.findall("Group"):
            walk_group(child_g, cur_cat)

    root_group = root.find(".//Root/Group")
    if root_group is not None:
        walk_group(root_group, "Logins")
    else:
        walk_group(root, "Logins")
    return items


def parse_passwords_any(raw_text: str, filename: str = "") -> List[Dict[str, Any]]:
    """Auto-detect and parse Bitwarden JSON, KeePass XML, or generic CSV password exports."""
    text = (raw_text or "").lstrip("\ufeff").strip()
    if not text:
        return []
    fname = (filename or "").lower()
    if fname.endswith(".json") or text.startswith("{"):
        return parse_bitwarden_json(text)
    if fname.endswith(".xml") or text.startswith("<?xml") or text.startswith("<KeePassFile"):
        return parse_keepass_xml(text)
    return parse_passwords_csv(text)


def scan_local_ssh_keys(ssh_dir: Optional[str] = None) -> List[Dict[str, str]]:
    """Discover private SSH keys inside ~/.ssh (or a custom directory)."""
    from pathlib import Path

    target = Path(ssh_dir) if ssh_dir else (Path.home() / ".ssh")
    if not target.exists() or not target.is_dir():
        return []
    skip_names = {"known_hosts", "known_hosts.old", "authorized_keys", "config", "environment"}
    found: List[Dict[str, str]] = []
    for p in sorted(target.iterdir()):
        if not p.is_file() or p.name.endswith(".pub") or p.name in skip_names:
            continue
        try:
            if p.stat().st_size > 32768:
                continue
            content = p.read_text("utf-8", errors="ignore")
        except OSError:
            continue
        if "PRIVATE KEY-----" not in content:
            continue
        pub_path = target / f"{p.name}.pub"
        pub_key = ""
        if pub_path.exists():
            try:
                pub_key = pub_path.read_text("utf-8", errors="ignore").strip()
            except OSError:
                pass
        fp = hashlib.sha256(pub_key.encode("utf-8") if pub_key else content.encode("utf-8")).hexdigest()[:16]
        found.append({
            "name": p.name,
            "title": f"SSH Key: {p.name}",
            "private_key": content,
            "public_key": pub_key,
            "fingerprint": f"SHA256:{fp}",
        })
    return found


def check_password_breach(password: str, timeout: float = 8.0) -> Dict[str, Any]:
    """Privacy-safe Have I Been Pwned k-anonymity check.

    Only the first 5 uppercase hex chars of the SHA-1 hash are sent to HIBP.
    The plaintext password and full hash never leave this device.
    """
    pw = password or ""
    if not pw:
        return {"checked": True, "breached": False, "count": 0, "error": ""}

    digest = hashlib.sha1(pw.encode("utf-8")).hexdigest().upper()
    prefix, suffix = digest[:5], digest[5:]
    url = f"https://api.pwnedpasswords.com/range/{prefix}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "AcmeAIStudio-Vault/2.3",
            "Add-Padding": "true",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", errors="ignore")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return {"checked": False, "breached": False, "count": 0, "error": str(exc)}

    count = 0
    for line in body.splitlines():
        parts = line.strip().split(":")
        if len(parts) == 2 and parts[0].upper() == suffix:
            try:
                count = int(parts[1])
            except ValueError:
                count = 1
            break

    return {
        "checked": True,
        "breached": count > 0,
        "count": count,
        "error": "",
    }
