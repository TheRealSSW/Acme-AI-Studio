# Acme AI Studio — Future Goals & Tier Roadmap

Central living document tracking planned **MAJOR features**, **new tabs**, **detached windows**, **developer expansions**, and the **Free / PLUS / PRO / MAX** pricing & capability tiers.

> Every approved future feature, upgrade, or experiment should be logged in this file before or alongside implementation.

---

## Product Vision & Current Baseline (`v3.0.0`)

Acme AI Studio is a production-ready cross-platform native desktop executable (Windows `.exe` with `electron-updater` auto-updates, macOS `.app` zip, Linux Setup/portable) combining:
- NIST SP 800-38D **AES-256-GCM** encrypted API Key, PAT, Password, Live 2FA, Notes & SSH Vault (PBKDF2-SHA256 600k master password, idle auto-lock, `.acmevault` backup/restore, live verification, expiry alerts, rotation history)
- Forced Login Gate (`Remember this device` off by default) + zero-knowledge cross-device E2EE Cloud Sync (Cloud Drive Folder, local Python backend, or deployable **Cloudflare Workers + D1** backend with in-app URL configurator & live tester)
- Connected Databases & live SQLite Studio
- Projects & Cloud Storage Organizer (`.env` export + native pickers)
- Unified AI Hub (embedded Claude, Gemini, AI Studio, ChatGPT, Perplexity + Local Agents + Compare Mode + Prompt Library)
- Workflows & Activity Audit Log

---

## Planned Tier Architecture (Free → PLUS → PRO → MAX)

| Capability | Free | **PLUS** | **PRO** | **MAX** |
| --- | :---: | :---: | :---: | :---: |
| View Local Encrypted Vault (Read / Organize / Copy) | Included | Included | Included | Included |
| Create / Edit API Keys & PATs In-App | — *(view / organize)* | — *(view / organize)* | **Included (PRO+)** | Included |
| Manage Local AI Agents (Start/Stop/Logs/Config) | — | **Included (PLUS+)** | Included | Included |
| Edit Cloud & Local Storage Entries | View only | **Included (PLUS+)** | Included | Included |
| Master Password Lock & `.acmevault` Backups | Included | Included | Included | Included |
| Cross-Device Sync | Cloud Drive Folder (up to 2 devices) | Managed Cloud Sync (up to 5 devices) | Unlimited Devices | Unlimited + WebSocket Sync & 365-Day History |
| Global Quick-Copy Spotlight (`Ctrl+Shift+Space`) & System Tray | Basic tray | **Full + Auto-Clear Clipboard (PLUS+)** | Included | Included |
| Analytics & Spend Dashboard Tab | — | **Included (PLUS+)** | Full Forecasts | Full + Org Reports |
| API Playground & Request Inspector Tab | — | — | **Included (PRO+)** | Included |
| Floating Mini AI Window & Pop-out SQL Studio / Logs | — | — | **Included (PRO+)** | Full Multi-Monitor Layouts |
| Shared Team Vaults & RBAC | — | — | **Included (PRO+)** | Full + Approval Flows |
| Hardware Key / Biometric Unlock (Hello / Touch ID / YubiKey) | — | — | **Included (PRO+)** | Full + FIDO2 Enforced |
| Billing & Plan Entitlements Server (Stripe) | — | — | — | **Platform / MAX** |
| Real-Time WebSocket Sync + 365-Day Cloud Revision Rollback | — | — | — | **Included (MAX)** |

> **Current Tier Model (updated for `v2.3.0`, 2026-12-25):**
> - **Generous Free Tier** → Unlimited Passwords/Live 2FA/HIBP Breach Check, Unlimited Secure Notes/Recovery Codes/SSH Keys, up to **15 API keys/PATs**, **2 local projects**, Real Executable Workflows, Browser Extension Autofill, and E2EE Cross-Device Sync.
> - **PLUS** → Unlimited Local & Cloud Storage editing, Local AI Agent Management, Spotlight & Analytics.
> - **PRO** → Unlimited API Keys/PATs, API Playground, Repo Secret Scanner, Teams, Pop-Outs, CLI & PRO Early Access.
> - **MAX** → 365-Day Cloud Revision Rollback, 10 Team Seats & MAX Early Access.

---

## Major Feature & Expansion Ideas

