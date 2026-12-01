'use strict';
// Connections tab (extension side). The R side (R/features/connections.R) implements RStudio's Connections
// Contract and reports the open connections ("connections" events); this module merges them with the connection
// history (kept across sessions in globalState, like RStudio), answers the object browser through rpc, opens
// previews in a data viewer tab, runs connect code and builds RStudio's "New Connection" list.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { rscriptJson } = require('../rutil');

const fsp = fs.promises;
const HISTORY_KEY = 'rstudio.connections.history';
const HISTORY_MAX = 40;
const PREVIEW_LIMIT = 1000;
const home = os.homedir();

const MIME = { '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon' };

const keyOf = (type, host) => String(type) + '\r' + String(host);
const tilde = (p) => (p === home ? '~' : p && p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p);
const errMsg = (e) => (e && e.message ? e.message : String(e));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Prints .libPaths() as a JSON array between the markers (no jsonlite needed).
const LIBPATHS_CODE = String.raw`cat("<<<RSM>>>[", paste0('"', gsub(intToUtf8(92), "/", .libPaths(), fixed = TRUE), '"', collapse = ","), "]<<<RSM>>>", sep = "")`;
// ODBC drivers known to odbc (a separate R process, never the user's console).
const ODBC_DRIVERS_CODE = String.raw`local({ d <- tryCatch(unique(as.character(odbc::odbcListDrivers()$name)), error = function(e) character()); d <- d[!is.na(d) & nzchar(d)]; q <- function(s) paste0('"', gsub('"', '\\"', gsub(intToUtf8(92), intToUtf8(c(92, 92)), s, fixed = TRUE), fixed = TRUE), '"'); cat("<<<RSM>>>[", paste(vapply(d, q, ""), collapse = ","), "]<<<RSM>>>", sep = "") })`;

/** Parse a DCF file into records (blank-line separated "Field: value" blocks). */
function parseDcf(text) {
  const recs = [];
  let cur = null;
  let field = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) { if (cur) { recs.push(cur); } cur = null; field = null; continue; }
    if (/^\s/.test(line) && cur && field) { cur[field] += '\n' + line.trim(); continue; }
    const m = /^([^:\s]+):\s*(.*)$/.exec(line);
    if (m) { cur = cur || {}; field = m[1]; cur[field] = m[2].trim(); }
  }
  if (cur) { recs.push(cur); }
  return recs;
}

/** Snippet fields: ${1:Label=Default} -> [{ n, label, def }] (first occurrence of each number). */
function snippetFields(template) {
  const out = [];
  const seen = new Set();
  const re = /\$\{(\d+):([^}=]*)(?:=([^}]*))?\}/g;
  let m;
  while ((m = re.exec(template))) {
    if (seen.has(m[1])) { continue; }
    seen.add(m[1]);
    out.push({ n: m[1], label: m[2].trim() || 'Value', def: m[3] == null ? '' : m[3] });
  }
  return out;
}

async function exists(p) {
  try { await fsp.access(p); return true; } catch (_) { return false; }
}

