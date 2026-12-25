"""Unified AI execution engine for Acme AI Studio (zero third-party dependencies).

Supports:
- Cloud LLMs: Anthropic Claude, OpenAI, Google Gemini, OpenRouter, Groq, DeepSeek, Custom OpenAI-compatible
- Local AI Servers: Ollama, LM Studio, llama.cpp
- Local CLI / Script Agents: managed subprocess start/stop/log streaming + prompt runner
- Parallel Side-by-Side Compare using ThreadPoolExecutor
- Token & cost estimation with accurate per-1M pricing table
"""

from __future__ import annotations

import atexit
import collections
import concurrent.futures
import json
import os
import platform
import shlex
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Tuple


# Default endpoints per provider
DEFAULT_BASE_URLS: Dict[str, str] = {
    "anthropic": "https://api.anthropic.com",
    "openai": "https://api.openai.com/v1",
    "google": "https://generativelanguage.googleapis.com",
    "openrouter": "https://openrouter.ai/api/v1",
    "groq": "https://api.groq.com/openai/v1",
    "deepseek": "https://api.deepseek.com/v1",
    "ollama": "http://127.0.0.1:11434",
    "lmstudio": "http://127.0.0.1:1234/v1",
    "llamacpp": "http://127.0.0.1:8080/v1",
    "cli_agent": "",
    "antigravity": "",
    "perplexity": "https://www.perplexity.ai",
    "claude_code": "",
    "gemini_cli": "",
    "codex_cli": "",
    "gh_copilot": "",
    "custom": "http://127.0.0.1:8000/v1",
}

LOCAL_PROVIDERS = {"ollama", "lmstudio", "llamacpp", "cli_agent"}

# Pricing in USD per 1,000,000 tokens: (input_per_1m, output_per_1m)
MODEL_PRICING: List[Tuple[str, Tuple[float, float]]] = [
    ("claude-3-7-sonnet", (3.00, 15.00)),
    ("claude-3-5-sonnet", (3.00, 15.00)),
    ("claude-sonnet-4", (3.00, 15.00)),
    ("claude-3-5-haiku", (0.80, 4.00)),
    ("claude-3-haiku", (0.25, 1.25)),
    ("claude-opus-4", (15.00, 75.00)),
    ("claude-3-opus", (15.00, 75.00)),
    ("gpt-4.1-mini", (0.40, 1.60)),
    ("gpt-4.1-nano", (0.10, 0.40)),
    ("gpt-4.1", (2.00, 8.00)),
    ("gpt-4o-mini", (0.15, 0.60)),
    ("gpt-4o", (2.50, 10.00)),
    ("o3-mini", (1.10, 4.40)),
    ("o1-mini", (1.10, 4.40)),
    ("o1", (15.00, 60.00)),
    ("gemini-2.5-pro", (1.25, 10.00)),
    ("gemini-2.5-flash", (0.15, 0.60)),
    ("gemini-2.0-flash", (0.10, 0.40)),
    ("deepseek-reasoner", (0.55, 2.19)),
    ("deepseek-chat", (0.27, 1.10)),
    ("llama-3.3-70b", (0.59, 0.79)),
    ("mixtral-8x7b", (0.24, 0.24)),
]


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    return max(1, int(round(len(text) / 4.0)))


def estimate_cost_usd(provider: str, model: str, input_tokens: int, output_tokens: int) -> float:
    prov = (provider or "").lower()
    if prov in LOCAL_PROVIDERS:
        return 0.0
    m = (model or "").lower()
    in_price, out_price = (1.00, 3.00)  # conservative fallback for unknown cloud models
    for key, prices in MODEL_PRICING:
        if key in m:
            in_price, out_price = prices
            break
    if prov == "groq":
        in_price *= 0.6
        out_price *= 0.6
    cost = (input_tokens * in_price + output_tokens * out_price) / 1_000_000.0
    return round(cost, 6)


def _normalize_base_url(provider: str, base_url: str) -> str:
    url = (base_url or "").strip().rstrip("/")
    if not url:
        url = DEFAULT_BASE_URLS.get(provider.lower(), "").rstrip("/")
    return url


