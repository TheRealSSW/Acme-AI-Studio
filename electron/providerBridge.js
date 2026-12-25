// Acme AI Studio — Background AI Provider Bridge (Electron 33)
// Generates self-contained read/send/navigation scripts executed inside each
// hidden provider WebContentsView so real chat history, messages, and prompts
// render natively inside Acme AI Studio's matte obsidian UI.
//
// Strict policy: never automate, click through, or bypass login screens,
// CAPTCHAs, Cloudflare Turnstile, or "verify you are human" gates. Those
// states are strictly detected and surfaced so the user opens Live Page.

const NEW_CHAT_URLS = {
  claude: "https://claude.ai/new",
  gemini: "https://gemini.google.com/app",
  aistudio: "https://aistudio.google.com/prompts/new_chat",
  chatgpt: "https://chatgpt.com/",
  perplexity: "https://www.perplexity.ai/",
};

function getNewChatUrl(siteId, fallbackUrl) {
  return NEW_CHAT_URLS[siteId] || fallbackUrl || "https://claude.ai/new";
}

function getExtractSnapshotScript(siteId) {
  const safeId = JSON.stringify(String(siteId || "custom"));
  return `(() => {
    const SITE_ID = ${safeId};
    const host = (location.hostname || "").toLowerCase();
    const path = (location.pathname || "").toLowerCase();
    const href = location.href || "";
    const title = document.title || "";

    function isVisible(el) {
      if (!el || el.nodeType !== 1) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    function cleanText(s) {
      return String(s || "").replace(/\\u00a0/g, " ").replace(/[ \\t]+\\n/g, "\\n").replace(/\\n{3,}/g, "\\n\\n").trim();
    }

    function extractLang(preEl, codeEl) {
      const cls = ((codeEl && codeEl.className) || "") + " " + ((preEl && preEl.className) || "");
      const m = cls.match(/(?:language-|lang-)([a-zA-Z0-9_+#-]+)/);
      if (m) return m[1];
      const prev = preEl && preEl.previousElementSibling;
      if (prev) {
        const pt = cleanText(prev.textContent).toLowerCase();
        if (pt && pt.length <= 18 && /^[a-z0-9_+#-]+$/.test(pt)) return pt;
      }
      return "";
    }

    function nodeToMarkdown(node) {
      if (!node) return "";
      if (node.nodeType === 3) return node.nodeValue || "";
      if (node.nodeType !== 1) return "";
      const tag = node.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "svg" || tag === "noscript" || tag === "button") {
        return "";
      }
      if (tag === "pre") {
        const codeEl = node.querySelector("code") || node;
        const lang = extractLang(node, codeEl);
        const body = (codeEl.textContent || "").replace(/\\n$/, "");
        return "\\n\`\`\`" + lang + "\\n" + body + "\\n\`\`\`\\n\\n";
      }
      if (tag === "code" && !(node.parentElement && node.parentElement.tagName.toLowerCase() === "pre")) {
        const t = (node.textContent || "").replace(/\\n/g, " ");
        return t ? "\`" + t + "\`" : "";
      }
      if (tag === "br") return "\\n";
      if (tag === "hr") return "\\n---\\n\\n";

      let inner = "";
      for (const child of node.childNodes) {
        inner += nodeToMarkdown(child);
      }

      if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") {
        const txt = cleanText(inner);
        return txt ? "\\n**" + txt + "**\\n\\n" : "";
      }
      if (tag === "p") {
        const txt = cleanText(inner);
        return txt ? txt + "\\n\\n" : "";
      }
      if (tag === "strong" || tag === "b") {
        const txt = inner.trim();
        return txt ? "**" + txt + "**" : "";
      }
      if (tag === "em" || tag === "i") {
        const txt = inner.trim();
        return txt ? "*" + txt + "*" : "";
      }
      if (tag === "li") {
        const txt = cleanText(inner);
        return txt ? "• " + txt + "\\n" : "";
      }
      if (tag === "ul" || tag === "ol") {
        const txt = inner.trim();
        return txt ? "\\n" + txt + "\\n\\n" : "";
      }
      if (tag === "blockquote") {
        const txt = cleanText(inner);
        return txt ? txt.split("\\n").map((l) => "> " + l).join("\\n") + "\\n\\n" : "";
      }
      if (tag === "a") {
        const txt = inner.trim();
        const link = node.getAttribute("href") || "";
        return txt || link || "";
      }
      if (tag === "div" || tag === "section" || tag === "article" || tag === "table") {
        if (!inner.trim()) return "";
        return inner.endsWith("\\n") ? inner : inner + "\\n";
      }
      return inner;
    }

    function readComposer() {
      const sels = [
        "#prompt-textarea",
        "div.ProseMirror[contenteditable='true']",
        "div.ql-editor[contenteditable='true']",
        "[contenteditable='true'][role='textbox']",
        "textarea",
      ];
      for (const s of sels) {
        const list = document.querySelectorAll(s);
        for (const el of list) {
          if (isVisible(el)) return el;
        }
      }
      return null;
    }

    function detectAuthStatus(hasComposer) {
      const bodySample = (document.body && document.body.innerText ? document.body.innerText : "").slice(0, 2200);
      const challengeSelector =
        "iframe[src*='turnstile'], iframe[src*='recaptcha'], iframe[src*='hcaptcha'], #challenge-running, .cf-turnstile";
      if (
        document.querySelector(challengeSelector) ||
        /just a moment|verify you are human|checking your browser|attention required/i.test(title + " " + bodySample)
      ) {
        return "needs_verification";
      }

      if (
        /(^|\\.)(accounts\\.google\\.com|auth\\.openai\\.com|auth\\.anthropic\\.com|auth0\\.com|login\\.microsoftonline\\.com|login\\.live\\.com)$/.test(host) ||
        /\\/(login|signin|sign-in|auth|oauth)(\\/|$|\\?)/.test(path)
      ) {
        return "needs_login";
      }

      if (!hasComposer) {
        const authBtns = Array.from(document.querySelectorAll("button, a")).filter(isVisible);
        const hasSignIn = authBtns.some((el) =>
          /^(log ?in|sign ?in|continue with google|continue with email|get started)$/i.test(cleanText(el.innerText || el.textContent))
        );
        if (hasSignIn) return "needs_login";
        if (document.readyState !== "complete") return "loading";
      }
      return hasComposer ? "ready" : "loading";
    }

    function detectProvider() {
      if (SITE_ID === "claude" || host.includes("claude.ai")) return "claude";
      if (SITE_ID === "gemini" || host.includes("gemini.google.com")) return "gemini";
      if (SITE_ID === "aistudio" || host.includes("aistudio.google.com")) return "aistudio";
      if (SITE_ID === "chatgpt" || host.includes("chatgpt.com")) return "chatgpt";
      if (SITE_ID === "perplexity" || host.includes("perplexity.ai")) return "perplexity";
      return SITE_ID || "custom";
    }

    function dedupeChats(list) {
      const seen = new Set();
      const out = [];
      for (const c of list) {
        const label = cleanText(c.title).replace(/\\s+/g, " ");
        if (!label || label.length < 2) continue;
        const key = (c.url || "") + "::" + label.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          id: c.id || ("chat_" + out.length),
          title: label.length > 90 ? label.slice(0, 89) + "…" : label,
          url: c.url || "",
          index: typeof c.index === "number" ? c.index : out.length,
          active: Boolean(c.active),
        });
        if (out.length >= 60) break;
      }
      return out;
    }

    function extractClaude() {
      const chats = [];
      document.querySelectorAll("a[href*='/chat/']").forEach((a, i) => {
        const u = a.getAttribute("href") || "";
        const full = u.startsWith("http") ? u : location.origin + u;
        let active = false;
        try {
          active = new URL(full).pathname === location.pathname;
        } catch {}
        chats.push({ id: u, title: a.innerText || a.textContent || "", url: full, index: i, active });
      });

      const messages = [];
      const turnNodes = document.querySelectorAll(
        "[data-testid='user-message'], [data-testid='assistant-message'], .font-claude-response, .font-claude-message"
      );
      const picked = new Set();
      turnNodes.forEach((el, i) => {
        for (const p of picked) {
          if (p.contains(el)) return;
        }
        picked.add(el);
        const isUser = el.getAttribute("data-testid") === "user-message";
        const text = cleanText(isUser ? el.innerText || el.textContent : nodeToMarkdown(el));
        if (!text) return;
        messages.push({ id: "c_" + i, role: isUser ? "user" : "assistant", text });
      });

      let modelLabel = "";
      const modelEl = document.querySelector("[data-testid='model-selector-dropdown']");
      if (modelEl) {
        modelLabel = cleanText(modelEl.innerText || modelEl.textContent).slice(0, 40);
      } else {
        for (const btn of document.querySelectorAll("button")) {
          const t = cleanText(btn.innerText || "");
          if (/^claude\\b|\\b(sonnet|opus|haiku)\\b/i.test(t) && t.length <= 36) {
            modelLabel = t;
            break;
          }
        }
      }
      const streaming = Boolean(document.querySelector("[data-is-streaming='true'], button[aria-label*='Stop' i]"));
      return { chats: dedupeChats(chats), messages, modelLabel, streaming };
    }

    function extractGemini() {
      const chats = [];
      const seenEls = new Set();
      const nodes = document.querySelectorAll(
        "a[href*='/app/'], [data-test-id='conversation'], .conversation-items-container [role='button'], conversations-list button"
      );
      let idx = 0;
      nodes.forEach((el) => {
        if (seenEls.has(el)) return;
        seenEls.add(el);
        const tag = el.tagName.toLowerCase();
        const rawUrl = tag === "a" ? el.getAttribute("href") || "" : "";
        if (rawUrl && /\\/app\\/?$/.test(rawUrl)) return;
        const full = rawUrl ? (rawUrl.startsWith("http") ? rawUrl : location.origin + rawUrl) : "";
        let active = el.classList.contains("selected") || el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-current") === "page";
        if (!active && full) {
          try { active = new URL(full).pathname === location.pathname; } catch {}
        }
        const label = cleanText(el.innerText || el.textContent).split("\\n")[0];
        if (!label || /^(new chat|gemini|settings|help|activity|gem manager)$/i.test(label)) return;
        chats.push({ id: full || ("gem_" + idx), title: label, url: full, index: idx, active });
        idx++;
      });

      const messages = [];
      const turns = document.querySelectorAll("user-query, model-response, .user-query-container, .model-response-container");
      const picked = new Set();
      turns.forEach((el, i) => {
        for (const p of picked) {
          if (p.contains(el)) return;
        }
        picked.add(el);
        const tag = el.tagName.toLowerCase();
        const isUser = tag === "user-query" || el.classList.contains("user-query-container");
        const contentNode = isUser
          ? el.querySelector(".query-text, [data-test-id='user-query-text']") || el
          : el.querySelector("message-content, .markdown, .model-response-text") || el;
        const text = cleanText(isUser ? contentNode.innerText || contentNode.textContent : nodeToMarkdown(contentNode));
        if (!text) return;
        messages.push({ id: "g_" + i, role: isUser ? "user" : "assistant", text });
      });

      let modelLabel = "";
      const mEl = document.querySelector("[data-test-id='bard-mode-menu-button'], button[aria-label*='Gemini' i]");
      if (mEl) modelLabel = cleanText(mEl.innerText || mEl.textContent).split("\\n")[0].slice(0, 38);
      const streaming = Boolean(document.querySelector("button[aria-label*='Stop' i], .stop-icon, mat-progress-bar"));
      return { chats: dedupeChats(chats), messages, modelLabel, streaming };
    }

    function extractChatGPT() {
      const chats = [];
      document.querySelectorAll("nav a[href*='/c/'], a[href*='/c/']").forEach((a, i) => {
        const u = a.getAttribute("href") || "";
        const full = u.startsWith("http") ? u : location.origin + u;
        let active = false;
        try { active = new URL(full).pathname === location.pathname; } catch {}
        chats.push({ id: u, title: a.innerText || a.textContent || "", url: full, index: i, active });
      });

      const messages = [];
      const nodes = document.querySelectorAll("[data-message-author-role]");
      if (nodes.length) {
        nodes.forEach((el, i) => {
          const roleAttr = (el.getAttribute("data-message-author-role") || "").toLowerCase();
          if (roleAttr !== "user" && roleAttr !== "assistant") return;
          const bodyEl = el.querySelector(".markdown, .whitespace-pre-wrap") || el;
          const text = cleanText(roleAttr === "user" ? bodyEl.innerText || bodyEl.textContent : nodeToMarkdown(bodyEl));
          if (!text) return;
          messages.push({ id: el.getAttribute("data-message-id") || ("o_" + i), role: roleAttr, text });
        });
      } else {
        document.querySelectorAll("article[data-testid^='conversation-turn-']").forEach((art, i) => {
          const text = cleanText(nodeToMarkdown(art));
          if (!text) return;
          messages.push({ id: "ot_" + i, role: i % 2 === 0 ? "user" : "assistant", text });
        });
      }

      let modelLabel = "";
      const mBtn = document.querySelector("[data-testid='model-switcher-dropdown-button']");
      if (mBtn) modelLabel = cleanText(mBtn.innerText || mBtn.textContent).split("\\n")[0].slice(0, 38);
      const streaming = Boolean(document.querySelector("button[data-testid='stop-button'], button[aria-label*='Stop' i]"));
      return { chats: dedupeChats(chats), messages, modelLabel, streaming };
    }

    function extractAiStudio() {
      const chats = [];
      document.querySelectorAll("a[href*='/prompts/']").forEach((a, i) => {
        const u = a.getAttribute("href") || "";
        if (/\\/new_chat\\b/.test(u)) return;
        const full = u.startsWith("http") ? u : location.origin + u;
        let active = false;
        try { active = new URL(full).pathname === location.pathname; } catch {}
        chats.push({ id: u, title: a.innerText || a.textContent || "", url: full, index: i, active });
      });

      const messages = [];
      document.querySelectorAll("ms-chat-turn").forEach((turn, i) => {
        const roleNode = turn.querySelector("[data-turn-role]") || turn;
        const roleAttr = (roleNode.getAttribute("data-turn-role") || "").toLowerCase();
        const isUser = roleAttr === "user" || Boolean(turn.querySelector(".user-prompt-container"));
        const contentNode = turn.querySelector(".turn-content, .markdown, ms-text-chunk") || turn;
        const text = cleanText(isUser ? contentNode.innerText || contentNode.textContent : nodeToMarkdown(contentNode));
        if (!text) return;
        messages.push({ id: "as_" + i, role: isUser ? "user" : "assistant", text });
      });

      const streaming = Boolean(document.querySelector("button[aria-label*='Stop' i]"));
      return { chats: dedupeChats(chats), messages, modelLabel: "AI Studio", streaming };
    }

    function extractPerplexity() {
      const chats = [];
      document.querySelectorAll("a[href*='/search/']").forEach((a, i) => {
        const u = a.getAttribute("href") || "";
        const full = u.startsWith("http") ? u : location.origin + u;
        let active = false;
        try { active = new URL(full).pathname === location.pathname; } catch {}
        chats.push({ id: u, title: a.innerText || a.textContent || "", url: full, index: i, active });
      });

      const messages = [];
      const qNodes = document.querySelectorAll("h1, [data-testid='user-query'], .prose");
      const picked = new Set();
      qNodes.forEach((el, i) => {
        for (const p of picked) {
          if (p.contains(el)) return;
        }
        picked.add(el);
        const isUser = el.tagName.toLowerCase() === "h1" || el.getAttribute("data-testid") === "user-query";
        const text = cleanText(isUser ? el.innerText || el.textContent : nodeToMarkdown(el));
        if (!text) return;
        messages.push({ id: "px_" + i, role: isUser ? "user" : "assistant", text });
      });
      const streaming = Boolean(document.querySelector("button[aria-label*='Stop' i]"));
      return { chats: dedupeChats(chats), messages, modelLabel: "Perplexity", streaming };
    }

    function extractGeneric() {
      const chats = [];
      document.querySelectorAll("nav a[href], aside a[href]").forEach((a, i) => {
        const u = a.getAttribute("href") || "";
        if (!u || u === "#" || u.startsWith("javascript:")) return;
        const full = u.startsWith("http") ? u : location.origin + u;
        if (!full.startsWith(location.origin)) return;
        const label = cleanText(a.innerText || a.textContent);
        if (!label || label.length > 80) return;
        chats.push({ id: full, title: label, url: full, index: i, active: full === href });
      });
      const messages = [];
      const turns = document.querySelectorAll("[data-message-author-role], [role='article'], .prose, .markdown");
      turns.forEach((el, i) => {
        const roleAttr = (el.getAttribute("data-message-author-role") || "").toLowerCase();
        const role = roleAttr === "user" ? "user" : "assistant";
        const text = cleanText(nodeToMarkdown(el));
        if (!text || text.length < 2) return;
        messages.push({ id: "gen_" + i, role, text });
      });
      return { chats: dedupeChats(chats), messages, modelLabel: "", streaming: false };
    }

    const provider = detectProvider();
    const composer = readComposer();
    const authStatus = detectAuthStatus(Boolean(composer));
    let data = { chats: [], messages: [], modelLabel: "", streaming: false };

    if (authStatus === "ready") {
      try {
        if (provider === "claude") data = extractClaude();
        else if (provider === "gemini") data = extractGemini();
        else if (provider === "chatgpt") data = extractChatGPT();
        else if (provider === "aistudio") data = extractAiStudio();
        else if (provider === "perplexity") data = extractPerplexity();
        else data = extractGeneric();
      } catch {}
    }

    return {
      provider,
      url: href,
      title,
      authStatus,
      modelLabel: data.modelLabel || "",
      streaming: Boolean(data.streaming),
      chats: data.chats || [],
      messages: (data.messages || []).slice(-80),
      updatedAt: Date.now(),
    };
  })()`;
}

