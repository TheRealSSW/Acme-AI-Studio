"""Real executable workflow runner for Acme AI Studio (stdlib only).

Supports structured step objects or friendly text commands:
  - verify_keys            (or "verify keys")     -> live-check linked/all API keys
  - ping_dbs               (or "ping databases")  -> test linked/all DB connections
  - sync_env[:project_id]  (or "sync env")        -> write safe .env with .gitignore guard
  - breach_audit           (or "breach audit")    -> HIBP k-anonymity password audit
  - http:GET https://...   (or POST/PUT/DELETE)   -> HTTP webhook with {{KEY:Name}} injection
  - shell:<command>        (or "run:<command>")   -> local shell command (15s timeout)
"""

from __future__ import annotations

import json
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Tuple

from backend import db_studio, playground


def _parse_step(raw: Any) -> Tuple[str, str, Dict[str, Any]]:
    """Return (display_label, step_type, params)."""
    if isinstance(raw, dict):
        stype = str(raw.get("type") or "note").strip().lower()
        label = str(raw.get("label") or raw.get("name") or stype)
        return label, stype, raw

    text = str(raw or "").strip()
    low = text.lower()
    if low in ("verify_keys", "verify keys", "verify api keys", "check keys"):
        return text or "Verify API Keys", "verify_keys", {}
    if low in ("ping_dbs", "ping dbs", "ping db", "ping databases", "test databases", "check databases"):
        return text or "Ping Databases", "ping_dbs", {}
    if low.startswith("sync_env:") or low.startswith("sync env:"):
        pid = text.split(":", 1)[1].strip()
        return text, "sync_env", {"project_id": pid}
    if low in ("sync_env", "sync env", "sync .env", "sync project .env"):
        return text or "Sync Project .env", "sync_env", {}
    if low in ("breach_audit", "breach audit", "check breaches", "hibp audit", "audit passwords"):
        return text or "HIBP Breach Audit", "breach_audit", {}
    if low.startswith("http:"):
        rest = text.split(":", 1)[1].strip()
        parts = rest.split(None, 1)
        if len(parts) == 2 and parts[0].upper() in ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"):
            return text, "http", {"method": parts[0].upper(), "url": parts[1].strip()}
        return text, "http", {"method": "GET", "url": rest}
    if low.startswith("shell:") or low.startswith("cmd:") or low.startswith("run:"):
        cmd = text.split(":", 1)[1].strip()
        return text, "shell", {"command": cmd}
    return text, "note", {"text": text}


