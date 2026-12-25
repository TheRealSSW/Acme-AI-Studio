"""Real executable workflow runner for Acme AI Studio (stdlib only).

Supports structured step objects or friendly text commands:
  - verify_keys                        -> live-check linked/all API keys
  - ping_dbs                           -> test linked/all DB connections
  - sync_env[:project_id]              -> write safe .env with .gitignore guard
  - breach_audit                       -> HIBP k-anonymity password audit
  - http:GET/POST https://...          -> HTTP webhook with {{KEY:Name}} injection
  - shell:<command>                    -> local shell command (15s timeout)
  - git_status                         -> git status -sb in linked project dir
  - git_pull                           -> git pull --ff-only with vault PAT auth
  - git_commit_push:<message>          -> git add -A, commit, and push with vault PAT auth
  - github:release <tag> [title]       -> create GitHub Release with generated notes
  - github:dispatch <wf_file> [ref]    -> trigger GitHub Actions workflow_dispatch
  - github:issue <title>               -> create a GitHub Issue
"""

from __future__ import annotations

import base64
import json
import re
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from backend import db_studio, playground


def _redact_secret(text: str, secret: Optional[str]) -> str:
    out = text or ""
    if secret and len(secret) >= 6:
        out = out.replace(secret, "***REDACTED***")
        b64 = base64.b64encode(f"x-access-token:{secret}".encode("utf-8")).decode("ascii")
        out = out.replace(b64, "***REDACTED***")
    return out


def _resolve_github_pat(store: Any, ws_id: str, linked_keys: List[str]) -> Optional[str]:
    """Find a GitHub PAT from linked workflow keys first, else active workspace keys."""
    with store._lock, store._connect() as conn:
        if linked_keys:
            placeholders = ",".join("?" for _ in linked_keys)
            rows = conn.execute(
                f"SELECT id, name, provider, secret_encrypted FROM api_keys WHERE id IN ({placeholders})",
                tuple(linked_keys),
            ).fetchall()
            # Prefer explicit github provider or name containing github
            ordered = sorted(
                rows,
                key=lambda r: (
                    0 if (r["provider"] or "").lower() == "github" else 1,
                    0 if "github" in (r["name"] or "").lower() else 1,
                ),
            )
            for r in ordered:
                if (r["provider"] or "").lower() == "github" or "github" in (r["name"] or "").lower():
                    try:
                        return store.crypto.decrypt(r["secret_encrypted"]).strip()
                    except Exception:
                        continue
            if rows:
                try:
                    return store.crypto.decrypt(rows[0]["secret_encrypted"]).strip()
                except Exception:
                    pass

        fallback = conn.execute(
            "SELECT secret_encrypted FROM api_keys WHERE workspace_id = ? AND lower(provider) = 'github' AND status != 'Expired' ORDER BY created_at DESC LIMIT 1",
            (ws_id,),
        ).fetchone()
        if fallback:
            try:
                return store.crypto.decrypt(fallback["secret_encrypted"]).strip()
            except Exception:
                return None
    return None


def _get_linked_project_dir(store: Any, wf_row: Any) -> Optional[Path]:
    linked_pid = wf_row["linked_project_id"] or ""
    if not linked_pid:
        return None
    try:
        proj = store.get_project(linked_pid)
        p = Path(proj.get("path_or_bucket") or "")
        if p.exists() and p.is_dir():
            return p
    except Exception:
        return None
    return None


def _git_auth_args(pat: Optional[str]) -> List[str]:
    if not pat:
        return []
    b64 = base64.b64encode(f"x-access-token:{pat}".encode("utf-8")).decode("ascii")
    return ["-c", f"http.https://github.com/.extraheader=AUTHORIZATION: basic {b64}"]