### Additional Suggested Ideas by Tier
- **Free Tier (Adoption & Daily Value)**:
  - Read-only / import-friendly key vault with quick copy, masking, tags, search, and `Ctrl+K` palette
  - Offline password-protected `.acmevault` backup/restore & Master Password lock
  - Live API Key/PAT health check (`Test`) and expiration date alerts
  - Basic Database connection viewer & read-only SQL preview
  - Embedded AI Account switcher (`Live Page` & basic `Studio UI`)
  - Built-in `.env` viewer, syntax highlighting, and secret format detector
  - One-click **API Key Entropy / Strength Checker** & duplicate-key detector
  - Dark surface theme presets (`Obsidian`, `Midnight`, `Carbon`, `OLED`) & guided onboarding tour
- **PLUS Tier (Power Individual)**:
  - **Local AI Agent Management** (Ollama, LM Studio, llama.cpp, custom CLI scripts)
  - **Edit Cloud & Local Storage** (mount/edit buckets, regions, notes, and linked resources)
  - **Global Quick-Copy Spotlight Window (`Ctrl+Shift+Space`)** + full System Tray + auto-clear clipboard
  - **Analytics & Spend Dashboard Tab** (basic spend/token usage charts & alerts)
  - **Encrypted One-Time Secret Share Links** (self-destructing share URLs for contractors/teammates)
  - **Smart `.env` Sync + Code Snippet Generator** (`curl`, Python, Node.js, Go, `.gitignore` guard)
  - **Command Palette Macros & Favorites** (pin your top 5 keys/projects/DBs to the top of Spotlight)
  - **Scheduled Health Pings** (background check of key validity & DB latency every X hours)
- **PRO Tier (Professional Developer & Small Team)**:
  - **Create / Edit / Rotate API Keys & PATs In-App** (full lifecycle CRUD, rotation history, custom templates)
  - **Floating Mini AI Window + Pop-out SQL Studio / Agent Log Windows**
  - **API Playground & Request Inspector Tab** (Postman-style runner injecting `{{API_KEY}}` safely in memory)
  - **Shared Team Vaults & RBAC** (`Viewer` / `Editor` / `Admin` roles on E2EE collections)
  - **Hardware Key & Biometric Unlock** (Windows Hello, macOS Touch ID, Linux PAM, YubiKey/FIDO2)
  - **Security Center & Repo Secret Scanner** (scans local repos & Git history + pre-commit hook)
  - **`acme` Companion CLI** (`acme run --env prod -- npm start` with zero plaintext `.env` on disk)
  - **Browser Extension** (auto-capture newly generated keys/PATs from GitHub, OpenAI, Anthropic, Stripe)
  - **AI Prompt Versioning & Eval Benchmarks** (test prompts across models with side-by-side latency/cost scores)
- **MAX Tier (Enterprise, Automation & Scale)**:
  - **Real-Time WebSocket Sync + 365-Day Cloud Revision History & Rollback**
  - **Billing & Plan Entitlements Server** (Stripe-backed `Free`/`PLUS`/`PRO`/`MAX` licensing & seat limits)
  - **SSO (SAML 2.0 / OIDC)** & **SCIM** directory provisioning for organizations
  - **Automated Secret Rotation Connectors** (1-click / scheduled rotation for AWS IAM, Cloudflare, GitHub Apps, Stripe)
  - **Just-In-Time (JIT) Access & Approval Workflows** (request temporary 1-hour access to Production keys with Slack/Email approval)
  - **Tamper-Evident Compliance Audit Exports** (SOC 2 / ISO 27001 signed CSV/PDF/SIEM webhook streams)
  - **Dedicated Self-Hosted Enterprise Relay** (Docker/Kubernetes Helm chart with private region residency)
  - **Multi-Monitor Saved Workspace Layouts** (save & restore full multi-window desktop setups per project)
  - **Zero-Trust Mobile Companion App (iOS / Android)** with push-approve for JIT secret reveals

---

## Selected Roadmap Queue

Completed in **`v2.0.0`** (2026-12-24):

