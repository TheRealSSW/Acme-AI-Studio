// DevFlow Studio — Centralized state & utility helpers

export const state = {
  data: null,
  activeTab: "home",           // "home" | "passwords" | "keys" | "notes" | "databases" | "projects" | "ai" | ...
  selectedProjectId: "proj_ai_agent",
  selectedCategory: "All API Keys",
  selectedChip: "All",
  searchQuery: "",
  sortBy: "last_used",         // "last_used" | "name" | "provider" | "env"
  showAllKeys: false,
  revealedSecrets: {},         // { [keyId]: plaintext }
  keyTestResults: {},          // { [keyId]: { ok, message, latency_ms, mode } }
  testingKeyIds: {},           // { [keyId]: true }
  expiryBannerDismissed: false,
  lockError: "",
  openMenu: null,              // "add-resource" | "env" | "workspace" | "sort" | "row:<id>" | null
  activeEnvPill: "Production",

  // Database studio state
  selectedDbId: "db_sqlite_local",
  dbTables: [],
  dbMode: "live",
  selectedTable: null,
  tableData: null,
  dbSearch: "",
  dbFilterEngine: "All",
  sqlText: "SELECT * FROM users LIMIT 20;",
  sqlResult: null,
  sqlError: null,

  // Project explorer state
  projectKindFilter: "All",
  projectFiles: null,
  projectSubpath: "",
  editingFile: null,
  savingFile: false,
  editorWordWrap: false,
  editorExpanded: false,

  // Sidebar organization state
  collapsedSections: {
    projects: false,
    keys: false,
    databases: false,
    ai: false,
  },
  autoMaskTimers: {},

  // Unified AI Hub state
  aiSubTab: "live",            // "live" | "chat" | "agents" | "accounts" | "prompts" | "projects"
  activeEmbedId: "claude",
  embedState: {},              // { url, title, loading, canGoBack, canGoForward }
  liveViewMode: "studio",      // "studio" | "live"
  liveSnapshots: {},           // { [siteId]: snapshot }
  liveChatSearch: "",
  liveDraftPrompt: "",
  liveAttachments: [],         // [{ kind: "file"|"db_schema", label, content, size }]
  livePersonaId: "",
  liveSending: false,
  selectedChatId: "",
  chatMessages: [],
  chatProjectFilter: "All",
  chatSearch: "",
  draftPrompt: "",
  activeAccountId: "",
  activeModel: "",
  activePersonaId: "",
  chatSending: false,
  pendingAttachments: [],      // [{ kind: "file"|"db_schema", label, content, size }]
  compareMode: false,
  compareAccountA: "",
  compareModelA: "",
  compareAccountB: "",
  compareModelB: "",
  compareResult: null,
  promptCategoryFilter: "All",
  promptSearch: "",

  // v2.0.0: Streaming AI, Analytics, Playground, Security & Teams state
  streamingText: "",
  streamingUserText: "",
  streamAbort: null,
  localServers: null,
  analyticsData: null,
  hygieneData: null,
  scanResult: null,
  scanDir: "",
  playgroundDraft: {
    id: "",
    name: "",
    method: "GET",
    url: "https://api.github.com/user",
    headersText: '{\n  "Authorization": "Bearer {{KEY:}}"\n}',
    body: "",
  },
  playgroundResponse: null,
  playgroundSending: false,
  revisionsList: [],
  shareResult: null,
  quickUnlockAvailable: false,

  // v2.1.0: Plans, Billing & Early Access Labs state
  billingCycle: "yearly",
  eaEnhancedPrompt: "",
  eaDriftResult: null,
  eaRotationPlan: null,

  // v2.2.0: Free-Tier Password Manager state
  pwSearch: "",
  pwCategoryChip: "All",
  pwSortBy: "recent",
  revealedPasswords: {},
  pwAutoMaskTimers: {},
  pwTotpCache: {},
  pwAuditingBreaches: false,

  // v2.3.0: Workspace Switcher, Home Dashboard & Secure Notes/SSH state
  activeWorkspaceId: "",
  notesSearch: "",
  notesTypeChip: "All",
  revealedNotes: {},
  noteAutoMaskTimers: {},
  expandedWorkflowLogs: {},

  // v2.4.0: Forced Login Gate state
  authMode: "login",
  authError: "",
  authSubmitting: false,
  authBackendMode: "",
  authFolderDraft: "",
  authServerDraft: "",
  authEmailDraft: "",
  authDisplayDraft: "",
  authRememberDraft: false,
};

export function hasFeature(feature) {
  const ent = state.data?.entitlements;
  if (!ent) return true;
  if (ent.subscriptions_enabled === false || ent.enforce_tiers === false) return true;
  return Boolean(ent.features?.[feature]);
}

export function requiredTierFor(feature) {
  return state.data?.entitlements?.feature_requirements?.[feature] || "PRO";
}

export function applyAppearanceSettings(settings = {}) {
  const root = document.documentElement;
  const theme = settings.surface_theme || "obsidian";
  const density = settings.ui_density || "standard";
  const accent = settings.accent_color || "#385282";
  const fontScale = Number(settings.font_scale || 13);

  root.setAttribute("data-theme", theme);
  root.setAttribute("data-density", density);
  root.style.setProperty("--indigo", accent);
  root.style.setProperty("--border-focus", accent);
  root.style.setProperty("--indigo-hover", accent);
  root.style.setProperty("--indigo-border", accent);
  root.style.setProperty("--chip-active-border", accent);
  document.body.style.fontSize = `${Math.max(11, Math.min(16, fontScale))}px`;

  const shell = document.getElementById("app");
  if (shell) {
    shell.classList.toggle("hide-inspector", settings.show_inspector === "false");
  }
}

export function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function toast(message, kind = "success") {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  const dotColor = kind === "error" ? "#ff7a78" : kind === "warning" ? "#f5be52" : "#46e08f";
  el.innerHTML = `<span style="width:7px;height:7px;border-radius:50%;background:${dotColor};flex-shrink:0"></span><span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.2s ease";
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function downloadText(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyToClipboard(text, label = "Copied to clipboard") {
  try {
    await navigator.clipboard.writeText(text);
    toast(label, "success");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    toast(label, "success");
  }
}