function getSendPromptScript(text) {
  const safeText = JSON.stringify(String(text || ""));
  return `(async () => {
    const TEXT = ${safeText};
    function isVisible(el) {
      if (!el || el.nodeType !== 1) return false;
      const st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    const sels = [
      "#prompt-textarea",
      "div.ProseMirror[contenteditable='true']",
      "div.ql-editor[contenteditable='true']",
      "[contenteditable='true'][role='textbox']",
      "textarea",
    ];
    let composer = null;
    for (const s of sels) {
      for (const el of document.querySelectorAll(s)) {
        if (isVisible(el)) {
          composer = el;
          break;
        }
      }
      if (composer) break;
    }
    if (!composer) {
      return { ok: false, reason: "Composer not found — open Live Page to sign in or select a chat." };
    }

    composer.focus();
    const tag = composer.tagName.toLowerCase();
    if (tag === "textarea" || tag === "input") {
      const proto = tag === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(composer, TEXT);
      else composer.value = TEXT;
      composer.dispatchEvent(new Event("input", { bubbles: true }));
      composer.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      try {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(composer);
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand("delete", false, null);
        const inserted = document.execCommand("insertText", false, TEXT);
        if (!inserted) {
          composer.innerText = TEXT;
          composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: TEXT }));
        }
      } catch {
        composer.innerText = TEXT;
        composer.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }

    await new Promise((r) => setTimeout(r, 140));

    const sendSels = [
      "button[data-testid='send-button']",
      "button[aria-label*='Send message' i]",
      "button[aria-label*='Send prompt' i]",
      "button[aria-label*='Send' i]",
      "button.send-button",
      "button[type='submit']",
    ];
    for (const s of sendSels) {
      for (const btn of document.querySelectorAll(s)) {
        if (!isVisible(btn)) continue;
        if (btn.disabled || btn.getAttribute("aria-disabled") === "true") continue;
        btn.click();
        return { ok: true, method: "button" };
      }
    }

    composer.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true })
    );
    return { ok: true, method: "enter" };
  })()`;
}

