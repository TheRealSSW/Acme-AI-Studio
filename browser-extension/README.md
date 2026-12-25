# Acme AI Studio Companion — Browser Extension (Chrome / Edge / Brave)

1-click password autofill, live 2FA TOTP copy, and API key capture directly into your local encrypted **Acme AI Studio** vault (Free tier!).

## Install in 30 Seconds
1. Open Chrome (`chrome://extensions`), Edge (`edge://extensions`), or Brave (`brave://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this `browser-extension/` folder.
4. Click the **Acme AI Studio** extension icon, then paste your **Local Port** and **Pairing Token** from **Acme AI Studio → Settings → Browser Extension Pairing**.

## Security
- Strictly local communication (`http://127.0.0.1`).
- Protected by a random 32-character `X-Acme-Ext-Token` pairing token (rotatable anytime in Settings).
- Never sends passwords to external servers and respects Master Password vault lock.
