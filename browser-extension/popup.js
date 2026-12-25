// Acme AI Studio Companion — Popup controller (Manifest V3)
let cfg = { port: 47821, token: "" };
let activeTabInfo = { id: null, url: "", domain: "", title: "" };

const $ = (id) => document.getElementById(id);

function showToast(msg, isErr = false) {
  const el = $("toast");
  el.textContent = msg;
  el.className = `toast ${isErr ? "err" : ""}`;
  setTimeout(() => el.classList.add("hidden"), 2500);
}

async function extFetch(path, opts = {}) {
  const url = `http://127.0.0.1:${cfg.port}${path}`;
  const res = await fetch(url, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      "X-Acme-Ext-Token": cfg.token,
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  let domain = "";
  try {
    domain = new URL(tab.url || "").hostname.replace(/^www\./, "");
  } catch {}
  activeTabInfo = { id: tab.id, url: tab.url || "", domain, title: tab.title || domain };
  $("active-domain").textContent = domain || "Open a website to autofill";
  $("save-title").value = domain || tab.title || "";
  $("save-url").value = tab.url || "";
}

async function scrapeActiveForm() {
  if (!activeTabInfo.id || !/^https?:/i.test(activeTabInfo.url)) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: activeTabInfo.id }, files: ["content.js"] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: activeTabInfo.id },
      func: () => (window.__acmeExtScrape ? window.__acmeExtScrape() : null),
    });
    if (res?.result) {
      if (res.result.username && !$("save-user").value) $("save-user").value = res.result.username;
      if (res.result.password && !$("save-pass").value) $("save-pass").value = res.result.password;
    }
  } catch {}
}

async function renderMatches() {
  const box = $("match-list");
  if (!activeTabInfo.domain) {
    box.innerHTML = `<div class="empty">Navigate to a website to see matching logins.</div>`;
    return;
  }
  try {
    const data = await extFetch(`/api/ext/match?domain=${encodeURIComponent(activeTabInfo.domain)}`);
    const matches = data.matches || [];
    if (!matches.length) {
      box.innerHTML = `<div class="empty">No saved logins for <strong>${activeTabInfo.domain}</strong>.<br/>Switch to <strong>Save Login</strong> to add one.</div>`;
      return;
    }
    box.innerHTML = matches
      .map(
        (m) => `<div class="match-card">
          <div>
            <div class="match-title">${escapeHtml(m.title)}</div>
            <div class="match-user">${escapeHtml(m.username || m.domain)}</div>
          </div>
          <div class="match-actions">
            <button class="btn primary sm" data-fill="${escapeHtml(m.id)}">Autofill</button>
            <button class="btn sm" data-copy-pw="${escapeHtml(m.id)}">Copy Password</button>
            ${m.has_totp ? `<button class="btn sm" data-copy-totp="${escapeHtml(m.id)}">Copy 2FA</button>` : ""}
          </div>
        </div>`
      )
      .join("");
    box.querySelectorAll("[data-fill]").forEach((b) => b.addEventListener("click", () => handleFill(b.dataset.fill, "fill")));
    box.querySelectorAll("[data-copy-pw]").forEach((b) => b.addEventListener("click", () => handleFill(b.dataset.copyPw, "pw")));
    box.querySelectorAll("[data-copy-totp]").forEach((b) => b.addEventListener("click", () => handleFill(b.dataset.copyTotp, "totp")));
  } catch (err) {
    box.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
  }
}

async function handleFill(id, mode) {
  try {
    const data = await extFetch(`/api/ext/fill/${encodeURIComponent(id)}`, { method: "POST" });
    if (mode === "pw") {
      await navigator.clipboard.writeText(data.password || "");
      showToast("Password copied!");
      return;
    }
    if (mode === "totp") {
      if (!data.totp_code) return showToast("No 2FA code found", true);
      await navigator.clipboard.writeText(data.totp_code);
      showToast(`2FA ${data.totp_code} copied (${data.totp_remaining}s left)`);
      return;
    }
    await chrome.scripting.executeScript({ target: { tabId: activeTabInfo.id }, files: ["content.js"] });
    await chrome.scripting.executeScript({
      target: { tabId: activeTabInfo.id },
      func: (creds) => window.__acmeExtFill && window.__acmeExtFill(creds),
      args: [{ username: data.username, password: data.password }],
    });
    showToast(data.totp_code ? `Filled! 2FA: ${data.totp_code}` : "Autofilled login!");
  } catch (err) {
    showToast(err.message, true);
  }
}

function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function connectAndBoot() {
  const stored = await chrome.storage.local.get(["port", "token"]);
  cfg.port = Number(stored.port || 47821);
  cfg.token = stored.token || "";
  $("port-input").value = cfg.port;
  $("token-input").value = cfg.token;

  if (!cfg.token) {
    $("status-bar").textContent = "Not paired — enter token from Settings";
    $("pair-view").classList.remove("hidden");
    $("main-view").classList.add("hidden");
    return;
  }

  try {
    const health = await extFetch("/api/ext/health");
    if (health.locked) {
      $("status-bar").textContent = "Vault is locked — unlock Acme AI Studio";
      $("status-bar").className = "status-bar err";
      $("pair-view").classList.add("hidden");
      $("main-view").classList.remove("hidden");
      return;
    }
    $("status-bar").textContent = `Connected to Acme AI Studio v${health.version}`;
    $("status-bar").className = "status-bar ok";
    $("pair-view").classList.add("hidden");
    $("main-view").classList.remove("hidden");
    await loadActiveTab();
    await renderMatches();
  } catch (err) {
    $("status-bar").textContent = "Disconnected — check app & token";
    $("status-bar").className = "status-bar err";
    $("pair-error").textContent = err.message;
    $("pair-error").classList.remove("hidden");
    $("pair-view").classList.remove("hidden");
    $("main-view").classList.add("hidden");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $("gear-btn").addEventListener("click", () => {
    $("pair-view").classList.toggle("hidden");
  });

  $("save-pair-btn").addEventListener("click", async () => {
    cfg.port = Number($("port-input").value || 47821);
    cfg.token = ($("token-input").value || "").trim();
    $("pair-error").classList.add("hidden");
    await chrome.storage.local.set({ port: cfg.port, token: cfg.token });
    await connectAndBoot();
  });

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", async () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      ["fill", "save", "key"].forEach((t) => $(`tab-${t}`).classList.toggle("hidden", t !== btn.dataset.tab));
      if (btn.dataset.tab === "save") await scrapeActiveForm();
    });
  });

  $("save-login-btn").addEventListener("click", async () => {
    try {
      await extFetch("/api/ext/capture-password", {
        method: "POST",
        body: JSON.stringify({
          title: $("save-title").value.trim(),
          website_url: $("save-url").value.trim(),
          username: $("save-user").value.trim(),
          password: $("save-pass").value,
        }),
      });
      $("save-pass").value = "";
      showToast("Saved & encrypted in Acme AI Studio!");
      await renderMatches();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $("save-key-btn").addEventListener("click", async () => {
    try {
      await extFetch("/api/ext/capture-key", {
        method: "POST",
        body: JSON.stringify({
          name: $("key-name").value.trim(),
          provider: $("key-provider").value,
          environment: $("key-env").value,
          secret: $("key-secret").value.trim(),
        }),
      });
      $("key-name").value = "";
      $("key-secret").value = "";
      showToast("API key captured into vault!");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  connectAndBoot();
});
