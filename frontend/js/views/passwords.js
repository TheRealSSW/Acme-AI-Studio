// Acme AI Studio v2.2.0 — Free-Tier Password Manager, Generator & 2FA TOTP Authenticator

import { uiIcon } from "../icons.js";
import { esc, state } from "../state.js";

const PW_CHIPS = ["All", "Favorites", "Logins", "Work", "Finance", "Dev & Infra", "Personal", "Weak", "Reused", "Breached", "2FA"];

function getFilteredPasswords() {
  const all = (state.data?.passwords || []).slice();
  let list = all;

  const chip = state.pwCategoryChip || "All";
  if (chip === "Favorites") {
    list = list.filter((p) => p.favorite);
  } else if (chip === "Weak") {
    list = list.filter((p) => p.strength_label === "Weak" || p.strength_label === "Fair");
  } else if (chip === "Reused") {
    list = list.filter((p) => p.reused);
  } else if (chip === "Breached") {
    list = list.filter((p) => Number(p.breach_count) > 0);
  } else if (chip === "2FA") {
    list = list.filter((p) => p.has_totp);
  } else if (chip !== "All") {
    list = list.filter((p) => (p.category || "Logins") === chip);
  }

  const q = (state.pwSearch || "").trim().toLowerCase();
  if (q) {
    list = list.filter(
      (p) =>
        (p.title || "").toLowerCase().includes(q) ||
        (p.username || "").toLowerCase().includes(q) ||
        (p.website_url || "").toLowerCase().includes(q) ||
        (p.domain || "").toLowerCase().includes(q) ||
        (p.category || "").toLowerCase().includes(q) ||
        (p.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }

  if (state.pwSortBy === "title") {
    list.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  } else if (state.pwSortBy === "strength") {
    list.sort((a, b) => (a.strength_score || 0) - (b.strength_score || 0));
  } else {
    list.sort((a, b) => {
      if (Boolean(b.favorite) !== Boolean(a.favorite)) return b.favorite ? 1 : -1;
      return String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || ""));
    });
  }

  return list;
}

