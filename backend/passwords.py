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
