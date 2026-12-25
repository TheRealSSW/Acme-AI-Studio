// Acme AI Studio v2.0.0 — Detached Floating Pop-out Windows
// Modes: ?mode=spotlight | ?mode=mini-ai | ?mode=popout-db&db=<id> | ?mode=popout-logs&id=<id>

import { api } from "../api.js";
import { providerIcon, uiIcon } from "../icons.js";
import { copyToClipboard, esc, state, toast } from "../state.js";
import { renderMarkdown } from "./aiHub.js";

export function renderSpotlightMode() {
  const keys = state.data?.api_keys || [];
  const pws = state.data?.passwords || [];
  const q = (state.searchQuery || "").trim().toLowerCase();
  const filteredKeys = q
    ? keys.filter(
        (k) =>
          k.name.toLowerCase().includes(q) ||
          k.provider.toLowerCase().includes(q) ||
          k.environment.toLowerCase().includes(q) ||
          (k.tags || []).some((t) => t.toLowerCase().includes(q))
      )
    : keys.slice(0, 8);
  const filteredPws = q
    ? pws.filter(
        (p) =>
          (p.title || "").toLowerCase().includes(q) ||
          (p.username || "").toLowerCase().includes(q) ||
          (p.domain || "").toLowerCase().includes(q)
      )
    : pws.slice(0, 6);

  const combined = [
    ...filteredKeys.map((k) => ({ kind: "key", item: k })),
    ...filteredPws.map((p) => ({ kind: "pw", item: p })),
  ];

  return `
    <div class="spotlight-shell">
      <div class="spotlight-head">
        ${uiIcon("search", 15)}
        <input id="spotlight-search" class="spotlight-input" placeholder="Quick-copy any API key, PAT, or password… (Enter to copy, Esc to hide)" value="${esc(state.searchQuery || "")}" autofocus />
        <button class="btn-icon" data-action="close-popout-self" title="Hide Spotlight">${uiIcon("x", 14)}</button>
      </div>
      <div class="spotlight-list">
        ${
          combined.length
            ? combined
                .map(({ kind, item }, idx) =>
                  kind === "key"
                    ? `<button class="spotlight-row ${idx === 0 ? "first" : ""}" data-action="spotlight-copy-key" data-id="${esc(item.id)}">
                        <div style="display:flex;align-items:center;gap:10px;min-width:0">
                          ${providerIcon(item.provider, 18)}
                          <div style="text-align:left;min-width:0">
                            <div style="font-weight:600;color:#eef2fa;font-size:13px">${esc(item.name)}</div>
                            <div style="font-size:11px;color:var(--text-muted)">Key · ${esc(item.environment)} · <code>${esc(item.key_preview)}</code></div>
                          </div>
                        </div>
                        <span class="tag-pill">Copy</span>
                      </button>`
                    : `<button class="spotlight-row ${idx === 0 ? "first" : ""}" data-action="spotlight-copy-pw" data-id="${esc(item.id)}">
                        <div style="display:flex;align-items:center;gap:10px;min-width:0">
                          ${uiIcon("lock", 16)}
                          <div style="text-align:left;min-width:0">
                            <div style="font-weight:600;color:#eef2fa;font-size:13px">${esc(item.title)}</div>
                            <div style="font-size:11px;color:var(--text-muted)">Password · ${esc(item.username || item.domain || item.category || "Login")}</div>
                          </div>
                        </div>
                        <span class="tag-pill">Copy</span>
                      </button>`
                )
                .join("")
            : `<div style="padding:28px;text-align:center;font-size:12px;color:var(--text-muted)">No matching keys or passwords found.</div>`
        }
      </div>
      <div class="spotlight-foot">
        <span>Clipboard auto-clears after ${esc(state.data?.settings?.clipboard_clear_seconds || 20)}s</span>
        <span>Ctrl+Shift+Space</span>
      </div>
    </div>
  `;
}

export function renderMiniAiMode() {
  const accounts = state.data?.ai_accounts || [];
  const activeAccId = state.activeAccountId || accounts[0]?.id || "";
  const msgs = state.chatMessages || [];

  return `
    <div class="mini-ai-shell">
      <div class="mini-ai-head">
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          ${uiIcon("sparkles", 14)}
          <span style="font-weight:600;color:#eef2fa;font-size:13px">Mini AI Assistant</span>
        </div>
        <select id="ai-active-account" class="form-select" style="width:170px;height:26px;padding:0 6px;font-size:11px">
          ${accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === activeAccId ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
        </select>
      </div>
      <div class="mini-ai-feed" id="ai-messages-feed">
        ${
          msgs.length
            ? msgs
                .map(
                  (m) => `<div class="ai-msg ${m.role === "user" ? "user" : "assistant"}" style="max-width:94%">
                    <div class="ai-msg-body">${renderMarkdown(m.content)}</div>
                  </div>`
                )
                .join("")
            : `<div style="padding:24px;text-align:center;font-size:12px;color:var(--text-muted)">Ask anything while you code — replies stream live.</div>`
        }
        ${
          state.streamingText
            ? `<div class="ai-msg assistant" style="max-width:94%"><div class="ai-msg-body">${renderMarkdown(state.streamingText)}</div></div>`
            : ""
        }
      </div>
      <div class="mini-ai-composer">
        <textarea id="ai-prompt-input" class="ai-prompt-textarea" style="min-height:46px" placeholder="Ask AI… (Ctrl+Enter)">${esc(state.draftPrompt || "")}</textarea>
        <button class="btn btn-primary btn-sm" data-action="send-ai-prompt" ${state.chatSending ? "disabled" : ""}>${state.chatSending ? "…" : uiIcon("send", 13)}</button>
      </div>
    </div>
  `;
}

export async function mountPopoutLogs(accountId) {
  const root = document.getElementById("app");
  const refreshLogs = async () => {
    try {
      const res = await api.getAiAgentLogs(accountId);
      const pre = document.getElementById("popout-logs-pre");
      if (pre) pre.textContent = (res.logs || []).join("\n") || "No logs yet.";
    } catch {}
  };
  root.innerHTML = `
    <div style="padding:14px;height:100vh;display:flex;flex-direction:column;gap:10px;background:var(--bg-canvas)">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <strong style="color:#eef2fa">Live Local Agent Logs</strong>
        <button class="btn btn-secondary btn-sm" id="popout-logs-refresh">Refresh</button>
      </div>
      <pre id="popout-logs-pre" class="pg-response-pre" style="flex:1;margin:0">Loading logs…</pre>
    </div>
  `;
  document.getElementById("popout-logs-refresh")?.addEventListener("click", refreshLogs);
  await refreshLogs();
  setInterval(refreshLogs, 2500);
}

export async function handleSpotlightCopy(keyId) {
  try {
    const res = await api.revealKey(keyId);
    const clearSecs = Number(state.data?.settings?.clipboard_clear_seconds || 20);
    if (window.acmeDesktop?.copySecret) {
      await window.acmeDesktop.copySecret({ text: res.secret, clearSeconds: clearSecs });
      toast(`Copied "${res.name}" (auto-clears in ${clearSecs}s)`);
    } else {
      await copyToClipboard(res.secret, `Copied "${res.name}"`);
    }
    setTimeout(() => window.acmeDesktop?.closeSelf?.(), 220);
  } catch (err) {
    toast(err.message, "error");
  }
}
