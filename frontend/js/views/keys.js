// DevFlow Studio — API Key Manager view (pixel-perfect match to reference screenshot)

import { providerIcon, uiIcon } from "../icons.js";
import { esc, state } from "../state.js";

const CHIPS = ["All", "PATs", "Expiring", "AI", "Databases", "Payments", "Cloud", "Staging", "Production"];

export function getFilteredKeys() {
  const keys = state.data?.api_keys || [];
  let list = keys.slice();

  // Sidebar category filter
  if (state.selectedCategory && state.selectedCategory !== "All API Keys") {
    list = list.filter((k) => k.category === state.selectedCategory && k.status !== "Expired");
  }

  // Filter chips
  const chip = state.selectedChip;
  if (chip === "PATs") {
    list = list.filter(
      (k) =>
        k.key_type === "pat" ||
        k.tags.some((t) => /pat|token/i.test(t)) ||
        ["github", "gitlab", "npm", "docker"].includes(k.provider)
    );
  } else if (chip === "Expiring") {
    list = list.filter(
      (k) =>
        k.status === "Expired" ||
        /expir/i.test(k.status || "") ||
        (k.days_until_expiry !== null && k.days_until_expiry !== undefined && k.days_until_expiry <= (state.data?.expiration_alerts?.alert_days || 14))
    );
  } else if (chip === "AI") {
    list = list.filter(
      (k) =>
        k.category === "AI & LLM Models" ||
        k.tags.some((t) => /ai|llm|vector/i.test(t))
    );
  } else if (chip === "Databases") {
    list = list.filter(
      (k) =>
        k.tags.some((t) => /database|vector|auth/i.test(t)) ||
        ["pinecone", "supabase"].includes(k.provider)
    );
  } else if (chip === "Payments") {
    list = list.filter(
      (k) => k.category === "Payments & Billing" || k.tags.some((t) => /billing|payment/i.test(t))
    );
  } else if (chip === "Cloud") {
    list = list.filter(
      (k) => k.category === "Cloud & Infrastructure" || k.tags.some((t) => /cloud|iam|storage/i.test(t))
    );
  } else if (chip === "Staging") {
    list = list.filter((k) => k.environment === "Staging");
  } else if (chip === "Production") {
    list = list.filter((k) => k.environment === "Production");
  }

  // Search box
  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    list = list.filter(
      (k) =>
        k.name.toLowerCase().includes(q) ||
        k.provider.toLowerCase().includes(q) ||
        k.category.toLowerCase().includes(q) ||
        k.environment.toLowerCase().includes(q) ||
        k.key_preview.toLowerCase().includes(q) ||
        k.tags.some((t) => t.toLowerCase().includes(q))
    );
  }

  // Sort
  if (state.sortBy === "name") {
    list.sort((a, b) => a.name.localeCompare(b.name));
  } else if (state.sortBy === "provider") {
    list.sort((a, b) => a.provider.localeCompare(b.provider));
  } else if (state.sortBy === "env") {
    list.sort((a, b) => a.environment.localeCompare(b.environment));
  } else {
    list.sort((a, b) => (a.sort_order ?? 100) - (b.sort_order ?? 100));
  }

  return list;
}

