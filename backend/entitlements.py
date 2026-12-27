"""Free / PLUS / PRO / MAX tier definitions, catalog pricing, and comparison matrix."""

from __future__ import annotations

from typing import Any, Dict, List


SUBSCRIPTIONS_ENABLED: bool = False

TIER_ORDER: Dict[str, int] = {
    "Free": 0,
    "PLUS": 1,
    "PRO": 2,
    "MAX": 3,
}

FREE_LIMITS: Dict[str, int] = {
    "max_keys": 15,
    "max_local_projects": 2,
}

FEATURE_MIN_TIER: Dict[str, str] = {
    # Free tier (available to everyone)
    "password_manager": "Free",
    "secure_notes": "Free",
    "breach_checker": "Free",
    "browser_extension": "Free",
    # PLUS tier and above
    "manage_local_agents": "PLUS",
    "edit_storage": "PLUS",
    "quick_copy_spotlight": "PLUS",
    "analytics_dashboard": "PLUS",
    "code_snippets_env_sync": "PLUS",
    "one_time_share": "PLUS",
    "scheduled_health_pings": "PLUS",
    # PRO tier and above
    "storage_editor": "PRO",
    "edit_api_keys": "PRO",
    "api_playground": "PRO",
    "floating_windows": "PRO",
    "security_scanner": "PRO",
    "team_vaults": "PRO",
    "biometric_unlock": "PRO",
    "companion_cli": "PRO",
    "early_access_pro": "PRO",
    # MAX tier and above
    "cloud_revision_history": "MAX",
    "early_access_max": "MAX",
    "billing_admin": "MAX",
}

FEATURE_LABELS: Dict[str, str] = {
    "password_manager": "Password Manager, Generator & Live 2FA TOTP",
    "secure_notes": "Encrypted Secure Notes, Recovery Codes & SSH Key Vault",
    "breach_checker": "Privacy-Safe HIBP Breach Checker (k-Anonymity)",
    "browser_extension": "Chrome / Edge / Brave Companion Autofill Extension",
    "manage_local_agents": "Local AI Agent Management",
    "edit_storage": "Unlimited Cloud & Local Storage Editing",
    "quick_copy_spotlight": "Global Quick-Copy Spotlight & Auto-Clear Clipboard",
    "analytics_dashboard": "Analytics & Spend Dashboard",
    "code_snippets_env_sync": "Code Snippets & Smart .env Sync",
    "one_time_share": "Encrypted One-Time Share Links",
    "scheduled_health_pings": "Scheduled Health Pings",
    "edit_api_keys": "Unlimited API Keys / PATs (Free includes up to 15)",
    "storage_editor": "Interactive Local & Cloud Storage File Editor",
    "api_playground": "API Playground & Request Inspector",
    "floating_windows": "Floating Mini AI & Pop-out Windows",
    "security_scanner": "Security Center & Repo Secret Scanner",
    "team_vaults": "Shared Team Vaults & RBAC",
    "biometric_unlock": "OS Keychain / Biometric Quick-Unlock",
    "companion_cli": "Companion acme CLI",
    "early_access_pro": "PRO Early Access Labs (Prompt Enhancer & .env Drift)",
    "cloud_revision_history": "365-Day Cloud Revision Time-Machine",
    "early_access_max": "MAX Early Access Labs (Rotation AI & Multi-Monitor Layouts)",
    "billing_admin": "Billing & Plan Entitlements Admin",
}

PLAN_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "Free",
        "name": "Free",
        "icon": "lock",
        "price_monthly_eur": 0.0,
        "price_yearly_monthly_eur": 0.0,
        "price_yearly_total_eur": 0.0,
        "trial_days": 0,
        "badge": "",
        "sub_badge": "GENEROUS FREE",
        "highlight": False,
        "cta": "Current Plan",
        "tagline": "Unlimited Passwords, 2FA, Notes/SSH, 15 API keys & 2 local projects",
    },
    {
        "id": "PLUS",
        "name": "PLUS",
        "icon": "star",
        "price_monthly_eur": 4.99,
        "price_yearly_monthly_eur": 3.33,
        "price_yearly_total_eur": 39.96,
        "trial_days": 7,
        "badge": "",
        "sub_badge": "1 USER",
        "highlight": False,
        "cta": "Try for €0.00",
        "tagline": "Unlimited storage & cloud buckets, local AI agents & Analytics",
    },
    {
        "id": "PRO",
        "name": "PRO",
        "icon": "diamond",
        "price_monthly_eur": 9.99,
        "price_yearly_monthly_eur": 6.67,
        "price_yearly_total_eur": 80.04,
        "trial_days": 7,
        "badge": "",
        "sub_badge": "EARLY ACCESS",
        "highlight": False,
        "cta": "Try for €0.00",
        "tagline": "Unlimited API keys/PATs, Playground, Scanner, CLI & PRO Early Access",
    },
    {
        "id": "MAX",
        "name": "MAX",
        "icon": "crown",
        "price_monthly_eur": 19.99,
        "price_yearly_monthly_eur": 13.33,
        "price_yearly_total_eur": 159.96,
        "trial_days": 7,
        "badge": "",
        "sub_badge": "UP TO 10 SEATS",
        "highlight": False,
        "cta": "Try for €0.00",
        "tagline": "365-day rollback, Teams RBAC & MAX Early Access Labs",
    },
]

