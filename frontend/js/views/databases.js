// DevFlow Studio — Databases Manager & interactive SQL Studio

import { providerIcon, uiIcon } from "../icons.js";
import { esc, state } from "../state.js";

export function renderDatabasesView() {
  const dbs = state.data?.databases || [];
  const engines = ["All", "postgres", "mongodb", "redis", "mysql", "sqlite"];
  const filtered =
    state.dbFilterEngine === "All"
      ? dbs
      : dbs.filter((d) => d.engine === state.dbFilterEngine);
  const selectedDb = dbs.find((d) => d.id === state.selectedDbId) || dbs[0] || null;

  const cardsHtml = filtered
    .map((d) => {
      const dotCls =
        d.health_label === "Healthy"
          ? "green"
          : d.health_label === "Degraded"
          ? "amber"
          : d.health_label === "Local"
          ? "green"
          : "gray";
      const isSel = selectedDb && selectedDb.id === d.id;
      const endpoint =
        d.engine === "sqlite"
          ? d.file_path || "local file"
          : `${d.host}:${d.port}/${d.db_name}`;
      return `
        <div class="resource-card ${isSel ? "selected" : ""}">
          <div class="resource-card-top">
            <div class="resource-card-head">
              ${providerIcon(d.engine, 22)}
              <div style="min-width:0">
                <div class="resource-card-name">${esc(d.name)}</div>
                <div class="resource-card-meta">${esc(endpoint)}</div>
              </div>
            </div>
            <span class="nav-status-dot ${dotCls}" title="${esc(d.health_label)}"></span>
          </div>
          <div class="resource-card-desc">${esc(d.notes || `${d.engine.toUpperCase()} database connection`)}</div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="env-badge ${esc(d.environment.toLowerCase())}">${esc(d.environment)}</span>
            <span class="tag-pill">${d.latency_ms}ms</span>
            <span class="tag-pill">${esc(d.metric_label)}</span>
          </div>
          <div class="resource-card-footer">
            <div style="display:flex;gap:6px">
              <button class="btn btn-secondary btn-sm" data-action="select-db" data-id="${esc(d.id)}">
                ${uiIcon("table", 12)} Open Studio
              </button>
              <button class="btn btn-secondary btn-sm" data-action="test-db" data-id="${esc(d.id)}">
                ${uiIcon("bolt", 11)} Ping
              </button>
            </div>
            <div style="display:flex;gap:2px">
              <button class="btn-icon" data-action="edit-db" data-id="${esc(d.id)}" title="Edit connection">${uiIcon("pencil", 13)}</button>
              <button class="btn-icon" data-action="delete-db" data-id="${esc(d.id)}" title="Remove database">${uiIcon("trash", 13)}</button>
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  // Studio section for selected DB
  let studioHtml = "";
  if (selectedDb) {
    const tables = state.dbTables || [];
    const tdata = state.tableData;
    const cols = tdata?.columns || [];
    const rows = tdata?.rows || [];

    studioHtml = `
      <div style="margin-top:20px">
        <div class="view-header">
          <div style="display:flex;align-items:center;gap:10px">
            ${providerIcon(selectedDb.engine, 22)}
            <div>
              <div class="view-title">Database Studio — ${esc(selectedDb.name)}</div>
              <div class="view-subtitle">
                ${state.dbMode === "live" ? "Live SQLite engine — edits & SQL persist directly to disk" : "Cached remote schema snapshot — SQL runs in-memory on preview rows"}
              </div>
            </div>
          </div>
          <div style="display:flex;gap:8px">
            ${
              state.selectedTable
                ? `<button class="btn btn-secondary btn-sm" data-action="open-add-row">${uiIcon("plus", 12)} Add Row</button>`
                : ""
            }
            <button class="btn btn-secondary btn-sm" data-action="open-popout-db" data-id="${esc(selectedDb.id)}" title="Open Database Studio in detached window">${uiIcon("external", 11)} Pop Out</button>
            <button class="btn btn-secondary btn-sm" data-action="test-db" data-id="${esc(selectedDb.id)}">${uiIcon("bolt", 11)} Test Connection</button>
          </div>
        </div>

        <div class="studio-shell">
          <div class="studio-sidebar">
            <div class="nav-section-title" style="padding-left:4px">TABLES (${tables.length})</div>
            ${
              tables.length
                ? tables
                    .map(
                      (t) => `<button class="nav-item ${state.selectedTable === t.name ? "active" : ""}" data-action="select-table" data-table="${esc(t.name)}">
                        <span class="nav-item-left">
                          <span class="nav-item-icon">${uiIcon("table", 13)}</span>
                          <span class="nav-item-label">${esc(t.name)}</span>
                        </span>
                        <span class="nav-item-count">${t.row_count}</span>
                      </button>`
                    )
                    .join("")
                : `<div style="font-size:11px;color:var(--text-muted);padding:8px 4px">No tables found.</div>`
            }
          </div>

          <div class="studio-main">
            <div>
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
                <span style="font-size:11px;font-weight:600;color:var(--text-secondary)">${uiIcon("terminal", 12)} SQL Query Console</span>
                <button class="btn btn-primary btn-sm" data-action="run-sql">${uiIcon("play", 10)} Run Query</button>
              </div>
              <textarea id="sql-editor" class="sql-editor" placeholder="SELECT * FROM users LIMIT 20;">${esc(state.sqlText)}</textarea>
              ${
                state.sqlError
                  ? `<div style="color:var(--red-text);font-size:11.5px;margin-top:6px">${esc(state.sqlError)}</div>`
                  : ""
              }
              ${
                state.sqlResult
                  ? `<div style="margin-top:8px">
                      <div style="font-size:11px;color:var(--green-text);margin-bottom:6px">${esc(state.sqlResult.message)}</div>
                      ${
                        state.sqlResult.columns?.length
                          ? `<div class="studio-table-wrap">
                              <table class="data-table">
                                <thead><tr>${state.sqlResult.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
                                <tbody>
                                  ${state.sqlResult.rows
                                    .map(
                                      (r) => `<tr>${state.sqlResult.columns.map((c) => `<td style="font-family:var(--font-mono);font-size:11px">${esc(r[c])}</td>`).join("")}</tr>`
                                    )
                                    .join("")}
                                </tbody>
                              </table>
                            </div>`
                          : ""
                      }
                    </div>`
                  : ""
              }
            </div>

            ${
              tdata
                ? `<div style="margin-top:6px">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
                      <span style="font-size:11.5px;font-weight:600;color:#eef2fa">Table: <code>${esc(tdata.table)}</code> (${tdata.total} rows)</span>
                      <input id="db-row-search" class="filter-input" style="width:190px;height:26px;padding-left:10px" placeholder="Search rows..." value="${esc(state.dbSearch)}" />
                    </div>
                    <div class="studio-table-wrap">
                      <table class="data-table">
                        <thead>
                          <tr>
                            ${cols.map((c) => `<th>${esc(c.name)} <span style="color:var(--text-subtle);font-weight:400">${esc(c.type)}</span></th>`).join("")}
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${
                            rows.length
                              ? rows
                                  .map((r) => {
                                    const pkVal = r[tdata.pk_column];
                                    return `<tr>
                                      ${cols.map((c) => `<td style="font-family:var(--font-mono);font-size:11px;max-width:180px;overflow:hidden;text-overflow:ellipsis">${esc(r[c.name])}</td>`).join("")}
                                      <td>
                                        <button class="btn-icon" data-action="edit-row" data-pk="${esc(pkVal)}" title="Edit row">${uiIcon("pencil", 12)}</button>
                                        <button class="btn-icon" data-action="delete-row" data-pk="${esc(pkVal)}" title="Delete row">${uiIcon("trash", 12)}</button>
                                      </td>
                                    </tr>`;
                                  })
                                  .join("")
                              : `<tr><td colspan="${cols.length + 1}" style="text-align:center;color:var(--text-muted)">No rows match filter</td></tr>`
                          }
                        </tbody>
                      </table>
                    </div>
                  </div>`
                : ""
            }
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="view-header">
      <div>
        <div class="view-title">Connected Databases & Studio</div>
        <div class="view-subtitle">Manage PostgreSQL, MongoDB, Redis, MySQL, and local SQLite connections in one workspace</div>
      </div>
      <button class="btn btn-primary" data-action="open-add-db">
        ${uiIcon("plus", 14)}
        <span>Connect Database</span>
      </button>
    </div>

    ${
      dbs.length
        ? `<div class="chips-row">
            ${engines
              .map(
                (e) => `<button class="chip ${state.dbFilterEngine === e ? "active" : ""}" data-action="filter-db-engine" data-engine="${esc(e)}">${e === "All" ? "All Engines" : esc(e.toUpperCase())}</button>`
              )
              .join("")}
          </div>
          <div class="cards-grid">${cardsHtml}</div>
          ${studioHtml}`
        : `<div class="table-card">
            <div class="empty-vault">
              <div class="empty-vault-icon">${uiIcon("database", 22)}</div>
              <div class="empty-vault-title">No databases connected yet</div>
              <div class="empty-vault-desc">Connect PostgreSQL, MongoDB, Redis, MySQL, or pick a local SQLite database file to inspect schemas, edit rows, ping latency, and run SQL queries.</div>
              <div class="empty-vault-actions">
                <button class="btn btn-primary" data-action="open-add-db">${uiIcon("plus", 13)} Connect Your First Database</button>
              </div>
            </div>
          </div>`
    }
  `;
}
