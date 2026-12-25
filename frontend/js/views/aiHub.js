// Acme AI Studio — Unified AI Hub & Agents View
// Sub-views: Chat & Prompting (Single + Side-by-Side Compare), Local Agents,
// Cloud Accounts & Tokens, Prompt Library & Personas, and AI Projects.

import { providerIcon, uiIcon } from "../icons.js";
import { esc, hasFeature, state } from "../state.js";

function fmtTokens(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

function fmtUsd(v) {
  const num = Number(v || 0);
  if (num === 0) return "$0.00";
  if (num < 0.01) return `$${num.toFixed(4)}`;
  return `$${num.toFixed(2)}`;
}

function budgetClass(pct) {
  if (pct >= 95) return "danger";
  if (pct >= 75) return "warn";
  return "ok";
}

// Safe XSS-proof Markdown renderer for AI responses (headings, lists, quotes, code)
export function renderMarkdown(raw) {
  let s = esc(raw || "");
  const codeBlocks = [];
  s = s.replace(/```([\w+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const rawCode = code.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    codeBlocks.push(
      `<div class="ai-code-wrap"><div class="ai-code-head"><span>${esc(lang || "code")}</span><button class="ai-code-copy" data-action="copy-code" data-code="${esc(encodeURIComponent(rawCode))}">Copy</button></div><pre><code>${code}</code></pre></div>`
    );
    return `@@CODEBLOCK_${idx}@@`;
  });
  s = s.replace(/^### (.+)$/gm, `<div class="ai-md-h3">$1</div>`);
  s = s.replace(/^## (.+)$/gm, `<div class="ai-md-h2">$1</div>`);
  s = s.replace(/^# (.+)$/gm, `<div class="ai-md-h1">$1</div>`);
  s = s.replace(/^&gt; (.+)$/gm, `<blockquote class="ai-md-quote">$1</blockquote>`);
  s = s.replace(/^---$/gm, `<hr class="ai-md-hr"/>`);
  s = s.replace(/^[*-] (.+)$/gm, `<div class="ai-md-li">• $1</div>`);
  s = s.replace(/^\d+\. (.+)$/gm, `<div class="ai-md-li">$&</div>`);
  s = s.replace(/`([^`\n]+)`/g, `<code class="ai-inline-code">$1</code>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, `<strong>$1</strong>`);
  s = s.replace(/\*([^*\n]+)\*/g, `<em>$1</em>`);
  s = s.replace(/\n/g, "<br/>");
  codeBlocks.forEach((blk, idx) => {
    s = s.replace(`@@CODEBLOCK_${idx}@@`, blk);
  });
  return s;
}

function accountOptionsHtml(accounts, selectedId) {
  const locals = accounts.filter((a) => a.kind === "local_agent");
  const clouds = accounts.filter((a) => a.kind === "cloud_account");
  let html = "";
  if (!accounts.length) {
    return `<option value="">No AI connected yet</option>`;
  }
  if (locals.length) {
    html += `<optgroup label="Local Agents">${locals
      .map((a) => `<option value="${esc(a.id)}" ${a.id === selectedId ? "selected" : ""}>${esc(a.name)} (${esc(a.provider)})</option>`)
      .join("")}</optgroup>`;
  }
  if (clouds.length) {
    html += `<optgroup label="Cloud AI Accounts">${clouds
      .map((a) => `<option value="${esc(a.id)}" ${a.id === selectedId ? "selected" : ""}>${esc(a.name)} (${esc(a.provider)})</option>`)
      .join("")}</optgroup>`;
  }
  return html;
}

function renderBudgetBanner(summary, activeAcc) {
  const alerts = [];
  if (summary.global_budget_usd > 0 && summary.spend_pct >= 75) {
    alerts.push(
      `Workspace monthly spend is at <strong>${summary.spend_pct}%</strong> (${fmtUsd(summary.total_spend_usd)} / ${fmtUsd(summary.global_budget_usd)}).`
    );
  }
  if (activeAcc && activeAcc.monthly_budget_usd > 0) {
    const pct = (activeAcc.spend_usd_month / activeAcc.monthly_budget_usd) * 100;
    if (pct >= 75) {
      alerts.push(
        `${esc(activeAcc.name)} spend is at <strong>${pct.toFixed(0)}%</strong> (${fmtUsd(activeAcc.spend_usd_month)} / ${fmtUsd(activeAcc.monthly_budget_usd)}).`
      );
    }
  }
  if (activeAcc && activeAcc.monthly_token_limit > 0) {
    const tpct = (activeAcc.tokens_used_month / activeAcc.monthly_token_limit) * 100;
    if (tpct >= 75) {
      alerts.push(
        `${esc(activeAcc.name)} tokens are at <strong>${tpct.toFixed(0)}%</strong> (${fmtTokens(activeAcc.tokens_used_month)} / ${fmtTokens(activeAcc.monthly_token_limit)}).`
      );
    }
  }
  if (!alerts.length) return "";
  const isDanger = summary.spend_pct >= 95;
  return `<div class="ai-budget-alert ${isDanger ? "danger" : "warn"}">${uiIcon("bolt", 13)}<span>${alerts.join(" ")}</span></div>`;
}

// ---------------- Sub-View 1: Chat & Prompting ----------------
function renderChatSubView() {
  const d = state.data;
  const accounts = d.ai_accounts || [];
  const projects = d.ai_projects || [];
  const prompts = d.ai_prompts || [];
  const summary = d.ai_summary || {};
  const allChats = d.ai_chats || [];

  const chats = allChats.filter((c) => {
    if (state.chatProjectFilter !== "All" && c.ai_project_id !== state.chatProjectFilter) return false;
    if (state.chatSearch.trim() && !c.title.toLowerCase().includes(state.chatSearch.trim().toLowerCase())) return false;
    return true;
  });

  const activeChat = allChats.find((c) => c.id === state.selectedChatId) || null;
  const activeAccId = state.activeAccountId || activeChat?.account_id || accounts[0]?.id || "";
  const activeAcc = accounts.find((a) => a.id === activeAccId) || null;
  const activeModels = activeAcc?.models || [];
  const activeModel = state.activeModel || activeChat?.model || activeAcc?.default_model || activeModels[0] || "";

  const cmpAccA = accounts.find((a) => a.id === (state.compareAccountA || accounts[0]?.id)) || null;
  const cmpAccB = accounts.find((a) => a.id === (state.compareAccountB || accounts[1]?.id || accounts[0]?.id)) || null;

  const estTokens = Math.ceil(
    ((state.draftPrompt || "").length + state.pendingAttachments.reduce((acc, a) => acc + (a.content || "").length, 0)) / 4
  );

  // Empty state if no AI accounts/agents exist
  if (!accounts.length) {
    return `
      <div class="table-card">
        <div class="empty-vault">
          <div class="empty-vault-icon">${uiIcon("sparkles", 22)}</div>
          <div class="empty-vault-title">Connect a Local Agent or Cloud AI to start prompting</div>
          <div class="empty-vault-desc">Connect Anthropic Claude, OpenAI, Gemini, OpenRouter, Groq, or DeepSeek — or register local Ollama, LM Studio, llama.cpp, and CLI agents to manage prompts, chats, and tokens from one clean workspace.</div>
          <div class="empty-vault-actions">
            <button class="btn btn-primary" data-action="sync-vault-keys-to-ai">${uiIcon("refresh", 13)} Sync Vault Keys</button>
            <button class="btn btn-secondary" data-action="discover-local-ai">${uiIcon("search", 13)} Auto-Detect Ollama / LM Studio</button>
            <button class="btn btn-secondary" data-action="open-add-cloud-ai">${uiIcon("cloud", 13)} Connect Cloud AI</button>
            <button class="btn btn-secondary" data-action="open-add-local-agent">${uiIcon("cpu", 13)} Add Local Agent</button>
          </div>
          ${
            state.localServers
              ? `<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
                  ${state.localServers
                    .map(
                      (sv) => `<span class="tag-pill" style="color:${sv.online ? "var(--green-text)" : "var(--text-muted)"}">${esc(sv.name)}: ${sv.online ? `Online (${sv.models.length} models)` : "Offline"}</span>`
                    )
                    .join("")}
                </div>`
              : ""
          }
        </div>
      </div>
    `;
  }

  return `
    <div class="ai-chat-shell">
      <!-- Left Chat Rail -->
      <aside class="ai-chat-rail">
        <button class="btn btn-primary" style="width:100%" data-action="new-ai-chat">
          ${uiIcon("plus", 13)} New Chat
        </button>

        <select id="ai-chat-project-filter" class="form-select" style="height:28px;padding:0 8px;font-size:11px">
          <option value="All" ${state.chatProjectFilter === "All" ? "selected" : ""}>All AI Projects</option>
          ${projects.map((p) => `<option value="${esc(p.id)}" ${state.chatProjectFilter === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
        </select>

        <input id="ai-chat-search" class="filter-input" style="height:28px;padding-left:9px;font-size:11px" placeholder="Filter chats..." value="${esc(state.chatSearch)}" />

        <div class="ai-chat-list">
          ${
            chats.length
              ? chats
                  .map((c) => {
                    const acc = accounts.find((a) => a.id === c.account_id);
                    const isSel = c.id === state.selectedChatId;
                    return `
                      <div class="ai-chat-item ${isSel ? "active" : ""}" data-action="select-ai-chat" data-id="${esc(c.id)}">
                        <div class="ai-chat-item-top">
                          <span style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">
                            ${providerIcon(acc?.provider || "custom", 14)}
                            <span class="ai-chat-item-title">${esc(c.title)}</span>
                          </span>
                          <button class="btn-icon ai-chat-del" data-action="delete-ai-chat" data-id="${esc(c.id)}" title="Delete chat">${uiIcon("x", 11)}</button>
                        </div>
                        <div class="ai-chat-item-meta">
                          <span>${esc(c.model || acc?.default_model || "auto")}</span>
                          <span>${fmtTokens(c.total_tokens)} tok</span>
                        </div>
                      </div>
                    `;
                  })
                  .join("")
              : `<div style="padding:18px 8px;text-align:center;font-size:11px;color:var(--text-muted)">No chats yet.<br/>Click <strong>New Chat</strong> to begin.</div>`
          }
        </div>
      </aside>

      <!-- Main Prompt & Conversation Column -->
      <section class="ai-chat-main">
        <!-- Control Bar -->
        <div class="ai-chat-topbar">
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0">
            <div class="segmented-group" style="width:auto;display:inline-flex">
              <button class="seg-btn ${!state.compareMode ? "active" : ""}" style="padding:0 9px" data-action="set-compare-mode" data-mode="single">${uiIcon("chat", 11)} Single</button>
              <button class="seg-btn ${state.compareMode ? "active" : ""}" style="padding:0 9px" data-action="set-compare-mode" data-mode="compare">${uiIcon("columns", 11)} Compare</button>
            </div>

            ${
              !state.compareMode
                ? `<select id="ai-active-account" class="form-select" style="width:auto;min-width:155px;height:28px;padding:0 8px;font-size:11.5px">
                    ${accountOptionsHtml(accounts, activeAccId)}
                  </select>
                  <input id="ai-active-model" list="ai-model-datalist" class="form-input" style="width:155px;height:28px;padding:0 8px;font-size:11.5px;font-family:var(--font-mono)" value="${esc(activeModel)}" placeholder="model id..." />
                  <datalist id="ai-model-datalist">
                    ${activeModels.map((m) => `<option value="${esc(m)}"></option>`).join("")}
                  </datalist>`
                : ""
            }

            ${
              prompts.length
                ? `<select id="ai-persona-select" class="form-select" style="width:auto;max-width:150px;height:28px;padding:0 8px;font-size:11px">
                    <option value="">Persona / Prompt…</option>
                    ${prompts.map((p) => `<option value="${esc(p.id)}" ${state.activePersonaId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
                  </select>`
                : ""
            }
          </div>

          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
            ${
              activeAcc?.auth_mode === "web_account"
                ? `<span class="mode-pill free">No API Key · Account</span>`
                : activeAcc?.auth_mode === "cli_oauth"
                ? `<span class="mode-pill cli">No API Key · OAuth CLI</span>`
                : ""
            }
            <span class="ai-budget-pill ${budgetClass(summary.spend_pct)}" title="Monthly global spend budget">
              ${uiIcon("wallet", 11)} ${fmtUsd(summary.total_spend_usd)} / ${fmtUsd(summary.global_budget_usd)}
            </span>
            ${
              activeChat
                ? `<button class="btn btn-secondary btn-sm" data-action="chat-settings" data-id="${esc(activeChat.id)}" title="Chat system prompt & settings">${uiIcon("settings", 12)}</button>
                   <button class="btn btn-secondary btn-sm" data-action="export-ai-chat" data-id="${esc(activeChat.id)}" data-fmt="md" title="Export Markdown">.md</button>
                   <button class="btn btn-secondary btn-sm" data-action="export-ai-chat" data-id="${esc(activeChat.id)}" data-fmt="json" title="Export JSON">.json</button>`
                : ""
            }
          </div>
        </div>

        ${renderBudgetBanner(summary, activeAcc)}

        <!-- Messages OR Side-by-Side Compare -->
        ${
          state.compareMode
            ? renderCompareBody(accounts, cmpAccA, cmpAccB)
            : renderMessagesBody(activeChat)
        }

        <!-- Composer -->
        <div class="ai-composer">
          <div class="ai-composer-tools">
            <button class="btn btn-secondary btn-sm" data-action="open-attach-context" data-mode="file">${uiIcon("paperclip", 11)} Attach File</button>
            <button class="btn btn-secondary btn-sm" data-action="open-attach-context" data-mode="db">${uiIcon("database", 11)} Attach DB Schema</button>
            <button class="btn btn-secondary btn-sm" data-action="ai-enhance-draft" title="PRO Early Access: sharpen your prompt">${uiIcon("sparkles", 11)} Enhance</button>
            ${state.pendingAttachments
              .map(
                (a, idx) => `<span class="ai-attach-chip">
                  ${uiIcon(a.kind === "db_schema" ? "database" : "file", 11)}
                  <span>${esc(a.label)}</span>
                  <button data-action="remove-attachment" data-idx="${idx}" title="Remove attachment">${uiIcon("x", 10)}</button>
                </span>`
              )
              .join("")}
            <span class="ai-token-est">~${fmtTokens(estTokens)} in tok</span>
          </div>

          <div class="ai-composer-row">
            <textarea
              id="ai-prompt-input"
              class="ai-prompt-textarea"
              placeholder="${state.compareMode ? "Enter one prompt to compare both AIs side by side (Ctrl+Enter to run)..." : "Message your AI agent or LLM (Ctrl+Enter to send)..."}"
            >${esc(state.draftPrompt)}</textarea>
            ${
              state.chatSending && !state.compareMode
                ? `<button class="btn btn-secondary ai-send-btn" data-action="stop-ai-stream">${uiIcon("stop", 12)} Stop</button>`
                : `<button class="btn btn-primary ai-send-btn" data-action="${state.compareMode ? "run-compare" : "send-ai-prompt"}" ${state.chatSending ? "disabled" : ""}>
                    ${state.chatSending ? "Sending…" : `${uiIcon("send", 13)} ${state.compareMode ? "Compare" : "Send"}`}
                  </button>`
            }
          </div>
        </div>
      </section>
    </div>
  `;
}

function renderMessagesBody(activeChat) {
  const msgs = state.chatMessages || [];
  if (!msgs.length && !state.streamingText && !state.streamingUserText) {
    return `
      <div class="ai-messages-feed">
        <div class="empty-vault" style="margin:auto">
          <div class="empty-vault-icon">${uiIcon("sparkles", 20)}</div>
          <div class="empty-vault-title">${activeChat ? esc(activeChat.title) : "Ready to prompt"}</div>
          <div class="empty-vault-desc">Pick a local agent or cloud LLM above, optionally attach a project file or database schema, and press <strong>Ctrl+Enter</strong> to stream responses live.</div>
          <div class="empty-vault-actions">
            <button class="btn btn-secondary btn-sm" data-action="sync-vault-keys-to-ai">${uiIcon("refresh", 11)} Sync Vault Keys</button>
            <button class="btn btn-secondary btn-sm" data-action="discover-local-ai">${uiIcon("cpu", 11)} Detect Ollama / LM Studio</button>
          </div>
        </div>
      </div>
    `;
  }
  return `
    <div class="ai-messages-feed" id="ai-messages-feed">
      ${msgs
        .map((m, idx) => {
          const isUser = m.role === "user";
          const isLastAssistant = !isUser && idx === msgs.length - 1;
          return `
            <div class="ai-msg ${isUser ? "user" : "assistant"}">
              <div class="ai-msg-meta">
                <span>${isUser ? "You" : `${esc(m.account_name || "Assistant")} · <code>${esc(m.model)}</code>`}</span>
                <div style="display:flex;align-items:center;gap:8px">
                  ${
                    !isUser && (m.input_tokens || m.output_tokens)
                      ? `<span class="ai-msg-stats">${m.input_tokens} in / ${m.output_tokens} out · ${fmtUsd(m.cost_usd)} · ${m.latency_ms}ms</span>`
                      : ""
                  }
                  <button class="ai-code-copy" data-action="copy-code" data-code="${esc(encodeURIComponent(m.content || ""))}" title="Copy message">Copy</button>
                  ${isLastAssistant ? `<button class="ai-code-copy" data-action="regen-ai-last" title="Regenerate response">↻</button>` : ""}
                </div>
              </div>
              ${
                m.attachments?.length
                  ? `<div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px">${m.attachments.map((a) => `<span class="tag-pill">${uiIcon(a.kind === "db_schema" ? "database" : "file", 10)} ${esc(a.label)}</span>`).join("")}</div>`
                  : ""
              }
              <div class="ai-msg-content">${isUser ? esc(m.content).replace(/\n/g, "<br/>") : renderMarkdown(m.content)}</div>
            </div>
          `;
        })
        .join("")}
      ${
        state.streamingUserText
          ? `<div class="ai-msg user"><div class="ai-msg-meta"><span>You</span></div><div class="ai-msg-content">${esc(state.streamingUserText).replace(/\n/g, "<br/>")}</div></div>`
          : ""
      }
      ${
        state.streamingText || state.chatSending
          ? `<div class="ai-msg assistant" id="ai-streaming-bubble"><div class="ai-msg-meta"><span>Streaming live…</span></div><div class="ai-msg-content" id="ai-streaming-content">${state.streamingText ? renderMarkdown(state.streamingText) : `<span style="color:var(--text-muted)">Thinking…</span>`}</div></div>`
          : ""
      }
    </div>
  `;
}

function renderCompareBody(accounts, accA, accB) {
  const res = state.compareResult;
  const renderPane = (side, acc, modelVal, resultObj) => {
    const ok = resultObj?.ok;
    return `
      <div class="ai-compare-pane">
        <div class="ai-compare-head">
          <div style="display:flex;align-items:center;gap:6px;flex:1;min-width:0">
            <span class="tag-pill" style="font-weight:700">${side.toUpperCase()}</span>
            <select id="cmp-account-${side}" class="form-select" style="height:26px;padding:0 7px;font-size:11px">
              ${accountOptionsHtml(accounts, acc?.id || "")}
            </select>
            <input id="cmp-model-${side}" class="form-input" style="height:26px;padding:0 7px;font-size:11px;font-family:var(--font-mono);width:120px" value="${esc(modelVal || acc?.default_model || "")}" placeholder="model..." />
          </div>
          ${
            ok
              ? `<button class="btn btn-secondary btn-sm" data-action="keep-compare-side" data-side="${side}">Keep ${side.toUpperCase()}</button>`
              : ""
          }
        </div>
        <div class="ai-compare-body">
          ${
            !res
              ? `<div style="color:var(--text-muted);font-size:12px;margin:auto;text-align:center;padding:24px">Send a prompt below to run Target ${side.toUpperCase()} in parallel.</div>`
              : ok
              ? `<div class="ai-msg-content">${renderMarkdown(resultObj.content)}</div>`
              : `<div style="color:var(--red-text);font-size:12px;padding:10px">${esc(resultObj.error || "Request failed")}</div>`
          }
        </div>
        ${
          ok
            ? `<div class="ai-compare-stats">
                <span>${resultObj.latency_ms}ms</span>
                <span>${resultObj.input_tokens} in / ${resultObj.output_tokens} out</span>
                <span>${fmtUsd(resultObj.cost_usd)}</span>
              </div>`
            : ""
        }
      </div>
    `;
  };

  return `
    <div class="ai-compare-grid">
      ${renderPane("a", accA, state.compareModelA, res?.a)}
      ${renderPane("b", accB, state.compareModelB, res?.b)}
    </div>
  `;
}

// ---------------- Sub-View 2: Local Agents ----------------
function renderLocalAgentsSubView() {
  const agents = (state.data?.ai_accounts || []).filter((a) => a.kind === "local_agent");
  if (!agents.length) {
    return `
      <div class="table-card">
        <div class="empty-vault">
          <div class="empty-vault-icon">${uiIcon("cpu", 22)}</div>
          <div class="empty-vault-title">No local AI agents configured yet</div>
          <div class="empty-vault-desc">Start, monitor, inspect logs, and prompt local models or autonomous script agents right from Acme AI Studio.</div>
          <div class="empty-vault-actions" style="flex-wrap:wrap;justify-content:center">
            <button class="btn btn-primary" data-action="open-add-local-agent" data-preset="ollama">${providerIcon("ollama", 14)} Add Ollama</button>
            <button class="btn btn-secondary" data-action="open-add-local-agent" data-preset="lmstudio">${providerIcon("lmstudio", 14)} Add LM Studio</button>
            <button class="btn btn-secondary" data-action="open-add-local-agent" data-preset="llamacpp">${providerIcon("llamacpp", 14)} Add llama.cpp</button>
            <button class="btn btn-secondary" data-action="open-add-local-agent" data-preset="cli_agent">${providerIcon("cli_agent", 14)} Add CLI / Script Agent</button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="cards-grid" style="grid-template-columns:repeat(auto-fill,minmax(310px,1fr))">
      ${agents
        .map((a) => {
          const running = Boolean(a.process_running);
          const dot = running || a.status === "Connected" ? "green" : a.status === "Offline" || a.status === "Error" ? "red" : "gray";
          return `
            <div class="resource-card">
              <div class="resource-card-top">
                <div class="resource-card-head">
                  ${providerIcon(a.provider, 24)}
                  <div style="min-width:0">
                    <div class="resource-card-name">${esc(a.name)}</div>
                    <div class="resource-card-meta">${esc(a.base_url || a.start_command || a.provider)}</div>
                  </div>
                </div>
                <span class="status-cell">
                  <span class="status-dot ${dot}"></span>
                  <span>${running ? `Running` : esc(a.status)}</span>
                </span>
              </div>
              <div class="resource-card-desc">${esc(a.notes || (a.working_dir ? `Workspace: ${a.working_dir}` : `Local ${a.provider} agent`))}</div>
              <div style="display:flex;gap:5px;flex-wrap:wrap">
                ${(a.models || []).slice(0, 4).map((m) => `<span class="tag-pill">${esc(m)}</span>`).join("")}
                ${a.latency_ms ? `<span class="tag-pill">${a.latency_ms}ms</span>` : ""}
              </div>
              <div class="resource-card-footer" style="flex-wrap:wrap">
                <div style="display:flex;gap:5px;flex-wrap:wrap">
                  ${
                    a.start_command
                      ? running
                        ? `<button class="btn btn-danger btn-sm" data-action="stop-agent" data-id="${esc(a.id)}">${uiIcon("stop", 10)} Stop</button>`
                        : `<button class="btn btn-primary btn-sm" data-action="start-agent" data-id="${esc(a.id)}">${uiIcon("play", 10)} Start</button>`
                      : ""
                  }
                  <button class="btn btn-secondary btn-sm" data-action="ping-ai-account" data-id="${esc(a.id)}">${uiIcon("bolt", 11)} Ping</button>
                  <button class="btn btn-secondary btn-sm" data-action="open-agent-logs" data-id="${esc(a.id)}">${uiIcon("terminal", 11)} Logs</button>
                  <button class="btn btn-secondary btn-sm" data-action="prompt-ai-account" data-id="${esc(a.id)}">${uiIcon("chat", 11)} Prompt</button>
                </div>
                <div style="display:flex;gap:2px">
                  <button class="btn-icon" data-action="edit-ai-account" data-id="${esc(a.id)}" title="Edit agent">${uiIcon("pencil", 13)}</button>
                  <button class="btn-icon" data-action="delete-ai-account" data-id="${esc(a.id)}" title="Delete agent">${uiIcon("trash", 13)}</button>
                </div>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

// ---------------- Sub-View 3: Cloud Accounts & Token Budgets ----------------
function renderAccountsSubView() {
  const accounts = (state.data?.ai_accounts || []).filter((a) => a.kind === "cloud_account");
  const clis = state.data?.subscription_clis || [];
  const summary = state.data?.ai_summary || {};
  const logs = state.data?.ai_usage_logs || [];
  const gCls = budgetClass(summary.spend_pct);
  const antigravityDetected = clis.some((c) => c.id === "antigravity" && c.installed);

  const quickConnect = `
    <div class="quick-connect-banner">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div>
          <div style="font-size:13px;font-weight:600;color:#fff">Real Account Login — Embedded Inside the App</div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px">Switch to <strong>Live AI Accounts</strong> to sign into Claude, Google Gemini, AI Studio, or ChatGPT directly inside Acme AI Studio with all your existing chats.</div>
        </div>
        <button class="btn btn-primary btn-sm" data-action="switch-ai-subtab" data-sub="live">${uiIcon("sparkles", 12)} Open Live AI Accounts</button>
      </div>
    </div>
  `;

  const cliBar = `
    <div class="quick-connect-banner">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div>
          <div style="font-size:12.5px;font-weight:600;color:#fff">Official Account CLIs (Native In-App Prompting, No API Key)</div>
          <div style="font-size:10.5px;color:var(--text-muted)">Sign in with your account inside Claude Code, Gemini CLI, Codex, or Copilot to chat directly inside this app without API keys.</div>
        </div>
        <button class="btn btn-secondary btn-sm" data-action="refresh-clis">${uiIcon("refresh", 11)} Re-scan</button>
      </div>
      <div class="cli-status-list">
        ${clis.map((c) => `
          <div class="cli-status-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
              <span style="display:flex;align-items:center;gap:7px;font-size:12px;font-weight:600;color:#eef2fa">${providerIcon(c.id, 17)} ${esc(c.name)}</span>
              <span class="status-cell"><span class="status-dot ${c.installed ? "active" : "expiring"}"></span><span style="font-size:10.5px">${c.installed ? "Installed" : "Missing"}</span></span>
            </div>
            <div style="font-size:10px;color:var(--text-muted)">${esc(c.auth_label)}</div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:2px">
              ${
                c.installed
                  ? `<button class="btn btn-secondary btn-sm" data-action="cli-login" data-cli="${esc(c.id)}">Sign In</button>
                     ${c.id !== "antigravity" ? `<button class="btn btn-primary btn-sm" data-action="open-add-oauth-cli" data-provider="${esc(c.provider)}">Add to Chat</button>` : ""}`
                  : `<button class="btn btn-secondary btn-sm" data-action="copy-install-cmd" data-cmd="${esc(c.install_cmd)}">Copy Install</button>
                     <button class="btn btn-secondary btn-sm" data-action="open-add-oauth-cli" data-provider="${esc(c.provider)}">Configure</button>`
              }
            </div>
          </div>
        `).join("")}
      </div>
    </div>
  `;

  return `
    ${quickConnect}

    ${
      accounts.length
        ? `<div style="margin-bottom:14px">
            <div class="inspector-section-title">Your Connected Accounts (${accounts.length})</div>
            <div class="cards-grid" style="grid-template-columns:repeat(auto-fill,minmax(310px,1fr))">
              ${accounts
                .map((a) => {
                  const am = a.auth_mode || "api_key";
                  const modeBadge =
                    am === "web_account"
                      ? `<span class="mode-pill free">Web Account</span>`
                      : am === "cli_oauth"
                      ? `<span class="mode-pill cli">OAuth CLI</span>`
                      : `<span class="mode-pill key">API Key</span>`;
                  const tokPct = a.monthly_token_limit > 0 ? Math.min(100, (a.tokens_used_month / a.monthly_token_limit) * 100) : 0;
                  const spdPct = a.monthly_budget_usd > 0 ? Math.min(100, (a.spend_usd_month / a.monthly_budget_usd) * 100) : 0;
                  const dot = am === "web_account" || a.status === "Connected" || a.status === "CLI Ready" ? "green" : a.status === "Offline" ? "red" : "gray";
                  return `
                    <div class="resource-card">
                      <div class="resource-card-top">
                        <div class="resource-card-head">
                          ${providerIcon(a.provider, 24)}
                          <div style="min-width:0">
                            <div class="resource-card-name" style="display:flex;align-items:center;gap:6px">${esc(a.name)} ${modeBadge}</div>
                            <div class="resource-card-meta">${esc(a.account_label || a.web_url || a.provider)}</div>
                          </div>
                        </div>
                        <span class="status-cell"><span class="status-dot ${dot}"></span><span>${esc(am === "web_account" ? "Ready" : a.status)}</span></span>
                      </div>

                      ${
                        am === "api_key"
                          ? `<div style="display:flex;flex-direction:column;gap:6px;font-size:11px">
                              <div>
                                <div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-bottom:3px">
                                  <span>Tokens</span><span>${fmtTokens(a.tokens_used_month)}${a.monthly_token_limit ? ` / ${fmtTokens(a.monthly_token_limit)}` : ""}</span>
                                </div>
                                ${a.monthly_token_limit ? `<div class="ai-progress-track"><div class="ai-progress-fill ${budgetClass(tokPct)}" style="width:${tokPct}%"></div></div>` : ""}
                              </div>
                              <div>
                                <div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-bottom:3px">
                                  <span>Spend</span><span>${fmtUsd(a.spend_usd_month)}${a.monthly_budget_usd ? ` / ${fmtUsd(a.monthly_budget_usd)}` : ""}</span>
                                </div>
                                ${a.monthly_budget_usd ? `<div class="ai-progress-track"><div class="ai-progress-fill ${budgetClass(spdPct)}" style="width:${spdPct}%"></div></div>` : ""}
                              </div>
                            </div>`
                          : `<div class="resource-card-desc">${am === "web_account" ? "Uses your real signed-in account window — zero API key or per-token billing required." : "Runs via official account-authenticated CLI — zero API key required."}</div>`
                      }

                      <div class="resource-card-footer">
                        <div style="display:flex;gap:5px;flex-wrap:wrap">
                          ${
                            am === "web_account"
                              ? `<button class="btn btn-primary btn-sm" data-action="launch-web-account" data-id="${esc(a.id)}">${uiIcon("external", 11)} Open Account</button>`
                              : am === "cli_oauth"
                              ? `<button class="btn btn-secondary btn-sm" data-action="cli-login" data-cli="${esc(a.provider)}">Sign In</button>
                                 <button class="btn btn-secondary btn-sm" data-action="ping-ai-account" data-id="${esc(a.id)}">Test</button>`
                              : `<button class="btn btn-secondary btn-sm" data-action="ping-ai-account" data-id="${esc(a.id)}">${uiIcon("bolt", 11)} Test</button>
                                 <button class="btn btn-secondary btn-sm" data-action="reset-ai-usage" data-id="${esc(a.id)}">Reset</button>`
                          }
                          <button class="btn btn-secondary btn-sm" data-action="prompt-ai-account" data-id="${esc(a.id)}">${uiIcon("chat", 11)} Prompt</button>
                        </div>
                        <div style="display:flex;gap:2px">
                          <button class="btn-icon" data-action="edit-ai-account" data-id="${esc(a.id)}" title="Edit account">${uiIcon("pencil", 13)}</button>
                          <button class="btn-icon" data-action="delete-ai-account" data-id="${esc(a.id)}" title="Delete account">${uiIcon("trash", 13)}</button>
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join("")}
            </div>
          </div>`
        : ""
    }

    ${cliBar}

    <div class="kpi-grid" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-bottom:14px">
      <div class="kpi-card">
        <div class="kpi-title">Tokens This Month</div>
        <div class="kpi-value">${fmtTokens(summary.total_tokens)}</div>
        <div class="kpi-label">${summary.token_pct}% of ${fmtTokens(summary.global_token_limit)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Est. API Spend</div>
        <div class="kpi-value">${fmtUsd(summary.total_spend_usd)}</div>
        <div class="kpi-label">Limit: ${fmtUsd(summary.global_budget_usd)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Budget Usage</div>
        <div class="kpi-value">${summary.spend_pct}%</div>
        <div class="ai-progress-track" style="margin-top:6px"><div class="ai-progress-fill ${gCls}" style="width:${Math.min(100, summary.spend_pct)}%"></div></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Optional API Key Mode</div>
        <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn btn-secondary btn-sm" data-action="open-add-api-account">+ Add API Key AI</button>
          <button class="table-footer-link" data-action="edit-global-budget">Edit budget</button>
        </div>
      </div>
    </div>

    ${
      logs.length
        ? `<div style="margin-top:10px">
            <div class="inspector-section-title">Recent Token Usage Ledger</div>
            <div class="table-card">
              <table class="data-table">
                <thead><tr><th>Account</th><th>Model</th><th>Input</th><th>Output</th><th>Cost</th><th>Latency</th><th>Time</th></tr></thead>
                <tbody>
                  ${logs.slice(0, 15).map((l) => `<tr>
                    <td>${esc(l.account_name)}</td>
                    <td style="font-family:var(--font-mono);font-size:11px">${esc(l.model)}</td>
                    <td>${fmtTokens(l.input_tokens)}</td>
                    <td>${fmtTokens(l.output_tokens)}</td>
                    <td>${fmtUsd(l.cost_usd)}</td>
                    <td>${l.latency_ms}ms</td>
                    <td style="color:var(--text-muted)">${esc(l.created_at)}</td>
                  </tr>`).join("")}
                </tbody>
              </table>
            </div>
          </div>`
        : ""
    }
  `;
}

// ---------------- Sub-View 4: Prompt Library & Personas ----------------
function renderPromptsSubView() {
  const prompts = state.data?.ai_prompts || [];
  const cats = ["All", "Coding", "Architecture", "Debugging", "SQL & Data", "Writing", "Custom"];
  const filtered = prompts.filter((p) => {
    if (state.promptCategoryFilter !== "All" && p.category !== state.promptCategoryFilter) return false;
    if (state.promptSearch.trim()) {
      const q = state.promptSearch.trim().toLowerCase();
      return p.name.toLowerCase().includes(q) || (p.description || "").toLowerCase().includes(q) || (p.system_prompt || "").toLowerCase().includes(q);
    }
    return true;
  });

  if (!prompts.length) {
    return `
      <div class="table-card">
        <div class="empty-vault">
          <div class="empty-vault-icon">${uiIcon("book", 22)}</div>
          <div class="empty-vault-title">Your Prompt Library is empty</div>
          <div class="empty-vault-desc">Save reusable coding personas, system prompts, and debugging templates once — then apply them to any Local Agent or Cloud LLM in one click.</div>
          <div class="empty-vault-actions">
            <button class="btn btn-primary" data-action="open-add-prompt">${uiIcon("plus", 13)} Create First Prompt</button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="toolbar-row" style="margin-bottom:10px">
      <div class="filter-input-wrap">
        <span class="filter-input-icon">${uiIcon("search", 13)}</span>
        <input id="ai-prompt-search" class="filter-input" placeholder="Search prompts & personas..." value="${esc(state.promptSearch)}" />
      </div>
    </div>
    <div class="chips-row">
      ${cats.map((c) => `<button class="chip ${state.promptCategoryFilter === c ? "active" : ""}" data-action="filter-prompt-cat" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}
    </div>
    <div class="cards-grid">
      ${filtered
        .map(
          (p) => `
            <div class="resource-card">
              <div class="resource-card-top">
                <div class="resource-card-name">${esc(p.name)}</div>
                <span class="tag-pill">${esc(p.category)}</span>
              </div>
              <div class="resource-card-desc">${esc(p.description || (p.system_prompt || "").slice(0, 110))}</div>
              <div style="display:flex;gap:5px;flex-wrap:wrap">${(p.tags || []).map((t) => `<span class="tag-pill">${esc(t)}</span>`).join("")}</div>
              <div class="resource-card-footer">
                <button class="btn btn-primary btn-sm" data-action="use-prompt-in-chat" data-id="${esc(p.id)}">${uiIcon("chat", 11)} Use in Chat</button>
                <div style="display:flex;gap:2px">
                  <button class="btn-icon" data-action="edit-ai-prompt" data-id="${esc(p.id)}" title="Edit">${uiIcon("pencil", 13)}</button>
                  <button class="btn-icon" data-action="delete-ai-prompt" data-id="${esc(p.id)}" title="Delete">${uiIcon("trash", 13)}</button>
                </div>
              </div>
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

// ---------------- Sub-View 5: AI Projects ----------------
function renderAiProjectsSubView() {
  const projs = state.data?.ai_projects || [];
  const chats = state.data?.ai_chats || [];
  const accounts = state.data?.ai_accounts || [];
  const folders = state.data?.projects || [];

  if (!projs.length) {
    return `
      <div class="table-card">
        <div class="empty-vault">
          <div class="empty-vault-icon">${uiIcon("folderOpen", 22)}</div>
          <div class="empty-vault-title">No AI Projects organized yet</div>
          <div class="empty-vault-desc">Group related chats, shared instructions, a default Local Agent or Claude account, and a linked Project Folder into neat AI Projects.</div>
          <div class="empty-vault-actions">
            <button class="btn btn-primary" data-action="open-add-ai-project">${uiIcon("plus", 13)} Create AI Project</button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="cards-grid">
      ${projs
        .map((p) => {
          const cnt = chats.filter((c) => c.ai_project_id === p.id).length;
          const acc = accounts.find((a) => a.id === p.default_account_id);
          const folder = folders.find((f) => f.id === p.linked_project_id);
          return `
            <div class="resource-card" style="border-top:2px solid ${esc(p.color || "#385282")}">
              <div class="resource-card-top">
                <div class="resource-card-name">${esc(p.name)}</div>
                <span class="tag-pill">${cnt} chat${cnt === 1 ? "" : "s"}</span>
              </div>
              <div class="resource-card-desc">${esc(p.description || "Shared AI project workspace")}</div>
              <div style="display:flex;gap:5px;flex-wrap:wrap">
                ${acc ? `<span class="tag-pill">${esc(acc.name)}</span>` : ""}
                ${folder ? `<span class="tag-pill">${uiIcon("folder", 10)} ${esc(folder.name)}</span>` : ""}
              </div>
              <div class="resource-card-footer">
                <div style="display:flex;gap:6px">
                  <button class="btn btn-primary btn-sm" data-action="open-ai-project-chats" data-id="${esc(p.id)}">Open Chats</button>
                  <button class="btn btn-secondary btn-sm" data-action="new-chat-in-project" data-id="${esc(p.id)}">+ Chat</button>
                </div>
                <div style="display:flex;gap:2px">
                  <button class="btn-icon" data-action="edit-ai-project" data-id="${esc(p.id)}" title="Edit">${uiIcon("pencil", 13)}</button>
                  <button class="btn-icon" data-action="delete-ai-project" data-id="${esc(p.id)}" title="Delete">${uiIcon("trash", 13)}</button>
                </div>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

export const BUILTIN_EMBED_SITES = [
  { id: "claude", name: "Claude", provider: "anthropic", url: "https://claude.ai" },
  { id: "gemini", name: "Google Gemini", provider: "google", url: "https://gemini.google.com" },
  { id: "aistudio", name: "AI Studio", provider: "aistudio", url: "https://aistudio.google.com" },
  { id: "chatgpt", name: "ChatGPT", provider: "openai", url: "https://chatgpt.com" },
  { id: "perplexity", name: "Perplexity", provider: "perplexity", url: "https://www.perplexity.ai" },
];

export function getEmbedSites() {
  const custom = (state.data?.ai_accounts || [])
    .filter((a) => a.kind === "embedded_web" && a.web_url)
    .map((a) => ({ id: a.id, name: a.name, provider: a.provider || "custom", url: a.web_url, custom: true }));
  return [...BUILTIN_EMBED_SITES, ...custom];
}

function statusDotClass(snap) {
  if (!snap) return "loading";
  if (snap.authStatus === "ready") return "ready";
  if (snap.authStatus === "needs_login" || snap.authStatus === "needs_verification") return "login";
  return "loading";
}

function fmtApproxTokens(str) {
  const n = Math.ceil((str || "").length / 4);
  return n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);
}

export function renderLiveHistoryHtml(snap, site) {
  const q = (state.liveChatSearch || "").trim().toLowerCase();
  const chats = (snap?.chats || []).filter((c) => !q || c.title.toLowerCase().includes(q));
  if (!snap || snap.authStatus === "loading") {
    return `<div class="live-rail-empty">Starting ${esc(site.name)} in background…</div>`;
  }
  if (snap.authStatus === "needs_login" || snap.authStatus === "needs_verification") {
    return `<div class="live-rail-empty">Sign in via <strong>Live Page</strong> to load your ${esc(site.name)} chat history.</div>`;
  }
  if (!chats.length) {
    return `<div class="live-rail-empty">${q ? "No matching chats." : "No chats detected yet.<br/>Try <strong>Sync</strong> or start a <strong>New Chat</strong>."}</div>`;
  }
  return chats
    .map(
      (c) => `
        <button class="ai-chat-item live-chat-btn ${c.active ? "active" : ""}" data-action="live-open-chat" data-url="${esc(c.url || "")}" data-index="${esc(c.index)}" data-title="${esc(c.title)}">
          <div class="ai-chat-item-top">
            <span style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">
              ${providerIcon(site.provider, 13)}
              <span class="ai-chat-item-title">${esc(c.title)}</span>
            </span>
          </div>
        </button>
      `
    )
    .join("");
}

export function renderLiveMessagesHtml(snap, site) {
  if (!snap || snap.authStatus === "loading") {
    return `
      <div class="empty-vault" style="margin:auto">
        <div class="empty-vault-icon">${providerIcon(site.provider, 22)}</div>
        <div class="empty-vault-title">Connecting to ${esc(site.name)} in background…</div>
        <div class="empty-vault-desc">Your real account runs silently in the background desktop session and syncs directly into this obsidian UI.</div>
        <div class="empty-vault-actions">
          <button class="btn btn-secondary btn-sm" data-action="set-live-view-mode" data-mode="live">Open Live Page</button>
        </div>
      </div>
    `;
  }
  if (snap.authStatus === "needs_login" || snap.authStatus === "needs_verification") {
    const isVerify = snap.authStatus === "needs_verification";
    return `
      <div class="live-auth-gate">
        <div class="empty-vault-icon">${providerIcon(site.provider, 24)}</div>
        <div class="empty-vault-title">${isVerify ? `Verification required for ${esc(site.name)}` : `Sign in to ${esc(site.name)}`}</div>
        <div class="empty-vault-desc">
          ${
            isVerify
              ? `${esc(site.name)} is showing a browser check. Open Live Page to complete it directly — once cleared, Studio UI syncs automatically.`
              : `Sign in once inside <strong>Live Page</strong> (Google Sign-In / email / SSO supported). Your session stays saved persistently and all chats appear right here in Studio UI.`
          }
        </div>
        <div class="empty-vault-actions">
          <button class="btn btn-primary" data-action="set-live-view-mode" data-mode="live">
            ${uiIcon("lock", 13)} ${isVerify ? "Open Live Page to Verify" : "Open Live Page to Sign In"}
          </button>
          <button class="btn btn-secondary" data-action="live-sync">${uiIcon("refresh", 12)} Re-check</button>
        </div>
      </div>
    `;
  }

  const msgs = snap.messages || [];
  if (!msgs.length) {
    return `
      <div class="empty-vault" style="margin:auto">
        <div class="empty-vault-icon">${providerIcon(site.provider, 22)}</div>
        <div class="empty-vault-title">Start a new ${esc(site.name)} conversation</div>
        <div class="empty-vault-desc">Type below or attach a local project file, database schema, or persona — Acme AI Studio sends it straight to your signed-in ${esc(site.name)} background session.</div>
      </div>
    `;
  }

  const items = msgs
    .map((m) => {
      const isUser = m.role === "user";
      return `
        <div class="ai-msg ${isUser ? "user" : "assistant"}">
          <div class="ai-msg-meta">
            <span>${isUser ? "You" : `${esc(site.name)}${snap.modelLabel ? ` · <code>${esc(snap.modelLabel)}</code>` : ""}`}</span>
          </div>
          <div class="ai-msg-content">${isUser ? esc(m.text).replace(/\n/g, "<br/>") : renderMarkdown(m.text)}</div>
        </div>
      `;
    })
    .join("");

  const streamingBar = snap.streaming
    ? `<div class="live-streaming-pill"><span class="live-pulse-dot"></span><span>${esc(site.name)} is generating…</span></div>`
    : "";

  return `${items}${streamingBar}`;
}

function renderLiveAccountsSubView() {
  const sites = getEmbedSites();
  const active = sites.find((s) => s.id === state.activeEmbedId) || sites[0];
  const isElectron = Boolean(window.acmeDesktop?.supportsEmbeddedViews);
  const supportsBridge = Boolean(window.acmeDesktop?.supportsStudioBridge);
  const viewMode = isElectron && supportsBridge ? state.liveViewMode || "studio" : "live";
  const snap = state.liveSnapshots?.[active.id] || null;
  const es = state.embedState?.[active.id] || {};
  const prompts = state.data?.ai_prompts || [];

  const activeChatTitle =
    snap?.chats?.find((c) => c.active)?.title ||
    (snap?.authStatus === "needs_login"
      ? "Sign in required"
      : snap?.authStatus === "needs_verification"
      ? "Verification required"
      : `${active.name} Studio`);

  const draftLen = (state.liveDraftPrompt || "") + state.liveAttachments.map((a) => a.content || "").join("");

  return `
    <div class="embed-shell ${viewMode === "studio" ? "studio-mode" : ""}">
      <div class="embed-tabs-bar">
        ${sites
          .map((s) => {
            const dotCls = statusDotClass(state.liveSnapshots?.[s.id]);
            return `<button class="embed-provider-tab ${s.id === active.id ? "active" : ""}" data-action="select-embed" data-id="${esc(s.id)}">
              <span id="live-dot-${esc(s.id)}" class="live-status-dot ${dotCls}"></span>
              ${providerIcon(s.provider, 15)}
              <span>${esc(s.name)}</span>
              ${s.custom ? `<span data-action="delete-ai-account" data-id="${esc(s.id)}" title="Remove tab" style="opacity:0.6;margin-left:2px;display:flex">${uiIcon("x", 11)}</span>` : ""}
            </button>`;
          })
          .join("")}

        <div style="margin-left:auto;display:flex;align-items:center;gap:6px">
          ${
            isElectron && supportsBridge
              ? `<div class="segmented-group embed-mode-toggle">
                  <button class="seg-btn ${viewMode === "studio" ? "active" : ""}" data-action="set-live-view-mode" data-mode="studio">${uiIcon("sparkles", 11)} Studio UI</button>
                  <button class="seg-btn ${viewMode === "live" ? "active" : ""}" data-action="set-live-view-mode" data-mode="live">${uiIcon("globe", 11)} Live Page</button>
                </div>`
              : ""
          }
          <button class="embed-provider-tab" data-action="open-add-web-ai">
            ${uiIcon("plus", 12)} <span>Add Site</span>
          </button>
        </div>
      </div>

      ${
        isElectron && supportsBridge && viewMode === "studio"
          ? `<div class="live-studio-shell">
              <aside id="live-chat-rail" class="live-studio-rail">
                <div style="display:flex;gap:6px">
                  <button class="btn btn-primary" style="flex:1" data-action="live-new-chat">
                    ${uiIcon("plus", 13)} New Chat
                  </button>
                  <button class="btn btn-secondary btn-sm" style="height:30px;padding:0 8px" data-action="live-sync" title="Sync chats & messages">
                    ${uiIcon("refresh", 13)}
                  </button>
                </div>

                <input id="live-chat-search" class="filter-input" style="height:28px;padding-left:9px;font-size:11px" placeholder="Filter ${esc(active.name)} chats..." value="${esc(state.liveChatSearch || "")}" />

                <div id="live-chat-list" class="ai-chat-list">
                  ${renderLiveHistoryHtml(snap, active)}
                </div>

                <div class="live-rail-footer">
                  <span class="live-status-dot ${statusDotClass(snap)}"></span>
                  <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                    ${snap?.authStatus === "ready" ? "Background synced" : snap?.authStatus === "needs_login" ? "Needs sign-in" : snap?.authStatus === "needs_verification" ? "Needs verify" : "Running in bg"}
                  </span>
                  <button class="inspector-empty-link" style="font-size:10.5px" data-action="set-live-view-mode" data-mode="live">Live Page</button>
                </div>
              </aside>

              <section class="live-studio-main">
                <div class="live-studio-header">
                  <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">
                    ${providerIcon(active.provider, 16)}
                    <span id="live-header-title" class="live-header-title">${esc(activeChatTitle)}</span>
                    <span id="live-model-badge" class="tag-pill" style="${snap?.modelLabel ? "" : "display:none"}">${esc(snap?.modelLabel || "")}</span>
                  </div>

                  <div style="display:flex;align-items:center;gap:5px;flex-shrink:0">
                    <button class="btn btn-secondary btn-sm" data-action="live-sync" title="Refresh from background session">${uiIcon("refresh", 11)} Sync</button>
                    <button class="btn btn-secondary btn-sm" data-action="embed-sleep" title="Unload inactive background page to free RAM">Sleep</button>
                    <button class="btn btn-secondary btn-sm" data-action="live-export-md" title="Export current chat as Markdown">.md</button>
                    <button class="btn btn-secondary btn-sm" data-action="toggle-inspector-quick" title="Expand chat canvas">${uiIcon("columns", 11)} Wide</button>
                    <button class="btn btn-secondary btn-sm" data-action="set-live-view-mode" data-mode="live" title="Open the underlying web page">Live Page</button>
                    <button class="btn btn-secondary btn-sm" data-action="embed-clear-session" title="Clear session cookies to switch accounts">Sign Out</button>
                  </div>
                </div>

                <div id="live-messages-feed" class="ai-messages-feed">
                  ${renderLiveMessagesHtml(snap, active)}
                </div>

                <div class="ai-composer">
                  <div class="ai-composer-tools">
                    <button class="btn btn-secondary btn-sm" data-action="live-attach-file">${uiIcon("paperclip", 11)} Attach File</button>
                    <button class="btn btn-secondary btn-sm" data-action="live-attach-db">${uiIcon("database", 11)} Attach DB Schema</button>
                    ${
                      prompts.length
                        ? `<select id="live-persona-select" class="form-select" style="width:auto;max-width:145px;height:25px;padding:0 7px;font-size:10.5px">
                            <option value="">Persona…</option>
                            ${prompts.map((p) => `<option value="${esc(p.id)}" ${state.livePersonaId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
                          </select>`
                        : ""
                    }
                    ${state.liveAttachments
                      .map(
                        (a, idx) => `<span class="ai-attach-chip">
                          ${uiIcon(a.kind === "db_schema" ? "database" : "file", 11)}
                          <span>${esc(a.label)}</span>
                          <button data-action="live-remove-attachment" data-idx="${idx}" title="Remove attachment">${uiIcon("x", 10)}</button>
                        </span>`
                      )
                      .join("")}
                    <span class="ai-token-est" id="live-token-est">~${fmtApproxTokens(draftLen)} in tok</span>
                  </div>

                  <div class="ai-composer-row">
                    <textarea
                      id="live-prompt-input"
                      class="ai-prompt-textarea"
                      placeholder="Prompt ${esc(active.name)} right from Acme AI Studio (Ctrl+Enter to send)..."
                    >${esc(state.liveDraftPrompt || "")}</textarea>
                    <div id="live-send-wrap">
                      ${
                        snap?.streaming
                          ? `<button id="live-send-btn" class="btn btn-secondary ai-send-btn" data-action="live-stop-gen">${uiIcon("stop", 12)} Stop</button>`
                          : `<button id="live-send-btn" class="btn btn-primary ai-send-btn" data-action="live-send-prompt" ${state.liveSending ? "disabled" : ""}>${state.liveSending ? "Sending…" : `${uiIcon("send", 13)} Send`}</button>`
                      }
                    </div>
                  </div>
                </div>
              </section>
            </div>`
          : `<div class="embed-toolbar">
              <div style="display:flex;align-items:center;gap:4px;flex:1;min-width:0">
                ${
                  isElectron && supportsBridge
                    ? `<button class="btn btn-primary btn-sm" data-action="set-live-view-mode" data-mode="studio">${uiIcon("sparkles", 11)} Back to Studio UI</button>`
                    : ""
                }
                <button class="btn-icon" data-action="embed-nav" data-nav="back" title="Back">←</button>
                <button class="btn-icon" data-action="embed-nav" data-nav="forward" title="Forward">→</button>
                <button class="btn-icon" data-action="embed-nav" data-nav="reload" title="Reload">${uiIcon("refresh", 13)}</button>
                <div class="embed-url-pill" title="${esc(es.url || active.url)}">
                  ${es.loading ? `<span style="color:var(--green-text)">●</span>` : `<span style="color:var(--text-subtle)">${uiIcon("lock", 10)}</span>`}
                  <span>${esc(es.url || active.url)}</span>
                </div>
              </div>

              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                <button class="btn btn-secondary btn-sm" data-action="embed-copy-file" title="Copy a file from your project folder to paste in chat">${uiIcon("paperclip", 11)} Copy File</button>
                <button class="btn btn-secondary btn-sm" data-action="embed-copy-db" title="Copy a database schema to paste in chat">${uiIcon("database", 11)} Copy DB Schema</button>
                ${
                  prompts.length
                    ? `<select id="embed-persona-select" class="form-select" style="width:auto;max-width:130px;height:25px;padding:0 6px;font-size:10.5px">
                        <option value="">Copy Persona…</option>
                        ${prompts.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}
                      </select>`
                    : ""
                }
                <button class="btn btn-secondary btn-sm" data-action="toggle-inspector-quick" title="Expand chat canvas">${uiIcon("columns", 11)} Wide</button>
                <button class="btn btn-secondary btn-sm" data-action="embed-clear-session" title="Clear session cookies to switch accounts">Sign Out</button>
              </div>
            </div>

            <div id="ai-embed-stage" class="embed-stage">
              ${
                isElectron
                  ? `<div style="font-size:12px;color:var(--text-muted)">Loading ${esc(active.name)} directly inside Acme AI Studio…</div>`
                  : `<div class="embed-browser-fallback">
                      <div class="empty-vault-icon">${providerIcon(active.provider, 24)}</div>
                      <div class="empty-vault-title">Log into real ${esc(active.name)} inside the Desktop App</div>
                      <div class="empty-vault-desc">
                        Standard browsers block embedding <code>claude.ai</code> and <code>gemini.google.com</code> via <code>X-Frame-Options: DENY</code>.
                        Running Acme AI Studio in <strong>Electron Desktop mode</strong> runs the signed-in site silently in the background and renders all of your chats natively in this obsidian Studio UI.
                      </div>
                      <div class="embed-cmd-box">
                        <span>Launch-Desktop-Electron.bat</span>
                        <button class="btn btn-secondary btn-sm" data-action="copy-electron-cmd" data-cmd="cd electron && npm install && npm start">Copy CLI Cmd</button>
                      </div>
                      <div style="font-size:11px;color:var(--text-muted)">
                        Requires <strong>Node.js 18+</strong> once (from <code>nodejs.org</code>). On macOS/Linux run <code>./Launch-Desktop-Electron.command</code> or <code>./Launch-Desktop-Electron.sh</code>.
                      </div>
                    </div>`
              }
            </div>`
      }
    </div>
  `;
}

export function renderAiHubView() {
  const sub = state.aiSubTab || "live";
  const summary = state.data?.ai_summary || {};
  const ctaMap = {
    live: ["open-add-web-ai", "plus", "Add AI Site"],
    chat: ["new-ai-chat", "plus", "New Chat"],
    agents: ["open-add-local-agent", "plus", "Add Local Agent"],
    accounts: ["open-add-api-account", "plus", "Add API Key AI"],
    prompts: ["open-add-prompt", "plus", "New Prompt"],
    projects: ["open-add-ai-project", "plus", "New AI Project"],
  };
  const [ctaAction, ctaIcon, ctaLabel] = ctaMap[sub] || ctaMap.live;

  const body =
    sub === "live"
      ? renderLiveAccountsSubView()
      : sub === "agents"
      ? renderLocalAgentsSubView()
      : sub === "accounts"
      ? renderAccountsSubView()
      : sub === "prompts"
      ? renderPromptsSubView()
      : sub === "projects"
      ? renderAiProjectsSubView()
      : renderChatSubView();

  return `
    <div class="section-page-header" style="margin-bottom:10px">
      <div>
        <div class="section-page-title">AI Hub &amp; Agents</div>
        <div class="section-page-subtitle">Real embedded Claude, Gemini &amp; ChatGPT accounts, local AI agents, side-by-side compare, and token budgets</div>
      </div>
      <div class="toolbar-actions">
        <button class="btn btn-secondary" data-action="sync-vault-keys-to-ai" title="Auto-link API keys from your vault">${uiIcon("key", 12)} Sync Keys</button>
        <button class="btn btn-secondary" data-action="open-popout-mini-ai" title="Detach floating Mini AI window (${hasFeature("floating_windows") ? "PRO" : "Locked: PRO"})">${uiIcon("external", 12)} Pop-Out</button>
        <button class="btn btn-primary" data-action="${ctaAction}">${uiIcon(ctaIcon, 13)} <span>${ctaLabel}</span></button>
      </div>
    </div>

    <div class="ai-subnav">
      <button class="ai-subtab ${sub === "live" ? "active" : ""}" data-action="switch-ai-subtab" data-sub="live">${uiIcon("sparkles", 13)} Live AI Accounts</button>
      <button class="ai-subtab ${sub === "chat" ? "active" : ""}" data-action="switch-ai-subtab" data-sub="chat">${uiIcon("chat", 13)} API &amp; Local Chat</button>
      <button class="ai-subtab ${sub === "agents" ? "active" : ""}" data-action="switch-ai-subtab" data-sub="agents">${uiIcon("cpu", 13)} Local Agents ${hasFeature("manage_local_agents") ? `<span class="tab-badge">${summary.local_agents || 0}</span>` : `<span class="key-type-badge" style="margin-left:3px">PLUS</span>`}</button>
      <button class="ai-subtab ${sub === "accounts" ? "active" : ""}" data-action="switch-ai-subtab" data-sub="accounts">${uiIcon("key", 13)} API &amp; Tokens <span class="tab-badge">${summary.cloud_accounts || 0}</span></button>
      <button class="ai-subtab ${sub === "prompts" ? "active" : ""}" data-action="switch-ai-subtab" data-sub="prompts">${uiIcon("book", 13)} Prompt Library <span class="tab-badge">${summary.total_prompts || 0}</span></button>
      <button class="ai-subtab ${sub === "projects" ? "active" : ""}" data-action="switch-ai-subtab" data-sub="projects">${uiIcon("folder", 13)} AI Projects</button>
    </div>

    ${body}
  `;
}
