# Acme AI Studio — Cloud Sync Backends

Acme AI Studio uses **zero-knowledge End-to-End Encryption (E2EE)**: your password derives separate authentication and encryption keys locally on your device. Neither your password nor your plaintext secrets ever leave your device.

You can sync across Windows, macOS, and Linux in **two ways**:

## Option A: Cloud Drive Folder *(Zero Setup)*
Inside the app, click **Sign In** → choose **Cloud Drive Folder** → pick your **OneDrive**, **iCloud Drive**, **Dropbox**, **Google Drive**, or **Syncthing** folder. Create an account once, then sign in on your other devices pointing to the same synced folder.

## Option B: Cloudflare Workers + D1 *(Free Global HTTPS Server)*
1. Create a D1 database and apply the schema:
   ```bash
   cd cloud-sync/cloudflare-worker
   npx wrangler d1 create acme-sync-db
   # Paste the returned database_id into wrangler.toml
   npx wrangler d1 execute acme-sync-db --remote --file=schema.sql
   ```
2. Deploy the Worker:
   ```bash
   npx wrangler deploy
   ```
3. In Acme AI Studio, click **Sign In** → choose **Acme Cloud Server (HTTPS)** → enter your deployed Worker URL (`https://acme-ai-studio-sync.<you>.workers.dev`).

## Option C: Self-Hosted Python Server *(Zero Dependencies)*
Run on any VPS, Raspberry Pi, or home server:
```bash
python cloud-sync/python-server/sync_server.py --host 0.0.0.0 --port 4899 --data-dir ./sync_data
```
Put it behind HTTPS (Caddy, Nginx, or Cloudflare Tunnel) and enter the URL in the app.
