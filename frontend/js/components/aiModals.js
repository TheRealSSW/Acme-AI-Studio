// Acme AI Studio — AI Hub Modals (Zero-API-Key Web Accounts, Official OAuth CLIs, Local Agents, API Key Mode, Prompts, Context, Logs, Budget)

import { api } from "../api.js";
import { providerIcon, uiIcon } from "../icons.js";
import { copyToClipboard, esc, state, toast } from "../state.js";
import { closeModal } from "./modals.js";

function mountModal({ title, bodyHtml, footerHtml, wide = false, onMount }) {
  window.acmeDesktop?.embedHide();
  const root = document.getElementById("modal-root");
  if (!root) return;
  root.innerHTML = `
    <div class="modal-backdrop" id="active-modal-backdrop">
      <div class="modal-panel ${wide ? "wide" : ""}">
        <div class="modal-header">
          <div class="modal-title">${esc(title)}</div>
          <button class="btn-icon" id="modal-close-x" title="Close">${uiIcon("x", 16)}</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ""}
      </div>
    </div>
  `;
  document.getElementById("modal-close-x")?.addEventListener("click", closeModal);
  document.getElementById("active-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "active-modal-backdrop") closeModal();
  });
  if (onMount) onMount(root);
}

const LOCAL_PRESETS = {
  ollama: { name: "Ollama Local", base_url: "http://127.0.0.1:11434", default_model: "llama3.2", start_command: "ollama serve" },
  lmstudio: { name: "LM Studio Local", base_url: "http://127.0.0.1:1234/v1", default_model: "", start_command: "" },
  llamacpp: { name: "llama.cpp Server", base_url: "http://127.0.0.1:8080/v1", default_model: "local-model", start_command: "" },
  cli_agent: { name: "Custom CLI Agent", base_url: "", default_model: "cli-agent", start_command: "python agent.py" },
};

const WEB_PRESETS = {
  anthropic: { name: "Claude Account", web_url: "https://claude.ai", default_model: "claude-sonnet-4-5" },
  google: { name: "Google Gemini Account", web_url: "https://gemini.google.com", default_model: "gemini-2.5-pro" },
  antigravity: { name: "Google Antigravity", web_url: "", default_model: "antigravity-agent" },
  aistudio: { name: "Google AI Studio Account", web_url: "https://aistudio.google.com", default_model: "gemini-2.5-pro" },
  openai: { name: "ChatGPT Account", web_url: "https://chatgpt.com", default_model: "gpt-4o" },
  perplexity: { name: "Perplexity Account", web_url: "https://www.perplexity.ai", default_model: "sonar-pro" },
};

const CLI_PRESETS = {
  anthropic: { name: "Claude Code (Account)", cli_id: "claude_code", default_model: "claude-sonnet-4-5", models: "claude-sonnet-4-5, claude-opus-4-1, claude-3-5-haiku" },
  google: { name: "Google Gemini CLI (Account)", cli_id: "gemini_cli", default_model: "gemini-2.5-pro", models: "gemini-2.5-pro, gemini-2.5-flash" },
  openai: { name: "OpenAI Codex CLI (Account)", cli_id: "codex_cli", default_model: "o4-mini", models: "o4-mini, gpt-4.1, gpt-4o" },
  github: { name: "GitHub Copilot CLI (Account)", cli_id: "gh_copilot", default_model: "copilot-cli", models: "copilot-cli" },
};

const API_PRESETS = {
  anthropic: { name: "Claude API", base_url: "https://api.anthropic.com", default_model: "claude-3-5-sonnet-20241022", models: "claude-3-7-sonnet-20250219, claude-3-5-sonnet-20241022, claude-3-5-haiku-20241022" },
  openai: { name: "OpenAI API", base_url: "https://api.openai.com/v1", default_model: "gpt-4o", models: "gpt-4o, gpt-4o-mini, gpt-4.1, o3-mini" },
  google: { name: "Google Gemini API", base_url: "https://generativelanguage.googleapis.com", default_model: "gemini-2.0-flash", models: "gemini-2.5-pro, gemini-2.5-flash, gemini-2.0-flash" },
  openrouter: { name: "OpenRouter", base_url: "https://openrouter.ai/api/v1", default_model: "anthropic/claude-3.5-sonnet", models: "anthropic/claude-3.5-sonnet, openai/gpt-4o-mini, deepseek/deepseek-chat" },
  groq: { name: "Groq Cloud", base_url: "https://api.groq.com/openai/v1", default_model: "llama-3.3-70b-versatile", models: "llama-3.3-70b-versatile, mixtral-8x7b-32768" },
  deepseek: { name: "DeepSeek", base_url: "https://api.deepseek.com/v1", default_model: "deepseek-chat", models: "deepseek-chat, deepseek-reasoner" },
  custom: { name: "Custom OpenAI-Compat", base_url: "https://api.example.com/v1", default_model: "", models: "" },
};

