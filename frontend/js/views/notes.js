// Acme AI Studio v2.3.0 — Free-Tier Encrypted Secure Notes, Recovery Codes & SSH Key Vault

import { uiIcon } from "../icons.js";
import { esc, state } from "../state.js";

const NOTE_TYPES = [
  ["All", "All"],
  ["Favorites", "Favorites"],
  ["note", "Secure Notes"],
  ["ssh_key", "SSH Keys"],
  ["recovery_codes", "Recovery Codes"],
  ["license", "Licenses"],
  ["wifi", "Wi-Fi"],
];

export function noteTypeBadge(t) {
  const map = {
    note: ["Secure Note", "#93c5fd"],
    ssh_key: ["SSH Key", "#6ee7b7"],
    recovery_codes: ["Recovery Codes", "#fcd34d"],
    license: ["License", "#c4b5fd"],
    wifi: ["Wi-Fi", "#67e8f9"],
  };
  const [label, color] = map[t] || map.note;
  return `<span class="tag-pill" style="color:${color};border-color:${color}33;background:${color}14">${esc(label)}</span>`;
}

function getFilteredNotes() {
  let list = (state.data?.secure_notes || []).slice();
  const chip = state.notesTypeChip || "All";
  if (chip === "Favorites") {
    list = list.filter((n) => n.favorite);
  } else if (chip !== "All") {
    list = list.filter((n) => (n.note_type || "note") === chip);
  }
  const q = (state.notesSearch || "").trim().toLowerCase();
  if (q) {
    list = list.filter(
      (n) =>
        (n.title || "").toLowerCase().includes(q) ||
        (n.fingerprint || "").toLowerCase().includes(q) ||
        (n.public_key || "").toLowerCase().includes(q) ||
        (n.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }
  return list;
}

export function renderNotesView() {
  const all = state.data?.secure_notes || [];
  const filtered = getFilteredNotes();
  const sshCount = all.filter((n) => n.note_type === "ssh_key").length;
  const recCount = all.filter((n) => n.note_type === "recovery_codes").length;
  const favCount = all.filter((n) => n.favorite).length;

  return `
    <div class="section-page-header">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div class="section-page-title">Notes, Recovery Codes &amp; SSH Vault</div>
        </div>
        <div class="section-page-subtitle">Encrypted private keys, 2FA backup codes, software licenses, Wi-Fi passwords &amp; sensitive notes — synced E2EE across devices</div>
      </div>
      <div class="toolbar-actions">
        <button class="btn btn-secondary" data-action="import-local-ssh">${uiIcon("upload", 13)} Import ~/.ssh</button>
        <button class="btn btn-secondary" data-action="open-add-ssh">${uiIcon("terminal", 13)} New SSH Keypair</button>
        <button class="btn btn-primary" data-action="open-add-note">${uiIcon("plus", 13)} Add Secure Item</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-title">Total Items</div>
        <div class="kpi-value">${all.length}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">SSH Keypairs</div>
        <div class="kpi-value" style="color:var(--green-text)">${sshCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Recovery Codes</div>
        <div class="kpi-value" style="color:#f5be52">${recCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Favorites</div>
        <div class="kpi-value" style="color:#7dd3fc">${favCount}</div>
      </div>
    </div>

    <div class="table-card" style="margin-top:16px">
      <div class="table-toolbar">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;flex:1;min-width:220px">
          <div class="filter-input-wrap">
            ${uiIcon("search", 13)}
            <input id="notes-search-input" class="filter-input" placeholder="Search notes, SSH fingerprints, tags..." value="${esc(state.notesSearch || "")}" />
          </div>
          <div class="chips-row" style="margin:0">
            ${NOTE_TYPES.map(
              ([val, lbl]) => `<button class="chip ${(state.notesTypeChip || "All") === val ? "active" : ""}" data-action="select-notes-chip" data-chip="${esc(val)}">${esc(lbl)}</button>`
            ).join("")}
          </div>
        </div>
      </div>

      ${
        all.length === 0
          ? `<div class="empty-vault">
              <div class="empty-vault-icon">${uiIcon("fileCode", 22)}</div>
              <div class="empty-vault-title">Your secure notes &amp; SSH vault is empty</div>
              <div class="empty-vault-desc">Store sensitive notes, 2FA recovery codes, software license keys, Wi-Fi passwords, and generate Ed25519 SSH keypairs encrypted locally for free.</div>
              <div class="empty-vault-actions">
                <button class="btn btn-primary" data-action="open-add-note">${uiIcon("plus", 13)} Add Secure Note</button>
                <button class="btn btn-secondary" data-action="open-add-ssh">${uiIcon("terminal", 13)} Generate Ed25519 SSH Key</button>
              </div>
            </div>`
          : filtered.length === 0
          ? `<div class="empty-vault" style="padding:36px 20px">
              <div class="empty-vault-title">No matching items</div>
              <div class="empty-vault-desc">Try another filter or search term.</div>
            </div>`
          : `<div class="notes-grid">
              ${filtered
                .map((n) => {
                  const revealed = state.revealedNotes?.[n.id];
                  return `<div class="resource-card" style="gap:10px">
                    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px">
                      <div style="display:flex;align-items:center;gap:8px;min-width:0">
                        <button class="pw-star-btn ${n.favorite ? "active" : ""}" data-action="toggle-note-favorite" data-id="${esc(n.id)}" title="${n.favorite ? "Remove favorite" : "Favorite"}">${n.favorite ? "★" : "☆"}</button>
                        <div style="min-width:0">
                          <div class="resource-card-name" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(n.title)}</div>
                          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:3px;align-items:center">
                            ${noteTypeBadge(n.note_type)}
                            ${(n.tags || []).map((t) => `<span class="tag-pill">${esc(t)}</span>`).join("")}
                          </div>
                        </div>
                      </div>
                      <div style="display:flex;gap:4px">
                        <button class="btn-icon" data-action="edit-note" data-id="${esc(n.id)}" title="Edit">${uiIcon("pencil", 13)}</button>
                        <button class="btn-icon" data-action="delete-note" data-id="${esc(n.id)}" title="Delete">${uiIcon("trash", 13)}</button>
                      </div>
                    </div>

                    ${
                      n.fingerprint
                        ? `<div style="font-family:var(--font-mono);font-size:10.5px;color:#9fb0c9;word-break:break-all">Fingerprint: ${esc(n.fingerprint)}</div>`
                        : ""
                    }

                    ${
                      revealed !== undefined
                        ? `<pre class="note-revealed-box">${esc(revealed || "(empty)")}</pre>`
                        : `<div class="note-masked-box">Encrypted content hidden • Click reveal or copy</div>`
                    }

                    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:2px">
                      <button class="btn btn-secondary btn-sm" data-action="toggle-note-reveal" data-id="${esc(n.id)}">
                        ${uiIcon(revealed !== undefined ? "eyeOff" : "eye", 12)} ${revealed !== undefined ? "Hide" : "Reveal"}
                      </button>
                      <button class="btn btn-secondary btn-sm" data-action="copy-note-secret" data-id="${esc(n.id)}">
                        ${uiIcon("copy", 12)} ${n.note_type === "ssh_key" ? "Copy Private Key" : "Copy Secret"}
                      </button>
                      ${
                        n.public_key
                          ? `<button class="btn btn-secondary btn-sm" data-action="copy-text" data-text="${esc(n.public_key)}" data-label="Public key copied">${uiIcon("copy", 12)} Copy Public Key</button>`
                          : ""
                      }
                    </div>
                  </div>`;
                })
                .join("")}
            </div>`
      }
    </div>
  `;
}
