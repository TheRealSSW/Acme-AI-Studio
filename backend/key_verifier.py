"""Real read-only live verification for API keys and Personal Access Tokens (PATs).

Pure Python stdlib (no third-party dependencies). Only calls strictly read-only
authentication/whoami endpoints with an 8-second timeout. Falls back cleanly to
format validation when offline or for providers without a generic ping endpoint.
"""

from __future__ import annotations

import base64
import json
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Optional, Tuple


USER_AGENT = "AcmeAIStudio/1.7"
DEFAULT_TIMEOUT = 8.0

EXPECTED_PREFIXES: Dict[str, Tuple[str, ...]] = {
    "openai": ("sk-", "sk-proj-"),
    "anthropic": ("sk-ant-",),
    "pinecone": ("pc-", "pc-api-"),
    "stripe": ("sk_live_", "sk_test_", "rk_"),
    "aws": ("AKIA", "ASIA"),
    "supabase": ("sb-", "eyJ"),
    "github": ("ghp_", "gho_", "github_pat_"),
    "gitlab": ("glpat-",),
    "google": ("AIza", "gcp-"),
    "gemini": ("AIza",),
    "groq": ("gsk_",),
    "openrouter": ("sk-or-",),
    "huggingface": ("hf_",),
    "resend": ("re_",),
    "slack": ("xoxb-", "xoxp-"),
    "npm": ("npm_",),
    "docker": ("dckr_pat_",),
}


def _http_call(
    url: str,
    headers: Optional[Dict[str, str]] = None,
    method: str = "GET",
    body: Optional[bytes] = None,
    timeout: float = DEFAULT_TIMEOUT,
) -> Tuple[int, Dict[str, str], str, int]:
    """Perform an HTTP request returning (status, lower_headers, text, latency_ms)."""
    req_headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=body, headers=req_headers, method=method)
    ctx = ssl.create_default_context()
    t0 = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            raw = resp.read(262144).decode("utf-8", errors="replace")
            latency = max(1, int((time.monotonic() - t0) * 1000))
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            return int(resp.status), hdrs, raw, latency
    except urllib.error.HTTPError as exc:
        raw = ""
        try:
            raw = exc.read(65536).decode("utf-8", errors="replace")
        except Exception:
            pass
        latency = max(1, int((time.monotonic() - t0) * 1000))
        hdrs = {k.lower(): v for k, v in (exc.headers.items() if exc.headers else [])}
        return int(exc.code), hdrs, raw, latency


def _format_check(provider: str, secret: str) -> Tuple[bool, str]:
    prefs = EXPECTED_PREFIXES.get(provider)
    prefix_ok = True if not prefs else any(secret.startswith(p) for p in prefs)
    len_ok = len(secret) >= 12
    if prefix_ok and len_ok:
        return True, f"Vault integrity & {provider.upper()} key format verified (no live ping available)"
    if not len_ok:
        return False, f"Key appears too short ({len(secret)} chars) for {provider.upper()}"
    expected_str = " / ".join(prefs or ())
    return False, f"Warning: key does not start with expected {provider.upper()} prefix ({expected_str})"


def _normalize_date(raw_val: str) -> str:
    txt = (raw_val or "").strip()
    if not txt:
        return ""
    # ISO datetime or date: "2027-01-15T..." or "2027-01-15"
    if len(txt) >= 10 and txt[4] == "-" and txt[7] == "-":
        return txt[:10]
    # GitHub header format: "2027-01-15 12:00:00 UTC"
    if " " in txt:
        first = txt.split(" ", 1)[0]
        if len(first) == 10 and first[4] == "-" and first[7] == "-":
            return first
    return ""


def _resolve_provider(provider: str, secret: str) -> str:
    p = (provider or "custom").lower().strip()
    if p in ("gemini", "google-gemini"):
        return "google"
    if p != "custom":
        return p
    if secret.startswith("sk-ant-"):
        return "anthropic"
    if secret.startswith("sk-or-"):
        return "openrouter"
    if secret.startswith(("sk-proj-", "sk-")):
        return "openai"
    if secret.startswith(("ghp_", "gho_", "github_pat_")):
        return "github"
    if secret.startswith("glpat-"):
        return "gitlab"
    if secret.startswith("AIza"):
        return "google"
    if secret.startswith(("sk_live_", "sk_test_", "rk_")):
        return "stripe"
    if secret.startswith("gsk_"):
        return "groq"
    if secret.startswith("hf_"):
        return "huggingface"
    if secret.startswith("re_"):
        return "resend"
    if secret.startswith(("xoxb-", "xoxp-")):
        return "slack"
    if secret.startswith("npm_"):
        return "npm"
    return p


