// Acme AI Studio v2.0.0 — Shared Team Vaults (PRO+) & Revision Time-Machine (MAX)

import { uiIcon } from "../icons.js";
import { esc, hasFeature, requiredTierFor, state } from "../state.js";

export function renderTeamsView() {
  const canTeams = hasFeature("team_vaults");
  const canRevs = hasFeature("cloud_revision_history");
  const teams = state.data?.team_vaults || [];
  const revs = state.revisionsList || [];

  return `
    <div class="section-page-header">
      <div>
        <div class="section-page-title">Teams, RBAC &amp; Revision Time-Machine</div>
        <div class="section-page-subtitle">Shared team vaults with roles, compliance audit export, and 365-day snapshot rollback</div>
      </div>
      <div class="toolbar-actions">
        <a class="btn btn-secondary" href="/api/teams/audit-export" download="acme-compliance-audit.csv">${uiIcon("download", 12)} Export Audit CSV</a>
        ${canRevs ? `<button class="btn btn-secondary" data-action="rev-create-snapshot">${uiIcon("plus", 12)} Save Snapshot</button>` : ""}
        ${canTeams ? `<button class="btn btn-primary" data-action="team-create-prompt">${uiIcon("plus", 12)} New Team Vault</button>` : ""}
      </div>
    </div>

    <!-- Shared Team Vaults -->
    <div class="resource-card" style="gap:12px;margin-bottom:16px">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <div>
          <div class="resource-card-name">Shared Team Vaults &amp; RBAC ${canTeams ? "" : `<span class="key-type-badge">${esc(requiredTierFor("team_vaults"))}</span>`}</div>
          <div class="view-subtitle">Organize Viewer / Editor / Admin roles and Just-In-Time (JIT) approval policies for production secrets</div>
        </div>
      </div>
      ${
        !canTeams
          ? `<div style="font-size:12px;color:var(--text-muted)">Upgrade to <strong>${esc(requiredTierFor("team_vaults"))}</strong> in Settings to create Shared Team Vaults and invite members.</div>`
          : teams.length
          ? `<div class="cards-grid">
              ${teams
                .map(
                  (t) => `<div class="vault-pw-box" style="display:flex;flex-direction:column;gap:8px">
                    <div style="display:flex;align-items:center;justify-content:space-between">
                      <div>
                        <strong style="color:#eef2fa">${esc(t.name)}</strong>
                        ${t.require_jit_approval ? `<span class="key-type-badge pat" style="margin-left:6px">JIT Required</span>` : ""}
                        <div style="font-size:11px;color:var(--text-muted)">${esc(t.description || "Shared encrypted vault collection")}</div>
                      </div>
                      <button class="btn-icon" data-action="team-delete" data-id="${esc(t.id)}" title="Delete team vault">${uiIcon("trash", 13)}</button>
                    </div>
                    <div class="device-list">
                      ${(t.members || [])
                        .map(
                          (m) => `<div class="device-row">
                            <div>
                              <div style="font-size:12px;color:#eef2fa">${esc(m.email)} <span class="key-type-badge" style="margin-left:4px">${esc(m.role)}</span></div>
                              <div style="font-size:10.5px;color:var(--text-muted)">${esc(m.status)}</div>
                            </div>
                            <button class="btn-icon" data-action="team-remove-member" data-tid="${esc(t.id)}" data-mid="${esc(m.id)}">${uiIcon("x", 12)}</button>
                          </div>`
                        )
                        .join("") || `<div style="font-size:11.5px;color:var(--text-muted)">No members invited yet.</div>`}
                    </div>
                    <button class="btn btn-secondary btn-sm" style="align-self:flex-start" data-action="team-invite-prompt" data-id="${esc(t.id)}">${uiIcon("plus", 11)} Invite Member</button>
                  </div>`
                )
                .join("")}
            </div>`
          : `<div style="font-size:12px;color:var(--text-muted)">No team vaults yet. Click <strong>New Team Vault</strong> to start collaborating.</div>`
      }
    </div>

    <!-- Revision Time-Machine -->
    <div class="resource-card" style="gap:12px">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div>
          <div class="resource-card-name">Cloud &amp; Local Revision Time-Machine ${canRevs ? "" : `<span class="key-type-badge">${esc(requiredTierFor("cloud_revision_history"))}</span>`}</div>
          <div class="view-subtitle">Browse and roll back your entire vault to any prior snapshot (up to 365 cloud revisions + 60 local snapshots)</div>
        </div>
        <button class="btn btn-secondary btn-sm" data-action="rev-refresh">${uiIcon("refresh", 11)} Refresh History</button>
      </div>
      ${
        revs.length
          ? `<div class="table-card" style="max-height:280px;overflow-y:auto">
              <table class="data-table">
                <thead><tr><th>Revision</th><th>Source</th><th>Note</th><th>Device</th><th>Saved At</th><th>Action</th></tr></thead>
                <tbody>
                  ${revs
                    .map(
                      (r) => `<tr>
                        <td><code>#${r.revision}</code></td>
                        <td><span class="tag-pill">${esc(r.source)}</span></td>
                        <td>${esc(r.note || "Snapshot")}</td>
                        <td style="color:var(--text-muted)">${esc(r.device_name || "—")}</td>
                        <td style="color:var(--text-muted)">${esc(r.created_at || "")}</td>
                        <td><button class="btn btn-secondary btn-sm" data-action="rev-restore" data-id="${esc(r.id)}" ${canRevs ? "" : "disabled"}>Restore</button></td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<div style="font-size:12px;color:var(--text-muted)">No revision snapshots yet. Click <strong>Save Snapshot</strong> or sync to Cloud to build history.</div>`
      }
    </div>
  `;
}
