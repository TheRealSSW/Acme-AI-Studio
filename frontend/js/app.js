// DevFlow Studio — Main application shell, inspector, customizations, updates & tour wiring

import { api } from "./api.js";
import {
  closeModal,
  openAccount2faModal,
  openAccountSyncModal,
  openChangeAccountPasswordModal,
  openCheckoutModal,
  openCommandPalette,
  openConfirmModal,
  openDbModal,
  openExportVaultModal,
  openImportEnvModal,
  openImportPasswordsCsvModal,
  openImportVaultModal,
  openInviteMemberModal,
  openKeyModal,
  openMasterPasswordModal,
  openPasswordGeneratorModal,
  openPasswordModal,
  openProjectModal,
  openQuickUnlockModal,
  openRecoveryKitModal,
  openRenameStorageModal,
  openRotateKeyModal,
  openRowModal,
  openSecureNoteModal,
  openSnapshotModal,
  openSnippetsModal,
  openStorageItemModal,
  openStripeConfigModal,
  openTeamVaultModal,
  openUpdateModal,
  openWorkflowModal,
  openWorkspaceModal,
} from "./components/modals.js";
import {
  openAgentLogsModal,
  openAiAccountModal,
  openAiProjectModal,
  openAttachContextModal,
  openChatSettingsModal,
  openCustomWebAiModal,
  openGlobalBudgetModal,
  openPromptTemplateModal,
} from "./components/aiModals.js";
import { isTutorialActive, startTutorial, stopTutorial } from "./components/tutorial.js";
import { getEmbedSites, renderAiHubView, renderLiveHistoryHtml, renderLiveMessagesHtml } from "./views/aiHub.js";
import { avatarSvg, providerIcon, uiIcon, workspaceLogo } from "./icons.js";
import { applyAppearanceSettings, copyToClipboard, downloadText, esc, hasFeature, state, toast } from "./state.js";
import { renderDatabasesView } from "./views/databases.js";
import { renderHomeView } from "./views/home.js";
import { renderKeysView } from "./views/keys.js";
import { renderNotesView } from "./views/notes.js";
import { renderPasswordsView } from "./views/passwords.js";
import { renderProjectsView } from "./views/projects.js";
import { renderAnalyticsView } from "./views/analytics.js";
import { renderPlaygroundView } from "./views/playground.js";
import { renderSecurityView } from "./views/security.js";
import { renderTeamsView } from "./views/teams.js";
import { renderPlansView } from "./views/plans.js";
import { handleSpotlightCopy, mountPopoutLogs, renderMiniAiMode, renderSpotlightMode } from "./views/popouts.js";
import { renderActivityView, renderSettingsView, renderWorkflowsView } from "./views/secondary.js";

const APP_URL_PARAMS = new URLSearchParams(window.location.search);
const POPOUT_MODE = APP_URL_PARAMS.get("mode") || "";

let initialCheckDone = false;
let embedResizeObs = null;
let expiryNotifiedThisSession = false;
let lastKnownPullSeq = null;
let lastActivityAt = Date.now();

async function pollSyncState() {
  if (!state.data || state.data.locked) return;
  try {
    const sy = await api.syncStatus();
    if (!state.data) return;
    const prevStatus = state.data.sync?.status;
    const prevLogged = state.data.sync?.logged_in;
    state.data.sync = sy;
    if (lastKnownPullSeq !== null && sy.pull_seq > lastKnownPullSeq) {
      lastKnownPullSeq = sy.pull_seq;
      await refresh(true);
      toast("Synced updates from another device", "success");
      return;
    }
    lastKnownPullSeq = sy.pull_seq;
    if (prevStatus !== sy.status || prevLogged !== sy.logged_in) {
      const lbl = document.getElementById("sidebar-sync-label");
      const dot = document.getElementById("topbar-sync-dot");
      if (lbl) lbl.textContent = sy.logged_in ? (sy.status === "synced" ? "Synced" : sy.status === "pending" ? "Saving…" : sy.status === "syncing" ? "Syncing…" : "Error") : "Sign In";
      if (dot) dot.className = `sync-badge-dot ${sy.logged_in ? (sy.status === "synced" ? "ok" : sy.status === "error" ? "err" : "warn") : ""}`;
    }
  } catch {
    // Non-fatal background poll
  }
}

setInterval(pollSyncState, 15000);
window.addEventListener("focus", () => pollSyncState());

["mousemove", "keydown", "mousedown", "scroll"].forEach((evtName) => {
  window.addEventListener(evtName, () => {
    lastActivityAt = Date.now();
  }, { passive: true });
});

setInterval(async () => {
  if (!state.data || state.data.locked) return;
  if (!state.data.vault?.password_protected) return;
  const mins = Number(state.data.settings?.auto_lock_minutes || 0);
  if (mins <= 0) return;
  if (Date.now() - lastActivityAt >= mins * 60 * 1000) {
    try {
      await api.vaultLock();
      state.revealedSecrets = {};
      state.lockError = "";
      closeModal();
      await refresh(true);
      toast("Vault auto-locked due to inactivity", "warning");
    } catch {
      // Ignore transient lock error
    }
  }
}, 15000);

document.addEventListener("acme:vault-locked", () => {
  if (!state.data?.locked) {
    state.revealedSecrets = {};
    refresh(true);
  }
});

document.addEventListener("acme:auth-required", () => {
  if (!state.data?.auth_required) {
    state.revealedSecrets = {};
    state.revealedPasswords = {};
    state.revealedNotes = {};
    state.pwTotpCache = {};
    closeModal();
    refresh(true);
  }
});

let totpFetchInFlight = false;

async function refreshAllTotps() {
  if (totpFetchInFlight || !state.data || state.data.locked) return;
  const hasAnyTotp = (state.data.passwords || []).some((p) => p.has_totp);
  if (!hasAnyTotp) return;
  totpFetchInFlight = true;
  try {
    const res = await api.getAllPasswordTotps(state.data.workspace?.id);
    if (res?.codes) {
      state.pwTotpCache = { ...(state.pwTotpCache || {}), ...res.codes };
      patchTotpDomInPlace();
    }
  } catch {
    // Non-fatal background refresh
  } finally {
    totpFetchInFlight = false;
  }
}

function patchTotpDomInPlace() {
  const cache = state.pwTotpCache || {};
  for (const [id, info] of Object.entries(cache)) {
    const codeEl = document.querySelector(`[data-totp-code="${id}"]`);
    const secEl = document.querySelector(`[data-totp-sec="${id}"]`);
    const barEl = document.querySelector(`[data-totp-bar="${id}"]`);
    if (codeEl) codeEl.textContent = info.code;
    if (secEl) secEl.textContent = `${info.seconds_remaining}s`;
    if (barEl) {
      const pct = Math.max(0, Math.min(100, Math.round((info.seconds_remaining / (info.period || 30)) * 100)));
      barEl.style.width = `${pct}%`;
    }
  }
}

setInterval(() => {
  if (document.hidden || !state.data || state.data.locked) return;
  if (state.activeTab !== "passwords" && state.activeTab !== "home") return;
  const hasAnyTotp = (state.data.passwords || []).some((p) => p.has_totp);
  if (!hasAnyTotp) return;
  const cache = state.pwTotpCache || {};
  const entries = Object.entries(cache);
  if (!entries.length) {
    refreshAllTotps();
    return;
  }
  let needsFetch = false;
  for (const [, info] of entries) {
    if (typeof info.seconds_remaining === "number") {
      info.seconds_remaining -= 1;
      if (info.seconds_remaining <= 0) needsFetch = true;
    } else {
      needsFetch = true;
    }
  }
  patchTotpDomInPlace();
  if (needsFetch) refreshAllTotps();
}, 1000);

function canCreateKey() {
  if (hasFeature("edit_api_keys")) return true;
  const max = state.data?.entitlements?.limits?.max_keys || 15;
  return (state.data?.api_keys?.length || 0) < max;
}

function canCreateLocalProject() {
  if (hasFeature("edit_storage")) return true;
  const max = state.data?.entitlements?.limits?.max_local_projects || 2;
  const localCount = (state.data?.projects || []).filter((p) => p.kind === "local").length;
  return localCount < max;
}

function ensureFeatureOrUpgrade(feature) {
  if (state.data?.entitlements?.subscriptions_enabled === false) return true;
  if (hasFeature(feature)) return true;
  const ent = state.data?.entitlements || {};
  const reqTier = ent.feature_requirements?.[feature] || "PRO";
  const label = ent.feature_labels?.[feature] || feature;
  toast(`${label} requires the ${reqTier} plan.`, "warning");
  state.activeTab = "plans";
  render();
  openCheckoutModal(reqTier, state.billingCycle || "yearly", refresh);
  return false;
}

document.addEventListener("acme:plan-required", (e) => {
  if (state.data?.entitlements?.subscriptions_enabled === false) return;
  const detail = e.detail || {};
  const reqTier = detail.required_tier || "PRO";
  toast(detail.error || `This feature requires the ${reqTier} plan.`, "warning");
  state.activeTab = "plans";
  render();
  openCheckoutModal(reqTier, state.billingCycle || "yearly", refresh);
});

function syncEmbeddedView() {
  const bridge = window.acmeDesktop;
  if (!bridge?.supportsEmbeddedViews) return;
  const isLiveTab = state.activeTab === "ai" && state.aiSubTab === "live";
  if (!isLiveTab) {
    if (embedResizeObs) {
      embedResizeObs.disconnect();
      embedResizeObs = null;
    }
    bridge.embedHide();
    return;
  }

  const sites = getEmbedSites();
  const active = sites.find((s) => s.id === state.activeEmbedId) || sites[0];
  const mode = bridge.supportsStudioBridge ? state.liveViewMode || "studio" : "live";

  if (mode === "studio") {
    if (embedResizeObs) {
      embedResizeObs.disconnect();
      embedResizeObs = null;
    }
    // Runs safely inside hidden background window even while modals/menus are open
    bridge.embedShow({ id: active.id, url: active.url, mode: "studio" });
    return;
  }

  const hasModal = Boolean(document.getElementById("modal-root")?.innerHTML.trim());
  if (hasModal || state.openMenu || isTutorialActive()) {
    bridge.embedHide();
    return;
  }
  const stage = document.getElementById("ai-embed-stage");
  if (!stage) {
    bridge.embedHide();
    return;
  }
  const rect = stage.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 40) {
    bridge.embedHide();
    return;
  }
  bridge.embedShow({
    id: active.id,
    url: active.url,
    bounds: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
    mode: "live",
  });
  if (embedResizeObs) embedResizeObs.disconnect();
  embedResizeObs = new ResizeObserver(() => {
    const r = stage.getBoundingClientRect();
    if (r.width >= 40 && r.height >= 40 && state.activeTab === "ai" && state.aiSubTab === "live" && state.liveViewMode === "live") {
      bridge.embedBounds({ x: r.left, y: r.top, width: r.width, height: r.height });
    }
  });
  embedResizeObs.observe(stage);
}

function patchLiveStudioDom(snap) {
  const sites = getEmbedSites();
  const site = sites.find((s) => s.id === snap.id) || sites[0];
  const listEl = document.getElementById("live-chat-list");
  if (listEl) {
    listEl.innerHTML = renderLiveHistoryHtml(snap, site);
  }
  const feedEl = document.getElementById("live-messages-feed");
  if (feedEl) {
    const nearBottom = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 120;
    feedEl.innerHTML = renderLiveMessagesHtml(snap, site);
    if (nearBottom) feedEl.scrollTop = feedEl.scrollHeight;
  }
  const titleEl = document.getElementById("live-header-title");
  if (titleEl) {
    const activeChatTitle = snap.chats?.find((c) => c.active)?.title || `${site.name} Studio`;
    titleEl.textContent = activeChatTitle;
  }
  const badgeEl = document.getElementById("live-model-badge");
  if (badgeEl) {
    badgeEl.textContent = snap.modelLabel || "";
    badgeEl.style.display = snap.modelLabel ? "" : "none";
  }
  const sendWrap = document.getElementById("live-send-wrap");
  if (sendWrap) {
    sendWrap.innerHTML = snap.streaming
      ? `<button id="live-send-btn" class="btn btn-secondary ai-send-btn" data-action="live-stop-gen">${uiIcon("stop", 12)} Stop</button>`
      : `<button id="live-send-btn" class="btn btn-primary ai-send-btn" data-action="live-send-prompt" ${state.liveSending ? "disabled" : ""}>${state.liveSending ? "Sending…" : `${uiIcon("send", 13)} Send`}</button>`;
  }
}

if (window.acmeDesktop?.onUpdateStatus) {
  window.acmeDesktop.updaterGetState?.().then((st) => {
    if (st) {
      state.updater = st;
      if (state.data) render();
    }
  }).catch(() => {});
  window.acmeDesktop.onUpdateStatus((st) => {
    state.updater = st;
    if (state.data) render();
  });
}

if (window.acmeDesktop?.onEmbedState) {
  window.acmeDesktop.onEmbedState((payload) => {
    if (!payload?.id) return;
    state.embedState[payload.id] = payload;
    const pill = document.querySelector(".embed-url-pill span:last-child");
    if (pill && payload.id === state.activeEmbedId && payload.url) {
      pill.textContent = payload.url;
    }
  });
}
if (window.acmeDesktop?.onEmbedSnapshot) {
  window.acmeDesktop.onEmbedSnapshot((snap) => {
    if (!snap?.id) return;
    const prev = state.liveSnapshots[snap.id];
    state.liveSnapshots[snap.id] = snap;

    const dot = document.getElementById(`live-dot-${snap.id}`);
    if (dot) {
      dot.className = `live-status-dot ${
        snap.authStatus === "ready"
          ? "ready"
          : snap.authStatus === "needs_login" || snap.authStatus === "needs_verification"
          ? "login"
          : "loading"
      }`;
    }

    if (
      snap.id === state.activeEmbedId &&
      state.activeTab === "ai" &&
      state.aiSubTab === "live" &&
      (state.liveViewMode || "studio") === "studio"
    ) {
      if (prev?.authStatus !== snap.authStatus || !document.getElementById("live-messages-feed")) {
        render();
      } else {
        patchLiveStudioDom(snap);
      }
    }
  });
}
window.addEventListener("resize", () => syncEmbeddedView());
document.addEventListener("acme:modal-closed", () => setTimeout(syncEmbeddedView, 30));

async function refresh(silent = false) {
  try {
    state.data = await api.bootstrap(state.activeWorkspaceId || undefined);
    applyAppearanceSettings(state.data.settings);
    if (state.data.locked) {
      state.revealedSecrets = {};
      window.acmeDesktop?.embedHide();
      render();
      return;
    }
    if (state.data.auth_required) {
      state.revealedSecrets = {};
      state.revealedPasswords = {};
      state.revealedNotes = {};
      state.pwTotpCache = {};
      window.acmeDesktop?.embedHide();
      render();
      return;
    }
    if (state.data.workspace?.id) {
      state.activeWorkspaceId = state.data.workspace.id;
    }
    if (!state.data.projects.some((p) => p.id === state.selectedProjectId)) {
      state.selectedProjectId = state.data.projects[0]?.id || "";
    }
    if (!state.data.databases.some((d) => d.id === state.selectedDbId)) {
      state.selectedDbId = state.data.databases[0]?.id || "";
    }
    state.activeEnvPill = state.data.settings?.default_env || state.data.workspace?.default_env || "Production";
    if (state.data.sync && typeof state.data.sync.pull_seq === "number") {
      lastKnownPullSeq = state.data.sync.pull_seq;
    }
    lastActivityAt = Date.now();
    if (window.acmeDesktop?.hasQuickUnlock) {
      const q = await window.acmeDesktop.hasQuickUnlock().catch(() => ({ available: false }));
      state.quickUnlockAvailable = Boolean(q?.available);
    }
    render();
    if (state.activeTab === "passwords" || state.activeTab === "home") {
      refreshAllTotps();
    }

    const alerts = state.data.expiration_alerts;
    if (!expiryNotifiedThisSession && alerts && alerts.total_alerts > 0) {
      expiryNotifiedThisSession = true;
      const parts = [];
      if (alerts.expired.length) parts.push(`${alerts.expired.length} expired`);
      if (alerts.expiring_soon.length) parts.push(`${alerts.expiring_soon.length} expiring soon`);
      const summary = parts.join(", ");
      window.acmeDesktop?.notify?.({
        title: "Acme AI Studio — Key Expiration Alert",
        body: `Attention: ${summary} API key(s) / PAT(s) need rotation.`,
      });
      toast(`Key alerts: ${summary}`, alerts.expired.length ? "error" : "warning");
    }

    if (!initialCheckDone) {
      initialCheckDone = true;
      if (POPOUT_MODE === "popout-db") {
        const reqDb = APP_URL_PARAMS.get("db") || state.selectedDbId;
        if (reqDb) await loadDbStudio(reqDb);
      } else {
        handleInitialOnboardingAndParams();
      }
    }
  } catch (err) {
    if (!silent) toast(`Failed to load workspace: ${err.message}`, "error");
  }
}

function launchGuidedTour() {
  startTutorial({
    ensureTab: (tab) => {
      if (state.activeTab !== tab) {
        state.activeTab = tab;
        render();
      }
    },
    onComplete: async () => {
      try {
        await api.updateSettings({ tutorial_completed: "true" });
        if (state.data?.settings) state.data.settings.tutorial_completed = "true";
      } catch {
        // Non-fatal
      }
      toast("Tour complete! Replay anytime from Settings.");
    },
  });
}

