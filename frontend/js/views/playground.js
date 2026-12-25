// Acme AI Studio v2.0.0 — API Playground Tab (PRO+) with in-memory {{KEY:...}} vault injection

import { uiIcon } from "../icons.js";
import { esc, hasFeature, requiredTierFor, state } from "../state.js";

export function renderPlaygroundView() {
  if (!hasFeature("api_playground")) {
    const req = requiredTierFor("api_playground");
    return `<div class="section-page-header"><div><div class="section-page-title">API Playground</div></div></div>
      <div class="table-card"><div class="empty-vault">
        <div class="empty-vault-icon">${uiIcon("lock", 22)}</div>
        <div class="empty-vault-title">Requires ${esc(req)} Tier</div>
        <div class="empty-vault-desc">Test HTTP APIs directly with encrypted vault key injection (<code>{{KEY:name}}</code>) so secrets never sit in plaintext in request collections.</div>
        <div class="empty-vault-actions"><button class="btn btn-primary" data-action="switch-tab" data-tab="plans">View Plans &amp; Upgrade</button></div>
      </div></div>`;
  }

  const d = state.playgroundDraft;
  const keys = state.data?.api_keys || [];
  const saved = state.data?.saved_requests || [];
  const resp = state.playgroundResponse;
  const statusCls = !resp ? "" : resp.status_code >= 200 && resp.status_code < 300 ? "active" : resp.status_code >= 400 || resp.status_code === 0 ? "expired" : "expiring";

  return `
    <div class="section-page-header">
      <div>
        <div class="section-page-title">API Playground &amp; Request Inspector</div>
        <div class="section-page-subtitle">Send live requests injecting <code>{{KEY:Name}}</code> strictly in memory — plaintext secrets are never saved</div>
      </div>
      <div class="toolbar-actions">
        <button class="btn btn-secondary" data-action="pg-save-request">${uiIcon("check", 12)} Save Request</button>
      </div>
    </div>

    <div class="pg-shell">
      <aside class="pg-sidebar">
        <div class="nav-section-title" style="padding:2px 4px">SAVED (${saved.length})</div>
        ${
          saved.length
            ? saved
                .map(
                  (r) => `<div class="pg-saved-item" data-action="pg-load-saved" data-id="${esc(r.id)}">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                      <span class="key-type-badge">${esc(r.method)}</span>
                      <button class="btn-icon" data-action="pg-delete-saved" data-id="${esc(r.id)}" title="Delete">${uiIcon("x", 11)}</button>
                    </div>
                    <div class="pg-saved-name">${esc(r.name)}</div>
                    <div class="pg-saved-url">${esc(r.url)}</div>
                  </div>`
                )
                .join("")
            : `<div style="font-size:11.5px;color:var(--text-muted);padding:8px 4px">No saved requests yet.</div>`
        }
      </aside>

      <section class="pg-main">
        <div class="pg-url-row">
          <select id="pg-method" class="form-select" style="width:104px">
            ${["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => `<option value="${m}" ${d.method === m ? "selected" : ""}>${m}</option>`).join("")}
          </select>
          <input id="pg-url" class="form-input" style="flex:1;font-family:var(--font-mono)" value="${esc(d.url)}" placeholder="https://api.openai.com/v1/models" />
          <button class="btn btn-primary" data-action="pg-send" ${state.playgroundSending ? "disabled" : ""}>${state.playgroundSending ? "Sending…" : `${uiIcon("play", 11)} Send`}</button>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <input id="pg-name" class="form-input" style="width:220px;height:29px" value="${esc(d.name || "")}" placeholder="Request name (for saving)" />
          <select id="pg-key-injector" class="form-select" style="width:auto;min-width:210px;height:29px">
            <option value="">Inject Vault Key Placeholder…</option>
            ${keys.map((k) => `<option value="${esc(k.name)}">{{KEY:${esc(k.name)}}} (${esc(k.provider)})</option>`).join("")}
          </select>
          ${resp?.redacted_curl ? `<button class="btn btn-secondary btn-sm" data-action="pg-copy-curl">${uiIcon("copy", 11)} Copy Redacted cURL</button>` : ""}
        </div>

        <div class="form-grid">
          <div class="form-field">
            <label class="form-label">Headers (JSON)</label>
            <textarea id="pg-headers" class="form-textarea" style="min-height:110px;font-family:var(--font-mono);font-size:11.5px">${esc(d.headersText)}</textarea>
          </div>
          <div class="form-field">
            <label class="form-label">Body (JSON / Raw — ignored for GET)</label>
            <textarea id="pg-body" class="form-textarea" style="min-height:110px;font-family:var(--font-mono);font-size:11.5px" placeholder='{"model":"gpt-4o-mini"}'>${esc(d.body)}</textarea>
          </div>
        </div>

        <div class="resource-card" style="gap:10px;flex:1">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <span class="resource-card-name">Response</span>
            ${
              resp
                ? `<div style="display:flex;align-items:center;gap:10px;font-size:11.5px">
                    <span class="status-cell"><span class="status-dot ${statusCls}"></span><strong class="status-text ${statusCls}">HTTP ${resp.status_code || "ERR"}</strong></span>
                    <span class="tag-pill">${resp.latency_ms}ms</span>
                    <span class="tag-pill">${resp.size_bytes} B</span>
                  </div>`
                : `<span style="font-size:11.5px;color:var(--text-muted)">Click Send to execute</span>`
            }
          </div>
          <pre class="pg-response-pre"><code>${esc(resp ? resp.body : "// Response body will appear here...")}</code></pre>
        </div>
      </section>
    </div>
  `;
}