function activate(ctx) {
  const gs = ctx.context.globalState;
  let open = []; // connections reported by R: { key, type, host, displayName, icon, connectCode, types, actions, auto }
  let lastPid;
  let history = [];
  try { history = (gs.get(HISTORY_KEY) || []).filter((h) => h && h.type != null && h.host != null); } catch (_) { history = []; }
  const iconCache = new Map(); // path -> data: URI ('' when unreadable)
  let driversCache; // { at, items }
  let libPathsPromise;

  // ---- icons --------------------------------------------------------------------------------------
  async function iconUri(p) {
    if (!p || typeof p !== 'string') { return null; }
    if (/^data:/.test(p)) { return p; }
    if (iconCache.has(p)) { return iconCache.get(p) || null; }
    let uri = '';
    try {
      const mime = MIME[path.extname(p).toLowerCase()];
      const st = await fsp.stat(p);
      if (mime && st.isFile() && st.size < 512 * 1024) {
        uri = 'data:' + mime + ';base64,' + (await fsp.readFile(p)).toString('base64');
      }
    } catch (_) { uri = ''; }
    iconCache.set(p, uri);
    return uri || null;
  }
  async function typesWithIcons(types) {
    if (!types || typeof types !== 'object' || Array.isArray(types)) { return {}; }
    const out = {};
    for (const [name, t] of Object.entries(types)) {
      const def = t && typeof t === 'object' ? t : {};
      out[name] = {
        icon: await iconUri(def.icon),
        contains: def.contains === 'data' ? 'data' : def.contains && typeof def.contains === 'object' && !Array.isArray(def.contains) ? await typesWithIcons(def.contains) : null,
      };
    }
    return out;
  }

  // ---- state for the webview ------------------------------------------------------------------------
  async function snapshot() {
    const items = [];
    const openKeys = new Set();
    for (const c of open) {
      openKeys.add(c.key);
      const h = history.find((x) => keyOf(x.type, x.host) === c.key);
      items.push({
        key: c.key, type: c.type, host: c.host, displayName: c.displayName || c.host, connectCode: c.connectCode || '',
        icon: await iconUri(c.icon), open: true, auto: !!c.auto, last: h ? h.last : Date.now(),
        types: await typesWithIcons(c.types),
        actions: await Promise.all((c.actions || []).map(async (a) => ({ name: a.name, icon: await iconUri(a.icon) }))),
      });
    }
    for (const h of history) {
      const key = keyOf(h.type, h.host);
      if (openKeys.has(key)) { continue; }
      items.push({ key, type: h.type, host: h.host, displayName: h.displayName || h.host, connectCode: h.connectCode || '',
        icon: await iconUri(h.icon), open: false, last: h.last || 0, types: {}, actions: [] });
    }
    return { items, hasR: !!(ctx.rState() && ctx.rState().helpPort) };
  }
  let postSeq = 0;
  async function postState(extra) {
    const seq = ++postSeq;
    const s = await snapshot();
    if (seq !== postSeq) { return; } // a newer state is on its way
    ctx.post('state', Object.assign(s, extra || {}));
  }

  async function saveHistory() {
    history.sort((a, b) => (b.last || 0) - (a.last || 0));
    history = history.slice(0, HISTORY_MAX);
    try { await gs.update(HISTORY_KEY, history); } catch (_) { /* storage unavailable */ }
  }

  function remember(c) {
    if (!c || !c.connectCode) { return; }
    const key = keyOf(c.type, c.host);
    const i = history.findIndex((x) => keyOf(x.type, x.host) === key);
    const entry = { type: c.type, host: c.host, displayName: c.displayName || c.host, connectCode: c.connectCode, icon: c.icon || null, last: Date.now() };
    if (i >= 0) { history.splice(i, 1); }
    history.unshift(entry);
  }

  // ---- events from R ----------------------------------------------------------------------------------
  ctx.onREvent('connections', async (ev) => {
    try {
      const list = Array.isArray(ev.connections) ? ev.connections : [];
      lastPid = ev.pid || lastPid;
      open = list.map((c) => Object.assign({}, c, { key: keyOf(c.type, c.host) }));
      let changed = false;
      for (const c of open) {
        const known = history.find((x) => keyOf(x.type, x.host) === c.key);
        if (c.key === ev.opened || !known) { remember(c); changed = true; }
      }
      if (changed) { await saveHistory(); }
      await postState(ev.opened ? { reveal: ev.opened } : ev.closed ? { closed: ev.closed } : undefined);
      if (ev.opened) { ctx.select(); }
    } catch (e) { console.warn('[rstudio-mode] connections: ' + errMsg(e)); }
  });
  ctx.onREvent('connections.updated', (ev) => { try { ctx.post('updated', { key: ev.key, hint: ev.hint }); } catch (_) { /* ignore */ } });

  // A new R session (or the console closed) has no open connection.
  ctx.onRState((s) => {
    try {
      if (s && s.pid && lastPid && s.pid !== lastPid && open.length) { open = []; postState(); }
      if (s && s.pid) { lastPid = s.pid; }
    } catch (_) { /* ignore */ }
  });
  ctx.context.subscriptions.push(vscode.window.onDidCloseTerminal(() => {
    try {
      const rt = ctx.shared && typeof ctx.shared.rTerminals === 'function' ? ctx.shared.rTerminals() : [];
      if (!rt.length && open.length) { open = []; postState(); }
    } catch (_) { /* ignore */ }
  }));

  ctx.onReady(() => { postState(); });

  // ---- helpers ------------------------------------------------------------------------------------------
  const find = (key) => open.find((c) => c.key === key) || null;
  const findAny = (key) => find(key) || history.find((h) => keyOf(h.type, h.host) === key) || null;

  function pathParams(c, objPath) {
    const p = { type: c.type, host: c.host };
    (Array.isArray(objPath) ? objPath : []).forEach((o, i) => { p['p' + (i + 1)] = String(o.type) + '\t' + String(o.name); });
    return p;
  }

  async function rpc(cmd, params, timeout) {
    try {
      return await ctx.rpc(cmd, params, timeout);
    } catch (e) {
      const m = errMsg(e);
      if (/No R session/i.test(m)) { throw new Error('R is not running.'); }
      if (/abort|timeout|fetch failed/i.test(m)) { throw new Error('R is busy. Try again when the console is idle.'); }
      throw e;
    }
  }

  async function runCode(code, where) {
    if (!code) { return; }
    if (where === 'clipboard') {
      await vscode.env.clipboard.writeText(code);
      vscode.window.setStatusBarMessage('Connection code copied to the clipboard', 3000);
    } else if (where === 'script' || where === 'notebook') {
      const content = where === 'notebook'
        ? '---\ntitle: "R Notebook"\noutput: html_notebook\n---\n\n```{r setup, include=FALSE}\n' + code + '\n```\n\n'
        : code + '\n';
      const doc = await vscode.workspace.openTextDocument({ language: where === 'notebook' ? 'rmd' : 'r', content });
      await vscode.window.showTextDocument(doc, { preview: false });
    } else {
      await ctx.sendToConsole(code, true, false);
    }
  }

  async function libPaths() {
    const s = ctx.rState();
    if (s && Array.isArray(s.libPaths) && s.libPaths.length) { return s.libPaths; }
    if (!libPathsPromise) {
      libPathsPromise = rscriptJson(LIBPATHS_CODE).then((v) => { if (!Array.isArray(v)) { throw new Error('bad output'); } return v; })
        .catch((e) => { libPathsPromise = undefined; throw e; });
    }
    return libPathsPromise;
  }

  // ---- RStudio's "New Connection" list -----------------------------------------------------------------
  async function drivers(force) {
    if (!force && driversCache && Date.now() - driversCache.at < 60000) { return driversCache.items; }
    const libs = await libPaths();
    const pkgDir = async (pkg) => {
      for (const l of libs) { if (await exists(path.join(l, pkg, 'DESCRIPTION'))) { return path.join(l, pkg); } }
      return null;
    };
    const items = [];
    // Packages that ship rstudio/connections.dcf snippets (sparklyr, bigrquery, ...).
    const seenPkg = new Set();
    for (const lib of libs) {
      let names = [];
      try { names = await fsp.readdir(lib); } catch (_) { names = []; }
      await Promise.all(names.map(async (pkg) => {
        if (seenPkg.has(pkg)) { return; }
        const dcf = path.join(lib, pkg, 'rstudio', 'connections.dcf');
        let text;
        try { text = await fsp.readFile(dcf, 'utf8'); } catch (_) { return; }
        seenPkg.add(pkg);
        for (const rec of parseDcf(text)) {
          if (!rec.Name) { continue; }
          const dir = path.join(lib, pkg, 'rstudio', 'connections');
          let template;
          try { template = await fsp.readFile(path.join(dir, rec.Name + '.R'), 'utf8'); } catch (_) { continue; } // Shiny-only entries
          const iconPath = rec.Icon ? path.join(lib, pkg, rec.Icon) : path.join(dir, rec.Name + '.png');
          items.push({ id: pkg + '::' + rec.Name, name: rec.Name, pkg, help: rec.HelpUrl || '', icon: await iconUri(iconPath),
            template: template.replace(/\s+$/, ''), fields: snippetFields(template) });
        }
      }));
    }
    const odbcDir = await pkgDir('odbc');
    if (odbcDir) {
      let names = [];
      try { names = await rscriptJson(ODBC_DRIVERS_CODE); } catch (_) { names = []; }
      for (const d of Array.isArray(names) ? names : []) {
        const template = 'library(DBI)\ncon <- dbConnect(odbc::odbc(), .connection_string = "Driver={' + String(d).replace(/["\\]/g, '') + '};${1:Parameters=}", timeout = 10)';
        items.push({ id: 'odbc::' + d, name: d, pkg: 'odbc', kind: 'odbc', help: 'https://solutions.posit.co/connections/db/r-packages/odbc/',
          icon: null, template, fields: [{ n: '1', label: 'Parameters', def: '', multiline: true }] });
      }
    }
    if (await pkgDir('RSQLite')) {
      const template = 'library(DBI)\ncon <- dbConnect(RSQLite::SQLite(), "${1:Database=:memory:}")';
      items.push({ id: 'RSQLite', name: 'SQLite (RSQLite)', pkg: 'RSQLite', kind: 'sqlite', help: 'https://rsqlite.r-dbi.org/', icon: null,
        template, fields: [{ n: '1', label: 'Database', def: ':memory:', browse: true }] });
    }
    if (await pkgDir('duckdb')) {
      const template = 'library(DBI)\ncon <- dbConnect(duckdb::duckdb(), dbdir = "${1:Database=:memory:}")';
      items.push({ id: 'duckdb', name: 'DuckDB (duckdb)', pkg: 'duckdb', kind: 'duckdb', help: 'https://r.duckdb.org/', icon: null,
        template, fields: [{ n: '1', label: 'Database', def: ':memory:', browse: true }] });
    }
    items.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    driversCache = { at: Date.now(), items };
    return items;
  }

  // ---- data preview (RStudio opens it in a data viewer tab) ---------------------------------------------
  const previews = new Map(); // title -> panel
  function previewHtml(title, data) {
    const cols = Array.isArray(data.columns) ? data.columns : [];
    const n = data.rows || 0;
    const head = '<tr><th class="rn"></th>' + cols.map((c) => '<th title="' + esc(c.name + ' (' + c.type + ')') + '"><div class="cn">' + esc(c.name) + '</div><div class="ct">' + esc(c.type) + '</div></th>').join('') + '</tr>';
    const numeric = cols.map((c) => /^(numeric|integer|double|integer64|difftime)$/.test(c.type));
    let body = '';
    for (let i = 0; i < n; i++) {
      body += '<tr><td class="rn">' + (i + 1) + '</td>' + cols.map((c, j) => {
        const v = Array.isArray(c.values) ? c.values[i] : null;
        return v == null ? '<td class="na' + (numeric[j] ? ' num' : '') + '">NA</td>' : '<td' + (numeric[j] ? ' class="num"' : '') + '>' + esc(v) + '</td>';
      }).join('') + '</tr>';
    }
    const status = n ? 'Showing 1 to ' + n + ' of ' + n + ' entries, ' + cols.length + ' total column' + (cols.length === 1 ? '' : 's') + (n >= (data.limit || PREVIEW_LIMIT) ? ' (preview limited to the first ' + (data.limit || PREVIEW_LIMIT) + ' rows)' : '') : 'No data available in table';
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
html,body{margin:0;height:100%;background:#fff;color:#333;font:12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.wrap{position:absolute;inset:0 0 24px 0;overflow:auto}
table{border-collapse:separate;border-spacing:0}
th{position:sticky;top:0;z-index:2;background:#f2f4f6;border-right:1px solid #d7dbdf;border-bottom:1px solid #c9ced3;padding:3px 8px;text-align:left;font-weight:600;white-space:nowrap;vertical-align:top}
th .ct{font-weight:normal;color:#888;font-size:11px}
td{border-right:1px solid #eceef0;border-bottom:1px solid #eceef0;padding:2px 8px;height:18px;white-space:nowrap;max-width:420px;overflow:hidden;text-overflow:ellipsis}
td.num{text-align:right;font-variant-numeric:tabular-nums}
td.na{color:#999;font-style:italic}
.rn{position:sticky;left:0;z-index:1;background:#f7f8f9;color:#888;text-align:right;min-width:28px}
th.rn{z-index:3}
tr:hover td{background:#eef4fb}
tr:hover td.rn{background:#e8edf2}
.status{position:absolute;left:0;right:0;bottom:0;height:24px;line-height:24px;padding:0 8px;border-top:1px solid #d7dbdf;background:#f7f8fa;color:#555;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style><title>${esc(title)}</title></head><body>
<div class="wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>
<div class="status">${esc(status)}</div>
</body></html>`;
  }
  function showPreview(title, data) {
    let panel = previews.get(title);
    if (panel) {
      try { panel.reveal(vscode.ViewColumn.Active, false); } catch (_) { panel = undefined; }
    }
    if (!panel) {
      panel = vscode.window.createWebviewPanel('rstudio.connectionPreview', title, vscode.ViewColumn.Active, { enableScripts: false, enableFindWidget: true, retainContextWhenHidden: true });
      try { panel.iconPath = vscode.Uri.joinPath(ctx.context.extensionUri, 'images', 'tools.svg'); } catch (_) { /* no icon */ }
      previews.set(title, panel);
      panel.onDidDispose(() => previews.delete(title));
    }
    panel.webview.html = previewHtml(title, data);
  }

  // ---- messages from the webview -------------------------------------------------------------------------
  const on = (type, fn, quiet) => ctx.on(type, async (m) => {
    try { return await fn(m || {}); } catch (e) {
      if (quiet) { throw e; }
      vscode.window.showErrorMessage('Connections: ' + errMsg(e));
      return undefined;
    }
  });

  on('load', () => postState());
  on('refresh', async () => {
    if (ctx.rState() && ctx.rState().helpPort) {
      try {
        const r = await rpc('conn_list', {});
        open = (r.connections || []).map((c) => Object.assign({}, c, { key: keyOf(c.type, c.host) }));
      } catch (_) { /* R busy: keep what we have */ }
    }
    await postState();
    return true;
  });
  // object browser (errors go back to the tree, which shows them inline)
  on('objects', async (m) => {
    const c = find(m.key);
    if (!c) { throw new Error('The connection is not open.'); }
    return rpc('conn_objects', pathParams(c, m.path), 30000);
  }, true);
  on('columns', async (m) => {
    const c = find(m.key);
    if (!c) { throw new Error('The connection is not open.'); }
    return rpc('conn_columns', pathParams(c, m.path), 30000);
  }, true);
  on('preview', async (m) => {
    const c = find(m.key);
    if (!c) { throw new Error('The connection is not open.'); }
    const objPath = Array.isArray(m.path) ? m.path : [];
    const data = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Previewing ' + (objPath.length ? objPath[objPath.length - 1].name : '') },
      () => rpc('conn_preview', Object.assign(pathParams(c, objPath), { limit: PREVIEW_LIMIT }), 60000));
    showPreview(objPath.length ? objPath[objPath.length - 1].name : c.displayName, data);
  });
  on('connect', async (m) => {
    const c = findAny(m.key);
    if (!c || !c.connectCode) { throw new Error('No connection code is known for this connection.'); }
    if (!find(m.key)) {
      const h = history.find((x) => keyOf(x.type, x.host) === m.key);
      if (h) { h.last = Date.now(); await saveHistory(); }
    }
    await runCode(c.connectCode, m.where || 'console');
  });
  on('disconnect', async (m) => {
    const c = find(m.key);
    if (!c) { await postState(); return; }
    await rpc('conn_disconnect', { type: c.type, host: c.host }, 30000);
  });
  on('action', async (m) => {
    const c = find(m.key);
    if (!c) { throw new Error('The connection is not open.'); }
    await rpc('conn_action', { type: c.type, host: c.host, name: String(m.name || '') }, 30000);
  });
  on('remove', async (m) => {
    if (find(m.key)) { return; }
    const c = findAny(m.key);
    if (!c) { return; }
    const ans = await ctx.confirm('Are you sure you want to remove the connection "' + (c.displayName || c.host) + '" from the connection history?', 'Remove');
    if (ans !== 'Remove') { return; }
    history = history.filter((x) => keyOf(x.type, x.host) !== m.key);
    await saveHistory();
    await postState();
  });
  on('copy', async (m) => { if (m.text) { await vscode.env.clipboard.writeText(String(m.text)); } });
  on('drivers', async (m) => drivers(!!m.force), true);
  on('newConnection', async (m) => runCode(String(m.code || '').trim(), m.where || 'console'));
  on('browse', async (m) => {
    const sel = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany: false, openLabel: 'Select',
      title: m.title || 'Choose Database File', defaultUri: (vscode.workspace.workspaceFolders || [])[0] && vscode.workspace.workspaceFolders[0].uri });
    return sel && sel[0] ? tilde(sel[0].fsPath) : undefined;
  });
  on('help', async (m) => {
    if (typeof m.url === 'string' && /^https?:\/\//i.test(m.url)) { await vscode.env.openExternal(vscode.Uri.parse(m.url)); }
  });

  // ---- commands ------------------------------------------------------------------------------------------
  const reg = (id, fn) => ctx.context.subscriptions.push(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (e) { vscode.window.showErrorMessage('Connections: ' + errMsg(e)); return undefined; }
  }));
  reg('rstudio.connections.new', async () => { ctx.select(); ctx.post('newConnection', {}); });
  reg('rstudio.connections.refresh', async () => { ctx.post('refreshTree', {}); });
}

module.exports = { activate, parseDcf, snippetFields };
