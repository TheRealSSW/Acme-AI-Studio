// DevFlow Studio — REST API client

async function request(path, options = {}) {
  const opts = {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  };
  if (opts.body && typeof opts.body !== "string") {
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, opts);
  const ctype = res.headers.get("content-type") || "";
  if (res.status === 423) {
    document.dispatchEvent(new CustomEvent("acme:vault-locked"));
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    let errObj = {};
    if (ctype.includes("application/json")) {
      errObj = await res.json().catch(() => ({}));
      if (errObj.error) msg = errObj.error;
    }
    if (res.status === 402) {
      document.dispatchEvent(new CustomEvent("acme:plan-required", { detail: errObj }));
    }
    if (res.status === 401 && errObj.auth_required) {
      document.dispatchEvent(new CustomEvent("acme:auth-required"));
    }
    const err = new Error(msg);
    if (errObj.totp_required) err.totpRequired = true;
    throw err;
  }
  if (ctype.includes("application/json")) {
    return res.json();
  }
  return res.text();
}

export const api = {
  bootstrap: (workspaceId) =>
    request(`/api/bootstrap${workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : ""}`),
  createWorkspace: (data) => request("/api/workspaces", { method: "POST", body: data }),
  updateWorkspace: (id, data) => request(`/api/workspaces/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  clearWorkspaceData: (workspaceId) =>
    request("/api/workspace/clear", { method: "POST", body: { workspace_id: workspaceId } }),
  acknowledgeUpdate: () => request("/api/updates/acknowledge", { method: "POST" }),
  updateSettings: (data) => request("/api/settings", { method: "PUT", body: data }),

  // Vault Security, Master Password & Encrypted Backups
  vaultStatus: () => request("/api/vault/status"),
  vaultUnlock: (password) => request("/api/vault/unlock", { method: "POST", body: { password } }),
  vaultLock: () => request("/api/vault/lock", { method: "POST" }),
  vaultSetPassword: (currentPassword, newPassword) =>
    request("/api/vault/password", { method: "POST", body: { current_password: currentPassword, new_password: newPassword } }),
  vaultMigrateV2: () => request("/api/vault/migrate-v2", { method: "POST" }),
  exportEncryptedVault: (passphrase) =>
    request("/api/vault/export-encrypted", { method: "POST", body: { passphrase } }),
  importEncryptedVault: (backupData, passphrase, mode = "merge") =>
    request("/api/vault/import-encrypted", { method: "POST", body: { backup_data: backupData, passphrase, mode } }),

  // Cross-Device Account Login & Zero-Knowledge Cloud Sync
  syncStatus: () => request("/api/sync/status"),
  syncRegister: (data) => request("/api/sync/register", { method: "POST", body: data }),
  syncLogin: (data) => request("/api/sync/login", { method: "POST", body: data }),
  syncRecover: (data) => request("/api/sync/recover", { method: "POST", body: data }),
  syncChangePassword: (currentPassword, newPassword) =>
    request("/api/sync/change-password", { method: "POST", body: { current_password: currentPassword, new_password: newPassword } }),
  syncGenerateRecoveryKit: () => request("/api/sync/recovery-kit", { method: "POST", body: {} }),
  syncSetup2fa: () => request("/api/sync/2fa/setup", { method: "POST", body: {} }),
  syncEnable2fa: (code) => request("/api/sync/2fa/enable", { method: "POST", body: { code } }),
  syncDisable2fa: (code, password) =>
    request("/api/sync/2fa/disable", { method: "POST", body: { code, password } }),
  syncLogout: () => request("/api/sync/logout", { method: "POST" }),
  syncNow: (direction = "auto") => request("/api/sync/now", { method: "POST", body: { direction } }),
  syncUpdateSettings: (data) => request("/api/sync/settings", { method: "PUT", body: data }),
  syncTestServer: (serverUrl) => request("/api/sync/test-server", { method: "POST", body: { server_url: serverUrl } }),
  syncSetDefaultServer: (serverUrl) => request("/api/sync/default-server", { method: "PUT", body: { server_url: serverUrl } }),
  syncDevices: () => request("/api/sync/devices"),
  syncRevokeDevice: (id) => request(`/api/sync/devices/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Native OS file/folder pickers (use Electron dialog IPC when running as desktop app)
  pickFolder: () =>
    window.acmeDesktop?.pickFolder
      ? window.acmeDesktop.pickFolder()
      : request("/api/native/pick-folder", { method: "POST" }),
  pickFile: () =>
    window.acmeDesktop?.pickFile
      ? window.acmeDesktop.pickFile()
      : request("/api/native/pick-file", { method: "POST" }),

  // Password Manager (Free Tier — available to ALL plans)
  listPasswords: (workspaceId) =>
    request(`/api/passwords${workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : ""}`),
  createPassword: (data) => request("/api/passwords", { method: "POST", body: data }),
  updatePassword: (id, data) => request(`/api/passwords/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deletePassword: (id) => request(`/api/passwords/${encodeURIComponent(id)}`, { method: "DELETE" }),
  revealPassword: (id) => request(`/api/passwords/${encodeURIComponent(id)}/reveal`, { method: "POST" }),
  getPasswordTotp: (id) => request(`/api/passwords/${encodeURIComponent(id)}/totp`),
  generatePassword: (opts = {}) => request("/api/passwords/generate", { method: "POST", body: opts }),
  importPasswordsCsv: (csvText, workspaceId, filename = "") =>
    request("/api/passwords/import-csv", { method: "POST", body: { csv_text: csvText, workspace_id: workspaceId, filename } }),
  importPasswords: (text, workspaceId, filename = "") =>
    request("/api/passwords/import", { method: "POST", body: { csv_text: text, workspace_id: workspaceId, filename } }),
  exportPasswordsCsv: (workspaceId) =>
    request(`/api/passwords/export-csv${workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : ""}`),
  checkPasswordBreach: (id) =>
    request(`/api/passwords/${encodeURIComponent(id)}/breach-check`, { method: "POST" }),
  auditPasswordBreaches: (workspaceId) =>
    request("/api/passwords/breach-audit", { method: "POST", body: { workspace_id: workspaceId } }),
  getAllPasswordTotps: (workspaceId) =>
    request(`/api/passwords/totp-all${workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : ""}`),

  // Secure Notes, Recovery Codes & SSH Keys (Free Tier)
  listNotes: (workspaceId) =>
    request(`/api/notes${workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : ""}`),
  createNote: (data) => request("/api/notes", { method: "POST", body: data }),
  updateNote: (id, data) => request(`/api/notes/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deleteNote: (id) => request(`/api/notes/${encodeURIComponent(id)}`, { method: "DELETE" }),
  revealNote: (id) => request(`/api/notes/${encodeURIComponent(id)}/reveal`, { method: "POST" }),
  generateSshKeypair: (comment = "acme-ai-studio") =>
    request("/api/notes/generate-ssh", { method: "POST", body: { comment } }),
  importLocalSshKeys: (workspaceId, sshDir = "") =>
    request("/api/notes/import-ssh", { method: "POST", body: { workspace_id: workspaceId, ssh_dir: sshDir } }),
  rotateExtToken: () => request("/api/settings/rotate-ext-token", { method: "POST" }),

  // API Keys
  createKey: (data) => request("/api/keys", { method: "POST", body: data }),
  updateKey: (id, data) => request(`/api/keys/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deleteKey: (id) => request(`/api/keys/${encodeURIComponent(id)}`, { method: "DELETE" }),
  revealKey: (id) => request(`/api/keys/${encodeURIComponent(id)}/reveal`, { method: "POST" }),
  testKey: (id) => request(`/api/keys/${encodeURIComponent(id)}/test`, { method: "POST" }),
  rotateKey: (id, data) => request(`/api/keys/${encodeURIComponent(id)}/rotate`, { method: "POST", body: data }),
  getKeyRotations: (id) => request(`/api/keys/${encodeURIComponent(id)}/rotations`),
  importEnv: (data) => request("/api/keys/import-env", { method: "POST", body: data }),
  exportEnv: () => request("/api/keys/export-env"),

  // Databases
  createDb: (data) => request("/api/databases", { method: "POST", body: data }),
  updateDb: (id, data) => request(`/api/databases/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deleteDb: (id) => request(`/api/databases/${encodeURIComponent(id)}`, { method: "DELETE" }),
  testDb: (id) => request(`/api/databases/${encodeURIComponent(id)}/test`, { method: "POST" }),
  listTables: (id) => request(`/api/databases/${encodeURIComponent(id)}/tables`),
  getTableRows: (id, table, search = "") =>
    request(`/api/databases/${encodeURIComponent(id)}/tables/${encodeURIComponent(table)}?limit=100&search=${encodeURIComponent(search)}`),
  runQuery: (id, sql) =>
    request(`/api/databases/${encodeURIComponent(id)}/query`, { method: "POST", body: { sql } }),
  insertRow: (id, table, values) =>
    request(`/api/databases/${encodeURIComponent(id)}/tables/${encodeURIComponent(table)}/rows`, { method: "POST", body: { values } }),
  updateRow: (id, table, pkColumn, pkValue, values) =>
    request(`/api/databases/${encodeURIComponent(id)}/tables/${encodeURIComponent(table)}/rows`, { method: "PUT", body: { pk_column: pkColumn, pk_value: pkValue, values } }),
  deleteRow: (id, table, pkColumn, pkValue) =>
    request(`/api/databases/${encodeURIComponent(id)}/tables/${encodeURIComponent(table)}/rows`, { method: "DELETE", body: { pk_column: pkColumn, pk_value: pkValue } }),

  // Projects & Cloud Storage
  createProject: (data) => request("/api/projects", { method: "POST", body: data }),
  updateProject: (id, data) => request(`/api/projects/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deleteProject: (id) => request(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listProjectFiles: (id, subpath = "") =>
    request(`/api/projects/${encodeURIComponent(id)}/files${subpath ? `?path=${encodeURIComponent(subpath)}` : ""}`),
  readProjectFile: (id, relPath) =>
    request(`/api/projects/${encodeURIComponent(id)}/file?path=${encodeURIComponent(relPath)}`),
  writeProjectFile: (id, relPath, content) =>
    request(`/api/projects/${encodeURIComponent(id)}/file`, { method: "PUT", body: { path: relPath, content } }),
  deleteProjectFile: (id, relPath) =>
    request(`/api/projects/${encodeURIComponent(id)}/file?path=${encodeURIComponent(relPath)}`, { method: "DELETE" }),
  mkdirProject: (id, relPath) =>
    request(`/api/projects/${encodeURIComponent(id)}/mkdir`, { method: "POST", body: { path: relPath } }),
  renameProjectItem: (id, oldPath, newPath) =>
    request(`/api/projects/${encodeURIComponent(id)}/rename`, { method: "POST", body: { old_path: oldPath, new_path: newPath } }),
  uploadProjectFile: (id, relPath, contentBase64) =>
    request(`/api/projects/${encodeURIComponent(id)}/upload`, { method: "POST", body: { path: relPath, content_base64: contentBase64 } }),
  exportProjectEnv: (id) => request(`/api/projects/${encodeURIComponent(id)}/env-export`),
  openProjectOs: (id) => request(`/api/projects/${encodeURIComponent(id)}/open-os`, { method: "POST" }),

  // Workflows
  createWorkflow: (data) => request("/api/workflows", { method: "POST", body: data }),
  updateWorkflow: (id, data) => request(`/api/workflows/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deleteWorkflow: (id) => request(`/api/workflows/${encodeURIComponent(id)}`, { method: "DELETE" }),
  runWorkflow: (id) => request(`/api/workflows/${encodeURIComponent(id)}/run`, { method: "POST" }),

  // Unified AI Hub (Local Agents, Cloud Accounts, Projects, Chats, Compare, Prompts, Context)
  createAiAccount: (data) => request("/api/ai/accounts", { method: "POST", body: data }),
  updateAiAccount: (id, data) => request(`/api/ai/accounts/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deleteAiAccount: (id) => request(`/api/ai/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  pingAiAccount: (id) => request(`/api/ai/accounts/${encodeURIComponent(id)}/ping`, { method: "POST" }),
  launchWebAccount: (id) => request(`/api/ai/accounts/${encodeURIComponent(id)}/launch-web`, { method: "POST" }),
  startAiAgent: (id) => request(`/api/ai/accounts/${encodeURIComponent(id)}/start`, { method: "POST" }),
  stopAiAgent: (id) => request(`/api/ai/accounts/${encodeURIComponent(id)}/stop`, { method: "POST" }),
  getAiAgentLogs: (id) => request(`/api/ai/accounts/${encodeURIComponent(id)}/logs`),
  resetAiAccountUsage: (id) => request(`/api/ai/accounts/${encodeURIComponent(id)}/reset-usage`, { method: "POST" }),
  getSubscriptionClis: () => request("/api/ai/subscription-clis"),
  launchCliLogin: (cliId) => request(`/api/ai/subscription-clis/${encodeURIComponent(cliId)}/login`, { method: "POST" }),

  createAiProject: (data) => request("/api/ai/projects", { method: "POST", body: data }),
  updateAiProject: (id, data) => request(`/api/ai/projects/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deleteAiProject: (id) => request(`/api/ai/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),

  createAiChat: (data) => request("/api/ai/chats", { method: "POST", body: data }),
  updateAiChat: (id, data) => request(`/api/ai/chats/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deleteAiChat: (id) => request(`/api/ai/chats/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getAiChatMessages: (id) => request(`/api/ai/chats/${encodeURIComponent(id)}/messages`),
  sendAiMessage: (id, data) => request(`/api/ai/chats/${encodeURIComponent(id)}/send`, { method: "POST", body: data }),
  saveAiMessage: (id, data) => request(`/api/ai/chats/${encodeURIComponent(id)}/save-message`, { method: "POST", body: data }),
  exportAiChat: (id, fmt = "md") => request(`/api/ai/chats/${encodeURIComponent(id)}/export?format=${encodeURIComponent(fmt)}`),

  compareAi: (data) => request("/api/ai/compare", { method: "POST", body: data }),

  createAiPrompt: (data) => request("/api/ai/prompts", { method: "POST", body: data }),
  updateAiPrompt: (id, data) => request(`/api/ai/prompts/${encodeURIComponent(id)}`, { method: "PUT", body: data }),
  deleteAiPrompt: (id) => request(`/api/ai/prompts/${encodeURIComponent(id)}`, { method: "DELETE" }),

  getContextFile: (projectId, relPath) =>
    request(`/api/ai/context/file?project_id=${encodeURIComponent(projectId)}&rel_path=${encodeURIComponent(relPath)}`),
  getContextDbSchema: (dbId) =>
    request(`/api/ai/context/db-schema?db_id=${encodeURIComponent(dbId)}`),

  // v2.0.0: AI Streaming, Sync & Local Discovery
  syncVaultKeysToAi: () => request("/api/ai/accounts/sync-from-vault", { method: "POST", body: {} }),
  discoverLocalServers: () => request("/api/ai/local-servers/discover"),
  async streamAiMessage(chatId, data, { onUser, onDelta, onDone, onError, signal } = {}) {
    const res = await fetch(`/api/ai/chats/${encodeURIComponent(chatId)}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      let msg = `Stream failed (${res.status})`;
      try { msg = JSON.parse(txt).error || msg; } catch {}
      throw new Error(msg);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() || "";
      for (const blk of blocks) {
        let evName = "message";
        let dataStr = "";
        for (const line of blk.split("\n")) {
          if (line.startsWith("event:")) evName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
        }
        if (!dataStr) continue;
        try {
          const obj = JSON.parse(dataStr);
          if (evName === "user" && onUser) onUser(obj);
          else if (evName === "delta" && onDelta) onDelta(obj.text || "");
          else if (evName === "done" && onDone) onDone(obj);
          else if (evName === "error" && onError) onError(obj.error || "Streaming error");
        } catch {}
      }
    }
  },

  // v2.0.0: Entitlements, Analytics, Playground, Security, Snippets, .env Sync, Teams & Revisions
  setPlanTier: (payload) => request("/api/entitlements/plan", { method: "PUT", body: payload }),
  getAnalytics: () => request("/api/analytics"),
  playgroundSend: (spec) => request("/api/playground/send", { method: "POST", body: spec }),
  listSavedRequests: () => request("/api/playground/requests"),
  saveRequest: (spec) => request("/api/playground/requests", { method: "POST", body: spec }),
  deleteSavedRequest: (id) => request(`/api/playground/requests/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getSecurityHygiene: () => request("/api/security/hygiene"),
  scanDirectory: (directory) => request("/api/security/scan", { method: "POST", body: { directory } }),
  verifyAllKeys: () => request("/api/security/verify-all", { method: "POST" }),
  createShareLink: (payload) => request("/api/security/share", { method: "POST", body: payload }),
  getKeySnippets: (id, includeSecret = false) =>
    request(`/api/keys/${encodeURIComponent(id)}/snippets?include_secret=${includeSecret ? "true" : "false"}`),
  syncProjectEnv: (id, ensureGitignore = false) =>
    request(`/api/projects/${encodeURIComponent(id)}/sync-env`, { method: "POST", body: { ensure_gitignore: ensureGitignore } }),
  listTeams: () => request("/api/teams"),
  createTeam: (data) => request("/api/teams", { method: "POST", body: data }),
  deleteTeam: (id) => request(`/api/teams/${encodeURIComponent(id)}`, { method: "DELETE" }),
  addTeamMember: (tid, data) => request(`/api/teams/${encodeURIComponent(tid)}/members`, { method: "POST", body: data }),
  removeTeamMember: (tid, mid) => request(`/api/teams/${encodeURIComponent(tid)}/members/${encodeURIComponent(mid)}`, { method: "DELETE" }),
  listRevisions: () => request("/api/revisions"),
  createRevision: (note) => request("/api/revisions/snapshot", { method: "POST", body: { note } }),
  restoreRevision: (id) => request(`/api/revisions/${encodeURIComponent(id)}/restore`, { method: "POST" }),

  // v2.1.0: Billing, Stripe Subscriptions & Early Access Labs
  billingState: () => request("/api/billing/state"),
  billingCheckout: (payload) => request("/api/billing/checkout", { method: "POST", body: payload }),
  billingPortal: () => request("/api/billing/portal", { method: "POST" }),
  billingCancel: (immediate = false) => request("/api/billing/cancel", { method: "POST", body: { immediate } }),
  billingReactivate: () => request("/api/billing/reactivate", { method: "POST" }),
  saveStripeConfig: (payload) => request("/api/billing/stripe-config", { method: "PUT", body: payload }),
  enhancePrompt: (prompt) => request("/api/early-access/enhance-prompt", { method: "POST", body: { prompt } }),
  checkEnvDrift: (projectId) => request(`/api/early-access/env-drift?project_id=${encodeURIComponent(projectId)}`),
  getRotationPlan: () => request("/api/early-access/rotation-plan"),
};
