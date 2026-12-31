// Acme AI Studio v3.1.0 — Zero-Knowledge E2EE Sync Server (Cloudflare Workers + D1)
// Stores ONLY salted auth verifiers, opaque hashed session tokens, optional 2FA secrets,
// client-wrapped recovery blobs, and client-encrypted AES-256-GCM envelopes.

const WORKER_VERSION = "3.1.0";
const RATE_LIMIT_MAX_ATTEMPTS = 20;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
};

function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...SECURITY_HEADERS,
      ...CORS_HEADERS,
    },
  });
}

function logEvent(level, event, details = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, event, ...details }));
}

function toHex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex) {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return arr;
}

function randomHex(bytes = 16) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return toHex(buf);
}

async function sha256Hex(str) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return toHex(digest);
}

async function hashAuthKey(authKey, saltHex = null) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const keyMat = await crypto.subtle.importKey("raw", new TextEncoder().encode(authKey), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, keyMat, 256);
  return { saltHex: toHex(salt), verifierHex: toHex(bits) };
}

function timingSafeEq(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function bearerToken(req) {
  const hdr = req.headers.get("Authorization") || "";
  return hdr.startsWith("Bearer ") ? hdr.slice(7).trim() : "";
}

const B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function randomBase32(bytesLen = 20) {
  const bytes = new Uint8Array(bytesLen);
  crypto.getRandomValues(bytes);
  let bits = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    out += B32_ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  }
  return out;
}

function base32ToBytes(b32) {
  const clean = String(b32 || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const ch of clean) {
    const idx = B32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    bits += idx.toString(2).padStart(5, "0");
  }
  const out = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  }
  return out;
}

async function computeTotpAt(secretB32, counter, digits = 6) {
  const keyBytes = base32ToBytes(secretB32);
  if (!keyBytes.length) return "";
  const msg = new Uint8Array(8);
  let c = BigInt(counter);
  for (let i = 7; i >= 0; i--) {
    msg[i] = Number(c & 0xffn);
    c >>= 8n;
  }
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = sig[sig.length - 1] & 0x0f;
  const bin = ((sig[offset] & 0x7f) << 24) | (sig[offset + 1] << 16) | (sig[offset + 2] << 8) | sig[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

async function verifyTotp(secretB32, code, window = 1) {
  const clean = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean) || !secretB32) return false;
  const counter = Math.floor(Date.now() / 1000 / 30);
  for (let delta = -window; delta <= window; delta++) {
    const candidate = await computeTotpAt(secretB32, counter + delta, 6);
    if (candidate && timingSafeEq(candidate, clean)) return true;
  }
  return false;
}

async function checkRateLimit(env, req, action) {
  const ip = req.headers.get("CF-Connecting-IP") || req.headers.get("X-Forwarded-For") || "unknown";
  const key = `${action}:${ip}`;
  const now = Date.now();
  try {
    const row = await env.DB.prepare("SELECT count, window_start FROM rate_limits WHERE key = ?").bind(key).first();
    if (!row || now - Number(row.window_start) > RATE_LIMIT_WINDOW_MS) {
      await env.DB.prepare(
        `INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start`
      ).bind(key, now).run();
      return true;
    }
    const nextCount = Number(row.count) + 1;
    await env.DB.prepare("UPDATE rate_limits SET count = ? WHERE key = ?").bind(nextCount, key).run();
    if (nextCount > RATE_LIMIT_MAX_ATTEMPTS) {
      logEvent("warn", "rate_limited", { action, ip });
      return false;
    }
    return true;
  } catch {
    // Fail open gracefully if schema.sql hasn't created rate_limits yet
    return true;
  }
}

