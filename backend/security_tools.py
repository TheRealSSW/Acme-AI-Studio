"""Pure-stdlib security diagnostics, secret scanner, code snippets, and encrypted shares."""

from __future__ import annotations

import hashlib
import math
import os
import re
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Tuple

from backend.crypto import VaultCrypto, mask_secret
from backend.updates import APP_VERSION


SKIP_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "venv",
    ".build-venv",
    "dist",
    "build",
    "release",
    "__pycache__",
    ".next",
    ".cache",
    "web_profiles",
}

BINARY_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".ico", ".icns", ".webp", ".bmp", ".svgz",
    ".exe", ".dll", ".so", ".dylib", ".bin", ".zip", ".7z", ".tar", ".gz",
    ".db", ".sqlite", ".sqlite3", ".pdf", ".woff", ".woff2", ".ttf", ".mp3", ".mp4",
    ".pyc", ".pyo", ".pyd", ".asar",
}

SECRET_PATTERNS: List[Tuple[str, str, re.Pattern[str]]] = [
    ("OpenAI API Key", "critical", re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b")),
    ("Anthropic API Key", "critical", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{20,}\b")),
    ("GitHub PAT", "critical", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b")),
    ("GitHub Fine-Grained PAT", "critical", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{22,}\b")),
    ("GitLab PAT", "critical", re.compile(r"\bglpat-[A-Za-z0-9_-]{20,}\b")),
    ("AWS Access Key ID", "critical", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("Stripe Live Secret Key", "critical", re.compile(r"\bsk_live_[A-Za-z0-9]{16,}\b")),
    ("Stripe Test Secret Key", "medium", re.compile(r"\bsk_test_[A-Za-z0-9]{16,}\b")),
    ("Google API Key", "high", re.compile(r"\bAIza[0-9A-Za-z_-]{30,}\b")),
    ("Slack Token", "critical", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{16,}\b")),
    ("HuggingFace Token", "high", re.compile(r"\bhf_[A-Za-z0-9]{20,}\b")),
    ("Groq API Key", "high", re.compile(r"\bgsk_[A-Za-z0-9]{20,}\b")),
    ("OpenRouter Key", "high", re.compile(r"\bsk-or-v1-[A-Za-z0-9]{20,}\b")),
    ("Resend API Key", "high", re.compile(r"\bre_[A-Za-z0-9_]{20,}\b")),
    ("Private Key Header", "critical", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----")),
]


def key_entropy_score(secret: str) -> Dict[str, Any]:
    val = (secret or "").strip()
    if not val:
        return {"score": 0, "grade": "Weak", "bits": 0.0, "length": 0}
    length = len(val)
    counts = Counter(val)
    shannon_per_char = -sum((c / length) * math.log2(c / length) for c in counts.values())
    total_bits = round(shannon_per_char * length, 1)

    has_lower = any(c.islower() for c in val)
    has_upper = any(c.isupper() for c in val)
    has_digit = any(c.isdigit() for c in val)
    has_sym = any(not c.isalnum() for c in val)
    variety = sum([has_lower, has_upper, has_digit, has_sym])

    raw_score = min(65.0, total_bits / 2.2) + min(20.0, length * 0.65) + variety * 3.75
    score = max(5, min(100, int(round(raw_score))))
    grade = "Strong" if score >= 75 else ("Medium" if score >= 45 else "Weak")
    return {"score": score, "grade": grade, "bits": total_bits, "length": length}


def audit_vault_hygiene(keys_with_secrets: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Compute duplicates, weak entropy, expiry issues, and overall vault health score."""
    hashes: Dict[str, List[str]] = {}
    weak_keys: List[Dict[str, Any]] = []
    expired_keys: List[Dict[str, Any]] = []
    expiring_keys: List[Dict[str, Any]] = []
    unverified_keys: List[Dict[str, Any]] = []
    per_key_scores: List[Dict[str, Any]] = []

    for item in keys_with_secrets:
        kid = item["id"]
        name = item["name"]
        secret = item.get("secret_plain", "")
        ent = key_entropy_score(secret)
        per_key_scores.append({
            "id": kid,
            "name": name,
            "provider": item.get("provider", "custom"),
            "score": ent["score"],
            "grade": ent["grade"],
            "bits": ent["bits"],
            "length": ent["length"],
        })
        if secret:
            h = hashlib.sha256(secret.encode("utf-8")).hexdigest()[:16]
            hashes.setdefault(h, []).append(name)
        if ent["grade"] == "Weak":
            weak_keys.append({"id": kid, "name": name, "score": ent["score"], "length": ent["length"]})
        status = (item.get("status") or "").lower()
        if status == "expired":
            expired_keys.append({"id": kid, "name": name, "expires_at": item.get("expires_at", "")})
        elif "expiring" in status:
            expiring_keys.append({"id": kid, "name": name, "expires_at": item.get("expires_at", "")})
        if not item.get("last_verified_at"):
            unverified_keys.append({"id": kid, "name": name})

    duplicates = [
        {"names": names, "count": len(names)}
        for names in hashes.values()
        if len(names) > 1
    ]

    total = len(keys_with_secrets)
    if total == 0:
        health_score = 100
    else:
        penalty = (
            len(duplicates) * 15
            + len(weak_keys) * 12
            + len(expired_keys) * 14
            + len(expiring_keys) * 5
            + min(15, len(unverified_keys) * 2)
        )
        health_score = max(10, min(100, 100 - penalty))

    return {
        "total_keys": total,
        "health_score": health_score,
        "duplicates": duplicates,
        "weak_keys": weak_keys,
        "expired_keys": expired_keys,
        "expiring_keys": expiring_keys,
        "unverified_count": len(unverified_keys),
        "per_key_scores": per_key_scores,
    }


def scan_directory_for_secrets(root_dir: str, max_files: int = 600) -> Dict[str, Any]:
    root = Path(root_dir).resolve()
    if not root.exists() or not root.is_dir():
        raise ValueError(f"Directory not found: {root_dir}")

    env_file = root / ".env"
    gitignore_file = root / ".gitignore"
    has_env_file = env_file.exists()
    env_gitignored = False
    if gitignore_file.exists():
        try:
            gi_text = gitignore_file.read_text("utf-8", errors="ignore")
            for line in gi_text.splitlines():
                stripped = line.strip()
                if stripped in (".env", "/.env", ".env*", "*.env"):
                    env_gitignored = True
                    break
        except OSError:
            pass

    findings: List[Dict[str, Any]] = []
    files_scanned = 0

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fname in filenames:
            if files_scanned >= max_files:
                break
            fpath = Path(dirpath) / fname
            if fpath.suffix.lower() in BINARY_EXTS:
                continue
            try:
                size = fpath.stat().st_size
                if size == 0 or size > 524288:
                    continue
                content = fpath.read_text("utf-8", errors="ignore")
            except OSError:
                continue
            files_scanned += 1
            rel = str(fpath.relative_to(root)).replace("\\", "/")
            is_env = fname == ".env" or fname.startswith(".env.")

            for lineno, line in enumerate(content.splitlines(), start=1):
                if not line or len(line) > 2000:
                    continue
                for label, severity, pattern in SECRET_PATTERNS:
                    m = pattern.search(line)
                    if m:
                        matched = m.group(0)
                        sev = "info" if (is_env and env_gitignored) else severity
                        findings.append({
                            "file": rel,
                            "line": lineno,
                            "kind": label,
                            "severity": sev,
                            "preview": mask_secret(matched),
                            "note": "Inside gitignored .env" if (is_env and env_gitignored) else "Hardcoded secret risk",
                        })
                        if len(findings) >= 150:
                            break
                if len(findings) >= 150:
                    break
        if files_scanned >= max_files or len(findings) >= 150:
            break

    sev_rank = {"critical": 0, "high": 1, "medium": 2, "info": 3}
    findings.sort(key=lambda x: (sev_rank.get(x["severity"], 9), x["file"], x["line"]))
    return {
        "directory": str(root),
        "files_scanned": files_scanned,
        "has_env_file": has_env_file,
        "env_gitignored": env_gitignored,
        "findings_count": len(findings),
        "critical_count": sum(1 for f in findings if f["severity"] == "critical"),
        "findings": findings,
    }


def _env_var_name(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", (name or "API_KEY").upper()).strip("_")
    return cleaned or "API_KEY"


def generate_code_snippets(key_rec: Dict[str, Any], include_secret: bool = False, plain_secret: str = "") -> Dict[str, Any]:
    prov = (key_rec.get("provider") or "custom").lower()
    env_var = _env_var_name(key_rec.get("name") or f"{prov}_API_KEY")
    token_val = plain_secret if (include_secret and plain_secret) else f"${{{env_var}}}"
    env_val = plain_secret if (include_secret and plain_secret) else (key_rec.get("key_preview") or "your_secret_here")

    endpoint_map = {
        "openai": ("https://api.openai.com/v1/models", "Authorization: Bearer", ""),
        "anthropic": ("https://api.anthropic.com/v1/models", "x-api-key:", '\n  -H "anthropic-version: 2023-06-01"'),
        "google": (f"https://generativelanguage.googleapis.com/v1beta/models?key={token_val}", "", ""),
        "github": ("https://api.github.com/user", "Authorization: Bearer", '\n  -H "Accept: application/vnd.github+json"'),
        "gitlab": ("https://gitlab.com/api/v4/personal_access_tokens/self", "PRIVATE-TOKEN:", ""),
        "stripe": ("https://api.stripe.com/v1/balance", "Authorization: Bearer", ""),
        "groq": ("https://api.groq.com/openai/v1/models", "Authorization: Bearer", ""),
        "openrouter": ("https://openrouter.ai/api/v1/auth/key", "Authorization: Bearer", ""),
        "deepseek": ("https://api.deepseek.com/user/balance", "Authorization: Bearer", ""),
        "cloudflare": ("https://api.cloudflare.com/client/v4/user/tokens/verify", "Authorization: Bearer", ""),
        "resend": ("https://api.resend.com/domains", "Authorization: Bearer", ""),
        "huggingface": ("https://huggingface.co/api/whoami-v2", "Authorization: Bearer", ""),
        "slack": ("https://slack.com/api/auth.test", "Authorization: Bearer", ""),
    }

    url, auth_hdr, extra_curl = endpoint_map.get(prov, ("https://api.example.com/v1/resource", "Authorization: Bearer", ""))
    if auth_hdr == "Authorization: Bearer":
        hdr_name, hdr_val = "Authorization", f"Bearer {token_val}"
        curl = f'curl -s "{url}" \\\n  -H "Authorization: Bearer {token_val}"{extra_curl}'
    elif auth_hdr:
        hdr_name = auth_hdr.rstrip(":")
        hdr_val = token_val
        curl = f'curl -s "{url}" \\\n  -H "{hdr_name}: {token_val}"{extra_curl}'
    else:
        hdr_name, hdr_val = "", ""
        curl = f'curl -s "{url}"'

    py_hdrs = f'{{"{hdr_name}": "{hdr_val}"}}' if hdr_name else "{}"
    if prov == "anthropic":
        py_hdrs = f'{{"x-api-key": os.environ["{env_var}"], "anthropic-version": "2023-06-01"}}'
    elif hdr_name and not include_secret:
        prefix = "Bearer " if hdr_name == "Authorization" else ""
        py_hdrs = f'{{"{hdr_name}": f"{prefix}{{os.environ[\'{env_var}\']}}"}}'

    python_code = (
        "import os\nimport urllib.request\n\n"
        f"url = {url.replace(token_val, f'{{os.environ[{env_var!r}]}}')!r}\n"
        f"req = urllib.request.Request(url, headers={py_hdrs})\n"
        "with urllib.request.urlopen(req) as resp:\n"
        "    print(resp.read().decode())"
    )
    if not hdr_name:
        python_code = (
            "import os\nimport urllib.request\n\n"
            f'url = "https://generativelanguage.googleapis.com/v1beta/models?key=" + os.environ["{env_var}"]\n'
            "with urllib.request.urlopen(url) as resp:\n"
            "    print(resp.read().decode())"
        )

    if hdr_name:
        js_val = (
            f"`Bearer ${{process.env.{env_var}}}`" if (hdr_name == "Authorization" and not include_secret)
            else (f"process.env.{env_var}" if not include_secret else f'"{hdr_val}"')
        )
        extra_js = ',\n    "anthropic-version": "2023-06-01"' if prov == "anthropic" else ""
        node_code = (
            f'const res = await fetch("{url}", {{\n'
            "  headers: {\n"
            f'    "{hdr_name}": {js_val}{extra_js}\n'
            "  }\n"
            "});\n"
            "console.log(await res.json());"
        )
    else:
        node_code = (
            f'const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${{process.env.{env_var}}}`);\n'
            "console.log(await res.json());"
        )

    go_hdr = f'req.Header.Set("{hdr_name}", "{"Bearer " if hdr_name == "Authorization" else ""}" + os.Getenv("{env_var}"))\n' if hdr_name else ""
    go_code = (
        'package main\n\nimport (\n\t"fmt"\n\t"io"\n\t"net/http"\n\t"os"\n)\n\nfunc main() {\n'
        f'\treq, _ := http.NewRequest("GET", "{url}", nil)\n'
        f"\t{go_hdr}"
        "\tresp, err := http.DefaultClient.Do(req)\n\tif err != nil { panic(err) }\n\tdefer resp.Body.Close()\n"
        "\tbody, _ := io.ReadAll(resp.Body)\n\tfmt.Println(string(body))\n}"
    )

    return {
        "env_var": env_var,
        "provider": prov,
        "includes_secret": bool(include_secret and plain_secret),
        "snippets": {
            "env": f"{env_var}={env_val}",
            "curl": curl,
            "python": python_code,
            "node": node_code,
            "go": go_code,
        },
    }


def create_encrypted_share_payload(name: str, secret: str, passphrase: str, ttl_minutes: int = 60) -> Dict[str, Any]:
    return VaultCrypto.encrypt_portable_blob(
        {
            "kind": "acme-share-v1",
            "name": name,
            "secret": secret,
            "ttl_minutes": int(ttl_minutes or 60),
        },
        passphrase,
        APP_VERSION,
    )