PLAN_BY_ID: Dict[str, Dict[str, Any]] = {p["id"]: p for p in PLAN_CATALOG}

COMPARISON_ROWS: List[Dict[str, Any]] = [
    {
        "id": "vault",
        "icon": "lock",
        "color": "#38bdf8",
        "label": "Encrypted Vault & Master Lock",
        "tooltip": "PBKDF2-SHA256 (310k) wrapped local key, idle auto-lock, and encrypted .acmevault backups.",
        "tiers": {"Free": True, "PLUS": True, "PRO": True, "MAX": True},
    },
    {
        "id": "passwords",
        "icon": "lock",
        "color": "#34d399",
        "label": "Unlimited Passwords, Live 2FA & HIBP Breach Check",
        "tooltip": "Save unlimited logins, generate strong passwords/passphrases, get live ticking 2FA codes, run privacy-safe k-anonymity breach checks, and import/export CSV.",
        "tiers": {"Free": True, "PLUS": True, "PRO": True, "MAX": True},
    },
    {
        "id": "notes_ssh",
        "icon": "fileCode",
        "color": "#67e8f9",
        "label": "Encrypted Secure Notes, Recovery Codes & SSH Keys",
        "tooltip": "Store unlimited secure notes, backup recovery codes, software licenses, Wi-Fi passwords, and generate Ed25519 SSH keypairs encrypted locally.",
        "tiers": {"Free": True, "PLUS": True, "PRO": True, "MAX": True},
    },
    {
        "id": "browser_ext",
        "icon": "external",
        "color": "#818cf8",
        "label": "Browser Extension Autofill & Real Workflows",
        "tooltip": "Pair Chrome/Edge/Brave for 1-click autofill & API key capture, and run real Key Verify, DB Ping, .env Sync, HTTP Webhook & Shell workflows.",
        "tiers": {"Free": True, "PLUS": True, "PRO": True, "MAX": True},
    },
    {
        "id": "free_keys_starter",
        "icon": "key",
        "color": "#4ade80",
        "label": "Starter API Keys & Local Projects (15 Keys / 2 Projects)",
        "tooltip": "Free includes up to 15 API keys/PATs with live verification and up to 2 local project folders — perfect for solo makers & side projects.",
        "tiers": {"Free": True, "PLUS": True, "PRO": True, "MAX": True},
    },
    {
        "id": "sync",
        "icon": "cloud",
        "color": "#60a5fa",
        "label": "Cross-Device Zero-Knowledge Sync",
        "tooltip": "Automatic E2EE sync across Windows, macOS, and Linux via Cloud Drive Folder or HTTPS Sync Server.",
        "tiers": {"Free": True, "PLUS": True, "PRO": True, "MAX": True},
    },
    {
        "id": "local_agents",
        "icon": "cpu",
        "color": "#f59e0b",
        "label": "Manage Local AI Agents",
        "tooltip": "Start, stop, ping, monitor logs, and configure Ollama, LM Studio, llama.cpp, and CLI agents.",
        "tiers": {"Free": False, "PLUS": True, "PRO": True, "MAX": True},
    },
    {
        "id": "storage_edit",
        "icon": "folder",
        "color": "#fb923c",
        "label": "Unlimited Local & Cloud Storage + Smart .env Sync",
        "tooltip": "Unlock unlimited local projects, cloud bucket links, and safely sync .env with .gitignore guard.",
        "tiers": {"Free": False, "PLUS": True, "PRO": True, "MAX": True},
    },
    {
        "id": "spotlight",
        "icon": "activity",
        "color": "#a78bfa",
        "label": "Quick-Copy Spotlight + Analytics + Snippets",
        "tooltip": "Ctrl+Shift+Space overlay, auto-clearing clipboard, spend/entropy dashboard, and curl/Python/Node/Go snippets.",
        "tiers": {"Free": False, "PLUS": True, "PRO": True, "MAX": True},
    },
    {
        "id": "storage_editor",
        "icon": "fileCode",
        "color": "#34d399",
        "label": "Edit Local Folders & Cloud Storage Files In-App",
        "tooltip": "Create, edit, save, upload, rename & delete files and folders inside local project directories and cloud buckets (S3/R2 SigV4, Supabase, or E2EE synced bucket workspace).",
        "tiers": {"Free": False, "PLUS": False, "PRO": True, "MAX": True},
    },
    {
        "id": "edit_keys",
        "icon": "key",
        "color": "#38bdf8",
        "label": "Unlimited API Keys / PATs & Team Lifecycles",
        "tooltip": "Remove the 15-key Free cap with unlimited API keys, PATs, scopes, expiry alerts, and rotation history.",
        "tiers": {"Free": False, "PLUS": False, "PRO": True, "MAX": True},
    },
    {
        "id": "playground",
        "icon": "terminal",
        "color": "#2dd4bf",
        "label": "API Playground + Secret Scanner + CLI",
        "tooltip": "Postman-style runner with {{KEY:Name}} in-memory injection, repo leak scanner, and companion acme CLI.",
        "tiers": {"Free": False, "PLUS": False, "PRO": True, "MAX": True},
    },
    {
        "id": "popouts",
        "icon": "external",
        "color": "#818cf8",
        "label": "Floating Mini AI, Pop-Outs & Keychain Unlock",
        "tooltip": "Always-on-top Mini AI window, pop-out log viewer, and OS Keychain / Windows Hello quick unlock.",
        "tiers": {"Free": False, "PLUS": False, "PRO": True, "MAX": True},
    },
    {
        "id": "early_pro",
        "icon": "sparkles",
        "color": "#22d3ee",
        "label": "PRO Early Access Labs (Prompt AI & .env Drift)",
        "tooltip": "First access to beta features: Smart Prompt Enhancer in AI Hub and Live .env Drift Detector.",
        "tiers": {"Free": False, "PLUS": False, "PRO": True, "MAX": True},
    },
    {
        "id": "early_max",
        "icon": "shield",
        "color": "#34d399",
        "label": "MAX Early Access (Layouts & Rotation Advisor)",
        "tooltip": "Priority early access to Multi-Monitor Workspace Layouts and Autonomous Key Rotation Advisor.",
        "tiers": {"Free": False, "PLUS": False, "PRO": False, "MAX": True},
    },
    {
        "id": "revisions",
        "icon": "history",
        "color": "#f472b6",
        "label": "365-Day Cloud Revision Rollback & Team RBAC",
        "tooltip": "Restore any prior cloud/local snapshot and manage up to 10 shared team seats with audit exports.",
        "tiers": {"Free": False, "PLUS": False, "PRO": False, "MAX": True},
    },
]


