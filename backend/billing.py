"""Pure-stdlib Stripe Billing helpers & PRO Early Access Prompt Enhancer."""

from __future__ import annotations

import hashlib
import hmac
import json
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List


def verify_stripe_signature(
    payload_bytes: bytes,
    sig_header: str,
    webhook_secret: str,
    tolerance_seconds: int = 300,
) -> bool:
    """Verify Stripe's `Stripe-Signature: t=<ts>,v1=<hex>` HMAC-SHA256 header."""
    if not sig_header or not webhook_secret:
        return False
    timestamp = ""
    v1_sigs: List[str] = []
    for part in sig_header.split(","):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        k = k.strip()
        v = v.strip()
        if k == "t":
            timestamp = v
        elif k == "v1":
            v1_sigs.append(v)
    if not timestamp or not v1_sigs:
        return False
    try:
        ts_int = int(timestamp)
    except ValueError:
        return False
    if abs(int(time.time()) - ts_int) > tolerance_seconds:
        return False

    signed_payload = f"{timestamp}.".encode("utf-8") + payload_bytes
    expected = hmac.new(webhook_secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, sig) for sig in v1_sigs)


def _stripe_post_form(url: str, secret_key: str, fields: Dict[str, Any], timeout: float = 15.0) -> Dict[str, Any]:
    encoded = urllib.parse.urlencode([(k, str(v)) for k, v in fields.items() if v is not None and v != ""]).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=encoded,
        method="POST",
        headers={
            "Authorization": f"Bearer {secret_key}",
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "AcmeAIStudio/2.1.0",
        },
    )
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
        msg = f"Stripe HTTP {exc.code}"
        try:
            err_obj = json.loads(raw)
            msg = err_obj.get("error", {}).get("message") or msg
        except Exception:
            if raw.strip():
                msg = f"{msg}: {raw.strip()[:200]}"
        raise RuntimeError(msg) from exc


def create_stripe_checkout_session(
    secret_key: str,
    price_id: str,
    customer_email: str,
    tier: str,
    cycle: str,
    trial_days: int = 7,
    success_url: str = "http://127.0.0.1:4821/?billing=success",
    cancel_url: str = "http://127.0.0.1:4821/?billing=cancelled",
) -> Dict[str, Any]:
    fields: Dict[str, Any] = {
        "mode": "subscription",
        "line_items[0][price]": price_id,
        "line_items[0][quantity]": 1,
        "success_url": success_url,
        "cancel_url": cancel_url,
        "metadata[plan_tier]": tier,
        "metadata[billing_cycle]": cycle,
        "subscription_data[metadata][plan_tier]": tier,
        "subscription_data[metadata][billing_cycle]": cycle,
    }
    if customer_email:
        fields["customer_email"] = customer_email
    if trial_days and int(trial_days) > 0:
        fields["subscription_data[trial_period_days]"] = int(trial_days)
    res = _stripe_post_form("https://api.stripe.com/v1/checkout/sessions", secret_key, fields)
    return {"id": res.get("id", ""), "url": res.get("url", "")}


def create_stripe_portal_session(
    secret_key: str,
    customer_id: str,
    return_url: str = "http://127.0.0.1:4821/?tab=plans",
) -> Dict[str, Any]:
    res = _stripe_post_form(
        "https://api.stripe.com/v1/billing_portal/sessions",
        secret_key,
        {"customer": customer_id, "return_url": return_url},
    )
    return {"url": res.get("url", "")}


def enhance_prompt_locally(prompt_text: str) -> Dict[str, Any]:
    """PRO Early Access: structure a raw prompt into a clear high-precision instruction."""
    raw = (prompt_text or "").strip()
    if not raw:
        raise ValueError("Enter a prompt to enhance.")
    lower = raw.lower()
    if any(w in lower for w in ("code", "bug", "fix", "python", "js", "api", "sql", "function", "refactor")):
        role = "Senior Software Engineer & Systems Architect"
        extras = (
            "- Prioritize correctness, edge cases, and security best practices.\n"
            "- Keep code minimal, clean, and well-structured.\n"
            "- Call out any assumptions or potential breaking changes briefly."
        )
    elif any(w in lower for w in ("write", "email", "blog", "copy", "post", "summary", "explain")):
        role = "Clear Technical Writer & Editor"
        extras = (
            "- Use concise, scannable formatting with clear headings or bullet points.\n"
            "- Avoid fluff and keep the tone direct and professional.\n"
            "- Highlight key takeaways at the top."
        )
    else:
        role = "Expert AI Assistant"
        extras = (
            "- Break the problem down step by step internally before answering.\n"
            "- Provide concrete examples or actionable next steps.\n"
            "- Ask a brief clarifying question only if critical context is missing."
        )

    enhanced = (
        f"## Role\nAct as a {role}.\n\n"
        f"## Goal\n{raw}\n\n"
        f"## Requirements\n{extras}\n\n"
        "## Output Format\n"
        "Start with a direct answer, then provide concise supporting details or code blocks as needed."
    )
    return {
        "original": raw,
        "enhanced": enhanced,
        "role": role,
        "mode": "early_access_pro",
    }
