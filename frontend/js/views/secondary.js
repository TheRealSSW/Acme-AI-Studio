// DevFlow Studio — Workflows, Rich Settings Customizations & Activity Log views

import { uiIcon } from "../icons.js";
import { esc, state } from "../state.js";

const ACCENT_SWATCHES = [
  ["#385282", "Steel Blue"],
  ["#5a67f2", "Indigo"],
  ["#8b5cf6", "Violet"],
  ["#10b981", "Emerald"],
  ["#06b6d4", "Cyan"],
  ["#f43f5e", "Rose"],
  ["#f59e0b", "Amber"],
];

export function renderWorkflowsView() {
  const workflows = state.data?.workflows || [];
  return `
    <div class="view-header">
      <div>
        <div class="view-title">AI Workflows &amp; Pipelines</div>
        <div class="view-subtitle">Orchestrate model pipelines, database snapshots, and webhook automations using your linked keys</div>
      </div>
      <button class="btn btn-primary" data-action="open-add-workflow">
        ${uiIcon("plus", 14)}
        <span>New Workflow</span>
      </button>
    </div>

    ${
      workflows.length
        ? `<div class="cards-grid" style="grid-template-columns:repeat(auto-fill,minmax(320px,1fr))">
            ${workflows
              .map((w) => {
                const dot =
                  w.last_run_status === "Failed"
                    ? "red"
                    : w.last_run_status === "Partial"
                    ? "amber"
                    : w.status === "Active"
                    ? "green"
                    : "amber";
                const logs = w.last_run_logs || [];
                const expanded = Boolean(state.expandedWorkflowLogs?.[w.id]);
                return `
                  <div class="resource-card">
                    <div class="resource-card-top">
                      <div class="resource-card-head">
                        <span style="color:var(--indigo);display:flex">${uiIcon("workflow", 18)}</span>
                        <div>
                          <div class="resource-card-name">${esc(w.name)}</div>
                          <div class="resource-card-meta">${esc(w.trigger_type)} · ${esc(w.schedule)}${w.last_run_duration_ms ? ` · ${w.last_run_duration_ms}ms` : ""}</div>
                        </div>
                      </div>
                      <span class="status-cell">
                        <span class="status-dot ${dot}"></span>
                        <span>${esc(w.last_run_status !== "Idle" ? w.last_run_status : w.status)}</span>
                      </span>
                    </div>
                    <div class="resource-card-desc">${esc(w.description || "Custom automation workflow")}</div>
                    <div class="workflow-steps">
                      ${(w.steps || [])
                        .map(
                          (s, i) => `<span class="workflow-step-pill">${i + 1}. ${esc(typeof s === "object" ? s.label || s.type : s)}</span>`
                        )
                        .join("")}
                    </div>
                    ${
                      logs.length && expanded
                        ? `<div class="wf-log-box">
                            ${logs
                              .map(
                                (lg) => `<div class="wf-log-row ${esc(lg.status || "ok")}">
                                  <span class="wf-log-badge">${lg.status === "ok" ? "✓" : lg.status === "warn" ? "!" : "✕"}</span>
                                  <div style="min-width:0;flex:1">
                                    <div style="font-weight:600;color:#eef2fa">${esc(lg.step)} <span style="font-weight:400;color:var(--text-subtle)">(${lg.duration_ms || 0}ms)</span></div>
                                    <div style="color:#b8c5db;font-family:var(--font-mono);font-size:10.5px;white-space:pre-wrap;word-break:break-word">${esc(lg.output || "")}</div>
                                  </div>
                                </div>`
                              )
                              .join("")}
                          </div>`
                        : ""
                    }
                    <div class="resource-card-footer">
                      <span style="font-size:11px;color:var(--text-muted)">Last run: ${esc(w.last_run_at)} (${esc(w.last_run_status)})</span>
                      <div style="display:flex;gap:6px;align-items:center">
                        ${logs.length ? `<button class="btn btn-secondary btn-sm" data-action="toggle-wf-logs" data-id="${esc(w.id)}">${expanded ? "Hide Logs" : "Logs"}</button>` : ""}
                        <button class="btn btn-primary btn-sm" data-action="run-workflow" data-id="${esc(w.id)}">${uiIcon("play", 10)} Run Now</button>
                        <button class="btn-icon" data-action="edit-workflow" data-id="${esc(w.id)}" title="Edit workflow">${uiIcon("pencil", 13)}</button>
                        <button class="btn-icon" data-action="delete-workflow" data-id="${esc(w.id)}" title="Delete workflow">${uiIcon("trash", 13)}</button>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>`
        : `<div class="table-card">
            <div class="empty-vault">
              <div class="empty-vault-icon">${uiIcon("workflow", 22)}</div>
              <div class="empty-vault-title">No workflows created yet</div>
              <div class="empty-vault-desc">Chain your API keys, databases, and cloud buckets into organized multi-step pipelines — like RAG ingestion, nightly backups, or webhook syncs.</div>
              <div class="empty-vault-actions">
                <button class="btn btn-primary" data-action="open-add-workflow">${uiIcon("plus", 13)} Create Your First Workflow</button>
              </div>
            </div>
          </div>`
    }
  `;
}

export function renderSettingsView() {
  const s = state.data?.settings || {};
  const ws = state.data?.workspace || {};
  const v = state.data?.vault || {};
  const u = state.data?.update_info || {};
  const currentAccent = (s.accent_color || "#385282").toLowerCase();
  const currentTheme = s.surface_theme || "obsidian";
  const currentDensity = s.ui_density || "standard";
  const currentScale = String(s.font_scale || "13");

  return `
    <div class="view-header">
      <div>
        <div class="view-title">Settings &amp; Customization</div>
        <div class="view-subtitle">Personalize themes, colors, layout, security, update popups, and workspace identity</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-secondary" data-action="replay-tutorial">${uiIcon("play", 11)} Replay Guided Tour</button>
        <button class="btn btn-secondary" data-action="open-update-popup">${uiIcon("bolt", 12)} What's New (v${esc(u.current_version || state.data?.app_version || "2.3.0")})</button>
      </div>
    </div>

    <div class="cards-grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px">
      <!-- Appearance & Theme Customization -->
      <div class="resource-card" style="gap:13px">
        <div>
          <div class="resource-card-name">Appearance &amp; Theme</div>
          <div class="view-subtitle">Changes apply immediately across the entire app</div>
        </div>

        <div class="form-field">
          <label class="form-label">Accent Color</label>
          <div class="swatch-row">
            ${ACCENT_SWATCHES.map(
              ([hex, label]) => `<button type="button" class="color-swatch ${currentAccent === hex ? "active" : ""}" style="background:${hex}" data-action="set-accent" data-color="${hex}" title="${label} (${hex})"></button>`
            ).join("")}
            <input type="color" id="custom-accent-picker" class="color-picker-input" value="${esc(currentAccent)}" title="Pick custom accent color" />
          </div>
        </div>

        <div class="form-field">
          <label class="form-label">Surface Theme</label>
          <div class="segmented-group">
            ${[
              ["obsidian", "Obsidian"],
              ["midnight", "Midnight"],
              ["carbon", "Carbon"],
              ["oled", "OLED"],
            ]
              .map(
                ([val, label]) => `<button type="button" class="seg-btn ${currentTheme === val ? "active" : ""}" data-action="set-theme" data-theme="${val}">${label}</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="form-field">
          <label class="form-label">UI Density</label>
          <div class="segmented-group">
            ${[
              ["compact", "Compact"],
              ["standard", "Standard"],
              ["comfortable", "Relaxed"],
            ]
              .map(
                ([val, label]) => `<button type="button" class="seg-btn ${currentDensity === val ? "active" : ""}" data-action="set-density" data-density="${val}">${label}</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="form-field">
          <label class="form-label">Font Size</label>
          <div class="segmented-group">
            ${["12", "13", "14"]
              .map(
                (sz) => `<button type="button" class="seg-btn ${currentScale === sz ? "active" : ""}" data-action="set-font-scale" data-scale="${sz}">${sz}px</button>`
              )
              .join("")}
          </div>
        </div>

        <div>
          <label class="toggle-row">
            <span>Show Right Inspector Panel</span>
            <input type="checkbox" class="toggle-switch" data-setting-toggle="show_inspector" ${s.show_inspector !== "false" ? "checked" : ""} />
          </label>
        </div>
      </div>

      <!-- Workspace Identity -->
      <div class="resource-card" style="gap:12px">
        <div>
          <div class="resource-card-name">Workspace Identity</div>
          <div class="view-subtitle">Customize your studio branding and breadcrumbs</div>
        </div>
        <form id="workspace-brand-form" style="display:flex;flex-direction:column;gap:10px">
          <div class="form-field">
            <label class="form-label">Workspace Name (Sidebar)</label>
            <input name="name" class="form-input" value="${esc(ws.name || "Acme AI Studio")}" required />
          </div>
          <div class="form-field">
            <label class="form-label">Team Name (Breadcrumb)</label>
            <input name="team_name" class="form-input" value="${esc(ws.team_name || "Acme AI Team")}" required />
          </div>
          <div class="form-field">
            <label class="form-label">Workspace Label</label>
            <input name="workspace_label" class="form-input" value="${esc(ws.workspace_label || "Central Workspace")}" required />
          </div>
          <div class="form-field">
            <label class="form-label">Operator Name</label>
            <input name="user_name" class="form-input" value="${esc(s.user_name || "Alex Rivera")}" />
          </div>
          <button type="submit" class="btn btn-primary" style="align-self:flex-start">${uiIcon("check", 13)} Save Identity</button>
        </form>
      </div>

      <!-- Security & Updates -->
      <div class="resource-card" style="gap:12px">
        <div>
          <div class="resource-card-name">Security, Updates &amp; Onboarding</div>
          <div class="view-subtitle">Control secret masking, automatic popups, and backups</div>
        </div>
        <form id="settings-form" style="display:flex;flex-direction:column;gap:10px">
          <div class="form-field">
            <label class="form-label">Default Environment</label>
            <select name="default_env" class="form-select">
              ${["Production", "Staging", "Development"]
                .map((e) => `<option value="${e}" ${s.default_env === e ? "selected" : ""}>${e}</option>`)
                .join("")}
            </select>
          </div>
          <div class="form-grid">
            <div class="form-field">
              <label class="form-label">Auto-Mask Keys (sec)</label>
              <input name="auto_mask_seconds" type="number" min="5" max="300" class="form-input" value="${esc(s.auto_mask_seconds || 45)}" />
            </div>
            <div class="form-field">
              <label class="form-label">Auto-Lock Idle (min)</label>
              <input name="auto_lock_minutes" type="number" min="0" max="240" class="form-input" value="${esc(s.auto_lock_minutes || 30)}" title="0 disables auto-lock" />
            </div>
            <div class="form-field">
              <label class="form-label">Auto-Clear Clipboard (sec)</label>
              <input name="clipboard_clear_seconds" type="number" min="0" max="300" class="form-input" value="${esc(s.clipboard_clear_seconds ?? 45)}" title="0 disables auto-clear" />
            </div>
            <div class="form-field">
              <label class="form-label">Alert Before Expiry (days)</label>
              <input name="expiry_alert_days" type="number" min="1" max="120" class="form-input" value="${esc(s.expiry_alert_days || 14)}" />
            </div>
          </div>
          <div class="vault-pw-box">
            <div class="vault-pw-head">
              <span class="status-cell">
                <span class="status-dot ${v.password_protected ? "active" : "expiring"}"></span>
                <span style="font-size:12px;font-weight:600;color:#eef2fa">${v.password_protected ? "Master Password Active" : "Master Password Not Set"}</span>
              </span>
            </div>
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">
              ${v.password_protected ? `Your vault key is wrapped with PBKDF2-SHA256 (${Number(v.kdf_iterations || 600000).toLocaleString()} iterations) + AES-256-GCM and locks automatically when idle.` : "Protect your local vault key with a master password to enable the Lock Screen and auto-lock."}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${
                v.password_protected
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-action="lock-vault">${uiIcon("lock", 11)} Lock Now</button>
                     <button type="button" class="btn btn-secondary btn-sm" data-action="open-master-password">Change Password</button>
                     <button type="button" class="btn btn-danger btn-sm" data-action="open-remove-password">Remove</button>`
                  : `<button type="button" class="btn btn-primary btn-sm" data-action="open-master-password">${uiIcon("lock", 11)} Set Master Password</button>`
              }
            </div>
          </div>
          <label class="toggle-row">
            <span>Auto-show "What's New" popup after updates</span>
            <input type="checkbox" class="toggle-switch" data-setting-toggle="show_update_popups" ${s.show_update_popups !== "false" ? "checked" : ""} />
          </label>
          ${
            window.acmeDesktop?.saveQuickUnlock
              ? `<label class="toggle-row">
                  <span>OS Keychain / Windows Hello Quick-Unlock</span>
                  <input type="checkbox" class="toggle-switch" data-action-toggle="quick-unlock" ${state.quickUnlockAvailable ? "checked" : ""} />
                </label>`
              : ""
          }
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="submit" class="btn btn-primary">${uiIcon("check", 13)} Save Security</button>
            <button type="button" class="btn btn-secondary" data-action="open-export-vault">${uiIcon("lock", 12)} Encrypted .acmevault</button>
            <button type="button" class="btn btn-secondary" data-action="open-import-vault">${uiIcon("upload", 12)} Restore Vault</button>
            <button type="button" class="btn btn-secondary" data-action="export-backup">${uiIcon("download", 12)} JSON Backup</button>
            <button type="button" class="btn btn-secondary" data-action="export-all-env">${uiIcon("download", 12)} Export .env</button>
          </div>
        </form>
      </div>

      <!-- Vault Status & Security Health Checklist -->
      <div class="resource-card" style="gap:12px">
        <div>
          <div class="resource-card-name">Vault Status &amp; Security Health</div>
          <div class="view-subtitle">Cryptographic integrity, production readiness checks, and redacted diagnostics</div>
        </div>
        <div class="project-link-grid">
          <div class="project-link-row"><span class="project-link-key">Version</span><span class="project-link-val"><code>v${esc(u.current_version || state.data?.app_version || "3.0.0")}</code></span></div>
          <div class="project-link-row"><span class="project-link-key">Cipher</span><span class="project-link-val" style="color:var(--green-text)">${esc(v.algorithm || "AES-256-GCM")}</span></div>
          <div class="project-link-row"><span class="project-link-key">KDF</span><span class="project-link-val">PBKDF2-SHA256 (${Number(v.kdf_iterations || 600000).toLocaleString()})</span></div>
          <div class="project-link-row"><span class="project-link-key">Key Print</span><span class="project-link-val"><code>${esc(v.fingerprint)}</code></span></div>
          <div class="project-link-row"><span class="project-link-key">Database</span><span class="project-link-val"><code title="${esc(v.db_path || "data/devflow.db")}" style="word-break:break-all;font-size:10.5px">${esc(v.db_path || "data/devflow.db")}</code></span></div>
        </div>
        ${(() => {
          const sy = state.data?.sync || {};
          const legacyCount = Number(v.legacy_v1_count || 0);
          const checks = [
            { ok: String(v.algorithm || "").includes("AES-256-GCM") && legacyCount === 0, label: "AES-256-GCM Vault Encryption", meta: legacyCount > 0 ? `${legacyCount} legacy v1` : "All v2 GCM" },
            { ok: true, label: "Forced Login Gate", meta: sy.remember_device ? "Remembered" : "Prompt every launch" },
            { ok: Boolean(sy.totp_enabled), label: "Account 2FA (TOTP)", meta: sy.totp_enabled ? "Active" : "Recommended" },
            { ok: Boolean(sy.has_recovery_kit), label: "Emergency Recovery Kit", meta: sy.has_recovery_kit ? "Saved" : "Generate in Sync" },
            { ok: Boolean(v.password_protected), label: "Master Password Lock", meta: v.password_protected ? "Active" : "Optional" },
            { ok: Boolean(sy.backend_online || sy.mode === "folder"), label: "Cloud Sync Backend", meta: sy.mode === "folder" ? "Cloud Folder" : sy.configured_server_url ? "Custom Worker" : sy.backend_online ? "Cloud Online" : "Offline" },
            { ok: Boolean(window.acmeDesktop?.updaterCheck), label: "In-App Auto-Updates", meta: window.acmeDesktop?.updaterCheck ? "GitHub Releases" : "Web/Manual" },
          ];
          return `<div class="health-checklist">
            ${checks.map((c) => `<div class="health-check-row">
              <span class="health-check-left"><span class="status-dot ${c.ok ? "active" : "expiring"}"></span><span>${esc(c.label)}</span></span>
              <span class="health-check-meta">${esc(c.meta)}</span>
            </div>`).join("")}
          </div>`;
        })()}
        <div style="padding-top:8px;border-top:1px solid var(--border-subtle);display:flex;gap:8px;flex-wrap:wrap">
          ${
            Number(v.legacy_v1_count || 0) > 0
              ? `<button type="button" class="btn btn-primary btn-sm" data-action="migrate-vault-v2">${uiIcon("lock", 12)} Upgrade ${Number(v.legacy_v1_count)} Legacy Secrets to AES-256-GCM</button>`
              : ""
          }
          <button type="button" class="btn btn-secondary btn-sm" data-action="copy-diagnostics">${uiIcon("copy", 12)} Copy Redacted Diagnostics</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="clear-workspace-data">${uiIcon("trash", 12)} Clear All Workspace Data</button>
        </div>
      </div>

      <!-- Software Updates (GitHub Releases Auto-Updater) -->
      ${(() => {
        const up = state.updater || { status: "idle", currentVersion: u.current_version || state.data?.app_version || "3.0.0" };
        const st = up.status || "idle";
        const curVer = up.currentVersion || u.current_version || state.data?.app_version || "3.0.0";
        let statusLine = `You're on v${curVer}`;
        let statusClass = "";
        if (st === "checking") statusLine = "Checking GitHub Releases for updates…";
        else if (st === "not-available") { statusLine = `Up to date (v${curVer})`; statusClass = "ok"; }
        else if (st === "available") { statusLine = `Update available: v${up.latestVersion || "new"}`; statusClass = "ok"; }
        else if (st === "downloading") { statusLine = `Downloading v${up.latestVersion || ""}… ${up.progress || 0}%`; }
        else if (st === "downloaded") { statusLine = `Ready to install v${up.latestVersion || ""}!`; statusClass = "ok"; }
        else if (st === "error") { statusLine = up.error || "Could not check for updates."; statusClass = "err"; }
        return `<div class="resource-card" style="gap:12px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <div>
              <div class="resource-card-name">Software Updates</div>
              <div class="view-subtitle">Automatic updates via GitHub Releases (<code>TheRealSSW/Acme-AI-Studio</code>)</div>
            </div>
            <span class="key-type-badge">v${esc(curVer)}</span>
          </div>
          <div class="probe-status-pill ${statusClass}">${esc(statusLine)}</div>
          ${
            st === "downloading"
              ? `<div class="update-progress-track"><div class="update-progress-fill" style="width:${Number(up.progress || 0)}%"></div></div>`
              : ""
          }
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-secondary btn-sm" data-action="updater-check" ${st === "checking" || st === "downloading" ? "disabled" : ""}>${uiIcon("refresh", 12)} ${st === "checking" ? "Checking…" : "Check for Updates"}</button>
            ${
              st === "available"
                ? `<button type="button" class="btn btn-primary btn-sm" data-action="updater-download">${uiIcon("download", 12)} ${up.manualDownloadOnly ? `Download v${esc(up.latestVersion)}` : `Update to v${esc(up.latestVersion)}`}</button>`
                : ""
            }
            ${
              st === "downloaded"
                ? `<button type="button" class="btn btn-primary btn-sm" data-action="updater-install">${uiIcon("bolt", 12)} Restart &amp; Install v${esc(up.latestVersion)}</button>`
                : ""
            }
            <button type="button" class="btn btn-secondary btn-sm" data-action="open-releases-page" data-url="${esc(up.releaseUrl || "https://github.com/TheRealSSW/Acme-AI-Studio/releases/latest")}">GitHub Releases</button>
          </div>
        </div>`;
      })()}

      <!-- Account & Cross-Device Cloud Sync -->
      ${(() => {
        const sy = state.data?.sync || { logged_in: false };
        const dot = sy.status === "synced" ? "active" : sy.status === "error" ? "expired" : "expiring";
        const serverVal = state.settingsServerDraft !== undefined ? state.settingsServerDraft : (sy.configured_server_url || sy.default_server_url || "http://127.0.0.1:4899");
        const probe = state.settingsServerProbe || null;
        return `<div class="resource-card" style="gap:12px">
          <div>
            <div class="resource-card-name">Account &amp; Cross-Device Cloud Sync</div>
            <div class="view-subtitle">Zero-knowledge AES-256-GCM sync saves everything you do across Windows, macOS &amp; Linux</div>
          </div>
          ${
            sy.logged_in
              ? `<div class="project-link-grid">
                  <div class="project-link-row"><span class="project-link-key">Account</span><span class="project-link-val">${esc(sy.email)}</span></div>
                  <div class="project-link-row"><span class="project-link-key">Status</span><span class="project-link-val"><span class="status-cell"><span class="status-dot ${dot}"></span><span>${esc(sy.status)}</span></span></span></div>
                  <div class="project-link-row"><span class="project-link-key">Account 2FA</span><span class="project-link-val" style="color:${sy.totp_enabled ? "var(--green-text)" : "var(--text-muted)"}">${sy.totp_enabled ? "Enabled (TOTP)" : "Not enabled"}</span></div>
                  <div class="project-link-row"><span class="project-link-key">Recovery Kit</span><span class="project-link-val" style="color:${sy.has_recovery_kit ? "var(--green-text)" : "var(--text-muted)"}">${sy.has_recovery_kit ? "Saved" : "Not generated"}</span></div>
                  <div class="project-link-row"><span class="project-link-key">Revision</span><span class="project-link-val"><code>#${sy.remote_revision || 0}</code></span></div>
                  <div class="project-link-row"><span class="project-link-key">Last Synced</span><span class="project-link-val">${esc(sy.last_synced_at || "Just now")}</span></div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button type="button" class="btn btn-primary btn-sm" data-action="sync-now">${uiIcon("refresh", 12)} Sync Now</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-action="open-account-sync">Devices</button>
                  ${sy.mode === "server" ? `<button type="button" class="btn btn-secondary btn-sm" data-action="open-account-2fa">${sy.totp_enabled ? "Manage 2FA" : "Enable 2FA"}</button>` : ""}
                  <button type="button" class="btn btn-secondary btn-sm" data-action="open-recovery-kit">Recovery Kit</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-action="open-change-account-pw">Change Password</button>
                </div>`
              : `<div style="font-size:12px;color:var(--text-muted);line-height:1.45">Sign in with a Cloud Drive Folder (OneDrive, iCloud, Dropbox, Google Drive) or your own HTTPS Sync Server / Cloudflare Worker to sync all keys, PATs, databases, projects, AI chats, and settings automatically.</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button type="button" class="btn btn-primary btn-sm" data-action="open-account-sync">${uiIcon("cloud", 13)} Sign In / Create Account</button>
                </div>`
          }
          <div style="padding-top:10px;border-top:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:7px">
            <label class="form-label" style="margin:0">Cloudflare Workers / Custom Sync Server URL</label>
            <input id="settings-sync-server-url" type="url" class="form-input" value="${esc(serverVal)}" placeholder="https://acme-ai-studio-sync.<subdomain>.workers.dev" />
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="btn btn-secondary btn-sm" data-action="settings-test-server">Test Connection</button>
              <button type="button" class="btn btn-primary btn-sm" data-action="settings-save-server">Save as Default</button>
              <button type="button" class="btn btn-secondary btn-sm" data-action="settings-use-hosted">Use Default Cloud</button>
              <button type="button" class="btn btn-secondary btn-sm" data-action="settings-reset-server">Use Local</button>
            </div>
            ${
              probe
                ? `<div class="probe-status-pill ${probe.ok ? "ok" : "err"}">
                    ${
                      probe.ok
                        ? `✓ ${esc(probe.service || "sync-server")}${probe.version ? ` v${esc(probe.version)}` : ""} · ${probe.latency_ms}ms · Zero-Knowledge`
                        : `✗ ${esc(probe.error || "Connection failed")}`
                    }
                  </div>`
                : ""
            }
            <div style="font-size:10.5px;color:var(--text-subtle)">Deploy your own free Worker from <code>cloud-sync/cloudflare-worker/README.md</code>, then paste its URL above.</div>
          </div>
        </div>`;
      })()}

      <!-- Companion Browser Extension Pairing -->
      <div class="resource-card" style="gap:12px">
        <div>
          <div style="display:flex;align-items:center;gap:8px">
            <div class="resource-card-name">Browser Extension Pairing</div>
          </div>
          <div class="view-subtitle">Connect Chrome, Edge, or Brave (load <code>browser-extension/</code> unpacked) for 1-click autofill &amp; API key capture</div>
        </div>
        <div class="project-link-grid">
          <div class="project-link-row"><span class="project-link-key">Local Port</span><span class="project-link-val"><code>${esc(window.location.port || "47821")}</code></span></div>
          <div class="project-link-row"><span class="project-link-key">Pairing Token</span><span class="project-link-val"><code style="font-size:11px">${esc(state.revealExtToken ? (s.extension_token || "") : (s.extension_token ? "••••••••••••••••" : "Not generated"))}</code></span></div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-secondary btn-sm" data-action="toggle-ext-token">${uiIcon(state.revealExtToken ? "eyeOff" : "eye", 12)} ${state.revealExtToken ? "Hide" : "Reveal"}</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="copy-text" data-text="${esc(s.extension_token || "")}" data-label="Pairing token copied">${uiIcon("copy", 12)} Copy Token</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="rotate-ext-token">${uiIcon("refresh", 12)} Rotate</button>
        </div>
      </div>
    </div>
  `;
}

export function renderActivityView() {
  const logs = state.data?.activity_logs || [];
  return `
    <div class="view-header">
      <div>
        <div class="view-title">Activity &amp; Security Audit Log</div>
        <div class="view-subtitle">Chronological record of key reveals, tests, database pings, workflow runs, and workspace changes</div>
      </div>
    </div>
    <div class="table-card">
      ${
        logs.length
          ? `<table class="data-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Action</th>
                  <th>Resource</th>
                  <th>Details</th>
                  <th>Status</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                ${logs
                  .map((l) => {
                    const dot = l.status === "warning" ? "expiring" : l.status === "error" ? "expired" : "active";
                    return `<tr>
                      <td><span class="tag-pill">${esc(l.category)}</span></td>
                      <td style="font-weight:500">${esc(l.action)}</td>
                      <td>${esc(l.target_name)}</td>
                      <td style="color:var(--text-secondary)">${esc(l.details)}</td>
                      <td><span class="status-cell"><span class="status-dot ${dot}"></span><span>${esc(l.status)}</span></span></td>
                      <td style="color:var(--text-muted)">${esc(l.created_at)}</td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>`
          : `<div class="empty-vault">
              <div class="empty-vault-icon">${uiIcon("history", 22)}</div>
              <div class="empty-vault-title">No activity recorded yet</div>
              <div class="empty-vault-desc">Every API key addition, reveal, copy, test, database ping, and workflow run will be audited right here.</div>
            </div>`
      }
    </div>
  `;
}