class PlanRestrictionError(PermissionError):
    """Raised when the current plan tier does not unlock a requested feature."""

    def __init__(self, feature: str, required_tier: str, current_tier: str) -> None:
        self.feature = feature
        self.required_tier = required_tier
        self.current_tier = current_tier
        label = FEATURE_LABELS.get(feature, feature)
        super().__init__(f"{label} requires the {required_tier} tier (current plan: {current_tier}).")


def normalize_tier(tier: str) -> str:
    raw = (tier or "Free").strip().upper()
    if raw == "MAX":
        return "MAX"
    if raw == "PRO":
        return "PRO"
    if raw == "PLUS":
        return "PLUS"
    return "Free"


def get_plan_price(tier: str, cycle: str = "monthly") -> float:
    plan = PLAN_BY_ID.get(normalize_tier(tier), PLAN_CATALOG[0])
    if (cycle or "monthly").lower() == "yearly":
        return float(plan["price_yearly_total_eur"])
    return float(plan["price_monthly_eur"])


def has_feature(tier: str, feature: str) -> bool:
    if not SUBSCRIPTIONS_ENABLED:
        return True
    req = FEATURE_MIN_TIER.get(feature, "Free")
    return TIER_ORDER.get(normalize_tier(tier), 0) >= TIER_ORDER.get(req, 0)


def get_entitlements(tier: str, enforce_tiers: bool = True) -> Dict[str, Any]:
    if not SUBSCRIPTIONS_ENABLED:
        return {
            "plan_tier": "MAX",
            "tier_level": TIER_ORDER["MAX"],
            "subscriptions_enabled": False,
            "enforce_tiers": False,
            "tiers": ["Free"],
            "features": {feat: True for feat in FEATURE_MIN_TIER},
            "feature_requirements": {},
            "feature_labels": dict(FEATURE_LABELS),
            "catalog": [],
            "comparison_rows": [],
            "limits": {},
        }
    norm = normalize_tier(tier)
    level = TIER_ORDER[norm]
    features = {
        feat: (True if not enforce_tiers else (level >= TIER_ORDER[req]))
        for feat, req in FEATURE_MIN_TIER.items()
    }
    return {
        "plan_tier": norm,
        "tier_level": level,
        "subscriptions_enabled": True,
        "enforce_tiers": bool(enforce_tiers),
        "tiers": ["Free", "PLUS", "PRO", "MAX"],
        "features": features,
        "feature_requirements": dict(FEATURE_MIN_TIER),
        "feature_labels": dict(FEATURE_LABELS),
        "catalog": PLAN_CATALOG,
        "comparison_rows": COMPARISON_ROWS,
        "limits": dict(FREE_LIMITS),
    }