def _http_json(
    url: str,
    method: str = "GET",
    payload: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
    timeout: float = 45.0,
) -> Dict[str, Any]:
    hdrs = {"User-Agent": "AcmeAIStudio/2.0.0", "Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
        msg = f"HTTP {exc.code}: {exc.reason}"
        try:
            err_obj = json.loads(body)
            if isinstance(err_obj, dict):
                if isinstance(err_obj.get("error"), dict) and err_obj["error"].get("message"):
                    msg = f"HTTP {exc.code}: {err_obj['error']['message']}"
                elif isinstance(err_obj.get("error"), str):
                    msg = f"HTTP {exc.code}: {err_obj['error']}"
                elif err_obj.get("message"):
                    msg = f"HTTP {exc.code}: {err_obj['message']}"
        except Exception:
            if body.strip():
                msg = f"HTTP {exc.code}: {body.strip()[:240]}"
        raise RuntimeError(msg) from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Could not reach {url}: {exc.reason}") from exc


# ------------------------------------------------------------------
# Managed Local Agent Process Controller
# ------------------------------------------------------------------
class LocalProcessManager:
    """Thread-safe registry for starting, stopping, and viewing logs of local AI agents."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._procs: Dict[str, subprocess.Popen] = {}
        self._logs: Dict[str, Deque[str]] = {}
        self._meta: Dict[str, Dict[str, Any]] = {}
        atexit.register(self.stop_all)

    def _append_log(self, account_id: str, line: str) -> None:
        with self._lock:
            buf = self._logs.setdefault(account_id, collections.deque(maxlen=180))
            buf.append(line.rstrip("\r\n"))

    def start(self, account_id: str, command: str, working_dir: str = "") -> Dict[str, Any]:
        cmd = (command or "").strip()
        if not cmd:
            raise ValueError("Start command is required to launch this local agent")
        cwd = working_dir.strip() if working_dir else None
        if cwd and not Path(cwd).exists():
            raise ValueError(f"Working directory not found: {cwd}")

        with self._lock:
            existing = self._procs.get(account_id)
            if existing and existing.poll() is None:
                return self.status(account_id)
            self._logs[account_id] = collections.deque(maxlen=180)
            self._append_log(account_id, f"[Acme AI Studio] Starting: {cmd}")
            proc = subprocess.Popen(
                cmd,
                shell=True,
                cwd=cwd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
            )
            self._procs[account_id] = proc
            self._meta[account_id] = {"started_at": time.time(), "command": cmd, "cwd": cwd or ""}

        def reader() -> None:
            try:
                if proc.stdout:
                    for line in proc.stdout:
                        self._append_log(account_id, line)
            except Exception as exc:
                self._append_log(account_id, f"[log error] {exc}")
            finally:
                rc = proc.poll()
                if rc is not None:
                    self._append_log(account_id, f"[Acme AI Studio] Process exited with code {rc}")

        t = threading.Thread(target=reader, daemon=True)
        t.start()
        return self.status(account_id)

    def stop(self, account_id: str) -> Dict[str, Any]:
        with self._lock:
            proc = self._procs.get(account_id)
            if not proc:
                return {"running": False, "pid": None, "exit_code": None, "logs": list(self._logs.get(account_id, []))}
            if proc.poll() is None:
                self._append_log(account_id, "[Acme AI Studio] Stopping process...")
                try:
                    proc.terminate()
                    proc.wait(timeout=3.0)
                except subprocess.TimeoutExpired:
                    proc.kill()
                except Exception:
                    pass
            return self.status(account_id)

    def status(self, account_id: str) -> Dict[str, Any]:
        with self._lock:
            proc = self._procs.get(account_id)
            logs = list(self._logs.get(account_id, []))
            if not proc:
                return {"running": False, "pid": None, "exit_code": None, "logs": logs}
            rc = proc.poll()
            return {
                "running": rc is None,
                "pid": proc.pid,
                "exit_code": rc,
                "logs": logs,
                "started_at": self._meta.get(account_id, {}).get("started_at"),
            }

    def is_running(self, account_id: str) -> bool:
        with self._lock:
            proc = self._procs.get(account_id)
            return bool(proc and proc.poll() is None)

    def stop_all(self) -> None:
        with self._lock:
            ids = list(self._procs.keys())
        for aid in ids:
            try:
                self.stop(aid)
            except Exception:
                pass


process_manager = LocalProcessManager()


# ------------------------------------------------------------------
# Connectivity Ping & Model Discovery
# ------------------------------------------------------------------
def ping_account(account: Dict[str, Any], api_key: str = "") -> Dict[str, Any]:
    """Verify reachability and discover available models for a local or cloud AI."""
    provider = (account.get("provider") or "custom").lower()
    auth_mode = (account.get("auth_mode") or "api_key").lower()
    base_url = _normalize_base_url(provider, account.get("base_url") or "")
    t0 = time.perf_counter()

    if auth_mode == "web_account":
        if provider == "antigravity":
            entry = _get_cli_entry("antigravity")
            bin_path = _find_cli_binary(entry) if entry else None
            return {
                "ok": bool(bin_path),
                "status": "Account App Ready" if bin_path else "Not Installed",
                "latency_ms": 1,
                "models": ["antigravity-agent"],
                "message": "Google Antigravity IDE detected — click Open Account to launch!" if bin_path else "Antigravity IDE binary not found.",
            }
        wurl = (account.get("web_url") or WEB_ACCOUNT_PRESETS.get(provider, {}).get("web_url") or "").strip()
        return {
            "ok": bool(wurl),
            "status": "Signed-In Web App",
            "latency_ms": 1,
            "models": account.get("models") or [account.get("default_model") or "web-account"],
            "message": f"Zero-API-Key Web Account ready ({wurl}) — click Open Account to sign in with Google/Anthropic/OpenAI once.",
        }

    if auth_mode == "cli_oauth":
        entry = _get_cli_entry(provider)
        if not entry:
            return {"ok": False, "status": "Unknown CLI", "latency_ms": 1, "models": [], "message": f"No OAuth CLI for {provider}"}
        bin_path = _find_cli_binary(entry)
        is_win = platform.system() == "Windows"
        if bin_path:
            return {
                "ok": True,
                "status": "CLI Ready",
                "latency_ms": max(1, int(round((time.perf_counter() - t0) * 1000))),
                "models": entry["models"],
                "message": f"{entry['name']} detected ({bin_path}) — click Sign In if not authenticated yet!",
            }
        icmd = entry["install_cmd_win"] if is_win else entry["install_cmd_posix"]
        return {
            "ok": False,
            "status": "CLI Not Installed",
            "latency_ms": 1,
            "models": entry["models"],
            "message": f"{entry['name']} not found yet. Install it: {icmd}",
        }

    if provider == "cli_agent":
        cmd = (account.get("start_command") or "").strip()
        cwd = (account.get("working_dir") or "").strip()
        cwd_ok = True if not cwd else Path(cwd).exists()
        exe_name = ""
        if cmd:
            try:
                exe_name = shlex.split(cmd, posix=(os.name != "nt"))[0].strip('"')
            except Exception:
                exe_name = cmd.split()[0]
        exe_ok = bool(exe_name and (Path(exe_name).exists() or shutil.which(exe_name)))
        running = process_manager.is_running(account["id"])
        ok = cwd_ok and (exe_ok or running or bool(cmd))
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        status = "Running" if running else ("Ready" if ok else "Error")
        msg = (
            f"CLI agent process is running (PID {process_manager.status(account['id'])['pid']})"
            if running
            else (f"CLI agent ready ({exe_name or 'command configured'})" if ok else "Command or working directory not found")
        )
        return {"ok": ok, "status": status, "latency_ms": ms, "models": account.get("models") or ["cli-default"], "message": msg}

    try:
        models: List[str] = []
        if provider == "ollama":
            data = _http_json(f"{base_url}/api/tags", timeout=5.0)
            models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]
        elif provider == "anthropic":
            if not api_key:
                raise RuntimeError("Missing Anthropic API key — link a vault key or enter one in account settings.")
            data = _http_json(
                f"{base_url}/v1/models",
                headers={"x-api-key": api_key, "anthropic-version": "2023-06-01"},
                timeout=8.0,
            )
            models = [m.get("id", "") for m in data.get("data", []) if m.get("id")]
            if not models:
                models = ["claude-3-7-sonnet-20250219", "claude-3-5-sonnet-20241022", "claude-3-5-haiku-20241022"]
        elif provider == "google":
            if not api_key:
                raise RuntimeError("Missing Google Gemini API key.")
            data = _http_json(f"{base_url}/v1beta/models?key={api_key}", timeout=8.0)
            models = [
                m.get("name", "").replace("models/", "")
                for m in data.get("models", [])
                if m.get("name") and "generateContent" in (m.get("supportedGenerationMethods") or ["generateContent"])
            ][:24]
        else:
            # OpenAI and OpenAI-compatible (LM Studio, llama.cpp, OpenRouter, Groq, DeepSeek, custom)
            headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
            models_url = f"{base_url}/models" if base_url.endswith("/v1") else f"{base_url}/v1/models"
            data = _http_json(models_url, headers=headers, timeout=6.0)
            models = [m.get("id", "") for m in data.get("data", []) if m.get("id")][:40]

        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        return {
            "ok": True,
            "status": "Connected",
            "latency_ms": ms,
            "models": models,
            "message": f"Connected in {ms}ms ({len(models)} model(s) discovered)",
        }
    except Exception as exc:
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        return {
            "ok": False,
            "status": "Offline",
            "latency_ms": ms,
            "models": account.get("models") or [],
            "message": str(exc),
        }


# ------------------------------------------------------------------
# Prompt Execution (Cloud + Local + CLI)
# ------------------------------------------------------------------
def _build_api_messages(messages: List[Dict[str, str]]) -> List[Dict[str, str]]:
    clean = []
    for m in messages:
        role = m.get("role", "user")
        if role not in ("user", "assistant"):
            continue
        clean.append({"role": role, "content": str(m.get("content", ""))})
    return clean


def send_prompt(
    account: Dict[str, Any],
    api_key: str,
    model: str,
    messages: List[Dict[str, str]],
    system_prompt: str = "",
    temperature: float = 0.7,
    max_tokens: int = 2048,
    session_id: str = "",
) -> Dict[str, Any]:
    """Send a conversation to a cloud LLM, local AI server, or CLI agent."""
    provider = (account.get("provider") or "custom").lower()
    base_url = _normalize_base_url(provider, account.get("base_url") or "")
    chosen_model = (model or account.get("default_model") or "").strip()
    sys_text = (system_prompt or account.get("system_prompt") or "").strip()
    chat_msgs = _build_api_messages(messages)
    t0 = time.perf_counter()

    if not chat_msgs:
        raise ValueError("Cannot send an empty message list")

    # 0. Official Zero-API-Key OAuth CLI (Claude Code, Gemini CLI, Codex, Copilot)
    if (account.get("auth_mode") or "").lower() == "cli_oauth":
        return _send_via_oauth_cli(account, chosen_model, chat_msgs, sys_text=sys_text, session_id=session_id)

    # 1. Local CLI / Script Agent
    if provider == "cli_agent":
        last_user = chat_msgs[-1]["content"]
        combined_prompt = f"{sys_text}\n\n{last_user}" if sys_text else last_user
        cmd_tmpl = (account.get("start_command") or "").strip()
        if not cmd_tmpl:
            raise ValueError("Configure a CLI command on this Local Agent before sending prompts.")
        cwd = (account.get("working_dir") or "").strip() or None
        use_stdin = "{prompt}" not in cmd_tmpl
        cmd = cmd_tmpl.replace("{prompt}", json.dumps(combined_prompt)) if not use_stdin else cmd_tmpl
        proc = subprocess.run(
            cmd,
            shell=True,
            cwd=cwd,
            input=combined_prompt if use_stdin else None,
            capture_output=True,
            text=True,
            timeout=60,
        )
        out = (proc.stdout or "").strip()
        err = (proc.stderr or "").strip()
        if proc.returncode != 0 and not out:
            raise RuntimeError(err or f"Agent exited with code {proc.returncode}")
        content = out if out else err
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        in_tok = estimate_tokens(combined_prompt)
        out_tok = estimate_tokens(content)
        return {
            "content": content,
            "model": chosen_model or "cli-agent",
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "cost_usd": 0.0,
            "latency_ms": ms,
        }

    # 2. Anthropic Claude (/v1/messages)
    if provider == "anthropic":
        if not api_key:
            raise RuntimeError("Missing Anthropic API key — link a vault key or add one in Cloud Accounts.")
        chosen_model = chosen_model or "claude-3-5-sonnet-20241022"
        body: Dict[str, Any] = {
            "model": chosen_model,
            "max_tokens": int(max_tokens or 2048),
            "temperature": float(temperature),
            "messages": chat_msgs,
        }
        if sys_text:
            body["system"] = sys_text
        data = _http_json(
            f"{base_url}/v1/messages",
            method="POST",
            payload=body,
            headers={"x-api-key": api_key, "anthropic-version": "2023-06-01"},
            timeout=90.0,
        )
        blocks = data.get("content") or []
        content = "\n".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip()
        usage = data.get("usage") or {}
        in_tok = int(usage.get("input_tokens") or estimate_tokens(json.dumps(chat_msgs)))
        out_tok = int(usage.get("output_tokens") or estimate_tokens(content))
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        return {
            "content": content,
            "model": data.get("model") or chosen_model,
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "cost_usd": estimate_cost_usd(provider, chosen_model, in_tok, out_tok),
            "latency_ms": ms,
        }

    # 3. Ollama (/api/chat)
    if provider == "ollama":
        chosen_model = chosen_model or "llama3.2"
        o_msgs = ([{"role": "system", "content": sys_text}] if sys_text else []) + chat_msgs
        data = _http_json(
            f"{base_url}/api/chat",
            method="POST",
            payload={
                "model": chosen_model,
                "messages": o_msgs,
                "stream": False,
                "options": {"temperature": float(temperature)},
            },
            timeout=120.0,
        )
        content = (data.get("message") or {}).get("content", "").strip()
        in_tok = int(data.get("prompt_eval_count") or estimate_tokens(json.dumps(o_msgs)))
        out_tok = int(data.get("eval_count") or estimate_tokens(content))
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        return {
            "content": content,
            "model": data.get("model") or chosen_model,
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "cost_usd": 0.0,
            "latency_ms": ms,
        }

    # 4. Google Gemini (:generateContent)
    if provider == "google":
        if not api_key:
            raise RuntimeError("Missing Google Gemini API key.")
        chosen_model = chosen_model or "gemini-2.0-flash"
        contents = [
            {
                "role": "model" if m["role"] == "assistant" else "user",
                "parts": [{"text": m["content"]}],
            }
            for m in chat_msgs
        ]
        body = {
            "contents": contents,
            "generationConfig": {
                "temperature": float(temperature),
                "maxOutputTokens": int(max_tokens or 2048),
            },
        }
        if sys_text:
            body["systemInstruction"] = {"parts": [{"text": sys_text}]}
        data = _http_json(
            f"{base_url}/v1beta/models/{chosen_model}:generateContent?key={api_key}",
            method="POST",
            payload=body,
            timeout=90.0,
        )
        cands = data.get("candidates") or []
        parts = ((cands[0].get("content") or {}).get("parts") or []) if cands else []
        content = "\n".join(p.get("text", "") for p in parts if "text" in p).strip()
        usage = data.get("usageMetadata") or {}
        in_tok = int(usage.get("promptTokenCount") or estimate_tokens(json.dumps(chat_msgs)))
        out_tok = int(usage.get("candidatesTokenCount") or estimate_tokens(content))
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        return {
            "content": content,
            "model": chosen_model,
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "cost_usd": estimate_cost_usd(provider, chosen_model, in_tok, out_tok),
            "latency_ms": ms,
        }

    # 5. OpenAI & OpenAI-compatible (OpenAI, OpenRouter, Groq, DeepSeek, LM Studio, llama.cpp, custom)
    if provider not in LOCAL_PROVIDERS and not api_key and provider != "custom":
        raise RuntimeError(f"Missing API key for {provider.title()} — link a vault key or add one in Cloud Accounts.")
    chosen_model = chosen_model or ("gpt-4o-mini" if provider == "openai" else "default")
    oai_msgs = ([{"role": "system", "content": sys_text}] if sys_text else []) + chat_msgs
    headers: Dict[str, str] = {}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    if provider == "openrouter":
        headers["HTTP-Referer"] = "http://127.0.0.1:4821"
        headers["X-Title"] = "Acme AI Studio"
    endpoint = f"{base_url}/chat/completions" if base_url.endswith("/v1") else f"{base_url}/v1/chat/completions"
    data = _http_json(
        endpoint,
        method="POST",
        payload={
            "model": chosen_model,
            "messages": oai_msgs,
            "temperature": float(temperature),
            "max_tokens": int(max_tokens or 2048),
        },
        headers=headers,
        timeout=90.0,
    )
    choices = data.get("choices") or []
    content = ((choices[0].get("message") or {}).get("content", "") if choices else "").strip()
    usage = data.get("usage") or {}
    in_tok = int(usage.get("prompt_tokens") or estimate_tokens(json.dumps(oai_msgs)))
    out_tok = int(usage.get("completion_tokens") or estimate_tokens(content))
    actual_model = data.get("model") or chosen_model
    ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
    return {
        "content": content,
        "model": actual_model,
        "input_tokens": in_tok,
        "output_tokens": out_tok,
        "cost_usd": estimate_cost_usd(provider, actual_model, in_tok, out_tok),
        "latency_ms": ms,
    }


def run_compare(
    target_a: Dict[str, Any],
    target_b: Dict[str, Any],
    messages: List[Dict[str, str]],
    system_prompt: str = "",
    temperature: float = 0.7,
    max_tokens: int = 2048,
) -> Dict[str, Any]:
    """Execute one prompt against two AI targets concurrently."""
    def _call(target: Dict[str, Any]) -> Dict[str, Any]:
        try:
            res = send_prompt(
                target["account"],
                target["api_key"],
                target.get("model") or "",
                messages,
                system_prompt=system_prompt,
                temperature=temperature,
                max_tokens=max_tokens,
            )
            return {"ok": True, **res}
        except Exception as exc:
            return {"ok": False, "error": str(exc), "content": "", "model": target.get("model") or "", "input_tokens": 0, "output_tokens": 0, "cost_usd": 0.0, "latency_ms": 0}

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        fa = pool.submit(_call, target_a)
        fb = pool.submit(_call, target_b)
        return {"a": fa.result(), "b": fb.result()}


# ------------------------------------------------------------------
# Zero-API-Key Account Connections (Official OAuth CLIs + Web Apps)
# ------------------------------------------------------------------
WEB_ACCOUNT_PRESETS: Dict[str, Dict[str, str]] = {
    "anthropic": {"name": "Claude Account", "web_url": "https://claude.ai", "default_model": "claude-sonnet-4-5"},
    "google": {"name": "Google Gemini Account", "web_url": "https://gemini.google.com", "default_model": "gemini-2.5-pro"},
    "aistudio": {"name": "Google AI Studio Account", "web_url": "https://aistudio.google.com", "default_model": "gemini-2.5-pro"},
    "openai": {"name": "ChatGPT Account", "web_url": "https://chatgpt.com", "default_model": "gpt-4o"},
    "antigravity": {"name": "Google Antigravity", "web_url": "", "default_model": "antigravity"},
    "perplexity": {"name": "Perplexity Account", "web_url": "https://www.perplexity.ai", "default_model": "sonar-pro"},
}

SUBSCRIPTION_CLIS: List[Dict[str, Any]] = [
    {
        "id": "claude_code",
        "name": "Claude Code",
        "provider": "anthropic",
        "binaries": ["claude", "claude.exe", "claude.cmd"],
        "extra_paths_win": [r"%USERPROFILE%\.local\bin\claude.exe", r"%APPDATA%\npm\claude.cmd"],
        "extra_paths_posix": ["~/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"],
        "login_cmd": "claude auth login",
        "install_cmd_win": "irm https://claude.ai/install.ps1 | iex",
        "install_cmd_posix": "curl -fsSL https://claude.ai/install.sh | bash",
        "auth_label": "Claude / Google Account OAuth",
        "models": ["claude-sonnet-4-5", "claude-opus-4-1", "claude-3-5-haiku"],
    },
    {
        "id": "gemini_cli",
        "name": "Google Gemini CLI",
        "provider": "google",
        "binaries": ["gemini", "gemini.cmd", "gemini.exe"],
        "extra_paths_win": [r"%APPDATA%\npm\gemini.cmd"],
        "extra_paths_posix": ["/opt/homebrew/bin/gemini", "/usr/local/bin/gemini"],
        "login_cmd": "gemini",
        "install_cmd_win": "npm install -g @google/gemini-cli",
        "install_cmd_posix": "npm install -g @google/gemini-cli",
        "auth_label": "Google Account OAuth (Free tier & Pro)",
        "models": ["gemini-2.5-pro", "gemini-2.5-flash"],
    },
    {
        "id": "antigravity",
        "name": "Google Antigravity",
        "provider": "antigravity",
        "binaries": ["antigravity-ide", "antigravity-ide.cmd", "agy", "antigravity"],
        "extra_paths_win": [
            r"%LOCALAPPDATA%\Programs\Antigravity IDE\bin\antigravity-ide.cmd",
            r"%LOCALAPPDATA%\Programs\Antigravity IDE\bin\antigravity-ide",
        ],
        "extra_paths_posix": ["/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide", "/usr/local/bin/agy"],
        "login_cmd": "",
        "install_cmd_win": "Already installed via Antigravity IDE",
        "install_cmd_posix": "Install Antigravity IDE",
        "auth_label": "Google Account (Antigravity Desktop)",
        "models": ["antigravity-agent"],
    },
    {
        "id": "codex_cli",
        "name": "OpenAI Codex CLI",
        "provider": "openai",
        "binaries": ["codex", "codex.cmd", "codex.exe"],
        "extra_paths_win": [r"%APPDATA%\npm\codex.cmd"],
        "extra_paths_posix": ["/opt/homebrew/bin/codex", "/usr/local/bin/codex"],
        "login_cmd": "codex login",
        "install_cmd_win": "npm install -g @openai/codex",
        "install_cmd_posix": "npm install -g @openai/codex",
        "auth_label": "ChatGPT Account OAuth",
        "models": ["o4-mini", "gpt-4.1", "gpt-4o"],
    },
    {
        "id": "gh_copilot",
        "name": "GitHub Copilot CLI",
        "provider": "github",
        "binaries": ["gh", "gh.exe"],
        "extra_paths_win": [r"C:\Program Files\GitHub CLI\gh.exe"],
        "extra_paths_posix": ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"],
        "login_cmd": "gh auth login",
        "install_cmd_win": "winget install GitHub.cli && gh extension install github/gh-copilot",
        "install_cmd_posix": "gh extension install github/gh-copilot",
        "auth_label": "GitHub Account OAuth",
        "models": ["copilot-cli"],
    },
]


def _find_cli_binary(entry: Dict[str, Any]) -> Optional[str]:
    for b in entry.get("binaries", []):
        found = shutil.which(b)
        if found:
            return found
    is_win = platform.system() == "Windows"
    extras = entry.get("extra_paths_win", []) if is_win else entry.get("extra_paths_posix", [])
    for raw in extras:
        expanded = os.path.expandvars(os.path.expanduser(raw))
        if expanded and Path(expanded).exists():
            return expanded
    return None


_CLI_CACHE: Dict[str, Any] = {"ts": 0.0, "data": None}
_CLI_CACHE_LOCK = threading.Lock()
_CLI_CACHE_TTL = 60.0


def detect_subscription_clis(force: bool = False) -> List[Dict[str, Any]]:
    now = time.monotonic()
    with _CLI_CACHE_LOCK:
        if not force and _CLI_CACHE["data"] is not None and (now - _CLI_CACHE["ts"]) < _CLI_CACHE_TTL:
            return list(_CLI_CACHE["data"])
    is_win = platform.system() == "Windows"
    out = []
    for entry in SUBSCRIPTION_CLIS:
        bin_path = _find_cli_binary(entry)
        out.append({
            "id": entry["id"],
            "name": entry["name"],
            "provider": entry["provider"],
            "installed": bool(bin_path),
            "binary_path": bin_path or "",
            "login_cmd": entry["login_cmd"],
            "install_cmd": entry["install_cmd_win"] if is_win else entry["install_cmd_posix"],
            "auth_label": entry["auth_label"],
            "models": entry["models"],
        })
    with _CLI_CACHE_LOCK:
        _CLI_CACHE["ts"] = now
        _CLI_CACHE["data"] = list(out)
    return out


def discover_local_servers() -> List[Dict[str, Any]]:
    """Probe Ollama (11434) and LM Studio (1234) quickly for auto-discovery."""
    found: List[Dict[str, Any]] = []
    probes = [
        ("ollama", "Ollama (Local)", "http://127.0.0.1:11434", "http://127.0.0.1:11434/api/tags"),
        ("lmstudio", "LM Studio (Local)", "http://127.0.0.1:1234/v1", "http://127.0.0.1:1234/v1/models"),
    ]
    for prov, label, base_url, probe_url in probes:
        try:
            t0 = time.perf_counter()
            req = urllib.request.Request(probe_url, headers={"User-Agent": "AcmeAIStudio/2.0.0"})
            with urllib.request.urlopen(req, timeout=0.6) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
            ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
            if prov == "ollama":
                models = [str(m.get("name") or "") for m in (data.get("models") or []) if m.get("name")]
            else:
                models = [str(m.get("id") or "") for m in (data.get("data") or []) if m.get("id")]
            found.append({
                "provider": prov,
                "name": label,
                "base_url": base_url,
                "online": True,
                "latency_ms": ms,
                "models": models,
                "default_model": models[0] if models else "",
            })
        except Exception:
            found.append({
                "provider": prov,
                "name": label,
                "base_url": base_url,
                "online": False,
                "latency_ms": 0,
                "models": [],
                "default_model": "",
            })
    return found


def stream_prompt(
    account: Dict[str, Any],
    api_key: str,
    model: str,
    messages: List[Dict[str, str]],
    system_prompt: str = "",
    temperature: float = 0.7,
    max_tokens: int = 2048,
    session_id: str = "",
):
    """Yield incremental SSE/NDJSON response deltas and a final summary event."""
    provider = (account.get("provider") or "custom").lower()
    auth_mode = (account.get("auth_mode") or "api_key").lower()
    base_url = _normalize_base_url(provider, account.get("base_url") or "")
    chosen_model = (model or account.get("default_model") or "").strip()
    sys_text = (system_prompt or account.get("system_prompt") or "").strip()
    clean_msgs = _build_api_messages(messages)

    # CLI / OAuth fallback: execute normally and emit single chunk + done
    if auth_mode == "cli_oauth" or provider in ("cli_agent", "claude_code", "gemini_cli", "codex_cli", "gh_copilot"):
        res = send_prompt(
            account, api_key, chosen_model, clean_msgs,
            system_prompt=sys_text, temperature=temperature, max_tokens=max_tokens, session_id=session_id,
        )
        if res.get("content"):
            yield {"type": "delta", "text": res["content"]}
        yield {"type": "done", **res}
        return

    t0 = time.perf_counter()
    full_parts: List[str] = []
    actual_model = chosen_model
    in_tok = 0
    out_tok = 0

    try:
        if provider == "anthropic":
            url = f"{base_url}/v1/messages"
            payload: Dict[str, Any] = {
                "model": chosen_model or "claude-sonnet-4-5",
                "max_tokens": int(max_tokens or 2048),
                "temperature": float(temperature),
                "stream": True,
                "messages": clean_msgs,
            }
            if sys_text:
                payload["system"] = sys_text
            headers = {
                "Content-Type": "application/json",
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "User-Agent": "AcmeAIStudio/2.0.0",
            }
            req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=120.0) as resp:
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if not data_str or data_str == "[DONE]":
                        continue
                    ev = json.loads(data_str)
                    etype = ev.get("type")
                    if etype == "message_start":
                        msg_obj = ev.get("message") or {}
                        actual_model = msg_obj.get("model") or actual_model
                        in_tok = int((msg_obj.get("usage") or {}).get("input_tokens") or in_tok)
                    elif etype == "content_block_delta":
                        delta = (ev.get("delta") or {}).get("text") or ""
                        if delta:
                            full_parts.append(delta)
                            yield {"type": "delta", "text": delta}
                    elif etype == "message_delta":
                        out_tok = int((ev.get("usage") or {}).get("output_tokens") or out_tok)

        elif provider == "google":
            m_name = chosen_model or "gemini-2.5-flash"
            url = f"{base_url}/v1beta/models/{m_name}:streamGenerateContent?alt=sse&key={api_key}"
            contents = [
                {"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
                for m in clean_msgs
            ]
            payload = {
                "contents": contents,
                "generationConfig": {"temperature": float(temperature), "maxOutputTokens": int(max_tokens or 2048)},
            }
            if sys_text:
                payload["systemInstruction"] = {"parts": [{"text": sys_text}]}
            req = urllib.request.Request(
                url,
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json", "User-Agent": "AcmeAIStudio/2.0.0"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=120.0) as resp:
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if not data_str or data_str == "[DONE]":
                        continue
                    ev = json.loads(data_str)
                    cands = ev.get("candidates") or []
                    if cands:
                        parts = ((cands[0].get("content") or {}).get("parts")) or []
                        for p in parts:
                            txt = p.get("text") or ""
                            if txt:
                                full_parts.append(txt)
                                yield {"type": "delta", "text": txt}
                    um = ev.get("usageMetadata") or {}
                    if um:
                        in_tok = int(um.get("promptTokenCount") or in_tok)
                        out_tok = int(um.get("candidatesTokenCount") or out_tok)

        elif provider == "ollama":
            url = f"{base_url}/api/chat"
            omsgs = ([{"role": "system", "content": sys_text}] if sys_text else []) + clean_msgs
            payload = {"model": chosen_model or "llama3.2", "messages": omsgs, "stream": True}
            req = urllib.request.Request(
                url,
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json", "User-Agent": "AcmeAIStudio/2.0.0"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=180.0) as resp:
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    ev = json.loads(line)
                    txt = ((ev.get("message") or {}).get("content")) or ""
                    if txt:
                        full_parts.append(txt)
                        yield {"type": "delta", "text": txt}
                    if ev.get("done"):
                        in_tok = int(ev.get("prompt_eval_count") or in_tok)
                        out_tok = int(ev.get("eval_count") or out_tok)

        else:
            # OpenAI & OpenAI-compatible (OpenRouter, Groq, DeepSeek, LM Studio, llama.cpp, custom)
            url = f"{base_url}/chat/completions"
            oai_msgs = ([{"role": "system", "content": sys_text}] if sys_text else []) + clean_msgs
            payload = {
                "model": chosen_model or "gpt-4o-mini",
                "messages": oai_msgs,
                "temperature": float(temperature),
                "max_tokens": int(max_tokens or 2048),
                "stream": True,
            }
            headers = {"Content-Type": "application/json", "User-Agent": "AcmeAIStudio/2.0.0"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=120.0) as resp:
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if not data_str or data_str == "[DONE]":
                        continue
                    ev = json.loads(data_str)
                    if ev.get("model"):
                        actual_model = ev["model"]
                    choices = ev.get("choices") or []
                    if choices:
                        delta = ((choices[0].get("delta") or {}).get("content")) or ""
                        if delta:
                            full_parts.append(delta)
                            yield {"type": "delta", "text": delta}
                    usage = ev.get("usage") or {}
                    if usage:
                        in_tok = int(usage.get("prompt_tokens") or in_tok)
                        out_tok = int(usage.get("completion_tokens") or out_tok)
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
        raise RuntimeError(f"Stream HTTP {exc.code}: {body.strip()[:260] or exc.reason}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Could not reach {base_url}: {exc.reason}") from exc

    content = "".join(full_parts)
    if not in_tok:
        in_tok = estimate_tokens(json.dumps(clean_msgs) + sys_text)
    if not out_tok:
        out_tok = estimate_tokens(content)
    ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
    yield {
        "type": "done",
        "content": content,
        "model": actual_model or chosen_model,
        "input_tokens": in_tok,
        "output_tokens": out_tok,
        "cost_usd": estimate_cost_usd(provider, actual_model or chosen_model, in_tok, out_tok),
        "latency_ms": ms,
        "session_id": session_id,
    }


def _get_cli_entry(cli_id: str) -> Optional[Dict[str, Any]]:
    key = (cli_id or "").lower()
    aliases = {"anthropic": "claude_code", "claude": "claude_code", "google": "gemini_cli", "gemini": "gemini_cli", "openai": "codex_cli", "github": "gh_copilot"}
    key = aliases.get(key, key)
    return next((e for e in SUBSCRIPTION_CLIS if e["id"] == key), None)


def launch_cli_login(cli_id: str) -> Dict[str, Any]:
    """Open a native OS terminal window running the official OAuth login command."""
    entry = _get_cli_entry(cli_id)
    if not entry:
        raise ValueError(f"Unknown CLI provider: {cli_id}")
    bin_path = _find_cli_binary(entry)
    if not bin_path:
        is_win = platform.system() == "Windows"
        icmd = entry["install_cmd_win"] if is_win else entry["install_cmd_posix"]
        raise RuntimeError(f"{entry['name']} is not installed yet. Install it first: {icmd}")
    if entry["id"] == "antigravity":
        subprocess.Popen([bin_path], shell=(platform.system() == "Windows"))
        return {"ok": True, "message": "Opened Google Antigravity IDE"}
    login_cmd = entry["login_cmd"]
    system = platform.system()
    if system == "Windows":
        subprocess.Popen(f'start "{entry["name"]} Sign In" cmd /k "{login_cmd}"', shell=True)
    elif system == "Darwin":
        subprocess.Popen(["osascript", "-e", f'tell application "Terminal" to do script "{login_cmd}"'])
    else:
        term = shutil.which("x-terminal-emulator") or shutil.which("gnome-terminal") or shutil.which("konsole")
        if term:
            shell_cmd = f"{login_cmd}; printf 'Press Enter to close...'; read _dummy"
            subprocess.Popen([term, "-e", "sh", "-c", shell_cmd])
        else:
            raise RuntimeError(f"Run this command in your terminal to sign in: {login_cmd}")
    return {"ok": True, "message": f"Opened terminal to run `{login_cmd}` — sign in with your account!"}


def _find_chromium_for_web() -> Optional[str]:
    system = platform.system()
    cands: List[str] = []
    if system == "Windows":
        pf = os.environ.get("ProgramFiles", r"C:\Program Files")
        pf86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        la = os.environ.get("LOCALAPPDATA", "")
        cands = [
            rf"{pf86}\Microsoft\Edge\Application\msedge.exe",
            rf"{pf}\Microsoft\Edge\Application\msedge.exe",
            rf"{pf}\Google\Chrome\Application\chrome.exe",
            rf"{pf86}\Google\Chrome\Application\chrome.exe",
            rf"{la}\Google\Chrome\Application\chrome.exe",
            rf"{la}\BraveSoftware\Brave-Browser\Application\brave.exe",
        ]
    elif system == "Darwin":
        cands = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
    else:
        for name in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"):
            found = shutil.which(name)
            if found:
                cands.append(found)
    return next((c for c in cands if c and Path(c).exists()), None)


def launch_web_account(account: Dict[str, Any], data_dir: Path) -> Dict[str, Any]:
    """Open the provider's official web app in a persistent signed-in app window (or launch Antigravity IDE)."""
    provider = (account.get("provider") or "anthropic").lower()
    if provider == "antigravity":
        entry = _get_cli_entry("antigravity")
        bin_path = _find_cli_binary(entry) if entry else None
        if not bin_path:
            raise RuntimeError("Google Antigravity IDE executable was not found on this machine.")
        args = [bin_path]
        if account.get("working_dir"):
            args.append(account["working_dir"])
        subprocess.Popen(args, shell=(platform.system() == "Windows"))
        return {"ok": True, "launched": "antigravity", "url": "", "message": "Launched Google Antigravity IDE"}

    web_url = (account.get("web_url") or WEB_ACCOUNT_PRESETS.get(provider, {}).get("web_url") or "").strip()
    if not web_url:
        raise ValueError("No web app URL configured for this account.")
    profile_dir = Path(data_dir) / "web_profiles" / account["id"]
    profile_dir.mkdir(parents=True, exist_ok=True)
    browser = _find_chromium_for_web()
    if browser:
        subprocess.Popen([
            browser,
            f"--app={web_url}",
            "--window-size=1220,820",
            f"--user-data-dir={profile_dir}",
            "--no-first-run",
            "--no-default-browser-check",
        ])
        return {"ok": True, "launched": "app_window", "url": web_url, "message": f"Opened persistent account window for {account['name']}"}
    webbrowser.open(web_url)
    return {"ok": True, "launched": "browser", "url": web_url, "message": f"Opened {web_url} in your default browser"}


def _send_via_oauth_cli(
    account: Dict[str, Any],
    model: str,
    chat_msgs: List[Dict[str, str]],
    sys_text: str = "",
    session_id: str = "",
) -> Dict[str, Any]:
    """Run prompt through an official account-authenticated CLI (Claude Code, Gemini CLI, Codex, Copilot) — zero API keys."""
    provider = (account.get("provider") or "anthropic").lower()
    entry = _get_cli_entry(provider)
    if not entry:
        raise RuntimeError(f"No official OAuth CLI adapter for provider '{provider}'.")
    bin_path = _find_cli_binary(entry)
    if not bin_path:
        is_win = platform.system() == "Windows"
        icmd = entry["install_cmd_win"] if is_win else entry["install_cmd_posix"]
        raise RuntimeError(
            f"{entry['name']} is not installed yet. Install it ({icmd}) and click 'Sign In' to connect your account — no API key needed!"
        )
    last_user = chat_msgs[-1]["content"]
    t0 = time.perf_counter()
    cwd = (account.get("working_dir") or "").strip() or None
    cid = entry["id"]

    if cid == "claude_code":
        args = [bin_path, "-p", last_user, "--output-format", "json"]
        if model:
            args += ["--model", model]
        if sys_text:
            args += ["--append-system-prompt", sys_text]
        if session_id:
            args += ["--resume", session_id]
        proc = subprocess.run(args, cwd=cwd, capture_output=True, text=True, timeout=120)
        raw = (proc.stdout or "").strip()
        if proc.returncode != 0 and not raw:
            raise RuntimeError((proc.stderr or "").strip() or "Claude Code failed — run 'claude auth login' to sign in with your account.")
        try:
            obj = json.loads(raw)
            content = str(obj.get("result") or obj.get("text") or raw)
            usage = obj.get("usage") or {}
            in_tok = int(usage.get("input_tokens") or estimate_tokens(last_user))
            out_tok = int(usage.get("output_tokens") or estimate_tokens(content))
            cost = float(obj.get("total_cost_usd") or 0.0)
            new_sid = str(obj.get("session_id") or session_id or "")
        except Exception:
            content = raw
            in_tok = estimate_tokens(last_user)
            out_tok = estimate_tokens(content)
            cost = 0.0
            new_sid = session_id
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        return {"content": content, "model": model or "claude-code-account", "input_tokens": in_tok, "output_tokens": out_tok, "cost_usd": cost, "latency_ms": ms, "session_id": new_sid}

    if cid == "gemini_cli":
        prompt_text = f"{sys_text}\n\n{last_user}" if sys_text else last_user
        args = [bin_path, "-p", prompt_text, "--output-format", "json"]
        if model:
            args += ["-m", model]
        proc = subprocess.run(args, cwd=cwd, capture_output=True, text=True, timeout=120)
        raw = (proc.stdout or "").strip()
        if proc.returncode != 0 and not raw:
            raise RuntimeError((proc.stderr or "").strip() or "Gemini CLI failed — run 'gemini' in a terminal to sign in with your Google Account.")
        try:
            obj = json.loads(raw)
            content = str(obj.get("response") or obj.get("text") or raw)
        except Exception:
            content = raw
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        return {"content": content, "model": model or "gemini-cli-account", "input_tokens": estimate_tokens(prompt_text), "output_tokens": estimate_tokens(content), "cost_usd": 0.0, "latency_ms": ms, "session_id": session_id}

    if cid == "codex_cli":
        prompt_text = f"{sys_text}\n\n{last_user}" if sys_text else last_user
        proc = subprocess.run([bin_path, "exec", prompt_text], cwd=cwd, capture_output=True, text=True, timeout=120)
        content = (proc.stdout or "").strip() or (proc.stderr or "").strip()
        if proc.returncode != 0 and not proc.stdout:
            raise RuntimeError(content or "Codex CLI failed — run 'codex login' to sign in with your ChatGPT account.")
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        return {"content": content, "model": model or "codex-account", "input_tokens": estimate_tokens(prompt_text), "output_tokens": estimate_tokens(content), "cost_usd": 0.0, "latency_ms": ms, "session_id": session_id}

    if cid == "gh_copilot":
        proc = subprocess.run([bin_path, "copilot", "suggest", "-t", "shell", last_user], cwd=cwd, capture_output=True, text=True, timeout=90)
        content = (proc.stdout or "").strip() or (proc.stderr or "").strip()
        ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        return {"content": content, "model": "github-copilot", "input_tokens": estimate_tokens(last_user), "output_tokens": estimate_tokens(content), "cost_usd": 0.0, "latency_ms": ms, "session_id": session_id}

    raise RuntimeError(f"{entry['name']} runs as a desktop IDE — click 'Open Account' to launch it directly!")