function handleInitialOnboardingAndParams() {
  const params = new URLSearchParams(window.location.search);
  const reqTab = params.get("tab");
  const reqSub = params.get("sub");
  if (reqSub && ["live", "chat", "agents", "accounts", "prompts", "projects"].includes(reqSub)) {
    state.aiSubTab = reqSub;
  }
  if (reqTab && ["projects", "keys", "databases", "ai", "workflows", "settings", "activity"].includes(reqTab)) {
    state.activeTab = reqTab;
    render();
  }

  // Explicit preview flags (do not mutate persisted state)
  if (params.get("tour") === "1") {
    setTimeout(() => launchGuidedTour(), 180);
    return;
  }
  if (params.get("updates") === "1") {
    setTimeout(() => openUpdateModal(state.data.update_info, { startTourAfter: false }), 180);
    return;
  }
  if (reqTab) return;

  const hasUpdate = Boolean(state.data?.update_info?.has_unseen_update);
  const needsTour = state.data?.settings?.tutorial_completed !== "true";

  if (hasUpdate) {
    setTimeout(() => {
      openUpdateModal(state.data.update_info, {
        startTourAfter: needsTour,
        onAcknowledge: async (startTour) => {
          await refresh(true);
          if (startTour) {
            setTimeout(() => launchGuidedTour(), 240);
          }
        },
      });
    }, 220);
  } else if (needsTour) {
    setTimeout(() => launchGuidedTour(), 260);
  }
}

async function saveSettingAndApply(patch, message) {
  state.data.settings = { ...(state.data.settings || {}), ...patch };
  applyAppearanceSettings(state.data.settings);
  render();
  try {
    const res = await api.updateSettings(patch);
    state.data.settings = { ...state.data.settings, ...res.settings };
    if (message) toast(message);
  } catch (err) {
    toast(err.message, "error");
  }
}

async function loadDbStudio(dbId) {
  if (!dbId) {
    state.selectedDbId = "";
    state.dbTables = [];
    state.tableData = null;
    render();
    return;
  }
  state.selectedDbId = dbId;
  try {
    const res = await api.listTables(dbId);
    state.dbMode = res.mode;
    state.dbTables = res.tables || [];
    state.selectedTable = state.dbTables[0]?.name || null;
    if (state.selectedTable) {
      state.tableData = await api.getTableRows(dbId, state.selectedTable, state.dbSearch);
      state.sqlText = `SELECT * FROM ${state.selectedTable} LIMIT 20;`;
    } else {
      state.tableData = null;
    }
    state.sqlResult = null;
    state.sqlError = null;
  } catch (err) {
    toast(`Studio error: ${err.message}`, "error");
  }
  render();
}

async function loadAiChat(chatId) {
  state.selectedChatId = chatId || "";
  if (!chatId) {
    state.chatMessages = [];
    render();
    return;
  }
  try {
    const res = await api.getAiChatMessages(chatId);
    state.chatMessages = res.messages || [];
    if (res.chat?.account_id) state.activeAccountId = res.chat.account_id;
    if (res.chat?.model) state.activeModel = res.chat.model;
  } catch (err) {
    toast(err.message, "error");
  }
  render();
  const feed = document.getElementById("ai-messages-feed");
  if (feed) feed.scrollTop = feed.scrollHeight;
}

async function ensureActiveChat(aiProjectId = "") {
  if (state.selectedChatId && (state.data?.ai_chats || []).some((c) => c.id === state.selectedChatId)) {
    return state.selectedChatId;
  }
  const accId = state.activeAccountId || state.data?.ai_accounts?.[0]?.id || "";
  const acc = (state.data?.ai_accounts || []).find((a) => a.id === accId);
  const model = state.activeModel || acc?.default_model || "";
  const persona = (state.data?.ai_prompts || []).find((p) => p.id === state.activePersonaId);
  const proj = (state.data?.ai_projects || []).find((p) => p.id === aiProjectId);
  const created = await api.createAiChat({
    workspace_id: state.data.workspace.id,
    ai_project_id: aiProjectId || "",
    account_id: accId,
    model,
    title: "New Chat",
    system_prompt: persona?.system_prompt || proj?.system_prompt || acc?.system_prompt || "",
  });
  state.selectedChatId = created.id;
  state.chatMessages = [];
  await refresh(true);
  return created.id;
}

async function loadProjectFiles(projectId, subpath = null) {
  if (!projectId) {
    state.selectedProjectId = "";
    state.projectFiles = null;
    state.projectSubpath = "";
    state.editingFile = null;
    render();
    return;
  }
  const switchingProject = state.selectedProjectId !== projectId;
  state.selectedProjectId = projectId;
  if (switchingProject) {
    state.projectSubpath = "";
    state.editingFile = null;
  }
  const targetSub = subpath !== null ? subpath : state.projectSubpath || "";
  state.projectSubpath = targetSub;
  try {
    state.projectFiles = await api.listProjectFiles(projectId, targetSub);
  } catch (err) {
    state.projectFiles = { entries: [], subpath: targetSub, note: err?.message || "" };
  }
  render();
}

function renderSidebar() {
  const d = state.data;
  const kpis = d.kpis;
  const localPinned = d.projects.filter((p) => p.kind === "local" && p.pinned).slice(0, 4);
  const cloudMounts = d.projects.filter((p) => p.kind === "cloud").slice(0, 4);
  const sidebarDbs = d.databases.filter((x) => x.pinned_sidebar).slice(0, 6);
  const col = state.collapsedSections;

  const cats = [
    ["All API Keys", "key", kpis.keys_active],
    ["AI & LLM Models", "bot", kpis.categories["AI & LLM Models"] || 0],
    ["Payments & Billing", "card", kpis.categories["Payments & Billing"] || 0],
    ["Cloud & Infrastructure", "cloud", kpis.categories["Cloud & Infrastructure"] || 0],
    ["Webhooks & Services", "webhook", kpis.categories["Webhooks & Services"] || 0],
  ];

  return `
    <aside class="sidebar">
      <div style="position:relative" data-tour="workspace">
        <button class="sidebar-workspace-row" style="width:100%" data-action="toggle-menu" data-menu="workspace">
          <div class="workspace-brand">
            ${workspaceLogo(18)}
            <span class="workspace-name">${esc(d.workspace.name)}</span>
          </div>
          <span class="workspace-switch-icon">${uiIcon("chevronsUpDown", 13)}</span>
        </button>
        ${
          state.openMenu === "workspace"
            ? `<div class="popover-menu left" style="left:10px;right:10px">
                <div style="font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--text-subtle);padding:4px 8px">Workspaces</div>
                ${(d.workspaces || [])
                  .map(
                    (w) => `<button class="popover-item" data-action="switch-workspace" data-id="${esc(w.id)}" style="justify-content:space-between">
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(w.name)}</span>
                      ${w.id === d.workspace.id ? `<span style="color:var(--green-text);font-size:11px">✓</span>` : ""}
                    </button>`
                  )
                  .join("")}
                <div class="popover-divider"></div>
                <button class="popover-item" data-action="open-rename-ws">${uiIcon("pencil", 13)} Rename Workspace</button>
                <button class="popover-item" data-action="open-new-ws">${uiIcon("plus", 13)} New Workspace</button>
                <div class="popover-divider"></div>
                <button class="popover-item" data-action="open-settings">${uiIcon("settings", 13)} Workspace Settings</button>
                <button class="popover-item" data-action="replay-tutorial">${uiIcon("play", 12)} Replay Guided Tour</button>
              </div>`
            : ""
        }
      </div>

      <div class="sidebar-cta-wrap" data-tour="add-resource">
        <div class="split-btn">
          <button class="split-btn-main" data-action="open-add-key">
            ${uiIcon("plus", 14)}
            <span>Add Resource</span>
          </button>
          <button class="split-btn-caret" data-action="toggle-menu" data-menu="add-resource" title="Quick add menu">
            ${uiIcon("chevronDown", 13)}
          </button>
        </div>
        ${
          state.openMenu === "add-resource"
            ? `<div class="popover-menu left" style="left:12px;right:12px;top:40px">
                <button class="popover-item" data-action="open-add-password">${uiIcon("lock", 13)} Add Password</button>
                <button class="popover-item" data-action="open-add-note">${uiIcon("fileCode", 13)} Add Secure Note / SSH</button>
                <button class="popover-item" data-action="open-add-key">${uiIcon("key", 13)} Add API Key</button>
                <button class="popover-item" data-action="open-add-db">${uiIcon("database", 13)} Connect Database</button>
                <button class="popover-item" data-action="open-add-project">${uiIcon("folder", 13)} Link Local Folder</button>
                <button class="popover-item" data-action="open-add-cloud">${uiIcon("cloud", 13)} Mount Cloud Storage</button>
                <div class="popover-divider"></div>
                <button class="popover-item" data-action="open-import-env">${uiIcon("upload", 13)} Import from .env</button>
                <button class="popover-item" data-action="open-add-local-agent">${uiIcon("cpu", 13)} Add Local AI Agent</button>
                <button class="popover-item" data-action="open-add-cloud-ai">${uiIcon("sparkles", 13)} Connect AI Account (No Key)</button>
                <button class="popover-item" data-action="open-add-workflow">${uiIcon("workflow", 13)} New AI Workflow</button>
              </div>`
            : ""
        }
      </div>

      <div class="sidebar-scroll">
        <div class="nav-section">
          <button class="nav-section-header" data-action="toggle-section" data-section="projects">
            <span class="nav-section-title">Projects &amp; Cloud</span>
            <span class="nav-section-chevron ${col.projects ? "collapsed" : ""}">${uiIcon("chevronDown", 12)}</span>
          </button>
          ${
            col.projects
              ? ""
              : `${localPinned
                  .map(
                    (p) => `<button class="nav-item ${state.selectedProjectId === p.id ? "active" : ""}" data-action="select-sidebar-project" data-id="${esc(p.id)}">
                      <span class="nav-item-left">
                        <span class="nav-item-icon">${uiIcon("folder", 14)}</span>
                        <span class="nav-item-label">${esc(p.name)}</span>
                      </span>
                      ${p.badge_label ? `<span class="nav-badge-pill">${esc(p.badge_label)}</span>` : ""}
                    </button>`
                  )
                  .join("")}
                ${cloudMounts
                  .map(
                    (c) => `<button class="nav-item ${state.selectedProjectId === c.id && state.activeTab === "projects" ? "active" : ""}" data-action="select-sidebar-project" data-id="${esc(c.id)}">
                      <span class="nav-item-left">
                        <span class="nav-item-icon">${providerIcon(c.provider, 15)}</span>
                        <span class="nav-item-label">${esc(c.name)}</span>
                      </span>
                    </button>`
                  )
                  .join("")}
                <button class="nav-action" data-action="open-add-project">
                  ${uiIcon("plus", 12)}
                  <span>Add Project Folder / Cloud</span>
                </button>`
          }
        </div>

        <div class="nav-section">
          <button class="nav-section-header" data-action="toggle-section" data-section="keys">
            <span class="nav-section-title">API Key Manager</span>
            <span class="nav-section-chevron ${col.keys ? "collapsed" : ""}">${uiIcon("chevronDown", 12)}</span>
          </button>
          ${
            col.keys
              ? ""
              : `${cats
                  .map(
                    ([label, icon, cnt]) => `<button class="nav-item ${state.activeTab === "keys" && state.selectedCategory === label ? "active" : ""}" data-action="select-category" data-category="${esc(label)}">
                      <span class="nav-item-left">
                        <span class="nav-item-icon">${uiIcon(icon, 14)}</span>
                        <span class="nav-item-label">${esc(label)}</span>
                      </span>
                      <span class="nav-item-count">${cnt}</span>
                    </button>`
                  )
                  .join("")}
                <button class="nav-action" data-action="open-add-key">
                  ${uiIcon("plus", 12)}
                  <span>Add API Key</span>
                </button>`
          }
        </div>

        <div class="nav-section">
          <button class="nav-section-header" data-action="toggle-section" data-section="databases">
            <span class="nav-section-title">Databases</span>
            <span class="nav-section-chevron ${col.databases ? "collapsed" : ""}">${uiIcon("chevronDown", 12)}</span>
          </button>
          ${
            col.databases
              ? ""
              : `${sidebarDbs
                  .map((db) => {
                    const dot =
                      db.health_label === "Healthy"
                        ? "green"
                        : db.health_label === "Degraded"
                        ? "amber"
                        : "gray";
                    return `<button class="nav-item ${state.activeTab === "databases" && state.selectedDbId === db.id ? "active" : ""}" data-action="open-db-studio" data-id="${esc(db.id)}">
                      <span class="nav-item-left">
                        <span class="nav-item-icon">${providerIcon(db.engine, 15)}</span>
                        <span class="nav-item-label">${esc(db.name)}</span>
                      </span>
                      <span class="nav-status-dot ${dot}"></span>
                    </button>`;
                  })
                  .join("")}
                <button class="nav-action" data-action="open-add-db">
                  ${uiIcon("plus", 12)}
                  <span>Connect Database</span>
                </button>`
          }
        </div>

        <div class="nav-section">
          <button class="nav-section-header" data-action="toggle-section" data-section="ai">
            <span class="nav-section-title">AI Agents &amp; Accounts</span>
            <span class="nav-section-chevron ${col.ai ? "collapsed" : ""}">${uiIcon("chevronDown", 12)}</span>
          </button>
          ${
            col.ai
              ? ""
              : `${(d.ai_accounts || []).slice(0, 6).map((a) => {
                  const dot = a.process_running || a.status === "Connected" ? "green" : a.status === "Offline" || a.status === "Error" ? "red" : "gray";
                  return `<button class="nav-item ${state.activeTab === "ai" && state.activeAccountId === a.id ? "active" : ""}" data-action="prompt-ai-account" data-id="${esc(a.id)}">
                    <span class="nav-item-left">
                      <span class="nav-item-icon">${providerIcon(a.provider, 15)}</span>
                      <span class="nav-item-label">${esc(a.name)}</span>
                    </span>
                    <span class="nav-status-dot ${dot}"></span>
                  </button>`;
                }).join("")}
                <button class="nav-action" data-action="open-add-cloud-ai">
                  ${uiIcon("plus", 12)}
                  <span>Add Agent / Cloud AI</span>
                </button>`
          }
        </div>
        <div class="nav-section">
          <div class="nav-section-header" style="cursor:default">
            <span class="nav-section-title">Tools &amp; Admin</span>
          </div>
          ${[
            ["security", "shield", "Security Center"],
            ["analytics", "activity", "Analytics"],
            ["playground", "terminal", "API Playground"],
            ["workflows", "workflow", "Workflows"],
            ["teams", "users", "Teams & History"],
          ]
            .map(
              ([tid, icon, lbl]) => `<button class="nav-item ${state.activeTab === tid ? "active" : ""}" data-action="nav-tab" data-tab="${tid}">
                <span class="nav-item-left">
                  <span class="nav-item-icon">${uiIcon(icon, 14)}</span>
                  <span class="nav-item-label">${lbl}</span>
                </span>
              </button>`
            )
            .join("")}
        </div>
      </div>

      <div class="sidebar-footer">
        <button class="nav-item ${state.activeTab === "settings" ? "active" : ""}" data-action="open-settings" data-tour="settings-nav">
          <span class="nav-item-left">
            <span class="nav-item-icon">${uiIcon("settings", 14)}</span>
            <span class="nav-item-label">Settings</span>
          </span>
        </button>
        <button class="nav-item ${state.activeTab === "activity" ? "active" : ""}" data-action="open-activity">
          <span class="nav-item-left">
            <span class="nav-item-icon">${uiIcon("history", 14)}</span>
            <span class="nav-item-label">Activity Log</span>
          </span>
        </button>
        <div class="sync-status-row" style="text-align:left;width:100%;justify-content:space-between">
          <button data-action="open-account-sync" style="display:flex;align-items:center;gap:6px;background:none;border:none;color:inherit;padding:0;cursor:pointer;font:inherit" title="Manage Account &amp; Cross-Device Cloud Sync">
            <span style="display:flex;color:var(--text-subtle)">${uiIcon("cloud", 12)}</span>
            <span>Cloud Sync</span>
            <span>•</span>
            <span id="sidebar-sync-label" class="sync-online">${d.sync?.logged_in ? (d.sync.status === "synced" ? "Synced" : d.sync.status === "pending" ? "Saving…" : d.sync.status === "syncing" ? "Syncing…" : "Error") : "Sign In"}</span>
          </button>
          <button data-action="open-update-popup" style="background:none;border:none;padding:0;cursor:pointer;font-size:9.5px;color:var(--text-subtle)" title="View release notes">v${esc(d.update_info?.current_version || "1.8.0")}</button>
        </div>
      </div>
    </aside>
  `;
}

function renderTopbar() {
  const ws = state.data.workspace;
  const envColor = state.activeEnvPill === "Production" ? "green" : state.activeEnvPill === "Staging" ? "amber" : "gray";
  return `
    <header class="topbar">
      <div class="breadcrumbs">
        <span class="crumb-item">Acme AI Studio</span>
        <span class="crumb-sep">${uiIcon("chevronRight", 13)}</span>
        <span class="crumb-item">${esc(ws.team_name)}</span>
        <span class="crumb-sep">${uiIcon("chevronRight", 13)}</span>
        <span class="crumb-item current">${esc(ws.workspace_label)}</span>
      </div>

      <div class="topbar-right">
        <button class="global-search-trigger" data-action="open-cmd" data-tour="cmd-search">
          <span class="global-search-left">
            ${uiIcon("search", 13)}
            <span>Search projects, DBs, keys...</span>
          </span>
          <span class="kbd-hint">⌘K</span>
        </button>

        <div class="env-pill-wrap">
          <button class="env-pill-btn" data-action="toggle-menu" data-menu="env">
            <span class="nav-status-dot ${envColor}"></span>
            <span>${esc(state.activeEnvPill)}</span>
            ${uiIcon("chevronDown", 13)}
          </button>
          ${
            state.openMenu === "env"
              ? `<div class="popover-menu" style="min-width:148px">
                  <button class="popover-item" data-action="set-env" data-env="Production"><span class="nav-status-dot green"></span> Production</button>
                  <button class="popover-item" data-action="set-env" data-env="Staging"><span class="nav-status-dot amber"></span> Staging</button>
                  <button class="popover-item" data-action="set-env" data-env="Development"><span class="nav-status-dot gray"></span> Development</button>
                </div>`
              : ""
          }
        </div>

        ${
          state.updater?.status === "downloaded"
            ? `<button class="topbar-update-pill ready" data-action="updater-install" title="Restart to install v${esc(state.updater.latestVersion)}">↻ Install v${esc(state.updater.latestVersion)}</button>`
            : state.updater?.status === "available"
            ? `<button class="topbar-update-pill" data-action="open-settings" title="Update available: v${esc(state.updater.latestVersion)}">↓ v${esc(state.updater.latestVersion)}</button>`
            : ""
        }

        <button class="topbar-lock-btn" data-action="open-spotlight-popout" title="Quick-Copy Spotlight (Ctrl+Shift+Space)">${uiIcon("bolt", 13)}</button>

        <button class="topbar-sync-btn" data-action="open-account-sync" title="${state.data?.sync?.logged_in ? `Synced as ${esc(state.data.sync.email)}` : "Sign in to sync across devices"}">
          <span id="topbar-sync-dot" class="sync-badge-dot ${state.data?.sync?.logged_in ? (state.data.sync.status === "synced" ? "ok" : state.data.sync.status === "error" ? "err" : "warn") : ""}"></span>
          <span>${state.data?.sync?.logged_in ? esc((state.data.sync.display_name || state.data.sync.email).split(" ")[0]) : "Sign In"}</span>
        </button>

        ${
          state.data?.vault?.password_protected
            ? `<button class="topbar-lock-btn" data-action="lock-vault" title="Lock Vault Now">${uiIcon("lock", 14)}</button>`
            : ""
        }

        <button class="avatar-btn" data-action="open-settings" title="${esc(state.data.settings?.user_name || "Alex Rivera")}">
          ${avatarSvg(28)}
        </button>
      </div>
    </header>
  `;
}

