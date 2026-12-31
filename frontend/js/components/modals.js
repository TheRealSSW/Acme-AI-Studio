// DevFlow Studio — Interactive modals & Command Palette (Cmd/Ctrl+K)

import { api } from "../api.js";
import { providerIcon, uiIcon } from "../icons.js";
import { downloadText, esc, state, toast } from "../state.js";

function modalRoot() {
  return document.getElementById("modal-root");
}

export function closeModal() {
  const root = modalRoot();
  if (root) root.innerHTML = "";
  document.dispatchEvent(new CustomEvent("acme:modal-closed"));
}

function mountModal({ title, bodyHtml, footerHtml, wide = false, onMount }) {
  window.acmeDesktop?.embedHide();
  const root = modalRoot();
  if (!root) return;
  root.innerHTML = `
    <div class="modal-backdrop" id="active-modal-backdrop">
      <div class="modal-panel ${wide ? "wide" : ""}">
        <div class="modal-header">
          <div class="modal-title">${esc(title)}</div>
          <button class="btn-icon" id="modal-close-x" title="Close">${uiIcon("x", 16)}</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ""}
      </div>
    </div>
  `;
  document.getElementById("modal-close-x")?.addEventListener("click", closeModal);
  document.getElementById("active-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "active-modal-backdrop") closeModal();
  });
  if (onMount) onMount(root);
}

function datePlusDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function bindExpiryPresets(container, inputName = "expires_at") {
  container.querySelectorAll("[data-exp-days]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.expDays;
      const inp = container.querySelector(`[name="${inputName}"]`);
      if (!inp) return;
      inp.value = val === "never" ? "" : datePlusDays(Number(val));
    });
  });
}