async function authDevice(env, req) {
  const tok = bearerToken(req);
  if (!tok) return null;
  const th = await sha256Hex(tok);
  const row = await env.DB.prepare(
    `SELECT d.id AS device_id, d.user_id, d.name AS device_name, u.email, u.display_name, u.plan_tier,
            u.totp_enabled, u.recovery_blob_json
     FROM devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash = ?`
  ).bind(th).first();
  if (!row) return null;
  await env.DB.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").bind(new Date().toISOString(), row.device_id).run();
  return row;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return jsonResp({ ok: true });
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method;

    try {
      if (method === "GET" && path === "/v1/health") {
        return jsonResp({
          ok: true,
          service: "acme-sync-worker",
          version: WORKER_VERSION,
          zero_knowledge: true,
          storage: "cloudflare-d1",
          timestamp: new Date().toISOString(),
        });
      }

      if (method === "POST" && path === "/v1/auth/register") {
        const allowed = await checkRateLimit(env, request, "register");
        if (!allowed) return jsonResp({ error: "Too many registration attempts. Please try again later." }, 429);

        const b = await request.json();
        const email = String(b.email || "").trim().toLowerCase();
        const authKey = String(b.auth_key || "");
        if (!email.includes("@") || authKey.length < 32) return jsonResp({ error: "Invalid email or auth key" }, 400);
        const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
        if (existing) return jsonResp({ error: "An account with this email already exists" }, 400);

        const uid = `usr_${randomHex(8)}`;
        const devId = `dev_${randomHex(6)}`;
        const token = `${randomHex(24)}${randomHex(16)}`;
        const tokenHash = await sha256Hex(token);
        const { saltHex, verifierHex } = await hashAuthKey(authKey);
        const displayName = String(b.display_name || "").trim() || email.split("@")[0];
        const now = new Date().toISOString();

        await env.DB.batch([
          env.DB.prepare(
            "INSERT INTO users (id, email, display_name, plan_tier, auth_salt, auth_verifier, created_at) VALUES (?, ?, ?, 'Free', ?, ?, ?)"
          ).bind(uid, email, displayName, saltHex, verifierHex, now),
          env.DB.prepare(
            "INSERT INTO devices (id, user_id, name, platform, token_hash, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
          ).bind(devId, uid, String(b.device_name || "Device"), String(b.platform || ""), tokenHash, now, now),
          env.DB.prepare(
            "INSERT INTO vaults (user_id, revision, envelope_json, updated_by_device, updated_at) VALUES (?, 0, '', '', ?)"
          ).bind(uid, now),
        ]);
        logEvent("info", "user_registered", { user_id: uid });
        return jsonResp({ token, device_id: devId, revision: 0, user: { id: uid, email, display_name: displayName, plan_tier: "Free" } }, 201);
      }

      if (method === "POST" && path === "/v1/auth/login") {
        const allowed = await checkRateLimit(env, request, "login");
        if (!allowed) return jsonResp({ error: "Too many login attempts. Please wait 15 minutes and try again." }, 429);

        const b = await request.json();
        const email = String(b.email || "").trim().toLowerCase();
        const authKey = String(b.auth_key || "");
        const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
        if (!user) return jsonResp({ error: "Invalid email or password" }, 401);
        const { verifierHex } = await hashAuthKey(authKey, user.auth_salt);
        if (!timingSafeEq(verifierHex, user.auth_verifier)) return jsonResp({ error: "Invalid email or password" }, 401);

        if (Number(user.totp_enabled || 0) === 1 && user.totp_secret) {
          const code = String(b.totp_code || "").trim();
          if (!code) {
            return jsonResp({ error: "Two-factor authentication code required", totp_required: true }, 403);
          }
          const ok2fa = await verifyTotp(user.totp_secret, code, 1);
          if (!ok2fa) {
            return jsonResp({ error: "Invalid 2FA authenticator code", totp_required: true }, 401);
          }
        }

        const devId = `dev_${randomHex(6)}`;
        const token = `${randomHex(24)}${randomHex(16)}`;
        const tokenHash = await sha256Hex(token);
        const now = new Date().toISOString();
        await env.DB.prepare(
          "INSERT INTO devices (id, user_id, name, platform, token_hash, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        ).bind(devId, user.id, String(b.device_name || "Device"), String(b.platform || ""), tokenHash, now, now).run();
        const vault = await env.DB.prepare("SELECT revision FROM vaults WHERE user_id = ?").bind(user.id).first();
        return jsonResp({
          token,
          device_id: devId,
          revision: vault ? Number(vault.revision) : 0,
          user: {
            id: user.id,
            email: user.email,
            display_name: user.display_name,
            plan_tier: user.plan_tier,
            totp_enabled: Number(user.totp_enabled || 0) === 1,
            has_recovery_kit: Boolean(user.recovery_blob_json),
          },
        });
      }

      if (method === "POST" && path === "/v1/auth/recover") {
        const allowed = await checkRateLimit(env, request, "recover");
        if (!allowed) return jsonResp({ error: "Too many recovery attempts. Please wait 15 minutes." }, 429);

        const b = await request.json();
        const email = String(b.email || "").trim().toLowerCase();
        const recoveryAuthKey = String(b.recovery_auth_key || "");
        const newAuthKey = String(b.new_auth_key || "");
        if (!email.includes("@") || recoveryAuthKey.length < 32 || newAuthKey.length < 32) {
          return jsonResp({ error: "Valid email, recovery key, and new password are required" }, 400);
        }
        const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
        if (!user || !user.recovery_salt || !user.recovery_verifier) {
          return jsonResp({ error: "No recovery kit configured for this account" }, 401);
        }
        const { verifierHex } = await hashAuthKey(recoveryAuthKey, user.recovery_salt);
        if (!timingSafeEq(verifierHex, user.recovery_verifier)) {
          return jsonResp({ error: "Invalid email or recovery key" }, 401);
        }
        const nextAuth = await hashAuthKey(newAuthKey);
        const devId = `dev_${randomHex(6)}`;
        const token = `${randomHex(24)}${randomHex(16)}`;
        const tokenHash = await sha256Hex(token);
        const now = new Date().toISOString();
        await env.DB.batch([
          env.DB.prepare("UPDATE users SET auth_salt = ?, auth_verifier = ? WHERE id = ?")
            .bind(nextAuth.saltHex, nextAuth.verifierHex, user.id),
          env.DB.prepare(
            "INSERT INTO devices (id, user_id, name, platform, token_hash, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
          ).bind(devId, user.id, String(b.device_name || "Device"), String(b.platform || ""), tokenHash, now, now),
        ]);
        const vault = await env.DB.prepare("SELECT revision FROM vaults WHERE user_id = ?").bind(user.id).first();
        logEvent("info", "account_recovered", { user_id: user.id });
        return jsonResp({
          token,
          device_id: devId,
          revision: vault ? Number(vault.revision) : 0,
          recovery_blob_json: user.recovery_blob_json || "",
          user: {
            id: user.id,
            email: user.email,
            display_name: user.display_name,
            plan_tier: user.plan_tier,
            totp_enabled: Number(user.totp_enabled || 0) === 1,
            has_recovery_kit: Boolean(user.recovery_blob_json),
          },
        });
      }

      if (method === "GET" && path.startsWith("/v1/shares/")) {
        const sid = decodeURIComponent(path.slice("/v1/shares/".length));
        const row = await env.DB.prepare("SELECT encrypted_blob_json, expires_at FROM one_time_shares WHERE id = ?").bind(sid).first();
        if (!row) return jsonResp({ error: "Share not found, expired, or already viewed" }, 404);
        await env.DB.prepare("DELETE FROM one_time_shares WHERE id = ?").bind(sid).run();
        if (row.expires_at < new Date().toISOString()) return jsonResp({ error: "Share expired" }, 404);
        return jsonResp({ blob: JSON.parse(row.encrypted_blob_json) });
      }

      if (method === "POST" && path === "/v1/billing/webhook") {
        const rawText = await request.text();
        if (env.STRIPE_WEBHOOK_SECRET) {
          const sigHdr = request.headers.get("Stripe-Signature") || "";
          let ts = "";
          const sigs = [];
          for (const part of sigHdr.split(",")) {
            const idx = part.indexOf("=");
            if (idx === -1) continue;
            const k = part.slice(0, idx).trim();
            const v = part.slice(idx + 1).trim();
            if (k === "t") ts = v;
            else if (k === "v1") sigs.push(v);
          }
          if (!ts || !sigs.length || Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > 300) {
            return jsonResp({ error: "Invalid Stripe-Signature" }, 400);
          }
          const key = await crypto.subtle.importKey(
            "raw",
            new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET),
            { name: "HMAC", hash: "SHA-256" },
            false,
            ["sign"]
          );
          const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${rawText}`));
          const expected = toHex(mac);
          if (!sigs.some((s) => timingSafeEq(expected, s))) {
            return jsonResp({ error: "Invalid Stripe-Signature" }, 400);
          }
        }
        const b = JSON.parse(rawText || "{}");
        let email = b.email || "";
        let tier = b.plan_tier || "Free";
        if (b.type === "checkout.session.completed") {
          const obj = b.data?.object || {};
          email = obj.customer_email || obj.metadata?.email || email;
          tier = obj.metadata?.plan_tier || "PRO";
        } else if (b.type === "customer.subscription.deleted") {
          email = b.data?.object?.metadata?.email || email;
          tier = "Free";
        }
        const cleanTier = ["Free", "PLUS", "PRO", "MAX"].includes(tier) ? tier : "Free";
        await env.DB.prepare("UPDATE users SET plan_tier = ? WHERE email = ?").bind(cleanTier, String(email).trim().toLowerCase()).run();
        return jsonResp({ ok: true });
      }

      const ctx = await authDevice(env, request);
      if (!ctx) return jsonResp({ error: "Unauthorized or revoked device session" }, 401);

      if (method === "POST" && path === "/v1/auth/change-password") {
        const b = await request.json();
        const currentKey = String(b.current_auth_key_hex || b.current_auth_key || "");
        const newKey = String(b.new_auth_key_hex || b.new_auth_key || "");
        if (currentKey.length < 32 || newKey.length < 32) {
          return jsonResp({ error: "Invalid current or new auth key" }, 400);
        }
        const user = await env.DB.prepare("SELECT auth_salt, auth_verifier FROM users WHERE id = ?").bind(ctx.user_id).first();
        if (!user) return jsonResp({ error: "User not found" }, 404);
        const { verifierHex } = await hashAuthKey(currentKey, user.auth_salt);
        if (!timingSafeEq(verifierHex, user.auth_verifier)) {
          return jsonResp({ error: "Current password is incorrect" }, 401);
        }
        const updated = await hashAuthKey(newKey);
        await env.DB.prepare(
          "UPDATE users SET auth_salt = ?, auth_verifier = ?, recovery_salt = '', recovery_verifier = '', recovery_blob_json = '' WHERE id = ?"
        ).bind(updated.saltHex, updated.verifierHex, ctx.user_id).run();
        return jsonResp({ ok: true });
      }

      if (method === "POST" && path === "/v1/auth/2fa/setup") {
        const secret = randomBase32(20);
        await env.DB.prepare("UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?")
          .bind(secret, ctx.user_id).run();
        const label = encodeURIComponent(`Acme AI Studio:${ctx.email}`);
        const otpauth_uri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent("Acme AI Studio")}&algorithm=SHA1&digits=6&period=30`;
        return jsonResp({ ok: true, secret, otpauth_uri });
      }

      if (method === "POST" && path === "/v1/auth/2fa/enable") {
        const b = await request.json();
        const user = await env.DB.prepare("SELECT totp_secret FROM users WHERE id = ?").bind(ctx.user_id).first();
        if (!user || !user.totp_secret) return jsonResp({ error: "Run 2FA setup first" }, 400);
        const valid = await verifyTotp(user.totp_secret, b.code, 1);
        if (!valid) return jsonResp({ error: "Invalid 6-digit authenticator code" }, 400);
        await env.DB.prepare("UPDATE users SET totp_enabled = 1 WHERE id = ?").bind(ctx.user_id).run();
        return jsonResp({ ok: true, totp_enabled: true });
      }

      if (method === "POST" && path === "/v1/auth/2fa/disable") {
        const b = await request.json();
        const user = await env.DB.prepare("SELECT totp_secret, totp_enabled, auth_salt, auth_verifier FROM users WHERE id = ?")
          .bind(ctx.user_id).first();
        if (!user) return jsonResp({ error: "User not found" }, 404);
        let verified = false;
        if (b.code && user.totp_secret) {
          verified = await verifyTotp(user.totp_secret, b.code, 1);
        }
        if (!verified && b.auth_key) {
          const { verifierHex } = await hashAuthKey(String(b.auth_key), user.auth_salt);
          verified = timingSafeEq(verifierHex, user.auth_verifier);
        }
        if (!verified && Number(user.totp_enabled || 0) === 1) {
          return jsonResp({ error: "Provide a valid 2FA code or your account password to disable 2FA" }, 401);
        }
        await env.DB.prepare("UPDATE users SET totp_secret = '', totp_enabled = 0 WHERE id = ?").bind(ctx.user_id).run();
        return jsonResp({ ok: true, totp_enabled: false });
      }

      if (method === "PUT" && path === "/v1/auth/recovery") {
        const b = await request.json();
        const recKey = String(b.recovery_auth_key || "");
        const blobJson = String(b.recovery_blob_json || "");
        if (recKey.length < 32 || !blobJson) {
          return jsonResp({ error: "Recovery auth key and wrapped blob are required" }, 400);
        }
        const { saltHex, verifierHex } = await hashAuthKey(recKey);
        await env.DB.prepare(
          "UPDATE users SET recovery_salt = ?, recovery_verifier = ?, recovery_blob_json = ? WHERE id = ?"
        ).bind(saltHex, verifierHex, blobJson, ctx.user_id).run();
        return jsonResp({ ok: true, has_recovery_kit: true });
      }

      if (method === "GET" && path === "/v1/billing/plan") {
        return jsonResp({ email: ctx.email, plan_tier: ctx.plan_tier });
      }

      if (method === "PUT" && path === "/v1/billing/plan") {
        const b = await request.json();
        const requested = String(b.plan_tier || "Free");
        const cleanTier = ["Free", "PLUS", "PRO", "MAX"].includes(requested) ? requested : "Free";
        await env.DB.prepare("UPDATE users SET plan_tier = ? WHERE id = ?").bind(cleanTier, ctx.user_id).run();
        return jsonResp({ ok: true, plan_tier: cleanTier });
      }

      if (method === "POST" && path === "/v1/shares") {
        const b = await request.json();
        const sid = `shr_${randomHex(10)}`;
        const ttlMin = Math.max(5, Math.min(10080, Number(b.ttl_minutes || 60)));
        const exp = new Date(Date.now() + ttlMin * 60000).toISOString();
        await env.DB.prepare(
          "INSERT INTO one_time_shares (id, encrypted_blob_json, expires_at, created_at) VALUES (?, ?, ?, ?)"
        ).bind(sid, JSON.stringify(b.blob || {}), exp, new Date().toISOString()).run();
        return jsonResp({ id: sid, expires_at: exp }, 201);
      }

      if (method === "GET" && path === "/v1/vault/revisions") {
        const res = await env.DB.prepare(
          "SELECT revision, updated_by_device, updated_at FROM vault_revisions WHERE user_id = ? ORDER BY revision DESC LIMIT 100"
        ).bind(ctx.user_id).all();
        return jsonResp({ revisions: res.results || [] });
      }

      if (method === "GET" && path.startsWith("/v1/vault/revisions/")) {
        const revNum = Number(path.slice("/v1/vault/revisions/".length));
        const row = await env.DB.prepare(
          "SELECT revision, envelope_json, updated_by_device, updated_at FROM vault_revisions WHERE user_id = ? AND revision = ?"
        ).bind(ctx.user_id, revNum).first();
        if (!row) return jsonResp({ error: "Revision not found" }, 404);
        return jsonResp({
          revision: Number(row.revision),
          envelope: JSON.parse(row.envelope_json),
          updated_by_device: row.updated_by_device,
          updated_at: row.updated_at,
        });
      }

      if (method === "POST" && path === "/v1/auth/logout") {
        await env.DB.prepare("DELETE FROM devices WHERE id = ?").bind(ctx.device_id).run();
        return jsonResp({ ok: true });
      }

      if (method === "GET" && path === "/v1/vault/meta") {
        const row = await env.DB.prepare("SELECT revision, updated_at, updated_by_device FROM vaults WHERE user_id = ?").bind(ctx.user_id).first();
        return jsonResp(row || { revision: 0, updated_at: "", updated_by_device: "" });
      }

      if (method === "GET" && path === "/v1/vault/snapshot") {
        const row = await env.DB.prepare("SELECT revision, envelope_json, updated_at, updated_by_device FROM vaults WHERE user_id = ?").bind(ctx.user_id).first();
        if (!row || !row.envelope_json) return jsonResp({ revision: 0, envelope: null, updated_at: "", updated_by_device: "" });
        return jsonResp({
          revision: Number(row.revision),
          envelope: JSON.parse(row.envelope_json),
          updated_at: row.updated_at,
          updated_by_device: row.updated_by_device,
        });
      }

      if (method === "PUT" && path === "/v1/vault/snapshot") {
        const b = await request.json();
        if (!b.envelope || !b.envelope.ciphertext) return jsonResp({ error: "Encrypted envelope required" }, 400);
        const baseRev = Number(b.base_revision || 0);
        const row = await env.DB.prepare("SELECT revision, envelope_json FROM vaults WHERE user_id = ?").bind(ctx.user_id).first();
        const curRev = row ? Number(row.revision) : 0;
        if (baseRev !== curRev) {
          return jsonResp({
            error: "Revision conflict",
            revision: curRev,
            envelope: row && row.envelope_json ? JSON.parse(row.envelope_json) : null,
          }, 409);
        }
        const newRev = curRev + 1;
        const now = new Date().toISOString();
        const envStr = JSON.stringify(b.envelope);
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO vaults (user_id, revision, envelope_json, updated_by_device, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               revision = excluded.revision,
               envelope_json = excluded.envelope_json,
               updated_by_device = excluded.updated_by_device,
               updated_at = excluded.updated_at`
          ).bind(ctx.user_id, newRev, envStr, ctx.device_id, now),
          env.DB.prepare(
            "INSERT INTO vault_revisions (user_id, revision, envelope_json, updated_by_device, updated_at) VALUES (?, ?, ?, ?, ?)"
          ).bind(ctx.user_id, newRev, envStr, ctx.device_id, now),
        ]);
        return jsonResp({ revision: newRev, updated_at: now });
      }

      if (method === "GET" && path === "/v1/devices") {
        const res = await env.DB.prepare(
          "SELECT id, name, platform, last_seen_at, created_at FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC"
        ).bind(ctx.user_id).all();
        return jsonResp({ devices: res.results || [] });
      }

      if (method === "DELETE" && path.startsWith("/v1/devices/")) {
        const devId = decodeURIComponent(path.slice("/v1/devices/".length));
        await env.DB.prepare("DELETE FROM devices WHERE id = ? AND user_id = ?").bind(devId, ctx.user_id).run();
        return jsonResp({ ok: true });
      }

      return jsonResp({ error: `Not found: ${path}` }, 404);
    } catch (err) {
      logEvent("error", "unhandled_error", { path, method, message: String(err?.message || err) });
      return jsonResp({ error: "Internal server error" }, 500);
    }
  },
};