function renderTabbar() {
  const d = state.data;
  const kpis = d.kpis;
  const tabs = [
    ["home", "sparkles", "Home", null],
    ["passwords", "lock", "Passwords", kpis.passwords_total || 0],
    ["keys", "key", "API Keys", kpis.keys_active],
    ["notes", "fileCode", "Notes & SSH", kpis.notes_total || 0],
    ["databases", "database", "Databases", kpis.dbs_connected],
    ["projects", "folder", "Projects", kpis.projects_local + kpis.projects_cloud],
    ["ai", "cpu", "AI Hub", d.ai_summary?.total_accounts || 0],
  ];
  return `
    <nav class="tabbar" data-tour="tabbar">
      ${tabs
        .map(
          ([id, icon, label, badge]) => `<button class="tab-btn ${state.activeTab === id ? "active" : ""}" data-action="switch-tab" data-tab="${id}">
            ${uiIcon(icon, 14)}
            <span>${esc(label)}</span>
            ${badge !== null ? `<span class="tab-badge">${badge}</span>` : ""}
          </button>`
        )
        .join("")}
    </nav>
  `;
}

function renderInspector() {
  const d = state.data;
  const healthDbs = d.databases.filter((x) => x.health_label === "Healthy" || x.health_label === "Local").slice(0, 3);
  const selectedProj = d.projects.find((p) => p.id === state.selectedProjectId) || d.projects[0] || null;
  const linkedDbs = selectedProj ? d.databases.filter((x) => selectedProj.linked_db_ids.includes(x.id)) : [];
  const linkedKeys = selectedProj ? d.api_keys.filter((x) => selectedProj.linked_key_ids.includes(x.id)) : [];
  const linkedCloud = selectedProj?.linked_cloud_id ? d.projects.find((x) => x.id === selectedProj.linked_cloud_id) : null;

  return `
    <aside class="inspector" data-tour="inspector">
      <section>
        <div class="inspector-section-title">Quick Actions</div>
        <div class="quick-tiles">
          <button class="quick-tile" data-action="open-add-key">
            <span class="quick-tile-icon">${uiIcon("keyTile", 21)}</span>
            <span class="quick-tile-label">Add API Key</span>
            <span class="quick-tile-providers">
              ${providerIcon("openai", 14)}
              ${providerIcon("anthropic", 14)}
              ${providerIcon("stripe", 14)}
              ${providerIcon("aws", 15)}
            </span>
          </button>

          <button class="quick-tile" data-action="open-add-db">
            <span class="quick-tile-icon">${uiIcon("database", 21)}</span>
            <span class="quick-tile-label">Connect Database</span>
            <span class="quick-tile-providers">
              ${providerIcon("postgres", 15)}
              ${providerIcon("mongodb", 14)}
              ${providerIcon("redis", 14)}
            </span>
          </button>

          <button class="quick-tile" data-action="open-add-project">
            <span class="quick-tile-icon">${uiIcon("folder", 21)}</span>
            <span class="quick-tile-label">Link Local Folder</span>
            <span class="quick-tile-providers"></span>
          </button>

          <button class="quick-tile" data-action="open-add-cloud">
            <span class="quick-tile-icon">${uiIcon("cloud", 21)}</span>
            <span class="quick-tile-label">Mount Cloud Storage</span>
            <span class="quick-tile-providers">
              ${providerIcon("aws-s3", 15)}
              ${providerIcon("google", 14)}
              ${providerIcon("azure", 14)}
            </span>
          </button>
        </div>
      </section>

      <section>
        <div class="inspector-section-title">Connected Database Health</div>
        ${
          healthDbs.length
            ? `<div class="health-list">
                ${healthDbs
                  .map(
                    (db) => `<button class="health-item" data-action="open-db-studio" data-id="${esc(db.id)}" style="text-align:left;width:100%">
                      <span class="health-item-icon">${providerIcon(db.engine, 22)}</span>
                      <span class="health-item-body">
                        <div class="health-item-name">${esc(db.name)}</div>
                        <div class="health-item-meta">
                          <span>${db.latency_ms}ms</span>
                          <span>•</span>
                          <span>${esc(db.metric_label)}</span>
                          <span>•</span>
                          <span class="health-ok">${esc(db.health_label)}</span>
                        </div>
                      </span>
                    </button>`
                  )
                  .join("")}
              </div>`
            : `<div class="inspector-empty">
                <span>No databases connected yet. Ping &amp; latency stats appear here automatically.</span>
                <button class="inspector-empty-link" data-action="open-add-db">+ Connect a database</button>
              </div>`
        }
      </section>

      <section>
        <div class="inspector-section-title">Active Project Link</div>
        ${
          selectedProj
            ? `<div class="project-link-grid">
                <div class="project-link-row">
                  <span class="project-link-key">Selected:</span>
                  <span class="project-link-val project-link-selected">
                    ${selectedProj.kind === "cloud" ? providerIcon(selectedProj.provider, 13) : uiIcon("folder", 13)}
                    <span>${esc(selectedProj.name)}</span>
                  </span>
                </div>
                <div class="project-link-row">
                  <span class="project-link-key">Linked DBs:</span>
                  <span class="project-link-val">
                    ${linkedDbs.length ? linkedDbs.map((x) => esc(x.name)).join("<br/>") : "None linked"}
                  </span>
                </div>
                <div class="project-link-row">
                  <span class="project-link-key">Active Keys:</span>
                  <span class="project-link-val">
                    ${linkedKeys.length ? linkedKeys.map((x) => esc(x.name.replace(" Prod", ""))).join("<br/>") : "None linked"}
                  </span>
                </div>
                <div class="project-link-row">
                  <span class="project-link-key">Cloud Sync:</span>
                  <span class="project-link-val">${linkedCloud ? esc(linkedCloud.name) : "—"}</span>
                </div>
              </div>`
            : `<div class="inspector-empty">
                <span>Link a project folder to connect its databases, API keys, and cloud sync bucket in one place.</span>
                <button class="inspector-empty-link" data-action="open-add-project">+ Link a local folder</button>
              </div>`
        }
      </section>
    </aside>
  `;
}

function renderMainContent() {
  switch (state.activeTab) {
    case "home":
      return renderHomeView();
    case "notes":
      return renderNotesView();
    case "projects":
      return renderProjectsView();
    case "passwords":
      return renderPasswordsView();
    case "databases":
      return renderDatabasesView();
    case "ai":
      return renderAiHubView();
    case "analytics":
      return renderAnalyticsView();
    case "playground":
      return renderPlaygroundView();
    case "security":
      return renderSecurityView();
    case "teams":
      return renderTeamsView();
    case "plans":
      return state.data?.entitlements?.subscriptions_enabled === false ? renderHomeView() : renderPlansView();
    case "workflows":
      return renderWorkflowsView();
    case "settings":
      return renderSettingsView();
    case "activity":
      return renderActivityView();
    case "keys":
    default:
      return renderKeysView();
  }
}

function renderLockScreen() {
  const fp = state.data?.vault?.fingerprint || "encrypted";
  return `
    <div class="lock-screen">
      <form id="vault-unlock-form" class="lock-card">
        <div class="lock-icon-wrap">${uiIcon("lock", 26)}</div>
        <div class="lock-title">Acme AI Studio is Locked</div>
        <div class="lock-sub">Enter your master password to decrypt and unlock your local API keys, PATs, and vault secrets.</div>
        <span class="lock-fingerprint">Vault Key: ${esc(fp)}</span>
        ${state.lockError ? `<div class="lock-error">${esc(state.lockError)}</div>` : ""}
        <input id="vault-unlock-input" name="password" type="password" class="form-input" style="width:100%;text-align:center" placeholder="Master password" autocomplete="current-password" autofocus required />
        <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center">${uiIcon("lock", 13)} Unlock Vault</button>
        ${
          state.quickUnlockAvailable && window.acmeDesktop?.getQuickUnlock
            ? `<button type="button" class="btn btn-secondary" style="width:100%;justify-content:center" data-action="quick-unlock-vault">Unlock with OS Keychain</button>`
            : ""
        }
        <button type="button" class="btn-link" style="background:none;border:none;color:var(--text-muted);font-size:11.5px;cursor:pointer;padding:2px 0" data-action="logout-from-lock">Sign Out / Switch Account</button>
      </form>
    </div>
  `;
}

function renderAuthGate() {
  const sy = state.data?.sync || {};
  const mode = state.authMode === "register" ? "register" : state.authMode === "recover" ? "recover" : "login";
  const backendMode = state.authBackendMode || sy.last_mode || "server";
  const defaultServer = sy.default_server_url || sy.hosted_server_url || "https://acme-ai-studio-sync.willemsensamuel03.workers.dev";
  const serverVal = state.authServerDraft || sy.last_server_url || defaultServer;
  const folderVal = state.authFolderDraft || sy.last_sync_folder || "";
  const emailVal = state.authEmailDraft || sy.last_email || "";
  const dispVal = state.authDisplayDraft || "";
  const detected = sy.detected_folders || [];
  const online = Boolean(sy.backend_online);
  const rememberChecked = Boolean(state.authRememberDraft);
  const showTotp = mode === "login" && Boolean(state.authTotpRequired);

  return `
    <div class="auth-gate-screen">
      <form id="auth-gate-form" class="auth-gate-card">
        <div class="auth-gate-brand">
          ${workspaceLogo(34)}
          <div>
            <div class="auth-gate-title">Acme AI Studio</div>
            <div class="auth-gate-sub">Sign in to unlock your encrypted workspace</div>
          </div>
        </div>

        <div class="auth-status-row">
          <span class="auth-status-pill ${online ? "online" : "offline"}">
            <span class="status-dot ${online ? "active" : "expiring"}"></span>
            <span>${online ? "Cloud Backend Online" : "Offline — Local Backend Available"}</span>
          </span>
          <span style="font-size:10.5px;color:var(--text-subtle)">v${esc(state.data?.app_version || "3.1.0")}</span>
        </div>

        <div class="segmented-group" style="width:100%">
          <button type="button" class="seg-btn ${mode === "login" ? "active" : ""}" data-action="set-auth-gate-mode" data-mode="login" style="flex:1">Sign In</button>
          <button type="button" class="seg-btn ${mode === "register" ? "active" : ""}" data-action="set-auth-gate-mode" data-mode="register" style="flex:1">Create Account</button>
        </div>

        ${state.authError ? `<div class="lock-error" style="width:100%">${esc(state.authError)}</div>` : ""}

        ${
          mode === "register"
            ? `<div class="form-field full">
                <label class="form-label">Display Name</label>
                <input name="display_name" class="form-input" placeholder="Alex Rivera" value="${esc(dispVal)}" />
              </div>`
            : ""
        }

        <div class="form-field full">
          <label class="form-label">Email</label>
          <input id="auth-gate-email" name="email" type="email" class="form-input" placeholder="you@example.com" value="${esc(emailVal)}" autocomplete="username" required />
        </div>

        ${
          mode === "recover"
            ? `<div class="form-field full">
                <label class="form-label">Emergency Recovery Key</label>
                <input name="recovery_key" class="form-input" placeholder="ACME-XXXX-XXXX-XXXX-..." required />
              </div>
              <div class="form-field full">
                <label class="form-label">New Password (minimum 8 characters)</label>
                <input id="auth-gate-password" name="password" type="password" class="form-input" placeholder="Choose a new password" minlength="8" autocomplete="new-password" required />
              </div>`
            : `<div class="form-field full">
                <label class="form-label">Password</label>
                <input id="auth-gate-password" name="password" type="password" class="form-input" placeholder="${mode === "register" ? "Minimum 8 characters" : "Enter your password"}" ${mode === "register" ? 'minlength="8"' : ""} autocomplete="${mode === "register" ? "new-password" : "current-password"}" value="${esc(state.authPasswordDraft || "")}" required />
              </div>`
        }

        ${
          showTotp
            ? `<div class="form-field full">
                <label class="form-label">2FA Authenticator Code (6 digits)</label>
                <input id="auth-gate-totp" name="totp_code" class="form-input" placeholder="123456" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required />
              </div>`
            : ""
        }

        <label class="auth-remember-box">
          <input type="checkbox" name="remember_device" ${rememberChecked ? "checked" : ""} />
          <span>
            <strong>Remember this device</strong>
            <small>Stay signed in when reopening Acme AI Studio. Leave unchecked to require login every time.</small>
          </span>
        </label>

        <details class="dev-sandbox-details" style="width:100%" ${backendMode === "folder" ? "open" : ""}>
          <summary>Sync Backend Options</summary>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
            <div class="segmented-group">
              <button type="button" class="seg-btn ${backendMode === "server" ? "active" : ""}" data-action="set-auth-backend" data-backend="server">Acme Cloud Server</button>
              <button type="button" class="seg-btn ${backendMode === "folder" ? "active" : ""}" data-action="set-auth-backend" data-backend="folder">Cloud Drive Folder</button>
            </div>
            ${
              backendMode === "folder"
                ? `<div class="form-field full">
                    <label class="form-label">Cloud-Synced Folder</label>
                    <div style="display:flex;gap:6px">
                      <input id="auth-gate-folder" name="sync_folder" class="form-input" value="${esc(folderVal)}" placeholder="Select OneDrive, iCloud, Dropbox, or Google Drive..." required />
                      <button type="button" class="btn btn-secondary btn-sm" data-action="auth-pick-folder">Browse</button>
                    </div>
                    ${
                      detected.length
                        ? `<div class="cloud-folder-pills">${detected.map((f) => `<button type="button" class="preset-pill" data-action="auth-select-folder" data-path="${esc(f.path)}">${esc(f.label)}</button>`).join("")}</div>`
                        : ""
                    }
                  </div>`
                : `<div class="form-field full">
                    <label class="form-label">Cloud Backend URL (Cloudflare Workers or Self-Hosted)</label>
                    <input id="auth-gate-server" name="server_url" type="url" class="form-input" value="${esc(serverVal)}" placeholder="https://acme-ai-studio-sync.<subdomain>.workers.dev" />
                    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
                      <button type="button" class="btn btn-secondary btn-sm" data-action="auth-test-server">Test Connection</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-action="auth-save-server">Save as Default</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-action="auth-use-hosted">Use Cloud</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-action="auth-reset-server">Use Local</button>
                    </div>
                    ${
                      state.authServerProbe
                        ? `<div class="probe-status-pill ${state.authServerProbe.ok ? "ok" : "err"}" style="margin-top:6px">
                            ${
                              state.authServerProbe.ok
                                ? `✓ ${esc(state.authServerProbe.service || "sync-server")}${state.authServerProbe.version ? ` v${esc(state.authServerProbe.version)}` : ""} · ${state.authServerProbe.latency_ms}ms · Zero-Knowledge`
                                : `✗ ${esc(state.authServerProbe.error || "Connection failed")}`
                            }
                          </div>`
                        : ""
                    }
                  </div>`
            }
          </div>
        </details>

        <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;padding:10px 14px" ${state.authSubmitting ? "disabled" : ""}>
          ${
            state.authSubmitting
              ? (mode === "register" ? "Creating Account…" : mode === "recover" ? "Recovering Vault…" : "Signing In…")
              : mode === "register"
              ? "Create Account & Sign In"
              : mode === "recover"
              ? "Recover Account & Set Password"
              : showTotp
              ? "Verify 2FA & Sign In"
              : "Sign In"
          }
        </button>

        <button type="button" class="btn-link" data-action="set-auth-gate-mode" data-mode="${mode === "recover" ? "login" : "recover"}" style="background:none;border:none;color:var(--indigo-text,#93c5fd);font-size:11.5px;cursor:pointer;padding:2px 0;align-self:center">
          ${mode === "recover" ? "← Back to Sign In" : "Forgot password? Use Recovery Key"}
        </button>

        <div style="font-size:10.5px;color:var(--text-subtle);text-align:center;line-height:1.4">
          Zero-knowledge AES-256-GCM &amp; PBKDF2-SHA256 encryption — your vault secrets never leave this device unencrypted.
        </div>
      </form>
    </div>
  `;
}