export function openKeyModal(existing, onSaved) {
  const isEdit = Boolean(existing);
  const k = existing || {
    name: "",
    provider: "openai",
    key_type: "api_key",
    category: "AI & LLM Models",
    environment: state.activeEnvPill || "Production",
    tags: ["AI"],
    status: "Active",
    expires_at: "",
    scopes: "",
    notes: "",
  };
  const providers = [
    ["openai", "OpenAI"],
    ["anthropic", "Claude / Anthropic"],
    ["google", "Google / Gemini / GCP"],
    ["github", "GitHub"],
    ["gitlab", "GitLab"],
    ["groq", "Groq"],
    ["openrouter", "OpenRouter"],
    ["deepseek", "DeepSeek"],
    ["pinecone", "Pinecone"],
    ["stripe", "Stripe"],
    ["aws", "AWS"],
    ["supabase", "Supabase"],
    ["huggingface", "HuggingFace"],
    ["cloudflare", "Cloudflare"],
    ["resend", "Resend"],
    ["slack", "Slack"],
    ["npm", "npm"],
    ["docker", "Docker Hub"],
    ["custom", "Custom"],
  ];
  const categories = [
    "AI & LLM Models",
    "Payments & Billing",
    "Cloud & Infrastructure",
    "Webhooks & Services",
  ];
  const keyTypes = [
    ["api_key", "API Key"],
    ["pat", "Personal Access Token (PAT)"],
    ["oauth", "OAuth Token"],
    ["webhook", "Webhook Secret"],
    ["service", "Service Account"],
  ];

  mountModal({
    title: isEdit ? `Edit Key — ${k.name}` : "Add API Key / PAT",
    bodyHtml: `
      <form id="key-modal-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Display Name</label>
          <input name="name" class="form-input" placeholder="e.g. OpenAI GPT-4o Prod or GitHub Release PAT" value="${esc(k.name)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Provider</label>
          <select name="provider" class="form-select">
            ${providers.map(([v, l]) => `<option value="${v}" ${k.provider === v ? "selected" : ""}>${l}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Key Type</label>
          <select name="key_type" class="form-select">
            ${keyTypes.map(([v, l]) => `<option value="${v}" ${(k.key_type || "api_key") === v ? "selected" : ""}>${l}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Category</label>
          <select name="category" class="form-select">
            ${categories.map((c) => `<option value="${esc(c)}" ${k.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Environment</label>
          <select name="environment" class="form-select">
            ${["Production", "Staging", "Development"].map((e) => `<option value="${e}" ${k.environment === e ? "selected" : ""}>${e}</option>`).join("")}
          </select>
        </div>
        <div class="form-field full">
          <label class="form-label">${isEdit ? "New Secret Value (leave blank to keep existing — changing logs rotation)" : "Secret API Key / Token"}</label>
          <input name="secret" type="password" class="form-input" style="font-family:var(--font-mono)" placeholder="sk-proj-... / ghp_... / sk-ant-..." ${isEdit ? "" : "required"} />
        </div>
        <div class="form-field">
          <label class="form-label">Expiration Date (optional)</label>
          <input name="expires_at" type="date" class="form-input" value="${esc(k.expires_at || "")}" />
          <div class="preset-pills">
            <button type="button" class="preset-pill" data-exp-days="30">+30d</button>
            <button type="button" class="preset-pill" data-exp-days="90">+90d</button>
            <button type="button" class="preset-pill" data-exp-days="365">+1y</button>
            <button type="button" class="preset-pill" data-exp-days="never">Never</button>
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Status (auto-updated when dated)</label>
          <select name="status" class="form-select">
            ${["Active", "Expiring in 3d", "Expired"].map((s) => `<option value="${s}" ${k.status === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Tags (comma separated)</label>
          <input name="tags" class="form-input" placeholder="AI, PAT, Production" value="${esc((k.tags || []).join(", "))}" />
        </div>
        <div class="form-field">
          <label class="form-label">Scopes / Permissions</label>
          <input name="scopes" class="form-input" placeholder="e.g. repo, read:org, models:read" value="${esc(k.scopes || "")}" />
        </div>
        <div class="form-field full">
          <label class="form-label">Notes</label>
          <textarea name="notes" class="form-textarea" style="font-family:var(--font-sans);min-height:58px" placeholder="Usage scope, rate limits, owner...">${esc(k.notes || "")}</textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="key-cancel-btn">Cancel</button>
      <button class="btn btn-primary" id="key-save-btn">${isEdit ? "Save Changes" : "Encrypt & Save Key"}</button>
    `,
    onMount: (root) => {
      bindExpiryPresets(root, "expires_at");
      document.getElementById("key-cancel-btn")?.addEventListener("click", closeModal);
      document.getElementById("key-save-btn")?.addEventListener("click", async () => {
        const form = document.getElementById("key-modal-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        const payload = {
          workspace_id: state.data.workspace.id,
          name: fd.get("name"),
          provider: fd.get("provider"),
          key_type: fd.get("key_type"),
          category: fd.get("category"),
          environment: fd.get("environment"),
          status: fd.get("status"),
          tags: fd.get("tags"),
          scopes: fd.get("scopes"),
          expires_at: fd.get("expires_at") || "",
          notes: fd.get("notes"),
        };
        const secret = fd.get("secret");
        if (secret) payload.secret = secret;
        try {
          if (isEdit) {
            await api.updateKey(k.id, payload);
            toast(`Updated "${payload.name}"`);
          } else {
            await api.createKey(payload);
            toast(`Encrypted & added "${payload.name}"`);
          }
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openRotateKeyModal(keyObj, onSaved) {
  mountModal({
    title: `Rotate Secret & History — ${keyObj.name}`,
    wide: true,
    bodyHtml: `
      <div class="vault-pw-box" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:8px">
            ${providerIcon(keyObj.provider, 18)}
            <span style="font-weight:600;color:#eef2fa">${esc(keyObj.name)}</span>
            <span class="key-pill">${esc(keyObj.key_preview)}</span>
          </div>
          <div style="font-size:11.5px;color:var(--text-muted)">
            Rotations: <strong style="color:#eef2fa">${keyObj.rotation_count || 0}</strong>
            ${keyObj.expires_at ? ` · Expires: <strong style="color:#eef2fa">${esc(keyObj.expires_at)}</strong>` : ""}
          </div>
        </div>
      </div>

      <form id="rotate-key-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">New Secret Value</label>
          <input name="new_secret" type="password" class="form-input" style="font-family:var(--font-mono)" placeholder="Paste rotated API key or PAT..." required />
        </div>
        <div class="form-field">
          <label class="form-label">Rotation Reason</label>
          <input name="reason" class="form-input" value="Scheduled rotation" placeholder="e.g. Expired, leaked, quarterly policy" />
        </div>
        <div class="form-field">
          <label class="form-label">New Expiration Date</label>
          <input name="expires_at" type="date" class="form-input" value="${esc(keyObj.expires_at || "")}" />
          <div class="preset-pills">
            <button type="button" class="preset-pill" data-exp-days="30">+30d</button>
            <button type="button" class="preset-pill" data-exp-days="90">+90d</button>
            <button type="button" class="preset-pill" data-exp-days="365">+1y</button>
            <button type="button" class="preset-pill" data-exp-days="never">Never</button>
          </div>
        </div>
        <div class="form-field full">
          <label class="form-label">Updated Scopes (optional)</label>
          <input name="scopes" class="form-input" value="${esc(keyObj.scopes || "")}" placeholder="e.g. repo, workflow" />
        </div>
      </form>

      <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border-subtle)">
        <div class="form-label" style="margin-bottom:8px">Rotation History</div>
        <div id="rotation-history-container" class="rotation-history-list">
          <div style="font-size:12px;color:var(--text-muted)">Loading history…</div>
        </div>
      </div>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="rot-cancel">Close</button>
      <button class="btn btn-primary" id="rot-submit">${uiIcon("refresh", 13)} Rotate &amp; Encrypt</button>
    `,
    onMount: async (root) => {
      bindExpiryPresets(root, "expires_at");
      document.getElementById("rot-cancel")?.addEventListener("click", closeModal);
      document.getElementById("rot-submit")?.addEventListener("click", async () => {
        const form = document.getElementById("rotate-key-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        try {
          await api.rotateKey(keyObj.id, {
            new_secret: fd.get("new_secret"),
            reason: fd.get("reason"),
            expires_at: fd.get("expires_at") || "",
            scopes: fd.get("scopes") || "",
          });
          toast(`Rotated "${keyObj.name}" and logged history`);
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });

      const histEl = document.getElementById("rotation-history-container");
      try {
        const res = await api.getKeyRotations(keyObj.id);
        const rows = res.rotations || [];
        if (!rows.length) {
          histEl.innerHTML = `<div style="font-size:12px;color:var(--text-muted)">No rotations recorded for this key yet.</div>`;
        } else {
          histEl.innerHTML = rows
            .map(
              (r) => `<div class="rotation-item">
                <div class="rotation-item-top">
                  <span>${esc(r.old_preview)} → ${esc(r.new_preview)}</span>
                  <span style="font-family:var(--font-sans);color:var(--text-muted);font-size:10.5px">${esc(r.rotated_at)}</span>
                </div>
                <div class="rotation-item-meta">${esc(r.reason || "Manual rotation")}</div>
              </div>`
            )
            .join("");
        }
      } catch (err) {
        histEl.innerHTML = `<div style="font-size:12px;color:var(--red-text)">${esc(err.message)}</div>`;
      }
    },
  });
}

export function openMasterPasswordModal(isProtected, mode, onSaved) {
  const isRemove = mode === "remove";
  const title = isRemove
    ? "Remove Master Password"
    : isProtected
    ? "Change Master Password"
    : "Set Master Password";

  mountModal({
    title,
    bodyHtml: `
      <form id="master-pw-form" class="form-grid">
        <div class="form-field full" style="font-size:12px;color:var(--text-muted);line-height:1.45">
          ${
            isRemove
              ? "Removing your master password stores your local vault key unprotected on disk and disables the Lock Screen."
              : "Your master password wraps your local vault encryption key with PBKDF2-HMAC-SHA256 (310,000 iterations). There is no recovery if forgotten."
          }
        </div>
        ${
          isProtected
            ? `<div class="form-field full">
                <label class="form-label">Current Master Password</label>
                <input name="current_password" type="password" class="form-input" required autofocus />
              </div>`
            : ""
        }
        ${
          isRemove
            ? ""
            : `<div class="form-field full">
                <label class="form-label">New Master Password (min 6 characters)</label>
                <input name="new_password" type="password" class="form-input" minlength="6" required ${isProtected ? "" : "autofocus"} />
              </div>
              <div class="form-field full">
                <label class="form-label">Confirm New Password</label>
                <input name="confirm_password" type="password" class="form-input" minlength="6" required />
              </div>`
        }
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="mpw-cancel">Cancel</button>
      <button class="btn ${isRemove ? "btn-danger" : "btn-primary"}" id="mpw-submit">${
      isRemove ? "Remove Password" : isProtected ? "Update Password" : "Enable Master Password"
    }</button>
    `,
    onMount: () => {
      document.getElementById("mpw-cancel")?.addEventListener("click", closeModal);
      document.getElementById("mpw-submit")?.addEventListener("click", async () => {
        const form = document.getElementById("master-pw-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        const cur = String(fd.get("current_password") || "");
        const next = String(fd.get("new_password") || "");
        const conf = String(fd.get("confirm_password") || "");
        if (!isRemove && next !== conf) {
          return toast("Passwords do not match", "error");
        }
        try {
          const res = await api.vaultSetPassword(cur, isRemove ? "" : next);
          toast(res.message || "Master password updated");
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openExportVaultModal() {
  mountModal({
    title: "Export Encrypted Vault (.acmevault)",
    bodyHtml: `
      <form id="export-vault-form" class="form-grid">
        <div class="form-field full" style="font-size:12px;color:var(--text-muted);line-height:1.45">
          Exports all API keys, PATs, rotation history, databases, projects, workflows, AI accounts, and prompts into a portable passphrase-encrypted <code>.acmevault</code> file (safe to move between Windows, macOS, and Linux).
        </div>
        <div class="form-field full">
          <label class="form-label">Backup Passphrase (min 6 characters)</label>
          <input name="passphrase" type="password" class="form-input" minlength="6" required autofocus />
        </div>
        <div class="form-field full">
          <label class="form-label">Confirm Passphrase</label>
          <input name="confirm" type="password" class="form-input" minlength="6" required />
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="ev-cancel">Cancel</button>
      <button class="btn btn-primary" id="ev-submit">${uiIcon("lock", 13)} Encrypt &amp; Download</button>
    `,
    onMount: () => {
      document.getElementById("ev-cancel")?.addEventListener("click", closeModal);
      document.getElementById("ev-submit")?.addEventListener("click", async () => {
        const form = document.getElementById("export-vault-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        const pw = String(fd.get("passphrase") || "");
        const conf = String(fd.get("confirm") || "");
        if (pw !== conf) return toast("Passphrases do not match", "error");
        try {
          const blob = await api.exportEncryptedVault(pw);
          const stamp = new Date().toISOString().slice(0, 10);
          downloadText(`acme-vault-backup-${stamp}.acmevault`, JSON.stringify(blob, null, 2), "application/json;charset=utf-8");
          toast("Downloaded encrypted .acmevault backup");
          closeModal();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openImportVaultModal(onSaved) {
  let loadedJson = null;
  mountModal({
    title: "Restore Encrypted Vault (.acmevault)",
    bodyHtml: `
      <form id="import-vault-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Select .acmevault Backup File</label>
          <input id="iv-file" type="file" accept=".acmevault,.json" class="form-input" style="padding:7px" />
        </div>
        <div class="form-field full">
          <label class="form-label">Or Paste Backup JSON</label>
          <textarea id="iv-paste" class="form-textarea" style="min-height:80px;font-family:var(--font-mono);font-size:11px" placeholder='{"format":"acme-vault-backup-v1", ...}'></textarea>
        </div>
        <div class="form-field">
          <label class="form-label">Backup Passphrase</label>
          <input name="passphrase" type="password" class="form-input" required />
        </div>
        <div class="form-field">
          <label class="form-label">Restore Mode</label>
          <select name="mode" class="form-select">
            <option value="merge">Merge (keep existing items)</option>
            <option value="replace">Replace (overwrite workspace)</option>
          </select>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="iv-cancel">Cancel</button>
      <button class="btn btn-primary" id="iv-submit">${uiIcon("upload", 13)} Decrypt &amp; Restore</button>
    `,
    onMount: () => {
      document.getElementById("iv-file")?.addEventListener("change", async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const text = await f.text();
        document.getElementById("iv-paste").value = text;
        try {
          loadedJson = JSON.parse(text);
          toast(`Loaded ${f.name}`);
        } catch {
          loadedJson = null;
          toast("Selected file is not valid JSON", "error");
        }
      });
      document.getElementById("iv-cancel")?.addEventListener("click", closeModal);
      document.getElementById("iv-submit")?.addEventListener("click", async () => {
        const form = document.getElementById("import-vault-form");
        if (!form.reportValidity()) return;
        let data = loadedJson;
        const pasted = document.getElementById("iv-paste").value.trim();
        if (pasted) {
          try {
            data = JSON.parse(pasted);
          } catch {
            return toast("Backup content is not valid JSON", "error");
          }
        }
        if (!data) return toast("Select a .acmevault file or paste backup JSON", "warning");
        const fd = new FormData(form);
        try {
          const res = await api.importEncryptedVault(data, String(fd.get("passphrase") || ""), String(fd.get("mode") || "merge"));
          const c = res.restored || {};
          toast(`Restored ${c.keys || 0} keys, ${c.databases || 0} DBs, ${c.projects || 0} projects`);
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openCheckoutModal(tier, cycle, onComplete) {
  const catalog = state.data?.entitlements?.catalog || [];
  const plan = catalog.find((p) => p.id === tier) || { id: tier, name: tier, price_monthly_eur: 0, price_yearly_monthly_eur: 0, price_yearly_total_eur: 0, trial_days: 0, tagline: "" };
  const billing = state.data?.billing || {};
  const isFree = plan.id === "Free";
  const hasTrial = !isFree && (plan.trial_days || 0) > 0;
  let useTrial = hasTrial;
  const priceIdKey = `${plan.id}_${cycle}`;
  const stripeReady = Boolean(billing.stripe_configured && billing.stripe_prices_configured?.[priceIdKey]);

  const computeSummary = () => {
    if (isFree) return "€0.00 / forever";
    if (useTrial) return `€0.00 today · then €${(cycle === "yearly" ? plan.price_yearly_total_eur : plan.price_monthly_eur).toFixed(2)} / ${cycle === "yearly" ? "year" : "month"}`;
    return `€${(cycle === "yearly" ? plan.price_yearly_total_eur : plan.price_monthly_eur).toFixed(2)} billed today`;
  };

  mountModal({
    title: isFree ? "Switch to Free Plan" : `Upgrade to ${plan.name} (${cycle === "yearly" ? "Yearly" : "Monthly"})`,
    bodyHtml: `
      <div class="vault-pw-box" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div>
            <div style="font-size:15px;font-weight:700;color:#eef2fa">${esc(plan.name)} Plan</div>
            <div style="font-size:12px;color:var(--text-muted)">${esc(plan.tagline)}</div>
          </div>
          <span class="key-type-badge ${plan.id === "MAX" ? "pat" : ""}">${esc(cycle.toUpperCase())}</span>
        </div>
        <div id="co-price-line" style="margin-top:10px;font-size:13px;font-weight:600;color:#5fd0ff">${esc(computeSummary())}</div>
      </div>

      ${
        hasTrial
          ? `<label class="toggle-row" style="margin-bottom:12px">
              <span>Start with <strong>${plan.trial_days}-day Free Trial</strong> (€0.00 charged today)</span>
              <input type="checkbox" class="toggle-switch" id="co-trial-toggle" checked />
            </label>`
          : ""
      }

      ${
        !isFree
          ? `<div class="form-field" style="margin-bottom:10px">
              <label class="form-label">Billing Email (for invoice receipt)</label>
              <input id="co-email" type="email" class="form-input" value="${esc(state.data?.sync?.email || "")}" placeholder="you@example.com" />
            </div>`
          : ""
      }

      <div style="font-size:11.5px;color:var(--text-muted);line-height:1.45">
        ${
          stripeReady
            ? "Stripe Live/Test Checkout is configured. Clicking <strong>Pay with Stripe</strong> opens Stripe's secure hosted checkout page in your browser."
            : "Stripe keys are not configured yet — activating via <strong>Sandbox Checkout</strong> immediately unlocks the tier locally with an invoice receipt so you can test the full billing flow."
        }
      </div>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="co-cancel">Cancel</button>
      ${
        !isFree && stripeReady
          ? `<button class="btn btn-primary" id="co-stripe-btn">Pay with Stripe</button>`
          : ""
      }
      <button class="btn ${stripeReady ? "btn-secondary" : "btn-primary"}" id="co-sandbox-btn">
        ${isFree ? "Confirm Downgrade" : stripeReady ? "Activate (Sandbox Test)" : useTrial ? `Start ${plan.trial_days}-Day Trial` : `Activate ${plan.name}`}
      </button>
    `,
    onMount: () => {
      document.getElementById("co-cancel")?.addEventListener("click", closeModal);
      document.getElementById("co-trial-toggle")?.addEventListener("change", (e) => {
        useTrial = e.target.checked;
        const line = document.getElementById("co-price-line");
        if (line) line.textContent = computeSummary();
      });
      const submit = async (mode) => {
        try {
          const email = document.getElementById("co-email")?.value || "";
          const res = await api.billingCheckout({
            plan_tier: plan.id,
            billing_cycle: cycle,
            use_trial: useTrial,
            customer_email: email,
            mode,
          });
          if (res.mode === "stripe" && res.checkout_url) {
            if (window.acmeDesktop?.openExternal) {
              await window.acmeDesktop.openExternal({ url: res.checkout_url });
            } else {
              window.open(res.checkout_url, "_blank");
            }
            toast("Opened Stripe Checkout in your browser");
          } else {
            toast(isFree ? "Switched to Free plan" : `${plan.name} plan activated!`);
            if (onComplete) await onComplete();
          }
          closeModal();
        } catch (err) {
          toast(err.message, "error");
        }
      };
      document.getElementById("co-stripe-btn")?.addEventListener("click", () => submit("stripe"));
      document.getElementById("co-sandbox-btn")?.addEventListener("click", () => submit("sandbox"));
    },
  });
}

export function openStripeConfigModal(onSaved) {
  const b = state.data?.billing || {};
  const prices = b.stripe_prices || {};
  mountModal({
    title: "Stripe Live / Test Configuration",
    wide: true,
    bodyHtml: `
      <form id="stripe-cfg-form" class="form-grid">
        <div class="form-field full" style="font-size:12px;color:var(--text-muted);line-height:1.45">
          Connect your own Stripe account to process real monthly &amp; yearly PLUS / PRO / MAX payments. Secret keys are encrypted locally in your vault.
        </div>
        <div class="form-field">
          <label class="form-label">Stripe Secret Key (${b.stripe_configured ? "configured — leave blank to keep" : "sk_test_... / sk_live_..."})</label>
          <input name="secret_key" type="password" class="form-input" style="font-family:var(--font-mono)" placeholder="sk_live_..." />
        </div>
        <div class="form-field">
          <label class="form-label">Webhook Signing Secret (whsec_...)</label>
          <input name="webhook_secret" type="password" class="form-input" style="font-family:var(--font-mono)" placeholder="whsec_..." />
        </div>
        <div class="form-field">
          <label class="form-label">PLUS Monthly Price ID</label>
          <input name="stripe_price_plus_monthly" class="form-input" style="font-family:var(--font-mono)" value="${esc(prices.PLUS_monthly || "")}" placeholder="price_..." />
        </div>
        <div class="form-field">
          <label class="form-label">PLUS Yearly Price ID</label>
          <input name="stripe_price_plus_yearly" class="form-input" style="font-family:var(--font-mono)" value="${esc(prices.PLUS_yearly || "")}" placeholder="price_..." />
        </div>
        <div class="form-field">
          <label class="form-label">PRO Monthly Price ID</label>
          <input name="stripe_price_pro_monthly" class="form-input" style="font-family:var(--font-mono)" value="${esc(prices.PRO_monthly || "")}" placeholder="price_..." />
        </div>
        <div class="form-field">
          <label class="form-label">PRO Yearly Price ID</label>
          <input name="stripe_price_pro_yearly" class="form-input" style="font-family:var(--font-mono)" value="${esc(prices.PRO_yearly || "")}" placeholder="price_..." />
        </div>
        <div class="form-field">
          <label class="form-label">MAX Monthly Price ID</label>
          <input name="stripe_price_max_monthly" class="form-input" style="font-family:var(--font-mono)" value="${esc(prices.MAX_monthly || "")}" placeholder="price_..." />
        </div>
        <div class="form-field">
          <label class="form-label">MAX Yearly Price ID</label>
          <input name="stripe_price_max_yearly" class="form-input" style="font-family:var(--font-mono)" value="${esc(prices.MAX_yearly || "")}" placeholder="price_..." />
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="sc-cancel">Cancel</button>
      <button class="btn btn-primary" id="sc-save">Save Stripe Settings</button>
    `,
    onMount: () => {
      document.getElementById("sc-cancel")?.addEventListener("click", closeModal);
      document.getElementById("sc-save")?.addEventListener("click", async () => {
        const fd = new FormData(document.getElementById("stripe-cfg-form"));
        const payload = Object.fromEntries(fd.entries());
        try {
          await api.saveStripeConfig(payload);
          toast("Saved Stripe billing configuration");
          closeModal();
          if (onSaved) await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openSnippetsModal(keyId, keyName) {
  let lang = "curl";
  let includeSecret = false;
  let data = null;

  async function renderSnip() {
    if (!data) {
      try {
        data = await api.getKeySnippets(keyId, includeSecret);
      } catch (err) {
        toast(err.message, "error");
        closeModal();
        return;
      }
    }
    const code = data.snippets?.[lang] || "";
    mountModal({
      title: `Code Snippets — ${keyName}`,
      wide: true,
      bodyHtml: `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap">
          <div class="segmented-group" style="width:auto">
            ${["curl", "python", "node", "go", "env"]
              .map((l) => `<button type="button" class="seg-btn ${lang === l ? "active" : ""}" data-snip-lang="${l}">${l.toUpperCase()}</button>`)
              .join("")}
          </div>
          <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--text-muted);cursor:pointer">
            <input type="checkbox" id="snip-inc-secret" ${includeSecret ? "checked" : ""} /> Include plaintext secret
          </label>
        </div>
        <pre class="pg-response-pre" style="min-height:170px"><code>${esc(code)}</code></pre>
      `,
      footerHtml: `
        <button class="btn btn-secondary" id="snip-close">Close</button>
        <button class="btn btn-primary" id="snip-copy">${uiIcon("copy", 12)} Copy Snippet</button>
      `,
      onMount: (root) => {
        document.getElementById("snip-close")?.addEventListener("click", closeModal);
        document.getElementById("snip-copy")?.addEventListener("click", async () => {
          if (includeSecret && window.acmeDesktop?.copySecret) {
            await window.acmeDesktop.copySecret({ text: code, clearSeconds: 20 });
            toast("Copied snippet (auto-clears in 20s)");
          } else {
            await navigator.clipboard.writeText(code);
            toast(`Copied ${lang.toUpperCase()} snippet`);
          }
        });
        document.getElementById("snip-inc-secret")?.addEventListener("change", async (e) => {
          includeSecret = e.target.checked;
          data = null;
          await renderSnip();
        });
        root.querySelectorAll("[data-snip-lang]").forEach((btn) => {
          btn.addEventListener("click", () => {
            lang = btn.dataset.snipLang;
            renderSnip();
          });
        });
      },
    });
  }
  renderSnip();
}

export function openAccountSyncModal(onSynced) {
  let activeAuthTab = "login"; // "login" | "register"
  let activeMode = "server";   // "server" | "folder"
  let savedEmail = "";
  let savedDisplayName = "";
  let savedDeviceName = "";
  let savedServerUrl = "";
  let savedSyncFolder = "";
  let authError = "";

  async function renderModal() {
    let sync = state.data?.sync;
    try {
      sync = await api.syncStatus();
      if (state.data) state.data.sync = sync;
    } catch {
      sync = sync || { logged_in: false, backend_online: false, default_server_url: "http://127.0.0.1:4899", detected_folders: [] };
    }

    if (sync.logged_in) {
      let devices = [];
      try {
        const res = await api.syncDevices();
        devices = res.devices || [];
      } catch {
        devices = [];
      }
      const statusLabels = {
        synced: "Synced",
        syncing: "Syncing…",
        pending: "Pending push…",
        error: "Sync error",
      };
      const dotCls = sync.status === "synced" ? "active" : sync.status === "error" ? "expired" : "expiring";
      mountModal({
        title: "Account & Cross-Device Cloud Sync",
        wide: true,
        bodyHtml: `
          <div class="vault-pw-box" style="margin-bottom:14px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
              <div>
                <div style="display:flex;align-items:center;gap:8px">
                  <span style="font-size:15px;font-weight:600;color:#eef2fa">${esc(sync.display_name || sync.email)}</span>
                </div>
                <div style="font-size:12px;color:var(--text-muted);margin-top:2px">${esc(sync.email)} · ${sync.mode === "server" ? esc(sync.server_url) : `Folder: ${esc(sync.sync_folder)}`}</div>
              </div>
              <span class="status-cell">
                <span class="status-dot ${dotCls}"></span>
                <span style="font-weight:600">${esc(statusLabels[sync.status] || sync.status)}</span>
              </span>
            </div>
            ${sync.last_error ? `<div class="lock-error" style="margin-top:10px">${esc(sync.last_error)}</div>` : ""}
          </div>

          <div class="project-link-grid" style="margin-bottom:14px">
            <div class="project-link-row"><span class="project-link-key">This Device</span><span class="project-link-val">${esc(sync.device_name || "Desktop")}</span></div>
            <div class="project-link-row"><span class="project-link-key">Cloud Revision</span><span class="project-link-val"><code>#${sync.remote_revision || 0}</code></span></div>
            <div class="project-link-row"><span class="project-link-key">Last Synced</span><span class="project-link-val">${esc(sync.last_synced_at || "Just now")}</span></div>
            <div class="project-link-row"><span class="project-link-key">Encryption</span><span class="project-link-val" style="color:var(--green-text)">Zero-Knowledge E2EE (PBKDF2 310k)</span></div>
          </div>

          <label class="toggle-row" style="margin-bottom:8px">
            <span>Auto-sync everything you do (2s debounce + 25s poll)</span>
            <input type="checkbox" class="toggle-switch" id="sync-auto-toggle" ${sync.auto_sync !== false ? "checked" : ""} />
          </label>
          <label class="toggle-row" style="margin-bottom:12px">
            <span>Remember this device (stay signed in when reopening)</span>
            <input type="checkbox" class="toggle-switch" id="sync-remember-toggle" ${sync.remember_device ? "checked" : ""} />
          </label>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">
            <button class="btn btn-primary btn-sm" id="sync-now-btn">${uiIcon("refresh", 12)} Sync Now</button>
            <button class="btn btn-secondary btn-sm" id="sync-pull-btn">Pull Latest from Cloud</button>
            <button class="btn btn-secondary btn-sm" id="sync-push-btn">Force Push Local</button>
            <button class="btn btn-danger btn-sm" id="sync-logout-btn" style="margin-left:auto">Sign Out</button>
          </div>

          <div style="padding-top:12px;border-top:1px solid var(--border-subtle)">
            <div class="form-label" style="margin-bottom:8px">Connected Devices (${devices.length})</div>
            <div class="device-list">
              ${
                devices.length
                  ? devices
                      .map(
                        (d) => `<div class="device-row">
                          <div>
                            <div style="font-size:12.5px;font-weight:600;color:#eef2fa">${esc(d.name)} ${d.is_current ? `<span class="key-type-badge" style="margin-left:4px">This Device</span>` : ""}</div>
                            <div style="font-size:11px;color:var(--text-muted)">${esc(d.platform || "Desktop")} · Last seen: ${esc(d.last_seen_at || "Recently")}</div>
                          </div>
                          ${
                            d.is_current
                              ? ""
                              : `<button class="btn btn-danger btn-sm" data-revoke-device="${esc(d.id)}">Revoke</button>`
                          }
                        </div>`
                      )
                      .join("")
                  : `<div style="font-size:12px;color:var(--text-muted)">No device list returned.</div>`
              }
            </div>
          </div>
        `,
        footerHtml: `<button class="btn btn-secondary" id="sync-close-btn">Close</button>`,
        onMount: (root) => {
          document.getElementById("sync-close-btn")?.addEventListener("click", closeModal);
          document.getElementById("sync-auto-toggle")?.addEventListener("change", async (e) => {
            try {
              const next = await api.syncUpdateSettings({ auto_sync: e.target.checked });
              if (state.data) state.data.sync = next;
              toast(e.target.checked ? "Auto-sync enabled" : "Auto-sync paused");
            } catch (err) {
              toast(err.message, "error");
            }
          });
          document.getElementById("sync-remember-toggle")?.addEventListener("change", async (e) => {
            try {
              const next = await api.syncUpdateSettings({ remember_device: e.target.checked });
              if (state.data) state.data.sync = next;
              toast(e.target.checked ? "This device will stay signed in" : "Login will be required on next launch");
            } catch (err) {
              toast(err.message, "error");
            }
          });
          const runSync = async (dir, msg) => {
            try {
              const next = await api.syncNow(dir);
              if (state.data) state.data.sync = next;
              toast(msg);
              await onSynced();
              await renderModal();
            } catch (err) {
              toast(err.message, "error");
            }
          };
          document.getElementById("sync-now-btn")?.addEventListener("click", () => runSync("auto", "Workspace synced across devices"));
          document.getElementById("sync-pull-btn")?.addEventListener("click", () => runSync("pull", "Pulled latest snapshot from cloud"));
          document.getElementById("sync-push-btn")?.addEventListener("click", () => runSync("push", "Pushed local workspace to cloud"));
          document.getElementById("sync-logout-btn")?.addEventListener("click", async () => {
            const ok = await openConfirmModal({
              title: "Sign out of Cloud Sync?",
              message: "Your local encrypted vault data stays completely intact on this device.",
              confirmLabel: "Sign Out",
              danger: true,
            });
            if (!ok) return;
            await api.syncLogout();
            toast("Signed out of Cloud Sync");
            await onSynced();
            closeModal();
          });
          root.querySelectorAll("[data-revoke-device]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              try {
                await api.syncRevokeDevice(btn.dataset.revokeDevice);
                toast("Device access revoked", "warning");
                await renderModal();
              } catch (err) {
                toast(err.message, "error");
              }
            });
          });
        },
      });
      return;
    }

    const detected = sync.detected_folders || [];
    const defaultServer = sync.default_server_url || "http://127.0.0.1:4899";
    const defaultFolder = savedSyncFolder || detected[0]?.path || "";
    const effectiveServer = savedServerUrl || defaultServer;
    const isOnline = Boolean(sync.backend_online);
    const keepAdvancedOpen = activeMode === "folder" || (savedServerUrl && savedServerUrl !== defaultServer);

    mountModal({
      title: activeAuthTab === "register" ? "Create Acme Cloud Account" : "Sign In to Acme Cloud",
      bodyHtml: `
        <div class="sync-backend-pill ${isOnline ? "online" : "offline"}">
          <span>${isOnline ? "● Connected to Acme Cloud Backend" : "● Local Backend Starting / Standby"}</span>
        </div>

        <div class="segmented-group" style="margin-bottom:14px">
          <button type="button" class="seg-btn ${activeAuthTab === "login" ? "active" : ""}" id="sync-tab-login">Sign In</button>
          <button type="button" class="seg-btn ${activeAuthTab === "register" ? "active" : ""}" id="sync-tab-register">Create Account</button>
        </div>

        <div id="sync-auth-error" class="lock-error" style="${authError ? "margin-bottom:12px" : "display:none;margin-bottom:12px"}">${esc(authError)}</div>

        <form id="sync-auth-form" class="form-grid">
          <div class="form-field full">
            <label class="form-label">Email</label>
            <input name="email" type="email" class="form-input" placeholder="you@example.com" value="${esc(savedEmail)}" required autofocus />
          </div>
          <div class="form-field full">
            <label class="form-label">Password ${activeAuthTab === "register" ? "(min 8 characters)" : ""}</label>
            <input name="password" type="password" class="form-input" placeholder="Enter your password" ${activeAuthTab === "register" ? 'minlength="8"' : ""} required />
          </div>
          ${
            activeAuthTab === "register"
              ? `<div class="form-field full">
                  <label class="form-label">Display Name (optional)</label>
                  <input name="display_name" class="form-input" placeholder="Alex Rivera" value="${esc(savedDisplayName)}" />
                </div>`
              : ""
          }

          <div class="form-field full">
            <label class="auth-remember-box" style="margin-top:2px">
              <input type="checkbox" name="remember_device" />
              <span><strong>Remember this device</strong><small>Stay signed in when reopening Acme AI Studio</small></span>
            </label>
          </div>
          <div class="form-field full">
            <details class="sync-advanced-details" ${keepAdvancedOpen ? "open" : ""}>
              <summary>Advanced sync options (Custom Server URL, Device Name, or Cloud Drive Folder)</summary>
              <div class="form-grid" style="margin-top:4px">
                <div class="form-field full">
                  <label class="form-label">Sync Backend</label>
                  <div class="segmented-group">
                    <button type="button" class="seg-btn ${activeMode === "server" ? "active" : ""}" id="sync-mode-server">Acme Cloud Server</button>
                    <button type="button" class="seg-btn ${activeMode === "folder" ? "active" : ""}" id="sync-mode-folder">Cloud Drive Folder</button>
                  </div>
                </div>
                ${
                  activeMode === "folder"
                    ? `<div class="form-field full">
                        <label class="form-label">Cloud-Synced Folder (OneDrive, iCloud, Dropbox, Google Drive)</label>
                        <div style="display:flex;gap:8px">
                          <input id="sync-folder-input" name="sync_folder" class="form-input" placeholder="Select folder..." value="${esc(defaultFolder)}" ${activeMode === "folder" ? "required" : ""} />
                          <button type="button" class="btn btn-secondary" id="sync-browse-folder">Browse</button>
                        </div>
                        ${
                          detected.length
                            ? `<div class="cloud-folder-pills">
                                ${detected.map((f) => `<button type="button" class="preset-pill" data-pick-cloud="${esc(f.path)}">${esc(f.label)}</button>`).join("")}
                              </div>`
                            : ""
                        }
                      </div>`
                    : `<div class="form-field full">
                        <label class="form-label">Acme Cloud Server URL (Cloudflare Workers or Self-Hosted)</label>
                        <input id="sync-server-url-input" name="server_url" type="url" class="form-input" placeholder="${esc(defaultServer)}" value="${esc(effectiveServer)}" />
                        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
                          <button type="button" class="btn btn-secondary btn-sm" id="sync-test-server-btn">Test Connection</button>
                          <button type="button" class="btn btn-secondary btn-sm" id="sync-save-server-btn">Save as Default</button>
                        </div>
                        <div id="sync-server-probe-result" style="display:none;margin-top:6px"></div>
                      </div>`
                }
                <div class="form-field full">
                  <label class="form-label">Device Name (optional)</label>
                  <input name="device_name" class="form-input" placeholder="e.g. Work Laptop, Home Desktop" value="${esc(savedDeviceName)}" />
                </div>
              </div>
            </details>
          </div>
          <button type="submit" style="display:none" aria-hidden="true"></button>
        </form>
      `,
      footerHtml: `
        <button class="btn btn-secondary" id="sync-cancel-btn">Cancel</button>
        <button class="btn btn-primary" id="sync-submit-btn">${activeAuthTab === "register" ? "Create Account &amp; Sync" : "Sign In &amp; Sync"}</button>
      `,
      onMount: (root) => {
        const snapshotDraft = () => {
          const form = document.getElementById("sync-auth-form");
          if (!form) return;
          const fd = new FormData(form);
          savedEmail = String(fd.get("email") || "");
          savedDisplayName = String(fd.get("display_name") || savedDisplayName);
          savedDeviceName = String(fd.get("device_name") || "");
          if (fd.has("server_url")) savedServerUrl = String(fd.get("server_url") || "");
          if (fd.has("sync_folder")) savedSyncFolder = String(fd.get("sync_folder") || "");
        };

        const submitAuth = async () => {
          const form = document.getElementById("sync-auth-form");
          if (!form || !form.reportValidity()) return;
          const errEl = document.getElementById("sync-auth-error");
          if (errEl) { errEl.style.display = "none"; errEl.textContent = ""; }
          authError = "";
          const btn = document.getElementById("sync-submit-btn");
          if (btn) {
            btn.disabled = true;
            btn.textContent = "Encrypting & Syncing…";
          }
          const fd = new FormData(form);
          const payload = {
            mode: activeMode,
            email: String(fd.get("email") || ""),
            password: String(fd.get("password") || ""),
            display_name: String(fd.get("display_name") || ""),
            device_name: String(fd.get("device_name") || ""),
            sync_folder: String(fd.get("sync_folder") || savedSyncFolder || ""),
            server_url: String(fd.get("server_url") || savedServerUrl || defaultServer),
            remember_device: Boolean(form.querySelector('[name="remember_device"]')?.checked),
          };
          try {
            const res = activeAuthTab === "register" ? await api.syncRegister(payload) : await api.syncLogin(payload);
            if (state.data) state.data.sync = res;
            toast(activeAuthTab === "register" ? "Account created & workspace synced!" : "Signed in & workspace synced!");
            await onSynced();
            await renderModal();
          } catch (err) {
            authError = err.message || "Authentication failed.";
            if (errEl) {
              errEl.textContent = authError;
              errEl.style.display = "";
            }
            if (btn) {
              btn.disabled = false;
              btn.textContent = activeAuthTab === "register" ? "Create Account & Sync" : "Sign In & Sync";
            }
          }
        };

        document.getElementById("sync-cancel-btn")?.addEventListener("click", closeModal);
        document.getElementById("sync-tab-login")?.addEventListener("click", () => { snapshotDraft(); authError = ""; activeAuthTab = "login"; renderModal(); });
        document.getElementById("sync-tab-register")?.addEventListener("click", () => { snapshotDraft(); authError = ""; activeAuthTab = "register"; renderModal(); });
        document.getElementById("sync-mode-server")?.addEventListener("click", () => { snapshotDraft(); activeMode = "server"; renderModal(); });
        document.getElementById("sync-mode-folder")?.addEventListener("click", () => { snapshotDraft(); activeMode = "folder"; renderModal(); });
        document.getElementById("sync-browse-folder")?.addEventListener("click", async () => {
          const res = await api.pickFolder().catch(() => ({ path: null }));
          if (res?.path) {
            savedSyncFolder = res.path;
            const inp = document.getElementById("sync-folder-input");
            if (inp) inp.value = res.path;
          }
        });
        document.getElementById("sync-test-server-btn")?.addEventListener("click", async () => {
          const inp = document.getElementById("sync-server-url-input");
          const out = document.getElementById("sync-server-probe-result");
          const btn = document.getElementById("sync-test-server-btn");
          if (!inp || !out) return;
          if (btn) { btn.disabled = true; btn.textContent = "Testing…"; }
          try {
            const p = await api.syncTestServer(inp.value.trim());
            out.className = `probe-status-pill ${p.ok ? "ok" : "err"}`;
            out.textContent = p.ok
              ? `✓ ${p.service || "sync-server"}${p.version ? ` v${p.version}` : ""} · ${p.latency_ms}ms · Zero-Knowledge`
              : `✗ ${p.error || "Connection failed"}`;
            out.style.display = "inline-flex";
          } catch (err) {
            out.className = "probe-status-pill err";
            out.textContent = `✗ ${err.message}`;
            out.style.display = "inline-flex";
          } finally {
            if (btn) { btn.disabled = false; btn.textContent = "Test Connection"; }
          }
        });
        document.getElementById("sync-save-server-btn")?.addEventListener("click", async () => {
          const inp = document.getElementById("sync-server-url-input");
          if (!inp) return;
          try {
            const sy = await api.syncSetDefaultServer(inp.value.trim());
            if (state.data) state.data.sync = sy;
            savedServerUrl = sy.default_server_url;
            toast("Default cloud backend saved", "success");
          } catch (err) {
            toast(err.message, "error");
          }
        });
        root.querySelectorAll("[data-pick-cloud]").forEach((btn) => {
          btn.addEventListener("click", () => {
            savedSyncFolder = btn.dataset.pickCloud;
            const inp = document.getElementById("sync-folder-input");
            if (inp) inp.value = btn.dataset.pickCloud;
          });
        });
        document.getElementById("sync-auth-form")?.addEventListener("submit", (e) => {
          e.preventDefault();
          submitAuth();
        });
        document.getElementById("sync-submit-btn")?.addEventListener("click", submitAuth);
      },
    });
  }

  renderModal();
}

export function openImportEnvModal(onSaved) {
  mountModal({
    title: "Bulk Import Keys from .env",
    bodyHtml: `
      <div class="form-field">
        <label class="form-label">Paste KEY=VALUE lines (comments ignored)</label>
        <textarea id="import-env-text" class="form-textarea" style="min-height:140px" placeholder="OPENAI_API_KEY=sk-proj-...\nANTHROPIC_API_KEY=sk-ant-...\nSTRIPE_SECRET=sk_live_..."></textarea>
      </div>
      <div class="form-field">
        <label class="form-label">Target Environment</label>
        <select id="import-env-target" class="form-select">
          <option value="Development">Development</option>
          <option value="Staging">Staging</option>
          <option value="Production">Production</option>
        </select>
      </div>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="imp-cancel">Cancel</button>
      <button class="btn btn-primary" id="imp-submit">${uiIcon("upload", 13)} Import & Encrypt</button>
    `,
    onMount: () => {
      document.getElementById("imp-cancel")?.addEventListener("click", closeModal);
      document.getElementById("imp-submit")?.addEventListener("click", async () => {
        const text = document.getElementById("import-env-text").value;
        const env = document.getElementById("import-env-target").value;
        if (!text.trim()) return toast("Paste at least one KEY=VALUE line", "warning");
        try {
          const res = await api.importEnv({
            env_text: text,
            environment: env,
            workspace_id: state.data.workspace.id,
          });
          toast(`Imported ${res.imported} key(s) into encrypted vault`);
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openDbModal(existing, onSaved) {
  const isEdit = Boolean(existing);
  const d = existing || {
    name: "",
    engine: "postgres",
    host: "localhost",
    port: 5432,
    db_name: "",
    username: "",
    file_path: "",
    environment: "Development",
    status: "Connected",
    notes: "",
    tags: [],
  };

  mountModal({
    title: isEdit ? `Edit Database — ${d.name}` : "Connect Database",
    bodyHtml: `
      <form id="db-modal-form" class="form-grid">
        <div class="form-field">
          <label class="form-label">Connection Name</label>
          <input name="name" class="form-input" placeholder="e.g. postgres-analytics" value="${esc(d.name)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Engine</label>
          <select name="engine" id="db-engine-select" class="form-select">
            ${[
              ["postgres", "PostgreSQL"],
              ["mongodb", "MongoDB"],
              ["redis", "Redis"],
              ["mysql", "MySQL"],
              ["sqlite", "SQLite (Local File)"],
            ]
              .map(([v, l]) => `<option value="${v}" ${d.engine === v ? "selected" : ""}>${l}</option>`)
              .join("")}
          </select>
        </div>
        <div class="form-field" id="db-host-wrap">
          <label class="form-label">Host</label>
          <input name="host" class="form-input" value="${esc(d.host)}" placeholder="db.internal.acme.ai" />
        </div>
        <div class="form-field" id="db-port-wrap">
          <label class="form-label">Port</label>
          <input name="port" type="number" class="form-input" value="${esc(d.port)}" />
        </div>
        <div class="form-field full" id="db-file-wrap" style="display:none">
          <label class="form-label">SQLite Database File Path</label>
          <div class="input-with-btn">
            <input name="file_path" id="db-file-input" class="form-input" value="${esc(d.file_path)}" placeholder="/path/to/local.db" />
            <button type="button" class="btn btn-secondary" id="pick-sqlite-btn">Browse…</button>
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Database Name</label>
          <input name="db_name" class="form-input" value="${esc(d.db_name)}" placeholder="acme_prod" />
        </div>
        <div class="form-field">
          <label class="form-label">Environment</label>
          <select name="environment" class="form-select">
            ${["Production", "Staging", "Development"].map((e) => `<option value="${e}" ${d.environment === e ? "selected" : ""}>${e}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Username</label>
          <input name="username" class="form-input" value="${esc(d.username)}" placeholder="app_user" />
        </div>
        <div class="form-field">
          <label class="form-label">Password ${isEdit ? "(optional)" : ""}</label>
          <input name="password" type="password" class="form-input" placeholder="••••••••" />
        </div>
        <div class="form-field full">
          <label class="form-label">Notes</label>
          <textarea name="notes" class="form-textarea" style="font-family:var(--font-sans);min-height:54px">${esc(d.notes || "")}</textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="db-cancel">Cancel</button>
      <button class="btn btn-primary" id="db-save">${isEdit ? "Save Connection" : "Connect Database"}</button>
    `,
    onMount: () => {
      const sel = document.getElementById("db-engine-select");
      const syncEngineFields = () => {
        const isSqlite = sel.value === "sqlite";
        document.getElementById("db-file-wrap").style.display = isSqlite ? "flex" : "none";
        document.getElementById("db-host-wrap").style.display = isSqlite ? "none" : "flex";
        document.getElementById("db-port-wrap").style.display = isSqlite ? "none" : "flex";
      };
      syncEngineFields();
      sel.addEventListener("change", syncEngineFields);

      document.getElementById("pick-sqlite-btn")?.addEventListener("click", async () => {
        const res = await api.pickFile().catch(() => ({ path: null }));
        if (res?.path) document.getElementById("db-file-input").value = res.path;
      });
      document.getElementById("db-cancel")?.addEventListener("click", closeModal);
      document.getElementById("db-save")?.addEventListener("click", async () => {
        const form = document.getElementById("db-modal-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        const payload = Object.fromEntries(fd.entries());
        payload.workspace_id = state.data.workspace.id;
        try {
          if (isEdit) {
            await api.updateDb(d.id, payload);
            toast(`Updated database "${payload.name}"`);
          } else {
            await api.createDb(payload);
            toast(`Connected database "${payload.name}"`);
          }
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openProjectModal(kind, existing, onSaved) {
  const isEdit = Boolean(existing);
  const actualKind = existing ? existing.kind : kind;
  const p = existing || {
    name: "",
    kind: actualKind,
    provider: actualKind === "cloud" ? "aws-s3" : "local",
    path_or_bucket: "",
    region: actualKind === "cloud" ? "eu-west-1" : "",
    linked_db_ids: [],
    linked_key_ids: [],
    linked_cloud_id: "",
    tags: [],
    notes: "",
    pinned: true,
  };
  const dbs = state.data.databases || [];
  const keys = state.data.api_keys || [];
  const clouds = (state.data.projects || []).filter((x) => x.kind === "cloud" && x.id !== p.id);

  mountModal({
    title: isEdit
      ? `Edit ${actualKind === "cloud" ? "Cloud Storage" : "Project"} — ${p.name}`
      : actualKind === "cloud"
      ? "Mount Cloud Storage"
      : "Link Local Project Folder",
    wide: true,
    bodyHtml: `
      <form id="proj-modal-form" class="form-grid">
        <div class="form-field">
          <label class="form-label">${actualKind === "cloud" ? "Mount Name" : "Project Name"}</label>
          <input name="name" class="form-input" placeholder="${actualKind === "cloud" ? "AWS S3 - assets-bucket" : "my-ai-service"}" value="${esc(p.name)}" required />
        </div>
        ${
          actualKind === "cloud"
            ? `<div class="form-field">
                <label class="form-label">Cloud Provider</label>
                <select name="provider" class="form-select">
                  ${[
                    ["aws-s3", "AWS S3"],
                    ["gcs", "Google Cloud Storage"],
                    ["supabase", "Supabase Storage"],
                    ["azure", "Azure Blob Storage"],
                  ]
                    .map(([v, l]) => `<option value="${v}" ${p.provider === v ? "selected" : ""}>${l}</option>`)
                    .join("")}
                </select>
              </div>`
            : `<div class="form-field">
                <label class="form-label">Tags (comma separated)</label>
                <input name="tags" class="form-input" placeholder="AI, Backend, Python" value="${esc((p.tags || []).join(", "))}" />
              </div>`
        }
        <div class="form-field full">
          <label class="form-label">${actualKind === "cloud" ? "Bucket URI" : "Local Folder Path"}</label>
          <div class="input-with-btn">
            <input name="path_or_bucket" id="proj-path-input" class="form-input" style="font-family:var(--font-mono)" placeholder="${actualKind === "cloud" ? "s3://acme-assets-prod" : "C:\\Projects\\my-app"}" value="${esc(p.path_or_bucket)}" required />
            ${actualKind === "local" ? `<button type="button" class="btn btn-secondary" id="pick-folder-btn">Browse…</button>` : ""}
          </div>
        </div>
        ${
          actualKind === "cloud"
            ? `<div class="form-field">
                <label class="form-label">Region</label>
                <input name="region" class="form-input" value="${esc(p.region || "")}" placeholder="eu-west-1" />
              </div>
              <div class="form-field">
                <label class="form-label">Tags</label>
                <input name="tags" class="form-input" value="${esc((p.tags || []).join(", "))}" placeholder="Storage, Backups" />
              </div>`
            : `<div class="form-field full">
                <label class="form-label">Linked Cloud Sync Bucket</label>
                <select name="linked_cloud_id" class="form-select">
                  <option value="">None</option>
                  ${clouds.map((c) => `<option value="${esc(c.id)}" ${p.linked_cloud_id === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
                </select>
              </div>`
        }
        <div class="form-field">
          <label class="form-label">Linked Databases</label>
          <div class="check-list">
            ${dbs
              .map(
                (d) => `<label class="check-row"><input type="checkbox" name="linked_db_ids" value="${esc(d.id)}" ${p.linked_db_ids.includes(d.id) ? "checked" : ""} /> ${providerIcon(d.engine, 14)} ${esc(d.name)}</label>`
              )
              .join("")}
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Linked API Keys</label>
          <div class="check-list">
            ${keys
              .filter((k) => k.status !== "Expired")
              .map(
                (k) => `<label class="check-row"><input type="checkbox" name="linked_key_ids" value="${esc(k.id)}" ${p.linked_key_ids.includes(k.id) ? "checked" : ""} /> ${providerIcon(k.provider, 14)} ${esc(k.name)}</label>`
              )
              .join("")}
          </div>
        </div>
        <div class="form-field full">
          <label class="form-label">Notes</label>
          <textarea name="notes" class="form-textarea" style="font-family:var(--font-sans);min-height:52px">${esc(p.notes || "")}</textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="proj-cancel">Cancel</button>
      <button class="btn btn-primary" id="proj-save">${isEdit ? "Save Changes" : actualKind === "cloud" ? "Mount Bucket" : "Link Folder"}</button>
    `,
    onMount: () => {
      document.getElementById("pick-folder-btn")?.addEventListener("click", async () => {
        const res = await api.pickFolder().catch(() => ({ path: null }));
        if (res?.path) {
          document.getElementById("proj-path-input").value = res.path;
          const nameInput = document.querySelector("#proj-modal-form input[name='name']");
          if (nameInput && !nameInput.value.trim()) {
            nameInput.value = res.path.split(/[\\/]/).filter(Boolean).pop() || "";
          }
        }
      });
      document.getElementById("proj-cancel")?.addEventListener("click", closeModal);
      document.getElementById("proj-save")?.addEventListener("click", async () => {
        const form = document.getElementById("proj-modal-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        const payload = {
          workspace_id: state.data.workspace.id,
          kind: actualKind,
          name: fd.get("name"),
          provider: fd.get("provider") || (actualKind === "cloud" ? "aws-s3" : "local"),
          path_or_bucket: fd.get("path_or_bucket"),
          region: fd.get("region") || "",
          linked_cloud_id: fd.get("linked_cloud_id") || "",
          linked_db_ids: fd.getAll("linked_db_ids"),
          linked_key_ids: fd.getAll("linked_key_ids"),
          tags: fd.get("tags") || "",
          notes: fd.get("notes") || "",
        };
        try {
          if (isEdit) {
            await api.updateProject(p.id, payload);
            toast(`Updated "${payload.name}"`);
          } else {
            const created = await api.createProject(payload);
            state.selectedProjectId = created.id;
            toast(`${actualKind === "cloud" ? "Mounted" : "Linked"} "${payload.name}"`);
          }
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openWorkflowModal(existingOrCb, maybeCb) {
  const isEdit = typeof existingOrCb === "object" && existingOrCb !== null;
  const existing = isEdit ? existingOrCb : null;
  const onSaved = isEdit ? maybeCb : existingOrCb;
  const projects = state.data?.projects || [];
  const allKeys = (state.data?.api_keys || []).slice().sort((a, b) => {
    const ag = (a.provider || "").toLowerCase() === "github" ? 0 : 1;
    const bg = (b.provider || "").toLowerCase() === "github" ? 0 : 1;
    return ag - bg;
  });
  const w = existing || {
    name: "",
    trigger_type: "Manual",
    schedule: "On demand",
    description: "",
    linked_project_id: "",
    linked_key_ids: [],
    steps: ["verify_keys", "ping_dbs"],
  };
  const selectedKeyId = (w.linked_key_ids || [])[0] || "";
  const stepsText = (w.steps || [])
    .map((s) => (typeof s === "object" ? JSON.stringify(s) : String(s)))
    .join("\n");

  mountModal({
    title: isEdit ? `Edit Workflow — ${w.name}` : "Create Executable Workflow",
    bodyHtml: `
      <form id="wf-modal-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Workflow Name</label>
          <input name="name" class="form-input" placeholder="e.g. Pre-Deploy Check, Commit &amp; Push to GitHub" value="${esc(w.name)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Trigger Type</label>
          <select name="trigger_type" class="form-select">
            ${["Manual", "Scheduled", "Webhook", "Event (Storage)"]
              .map((t) => `<option value="${esc(t)}" ${w.trigger_type === t ? "selected" : ""}>${esc(t)}</option>`)
              .join("")}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Schedule / Cadence</label>
          <input name="schedule" class="form-input" placeholder="03:00 UTC daily" value="${esc(w.schedule || "On demand")}" />
        </div>
        <div class="form-field">
          <label class="form-label">Linked Project (for Git, sync_env &amp; shell)</label>
          <select name="linked_project_id" class="form-select">
            <option value="">None</option>
            ${projects
              .map((p) => `<option value="${esc(p.id)}" ${w.linked_project_id === p.id ? "selected" : ""}>${esc(p.name)} (${esc(p.kind)})</option>`)
              .join("")}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">GitHub PAT / Linked Key (optional)</label>
          <select name="github_key_id" class="form-select">
            <option value="">Auto-detect GitHub PAT from vault</option>
            ${allKeys
              .map((k) => `<option value="${esc(k.id)}" ${selectedKeyId === k.id ? "selected" : ""}>${esc(k.name)} (${esc(k.provider)})</option>`)
              .join("")}
          </select>
        </div>
        <div class="form-field full">
          <label class="form-label">Description</label>
          <input name="description" class="form-input" placeholder="What does this workflow check, push, or automate?" value="${esc(w.description || "")}" />
        </div>
        <div class="form-field full">
          <label class="form-label">Executable Steps (one per line)</label>
          <div class="preset-pills" style="margin-bottom:6px;flex-wrap:wrap">
            <button type="button" class="preset-pill" data-wf-preset="verify_keys">+ Verify Keys</button>
            <button type="button" class="preset-pill" data-wf-preset="ping_dbs">+ Ping DBs</button>
            <button type="button" class="preset-pill" data-wf-preset="sync_env">+ Sync .env</button>
            <button type="button" class="preset-pill" data-wf-preset="breach_audit">+ HIBP Audit</button>
            <button type="button" class="preset-pill" data-wf-preset="git_status">+ Git Status</button>
            <button type="button" class="preset-pill" data-wf-preset="git_commit_push:Update project">+ Git Commit &amp; Push</button>
            <button type="button" class="preset-pill" data-wf-preset="github:release v1.0.0 Release v1.0.0">+ GH Release</button>
            <button type="button" class="preset-pill" data-wf-preset="github:dispatch build-release.yml main">+ Trigger GH Action</button>
            <button type="button" class="preset-pill" data-wf-preset="github:issue New task">+ Create GH Issue</button>
            <button type="button" class="preset-pill" data-wf-preset="http:GET https://httpbin.org/get">+ HTTP Webhook</button>
            <button type="button" class="preset-pill" data-wf-preset="shell:echo Ready">+ Shell</button>
          </div>
          <textarea name="steps" id="wf-steps-area" class="form-textarea" style="min-height:115px;font-family:var(--font-mono)" placeholder="git_status&#10;git_commit_push:Automated update&#10;github:dispatch build-release.yml main">${esc(stepsText)}</textarea>
          <div style="font-size:10.5px;color:var(--text-subtle);margin-top:4px">Supports <code>verify_keys</code>, <code>ping_dbs</code>, <code>sync_env</code>, <code>breach_audit</code>, <code>git_status</code>, <code>git_pull</code>, <code>git_commit_push:&lt;msg&gt;</code>, <code>github:release &lt;tag&gt; [title]</code>, <code>github:dispatch &lt;file&gt; [ref]</code>, <code>github:issue &lt;title&gt;</code>, <code>http:GET/POST URL</code>, and <code>shell:&lt;cmd&gt;</code>.</div>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="wf-cancel">Cancel</button>
      <button class="btn btn-primary" id="wf-save">${isEdit ? "Save Changes" : "Create Workflow"}</button>
    `,
    onMount: (root) => {
      root.querySelectorAll("[data-wf-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const area = document.getElementById("wf-steps-area");
          if (!area) return;
          const line = btn.dataset.wfPreset;
          area.value = area.value.trim() ? `${area.value.trim()}\n${line}` : line;
        });
      });
      document.getElementById("wf-cancel")?.addEventListener("click", closeModal);
      document.getElementById("wf-save")?.addEventListener("click", async () => {
        const form = document.getElementById("wf-modal-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        const ghKeyId = (fd.get("github_key_id") || "").toString().trim();
        const payload = {
          workspace_id: state.data.workspace.id,
          name: fd.get("name"),
          trigger_type: fd.get("trigger_type"),
          schedule: fd.get("schedule"),
          linked_project_id: fd.get("linked_project_id") || "",
          linked_key_ids: ghKeyId ? [ghKeyId] : [],
          description: fd.get("description"),
          steps: fd.get("steps"),
        };
        try {
          if (isEdit) {
            await api.updateWorkflow(w.id, payload);
            toast("Workflow updated");
          } else {
            await api.createWorkflow(payload);
            toast("Workflow created");
          }
          closeModal();
          if (onSaved) await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openRowModal(dbId, tdata, existingRow, onSaved) {
  const isEdit = Boolean(existingRow);
  const cols = tdata.columns || [];
  const editableCols = isEdit ? cols : cols.filter((c) => !(c.pk && (c.type || "").toUpperCase().includes("INT")));

  mountModal({
    title: isEdit ? `Edit Row — ${tdata.table}` : `Insert Row — ${tdata.table}`,
    bodyHtml: `
      <form id="row-modal-form" class="form-grid">
        ${editableCols
          .map((c) => {
            const val = existingRow ? existingRow[c.name] ?? "" : "";
            const readonly = isEdit && c.name === tdata.pk_column ? "readonly" : "";
            return `<div class="form-field">
              <label class="form-label">${esc(c.name)} <span style="color:var(--text-subtle)">${esc(c.type)}</span></label>
              <input name="${esc(c.name)}" class="form-input" style="font-family:var(--font-mono)" value="${esc(val)}" ${readonly} />
            </div>`;
          })
          .join("")}
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="row-cancel">Cancel</button>
      <button class="btn btn-primary" id="row-save">${isEdit ? "Update Row" : "Insert Row"}</button>
    `,
    onMount: () => {
      document.getElementById("row-cancel")?.addEventListener("click", closeModal);
      document.getElementById("row-save")?.addEventListener("click", async () => {
        const fd = new FormData(document.getElementById("row-modal-form"));
        const values = Object.fromEntries(fd.entries());
        try {
          if (isEdit) {
            await api.updateRow(dbId, tdata.table, tdata.pk_column, existingRow[tdata.pk_column], values);
            toast("Row updated");
          } else {
            await api.insertRow(dbId, tdata.table, values);
            toast("Row inserted");
          }
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openCommandPalette({ onSelect }) {
  window.acmeDesktop?.embedHide();
  const root = modalRoot();
  if (!root) return;
  const renderList = (query) => {
    const q = (query || "").trim().toLowerCase();
    const keys = (state.data?.api_keys || []).filter((k) => !q || k.name.toLowerCase().includes(q) || k.provider.toLowerCase().includes(q));
    const pws = (state.data?.passwords || []).filter((p) => !q || (p.title || "").toLowerCase().includes(q) || (p.username || "").toLowerCase().includes(q) || (p.domain || "").toLowerCase().includes(q));
    const notes = (state.data?.secure_notes || []).filter((n) => !q || (n.title || "").toLowerCase().includes(q) || (n.note_type || "").toLowerCase().includes(q));
    const dbs = (state.data?.databases || []).filter((d) => !q || d.name.toLowerCase().includes(q) || d.engine.toLowerCase().includes(q));
    const projs = (state.data?.projects || []).filter((p) => !q || p.name.toLowerCase().includes(q));
    return `
      <div class="cmd-group-label">Quick Actions</div>
      <button class="cmd-item" data-cmd="add-password"><span class="cmd-item-left">${uiIcon("lock", 14)} Add Password (Free)</span><span class="cmd-item-meta">Action</span></button>
      <button class="cmd-item" data-cmd="add-note"><span class="cmd-item-left">${uiIcon("fileCode", 14)} Add Secure Note / SSH Key (Free)</span><span class="cmd-item-meta">Action</span></button>
      <button class="cmd-item" data-cmd="add-key"><span class="cmd-item-left">${uiIcon("key", 14)} Add API Key</span><span class="cmd-item-meta">Action</span></button>
      <button class="cmd-item" data-cmd="add-db"><span class="cmd-item-left">${uiIcon("database", 14)} Connect Database</span><span class="cmd-item-meta">Action</span></button>
      <button class="cmd-item" data-cmd="add-project"><span class="cmd-item-left">${uiIcon("folder", 14)} Link Local Folder</span><span class="cmd-item-meta">Action</span></button>
      ${
        notes.length
          ? `<div class="cmd-group-label">Notes &amp; SSH Keys</div>` +
            notes
              .slice(0, 5)
              .map(
                (n) => `<button class="cmd-item" data-cmd="note:${esc(n.id)}"><span class="cmd-item-left">${uiIcon("fileCode", 14)} ${esc(n.title)}</span><span class="cmd-item-meta">${esc(n.note_type)}</span></button>`
              )
              .join("")
          : ""
      }
      ${
        pws.length
          ? `<div class="cmd-group-label">Passwords</div>` +
            pws
              .slice(0, 5)
              .map(
                (p) => `<button class="cmd-item" data-cmd="pw:${esc(p.id)}"><span class="cmd-item-left">${uiIcon("lock", 14)} ${esc(p.title)}</span><span class="cmd-item-meta">${esc(p.username || p.domain || p.category)}</span></button>`
              )
              .join("")
          : ""
      }
      ${
        keys.length
          ? `<div class="cmd-group-label">API Keys</div>` +
            keys
              .slice(0, 5)
              .map(
                (k) => `<button class="cmd-item" data-cmd="key:${esc(k.id)}"><span class="cmd-item-left">${providerIcon(k.provider, 15)} ${esc(k.name)}</span><span class="cmd-item-meta">${esc(k.key_preview)}</span></button>`
              )
              .join("")
          : ""
      }
      ${
        dbs.length
          ? `<div class="cmd-group-label">Databases</div>` +
            dbs
              .slice(0, 5)
              .map(
                (d) => `<button class="cmd-item" data-cmd="db:${esc(d.id)}"><span class="cmd-item-left">${providerIcon(d.engine, 15)} ${esc(d.name)}</span><span class="cmd-item-meta">${esc(d.engine)}</span></button>`
              )
              .join("")
          : ""
      }
      ${
        projs.length
          ? `<div class="cmd-group-label">Projects & Storage</div>` +
            projs
              .slice(0, 5)
              .map(
                (p) => `<button class="cmd-item" data-cmd="proj:${esc(p.id)}"><span class="cmd-item-left">${p.kind === "cloud" ? providerIcon(p.provider, 15) : uiIcon("folder", 14)} ${esc(p.name)}</span><span class="cmd-item-meta">${esc(p.kind)}</span></button>`
              )
              .join("")
          : ""
      }
    `;
  };

  root.innerHTML = `
    <div class="modal-backdrop" id="cmd-backdrop">
      <div class="cmd-panel">
        <div class="cmd-input-row">
          ${uiIcon("search", 16)}
          <input id="cmd-search-input" class="cmd-input" placeholder="Jump to API keys, databases, projects, or actions..." autofocus />
          <span class="kbd-hint">ESC</span>
        </div>
        <div class="cmd-results" id="cmd-results">${renderList("")}</div>
      </div>
    </div>
  `;

  const input = document.getElementById("cmd-search-input");
  const results = document.getElementById("cmd-results");
  input?.focus();
  input?.addEventListener("input", () => {
    results.innerHTML = renderList(input.value);
  });
  results?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cmd]");
    if (!btn) return;
    closeModal();
    onSelect(btn.dataset.cmd);
  });
  document.getElementById("cmd-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "cmd-backdrop") closeModal();
  });
}

export function openUpdateModal(updateInfo, { onAcknowledge, startTourAfter = false } = {}) {
  const latest = updateInfo?.latest_release;
  if (!latest) return;
  const previous = (updateInfo?.releases || []).slice(1);

  const changeHtml = (items) =>
    (items || [])
      .map(
        (c) => `<div class="release-item">
          <span class="change-tag ${esc(c.type)}">${esc(c.type)}</span>
          <span>${esc(c.text)}</span>
        </div>`
      )
      .join("");

  mountModal({
    title: `What's New in Acme AI Studio`,
    wide: true,
    bodyHtml: `
      <div class="update-hero">
        <div style="width:38px;height:38px;border-radius:10px;background:var(--indigo);color:#fff;display:flex;align-items:center;justify-content:center;flex-shrink:0">
          ${uiIcon("bolt", 19)}
        </div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-size:14px;font-weight:700;color:#fff">${esc(latest.title)}</span>
            <span class="update-ver-pill">v${esc(latest.version)}</span>
          </div>
          <div style="font-size:11.5px;color:var(--text-secondary);margin-top:3px">Released ${esc(latest.date)}</div>
        </div>
      </div>

      <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5">${esc(latest.summary)}</div>

      <div class="release-list">${changeHtml(latest.changes)}</div>

      ${
        previous.length
          ? `<div style="border-top:1px solid var(--border-default);padding-top:10px">
              <button type="button" class="table-footer-link" id="toggle-prev-releases" style="font-size:11.5px">
                Show previous releases (${previous.length})
              </button>
              <div id="prev-releases-box" style="display:none;margin-top:10px;flex-direction:column;gap:12px">
                ${previous
                  .map(
                    (rel) => `<div style="background:#121723;border:1px solid var(--border-default);border-radius:8px;padding:11px 12px">
                      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
                        <span style="font-weight:600;color:#fff;font-size:12px">${esc(rel.title)}</span>
                        <span class="tag-pill">v${esc(rel.version)}</span>
                        <span style="font-size:10.5px;color:var(--text-muted);margin-left:auto">${esc(rel.date)}</span>
                      </div>
                      <div class="release-list">${changeHtml(rel.changes)}</div>
                    </div>`
                  )
                  .join("")}
              </div>
            </div>`
          : ""
      }
    `,
    footerHtml: `
      <label style="margin-right:auto;display:flex;align-items:center;gap:7px;font-size:11.5px;color:var(--text-muted);cursor:pointer">
        <input type="checkbox" id="update-auto-show-chk" ${state.data?.settings?.show_update_popups !== "false" ? "checked" : ""} />
        Show popup automatically after updates
      </label>
      <button class="btn btn-primary" id="update-ack-btn">
        ${startTourAfter ? "Got it — Start Guided Tour →" : "Got it, continue"}
      </button>
    `,
    onMount: () => {
      document.getElementById("toggle-prev-releases")?.addEventListener("click", (e) => {
        const box = document.getElementById("prev-releases-box");
        const showing = box.style.display === "flex";
        box.style.display = showing ? "none" : "flex";
        e.currentTarget.textContent = showing
          ? `Show previous releases (${previous.length})`
          : "Hide previous releases";
      });
      document.getElementById("update-ack-btn")?.addEventListener("click", async () => {
        const keepShowing = document.getElementById("update-auto-show-chk")?.checked !== false;
        try {
          await api.updateSettings({ show_update_popups: keepShowing ? "true" : "false" });
          await api.acknowledgeUpdate();
        } catch {
          // Non-fatal
        }
        closeModal();
        if (onAcknowledge) await onAcknowledge(startTourAfter);
      });
    },
  });
}

export function openWorkspaceModal(existing, onSaved) {
  const isEdit = Boolean(existing);
  const ws = existing || { name: "", team_name: "", workspace_label: "Central Workspace", default_env: "Production" };
  mountModal({
    title: isEdit ? `Rename Workspace — ${ws.name}` : "Create New Workspace",
    bodyHtml: `
      <form id="ws-modal-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Workspace Name</label>
          <input name="name" class="form-input" placeholder="e.g. My AI Lab" value="${esc(ws.name)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Team Name</label>
          <input name="team_name" class="form-input" placeholder="e.g. Core Engineering" value="${esc(ws.team_name)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Environment</label>
          <select name="default_env" class="form-select">
            ${["Production", "Staging", "Development"].map((e) => `<option value="${e}" ${ws.default_env === e ? "selected" : ""}>${e}</option>`).join("")}
          </select>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="ws-cancel">Cancel</button>
      <button class="btn btn-primary" id="ws-save">${isEdit ? "Save Workspace" : "Create Workspace"}</button>
    `,
    onMount: () => {
      document.getElementById("ws-cancel")?.addEventListener("click", closeModal);
      document.getElementById("ws-save")?.addEventListener("click", async () => {
        const form = document.getElementById("ws-modal-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        const payload = Object.fromEntries(fd.entries());
        try {
          if (isEdit) {
            await api.updateWorkspace(ws.id, payload);
            toast(`Renamed workspace to "${payload.name}"`);
          } else {
            await api.createWorkspace(payload);
            toast(`Created workspace "${payload.name}"`);
          }
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openTeamVaultModal(onSaved) {
  mountModal({
    title: "Create Shared Team Vault",
    bodyHtml: `
      <form id="team-create-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Team Vault Name</label>
          <input name="name" class="form-input" placeholder="e.g. Platform Engineering" required autofocus />
        </div>
        <div class="form-field full">
          <label class="toggle-row">
            <span>Require Just-In-Time (JIT) approval for Production reveals</span>
            <input name="require_jit_approval" type="checkbox" class="toggle-switch" />
          </label>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="team-cancel">Cancel</button>
      <button class="btn btn-primary" id="team-save">Create Team Vault</button>
    `,
    onMount: () => {
      document.getElementById("team-cancel")?.addEventListener("click", closeModal);
      const submit = async () => {
        const form = document.getElementById("team-create-form");
        if (!form?.reportValidity()) return;
        const fd = new FormData(form);
        const name = String(fd.get("name") || "").trim();
        const require_jit_approval = form.querySelector('[name="require_jit_approval"]')?.checked || false;
        try {
          await api.createTeam({ name, require_jit_approval });
          toast(`Created Team Vault "${name}"`);
          closeModal();
          if (onSaved) await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      };
      document.getElementById("team-create-form")?.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
      document.getElementById("team-save")?.addEventListener("click", submit);
    },
  });
}

export function openInviteMemberModal(teamId, teamName, onSaved) {
  mountModal({
    title: `Invite Member${teamName ? ` — ${teamName}` : ""}`,
    bodyHtml: `
      <form id="team-invite-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Member Email Address</label>
          <input name="email" type="email" class="form-input" placeholder="teammate@company.com" required autofocus />
        </div>
        <div class="form-field full">
          <label class="form-label">Role</label>
          <select name="role" class="form-select">
            <option value="Viewer">Viewer (Read-only)</option>
            <option value="Editor" selected>Editor (Create &amp; update secrets)</option>
            <option value="Admin">Admin (Manage members &amp; approvals)</option>
          </select>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="inv-cancel">Cancel</button>
      <button class="btn btn-primary" id="inv-save">Send Invite</button>
    `,
    onMount: () => {
      document.getElementById("inv-cancel")?.addEventListener("click", closeModal);
      const submit = async () => {
        const form = document.getElementById("team-invite-form");
        if (!form?.reportValidity()) return;
        const fd = new FormData(form);
        const email = String(fd.get("email") || "").trim();
        const role = String(fd.get("role") || "Editor");
        try {
          await api.addTeamMember(teamId, { email, role });
          toast(`Invited ${email} (${role})`);
          closeModal();
          if (onSaved) await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      };
      document.getElementById("team-invite-form")?.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
      document.getElementById("inv-save")?.addEventListener("click", submit);
    },
  });
}

export function openSnapshotModal(onSaved) {
  mountModal({
    title: "Save Vault Revision Snapshot",
    bodyHtml: `
      <form id="snapshot-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Snapshot Label</label>
          <input name="note" class="form-input" value="Manual checkpoint" placeholder="e.g. Before rotating prod keys" required autofocus />
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="snap-cancel">Cancel</button>
      <button class="btn btn-primary" id="snap-save">Save Snapshot</button>
    `,
    onMount: () => {
      document.getElementById("snap-cancel")?.addEventListener("click", closeModal);
      const submit = async () => {
        const form = document.getElementById("snapshot-form");
        if (!form?.reportValidity()) return;
        const note = String(new FormData(form).get("note") || "Manual checkpoint").trim();
        try {
          await api.createRevision(note);
          toast("Saved local encrypted snapshot");
          closeModal();
          if (onSaved) await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      };
      document.getElementById("snapshot-form")?.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
      document.getElementById("snap-save")?.addEventListener("click", submit);
    },
  });
}

export function openQuickUnlockModal({ onSuccess, onCancel } = {}) {
  let completed = false;
  mountModal({
    title: "Enable OS Keychain Quick-Unlock",
    bodyHtml: `
      <div id="qu-error" class="lock-error" style="display:none;margin-bottom:10px"></div>
      <form id="qu-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Enter your current Master Password to store securely in your OS Keychain</label>
          <input name="password" type="password" class="form-input" placeholder="Master password" autocomplete="current-password" required autofocus />
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="qu-cancel">Cancel</button>
      <button class="btn btn-primary" id="qu-save">Save to OS Keychain</button>
    `,
    onMount: () => {
      const cancel = () => {
        closeModal();
        if (!completed && onCancel) onCancel();
      };
      document.getElementById("qu-cancel")?.addEventListener("click", cancel);
      document.getElementById("modal-close-x")?.addEventListener("click", () => {
        if (!completed && onCancel) onCancel();
      });
      const submit = async () => {
        const form = document.getElementById("qu-form");
        if (!form?.reportValidity()) return;
        const pw = String(new FormData(form).get("password") || "");
        const errEl = document.getElementById("qu-error");
        try {
          const r = await window.acmeDesktop.saveQuickUnlock({ password: pw });
          if (r?.ok) {
            completed = true;
            closeModal();
            if (onSuccess) await onSuccess();
          } else {
            if (errEl) { errEl.textContent = r?.reason || "Failed to save to OS Keychain"; errEl.style.display = ""; }
          }
        } catch (err) {
          if (errEl) { errEl.textContent = err.message || "Failed to save to OS Keychain"; errEl.style.display = ""; }
        }
      };
      document.getElementById("qu-form")?.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
      document.getElementById("qu-save")?.addEventListener("click", submit);
    },
  });
}

// === v2.2.0: Free-Tier Password Manager Modals ===
function estimateClientStrength(pw) {
  if (!pw) return { score: 0, label: "Weak", color: "#f87171" };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 32;
  const ent = pool > 0 ? pw.length * Math.log2(pool) : 0;
  let pen = 0;
  if (/password|qwerty|123456|admin|letmein|welcome/i.test(pw)) pen += 35;
  if (pw.length < 8) pen += 30;
  else if (pw.length < 12) pen += 12;
  const score = Math.max(0, Math.min(100, Math.round(Math.min(100, ent * 1.15) - pen)));
  if (score >= 80) return { score, label: "Strong", color: "#4ade80" };
  if (score >= 60) return { score, label: "Good", color: "#38bdf8" };
  if (score >= 35) return { score, label: "Fair", color: "#fbbf24" };
  return { score, label: "Weak", color: "#f87171" };
}

export function openPasswordModal(existing, onSaved) {
  const isEdit = Boolean(existing);
  const p = existing || {
    title: "",
    website_url: "",
    username: "",
    category: "Logins",
    favorite: false,
    tags: [],
    notes: "",
    has_totp: false,
  };
  const categories = ["Logins", "Work", "Finance", "Dev & Infra", "Personal", "Other"];

  mountModal({
    title: isEdit ? `Edit Password — ${p.title}` : "Add Password (Free Vault)",
    bodyHtml: `
      <form id="pw-modal-form" class="form-grid">
        <div class="form-field">
          <label class="form-label">Title / Service</label>
          <input name="title" class="form-input" placeholder="e.g. GitHub, Gmail, Bank" value="${esc(p.title)}" required autofocus />
        </div>
        <div class="form-field">
          <label class="form-label">Category</label>
          <select name="category" class="form-select">
            ${categories.map((c) => `<option value="${esc(c)}" ${(p.category || "Logins") === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field full">
          <label class="form-label">Website URL (optional)</label>
          <input name="website_url" class="form-input" placeholder="https://github.com/login" value="${esc(p.website_url || "")}" />
        </div>
        <div class="form-field full">
          <label class="form-label">Username / Email</label>
          <input name="username" class="form-input" placeholder="you@example.com" value="${esc(p.username || "")}" />
        </div>
        <div class="form-field full">
          <label class="form-label">${isEdit ? "New Password (leave blank to keep current)" : "Password"}</label>
          <div class="input-with-btn">
            <input id="pw-modal-secret" name="password" type="password" class="form-input" style="font-family:var(--font-mono)" placeholder="${isEdit ? "••••••••••••" : "Enter or generate a strong password"}" ${isEdit ? "" : "required"} />
            <button type="button" class="btn btn-secondary" id="pw-modal-toggle-vis" title="Show/hide">${uiIcon("eye", 13)}</button>
            <button type="button" class="btn btn-secondary" id="pw-modal-gen">${uiIcon("sparkles", 12)} Generate</button>
          </div>
          <div class="pw-strength-bar"><div id="pw-modal-str-fill" class="pw-strength-bar-fill" style="width:0%"></div></div>
          <div id="pw-modal-str-label" style="font-size:11px;color:var(--text-muted);margin-top:3px"></div>
        </div>
        <div class="form-field full">
          <label class="form-label">2FA TOTP Secret (optional Base32 or otpauth:// URI)</label>
          <input name="totp_secret" type="password" class="form-input" style="font-family:var(--font-mono)" placeholder="${p.has_totp ? "Configured — leave blank to keep" : "JBSWY3DPEHPK3PXP"}" />
          ${p.has_totp ? `<label style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--text-muted);margin-top:4px;cursor:pointer"><input type="checkbox" name="clear_totp" /> Remove saved 2FA secret</label>` : ""}
        </div>
        <div class="form-field">
          <label class="form-label">Tags (comma separated)</label>
          <input name="tags" class="form-input" placeholder="personal, important" value="${esc((p.tags || []).join(", "))}" />
        </div>
        <div class="form-field" style="justify-content:flex-end">
          <label class="toggle-row">
            <span>Favorite (pin to top)</span>
            <input name="favorite" type="checkbox" class="toggle-switch" ${p.favorite ? "checked" : ""} />
          </label>
        </div>
        <div class="form-field full">
          <label class="form-label">Notes</label>
          <textarea name="notes" class="form-textarea" style="font-family:var(--font-sans);min-height:56px" placeholder="Recovery hints, account PIN, security notes...">${esc(p.notes || "")}</textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="pw-cancel-btn">Cancel</button>
      <button class="btn btn-primary" id="pw-save-btn">${isEdit ? "Save Changes" : "Encrypt & Save"}</button>
    `,
    onMount: () => {
      const inp = document.getElementById("pw-modal-secret");
      const fill = document.getElementById("pw-modal-str-fill");
      const lbl = document.getElementById("pw-modal-str-label");
      const updateMeter = () => {
        const s = estimateClientStrength(inp?.value || "");
        if (fill) { fill.style.width = `${inp?.value ? s.score : 0}%`; fill.style.background = s.color; }
        if (lbl) lbl.textContent = inp?.value ? `Strength: ${s.label} (${s.score}/100)` : "";
      };
      inp?.addEventListener("input", updateMeter);
      document.getElementById("pw-modal-toggle-vis")?.addEventListener("click", () => {
        if (!inp) return;
        inp.type = inp.type === "password" ? "text" : "password";
      });
      document.getElementById("pw-modal-gen")?.addEventListener("click", async () => {
        try {
          const res = await api.generatePassword({ length: 22, upper: true, lower: true, digits: true, symbols: true });
          if (inp) {
            inp.value = res.password;
            inp.type = "text";
            updateMeter();
          }
        } catch (err) {
          toast(err.message, "error");
        }
      });
      document.getElementById("pw-cancel-btn")?.addEventListener("click", closeModal);
      const submit = async () => {
        const form = document.getElementById("pw-modal-form");
        if (!form?.reportValidity()) return;
        const fd = new FormData(form);
        const payload = {
          workspace_id: state.data.workspace.id,
          title: String(fd.get("title") || ""),
          website_url: String(fd.get("website_url") || ""),
          username: String(fd.get("username") || ""),
          category: String(fd.get("category") || "Logins"),
          favorite: Boolean(form.querySelector('[name="favorite"]')?.checked),
          tags: String(fd.get("tags") || ""),
          notes: String(fd.get("notes") || ""),
        };
        const pwVal = String(fd.get("password") || "");
        if (pwVal) payload.password = pwVal;
        const totpVal = String(fd.get("totp_secret") || "").trim();
        const clearTotp = Boolean(form.querySelector('[name="clear_totp"]')?.checked);
        if (clearTotp) { payload.totp_secret = ""; payload.clear_totp = true; }
        else if (totpVal) payload.totp_secret = totpVal;
        try {
          if (isEdit) {
            await api.updatePassword(p.id, payload);
            toast(`Updated "${payload.title}"`);
          } else {
            await api.createPassword(payload);
            toast(`Encrypted & saved "${payload.title}"`);
          }
          closeModal();
          if (onSaved) await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      };
      document.getElementById("pw-modal-form")?.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
      document.getElementById("pw-save-btn")?.addEventListener("click", submit);
    },
  });
}

export function openPasswordGeneratorModal() {
  let mode = "random";
  let length = 22;
  let words = 4;
  let upper = true;
  let lower = true;
  let digits = true;
  let symbols = true;
  let current = "";
  let strength = { score: 0, label: "Strong", entropy_bits: 0 };

  async function regenerate() {
    try {
      const res = await api.generatePassword({
        length, words, upper, lower, digits, symbols,
        passphrase: mode === "passphrase",
      });
      current = res.password;
      strength = res.strength || strength;
      const out = document.getElementById("pwgen-output");
      const meta = document.getElementById("pwgen-meta");
      const bar = document.getElementById("pwgen-bar");
      if (out) out.value = current;
      const color = strength.score >= 80 ? "#4ade80" : strength.score >= 60 ? "#38bdf8" : strength.score >= 35 ? "#fbbf24" : "#f87171";
      if (bar) { bar.style.width = `${strength.score}%`; bar.style.background = color; }
      if (meta) meta.textContent = `${strength.label} · ${strength.score}/100 · ~${strength.entropy_bits} bits entropy`;
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function renderGen() {
    mountModal({
      title: "Password & Passphrase Generator",
      bodyHtml: `
        <div class="segmented-group" style="margin-bottom:14px">
          <button type="button" class="seg-btn ${mode === "random" ? "active" : ""}" id="pwgen-mode-rand">Random Characters</button>
          <button type="button" class="seg-btn ${mode === "passphrase" ? "active" : ""}" id="pwgen-mode-phrase">Memorable Passphrase</button>
        </div>

        <div class="form-field">
          <div class="input-with-btn">
            <input id="pwgen-output" class="form-input" style="font-family:var(--font-mono);font-size:14px" readonly value="${esc(current)}" />
            <button type="button" class="btn btn-secondary" id="pwgen-regen">${uiIcon("refresh", 13)}</button>
            <button type="button" class="btn btn-primary" id="pwgen-copy">${uiIcon("copy", 13)} Copy</button>
          </div>
          <div class="pw-strength-bar"><div id="pwgen-bar" class="pw-strength-bar-fill" style="width:0%"></div></div>
          <div id="pwgen-meta" style="font-size:11.5px;color:var(--text-muted);margin-top:4px"></div>
        </div>

        ${
          mode === "random"
            ? `<div class="form-field" style="margin-top:12px">
                <label class="form-label">Length: <strong id="pwgen-len-val">${length}</strong> characters</label>
                <input type="range" id="pwgen-len" min="8" max="64" value="${length}" />
              </div>
              <div class="form-grid" style="margin-top:10px">
                <label class="toggle-row"><span>Uppercase (A–Z)</span><input type="checkbox" class="toggle-switch" id="pwgen-upper" ${upper ? "checked" : ""} /></label>
                <label class="toggle-row"><span>Lowercase (a–z)</span><input type="checkbox" class="toggle-switch" id="pwgen-lower" ${lower ? "checked" : ""} /></label>
                <label class="toggle-row"><span>Numbers (0–9)</span><input type="checkbox" class="toggle-switch" id="pwgen-digits" ${digits ? "checked" : ""} /></label>
                <label class="toggle-row"><span>Symbols (!@#$…)</span><input type="checkbox" class="toggle-switch" id="pwgen-symbols" ${symbols ? "checked" : ""} /></label>
              </div>`
            : `<div class="form-field" style="margin-top:12px">
                <label class="form-label">Words: <strong id="pwgen-words-val">${words}</strong></label>
                <input type="range" id="pwgen-words" min="3" max="8" value="${words}" />
              </div>
              <div class="form-grid" style="margin-top:10px">
                <label class="toggle-row"><span>Capitalize words</span><input type="checkbox" class="toggle-switch" id="pwgen-upper" ${upper ? "checked" : ""} /></label>
                <label class="toggle-row"><span>Append numbers</span><input type="checkbox" class="toggle-switch" id="pwgen-digits" ${digits ? "checked" : ""} /></label>
              </div>`
        }
      `,
      footerHtml: `<button class="btn btn-secondary" id="pwgen-close">Close</button>`,
      onMount: () => {
        document.getElementById("pwgen-close")?.addEventListener("click", closeModal);
        document.getElementById("pwgen-mode-rand")?.addEventListener("click", () => { mode = "random"; renderGen(); });
        document.getElementById("pwgen-mode-phrase")?.addEventListener("click", () => { mode = "passphrase"; renderGen(); });
        document.getElementById("pwgen-regen")?.addEventListener("click", regenerate);
        document.getElementById("pwgen-copy")?.addEventListener("click", async () => {
          if (!current) return;
          const secs = Number(state.data?.settings?.clipboard_clear_seconds || 20);
          if (window.acmeDesktop?.copySecret) {
            await window.acmeDesktop.copySecret({ text: current, clearSeconds: secs });
            toast(`Copied generated password (auto-clears in ${secs}s)`);
          } else {
            await navigator.clipboard.writeText(current);
            toast("Copied generated password");
          }
        });
        document.getElementById("pwgen-len")?.addEventListener("input", (e) => {
          length = Number(e.target.value);
          document.getElementById("pwgen-len-val").textContent = String(length);
          regenerate();
        });
        document.getElementById("pwgen-words")?.addEventListener("input", (e) => {
          words = Number(e.target.value);
          document.getElementById("pwgen-words-val").textContent = String(words);
          regenerate();
        });
        document.getElementById("pwgen-upper")?.addEventListener("change", (e) => { upper = e.target.checked; regenerate(); });
        document.getElementById("pwgen-lower")?.addEventListener("change", (e) => { lower = e.target.checked; regenerate(); });
        document.getElementById("pwgen-digits")?.addEventListener("change", (e) => { digits = e.target.checked; regenerate(); });
        document.getElementById("pwgen-symbols")?.addEventListener("change", (e) => { symbols = e.target.checked; regenerate(); });
        regenerate();
      },
    });
  }
  renderGen();
}

export function openImportPasswordsCsvModal(onSaved) {
  let loadedFilename = "";
  mountModal({
    title: "Import Passwords (CSV, Bitwarden JSON, KeePass XML)",
    wide: true,
    bodyHtml: `
      <div style="font-size:12px;color:var(--text-muted);line-height:1.45;margin-bottom:10px">
        Supports exports from <strong>Google Chrome, 1Password, Edge, Firefox (CSV)</strong>, <strong>Bitwarden (JSON)</strong>, and <strong>KeePass 2.x (XML)</strong>. Everything is encrypted locally with AES-256-GCM on import.
      </div>
      <div class="form-field" style="margin-bottom:10px">
        <label class="form-label">Load Export File (.csv, .json, .xml)</label>
        <input id="pw-csv-file" type="file" accept=".csv,.json,.xml,text/csv,application/json,text/xml" class="form-input" style="padding:6px" />
      </div>
      <div class="form-field">
        <label class="form-label">Or paste CSV / Bitwarden JSON / KeePass XML content directly</label>
        <textarea id="pw-csv-text" class="form-textarea" style="min-height:140px;font-family:var(--font-mono)" placeholder="name,url,username,password&#10;GitHub,https://github.com,you@example.com,MyStrongPass123!"></textarea>
      </div>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="pw-imp-cancel">Cancel</button>
      <button class="btn btn-primary" id="pw-imp-submit">${uiIcon("upload", 13)} Import &amp; Encrypt</button>
    `,
    onMount: () => {
      document.getElementById("pw-imp-cancel")?.addEventListener("click", closeModal);
      document.getElementById("pw-csv-file")?.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        loadedFilename = file.name || "";
        document.getElementById("pw-csv-text").value = await file.text();
      });
      document.getElementById("pw-imp-submit")?.addEventListener("click", async () => {
        const text = document.getElementById("pw-csv-text")?.value || "";
        if (!text.trim()) return toast("Select a file or paste export content first", "warning");
        try {
          const res = await api.importPasswordsCsv(text, state.data.workspace.id, loadedFilename);
          toast(`Imported & encrypted ${res.imported} password(s)`);
          closeModal();
          if (onSaved) await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openAccount2faModal(onDone) {
  const sy = state.data?.sync || {};
  const enabled = Boolean(sy.totp_enabled);
  let secret = "";
  let otpauthUri = "";

  const renderBody = () => {
    if (enabled) {
      mountModal({
        title: "Account Two-Factor Authentication (2FA)",
        bodyHtml: `
          <div class="probe-status-pill ok" style="margin-bottom:12px">✓ Account 2FA is active — sign-in requires a 6-digit authenticator code.</div>
          <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px">To disable 2FA, verify with either a current 6-digit authenticator code or your account password.</div>
          <form id="acc-2fa-disable-form" style="display:flex;flex-direction:column;gap:10px">
            <div class="form-field">
              <label class="form-label">6-Digit Authenticator Code (optional if using password)</label>
              <input name="code" class="form-input" placeholder="123456" inputmode="numeric" maxlength="6" />
            </div>
            <div class="form-field">
              <label class="form-label">Or Account Password</label>
              <input name="password" type="password" class="form-input" placeholder="Account password" />
            </div>
            <button type="submit" style="display:none"></button>
          </form>
        `,
        footerHtml: `
          <button class="btn btn-secondary" id="acc-2fa-close">Close</button>
          <button class="btn btn-danger" id="acc-2fa-disable-btn">Disable 2FA</button>
        `,
        onMount: () => {
          document.getElementById("acc-2fa-close")?.addEventListener("click", closeModal);
          const submit = async () => {
            const f = document.getElementById("acc-2fa-disable-form");
            const fd = new FormData(f);
            try {
              const res = await api.syncDisable2fa(String(fd.get("code") || ""), String(fd.get("password") || ""));
              if (state.data) state.data.sync = res;
              toast("Account 2FA disabled", "warning");
              closeModal();
              if (onDone) await onDone();
            } catch (err) {
              toast(err.message, "error");
            }
          };
          document.getElementById("acc-2fa-disable-btn")?.addEventListener("click", submit);
          document.getElementById("acc-2fa-disable-form")?.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
        },
      });
      return;
    }

    mountModal({
      title: "Enable Account 2FA (TOTP)",
      bodyHtml: secret
        ? `
          <div style="font-size:12px;color:var(--text-muted);line-height:1.45;margin-bottom:10px">
            Add this secret to <strong>Google Authenticator, Authy, 1Password, or Bitwarden</strong>, then enter the 6-digit code to activate 2FA on your account sign-in.
          </div>
          <div class="vault-pw-box" style="margin-bottom:10px;display:flex;flex-direction:column;gap:6px">
            <div class="form-label" style="margin:0">Manual Setup Key (Base32)</div>
            <div style="display:flex;gap:8px;align-items:center">
              <code style="flex:1;font-size:13px;letter-spacing:0.08em;word-break:break-all">${esc(secret)}</code>
              <button type="button" class="btn btn-secondary btn-sm" id="acc-2fa-copy-secret">Copy</button>
            </div>
            <div style="font-size:10.5px;color:var(--text-subtle);word-break:break-all">${esc(otpauthUri)}</div>
          </div>
          <form id="acc-2fa-enable-form" class="form-field">
            <label class="form-label">Verification Code (6 digits)</label>
            <input id="acc-2fa-code" name="code" class="form-input" placeholder="123456" inputmode="numeric" maxlength="6" required />
          </form>
        `
        : `<div style="font-size:12px;color:var(--text-muted)">Generating authenticator secret…</div>`,
      footerHtml: `
        <button class="btn btn-secondary" id="acc-2fa-close">Cancel</button>
        ${secret ? `<button class="btn btn-primary" id="acc-2fa-enable-btn">Verify &amp; Enable 2FA</button>` : ""}
      `,
      onMount: () => {
        document.getElementById("acc-2fa-close")?.addEventListener("click", closeModal);
        document.getElementById("acc-2fa-copy-secret")?.addEventListener("click", () => copyToClipboard(secret, "2FA secret copied"));
        const submit = async () => {
          const code = document.getElementById("acc-2fa-code")?.value || "";
          try {
            const res = await api.syncEnable2fa(code);
            if (state.data) state.data.sync = res;
            toast("Account 2FA enabled!", "success");
            closeModal();
            if (onDone) await onDone();
          } catch (err) {
            toast(err.message, "error");
          }
        };
        document.getElementById("acc-2fa-enable-btn")?.addEventListener("click", submit);
        document.getElementById("acc-2fa-enable-form")?.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
      },
    });
  };

  renderBody();
  if (!enabled) {
    api.syncSetup2fa()
      .then((res) => {
        secret = res.secret || "";
        otpauthUri = res.otpauth_uri || "";
        renderBody();
      })
      .catch((err) => {
        toast(err.message, "error");
        closeModal();
      });
  }
}

export function openRecoveryKitModal(onDone) {
  let kit = null;
  const draw = () => {
    mountModal({
      title: "Emergency Recovery Kit",
      wide: true,
      bodyHtml: kit
        ? `
          <div class="probe-status-pill ok" style="margin-bottom:10px">✓ Recovery Kit saved to your sync backend — store this key offline!</div>
          <div style="font-size:12px;color:var(--text-muted);line-height:1.45;margin-bottom:10px">
            Because Acme AI Studio uses zero-knowledge encryption, nobody can reset your password without this key. Save or print it somewhere safe.
          </div>
          <div class="vault-pw-box" style="margin-bottom:10px">
            <div class="form-label" style="margin:0 0 4px">Emergency Recovery Key</div>
            <code style="font-size:13.5px;letter-spacing:0.06em;word-break:break-all;color:#a7f3d0">${esc(kit.recovery_key)}</code>
          </div>
          <pre style="margin:0;padding:10px 12px;border-radius:8px;background:rgba(0,0,0,0.35);border:1px solid var(--border-subtle);font-size:11px;overflow-x:auto;color:#cfd7e6">${esc(kit.kit_text)}</pre>
        `
        : `<div style="font-size:12.5px;color:var(--text-muted);line-height:1.5">
            Generate a cryptographic Emergency Recovery Kit that wraps your zero-knowledge E2EE vault key under a unique <code>ACME-...</code> recovery key.
            If you ever forget your account password, you can recover your entire cloud vault from the Sign In screen.
            <div style="margin-top:8px;color:var(--amber-text,#fcd34d);font-size:11.5px">Generating a new kit replaces any previous recovery key.</div>
          </div>`,
      footerHtml: kit
        ? `
          <button class="btn btn-secondary" id="rk-copy">Copy Recovery Key</button>
          <button class="btn btn-primary" id="rk-download">${uiIcon("download", 12)} Download .txt Kit</button>
          <button class="btn btn-secondary" id="rk-done">Done</button>
        `
        : `
          <button class="btn btn-secondary" id="rk-cancel">Cancel</button>
          <button class="btn btn-primary" id="rk-gen">Generate Recovery Kit</button>
        `,
      onMount: () => {
        document.getElementById("rk-cancel")?.addEventListener("click", closeModal);
        document.getElementById("rk-done")?.addEventListener("click", async () => {
          closeModal();
          if (onDone) await onDone();
        });
        document.getElementById("rk-copy")?.addEventListener("click", () => copyToClipboard(kit.recovery_key, "Recovery key copied"));
        document.getElementById("rk-download")?.addEventListener("click", () => downloadText("acme-recovery-kit.txt", kit.kit_text, "text/plain"));
        document.getElementById("rk-gen")?.addEventListener("click", async (e) => {
          e.target.disabled = true;
          e.target.textContent = "Generating…";
          try {
            kit = await api.syncGenerateRecoveryKit();
            if (state.data && kit.status) state.data.sync = kit.status;
            toast("Emergency Recovery Kit generated!", "success");
            draw();
          } catch (err) {
            toast(err.message, "error");
            e.target.disabled = false;
            e.target.textContent = "Generate Recovery Kit";
          }
        });
      },
    });
  };
  draw();
}

export function openChangeAccountPasswordModal(onDone) {
  mountModal({
    title: "Change Account Password",
    bodyHtml: `
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px">
        Re-keys your account verifier and re-encrypts your cloud vault snapshot with AES-256-GCM under your new password.
      </div>
      <form id="chg-acc-pw-form" style="display:flex;flex-direction:column;gap:10px">
        <div class="form-field">
          <label class="form-label">Current Password</label>
          <input name="current_password" type="password" class="form-input" required />
        </div>
        <div class="form-field">
          <label class="form-label">New Password (minimum 8 characters)</label>
          <input name="new_password" type="password" class="form-input" minlength="8" required />
        </div>
        <div class="form-field">
          <label class="form-label">Confirm New Password</label>
          <input name="confirm_password" type="password" class="form-input" minlength="8" required />
        </div>
        <button type="submit" style="display:none"></button>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="cap-cancel">Cancel</button>
      <button class="btn btn-primary" id="cap-submit">Update Password</button>
    `,
    onMount: () => {
      document.getElementById("cap-cancel")?.addEventListener("click", closeModal);
      const submit = async () => {
        const f = document.getElementById("chg-acc-pw-form");
        if (!f || !f.reportValidity()) return;
        const fd = new FormData(f);
        const cur = String(fd.get("current_password") || "");
        const nw = String(fd.get("new_password") || "");
        const cf = String(fd.get("confirm_password") || "");
        if (nw !== cf) return toast("New passwords do not match", "error");
        const btn = document.getElementById("cap-submit");
        if (btn) { btn.disabled = true; btn.textContent = "Re-encrypting…"; }
        try {
          const res = await api.syncChangePassword(cur, nw);
          if (state.data) state.data.sync = res;
          toast("Account password updated & vault re-encrypted!", "success");
          closeModal();
          if (onDone) await onDone();
        } catch (err) {
          toast(err.message, "error");
          if (btn) { btn.disabled = false; btn.textContent = "Update Password"; }
        }
      };
      document.getElementById("cap-submit")?.addEventListener("click", submit);
      document.getElementById("chg-acc-pw-form")?.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
    },
  });
}

export function openConfirmModal({ title = "Please confirm", message = "", confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("keydown", onKey);
      closeModal();
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === "Escape") finish(false);
    };
    window.acmeDesktop?.embedHide();
    const root = modalRoot();
    if (!root) {
      resolve(false);
      return;
    }
    root.innerHTML = `
      <div class="modal-backdrop" id="confirm-modal-backdrop">
        <div class="modal-panel" style="max-width:430px">
          <div class="modal-header">
            <div class="modal-title">${esc(title)}</div>
            <button class="btn-icon" id="confirm-close-x" title="Cancel">${uiIcon("x", 16)}</button>
          </div>
          <div class="modal-body" style="font-size:13px;color:#cfd7e6;line-height:1.5;white-space:pre-line">${esc(message)}</div>
          <div class="modal-footer">
            <button class="btn btn-secondary" id="confirm-cancel-btn">${esc(cancelLabel)}</button>
            <button class="btn ${danger ? "btn-danger" : "btn-primary"}" id="confirm-ok-btn">${esc(confirmLabel)}</button>
          </div>
        </div>
      </div>
    `;
    document.getElementById("confirm-close-x")?.addEventListener("click", () => finish(false));
    document.getElementById("confirm-cancel-btn")?.addEventListener("click", () => finish(false));
    document.getElementById("confirm-ok-btn")?.addEventListener("click", () => finish(true));
    document.getElementById("confirm-modal-backdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "confirm-modal-backdrop") finish(false);
    });
    window.addEventListener("keydown", onKey);
    document.getElementById("confirm-ok-btn")?.focus();
  });
}

export function openSecureNoteModal(existing, onSaved, defaultType = "note") {
  const isEdit = Boolean(existing);
  const n = existing || {
    title: "",
    note_type: defaultType || "note",
    public_key: "",
    fingerprint: "",
    tags: [],
    favorite: false,
  };

  mountModal({
    title: isEdit ? `Edit Secure Item — ${n.title}` : defaultType === "ssh_key" ? "Add / Generate SSH Keypair" : "Add Encrypted Secure Item",
    bodyHtml: `
      <form id="note-modal-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Title</label>
          <input name="title" class="form-input" placeholder="e.g. GitHub Ed25519 Key, Google 2FA Backup Codes, Office Wi-Fi" value="${esc(n.title)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Item Type</label>
          <select name="note_type" id="note-type-sel" class="form-select">
            <option value="note" ${n.note_type === "note" ? "selected" : ""}>Secure Note</option>
            <option value="ssh_key" ${n.note_type === "ssh_key" ? "selected" : ""}>SSH Keypair</option>
            <option value="recovery_codes" ${n.note_type === "recovery_codes" ? "selected" : ""}>2FA Recovery Codes</option>
            <option value="license" ${n.note_type === "license" ? "selected" : ""}>Software License</option>
            <option value="wifi" ${n.note_type === "wifi" ? "selected" : ""}>Wi-Fi Password</option>
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Tags (comma separated)</label>
          <input name="tags" class="form-input" placeholder="prod, backup, server" value="${esc((n.tags || []).join(", "))}" />
        </div>
        <div class="form-field full" id="note-ssh-gen-row" style="display:${n.note_type === "ssh_key" ? "flex" : "none"};align-items:center;gap:8px;justify-content:space-between;background:rgba(16,185,129,.08);border:1px solid rgba(16,185,129,.22);border-radius:8px;padding:8px 10px">
          <span style="font-size:11.5px;color:#b8e7d3">Generate a fresh Ed25519 SSH keypair locally using OS <code>ssh-keygen</code></span>
          <button type="button" class="btn btn-secondary btn-sm" id="note-gen-ssh-btn">${uiIcon("terminal", 12)} Generate Ed25519</button>
        </div>
        <div class="form-field full">
          <label class="form-label">${isEdit ? "Encrypted Content / Private Key (leave blank to keep existing)" : "Secret Content / Private Key"}</label>
          <textarea name="content" id="note-content-input" class="form-textarea" style="min-height:130px;font-family:var(--font-mono)" placeholder="Paste private key, recovery codes, license key, or secret note..."></textarea>
        </div>
        <div class="form-field full" id="note-ssh-pub-wrap" style="display:${n.note_type === "ssh_key" ? "flex" : "none"};flex-direction:column;gap:5px">
          <label class="form-label">Public Key (optional — safe to copy)</label>
          <input name="public_key" id="note-pub-input" class="form-input" style="font-family:var(--font-mono)" placeholder="ssh-ed25519 AAAA..." value="${esc(n.public_key || "")}" />
        </div>
        <div class="form-field full" id="note-ssh-fp-wrap" style="display:${n.note_type === "ssh_key" ? "flex" : "none"};flex-direction:column;gap:5px">
          <label class="form-label">Fingerprint (optional)</label>
          <input name="fingerprint" id="note-fp-input" class="form-input" style="font-family:var(--font-mono)" placeholder="SHA256:..." value="${esc(n.fingerprint || "")}" />
        </div>
        <div class="form-field full">
          <label class="toggle-row" style="border:none;padding:2px 0">
            <span>Pin to Home Dashboard Favorites</span>
            <input type="checkbox" name="favorite" class="toggle-switch" ${n.favorite ? "checked" : ""} />
          </label>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="note-cancel">Cancel</button>
      <button class="btn btn-primary" id="note-save">${isEdit ? "Save Changes" : "Encrypt & Save"}</button>
    `,
    onMount: () => {
      const sel = document.getElementById("note-type-sel");
      const syncSshVisibility = () => {
        const isSsh = sel.value === "ssh_key";
        document.getElementById("note-ssh-gen-row").style.display = isSsh ? "flex" : "none";
        document.getElementById("note-ssh-pub-wrap").style.display = isSsh ? "flex" : "none";
        document.getElementById("note-ssh-fp-wrap").style.display = isSsh ? "flex" : "none";
      };
      sel?.addEventListener("change", syncSshVisibility);
      document.getElementById("note-gen-ssh-btn")?.addEventListener("click", async () => {
        const btn = document.getElementById("note-gen-ssh-btn");
        const titleInput = document.querySelector('#note-modal-form [name="title"]');
        btn.disabled = true;
        btn.textContent = "Generating…";
        try {
          const kp = await api.generateSshKeypair(titleInput?.value || "acme-ai-studio");
          document.getElementById("note-content-input").value = kp.private_key || "";
          document.getElementById("note-pub-input").value = kp.public_key || "";
          document.getElementById("note-fp-input").value = kp.fingerprint || "";
          if (titleInput && !titleInput.value.trim()) {
            titleInput.value = "Ed25519 SSH Key";
          }
          toast("Ed25519 keypair generated — click Encrypt & Save");
        } catch (err) {
          toast(err.message, "error");
        } finally {
          btn.disabled = false;
          btn.innerHTML = `${uiIcon("terminal", 12)} Generate Ed25519`;
        }
      });
      document.getElementById("note-cancel")?.addEventListener("click", closeModal);
      document.getElementById("note-save")?.addEventListener("click", async () => {
        const form = document.getElementById("note-modal-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        const payload = {
          workspace_id: state.data.workspace.id,
          title: fd.get("title"),
          note_type: fd.get("note_type"),
          content: fd.get("content") || "",
          public_key: fd.get("public_key") || "",
          fingerprint: fd.get("fingerprint") || "",
          tags: fd.get("tags") || "",
          favorite: form.querySelector('[name="favorite"]').checked,
        };
        try {
          if (isEdit) {
            await api.updateNote(n.id, payload);
            toast("Secure item updated");
          } else {
            await api.createNote(payload);
            toast("Secure item encrypted & saved");
          }
          closeModal();
          if (onSaved) await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openStorageItemModal({ mode = "file", subpath = "", onConfirm }) {
  const isFolder = mode === "folder";
  mountModal({
    title: isFolder ? "Create New Folder" : "Create New File",
    bodyHtml: `
      <form id="storage-item-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">${isFolder ? "Folder Name or Relative Path" : "File Name or Relative Path"}</label>
          <input name="name" id="storage-item-name" class="form-input" style="font-family:var(--font-mono)" placeholder="${isFolder ? "e.g. configs/prod" : "e.g. config.json or src/app.py"}" required autofocus />
          ${subpath ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px">Created inside: <code>${esc(subpath)}/</code></div>` : ""}
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="st-item-cancel">Cancel</button>
      <button class="btn btn-primary" id="st-item-ok">${isFolder ? "Create Folder" : "Create & Edit"}</button>
    `,
    onMount: () => {
      document.getElementById("st-item-cancel")?.addEventListener("click", closeModal);
      const submit = async () => {
        const form = document.getElementById("storage-item-form");
        if (!form.reportValidity()) return;
        const raw = (document.getElementById("storage-item-name")?.value || "").trim().replace(/^\/+|\/+$/g, "");
        if (!raw) return;
        const full = subpath ? `${subpath}/${raw}` : raw;
        try {
          closeModal();
          await onConfirm(full);
        } catch (err) {
          toast(err.message, "error");
        }
      };
      document.getElementById("st-item-ok")?.addEventListener("click", submit);
      document.getElementById("storage-item-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        submit();
      });
    },
  });
}

export function openRenameStorageModal({ currentPath, onConfirm }) {
  mountModal({
    title: "Rename / Move Item",
    bodyHtml: `
      <form id="storage-rename-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">New Relative Path</label>
          <input name="new_path" id="storage-rename-input" class="form-input" style="font-family:var(--font-mono)" value="${esc(currentPath)}" required autofocus />
          <div style="font-size:11px;color:var(--text-muted);margin-top:4px">Current: <code>${esc(currentPath)}</code></div>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="st-ren-cancel">Cancel</button>
      <button class="btn btn-primary" id="st-ren-ok">Rename</button>
    `,
    onMount: () => {
      document.getElementById("st-ren-cancel")?.addEventListener("click", closeModal);
      const submit = async () => {
        const form = document.getElementById("storage-rename-form");
        if (!form.reportValidity()) return;
        const np = (document.getElementById("storage-rename-input")?.value || "").trim();
        if (!np || np === currentPath) {
          closeModal();
          return;
        }
        try {
          closeModal();
          await onConfirm(np);
        } catch (err) {
          toast(err.message, "error");
        }
      };
      document.getElementById("st-ren-ok")?.addEventListener("click", submit);
      document.getElementById("storage-rename-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        submit();
      });
    },
  });
}
