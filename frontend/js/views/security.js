// Acme AI Studio v2.0.0 — Security Center & Repo Secret Scanner Tab

import { uiIcon } from "../icons.js";
import { esc, hasFeature, requiredTierFor, state } from "../state.js";

export function renderSecurityView() {
  const hy = state.hygieneData;
  const scan = state.scanResult;
  const keys = state.data?.api_keys || [];
  const canScan = hasFeature("security_scanner");
  const canShare = hasFeature("one_time_share");
  const shareRes = state.shareResult;

  return `
    <div class="section-page-header">
      <div>
        <div class="section-page-title">Security Center &amp; Secret Scanner</div>
        <div class="section-page-subtitle">Vault hygiene audit, duplicate/weak key detector, batch live verification, repo leak scanner &amp; one-time shares</div>
      </div>
      <div class="toolbar-actions">
        <button class="btn btn-secondary" data-action="sec-verify-all">${uiIcon("bolt", 12)} Verify All Keys</button>
        <button class="btn btn-primary" data-action="sec-refresh-hygiene">${uiIcon("refresh", 12)} Run Hygiene Audit</button>
      </div>
    </div>

    <!-- Hygiene Summary -->
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-title">Vault Hygiene</div>
        <div class="kpi-metrics">
          <div><div class="kpi-value">${hy?.health_score ?? "—"}%</div><div class="kpi-label">Health Score</div></div>
          <div><div class="kpi-value">${hy?.total_keys ?? keys.length}</div><div class="kpi-label">Keys Checked</div></div>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Risk Findings</div>
        <div class="kpi-metrics">
          <div><div class="kpi-value" style="color:${(hy?.duplicates?.length || 0) > 0 ? "#f5be52" : "inherit"}">${hy?.duplicates?.length || 0}</div><div class="kpi-label">Duplicates</div></div>
          <div><div class="kpi-value" style="color:${(hy?.weak_keys?.length || 0) > 0 ? "#ff7a78" : "inherit"}">${hy?.weak_keys?.length || 0}</div><div class="kpi-label">Weak Secrets</div></div>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Lifecycle Hygiene</div>
        <div class="kpi-metrics">
          <div><div class="kpi-value">${hy?.expired_keys?.length || 0}</div><div class="kpi-label">Expired</div></div>
          <div><div class="kpi-value">${hy?.unverified_count || 0}</div><div class="kpi-label">Unverified</div></div>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Password Vault Health</div>
        <div class="kpi-metrics">
          <div><div class="kpi-value" style="color:${(hy?.passwords_summary?.breached || state.data?.kpis?.passwords_breached || 0) > 0 ? "#ff7a78" : "var(--green-text)"}">${hy?.passwords_summary?.breached ?? state.data?.kpis?.passwords_breached ?? 0}</div><div class="kpi-label">Breached</div></div>
          <div><div class="kpi-value" style="color:${(hy?.passwords_summary?.weak || state.data?.kpis?.passwords_weak || 0) > 0 ? "#f5be52" : "inherit"}">${(hy?.passwords_summary?.weak ?? state.data?.kpis?.passwords_weak ?? 0) + (hy?.passwords_summary?.reused ?? state.data?.kpis?.passwords_reused ?? 0)}</div><div class="kpi-label">Weak/Reused</div></div>
        </div>
        <button class="btn btn-secondary btn-sm" style="margin-top:8px" data-action="audit-pw-breaches">${uiIcon("shield", 11)} Run HIBP Breach Audit</button>
      </div>
    </div>

    ${
      hy && ((hy.duplicates || []).length > 0 || (hy.weak_keys || []).length > 0)
        ? `<div class="expiry-alert-banner is-expired" style="margin-top:12px">
            <div class="expiry-alert-left">
              <span class="expiry-alert-dot"></span>
              <div style="font-size:12px;color:#dbe4f3">
                ${(hy.duplicates || []).map((d) => `<div><strong>Duplicate Secret:</strong> ${esc(d.names.join(", "))}</div>`).join("")}
                ${(hy.weak_keys || []).map((w) => `<div><strong>Weak Key:</strong> ${esc(w.name)} (score ${w.score}/100, ${w.length} chars)</div>`).join("")}
              </div>
            </div>
          </div>`
        : ""
    }

    <!-- Local Repo Secret Leak Scanner -->
    <div class="resource-card" style="margin-top:14px;gap:12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div>
          <div class="resource-card-name">Hardcoded Secret &amp; Repo Scanner ${canScan ? "" : `<span class="key-type-badge">${esc(requiredTierFor("security_scanner"))}</span>`}</div>
          <div class="view-subtitle">Scans local project folders for leaked OpenAI, Anthropic, GitHub, GitLab, AWS, Stripe, Slack, Google &amp; Private Key patterns</div>
        </div>
      </div>
      ${
        canScan
          ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
              <input id="sec-scan-dir" class="form-input" style="flex:1;min-width:260px" value="${esc(state.scanDir || "")}" placeholder="Select or paste local project folder path..." />
              <button class="btn btn-secondary" data-action="sec-pick-scan-dir">Browse</button>
              <button class="btn btn-primary" data-action="sec-run-scan">${uiIcon("search", 12)} Scan Folder</button>
            </div>
            ${
              scan
                ? `<div style="font-size:12px;color:#c5d0e6;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
                    <span class="tag-pill">${scan.files_scanned} files scanned</span>
                    <span class="tag-pill">.env: ${scan.has_env_file ? (scan.env_gitignored ? "Present (gitignored ✓)" : "Present (NOT gitignored!)") : "Not found"}</span>
                    <span class="tag-pill" style="color:${scan.critical_count > 0 ? "#ff7a78" : "var(--green-text)"}">${scan.findings_count} finding(s)</span>
                  </div>
                  ${
                    scan.findings.length
                      ? `<div class="table-card" style="max-height:260px;overflow-y:auto">
                          <table class="data-table">
                            <thead><tr><th>Severity</th><th>File:Line</th><th>Type</th><th>Preview</th><th>Note</th></tr></thead>
                            <tbody>
                              ${scan.findings
                                .map((f) => {
                                  const cls = f.severity === "critical" ? "expired" : f.severity === "high" || f.severity === "medium" ? "expiring" : "active";
                                  return `<tr>
                                    <td><span class="status-cell"><span class="status-dot ${cls}"></span><span class="status-text ${cls}">${esc(f.severity)}</span></span></td>
                                    <td style="font-family:var(--font-mono);font-size:11px">${esc(f.file)}:${f.line}</td>
                                    <td>${esc(f.kind)}</td>
                                    <td><code class="key-pill">${esc(f.preview)}</code></td>
                                    <td style="color:var(--text-muted);font-size:11px">${esc(f.note)}</td>
                                  </tr>`;
                                })
                                .join("")}
                            </tbody>
                          </table>
                        </div>`
                      : `<div style="color:var(--green-text);font-size:12px">Clean! No hardcoded secrets found in ${esc(scan.directory)}.</div>`
                  }`
                : ""
            }`
          : `<div style="font-size:12px;color:var(--text-muted)">Upgrade to <strong>${esc(requiredTierFor("security_scanner"))}</strong> in Settings to scan local repositories for leaked API keys and PATs.</div>`
      }
    </div>

    <!-- Encrypted One-Time Secret Share -->
    <div class="resource-card" style="margin-top:14px;gap:12px">
      <div>
        <div class="resource-card-name">Encrypted One-Time Secret Share ${canShare ? "" : `<span class="key-type-badge">${esc(requiredTierFor("one_time_share"))}</span>`}</div>
        <div class="view-subtitle">Generate a passphrase-protected burn-after-read secret package (uploads to your Sync Server when signed in)</div>
      </div>
      ${
        canShare
          ? `<form id="sec-share-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
              <div class="form-field" style="flex:1;min-width:180px">
                <label class="form-label">Select Secret</label>
                <select name="key_id" class="form-select" required>
                  ${keys.map((k) => `<option value="${esc(k.id)}">${esc(k.name)} (${esc(k.provider)})</option>`).join("")}
                </select>
              </div>
              <div class="form-field" style="width:180px">
                <label class="form-label">Share Passphrase (6+)</label>
                <input name="passphrase" type="password" class="form-input" minlength="6" required />
              </div>
              <div class="form-field" style="width:110px">
                <label class="form-label">TTL (min)</label>
                <input name="ttl_minutes" type="number" class="form-input" min="5" max="10080" value="60" />
              </div>
              <button type="submit" class="btn btn-primary">${uiIcon("lock", 12)} Create Share</button>
            </form>
            ${
              shareRes
                ? `<div class="vault-pw-box">
                    <div style="font-size:12px;color:var(--green-text);font-weight:600;margin-bottom:4px">One-Time Encrypted Share Created for "${esc(shareRes.name)}"</div>
                    ${
                      shareRes.remote_share?.url
                        ? `<div style="display:flex;gap:8px;align-items:center"><code class="key-pill" style="flex:1">${esc(shareRes.remote_share.url)}</code><button class="btn btn-secondary btn-sm" data-action="copy-text" data-text="${esc(shareRes.remote_share.url)}">Copy Link</button></div>`
                        : `<div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px">Not connected to an HTTPS Sync Server — copy this encrypted blob to send safely:</div><button class="btn btn-secondary btn-sm" data-action="copy-text" data-text="${esc(JSON.stringify(shareRes.blob))}">Copy Encrypted Payload</button>`
                    }
                  </div>`
                : ""
            }`
          : `<div style="font-size:12px;color:var(--text-muted)">Requires <strong>${esc(requiredTierFor("one_time_share"))}</strong> tier or higher.</div>`
      }
    </div>
  `;
}
