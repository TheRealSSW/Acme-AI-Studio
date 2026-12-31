"""Release notes and automatic update-notification metadata for Acme AI Studio."""

from __future__ import annotations

from typing import Any, Dict, List, Tuple


APP_VERSION = "3.1.1"

RELEASES: List[Dict[str, Any]] = [
    {
        "version": "3.1.1",
        "date": "2026-12-31",
        "title": "Fix Forced Login When Master Password Lock Is Enabled",
        "summary": (
            "Fixes an issue where users who enabled a local Master Password were blocked with "
            "'Vault is locked. Enter your master password to unlock.' when trying to sign in or "
            "create an account on the Login Gate. Account authentication now completes first, "
            "followed cleanly by local vault unlock and automatic deferred sync."
        ),
        "changes": [
            {"type": "improved", "text": "Fixed Auth + Master Password Deadlock: sign-in, account creation, recovery, server testing, and folder picking now work even while the local vault is locked with a Master Password."},
            {"type": "improved", "text": "Deferred Post-Unlock Sync: after signing in while locked, cloud sync runs automatically the moment you unlock your local vault."},
            {"type": "new", "text": "Sign Out / Switch Account on Lock Screen: added a quick escape button directly on the Master Password lock screen."},
            {"type": "improved", "text": "Safe Cloud Merge Sync: switched parent snapshot upserts to ON CONFLICT DO UPDATE so SQLite ON DELETE CASCADE never wipes local secrets during a merge sync."},
        ],
    },
    {
        "version": "3.1.0",
        "date": "2026-12-31",
        "title": "Hosted Default Sync, Account 2FA, Recovery Kit, Broad Importers & CI",
        "summary": (
            "Acme AI Studio v3.1.0 makes cross-device sync instant out of the box using the hosted "
            "Cloudflare Workers + D1 backend, adds optional TOTP 2FA on account sign-in, an offline "
            "Emergency Recovery Kit & Change Password flow, Bitwarden JSON / KeePass XML / ~/.ssh "
            "importers, automated GitHub CI tests, and real UI screenshots in the README."
        ),
        "changes": [
            {"type": "new", "text": "Hosted Zero-Knowledge Cloud Sync by Default: new installs connect straight to the Cloudflare Workers + D1 backend with 1-click switching to self-hosted, local (127.0.0.1:4899), or Cloud Drive Folder sync."},
            {"type": "new", "text": "Account Two-Factor Authentication (2FA / TOTP): protect your Acme AI Studio login itself with Google Authenticator, Authy, 1Password, or Bitwarden."},
            {"type": "new", "text": "Emergency Recovery Kit & Change Account Password: download a printable offline ACME-... recovery key that safely unwraps your E2EE vault if you forget your password, plus in-app password rotation."},
            {"type": "new", "text": "Broader One-Click Importers: import Bitwarden (.json), KeePass 2.x (.xml), Chrome/1Password/Edge/Firefox (.csv), and existing private keys from ~/.ssh."},
            {"type": "improved", "text": "Automated CI Tests & README Screenshots: added stdlib unittest suite + GitHub Actions CI workflow and real dark-mode product screenshots."},
        ],
    },
    {
        "version": "3.0.1",
        "date": "2026-12-27",
        "title": "All Features Unlocked & Free (Subscriptions Hidden During Beta)",
        "summary": (
            "Every feature in Acme AI Studio — including unlimited API keys/PATs, local & cloud storage "
            "editing, the built-in IDE file editor, Analytics, API Playground, Repo Secret Scanner, "
            "Teams & History, Pop-Outs, and Prompt Enhancer — is now completely unlocked and free to use "
            "while subscriptions remain hidden in beta."
        ),
        "changes": [
            {"type": "improved", "text": "All Features Free & Unlocked: removed tier caps and locks across API keys, local/cloud storage, IDE file editor, Analytics, API Playground, Security Scanner, Teams & History, and Pop-Out windows."},
            {"type": "improved", "text": "Clean Subscription-Free UI: hidden the Plans & Billing tab, topbar Upgrade pill, plan badges, checkout modals, and sandbox tier switcher while billing stays in beta."},
        ],
    },
    {
        "version": "3.0.0",
        "date": "2026-12-27",
        "title": "Production-Ready Security, Auto-Updater & Cloudflare Workers Sync",
        "summary": (
            "Acme AI Studio v3.0.0 upgrades vault cryptography to NIST SP 800-38D AES-256-GCM "
            "(OpenSSL EVP with verified pure-Python fallback) + PBKDF2-SHA256 600k iterations, adds "
            "real in-app auto-updates via GitHub Releases, hardens the deployable Cloudflare Workers "
            "+ D1 sync backend with an in-app URL configurator & live connection tester, and adds a "
            "Security Health Checklist with redacted diagnostics."
        ),
        "changes": [
            {"type": "new", "text": "AES-256-GCM Vault & Cloud Sync Encryption (v2): upgrades all new secrets and cloud snapshots to NIST SP 800-38D AES-256-GCM with 128-bit auth tags, AAD binding, and OWASP PBKDF2-SHA256 600,000 iterations. Fully backward-compatible with v1 secrets, plus a 1-click upgrade button in Settings."},
            {"type": "new", "text": "Real In-App Auto-Updater (GitHub Releases): powered by electron-updater with live download progress bar, Restart & Install button, System Tray 'Check for Updates…', Topbar update pill, and clean GitHub Releases fallback on unsigned macOS/Linux builds."},
            {"type": "new", "text": "Production Cloudflare Workers Sync Backend + In-App Configurator: added PUT /v1/billing/plan, POST /v1/auth/change-password, D1 rate limiting, security headers, observability traces, and a 3-step deployment README. Paste your Workers URL on the Login Gate or Settings with live Test Connection latency check."},
            {"type": "new", "text": "Security Health Checklist & Redacted Diagnostics: 5-point readiness checklist in Settings plus 1-click Copy Redacted Diagnostics (zero secrets leaked)."},
        ],
    },
    {
        "version": "2.4.0",
        "date": "2026-12-27",
        "title": "Forced Login Gate & Remember This Device",
        "summary": (
            "Adds mandatory sign-in to access Acme AI Studio on both the backend REST API and desktop UI. "
            "Every time you reopen the app you are required to log in again unless you explicitly enable "
            "'Remember this device' (which can be toggled anytime in Account & Cloud Sync settings)."
        ),
        "changes": [
            {"type": "new", "text": "Forced Full-Screen Obsidian Login Gate: all workspace data and API endpoints return HTTP 401 while signed out — zero keys, passwords, notes, or chats are exposed until you authenticate."},
            {"type": "new", "text": "Remember This Device (Off by Default): unchecked on sign-in so reopening always prompts for your password. Toggle it on during login or anytime under Account & Cloud Sync to stay signed in on trusted machines."},
            {"type": "improved", "text": "Convenient Non-Sensitive Email Hint: remembers only your last email and backend mode in .sync_hint (never tokens or passwords) for fast re-login without weakening security."},
        ],
    },
    {
        "version": "2.3.2",
        "date": "2026-12-26",
        "title": "Obsidian IDE File Editor & v2.3 Stylesheet Fix",
        "summary": (
            "Fixes the unlinked v2.3 stylesheet so every Home Dashboard, Notes/SSH Vault, Breach Badge, "
            "Live TOTP bar, Workflow Log, and Storage Editor style loads properly — and upgrades the PRO+ "
            "file editor into a sleek dark obsidian IDE with synchronized line numbers, language detection, "
            "Tab 2-space indent, Word Wrap, Format JSON, Fullscreen Expand, and a live Ln/Col status bar."
        ),
        "changes": [
            {"type": "improved", "text": "Obsidian IDE File Editor: synchronized line-number gutter, language badge, Tab 2-space indent, Word Wrap toggle, 1-click Format JSON, Copy, Fullscreen Expand mode, dark scrollbars, and live Ln/Col/bytes status bar."},
            {"type": "improved", "text": "Consolidated All v2.3 Styles into components.css: fixed orphaned frontend/styles.css so Home Dashboard, Notes/SSH Vault, Breach Badges, Live TOTP bars, Workflow Logs, and Storage Editor render in full obsidian polish."},
        ],
    },
    {
        "version": "2.3.1",
        "date": "2026-12-26",
        "title": "PRO+ Interactive Local & Cloud Storage File Editor",
        "summary": (
            "Unlocks full in-app editing for local project folders and cloud storage buckets on PRO & MAX: "
            "browse subfolders, create files & folders, edit & save text/code/config with Ctrl+S, upload, "
            "rename/move, and delete — supporting Local Disk, Live S3/Cloudflare R2 (SigV4), Live Supabase "
            "Storage, and E2EE Synced Cloud Bucket Workspaces."
        ),
        "changes": [
            {"type": "new", "text": "PRO+ Interactive File Manager & Code Editor: drill into subfolders with breadcrumbs, create new files/folders, edit text/JSON/YAML/code with unsaved indicator & Ctrl+S save, upload files (up to 10 MB), rename/move, and delete."},
            {"type": "new", "text": "Real Cloud Storage Drivers: pure-stdlib AWS SigV4 client for S3 / Cloudflare R2 / MinIO and REST client for Supabase Storage when linked keys are attached — plus an E2EE-synced virtual cloud bucket workspace (`cloud_objects`) when working offline."},
            {"type": "improved", "text": "Strict Path Containment & Entitlements: all local paths reject traversal (`..`) and escapes outside project root; file read/write/upload/mkdir/rename/delete endpoints return HTTP 402 below PRO."},
        ],
    },
    {
        "version": "2.3.0",
        "date": "2026-12-25",
        "title": "Generous Free Tier, Home Dashboard, SSH/Notes Vault, HIBP Breach Check, Real Workflows & Browser Extension",
        "summary": (
            "Acme AI Studio v2.3.0 is the biggest everyday usability & security release yet: a generous Free tier "
            "(up to 15 API keys/PATs + 2 local projects + unlimited Passwords/2FA/Notes/SSH), a unified Home Dashboard, "
            "live ticking 2FA codes, privacy-safe Have I Been Pwned breach checks, real executable workflows, "
            "a Chrome/Edge/Brave autofill & key-capture extension, and cleaner navigation & obsidian confirmation modals."
        ),
        "changes": [
            {"type": "new", "text": "Generous Free Tier: create, edit & rotate up to 15 API keys/PATs and 2 local projects on Free — plus unlimited Passwords, Live 2FA, Breach Checks, Secure Notes, SSH Keys, Real Workflows & Browser Extension."},
            {"type": "new", "text": "Unified Home Dashboard & Cleaner Nav: welcoming Home tab with Quick-Start Checklist, KPI cards, pinned Quick-Copy favorites, Attention Needed alerts & Recent Activity; crisp 7-tab topbar with Tools & Admin in sidebar and a real Workspace Switcher."},
            {"type": "new", "text": "Encrypted Notes, Recovery Codes & SSH Key Vault (Free): store sensitive notes, backup codes, licenses, Wi-Fi passwords & generate Ed25519 SSH keypairs with E2EE cross-device sync (snapshot v4)."},
            {"type": "new", "text": "Privacy-Safe HIBP Breach Checker & Live 2FA Ticker: k-anonymity SHA-1 prefix checks (passwords never leave your device) + live ticking 6-digit TOTP codes with countdown bar."},
            {"type": "new", "text": "Real Executable Workflows + GitHub Automation: run Verify Keys, Ping Databases, Sync Project .env, HIBP Breach Audit, Git Status/Pull/Commit & Push (transient vault PAT auth), GitHub Releases, GitHub Actions dispatch, GitHub Issues, HTTP Webhooks & Shell commands with expandable live output logs."},
            {"type": "new", "text": "Companion Chrome/Edge/Brave Extension (browser-extension/): 1-click login autofill, copy 2FA codes, save logins, and capture API keys directly into Acme AI Studio via pairing token."},
            {"type": "improved", "text": "Trust & Polish: replaced all native confirm() popups with custom obsidian confirmation modals, moved Plan Tier Preview into a collapsed Developer & Sandbox section, and added Auto-Clear Clipboard setting."},
        ],
    },
    {
        "version": "2.2.1",
        "date": "2026-12-24",
        "title": "Self-Contained macOS & Linux Builds (Bundled Python 3.11 Runtime)",
        "summary": (
            "Fixes the macOS 'backend exited early (code=1)' startup error by bundling a relocatable, "
            "self-contained CPython 3.11.18 runtime inside the macOS (Apple Silicon & Intel) and Linux "
            "packages — zero Homebrew or system Python install required — plus clearer startup diagnostics."
        ),
        "changes": [
            {"type": "improved", "text": "macOS & Linux Zero-Dependency Runtime: bundled Astral CPython 3.11.18 inside Resources/python-runtime/ so macOS and Linux launch out of the box with no Python or Homebrew setup."},
            {"type": "improved", "text": "Hardened Backend Launcher: always adds APP_ROOT to sys.path, runs Python with -s and cleaned env vars (no PYTHONHOME/VIRTUAL_ENV pollution), uses writable dataDir cwd (safe under macOS App Translocation), validates sqlite3 on fallback, and displays stderr details in any Startup Error dialog."},
        ],
    },
    {
        "version": "2.2.0",
        "date": "2026-12-24",
        "title": "Free-Tier Password Manager, Generator & 2FA Authenticator",
        "summary": (
            "Adds a full-featured, zero-knowledge encrypted Password Manager available for FREE to all "
            "users — complete with a CSPRNG password & passphrase generator, strength & reuse detection, "
            "built-in RFC 6238 TOTP 2FA codes, CSV import/export, Command Palette & Spotlight integration, "
            "and automatic cross-device cloud sync."
        ),
        "changes": [
            {"type": "new", "text": "Free Password Manager Tab: save logins with URL, username, password, category, favorites, tags & notes — encrypted locally and synced across all devices on the Free plan."},
            {"type": "new", "text": "Password & Passphrase Generator + Strength/Reuse Audit: CSPRNG generator with entropy meter, automatic Weak/Fair/Good/Strong scoring, and HMAC-based duplicate password detection."},
            {"type": "new", "text": "Built-in 2FA TOTP Authenticator: store Base32 or otpauth:// secrets and copy live 6-digit codes with countdown right from your password list."},
            {"type": "new", "text": "CSV Import/Export & Quick-Copy: import from Chrome, Bitwarden, 1Password, Edge, or Firefox CSV; search & copy passwords from Cmd/Ctrl+K and Ctrl+Shift+Space Spotlight with auto-clearing clipboard."},
        ],
    },
    {
        "version": "2.1.1",
        "date": "2026-12-24",
        "title": "Balanced Plans Table, Auto-Connected Cloud Backend & UI Polish",
        "summary": (
            "Removes the 'MOST POPULAR' highlight for a cleaner 4-tier comparison table, adds an "
            "auto-starting embedded Acme Cloud Backend on 127.0.0.1:4899 for effortless Email + Password "
            "sign-in, and resolves Electron modal, tab bar, inspector width, and pop-out bugs."
        ),
        "changes": [
            {"type": "improved", "text": "Clean Balanced Plans Matrix: removed 'MOST POPULAR' banner and floating gem highlight from PRO; added subtle active-plan column indicator and distinct tier button accents."},
            {"type": "new", "text": "Connected Auto-Running Cloud Backend: Acme Cloud Backend (backend/sync_backend.py) runs automatically on http://127.0.0.1:4899 (plus Start-Cloud-Backend.bat for LAN hosting). Sign In & Create Account now require just Email + Password with live online status and plan tier syncing."},
            {"type": "improved", "text": "Full UI & Electron Debugging: replaced all 5 unsupported window.prompt() calls with native obsidian modals, fixed tab bar horizontal overflow, made topbar search responsive, auto-hid Right Inspector on wide tabs (Plans/Analytics/Playground/Security/Teams), added friendly upgrade redirects on HTTP 402, and wired Pop-Out Database Studio & Agent Logs."},
        ],
    },
    {
        "version": "2.1.0",
        "date": "2026-12-24",
        "title": "Plans & Monthly/Yearly Billing (PLUS, PRO, MAX) + Early Access Labs",
        "summary": (
            "New Chess.com-inspired side-by-side plan comparison matrix with glowing PRO highlight, "
            "real Stripe Checkout & webhook billing (plus local Sandbox checkout with invoice receipts), "
            "and working PRO & MAX Early Access Labs features."
        ),
        "changes": [
            {"type": "new", "text": "Chess.com-style Plans & Upgrade Tab: compare Free, PLUS (€4.99/mo), PRO (€9.99/mo, highlighted with floating gem), and MAX (€19.99/mo) with Monthly / Yearly (-33%) toggle, checkmarks, tooltips, and 7-day free trial."},
            {"type": "new", "text": "Real Stripe Billing & Invoices: Stripe Checkout, Billing Portal, HMAC-SHA256 webhook verification (app + sync servers), cancel/reactivate controls, invoice history, and Sandbox checkout for testing."},
            {"type": "new", "text": "PRO Early Access Labs: Smart Prompt Enhancer (also in AI Hub composer!) and Live .env Drift Detector comparing SHA-256 hashes without exposing plaintext."},
            {"type": "new", "text": "MAX Early Access Labs: Autonomous Key Rotation Advisor and 1-click Multi-Monitor Dev Workspace Layouts."},
        ],
    },
    {
        "version": "2.0.0",
        "date": "2026-12-24",
        "title": "Major Expansion: Streaming AI Hub, 4 New Tabs, Spotlight, Pop-Outs & Tiers",
        "summary": (
            "Acme AI Studio v2.0.0 delivers real-time SSE AI streaming, background efficiency & RAM sleep, "
            "4 major new tabs (Analytics, API Playground, Security Center, Teams & Time-Machine), System Tray + "
            "Ctrl+Shift+Space Quick-Copy Spotlight, Floating Mini AI pop-out window, OS Keychain quick-unlock, "
            "companion `acme` CLI, and Free/PLUS/PRO/MAX tier entitlements."
        ),
        "changes": [
            {"type": "new", "text": "AI Hub Overhaul: live SSE/NDJSON streaming with Stop/Regenerate/Copy, upgraded Markdown, 60s CLI cache, 1-click Sync Vault Keys, Ollama/LM Studio auto-detect, and background Sleep (free RAM)."},
            {"type": "new", "text": "4 Major New Tabs: Analytics & Spend Dashboard (PLUS+), API Playground with in-memory {{KEY:name}} injection (PRO+), Security Center & Repo Secret Scanner (PRO+), and Shared Team Vaults + 365-Day Revision Time-Machine (PRO+/MAX)."},
            {"type": "new", "text": "Desktop Power Windows & Tray: System Tray menu, Global Quick-Copy Spotlight (Ctrl+Shift+Space), auto-clearing clipboard, Floating Mini AI pop-out, and OS Keychain Quick-Unlock (safeStorage)."},
            {"type": "new", "text": "Developer Ecosystem: Code Snippets (curl/Python/Node/Go/.env), Smart Project .env Sync with .gitignore guard, Encrypted One-Time Secret Shares, and companion `acme` CLI (cli/acme_cli.py)."},
        ],
    },
    {
        "version": "1.8.0",
        "date": "2026-12-23",
        "title": "Cross-Device Account Login & Zero-Knowledge Cloud Sync",
        "summary": (
            "Sign in once to automatically save and sync EVERYTHING you do — all API keys, PATs, "
            "rotation history, databases, projects, workflows, AI accounts, chats, prompts, and settings — "
            "across Windows, macOS, and Linux with zero-knowledge End-to-End Encryption."
        ),
        "changes": [
            {
                "type": "new",
                "text": "Account Login & Device Manager: top-bar Sign In pill, Settings sync card, connected devices list with 1-click remote revocation, and live sync status indicator.",
            },
            {
                "type": "new",
                "text": "Two Zero-Knowledge E2EE Sync Backends: instant Cloud Drive Folder sync (OneDrive, iCloud, Dropbox, Google Drive) OR deployable HTTPS Sync Server (Cloudflare Workers + D1 or zero-dep Python server).",
            },
            {
                "type": "new",
                "text": "Automatic 'Save Everything You Do' Engine: debounced 2s auto-push after every change, 25s background poll, conflict-safe merge backups, and full 14-table snapshots.",
            },
            {
                "type": "organized",
                "text": "Added future-goals.md documenting the Free / PLUS / PRO / MAX roadmap and planned major expansions.",
            },
        ],
    },
    {
        "version": "1.7.0",
        "date": "2026-12-23",
        "title": "Master Password Lock, Live Key Verification & PAT Expiry/Rotation",
        "summary": (
            "Adds real master-password vault protection with working idle auto-lock, portable encrypted "
            ".acmevault backup/restore, strictly read-only live verification for API keys and PATs, and "
            "automatic expiration alerts with full secret rotation history."
        ),
        "changes": [
            {
                "type": "new",
                "text": "Master Password & Auto-Lock: wraps your local vault key with PBKDF2-HMAC-SHA256 (310,000 iterations), adds a full Lock Screen, top-bar Lock button, and working idle auto-lock.",
            },
            {
                "type": "new",
                "text": "Portable Encrypted Backups (.acmevault): export and restore your entire workspace — including secrets and rotation history — safely between Windows, macOS, and Linux.",
            },
            {
                "type": "new",
                "text": "Real Live API Key & PAT Verification: upgrades the Test button to read-only checks for OpenAI, Anthropic, Gemini, GitHub PATs (auto-detecting scopes & expiry), GitLab, Stripe, Groq, OpenRouter, DeepSeek, HuggingFace, Cloudflare, Resend, Slack, and npm.",
            },
            {
                "type": "new",
                "text": "PAT & API Key Expiration Alerts + Rotation History: date pickers with +30d/+90d/+1y presets, dynamic Expired/Expiring Soon banner & OS notifications, PATs/Expiring filter chips, scopes, and full secret rotation log.",
            },
        ],
    },
    {
        "version": "1.6.1",
        "date": "2026-12-23",
        "title": "Standalone Native Desktop Executables (Windows, macOS & Linux)",
        "summary": (
            "Acme AI Studio now ships as a true self-contained native desktop application with its own "
            "compiled backend binary, app icons, dynamic localhost port allocation, native Electron file "
            "pickers, and single-instance protection — zero Python or Node.js required for end users."
        ),
        "changes": [
            {
                "type": "new",
                "text": "Compiled standalone backend (acme-backend) bundled directly inside the desktop app via PyInstaller so users never need Python installed.",
            },
            {
                "type": "new",
                "text": "Native installers & executables: Windows NSIS installer + Portable .exe, macOS .dmg/.zip, and Linux .AppImage/.deb with generated app icons.",
            },
            {
                "type": "organized",
                "text": "Added single-instance lock, dynamic free-port fallback, native Electron file/folder dialogs, clean backend teardown, and GitHub Actions cross-platform release builds.",
            },
        ],
    },
    {
        "version": "1.6.0",
        "date": "2026-12-22",
        "title": "Background AI Runner & Native Obsidian Studio UI",
        "summary": (
            "Claude, Google Gemini, AI Studio, ChatGPT, and Perplexity now run silently inside a hidden "
            "background desktop window while your real chat history, messages, and prompt composer render "
            "natively in Acme AI Studio's matte obsidian theme."
        ),
        "changes": [
            {
                "type": "new",
                "text": "Native Obsidian Studio UI: view your real account chat history, markdown replies, code blocks with Copy buttons, and model badge right in the app's own dark aesthetic.",
            },
            {
                "type": "new",
                "text": "Background Desktop Runner: provider WebContentsViews stay live in a hidden 1280×860 host window with fast streaming sync (450ms while generating) and zero flicker.",
            },
            {
                "type": "new",
                "text": "Direct Context Composer: attach local project files, DB schemas, and personas straight to your prompt box (Ctrl+Enter to send), stop generation, start a new chat, or export Markdown.",
            },
            {
                "type": "organized",
                "text": "Clean Studio UI | Live Page toggle: switch to Live Page in 1 click whenever you need to sign in (Google Sign-In / SSO) or clear a browser verification check, then return seamlessly.",
            },
        ],
    },
    {
        "version": "1.5.0",
        "date": "2026-12-22",
        "title": "Real In-App Embedded AI Accounts — Claude, Gemini & ChatGPT Inside the App",
        "summary": (
            "Replaced the external-browser popup workaround with real embedded Electron WebContentsView "
            "tabs inside Acme AI Studio. Sign in once with your real Google, Anthropic, or OpenAI "
            "account and see 100% of your real chat history and real models right inside the app."
        ),
        "changes": [
            {
                "type": "new",
                "text": "Live AI Accounts tab: embeds claude.ai, gemini.google.com, aistudio.google.com, chatgpt.com, perplexity.ai (plus custom sites) directly inside the Electron app with a persistent shared session.",
            },
            {
                "type": "new",
                "text": "Clean Chrome User-Agent & OAuth popup routing so 'Continue with Google' completes seamlessly inside the app without session loss or security blocks.",
            },
            {
                "type": "new",
                "text": "Context Bridge toolbar above embedded chats: 1-click Copy Project File, Copy DB Schema, Insert Persona, Sign Out/Re-login, and Wide Canvas toggle.",
            },
            {
                "type": "organized",
                "text": "Added one-click Launch-Desktop-Electron launchers (Windows, macOS, Linux) and removed the v1.4.0 external-popup / fake email handoff flow.",
            },
        ],
    },
    {
        "version": "1.4.0",
        "date": "2026-12-22",
        "title": "Zero-API-Key Account Connections",
        "summary": "Added official subscription CLI detection (Claude Code, Gemini CLI, Google Antigravity, Codex CLI, GitHub Copilot CLI).",
        "changes": [
            {"type": "new", "text": "Official OAuth CLI detector and in-app runner adapters."},
        ],
    },
    {
        "version": "1.3.0",
        "date": "2026-12-22",
        "title": "Unified AI Hub — Local Agents, Compare Mode & Tokens",
        "summary": "Added Local Agents runner, Side-by-Side Compare mode, Prompt Library, Context Attachments, and Monthly Token Budgets.",
        "changes": [
            {"type": "new", "text": "Local Agents, Compare Mode, Prompt Library, and Token Budgets."},
        ],
    },
    {
        "version": "1.2.0",
        "date": "2026-12-21",
        "title": "Acme AI Studio — Darker Obsidian Theme",
        "summary": "Rebranded to Acme AI Studio, removed the macOS window bar, and deepened the matte dark palette.",
        "changes": [
            {"type": "organized", "text": "Cleaner header layout and deeper charcoal-obsidian palette."},
        ],
    },
]


def _parse_version(ver: str) -> Tuple[int, ...]:
    parts = []
    for chunk in (ver or "0.0.0").lstrip("vV").split("."):
        try:
            parts.append(int(chunk))
        except ValueError:
            parts.append(0)
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts[:3])


def get_update_info(last_seen_version: str, show_update_popups: bool = True) -> Dict[str, Any]:
    """Return current release info and whether an unseen update popup should display."""
    current = APP_VERSION
    last_seen = (last_seen_version or "").strip()
    is_newer = _parse_version(current) > _parse_version(last_seen) if last_seen else True
    has_unseen = bool(show_update_popups and (last_seen != current) and is_newer)
    return {
        "current_version": current,
        "last_seen_version": last_seen or "0.0.0",
        "has_unseen_update": has_unseen,
        "latest_release": RELEASES[0],
        "releases": RELEASES,
    }