def _run_git(cwd: Path, args: List[str], pat: Optional[str] = None, timeout: int = 30) -> Tuple[int, str]:
    cmd = ["git"] + _git_auth_args(pat) + args
    proc = subprocess.run(
        cmd,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    combined = ((proc.stdout or "") + ("\n" + proc.stderr if proc.stderr else "")).strip()
    return proc.returncode, _redact_secret(combined, pat)


def _detect_github_repo(cwd: Optional[Path], explicit_repo: str = "") -> Tuple[str, str]:
    """Parse (owner, repo) from explicit 'owner/repo' string or git origin remote."""
    raw = (explicit_repo or "").strip()
    if raw and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", raw):
        owner, repo = raw.split("/", 1)
        return owner, repo[:-4] if repo.endswith(".git") else repo

    if cwd is None:
        raise ValueError("Link a local Git project or specify owner/repo in the step.")
    rc, url = _run_git(cwd, ["remote", "get-url", "origin"], timeout=10)
    if rc != 0 or not url.strip():
        raise ValueError("Could not read git origin remote in the linked project folder.")
    remote = url.strip().splitlines()[0]
    m = re.search(r"github\.com[:/]([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?$", remote)
    if not m:
        raise ValueError(f"Origin remote is not a GitHub repository: {remote}")
    return m.group(1), m.group(2)


def _github_api(method: str, path: str, pat: str, payload: Optional[Dict[str, Any]] = None, timeout: int = 15) -> Tuple[int, Dict[str, Any]]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        f"https://api.github.com{path}",
        data=data,
        headers={
            "Authorization": f"Bearer {pat}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "AcmeAIStudio/2.3",
            "Content-Type": "application/json",
        },
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")
            return resp.status, (json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="ignore")
        try:
            err_obj = json.loads(raw) if raw.strip() else {"message": exc.reason}
        except Exception:
            err_obj = {"message": raw or str(exc.reason)}
        return exc.code, err_obj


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
    if low in ("git_status", "git:status", "git status"):
        return text or "Git Status", "git_status", {}
    if low in ("git_pull", "git:pull", "git pull"):
        return text or "Git Pull", "git_pull", {}
    if low.startswith(("git_commit_push:", "git_push:", "git:commit_push ", "git:commit_push:", "git:push ")):
        if ":" in text and (low.startswith(("git_commit_push:", "git_push:", "git:commit_push:"))):
            msg = text.split(":", 2)[-1].strip() if low.startswith("git:commit_push:") else text.split(":", 1)[1].strip()
        else:
            msg = text.split(None, 1)[1].strip() if len(text.split(None, 1)) > 1 else ""
        return text, "git_commit_push", {"message": msg or "Automated commit via Acme AI Studio"}
    if low in ("git_commit_push", "git:commit_push", "git commit push"):
        return text or "Git Commit & Push", "git_commit_push", {"message": "Automated commit via Acme AI Studio"}
    if low.startswith(("github:release ", "github_release:")):
        rest = text.split(" ", 1)[1].strip() if low.startswith("github:release ") else text.split(":", 1)[1].strip()
        parts = rest.split(None, 1)
        tag = parts[0] if parts else ""
        title = parts[1].strip() if len(parts) > 1 else tag
        return text, "github_release", {"tag": tag, "title": title}
    if low.startswith(("github:dispatch ", "github_dispatch:")):
        rest = text.split(" ", 1)[1].strip() if low.startswith("github:dispatch ") else text.split(":", 1)[1].strip()
        parts = rest.split(None, 1)
        wf_file = parts[0] if parts else ""
        ref = parts[1].strip() if len(parts) > 1 else "main"
        return text, "github_dispatch", {"workflow_file": wf_file, "ref": ref}
    if low.startswith(("github:issue ", "github_issue:")):
        title = text.split(" ", 1)[1].strip() if low.startswith("github:issue ") else text.split(":", 1)[1].strip()
        return text, "github_issue", {"title": title}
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
    cwd_path = _get_linked_project_dir(store, wf_row)
    cwd = str(cwd_path) if cwd_path else None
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
            "logs": [{"step": "No steps configured", "type": "note", "status": "warn", "duration_ms": 0, "output": "Add workflow steps (Verify Keys, Ping Databases, Sync .env, Git/GitHub, HTTP Webhook, or Shell)."}],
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

            elif stype == "git_status":
                cwd = _get_linked_project_dir(store, wf_row)
                if not cwd:
                    status, output = "error", "Link a local project folder containing a Git repo first."
                else:
                    rc, out = _run_git(cwd, ["status", "-sb"], timeout=15)
                    status = "ok" if rc == 0 else "error"
                    output = out or "Clean working tree."

            elif stype == "git_pull":
                cwd = _get_linked_project_dir(store, wf_row)
                if not cwd:
                    status, output = "error", "Link a local project folder containing a Git repo first."
                else:
                    pat = _resolve_github_pat(store, ws_id, linked_keys)
                    rc, out = _run_git(cwd, ["pull", "--ff-only"], pat=pat, timeout=30)
                    status = "ok" if rc == 0 else "error"
                    output = out or "Already up to date."

            elif stype == "git_commit_push":
                cwd = _get_linked_project_dir(store, wf_row)
                if not cwd:
                    status, output = "error", "Link a local project folder containing a Git repo first."
                else:
                    pat = _resolve_github_pat(store, ws_id, linked_keys)
                    commit_msg = str(params.get("message") or "Automated commit via Acme AI Studio").strip()
                    rc, out = _run_git(cwd, ["add", "-A"], timeout=15)
                    if rc != 0:
                        status, output = "error", f"git add failed: {out}"
                    else:
                        _, porc = _run_git(cwd, ["status", "--porcelain"], timeout=15)
                        committed = False
                        if porc.strip():
                            crc, cout = _run_git(cwd, ["commit", "-m", commit_msg], timeout=15)
                            if crc != 0:
                                status, output = "error", f"git commit failed: {cout}"
                            else:
                                committed = True
                                commit_summary = cout.splitlines()[0] if cout else f"Committed: {commit_msg}"
                        else:
                            commit_summary = "Working tree clean — nothing new to commit"

                        if status != "error":
                            prc, pout = _run_git(cwd, ["push"], pat=pat, timeout=45)
                            if prc != 0:
                                status, output = "error", f"{commit_summary}\ngit push failed: {pout}"
                            else:
                                auth_mode = "vault GitHub PAT" if pat else "system git credentials"
                                status = "ok"
                                prefix = "Committed & pushed" if committed else "Pushed"
                                output = f"{prefix} via {auth_mode}.\n{commit_summary}" + (f"\n{pout}" if pout else "")

            elif stype == "github_release":
                pat = _resolve_github_pat(store, ws_id, linked_keys)
                if not pat:
                    status, output = "error", "No GitHub PAT found. Link a GitHub key or add one in API Keys."
                else:
                    tag = str(params.get("tag") or "").strip()
                    if not tag:
                        status, output = "error", "Release tag is required (e.g. github:release v1.0.0 Title)."
                    else:
                        cwd = _get_linked_project_dir(store, wf_row)
                        owner, repo = _detect_github_repo(cwd, str(params.get("repo") or ""))
                        title = str(params.get("title") or tag).strip()
                        code, data = _github_api(
                            "POST",
                            f"/repos/{owner}/{repo}/releases",
                            pat,
                            {"tag_name": tag, "name": title, "generate_release_notes": True},
                        )
                        if code in (200, 201):
                            status, output = "ok", f"Created release {tag} on {owner}/{repo}: {data.get('html_url', '')}"
                        else:
                            status, output = "error", f"GitHub API {code}: {_redact_secret(str(data.get('message', data)), pat)}"

            elif stype == "github_dispatch":
                pat = _resolve_github_pat(store, ws_id, linked_keys)
                if not pat:
                    status, output = "error", "No GitHub PAT found. Link a GitHub key or add one in API Keys."
                else:
                    wf_file = str(params.get("workflow_file") or "").strip()
                    ref = str(params.get("ref") or "main").strip()
                    if not wf_file:
                        status, output = "error", "Workflow file is required (e.g. github:dispatch build-release.yml main)."
                    else:
                        cwd = _get_linked_project_dir(store, wf_row)
                        owner, repo = _detect_github_repo(cwd, str(params.get("repo") or ""))
                        code, data = _github_api(
                            "POST",
                            f"/repos/{owner}/{repo}/actions/workflows/{wf_file}/dispatches",
                            pat,
                            {"ref": ref},
                        )
                        if code in (200, 201, 204):
                            status, output = "ok", f"Dispatched {wf_file} on {owner}/{repo}@{ref}."
                        else:
                            status, output = "error", f"GitHub API {code}: {_redact_secret(str(data.get('message', data)), pat)}"

            elif stype == "github_issue":
                pat = _resolve_github_pat(store, ws_id, linked_keys)
                if not pat:
                    status, output = "error", "No GitHub PAT found. Link a GitHub key or add one in API Keys."
                else:
                    title = str(params.get("title") or "").strip()
                    if not title:
                        status, output = "error", "Issue title is required (e.g. github:issue Fix bug)."
                    else:
                        cwd = _get_linked_project_dir(store, wf_row)
                        owner, repo = _detect_github_repo(cwd, str(params.get("repo") or ""))
                        code, data = _github_api(
                            "POST",
                            f"/repos/{owner}/{repo}/issues",
                            pat,
                            {"title": title, "body": str(params.get("body") or "Created by Acme AI Studio Workflow.")},
                        )
                        if code in (200, 201):
                            status, output = "ok", f"Opened issue #{data.get('number')} on {owner}/{repo}: {data.get('html_url', '')}"
                        else:
                            status, output = "error", f"GitHub API {code}: {_redact_secret(str(data.get('message', data)), pat)}"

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