export function renderKeysView() {
  const kpis = state.data.kpis;
  const allFiltered = getFilteredKeys();
  const isDefaultCompact =
    !state.showAllKeys &&
    !state.searchQuery.trim() &&
    state.selectedChip === "All" &&
    state.selectedCategory === "All API Keys";

  const visibleKeys = isDefaultCompact ? allFiltered.slice(0, 7) : allFiltered;
  const sortLabels = {
    last_used: "Last Used",
    name: "Name (A–Z)",
    provider: "Provider",
    env: "Environment",
  };

  const rowsHtml = visibleKeys
    .map((k) => {
      const revealed = state.revealedSecrets[k.id];
      const previewText = revealed || k.key_preview;
      const envCls = (k.environment || "Production").toLowerCase();
      const statusLower = (k.status || "Active").toLowerCase();
      const statusCls = statusLower.includes("expir") && !statusLower.includes("expired")
        ? "expiring"
        : statusLower === "expired"
        ? "expired"
        : "active";
      const testRes = state.keyTestResults[k.id];
      const isTesting = Boolean(state.testingKeyIds[k.id]);
      const persistedOk = k.last_verify_ok;
      const testCls = isTesting
        ? ""
        : testRes
        ? testRes.ok
          ? "ok"
          : "fail"
        : persistedOk === true
        ? "ok"
        : persistedOk === false
        ? "fail"
        : "";
      const testTitle = testRes?.message || k.last_verify_message || "Run live API key / PAT verification";
      const rowMenuOpen = state.openMenu === `row:${k.id}`;
      const typeLabelMap = { pat: "PAT", oauth: "OAuth", webhook: "Webhook", service: "SA" };
      const typeBadge = typeLabelMap[k.key_type] ? `<span class="key-type-badge ${esc(k.key_type)}">${typeLabelMap[k.key_type]}</span>` : "";
      const rotBadge = k.rotation_count > 0 ? `<span class="key-rot-badge" title="Rotated ${k.rotation_count} time(s)${k.rotated_at ? ` · Last: ${k.rotated_at}` : ""}">↻ ${k.rotation_count}</span>` : "";
      const statusTitle = k.expires_at ? `Expires: ${k.expires_at}${k.days_until_expiry !== null ? ` (${k.days_until_expiry}d)` : ""}` : "No expiration date set";

      return `
        <tr>
          <td style="font-weight:500;color:#eef2fa">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span>${esc(k.name)}</span>
              ${typeBadge}
              ${rotBadge}
            </div>
            ${k.scopes ? `<div class="key-scopes-sub" title="Scopes: ${esc(k.scopes)}">${esc(k.scopes)}</div>` : ""}
          </td>
          <td><div class="provider-cell" title="${esc(k.provider)}">${providerIcon(k.provider, 19)}</div></td>
          <td>
            <div class="key-preview-cell">
              <span class="key-pill ${revealed ? "revealed" : ""}" title="${esc(previewText)}">${esc(previewText)}</span>
              <button class="btn-icon" data-action="toggle-reveal" data-id="${esc(k.id)}" title="${revealed ? "Hide key" : "Reveal key"}">
                ${uiIcon(revealed ? "eyeOff" : "eye", 13)}
              </button>
              <button class="btn-icon" data-action="copy-key" data-id="${esc(k.id)}" title="Copy decrypted key">
                ${uiIcon("copy", 13)}
              </button>
            </div>
          </td>
          <td><span class="env-badge ${esc(envCls)}">${esc(k.environment)}</span></td>
          <td>
            <div class="tags-cell">
              ${k.tags.slice(0, 2).map((t) => `<span class="tag-pill">${esc(t)}</span>`).join("")}
            </div>
          </td>
          <td>
            <span class="status-cell" title="${esc(statusTitle)}">
              <span class="status-dot ${statusCls}"></span>
              <span class="status-text ${statusCls}">${esc(k.status)}</span>
            </span>
          </td>
          <td style="color:#a4b0c7">${esc(k.last_used_label)}</td>
          <td>
            <div class="actions-cell" style="position:relative">
              <button class="test-btn ${testCls}" data-action="test-key" data-id="${esc(k.id)}" title="${esc(testTitle)}" ${isTesting ? "disabled" : ""}>
                ${uiIcon("bolt", 11)}
                <span>${isTesting ? "…" : "Test"}</span>
              </button>
              <button class="btn-icon" data-action="edit-key" data-id="${esc(k.id)}" title="Edit key">
                ${uiIcon("pencil", 13)}
              </button>
              <button class="btn-icon" data-action="toggle-menu" data-menu="row:${esc(k.id)}" title="More actions">
                ${uiIcon("more", 14)}
              </button>
              ${
                rowMenuOpen
                  ? `<div class="popover-menu" style="top:30px;right:0;min-width:170px">
                      <button class="popover-item" data-action="copy-key" data-id="${esc(k.id)}">${uiIcon("copy", 13)} Copy Secret</button>
                      <button class="popover-item" data-action="toggle-reveal" data-id="${esc(k.id)}">${uiIcon("eye", 13)} ${revealed ? "Mask" : "Reveal"} Secret</button>
                      <button class="popover-item" data-action="rotate-key" data-id="${esc(k.id)}">${uiIcon("refresh", 13)} Rotate &amp; History</button>
                      <button class="popover-item" data-action="open-key-snippets" data-id="${esc(k.id)}">${uiIcon("code", 13)} Code Snippets</button>
                      <button class="popover-item" data-action="edit-key" data-id="${esc(k.id)}">${uiIcon("pencil", 13)} Edit Metadata</button>
                      <div class="popover-divider"></div>
                      <button class="popover-item danger" data-action="delete-key" data-id="${esc(k.id)}">${uiIcon("trash", 13)} Delete Key</button>
                    </div>`
                  : ""
              }
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  return `
    <div class="section-page-header">
      <div>
        <div class="section-page-title">API Key Manager</div>
        <div class="section-page-subtitle">Manage and monitor API authentication keys across environments</div>
      </div>
      <div class="toolbar-actions">
        <div style="position:relative">
          <button class="btn btn-secondary" data-action="toggle-menu" data-menu="sort">
            <span>${esc(sortLabels[state.sortBy] || "Last Used")}</span>
            ${uiIcon("chevronDown", 13)}
          </button>
          ${
            state.openMenu === "sort"
              ? `<div class="popover-menu" style="min-width:150px">
                  <button class="popover-item" data-action="set-sort" data-sort="last_used">Last Used</button>
                  <button class="popover-item" data-action="set-sort" data-sort="name">Name (A–Z)</button>
                  <button class="popover-item" data-action="set-sort" data-sort="provider">Provider</button>
                  <button class="popover-item" data-action="set-sort" data-sort="env">Environment</button>
                </div>`
              : ""
          }
        </div>
        <button class="btn btn-primary" data-action="open-add-key" data-tour="add-key-btn">
          ${uiIcon("key", 13)}
          <span>Add API Key</span>
        </button>
      </div>
    </div>

    ${(() => {
      const alerts = state.data?.expiration_alerts;
      if (!alerts || !alerts.total_alerts || state.expiryBannerDismissed) return "";
      const expCount = alerts.expired.length;
      const soonCount = alerts.expiring_soon.length;
      const firstItems = [...alerts.expired, ...alerts.expiring_soon].slice(0, 3);
      return `<div class="expiry-alert-banner ${expCount > 0 ? "is-expired" : "is-soon"}">
        <div class="expiry-alert-left">
          <span class="expiry-alert-dot"></span>
          <div>
            <div class="expiry-alert-title">
              ${expCount > 0 ? `${expCount} expired` : ""}${expCount > 0 && soonCount > 0 ? " · " : ""}${soonCount > 0 ? `${soonCount} expiring soon` : ""}
            </div>
            <div class="expiry-alert-items">
              ${firstItems.map((item) => `<span class="expiry-item-chip">
                <strong>${esc(item.name)}</strong> (${esc(item.status)})
                <button class="expiry-rotate-link" data-action="rotate-key" data-id="${esc(item.id)}">Rotate</button>
              </span>`).join("")}
            </div>
          </div>
        </div>
        <button class="btn-icon" data-action="dismiss-expiry-banner" title="Dismiss banner">${uiIcon("x", 14)}</button>
      </div>`;
    })()}

    <div class="kpi-grid" data-tour="kpis">
      <div class="kpi-card">
        <div class="kpi-title">Active Keys</div>
        <div class="kpi-metrics">
          <div>
            <div class="kpi-value">${kpis.keys_active}</div>
            <div class="kpi-label">Active</div>
          </div>
          <div>
            <div class="kpi-value">${kpis.keys_expired}</div>
            <div class="kpi-label">Expired</div>
          </div>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-title">Connected Databases</div>
        <div class="kpi-metrics">
          <div>
            <div class="kpi-value">${kpis.dbs_connected}</div>
            <div class="kpi-label">Connected</div>
          </div>
          <div>
            <div class="kpi-value">${kpis.dbs_idle}</div>
            <div class="kpi-label">Idle</div>
          </div>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-title">Project Directories</div>
        <div class="kpi-metrics">
          <div>
            <div class="kpi-value">${kpis.projects_local}</div>
            <div class="kpi-label">Local</div>
          </div>
          <div>
            <div class="kpi-value">${kpis.projects_cloud}</div>
            <div class="kpi-label">Cloud Storage</div>
          </div>
        </div>
      </div>
    </div>

    <div class="toolbar-row" style="margin-bottom:10px">
      <div class="filter-input-wrap">
        <span class="filter-input-icon">${uiIcon("search", 13)}</span>
        <input
          id="key-filter-input"
          class="filter-input"
          type="text"
          placeholder="Filter keys by name, provider, tag..."
          value="${esc(state.searchQuery)}"
        />
      </div>
    </div>

    <div class="chips-row">
      ${CHIPS.map(
        (c) => `<button class="chip ${state.selectedChip === c ? "active" : ""}" data-action="select-chip" data-chip="${esc(c)}">${esc(c)}</button>`
      ).join("")}
    </div>

    <div class="table-card">
      ${
        visibleKeys.length > 0
          ? `<table class="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Provider</th>
                  <th>Key Preview</th>
                  <th>Environment</th>
                  <th>Tags</th>
                  <th>Status</th>
                  <th>Last Used</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>`
          : (state.data?.api_keys || []).length === 0
          ? `<div class="empty-vault">
              <div class="empty-vault-icon">${uiIcon("key", 22)}</div>
              <div class="empty-vault-title">Your encrypted API Key Vault is ready</div>
              <div class="empty-vault-desc">No sample keys are pre-loaded so your workspace stays clean. Add your real OpenAI, Claude, Stripe, AWS, GitHub, or custom keys — all encrypted locally on disk.</div>
              <div class="empty-vault-actions">
                <button class="btn btn-primary" data-action="open-add-key">${uiIcon("key", 13)} Add Your First API Key</button>
                <button class="btn btn-secondary" data-action="open-import-env">${uiIcon("upload", 13)} Import .env</button>
              </div>
            </div>`
          : `<div class="empty-state">No API keys match your filter. Click <strong>Add API Key</strong> to add one.</div>`
      }
    </div>

    ${
      allFiltered.length > 7
        ? `<div class="table-footer-bar">
            <span>Showing ${visibleKeys.length} of ${allFiltered.length} keys</span>
            <div style="display:flex;gap:14px">
              <button class="table-footer-link" data-action="open-import-env">Import .env</button>
              <button class="table-footer-link" data-action="export-all-env">Export .env</button>
              <button class="table-footer-link" data-action="toggle-show-all-keys">
                ${state.showAllKeys ? "Compact view (7 rows)" : `Show all ${allFiltered.length} keys`}
              </button>
            </div>
          </div>`
        : ""
    }
  `;
}
