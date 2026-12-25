// Acme AI Studio v2.1.0 — Chess.com-Inspired Plans Comparison, Billing & Early Access Labs

import { uiIcon } from "../icons.js";
import { esc, hasFeature, state } from "../state.js";

function fmtEur(val) {
  return `€${Number(val || 0).toFixed(2)}`;
}

function tierHeaderIcon(tierId) {
  if (tierId === "PLUS") {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#facc15" stroke="#ca8a04" stroke-width="1.2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
  }
  if (tierId === "PRO") {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#38bdf8" stroke="#bae6fd" stroke-width="1"><polygon points="6 3 18 3 22 9 12 22 2 9 6 3"/></svg>`;
  }
  if (tierId === "MAX") {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#4ade80" stroke="#16a34a" stroke-width="1.2"><path d="M2 7l5 5 5-7 5 7 5-5-2 12H4L2 7z"/></svg>`;
  }
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
}

export function renderPlansView() {
  const ent = state.data?.entitlements || {};
  const billing = state.data?.billing || { subscription: {}, invoices: [] };
  const sub = billing.subscription || {};
  const curTier = ent.plan_tier || "Free";
  const cycle = state.billingCycle || "yearly";
  const catalog = ent.catalog || [];
  const rows = ent.comparison_rows || [];
  const projects = (state.data?.projects || []).filter((p) => p.kind === "local");
  const canProEa = hasFeature("early_access_pro");
  const canMaxEa = hasFeature("early_access_max");

  const statusTag =
    sub.status === "trialing"
      ? `Trialing · ends ${(sub.trial_ends_at || "").slice(0, 10)}`
      : sub.cancel_at_period_end
      ? `Cancels ${(sub.current_period_end || "").slice(0, 10)}`
      : curTier === "Free"
      ? "Free forever"
      : `${sub.billing_cycle || "monthly"} · renews ${(sub.current_period_end || "").slice(0, 10) || "auto"}`;

  return `
    <div class="section-page-header" style="margin-bottom:14px">
      <div>
        <div class="section-page-title">Plans, Billing &amp; Early Access</div>
        <div class="section-page-subtitle">Compare Free, PLUS, PRO &amp; MAX side-by-side — monthly or yearly billing with 7-day free trial</div>
      </div>
      <div class="toolbar-actions">
        <span class="tag-pill" style="padding:5px 10px">Current: <strong style="color:#eef2fa;margin-left:3px">${esc(curTier)}</strong> · ${esc(statusTag)}</span>
        <button class="btn btn-secondary" data-action="open-stripe-config">${uiIcon("settings", 12)} Stripe Setup</button>
      </div>
    </div>

    <!-- Chess.com-style Billing Cycle Toggle -->
    <div class="pricing-cycle-row">
      <button class="pricing-cycle-btn ${cycle === "monthly" ? "active" : ""}" data-action="set-billing-cycle" data-cycle="monthly">
        ${cycle === "monthly" ? "✓ " : ""}Monthly
      </button>
      <button class="pricing-cycle-btn ${cycle === "yearly" ? "active" : ""}" data-action="set-billing-cycle" data-cycle="yearly">
        ${cycle === "yearly" ? "✓ " : ""}Yearly <span class="pricing-save-tag">(save 33%)</span>
      </button>
      <span class="pricing-stripe-badge ${billing.stripe_configured ? "live" : "sandbox"}">
        ${billing.stripe_configured ? "● Stripe Live Ready" : "● Sandbox Checkout Mode"}
      </span>
    </div>

    <!-- Balanced 4-Tier Comparison Matrix -->
    <div class="pricing-matrix-wrap">
      <div class="pricing-matrix">
        <!-- Header Row -->
        <div class="pm-cell pm-head-label">FEATURES</div>
        ${catalog
          .map((p) => {
            const isCurrent = p.id === curTier;
            const tierCls = `tier-${String(p.id || "free").toLowerCase()}`;
            return `<div class="pm-cell pm-head-tier ${isCurrent ? "is-current-col" : ""} ${tierCls}">
              ${isCurrent ? `<div class="pm-badge current">CURRENT</div>` : `<div class="pm-badge-spacer"></div>`}
              <div class="pm-tier-title">
                ${tierHeaderIcon(p.id)}
                <span>${esc(p.name)}</span>
              </div>
              ${p.sub_badge ? `<span class="pm-sub-pill">${esc(p.sub_badge)}</span>` : `<span class="pm-sub-spacer"></span>`}
            </div>`;
          })
          .join("")}

        <!-- Feature Matrix Rows -->
        ${rows
          .map((r, rIdx) => {
            const stripeCls = rIdx % 2 === 1 ? "is-alt" : "";
            return `
              <div class="pm-cell pm-feat-cell ${stripeCls}">
                <span class="pm-feat-icon" style="color:${esc(r.color)};background:${esc(r.color)}1a;border-color:${esc(r.color)}3a">${uiIcon(r.icon, 14)}</span>
                <span class="pm-feat-label">${esc(r.label)}</span>
                <span class="pm-info-dot" title="${esc(r.tooltip)}">i</span>
              </div>
              ${catalog
                .map((p) => {
                  const included = Boolean(r.tiers?.[p.id]);
                  const isPaid = p.id !== "Free";
                  return `<div class="pm-cell pm-val-cell ${stripeCls} ${p.id === curTier ? "is-current-col" : ""}">
                    ${
                      included
                        ? isPaid
                          ? `<span class="tier-check-accent tier-${esc(p.id.toLowerCase())}" aria-label="Included">✓</span>`
                          : `<span class="tier-check-plain" aria-label="Included">✓</span>`
                        : `<span class="tier-x" aria-label="Not included">✕</span>`
                    }
                  </div>`;
                })
                .join("")}
            `;
          })
          .join("")}

        <!-- Footer CTA Row -->
        <div class="pm-cell pm-foot-label">
          <span>${cycle === "yearly" ? "*When billed yearly" : "Cancel anytime"}</span>
        </div>
        ${catalog
          .map((p) => {
            const isCurrent = p.id === curTier;
            const tierCls = `tier-${String(p.id || "free").toLowerCase()}`;
            const monthlyDisp = cycle === "yearly" ? p.price_yearly_monthly_eur : p.price_monthly_eur;
            const btnLabel = isCurrent
              ? "Current Plan"
              : p.id === "Free"
              ? "Downgrade to Free"
              : p.trial_days > 0
              ? `Try for €0.00`
              : `Upgrade to ${p.name}`;
            return `<div class="pm-cell pm-foot-cell ${isCurrent ? "is-current-col" : ""}">
              <button
                class="pm-cta-btn ${tierCls} ${isCurrent ? "is-current" : ""}"
                data-action="open-checkout-modal"
                data-tier="${esc(p.id)}"
                ${isCurrent ? "disabled" : ""}
              >${esc(btnLabel)}</button>
              <div class="pm-price-sub">
                ${
                  p.id === "Free"
                    ? "€0.00/mo forever"
                    : `${fmtEur(monthlyDisp)}/mo${cycle === "yearly" ? "*" : ""} after ${p.trial_days}d Free Trial`
                }
              </div>
            </div>`;
          })
          .join("")}
      </div>
      <div class="pricing-footnote">Prices for all plans include applicable taxes · Zero-knowledge E2EE vault data is always yours to export.</div>
    </div>

    <!-- Early Access Labs (PRO & MAX Exclusive) -->
    <div class="section-page-header" style="margin-top:26px;margin-bottom:10px">
      <div>
        <div class="section-page-title" style="font-size:17px">Early Access Labs</div>
        <div class="section-page-subtitle">Beta features unlocked early for PRO and MAX subscribers</div>
      </div>
    </div>

    <div class="cards-grid" style="grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:14px">
      <!-- PRO Early Access: Prompt Enhancer -->
      <div class="resource-card" style="gap:10px">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <div class="resource-card-name">Smart Prompt Enhancer</div>
          <span class="key-type-badge">PRO EARLY ACCESS</span>
        </div>
        <div class="view-subtitle">Turns rough ideas into crisp structured Role/Goal/Requirements prompts (also available inside AI Hub).</div>
        ${
          canProEa
            ? `<textarea id="ea-prompt-input" class="form-textarea" style="min-height:68px;font-family:var(--font-sans)" placeholder="e.g. fix my python sqlite lock bug"></textarea>
               <button class="btn btn-primary btn-sm" style="align-self:flex-start" data-action="ea-enhance-prompt">${uiIcon("sparkles", 12)} Enhance Prompt</button>
               ${state.eaEnhancedPrompt ? `<pre class="pg-response-pre" style="max-height:170px"><code>${esc(state.eaEnhancedPrompt)}</code></pre>` : ""}`
            : `<button class="btn btn-secondary btn-sm" style="align-self:flex-start" data-action="open-checkout-modal" data-tier="PRO">Unlock with PRO</button>`
        }
      </div>

      <!-- PRO Early Access: Live .env Drift Detector -->
      <div class="resource-card" style="gap:10px">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <div class="resource-card-name">Live .env Drift Detector</div>
          <span class="key-type-badge">PRO EARLY ACCESS</span>
        </div>
        <div class="view-subtitle">Detects missing, modified, or extra keys between your project's <code>.env</code> and your encrypted vault without exposing plaintext.</div>
        ${
          canProEa
            ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
                 <select id="ea-drift-project" class="form-select" style="flex:1;min-width:160px;height:30px">
                   ${projects.length ? projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("") : `<option value="">No local projects linked</option>`}
                 </select>
                 <button class="btn btn-primary btn-sm" data-action="ea-check-drift" ${projects.length ? "" : "disabled"}>Check Drift</button>
               </div>
               ${
                 state.eaDriftResult
                   ? `<div class="vault-pw-box" style="font-size:12px">
                       <strong style="color:${state.eaDriftResult.in_sync ? "var(--green-text)" : "#f5be52"}">
                         ${state.eaDriftResult.in_sync ? "✓ Perfectly in sync!" : "Drift detected"}
                       </strong>
                       <div style="color:var(--text-muted);margin-top:4px">
                         Synced: ${state.eaDriftResult.synced_count} · Missing: ${state.eaDriftResult.missing_in_env.length} · Drifted: ${state.eaDriftResult.drifted_keys.length} · Extra: ${state.eaDriftResult.extra_in_env.length}
                       </div>
                     </div>`
                   : ""
               }`
            : `<button class="btn btn-secondary btn-sm" style="align-self:flex-start" data-action="open-checkout-modal" data-tier="PRO">Unlock with PRO</button>`
        }
      </div>

      <!-- MAX Early Access: Rotation Advisor & Multi-Monitor Layouts -->
      <div class="resource-card" style="gap:10px">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <div class="resource-card-name">Autonomous Rotation Advisor &amp; Layouts</div>
          <span class="key-type-badge pat">MAX EARLY ACCESS</span>
        </div>
        <div class="view-subtitle">AI-style risk scoring prioritizing which keys/PATs need rotation first, plus 1-click multi-window developer layouts.</div>
        ${
          canMaxEa
            ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
                 <button class="btn btn-primary btn-sm" data-action="ea-run-rotation-plan">${uiIcon("shield", 12)} Analyze Keys</button>
                 <button class="btn btn-secondary btn-sm" data-action="ea-launch-layout" data-preset="developer">${uiIcon("columns", 12)} Dev Layout</button>
               </div>
               ${
                 state.eaRotationPlan
                   ? `<div class="rotation-history-list" style="max-height:160px">
                       ${
                         state.eaRotationPlan.recommendations.length
                           ? state.eaRotationPlan.recommendations
                               .map(
                                 (rec) => `<div class="rotation-item">
                                   <div class="rotation-item-top">
                                     <span style="font-family:var(--font-sans);font-weight:600">${esc(rec.name)}</span>
                                     <span class="tag-pill">${esc(rec.priority.toUpperCase())}</span>
                                   </div>
                                   <div class="rotation-item-meta">${esc(rec.reasons.join(" · "))}</div>
                                 </div>`
                               )
                               .join("")
                           : `<div style="font-size:12px;color:var(--green-text)">All keys look healthy — no urgent rotations recommended!</div>`
                       }
                     </div>`
                   : ""
               }`
            : `<button class="btn btn-secondary btn-sm" style="align-self:flex-start" data-action="open-checkout-modal" data-tier="MAX">Unlock with MAX</button>`
        }
      </div>
    </div>

    <!-- Subscription Controls & Invoice History -->
    <div class="resource-card" style="margin-top:16px;gap:12px">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div>
          <div class="resource-card-name">Subscription &amp; Billing History</div>
          <div class="view-subtitle">Active plan: <strong>${esc(curTier)}</strong> · ${esc(statusTag)}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${
            billing.stripe_configured && sub.stripe_customer_id
              ? `<button class="btn btn-secondary btn-sm" data-action="open-billing-portal">Manage in Stripe</button>`
              : ""
          }
          ${
            curTier !== "Free" && !sub.cancel_at_period_end
              ? `<button class="btn btn-danger btn-sm" data-action="cancel-subscription">Cancel Plan</button>`
              : curTier !== "Free" && sub.cancel_at_period_end
              ? `<button class="btn btn-primary btn-sm" data-action="reactivate-subscription">Reactivate Plan</button>`
              : ""
          }
        </div>
      </div>

      ${
        (billing.invoices || []).length
          ? `<div class="table-card" style="max-height:220px;overflow-y:auto">
              <table class="data-table">
                <thead><tr><th>Date</th><th>Plan</th><th>Cycle</th><th>Amount</th><th>Mode</th><th>Description</th></tr></thead>
                <tbody>
                  ${billing.invoices
                    .map(
                      (inv) => `<tr>
                        <td style="color:var(--text-muted)">${esc((inv.created_at || "").slice(0, 10))}</td>
                        <td><strong>${esc(inv.plan_tier)}</strong></td>
                        <td>${esc(inv.billing_cycle)}</td>
                        <td style="font-family:var(--font-mono)">${fmtEur(inv.amount_eur)}</td>
                        <td><span class="tag-pill">${esc(inv.provider)}</span></td>
                        <td style="color:var(--text-muted)">${esc(inv.description)}</td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<div style="font-size:12px;color:var(--text-muted)">No invoices yet. Upgrade to PLUS, PRO, or MAX above to start your 7-day free trial.</div>`
      }
    </div>
  `;
}
