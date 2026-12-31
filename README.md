# Acme AI Studio

**Your encrypted cross-platform desktop hub for API keys, PATs, passwords, 2FA, SSH keys, databases, projects, workflows, and AI — built for Windows, macOS, and Linux.**

![Version](https://img.shields.io/badge/version-v3.1.1-4f7cff?style=flat-square)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-385282?style=flat-square)
![Encryption](https://img.shields.io/badge/security-AES--256--GCM%20%7C%20E2EE-10b981?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)

---

## Why Acme AI Studio?

Developers juggle secrets across `.env` files, browser tabs, password managers, sticky notes, and terminal configs. **Acme AI Studio** brings everything into one fast, local-first, obsidian desktop app — **zero Python or Homebrew required** for end users, with optional zero-knowledge cross-device sync and a companion browser extension.

## Screenshots

| Home Dashboard | API Keys & PAT Vault |
| :---: | :---: |
| ![Home Dashboard](docs/screenshots/home-dashboard.png) | ![API Keys & PAT Vault](docs/screenshots/api-keys.png) |

| Obsidian IDE File Editor | Forced Login Gate & Recovery |
| :---: | :---: |
| ![Obsidian IDE File Editor](docs/screenshots/file-editor.png) | ![Login Gate](docs/screenshots/login-gate.png) |

---

## Key Features (`v3.1.1`)

- **Instant Zero-Knowledge Cloud Sync (Hosted Default)** — Connects out of the box to the hosted **Cloudflare Workers + D1** sync backend (AES-256-GCM envelopes) with 1-click switching to self-hosted, local (`127.0.0.1:4899`), or a **Cloud Drive Folder** (OneDrive, iCloud, Dropbox, Google Drive).
- **Account 2FA (TOTP), Emergency Recovery Kit & Change Password** — Protect your account sign-in with an authenticator app, generate an offline printable `ACME-...` recovery kit to rescue forgotten passwords safely, and rotate your account password anytime.
- **Broader One-Click Importers** — Import logins from **Bitwarden (`.json`)**, **KeePass 2.x (`.xml`)**, and **Chrome / 1Password / Edge / Firefox (`.csv`)**, plus import existing private keys directly from **`~/.ssh/`**.

- **Audited AES-256-GCM Cryptography** — All vault secrets and cloud sync envelopes use **NIST SP 800-38D AES-256-GCM** (OpenSSL EVP with verified pure-Python fallback, 128-bit auth tag, AAD binding) + **PBKDF2-SHA256 (600,000 iterations)**. Backward-compatible with `v1:` data with 1-click in-app upgrade.
- **In-App Auto-Updater (GitHub Releases)** — Native `electron-updater` checks on launch and from Settings/Tray, displays a live download progress bar and **Restart & Install** pill, and falls back gracefully to direct GitHub Releases download on unsigned macOS/Linux builds.
- **Deployable Cloudflare Workers Sync Backend** — Production-hardened Worker + D1 schema (`cloud-sync/cloudflare-worker/`) with rate limiting, security headers, observability traces, and an in-app URL configurator + live `/v1/health` latency tester right on the Sign In screen and Settings.
- **Forced Login & Remember This Device** — Full-screen obsidian login gate enforced on both UI and REST API (`HTTP 401` while signed out). Requires re-authentication every launch unless you opt in to **Remember this device** (off by default, toggleable anytime).
- **Unified Home Dashboard** — Quick-Start checklist, clickable KPIs, pinned **Quick-Copy** favorites (passwords, live 2FA, notes, API keys), **Attention Needed** alerts, Recent Activity, and a clean 7-tab topbar with a real **Workspace Switcher**.
- **Password Manager, Live 2FA & Breach Check** — Unlimited encrypted logins, CSPRNG password/passphrase generator, reuse & strength scoring, live ticking **6-digit TOTP codes**, privacy-safe **Have I Been Pwned k-anonymity** breach checks, and Chrome/Bitwarden/1Password CSV import/export.
- **API Keys & PAT Vault** — Unlimited encrypted API keys & PATs with tagging, masking, auto-clear copy, live verification (`OpenAI`, `Anthropic`, `GitHub`, `GitLab`, `Stripe`, `Cloudflare`, etc.), expiry alerts, rotation history, and `.env` import/export.
- **Encrypted Notes, Recovery Codes & SSH Key Vault** — Save sensitive notes, 2FA backup codes, software licenses, Wi-Fi passwords, and generate **Ed25519 SSH keypairs** (`ssh-keygen`) synced E2EE across devices.
- **Companion Browser Extension** — Manifest V3 extension for **Chrome, Edge, and Brave** (`browser-extension/`) with 1-click autofill, 2FA copy, Save Login, and API Key capture over local `127.0.0.1` pairing.
- **Unified AI Hub** — Embed `Claude`, `Gemini`, `Google AI Studio`, `ChatGPT`, and `Perplexity` side-by-side alongside local `Ollama`, `LM Studio`, `llama.cpp`, and CLI agents with real SSE streaming, parallel Compare Mode, Prompt Enhancer, and a Prompt Library.
- **Databases & Live SQLite Studio** — Test connections, browse tables, run SQL queries, and edit rows directly inside the app (with pop-out studio window support).
- **Projects, Cloud Storage & Interactive File Editor** — Link local folders and cloud buckets, browse subfolders, **create, edit, save (`Ctrl+S`), upload, rename & delete files directly in-app** (Local Disk, Live S3/R2 SigV4, Live Supabase Storage, or E2EE synced cloud workspace), sync `.env` safely with `.gitignore` guard, and run real multi-step workflows (`verify_keys`, `ping_dbs`, `sync_env`, `breach_audit`, `git_status`, `git_pull`, `git_commit_push`, `github:release`, `github:dispatch`, `github:issue`, `http:` webhooks, and `shell:` commands).
- **Analytics, API Playground, Secret Scanner & Time-Machine** — Built-in usage & spend dashboard, Postman-style API Playground with in-memory `{{KEY:name}}` injection, repo secret leak scanner, shared team vaults, and revision rollback.
- **Zero-Knowledge Cross-Device Sync** — Sync your entire encrypted workspace across Windows, macOS, and Linux using either a **Cloud Drive Folder** (OneDrive, iCloud, Dropbox, Google Drive) or a self-hosted **HTTPS Sync Server** (`cloud-sync/python-server/` or Cloudflare Workers + D1).

---

## Download & Install

Grab the latest installers from **[GitHub Releases](https://github.com/TheRealSSW/Acme-AI-Studio/releases/latest)**:

### Windows (`x64`)
- **Installer**: `Acme AI Studio Setup 3.1.1.exe` (recommended — supports in-app auto-updates)
- **Portable**: `Acme AI Studio 3.1.1.exe` (no install needed)
- Bundles native `acme-backend.exe` — zero external dependencies.

### macOS (`arm64` Apple Silicon & `x64` Intel)
- **Apple Silicon**: `Acme AI Studio-3.1.1-arm64-mac.zip`
- **Intel Mac**: `Acme AI Studio-3.1.1-x64-mac.zip`
- Unzip and drag **`Acme AI Studio.app`** into `/Applications`. Includes a self-contained CPython 3.11.18 runtime (no Homebrew or Python needed).
- *First-launch note for unsigned builds*: If macOS Gatekeeper warns that the app is damaged or from an unidentified developer, run once in Terminal:
  ```bash
  xattr -cr "/Applications/Acme AI Studio.app"
  ```

### Linux (`x64`)
- **Setup bundle**: `Acme-AI-Studio-3.1.1-Linux-Setup.tar.gz`
  ```bash
  tar -xzf Acme-AI-Studio-3.1.1-Linux-Setup.tar.gz
  cd Acme-AI-Studio-3.1.1-Linux-Setup
  ./Install-Linux.sh
  ```
  *(Run `./Install-Linux.sh --uninstall` to remove cleanly.)*
- **Portable tarball**: `acme-ai-studio-3.1.1.tar.gz`
- Includes a self-contained CPython 3.11.18 runtime — no system Python needed.

### Companion Browser Extension (Chrome / Edge / Brave)
1. Open `chrome://extensions`, `edge://extensions`, or `brave://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `browser-extension/` folder.
4. Click the extension icon and paste your **Local Port** & **Pairing Token** from **Acme AI Studio → Settings → Browser Extension Pairing**.

---

## Security & Privacy

- **Local-First Encryption**: All secrets are stored in a local SQLite database with **NIST SP 800-38D AES-256-GCM** encryption (OpenSSL EVP with verified pure-Python fallback, format `v2:<nonce12>:<ciphertext>:<tag16>`, AAD domain binding `v2:`) keyed by `.vault.key`. Legacy `v1:` data decrypts seamlessly and can be upgraded in one click.
- **Master Password Lock**: Optional **PBKDF2-SHA256 (600,000 iterations)** key wrapping, idle auto-lock, auto-masking reveals, auto-clearing clipboard, and OS Keychain quick-unlock.
- **Zero-Knowledge Sync**: Plaintext secrets are encrypted on-device before leaving your computer.
- **Privacy-Safe Breach Checks**: Have I Been Pwned uses k-anonymity — only the first **5 hex characters** of a SHA-1 hash are sent; passwords never leave your machine.
- **Local-Only API**: The backend binds strictly to `127.0.0.1`, and `/api/ext/*` requires a rotatable 32-char `X-Acme-Ext-Token` header with strict extension origin CORS.

Your data directory:
- **Windows**: `%LOCALAPPDATA%\AcmeAIStudio\`
- **macOS**: `~/Library/Application Support/AcmeAIStudio/`
- **Linux**: `~/.local/share/AcmeAIStudio/`

---

## Self-Hosted Cloud Sync Backend (Optional)

- **Windows**: `Start-Cloud-Backend.bat`
- **macOS**: `./Start-Cloud-Backend.command`
- **Linux**: `./Start-Cloud-Backend.sh`

Or deploy the production-ready **Cloudflare Worker + D1** sync backend in 3 minutes — see [`cloud-sync/cloudflare-worker/README.md`](cloud-sync/cloudflare-worker/README.md).

---

## Development & Building from Source

Requires **Node.js 18+** and **Python 3.9+** (only for building; packaged releases are self-contained).

```bash
# Development mode (Electron desktop app)
./Launch-Desktop-Electron.sh   # or .bat / .command

# Build native installers
cd electron
npm install
npm run dist:win               # Windows Setup + Portable .exe
npm run dist:mac               # macOS .dmg + .zip (run on macOS)
npm run dist:linux             # Linux .AppImage + .deb + .tar.gz (run on Linux)
```

### Automated Releases & Updates

Push a version tag (for example `v2.3.1`) to trigger [`.github/workflows/build-release.yml`](.github/workflows/build-release.yml), which builds native **Windows**, **macOS**, and **Linux** installers on GitHub Actions and publishes a GitHub Release automatically with generated release notes.

---

## Contributing & Roadmap

See [`future-goals.md`](future-goals.md) for the live roadmap and [`memory.md`](memory.md) for the engineering changelog. Issues and pull requests are welcome!

## License

Released under the [MIT License](LICENSE).
