"""Lightweight API Playground runner with strictly in-memory {{KEY:...}} vault injection."""

from __future__ import annotations

import json
import re
import ssl
import time
import urllib.error
import urllib.request
from typing import Any, Callable, Dict, Tuple


TOKEN_RE = re.compile(r"\{\{KEY:([^}]+)\}\}")


def _substitute(text: str, resolver: Callable[[str], str], redact: bool = False) -> str:
    if not text:
        return ""
    if redact:
        return TOKEN_RE.sub(lambda m: f"{{{{KEY:{m.group(1)}}}}}", text)
    return TOKEN_RE.sub(lambda m: resolver(m.group(1).strip()), text)


def _build_curl(method: str, url: str, headers: Dict[str, str], body: str) -> str:
    parts = [f"curl -X {method.upper()} {json.dumps(url)}"]
    for k, v in headers.items():
        parts.append(f"-H {json.dumps(f'{k}: {v}')}")
    if body:
        parts.append(f"-d {json.dumps(body)}")
    return " \\\n  ".join(parts)


def execute_playground_request(
    spec: Dict[str, Any],
    key_resolver: Callable[[str], str],
    timeout: float = 20.0,
) -> Dict[str, Any]:
    method = (spec.get("method") or "GET").upper().strip()
    if method not in ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"):
        raise ValueError(f"Unsupported HTTP method: {method}")

    raw_url = (spec.get("url") or "").strip()
    if not raw_url.startswith(("http://", "https://")):
        raise ValueError("URL must start with http:// or https://")

    raw_headers = spec.get("headers") or {}
    if isinstance(raw_headers, str):
        raw_headers = json.loads(raw_headers) if raw_headers.strip() else {}
    raw_body = spec.get("body") or ""

    resolved_url = _substitute(raw_url, key_resolver, redact=False)
    resolved_headers = {"User-Agent": "AcmeAIStudio-Playground/2.0"}
    redacted_headers: Dict[str, str] = {}
    for k, v in raw_headers.items():
        ks = str(k).strip()
        if not ks:
            continue
        vs = str(v)
        resolved_headers[ks] = _substitute(vs, key_resolver, redact=False)
        redacted_headers[ks] = _substitute(vs, key_resolver, redact=True)

    resolved_body = _substitute(raw_body, key_resolver, redact=False) if method not in ("GET", "HEAD") else ""
    body_bytes = resolved_body.encode("utf-8") if resolved_body else None
    if body_bytes and not any(k.lower() == "content-type" for k in resolved_headers):
        resolved_headers["Content-Type"] = "application/json"

    req = urllib.request.Request(resolved_url, data=body_bytes, headers=resolved_headers, method=method)
    ctx = ssl.create_default_context()
    t0 = time.monotonic()

    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            raw_resp = resp.read(524288)
            latency = max(1, int((time.monotonic() - t0) * 1000))
            text = raw_resp.decode("utf-8", errors="replace")
            resp_headers = {k: v for k, v in resp.headers.items()}
            status = int(resp.status)
    except urllib.error.HTTPError as exc:
        raw_resp = exc.read(262144) if exc.fp else b""
        latency = max(1, int((time.monotonic() - t0) * 1000))
        text = raw_resp.decode("utf-8", errors="replace")
        resp_headers = {k: v for k, v in (exc.headers.items() if exc.headers else [])}
        status = int(exc.code)
    except Exception as exc:
        latency = max(1, int((time.monotonic() - t0) * 1000))
        return {
            "ok": False,
            "status_code": 0,
            "latency_ms": latency,
            "size_bytes": 0,
            "headers": {},
            "body": f"Request failed: {exc}",
            "is_json": False,
            "redacted_curl": _build_curl(method, raw_url, redacted_headers, raw_body),
        }

    is_json = False
    pretty_body = text
    try:
        parsed = json.loads(text)
        pretty_body = json.dumps(parsed, indent=2, ensure_ascii=False)
        is_json = True
    except Exception:
        pass

    return {
        "ok": 200 <= status < 400,
        "status_code": status,
        "latency_ms": latency,
        "size_bytes": len(raw_resp),
        "headers": resp_headers,
        "body": pretty_body,
        "is_json": is_json,
        "redacted_curl": _build_curl(method, raw_url, redacted_headers, raw_body),
    }
