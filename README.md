# Acme AI Studio

**Your encrypted cross-platform desktop hub for API keys, PATs, passwords, 2FA, SSH keys, databases, projects, workflows, and AI — built for Windows, macOS, and Linux.**

![Version](https://img.shields.io/badge/version-v2.4.0-4f7cff?style=flat-square)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-385282?style=flat-square)
![Encryption](https://img.shields.io/badge/security-Zero--Knowledge%20E2EE-10b981?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)

---

## Why Acme AI Studio?

Developers juggle secrets across `.env` files, browser tabs, password managers, sticky notes, and terminal configs. **Acme AI Studio** brings everything into one fast, local-first, obsidian desktop app — **zero Python or Homebrew required** for end users, with optional zero-knowledge cross-device sync and a companion browser extension.

## Key Features (`v2.4.0`)

- **Forced Login & Remember This Device** — Full-screen obsidian login gate enforced on both UI and REST API (`HTTP 401` while signed out). Requires re-authentication every launch unless you opt in to **Remember this device** (off by default, toggleable anytime).
- **Unified Home Dashboard** — Quick-Start checklist, clickable KPIs, pinned **Quick-Copy** favorites (passwords, live 2FA, notes, API keys), **Attention Needed** alerts, Recent Activity, and a clean 7-tab topbar with a real **Workspace Switcher**.
- **Password Manager, Live 2FA & Breach Check *(Free)*** — Unlimited encrypted logins, CSPRNG password/passphrase generator, reuse & strength scoring, live ticking **6-digit TOTP codes**, privacy-safe **Have I Been Pwned k-anonymity** breach checks, and Chrome/Bitwarden/1Password CSV import/export.
- **API Keys & PAT Vault *(Generous Free Tier)*** — Store, organize, tag, mask, auto-clear copy, live-verify (`OpenAI`, `Anthropic`, `GitHub`, `GitLab`, `Stripe`, `Cloudflare`, etc.), track expiry alerts & rotation history, and import/export `.env` files.
- **Encrypted Notes, Recovery Codes & SSH Key Vault *(Free)*** — Save sensitive notes, 2FA backup codes, software licenses, Wi-Fi passwords, and generate **Ed25519 SSH keypairs** (`ssh-keygen`) synced E2EE across devices.
- **Companion Browser Extension *(Free)*** — Manifest V3 extension for **Chrome, Edge, and Brave** (`browser-extension/`) with 1-click autofill, 2FA copy, Save Login, and API Key capture over local `127.0.0.1` pairing.
- **Unified AI Hub** — Embed `Claude`, `Gemini`, `Google AI Studio`, `ChatGPT`, and `Perplexity` side-by-side alongside local `Ollama`, `LM Studio`, `llama.cpp`, and CLI agents with real SSE streaming, parallel Compare Mode, and a Prompt Library.
- **Databases & Live SQLite Studio** — Test connections, browse tables, run SQL queries, and edit rows directly inside the app (with pop-out studio window support).
- **Projects, Cloud Storage & PRO+ Interactive File Editor** — Link local folders and cloud buckets, browse subfolders, **create, edit, save (`Ctrl+S`), upload, rename & delete files directly in-app on PRO & MAX** (Local Disk, Live S3/R2 SigV4, Live Supabase Storage, or E2EE synced cloud workspace), sync `.env` safely with `.gitignore` guard, and run real multi-step workflows (`verify_keys`, `ping_dbs`, `sync_env`, `breach_audit`, `git_status`, `git_pull`, `git_commit_push`, `github:release`, `github:dispatch`, `github:issue`, `http:` webhooks, and `shell:` commands).
- **Zero-Knowledge Cross-Device Sync** — Sync your entire encrypted workspace across Windows, macOS, and Linux using either a **Cloud Drive Folder** (OneDrive, iCloud, Dropbox, Google Drive) or a self-hosted **HTTPS Sync Server** (`cloud-sync/python-server/` or Cloudflare Workers + D1).

---

## Plans Overview

| Plan | Price | Highlights |
| :--- | :--- | :--- |
| **Free** | **€0** | Unlimited Passwords, Live 2FA & HIBP Breach Check · Unlimited Notes, Recovery Codes & SSH Keys · Up to **15 API keys/PATs** & **2 local projects** · Real Workflows · Browser Extension · E2EE Sync |
| **PLUS** | €4.99/mo | Everything in Free + **unlimited** local & cloud storage, Local AI Agent management, Quick-Copy Spotlight (`Ctrl+Shift+Space`), Analytics & `.env` Sync |
| **PRO** | €9.99/mo | Everything in PLUS + **unlimited** API keys/PATs, **Interactive Local & Cloud Storage File Editor**, API Playground, Repo Secret Scanner, Team Vaults, Pop-Outs, `acme` CLI & PRO Early Access Labs |
| **MAX** | €19.99/mo | Everything in PRO + 365-Day Cloud Revision Rollback, up to 10 Team Seats & MAX Early Access Labs |

---

## Download & Install

Grab the latest installers from **[GitHub Releases](https://github.com/TheRealSSW/Acme-AI-Studio/releases/latest)**:

### Windows (`x64`)
- **Installer**: `Acme AI Studio Setup 2.4.0.exe` (recommended)
- **Portable**: `Acme AI Studio 2.4.0.exe` (no install needed)
- Bundles native `acme-backend.exe` — zero external dependencies.

### macOS (`arm64` Apple Silicon & `x64` Intel)
- **Apple Silicon**: `Acme AI Studio-2.4.0-arm64-mac.zip`
- **Intel Mac**: `Acme AI Studio-2.4.0-x64-mac.zip`
- Unzip and drag **`Acme AI Studio.app`** into `/Applications`. Includes a self-contained CPython 3.11.18 runtime (no Homebrew or Python needed).
- *First-launch note for unsigned builds*: If macOS Gatekeeper warns that the app is damaged or from an unidentified developer, run once in Terminal:
  ```bash
  xattr -cr "/Applications/Acme AI Studio.app"
  ```

### Linux (`x64`)
- **Setup bundle**: `Acme-AI-Studio-2.4.0-Linux-Setup.tar.gz`
  ```bash
  tar -xzf Acme-AI-Studio-2.4.0-Linux-Setup.tar.gz
  cd Acme-AI-Studio-2.4.0-Linux-Setup
  ./Install-Linux.sh
  ```
  *(Run `./Install-Linux.sh --uninstall` to remove cleanly.)*
- **Portable tarball**: `acme-ai-studio-2.4.0.tar.gz`
- Includes a self-contained CPython 3.11.18 runtime — no system Python needed.

### Companion Browser Extension (Chrome / Edge / Brave)
1. Open `chrome://extensions`, `edge://extensions`, or `brave://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `browser-extension/` folder.
4. Click the extension icon and paste your **Local Port** & **Pairing Token** from **Acme AI Studio → Settings → Browser Extension Pairing**.

---

## Security & Privacy

- **Local-First Encryption**: All secrets are stored in a local SQLite database with authenticated Encrypt-then-MAC encryption (`SHA-256` keystream + `HMAC-SHA256`, format `v1:<nonce>:<ciphertext>:<mac>`) keyed by `.vault.key`.
- **Master Password Lock**: Optional PBKDF2-SHA256 (310,000 iterations) key wrapping, idle auto-lock, auto-masking reveals, auto-clearing clipboard, and OS Keychain quick-unlock.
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

Or deploy the included Cloudflare Worker + D1 relay under `cloud-sync/`.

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
