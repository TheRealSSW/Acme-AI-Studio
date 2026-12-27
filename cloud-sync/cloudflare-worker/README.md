# Acme AI Studio — Cloudflare Workers Sync Backend (v3.0.0)

Deploy your own **zero-knowledge, end-to-end encrypted (AES-256-GCM)** sync server on Cloudflare Workers + D1 in under 3 minutes. Cloudflare never sees your API keys, passwords, notes, or decryption keys — only salted auth verifiers and client-encrypted ciphertext envelopes.

## 1. Create the D1 database

```bash
cd cloud-sync/cloudflare-worker
npm install
npx wrangler login
npx wrangler d1 create acme-sync-db
```

Copy the printed `database_id` into `wrangler.toml` replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`.

## 2. Apply the schema & deploy

```bash
npx wrangler d1 execute acme-sync-db --remote --file=./schema.sql
npx wrangler deploy
```

Wrangler prints your live Worker URL, for example:
```
https://acme-ai-studio-sync.<your-subdomain>.workers.dev
```

*(Optional)* If you use Stripe billing webhooks, store your signing secret:
```bash
npx wrangler secret put STRIPE_WEBHOOK_SECRET
```

## 3. Connect Acme AI Studio

1. Open **Acme AI Studio**.
2. On the **Sign In** screen, expand **Sync Backend Options** (or go to **Settings → Account & Cross-Device Cloud Sync**).
3. Paste your `https://...workers.dev` URL.
4. Click **Test Connection** — you should see `✓ acme-sync-worker v3.0.0 · <latency>ms`.
5. Click **Save as Default** and sign in or create your account.

## Included Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/v1/health` | Health check (`version`, `zero_knowledge`, `storage`) |
| `POST` | `/v1/auth/register` | Create account (rate-limited) |
| `POST` | `/v1/auth/login` | Sign in & register device session (rate-limited) |
| `POST` | `/v1/auth/logout` | Revoke current device session |
| `POST` | `/v1/auth/change-password` | Update auth verifier |
| `GET` / `PUT` | `/v1/vault/snapshot` | Fetch / push E2EE AES-256-GCM vault envelope |
| `GET` | `/v1/vault/meta` | Lightweight revision metadata |
| `GET` | `/v1/vault/revisions` | Revision history list (Time-Machine) |
| `GET` | `/v1/vault/revisions/:rev` | Fetch historical encrypted snapshot |
| `GET` / `DELETE` | `/v1/devices` | List / revoke connected devices |
| `GET` / `PUT` | `/v1/billing/plan` | Sync plan tier across devices |
| `POST` | `/v1/billing/webhook` | Verified Stripe webhook handler |
| `POST` / `GET` | `/v1/shares` | One-time encrypted secret shares |
