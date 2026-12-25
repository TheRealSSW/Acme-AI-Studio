// Acme AI Studio v2.0.0 — Analytics & Spend Dashboard Tab (PLUS/PRO)

import { providerIcon, uiIcon } from "../icons.js";
import { esc, hasFeature, requiredTierFor, state } from "../state.js";

function fmtUsd(v) {
  const n = Number(v || 0);
  return n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

function fmtTok(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

function renderLockedCard(feature, desc) {
  const req = requiredTierFor(feature);
  return `<div class="table-card"><div class="empty-vault">
    <div class="empty-vault-icon">${uiIcon("lock", 22)}</div>
    <div class="empty-vault-title">Requires ${esc(req)} Tier</div>
    <div class="empty-vault-desc">${esc(desc)}</div>
    <div class="empty-vault-actions">
      <button class="btn btn-primary" data-action="switch-tab" data-tab="plans">View Plans &amp; Upgrade</button>
    </div>
  </div></div>`;
}

export function renderAnalyticsView() {
  if (!hasFeature("analytics_dashboard")) {
    return `<div class="section-page-header"><div><div class="section-page-title">Analytics &amp; Spend Dashboard</div></div></div>` +
      renderLockedCard("analytics_dashboard", "Unlock cross-provider API spend charts, token burn-rate forecasts, and key entropy health scorecards with PLUS or higher.");
  }

  const a = state.analyticsData;
  if (!a) {
    return `<div class="section-page-header">
      <div>
        <div class="section-page-title">Analytics &amp; Spend Dashboard</div>
        <div class="section-page-subtitle">Cross-provider AI spend, token forecasts, and vault security health scorecard</div>
      </div>
      <button class="btn btn-primary" data-action="load-analytics">${uiIcon("refresh", 13)} Refresh Analytics</button>
    </div>
    <div class="table-card"><div class="empty-state">Loading analytics…</div></div>`;
  }

  const s = a.summary || {};
  const byProv = a.by_provider || [];
  const maxCost = Math.max(0.0001, ...byProv.map((p) => p.cost_usd || 0));
  const maxTok = Math.max(1, ...byProv.map((p) => p.tokens || 0));
  const trend = a.daily_trend || [];
  const maxDailyTok = Math.max(1, ...trend.map((d) => d.tokens || 0));
  const scoreColor = s.health_score >= 80 ? "var(--green-text)" : s.health_score >= 55 ? "#f5be52" : "#ff7a78";
  const hy = a.hygiene || {};

  return `
    <div class="section-page-header">
      <div>
        <div class="section-page-title">Analytics &amp; Spend Dashboard</div>
        <div class="section-page-subtitle">Cross-provider AI spend, 14-day token trend, monthly forecast, and key hygiene score</div>
      </div>
      <div class="toolbar-actions">
        <button class="btn btn-secondary" data-action="export-analytics-json">${uiIcon("download", 13)} Export JSON</button>
        <button class="btn btn-primary" data-action="load-analytics">${uiIcon("refresh", 13)} Refresh</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-title">Vault Health Score</div>
        <div class="kpi-metrics">
          <div><div class="kpi-value" style="color:${scoreColor}">${s.health_score ?? 100}%</div><div class="kpi-label">Entropy &amp; Hygiene</div></div>
          <div><div class="kpi-value">${s.total_rotations || 0}</div><div class="kpi-label">Rotations Logged</div></div>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">AI Spend &amp; Forecast</div>
        <div class="kpi-metrics">
          <div><div class="kpi-value">${fmtUsd(s.total_spend_usd)}</div><div class="kpi-label">Total Logged</div></div>
          <div><div class="kpi-value">${fmtUsd(s.projected_monthly_usd)}</div><div class="kpi-label">30d Forecast</div></div>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Tokens &amp; Resources</div>
        <div class="kpi-metrics">
          <div><div class="kpi-value">${fmtTok(s.total_tokens)}</div><div class="kpi-label">Tokens Used</div></div>
          <div><div class="kpi-value">${(s.total_keys || 0) + (s.total_databases || 0) + (s.total_projects || 0)}</div><div class="kpi-label">Tracked Assets</div></div>
        </div>
      </div>
    </div>

    <div class="cards-grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));margin-top:14px">
      <div class="resource-card" style="gap:12px">
        <div class="resource-card-name">Spend &amp; Tokens by Provider</div>
        ${
          byProv.length
            ? `<div style="display:flex;flex-direction:column;gap:10px">
                ${byProv
                  .map((p) => {
                    const pct = p.cost_usd > 0 ? Math.max(4, (p.cost_usd / maxCost) * 100) : Math.max(4, (p.tokens / maxTok) * 100);
                    return `<div style="display:flex;flex-direction:column;gap:4px">
                      <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px">
                        <span style="display:flex;align-items:center;gap:6px;text-transform:capitalize">${providerIcon(p.provider, 15)} ${esc(p.provider)}</span>
                        <span style="color:var(--text-muted)">${fmtTok(p.tokens)} tok · <strong style="color:#eef2fa">${fmtUsd(p.cost_usd)}</strong></span>
                      </div>
                      <div class="analytics-bar-track"><div class="analytics-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
                    </div>`;
                  })
                  .join("")}
              </div>`
            : `<div style="font-size:12px;color:var(--text-muted)">No AI usage logs recorded yet. Send prompts in the AI Hub to populate live spend analytics.</div>`
        }
      </div>

      <div class="resource-card" style="gap:12px">
        <div class="resource-card-name">14-Day Token Activity</div>
        <div class="spark-bars">
          ${trend
            .map((d) => {
              const h = d.tokens > 0 ? Math.max(8, Math.round((d.tokens / maxDailyTok) * 100)) : 4;
              return `<div class="spark-col" title="${esc(d.date)}: ${fmtTok(d.tokens)} tokens · ${fmtUsd(d.cost_usd)}">
                <div class="spark-bar" style="height:${h}%;opacity:${d.tokens > 0 ? 1 : 0.25}"></div>
                <span>${esc(d.date.slice(8))}</span>
              </div>`;
            })
            .join("")}
        </div>
      </div>
    </div>

    <div class="resource-card" style="margin-top:14px;gap:10px">
      <div class="resource-card-name">Key Strength &amp; Entropy Breakdown</div>
      ${
        (hy.per_key_scores || []).length
          ? `<div class="table-card" style="border:none">
              <table class="data-table">
                <thead><tr><th>Key</th><th>Provider</th><th>Length</th><th>Entropy</th><th>Grade</th></tr></thead>
                <tbody>
                  ${hy.per_key_scores
                    .map((k) => {
                      const cls = k.grade === "Strong" ? "active" : k.grade === "Medium" ? "expiring" : "expired";
                      return `<tr>
                        <td style="font-weight:500">${esc(k.name)}</td>
                        <td>${providerIcon(k.provider, 16)}</td>
                        <td>${k.length} chars</td>
                        <td style="font-family:var(--font-mono)">${k.bits} bits (${k.score}/100)</td>
                        <td><span class="status-cell"><span class="status-dot ${cls}"></span><span class="status-text ${cls}">${esc(k.grade)}</span></span></td>
                      </tr>`;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<div style="font-size:12px;color:var(--text-muted)">Add API keys or PATs to see entropy strength grades.</div>`
      }
    </div>
  `;
}