def _run_http_step(store: Any, params: Dict[str, Any]) -> Tuple[str, str]:
    method = str(params.get("method") or "GET").upper()
    url = str(params.get("url") or "").strip()
    if not url.startswith(("http://", "https://")):
        return "error", f"Invalid URL: {url!r} (must start with http:// or https://)"

    headers_raw = params.get("headers") or {"User-Agent": "AcmeAIStudio-Workflow/2.3"}
    if isinstance(headers_raw, str):
        headers_raw = json.loads(headers_raw) if headers_raw.strip() else {}
    body_raw = str(params.get("body") or "")

    # Reuse playground's {{KEY:Name}} in-memory vault substitution safely
    try:
        resolved_url = playground._substitute(url, store.resolve_key_secret_by_ref)
        resolved_headers = {
            str(k): playground._substitute(str(v), store.resolve_key_secret_by_ref)
            for k, v in headers_raw.items()
        }
        resolved_body = playground._substitute(body_raw, store.resolve_key_secret_by_ref) if body_raw else ""
    except Exception as exc:
        return "error", f"Vault placeholder resolution failed: {exc}"

    data = resolved_body.encode("utf-8") if resolved_body and method not in ("GET", "HEAD") else None
    req = urllib.request.Request(resolved_url, data=data, headers=resolved_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            snippet = resp.read(500).decode("utf-8", errors="ignore").replace("\n", " ").strip()
            code = resp.status
            return ("ok" if 200 <= code < 400 else "warn"), f"HTTP {code} {method} {url} — {snippet[:220] or 'OK'}"
    except urllib.error.HTTPError as exc:
        return "error", f"HTTP {exc.code} {method} {url} — {exc.reason}"
    except Exception as exc:
        return "error", f"HTTP request failed: {exc}"


def _run_shell_step(store: Any, wf_row: Any, params: Dict[str, Any]) -> Tuple[str, str]:
    cmd = str(params.get("command") or "").strip()
    if not cmd:
        return "error", "Shell command is empty."
    cwd = None
    linked_pid = wf_row["linked_project_id"] or ""
    if linked_pid:
        try:
            proj = store.get_project(linked_pid)
            p = Path(proj.get("path_or_bucket") or "")
            if p.exists() and p.is_dir():
                cwd = str(p)
        except Exception:
            cwd = None
    try:
        proc = subprocess.run(
            cmd,
            shell=True,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=15,
        )
        out = ((proc.stdout or "") + ("\n" + proc.stderr if proc.stderr else "")).strip()
        if len(out) > 800:
            out = out[:800] + "…"
        if proc.returncode == 0:
            return "ok", out or "Command completed (exit 0)."
        return "error", f"Exit {proc.returncode}: {out or 'Command failed.'}"
    except subprocess.TimeoutExpired:
        return "error", "Timed out after 15 seconds."
    except Exception as exc:
        return "error", f"Shell execution error: {exc}"


def execute_workflow(store: Any, wf_row: Any) -> Dict[str, Any]:
    """Execute a workflow's steps sequentially and return structured logs + summary."""
    ws_id = wf_row["workspace_id"]
    raw_steps = json.loads(wf_row["steps_json"] or "[]")
    linked_keys = json.loads(wf_row["linked_key_ids_json"] or "[]")
    linked_dbs = json.loads(wf_row["linked_db_ids_json"] or "[]")
    linked_project = wf_row["linked_project_id"] or ""

    logs: List[Dict[str, Any]] = []
    t_all = time.perf_counter()

    if not raw_steps:
        return {
            "ok": True,
            "status": "Success",
            "duration_ms": 0,
            "logs": [{"step": "No steps configured", "type": "note", "status": "warn", "duration_ms": 0, "output": "Add workflow steps (Verify Keys, Ping Databases, Sync .env, HTTP Webhook, or Shell)."}],
            "summary": "0 steps configured",
        }

    ok_count = 0
    warn_count = 0
    err_count = 0

    for raw in raw_steps:
        label, stype, params = _parse_step(raw)
        t0 = time.perf_counter()
        status = "ok"
        output = ""
        try:
            if stype == "verify_keys":
                with store._lock, store._connect() as conn:
                    all_ids = [r["id"] for r in conn.execute("SELECT id FROM api_keys WHERE workspace_id = ?", (ws_id,)).fetchall()]
                target_ids = [kid for kid in linked_keys if kid in all_ids] if linked_keys else all_ids
                if not target_ids:
                    status, output = "warn", "No API keys in workspace to verify."
                else:
                    passed = 0
                    failed = []
                    for kid in target_ids:
                        res = store.test_key(kid)
                        if res.get("ok"):
                            passed += 1
                        else:
                            failed.append(res.get("name") or kid)
                    if failed:
                        status = "warn" if passed > 0 else "error"
                        output = f"Verified {passed}/{len(target_ids)} key(s). Failed: {', '.join(failed[:5])}."
                    else:
                        status = "ok"
                        output = f"All {passed}/{len(target_ids)} API key(s) passed verification."

            elif stype == "ping_dbs":
                with store._lock, store._connect() as conn:
                    all_ids = [r["id"] for r in conn.execute("SELECT id FROM databases WHERE workspace_id = ?", (ws_id,)).fetchall()]
                target_ids = [did for did in linked_dbs if did in all_ids] if linked_dbs else all_ids
                if not target_ids:
                    status, output = "warn", "No databases configured to ping."
                else:
                    passed = 0
                    failed = []
                    for did in target_ids:
                        db_rec = store.get_database(did, include_schema=True)
                        res = db_studio.test_connection(db_rec)
                        if res.get("ok"):
                            passed += 1
                            store.update_database(did, {
                                "status": res.get("status", "Connected"),
                                "health_label": res.get("health_label", "Healthy"),
                                "latency_ms": res.get("latency_ms", db_rec["latency_ms"]),
                            })
                        else:
                            failed.append(db_rec["name"])
                    if failed:
                        status = "warn" if passed > 0 else "error"
                        output = f"Pinged {passed}/{len(target_ids)} database(s). Failed: {', '.join(failed[:5])}."
                    else:
                        status = "ok"
                        output = f"All {passed}/{len(target_ids)} database(s) reachable."

            elif stype == "sync_env":
                pid = str(params.get("project_id") or linked_project or "").strip()
                if not pid:
                    status, output = "warn", "No linked project selected for .env sync."
                else:
                    res = store.sync_project_env_file(pid, ensure_gitignore=True)
                    status = "ok"
                    output = f"Synced {res.get('keys_written', res.get('count', 0))} key(s) to {res.get('env_path', res.get('path', '.env'))} (.gitignore guarded)."

            elif stype == "breach_audit":
                res = store.check_all_passwords_breaches(ws_id)
                breached = int(res.get("breached") or 0)
                checked = int(res.get("checked") or 0)
                errors = int(res.get("errors") or 0)
                if breached > 0:
                    status = "warn"
                    output = f"Checked {checked} password(s) via HIBP k-anonymity: {breached} exposed!"
                elif errors > 0 and checked == 0:
                    status = "warn"
                    output = "Could not reach HIBP API (offline or blocked)."
                else:
                    status = "ok"
                    output = f"Checked {checked} password(s) via HIBP k-anonymity: 0 breached."

            elif stype == "http":
                status, output = _run_http_step(store, params)

            elif stype == "shell":
                status, output = _run_shell_step(store, wf_row, params)

            else:
                status = "ok"
                output = f"Note step logged: {label}"
        except Exception as exc:
            status = "error"
            output = str(exc)

        dur = int((time.perf_counter() - t0) * 1000)
        if status == "ok":
            ok_count += 1
        elif status == "warn":
            warn_count += 1
        else:
            err_count += 1
        logs.append({
            "step": label,
            "type": stype,
            "status": status,
            "duration_ms": dur,
            "output": output,
        })

    total_ms = int((time.perf_counter() - t_all) * 1000)
    if err_count == 0 and warn_count == 0:
        final_status = "Success"
    elif ok_count > 0 or (err_count == 0 and warn_count > 0):
        final_status = "Partial"
    else:
        final_status = "Failed"

    return {
        "ok": err_count == 0,
        "status": final_status,
        "duration_ms": total_ms,
        "logs": logs,
        "summary": f"{ok_count} ok, {warn_count} warn, {err_count} failed ({total_ms}ms)",
    }