function getStopGenerationScript() {
  return `(() => {
    const sels = [
      "button[data-testid='stop-button']",
      "button[aria-label*='Stop' i]",
      ".stop-icon",
    ];
    for (const s of sels) {
      for (const el of document.querySelectorAll(s)) {
        const target = el.closest("button") || el;
        const r = target.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          target.click();
          return { ok: true };
        }
      }
    }
    return { ok: false };
  })()`;
}

function getClickChatScript(index, title) {
  const safeIdx = Number.isFinite(Number(index)) ? Number(index) : -1;
  const safeTitle = JSON.stringify(String(title || "").trim().toLowerCase());
  return `(() => {
    const IDX = ${safeIdx};
    const TITLE = ${safeTitle};
    const nodes = document.querySelectorAll(
      "a[href*='/app/'], [data-test-id='conversation'], .conversation-items-container [role='button'], conversations-list button, nav a[href], a[href*='/chat/'], a[href*='/c/']"
    );
    const seen = new Set();
    const list = [];
    nodes.forEach((el) => {
      if (seen.has(el)) return;
      seen.add(el);
      const t = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().toLowerCase();
      if (!t || /^(new chat|gemini|settings|help|activity|gem manager)$/i.test(t)) return;
      list.push({ el, t });
    });
    if (TITLE) {
      const exact = list.find((x) => x.t === TITLE || x.t.startsWith(TITLE.slice(0, 24)));
      if (exact) {
        exact.el.click();
        return { ok: true };
      }
    }
    if (IDX >= 0 && list[IDX]) {
      list[IDX].el.click();
      return { ok: true };
    }
    return { ok: false, reason: "Chat entry not found in sidebar" };
  })()`;
}

module.exports = {
  getNewChatUrl,
  getExtractSnapshotScript,
  getSendPromptScript,
  getStopGenerationScript,
  getClickChatScript,
};
