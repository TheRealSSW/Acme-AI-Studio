// Acme AI Studio — Projects & PRO+ Interactive Local / Cloud Storage File Manager & Obsidian IDE Editor

import { providerIcon, uiIcon } from "../icons.js";
import { esc, formatBytes, hasFeature, state } from "../state.js";

function modeLabel(mode) {
  return (
    {
      local: ["Local Disk", "#93c5fd"],
      live_s3: ["Live S3 / R2", "#34d399"],
      live_supabase: ["Live Supabase", "#34d399"],
      cloud_workspace: ["Synced Cloud Bucket", "#c4b5fd"],
    }[mode] || ["Storage", "#93c5fd"]
  );
}

function detectFileLang(relPath) {
  const name = (relPath || "").split("/").pop().toLowerCase();
  if (name === ".env" || name.startsWith(".env.")) return ["ENV", "#34d399"];
  if (name === "dockerfile") return ["DOCKER", "#60a5fa"];
  const ext = name.includes(".") ? name.split(".").pop() : "";
  const map = {
    js: ["JS", "#facc15"],
    mjs: ["JS", "#facc15"],
    cjs: ["JS", "#facc15"],
    jsx: ["JSX", "#38bdf8"],
    ts: ["TS", "#60a5fa"],
    tsx: ["TSX", "#60a5fa"],
    py: ["PY", "#4ade80"],
    json: ["JSON", "#fbbf24"],
    md: ["MD", "#a78bfa"],
    yml: ["YAML", "#fb7185"],
    yaml: ["YAML", "#fb7185"],
    toml: ["TOML", "#fb923c"],
    html: ["HTML", "#f97316"],
    css: ["CSS", "#38bdf8"],
    sql: ["SQL", "#2dd4bf"],
    sh: ["SH", "#4ade80"],
    bat: ["BAT", "#94a3b8"],
    ps1: ["PS1", "#60a5fa"],
    xml: ["XML", "#c084fc"],
    txt: ["TXT", "#94a3b8"],
  };
  return map[ext] || ["TEXT", "#94a3b8"];
}

function buildLineNumbers(text) {
  const count = Math.max(1, String(text ?? "").split("\n").length);
  const arr = new Array(count);
  for (let i = 0; i < count; i++) arr[i] = String(i + 1);
  return { count, html: arr.join("\n") };
}