export function openAiAccountModal(kind, existing, preset, onSaved, forcedAuthMode = null) {
  const isEdit = Boolean(existing);
  const actualKind = existing ? existing.kind : kind;
  const isLocal = actualKind === "local_agent";
  let authMode = isLocal ? "api_key" : (existing?.auth_mode || forcedAuthMode || "web_account");
  const initialProv = existing?.provider || preset || (isLocal ? "ollama" : "anthropic");
  const vaultKeys = (state.data?.api_keys || []).filter((k) => k.status !== "Expired");
  const clis = state.data?.subscription_clis || [];

  const getDefaults = () => {
    if (isLocal) return LOCAL_PRESETS[initialProv] || {};
    if (authMode === "web_account") return WEB_PRESETS[initialProv] || WEB_PRESETS.anthropic;
    if (authMode === "cli_oauth") return CLI_PRESETS[initialProv] || CLI_PRESETS.anthropic;
    return API_PRESETS[initialProv] || API_PRESETS.anthropic;
  };
  const def = getDefaults();

  const a = existing || {
    name: def.name || "",
    provider: initialProv,
    auth_mode: authMode,
    web_url: def.web_url || "",
    account_label: "",
    base_url: def.base_url || "",
    api_key_id: "",
    default_model: def.default_model || "",
    models: def.models ? def.models.split(",").map((x) => x.trim()).filter(Boolean) : [],
    start_command: def.start_command || "",
    working_dir: "",
    system_prompt: "",
    monthly_token_limit: 0,
    monthly_budget_usd: 0,
    notes: "",
  };

  const renderFormFields = () => {
    if (isLocal) {
      return `
        <form id="ai-acc-form" class="form-grid">
          <div class="form-field">
            <label class="form-label">Display Name</label>
            <input name="name" class="form-input" value="${esc(a.name)}" placeholder="Ollama Local" required />
          </div>
          <div class="form-field">
            <label class="form-label">Runtime / Engine</label>
            <select name="provider" id="ai-acc-provider" class="form-select">
              ${[["ollama", "Ollama"], ["lmstudio", "LM Studio"], ["llamacpp", "llama.cpp"], ["cli_agent", "CLI / Python Script Agent"]]
                .map(([v, l]) => `<option value="${v}" ${a.provider === v ? "selected" : ""}>${l}</option>`).join("")}
            </select>
          </div>
          <div class="form-field full">
            <label class="form-label">Start Command (for Start/Stop &amp; CLI prompt runner)</label>
            <input name="start_command" id="ai-acc-cmd" class="form-input" style="font-family:var(--font-mono)" value="${esc(a.start_command || "")}" placeholder="ollama serve  OR  python agent.py" />
          </div>
          <div class="form-field full">
            <label class="form-label">Working Directory (optional)</label>
            <div class="input-with-btn">
              <input name="working_dir" id="ai-acc-cwd" class="form-input" style="font-family:var(--font-mono)" value="${esc(a.working_dir || "")}" placeholder="C:\\Projects\\my-agent" />
              <button type="button" class="btn btn-secondary" id="ai-pick-cwd">Browse…</button>
            </div>
          </div>
          <div class="form-field full">
            <label class="form-label">API Base URL (leave blank for CLI agents)</label>
            <input name="base_url" id="ai-acc-url" class="form-input" style="font-family:var(--font-mono)" value="${esc(a.base_url || "")}" />
          </div>
          <div class="form-field">
            <label class="form-label">Default Model</label>
            <input name="default_model" id="ai-acc-model" class="form-input" style="font-family:var(--font-mono)" value="${esc(a.default_model || "")}" />
          </div>
          <div class="form-field">
            <label class="form-label">Models List (comma separated)</label>
            <input name="models" id="ai-acc-models" class="form-input" style="font-family:var(--font-mono)" value="${esc((a.models || []).join(", "))}" />
          </div>
          <div class="form-field full">
            <label class="form-label">Default System Prompt (optional)</label>
            <textarea name="system_prompt" class="form-textarea" style="font-family:var(--font-sans);min-height:56px">${esc(a.system_prompt || "")}</textarea>
          </div>
        </form>
      `;
    }

    const modeSelector = `
      <div class="auth-mode-grid">
        <button type="button" class="auth-mode-card ${authMode === "web_account" ? "active" : ""}" data-pick-mode="web_account">
          <span class="auth-mode-title">Account Login (Web)</span>
          <span class="auth-mode-sub">No API key · Sign in with Google, Claude or ChatGPT once</span>
        </button>
        <button type="button" class="auth-mode-card ${authMode === "cli_oauth" ? "active" : ""}" data-pick-mode="cli_oauth">
          <span class="auth-mode-title">Account OAuth (CLI)</span>
          <span class="auth-mode-sub">No API key · Native in-app chat via Claude Code / Gemini CLI</span>
        </button>
        <button type="button" class="auth-mode-card ${authMode === "api_key" ? "active" : ""}" data-pick-mode="api_key">
          <span class="auth-mode-title">API Key (Optional)</span>
          <span class="auth-mode-sub">Direct HTTP API with per-token USD budget tracking</span>
        </button>
      </div>
    `;

    if (authMode === "web_account") {
      return `
        ${modeSelector}
        <form id="ai-acc-form" class="form-grid" style="margin-top:4px">
          <div class="form-field">
            <label class="form-label">Account Display Name</label>
            <input name="name" id="ai-acc-name" class="form-input" value="${esc(a.name)}" placeholder="My Claude Account" required />
          </div>
          <div class="form-field">
            <label class="form-label">Provider (Sign in with Google / Account)</label>
            <select name="provider" id="ai-acc-provider" class="form-select">
              ${[
                ["anthropic", "Claude (claude.ai)"],
                ["google", "Google Gemini (gemini.google.com)"],
                ["antigravity", "Google Antigravity (Desktop IDE)"],
                ["aistudio", "Google AI Studio (aistudio.google.com)"],
                ["openai", "ChatGPT (chatgpt.com)"],
                ["perplexity", "Perplexity (perplexity.ai)"],
              ].map(([v, l]) => `<option value="${v}" ${a.provider === v ? "selected" : ""}>${l}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Your Account Email / Label</label>
            <input name="account_label" class="form-input" value="${esc(a.account_label || "")}" placeholder="you@gmail.com" />
          </div>
          <div class="form-field">
            <label class="form-label">Preferred Model Label</label>
            <input name="default_model" id="ai-acc-model" class="form-input" style="font-family:var(--font-mono)" value="${esc(a.default_model || "")}" placeholder="claude-sonnet-4-5" />
          </div>
          <div class="form-field full" id="ai-web-url-wrap" style="${a.provider === "antigravity" ? "display:none" : ""}">
            <label class="form-label">Official Sign-In App URL (Persistent Profile — Zero API Key)</label>
            <input name="web_url" id="ai-acc-weburl" class="form-input" style="font-family:var(--font-mono)" value="${esc(a.web_url || WEB_PRESETS[a.provider]?.web_url || "")}" placeholder="https://claude.ai" />
          </div>
          <div class="form-field full" style="background:rgba(43,211,122,0.08);border:1px solid var(--green-border);border-radius:7px;padding:9px 11px;font-size:11.5px;color:#b9f5d2">
            <strong>No API key needed!</strong> Clicking <strong>Open Account</strong> opens the official app in a dedicated persistent window so your Google / Claude / ChatGPT login stays signed in. Sending prompts from Chat copies your prompt + attached files/DB schema and lets you save replies neatly inside your threads.
          </div>
        </form>
      `;
    }

    if (authMode === "cli_oauth") {
      const cliMap = { anthropic: "claude_code", google: "gemini_cli", openai: "codex_cli", github: "gh_copilot" };
      const curCli = clis.find((c) => c.id === (cliMap[a.provider] || a.provider)) || clis[0];
      return `
        ${modeSelector}
        <form id="ai-acc-form" class="form-grid" style="margin-top:4px">
          <div class="form-field">
            <label class="form-label">Display Name</label>
            <input name="name" id="ai-acc-name" class="form-input" value="${esc(a.name)}" placeholder="Claude Code (Account)" required />
          </div>
          <div class="form-field">
            <label class="form-label">Official Account CLI</label>
            <select name="provider" id="ai-acc-provider" class="form-select">
              ${[
                ["anthropic", "Claude Code (Claude / Google Account)"],
                ["google", "Google Gemini CLI (Google Account)"],
                ["openai", "OpenAI Codex CLI (ChatGPT Account)"],
                ["github", "GitHub Copilot CLI (GitHub Account)"],
              ].map(([v, l]) => `<option value="${v}" ${a.provider === v ? "selected" : ""}>${l}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Account Email / Label</label>
            <input name="account_label" class="form-input" value="${esc(a.account_label || "")}" placeholder="you@gmail.com" />
          </div>
          <div class="form-field">
            <label class="form-label">Default Model</label>
            <input name="default_model" id="ai-acc-model" class="form-input" style="font-family:var(--font-mono)" value="${esc(a.default_model || curCli?.models?.[0] || "")}" />
          </div>
          <div class="form-field full" style="background:#10131a;border:1px solid var(--border-default);border-radius:7px;padding:10px 12px;display:flex;flex-direction:column;gap:7px">
            <div style="display:flex;align-items:center;justify-content:space-between">
              <span style="font-size:12px;font-weight:600;color:#fff">${esc(curCli?.name || "CLI")}</span>
              <span class="status-cell"><span class="status-dot ${curCli?.installed ? "active" : "expiring"}"></span><span>${curCli?.installed ? "Installed" : "Not Installed Yet"}</span></span>
            </div>
            <div style="font-size:11px;color:var(--text-muted)">${esc(curCli?.auth_label || "Official OAuth Login — Zero API Key")}</div>
            ${
              curCli?.installed
                ? `<button type="button" class="btn btn-secondary btn-sm" style="align-self:flex-start" id="modal-cli-login-btn" data-cli="${esc(curCli.id)}">Sign In with Account (opens terminal)</button>`
                : `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <code style="font-size:11px;background:#0a0c10;padding:4px 8px;border-radius:5px;border:1px solid var(--border-default);color:#9ec0ff">${esc(curCli?.install_cmd || "")}</code>
                    <button type="button" class="btn btn-secondary btn-sm" id="modal-copy-install-btn" data-cmd="${esc(curCli?.install_cmd || "")}">Copy Install Cmd</button>
                  </div>`
            }
          </div>
        </form>
      `;
    }

    // Traditional API Key mode (optional)
    return `
      ${modeSelector}
      <form id="ai-acc-form" class="form-grid" style="margin-top:4px">
        <div class="form-field">
          <label class="form-label">Display Name</label>
          <input name="name" id="ai-acc-name" class="form-input" value="${esc(a.name)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Provider</label>
          <select name="provider" id="ai-acc-provider" class="form-select">
            ${[["anthropic", "Anthropic Claude"], ["openai", "OpenAI"], ["google", "Google Gemini"], ["openrouter", "OpenRouter"], ["groq", "Groq"], ["deepseek", "DeepSeek"], ["custom", "Custom OpenAI-Compatible"]]
              .map(([v, l]) => `<option value="${v}" ${a.provider === v ? "selected" : ""}>${l}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Account Label (optional)</label>
          <input name="account_label" class="form-input" value="${esc(a.account_label || "")}" />
        </div>
        <div class="form-field">
          <label class="form-label">Link Key from Vault</label>
          <select name="api_key_id" class="form-select">
            <option value="">— Paste key directly instead —</option>
            ${vaultKeys.map((k) => `<option value="${esc(k.id)}" ${a.api_key_id === k.id ? "selected" : ""}>${esc(k.name)} (${esc(k.key_preview)})</option>`).join("")}
          </select>
        </div>
        <div class="form-field full">
          <label class="form-label">Direct API Key (encrypted locally, optional)</label>
          <input name="api_key" type="password" class="form-input" style="font-family:var(--font-mono)" placeholder="sk-ant-... / sk-proj-..." />
        </div>
        <div class="form-field full">
          <label class="form-label">API Base URL</label>
          <input name="base_url" id="ai-acc-url" class="form-input" style="font-family:var(--font-mono)" value="${esc(a.base_url || API_PRESETS[a.provider]?.base_url || "")}" />
        </div>
        <div class="form-field">
          <label class="form-label">Default Model</label>
          <input name="default_model" id="ai-acc-model" class="form-input" style="font-family:var(--font-mono)" value="${esc(a.default_model || "")}" />
        </div>
        <div class="form-field">
          <label class="form-label">Models List (comma separated)</label>
          <input name="models" id="ai-acc-models" class="form-input" style="font-family:var(--font-mono)" value="${esc((a.models || []).join(", "))}" />
        </div>
        <div class="form-field">
          <label class="form-label">Monthly Token Limit (0 = unlimited)</label>
          <input name="monthly_token_limit" type="number" class="form-input" value="${esc(a.monthly_token_limit || 0)}" />
        </div>
        <div class="form-field">
          <label class="form-label">Monthly Spend Cap USD (0 = unlimited)</label>
          <input name="monthly_budget_usd" type="number" step="0.5" class="form-input" value="${esc(a.monthly_budget_usd || 0)}" />
        </div>
      </form>
    `;
  };

  const openInner = () => {
    mountModal({
      title: isEdit
        ? `Edit ${isLocal ? "Local Agent" : "AI Account"} — ${a.name}`
        : isLocal
        ? "Add Local AI Agent"
        : "Connect AI Account (No API Key Required)",
      wide: true,
      bodyHtml: renderFormFields(),
      footerHtml: `
        <button class="btn btn-secondary" id="ai-acc-cancel">Cancel</button>
        <button class="btn btn-primary" id="ai-acc-save">${isEdit ? "Save Changes" : isLocal ? "Add Local Agent" : "Connect Account"}</button>
      `,
      onMount: (root) => {
        root.querySelectorAll("[data-pick-mode]").forEach((btn) => {
          btn.addEventListener("click", () => {
            authMode = btn.dataset.pickMode;
            a.auth_mode = authMode;
            const d = getDefaults();
            if (!isEdit) {
              a.name = d.name || a.name;
              a.web_url = d.web_url || "";
              a.base_url = d.base_url || "";
              a.default_model = d.default_model || "";
            }
            openInner();
          });
        });

        const provSel = document.getElementById("ai-acc-provider");
        if (provSel) {
          provSel.addEventListener("change", () => {
            a.provider = provSel.value;
            if (isLocal) {
              const p = LOCAL_PRESETS[provSel.value];
              if (p) {
                document.getElementById("ai-acc-url").value = p.base_url || "";
                document.getElementById("ai-acc-model").value = p.default_model || "";
                if (document.getElementById("ai-acc-cmd")) document.getElementById("ai-acc-cmd").value = p.start_command || "";
              }
            } else if (authMode === "web_account") {
              const p = WEB_PRESETS[provSel.value] || {};
              if (!isEdit && document.getElementById("ai-acc-name")) document.getElementById("ai-acc-name").value = p.name || "";
              if (document.getElementById("ai-acc-model")) document.getElementById("ai-acc-model").value = p.default_model || "";
              const wrap = document.getElementById("ai-web-url-wrap");
              if (wrap) wrap.style.display = provSel.value === "antigravity" ? "none" : "flex";
              if (document.getElementById("ai-acc-weburl")) document.getElementById("ai-acc-weburl").value = p.web_url || "";
            } else if (authMode === "cli_oauth") {
              const p = CLI_PRESETS[provSel.value] || {};
              if (!isEdit) a.name = p.name || a.name;
              a.default_model = p.default_model || "";
              openInner();
            } else {
              const p = API_PRESETS[provSel.value] || {};
              if (document.getElementById("ai-acc-url")) document.getElementById("ai-acc-url").value = p.base_url || "";
              if (document.getElementById("ai-acc-model")) document.getElementById("ai-acc-model").value = p.default_model || "";
              if (document.getElementById("ai-acc-models")) document.getElementById("ai-acc-models").value = p.models || "";
            }
          });
        }

        document.getElementById("modal-cli-login-btn")?.addEventListener("click", async (e) => {
          try {
            const res = await api.launchCliLogin(e.currentTarget.dataset.cli);
            toast(res.message, "success");
          } catch (err) { toast(err.message, "error"); }
        });
        document.getElementById("modal-copy-install-btn")?.addEventListener("click", async (e) => {
          await copyToClipboard(e.currentTarget.dataset.cmd, "Install command copied");
        });
        document.getElementById("ai-pick-cwd")?.addEventListener("click", async () => {
          const res = await api.pickFolder().catch(() => ({ path: null }));
          if (res?.path) document.getElementById("ai-acc-cwd").value = res.path;
        });
        document.getElementById("ai-acc-cancel")?.addEventListener("click", closeModal);
        document.getElementById("ai-acc-save")?.addEventListener("click", async () => {
          const form = document.getElementById("ai-acc-form");
          if (!form.reportValidity()) return;
          const payload = Object.fromEntries(new FormData(form).entries());
          payload.kind = actualKind;
          payload.auth_mode = authMode;
          payload.workspace_id = state.data.workspace.id;
          try {
            if (isEdit) {
              await api.updateAiAccount(a.id, payload);
              toast(`Updated "${payload.name}"`);
            } else {
              const created = await api.createAiAccount(payload);
              state.activeAccountId = created.id;
              state.activeModel = created.default_model || "";
              toast(`Connected "${payload.name}" (${authMode === "web_account" ? "No API Key" : authMode === "cli_oauth" ? "OAuth CLI" : "API Key"})`);
            }
            closeModal();
            await onSaved();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      },
    });
  };

  openInner();
}

export function openPromptTemplateModal(existing, onSaved) {
  const isEdit = Boolean(existing);
  const p = existing || { name: "", category: "Coding", description: "", system_prompt: "", user_template: "", tags: [] };
  mountModal({
    title: isEdit ? `Edit Prompt — ${p.name}` : "New Prompt / Agent Persona",
    wide: true,
    bodyHtml: `
      <form id="prm-form" class="form-grid">
        <div class="form-field">
          <label class="form-label">Name</label>
          <input name="name" class="form-input" value="${esc(p.name)}" placeholder="Senior Code Reviewer" required />
        </div>
        <div class="form-field">
          <label class="form-label">Category</label>
          <select name="category" class="form-select">
            ${["Coding", "Architecture", "Debugging", "SQL & Data", "Writing", "Custom"]
              .map((c) => `<option value="${c}" ${p.category === c ? "selected" : ""}>${c}</option>`).join("")}
          </select>
        </div>
        <div class="form-field full">
          <label class="form-label">Short Description</label>
          <input name="description" class="form-input" value="${esc(p.description || "")}" />
        </div>
        <div class="form-field full">
          <label class="form-label">System Prompt / Persona Instructions</label>
          <textarea name="system_prompt" class="form-textarea" style="font-family:var(--font-sans);min-height:92px">${esc(p.system_prompt || "")}</textarea>
        </div>
        <div class="form-field full">
          <label class="form-label">Starter User Prompt Template (optional)</label>
          <textarea name="user_template" class="form-textarea" style="min-height:68px">${esc(p.user_template || "")}</textarea>
        </div>
        <div class="form-field full">
          <label class="form-label">Tags (comma separated)</label>
          <input name="tags" class="form-input" value="${esc((p.tags || []).join(", "))}" />
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="prm-cancel">Cancel</button>
      <button class="btn btn-primary" id="prm-save">${isEdit ? "Save Prompt" : "Create Prompt"}</button>
    `,
    onMount: () => {
      document.getElementById("prm-cancel")?.addEventListener("click", closeModal);
      document.getElementById("prm-save")?.addEventListener("click", async () => {
        const form = document.getElementById("prm-form");
        if (!form.reportValidity()) return;
        const payload = Object.fromEntries(new FormData(form).entries());
        payload.workspace_id = state.data.workspace.id;
        try {
          if (isEdit) await api.updateAiPrompt(p.id, payload);
          else await api.createAiPrompt(payload);
          toast(isEdit ? "Prompt updated" : "Prompt saved to library");
          closeModal();
          await onSaved();
        } catch (err) { toast(err.message, "error"); }
      });
    },
  });
}

export function openAiProjectModal(existing, onSaved) {
  const isEdit = Boolean(existing);
  const p = existing || { name: "", description: "", linked_project_id: "", default_account_id: "", system_prompt: "", color: "#385282" };
  const accounts = state.data?.ai_accounts || [];
  const folders = (state.data?.projects || []).filter((x) => x.kind === "local");
  mountModal({
    title: isEdit ? `Edit AI Project — ${p.name}` : "Create AI Project",
    bodyHtml: `
      <form id="aiproj-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Project Name</label>
          <input name="name" class="form-input" value="${esc(p.name)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Default AI / Account</label>
          <select name="default_account_id" class="form-select">
            <option value="">None</option>
            ${accounts.map((a) => `<option value="${esc(a.id)}" ${p.default_account_id === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Linked Local Folder</label>
          <select name="linked_project_id" class="form-select">
            <option value="">None</option>
            ${folders.map((f) => `<option value="${esc(f.id)}" ${p.linked_project_id === f.id ? "selected" : ""}>${esc(f.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field full">
          <label class="form-label">Description</label>
          <input name="description" class="form-input" value="${esc(p.description || "")}" />
        </div>
        <div class="form-field full">
          <label class="form-label">Shared Instructions</label>
          <textarea name="system_prompt" class="form-textarea" style="font-family:var(--font-sans);min-height:76px">${esc(p.system_prompt || "")}</textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="aiproj-cancel">Cancel</button>
      <button class="btn btn-primary" id="aiproj-save">${isEdit ? "Save Project" : "Create Project"}</button>
    `,
    onMount: () => {
      document.getElementById("aiproj-cancel")?.addEventListener("click", closeModal);
      document.getElementById("aiproj-save")?.addEventListener("click", async () => {
        const form = document.getElementById("aiproj-form");
        if (!form.reportValidity()) return;
        const payload = Object.fromEntries(new FormData(form).entries());
        payload.workspace_id = state.data.workspace.id;
        try {
          if (isEdit) await api.updateAiProject(p.id, payload);
          else await api.createAiProject(payload);
          toast(isEdit ? "AI Project updated" : "AI Project created");
          closeModal();
          await onSaved();
        } catch (err) { toast(err.message, "error"); }
      });
    },
  });
}

export function openAttachContextModal(mode, onAttach) {
  const localProjs = (state.data?.projects || []).filter((p) => p.kind === "local");
  const dbs = state.data?.databases || [];
  let curTab = mode === "db" ? "db" : "file";
  const renderInner = () => {
    if (curTab === "db") {
      return dbs.length
        ? `<div class="file-list">${dbs.map((d) => `<div class="file-row"><span class="file-row-left">${providerIcon(d.engine, 16)} <span>${esc(d.name)}</span></span><button class="btn btn-primary btn-sm" data-attach-db="${esc(d.id)}">Attach Schema</button></div>`).join("")}</div>`
        : `<div class="empty-state">No connected databases yet.</div>`;
    }
    return localProjs.length
      ? `<div class="form-field"><label class="form-label">Select Project Folder</label><select id="ctx-proj-sel" class="form-select">${localProjs.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select></div><div id="ctx-files-list" style="margin-top:8px"><div class="empty-state">Loading files…</div></div>`
      : `<div class="empty-state">No local project folders linked yet.</div>`;
  };
  mountModal({
    title: "Attach Project File or Database Schema",
    wide: true,
    bodyHtml: `<div class="segmented-group" style="max-width:300px"><button type="button" class="seg-btn ${curTab === "file" ? "active" : ""}" id="ctx-tab-file">Project File</button><button type="button" class="seg-btn ${curTab === "db" ? "active" : ""}" id="ctx-tab-db">Database Schema</button></div><div id="ctx-body" style="margin-top:10px">${renderInner()}</div>`,
    footerHtml: `<button class="btn btn-secondary" id="ctx-close">Close</button>`,
    onMount: (root) => {
      const loadFiles = async () => {
        const sel = document.getElementById("ctx-proj-sel");
        const box = document.getElementById("ctx-files-list");
        if (!sel || !box) return;
        const res = await api.listProjectFiles(sel.value).catch(() => ({ entries: [] }));
        const files = (res.entries || []).filter((e) => !e.is_dir);
        box.innerHTML = files.length
          ? `<div class="file-list" style="max-height:240px;overflow-y:auto">${files.map((f) => `<div class="file-row"><span class="file-row-left">${uiIcon("file", 13)} ${esc(f.name)}</span><button class="btn btn-primary btn-sm" data-attach-file="${esc(f.name)}" data-proj="${esc(sel.value)}">Attach</button></div>`).join("")}</div>`
          : `<div class="empty-state">No top-level files found.</div>`;
      };
      document.getElementById("ctx-tab-file")?.addEventListener("click", () => { curTab = "file"; document.getElementById("ctx-body").innerHTML = renderInner(); document.getElementById("ctx-proj-sel")?.addEventListener("change", loadFiles); loadFiles(); });
      document.getElementById("ctx-tab-db")?.addEventListener("click", () => { curTab = "db"; document.getElementById("ctx-body").innerHTML = renderInner(); });
      document.getElementById("ctx-proj-sel")?.addEventListener("change", loadFiles);
      if (curTab === "file") loadFiles();
      root.addEventListener("click", async (e) => {
        const dbBtn = e.target.closest("[data-attach-db]");
        if (dbBtn) { const att = await api.getContextDbSchema(dbBtn.dataset.attachDb); onAttach(att); toast(`Attached ${att.label}`); closeModal(); }
        const fBtn = e.target.closest("[data-attach-file]");
        if (fBtn) { const att = await api.getContextFile(fBtn.dataset.proj, fBtn.dataset.attachFile); onAttach(att); toast(`Attached ${att.label}`); closeModal(); }
      });
      document.getElementById("ctx-close")?.addEventListener("click", closeModal);
    },
  });
}

export function openAgentLogsModal(account, onRefresh) {
  mountModal({
    title: `Live Agent Logs — ${account.name}`,
    wide: true,
    bodyHtml: `<div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--text-muted)"><span id="agent-log-status">Loading…</span><div style="display:flex;gap:6px"><button class="btn btn-secondary btn-sm" id="agent-log-popout">${uiIcon("external", 11)} Pop Out</button><button class="btn btn-secondary btn-sm" id="agent-log-refresh">${uiIcon("refresh", 11)} Refresh</button><button class="btn btn-danger btn-sm" id="agent-log-stop">${uiIcon("stop", 10)} Stop</button></div></div><pre id="agent-log-pre" class="agent-logs-pre">Loading…</pre>`,
    footerHtml: `<button class="btn btn-secondary" id="agent-log-close">Close</button>`,
    onMount: () => {
      const load = async () => {
        const st = await api.getAiAgentLogs(account.id);
        document.getElementById("agent-log-status").textContent = st.running ? `Running · PID ${st.pid}` : "Stopped";
        document.getElementById("agent-log-pre").textContent = (st.logs || []).length ? st.logs.join("\n") : "No logs yet.";
      };
      load();
      document.getElementById("agent-log-popout")?.addEventListener("click", async () => {
        if (window.acmeDesktop?.openPopout) {
          await window.acmeDesktop.openPopout({ kind: "popout-logs", id: account.id });
          closeModal();
        } else {
          toast("Pop-out logs window requires the Electron desktop app", "warning");
        }
      });
      document.getElementById("agent-log-refresh")?.addEventListener("click", load);
      document.getElementById("agent-log-stop")?.addEventListener("click", async () => { await api.stopAiAgent(account.id); toast("Agent stopped", "warning"); await load(); if (onRefresh) await onRefresh(true); });
      document.getElementById("agent-log-close")?.addEventListener("click", closeModal);
    },
  });
}

export function openChatSettingsModal(chat, onSaved) {
  const projects = state.data?.ai_projects || [];
  mountModal({
    title: `Chat Settings — ${chat.title}`,
    bodyHtml: `<form id="chat-cfg-form" class="form-grid"><div class="form-field full"><label class="form-label">Chat Title</label><input name="title" class="form-input" value="${esc(chat.title)}" required /></div><div class="form-field full"><label class="form-label">Assign to AI Project</label><select name="ai_project_id" class="form-select"><option value="">None</option>${projects.map((p) => `<option value="${esc(p.id)}" ${chat.ai_project_id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div><div class="form-field"><label class="form-label">Temperature</label><input name="temperature" type="number" step="0.1" min="0" max="2" class="form-input" value="${esc(chat.temperature ?? 0.7)}" /></div><div class="form-field"><label class="form-label">Max Output Tokens</label><input name="max_tokens" type="number" min="64" max="32768" class="form-input" value="${esc(chat.max_tokens ?? 2048)}" /></div><div class="form-field full"><label class="form-label">System Prompt</label><textarea name="system_prompt" class="form-textarea" style="font-family:var(--font-sans);min-height:92px">${esc(chat.system_prompt || "")}</textarea></div></form>`,
    footerHtml: `<button class="btn btn-secondary" id="chat-cfg-cancel">Cancel</button><button class="btn btn-primary" id="chat-cfg-save">Save</button>`,
    onMount: () => {
      document.getElementById("chat-cfg-cancel")?.addEventListener("click", closeModal);
      document.getElementById("chat-cfg-save")?.addEventListener("click", async () => {
        const payload = Object.fromEntries(new FormData(document.getElementById("chat-cfg-form")).entries());
        await api.updateAiChat(chat.id, payload);
        toast("Chat settings saved");
        closeModal();
        await onSaved();
      });
    },
  });
}

export function openCustomWebAiModal(onSaved) {
  mountModal({
    title: "Add Embedded AI Site",
    bodyHtml: `
      <form id="custom-web-ai-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label">Display Name</label>
          <input name="name" class="form-input" placeholder="e.g. Mistral Le Chat / DeepSeek Web" required />
        </div>
        <div class="form-field full">
          <label class="form-label">Official Web App URL</label>
          <input name="web_url" type="url" class="form-input" style="font-family:var(--font-mono)" placeholder="https://chat.mistral.ai" required />
        </div>
        <div class="form-field full" style="font-size:11.5px;color:var(--text-muted)">
          Sign in inside the embedded Electron tab — your login and full chat history persist inside the app.
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="cweb-cancel">Cancel</button>
      <button class="btn btn-primary" id="cweb-save">Add Embedded Tab</button>
    `,
    onMount: () => {
      document.getElementById("cweb-cancel")?.addEventListener("click", closeModal);
      document.getElementById("cweb-save")?.addEventListener("click", async () => {
        const form = document.getElementById("custom-web-ai-form");
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        try {
          const created = await api.createAiAccount({
            workspace_id: state.data.workspace.id,
            name: fd.get("name"),
            kind: "embedded_web",
            provider: "custom",
            auth_mode: "web_account",
            web_url: fd.get("web_url"),
          });
          state.activeEmbedId = created.id;
          toast(`Added embedded tab "${created.name}"`);
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
}

export function openGlobalBudgetModal(onSaved) {
  const s = state.data?.settings || {};
  mountModal({
    title: "Monthly Global Token & Spend Budget",
    bodyHtml: `<form id="budget-form" class="form-grid"><div class="form-field"><label class="form-label">Global Monthly Spend Cap (USD)</label><input name="global_monthly_budget_usd" type="number" step="1" min="0" class="form-input" value="${esc(s.global_monthly_budget_usd || "50.00")}" /></div><div class="form-field"><label class="form-label">Global Monthly Token Limit</label><input name="global_monthly_token_limit" type="number" step="10000" min="0" class="form-input" value="${esc(s.global_monthly_token_limit || "5000000")}" /></div></form>`,
    footerHtml: `<button class="btn btn-secondary" id="bud-cancel">Cancel</button><button class="btn btn-primary" id="bud-save">Save Budget</button>`,
    onMount: () => {
      document.getElementById("bud-cancel")?.addEventListener("click", closeModal);
      document.getElementById("bud-save")?.addEventListener("click", async () => {
        await api.updateSettings(Object.fromEntries(new FormData(document.getElementById("budget-form")).entries()));
        toast("Global AI budget updated");
        closeModal();
        await onSaved();
      });
    },
  });
}