function render() {
  const root = document.getElementById("app");
  if (!root || !state.data) return;

  if (POPOUT_MODE === "popout-logs") {
    if (!root.dataset.logsMounted) {
      root.dataset.logsMounted = "1";
      mountPopoutLogs(APP_URL_PARAMS.get("id") || "");
    }
    return;
  }

  if (state.data.locked) {
    window.acmeDesktop?.embedHide();
    root.innerHTML = renderLockScreen();
    document.getElementById("vault-unlock-input")?.focus();
    return;
  }

  if (state.data.auth_required) {
    window.acmeDesktop?.embedHide();
    if (POPOUT_MODE === "spotlight" || POPOUT_MODE === "mini-ai" || POPOUT_MODE === "popout-db") {
      root.innerHTML = `<div class="auth-gate-screen"><div class="auth-gate-card" style="text-align:center;gap:12px">
        ${workspaceLogo(28)}
        <div class="auth-gate-title">Sign In Required</div>
        <div class="auth-gate-sub">Open the main Acme AI Studio window and log in to unlock this view.</div>
        <button class="btn btn-secondary" data-action="close-popout-self" style="align-self:center">Close</button>
      </div></div>`;
      return;
    }
    root.innerHTML = renderAuthGate();
    const target = state.authEmailDraft || state.data?.sync?.last_email
      ? document.getElementById("auth-gate-password")
      : document.getElementById("auth-gate-email");
    target?.focus();
    return;
  }

  if (POPOUT_MODE === "spotlight") {
    root.innerHTML = renderSpotlightMode();
    const inp = document.getElementById("spotlight-search");
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    return;
  }
  if (POPOUT_MODE === "mini-ai") {
    root.innerHTML = renderMiniAiMode();
    return;
  }
  if (POPOUT_MODE === "popout-db") {
    root.classList.add("hide-inspector");
    root.innerHTML = `
      <div class="app-shell" style="display:flex;flex-direction:column;height:100vh">
        <div class="mini-ai-head" style="padding:10px 16px;border-bottom:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between">
          <div style="display:flex;align-items:center;gap:8px">
            ${uiIcon("database", 15)}
            <strong style="color:#eef2fa;font-size:13px">Acme AI Studio — Database Studio</strong>
          </div>
          <button class="btn-icon" data-action="close-popout-self" title="Close window">${uiIcon("x", 15)}</button>
        </div>
        <main class="main-canvas" style="flex:1;overflow-y:auto">${renderDatabasesView()}</main>
      </div>
    `;
    return;
  }

  const activeEl = document.activeElement;
  const activeId = activeEl?.id;
  const selStart = activeEl?.selectionStart;

  const settings = state.data.settings || {};
  const WIDE_TABS = new Set(["home", "passwords", "notes", "plans", "analytics", "playground", "security", "teams", "workflows", "settings"]);
  const hideForEditor = state.activeTab === "projects" && Boolean(state.editingFile);
  root.classList.toggle("hide-inspector", settings.show_inspector === "false" || WIDE_TABS.has(state.activeTab) || hideForEditor);

  root.innerHTML = `
    <div class="shell-body">
      ${renderSidebar()}
      <div class="content-shell">
        ${renderTopbar()}
        ${renderTabbar()}
        <div class="workspace-split">
          <main class="main-canvas">${renderMainContent()}</main>
          ${renderInspector()}
        </div>
      </div>
    </div>
  `;

  if (activeId) {
    const next = document.getElementById(activeId);
    if (next && typeof next.focus === "function") {
      next.focus();
      if (typeof selStart === "number" && typeof next.setSelectionRange === "function") {
        next.setSelectionRange(selStart, selStart);
      }
    }
  }
  const edEl = document.getElementById("storage-file-editor");
  const gutterEl = document.getElementById("storage-editor-gutter");
  if (edEl && gutterEl) {
    edEl.addEventListener("scroll", () => { gutterEl.scrollTop = edEl.scrollTop; });
    const updateCursor = () => {
      const posEl = document.getElementById("storage-cursor-pos");
      if (!posEl) return;
      const before = edEl.value.slice(0, edEl.selectionStart || 0);
      const lines = before.split("\n");
      posEl.textContent = `Ln ${lines.length}, Col ${lines[lines.length - 1].length + 1}`;
    };
    edEl.addEventListener("keyup", updateCursor);
    edEl.addEventListener("click", updateCursor);
    updateCursor();
  }
  syncEmbeddedView();
}

