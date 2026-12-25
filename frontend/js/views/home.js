// Acme AI Studio v2.3.0 — Unified Home Dashboard

import { uiIcon } from "../icons.js";
import { esc, state } from "../state.js";

export function renderHomeView() {
  const data = state.data || {};
  const kpis = data.kpis || {};
  const ws = data.workspace || {};
  const settings = data.settings || {};
  const vault = data.vault || {};
  const sync = data.sync || {};
  const alerts = data.expiration_alerts || { expired: [], expiring_soon: [], total_alerts: 0 };
  const pws = data.passwords || [];
  const keys = data.api_keys || [];
  const notes = data.secure_notes || [];
  const logs = (data.activity_logs || []).slice(0, 6);

  const favPws = pws.filter((p) => p.favorite).slice(0, 4);
  const favNotes = notes.filter((n) => n.favorite).slice(0, 3);
  const topKeys = keys.slice(0, 4);
  const weakPws = pws.filter((p) => p.strength_label === "Weak" || p.strength_label === "Fair" || p.reused || intVal(p.breach_count) > 0);
  const breachedCount = kpis.passwords_breached || 0;

  const hasAnyItem = pws.length > 0 || keys.length > 0 || notes.length > 0;
  const hasMasterPw = Boolean(vault.password_protected);
  const hasSync = Boolean(sync.logged_in);
  const checklistDone = [hasAnyItem, hasMasterPw, hasSync].filter(Boolean).length;
  const showChecklist = settings.onboarding_dismissed !== "true" && checklistDone < 3;

  const tier = data.entitlements?.plan_tier || settings.plan_tier || "Free";
  const maxKeys = data.entitlements?.limits?.max_keys || 15;
  const maxProj = data.entitlements?.limits?.max_local_projects || 2;
  const keyUsageHint = tier === "Free" ? `${keys.length}/${maxKeys} Free` : `${keys.length} active`;
  const projUsageHint = tier === "Free" ? `${kpis.projects_local || 0}/${maxProj} Free` : `${(kpis.projects_local || 0) + (kpis.projects_cloud || 0)} total`;

  return `
    <div class="section-page-header">
      <div>
        <div class="section-page-title">Welcome back${settings.user_name ? `, ${esc(settings.user_name.split(" ")[0])}` : ""}</div>
        <div class="section-page-subtitle">${esc(ws.name || "Acme AI Studio")} · Unified encrypted vault for passwords, API keys, SSH keys, databases &amp; AI</div>
      </div>
      <div class="toolbar-actions">
        <button class="btn btn-secondary" data-action="open-add-password">${uiIcon("lock", 13)} Add Password</button>
        <button class="btn btn-secondary" data-action="open-add-note">${uiIcon("fileCode", 13)} Add Note / SSH</button>
        <button class="btn btn-primary" data-action="open-add-key">${uiIcon("plus", 13)} Add API Key</button>
      </div>
    </div>

    ${
      showChecklist
        ? `<div class="home-checklist-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px">
              <div>
                <div style="font-size:13.5px;font-weight:700;color:#eef2fa">Quick-Start Checklist (${checklistDone}/3 completed)</div>
                <div style="font-size:11.5px;color:var(--text-muted)">Set up Acme AI Studio in under 2 minutes for maximum security</div>
              </div>
              <button class="btn-icon" data-action="dismiss-onboarding" title="Dismiss checklist">${uiIcon("x", 14)}</button>
            </div>
            <div class="home-checklist-grid">
              <button class="home-check-item ${hasAnyItem ? "done" : ""}" data-action="open-add-password">
                <span class="home-check-dot">${hasAnyItem ? "✓" : "1"}</span>
                <span><strong>Save your first secret</strong><small>Password, API key, or SSH key</small></span>
              </button>
              <button class="home-check-item ${hasMasterPw ? "done" : ""}" data-action="open-master-password">
                <span class="home-check-dot">${hasMasterPw ? "✓" : "2"}</span>
                <span><strong>Set Master Vault Password</strong><small>PBKDF2-SHA256 lock screen</small></span>
              </button>
              <button class="home-check-item ${hasSync ? "done" : ""}" data-action="open-account-sync">
                <span class="home-check-dot">${hasSync ? "✓" : "3"}</span>
                <span><strong>Sign in for Cross-Device Sync</strong><small>Zero-knowledge E2EE cloud sync</small></span>
              </button>
            </div>
          </div>`
        : ""
    }

    <div class="home-kpi-grid">
      <button class="kpi-card home-kpi-btn" data-action="nav-tab" data-tab="passwords">
        <div class="kpi-title">Passwords &amp; 2FA <span class="pw-free-pill">FREE</span></div>
        <div class="kpi-value">${kpis.passwords_total || 0}</div>
        <div class="kpi-label">${kpis.passwords_totp || 0} with live 2FA · ${kpis.passwords_strong || 0} strong</div>
      </button>
      <button class="kpi-card home-kpi-btn" data-action="nav-tab" data-tab="keys">
        <div class="kpi-title">API Keys &amp; PATs</div>
        <div class="kpi-value">${kpis.keys_active || 0}</div>
        <div class="kpi-label">${esc(keyUsageHint)}${alerts.total_alerts ? ` · ${alerts.total_alerts} alert(s)` : ""}</div>
      </button>
      <button class="kpi-card home-kpi-btn" data-action="nav-tab" data-tab="notes">
        <div class="kpi-title">Notes &amp; SSH Keys <span class="pw-free-pill">FREE</span></div>
        <div class="kpi-value">${kpis.notes_total || 0}</div>
        <div class="kpi-label">${notes.filter((n) => n.note_type === "ssh_key").length} SSH · ${notes.filter((n) => n.note_type === "recovery_codes").length} recovery</div>
      </button>
      <button class="kpi-card home-kpi-btn" data-action="nav-tab" data-tab="databases">
        <div class="kpi-title">Databases</div>
        <div class="kpi-value">${kpis.dbs_connected || 0}</div>
        <div class="kpi-label">${(data.databases || []).length} configured</div>
      </button>
      <button class="kpi-card home-kpi-btn" data-action="nav-tab" data-tab="projects">
        <div class="kpi-title">Projects &amp; Storage</div>
        <div class="kpi-value">${(kpis.projects_local || 0) + (kpis.projects_cloud || 0)}</div>
        <div class="kpi-label">${esc(projUsageHint)}</div>
      </button>
      <button class="kpi-card home-kpi-btn" data-action="nav-tab" data-tab="ai">
        <div class="kpi-title">AI Hub</div>
        <div class="kpi-value">${data.ai_summary?.total_accounts || 0}</div>
        <div class="kpi-label">${data.ai_summary?.total_chats || 0} chats · $${Number(data.ai_summary?.total_spend_usd || 0).toFixed(2)}</div>
      </button>
    </div>

    <div class="home-main-grid">
      <div class="resource-card" style="gap:10px">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <div class="resource-card-name">Quick-Copy Vault</div>
          <span style="font-size:11px;color:var(--text-muted)">Auto-clearing clipboard</span>
        </div>
        ${
          favPws.length || topKeys.length || favNotes.length
            ? `<div class="home-quick-list">
                ${favPws
                  .map((p) => {
                    const totp = state.pwTotpCache?.[p.id];
                    return `<div class="home-quick-row">
                      <div style="min-width:0;flex:1">
                        <div style="font-weight:600;color:#eef2fa;font-size:12.5px">★ ${esc(p.title)}</div>
                        <div style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.username || p.domain || "Login")}</div>
                      </div>
                      <div style="display:flex;gap:5px;align-items:center">
                        ${
                          p.has_totp
                            ? `<button class="pw-totp-btn" data-action="copy-pw-totp" data-id="${esc(p.id)}" data-totp-id="${esc(p.id)}">
                                <span data-totp-code="${esc(p.id)}">${totp ? esc(totp.code) : "2FA"}</span>
                                <span data-totp-sec="${esc(p.id)}" style="opacity:.75">${totp ? `${totp.seconds_remaining}s` : ""}</span>
                              </button>`
                            : ""
                        }
                        <button class="btn btn-secondary btn-sm" data-action="copy-pw-secret" data-id="${esc(p.id)}">${uiIcon("copy", 11)} Copy</button>
                      </div>
                    </div>`;
                  })
                  .join("")}
                ${topKeys
                  .map(
                    (k) => `<div class="home-quick-row">
                      <div style="min-width:0;flex:1">
                        <div style="font-weight:600;color:#eef2fa;font-size:12.5px">${esc(k.name)}</div>
                        <div style="font-size:11px;color:var(--text-muted)">${esc(k.provider)} · ${esc(k.environment)}</div>
                      </div>
                      <button class="btn btn-secondary btn-sm" data-action="copy-key" data-id="${esc(k.id)}">${uiIcon("copy", 11)} Copy Key</button>
                    </div>`
                  )
                  .join("")}
                ${favNotes
                  .map(
                    (n) => `<div class="home-quick-row">
                      <div style="min-width:0;flex:1">
                        <div style="font-weight:600;color:#eef2fa;font-size:12.5px">★ ${esc(n.title)}</div>
                        <div style="font-size:11px;color:var(--text-muted)">${esc(noteLabel(n.note_type))}</div>
                      </div>
                      <button class="btn btn-secondary btn-sm" data-action="copy-note-secret" data-id="${esc(n.id)}">${uiIcon("copy", 11)} Copy</button>
                    </div>`
                  )
                  .join("")}
              </div>`
            : `<div style="font-size:12px;color:var(--text-muted);padding:12px 0">Star a Password, add an API Key, or save a Secure Note to pin 1-click quick copy right here.</div>`
        }
      </div>

      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="resource-card" style="gap:10px">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <div class="resource-card-name">Attention Needed</div>
            <button class="btn btn-secondary btn-sm" data-action="nav-tab" data-tab="security">Security Center</button>
          </div>
          ${
            alerts.total_alerts === 0 && weakPws.length === 0
              ? `<div style="font-size:12px;color:var(--green-text);display:flex;align-items:center;gap:6px">${uiIcon("check", 13)} Everything looks healthy — no expired keys or weak passwords.</div>`
              : `<div style="display:flex;flex-direction:column;gap:7px;font-size:12px">
                  ${alerts.expired.length ? `<div class="home-alert-pill danger"><span>${alerts.expired.length} expired API key(s)</span><button class="link-btn" data-action="nav-tab" data-tab="keys">Rotate →</button></div>` : ""}
                  ${alerts.expiring_soon.length ? `<div class="home-alert-pill warn"><span>${alerts.expiring_soon.length} API key(s) expiring soon</span><button class="link-btn" data-action="nav-tab" data-tab="keys">Review →</button></div>` : ""}
                  ${breachedCount > 0 ? `<div class="home-alert-pill danger"><span>${breachedCount} breached password(s) (HIBP)</span><button class="link-btn" data-action="nav-tab" data-tab="passwords">Fix now →</button></div>` : ""}
                  ${weakPws.length > 0 && breachedCount === 0 ? `<div class="home-alert-pill warn"><span>${weakPws.length} weak or reused password(s)</span><button class="link-btn" data-action="nav-tab" data-tab="passwords">Improve →</button></div>` : ""}
                </div>`
          }
        </div>

        <div class="resource-card" style="gap:10px">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <div class="resource-card-name">Recent Activity</div>
            <button class="btn btn-secondary btn-sm" data-action="nav-tab" data-tab="activity">View all</button>
          </div>
          ${
            logs.length
              ? `<div style="display:flex;flex-direction:column;gap:6px">
                  ${logs
                    .map(
                      (l) => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:11.5px;border-bottom:1px solid rgba(255,255,255,.04);padding-bottom:5px">
                        <span style="color:#cfd7e6;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><strong>${esc(l.action)}</strong> ${esc(l.target_name)}</span>
                        <span style="color:var(--text-subtle);flex-shrink:0">${esc(l.created_at)}</span>
                      </div>`
                    )
                    .join("")}
                </div>`
              : `<div style="font-size:12px;color:var(--text-muted)">No activity yet.</div>`
          }
        </div>
      </div>
    </div>
  `;
}

function intVal(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : -1;
}

function noteLabel(t) {
  return (
    {
      note: "Secure Note",
      ssh_key: "SSH Key",
      recovery_codes: "Recovery Codes",
      license: "License Key",
      wifi: "Wi-Fi",
    }[t] || "Secure Note"
  );
}
