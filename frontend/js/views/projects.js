// DevFlow Studio — Projects & Cloud Storage Manager view

import { providerIcon, uiIcon } from "../icons.js";
import { esc, formatBytes, state } from "../state.js";

export function renderProjectsView() {
  const projects = state.data?.projects || [];
  const dbs = state.data?.databases || [];
  const keys = state.data?.api_keys || [];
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
              <button class="btn btn-secondary btn-sm" data-action="select-project-view" data-id="${esc(p.id)}">Inspect</button>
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
    const files = state.projectFiles?.entries || [];

    explorerHtml = `
      <div class="resource-card" style="margin-top:18px;gap:14px">
        <div class="view-header" style="margin-bottom:0">
          <div style="display:flex;align-items:center;gap:10px">
            ${selected.kind === "cloud" ? providerIcon(selected.provider, 22) : uiIcon("folderOpen", 20)}
            <div>
              <div class="view-title">${esc(selected.name)}</div>
              <div class="resource-card-meta">${esc(selected.path_or_bucket)}</div>
            </div>
          </div>
          <div style="display:flex;gap:8px">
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
          <div class="form-label" style="margin-bottom:6px">${selected.kind === "cloud" ? "Bucket Objects Preview" : "Directory Contents"}</div>
          ${state.projectFiles?.note ? `<div style="font-size:11px;color:var(--text-muted);margin-bottom:6px">${esc(state.projectFiles.note)}</div>` : ""}
          <div class="file-list">
            ${
              files.length
                ? files.slice(0, 14).map((f) => `<div class="file-row">
                    <span class="file-row-left">${uiIcon(f.is_dir ? "folder" : "file", 14)} ${esc(f.name)}</span>
                    <span class="file-row-size">${f.is_dir ? "Folder" : formatBytes(f.size)}</span>
                  </div>`).join("")
                : `<div class="file-row" style="color:var(--text-muted)">Directory is empty</div>`
            }
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="view-header">
      <div>
        <div class="view-title">Projects & Cloud Storage</div>
        <div class="view-subtitle">Organize local code directories, mount S3 / GCS / Supabase / Azure buckets, and export project .env files</div>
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
              <div class="empty-vault-desc">Link local project folders with the native OS picker or mount AWS S3, Google Cloud, Supabase, and Azure storage buckets — then attach your DBs and API keys to export project-scoped .env files.</div>
              <div class="empty-vault-actions">
                <button class="btn btn-primary" data-action="open-add-project">${uiIcon("plus", 13)} Link Local Folder</button>
                <button class="btn btn-secondary" data-action="open-add-cloud">${uiIcon("cloud", 13)} Mount Cloud Storage</button>
              </div>
            </div>
          </div>`
    }
  `;
}