// ---------------- Delegated Event Handling ----------------
document.addEventListener("click", async (e) => {
  const actionEl = e.target.closest("[data-action]");
  if (!actionEl) {
    if (state.openMenu) {
      state.openMenu = null;
      render();
    }
    return;
  }

  const action = actionEl.dataset.action;
  const id = actionEl.dataset.id;

  if (action === "toggle-menu") {
    e.stopPropagation();
    const menu = actionEl.dataset.menu;
    state.openMenu = state.openMenu === menu ? null : menu;
    render();
    return;
  }

  state.openMenu = null;

  try {
    switch (action) {
      case "toggle-section": {
        const sec = actionEl.dataset.section;
        state.collapsedSections[sec] = !state.collapsedSections[sec];
        render();
        return;
      }

      case "nav-tab":
      case "switch-tab": {
        const requestedTab = actionEl.dataset.tab || "home";
        const tab = requestedTab === "plans" && state.data?.entitlements?.subscriptions_enabled === false ? "home" : requestedTab;
        state.activeTab = tab;
        state.openMenu = null;
        if (tab === "databases") {
          await loadDbStudio(state.selectedDbId);
          return;
        }
        if (tab === "projects") {
          await loadProjectFiles(state.selectedProjectId);
          return;
        }
        if (tab === "analytics" && hasFeature("analytics_dashboard")) {
          state.analyticsData = await api.getAnalytics().catch(() => null);
        }
        if (tab === "security") {
          state.hygieneData = await api.getSecurityHygiene().catch(() => null);
        }
        if (tab === "teams") {
          const revRes = await api.listRevisions().catch(() => ({ revisions: [] }));
          state.revisionsList = revRes.revisions || [];
        }
        render();
        if (tab === "passwords" || tab === "home") {
          refreshAllTotps();
        }
        return;
      }

      case "select-category": {
        state.activeTab = "keys";
        state.selectedCategory = actionEl.dataset.category;
        state.selectedChip = "All";
        render();
        return;
      }

      case "select-chip": {
        state.selectedChip = actionEl.dataset.chip;
        render();
        return;
      }

      case "set-sort": {
        state.sortBy = actionEl.dataset.sort;
        render();
        return;
      }

      case "set-env": {
        state.activeEnvPill = actionEl.dataset.env;
        await saveSettingAndApply({ default_env: state.activeEnvPill }, `Active environment set to ${state.activeEnvPill}`);
        return;
      }

      case "set-accent":
        await saveSettingAndApply({ accent_color: actionEl.dataset.color }, "Accent color updated");
        return;
      case "set-theme":
        await saveSettingAndApply({ surface_theme: actionEl.dataset.theme }, `Theme set to ${actionEl.dataset.theme}`);
        return;
      case "set-density":
        await saveSettingAndApply({ ui_density: actionEl.dataset.density }, `Density set to ${actionEl.dataset.density}`);
        return;
      case "set-font-scale":
        await saveSettingAndApply({ font_scale: actionEl.dataset.scale }, `Font size set to ${actionEl.dataset.scale}px`);
        return;

      case "replay-tutorial":
        launchGuidedTour();
        return;

      case "open-update-popup":
        openUpdateModal(state.data.update_info, {
          startTourAfter: false,
          onAcknowledge: () => refresh(true),
        });
        return;

      case "open-rename-ws":
        openWorkspaceModal(state.data.workspace, refresh);
        return;

      case "open-new-ws":
        openWorkspaceModal(null, refresh);
        return;

      case "clear-workspace-data": {
        const ok = await openConfirmModal({
          title: "Clear ALL workspace data?",
          message: "This deletes ALL API keys, passwords, secure notes, databases, projects, workflows, and logs in this workspace. This cannot be undone.",
          confirmLabel: "Delete Everything",
          danger: true,
        });
        if (!ok) return;
        await api.clearWorkspaceData(state.data.workspace.id);
        state.revealedSecrets = {};
        state.revealedPasswords = {};
        state.revealedNotes = {};
        state.keyTestResults = {};
        state.selectedProjectId = "";
        state.selectedDbId = "";
        toast("Workspace cleared cleanly", "warning");
        await refresh();
        return;
      }

      case "switch-workspace": {
        state.activeWorkspaceId = id;
        state.openMenu = null;
        state.revealedSecrets = {};
        state.revealedPasswords = {};
        state.revealedNotes = {};
        state.pwTotpCache = {};
        await refresh();
        toast(`Switched to "${state.data.workspace.name}"`);
        return;
      }

      case "dismiss-onboarding": {
        await saveSettingAndApply({ onboarding_dismissed: "true" }, "Checklist dismissed");
        return;
      }

      case "set-auth-gate-mode": {
        const f = document.getElementById("auth-gate-form");
        if (f) {
          const fd = new FormData(f);
          state.authEmailDraft = String(fd.get("email") || "");
          state.authDisplayDraft = String(fd.get("display_name") || state.authDisplayDraft || "");
          if (fd.has("server_url")) state.authServerDraft = String(fd.get("server_url") || "");
          if (fd.has("sync_folder")) state.authFolderDraft = String(fd.get("sync_folder") || "");
          state.authRememberDraft = Boolean(f.querySelector('[name="remember_device"]')?.checked);
        }
        state.authMode = actionEl.dataset.mode === "register" ? "register" : actionEl.dataset.mode === "recover" ? "recover" : "login";
        state.authTotpRequired = false;
        state.authError = "";
        render();
        return;
      }
      case "set-auth-backend": {
        const f = document.getElementById("auth-gate-form");
        if (f) {
          const fd = new FormData(f);
          state.authEmailDraft = String(fd.get("email") || "");
          state.authDisplayDraft = String(fd.get("display_name") || state.authDisplayDraft || "");
          if (fd.has("server_url")) state.authServerDraft = String(fd.get("server_url") || "");
          if (fd.has("sync_folder")) state.authFolderDraft = String(fd.get("sync_folder") || "");
          state.authRememberDraft = Boolean(f.querySelector('[name="remember_device"]')?.checked);
        }
        state.authBackendMode = actionEl.dataset.backend === "folder" ? "folder" : "server";
        state.authError = "";
        render();
        return;
      }
      case "auth-pick-folder": {
        const res = await api.pickFolder().catch(() => ({ path: null }));
        if (res?.path) {
          state.authFolderDraft = res.path;
          const inp = document.getElementById("auth-gate-folder");
          if (inp) inp.value = res.path;
        }
        return;
      }
      case "auth-select-folder": {
        state.authFolderDraft = actionEl.dataset.path || "";
        const inp = document.getElementById("auth-gate-folder");
        if (inp) inp.value = state.authFolderDraft;
        return;
      }
      case "auth-test-server": {
        const inp = document.getElementById("auth-gate-server");
        const url = (inp?.value || state.data?.sync?.default_server_url || "").trim();
        state.authServerDraft = url;
        state.authServerProbe = null;
        actionEl.disabled = true;
        actionEl.textContent = "Testing…";
        try {
          state.authServerProbe = await api.syncTestServer(url);
        } catch (err) {
          state.authServerProbe = { ok: false, error: err.message };
        }
        render();
        return;
      }
      case "auth-save-server": {
        const inp = document.getElementById("auth-gate-server");
        const url = (inp?.value || "").trim();
        try {
          const sy = await api.syncSetDefaultServer(url);
          if (state.data) state.data.sync = sy;
          state.authServerDraft = url || sy.default_server_url;
          toast(url ? "Default cloud backend saved" : "Reset to local embedded backend", "success");
          render();
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }
      case "auth-use-hosted": {
        const hosted = state.data?.sync?.hosted_server_url || "https://acme-ai-studio-sync.willemsensamuel03.workers.dev";
        try {
          const sy = await api.syncSetDefaultServer(hosted);
          if (state.data) state.data.sync = sy;
          state.authServerDraft = hosted;
          state.authServerProbe = null;
          toast("Switched to hosted Acme Cloud Sync", "success");
          render();
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }
      case "auth-reset-server": {
        const localUrl = state.data?.sync?.local_server_url || "http://127.0.0.1:4899";
        try {
          const sy = await api.syncSetDefaultServer(localUrl);
          if (state.data) state.data.sync = sy;
          state.authServerDraft = localUrl;
          state.authServerProbe = null;
          toast("Switched to local embedded backend (127.0.0.1:4899)", "success");
          render();
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }
      case "settings-test-server": {
        const inp = document.getElementById("settings-sync-server-url");
        const url = (inp?.value || state.data?.sync?.default_server_url || "").trim();
        state.settingsServerDraft = url;
        actionEl.disabled = true;
        actionEl.textContent = "Testing…";
        try {
          state.settingsServerProbe = await api.syncTestServer(url);
        } catch (err) {
          state.settingsServerProbe = { ok: false, error: err.message };
        }
        render();
        return;
      }
      case "settings-save-server": {
        const inp = document.getElementById("settings-sync-server-url");
        const url = (inp?.value || "").trim();
        try {
          const sy = await api.syncSetDefaultServer(url);
          if (state.data) state.data.sync = sy;
          state.settingsServerDraft = url || sy.default_server_url;
          toast(url ? "Cloud backend saved as default" : "Reset to local embedded backend", "success");
          render();
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }
      case "settings-use-hosted": {
        const hosted = state.data?.sync?.hosted_server_url || "https://acme-ai-studio-sync.willemsensamuel03.workers.dev";
        try {
          const sy = await api.syncSetDefaultServer(hosted);
          if (state.data) state.data.sync = sy;
          state.settingsServerDraft = hosted;
          state.settingsServerProbe = null;
          toast("Switched to hosted Acme Cloud Sync", "success");
          render();
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }
      case "settings-reset-server": {
        const localUrl = state.data?.sync?.local_server_url || "http://127.0.0.1:4899";
        try {
          const sy = await api.syncSetDefaultServer(localUrl);
          if (state.data) state.data.sync = sy;
          state.settingsServerDraft = localUrl;
          state.settingsServerProbe = null;
          toast("Switched to local embedded backend (127.0.0.1:4899)", "success");
          render();
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }
      case "open-account-2fa":
        openAccount2faModal(() => refresh(true));
        return;
      case "open-recovery-kit":
        openRecoveryKitModal(() => refresh(true));
        return;
      case "open-change-account-pw":
        openChangeAccountPasswordModal(() => refresh(true));
        return;
      case "import-local-ssh": {
        try {
          const res = await api.importLocalSshKeys(state.data?.workspace?.id);
          if (res.imported > 0) toast(`Imported ${res.imported} SSH key(s) from ~/.ssh${res.skipped ? ` (${res.skipped} already in vault)` : ""}`, "success");
          else if (res.found > 0) toast(`All ${res.found} SSH key(s) in ~/.ssh are already in your vault`, "info");
          else toast("No private SSH keys found in ~/.ssh", "warning");
          await refresh(true);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      }
      case "updater-check": {
        if (window.acmeDesktop?.updaterCheck) {
          state.updater = { ...(state.updater || {}), status: "checking", error: "" };
          render();
          try {
            state.updater = await window.acmeDesktop.updaterCheck();
          } catch (err) {
            state.updater = { ...(state.updater || {}), status: "error", error: err.message };
          }
          render();
        } else {
          window.open("https://github.com/TheRealSSW/Acme-AI-Studio/releases/latest", "_blank");
        }
        return;
      }
      case "updater-download": {
        if (window.acmeDesktop?.updaterDownload) {
          state.updater = await window.acmeDesktop.updaterDownload();
          render();
        } else {
          window.open(state.updater?.releaseUrl || "https://github.com/TheRealSSW/Acme-AI-Studio/releases/latest", "_blank");
        }
        return;
      }
      case "updater-install": {
        if (window.acmeDesktop?.updaterInstall) {
          await window.acmeDesktop.updaterInstall();
        } else {
          window.open(state.updater?.releaseUrl || "https://github.com/TheRealSSW/Acme-AI-Studio/releases/latest", "_blank");
        }
        return;
      }
      case "open-releases-page": {
        const target = actionEl.dataset.url || state.updater?.releaseUrl || "https://github.com/TheRealSSW/Acme-AI-Studio/releases/latest";
        if (window.acmeDesktop?.openExternal) await window.acmeDesktop.openExternal({ url: target });
        else window.open(target, "_blank");
        return;
      }
      case "migrate-vault-v2": {
        actionEl.disabled = true;
        actionEl.textContent = "Upgrading…";
        try {
          const res = await api.vaultMigrateV2();
          if (state.data && res.vault) state.data.vault = res.vault;
          toast(`Upgraded ${res.migrated || 0} secret(s) to AES-256-GCM`, "success");
          await refresh(true);
        } catch (err) {
          toast(err.message, "error");
          render();
        }
        return;
      }
      case "copy-diagnostics": {
        const v = state.data?.vault || {};
        const sy = state.data?.sync || {};
        const diag = {
          app: "Acme AI Studio",
          version: state.data?.update_info?.current_version || state.data?.app_version || "3.0.0",
          platform: window.acmeDesktop?.platform || navigator.platform,
          electron: Boolean(window.acmeDesktop?.isElectron),
          cipher: v.algorithm || "unknown",
          cipher_version: v.cipher_version || "unknown",
          kdf_iterations: v.kdf_iterations || 0,
          legacy_v1_count: v.legacy_v1_count || 0,
          master_password_set: Boolean(v.password_protected),
          sync_mode: sy.mode || "signed_out",
          sync_status: sy.status || "unknown",
          sync_backend_online: Boolean(sy.backend_online),
          sync_server_configured: Boolean(sy.configured_server_url),
          updater_status: state.updater?.status || "idle",
          timestamp: new Date().toISOString(),
        };
        await copyToClipboard(JSON.stringify(diag, null, 2), "Redacted diagnostics copied");
        return;
      }

      case "toggle-ext-token": {
        state.revealExtToken = !state.revealExtToken;
        render();
        return;
      }

      case "rotate-ext-token": {
        const ok = await openConfirmModal({
          title: "Rotate Browser Extension Token?",
          message: "Existing Chrome/Edge/Brave extension pairings will need to paste the new token.",
          confirmLabel: "Rotate Token",
          danger: true,
        });
        if (!ok) return;
        const r = await api.rotateExtToken();
        state.data.settings.extension_token = r.extension_token;
        state.revealExtToken = true;
        toast("Generated new pairing token");
        render();
        return;
      }

      case "toggle-show-all-keys": {
        state.showAllKeys = !state.showAllKeys;
        render();
        return;
      }

      case "open-settings":
        state.activeTab = "settings";
        render();
        return;

      case "open-activity":
        state.activeTab = "activity";
        render();
        return;

      case "open-cmd":
        openCommandPalette({
          onSelect: async (cmd) => {
            if (cmd === "add-password") return openPasswordModal(null, refresh);
            if (cmd === "add-note") return openSecureNoteModal(null, refresh);
            if (cmd === "add-key") return openKeyModal(null, refresh);
            if (cmd === "add-db") return openDbModal(null, refresh);
            if (cmd === "add-project") return openProjectModal("local", null, refresh);
            if (cmd.startsWith("note:")) {
              const n = (state.data.secure_notes || []).find((x) => x.id === cmd.slice(5));
              state.activeTab = "notes";
              state.notesSearch = n?.title || "";
              render();
            } else if (cmd.startsWith("pw:")) {
              const p = (state.data.passwords || []).find((x) => x.id === cmd.slice(3));
              state.activeTab = "passwords";
              state.pwSearch = p?.title || "";
              render();
            } else if (cmd.startsWith("key:")) {
              const kid = cmd.slice(4);
              const k = state.data.api_keys.find((x) => x.id === kid);
              state.activeTab = "keys";
              state.searchQuery = k?.name || "";
              state.showAllKeys = true;
              render();
            } else if (cmd.startsWith("db:")) {
              state.activeTab = "databases";
              await loadDbStudio(cmd.slice(3));
            } else if (cmd.startsWith("proj:")) {
              state.activeTab = "projects";
              await loadProjectFiles(cmd.slice(5));
            }
          },
        });
        return;

      // ---- Password Manager (Free Tier) ----
      case "open-add-password":
        openPasswordModal(null, refresh);
        return;
      case "edit-password": {
        const pw = (state.data.passwords || []).find((x) => x.id === id);
        if (pw) openPasswordModal(pw, refresh);
        return;
      }
      case "delete-password": {
        const pw = (state.data.passwords || []).find((x) => x.id === id);
        if (!pw) return;
        const ok = await openConfirmModal({
          title: `Delete "${pw.title}"?`,
          message: "This saved login and any attached 2FA secret will be permanently removed from your encrypted vault.",
          confirmLabel: "Delete Login",
          danger: true,
        });
        if (!ok) return;
        await api.deletePassword(id);
        delete state.revealedPasswords[id];
        delete state.pwTotpCache[id];
        toast(`Deleted "${pw.title}"`, "warning");
        await refresh();
        return;
      }
      case "check-pw-breach": {
        toast("Checking password via HIBP k-anonymity…", "success");
        const res = await api.checkPasswordBreach(id);
        if (!res.checked) {
          toast(`Offline / unable to check breach: ${res.error}`, "warning");
        } else if (res.breached) {
          toast(`Password exposed ${res.count}× in data breaches! Change it immediately.`, "error");
        } else {
          toast("Password is clean — 0 known breaches found!", "success");
        }
        await refresh(true);
        return;
      }
      case "audit-pw-breaches": {
        state.pwAuditingBreaches = true;
        render();
        try {
          const res = await api.auditPasswordBreaches(state.data.workspace.id);
          if (res.breached > 0) {
            toast(`HIBP audit: ${res.breached} breached password(s) found across ${res.checked} checked!`, "error");
          } else if (res.errors > 0 && res.checked === 0) {
            toast("Unable to reach Have I Been Pwned API (offline or blocked).", "warning");
          } else {
            toast(`HIBP audit complete — ${res.checked} password(s) checked, 0 breached!`, "success");
          }
          await refresh(true);
        } finally {
          state.pwAuditingBreaches = false;
          render();
        }
        return;
      }
      case "open-add-note":
        openSecureNoteModal(null, refresh, "note");
        return;
      case "open-add-ssh":
        openSecureNoteModal(null, refresh, "ssh_key");
        return;
      case "edit-note": {
        const note = (state.data.secure_notes || []).find((x) => x.id === id);
        if (note) openSecureNoteModal(note, refresh, note.note_type);
        return;
      }
      case "delete-note": {
        const note = (state.data.secure_notes || []).find((x) => x.id === id);
        if (!note) return;
        const ok = await openConfirmModal({
          title: `Delete "${note.title}"?`,
          message: "This encrypted item will be permanently removed from your vault.",
          confirmLabel: "Delete Item",
          danger: true,
        });
        if (!ok) return;
        await api.deleteNote(id);
        delete state.revealedNotes[id];
        toast(`Deleted "${note.title}"`, "warning");
        await refresh();
        return;
      }
      case "toggle-note-favorite": {
        const note = (state.data.secure_notes || []).find((x) => x.id === id);
        if (!note) return;
        await api.updateNote(id, { favorite: !note.favorite });
        await refresh(true);
        return;
      }
      case "toggle-note-reveal": {
        if (state.revealedNotes[id] !== undefined) {
          delete state.revealedNotes[id];
          clearTimeout(state.noteAutoMaskTimers[id]);
          render();
        } else {
          const res = await api.revealNote(id);
          state.revealedNotes[id] = res.content;
          const secs = Number(state.data?.settings?.auto_mask_seconds || 45);
          clearTimeout(state.noteAutoMaskTimers[id]);
          if (secs > 0) {
            state.noteAutoMaskTimers[id] = setTimeout(() => {
              delete state.revealedNotes[id];
              render();
            }, secs * 1000);
          }
          render();
        }
        return;
      }
      case "copy-note-secret": {
        const res = await api.revealNote(id);
        const clearSecs = Number(state.data?.settings?.clipboard_clear_seconds || 20);
        if (window.acmeDesktop?.copySecret) {
          await window.acmeDesktop.copySecret({ text: res.content, clearSeconds: clearSecs });
          toast(`Copied "${res.title}" (auto-clears in ${clearSecs}s)`);
        } else {
          await copyToClipboard(res.content, `Copied "${res.title}"`);
        }
        return;
      }
      case "select-notes-chip":
        state.notesTypeChip = actionEl.dataset.chip || "All";
        render();
        return;
      case "copy-text": {
        const txt = actionEl.dataset.text || "";
        await copyToClipboard(txt, actionEl.dataset.label || "Copied to clipboard");
        return;
      }
      case "toggle-pw-reveal": {
        if (state.revealedPasswords[id] !== undefined) {
          delete state.revealedPasswords[id];
          clearTimeout(state.pwAutoMaskTimers[id]);
          render();
        } else {
          const res = await api.revealPassword(id);
          state.revealedPasswords[id] = res.password;
          const secs = Number(state.data?.settings?.auto_mask_seconds || 45);
          clearTimeout(state.pwAutoMaskTimers[id]);
          if (secs > 0) {
            state.pwAutoMaskTimers[id] = setTimeout(() => {
              delete state.revealedPasswords[id];
              render();
            }, secs * 1000);
          }
          render();
        }
        return;
      }
      case "copy-pw-secret":
      case "spotlight-copy-pw": {
        const res = await api.revealPassword(id);
        const clearSecs = Number(state.data?.settings?.clipboard_clear_seconds || 20);
        if (window.acmeDesktop?.copySecret) {
          await window.acmeDesktop.copySecret({ text: res.password, clearSeconds: clearSecs });
          toast(`Copied password for "${res.title}" (auto-clears in ${clearSecs}s)`);
        } else {
          await copyToClipboard(res.password, `Copied password for "${res.title}"`);
        }
        if (action === "spotlight-copy-pw") {
          setTimeout(() => window.acmeDesktop?.closeSelf?.(), 220);
        }
        return;
      }
      case "copy-pw-username":
        await copyToClipboard(actionEl.dataset.text || "", "Copied username");
        return;
      case "copy-pw-totp": {
        const totp = await api.getPasswordTotp(id);
        state.pwTotpCache[id] = totp;
        const clearSecs = Math.min(Number(state.data?.settings?.clipboard_clear_seconds || 20), totp.seconds_remaining);
        if (window.acmeDesktop?.copySecret) {
          await window.acmeDesktop.copySecret({ text: totp.code, clearSeconds: clearSecs });
        } else {
          await navigator.clipboard.writeText(totp.code).catch(() => {});
        }
        toast(`2FA code ${totp.code} copied (${totp.seconds_remaining}s left)`);
        render();
        return;
      }
      case "toggle-pw-favorite": {
        const pw = (state.data.passwords || []).find((x) => x.id === id);
        if (!pw) return;
        await api.updatePassword(id, { favorite: !pw.favorite });
        await refresh(true);
        return;
      }
      case "open-pw-generator":
        openPasswordGeneratorModal();
        return;
      case "open-import-pw-csv":
        openImportPasswordsCsvModal(refresh);
        return;
      case "export-pw-csv": {
        const csvTxt = await api.exportPasswordsCsv(state.data.workspace.id);
        downloadText("acme-passwords.csv", csvTxt, "text/csv;charset=utf-8");
        toast("Exported passwords to acme-passwords.csv");
        return;
      }
      case "select-pw-chip":
        state.pwCategoryChip = actionEl.dataset.chip || "All";
        render();
        return;
      case "set-pw-sort":
        state.pwSortBy = actionEl.dataset.sort || "recent";
        render();
        return;
      case "open-external-url": {
        const u = actionEl.dataset.url || "";
        if (window.acmeDesktop?.openExternal) await window.acmeDesktop.openExternal(u);
        else if (/^https?:\/\//i.test(u)) window.open(u, "_blank", "noopener");
        return;
      }

      // ---- API Keys (Generous Free Tier: up to 15 keys/PATs) ----
      case "open-add-key":
        if (!canCreateKey()) {
          ensureFeatureOrUpgrade("edit_api_keys");
          return;
        }
        openKeyModal(null, refresh);
        return;
      case "edit-key": {
        const key = state.data.api_keys.find((x) => x.id === id);
        if (key) openKeyModal(key, refresh);
        return;
      }
      case "delete-key": {
        const key = state.data.api_keys.find((x) => x.id === id);
        if (!key) return;
        const ok = await openConfirmModal({
          title: `Delete API Key "${key.name}"?`,
          message: "This key will be removed from your encrypted vault.",
          confirmLabel: "Delete Key",
          danger: true,
        });
        if (!ok) return;
        await api.deleteKey(id);
        delete state.revealedSecrets[id];
        toast(`Deleted "${key.name}"`, "warning");
        await refresh();
        return;
      }
      case "toggle-reveal": {
        if (state.revealedSecrets[id]) {
          delete state.revealedSecrets[id];
          clearTimeout(state.autoMaskTimers[id]);
          render();
        } else {
          const res = await api.revealKey(id);
          state.revealedSecrets[id] = res.secret;
          const secs = Number(state.data?.settings?.auto_mask_seconds || 45);
          clearTimeout(state.autoMaskTimers[id]);
          if (secs > 0) {
            state.autoMaskTimers[id] = setTimeout(() => {
              delete state.revealedSecrets[id];
              render();
            }, secs * 1000);
          }
          await refresh(true);
        }
        return;
      }
      case "copy-key": {
        const res = await api.revealKey(id);
        const clearSecs = Number(state.data?.settings?.clipboard_clear_seconds || 20);
        if (window.acmeDesktop?.copySecret) {
          await window.acmeDesktop.copySecret({ text: res.secret, clearSeconds: clearSecs });
          toast(`Copied "${res.name}" (auto-clears in ${clearSecs}s)`);
        } else {
          await copyToClipboard(res.secret, `Copied "${res.name}" secret`);
        }
        await refresh(true);
        return;
      }
      case "open-key-snippets": {
        const key = state.data.api_keys.find((x) => x.id === id);
        if (key) openSnippetsModal(key.id, key.name);
        return;
      }
      case "sync-project-env": {
        const ok = await openConfirmModal({
          title: "Sync linked secrets to .env?",
          message: "Linked API keys and DB URIs will be written to this project's .env file.\nAny existing .env is backed up to .env.acme.bak and .env is added to .gitignore.",
          confirmLabel: "Sync .env",
        });
        if (!ok) return;
        const res = await api.syncProjectEnv(id, true);
        toast(`Synced ${res.keys_written} keys & ${res.dbs_written} DBs to .env${res.backup_created ? " (backup saved)" : ""}`);
        return;
      }
      case "open-spotlight-popout":
        if (window.acmeDesktop?.openPopout) await window.acmeDesktop.openPopout({ kind: "spotlight" });
        else toast("Spotlight popup requires the Electron desktop app", "warning");
        return;
      case "open-popout-mini-ai":
        if (window.acmeDesktop?.openPopout) await window.acmeDesktop.openPopout({ kind: "mini-ai" });
        else toast("Floating Mini AI requires the Electron desktop app", "warning");
        return;
      case "open-popout-db":
        if (window.acmeDesktop?.openPopout) {
          await window.acmeDesktop.openPopout({ kind: "popout-db", db: id || state.selectedDbId || "" });
        } else {
          toast("Pop-out Database Studio requires the Electron desktop app", "warning");
        }
        return;
      case "close-popout-self":
        window.acmeDesktop?.closeSelf?.();
        return;
      case "logout-from-lock":
        try { await api.syncLogout(); } catch {}
        state.lockError = "";
        state.authError = "";
        await refresh(true);
        return;
      case "spotlight-copy-key":
        await handleSpotlightCopy(id);
        return;
      case "embed-sleep":
        if (window.acmeDesktop?.embedSleep) {
          await window.acmeDesktop.embedSleep({ id: state.activeEmbedId });
          delete state.liveSnapshots[state.activeEmbedId];
          toast("Unloaded background AI session to free RAM");
          render();
        }
        return;
      case "quick-unlock-vault": {
        const q = await window.acmeDesktop.getQuickUnlock();
        if (!q?.ok || !q.password) return toast("OS Keychain unlock unavailable", "error");
        await api.vaultUnlock(q.password);
        state.lockError = "";
        toast("Vault unlocked via OS Keychain");
        await refresh(true);
        return;
      }
      case "sync-vault-keys-to-ai": {
        const res = await api.syncVaultKeysToAi();
        toast(res.created_count > 0 ? `Linked ${res.created_count} vault key(s) into AI Hub` : "All compatible vault keys are already linked");
        await refresh(true);
        return;
      }
      case "discover-local-ai": {
        const res = await api.discoverLocalServers();
        state.localServers = res.servers || [];
        const online = state.localServers.filter((s) => s.online).length;
        toast(online > 0 ? `Detected ${online} local AI server(s) online!` : "No local Ollama/LM Studio server detected on default ports", online > 0 ? "success" : "warning");
        render();
        return;
      }
      case "load-analytics":
        state.analyticsData = await api.getAnalytics();
        render();
        return;
      case "export-analytics-json": {
        const data = state.analyticsData || (await api.getAnalytics());
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = "acme-analytics.json"; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast("Exported analytics JSON");
        return;
      }
      case "pg-send": {
        state.playgroundDraft.method = document.getElementById("pg-method")?.value || "GET";
        state.playgroundDraft.url = document.getElementById("pg-url")?.value || "";
        state.playgroundDraft.name = document.getElementById("pg-name")?.value || "";
        state.playgroundDraft.headersText = document.getElementById("pg-headers")?.value || "{}";
        state.playgroundDraft.body = document.getElementById("pg-body")?.value || "";
        let hdrObj = {};
        try { hdrObj = JSON.parse(state.playgroundDraft.headersText || "{}"); } catch { return toast("Headers must be valid JSON", "error"); }
        state.playgroundSending = true;
        render();
        try {
          state.playgroundResponse = await api.playgroundSend({
            method: state.playgroundDraft.method,
            url: state.playgroundDraft.url,
            headers: hdrObj,
            body: state.playgroundDraft.body,
            save_id: state.playgroundDraft.id || "",
          });
        } finally {
          state.playgroundSending = false;
          render();
        }
        return;
      }
      case "pg-save-request": {
        const name = document.getElementById("pg-name")?.value || state.playgroundDraft.name;
        const url = document.getElementById("pg-url")?.value || state.playgroundDraft.url;
        const method = document.getElementById("pg-method")?.value || state.playgroundDraft.method;
        const headersText = document.getElementById("pg-headers")?.value || "{}";
        const body = document.getElementById("pg-body")?.value || "";
        let hdrObj = {};
        try { hdrObj = JSON.parse(headersText || "{}"); } catch { return toast("Headers must be valid JSON", "error"); }
        await api.saveRequest({ id: state.playgroundDraft.id || undefined, name, method, url, headers: hdrObj, body });
        toast("Saved request (placeholders remain redacted)");
        await refresh(true);
        return;
      }
      case "pg-load-saved": {
        const r = (state.data.saved_requests || []).find((x) => x.id === id);
        if (r) {
          state.playgroundDraft = { id: r.id, name: r.name, method: r.method, url: r.url, headersText: JSON.stringify(r.headers || {}, null, 2), body: r.body || "" };
          render();
        }
        return;
      }
      case "pg-delete-saved":
        e.stopPropagation();
        await api.deleteSavedRequest(id);
        await refresh(true);
        return;
      case "pg-copy-curl":
        await copyToClipboard(state.playgroundResponse?.redacted_curl || "", "Copied redacted cURL");
        return;
      case "sec-refresh-hygiene":
        state.hygieneData = await api.getSecurityHygiene();
        toast(`Vault health score: ${state.hygieneData.health_score}%`);
        render();
        return;
      case "sec-verify-all": {
        toast("Running parallel live verification across all keys…");
        const res = await api.verifyAllKeys();
        toast(`Verified ${res.total} key(s): ${res.passed} valid, ${res.failed} failed`, res.failed > 0 ? "warning" : "success");
        state.hygieneData = await api.getSecurityHygiene();
        await refresh(true);
        return;
      }
      case "sec-pick-scan-dir": {
        const res = await api.pickFolder().catch(() => ({ path: null }));
        if (res?.path) { state.scanDir = res.path; render(); }
        return;
      }
      case "sec-run-scan": {
        const dir = document.getElementById("sec-scan-dir")?.value || state.scanDir;
        if (!dir) return toast("Select a project directory to scan", "warning");
        state.scanDir = dir;
        state.scanResult = await api.scanDirectory(dir);
        toast(`Scanned ${state.scanResult.files_scanned} files — ${state.scanResult.findings_count} finding(s)`, state.scanResult.critical_count > 0 ? "error" : "success");
        render();
        return;
      }
      case "team-create-prompt": {
        if (!ensureFeatureOrUpgrade("team_vaults")) return;
        openTeamVaultModal(refresh);
        return;
      }
      case "team-delete": {
        const ok = await openConfirmModal({ title: "Delete this team vault?", message: "Members will lose access to this shared vault.", confirmLabel: "Delete", danger: true });
        if (!ok) return;
        await api.deleteTeam(id);
        await refresh(true);
        return;
      }
      case "team-invite-prompt": {
        if (!ensureFeatureOrUpgrade("team_vaults")) return;
        const team = (state.data?.team_vaults || []).find((t) => t.id === id);
        openInviteMemberModal(id, team?.name || "", refresh);
        return;
      }
      case "team-remove-member":
        await api.removeTeamMember(actionEl.dataset.tid, actionEl.dataset.mid);
        await refresh(true);
        return;
      case "rev-refresh": {
        const res = await api.listRevisions();
        state.revisionsList = res.revisions || [];
        render();
        return;
      }
      case "rev-create-snapshot": {
        openSnapshotModal(async () => {
          const res = await api.listRevisions();
          state.revisionsList = res.revisions || [];
          render();
        });
        return;
      }
      case "rev-restore": {
        const ok = await openConfirmModal({ title: "Restore vault snapshot?", message: "Current workspace data will be replaced with this snapshot.", confirmLabel: "Restore Snapshot", danger: true });
        if (!ok) return;
        await api.restoreRevision(id);
        toast("Vault restored to selected snapshot");
        await refresh(true);
        return;
      }
      case "test-key": {
        state.testingKeyIds[id] = true;
        render();
        try {
          const res = await api.testKey(id);
          state.keyTestResults[id] = res;
          toast(res.message, res.ok ? "success" : "warning");
        } finally {
          delete state.testingKeyIds[id];
        }
        await refresh(true);
        return;
      }
      case "rotate-key": {
        const key = state.data.api_keys.find((x) => x.id === id);
        if (key) openRotateKeyModal(key, refresh);
        return;
      }
      case "dismiss-expiry-banner":
        state.expiryBannerDismissed = true;
        render();
        return;
      case "lock-vault":
        try {
          await api.vaultLock();
          state.revealedSecrets = {};
          state.lockError = "";
          closeModal();
          await refresh(true);
          toast("Vault locked");
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      case "open-master-password":
        openMasterPasswordModal(Boolean(state.data?.vault?.password_protected), "set", refresh);
        return;
      case "open-remove-password":
        openMasterPasswordModal(true, "remove", refresh);
        return;
      case "open-export-vault":
        openExportVaultModal();
        return;
      case "open-import-vault":
        openImportVaultModal(refresh);
        return;
      case "open-account-sync":
        openAccountSyncModal(refresh);
        return;
      case "set-billing-cycle":
        state.billingCycle = actionEl.dataset.cycle === "monthly" ? "monthly" : "yearly";
        render();
        return;
      case "set-plan-tier":
      case "open-checkout-modal":
      case "open-stripe-config":
      case "open-billing-portal":
      case "cancel-subscription":
      case "reactivate-subscription":
        return;
      case "ea-enhance-prompt": {
        const txt = document.getElementById("ea-prompt-input")?.value || "";
        if (!txt.trim()) return toast("Enter a prompt first", "warning");
        const res = await api.enhancePrompt(txt);
        state.eaEnhancedPrompt = res.enhanced || "";
        toast("Prompt enhanced");
        render();
        return;
      }
      case "ai-enhance-draft": {
        const inp = document.getElementById("ai-prompt-input");
        const txt = (inp ? inp.value : state.draftPrompt).trim();
        if (!txt) return toast("Type a prompt first to enhance it", "warning");
        const res = await api.enhancePrompt(txt);
        state.draftPrompt = res.enhanced || txt;
        toast("Prompt enhanced");
        render();
        return;
      }
      case "ea-check-drift": {
        const pid = document.getElementById("ea-drift-project")?.value || "";
        if (!pid) return;
        state.eaDriftResult = await api.checkEnvDrift(pid);
        toast(state.eaDriftResult.in_sync ? "Project .env is in sync!" : "Drift detected — check report", state.eaDriftResult.in_sync ? "success" : "warning");
        render();
        return;
      }
      case "ea-run-rotation-plan":
        state.eaRotationPlan = await api.getRotationPlan();
        toast(`Analyzed ${state.eaRotationPlan.total_keys} key(s): ${state.eaRotationPlan.needs_action} need attention`);
        render();
        return;
      case "ea-launch-layout":
        if (window.acmeDesktop?.openLayout) {
          await window.acmeDesktop.openLayout({ preset: actionEl.dataset.preset || "developer" });
          toast("Launched Multi-Monitor Dev Layout");
        } else {
          toast("Multi-Monitor Layouts require the Electron desktop app", "warning");
        }
        return;
      case "sync-now":
        try {
          const next = await api.syncNow("auto");
          if (state.data) state.data.sync = next;
          toast("Workspace synced across devices");
          await refresh(true);
        } catch (err) {
          toast(err.message, "error");
        }
        return;
      case "open-import-env":
        openImportEnvModal(refresh);
        return;
      case "export-all-env": {
        const txt = await api.exportEnv();
        downloadText("devflow.env", txt);
        toast("Exported active keys to devflow.env");
        return;
      }

      // ---- Databases ----
      case "open-add-db":
        openDbModal(null, refresh);
        return;
      case "edit-db": {
        const db = state.data.databases.find((x) => x.id === id);
        if (db) openDbModal(db, refresh);
        return;
      }
      case "delete-db": {
        const db = state.data.databases.find((x) => x.id === id);
        if (!db) return;
        const ok = await openConfirmModal({ title: `Disconnect "${db.name}"?`, message: "Your actual database is not modified or deleted.", confirmLabel: "Disconnect", danger: true });
        if (!ok) return;
        await api.deleteDb(id);
        toast(`Removed "${db.name}"`, "warning");
        await refresh();
        return;
      }
      case "open-db-studio":
      case "select-db":
        state.activeTab = "databases";
        await loadDbStudio(id);
        return;
      case "filter-db-engine":
        state.dbFilterEngine = actionEl.dataset.engine;
        render();
        return;
      case "test-db": {
        const res = await api.testDb(id);
        toast(res.message, res.ok ? "success" : "warning");
        await refresh(true);
        return;
      }
      case "select-table": {
        const table = actionEl.dataset.table;
        state.selectedTable = table;
        state.tableData = await api.getTableRows(state.selectedDbId, table, state.dbSearch);
        state.sqlText = `SELECT * FROM ${table} LIMIT 20;`;
        render();
        return;
      }
      case "run-sql": {
        const editor = document.getElementById("sql-editor");
        state.sqlText = editor ? editor.value : state.sqlText;
        state.sqlError = null;
        try {
          state.sqlResult = await api.runQuery(state.selectedDbId, state.sqlText);
          toast(state.sqlResult.message, "success");
          if (state.selectedTable) {
            state.tableData = await api.getTableRows(state.selectedDbId, state.selectedTable, state.dbSearch);
          }
        } catch (err) {
          state.sqlResult = null;
          state.sqlError = err.message;
          toast(err.message, "error");
        }
        render();
        return;
      }
      case "open-add-row":
        if (state.tableData) {
          openRowModal(state.selectedDbId, state.tableData, null, () => loadDbStudio(state.selectedDbId));
        }
        return;
      case "edit-row": {
        const pk = actionEl.dataset.pk;
        const row = state.tableData?.rows.find((r) => String(r[state.tableData.pk_column]) === String(pk));
        if (row) {
          openRowModal(state.selectedDbId, state.tableData, row, async () => {
            state.tableData = await api.getTableRows(state.selectedDbId, state.selectedTable, state.dbSearch);
            render();
          });
        }
        return;
      }
      case "delete-row": {
        const pk = actionEl.dataset.pk;
        const ok = await openConfirmModal({ title: "Delete database row?", message: `Delete row ${state.tableData.pk_column}=${pk}?`, confirmLabel: "Delete Row", danger: true });
        if (!ok) return;
        await api.deleteRow(state.selectedDbId, state.selectedTable, state.tableData.pk_column, pk);
        state.tableData = await api.getTableRows(state.selectedDbId, state.selectedTable, state.dbSearch);
        toast("Row deleted");
        render();
        return;
      }

      // ---- Projects & Cloud ----
      case "select-sidebar-project":
        state.selectedProjectId = id;
        if (state.activeTab === "projects") {
          await loadProjectFiles(id);
        } else {
          render();
        }
        return;
      case "select-project-view":
        await loadProjectFiles(id);
        return;
      case "filter-project-kind":
        state.projectKindFilter = actionEl.dataset.kind;
        render();
        return;
      case "open-add-project":
        if (!canCreateLocalProject()) {
          ensureFeatureOrUpgrade("edit_storage");
          return;
        }
        openProjectModal("local", null, refresh);
        return;
      case "open-add-cloud":
        if (!ensureFeatureOrUpgrade("edit_storage")) return;
        openProjectModal("cloud", null, refresh);
        return;
      case "edit-project": {
        const proj = state.data.projects.find((x) => x.id === id);
        if (!proj) return;
        if (proj.kind === "cloud" && !ensureFeatureOrUpgrade("edit_storage")) return;
        openProjectModal(proj.kind, proj, refresh);
        return;
      }
      case "delete-project": {
        const proj = state.data.projects.find((x) => x.id === id);
        if (!proj) return;
        const ok = await openConfirmModal({ title: `Remove "${proj.name}"?`, message: "This unlinks the project from your workspace (your files on disk are NOT deleted).", confirmLabel: "Remove", danger: true });
        if (!ok) return;
        await api.deleteProject(id);
        toast(`Removed "${proj.name}"`, "warning");
        await refresh();
        return;
      }
      case "export-project-env": {
        const proj = state.data.projects.find((x) => x.id === id);
        const txt = await api.exportProjectEnv(id);
        downloadText(`${proj?.name || "project"}.env`, txt);
        toast(`Exported linked .env for "${proj?.name}"`);
        return;
      }
      case "open-project-os": {
        const res = await api.openProjectOs(id);
        toast(res.ok ? `Opened ${res.path}` : "Folder does not exist on this machine", res.ok ? "success" : "warning");
        return;
      }

      // ---- PRO+ Interactive Local & Cloud Storage File Editor ----
      case "open-storage-dir": {
        const rel = actionEl.dataset.path ?? "";
        await loadProjectFiles(state.selectedProjectId, rel);
        return;
      }
      case "storage-up": {
        const cur = (state.projectSubpath || "").split("/").filter(Boolean);
        cur.pop();
        await loadProjectFiles(state.selectedProjectId, cur.join("/"));
        return;
      }
      case "storage-refresh": {
        await loadProjectFiles(state.selectedProjectId, state.projectSubpath || "");
        return;
      }
      case "open-storage-file": {
        if (!ensureFeatureOrUpgrade("storage_editor")) return;
        const rel = actionEl.dataset.path || "";
        if (!rel || !state.selectedProjectId) return;
        const res = await api.readProjectFile(state.selectedProjectId, rel);
        state.editingFile = {
          projectId: state.selectedProjectId,
          relPath: res.rel_path,
          content: res.content || "",
          originalContent: res.content || "",
          isBinary: Boolean(res.is_binary),
          truncated: Boolean(res.truncated),
          size: res.size || 0,
        };
        render();
        return;
      }
      case "save-storage-file": {
        if (!ensureFeatureOrUpgrade("storage_editor")) return;
        const ed = state.editingFile;
        if (!ed || ed.isBinary) return;
        state.savingFile = true;
        render();
        try {
          const area = document.getElementById("storage-file-editor");
          const content = area ? area.value : ed.content;
          const res = await api.writeProjectFile(ed.projectId, ed.relPath, content);
          ed.content = content;
          ed.originalContent = content;
          ed.size = res.size || content.length;
          toast(`Saved ${ed.relPath} (${ed.size} bytes)`);
          await loadProjectFiles(ed.projectId, state.projectSubpath || "");
        } finally {
          state.savingFile = false;
          render();
        }
        return;
      }
      case "revert-storage-file": {
        if (!state.editingFile) return;
        state.editingFile.content = state.editingFile.originalContent;
        render();
        return;
      }
      case "close-storage-file": {
        if (state.editingFile && !state.editingFile.isBinary && state.editingFile.content !== state.editingFile.originalContent) {
          const ok = await openConfirmModal({
            title: "Discard unsaved changes?",
            message: `You have unsaved edits in ${state.editingFile.relPath}.`,
            confirmLabel: "Discard",
            danger: true,
          });
          if (!ok) return;
        }
        state.editingFile = null;
        state.editorExpanded = false;
        render();
        return;
      }
      case "toggle-editor-wrap": {
        state.editorWordWrap = !state.editorWordWrap;
        render();
        return;
      }
      case "toggle-editor-expand": {
        state.editorExpanded = !state.editorExpanded;
        render();
        return;
      }
      case "copy-editor-content": {
        const area = document.getElementById("storage-file-editor");
        const txt = area ? area.value : state.editingFile?.content || "";
        await copyToClipboard(txt, "Copied file contents");
        return;
      }
      case "format-editor-json": {
        const area = document.getElementById("storage-file-editor");
        const raw = area ? area.value : state.editingFile?.content || "";
        try {
          const pretty = JSON.stringify(JSON.parse(raw), null, 2);
          if (state.editingFile) state.editingFile.content = pretty;
          toast("Formatted JSON (2 spaces)");
          render();
        } catch (err) {
          toast(`Invalid JSON: ${err.message}`, "error");
        }
        return;
      }
      case "new-storage-file": {
        if (!ensureFeatureOrUpgrade("storage_editor")) return;
        openStorageItemModal({
          mode: "file",
          subpath: state.projectSubpath || "",
          onConfirm: async (fullPath) => {
            await api.writeProjectFile(state.selectedProjectId, fullPath, "");
            state.editingFile = {
              projectId: state.selectedProjectId,
              relPath: fullPath,
              content: "",
              originalContent: "",
              isBinary: false,
              truncated: false,
              size: 0,
            };
            toast(`Created ${fullPath}`);
            await loadProjectFiles(state.selectedProjectId, state.projectSubpath || "");
          },
        });
        return;
      }
      case "new-storage-folder": {
        if (!ensureFeatureOrUpgrade("storage_editor")) return;
        openStorageItemModal({
          mode: "folder",
          subpath: state.projectSubpath || "",
          onConfirm: async (fullPath) => {
            await api.mkdirProject(state.selectedProjectId, fullPath);
            toast(`Created folder ${fullPath}`);
            await loadProjectFiles(state.selectedProjectId, state.projectSubpath || "");
          },
        });
        return;
      }
      case "upload-storage-file": {
        if (!ensureFeatureOrUpgrade("storage_editor")) return;
        document.getElementById("storage-hidden-upload")?.click();
        return;
      }
      case "rename-storage-item": {
        if (!ensureFeatureOrUpgrade("storage_editor")) return;
        const cur = actionEl.dataset.path || "";
        if (!cur) return;
        openRenameStorageModal({
          currentPath: cur,
          onConfirm: async (newPath) => {
            await api.renameProjectItem(state.selectedProjectId, cur, newPath);
            if (state.editingFile?.relPath === cur) {
              state.editingFile.relPath = newPath;
            }
            toast(`Renamed to ${newPath}`);
            await loadProjectFiles(state.selectedProjectId, state.projectSubpath || "");
          },
        });
        return;
      }
      case "delete-storage-item": {
        if (!ensureFeatureOrUpgrade("storage_editor")) return;
        const cur = actionEl.dataset.path || "";
        const isDir = actionEl.dataset.isDir === "1";
        if (!cur) return;
        const ok = await openConfirmModal({
          title: `Delete ${isDir ? "folder" : "file"}?`,
          message: `Permanently delete "${cur}"${isDir ? " and all contents inside it" : ""}?`,
          confirmLabel: "Delete",
          danger: true,
        });
        if (!ok) return;
        await api.deleteProjectFile(state.selectedProjectId, cur);
        if (state.editingFile?.relPath === cur) state.editingFile = null;
        toast(`Deleted ${cur}`, "warning");
        await loadProjectFiles(state.selectedProjectId, state.projectSubpath || "");
        return;
      }

      // ---- Workflows ----
      case "open-add-workflow":
        openWorkflowModal(null, refresh);
        return;
      case "edit-workflow": {
        const wf = (state.data.workflows || []).find((x) => x.id === id);
        if (wf) openWorkflowModal(wf, refresh);
        return;
      }
      case "toggle-wf-logs": {
        state.expandedWorkflowLogs[id] = !state.expandedWorkflowLogs[id];
        render();
        return;
      }
      case "run-workflow": {
        toast("Running workflow…", "success");
        const res = await api.runWorkflow(id);
        state.expandedWorkflowLogs[id] = true;
        const lvl = res.last_run_status === "Success" ? "success" : res.last_run_status === "Partial" ? "warning" : "error";
        toast(`"${res.name}" — ${res.last_run_status} (${res.last_run_duration_ms || 0}ms)`, lvl);
        await refresh(true);
        return;
      }
      case "delete-workflow": {
        const ok = await openConfirmModal({ title: "Delete this workflow?", message: "Its configuration and execution logs will be permanently removed.", confirmLabel: "Delete Workflow", danger: true });
        if (!ok) return;
        await api.deleteWorkflow(id);
        toast("Workflow deleted", "warning");
        await refresh();
        return;
      }

      // ---- Unified AI Hub ----
      case "switch-ai-subtab":
        state.aiSubTab = actionEl.dataset.sub;
        render();
        return;
      case "quick-connect-web": {
        const prov = actionEl.dataset.provider;
        const name = actionEl.dataset.name;
        const web_url = actionEl.dataset.url || "";
        const default_model = actionEl.dataset.model || "";
        const created = await api.createAiAccount({
          workspace_id: state.data.workspace.id,
          name, kind: "cloud_account", provider: prov,
          auth_mode: "web_account", web_url, default_model,
        });
        toast(`Added "${name}" (No API Key!) — opening sign-in window...`);
        await refresh(true);
        try {
          const lres = await api.launchWebAccount(created.id);
          toast(lres.message, "success");
        } catch (err) {
          toast(err.message, "warning");
        }
        return;
      }
      case "launch-web-account": {
        const res = await api.launchWebAccount(id);
        toast(res.message, "success");
        return;
      }
      case "cli-login": {
        const res = await api.launchCliLogin(actionEl.dataset.cli);
        toast(res.message, "success");
        return;
      }
      case "copy-install-cmd":
        await copyToClipboard(actionEl.dataset.cmd || "", "Install command copied");
        return;
      case "refresh-clis":
        await refresh(true);
        toast("Re-scanned installed AI CLIs");
        return;
      case "open-add-oauth-cli":
        openAiAccountModal("cloud_account", null, actionEl.dataset.provider || "anthropic", refresh, "cli_oauth");
        return;
      case "open-add-api-account":
        openAiAccountModal("cloud_account", null, "anthropic", refresh, "api_key");
        return;
      case "dismiss-web-handoff":
        state.pendingWebHandoff = null;
        render();
        return;
      case "save-web-reply": {
        const replyEl = document.getElementById("web-reply-paste");
        const replyText = (replyEl?.value || "").trim();
        if (!replyText) return toast("Paste the AI response first", "warning");
        const h = state.pendingWebHandoff;
        const cid = h?.chatId || state.selectedChatId;
        if (!cid) return;
        await api.saveAiMessage(cid, {
          role: "assistant",
          content: replyText,
          account_name: h?.accountName || "Web Account",
          model: h?.model || "web-account",
        });
        state.pendingWebHandoff = null;
        toast("Saved reply to chat thread!");
        await refresh(true);
        await loadAiChat(cid);
        return;
      }
      case "select-embed":
        state.activeEmbedId = id;
        render();
        return;
      case "set-live-view-mode": {
        state.liveViewMode = actionEl.dataset.mode === "live" ? "live" : "studio";
        render();
        if (state.liveViewMode === "studio" && window.acmeDesktop?.embedSync) {
          window.acmeDesktop.embedSync({ id: state.activeEmbedId });
        }
        return;
      }
      case "live-sync": {
        if (!window.acmeDesktop?.embedSync) return;
        const snap = await window.acmeDesktop.embedSync({ id: state.activeEmbedId });
        toast(
          snap?.authStatus === "ready"
            ? `Synced ${snap.chats?.length || 0} chats & ${snap.messages?.length || 0} messages`
            : snap?.authStatus === "needs_login"
            ? "Sign in required — open Live Page"
            : snap?.authStatus === "needs_verification"
            ? "Verification required — open Live Page"
            : "Checking background session…",
          snap?.authStatus === "ready" ? "success" : "warning"
        );
        return;
      }
      case "live-new-chat": {
        const sites = getEmbedSites();
        const active = sites.find((s) => s.id === state.activeEmbedId) || sites[0];
        if (!window.acmeDesktop?.embedNewChat) return;
        await window.acmeDesktop.embedNewChat({ id: active.id, homeUrl: active.url });
        state.liveDraftPrompt = "";
        state.liveAttachments = [];
        toast(`Started new ${active.name} chat`);
        render();
        return;
      }
      case "live-open-chat": {
        if (!window.acmeDesktop?.embedOpenChat) return;
        await window.acmeDesktop.embedOpenChat({
          id: state.activeEmbedId,
          url: actionEl.dataset.url || "",
          index: Number(actionEl.dataset.index ?? -1),
          title: actionEl.dataset.title || "",
        });
        toast(`Opening "${actionEl.dataset.title || "chat"}"…`);
        return;
      }
      case "live-attach-file":
        openAttachContextModal("file", (att) => {
          state.liveAttachments.push(att);
          render();
          toast(`Attached ${att.label}`);
        });
        return;
      case "live-attach-db":
        openAttachContextModal("db", (att) => {
          state.liveAttachments.push(att);
          render();
          toast(`Attached schema ${att.label}`);
        });
        return;
      case "live-remove-attachment":
        state.liveAttachments.splice(Number(actionEl.dataset.idx), 1);
        render();
        return;
      case "live-send-prompt": {
        const promptInput = document.getElementById("live-prompt-input");
        const raw = (promptInput ? promptInput.value : state.liveDraftPrompt || "").trim();
        if (!raw && !state.liveAttachments.length) return toast("Type a prompt first", "warning");
        if (!window.acmeDesktop?.embedSend) return;

        const parts = [];
        const persona = (state.data?.ai_prompts || []).find((p) => p.id === state.livePersonaId);
        if (persona?.system_prompt) {
          parts.push(`--- Persona (${persona.name}) ---\n${persona.system_prompt}`);
        }
        for (const a of state.liveAttachments) {
          parts.push(`--- ${a.kind === "db_schema" ? "Database Schema" : "Context File"} (${a.label}) ---\n${a.content}`);
        }
        if (raw) parts.push(raw);
        const fullPrompt = parts.join("\n\n");

        state.liveSending = true;
        render();
        try {
          const res = await window.acmeDesktop.embedSend({ id: state.activeEmbedId, text: fullPrompt });
          if (res?.ok) {
            state.liveDraftPrompt = "";
            state.liveAttachments = [];
            toast("Prompt sent to background AI session");
          } else {
            toast(res?.reason || "Could not send — open Live Page to check sign-in", "warning");
          }
        } catch (err) {
          toast(err.message, "error");
        } finally {
          state.liveSending = false;
          render();
          setTimeout(() => {
            const feed = document.getElementById("live-messages-feed");
            if (feed) feed.scrollTop = feed.scrollHeight;
          }, 80);
        }
        return;
      }
      case "live-stop-gen":
        if (window.acmeDesktop?.embedStop) {
          await window.acmeDesktop.embedStop({ id: state.activeEmbedId });
          toast("Requested stop", "warning");
        }
        return;
      case "live-export-md": {
        const sites = getEmbedSites();
        const active = sites.find((s) => s.id === state.activeEmbedId) || sites[0];
        const snap = state.liveSnapshots?.[active.id];
        const msgs = snap?.messages || [];
        if (!msgs.length) return toast("No messages to export yet", "warning");
        const title = snap.chats?.find((c) => c.active)?.title || `${active.name}-chat`;
        const md = `# ${title}\n\n` + msgs.map((m) => `### ${m.role === "user" ? "You" : active.name}\n\n${m.text}\n`).join("\n---\n\n");
        downloadText(`${title.replace(/[^a-z0-9-_]+/gi, "-").slice(0, 60)}.md`, md, "text/markdown;charset=utf-8");
        toast("Exported chat Markdown");
        return;
      }
      case "open-add-web-ai":
        openCustomWebAiModal(refresh);
        return;
      case "embed-nav":
        await window.acmeDesktop?.embedNav({ id: state.activeEmbedId, action: actionEl.dataset.nav });
        return;
      case "embed-clear-session": {
        const ok = await openConfirmModal({ title: "Clear AI web sessions?", message: "This signs out and clears embedded session cookies for all AI accounts.", confirmLabel: "Clear Sessions", danger: true });
        if (!ok) return;
        await window.acmeDesktop?.embedNav({ id: state.activeEmbedId, action: "clearSession" });
        toast("Session cleared — sign in again", "warning");
        return;
      }
      case "embed-copy-file":
        openAttachContextModal("file", async (att) => {
          const text = `--- Context (${att.label}) ---\n${att.content}\n`;
          if (window.acmeDesktop?.supportsEmbeddedViews) {
            await window.acmeDesktop.embedNav({ id: state.activeEmbedId, action: "copyAndFocus", text });
          } else {
            await copyToClipboard(text, `Copied ${att.label}`);
          }
          toast(`Copied ${att.label} — press Ctrl+V inside the AI chat!`);
        });
        return;
      case "embed-copy-db":
        openAttachContextModal("db", async (att) => {
          const text = `--- Database Schema (${att.label}) ---\n${att.content}\n`;
          if (window.acmeDesktop?.supportsEmbeddedViews) {
            await window.acmeDesktop.embedNav({ id: state.activeEmbedId, action: "copyAndFocus", text });
          } else {
            await copyToClipboard(text, `Copied ${att.label}`);
          }
          toast(`Copied ${att.label} — press Ctrl+V inside the AI chat!`);
        });
        return;
      case "toggle-inspector-quick": {
        const cur = state.data?.settings?.show_inspector !== "false";
        await saveSettingAndApply({ show_inspector: cur ? "false" : "true" });
        return;
      }
      case "copy-electron-cmd":
        await copyToClipboard(actionEl.dataset.cmd || "cd electron && npm install && npm start", "Copied Electron launch command");
        return;
      case "open-add-local-agent":
        if (!ensureFeatureOrUpgrade("manage_local_agents")) return;
        openAiAccountModal("local_agent", null, actionEl.dataset.preset || "ollama", refresh);
        return;
      case "open-add-cloud-ai":
        openAiAccountModal("cloud_account", null, actionEl.dataset.preset || "anthropic", refresh);
        return;
      case "edit-ai-account": {
        const acc = (state.data.ai_accounts || []).find((x) => x.id === id);
        if (acc) openAiAccountModal(acc.kind, acc, null, refresh);
        return;
      }
      case "delete-ai-account": {
        const acc = (state.data.ai_accounts || []).find((x) => x.id === id);
        if (!acc) return;
        const ok = await openConfirmModal({ title: `Remove "${acc.name}"?`, message: "This AI account/agent will be disconnected from your workspace.", confirmLabel: "Remove", danger: true });
        if (!ok) return;
        await api.deleteAiAccount(id);
        toast(`Removed "${acc.name}"`, "warning");
        await refresh();
        return;
      }
      case "ping-ai-account": {
        const res = await api.pingAiAccount(id);
        toast(res.message, res.ok ? "success" : "warning");
        await refresh(true);
        return;
      }
      case "start-agent": {
        const res = await api.startAiAgent(id);
        toast(res.running ? `Agent started (PID ${res.pid})` : "Agent launched", "success");
        await refresh(true);
        return;
      }
      case "stop-agent": {
        await api.stopAiAgent(id);
        toast("Agent stopped", "warning");
        await refresh(true);
        return;
      }
      case "open-agent-logs": {
        const acc = (state.data.ai_accounts || []).find((x) => x.id === id);
        if (acc) openAgentLogsModal(acc, refresh);
        return;
      }
      case "reset-ai-usage": {
        const ok = await openConfirmModal({ title: "Reset monthly usage counters?", message: "Monthly token and spend counters for this account will be reset to 0.", confirmLabel: "Reset", danger: true });
        if (!ok) return;
        await api.resetAiAccountUsage(id);
        toast("Monthly usage reset");
        await refresh(true);
        return;
      }
      case "prompt-ai-account": {
        const acc = (state.data.ai_accounts || []).find((x) => x.id === id);
        state.activeTab = "ai";
        state.aiSubTab = "chat";
        state.activeAccountId = id;
        state.activeModel = acc?.default_model || "";
        state.compareMode = false;
        render();
        return;
      }
      case "new-ai-chat": {
        state.activeTab = "ai";
        state.aiSubTab = "chat";
        state.selectedChatId = "";
        state.chatMessages = [];
        state.compareResult = null;
        await ensureActiveChat(state.chatProjectFilter !== "All" ? state.chatProjectFilter : "");
        return;
      }
      case "select-ai-chat":
        await loadAiChat(id);
        return;
      case "delete-ai-chat": {
        e.stopPropagation();
        const ok = await openConfirmModal({ title: "Delete this chat?", message: "All messages in this chat thread will be removed.", confirmLabel: "Delete Chat", danger: true });
        if (!ok) return;
        await api.deleteAiChat(id);
        if (state.selectedChatId === id) {
          state.selectedChatId = "";
          state.chatMessages = [];
        }
        toast("Chat deleted", "warning");
        await refresh();
        return;
      }
      case "chat-settings": {
        const chat = (state.data.ai_chats || []).find((x) => x.id === id);
        if (chat) openChatSettingsModal(chat, refresh);
        return;
      }
      case "export-ai-chat": {
        const fmt = actionEl.dataset.fmt || "md";
        const content = await api.exportAiChat(id, fmt);
        const textOut = typeof content === "string" ? content : JSON.stringify(content, null, 2);
        downloadText(`chat-${id}.${fmt}`, textOut);
        toast(`Exported chat as .${fmt}`);
        return;
      }
      case "set-compare-mode":
        state.compareMode = actionEl.dataset.mode === "compare";
        if (state.compareMode && state.data.ai_accounts?.length) {
          state.compareAccountA = state.compareAccountA || state.data.ai_accounts[0].id;
          state.compareAccountB = state.compareAccountB || (state.data.ai_accounts[1]?.id || state.data.ai_accounts[0].id);
        }
        render();
        return;
      case "open-attach-context":
        openAttachContextModal(actionEl.dataset.mode || "file", (att) => {
          state.pendingAttachments.push(att);
          render();
        });
        return;
      case "remove-attachment":
        state.pendingAttachments.splice(Number(actionEl.dataset.idx), 1);
        render();
        return;
      case "copy-code":
        await copyToClipboard(decodeURIComponent(actionEl.dataset.code || ""), "Copied code block");
        return;
      case "stop-ai-stream":
        if (state.streamAbort) {
          state.streamAbort.abort();
          state.streamAbort = null;
        }
        state.chatSending = false;
        state.streamingText = "";
        state.streamingUserText = "";
        render();
        return;
      case "regen-ai-last": {
        const msgs = state.chatMessages || [];
        const lastUser = [...msgs].reverse().find((m) => m.role === "user");
        if (lastUser) {
          state.draftPrompt = lastUser.content;
          render();
          document.querySelector('[data-action="send-ai-prompt"]')?.click();
        }
        return;
      }
      case "send-ai-prompt": {
        const promptInput = document.getElementById("ai-prompt-input");
        const content = (promptInput ? promptInput.value : state.draftPrompt).trim();
        if (!content) return toast("Write a prompt first", "warning");
        const accId = state.activeAccountId || document.getElementById("ai-active-account")?.value || "";
        const model = state.activeModel || document.getElementById("ai-active-model")?.value || "";
        if (!accId) return toast("Select an AI agent or cloud account", "warning");
        const acc = (state.data.ai_accounts || []).find((a) => a.id === accId);
        if (acc?.auth_mode === "web_account") {
          return toast("Use the Live AI Accounts tab for signed-in web accounts", "warning");
        }

        const cid = await ensureActiveChat(state.chatProjectFilter !== "All" ? state.chatProjectFilter : "");
        const persona = (state.data.ai_prompts || []).find((p) => p.id === state.activePersonaId);
        const attachments = state.pendingAttachments.slice();
        state.draftPrompt = "";
        state.pendingAttachments = [];
        state.streamingUserText = content;
        state.streamingText = "";
        state.chatSending = true;
        const abortCtrl = new AbortController();
        state.streamAbort = abortCtrl;
        render();

        try {
          await api.streamAiMessage(
            cid,
            {
              account_id: accId,
              model,
              prompt: content,
              attachments,
              system_prompt: persona?.system_prompt || "",
            },
            {
              onDelta: (delta) => {
                state.streamingText += delta;
                const el = document.getElementById("ai-streaming-content");
                if (el) {
                  import("./views/aiHub.js").then(({ renderMarkdown }) => {
                    el.innerHTML = renderMarkdown(state.streamingText);
                    const feed = document.getElementById("ai-messages-feed");
                    if (feed) feed.scrollTop = feed.scrollHeight;
                  });
                }
              },
              onDone: async () => {
                state.streamingText = "";
                state.streamingUserText = "";
                await refresh(true);
                await loadAiChat(cid);
              },
              onError: (msg) => {
                toast(msg, "error");
              },
              signal: abortCtrl.signal,
            }
          );
        } catch (err) {
          if (err.name !== "AbortError") toast(err.message, "error");
        } finally {
          state.streamAbort = null;
          state.chatSending = false;
          state.streamingText = "";
          state.streamingUserText = "";
          render();
          const feed = document.getElementById("ai-messages-feed");
          if (feed) feed.scrollTop = feed.scrollHeight;
        }
        return;
      }
      case "run-compare": {
        const promptInput = document.getElementById("ai-prompt-input");
        const prompt = (promptInput ? promptInput.value : state.draftPrompt).trim();
        if (!prompt) return toast("Write a prompt to compare", "warning");
        const accA = document.getElementById("cmp-account-a")?.value || state.compareAccountA;
        const accB = document.getElementById("cmp-account-b")?.value || state.compareAccountB;
        const modA = document.getElementById("cmp-model-a")?.value || state.compareModelA;
        const modB = document.getElementById("cmp-model-b")?.value || state.compareModelB;
        state.compareAccountA = accA; state.compareAccountB = accB;
        state.compareModelA = modA; state.compareModelB = modB;
        state.chatSending = true;
        render();
        try {
          const persona = (state.data.ai_prompts || []).find((p) => p.id === state.activePersonaId);
          state.compareResult = await api.compareAi({
            account_a_id: accA, model_a: modA,
            account_b_id: accB, model_b: modB,
            prompt, attachments: state.pendingAttachments,
            system_prompt: persona?.system_prompt || "",
            chat_id: state.selectedChatId || "",
          });
          state.pendingAttachments = [];
          await refresh(true);
        } catch (err) {
          toast(err.message, "error");
        } finally {
          state.chatSending = false;
          render();
        }
        return;
      }
      case "keep-compare-side": {
        const side = actionEl.dataset.side;
        const r = state.compareResult?.[side];
        if (!r?.ok) return;
        const cid = await ensureActiveChat(state.chatProjectFilter !== "All" ? state.chatProjectFilter : "");
        await api.saveAiMessage(cid, { role: "user", content: state.compareResult.prompt || "" });
        await api.saveAiMessage(cid, {
          role: "assistant", content: r.content, model: r.model,
          account_name: r.account_name, input_tokens: r.input_tokens,
          output_tokens: r.output_tokens, cost_usd: r.cost_usd, latency_ms: r.latency_ms,
        });
        state.compareMode = false;
        state.compareResult = null;
        state.draftPrompt = "";
        toast(`Saved Target ${side.toUpperCase()} response to chat`);
        await refresh(true);
        await loadAiChat(cid);
        return;
      }
      case "edit-global-budget":
        openGlobalBudgetModal(refresh);
        return;
      case "open-add-prompt":
        openPromptTemplateModal(null, refresh);
        return;
      case "edit-ai-prompt": {
        const prm = (state.data.ai_prompts || []).find((x) => x.id === id);
        if (prm) openPromptTemplateModal(prm, refresh);
        return;
      }
      case "delete-ai-prompt": {
        const ok = await openConfirmModal({ title: "Delete prompt template?", message: "This saved prompt template will be permanently removed.", confirmLabel: "Delete", danger: true });
        if (!ok) return;
        await api.deleteAiPrompt(id);
        toast("Prompt deleted", "warning");
        await refresh();
        return;
      }
      case "filter-prompt-cat":
        state.promptCategoryFilter = actionEl.dataset.cat;
        render();
        return;
      case "use-prompt-in-chat": {
        const prm = (state.data.ai_prompts || []).find((x) => x.id === id);
        if (prm) {
          state.activePersonaId = prm.id;
          if (prm.user_template) state.draftPrompt = prm.user_template;
          state.activeTab = "ai";
          state.aiSubTab = "chat";
          toast(`Applied persona "${prm.name}"`);
          render();
        }
        return;
      }
      case "open-add-ai-project":
        openAiProjectModal(null, refresh);
        return;
      case "edit-ai-project": {
        const p = (state.data.ai_projects || []).find((x) => x.id === id);
        if (p) openAiProjectModal(p, refresh);
        return;
      }
      case "delete-ai-project": {
        const ok = await openConfirmModal({ title: "Delete this AI Project?", message: "Its chats are kept unassigned.", confirmLabel: "Delete Project", danger: true });
        if (!ok) return;
        await api.deleteAiProject(id);
        toast("AI Project deleted", "warning");
        await refresh();
        return;
      }
      case "open-ai-project-chats":
        state.chatProjectFilter = id;
        state.aiSubTab = "chat";
        render();
        return;
      case "new-chat-in-project":
        state.chatProjectFilter = id;
        state.aiSubTab = "chat";
        state.selectedChatId = "";
        await ensureActiveChat(id);
        return;

      case "export-backup": {
        window.location.href = "/api/backup/export";
        toast("Downloading workspace backup JSON");
        return;
      }
    }
  } catch (err) {
    toast(err.message, "error");
  }
});

// Input & toggle events
document.addEventListener("input", async (e) => {
  if (e.target.id === "spotlight-search") {
    state.searchQuery = e.target.value;
    render();
  } else if (e.target.id === "key-filter-input") {
    state.searchQuery = e.target.value;
    render();
  } else if (e.target.id === "live-prompt-input") {
    state.liveDraftPrompt = e.target.value;
    const estEl = document.getElementById("live-token-est");
    if (estEl) {
      const n = Math.ceil((state.liveDraftPrompt.length + state.liveAttachments.reduce((a, x) => a + (x.content || "").length, 0)) / 4);
      estEl.textContent = `~${n >= 1000 ? (n / 1000).toFixed(1) + "K" : n} in tok`;
    }
  } else if (e.target.id === "live-chat-search") {
    state.liveChatSearch = e.target.value;
    const listEl = document.getElementById("live-chat-list");
    if (listEl) {
      const sites = getEmbedSites();
      const active = sites.find((s) => s.id === state.activeEmbedId) || sites[0];
      listEl.innerHTML = renderLiveHistoryHtml(state.liveSnapshots?.[active.id], active);
    }
  } else if (e.target.id === "ai-prompt-input") {
    state.draftPrompt = e.target.value;
    const estEl = document.querySelector(".ai-token-est");
    if (estEl) {
      const n = Math.ceil((state.draftPrompt.length + state.pendingAttachments.reduce((a, x) => a + (x.content || "").length, 0)) / 4);
      estEl.textContent = `~${n >= 1000 ? (n / 1000).toFixed(1) + "K" : n} in tok`;
    }
  } else if (e.target.id === "ai-chat-search") {
    state.chatSearch = e.target.value;
    render();
  } else if (e.target.id === "ai-prompt-search") {
    state.promptSearch = e.target.value;
    render();
  } else if (e.target.id === "ai-active-model") {
    state.activeModel = e.target.value;
  } else if (e.target.id === "cmp-model-a") {
    state.compareModelA = e.target.value;
  } else if (e.target.id === "cmp-model-b") {
    state.compareModelB = e.target.value;
  } else if (e.target.id === "sql-editor") {
    state.sqlText = e.target.value;
  } else if (e.target.id === "custom-accent-picker") {
    document.documentElement.style.setProperty("--indigo", e.target.value);
    document.documentElement.style.setProperty("--border-focus", e.target.value);
  } else if (e.target.id === "pw-search-input") {
    state.pwSearch = e.target.value;
    render();
  } else if (e.target.id === "notes-search-input") {
    state.notesSearch = e.target.value;
    render();
  } else if (e.target.id === "storage-file-editor") {
    if (state.editingFile) {
      const val = e.target.value;
      state.editingFile.content = val;
      const dirty = val !== state.editingFile.originalContent;
      const badge = document.getElementById("storage-dirty-badge");
      if (badge) badge.style.display = dirty ? "inline-flex" : "none";
      const gutter = document.getElementById("storage-editor-gutter");
      const lines = val.split("\n");
      if (gutter) {
        gutter.textContent = Array.from({ length: Math.max(1, lines.length) }, (_, i) => i + 1).join("\n");
        gutter.scrollTop = e.target.scrollTop;
      }
      const lineCnt = document.getElementById("storage-line-count");
      if (lineCnt) lineCnt.textContent = `${Math.max(1, lines.length)} line${lines.length === 1 ? "" : "s"}`;
      const posEl = document.getElementById("storage-cursor-pos");
      if (posEl) {
        const before = val.slice(0, e.target.selectionStart || 0).split("\n");
        posEl.textContent = `Ln ${before.length}, Col ${before[before.length - 1].length + 1}`;
      }
    }
  } else if (e.target.id === "db-row-search") {
    state.dbSearch = e.target.value;
    if (state.selectedDbId && state.selectedTable) {
      state.tableData = await api.getTableRows(state.selectedDbId, state.selectedTable, state.dbSearch);
      render();
    }
  }
});

document.addEventListener("change", async (e) => {
  if (e.target.id === "storage-hidden-upload") {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !state.selectedProjectId) return;
    if (file.size > 10 * 1024 * 1024) {
      toast("Upload exceeds 10 MB limit", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const b64 = String(reader.result || "").split(",", 2)[1] || "";
        const target = state.projectSubpath ? `${state.projectSubpath}/${file.name}` : file.name;
        await api.uploadProjectFile(state.selectedProjectId, target, b64);
        toast(`Uploaded ${target} (${file.size} bytes)`);
        await loadProjectFiles(state.selectedProjectId, state.projectSubpath || "");
      } catch (err) {
        toast(err.message, "error");
      }
    };
    reader.readAsDataURL(file);
    return;
  }
  if (e.target.id === "pg-key-injector" && e.target.value) {
    const token = `{{KEY:${e.target.value}}}`;
    const hdrEl = document.getElementById("pg-headers");
    if (hdrEl) {
      hdrEl.value = hdrEl.value.includes("{{KEY:}}")
        ? hdrEl.value.replace("{{KEY:}}", token)
        : hdrEl.value.replace(/\}\s*$/, `  "Authorization": "Bearer ${token}"\n}`);
      state.playgroundDraft.headersText = hdrEl.value;
      toast(`Injected ${token}`);
    }
    e.target.value = "";
  } else if (e.target.dataset?.actionToggle === "quick-unlock") {
    const toggleEl = e.target;
    if (toggleEl.checked) {
      openQuickUnlockModal({
        onSuccess: () => {
          state.quickUnlockAvailable = true;
          toast("Saved to OS Keychain");
          render();
        },
        onCancel: () => {
          toggleEl.checked = false;
        },
      });
    } else {
      await window.acmeDesktop.clearQuickUnlock();
      state.quickUnlockAvailable = false;
      toast("Removed from OS Keychain");
    }
  } else if (e.target.id === "embed-persona-select") {
    const prm = (state.data?.ai_prompts || []).find((p) => p.id === e.target.value);
    if (prm) {
      const txt = `${prm.system_prompt || ""}${prm.user_template ? "\n\n" + prm.user_template : ""}`.trim();
      if (window.acmeDesktop?.supportsEmbeddedViews) {
        await window.acmeDesktop.embedNav({ id: state.activeEmbedId, action: "copyAndFocus", text: txt });
      } else {
        await copyToClipboard(txt, `Copied persona "${prm.name}"`);
      }
      toast(`Copied "${prm.name}" — press Ctrl+V inside chat!`);
    }
    e.target.value = "";
  } else if (e.target.id === "live-persona-select") {
    state.livePersonaId = e.target.value;
    const prm = (state.data?.ai_prompts || []).find((p) => p.id === e.target.value);
    if (prm?.user_template && !(state.liveDraftPrompt || "").trim()) {
      state.liveDraftPrompt = prm.user_template;
    }
    if (prm) toast(`Applied persona "${prm.name}"`);
    render();
  } else if (e.target.id === "ai-active-account") {
    state.activeAccountId = e.target.value;
    const acc = (state.data?.ai_accounts || []).find((a) => a.id === e.target.value);
    state.activeModel = acc?.default_model || "";
    render();
  } else if (e.target.id === "ai-chat-project-filter") {
    state.chatProjectFilter = e.target.value;
    render();
  } else if (e.target.id === "ai-persona-select") {
    state.activePersonaId = e.target.value;
    const prm = (state.data?.ai_prompts || []).find((p) => p.id === e.target.value);
    if (prm?.user_template && !state.draftPrompt.trim()) {
      state.draftPrompt = prm.user_template;
    }
    if (prm) toast(`Active persona: ${prm.name}`);
    render();
  } else if (e.target.id === "cmp-account-a") {
    state.compareAccountA = e.target.value;
    const acc = (state.data?.ai_accounts || []).find((a) => a.id === e.target.value);
    state.compareModelA = acc?.default_model || "";
    render();
  } else if (e.target.id === "cmp-account-b") {
    state.compareAccountB = e.target.value;
    const acc = (state.data?.ai_accounts || []).find((a) => a.id === e.target.value);
    state.compareModelB = acc?.default_model || "";
    render();
  } else if (e.target.id === "custom-accent-picker") {
    await saveSettingAndApply({ accent_color: e.target.value }, "Custom accent color saved");
  } else if (e.target.dataset?.settingToggle) {
    const key = e.target.dataset.settingToggle;
    await saveSettingAndApply({ [key]: e.target.checked ? "true" : "false" }, "Setting updated");
  }
});

document.addEventListener("submit", async (e) => {
  if (e.target.id === "auth-gate-form") {
    e.preventDefault();
    const form = e.target;
    const fd = new FormData(form);
    const mode = state.authMode === "register" ? "register" : state.authMode === "recover" ? "recover" : "login";
    const backendMode = state.authBackendMode || state.data?.sync?.last_mode || "server";
    const remember = Boolean(form.querySelector('[name="remember_device"]')?.checked);
    const passwordVal = String(fd.get("password") || "");
    const totpVal = String(fd.get("totp_code") || "").trim();
    const recKeyVal = String(fd.get("recovery_key") || "").trim();
    state.authEmailDraft = String(fd.get("email") || "").trim();
    state.authDisplayDraft = String(fd.get("display_name") || "").trim();
    state.authPasswordDraft = mode === "login" ? passwordVal : "";
    state.authServerDraft = String(fd.get("server_url") || state.authServerDraft || state.data?.sync?.default_server_url || "https://acme-ai-studio-sync.willemsensamuel03.workers.dev").trim();
    state.authFolderDraft = String(fd.get("sync_folder") || state.authFolderDraft || "").trim();
    state.authRememberDraft = remember;
    state.authError = "";
    state.authSubmitting = true;
    render();
    try {
      const payload = {
        mode: backendMode,
        email: state.authEmailDraft,
        password: passwordVal,
        display_name: state.authDisplayDraft,
        server_url: state.authServerDraft,
        sync_folder: state.authFolderDraft,
        remember_device: remember,
        totp_code: totpVal,
      };
      if (mode === "register") await api.syncRegister(payload);
      else if (mode === "recover") await api.syncRecover({ ...payload, recovery_key: recKeyVal, new_password: passwordVal });
      else await api.syncLogin(payload);
      state.authError = "";
      state.authPasswordDraft = "";
      state.authTotpRequired = false;
      state.authMode = "login";
      state.authSubmitting = false;
      toast(mode === "recover" ? "Account recovered & vault unlocked!" : remember ? "Signed in (this device remembered)" : "Signed in for this session");
      await refresh(true);
    } catch (err) {
      if (err.totpRequired) state.authTotpRequired = true;
      state.authError = err.message || "Authentication failed.";
      state.authSubmitting = false;
      render();
      if (err.totpRequired) setTimeout(() => document.getElementById("auth-gate-totp")?.focus(), 40);
    }
    return;
  }
  if (e.target.id === "sec-share-form") {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      state.shareResult = await api.createShareLink({
        key_id: fd.get("key_id"),
        passphrase: fd.get("passphrase"),
        ttl_minutes: Number(fd.get("ttl_minutes") || 60),
      });
      toast("Created encrypted one-time share!");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (e.target.id === "vault-unlock-form") {
    e.preventDefault();
    const fd = new FormData(e.target);
    const pw = String(fd.get("password") || "");
    try {
      await api.vaultUnlock(pw);
      state.lockError = "";
      lastActivityAt = Date.now();
      toast("Vault unlocked");
      await refresh(true);
    } catch (err) {
      state.lockError = err.message || "Incorrect master password";
      render();
    }
  } else if (e.target.id === "settings-form") {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
    await saveSettingAndApply(payload, "Security settings saved");
  } else if (e.target.id === "workspace-brand-form") {
    e.preventDefault();
    const fd = new FormData(e.target);
    const name = fd.get("name");
    const team_name = fd.get("team_name");
    const workspace_label = fd.get("workspace_label");
    const user_name = fd.get("user_name");
    try {
      await api.updateWorkspace(state.data.workspace.id, { name, team_name, workspace_label });
      await api.updateSettings({ user_name });
      toast("Workspace identity updated");
      await refresh(true);
    } catch (err) {
      toast(err.message, "error");
    }
  }
});

// Keyboard shortcuts: Cmd/Ctrl+K and Escape
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    stopTutorial();
    openCommandPalette({
      onSelect: async (cmd) => {
        if (cmd === "add-password") return openPasswordModal(null, refresh);
        if (cmd === "add-key") return openKeyModal(null, refresh);
        if (cmd === "add-db") return openDbModal(null, refresh);
        if (cmd === "add-project") return openProjectModal("local", null, refresh);
        if (cmd.startsWith("pw:")) {
          const p = (state.data.passwords || []).find((x) => x.id === cmd.slice(3));
          state.activeTab = "passwords";
          state.pwSearch = p?.title || "";
          render();
        } else if (cmd.startsWith("key:")) {
          const k = state.data.api_keys.find((x) => x.id === cmd.slice(4));
          state.activeTab = "keys";
          state.searchQuery = k?.name || "";
          state.showAllKeys = true;
          render();
        } else if (cmd.startsWith("db:")) {
          state.activeTab = "databases";
          await loadDbStudio(cmd.slice(3));
        } else if (cmd.startsWith("proj:")) {
          state.activeTab = "projects";
          await loadProjectFiles(cmd.slice(5));
        }
      },
    });
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && e.target.id === "storage-file-editor") {
    e.preventDefault();
    document.getElementById("storage-save-btn")?.click();
  } else if (e.key === "Tab" && e.target.id === "storage-file-editor") {
    e.preventDefault();
    const ta = e.target;
    const start = ta.selectionStart || 0;
    const end = ta.selectionEnd || 0;
    ta.value = ta.value.slice(0, start) + "  " + ta.value.slice(end);
    ta.selectionStart = ta.selectionEnd = start + 2;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && e.target.id === "live-prompt-input") {
    e.preventDefault();
    const btn = document.getElementById("live-send-btn");
    if (btn && !btn.disabled && btn.dataset.action === "live-send-prompt") btn.click();
  } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && e.target.id === "ai-prompt-input") {
    e.preventDefault();
    const btn = document.querySelector(`[data-action="${state.compareMode ? "run-compare" : "send-ai-prompt"}"]`);
    if (btn && !btn.disabled) btn.click();
  } else if (POPOUT_MODE === "spotlight" && e.key === "Enter") {
    const first = document.querySelector(".spotlight-row");
    if (first) first.click();
  } else if (POPOUT_MODE === "spotlight" && e.key === "Escape") {
    window.acmeDesktop?.closeSelf?.();
  } else if (e.key === "Escape") {
    closeModal();
    if (state.openMenu) {
      state.openMenu = null;
      render();
    }
  }
});

refresh();