export function renderPasswordsView() {
  const kpis = state.data?.kpis || {};
  const total = kpis.passwords_total || 0;
  const strong = kpis.passwords_strong || 0;
  const weakOrReused = (kpis.passwords_weak || 0) + (kpis.passwords_reused || 0);
  const totpCount = kpis.passwords_totp || 0;
  const filtered = getFilteredPasswords();

  const sortLabels = {
    recent: "Favorites & Recent",
    title: "Title (A–Z)",
    strength: "Weakest First",
  };

  const rowsHtml = filtered
    .map((p) => {
      const revealed = state.revealedPasswords?.[p.id];
      const maskText = revealed !== undefined ? revealed : "••••••••••••";
      const strCls = (p.strength_label || "Weak").toLowerCase();
      const totpInfo = state.pwTotpCache?.[p.id];
      const hasUrl = Boolean((p.website_url || "").trim());
      const openUrl = hasUrl
        ? p.website_url.includes("://")
          ? p.website_url
          : `https://${p.website_url}`
        : "";

      return `
        <tr>
          <td style="min-width:190px">
            <div style="display:flex;align-items:center;gap:8px">
              <button class="pw-star-btn ${p.favorite ? "active" : ""}" data-action="toggle-pw-favorite" data-id="${esc(p.id)}" title="${p.favorite ? "Remove favorite" : "Mark as favorite"}">
                ${p.favorite ? "★" : "☆"}
              </button>
              <div style="min-width:0">
                <div style="font-weight:600;color:#eef2fa;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <span>${esc(p.title)}</span>
                  <span class="tag-pill">${esc(p.category || "Logins")}</span>
                </div>
                ${
                  hasUrl
                    ? `<button class="pw-domain-link" data-action="open-external-url" data-url="${esc(openUrl)}" title="Open ${esc(openUrl)}">${esc(p.domain || p.website_url)} ${uiIcon("external", 10)}</button>`
                    : ""
                }
              </div>
            </div>
          </td>
          <td>
            <div class="key-preview-cell">
              <span style="color:#cfd7e6;max-width:185px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(p.username)}">${esc(p.username || "—")}</span>
              ${
                p.username
                  ? `<button class="btn-icon" data-action="copy-pw-username" data-text="${esc(p.username)}" title="Copy username">${uiIcon("copy", 12)}</button>`
                  : ""
              }
            </div>
          </td>
          <td>
            <div class="key-preview-cell">
              <span class="key-pill ${revealed !== undefined ? "revealed" : ""}" style="max-width:170px;overflow:hidden;text-overflow:ellipsis" title="${revealed !== undefined ? esc(revealed) : "Hidden"}">${esc(maskText)}</span>
              <button class="btn-icon" data-action="toggle-pw-reveal" data-id="${esc(p.id)}" title="${revealed !== undefined ? "Hide password" : "Reveal password"}">
                ${uiIcon(revealed !== undefined ? "eyeOff" : "eye", 13)}
              </button>
              <button class="btn-icon" data-action="copy-pw-secret" data-id="${esc(p.id)}" title="Copy password (auto-clears clipboard)">
                ${uiIcon("copy", 13)}
              </button>
            </div>
          </td>
          <td>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
              <span class="pw-strength-badge ${esc(strCls)}" title="Strength score: ${esc(p.strength_score)}/100">${esc(p.strength_label || "Weak")}</span>
              ${p.reused ? `<span class="pw-reused-badge" title="This password is reused on another saved login">Reused</span>` : ""}
              ${
                Number(p.breach_count) > 0
                  ? `<span class="pw-breached-badge" title="Found ${esc(p.breach_count)}× in Have I Been Pwned data breaches">Breached (${esc(p.breach_count)}×)</span>`
                  : Number(p.breach_count) === 0
                  ? `<span class="pw-safe-badge" title="Checked via HIBP k-anonymity — 0 breaches">Safe ✓</span>`
                  : `<button class="btn-icon" data-action="check-pw-breach" data-id="${esc(p.id)}" title="Check password against Have I Been Pwned (k-anonymity)">${uiIcon("shield", 11)}</button>`
              }
            </div>
          </td>
          <td>
            ${
              p.has_totp
                ? `<button class="pw-totp-btn live" data-action="copy-pw-totp" data-id="${esc(p.id)}" data-totp-id="${esc(p.id)}" title="Click to copy live 6-digit 2FA code">
                    <span class="pw-totp-top">
                      ${uiIcon("shield", 11)}
                      <strong data-totp-code="${esc(p.id)}" style="font-family:var(--font-mono);letter-spacing:0.6px">${totpInfo ? esc(totpInfo.code) : "••••••"}</strong>
                      <span data-totp-sec="${esc(p.id)}" style="opacity:.75;font-size:10px">${totpInfo ? `${totpInfo.seconds_remaining}s` : ""}</span>
                    </span>
                    <span class="pw-totp-bar"><span data-totp-bar="${esc(p.id)}" style="width:${totpInfo ? Math.round((totpInfo.seconds_remaining / (totpInfo.period || 30)) * 100) : 0}%"></span></span>
                  </button>`
                : `<span style="font-size:11px;color:var(--text-subtle)">—</span>`
            }
          </td>
          <td>
            <div class="actions-cell">
              <button class="btn-icon" data-action="edit-password" data-id="${esc(p.id)}" title="Edit login">${uiIcon("pencil", 13)}</button>
              <button class="btn-icon" data-action="delete-password" data-id="${esc(p.id)}" title="Delete login">${uiIcon("trash", 13)}</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  return `
    <div class="section-page-header">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div class="section-page-title">Password Manager</div>
          <span class="pw-free-pill">FREE</span>
        </div>
        <div class="section-page-subtitle">Encrypted logins, password generator, reuse detection, 2FA TOTP authenticator &amp; CSV import/export</div>
      </div>
      <div class="toolbar-actions">
        <button class="btn btn-secondary" data-action="audit-pw-breaches" ${total && !state.pwAuditingBreaches ? "" : "disabled"} title="Privacy-safe k-anonymity check via Have I Been Pwned (only sends 5-char SHA-1 prefix)">${uiIcon("shield", 13)} ${state.pwAuditingBreaches ? "Checking…" : "Check Breaches"}</button>
        <button class="btn btn-secondary" data-action="open-pw-generator">${uiIcon("sparkles", 13)} Generator</button>
        <button class="btn btn-secondary" data-action="open-import-pw-csv">${uiIcon("upload", 13)} Import CSV</button>
        <button class="btn btn-secondary" data-action="export-pw-csv" ${total ? "" : "disabled"}>${uiIcon("download", 13)} Export</button>
        <button class="btn btn-primary" data-action="open-add-password">${uiIcon("plus", 13)} Add Password</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-title">Saved Logins</div>
        <div class="kpi-value">${total}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Strong Passwords</div>
        <div class="kpi-value" style="color:var(--green-text)">${strong}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Weak / Reused</div>
        <div class="kpi-value" style="color:${weakOrReused > 0 ? "#f5be52" : "#eef2fa"}">${weakOrReused}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">2FA Enabled</div>
        <div class="kpi-value" style="color:#7dd3fc">${totpCount}</div>
      </div>
    </div>

    <div class="table-card" style="margin-top:16px">
      <div class="table-toolbar">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;flex:1;min-width:220px">
          <div class="filter-input-wrap">
            ${uiIcon("search", 13)}
            <input id="pw-search-input" class="filter-input" placeholder="Search logins, URLs, usernames..." value="${esc(state.pwSearch || "")}" />
          </div>
          <div class="chips-row" style="margin:0">
            ${PW_CHIPS.map(
              (c) => `<button class="chip ${state.pwCategoryChip === c ? "active" : ""}" data-action="select-pw-chip" data-chip="${esc(c)}">${esc(c)}</button>`
            ).join("")}
          </div>
        </div>
        <div style="position:relative">
          <button class="btn btn-secondary btn-sm" data-action="toggle-menu" data-menu="pw-sort">
            <span>${esc(sortLabels[state.pwSortBy] || "Favorites & Recent")}</span>
            ${uiIcon("chevronDown", 12)}
          </button>
          ${
            state.openMenu === "pw-sort"
              ? `<div class="popover-menu" style="min-width:165px">
                  <button class="popover-item" data-action="set-pw-sort" data-sort="recent">Favorites &amp; Recent</button>
                  <button class="popover-item" data-action="set-pw-sort" data-sort="title">Title (A–Z)</button>
                  <button class="popover-item" data-action="set-pw-sort" data-sort="strength">Weakest First</button>
                </div>`
              : ""
          }
        </div>
      </div>

      ${
        total === 0
          ? `<div class="empty-vault">
              <div class="empty-vault-icon">${uiIcon("lock", 22)}</div>
              <div class="empty-vault-title">Your encrypted password vault is empty</div>
              <div class="empty-vault-desc">Save websites, logins, and 2FA TOTP secrets for free with zero-knowledge encryption, auto-clearing clipboard copy, and automatic cross-device sync. Import directly from Chrome, Bitwarden, or 1Password CSV.</div>
              <div class="empty-vault-actions">
                <button class="btn btn-primary" data-action="open-add-password">${uiIcon("plus", 13)} Add Your First Password</button>
                <button class="btn btn-secondary" data-action="open-import-pw-csv">${uiIcon("upload", 13)} Import CSV</button>
                <button class="btn btn-secondary" data-action="open-pw-generator">${uiIcon("sparkles", 13)} Generate Password</button>
              </div>
            </div>`
          : filtered.length === 0
          ? `<div class="empty-vault" style="padding:36px 20px">
              <div class="empty-vault-title">No matching logins</div>
              <div class="empty-vault-desc">Try a different search query or filter chip.</div>
            </div>`
          : `<div style="overflow-x:auto">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Login / Site</th>
                    <th>Username / Email</th>
                    <th>Password</th>
                    <th>Strength</th>
                    <th>2FA Code</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>`
      }
    </div>
  `;
}