- [x] **[PLUS]** Manage Local AI Agents *(gated to PLUS+)*
- [x] **[PLUS]** Edit Cloud & Local Storage entries *(gated to PLUS+)*
- [x] **[PLUS]** Global Quick-Copy Spotlight Window (`Ctrl+Shift+Space`) + System Tray + Auto-Clear Clipboard
- [x] **[PLUS/PRO]** Analytics & Spend Dashboard Tab (cross-provider spend charts, token burn forecasts, key health scorecard)
- [x] **[PLUS]** Code Snippet Generator (`curl`/`Python`/`Node`/`Go`/`.env`) + Smart `.env` Sync with `.gitignore` guard
- [x] **[PLUS]** Encrypted One-Time Secret Shares (burn-after-read)
- [x] **[PRO]** Create / Edit API Keys in-app *(gated to PRO+)*
- [x] **[PRO]** Floating Mini AI Window + Pop-out Live Log Viewer
- [x] **[PRO]** API Playground & Request Inspector Tab (`{{KEY:Name}}` in-memory vault injection)
- [x] **[PRO]** Security Center & Repo Secret Scanner + Companion `acme` CLI (`cli/acme_cli.py`)
- [x] **[PRO/MAX]** Shared Team Vaults, RBAC, Audit CSV & OS Keychain Quick-Unlock (`safeStorage`)
- [x] **[MAX]** Billing & Plan Entitlements Endpoints + 365-Day Cloud & Local Revision Time-Machine
- [x] **[AI Hub]** Real SSE/NDJSON Streaming, Stop/Regenerate, Auto-Title, Sync Vault Keys, Ollama/LM Studio Auto-Detect & Background RAM Sleep

Future follow-ups still open for next milestones:
- [x] Purchasable PLUS / PRO / MAX monthly & yearly billing + Chess.com-style comparison UI + Stripe Checkout/Webhooks + PRO/MAX Early Access Labs *(completed in v2.1.0)*
- [x] Free-tier Password Manager, Generator, 2FA TOTP & CSV Import/Export *(completed in v2.2.0)*
- [x] Self-contained macOS & Linux builds with bundled CPython 3.11.18 *(completed in v2.2.1)*
- [x] Generous Free Tier (15 keys / 2 local projects), Home Dashboard, Cleaner Nav, Workspace Switcher, Encrypted Notes/SSH Vault, HIBP Breach Check, Live 2FA Ticker, Real Executable Workflows + GitHub Actions, Obsidian Confirm Modals & Chrome/Edge/Brave Companion Extension *(completed in v2.3.0)*
- [x] **[PRO+]** Interactive Local & Cloud Storage File Manager & Code Editor (Local Disk, Live S3/R2 SigV4, Live Supabase, Synced Bucket Workspace) *(completed in v2.3.1)*
- [x] Obsidian IDE File Editor & consolidated `components.css` *(completed in v2.3.2)*
- [x] Forced Login Gate (backend `401` + full-screen obsidian gate) & **Remember This Device** *(completed in v2.4.0)*
- [ ] Live hosted Stripe account & production Cloudflare Worker domain deployment
- [ ] Real WebSocket push server (upgrading 25s polling to sub-second)
- [ ] Firefox / Safari extension ports (building on `browser-extension/`)
- [ ] Mobile Companion App (iOS / Android) connected to the E2EE Sync Server
- [ ] SAML 2.0 / OIDC SSO + SCIM provisioning & automated provider rotation connectors

---

## Completed Milestones
- **v2.0.0 (2026-12-24)** — Major Expansion: Streaming AI Hub overhaul + RAM sleep, 4 new tabs (Analytics, API Playground, Security Center, Teams & Time-Machine), System Tray + Quick-Copy Spotlight, Floating Mini AI, OS Keychain Quick-Unlock, Snippets & `.env` Sync, `acme` CLI, Free/PLUS/PRO/MAX tier gating.
- **v1.8.0 (2026-12-23)** — Cross-Device Account Login & Zero-Knowledge E2EE Cloud Sync (Cloud Drive Folder + self-hosted Python & Cloudflare Workers D1 sync servers), 14-table full snapshot sync, device manager, `future-goals.md`.
- **v1.7.0 (2026-12-23)** — Master Password Lock (`PBKDF2-HMAC-SHA256` 310k), working idle auto-lock, encrypted `.acmevault` backup/restore, live read-only API Key/PAT verification, expiration alerts & rotation history.
- **v1.6.1 (2026-12-23)** — Standalone cross-platform native executables (`Acme AI Studio Setup.exe`, Portable `.exe`, macOS `.dmg`/`.zip`, Linux `.AppImage`/`.deb`), PyInstaller backend, custom app icons, 3-OS GitHub Actions workflow.