def _base_result(
    ok: bool,
    mode: str,
    status_code: int,
    latency_ms: int,
    message: str,
    account_hint: str = "",
    detected_scopes: str = "",
    detected_expires_at: str = "",
) -> Dict[str, Any]:
    return {
        "ok": ok,
        "mode": mode,
        "status_code": status_code,
        "latency_ms": latency_ms,
        "message": message,
        "account_hint": account_hint,
        "detected_scopes": detected_scopes,
        "detected_expires_at": detected_expires_at,
    }


def _safe_json(text: str) -> Dict[str, Any]:
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


def verify_api_key(provider: str, secret: str) -> Dict[str, Any]:
    """Verify an API key or PAT using a strictly read-only live endpoint when supported."""
    sec = (secret or "").strip()
    if not sec:
        return _base_result(False, "format", 400, 0, "Secret value is empty.")

    prov = _resolve_provider(provider, sec)

    try:
        if prov == "openai":
            code, _h, body, lat = _http_call(
                "https://api.openai.com/v1/models",
                headers={"Authorization": f"Bearer {sec}"},
            )
            if code == 200:
                cnt = len(_safe_json(body).get("data") or [])
                return _base_result(True, "live", code, lat, f"OpenAI key active ({cnt} models accessible, {lat}ms)")
            if code == 429:
                return _base_result(True, "live", code, lat, f"OpenAI key valid (rate-limited / quota hit, {lat}ms)")
            if code == 401:
                return _base_result(False, "live", code, lat, "OpenAI rejected key (401 invalid or revoked)")
            return _base_result(False, "live", code, lat, f"OpenAI returned HTTP {code} ({lat}ms)")

        if prov == "anthropic":
            code, _h, body, lat = _http_call(
                "https://api.anthropic.com/v1/models",
                headers={"x-api-key": sec, "anthropic-version": "2023-06-01"},
            )
            if code == 200:
                cnt = len(_safe_json(body).get("data") or [])
                return _base_result(True, "live", code, lat, f"Anthropic key active ({cnt} models accessible, {lat}ms)")
            if code == 403:
                return _base_result(True, "live", code, lat, f"Anthropic key authenticated (403 restricted scope, {lat}ms)")
            if code == 429:
                return _base_result(True, "live", code, lat, f"Anthropic key valid (rate-limited, {lat}ms)")
            if code == 401:
                return _base_result(False, "live", code, lat, "Anthropic rejected key (401 invalid or revoked)")
            return _base_result(False, "live", code, lat, f"Anthropic returned HTTP {code} ({lat}ms)")

        if prov == "google":
            q = urllib.parse.urlencode({"key": sec})
            code, _h, body, lat = _http_call(f"https://generativelanguage.googleapis.com/v1beta/models?{q}")
            if code == 200:
                cnt = len(_safe_json(body).get("models") or [])
                return _base_result(True, "live", code, lat, f"Google Gemini key active ({cnt} models accessible, {lat}ms)")
            if code in (400, 401, 403):
                return _base_result(False, "live", code, lat, f"Google rejected API key (HTTP {code}, invalid or restricted)")
            return _base_result(False, "live", code, lat, f"Google returned HTTP {code} ({lat}ms)")

        if prov == "github":
            code, hdrs, body, lat = _http_call(
                "https://api.github.com/user",
                headers={
                    "Authorization": f"Bearer {sec}",
                    "Accept": "application/vnd.github+json",
                },
            )
            scopes = hdrs.get("x-oauth-scopes", "").strip()
            exp = _normalize_date(hdrs.get("github-authentication-token-expiration", ""))
            if code == 200:
                login = _safe_json(body).get("login", "")
                hint = f"@{login}" if login else ""
                extras = []
                if hint:
                    extras.append(hint)
                if scopes:
                    extras.append(f"scopes: {scopes}")
                if exp:
                    extras.append(f"expires {exp}")
                detail = f" ({', '.join(extras)})" if extras else ""
                return _base_result(
                    True, "live", code, lat, f"GitHub PAT active{detail} ({lat}ms)",
                    account_hint=hint, detected_scopes=scopes, detected_expires_at=exp,
                )
            if code == 401:
                return _base_result(False, "live", code, lat, "GitHub rejected PAT (401 invalid, expired, or revoked)")
            if code == 403:
                return _base_result(True, "live", code, lat, f"GitHub token recognized (403 restricted/rate-limited, {lat}ms)", detected_scopes=scopes, detected_expires_at=exp)
            return _base_result(False, "live", code, lat, f"GitHub returned HTTP {code} ({lat}ms)")

        if prov == "gitlab":
            code, _h, body, lat = _http_call(
                "https://gitlab.com/api/v4/personal_access_tokens/self",
                headers={"PRIVATE-TOKEN": sec},
            )
            if code == 200:
                data = _safe_json(body)
                scopes_list = data.get("scopes") or []
                scopes = ", ".join(str(s) for s in scopes_list) if isinstance(scopes_list, list) else str(scopes_list)
                exp = _normalize_date(str(data.get("expires_at") or ""))
                name = str(data.get("name") or "")
                return _base_result(
                    True, "live", code, lat, f"GitLab PAT active{f' ({name})' if name else ''} ({lat}ms)",
                    account_hint=name, detected_scopes=scopes, detected_expires_at=exp,
                )
            if code == 401:
                return _base_result(False, "live", code, lat, "GitLab rejected PAT (401 invalid, expired, or revoked)")
            return _base_result(False, "live", code, lat, f"GitLab returned HTTP {code} ({lat}ms)")

        if prov == "stripe":
            b64_auth = base64.b64encode(f"{sec}:".encode("utf-8")).decode("ascii")
            code, _h, body, lat = _http_call(
                "https://api.stripe.com/v1/balance",
                headers={"Authorization": f"Basic {b64_auth}"},
            )
            mode_label = "live" if sec.startswith("sk_live_") else ("test" if sec.startswith("sk_test_") else "restricted")
            if code == 200:
                return _base_result(True, "live", code, lat, f"Stripe {mode_label} key active ({lat}ms)")
            if code == 403:
                return _base_result(True, "live", code, lat, f"Stripe restricted key valid (403 balance scope absent, {lat}ms)")
            if code == 401:
                return _base_result(False, "live", code, lat, "Stripe rejected key (401 invalid or revoked)")
            return _base_result(False, "live", code, lat, f"Stripe returned HTTP {code} ({lat}ms)")

        if prov == "groq":
            code, _h, body, lat = _http_call(
                "https://api.groq.com/openai/v1/models",
                headers={"Authorization": f"Bearer {sec}"},
            )
            if code == 200:
                cnt = len(_safe_json(body).get("data") or [])
                return _base_result(True, "live", code, lat, f"Groq key active ({cnt} models accessible, {lat}ms)")
            if code == 401:
                return _base_result(False, "live", code, lat, "Groq rejected key (401 invalid or revoked)")
            return _base_result(False, "live", code, lat, f"Groq returned HTTP {code} ({lat}ms)")

        if prov == "openrouter":
            code, _h, body, lat = _http_call(
                "https://openrouter.ai/api/v1/auth/key",
                headers={"Authorization": f"Bearer {sec}"},
            )
            if code == 200:
                info = _safe_json(body).get("data") or {}
                label = str(info.get("label") or "")
                return _base_result(True, "live", code, lat, f"OpenRouter key active{f' ({label})' if label else ''} ({lat}ms)", account_hint=label)
            if code == 401:
                return _base_result(False, "live", code, lat, "OpenRouter rejected key (401 invalid or revoked)")
            return _base_result(False, "live", code, lat, f"OpenRouter returned HTTP {code} ({lat}ms)")

        if prov == "deepseek":
            code, _h, _body, lat = _http_call(
                "https://api.deepseek.com/user/balance",
                headers={"Authorization": f"Bearer {sec}"},
            )
            if code == 200:
                return _base_result(True, "live", code, lat, f"DeepSeek key active ({lat}ms)")
            if code == 401:
                return _base_result(False, "live", code, lat, "DeepSeek rejected key (401 invalid or revoked)")
            return _base_result(False, "live", code, lat, f"DeepSeek returned HTTP {code} ({lat}ms)")

        if prov == "huggingface":
            code, _h, body, lat = _http_call(
                "https://huggingface.co/api/whoami-v2",
                headers={"Authorization": f"Bearer {sec}"},
            )
            if code == 200:
                name = str(_safe_json(body).get("name") or "")
                hint = f"@{name}" if name else ""
                return _base_result(True, "live", code, lat, f"HuggingFace token active{f' ({hint})' if hint else ''} ({lat}ms)", account_hint=hint)
            if code == 401:
                return _base_result(False, "live", code, lat, "HuggingFace rejected token (401 invalid or revoked)")
            return _base_result(False, "live", code, lat, f"HuggingFace returned HTTP {code} ({lat}ms)")

        if prov == "cloudflare":
            code, _h, body, lat = _http_call(
                "https://api.cloudflare.com/client/v4/user/tokens/verify",
                headers={"Authorization": f"Bearer {sec}"},
            )
            if code == 200:
                data = _safe_json(body)
                result = data.get("result") or {}
                t_status = str(result.get("status") or "").lower()
                exp = _normalize_date(str(result.get("expires_on") or ""))
                if t_status == "active" or data.get("success"):
                    msg = f"Cloudflare token active{f' (expires {exp})' if exp else ''} ({lat}ms)"
                    return _base_result(True, "live", code, lat, msg, detected_expires_at=exp)
                return _base_result(False, "live", code, lat, f"Cloudflare token status: {t_status or 'inactive'}", detected_expires_at=exp)
            if code in (401, 403):
                return _base_result(False, "live", code, lat, f"Cloudflare rejected token (HTTP {code})")
            return _base_result(False, "live", code, lat, f"Cloudflare returned HTTP {code} ({lat}ms)")

        if prov == "resend":
            code, _h, _body, lat = _http_call(
                "https://api.resend.com/domains",
                headers={"Authorization": f"Bearer {sec}"},
            )
            if code == 200:
                return _base_result(True, "live", code, lat, f"Resend key active ({lat}ms)")
            if code in (401, 403):
                return _base_result(False, "live", code, lat, f"Resend rejected key (HTTP {code})")
            return _base_result(False, "live", code, lat, f"Resend returned HTTP {code} ({lat}ms)")

        if prov == "slack":
            code, _h, body, lat = _http_call(
                "https://slack.com/api/auth.test",
                headers={"Authorization": f"Bearer {sec}"},
                method="POST",
                body=b"",
            )
            data = _safe_json(body)
            if code == 200 and data.get("ok"):
                team = str(data.get("team") or "")
                user = str(data.get("user") or "")
                hint = f"{team}/{user}".strip("/")
                return _base_result(True, "live", code, lat, f"Slack token active{f' ({hint})' if hint else ''} ({lat}ms)", account_hint=hint)
            err = str(data.get("error") or f"HTTP {code}")
            return _base_result(False, "live", code, lat, f"Slack rejected token ({err})")

        if prov == "npm":
            code, _h, body, lat = _http_call(
                "https://registry.npmjs.org/-/whoami",
                headers={"Authorization": f"Bearer {sec}"},
            )
            if code == 200:
                user = str(_safe_json(body).get("username") or "")
                hint = f"@{user}" if user else ""
                return _base_result(True, "live", code, lat, f"npm token active{f' ({hint})' if hint else ''} ({lat}ms)", account_hint=hint)
            if code == 401:
                return _base_result(False, "live", code, lat, "npm rejected token (401 invalid or revoked)")
            return _base_result(False, "live", code, lat, f"npm returned HTTP {code} ({lat}ms)")

    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        fmt_ok, _fmt_msg = _format_check(prov, sec)
        reason = getattr(exc, "reason", exc)
        return _base_result(
            fmt_ok,
            "offline",
            0,
            0,
            f"Offline — could not reach {prov.upper()} ({reason}); format {'OK' if fmt_ok else 'check failed'}",
        )

    fmt_ok, fmt_msg = _format_check(prov, sec)
    return _base_result(fmt_ok, "format", 200 if fmt_ok else 422, 0, fmt_msg)
