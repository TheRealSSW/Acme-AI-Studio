"""SQLite persistence layer for DevFlow Studio (starts clean with zero dummy data)."""

from __future__ import annotations

import hashlib
import hmac
import io
import csv
import json
import secrets
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from backend.crypto import VaultCrypto, VaultLockedError, extract_prefix, mask_secret
from backend.entitlements import (
    FEATURE_MIN_TIER,
    FREE_LIMITS,
    PLAN_BY_ID,
    SUBSCRIPTIONS_ENABLED,
    PlanRestrictionError,
    get_entitlements,
    get_plan_price,
    has_feature,
    normalize_tier,
)
from backend.key_verifier import verify_api_key
from backend.passwords import (
    check_password_breach as hibp_check_password_breach,
    evaluate_password_strength,
    extract_domain,
    generate_totp,
    parse_passwords_any,
    parse_passwords_csv,
    scan_local_ssh_keys,
)
from backend.security_tools import audit_vault_hygiene, generate_code_snippets, key_entropy_score
from backend.updates import APP_VERSION, get_update_info


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def new_id(prefix: str = "id") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


class DevFlowStore:
    """Thread-safe SQLite repository with encrypted secret columns."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.data_dir / "devflow.db"
        self.crypto = VaultCrypto(self.data_dir / ".vault.key")
        self._lock = threading.RLock()
        self._init_schema()
        self._migrate_schema()
        self._seed_if_empty()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS workspaces (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    team_name TEXT NOT NULL,
                    workspace_label TEXT NOT NULL DEFAULT 'Central Workspace',
                    default_env TEXT NOT NULL DEFAULT 'Production',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS api_keys (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    category TEXT NOT NULL,
                    key_prefix TEXT NOT NULL DEFAULT '',
                    key_preview TEXT NOT NULL,
                    secret_encrypted TEXT NOT NULL,
                    environment TEXT NOT NULL,
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    status TEXT NOT NULL DEFAULT 'Active',
                    expires_in_days INTEGER,
                    last_used_label TEXT NOT NULL DEFAULT 'Just now',
                    last_used_at TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    sort_order INTEGER NOT NULL DEFAULT 100,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS databases (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    engine TEXT NOT NULL,
                    host TEXT NOT NULL DEFAULT '',
                    port INTEGER NOT NULL DEFAULT 0,
                    db_name TEXT NOT NULL DEFAULT '',
                    username TEXT NOT NULL DEFAULT '',
                    password_encrypted TEXT NOT NULL DEFAULT '',
                    file_path TEXT NOT NULL DEFAULT '',
                    environment TEXT NOT NULL DEFAULT 'Production',
                    status TEXT NOT NULL DEFAULT 'Connected',
                    health_label TEXT NOT NULL DEFAULT 'Healthy',
                    latency_ms INTEGER NOT NULL DEFAULT 24,
                    metric_label TEXT NOT NULL DEFAULT '0 rows',
                    ssl_enabled INTEGER NOT NULL DEFAULT 1,
                    pinned_sidebar INTEGER NOT NULL DEFAULT 1,
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    schema_json TEXT NOT NULL DEFAULT '{}',
                    notes TEXT NOT NULL DEFAULT '',
                    sort_order INTEGER NOT NULL DEFAULT 100,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'local',
                    provider TEXT NOT NULL DEFAULT 'local',
                    path_or_bucket TEXT NOT NULL DEFAULT '',
                    region TEXT NOT NULL DEFAULT '',
                    badge_label TEXT NOT NULL DEFAULT '',
                    pinned INTEGER NOT NULL DEFAULT 0,
                    linked_db_ids_json TEXT NOT NULL DEFAULT '[]',
                    linked_key_ids_json TEXT NOT NULL DEFAULT '[]',
                    linked_cloud_id TEXT NOT NULL DEFAULT '',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    notes TEXT NOT NULL DEFAULT '',
                    sort_order INTEGER NOT NULL DEFAULT 100,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS workflows (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    trigger_type TEXT NOT NULL DEFAULT 'Manual',
                    schedule TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'Active',
                    last_run_at TEXT NOT NULL DEFAULT 'Never',
                    last_run_status TEXT NOT NULL DEFAULT 'Idle',
                    steps_json TEXT NOT NULL DEFAULT '[]',
                    linked_project_id TEXT NOT NULL DEFAULT '',
                    linked_key_ids_json TEXT NOT NULL DEFAULT '[]',
                    linked_db_ids_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS activity_logs (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    category TEXT NOT NULL,
                    action TEXT NOT NULL,
                    target_name TEXT NOT NULL,
                    details TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'success',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS ai_accounts (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'cloud_account',
                    provider TEXT NOT NULL DEFAULT 'anthropic',
                    account_label TEXT NOT NULL DEFAULT '',
                    base_url TEXT NOT NULL DEFAULT '',
                    api_key_id TEXT NOT NULL DEFAULT '',
                    api_key_encrypted TEXT NOT NULL DEFAULT '',
                    default_model TEXT NOT NULL DEFAULT '',
                    models_json TEXT NOT NULL DEFAULT '[]',
                    start_command TEXT NOT NULL DEFAULT '',
                    working_dir TEXT NOT NULL DEFAULT '',
                    system_prompt TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'Ready',
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    monthly_token_limit INTEGER NOT NULL DEFAULT 0,
                    monthly_budget_usd REAL NOT NULL DEFAULT 0.0,
                    tokens_used_month INTEGER NOT NULL DEFAULT 0,
                    spend_usd_month REAL NOT NULL DEFAULT 0.0,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS ai_projects (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    linked_project_id TEXT NOT NULL DEFAULT '',
                    default_account_id TEXT NOT NULL DEFAULT '',
                    system_prompt TEXT NOT NULL DEFAULT '',
                    color TEXT NOT NULL DEFAULT '#385282',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS ai_chats (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    ai_project_id TEXT NOT NULL DEFAULT '',
                    account_id TEXT NOT NULL DEFAULT '',
                    model TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT 'New Chat',
                    system_prompt TEXT NOT NULL DEFAULT '',
                    temperature REAL NOT NULL DEFAULT 0.7,
                    max_tokens INTEGER NOT NULL DEFAULT 2048,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    total_tokens INTEGER NOT NULL DEFAULT 0,
                    total_cost_usd REAL NOT NULL DEFAULT 0.0,
                    updated_at TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS ai_messages (
                    id TEXT PRIMARY KEY,
                    chat_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    attachments_json TEXT NOT NULL DEFAULT '[]',
                    model TEXT NOT NULL DEFAULT '',
                    account_name TEXT NOT NULL DEFAULT '',
                    input_tokens INTEGER NOT NULL DEFAULT 0,
                    output_tokens INTEGER NOT NULL DEFAULT 0,
                    cost_usd REAL NOT NULL DEFAULT 0.0,
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (chat_id) REFERENCES ai_chats(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS ai_prompts (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'Coding',
                    description TEXT NOT NULL DEFAULT '',
                    system_prompt TEXT NOT NULL DEFAULT '',
                    user_template TEXT NOT NULL DEFAULT '',
                    default_account_id TEXT NOT NULL DEFAULT '',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS ai_usage_logs (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    account_id TEXT NOT NULL,
                    account_name TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    model TEXT NOT NULL,
                    chat_id TEXT NOT NULL DEFAULT '',
                    input_tokens INTEGER NOT NULL DEFAULT 0,
                    output_tokens INTEGER NOT NULL DEFAULT 0,
                    cost_usd REAL NOT NULL DEFAULT 0.0,
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'success',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS key_rotation_history (
                    id TEXT PRIMARY KEY,
                    key_id TEXT NOT NULL,
                    workspace_id TEXT NOT NULL,
                    old_preview TEXT NOT NULL DEFAULT '',
                    new_preview TEXT NOT NULL DEFAULT '',
                    reason TEXT NOT NULL DEFAULT 'Manual rotation',
                    rotated_by TEXT NOT NULL DEFAULT '',
                    rotated_at TEXT NOT NULL,
                    FOREIGN KEY (key_id) REFERENCES api_keys(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS saved_requests (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    method TEXT NOT NULL DEFAULT 'GET',
                    url TEXT NOT NULL,
                    headers_json TEXT NOT NULL DEFAULT '{}',
                    body TEXT NOT NULL DEFAULT '',
                    key_id TEXT NOT NULL DEFAULT '',
                    last_status INTEGER NOT NULL DEFAULT 0,
                    last_latency_ms INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS team_vaults (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    require_jit_approval INTEGER NOT NULL DEFAULT 0,
                    linked_key_ids_json TEXT NOT NULL DEFAULT '[]',
                    linked_db_ids_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS team_members (
                    id TEXT PRIMARY KEY,
                    team_vault_id TEXT NOT NULL,
                    email TEXT NOT NULL,
                    display_name TEXT NOT NULL DEFAULT '',
                    role TEXT NOT NULL DEFAULT 'Viewer',
                    status TEXT NOT NULL DEFAULT 'Active',
                    invited_at TEXT NOT NULL,
                    FOREIGN KEY (team_vault_id) REFERENCES team_vaults(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS local_revisions (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    revision INTEGER NOT NULL DEFAULT 1,
                    note TEXT NOT NULL DEFAULT 'Manual snapshot',
                    device_name TEXT NOT NULL DEFAULT 'Local',
                    snapshot_encrypted TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS billing_subscriptions (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL UNIQUE,
                    plan_tier TEXT NOT NULL DEFAULT 'Free',
                    billing_cycle TEXT NOT NULL DEFAULT 'monthly',
                    status TEXT NOT NULL DEFAULT 'active',
                    provider TEXT NOT NULL DEFAULT 'sandbox',
                    price_eur REAL NOT NULL DEFAULT 0.0,
                    trial_ends_at TEXT NOT NULL DEFAULT '',
                    current_period_start TEXT NOT NULL DEFAULT '',
                    current_period_end TEXT NOT NULL DEFAULT '',
                    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
                    stripe_customer_id TEXT NOT NULL DEFAULT '',
                    stripe_subscription_id TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS billing_invoices (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    plan_tier TEXT NOT NULL,
                    billing_cycle TEXT NOT NULL,
                    amount_eur REAL NOT NULL DEFAULT 0.0,
                    currency TEXT NOT NULL DEFAULT 'EUR',
                    status TEXT NOT NULL DEFAULT 'paid',
                    provider TEXT NOT NULL DEFAULT 'sandbox',
                    description TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS passwords (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    website_url TEXT NOT NULL DEFAULT '',
                    username TEXT NOT NULL DEFAULT '',
                    password_encrypted TEXT NOT NULL DEFAULT '',
                    password_hash TEXT NOT NULL DEFAULT '',
                    strength_score INTEGER NOT NULL DEFAULT 0,
                    strength_label TEXT NOT NULL DEFAULT 'Weak',
                    totp_secret_encrypted TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL DEFAULT 'Logins',
                    favorite INTEGER NOT NULL DEFAULT 0,
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    notes TEXT NOT NULL DEFAULT '',
                    last_used_at TEXT NOT NULL DEFAULT '',
                    breach_count INTEGER NOT NULL DEFAULT -1,
                    breach_checked_at TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS secure_notes (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    note_type TEXT NOT NULL DEFAULT 'note',
                    content_encrypted TEXT NOT NULL DEFAULT '',
                    public_key TEXT NOT NULL DEFAULT '',
                    fingerprint TEXT NOT NULL DEFAULT '',
                    favorite INTEGER NOT NULL DEFAULT 0,
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    updated_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS cloud_objects (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    workspace_id TEXT NOT NULL,
                    rel_path TEXT NOT NULL,
                    is_dir INTEGER NOT NULL DEFAULT 0,
                    content_text TEXT NOT NULL DEFAULT '',
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    content_type TEXT NOT NULL DEFAULT 'text/plain',
                    updated_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    UNIQUE(project_id, rel_path),
                    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
                );
                """
            )


    def _migrate_schema(self) -> None:
        """Non-destructive column migrations preserving existing user data."""
        with self._lock, self._connect() as conn:
            acc_cols = {r[1] for r in conn.execute("PRAGMA table_info(ai_accounts)").fetchall()}
            if "auth_mode" not in acc_cols:
                conn.execute("ALTER TABLE ai_accounts ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'api_key'")
            if "web_url" not in acc_cols:
                conn.execute("ALTER TABLE ai_accounts ADD COLUMN web_url TEXT NOT NULL DEFAULT ''")
            chat_cols = {r[1] for r in conn.execute("PRAGMA table_info(ai_chats)").fetchall()}
            if "cli_session_id" not in chat_cols:
                conn.execute("ALTER TABLE ai_chats ADD COLUMN cli_session_id TEXT NOT NULL DEFAULT ''")

            key_cols = {r[1] for r in conn.execute("PRAGMA table_info(api_keys)").fetchall()}
            migrations = [
                ("key_type", "TEXT NOT NULL DEFAULT 'api_key'"),
                ("expires_at", "TEXT NOT NULL DEFAULT ''"),
                ("scopes", "TEXT NOT NULL DEFAULT ''"),
                ("rotated_at", "TEXT NOT NULL DEFAULT ''"),
                ("rotation_count", "INTEGER NOT NULL DEFAULT 0"),
                ("last_verified_at", "TEXT NOT NULL DEFAULT ''"),
                ("last_verify_ok", "INTEGER"),
                ("last_verify_message", "TEXT NOT NULL DEFAULT ''"),
            ]
            for col_name, col_def in migrations:
                if col_name not in key_cols:
                    conn.execute(f"ALTER TABLE api_keys ADD COLUMN {col_name} {col_def}")

            pw_cols = {r[1] for r in conn.execute("PRAGMA table_info(passwords)").fetchall()}
            if "breach_count" not in pw_cols:
                conn.execute("ALTER TABLE passwords ADD COLUMN breach_count INTEGER NOT NULL DEFAULT -1")
            if "breach_checked_at" not in pw_cols:
                conn.execute("ALTER TABLE passwords ADD COLUMN breach_checked_at TEXT NOT NULL DEFAULT ''")

            wf_cols = {r[1] for r in conn.execute("PRAGMA table_info(workflows)").fetchall()}
            if "last_run_logs_json" not in wf_cols:
                conn.execute("ALTER TABLE workflows ADD COLUMN last_run_logs_json TEXT NOT NULL DEFAULT '[]'")
            if "last_run_duration_ms" not in wf_cols:
                conn.execute("ALTER TABLE workflows ADD COLUMN last_run_duration_ms INTEGER NOT NULL DEFAULT 0")

            # Ensure secure_notes exists on upgraded databases too
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS secure_notes (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    note_type TEXT NOT NULL DEFAULT 'note',
                    content_encrypted TEXT NOT NULL DEFAULT '',
                    public_key TEXT NOT NULL DEFAULT '',
                    fingerprint TEXT NOT NULL DEFAULT '',
                    favorite INTEGER NOT NULL DEFAULT 0,
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    updated_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
                )
                """
            )

            # Ensure browser extension pairing token exists
            tok_row = conn.execute("SELECT value FROM settings WHERE key = 'extension_token'").fetchone()
            if not tok_row or not (tok_row["value"] or "").strip():
                conn.execute(
                    "INSERT INTO settings (key, value) VALUES ('extension_token', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (secrets.token_hex(16),),
                )

            # Ensure cloud_objects table exists for upgraded databases
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS cloud_objects (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    workspace_id TEXT NOT NULL,
                    rel_path TEXT NOT NULL,
                    is_dir INTEGER NOT NULL DEFAULT 0,
                    content_text TEXT NOT NULL DEFAULT '',
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    content_type TEXT NOT NULL DEFAULT 'text/plain',
                    updated_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    UNIQUE(project_id, rel_path),
                    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
                )
                """
            )

    DEFAULT_SETTINGS = {
        "sync_status": "Online",
        "encryption_algo": "SHA-256 Stream + HMAC-SHA256",
        "auto_lock_minutes": "30",
        "auto_mask_seconds": "45",
        "expiry_alert_days": "14",
        "default_env": "Production",
        "clipboard_clear_seconds": "45",
        "show_all_keys_default": "false",
        "surface_theme": "obsidian",
        "accent_color": "#385282",
        "ui_density": "standard",
        "font_scale": "13",
        "show_inspector": "true",
        "show_update_popups": "true",
        "tutorial_completed": "false",
        "last_seen_version": "1.4.0",
        "global_monthly_budget_usd": "50.00",
        "global_monthly_token_limit": "5000000",
        "plan_tier": "Free",
        "enforce_tiers": "true",
        "minimize_to_tray": "true",
        "biometric_unlock_enabled": "false",
        "health_ping_hours": "0",
        "onboarding_dismissed": "false",
        "user_name": "Alex Rivera",
        "user_role": "Lead Architect",
    }

    def _seed_if_empty(self) -> None:
        """Initialize a clean, empty workspace ready for user-owned resources."""
        with self._lock, self._connect() as conn:
            count = conn.execute("SELECT COUNT(*) FROM workspaces").fetchone()[0]
            if count == 0:
                now = utc_now_iso()
                ws_id = "ws_acme_studio"
                conn.execute(
                    """
                    INSERT INTO workspaces (id, name, team_name, workspace_label, default_env, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (ws_id, "Acme AI Studio", "Acme AI Team", "Central Workspace", "Production", now),
                )
            for k, v in self.DEFAULT_SETTINGS.items():
                conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v))

    # ------------------------------------------------------------------
    # Serialization helpers
    # ------------------------------------------------------------------
    @staticmethod
    def _compute_expiry_fields(expires_at: str, existing_status: str, alert_days: int = 14) -> Tuple[str, Optional[int]]:
        exp_str = (expires_at or "").strip()[:10]
        if exp_str:
            try:
                target = date.fromisoformat(exp_str)
                days_left = (target - date.today()).days
                if days_left < 0:
                    return "Expired", days_left
                if days_left == 0:
                    return "Expiring today", 0
                if days_left <= alert_days:
                    return f"Expiring in {days_left}d", days_left
                return "Active", days_left
            except ValueError:
                pass
        return existing_status or "Active", None

    @staticmethod
    def _resolve_expires_at(expires_at_raw: Any, expires_in_days_raw: Any) -> Tuple[str, Optional[int]]:
        exp_str = str(expires_at_raw or "").strip()[:10]
        if exp_str:
            try:
                target = date.fromisoformat(exp_str)
                return target.isoformat(), (target - date.today()).days
            except ValueError:
                raise ValueError("Invalid expiration date format (expected YYYY-MM-DD)")
        if expires_in_days_raw not in (None, "", "null"):
            days = int(expires_in_days_raw)
            target = date.today() + timedelta(days=days)
            return target.isoformat(), days
        return "", None

    @classmethod
    def _row_to_key(cls, r: sqlite3.Row, alert_days: int = 14) -> Dict[str, Any]:
        keys_present = set(r.keys())
        expires_at = (r["expires_at"] if "expires_at" in keys_present else "") or ""
        computed_status, days_left = cls._compute_expiry_fields(expires_at, r["status"], alert_days)
        last_verify_raw = r["last_verify_ok"] if "last_verify_ok" in keys_present else None
        return {
            "id": r["id"],
            "workspace_id": r["workspace_id"],
            "name": r["name"],
            "provider": r["provider"],
            "category": r["category"],
            "key_type": (r["key_type"] if "key_type" in keys_present else "api_key") or "api_key",
            "key_prefix": r["key_prefix"],
            "key_preview": r["key_preview"],
            "environment": r["environment"],
            "tags": json.loads(r["tags_json"] or "[]"),
            "status": computed_status,
            "expires_at": expires_at,
            "expires_in_days": days_left if days_left is not None else r["expires_in_days"],
            "days_until_expiry": days_left,
            "scopes": (r["scopes"] if "scopes" in keys_present else "") or "",
            "rotated_at": (r["rotated_at"] if "rotated_at" in keys_present else "") or "",
            "rotation_count": int((r["rotation_count"] if "rotation_count" in keys_present else 0) or 0),
            "last_verified_at": (r["last_verified_at"] if "last_verified_at" in keys_present else "") or "",
            "last_verify_ok": None if last_verify_raw is None else bool(last_verify_raw),
            "last_verify_message": (r["last_verify_message"] if "last_verify_message" in keys_present else "") or "",
            "last_used_label": r["last_used_label"],
            "last_used_at": r["last_used_at"],
            "notes": r["notes"],
            "sort_order": r["sort_order"],
            "created_at": r["created_at"],
        }

    @staticmethod
    def _row_to_db(r: sqlite3.Row, include_schema: bool = False) -> Dict[str, Any]:
        out = {
            "id": r["id"],
            "workspace_id": r["workspace_id"],
            "name": r["name"],
            "engine": r["engine"],
            "host": r["host"],
            "port": r["port"],
            "db_name": r["db_name"],
            "username": r["username"],
            "has_password": bool(r["password_encrypted"]),
            "file_path": r["file_path"],
            "environment": r["environment"],
            "status": r["status"],
            "health_label": r["health_label"],
            "latency_ms": r["latency_ms"],
            "metric_label": r["metric_label"],
            "ssl_enabled": bool(r["ssl_enabled"]),
            "pinned_sidebar": bool(r["pinned_sidebar"]),
            "tags": json.loads(r["tags_json"] or "[]"),
            "notes": r["notes"],
            "sort_order": r["sort_order"],
            "created_at": r["created_at"],
        }
        if include_schema:
            out["schema"] = json.loads(r["schema_json"] or "{}")
        return out

    @staticmethod
    def _row_to_project(r: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": r["id"],
            "workspace_id": r["workspace_id"],
            "name": r["name"],
            "kind": r["kind"],
            "provider": r["provider"],
            "path_or_bucket": r["path_or_bucket"],
            "region": r["region"],
            "badge_label": r["badge_label"],
            "pinned": bool(r["pinned"]),
            "linked_db_ids": json.loads(r["linked_db_ids_json"] or "[]"),
            "linked_key_ids": json.loads(r["linked_key_ids_json"] or "[]"),
            "linked_cloud_id": r["linked_cloud_id"],
            "tags": json.loads(r["tags_json"] or "[]"),
            "notes": r["notes"],
            "sort_order": r["sort_order"],
            "created_at": r["created_at"],
        }

    @staticmethod
    def _row_to_workflow(r: sqlite3.Row) -> Dict[str, Any]:
        rk = r.keys()
        raw_logs = r["last_run_logs_json"] if "last_run_logs_json" in rk else "[]"
        dur = int(r["last_run_duration_ms"]) if "last_run_duration_ms" in rk else 0
        try:
            logs_parsed = json.loads(raw_logs or "[]")
        except Exception:
            logs_parsed = []
        return {
            "id": r["id"],
            "workspace_id": r["workspace_id"],
            "name": r["name"],
            "description": r["description"],
            "trigger_type": r["trigger_type"],
            "schedule": r["schedule"],
            "status": r["status"],
            "last_run_at": r["last_run_at"],
            "last_run_status": r["last_run_status"],
            "last_run_logs": logs_parsed,
            "last_run_duration_ms": dur,
            "steps": json.loads(r["steps_json"] or "[]"),
            "linked_project_id": r["linked_project_id"],
            "linked_key_ids": json.loads(r["linked_key_ids_json"] or "[]"),
            "linked_db_ids": json.loads(r["linked_db_ids_json"] or "[]"),
            "created_at": r["created_at"],
        }

    def log_activity(
        self,
        workspace_id: str,
        category: str,
        action: str,
        target_name: str,
        details: str = "",
        status: str = "success",
    ) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO activity_logs (id, workspace_id, category, action, target_name, details, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (new_id("log"), workspace_id, category, action, target_name, details, status, "Just now"),
            )

    # ------------------------------------------------------------------
    # Bootstrap / Workspace
    # ------------------------------------------------------------------
    _ENCRYPTED_COLUMNS: Tuple[Tuple[str, str], ...] = (
        ("api_keys", "secret_encrypted"),
        ("databases", "password_encrypted"),
        ("ai_accounts", "api_key_encrypted"),
        ("passwords", "password_encrypted"),
        ("passwords", "totp_secret_encrypted"),
        ("secure_notes", "content_encrypted"),
    )

    def count_legacy_v1_secrets(self) -> int:
        total = 0
        with self._lock, self._connect() as conn:
            for table, col in self._ENCRYPTED_COLUMNS:
                try:
                    row = conn.execute(
                        f"SELECT COUNT(*) AS c FROM {table} WHERE {col} LIKE 'v1:%'"
                    ).fetchone()
                    if row:
                        total += int(row["c"])
                except sqlite3.OperationalError:
                    continue
        return total

    def migrate_vault_to_v2(self) -> int:
        """Re-encrypt all legacy v1: ciphertext cells in-place to AES-256-GCM (v2:)."""
        if self.crypto.is_locked:
            raise VaultLockedError("Unlock your vault before upgrading encryption to AES-256-GCM.")
        migrated = 0
        with self._lock, self._connect() as conn:
            for table, col in self._ENCRYPTED_COLUMNS:
                try:
                    rows = conn.execute(
                        f"SELECT id, {col} AS val FROM {table} WHERE {col} LIKE 'v1:%'"
                    ).fetchall()
                except sqlite3.OperationalError:
                    continue
                for r in rows:
                    plaintext = self.crypto.decrypt(r["val"])
                    new_token = self.crypto.encrypt(plaintext)
                    conn.execute(
                        f"UPDATE {table} SET {col} = ? WHERE id = ?",
                        (new_token, r["id"]),
                    )
                    migrated += 1
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('encryption_algo', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (self.crypto.algorithm_name(),),
            )
            ws_row = conn.execute("SELECT id FROM workspaces ORDER BY created_at ASC LIMIT 1").fetchone()
            ws_id = ws_row["id"] if ws_row else ""
            conn.commit()
        if migrated and ws_id:
            self.log_activity(
                ws_id,
                "security",
                "cipher_upgrade",
                "Vault Encryption",
                f"Migrated {migrated} secret(s) to {self.crypto.algorithm_name()}",
            )
        return migrated

    def get_vault_status(self) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            db_settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
            settings = {**self.DEFAULT_SETTINGS, **db_settings}
        kdf_iters = int(
            (self.crypto._key_meta or {}).get("iterations")
            or self.crypto.PBKDF2_ITERATIONS
        )
        return {
            "encrypted": True,
            "locked": self.crypto.is_locked,
            "password_protected": self.crypto.is_password_protected,
            "status": "Locked" if self.crypto.is_locked else settings.get("sync_status", "Online"),
            "fingerprint": self.crypto.fingerprint(),
            "algorithm": self.crypto.algorithm_name(),
            "cipher_version": self.crypto.VERSION,
            "kdf_iterations": kdf_iters,
            "legacy_v1_count": self.count_legacy_v1_secrets(),
            "db_path": str(self.db_path),
            "auto_lock_minutes": int(settings.get("auto_lock_minutes") or 30),
        }

    def get_bootstrap(self, workspace_id: Optional[str] = None) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            db_settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
            settings = {**self.DEFAULT_SETTINGS, **db_settings}

            if self.crypto.is_locked:
                minimal_settings = {
                    k: settings.get(k, self.DEFAULT_SETTINGS.get(k, ""))
                    for k in ("surface_theme", "accent_color", "ui_density", "font_scale", "auto_lock_minutes")
                }
                return {
                    "locked": True,
                    "vault": {
                        "encrypted": True,
                        "locked": True,
                        "password_protected": self.crypto.is_password_protected,
                        "status": "Locked",
                        "fingerprint": self.crypto.fingerprint(),
                        "algorithm": self.crypto.algorithm_name(),
                        "cipher_version": self.crypto.VERSION,
                        "kdf_iterations": int(
                            (self.crypto._key_meta or {}).get("iterations")
                            or self.crypto.PBKDF2_ITERATIONS
                        ),
                        "legacy_v1_count": self.count_legacy_v1_secrets(),
                        "db_path": str(self.db_path),
                        "auto_lock_minutes": int(settings.get("auto_lock_minutes") or 30),
                    },
                    "settings": minimal_settings,
                    "update_info": get_update_info(
                        settings.get("last_seen_version", "1.0.0"),
                        False,
                    ),
                }

            alert_days = int(settings.get("expiry_alert_days") or 14)
            workspaces = [dict(r) for r in conn.execute("SELECT * FROM workspaces ORDER BY created_at ASC").fetchall()]
            ws = next((w for w in workspaces if w["id"] == workspace_id), workspaces[0])
            ws_id = ws["id"]

            keys = [
                self._row_to_key(r, alert_days=alert_days)
                for r in conn.execute(
                    "SELECT * FROM api_keys WHERE workspace_id = ? ORDER BY sort_order ASC, created_at DESC",
                    (ws_id,),
                ).fetchall()
            ]
            databases = [
                self._row_to_db(r)
                for r in conn.execute(
                    "SELECT * FROM databases WHERE workspace_id = ? ORDER BY sort_order ASC, created_at DESC",
                    (ws_id,),
                ).fetchall()
            ]
            projects = [
                self._row_to_project(r)
                for r in conn.execute(
                    "SELECT * FROM projects WHERE workspace_id = ? ORDER BY sort_order ASC, created_at DESC",
                    (ws_id,),
                ).fetchall()
            ]
            workflows = [
                self._row_to_workflow(r)
                for r in conn.execute(
                    "SELECT * FROM workflows WHERE workspace_id = ? ORDER BY created_at ASC",
                    (ws_id,),
                ).fetchall()
            ]
            logs = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM activity_logs WHERE workspace_id = ? ORDER BY rowid DESC LIMIT 60",
                    (ws_id,),
                ).fetchall()
            ]
            ai_accounts = [
                self._row_to_ai_account(r)
                for r in conn.execute(
                    "SELECT * FROM ai_accounts WHERE workspace_id = ? ORDER BY kind ASC, created_at DESC",
                    (ws_id,),
                ).fetchall()
            ]
            ai_projects = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM ai_projects WHERE workspace_id = ? ORDER BY created_at DESC",
                    (ws_id,),
                ).fetchall()
            ]
            ai_chats = [
                self._row_to_ai_chat(r)
                for r in conn.execute(
                    "SELECT * FROM ai_chats WHERE workspace_id = ? ORDER BY pinned DESC, updated_at DESC",
                    (ws_id,),
                ).fetchall()
            ]
            ai_prompts = [
                self._row_to_ai_prompt(r)
                for r in conn.execute(
                    "SELECT * FROM ai_prompts WHERE workspace_id = ? ORDER BY created_at DESC",
                    (ws_id,),
                ).fetchall()
            ]
            ai_usage_logs = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM ai_usage_logs WHERE workspace_id = ? ORDER BY rowid DESC LIMIT 40",
                    (ws_id,),
                ).fetchall()
            ]
            db_settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
            settings = {**self.DEFAULT_SETTINGS, **db_settings}

        active_keys = [k for k in keys if k["status"] != "Expired"]
        expired_keys = [k for k in keys if k["status"] == "Expired"]
        connected_dbs = [d for d in databases if d["status"] == "Connected"]
        idle_dbs = [d for d in databases if d["status"] != "Connected"]
        local_projects = [p for p in projects if p["kind"] == "local"]
        cloud_projects = [p for p in projects if p["kind"] == "cloud"]
        pinned_local = [p for p in local_projects if p["pinned"]]

        categories = {
            "AI & LLM Models": sum(1 for k in active_keys if k["category"] == "AI & LLM Models"),
            "Payments & Billing": sum(1 for k in active_keys if k["category"] == "Payments & Billing"),
            "Cloud & Infrastructure": sum(1 for k in active_keys if k["category"] == "Cloud & Infrastructure"),
            "Webhooks & Services": sum(1 for k in active_keys if k["category"] == "Webhooks & Services"),
        }

        total_tokens = sum(a["tokens_used_month"] for a in ai_accounts)
        total_spend = round(sum(a["spend_usd_month"] for a in ai_accounts), 4)
        local_cnt = sum(1 for a in ai_accounts if a["kind"] == "local_agent")
        cloud_cnt = sum(1 for a in ai_accounts if a["kind"] == "cloud_account")
        global_budget = float(settings.get("global_monthly_budget_usd") or 50.0)
        global_tok_limit = int(settings.get("global_monthly_token_limit") or 5000000)
        spend_pct = round((total_spend / global_budget) * 100, 1) if global_budget > 0 else 0.0
        tok_pct = round((total_tokens / global_tok_limit) * 100, 1) if global_tok_limit > 0 else 0.0

        from backend.ai_engine import detect_subscription_clis, process_manager
        for acc in ai_accounts:
            pstat = process_manager.status(acc["id"])
            acc["process_running"] = pstat["running"]
            acc["process_pid"] = pstat["pid"]
            if pstat["running"]:
                acc["status"] = "Running"

        expired_alerts = [
            {
                "id": k["id"],
                "name": k["name"],
                "provider": k["provider"],
                "key_type": k["key_type"],
                "expires_at": k["expires_at"],
                "days_until_expiry": k["days_until_expiry"],
                "status": k["status"],
            }
            for k in keys
            if k["status"] == "Expired"
        ]
        expiring_soon_alerts = [
            {
                "id": k["id"],
                "name": k["name"],
                "provider": k["provider"],
                "key_type": k["key_type"],
                "expires_at": k["expires_at"],
                "days_until_expiry": k["days_until_expiry"],
                "status": k["status"],
            }
            for k in keys
            if k["status"] != "Expired"
            and (
                (k["days_until_expiry"] is not None and 0 <= k["days_until_expiry"] <= alert_days)
                or "expiring" in (k["status"] or "").lower()
            )
        ]

        passwords = self.list_passwords(ws_id)
        pw_strong = sum(1 for p in passwords if p["strength_label"] == "Strong")
        pw_weak = sum(1 for p in passwords if p["strength_label"] in ("Weak", "Fair"))
        pw_reused = sum(1 for p in passwords if p["reused"])
        pw_breached = sum(1 for p in passwords if int(p.get("breach_count", -1)) > 0)
        pw_totp = sum(1 for p in passwords if p["has_totp"])
        secure_notes = self.list_notes(ws_id)

        return {
            "locked": False,
            "app_version": APP_VERSION,
            "workspace": ws,
            "workspaces": workspaces,
            "kpis": {
                "keys_active": len(active_keys),
                "keys_expired": len(expired_keys),
                "dbs_connected": len(connected_dbs),
                "dbs_idle": len(idle_dbs),
                "projects_local": len(local_projects),
                "projects_cloud": len(cloud_projects),
                "projects_pinned": len(pinned_local),
                "categories": categories,
                "passwords_total": len(passwords),
                "passwords_strong": pw_strong,
                "passwords_weak": pw_weak,
                "passwords_reused": pw_reused,
                "passwords_breached": pw_breached,
                "passwords_totp": pw_totp,
                "notes_total": len(secure_notes),
            },
            "expiration_alerts": {
                "expired": expired_alerts,
                "expiring_soon": expiring_soon_alerts,
                "total_alerts": len(expired_alerts) + len(expiring_soon_alerts),
                "alert_days": alert_days,
            },
            "vault": {
                "encrypted": True,
                "locked": False,
                "password_protected": self.crypto.is_password_protected,
                "status": settings.get("sync_status", "Online"),
                "fingerprint": self.crypto.fingerprint(),
                "algorithm": self.crypto.algorithm_name(),
                "cipher_version": self.crypto.VERSION,
                "kdf_iterations": int(
                    (self.crypto._key_meta or {}).get("iterations")
                    or self.crypto.PBKDF2_ITERATIONS
                ),
                "legacy_v1_count": self.count_legacy_v1_secrets(),
                "db_path": str(self.db_path),
                "auto_lock_minutes": int(settings.get("auto_lock_minutes") or 30),
            },
            "api_keys": keys,
            "passwords": passwords,
            "secure_notes": secure_notes,
            "databases": databases,
            "projects": projects,
            "workflows": workflows,
            "activity_logs": logs,
            "ai_accounts": ai_accounts,
            "ai_projects": ai_projects,
            "ai_chats": ai_chats,
            "ai_prompts": ai_prompts,
            "ai_usage_logs": ai_usage_logs,
            "subscription_clis": detect_subscription_clis(),
            "ai_summary": {
                "total_accounts": len(ai_accounts),
                "local_agents": local_cnt,
                "cloud_accounts": cloud_cnt,
                "total_chats": len(ai_chats),
                "total_prompts": len(ai_prompts),
                "total_tokens": total_tokens,
                "total_spend_usd": total_spend,
                "global_budget_usd": global_budget,
                "global_token_limit": global_tok_limit,
                "spend_pct": spend_pct,
                "token_pct": tok_pct,
            },
            "settings": settings,
            "entitlements": get_entitlements(
                settings.get("plan_tier", "Free"),
                settings.get("enforce_tiers", "true").lower() == "true",
            ),
            "billing": self.get_billing_state(ws_id) if SUBSCRIPTIONS_ENABLED else {},
            "saved_requests": self.list_saved_requests(ws_id),
            "team_vaults": self.list_team_vaults(ws_id),
            "update_info": get_update_info(
                settings.get("last_seen_version", "1.0.0"),
                settings.get("show_update_popups", "true").lower() == "true",
            ),
        }

    def create_workspace(self, name: str, team_name: str, default_env: str = "Production") -> Dict[str, Any]:
        ws_id = new_id("ws")
        now = utc_now_iso()
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO workspaces (id, name, team_name, workspace_label, default_env, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (ws_id, name.strip(), team_name.strip() or name.strip(), "Central Workspace", default_env, now),
            )
            return dict(conn.execute("SELECT * FROM workspaces WHERE id = ?", (ws_id,)).fetchone())

    def update_workspace(self, ws_id: str, data: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT * FROM workspaces WHERE id = ?", (ws_id,)).fetchone()
            if not existing:
                raise KeyError("Workspace not found")
            name = (data.get("name") or existing["name"]).strip()
            team_name = (data.get("team_name") or existing["team_name"]).strip()
            workspace_label = (data.get("workspace_label") or existing["workspace_label"]).strip()
            default_env = data.get("default_env") or existing["default_env"]
            conn.execute(
                "UPDATE workspaces SET name=?, team_name=?, workspace_label=?, default_env=? WHERE id=?",
                (name, team_name, workspace_label, default_env, ws_id),
            )
            return dict(conn.execute("SELECT * FROM workspaces WHERE id = ?", (ws_id,)).fetchone())

    def clear_workspace_data(self, ws_id: str) -> None:
        with self._lock, self._connect() as conn:
            for tbl in ("ai_usage_logs", "ai_prompts", "ai_chats", "ai_projects", "ai_accounts", "api_keys", "passwords", "secure_notes", "databases", "projects", "workflows", "activity_logs"):
                conn.execute(f"DELETE FROM {tbl} WHERE workspace_id = ?", (ws_id,))
        self.log_activity(ws_id, "workspace", "Cleared", "Workspace Data", "All keys, passwords, notes, databases, projects, and workflows removed", "warning")

    # ------------------------------------------------------------------
    # API Keys CRUD
    # ------------------------------------------------------------------
    def _get_alert_days(self) -> int:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT value FROM settings WHERE key = 'expiry_alert_days'").fetchone()
            try:
                return max(1, int(row["value"])) if row else 14
            except ValueError:
                return 14

    def create_key(self, data: Dict[str, Any]) -> Dict[str, Any]:
        kid = new_id("key")
        now = utc_now_iso()
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        secret = (data.get("secret") or "").strip()
        if not secret:
            raise ValueError("API key secret value is required")
        name = (data.get("name") or "").strip()
        if not name:
            raise ValueError("API key name is required")
        tags = data.get("tags") or []
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        alert_days = self._get_alert_days()
        expires_at, exp_val = self._resolve_expires_at(data.get("expires_at"), data.get("expires_in_days"))
        key_type = (data.get("key_type") or "api_key").strip().lower()
        scopes = (data.get("scopes") or "").strip()
        status, _ = self._compute_expiry_fields(expires_at, data.get("status") or "Active", alert_days)

        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO api_keys (
                    id, workspace_id, name, provider, category, key_type, key_prefix, key_preview,
                    secret_encrypted, environment, tags_json, status, expires_at, expires_in_days,
                    scopes, rotated_at, rotation_count,
                    last_used_label, last_used_at, notes, sort_order, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    kid,
                    ws_id,
                    name,
                    (data.get("provider") or "custom").lower(),
                    data.get("category") or "AI & LLM Models",
                    key_type,
                    extract_prefix(secret),
                    mask_secret(secret),
                    self.crypto.encrypt(secret),
                    data.get("environment") or "Production",
                    json.dumps(tags),
                    status,
                    expires_at,
                    exp_val,
                    scopes,
                    "",
                    0,
                    "Just now",
                    now,
                    data.get("notes") or "",
                    0,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
        self.log_activity(ws_id, "api_key", "Added", name, f"{data.get('provider', 'custom')} · {key_type.upper()} · {data.get('environment', 'Production')}", "success")
        return self._row_to_key(row, alert_days=alert_days)

    def update_key(self, kid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        alert_days = self._get_alert_days()
        now = utc_now_iso()
        rotated_event: Optional[Tuple[str, str]] = None
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
            if not existing:
                raise KeyError("API key not found")
            name = (data.get("name") or existing["name"]).strip()
            provider = (data.get("provider") or existing["provider"]).lower()
            category = data.get("category") or existing["category"]
            key_type = (data.get("key_type") or existing["key_type"] or "api_key").strip().lower()
            environment = data.get("environment") or existing["environment"]
            scopes = (data["scopes"] if "scopes" in data else (existing["scopes"] or "")).strip()
            notes = data["notes"] if "notes" in data else existing["notes"]
            tags = data["tags"] if "tags" in data else json.loads(existing["tags_json"] or "[]")
            if isinstance(tags, str):
                tags = [t.strip() for t in tags.split(",") if t.strip()]

            secret_enc = existing["secret_encrypted"]
            key_prefix = existing["key_prefix"]
            key_preview = existing["key_preview"]
            rotated_at = existing["rotated_at"] or ""
            rotation_count = int(existing["rotation_count"] or 0)
            last_verified_at = existing["last_verified_at"] or ""
            last_verify_ok = existing["last_verify_ok"]
            last_verify_message = existing["last_verify_message"] or ""

            if data.get("secret"):
                sec = str(data["secret"]).strip()
                old_sec = self.crypto.decrypt(existing["secret_encrypted"])
                if sec != old_sec:
                    old_prev = existing["key_preview"]
                    new_prev = mask_secret(sec)
                    secret_enc = self.crypto.encrypt(sec)
                    key_prefix = extract_prefix(sec)
                    key_preview = new_prev
                    rotated_at = now
                    rotation_count += 1
                    last_verified_at = ""
                    last_verify_ok = None
                    last_verify_message = ""
                    conn.execute(
                        """
                        INSERT INTO key_rotation_history (id, key_id, workspace_id, old_preview, new_preview, reason, rotated_by, rotated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (new_id("rot"), kid, existing["workspace_id"], old_prev, new_prev, "Updated via Edit Key", "User", now),
                    )
                    rotated_event = (old_prev, new_prev)

            expires_at = existing["expires_at"] or ""
            exp_val = existing["expires_in_days"]
            if "expires_at" in data or "expires_in_days" in data:
                expires_at, exp_val = self._resolve_expires_at(
                    data.get("expires_at") if "expires_at" in data else "",
                    data.get("expires_in_days") if "expires_in_days" in data else None,
                )
            status, _ = self._compute_expiry_fields(expires_at, data.get("status") or existing["status"], alert_days)

            conn.execute(
                """
                UPDATE api_keys SET name=?, provider=?, category=?, key_type=?, key_prefix=?, key_preview=?,
                    secret_encrypted=?, environment=?, tags_json=?, status=?, expires_at=?, expires_in_days=?,
                    scopes=?, rotated_at=?, rotation_count=?, last_verified_at=?, last_verify_ok=?,
                    last_verify_message=?, notes=?
                WHERE id=?
                """,
                (
                    name, provider, category, key_type, key_prefix, key_preview,
                    secret_enc, environment, json.dumps(tags), status, expires_at, exp_val,
                    scopes, rotated_at, rotation_count, last_verified_at, last_verify_ok,
                    last_verify_message, notes, kid,
                ),
            )
            row = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
        if rotated_event:
            self.log_activity(existing["workspace_id"], "security", "Rotated", name, f"{rotated_event[0]} → {rotated_event[1]}", "info")
        else:
            self.log_activity(existing["workspace_id"], "api_key", "Updated", name, f"Environment: {environment} · Status: {status}", "info")
        return self._row_to_key(row, alert_days=alert_days)

    def rotate_key(self, kid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        new_secret = (data.get("new_secret") or data.get("secret") or "").strip()
        if not new_secret:
            raise ValueError("New secret value is required for rotation")
        reason = (data.get("reason") or "Manual secret rotation").strip()
        alert_days = self._get_alert_days()
        now = utc_now_iso()
        rot_id = new_id("rot")

        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
            if not existing:
                raise KeyError("API key not found")
            old_secret = self.crypto.decrypt(existing["secret_encrypted"])
            if new_secret == old_secret:
                raise ValueError("New secret must be different from the current secret")
            old_prev = existing["key_preview"]
            new_prev = mask_secret(new_secret)

            expires_at = existing["expires_at"] or ""
            exp_val = existing["expires_in_days"]
            if "expires_at" in data or "expires_in_days" in data:
                expires_at, exp_val = self._resolve_expires_at(
                    data.get("expires_at") if "expires_at" in data else "",
                    data.get("expires_in_days") if "expires_in_days" in data else None,
                )
            scopes = (data["scopes"] if "scopes" in data else (existing["scopes"] or "")).strip()
            status, _ = self._compute_expiry_fields(expires_at, "Active", alert_days)
            rot_count = int(existing["rotation_count"] or 0) + 1

            conn.execute(
                """
                INSERT INTO key_rotation_history (id, key_id, workspace_id, old_preview, new_preview, reason, rotated_by, rotated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (rot_id, kid, existing["workspace_id"], old_prev, new_prev, reason, "User", now),
            )
            conn.execute(
                """
                UPDATE api_keys SET secret_encrypted=?, key_prefix=?, key_preview=?, status=?,
                    expires_at=?, expires_in_days=?, scopes=?, rotated_at=?, rotation_count=?,
                    last_verified_at='', last_verify_ok=NULL, last_verify_message='',
                    last_used_label='Just now', last_used_at=?
                WHERE id=?
                """,
                (
                    self.crypto.encrypt(new_secret), extract_prefix(new_secret), new_prev, status,
                    expires_at, exp_val, scopes, now, rot_count, now, kid,
                ),
            )
            row = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
            rot_row = conn.execute("SELECT * FROM key_rotation_history WHERE id = ?", (rot_id,)).fetchone()

        self.log_activity(existing["workspace_id"], "security", "Rotated", existing["name"], f"{old_prev} → {new_prev} ({reason})", "success")
        return {"key": self._row_to_key(row, alert_days=alert_days), "rotation": dict(rot_row)}

    def get_key_rotations(self, kid: str) -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT id FROM api_keys WHERE id = ?", (kid,)).fetchone()
            if not existing:
                raise KeyError("API key not found")
            rows = conn.execute(
                "SELECT * FROM key_rotation_history WHERE key_id = ? ORDER BY rotated_at DESC, rowid DESC",
                (kid,),
            ).fetchall()
            return [dict(r) for r in rows]

    def delete_key(self, kid: str) -> None:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT workspace_id, name FROM api_keys WHERE id = ?", (kid,)).fetchone()
            if not existing:
                raise KeyError("API key not found")
            conn.execute("DELETE FROM api_keys WHERE id = ?", (kid,))
        self.log_activity(existing["workspace_id"], "api_key", "Deleted", existing["name"], "Removed from encrypted vault", "warning")

    def reveal_key(self, kid: str) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
            if not row:
                raise KeyError("API key not found")
            secret = self.crypto.decrypt(row["secret_encrypted"])
            conn.execute("UPDATE api_keys SET last_used_label = ?, last_used_at = ? WHERE id = ?", ("Just now", utc_now_iso(), kid))
        self.log_activity(row["workspace_id"], "security", "Revealed", row["name"], "Decrypted secret viewed in manager", "info")
        return {"id": kid, "name": row["name"], "secret": secret, "key_preview": row["key_preview"]}

    def test_key(self, kid: str) -> Dict[str, Any]:
        alert_days = self._get_alert_days()
        now = utc_now_iso()
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
            if not row:
                raise KeyError("API key not found")
            secret = self.crypto.decrypt(row["secret_encrypted"])

        res = verify_api_key(row["provider"], secret)
        with self._lock, self._connect() as conn:
            scopes_val = (row["scopes"] or "").strip()
            if not scopes_val and res.get("detected_scopes"):
                scopes_val = res["detected_scopes"]
            expires_at_val = (row["expires_at"] or "").strip()
            exp_days_val = row["expires_in_days"]
            if not expires_at_val and res.get("detected_expires_at"):
                expires_at_val, exp_days_val = self._resolve_expires_at(res["detected_expires_at"], None)
            new_status, _ = self._compute_expiry_fields(expires_at_val, row["status"], alert_days)
            conn.execute(
                """
                UPDATE api_keys SET last_used_label='Just now', last_used_at=?,
                    last_verified_at=?, last_verify_ok=?, last_verify_message=?,
                    scopes=?, expires_at=?, expires_in_days=?, status=?
                WHERE id=?
                """,
                (
                    now, now, 1 if res["ok"] else 0, res["message"],
                    scopes_val, expires_at_val, exp_days_val, new_status, kid,
                ),
            )
            updated_row = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()

        log_status = "success" if res["ok"] else "warning"
        self.log_activity(row["workspace_id"], "api_key", f"Verified ({res['mode']})", row["name"], res["message"], log_status)
        return {**res, "key": self._row_to_key(updated_row, alert_days=alert_days)}

    def export_env(self, project_id: Optional[str] = None) -> str:
        with self._lock, self._connect() as conn:
            if project_id:
                proj = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
                if not proj:
                    raise KeyError("Project not found")
                linked_ids = json.loads(proj["linked_key_ids_json"] or "[]")
                linked_dbs = json.loads(proj["linked_db_ids_json"] or "[]")
                lines = [f"# Acme AI Studio .env export for project: {proj['name']}", f"# Generated: {utc_now_iso()}", ""]
                for kid in linked_ids:
                    kr = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
                    if kr:
                        var = self._env_var_name(kr["name"])
                        val = self.crypto.decrypt(kr["secret_encrypted"])
                        lines.append(f"{var}={val}")
                for did in linked_dbs:
                    dr = conn.execute("SELECT * FROM databases WHERE id = ?", (did,)).fetchone()
                    if dr:
                        var = self._env_var_name(dr["name"] + "_URL")
                        lines.append(f"{var}={self._connection_uri(dr)}")
                return "\n".join(lines) + "\n"

            keys = conn.execute("SELECT * FROM api_keys WHERE status != 'Expired' ORDER BY sort_order ASC").fetchall()
            lines = ["# Acme AI Studio active API keys export", f"# Generated: {utc_now_iso()}", ""]
            for kr in keys:
                var = self._env_var_name(kr["name"])
                val = self.crypto.decrypt(kr["secret_encrypted"])
                lines.append(f"{var}={val}")
            return "\n".join(lines) + "\n"

    def import_env(self, env_text: str, environment: str = "Development", workspace_id: str = "ws_acme_studio") -> List[Dict[str, Any]]:
        created = []
        for raw_line in (env_text or "").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if not k or not v:
                continue
            provider = "custom"
            cat = "Webhooks & Services"
            lk = k.lower()
            lv = v.lower()
            if "openai" in lk or lv.startswith("sk-proj-"):
                provider, cat = "openai", "AI & LLM Models"
            elif "anthropic" in lk or "claude" in lk or lv.startswith("sk-ant-"):
                provider, cat = "anthropic", "AI & LLM Models"
            elif "pinecone" in lk:
                provider, cat = "pinecone", "AI & LLM Models"
            elif "stripe" in lk:
                provider, cat = "stripe", "Payments & Billing"
            elif "aws" in lk or v.startswith("AKIA"):
                provider, cat = "aws", "Cloud & Infrastructure"
            elif "supabase" in lk:
                provider, cat = "supabase", "Cloud & Infrastructure"
            elif "github" in lk or v.startswith("ghp_"):
                provider, cat = "github", "Webhooks & Services"
            elif "gemini" in lk or "google" in lk or v.startswith("AIza"):
                provider, cat = "google", "AI & LLM Models"
            pretty_name = k.replace("_", " ").title()
            created.append(
                self.create_key(
                    {
                        "workspace_id": workspace_id,
                        "name": pretty_name,
                        "provider": provider,
                        "category": cat,
                        "secret": v,
                        "environment": environment,
                        "tags": ["Imported"],
                    }
                )
            )
        return created

    @staticmethod
    def _env_var_name(name: str) -> str:
        clean = "".join(ch if ch.isalnum() else "_" for ch in name.upper()).strip("_")
        while "__" in clean:
            clean = clean.replace("__", "_")
        return clean or "DEVFLOW_SECRET"

    def _connection_uri(self, dr: sqlite3.Row) -> str:
        engine = dr["engine"]
        if engine == "sqlite":
            return f"sqlite:///{dr['file_path']}"
        pwd = self.crypto.decrypt(dr["password_encrypted"]) if dr["password_encrypted"] else "password"
        user = dr["username"] or "user"
        host = dr["host"] or "localhost"
        port = dr["port"] or 5432
        dbn = dr["db_name"] or ""
        return f"{engine}://{user}:{pwd}@{host}:{port}/{dbn}"

    # ------------------------------------------------------------------
    # Databases CRUD
    # ------------------------------------------------------------------
    def get_database(self, did: str, include_schema: bool = True) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM databases WHERE id = ?", (did,)).fetchone()
            if not row:
                raise KeyError("Database not found")
            return self._row_to_db(row, include_schema=include_schema)

    def create_database(self, data: Dict[str, Any]) -> Dict[str, Any]:
        did = new_id("db")
        now = utc_now_iso()
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        name = (data.get("name") or "").strip()
        if not name:
            raise ValueError("Database name is required")
        engine = (data.get("engine") or "postgres").lower()
        default_ports = {"postgres": 5432, "mongodb": 27017, "redis": 6379, "mysql": 3306, "sqlite": 0}
        port = int(data.get("port") or default_ports.get(engine, 5432))
        tags = data.get("tags") or [engine.upper()]
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        pwd = data.get("password") or ""
        default_schema = {
            "tables": {
                "sample_records": {
                    "row_count": 2,
                    "columns": [
                        {"name": "id", "type": "INTEGER", "pk": True},
                        {"name": "label", "type": "TEXT", "pk": False},
                        {"name": "updated_at", "type": "TEXT", "pk": False},
                    ],
                    "rows": [
                        {"id": 1, "label": "Initial record", "updated_at": now[:10]},
                        {"id": 2, "label": "Health check entry", "updated_at": now[:10]},
                    ],
                }
            }
        }
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO databases (
                    id, workspace_id, name, engine, host, port, db_name, username,
                    password_encrypted, file_path, environment, status, health_label,
                    latency_ms, metric_label, ssl_enabled, pinned_sidebar, tags_json,
                    schema_json, notes, sort_order, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    did,
                    ws_id,
                    name,
                    engine,
                    data.get("host") or ("localhost" if engine == "sqlite" else ""),
                    port,
                    data.get("db_name") or name,
                    data.get("username") or "",
                    self.crypto.encrypt(pwd) if pwd else "",
                    data.get("file_path") or "",
                    data.get("environment") or "Production",
                    data.get("status") or "Connected",
                    "Local" if engine == "sqlite" else "Healthy",
                    int(data.get("latency_ms") or (2 if engine == "sqlite" else 28)),
                    data.get("metric_label") or ("Local DB" if engine == "sqlite" else "0 rows"),
                    1 if data.get("ssl_enabled", True) else 0,
                    1 if data.get("pinned_sidebar", True) else 0,
                    json.dumps(tags),
                    json.dumps(default_schema),
                    data.get("notes") or "",
                    50,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM databases WHERE id = ?", (did,)).fetchone()
        self.log_activity(ws_id, "database", "Connected", name, f"{engine.upper()} · {data.get('environment', 'Production')}", "success")
        return self._row_to_db(row)

    def update_database(self, did: str, data: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT * FROM databases WHERE id = ?", (did,)).fetchone()
            if not existing:
                raise KeyError("Database not found")
            name = (data.get("name") or existing["name"]).strip()
            engine = (data.get("engine") or existing["engine"]).lower()
            host = data["host"] if "host" in data else existing["host"]
            port = int(data["port"]) if "port" in data and data["port"] not in (None, "") else existing["port"]
            db_name = data["db_name"] if "db_name" in data else existing["db_name"]
            username = data["username"] if "username" in data else existing["username"]
            file_path = data["file_path"] if "file_path" in data else existing["file_path"]
            env = data.get("environment") or existing["environment"]
            status = data.get("status") or existing["status"]
            health = data.get("health_label") or existing["health_label"]
            latency = int(data["latency_ms"]) if "latency_ms" in data else existing["latency_ms"]
            metric = data["metric_label"] if "metric_label" in data else existing["metric_label"]
            ssl = (1 if data["ssl_enabled"] else 0) if "ssl_enabled" in data else existing["ssl_enabled"]
            notes = data["notes"] if "notes" in data else existing["notes"]
            tags = data["tags"] if "tags" in data else json.loads(existing["tags_json"] or "[]")
            if isinstance(tags, str):
                tags = [t.strip() for t in tags.split(",") if t.strip()]
            pwd_enc = existing["password_encrypted"]
            if data.get("password"):
                pwd_enc = self.crypto.encrypt(str(data["password"]))
            schema_json = json.dumps(data["schema"]) if "schema" in data else existing["schema_json"]
            conn.execute(
                """
                UPDATE databases SET name=?, engine=?, host=?, port=?, db_name=?, username=?,
                    password_encrypted=?, file_path=?, environment=?, status=?, health_label=?,
                    latency_ms=?, metric_label=?, ssl_enabled=?, tags_json=?, schema_json=?, notes=?
                WHERE id=?
                """,
                (name, engine, host, port, db_name, username, pwd_enc, file_path, env, status, health, latency, metric, ssl, json.dumps(tags), schema_json, notes, did),
            )
            row = conn.execute("SELECT * FROM databases WHERE id = ?", (did,)).fetchone()
        self.log_activity(existing["workspace_id"], "database", "Updated", name, f"{engine.upper()} · {status}", "info")
        return self._row_to_db(row)

    def delete_database(self, did: str) -> None:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT workspace_id, name FROM databases WHERE id = ?", (did,)).fetchone()
            if not existing:
                raise KeyError("Database not found")
            conn.execute("DELETE FROM databases WHERE id = ?", (did,))
        self.log_activity(existing["workspace_id"], "database", "Removed", existing["name"], "Disconnected database record", "warning")

    # ------------------------------------------------------------------
    # Projects & Cloud Storage CRUD
    # ------------------------------------------------------------------
    def get_project(self, pid: str) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM projects WHERE id = ?", (pid,)).fetchone()
            if not row:
                raise KeyError("Project not found")
            return self._row_to_project(row)

    def create_project(self, data: Dict[str, Any]) -> Dict[str, Any]:
        pid = new_id("cloud" if data.get("kind") == "cloud" else "proj")
        now = utc_now_iso()
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        name = (data.get("name") or "").strip()
        if not name:
            raise ValueError("Project or bucket name is required")
        kind = "cloud" if data.get("kind") == "cloud" else "local"
        tags = data.get("tags") or []
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO projects (
                    id, workspace_id, name, kind, provider, path_or_bucket, region,
                    badge_label, pinned, linked_db_ids_json, linked_key_ids_json,
                    linked_cloud_id, tags_json, notes, sort_order, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    pid,
                    ws_id,
                    name,
                    kind,
                    data.get("provider") or ("aws-s3" if kind == "cloud" else "local"),
                    data.get("path_or_bucket") or "",
                    data.get("region") or "",
                    data.get("badge_label") or ("local" if kind == "local" else ""),
                    1 if data.get("pinned", True) else 0,
                    json.dumps(data.get("linked_db_ids") or []),
                    json.dumps(data.get("linked_key_ids") or []),
                    data.get("linked_cloud_id") or "",
                    json.dumps(tags),
                    data.get("notes") or "",
                    50,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM projects WHERE id = ?", (pid,)).fetchone()
        self.log_activity(ws_id, "project", "Mounted" if kind == "cloud" else "Linked", name, data.get("path_or_bucket") or "", "success")
        return self._row_to_project(row)

    def update_project(self, pid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT * FROM projects WHERE id = ?", (pid,)).fetchone()
            if not existing:
                raise KeyError("Project not found")
            name = (data.get("name") or existing["name"]).strip()
            pob = data["path_or_bucket"] if "path_or_bucket" in data else existing["path_or_bucket"]
            region = data["region"] if "region" in data else existing["region"]
            provider = data.get("provider") or existing["provider"]
            pinned = (1 if data["pinned"] else 0) if "pinned" in data else existing["pinned"]
            ldbs = data["linked_db_ids"] if "linked_db_ids" in data else json.loads(existing["linked_db_ids_json"] or "[]")
            lkeys = data["linked_key_ids"] if "linked_key_ids" in data else json.loads(existing["linked_key_ids_json"] or "[]")
            lcloud = data["linked_cloud_id"] if "linked_cloud_id" in data else existing["linked_cloud_id"]
            notes = data["notes"] if "notes" in data else existing["notes"]
            tags = data["tags"] if "tags" in data else json.loads(existing["tags_json"] or "[]")
            if isinstance(tags, str):
                tags = [t.strip() for t in tags.split(",") if t.strip()]
            conn.execute(
                """
                UPDATE projects SET name=?, provider=?, path_or_bucket=?, region=?, pinned=?,
                    linked_db_ids_json=?, linked_key_ids_json=?, linked_cloud_id=?, tags_json=?, notes=?
                WHERE id=?
                """,
                (name, provider, pob, region, pinned, json.dumps(ldbs), json.dumps(lkeys), lcloud, json.dumps(tags), notes, pid),
            )
            row = conn.execute("SELECT * FROM projects WHERE id = ?", (pid,)).fetchone()
        self.log_activity(existing["workspace_id"], "project", "Updated", name, "Updated resource links & metadata", "info")
        return self._row_to_project(row)

    def delete_project(self, pid: str) -> None:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT workspace_id, name FROM projects WHERE id = ?", (pid,)).fetchone()
            if not existing:
                raise KeyError("Project not found")
            conn.execute("DELETE FROM projects WHERE id = ?", (pid,))
        self.log_activity(existing["workspace_id"], "project", "Unlinked", existing["name"], "Removed from workspace", "warning")

    # ------------------------------------------------------------------
    # PRO+ Interactive Local & Cloud Storage File Manager / Editor
    # ------------------------------------------------------------------
    def _virtual_cloud_list(self, proj: Dict[str, Any], subpath: str = "") -> Dict[str, Any]:
        from backend import storage_editor as se
        prefix = se.normalize_rel_path(subpath)
        prefix_slash = f"{prefix}/" if prefix else ""
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT rel_path, is_dir, size_bytes, updated_at FROM cloud_objects WHERE project_id = ? ORDER BY is_dir DESC, rel_path ASC",
                (proj["id"],),
            ).fetchall()
        seen_dirs: set[str] = set()
        entries: List[Dict[str, Any]] = []
        for r in rows:
            rp = se.normalize_rel_path(r["rel_path"])
            if not rp:
                continue
            if prefix_slash:
                if not rp.startswith(prefix_slash):
                    continue
                rem = rp[len(prefix_slash):]
            else:
                rem = rp
            if not rem:
                continue
            if "/" in rem:
                dname = rem.split("/", 1)[0]
                drel = f"{prefix_slash}{dname}"
                if drel not in seen_dirs:
                    seen_dirs.add(drel)
                    entries.append({"name": dname, "rel_path": drel, "is_dir": True, "size": 0, "modified": r["updated_at"] or ""})
            elif int(r["is_dir"] or 0):
                if rp not in seen_dirs:
                    seen_dirs.add(rp)
                    entries.append({"name": rem, "rel_path": rp, "is_dir": True, "size": 0, "modified": r["updated_at"] or ""})
            else:
                entries.append({"name": rem, "rel_path": rp, "is_dir": False, "size": int(r["size_bytes"] or 0), "modified": r["updated_at"] or ""})
        entries.sort(key=lambda x: (not x["is_dir"], x["name"].lower()))
        return {
            "exists": True,
            "path": proj["path_or_bucket"] or proj["name"],
            "subpath": prefix,
            "is_cloud": True,
            "mode": "cloud_workspace",
            "entries": entries,
            "note": f"Synced Cloud Bucket Workspace ({proj['provider']} · link an S3/R2/Supabase API key for live remote bucket sync)",
        }

    def list_project_storage(self, pid: str, subpath: str = "") -> Dict[str, Any]:
        from backend import storage_editor as se
        proj = self.get_project(pid)
        if proj["kind"] != "cloud":
            return se.list_local_dir(proj["path_or_bucket"], subpath)
        driver, cfg = se.resolve_live_cloud_driver(self, proj)
        if driver == "live_s3" and cfg:
            return se.s3_list_objects(cfg, subpath)
        if driver == "live_supabase" and cfg:
            return se.supabase_list_objects(cfg, subpath)
        return self._virtual_cloud_list(proj, subpath)

    def read_project_file(self, pid: str, rel_path: str) -> Dict[str, Any]:
        from backend import storage_editor as se
        proj = self.get_project(pid)
        rel = se.normalize_rel_path(rel_path)
        if not rel:
            raise ValueError("File path is required.")
        if proj["kind"] != "cloud":
            return se.read_local_file(proj["path_or_bucket"], rel)
        driver, cfg = se.resolve_live_cloud_driver(self, proj)
        if driver == "live_s3" and cfg:
            return se.s3_read_object(cfg, rel)
        if driver == "live_supabase" and cfg:
            return se.supabase_read_object(cfg, rel)
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT rel_path, content_text, size_bytes, updated_at FROM cloud_objects WHERE project_id = ? AND rel_path = ? AND is_dir = 0",
                (pid, rel),
            ).fetchone()
        if not row:
            raise KeyError(f"Cloud object not found: {rel}")
        return {
            "rel_path": row["rel_path"],
            "content": row["content_text"] or "",
            "size": int(row["size_bytes"] or 0),
            "is_binary": False,
            "truncated": False,
            "modified": row["updated_at"] or "",
            "mode": "cloud_workspace",
        }

    def write_project_file(self, pid: str, rel_path: str, content: str) -> Dict[str, Any]:
        from backend import storage_editor as se
        proj = self.get_project(pid)
        rel = se.normalize_rel_path(rel_path)
        if not rel:
            raise ValueError("File path is required.")
        text = content if content is not None else ""
        data = text.encode("utf-8")
        if proj["kind"] != "cloud":
            res = se.write_local_file(proj["path_or_bucket"], rel, text)
        else:
            driver, cfg = se.resolve_live_cloud_driver(self, proj)
            if driver == "live_s3" and cfg:
                res = se.s3_put_object(cfg, rel, data)
            elif driver == "live_supabase" and cfg:
                res = se.supabase_put_object(cfg, rel, data)
            else:
                now = utc_now_iso()
                with self._lock, self._connect() as conn:
                    conn.execute(
                        """
                        INSERT INTO cloud_objects (id, project_id, workspace_id, rel_path, is_dir, content_text, size_bytes, content_type, updated_at, created_at)
                        VALUES (?, ?, ?, ?, 0, ?, ?, 'text/plain', ?, ?)
                        ON CONFLICT(project_id, rel_path) DO UPDATE SET
                            is_dir = 0, content_text = excluded.content_text, size_bytes = excluded.size_bytes, updated_at = excluded.updated_at
                        """,
                        (new_id("cobj"), pid, proj["workspace_id"], rel, text, len(data), now, now),
                    )
                res = {"ok": True, "rel_path": rel, "size": len(data), "mode": "cloud_workspace"}
        self.log_activity(proj["workspace_id"], "storage", "Saved File", f"{proj['name']}/{rel}", f"{res['size']} bytes ({res['mode']})", "success")
        return res

    def upload_project_file(self, pid: str, rel_path: str, content_base64: str) -> Dict[str, Any]:
        import base64 as _b64
        from backend import storage_editor as se
        proj = self.get_project(pid)
        rel = se.normalize_rel_path(rel_path)
        if not rel:
            raise ValueError("Upload path is required.")
        try:
            raw = _b64.b64decode(content_base64 or "", validate=False)
        except Exception as exc:
            raise ValueError("Invalid base64 upload payload.") from exc
        if len(raw) > se.MAX_UPLOAD_BYTES:
            raise ValueError("File exceeds 10 MB upload limit.")
        if proj["kind"] != "cloud":
            res = se.upload_local_file(proj["path_or_bucket"], rel, raw)
        else:
            driver, cfg = se.resolve_live_cloud_driver(self, proj)
            if driver == "live_s3" and cfg:
                res = se.s3_put_object(cfg, rel, raw)
            elif driver == "live_supabase" and cfg:
                res = se.supabase_put_object(cfg, rel, raw)
            else:
                if se._is_probably_binary(raw):
                    raise ValueError("Binary uploads to Cloud Bucket require linking a live S3/R2 or Supabase API key (text/JSON/YAML supported in Synced Workspace).")
                return self.write_project_file(pid, rel, raw.decode("utf-8", errors="replace"))
        self.log_activity(proj["workspace_id"], "storage", "Uploaded", f"{proj['name']}/{rel}", f"{len(raw)} bytes ({res['mode']})", "success")
        return res

    def mkdir_project_storage(self, pid: str, rel_path: str) -> Dict[str, Any]:
        from backend import storage_editor as se
        proj = self.get_project(pid)
        rel = se.normalize_rel_path(rel_path)
        if not rel:
            raise ValueError("Folder path is required.")
        if proj["kind"] != "cloud":
            res = se.mkdir_local(proj["path_or_bucket"], rel)
        else:
            driver, cfg = se.resolve_live_cloud_driver(self, proj)
            if driver == "live_s3" and cfg:
                res = se.s3_put_object(cfg, f"{rel}/", b"")
            elif driver == "live_supabase" and cfg:
                res = se.supabase_put_object(cfg, f"{rel}/.emptyFolderPlaceholder", b"")
            else:
                now = utc_now_iso()
                with self._lock, self._connect() as conn:
                    conn.execute(
                        """
                        INSERT INTO cloud_objects (id, project_id, workspace_id, rel_path, is_dir, content_text, size_bytes, content_type, updated_at, created_at)
                        VALUES (?, ?, ?, ?, 1, '', 0, 'inode/directory', ?, ?)
                        ON CONFLICT(project_id, rel_path) DO NOTHING
                        """,
                        (new_id("cobj"), pid, proj["workspace_id"], rel, now, now),
                    )
                res = {"ok": True, "rel_path": rel, "mode": "cloud_workspace"}
        self.log_activity(proj["workspace_id"], "storage", "Created Folder", f"{proj['name']}/{rel}", res["mode"], "success")
        return res

    def rename_project_storage(self, pid: str, old_path: str, new_path: str) -> Dict[str, Any]:
        from backend import storage_editor as se
        proj = self.get_project(pid)
        orel = se.normalize_rel_path(old_path)
        nrel = se.normalize_rel_path(new_path)
        if not orel or not nrel:
            raise ValueError("Both old_path and new_path are required.")
        if proj["kind"] != "cloud":
            res = se.rename_local(proj["path_or_bucket"], orel, nrel)
        else:
            driver, cfg = se.resolve_live_cloud_driver(self, proj)
            if driver == "live_s3" and cfg:
                res = se.s3_rename_object(cfg, orel, nrel)
            elif driver == "live_supabase" and cfg:
                existing = se.supabase_read_object(cfg, orel)
                se.supabase_put_object(cfg, nrel, (existing["content"] or "").encode("utf-8"))
                se.supabase_delete_object(cfg, orel)
                res = {"ok": True, "old_path": orel, "new_path": nrel, "mode": "live_supabase"}
            else:
                now = utc_now_iso()
                with self._lock, self._connect() as conn:
                    rows = conn.execute(
                        "SELECT id, rel_path FROM cloud_objects WHERE project_id = ? AND (rel_path = ? OR rel_path LIKE ?)",
                        (pid, orel, f"{orel}/%"),
                    ).fetchall()
                    if not rows:
                        raise KeyError(f"Cloud item not found: {orel}")
                    for r in rows:
                        updated = nrel + r["rel_path"][len(orel):]
                        conn.execute("UPDATE cloud_objects SET rel_path = ?, updated_at = ? WHERE id = ?", (updated, now, r["id"]))
                res = {"ok": True, "old_path": orel, "new_path": nrel, "mode": "cloud_workspace"}
        self.log_activity(proj["workspace_id"], "storage", "Renamed", f"{proj['name']}/{orel}", f"→ {nrel}", "info")
        return res

    def delete_project_storage(self, pid: str, rel_path: str) -> Dict[str, Any]:
        from backend import storage_editor as se
        proj = self.get_project(pid)
        rel = se.normalize_rel_path(rel_path)
        if not rel:
            raise ValueError("Path is required.")
        if proj["kind"] != "cloud":
            res = se.delete_local(proj["path_or_bucket"], rel)
        else:
            driver, cfg = se.resolve_live_cloud_driver(self, proj)
            if driver == "live_s3" and cfg:
                res = se.s3_delete_object(cfg, rel)
            elif driver == "live_supabase" and cfg:
                res = se.supabase_delete_object(cfg, rel)
            else:
                with self._lock, self._connect() as conn:
                    cur = conn.execute(
                        "DELETE FROM cloud_objects WHERE project_id = ? AND (rel_path = ? OR rel_path LIKE ?)",
                        (pid, rel, f"{rel}/%"),
                    )
                    if cur.rowcount == 0:
                        raise KeyError(f"Cloud item not found: {rel}")
                res = {"ok": True, "rel_path": rel, "mode": "cloud_workspace"}
        self.log_activity(proj["workspace_id"], "storage", "Deleted", f"{proj['name']}/{rel}", res["mode"], "warning")
        return res

    # ------------------------------------------------------------------
    # Workflows CRUD
    # ------------------------------------------------------------------
    def create_workflow(self, data: Dict[str, Any]) -> Dict[str, Any]:
        wid = new_id("wf")
        now = utc_now_iso()
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        name = (data.get("name") or "").strip()
        if not name:
            raise ValueError("Workflow name is required")
        steps = data.get("steps") or []
        if isinstance(steps, str):
            steps = [s.strip() for s in steps.splitlines() if s.strip()]
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO workflows (
                    id, workspace_id, name, description, trigger_type, schedule, status,
                    last_run_at, last_run_status, steps_json, linked_project_id,
                    linked_key_ids_json, linked_db_ids_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    wid,
                    ws_id,
                    name,
                    data.get("description") or "",
                    data.get("trigger_type") or "Manual",
                    data.get("schedule") or "On demand",
                    data.get("status") or "Active",
                    "Never",
                    "Idle",
                    json.dumps(steps),
                    data.get("linked_project_id") or "",
                    json.dumps(data.get("linked_key_ids") or []),
                    json.dumps(data.get("linked_db_ids") or []),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM workflows WHERE id = ?", (wid,)).fetchone()
        self.log_activity(ws_id, "workflow", "Created", name, f"Trigger: {data.get('trigger_type', 'Manual')}", "success")
        return self._row_to_workflow(row)

    def update_workflow(self, wid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT * FROM workflows WHERE id = ?", (wid,)).fetchone()
            if not existing:
                raise KeyError("Workflow not found")
            name = (data.get("name") or existing["name"]).strip()
            desc = data["description"] if "description" in data else existing["description"]
            status = data.get("status") or existing["status"]
            trig = data.get("trigger_type") or existing["trigger_type"]
            sched = data["schedule"] if "schedule" in data else existing["schedule"]
            steps = data["steps"] if "steps" in data else json.loads(existing["steps_json"] or "[]")
            if isinstance(steps, str):
                steps = [s.strip() for s in steps.splitlines() if s.strip()]
            linked_pid = data["linked_project_id"] if "linked_project_id" in data else existing["linked_project_id"]
            linked_keys = (
                data["linked_key_ids"]
                if "linked_key_ids" in data
                else json.loads(existing["linked_key_ids_json"] or "[]")
            )
            conn.execute(
                "UPDATE workflows SET name=?, description=?, trigger_type=?, schedule=?, status=?, steps_json=?, linked_project_id=?, linked_key_ids_json=? WHERE id=?",
                (name, desc, trig, sched, status, json.dumps(steps), linked_pid or "", json.dumps(linked_keys), wid),
            )
            row = conn.execute("SELECT * FROM workflows WHERE id = ?", (wid,)).fetchone()
        return self._row_to_workflow(row)

    def delete_workflow(self, wid: str) -> None:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT workspace_id, name FROM workflows WHERE id = ?", (wid,)).fetchone()
            if not existing:
                raise KeyError("Workflow not found")
            conn.execute("DELETE FROM workflows WHERE id = ?", (wid,))
        self.log_activity(existing["workspace_id"], "workflow", "Deleted", existing["name"], "", "warning")

    def run_workflow(self, wid: str) -> Dict[str, Any]:
        from backend.workflows_engine import execute_workflow

        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM workflows WHERE id = ?", (wid,)).fetchone()
            if not row:
                raise KeyError("Workflow not found")
        result = execute_workflow(self, row)
        now_label = utc_now_iso()[:16].replace("T", " ") + " UTC"
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE workflows SET last_run_at=?, last_run_status=?, last_run_logs_json=?, last_run_duration_ms=?, status='Active' WHERE id=?",
                (now_label, result["status"], json.dumps(result["logs"]), int(result["duration_ms"]), wid),
            )
            updated = conn.execute("SELECT * FROM workflows WHERE id = ?", (wid,)).fetchone()
        log_level = "success" if result["status"] == "Success" else ("warning" if result["status"] == "Partial" else "error")
        self.log_activity(row["workspace_id"], "workflow", f"Executed ({result['status']})", row["name"], result["summary"], log_level)
        out = self._row_to_workflow(updated)
        out["run_result"] = result
        return out

    # ------------------------------------------------------------------
    # Settings & Backup
    # ------------------------------------------------------------------
    def update_settings(self, values: Dict[str, Any]) -> Dict[str, str]:
        with self._lock, self._connect() as conn:
            for k, v in values.items():
                conn.execute(
                    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (str(k), str(v)),
                )
            if "default_env" in values:
                conn.execute("UPDATE workspaces SET default_env = ?", (str(values["default_env"]),))
            return {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}

    def export_backup(self) -> Dict[str, Any]:
        data = self.get_bootstrap()
        data["exported_at"] = utc_now_iso()
        data["note"] = "Secrets are omitted from unencrypted JSON backups. Use Encrypted Vault Backup (.acmevault) to include secrets safely."
        return data

    def has_user_data(self) -> bool:
        with self._lock, self._connect() as conn:
            for tbl in ("api_keys", "passwords", "secure_notes", "databases", "projects", "workflows", "ai_accounts", "ai_chats"):
                if conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0] > 0:
                    return True
        return False

    def export_full_snapshot(self) -> Dict[str, Any]:
        """Export ALL 14 workspace tables (with decrypted secrets) for E2EE sync or .acmevault backup."""
        if self.crypto.is_locked:
            raise VaultLockedError("Vault is locked. Unlock before exporting.")
        with self._lock, self._connect() as conn:
            workspaces = [dict(r) for r in conn.execute("SELECT * FROM workspaces").fetchall()]
            api_keys = []
            for r in conn.execute("SELECT * FROM api_keys").fetchall():
                item = dict(r)
                item["secret_plain"] = self.crypto.decrypt(item.pop("secret_encrypted", ""))
                api_keys.append(item)
            passwords = []
            for r in conn.execute("SELECT * FROM passwords").fetchall():
                item = dict(r)
                enc_pw = item.pop("password_encrypted", "")
                enc_totp = item.pop("totp_secret_encrypted", "")
                item["password_plain"] = self.crypto.decrypt(enc_pw) if enc_pw else ""
                item["totp_secret_plain"] = self.crypto.decrypt(enc_totp) if enc_totp else ""
                passwords.append(item)
            secure_notes = []
            for r in conn.execute("SELECT * FROM secure_notes").fetchall():
                item = dict(r)
                enc_c = item.pop("content_encrypted", "")
                item["content_plain"] = self.crypto.decrypt(enc_c) if enc_c else ""
                secure_notes.append(item)
            rotations = [dict(r) for r in conn.execute("SELECT * FROM key_rotation_history").fetchall()]
            databases = []
            for r in conn.execute("SELECT * FROM databases").fetchall():
                item = dict(r)
                enc_pw = item.pop("password_encrypted", "")
                item["password_plain"] = self.crypto.decrypt(enc_pw) if enc_pw else ""
                databases.append(item)
            projects = [dict(r) for r in conn.execute("SELECT * FROM projects").fetchall()]
            cloud_objects = [dict(r) for r in conn.execute("SELECT * FROM cloud_objects").fetchall()]
            workflows = [dict(r) for r in conn.execute("SELECT * FROM workflows").fetchall()]
            ai_accounts = []
            for r in conn.execute("SELECT * FROM ai_accounts").fetchall():
                item = dict(r)
                enc_k = item.pop("api_key_encrypted", "")
                item["api_key_plain"] = self.crypto.decrypt(enc_k) if enc_k else ""
                ai_accounts.append(item)
            ai_projects = [dict(r) for r in conn.execute("SELECT * FROM ai_projects").fetchall()]
            ai_chats = [dict(r) for r in conn.execute("SELECT * FROM ai_chats").fetchall()]
            ai_messages = [dict(r) for r in conn.execute("SELECT * FROM ai_messages").fetchall()]
            ai_prompts = [dict(r) for r in conn.execute("SELECT * FROM ai_prompts").fetchall()]
            ai_usage_logs = [dict(r) for r in conn.execute("SELECT * FROM ai_usage_logs").fetchall()]
            activity_logs = [
                dict(r)
                for r in conn.execute("SELECT * FROM activity_logs ORDER BY rowid DESC LIMIT 100").fetchall()
            ]
            activity_logs.reverse()
            settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}

        return {
            "snapshot_version": 4,
            "workspaces": workspaces,
            "api_keys": api_keys,
            "passwords": passwords,
            "secure_notes": secure_notes,
            "key_rotation_history": rotations,
            "databases": databases,
            "projects": projects,
            "cloud_objects": cloud_objects,
            "workflows": workflows,
            "ai_accounts": ai_accounts,
            "ai_projects": ai_projects,
            "ai_chats": ai_chats,
            "ai_messages": ai_messages,
            "ai_prompts": ai_prompts,
            "ai_usage_logs": ai_usage_logs,
            "activity_logs": activity_logs,
            "settings": settings,
        }

    def apply_full_snapshot(self, payload: Dict[str, Any], mode: str = "replace") -> Dict[str, int]:
        """Apply a full 14-table snapshot, re-encrypting all secrets with the local vault key."""
        if self.crypto.is_locked:
            raise VaultLockedError("Vault is locked. Unlock before applying snapshot.")
        mode_clean = "replace" if str(mode).lower() == "replace" else "merge"
        now = utc_now_iso()

        with self._lock, self._connect() as conn:
            workspaces = payload.get("workspaces") or []
            if mode_clean == "replace":
                for tbl in (
                    "ai_messages", "ai_chats", "ai_usage_logs", "ai_prompts",
                    "ai_projects", "ai_accounts", "key_rotation_history",
                    "api_keys", "passwords", "secure_notes", "databases", "projects", "workflows", "activity_logs",
                ):
                    conn.execute(f"DELETE FROM {tbl}")
            for w in workspaces:
                conn.execute(
                    """
                    INSERT INTO workspaces (id, name, team_name, workspace_label, default_env, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name,
                        team_name = excluded.team_name,
                        workspace_label = excluded.workspace_label,
                        default_env = excluded.default_env
                    """,
                    (
                        w["id"], w["name"], w.get("team_name", w["name"]),
                        w.get("workspace_label", "Central Workspace"),
                        w.get("default_env", "Production"), w.get("created_at", now),
                    ),
                )
            default_ws = conn.execute("SELECT id FROM workspaces ORDER BY created_at ASC LIMIT 1").fetchone()
            fallback_ws_id = default_ws["id"] if default_ws else "ws_acme_studio"

            api_keys = payload.get("api_keys") or []
            for k in api_keys:
                sec = str(k.get("secret_plain") or "")
                conn.execute(
                    """
                    INSERT INTO api_keys (
                        id, workspace_id, name, provider, category, key_type, key_prefix, key_preview,
                        secret_encrypted, environment, tags_json, status, expires_at, expires_in_days,
                        scopes, rotated_at, rotation_count, last_verified_at, last_verify_ok,
                        last_verify_message, last_used_label, last_used_at, notes, sort_order, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        workspace_id = excluded.workspace_id,
                        name = excluded.name,
                        provider = excluded.provider,
                        category = excluded.category,
                        key_type = excluded.key_type,
                        key_prefix = excluded.key_prefix,
                        key_preview = excluded.key_preview,
                        secret_encrypted = excluded.secret_encrypted,
                        environment = excluded.environment,
                        tags_json = excluded.tags_json,
                        status = excluded.status,
                        expires_at = excluded.expires_at,
                        expires_in_days = excluded.expires_in_days,
                        scopes = excluded.scopes,
                        rotated_at = excluded.rotated_at,
                        rotation_count = excluded.rotation_count,
                        last_verified_at = excluded.last_verified_at,
                        last_verify_ok = excluded.last_verify_ok,
                        last_verify_message = excluded.last_verify_message,
                        last_used_label = excluded.last_used_label,
                        last_used_at = excluded.last_used_at,
                        notes = excluded.notes,
                        sort_order = excluded.sort_order
                    """,
                    (
                        k["id"], k.get("workspace_id") or fallback_ws_id, k["name"],
                        k.get("provider", "custom"), k.get("category", "AI & LLM Models"),
                        k.get("key_type", "api_key"), k.get("key_prefix", extract_prefix(sec)),
                        k.get("key_preview", mask_secret(sec)), self.crypto.encrypt(sec),
                        k.get("environment", "Production"), k.get("tags_json", "[]"),
                        k.get("status", "Active"), k.get("expires_at", ""),
                        k.get("expires_in_days"), k.get("scopes", ""),
                        k.get("rotated_at", ""), int(k.get("rotation_count") or 0),
                        k.get("last_verified_at", ""), k.get("last_verify_ok"),
                        k.get("last_verify_message", ""), k.get("last_used_label", "Synced"),
                        k.get("last_used_at", now), k.get("notes", ""),
                        int(k.get("sort_order") or 100), k.get("created_at", now),
                    ),
                )

            rotations = payload.get("key_rotation_history") or []
            for rot in rotations:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO key_rotation_history (
                        id, key_id, workspace_id, old_preview, new_preview, reason, rotated_by, rotated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        rot["id"], rot["key_id"], rot.get("workspace_id") or fallback_ws_id,
                        rot.get("old_preview", ""), rot.get("new_preview", ""),
                        rot.get("reason", "Restored"), rot.get("rotated_by", ""),
                        rot.get("rotated_at", now),
                    ),
                )

            databases = payload.get("databases") or []
            for d in databases:
                pw = str(d.get("password_plain") or "")
                conn.execute(
                    """
                    INSERT OR REPLACE INTO databases (
                        id, workspace_id, name, engine, host, port, db_name, username, password_encrypted,
                        file_path, environment, status, health_label, latency_ms, metric_label, ssl_enabled,
                        pinned_sidebar, tags_json, schema_json, notes, sort_order, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        d["id"], d.get("workspace_id") or fallback_ws_id, d["name"], d.get("engine", "sqlite"),
                        d.get("host", ""), int(d.get("port") or 0), d.get("db_name", ""), d.get("username", ""),
                        self.crypto.encrypt(pw) if pw else "", d.get("file_path", ""),
                        d.get("environment", "Production"), d.get("status", "Connected"),
                        d.get("health_label", "Healthy"), int(d.get("latency_ms") or 24),
                        d.get("metric_label", "0 rows"), int(d.get("ssl_enabled", 1)),
                        int(d.get("pinned_sidebar", 1)), d.get("tags_json", "[]"),
                        d.get("schema_json", "{}"), d.get("notes", ""),
                        int(d.get("sort_order") or 100), d.get("created_at", now),
                    ),
                )

            projects = payload.get("projects") or []
            for p in projects:
                conn.execute(
                    """
                    INSERT INTO projects (
                        id, workspace_id, name, kind, provider, path_or_bucket, region, badge_label, pinned,
                        linked_db_ids_json, linked_key_ids_json, linked_cloud_id, tags_json, notes, sort_order, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        workspace_id = excluded.workspace_id,
                        name = excluded.name,
                        kind = excluded.kind,
                        provider = excluded.provider,
                        path_or_bucket = excluded.path_or_bucket,
                        region = excluded.region,
                        badge_label = excluded.badge_label,
                        pinned = excluded.pinned,
                        linked_db_ids_json = excluded.linked_db_ids_json,
                        linked_key_ids_json = excluded.linked_key_ids_json,
                        linked_cloud_id = excluded.linked_cloud_id,
                        tags_json = excluded.tags_json,
                        notes = excluded.notes,
                        sort_order = excluded.sort_order
                    """,
                    (
                        p["id"], p.get("workspace_id") or fallback_ws_id, p["name"], p.get("kind", "local"),
                        p.get("provider", "local"), p.get("path_or_bucket", ""), p.get("region", ""),
                        p.get("badge_label", ""), int(p.get("pinned", 0)),
                        p.get("linked_db_ids_json", "[]"), p.get("linked_key_ids_json", "[]"),
                        p.get("linked_cloud_id", ""), p.get("tags_json", "[]"),
                        p.get("notes", ""), int(p.get("sort_order") or 100), p.get("created_at", now),
                    ),
                )

            cloud_objects = payload.get("cloud_objects") or []
            for co in cloud_objects:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO cloud_objects (
                        id, project_id, workspace_id, rel_path, is_dir, content_text,
                        size_bytes, content_type, updated_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        co["id"], co["project_id"], co.get("workspace_id") or fallback_ws_id,
                        co["rel_path"], int(co.get("is_dir") or 0), co.get("content_text", ""),
                        int(co.get("size_bytes") or 0), co.get("content_type", "text/plain"),
                        co.get("updated_at", now), co.get("created_at", now),
                    ),
                )

            workflows = payload.get("workflows") or []
            for wf in workflows:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO workflows (
                        id, workspace_id, name, description, trigger_type, schedule, status,
                        last_run_at, last_run_status, steps_json, linked_project_id,
                        linked_key_ids_json, linked_db_ids_json, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        wf["id"], wf.get("workspace_id") or fallback_ws_id, wf["name"], wf.get("description", ""),
                        wf.get("trigger_type", "Manual"), wf.get("schedule", ""), wf.get("status", "Active"),
                        wf.get("last_run_at", "Never"), wf.get("last_run_status", "Idle"),
                        wf.get("steps_json", "[]"), wf.get("linked_project_id", ""),
                        wf.get("linked_key_ids_json", "[]"), wf.get("linked_db_ids_json", "[]"),
                        wf.get("created_at", now),
                    ),
                )

            ai_accounts = payload.get("ai_accounts") or []
            for a in ai_accounts:
                ak = str(a.get("api_key_plain") or "")
                conn.execute(
                    """
                    INSERT OR REPLACE INTO ai_accounts (
                        id, workspace_id, name, kind, provider, auth_mode, web_url, account_label,
                        base_url, api_key_id, api_key_encrypted, default_model, models_json,
                        start_command, working_dir, system_prompt, status, latency_ms,
                        monthly_token_limit, monthly_budget_usd, tokens_used_month, spend_usd_month,
                        notes, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        a["id"], a.get("workspace_id") or fallback_ws_id, a["name"],
                        a.get("kind", "cloud_account"), a.get("provider", "anthropic"),
                        a.get("auth_mode", "api_key"), a.get("web_url", ""),
                        a.get("account_label", ""), a.get("base_url", ""),
                        a.get("api_key_id", ""), self.crypto.encrypt(ak) if ak else "",
                        a.get("default_model", ""), a.get("models_json", "[]"),
                        a.get("start_command", ""), a.get("working_dir", ""),
                        a.get("system_prompt", ""), a.get("status", "Ready"),
                        int(a.get("latency_ms") or 0),
                        int(a.get("monthly_token_limit") or 0),
                        float(a.get("monthly_budget_usd") or 0.0),
                        int(a.get("tokens_used_month") or 0),
                        float(a.get("spend_usd_month") or 0.0),
                        a.get("notes", ""), a.get("created_at", now),
                    ),
                )

            ai_projects = payload.get("ai_projects") or []
            for ap in ai_projects:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO ai_projects (
                        id, workspace_id, name, description, linked_project_id, default_account_id,
                        system_prompt, color, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        ap["id"], ap.get("workspace_id") or fallback_ws_id, ap["name"],
                        ap.get("description", ""), ap.get("linked_project_id", ""),
                        ap.get("default_account_id", ""), ap.get("system_prompt", ""),
                        ap.get("color", "#385282"), ap.get("created_at", now),
                    ),
                )

            ai_chats = payload.get("ai_chats") or []
            for ch in ai_chats:
                conn.execute(
                    """
                    INSERT INTO ai_chats (
                        id, workspace_id, ai_project_id, account_id, model, title, system_prompt,
                        temperature, max_tokens, pinned, total_tokens, total_cost_usd,
                        cli_session_id, updated_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        workspace_id = excluded.workspace_id,
                        ai_project_id = excluded.ai_project_id,
                        account_id = excluded.account_id,
                        model = excluded.model,
                        title = excluded.title,
                        system_prompt = excluded.system_prompt,
                        temperature = excluded.temperature,
                        max_tokens = excluded.max_tokens,
                        pinned = excluded.pinned,
                        total_tokens = excluded.total_tokens,
                        total_cost_usd = excluded.total_cost_usd,
                        cli_session_id = excluded.cli_session_id,
                        updated_at = excluded.updated_at
                    """,
                    (
                        ch["id"], ch.get("workspace_id") or fallback_ws_id,
                        ch.get("ai_project_id", ""), ch.get("account_id", ""),
                        ch.get("model", ""), ch.get("title", "New Chat"),
                        ch.get("system_prompt", ""), float(ch.get("temperature") or 0.7),
                        int(ch.get("max_tokens") or 2048), int(ch.get("pinned") or 0),
                        int(ch.get("total_tokens") or 0), float(ch.get("total_cost_usd") or 0.0),
                        ch.get("cli_session_id", ""), ch.get("updated_at", now), ch.get("created_at", now),
                    ),
                )

            ai_messages = payload.get("ai_messages") or []
            for msg in ai_messages:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO ai_messages (
                        id, chat_id, role, content, attachments_json, model, account_name,
                        input_tokens, output_tokens, cost_usd, latency_ms, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        msg["id"], msg["chat_id"], msg.get("role", "user"), msg.get("content", ""),
                        msg.get("attachments_json", "[]"), msg.get("model", ""),
                        msg.get("account_name", ""), int(msg.get("input_tokens") or 0),
                        int(msg.get("output_tokens") or 0), float(msg.get("cost_usd") or 0.0),
                        int(msg.get("latency_ms") or 0), msg.get("created_at", now),
                    ),
                )

            ai_prompts = payload.get("ai_prompts") or []
            for pr in ai_prompts:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO ai_prompts (
                        id, workspace_id, name, category, description, system_prompt,
                        user_template, default_account_id, tags_json, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        pr["id"], pr.get("workspace_id") or fallback_ws_id, pr["name"],
                        pr.get("category", "Coding"), pr.get("description", ""),
                        pr.get("system_prompt", ""), pr.get("user_template", ""),
                        pr.get("default_account_id", ""), pr.get("tags_json", "[]"),
                        pr.get("created_at", now),
                    ),
                )

            ai_usage_logs = payload.get("ai_usage_logs") or []
            for ul in ai_usage_logs:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO ai_usage_logs (
                        id, workspace_id, account_id, account_name, provider, model, chat_id,
                        input_tokens, output_tokens, cost_usd, latency_ms, status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        ul["id"], ul.get("workspace_id") or fallback_ws_id, ul.get("account_id", ""),
                        ul.get("account_name", ""), ul.get("provider", ""), ul.get("model", ""),
                        ul.get("chat_id", ""), int(ul.get("input_tokens") or 0),
                        int(ul.get("output_tokens") or 0), float(ul.get("cost_usd") or 0.0),
                        int(ul.get("latency_ms") or 0), ul.get("status", "success"),
                        ul.get("created_at", now),
                    ),
                )

            activity_logs = payload.get("activity_logs") or []
            for al in activity_logs:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO activity_logs (
                        id, workspace_id, category, action, target_name, details, status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        al["id"], al.get("workspace_id") or fallback_ws_id,
                        al.get("category", "workspace"), al.get("action", ""),
                        al.get("target_name", ""), al.get("details", ""),
                        al.get("status", "info"), al.get("created_at", now),
                    ),
                )

            passwords_list = payload.get("passwords") or []
            for pw_item in passwords_list:
                pw_plain = str(pw_item.get("password_plain") or "")
                totp_plain = str(pw_item.get("totp_secret_plain") or "")
                st = evaluate_password_strength(pw_plain)
                conn.execute(
                    """
                    INSERT OR REPLACE INTO passwords (
                        id, workspace_id, title, website_url, username, password_encrypted, password_hash,
                        strength_score, strength_label, totp_secret_encrypted, category, favorite,
                        tags_json, notes, last_used_at, updated_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        pw_item["id"], pw_item.get("workspace_id") or fallback_ws_id,
                        pw_item.get("title", "Untitled Login"), pw_item.get("website_url", ""),
                        pw_item.get("username", ""),
                        self.crypto.encrypt(pw_plain) if pw_plain else "",
                        self._password_reuse_hash(pw_plain) if pw_plain else "",
                        int(pw_item.get("strength_score", st["score"])),
                        pw_item.get("strength_label") or st["label"],
                        self.crypto.encrypt(totp_plain) if totp_plain else "",
                        pw_item.get("category", "Logins"),
                        int(pw_item.get("favorite") or 0),
                        pw_item.get("tags_json", "[]"),
                        pw_item.get("notes", ""),
                        pw_item.get("last_used_at", ""),
                        pw_item.get("updated_at", now),
                        pw_item.get("created_at", now),
                    ),
                )

            notes_list = payload.get("secure_notes") or []
            for nt in notes_list:
                c_plain = str(nt.get("content_plain") or "")
                conn.execute(
                    """
                    INSERT OR REPLACE INTO secure_notes (
                        id, workspace_id, title, note_type, content_encrypted, public_key,
                        fingerprint, favorite, tags_json, updated_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        nt["id"], nt.get("workspace_id") or fallback_ws_id,
                        nt.get("title", "Untitled Note"), nt.get("note_type", "note"),
                        self.crypto.encrypt(c_plain) if c_plain else "",
                        nt.get("public_key", ""), nt.get("fingerprint", ""),
                        int(nt.get("favorite") or 0), nt.get("tags_json", "[]"),
                        nt.get("updated_at", now), nt.get("created_at", now),
                    ),
                )

            if mode_clean == "replace":
                for sk, sv in (payload.get("settings") or {}).items():
                    if sk != "last_seen_version":
                        conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (sk, str(sv)))

        return {
            "workspaces": len(workspaces),
            "keys": len(api_keys),
            "passwords": len(passwords_list),
            "secure_notes": len(notes_list),
            "rotations": len(rotations),
            "databases": len(databases),
            "projects": len(projects),
            "workflows": len(workflows),
            "ai_accounts": len(ai_accounts),
            "ai_projects": len(ai_projects),
            "ai_chats": len(ai_chats),
            "ai_messages": len(ai_messages),
            "ai_prompts": len(ai_prompts),
        }

    def export_encrypted_vault(self, passphrase: str) -> Dict[str, Any]:
        payload = self.export_full_snapshot()
        blob = VaultCrypto.encrypt_portable_blob(payload, passphrase, APP_VERSION)
        ws_id = payload["workspaces"][0]["id"] if payload["workspaces"] else "ws_acme_studio"
        self.log_activity(
            ws_id, "security", "Exported Vault", ".acmevault Backup",
            f"{len(payload['api_keys'])} keys, {len(payload['databases'])} DBs, {len(payload['projects'])} projects",
            "success",
        )
        return blob

    def import_encrypted_vault(self, blob: Dict[str, Any], passphrase: str, mode: str = "merge") -> Dict[str, Any]:
        if self.crypto.is_locked:
            raise VaultLockedError("Vault is locked. Unlock before restoring a backup.")
        payload = VaultCrypto.decrypt_portable_blob(blob, passphrase)
        mode_clean = "replace" if str(mode).lower() == "replace" else "merge"
        counts = self.apply_full_snapshot(payload, mode=mode_clean)
        ws_id = payload["workspaces"][0]["id"] if payload.get("workspaces") else "ws_acme_studio"
        self.log_activity(
            ws_id, "security", "Restored Vault", f".acmevault ({mode_clean})",
            f"{counts['keys']} keys, {counts['databases']} DBs, {counts['projects']} projects",
            "success",
        )
        return counts

    # ------------------------------------------------------------------
    # Unified AI Hub (Accounts, Local Agents, Projects, Chats, Prompts, Usage)
    # ------------------------------------------------------------------
    @staticmethod
    def _row_to_ai_account(r: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": r["id"],
            "workspace_id": r["workspace_id"],
            "name": r["name"],
            "kind": r["kind"],
            "provider": r["provider"],
            "auth_mode": r["auth_mode"] if "auth_mode" in r.keys() else "api_key",
            "web_url": r["web_url"] if "web_url" in r.keys() else "",
            "account_label": r["account_label"],
            "base_url": r["base_url"],
            "api_key_id": r["api_key_id"],
            "has_direct_key": bool(r["api_key_encrypted"]),
            "default_model": r["default_model"],
            "models": json.loads(r["models_json"] or "[]"),
            "start_command": r["start_command"],
            "working_dir": r["working_dir"],
            "system_prompt": r["system_prompt"],
            "status": r["status"],
            "latency_ms": r["latency_ms"],
            "monthly_token_limit": r["monthly_token_limit"],
            "monthly_budget_usd": r["monthly_budget_usd"],
            "tokens_used_month": r["tokens_used_month"],
            "spend_usd_month": r["spend_usd_month"],
            "notes": r["notes"],
            "created_at": r["created_at"],
        }

    @staticmethod
    def _row_to_ai_chat(r: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": r["id"],
            "workspace_id": r["workspace_id"],
            "ai_project_id": r["ai_project_id"],
            "account_id": r["account_id"],
            "model": r["model"],
            "title": r["title"],
            "system_prompt": r["system_prompt"],
            "temperature": r["temperature"],
            "max_tokens": r["max_tokens"],
            "pinned": bool(r["pinned"]),
            "total_tokens": r["total_tokens"],
            "total_cost_usd": r["total_cost_usd"],
            "cli_session_id": r["cli_session_id"] if "cli_session_id" in r.keys() else "",
            "updated_at": r["updated_at"],
            "created_at": r["created_at"],
        }

    @staticmethod
    def _row_to_ai_prompt(r: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": r["id"],
            "workspace_id": r["workspace_id"],
            "name": r["name"],
            "category": r["category"],
            "description": r["description"],
            "system_prompt": r["system_prompt"],
            "user_template": r["user_template"],
            "default_account_id": r["default_account_id"],
            "tags": json.loads(r["tags_json"] or "[]"),
            "created_at": r["created_at"],
        }

    def get_ai_account_with_secret(self, aid: str) -> Tuple[Dict[str, Any], str]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM ai_accounts WHERE id = ?", (aid,)).fetchone()
            if not row:
                raise KeyError("AI account or local agent not found")
            acc = self._row_to_ai_account(row)
            secret = ""
            if row["api_key_encrypted"]:
                secret = self.crypto.decrypt(row["api_key_encrypted"])
            elif row["api_key_id"]:
                kr = conn.execute("SELECT secret_encrypted FROM api_keys WHERE id = ?", (row["api_key_id"],)).fetchone()
                if kr:
                    secret = self.crypto.decrypt(kr["secret_encrypted"])
            return acc, secret

    def create_ai_account(self, data: Dict[str, Any]) -> Dict[str, Any]:
        aid = new_id("agent" if data.get("kind") == "local_agent" else "aiacc")
        now = utc_now_iso()
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        name = (data.get("name") or "").strip()
        if not name:
            raise ValueError("Name is required")
        raw_kind = (data.get("kind") or "cloud_account").lower()
        kind = raw_kind if raw_kind in ("local_agent", "cloud_account", "embedded_web") else "cloud_account"
        provider = (data.get("provider") or ("ollama" if kind == "local_agent" else "anthropic")).lower()
        models = data.get("models") or []
        if isinstance(models, str):
            models = [m.strip() for m in models.split(",") if m.strip()]
        default_model = (data.get("default_model") or (models[0] if models else "")).strip()
        if default_model and default_model not in models:
            models.insert(0, default_model)
        direct_key = (data.get("api_key") or "").strip()
        api_key_id = (data.get("api_key_id") or "").strip()
        enc_key = self.crypto.encrypt(direct_key) if direct_key else ""
        tok_limit = int(data["monthly_token_limit"]) if data.get("monthly_token_limit") not in (None, "") else 0
        budget_usd = float(data["monthly_budget_usd"]) if data.get("monthly_budget_usd") not in (None, "") else 0.0

        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO ai_accounts (
                    id, workspace_id, name, kind, provider, auth_mode, web_url, account_label, base_url,
                    api_key_id, api_key_encrypted, default_model, models_json,
                    start_command, working_dir, system_prompt, status, latency_ms,
                    monthly_token_limit, monthly_budget_usd, tokens_used_month, spend_usd_month,
                    notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0.0, ?, ?)
                """,
                (
                    aid, ws_id, name, kind, provider,
                    (data.get("auth_mode") or ("api_key" if kind == "local_agent" else "web_account")).lower(),
                    data.get("web_url") or "",
                    data.get("account_label") or "",
                    data.get("base_url") or "",
                    api_key_id, enc_key, default_model, json.dumps(models),
                    data.get("start_command") or "",
                    data.get("working_dir") or "",
                    data.get("system_prompt") or "",
                    "Ready", 0, tok_limit, budget_usd,
                    data.get("notes") or "", now,
                ),
            )
            row = conn.execute("SELECT * FROM ai_accounts WHERE id = ?", (aid,)).fetchone()
        self.log_activity(ws_id, "ai", "Added Agent" if kind == "local_agent" else "Connected AI", name, f"{provider} · {default_model or 'auto'}", "success")
        return self._row_to_ai_account(row)

    def update_ai_account(self, aid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            ex = conn.execute("SELECT * FROM ai_accounts WHERE id = ?", (aid,)).fetchone()
            if not ex:
                raise KeyError("AI account not found")
            name = (data.get("name") or ex["name"]).strip()
            provider = (data.get("provider") or ex["provider"]).lower()
            models = data["models"] if "models" in data else json.loads(ex["models_json"] or "[]")
            if isinstance(models, str):
                models = [m.strip() for m in models.split(",") if m.strip()]
            default_model = data["default_model"] if "default_model" in data else ex["default_model"]
            enc_key = ex["api_key_encrypted"]
            if data.get("api_key"):
                enc_key = self.crypto.encrypt(str(data["api_key"]).strip())
            tok_limit = int(data["monthly_token_limit"]) if "monthly_token_limit" in data and data["monthly_token_limit"] not in (None, "") else ex["monthly_token_limit"]
            budget_usd = float(data["monthly_budget_usd"]) if "monthly_budget_usd" in data and data["monthly_budget_usd"] not in (None, "") else ex["monthly_budget_usd"]
            conn.execute(
                """
                UPDATE ai_accounts SET name=?, provider=?, auth_mode=?, web_url=?, account_label=?, base_url=?, api_key_id=?,
                    api_key_encrypted=?, default_model=?, models_json=?, start_command=?, working_dir=?,
                    system_prompt=?, status=?, latency_ms=?, monthly_token_limit=?, monthly_budget_usd=?, notes=?
                WHERE id=?
                """,
                (
                    name, provider,
                    data["auth_mode"] if "auth_mode" in data else ex["auth_mode"],
                    data["web_url"] if "web_url" in data else ex["web_url"],
                    data["account_label"] if "account_label" in data else ex["account_label"],
                    data["base_url"] if "base_url" in data else ex["base_url"],
                    data["api_key_id"] if "api_key_id" in data else ex["api_key_id"],
                    enc_key, default_model, json.dumps(models),
                    data["start_command"] if "start_command" in data else ex["start_command"],
                    data["working_dir"] if "working_dir" in data else ex["working_dir"],
                    data["system_prompt"] if "system_prompt" in data else ex["system_prompt"],
                    data.get("status") or ex["status"],
                    int(data["latency_ms"]) if "latency_ms" in data else ex["latency_ms"],
                    tok_limit, budget_usd,
                    data["notes"] if "notes" in data else ex["notes"],
                    aid,
                ),
            )
            row = conn.execute("SELECT * FROM ai_accounts WHERE id = ?", (aid,)).fetchone()
        return self._row_to_ai_account(row)

    def delete_ai_account(self, aid: str) -> None:
        from backend.ai_engine import process_manager
        process_manager.stop(aid)
        with self._lock, self._connect() as conn:
            ex = conn.execute("SELECT workspace_id, name FROM ai_accounts WHERE id = ?", (aid,)).fetchone()
            if not ex:
                raise KeyError("AI account not found")
            conn.execute("DELETE FROM ai_accounts WHERE id = ?", (aid,))
        self.log_activity(ex["workspace_id"], "ai", "Removed", ex["name"], "Disconnected AI account / agent", "warning")

    def reset_ai_account_usage(self, aid: str) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            ex = conn.execute("SELECT workspace_id, name FROM ai_accounts WHERE id = ?", (aid,)).fetchone()
            if not ex:
                raise KeyError("AI account not found")
            conn.execute("UPDATE ai_accounts SET tokens_used_month = 0, spend_usd_month = 0.0 WHERE id = ?", (aid,))
            row = conn.execute("SELECT * FROM ai_accounts WHERE id = ?", (aid,)).fetchone()
        self.log_activity(ex["workspace_id"], "ai", "Reset Usage", ex["name"], "Monthly token & spend counters reset to 0", "info")
        return self._row_to_ai_account(row)

    def record_ai_usage(
        self,
        workspace_id: str,
        account_id: str,
        account_name: str,
        provider: str,
        model: str,
        chat_id: str,
        input_tokens: int,
        output_tokens: int,
        cost_usd: float,
        latency_ms: int,
        status: str = "success",
    ) -> None:
        total = int(input_tokens) + int(output_tokens)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO ai_usage_logs (
                    id, workspace_id, account_id, account_name, provider, model, chat_id,
                    input_tokens, output_tokens, cost_usd, latency_ms, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (new_id("usage"), workspace_id, account_id, account_name, provider, model, chat_id, int(input_tokens), int(output_tokens), float(cost_usd), int(latency_ms), status, utc_now_iso()[:16].replace("T", " ")),
            )
            conn.execute(
                "UPDATE ai_accounts SET tokens_used_month = tokens_used_month + ?, spend_usd_month = ROUND(spend_usd_month + ?, 6), status = 'Connected', latency_ms = ? WHERE id = ?",
                (total, float(cost_usd), int(latency_ms), account_id),
            )
            if chat_id:
                conn.execute(
                    "UPDATE ai_chats SET total_tokens = total_tokens + ?, total_cost_usd = ROUND(total_cost_usd + ?, 6), updated_at = ? WHERE id = ?",
                    (total, float(cost_usd), utc_now_iso(), chat_id),
                )

    def create_ai_project(self, data: Dict[str, Any]) -> Dict[str, Any]:
        pid = new_id("aiproj")
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        name = (data.get("name") or "").strip()
        if not name:
            raise ValueError("AI Project name is required")
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO ai_projects (id, workspace_id, name, description, linked_project_id, default_account_id, system_prompt, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (pid, ws_id, name, data.get("description") or "", data.get("linked_project_id") or "", data.get("default_account_id") or "", data.get("system_prompt") or "", data.get("color") or "#385282", utc_now_iso()),
            )
            return dict(conn.execute("SELECT * FROM ai_projects WHERE id = ?", (pid,)).fetchone())

    def update_ai_project(self, pid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            ex = conn.execute("SELECT * FROM ai_projects WHERE id = ?", (pid,)).fetchone()
            if not ex:
                raise KeyError("AI project not found")
            conn.execute(
                "UPDATE ai_projects SET name=?, description=?, linked_project_id=?, default_account_id=?, system_prompt=?, color=? WHERE id=?",
                (
                    (data.get("name") or ex["name"]).strip(),
                    data["description"] if "description" in data else ex["description"],
                    data["linked_project_id"] if "linked_project_id" in data else ex["linked_project_id"],
                    data["default_account_id"] if "default_account_id" in data else ex["default_account_id"],
                    data["system_prompt"] if "system_prompt" in data else ex["system_prompt"],
                    data.get("color") or ex["color"],
                    pid,
                ),
            )
            return dict(conn.execute("SELECT * FROM ai_projects WHERE id = ?", (pid,)).fetchone())

    def delete_ai_project(self, pid: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("UPDATE ai_chats SET ai_project_id = '' WHERE ai_project_id = ?", (pid,))
            conn.execute("DELETE FROM ai_projects WHERE id = ?", (pid,))

    def create_ai_chat(self, data: Dict[str, Any]) -> Dict[str, Any]:
        cid = new_id("chat")
        now = utc_now_iso()
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO ai_chats (
                    id, workspace_id, ai_project_id, account_id, model, title,
                    system_prompt, temperature, max_tokens, pinned, total_tokens,
                    total_cost_usd, updated_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0.0, ?, ?)
                """,
                (
                    cid, ws_id,
                    data.get("ai_project_id") or "",
                    data.get("account_id") or "",
                    data.get("model") or "",
                    (data.get("title") or "New Chat").strip(),
                    data.get("system_prompt") or "",
                    float(data.get("temperature", 0.7)),
                    int(data.get("max_tokens", 2048)),
                    1 if data.get("pinned") else 0,
                    now, now,
                ),
            )
            row = conn.execute("SELECT * FROM ai_chats WHERE id = ?", (cid,)).fetchone()
        return self._row_to_ai_chat(row)

    def get_ai_chat(self, cid: str) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM ai_chats WHERE id = ?", (cid,)).fetchone()
            if not row:
                raise KeyError("Chat not found")
            return self._row_to_ai_chat(row)

    def update_ai_chat(self, cid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            ex = conn.execute("SELECT * FROM ai_chats WHERE id = ?", (cid,)).fetchone()
            if not ex:
                raise KeyError("Chat not found")
            conn.execute(
                """
                UPDATE ai_chats SET ai_project_id=?, account_id=?, model=?, title=?,
                    system_prompt=?, temperature=?, max_tokens=?, pinned=?, cli_session_id=?, updated_at=?
                WHERE id=?
                """,
                (
                    data["ai_project_id"] if "ai_project_id" in data else ex["ai_project_id"],
                    data["account_id"] if "account_id" in data else ex["account_id"],
                    data["model"] if "model" in data else ex["model"],
                    (data.get("title") or ex["title"]).strip(),
                    data["system_prompt"] if "system_prompt" in data else ex["system_prompt"],
                    float(data["temperature"]) if "temperature" in data else ex["temperature"],
                    int(data["max_tokens"]) if "max_tokens" in data else ex["max_tokens"],
                    (1 if data["pinned"] else 0) if "pinned" in data else ex["pinned"],
                    data["cli_session_id"] if "cli_session_id" in data else ex["cli_session_id"],
                    utc_now_iso(), cid,
                ),
            )
            row = conn.execute("SELECT * FROM ai_chats WHERE id = ?", (cid,)).fetchone()
        return self._row_to_ai_chat(row)

    def delete_ai_chat(self, cid: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM ai_messages WHERE chat_id = ?", (cid,))
            conn.execute("DELETE FROM ai_chats WHERE id = ?", (cid,))

    def list_ai_messages(self, cid: str) -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT * FROM ai_messages WHERE chat_id = ? ORDER BY rowid ASC", (cid,)).fetchall()
            return [
                {
                    "id": r["id"],
                    "chat_id": r["chat_id"],
                    "role": r["role"],
                    "content": r["content"],
                    "attachments": json.loads(r["attachments_json"] or "[]"),
                    "model": r["model"],
                    "account_name": r["account_name"],
                    "input_tokens": r["input_tokens"],
                    "output_tokens": r["output_tokens"],
                    "cost_usd": r["cost_usd"],
                    "latency_ms": r["latency_ms"],
                    "created_at": r["created_at"],
                }
                for r in rows
            ]

    def add_ai_message(
        self,
        cid: str,
        role: str,
        content: str,
        attachments: Optional[List[Dict[str, Any]]] = None,
        model: str = "",
        account_name: str = "",
        input_tokens: int = 0,
        output_tokens: int = 0,
        cost_usd: float = 0.0,
        latency_ms: int = 0,
    ) -> Dict[str, Any]:
        mid = new_id("msg")
        now = utc_now_iso()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO ai_messages (
                    id, chat_id, role, content, attachments_json, model, account_name,
                    input_tokens, output_tokens, cost_usd, latency_ms, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (mid, cid, role, content, json.dumps(attachments or []), model, account_name, int(input_tokens), int(output_tokens), float(cost_usd), int(latency_ms), now),
            )
            conn.execute("UPDATE ai_chats SET updated_at = ? WHERE id = ?", (now, cid))
        return {
            "id": mid, "chat_id": cid, "role": role, "content": content,
            "attachments": attachments or [], "model": model, "account_name": account_name,
            "input_tokens": input_tokens, "output_tokens": output_tokens,
            "cost_usd": cost_usd, "latency_ms": latency_ms, "created_at": now,
        }

    def export_chat_markdown(self, cid: str) -> str:
        chat = self.get_ai_chat(cid)
        msgs = self.list_ai_messages(cid)
        lines = [
            f"# {chat['title']}",
            f"- **Model:** `{chat['model'] or 'auto'}`",
            f"- **Total Tokens:** {chat['total_tokens']:,}",
            f"- **Est. Cost:** ${chat['total_cost_usd']:.4f}",
            f"- **Exported:** {utc_now_iso()}",
            "",
        ]
        if chat["system_prompt"]:
            lines += ["## System Prompt", chat["system_prompt"], ""]
        lines.append("## Conversation")
        for m in msgs:
            hdr = "### You" if m["role"] == "user" else f"### {m['account_name'] or 'Assistant'} (`{m['model']}`)"
            lines += ["", hdr, m["content"]]
            if m["role"] == "assistant" and (m["input_tokens"] or m["output_tokens"]):
                lines.append(f"\n_Tokens: {m['input_tokens']} in / {m['output_tokens']} out · ${m['cost_usd']:.5f} · {m['latency_ms']}ms_")
        return "\n".join(lines) + "\n"

    def create_ai_prompt(self, data: Dict[str, Any]) -> Dict[str, Any]:
        pid = new_id("prm")
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        name = (data.get("name") or "").strip()
        if not name:
            raise ValueError("Prompt name is required")
        tags = data.get("tags") or []
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO ai_prompts (
                    id, workspace_id, name, category, description, system_prompt,
                    user_template, default_account_id, tags_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (pid, ws_id, name, data.get("category") or "Coding", data.get("description") or "", data.get("system_prompt") or "", data.get("user_template") or "", data.get("default_account_id") or "", json.dumps(tags), utc_now_iso()),
            )
            row = conn.execute("SELECT * FROM ai_prompts WHERE id = ?", (pid,)).fetchone()
        return self._row_to_ai_prompt(row)

    def update_ai_prompt(self, pid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            ex = conn.execute("SELECT * FROM ai_prompts WHERE id = ?", (pid,)).fetchone()
            if not ex:
                raise KeyError("Prompt template not found")
            tags = data["tags"] if "tags" in data else json.loads(ex["tags_json"] or "[]")
            if isinstance(tags, str):
                tags = [t.strip() for t in tags.split(",") if t.strip()]
            conn.execute(
                "UPDATE ai_prompts SET name=?, category=?, description=?, system_prompt=?, user_template=?, default_account_id=?, tags_json=? WHERE id=?",
                (
                    (data.get("name") or ex["name"]).strip(),
                    data.get("category") or ex["category"],
                    data["description"] if "description" in data else ex["description"],
                    data["system_prompt"] if "system_prompt" in data else ex["system_prompt"],
                    data["user_template"] if "user_template" in data else ex["user_template"],
                    data["default_account_id"] if "default_account_id" in data else ex["default_account_id"],
                    json.dumps(tags), pid,
                ),
            )
            row = conn.execute("SELECT * FROM ai_prompts WHERE id = ?", (pid,)).fetchone()
        return self._row_to_ai_prompt(row)

    def delete_ai_prompt(self, pid: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM ai_prompts WHERE id = ?", (pid,))

    # ------------------------------------------------------------------
    # v2.0.0: Entitlements, AI Sync, Analytics, Snippets, .env Sync,
    # Playground Requests, Team Vaults & Revision Time-Machine
    # ------------------------------------------------------------------
    def get_plan_tier(self) -> str:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT value FROM settings WHERE key = 'plan_tier'").fetchone()
        return normalize_tier(row["value"] if row else self.DEFAULT_SETTINGS["plan_tier"])

    def is_tier_enforcement_enabled(self) -> bool:
        if not SUBSCRIPTIONS_ENABLED:
            return False
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT value FROM settings WHERE key = 'enforce_tiers'").fetchone()
        return (row["value"] if row else "true").lower() == "true"

    def require_feature(self, feature: str) -> None:
        if not self.is_tier_enforcement_enabled():
            return
        tier = self.get_plan_tier()
        if not has_feature(tier, feature):
            raise PlanRestrictionError(feature, FEATURE_MIN_TIER.get(feature, "PRO"), tier)

    def check_key_create_quota(self, workspace_id: str = "ws_acme_studio") -> None:
        """Generous Free tier allows up to FREE_LIMITS['max_keys'] (15) API keys/PATs."""
        if not self.is_tier_enforcement_enabled():
            return
        tier = self.get_plan_tier()
        if has_feature(tier, "edit_api_keys"):
            return
        max_keys = FREE_LIMITS["max_keys"]
        with self._lock, self._connect() as conn:
            cnt = conn.execute("SELECT COUNT(*) FROM api_keys WHERE workspace_id = ?", (workspace_id,)).fetchone()[0]
        if cnt >= max_keys:
            raise PlanRestrictionError("edit_api_keys", "PRO", tier)

    def check_project_create_quota(self, workspace_id: str = "ws_acme_studio", kind: str = "local") -> None:
        """Generous Free tier allows up to FREE_LIMITS['max_local_projects'] (2) local projects."""
        if not self.is_tier_enforcement_enabled():
            return
        tier = self.get_plan_tier()
        if has_feature(tier, "edit_storage"):
            return
        if (kind or "local").lower() == "cloud":
            raise PlanRestrictionError("edit_storage", "PLUS", tier)
        max_proj = FREE_LIMITS["max_local_projects"]
        with self._lock, self._connect() as conn:
            cnt = conn.execute(
                "SELECT COUNT(*) FROM projects WHERE workspace_id = ? AND kind = 'local'",
                (workspace_id,),
            ).fetchone()[0]
        if cnt >= max_proj:
            raise PlanRestrictionError("edit_storage", "PLUS", tier)

    def sync_vault_keys_to_ai_accounts(self, workspace_id: str = "ws_acme_studio") -> Dict[str, Any]:
        ai_providers = {
            "openai": ("gpt-4o-mini", ["gpt-4o-mini", "gpt-4o", "gpt-4.1", "o3-mini"]),
            "anthropic": ("claude-sonnet-4-5", ["claude-sonnet-4-5", "claude-3-5-sonnet", "claude-3-5-haiku"]),
            "google": ("gemini-2.5-flash", ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"]),
            "groq": ("llama-3.3-70b-versatile", ["llama-3.3-70b-versatile", "mixtral-8x7b-32768"]),
            "openrouter": ("openai/gpt-4o-mini", ["openai/gpt-4o-mini", "anthropic/claude-sonnet-4"]),
            "deepseek": ("deepseek-chat", ["deepseek-chat", "deepseek-reasoner"]),
        }
        created: List[Dict[str, Any]] = []
        with self._lock, self._connect() as conn:
            existing_key_ids = {
                r["api_key_id"]
                for r in conn.execute("SELECT api_key_id FROM ai_accounts WHERE api_key_id != ''").fetchall()
            }
            keys = conn.execute(
                "SELECT * FROM api_keys WHERE workspace_id = ? AND status != 'Expired'",
                (workspace_id,),
            ).fetchall()
        for kr in keys:
            prov = (kr["provider"] or "").lower()
            if prov == "gemini":
                prov = "google"
            if prov not in ai_providers or kr["id"] in existing_key_ids:
                continue
            def_model, models = ai_providers[prov]
            acc = self.create_ai_account({
                "workspace_id": workspace_id,
                "name": kr["name"],
                "kind": "cloud_account",
                "provider": prov,
                "auth_mode": "api_key",
                "api_key_id": kr["id"],
                "default_model": def_model,
                "models": models,
                "notes": f"Auto-linked from API Key Vault ({kr['environment']})",
            })
            created.append(acc)
        return {"created_count": len(created), "accounts": created}

    def get_key_snippets(self, kid: str, include_secret: bool = False) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
            if not row:
                raise KeyError("API key not found")
            rec = self._row_to_key(row)
            plain = self.crypto.decrypt(row["secret_encrypted"]) if include_secret else ""
        return generate_code_snippets(rec, include_secret=include_secret, plain_secret=plain)

    def sync_project_env_file(self, project_id: str, ensure_gitignore: bool = False) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            proj = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            if not proj:
                raise KeyError("Project not found")
            if proj["kind"] != "local":
                raise ValueError("Smart .env sync is only available for local project folders.")
            root = Path(proj["path_or_bucket"]).resolve()
            if not root.exists() or not root.is_dir():
                raise ValueError(f"Project folder not found: {root}")
            linked_ids = json.loads(proj["linked_key_ids_json"] or "[]")
            linked_dbs = json.loads(proj["linked_db_ids_json"] or "[]")
            lines = [f"# Synced by Acme AI Studio v{APP_VERSION}", f"# Project: {proj['name']}", f"# Updated: {utc_now_iso()}", ""]
            keys_written = 0
            dbs_written = 0
            for kid in linked_ids:
                kr = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
                if kr:
                    lines.append(f"{self._env_var_name(kr['name'])}={self.crypto.decrypt(kr['secret_encrypted'])}")
                    keys_written += 1
            for did in linked_dbs:
                dr = conn.execute("SELECT * FROM databases WHERE id = ?", (did,)).fetchone()
                if dr:
                    lines.append(f"{self._env_var_name(dr['name'] + '_URL')}={self._connection_uri(dr)}")
                    dbs_written += 1

        env_path = root / ".env"
        backup_created = False
        if env_path.exists():
            bak_path = root / ".env.acme.bak"
            bak_path.write_bytes(env_path.read_bytes())
            backup_created = True
        env_path.write_text("\n".join(lines) + "\n", "utf-8")

        gi_path = root / ".gitignore"
        gitignored = False
        if gi_path.exists():
            gi_text = gi_path.read_text("utf-8", errors="ignore")
            gitignored = any(l.strip() in (".env", "/.env", ".env*", "*.env") for l in gi_text.splitlines())
        if ensure_gitignore and not gitignored:
            existing = gi_path.read_text("utf-8", errors="ignore") if gi_path.exists() else ""
            sep = "" if (not existing or existing.endswith("\n")) else "\n"
            gi_path.write_text(f"{existing}{sep}\n# Added by Acme AI Studio\n.env\n.env.acme.bak\n", "utf-8")
            gitignored = True

        self.log_activity(proj["workspace_id"], "project", "Synced .env", proj["name"], f"{keys_written} keys, {dbs_written} DBs", "success")
        return {
            "path": str(env_path),
            "keys_written": keys_written,
            "dbs_written": dbs_written,
            "backup_created": backup_created,
            "gitignored": gitignored,
        }

    def get_hygiene_audit(self, workspace_id: str = "ws_acme_studio") -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT * FROM api_keys WHERE workspace_id = ?", (workspace_id,)).fetchall()
        items = []
        for r in rows:
            d = self._row_to_key(r)
            d["secret_plain"] = self.crypto.decrypt(r["secret_encrypted"])
            items.append(d)
        report = audit_vault_hygiene(items)
        pws = self.list_passwords(workspace_id)
        report["passwords_summary"] = {
            "total": len(pws),
            "weak": sum(1 for p in pws if p["strength_label"] in ("Weak", "Fair")),
            "reused": sum(1 for p in pws if p["reused"]),
            "breached": sum(1 for p in pws if int(p.get("breach_count", -1)) > 0),
            "unchecked": sum(1 for p in pws if int(p.get("breach_count", -1)) < 0),
            "with_2fa": sum(1 for p in pws if p["has_totp"]),
        }
        return report

    def verify_all_keys(self, workspace_id: str = "ws_acme_studio") -> Dict[str, Any]:
        import concurrent.futures
        with self._lock, self._connect() as conn:
            ids = [
                r["id"]
                for r in conn.execute("SELECT id FROM api_keys WHERE workspace_id = ?", (workspace_id,)).fetchall()
            ]
        results = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            futs = {pool.submit(self.test_key, kid): kid for kid in ids}
            for fut in concurrent.futures.as_completed(futs):
                kid = futs[fut]
                try:
                    res = fut.result()
                    results.append({"id": kid, "ok": res["ok"], "mode": res["mode"], "message": res["message"]})
                except Exception as exc:
                    results.append({"id": kid, "ok": False, "mode": "error", "message": str(exc)})
        passed = sum(1 for r in results if r["ok"])
        return {"total": len(results), "passed": passed, "failed": len(results) - passed, "results": results}

    def get_analytics(self, workspace_id: str = "ws_acme_studio") -> Dict[str, Any]:
        from datetime import date, timedelta
        with self._lock, self._connect() as conn:
            usage_rows = [
                dict(r)
                for r in conn.execute("SELECT * FROM ai_usage_logs WHERE workspace_id = ?", (workspace_id,)).fetchall()
            ]
            keys_rows = conn.execute("SELECT * FROM api_keys WHERE workspace_id = ?", (workspace_id,)).fetchall()
            db_count = conn.execute("SELECT COUNT(*) FROM databases WHERE workspace_id = ?", (workspace_id,)).fetchone()[0]
            proj_count = conn.execute("SELECT COUNT(*) FROM projects WHERE workspace_id = ?", (workspace_id,)).fetchone()[0]
            rot_count = conn.execute("SELECT COUNT(*) FROM key_rotation_history WHERE workspace_id = ?", (workspace_id,)).fetchone()[0]

        by_provider: Dict[str, Dict[str, Any]] = {}
        daily_map: Dict[str, Dict[str, Any]] = {}
        for i in range(13, -1, -1):
            day = (date.today() - timedelta(days=i)).isoformat()
            daily_map[day] = {"date": day, "tokens": 0, "cost_usd": 0.0, "calls": 0}

        for u in usage_rows:
            prov = (u.get("provider") or "custom").lower()
            entry = by_provider.setdefault(prov, {"provider": prov, "tokens": 0, "cost_usd": 0.0, "calls": 0})
            tok = int(u.get("input_tokens") or 0) + int(u.get("output_tokens") or 0)
            cost = float(u.get("cost_usd") or 0.0)
            entry["tokens"] += tok
            entry["cost_usd"] = round(entry["cost_usd"] + cost, 6)
            entry["calls"] += 1
            day = str(u.get("created_at") or "")[:10]
            if day in daily_map:
                daily_map[day]["tokens"] += tok
                daily_map[day]["cost_usd"] = round(daily_map[day]["cost_usd"] + cost, 6)
                daily_map[day]["calls"] += 1

        total_spend = round(sum(v["cost_usd"] for v in by_provider.values()), 4)
        total_tokens = sum(v["tokens"] for v in by_provider.values())
        projected_monthly = round((total_spend / 14.0) * 30.0, 2) if total_spend > 0 else 0.0

        key_items = []
        for r in keys_rows:
            d = self._row_to_key(r)
            d["secret_plain"] = self.crypto.decrypt(r["secret_encrypted"])
            key_items.append(d)
        hygiene = audit_vault_hygiene(key_items)

        return {
            "summary": {
                "total_keys": len(key_items),
                "total_databases": db_count,
                "total_projects": proj_count,
                "total_rotations": rot_count,
                "total_tokens": total_tokens,
                "total_spend_usd": total_spend,
                "projected_monthly_usd": projected_monthly,
                "health_score": hygiene["health_score"],
            },
            "by_provider": sorted(by_provider.values(), key=lambda x: (x["cost_usd"], x["tokens"]), reverse=True),
            "daily_trend": list(daily_map.values()),
            "hygiene": hygiene,
        }

    # --- Saved API Playground Requests ---
    def list_saved_requests(self, workspace_id: str = "ws_acme_studio") -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM saved_requests WHERE workspace_id = ? ORDER BY created_at DESC",
                (workspace_id,),
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["headers"] = json.loads(d.pop("headers_json", "{}") or "{}")
                out.append(d)
            return out

    def save_request(self, data: Dict[str, Any]) -> Dict[str, Any]:
        rid = data.get("id") or new_id("req")
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        name = (data.get("name") or "").strip() or f"{data.get('method', 'GET')} {str(data.get('url', ''))[:32]}"
        headers = data.get("headers") or {}
        if isinstance(headers, str):
            headers = json.loads(headers) if headers.strip() else {}
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO saved_requests (
                    id, workspace_id, name, method, url, headers_json, body, key_id,
                    last_status, last_latency_ms, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    rid, ws_id, name, (data.get("method") or "GET").upper(),
                    str(data.get("url") or ""), json.dumps(headers),
                    str(data.get("body") or ""), str(data.get("key_id") or ""),
                    int(data.get("last_status") or 0), int(data.get("last_latency_ms") or 0),
                    utc_now_iso(),
                ),
            )
            r = conn.execute("SELECT * FROM saved_requests WHERE id = ?", (rid,)).fetchone()
        d = dict(r)
        d["headers"] = json.loads(d.pop("headers_json", "{}") or "{}")
        return d

    def delete_saved_request(self, rid: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM saved_requests WHERE id = ?", (rid,))

    def resolve_key_secret_by_ref(self, ref: str) -> str:
        needle = (ref or "").strip()
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT secret_encrypted FROM api_keys WHERE id = ? OR lower(name) = lower(?)", (needle, needle)).fetchone()
            if not row:
                raise KeyError(f"Vault key not found for placeholder {{{{KEY:{needle}}}}}")
            return self.crypto.decrypt(row["secret_encrypted"])

    # --- Shared Team Vaults & RBAC ---
    def list_team_vaults(self, workspace_id: str = "ws_acme_studio") -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            vaults = conn.execute(
                "SELECT * FROM team_vaults WHERE workspace_id = ? ORDER BY created_at DESC",
                (workspace_id,),
            ).fetchall()
            out = []
            for v in vaults:
                members = [
                    dict(m)
                    for m in conn.execute(
                        "SELECT * FROM team_members WHERE team_vault_id = ? ORDER BY invited_at ASC",
                        (v["id"],),
                    ).fetchall()
                ]
                out.append({
                    "id": v["id"],
                    "workspace_id": v["workspace_id"],
                    "name": v["name"],
                    "description": v["description"],
                    "require_jit_approval": bool(v["require_jit_approval"]),
                    "linked_key_ids": json.loads(v["linked_key_ids_json"] or "[]"),
                    "linked_db_ids": json.loads(v["linked_db_ids_json"] or "[]"),
                    "members": members,
                    "created_at": v["created_at"],
                })
            return out

    def create_team_vault(self, data: Dict[str, Any]) -> Dict[str, Any]:
        tid = new_id("team")
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        name = (data.get("name") or "").strip()
        if not name:
            raise ValueError("Team vault name is required")
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO team_vaults (
                    id, workspace_id, name, description, require_jit_approval,
                    linked_key_ids_json, linked_db_ids_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tid, ws_id, name, str(data.get("description") or ""),
                    1 if data.get("require_jit_approval") else 0,
                    json.dumps(data.get("linked_key_ids") or []),
                    json.dumps(data.get("linked_db_ids") or []),
                    utc_now_iso(),
                ),
            )
        self.log_activity(ws_id, "team", "Created Team Vault", name, "", "success")
        return next(v for v in self.list_team_vaults(ws_id) if v["id"] == tid)

    def delete_team_vault(self, tid: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM team_vaults WHERE id = ?", (tid,))

    def add_team_member(self, tid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        email = (data.get("email") or "").strip().lower()
        if not email or "@" not in email:
            raise ValueError("Valid member email is required")
        role = data.get("role") if data.get("role") in ("Viewer", "Editor", "Admin") else "Viewer"
        mid = new_id("mem")
        with self._lock, self._connect() as conn:
            if not conn.execute("SELECT id FROM team_vaults WHERE id = ?", (tid,)).fetchone():
                raise KeyError("Team vault not found")
            conn.execute(
                "INSERT INTO team_members (id, team_vault_id, email, display_name, role, status, invited_at) VALUES (?, ?, ?, ?, ?, 'Invited', ?)",
                (mid, tid, email, (data.get("display_name") or email.split("@")[0]).strip(), role, utc_now_iso()),
            )
            r = conn.execute("SELECT * FROM team_members WHERE id = ?", (mid,)).fetchone()
        return dict(r)

    def remove_team_member(self, tid: str, mid: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM team_members WHERE id = ? AND team_vault_id = ?", (mid, tid))

    def export_compliance_audit_csv(self, workspace_id: str = "ws_acme_studio") -> str:
        import csv, io
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["timestamp", "category", "action", "resource", "details", "status"])
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT * FROM activity_logs WHERE workspace_id = ? ORDER BY rowid DESC", (workspace_id,)).fetchall()
            for r in rows:
                writer.writerow([r["created_at"], r["category"], r["action"], r["target_name"], r["details"], r["status"]])
        return buf.getvalue()

    # --- Local Revision Time-Machine Snapshots ---
    def create_local_revision(self, note: str = "Manual snapshot", workspace_id: str = "ws_acme_studio", device_name: str = "Local") -> Dict[str, Any]:
        snap = self.export_full_snapshot()
        enc = self.crypto.encrypt(json.dumps(snap))
        rid = new_id("rev")
        now = utc_now_iso()
        with self._lock, self._connect() as conn:
            max_rev = conn.execute("SELECT COALESCE(MAX(revision), 0) FROM local_revisions WHERE workspace_id = ?", (workspace_id,)).fetchone()[0]
            next_rev = int(max_rev) + 1
            conn.execute(
                "INSERT INTO local_revisions (id, workspace_id, revision, note, device_name, snapshot_encrypted, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (rid, workspace_id, next_rev, note.strip() or "Snapshot", device_name, enc, now),
            )
            # Keep last 60 local snapshots
            conn.execute(
                "DELETE FROM local_revisions WHERE workspace_id = ? AND id NOT IN (SELECT id FROM local_revisions WHERE workspace_id = ? ORDER BY revision DESC LIMIT 60)",
                (workspace_id, workspace_id),
            )
        return {"id": rid, "source": "local", "revision": next_rev, "note": note, "device_name": device_name, "created_at": now}

    def list_local_revisions(self, workspace_id: str = "ws_acme_studio") -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT id, revision, note, device_name, created_at FROM local_revisions WHERE workspace_id = ? ORDER BY revision DESC",
                (workspace_id,),
            ).fetchall()
            return [{"source": "local", **dict(r)} for r in rows]

    def restore_local_revision(self, rid: str) -> Dict[str, int]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT snapshot_encrypted, revision, workspace_id FROM local_revisions WHERE id = ?", (rid,)).fetchone()
            if not row:
                raise KeyError("Revision snapshot not found")
            payload = json.loads(self.crypto.decrypt(row["snapshot_encrypted"]))
        counts = self.apply_full_snapshot(payload, mode="replace")
        self.log_activity(row["workspace_id"], "security", "Rolled Back", f"Snapshot #{row['revision']}", f"{counts['keys']} keys restored", "warning")
        return counts

    # ------------------------------------------------------------------
    # v2.1.0: Billing, Stripe Config, Subscriptions & Early Access Labs
    # ------------------------------------------------------------------
    def _get_settings_dict(self) -> Dict[str, str]:
        with self._lock, self._connect() as conn:
            return {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}

    def get_stripe_runtime_config(self) -> Dict[str, Any]:
        import os
        s = self._get_settings_dict()
        secret = os.environ.get("STRIPE_SECRET_KEY") or ""
        if not secret and s.get("stripe_secret_encrypted"):
            try:
                secret = self.crypto.decrypt(s["stripe_secret_encrypted"])
            except Exception:
                secret = ""
        webhook_secret = os.environ.get("STRIPE_WEBHOOK_SECRET") or ""
        if not webhook_secret and s.get("stripe_webhook_secret_encrypted"):
            try:
                webhook_secret = self.crypto.decrypt(s["stripe_webhook_secret_encrypted"])
            except Exception:
                webhook_secret = ""
        prices = {
            "PLUS_monthly": os.environ.get("STRIPE_PRICE_PLUS_MONTHLY") or s.get("stripe_price_plus_monthly", ""),
            "PLUS_yearly": os.environ.get("STRIPE_PRICE_PLUS_YEARLY") or s.get("stripe_price_plus_yearly", ""),
            "PRO_monthly": os.environ.get("STRIPE_PRICE_PRO_MONTHLY") or s.get("stripe_price_pro_monthly", ""),
            "PRO_yearly": os.environ.get("STRIPE_PRICE_PRO_YEARLY") or s.get("stripe_price_pro_yearly", ""),
            "MAX_monthly": os.environ.get("STRIPE_PRICE_MAX_MONTHLY") or s.get("stripe_price_max_monthly", ""),
            "MAX_yearly": os.environ.get("STRIPE_PRICE_MAX_YEARLY") or s.get("stripe_price_max_yearly", ""),
        }
        return {"secret_key": secret, "webhook_secret": webhook_secret, "prices": prices}

    def save_stripe_config(self, data: Dict[str, Any]) -> Dict[str, Any]:
        updates: Dict[str, Any] = {}
        if data.get("secret_key"):
            updates["stripe_secret_encrypted"] = self.crypto.encrypt(str(data["secret_key"]).strip())
        if data.get("webhook_secret"):
            updates["stripe_webhook_secret_encrypted"] = self.crypto.encrypt(str(data["webhook_secret"]).strip())
        for k in (
            "stripe_price_plus_monthly",
            "stripe_price_plus_yearly",
            "stripe_price_pro_monthly",
            "stripe_price_pro_yearly",
            "stripe_price_max_monthly",
            "stripe_price_max_yearly",
        ):
            if k in data:
                updates[k] = str(data[k] or "").strip()
        if updates:
            self.update_settings(updates)
        return self.get_billing_state()

    def get_billing_state(self, workspace_id: str = "ws_acme_studio") -> Dict[str, Any]:
        cfg = self.get_stripe_runtime_config()
        with self._lock, self._connect() as conn:
            sub_row = conn.execute(
                "SELECT * FROM billing_subscriptions WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchone()
            inv_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM billing_invoices WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30",
                    (workspace_id,),
                ).fetchall()
            ]
        plan_tier = self.get_plan_tier()
        if sub_row:
            sub = dict(sub_row)
            sub["cancel_at_period_end"] = bool(sub["cancel_at_period_end"])
        else:
            sub = {
                "id": "",
                "workspace_id": workspace_id,
                "plan_tier": plan_tier,
                "billing_cycle": "monthly",
                "status": "active",
                "provider": "free",
                "price_eur": 0.0,
                "trial_ends_at": "",
                "current_period_start": "",
                "current_period_end": "",
                "cancel_at_period_end": False,
                "stripe_customer_id": "",
                "stripe_subscription_id": "",
                "updated_at": "",
            }
        return {
            "subscription": sub,
            "invoices": inv_rows,
            "stripe_configured": bool(cfg["secret_key"]),
            "stripe_prices_configured": {k: bool(v) for k, v in cfg["prices"].items()},
            "stripe_prices": cfg["prices"],
        }

    def activate_subscription(
        self,
        tier: str,
        cycle: str = "monthly",
        use_trial: bool = True,
        provider: str = "sandbox",
        stripe_customer_id: str = "",
        stripe_subscription_id: str = "",
        workspace_id: str = "ws_acme_studio",
    ) -> Dict[str, Any]:
        norm_tier = normalize_tier(tier)
        norm_cycle = "yearly" if str(cycle).lower() == "yearly" else "monthly"
        plan = PLAN_BY_ID[norm_tier]
        price_eur = get_plan_price(norm_tier, norm_cycle)
        now_dt = datetime.now(timezone.utc)
        now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")

        if norm_tier == "Free":
            trial_ends = ""
            period_end = ""
            status = "active"
            inv_amount = 0.0
            desc = "Downgraded to Free plan"
        else:
            trial_days = int(plan.get("trial_days") or 0) if use_trial else 0
            if trial_days > 0:
                trial_ends = (now_dt + timedelta(days=trial_days)).strftime("%Y-%m-%dT%H:%M:%SZ")
                period_end = trial_ends
                status = "trialing"
                inv_amount = 0.0
                desc = f"{norm_tier} ({norm_cycle}) — {trial_days}-day free trial started"
            else:
                trial_ends = ""
                period_days = 365 if norm_cycle == "yearly" else 30
                period_end = (now_dt + timedelta(days=period_days)).strftime("%Y-%m-%dT%H:%M:%SZ")
                status = "active"
                inv_amount = price_eur
                desc = f"{norm_tier} ({norm_cycle}) subscription"

        inv_id = new_id("inv")
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO billing_subscriptions (
                    id, workspace_id, plan_tier, billing_cycle, status, provider, price_eur,
                    trial_ends_at, current_period_start, current_period_end, cancel_at_period_end,
                    stripe_customer_id, stripe_subscription_id, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
                ON CONFLICT(workspace_id) DO UPDATE SET
                    plan_tier = excluded.plan_tier,
                    billing_cycle = excluded.billing_cycle,
                    status = excluded.status,
                    provider = excluded.provider,
                    price_eur = excluded.price_eur,
                    trial_ends_at = excluded.trial_ends_at,
                    current_period_start = excluded.current_period_start,
                    current_period_end = excluded.current_period_end,
                    cancel_at_period_end = 0,
                    stripe_customer_id = CASE WHEN excluded.stripe_customer_id != '' THEN excluded.stripe_customer_id ELSE billing_subscriptions.stripe_customer_id END,
                    stripe_subscription_id = CASE WHEN excluded.stripe_subscription_id != '' THEN excluded.stripe_subscription_id ELSE billing_subscriptions.stripe_subscription_id END,
                    updated_at = excluded.updated_at
                """,
                (
                    f"sub_{workspace_id}", workspace_id, norm_tier, norm_cycle, status,
                    provider, price_eur, trial_ends, now_iso, period_end,
                    stripe_customer_id, stripe_subscription_id, now_iso,
                ),
            )
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('plan_tier', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (norm_tier,),
            )
            conn.execute(
                """
                INSERT INTO billing_invoices (
                    id, workspace_id, plan_tier, billing_cycle, amount_eur, currency, status, provider, description, created_at
                ) VALUES (?, ?, ?, ?, ?, 'EUR', 'paid', ?, ?, ?)
                """,
                (inv_id, workspace_id, norm_tier, norm_cycle, inv_amount, provider, desc, now_iso),
            )
            inv_row = conn.execute("SELECT * FROM billing_invoices WHERE id = ?", (inv_id,)).fetchone()

        self.log_activity(workspace_id, "billing", "Plan Changed", norm_tier, f"{norm_cycle} · €{inv_amount:.2f} ({provider})", "success")
        return {
            "billing": self.get_billing_state(workspace_id),
            "entitlements": get_entitlements(norm_tier, self.is_tier_enforcement_enabled()),
            "invoice": dict(inv_row),
        }

    def cancel_subscription(self, workspace_id: str = "ws_acme_studio", immediate: bool = False) -> Dict[str, Any]:
        if immediate:
            return self.activate_subscription("Free", "monthly", use_trial=False, provider="cancelled", workspace_id=workspace_id)
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE billing_subscriptions SET cancel_at_period_end = 1, updated_at = ? WHERE workspace_id = ?",
                (utc_now_iso(), workspace_id),
            )
        self.log_activity(workspace_id, "billing", "Cancel Scheduled", self.get_plan_tier(), "Downgrades to Free at period end", "warning")
        return {"billing": self.get_billing_state(workspace_id), "entitlements": get_entitlements(self.get_plan_tier(), self.is_tier_enforcement_enabled())}

    def reactivate_subscription(self, workspace_id: str = "ws_acme_studio") -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE billing_subscriptions SET cancel_at_period_end = 0, updated_at = ? WHERE workspace_id = ?",
                (utc_now_iso(), workspace_id),
            )
        self.log_activity(workspace_id, "billing", "Reactivated", self.get_plan_tier(), "Auto-renewal restored", "success")
        return {"billing": self.get_billing_state(workspace_id), "entitlements": get_entitlements(self.get_plan_tier(), self.is_tier_enforcement_enabled())}

    def check_project_env_drift(self, project_id: str) -> Dict[str, Any]:
        """PRO Early Access: detect missing, drifted, or extra variables in a project's .env file."""
        import hashlib
        with self._lock, self._connect() as conn:
            proj = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            if not proj:
                raise KeyError("Project not found")
            root = Path(proj["path_or_bucket"]).resolve()
            linked_ids = json.loads(proj["linked_key_ids_json"] or "[]")
            expected: Dict[str, Dict[str, str]] = {}
            for kid in linked_ids:
                kr = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
                if kr:
                    var_name = self._env_var_name(kr["name"])
                    sec = self.crypto.decrypt(kr["secret_encrypted"])
                    expected[var_name] = {
                        "id": kr["id"],
                        "name": kr["name"],
                        "hash": hashlib.sha256(sec.encode("utf-8")).hexdigest()[:12],
                    }

        env_path = root / ".env"
        actual: Dict[str, str] = {}
        env_exists = env_path.exists()
        if env_exists:
            for line in env_path.read_text("utf-8", errors="ignore").splitlines():
                s = line.strip()
                if not s or s.startswith("#") or "=" not in s:
                    continue
                k, v = s.split("=", 1)
                actual[k.strip()] = hashlib.sha256(v.strip().strip('"').strip("'").encode("utf-8")).hexdigest()[:12]

        synced_count = 0
        missing_in_env = []
        drifted_keys = []
        for var, meta in expected.items():
            if var not in actual:
                missing_in_env.append({"var": var, "name": meta["name"], "id": meta["id"]})
            elif actual[var] != meta["hash"]:
                drifted_keys.append({"var": var, "name": meta["name"], "id": meta["id"]})
            else:
                synced_count += 1
        extra_in_env = [v for v in actual if v not in expected]
        return {
            "project_id": project_id,
            "project_name": proj["name"],
            "env_exists": env_exists,
            "synced_count": synced_count,
            "missing_in_env": missing_in_env,
            "drifted_keys": drifted_keys,
            "extra_in_env": extra_in_env,
            "in_sync": env_exists and not missing_in_env and not drifted_keys,
        }

    def get_rotation_advisor_plan(self, workspace_id: str = "ws_acme_studio") -> Dict[str, Any]:
        """MAX Early Access: generate prioritized autonomous key rotation recommendations."""
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT * FROM api_keys WHERE workspace_id = ?", (workspace_id,)).fetchall()
        recommendations = []
        for r in rows:
            k = self._row_to_key(r)
            sec = self.crypto.decrypt(r["secret_encrypted"])
            ent = key_entropy_score(sec)
            reasons = []
            priority = ""
            if k["status"] == "Expired":
                priority = "critical"
                reasons.append("Secret is expired")
            if ent["grade"] == "Weak":
                priority = priority or "high"
                reasons.append(f"Low entropy ({ent['score']}/100)")
            if k["days_until_expiry"] is not None and 0 <= k["days_until_expiry"] <= 30:
                priority = priority or "high"
                reasons.append(f"Expires in {k['days_until_expiry']} day(s)")
            if not k["last_verified_at"]:
                priority = priority or "medium"
                reasons.append("Never live-verified")
            if k["rotation_count"] == 0 and k["status"] != "Expired":
                priority = priority or "medium"
                reasons.append("No rotation history yet")
            if reasons:
                recommendations.append({
                    "id": k["id"],
                    "name": k["name"],
                    "provider": k["provider"],
                    "priority": priority,
                    "reasons": reasons,
                    "score": ent["score"],
                })
        rank = {"critical": 0, "high": 1, "medium": 2}
        recommendations.sort(key=lambda x: (rank.get(x["priority"], 9), x["score"]))
        return {
            "total_keys": len(rows),
            "needs_action": len(recommendations),
            "recommendations": recommendations,
        }

    # ------------------------------------------------------------------
    # Password Manager (Free Tier — available to ALL plans)
    # ------------------------------------------------------------------
    def _password_reuse_hash(self, password: str) -> str:
        if not password:
            return ""
        fp = self.crypto.fingerprint().encode("utf-8")
        return hmac.new(fp, password.encode("utf-8"), hashlib.sha256).hexdigest()

    @staticmethod
    def _row_to_password(r: sqlite3.Row, reuse_counts: Optional[Dict[str, int]] = None) -> Dict[str, Any]:
        ph = r["password_hash"] or ""
        reused = bool(ph and reuse_counts and reuse_counts.get(ph, 0) > 1)
        url = r["website_url"] or ""
        rk = r.keys()
        breach_count = int(r["breach_count"]) if ("breach_count" in rk and r["breach_count"] is not None) else -1
        breach_checked_at = (r["breach_checked_at"] if "breach_checked_at" in rk else "") or ""
        return {
            "id": r["id"],
            "workspace_id": r["workspace_id"],
            "title": r["title"],
            "website_url": url,
            "domain": extract_domain(url),
            "username": r["username"] or "",
            "has_password": bool(r["password_encrypted"]),
            "strength_score": int(r["strength_score"] or 0),
            "strength_label": r["strength_label"] or "Weak",
            "has_totp": bool(r["totp_secret_encrypted"]),
            "category": r["category"] or "Logins",
            "favorite": bool(r["favorite"]),
            "reused": reused,
            "breach_count": breach_count,
            "breach_checked_at": breach_checked_at,
            "tags": json.loads(r["tags_json"] or "[]"),
            "notes": r["notes"] or "",
            "last_used_at": r["last_used_at"] or "",
            "updated_at": r["updated_at"] or "",
            "created_at": r["created_at"] or "",
        }

    def list_passwords(self, workspace_id: str = "ws_acme_studio") -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM passwords WHERE workspace_id = ? ORDER BY favorite DESC, updated_at DESC, created_at DESC",
                (workspace_id,),
            ).fetchall()
        reuse_counts: Dict[str, int] = {}
        for r in rows:
            ph = r["password_hash"] or ""
            if ph:
                reuse_counts[ph] = reuse_counts.get(ph, 0) + 1
        return [self._row_to_password(r, reuse_counts) for r in rows]

    def create_password(self, data: Dict[str, Any]) -> Dict[str, Any]:
        pid = new_id("pw")
        now = utc_now_iso()
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        title = (data.get("title") or "").strip()
        if not title:
            raise ValueError("Title is required.")
        url = (data.get("website_url") or "").strip()
        username = (data.get("username") or "").strip()
        password = str(data.get("password") or "")
        totp_secret = (data.get("totp_secret") or "").strip()
        if totp_secret:
            # Validate immediately so users get instant feedback on bad Base32 keys
            generate_totp(totp_secret)
        tags = data.get("tags") or []
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        st = evaluate_password_strength(password)
        pw_enc = self.crypto.encrypt(password) if password else ""
        pw_hash = self._password_reuse_hash(password) if password else ""
        totp_enc = self.crypto.encrypt(totp_secret) if totp_secret else ""
        category = (data.get("category") or "Logins").strip()
        favorite = 1 if data.get("favorite") else 0
        notes = (data.get("notes") or "").strip()

        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO passwords (
                    id, workspace_id, title, website_url, username, password_encrypted, password_hash,
                    strength_score, strength_label, totp_secret_encrypted, category, favorite,
                    tags_json, notes, last_used_at, updated_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)
                """,
                (
                    pid, ws_id, title, url, username, pw_enc, pw_hash,
                    st["score"], st["label"], totp_enc, category, favorite,
                    json.dumps(tags), notes, now, now,
                ),
            )
            row = conn.execute("SELECT * FROM passwords WHERE id = ?", (pid,)).fetchone()
        self.log_activity(ws_id, "password", "Added", title, f"Category: {category}", "success")
        all_pws = self.list_passwords(ws_id)
        return next((x for x in all_pws if x["id"] == pid), self._row_to_password(row))

    def update_password(self, pid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        now = utc_now_iso()
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT * FROM passwords WHERE id = ?", (pid,)).fetchone()
            if not existing:
                raise KeyError("Password entry not found")
            title = (data.get("title") if "title" in data else existing["title"]).strip() or existing["title"]
            url = (data.get("website_url") if "website_url" in data else existing["website_url"]).strip()
            username = (data.get("username") if "username" in data else existing["username"]).strip()
            category = (data.get("category") if "category" in data else existing["category"]).strip() or "Logins"
            favorite = (1 if data["favorite"] else 0) if "favorite" in data else int(existing["favorite"] or 0)
            notes = (data.get("notes") if "notes" in data else existing["notes"]).strip()
            tags = data["tags"] if "tags" in data else json.loads(existing["tags_json"] or "[]")
            if isinstance(tags, str):
                tags = [t.strip() for t in tags.split(",") if t.strip()]

            pw_enc = existing["password_encrypted"]
            pw_hash = existing["password_hash"]
            strength_score = int(existing["strength_score"] or 0)
            strength_label = existing["strength_label"] or "Weak"
            if data.get("password"):
                new_pw = str(data["password"])
                st = evaluate_password_strength(new_pw)
                pw_enc = self.crypto.encrypt(new_pw)
                pw_hash = self._password_reuse_hash(new_pw)
                strength_score = st["score"]
                strength_label = st["label"]

            totp_enc = existing["totp_secret_encrypted"]
            if "totp_secret" in data:
                raw_totp = str(data.get("totp_secret") or "").strip()
                if data.get("clear_totp"):
                    totp_enc = ""
                elif raw_totp:
                    generate_totp(raw_totp)
                    totp_enc = self.crypto.encrypt(raw_totp)

            conn.execute(
                """
                UPDATE passwords SET title=?, website_url=?, username=?, password_encrypted=?, password_hash=?,
                    strength_score=?, strength_label=?, totp_secret_encrypted=?, category=?, favorite=?,
                    tags_json=?, notes=?, updated_at=?
                WHERE id=?
                """,
                (
                    title, url, username, pw_enc, pw_hash, strength_score, strength_label,
                    totp_enc, category, favorite, json.dumps(tags), notes, now, pid,
                ),
            )
            ws_id = existing["workspace_id"]
        self.log_activity(ws_id, "password", "Updated", title, f"Category: {category}", "info")
        all_pws = self.list_passwords(ws_id)
        return next(x for x in all_pws if x["id"] == pid)

    def delete_password(self, pid: str) -> None:
        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT workspace_id, title FROM passwords WHERE id = ?", (pid,)).fetchone()
            if not existing:
                raise KeyError("Password entry not found")
            conn.execute("DELETE FROM passwords WHERE id = ?", (pid,))
        self.log_activity(existing["workspace_id"], "password", "Deleted", existing["title"], "", "warning")

    def reveal_password(self, pid: str) -> Dict[str, Any]:
        now = utc_now_iso()
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM passwords WHERE id = ?", (pid,)).fetchone()
            if not row:
                raise KeyError("Password entry not found")
            pw = self.crypto.decrypt(row["password_encrypted"]) if row["password_encrypted"] else ""
            totp_sec = self.crypto.decrypt(row["totp_secret_encrypted"]) if row["totp_secret_encrypted"] else ""
            conn.execute("UPDATE passwords SET last_used_at = ? WHERE id = ?", (now, pid))
        totp_obj = None
        if totp_sec:
            try:
                totp_obj = generate_totp(totp_sec)
            except ValueError:
                totp_obj = None
        self.log_activity(row["workspace_id"], "password", "Revealed", row["title"], "Decrypted in memory", "info")
        return {
            "id": row["id"],
            "title": row["title"],
            "username": row["username"] or "",
            "password": pw,
            "totp": totp_obj,
        }

    def get_password_totp(self, pid: str) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT title, totp_secret_encrypted FROM passwords WHERE id = ?", (pid,)).fetchone()
            if not row:
                raise KeyError("Password entry not found")
            if not row["totp_secret_encrypted"]:
                raise ValueError("No 2FA TOTP secret configured for this entry.")
            sec = self.crypto.decrypt(row["totp_secret_encrypted"])
        res = generate_totp(sec)
        res["title"] = row["title"]
        return res

    def import_passwords_csv(
        self, csv_text: str, workspace_id: str = "ws_acme_studio", filename: str = ""
    ) -> List[Dict[str, Any]]:
        parsed = parse_passwords_any(csv_text, filename=filename)
        created = []
        for item in parsed:
            # Skip invalid TOTP silently during bulk import rather than aborting the whole batch
            if item.get("totp_secret"):
                try:
                    generate_totp(item["totp_secret"])
                except ValueError:
                    item["totp_secret"] = ""
            item["workspace_id"] = workspace_id
            created.append(self.create_password(item))
        return created

    def export_passwords_csv(self, workspace_id: str = "ws_acme_studio") -> str:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM passwords WHERE workspace_id = ? ORDER BY title ASC",
                (workspace_id,),
            ).fetchall()
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["name", "url", "username", "password", "category", "totp", "notes"])
        for r in rows:
            pw = self.crypto.decrypt(r["password_encrypted"]) if r["password_encrypted"] else ""
            totp = self.crypto.decrypt(r["totp_secret_encrypted"]) if r["totp_secret_encrypted"] else ""
            writer.writerow([r["title"], r["website_url"], r["username"], pw, r["category"], totp, r["notes"]])
        return buf.getvalue()

    def check_password_breach(self, pid: str) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT id, workspace_id, title, password_encrypted FROM passwords WHERE id = ?", (pid,)).fetchone()
            if not row:
                raise KeyError("Password entry not found")
            pw = self.crypto.decrypt(row["password_encrypted"]) if row["password_encrypted"] else ""
        res = hibp_check_password_breach(pw)
        if res.get("checked"):
            now = utc_now_iso()
            with self._lock, self._connect() as conn:
                conn.execute(
                    "UPDATE passwords SET breach_count = ?, breach_checked_at = ? WHERE id = ?",
                    (int(res["count"]), now, pid),
                )
            res["breach_checked_at"] = now
            if res.get("breached"):
                self.log_activity(row["workspace_id"], "password", "Breach Detected", row["title"], f"Exposed {res['count']}× in HIBP database", "error")
        res["id"] = pid
        return res

    def check_all_passwords_breaches(self, workspace_id: str = "ws_acme_studio") -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT id, title, password_encrypted, password_hash FROM passwords WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchall()
        cache: Dict[str, Dict[str, Any]] = {}
        checked = 0
        breached = 0
        errors = 0
        now = utc_now_iso()
        updates: List[Tuple[int, str, str]] = []
        for r in rows:
            pw = self.crypto.decrypt(r["password_encrypted"]) if r["password_encrypted"] else ""
            if not pw:
                updates.append((0, now, r["id"]))
                checked += 1
                continue
            cache_key = r["password_hash"] or hashlib.sha256(pw.encode("utf-8")).hexdigest()
            if cache_key not in cache:
                cache[cache_key] = hibp_check_password_breach(pw)
            res = cache[cache_key]
            if res.get("checked"):
                checked += 1
                cnt = int(res["count"])
                if cnt > 0:
                    breached += 1
                updates.append((cnt, now, r["id"]))
            else:
                errors += 1
        if updates:
            with self._lock, self._connect() as conn:
                conn.executemany("UPDATE passwords SET breach_count = ?, breach_checked_at = ? WHERE id = ?", updates)
        self.log_activity(
            workspace_id,
            "password",
            "HIBP Breach Audit",
            f"{checked} login(s) checked",
            f"{breached} breached, {errors} offline/error" if (breached or errors) else "All clear — 0 breached",
            "warning" if breached else "success",
        )
        return {"checked": checked, "breached": breached, "errors": errors, "total": len(rows)}

    def get_all_password_totps(self, workspace_id: str = "ws_acme_studio") -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT id, totp_secret_encrypted FROM passwords WHERE workspace_id = ? AND totp_secret_encrypted != ''",
                (workspace_id,),
            ).fetchall()
        codes: Dict[str, Dict[str, Any]] = {}
        for r in rows:
            try:
                sec = self.crypto.decrypt(r["totp_secret_encrypted"])
                codes[r["id"]] = generate_totp(sec)
            except Exception:
                continue
        return {"codes": codes}

    def match_passwords_for_domain(self, domain: str, workspace_id: Optional[str] = None) -> List[Dict[str, Any]]:
        needle = extract_domain(domain) or (domain or "").strip().lower()
        if not needle:
            return []
        with self._lock, self._connect() as conn:
            ws_id = workspace_id or (conn.execute("SELECT id FROM workspaces ORDER BY created_at ASC LIMIT 1").fetchone() or {"id": "ws_acme_studio"})["id"]
        all_pws = self.list_passwords(ws_id)
        matches = []
        for p in all_pws:
            pd = (p.get("domain") or "").lower()
            if not pd:
                continue
            if pd == needle or needle.endswith("." + pd) or pd.endswith("." + needle):
                matches.append({
                    "id": p["id"],
                    "title": p["title"],
                    "username": p["username"],
                    "domain": pd,
                    "has_totp": p["has_totp"],
                    "category": p["category"],
                })
        return matches

    # ------------------------------------------------------------------
    # Encrypted Secure Notes, Recovery Codes & SSH Key Vault (Free Tier)
    # ------------------------------------------------------------------
    @staticmethod
    def _row_to_note(r: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": r["id"],
            "workspace_id": r["workspace_id"],
            "title": r["title"],
            "note_type": r["note_type"] or "note",
            "has_content": bool(r["content_encrypted"]),
            "public_key": r["public_key"] or "",
            "fingerprint": r["fingerprint"] or "",
            "favorite": bool(r["favorite"]),
            "tags": json.loads(r["tags_json"] or "[]"),
            "updated_at": r["updated_at"] or "",
            "created_at": r["created_at"] or "",
        }

    def list_notes(self, workspace_id: str = "ws_acme_studio") -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM secure_notes WHERE workspace_id = ? ORDER BY favorite DESC, updated_at DESC, created_at DESC",
                (workspace_id,),
            ).fetchall()
        return [self._row_to_note(r) for r in rows]

    def create_note(self, data: Dict[str, Any]) -> Dict[str, Any]:
        nid = new_id("note")
        now = utc_now_iso()
        ws_id = data.get("workspace_id") or "ws_acme_studio"
        title = (data.get("title") or "").strip()
        if not title:
            raise ValueError("Title is required.")
        note_type = (data.get("note_type") or "note").strip().lower()
        if note_type not in ("note", "ssh_key", "recovery_codes", "license", "wifi"):
            note_type = "note"
        content = str(data.get("content") or "")
        public_key = str(data.get("public_key") or "").strip()
        fingerprint = str(data.get("fingerprint") or "").strip()
        favorite = 1 if data.get("favorite") else 0
        tags = data.get("tags") or []
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        enc_content = self.crypto.encrypt(content) if content else ""

        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO secure_notes (
                    id, workspace_id, title, note_type, content_encrypted, public_key,
                    fingerprint, favorite, tags_json, updated_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (nid, ws_id, title, note_type, enc_content, public_key, fingerprint, favorite, json.dumps(tags), now, now),
            )
            row = conn.execute("SELECT * FROM secure_notes WHERE id = ?", (nid,)).fetchone()
        self.log_activity(ws_id, "note", "Added", title, f"Type: {note_type}", "success")
        return self._row_to_note(row)

    def update_note(self, nid: str, data: Dict[str, Any]) -> Dict[str, Any]:
        now = utc_now_iso()
        with self._lock, self._connect() as conn:
            ex = conn.execute("SELECT * FROM secure_notes WHERE id = ?", (nid,)).fetchone()
            if not ex:
                raise KeyError("Secure note not found")
            title = (data.get("title") if "title" in data else ex["title"]).strip() or ex["title"]
            note_type = (data.get("note_type") if "note_type" in data else ex["note_type"]).strip().lower() or "note"
            if note_type not in ("note", "ssh_key", "recovery_codes", "license", "wifi"):
                note_type = "note"
            public_key = str(data.get("public_key") if "public_key" in data else ex["public_key"]).strip()
            fingerprint = str(data.get("fingerprint") if "fingerprint" in data else ex["fingerprint"]).strip()
            favorite = (1 if data["favorite"] else 0) if "favorite" in data else int(ex["favorite"] or 0)
            tags = data["tags"] if "tags" in data else json.loads(ex["tags_json"] or "[]")
            if isinstance(tags, str):
                tags = [t.strip() for t in tags.split(",") if t.strip()]
            enc_content = ex["content_encrypted"]
            if "content" in data and data.get("content") is not None and str(data.get("content")) != "":
                enc_content = self.crypto.encrypt(str(data["content"]))
            conn.execute(
                """
                UPDATE secure_notes SET title=?, note_type=?, content_encrypted=?, public_key=?,
                    fingerprint=?, favorite=?, tags_json=?, updated_at=?
                WHERE id=?
                """,
                (title, note_type, enc_content, public_key, fingerprint, favorite, json.dumps(tags), now, nid),
            )
            row = conn.execute("SELECT * FROM secure_notes WHERE id = ?", (nid,)).fetchone()
        self.log_activity(ex["workspace_id"], "note", "Updated", title, f"Type: {note_type}", "info")
        return self._row_to_note(row)

    def delete_note(self, nid: str) -> None:
        with self._lock, self._connect() as conn:
            ex = conn.execute("SELECT workspace_id, title FROM secure_notes WHERE id = ?", (nid,)).fetchone()
            if not ex:
                raise KeyError("Secure note not found")
            conn.execute("DELETE FROM secure_notes WHERE id = ?", (nid,))
        self.log_activity(ex["workspace_id"], "note", "Deleted", ex["title"], "", "warning")

    def reveal_note(self, nid: str) -> Dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM secure_notes WHERE id = ?", (nid,)).fetchone()
            if not row:
                raise KeyError("Secure note not found")
            content = self.crypto.decrypt(row["content_encrypted"]) if row["content_encrypted"] else ""
        self.log_activity(row["workspace_id"], "note", "Revealed", row["title"], "Decrypted in memory", "info")
        return {
            "id": row["id"],
            "title": row["title"],
            "note_type": row["note_type"],
            "content": content,
            "public_key": row["public_key"] or "",
            "fingerprint": row["fingerprint"] or "",
        }

    def generate_ssh_keypair(self, comment: str = "acme-ai-studio") -> Dict[str, str]:
        """Generate an Ed25519 SSH keypair using OS ssh-keygen inside a private temp directory."""
        keygen = shutil.which("ssh-keygen")
        if not keygen:
            raise RuntimeError("ssh-keygen was not found on this computer. Paste your existing SSH key instead.")
        safe_comment = (comment or "acme-ai-studio").strip()[:80]
        with tempfile.TemporaryDirectory() as tmp:
            priv_path = Path(tmp) / "id_ed25519"
            proc = subprocess.run(
                [keygen, "-t", "ed25519", "-N", "", "-C", safe_comment, "-f", str(priv_path)],
                capture_output=True,
                text=True,
                timeout=15,
            )
            if proc.returncode != 0:
                raise RuntimeError((proc.stderr or proc.stdout or "ssh-keygen failed").strip())
            priv_key = priv_path.read_text("utf-8")
            pub_path = Path(str(priv_path) + ".pub")
            pub_key = pub_path.read_text("utf-8").strip() if pub_path.exists() else ""
            fp = ""
            fp_proc = subprocess.run([keygen, "-lf", str(pub_path)], capture_output=True, text=True, timeout=10)
            if fp_proc.returncode == 0:
                parts = (fp_proc.stdout or "").strip().split()
                if len(parts) >= 2:
                    fp = parts[1]
            return {"private_key": priv_key, "public_key": pub_key, "fingerprint": fp}

    def import_local_ssh_keys(
        self, workspace_id: str = "ws_acme_studio", ssh_dir: Optional[str] = None
    ) -> Dict[str, Any]:
        """Scan ~/.ssh (or ssh_dir) and import discovered private keys into secure_notes."""
        found = scan_local_ssh_keys(ssh_dir)
        existing = self.list_notes(workspace_id)
        existing_titles = {n["title"] for n in existing}
        existing_pubs = {n["public_key"] for n in existing if n.get("public_key")}
        imported: List[Dict[str, Any]] = []
        skipped = 0
        for item in found:
            if item["title"] in existing_titles or (item["public_key"] and item["public_key"] in existing_pubs):
                skipped += 1
                continue
            created = self.create_note({
                "workspace_id": workspace_id,
                "title": item["title"],
                "note_type": "ssh_key",
                "content": item["private_key"],
                "public_key": item["public_key"],
                "fingerprint": item["fingerprint"],
                "tags": ["ssh", "imported"],
            })
            imported.append(created)
        return {"imported": len(imported), "skipped": skipped, "found": len(found), "items": imported}

    # ------------------------------------------------------------------
    # Browser Extension Pairing Token
    # ------------------------------------------------------------------
    def get_extension_token(self) -> str:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT value FROM settings WHERE key = 'extension_token'").fetchone()
            if row and (row["value"] or "").strip():
                return row["value"].strip()
            tok = secrets.token_hex(16)
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('extension_token', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (tok,),
            )
            return tok

    def rotate_extension_token(self) -> str:
        tok = secrets.token_hex(16)
        self.update_settings({"extension_token": tok})
        return tok