export function renderProjectsView() {
  const projects = state.data?.projects || [];
  const dbs = state.data?.databases || [];
  const keys = state.data?.api_keys || [];
  const canEditStorage = hasFeature("storage_editor");
  const filtered =
    state.projectKindFilter === "All"
      ? projects
      : projects.filter((p) => p.kind === state.projectKindFilter);
  const selected = projects.find((p) => p.id === state.selectedProjectId) || projects[0] || null;

  const cardsHtml = filtered
    .map((p) => {
      const isSel = selected && selected.id === p.id;
      const iconHtml =
        p.kind === "cloud"
          ? providerIcon(p.provider, 20)
          : `<span style="color:#8ea0c4;display:flex">${uiIcon("folder", 20)}</span>`;
      return `
        <div class="resource-card ${isSel ? "selected" : ""}">
          <div class="resource-card-top">
            <div class="resource-card-head">
              ${iconHtml}
              <div style="min-width:0">
                <div class="resource-card-name">${esc(p.name)}</div>
                <div class="resource-card-meta">${esc(p.path_or_bucket)}</div>
              </div>
            </div>
            <span class="nav-badge-pill">${p.kind === "cloud" ? esc(p.region || "cloud") : "local"}</span>
          </div>
          <div class="resource-card-desc">${esc(p.notes || (p.kind === "cloud" ? "Mounted cloud storage bucket" : "Local project workspace directory"))}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap">
            ${(p.tags || []).map((t) => `<span class="tag-pill">${esc(t)}</span>`).join("")}
            <span class="tag-pill">${p.linked_db_ids.length} DBs</span>
            <span class="tag-pill">${p.linked_key_ids.length} Keys</span>
          </div>
          <div class="resource-card-footer">
            <div style="display:flex;gap:6px">
              <button class="btn btn-secondary btn-sm" data-action="select-project-view" data-id="${esc(p.id)}">Browse &amp; Edit</button>
              ${
                p.kind === "local"
                  ? `<button class="btn btn-secondary btn-sm" data-action="export-project-env" data-id="${esc(p.id)}">${uiIcon("download", 11)} .env</button>`
                  : ""
              }
            </div>
            <div style="display:flex;gap:2px">
              ${
                p.kind === "local"
                  ? `<button class="btn-icon" data-action="open-project-os" data-id="${esc(p.id)}" title="Open in OS file manager">${uiIcon("external", 13)}</button>`
                  : ""
              }
              <button class="btn-icon" data-action="edit-project" data-id="${esc(p.id)}" title="Edit links & settings">${uiIcon("pencil", 13)}</button>
              <button class="btn-icon" data-action="delete-project" data-id="${esc(p.id)}" title="Unlink resource">${uiIcon("trash", 13)}</button>
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  let explorerHtml = "";
  if (selected) {
    const linkedDbs = dbs.filter((d) => selected.linked_db_ids.includes(d.id));
    const linkedKeys = keys.filter((k) => selected.linked_key_ids.includes(k.id));
    const pf = state.projectFiles || { entries: [], subpath: "", mode: selected.kind === "cloud" ? "cloud_workspace" : "local" };
    const files = pf.entries || [];
    const subpath = pf.subpath || state.projectSubpath || "";
    const [mLabel, mColor] = modeLabel(pf.mode || (selected.kind === "cloud" ? "cloud_workspace" : "local"));
    const subParts = subpath ? subpath.split("/").filter(Boolean) : [];
    const proBadge = canEditStorage ? "" : `<span class="storage-pro-pill">PRO</span>`;

    const crumbsHtml = [
      `<button class="storage-crumb" data-action="open-storage-dir" data-path="">root</button>`,
      ...subParts.map((part, i) => {
        const p = subParts.slice(0, i + 1).join("/");
        return `<span class="storage-crumb-sep">/</span><button class="storage-crumb" data-action="open-storage-dir" data-path="${esc(p)}">${esc(part)}</button>`;
      }),
    ].join("");

    const ed = state.editingFile && state.editingFile.projectId === selected.id ? state.editingFile : null;
    const isDirty = ed && !ed.isBinary && ed.content !== ed.originalContent;
    let editorHtml = "";
    if (ed) {
      const [lang, langColor] = detectFileLang(ed.relPath);
      const isJson = lang === "JSON";
      const linesInfo = buildLineNumbers(ed.content);
      const expanded = Boolean(state.editorExpanded);
      editorHtml = `
        ${expanded ? `<div class="storage-editor-backdrop" data-action="toggle-editor-expand"></div>` : ""}
        <div class="storage-editor-panel ${expanded ? "is-expanded" : ""}">
          <div class="storage-editor-head">
            <div class="storage-editor-title">
              <span class="storage-lang-badge" style="color:${langColor};background:${langColor}1c;border:1px solid ${langColor}44">${esc(lang)}</span>
              <code class="storage-editor-path" title="${esc(ed.relPath)}">${esc(ed.relPath)}</code>
              <span id="storage-dirty-badge" class="storage-dirty-pill" style="display:${isDirty ? "inline-flex" : "none"}">● Unsaved</span>
              ${ed.truncated ? `<span class="tag-pill" style="color:#f5be52">Truncated at 512 KB</span>` : ""}
            </div>
            <div class="storage-editor-actions">
              ${
                !ed.isBinary
                  ? `${isJson ? `<button class="storage-tool-btn" data-action="format-editor-json" title="Pretty-print JSON">Format</button>` : ""}
                     <button class="storage-tool-btn ${state.editorWordWrap ? "active" : ""}" data-action="toggle-editor-wrap" title="Toggle word wrap">Wrap</button>
                     <button class="storage-tool-btn" data-action="copy-editor-content" title="Copy file contents">${uiIcon("copy", 11)} Copy</button>
                     <button class="storage-tool-btn ${expanded ? "active" : ""}" data-action="toggle-editor-expand" title="${expanded ? "Exit fullscreen" : "Expand editor"}">${expanded ? "Exit Full" : "Expand"}</button>
                     <button class="btn btn-secondary btn-sm" data-action="revert-storage-file">Revert</button>
                     <button class="btn btn-primary btn-sm" id="storage-save-btn" data-action="save-storage-file" ${state.savingFile ? "disabled" : ""}>${uiIcon("check", 12)} ${state.savingFile ? "Saving…" : "Save"}</button>`
                  : ""
              }
              <button class="btn-icon" data-action="close-storage-file" title="Close editor">${uiIcon("x", 14)}</button>
            </div>
          </div>
          ${
            ed.isBinary
              ? `<div style="padding:26px;font-size:12.5px;color:var(--text-muted);text-align:center">Binary file (${formatBytes(ed.size)}) — cannot be edited as plain text in-app. Replace it via <strong>Upload</strong> or delete it.</div>`
              : `<div class="storage-editor-body">
                  <div id="storage-editor-gutter" class="storage-editor-gutter" aria-hidden="true">${linesInfo.html}</div>
                  <textarea id="storage-file-editor" class="storage-editor-textarea ${state.editorWordWrap ? "is-wrapped" : ""}" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off">${esc(ed.content)}</textarea>
                </div>
                <div class="storage-editor-statusbar">
                  <div class="storage-status-group">
                    <span id="storage-cursor-pos">Ln 1, Col 1</span>
                    <span id="storage-line-count">${linesInfo.count} line${linesInfo.count === 1 ? "" : "s"}</span>
                    <span>${formatBytes(new TextEncoder().encode(ed.content || "").length)}</span>
                  </div>
                  <div class="storage-status-group">
                    <span>UTF-8</span>
                    <span>2 Spaces</span>
                    <span style="color:${langColor}">${esc(lang)}</span>
                    <span>Ctrl+S to save</span>
                  </div>
                </div>`
          }
        </div>
      `;
    }

    explorerHtml = `
      <div class="resource-card" style="margin-top:18px;gap:14px">
        <div class="view-header" style="margin-bottom:0">
          <div style="display:flex;align-items:center;gap:10px;min-width:0">
            ${selected.kind === "cloud" ? providerIcon(selected.provider, 22) : uiIcon("folderOpen", 20)}
            <div style="min-width:0">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <div class="view-title">${esc(selected.name)}</div>
                <span class="tag-pill" style="color:${mColor};border-color:${mColor}44;background:${mColor}14">${esc(mLabel)}</span>
              </div>
              <div class="resource-card-meta">${esc(selected.path_or_bucket)}</div>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${
              selected.kind === "local"
                ? `<button class="btn btn-secondary btn-sm" data-action="open-project-os" data-id="${esc(selected.id)}">${uiIcon("external", 12)} Open Folder</button>
                   <button class="btn btn-secondary btn-sm" data-action="sync-project-env" data-id="${esc(selected.id)}">${uiIcon("refresh", 12)} Sync .env</button>`
                : ""
            }
            <button class="btn btn-secondary btn-sm" data-action="export-project-env" data-id="${esc(selected.id)}">${uiIcon("download", 12)} Export Linked .env</button>
            <button class="btn btn-primary btn-sm" data-action="edit-project" data-id="${esc(selected.id)}">${uiIcon("pencil", 12)} Manage Links</button>
          </div>
        </div>

        <div class="form-grid">
          <div class="form-field">
            <div class="form-label">Linked Databases (${linkedDbs.length})</div>
            <div class="file-list">
              ${
                linkedDbs.length
                  ? linkedDbs.map((d) => `<div class="file-row"><span class="file-row-left">${providerIcon(d.engine, 15)} ${esc(d.name)}</span><span class="file-row-size">${d.latency_ms}ms</span></div>`).join("")
                  : `<div class="file-row" style="color:var(--text-muted)">No linked databases</div>`
              }
            </div>
          </div>
          <div class="form-field">
            <div class="form-label">Linked API Keys (${linkedKeys.length})</div>
            <div class="file-list">
              ${
                linkedKeys.length
                  ? linkedKeys.map((k) => `<div class="file-row"><span class="file-row-left">${providerIcon(k.provider, 15)} ${esc(k.name)}</span><span class="file-row-size">${esc(k.key_preview)}</span></div>`).join("")
                  : `<div class="file-row" style="color:var(--text-muted)">No linked API keys</div>`
              }
            </div>
          </div>
        </div>

        <div>
          <div class="storage-toolbar">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0">
              ${subpath ? `<button class="btn btn-secondary btn-sm" data-action="storage-up" title="Go up one folder">↑ Up</button>` : ""}
              <div class="storage-crumbs">${crumbsHtml}</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
              <button class="btn btn-secondary btn-sm" data-action="new-storage-file">${uiIcon("plus", 11)} New File ${proBadge}</button>
              <button class="btn btn-secondary btn-sm" data-action="new-storage-folder">${uiIcon("folder", 11)} New Folder ${proBadge}</button>
              <button class="btn btn-secondary btn-sm" data-action="upload-storage-file">${uiIcon("upload", 11)} Upload ${proBadge}</button>
              <button class="btn-icon" data-action="storage-refresh" title="Refresh listing">${uiIcon("refresh", 13)}</button>
              <input type="file" id="storage-hidden-upload" style="display:none" />
            </div>
          </div>
          ${pf.note ? `<div style="font-size:11px;color:var(--text-muted);margin:6px 0">${esc(pf.note)}</div>` : ""}
          <div class="file-list">
            ${
              files.length
                ? files
                    .map((f) => {
                      const rp = f.rel_path || f.name;
                      return `<div class="file-row storage-item-row">
                        <button class="storage-item-open" data-action="${f.is_dir ? "open-storage-dir" : "open-storage-file"}" data-path="${esc(rp)}">
                          ${uiIcon(f.is_dir ? "folder" : "fileCode", 14)}
                          <span>${esc(f.name)}</span>
                        </button>
                        <div class="storage-item-meta">
                          <span class="file-row-size">${f.is_dir ? "Folder" : formatBytes(f.size)}</span>
                          ${
                            !f.is_dir
                              ? `<button class="btn-icon" data-action="open-storage-file" data-path="${esc(rp)}" title="Edit file (PRO+)">${uiIcon("pencil", 12)}</button>`
                              : ""
                          }
                          <button class="btn-icon" data-action="rename-storage-item" data-path="${esc(rp)}" title="Rename / move (PRO+)">${uiIcon("refresh", 12)}</button>
                          <button class="btn-icon" data-action="delete-storage-item" data-path="${esc(rp)}" data-is-dir="${f.is_dir ? "1" : "0"}" title="Delete (PRO+)">${uiIcon("trash", 12)}</button>
                        </div>
                      </div>`;
                    })
                    .join("")
                : `<div class="file-row" style="color:var(--text-muted)">Empty — use <strong>New File</strong>, <strong>New Folder</strong>, or <strong>Upload</strong> (PRO+) to add items.</div>`
            }
          </div>
        </div>

        ${editorHtml}
      </div>
    `;
  }

  return `
    <div class="view-header">
      <div>
        <div class="view-title">Projects &amp; Cloud Storage</div>
        <div class="view-subtitle">Browse and edit local directories &amp; cloud buckets (S3/R2 SigV4, Supabase, or E2EE synced workspace) — in-app IDE editor unlocked on <strong>PRO &amp; MAX</strong></div>
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-secondary" data-action="open-add-cloud">${uiIcon("cloud", 14)} Mount Cloud Storage</button>
        <button class="btn btn-primary" data-action="open-add-project">${uiIcon("plus", 14)} Link Local Folder</button>
      </div>
    </div>

    ${
      projects.length
        ? `<div class="chips-row">
            <button class="chip ${state.projectKindFilter === "All" ? "active" : ""}" data-action="filter-project-kind" data-kind="All">All (${projects.length})</button>
            <button class="chip ${state.projectKindFilter === "local" ? "active" : ""}" data-action="filter-project-kind" data-kind="local">Local Folders (${projects.filter((p) => p.kind === "local").length})</button>
            <button class="chip ${state.projectKindFilter === "cloud" ? "active" : ""}" data-action="filter-project-kind" data-kind="cloud">Cloud Storage (${projects.filter((p) => p.kind === "cloud").length})</button>
          </div>
          <div class="cards-grid">${cardsHtml}</div>
          ${explorerHtml}`
        : `<div class="table-card">
            <div class="empty-vault">
              <div class="empty-vault-icon">${uiIcon("folder", 22)}</div>
              <div class="empty-vault-title">No projects or cloud buckets linked yet</div>
              <div class="empty-vault-desc">Link local project folders with the native OS picker or mount AWS S3, Cloudflare R2, Google Cloud, Supabase, and Azure storage buckets — then browse, create, edit, upload, rename &amp; delete files directly in-app on PRO &amp; MAX.</div>
              <div class="empty-vault-actions">
                <button class="btn btn-primary" data-action="open-add-project">${uiIcon("plus", 13)} Link Local Folder</button>
                <button class="btn btn-secondary" data-action="open-add-cloud">${uiIcon("cloud", 13)} Mount Cloud Storage</button>
              </div>
            </div>
          </div>`
    }
  `;
}
