'use strict';
// RStudio "Addins ▾": addins installed by R packages (<lib>/<pkg>/rstudio/addins.dcf).
// Quick pick grouped by package with a search box; "Browse Addins…" lists all with their descriptions.
// Running an addin sends  pkg::Binding()  to the console (the R extension emulates rstudioapi, so most addins work).

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { rscriptJson } = require('../rutil');

const exec = (c, ...a) => vscode.commands.executeCommand(c, ...a);

/** Parse a DCF text into an array of records (key: value, continuation lines start with whitespace). */
function parseDcf(text) {
  const records = [];
  let cur = null;
  let key = null;
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    if (/^\s*$/.test(raw)) { if (cur) { records.push(cur); } cur = null; key = null; continue; }
    if (/^#/.test(raw)) { continue; }
    const m = /^([A-Za-z][\w.-]*):\s?(.*)$/.exec(raw);
    if (m && !/^\s/.test(raw)) {
      cur = cur || {};
      key = m[1];
      cur[key] = m[2].trim();
    } else if (cur && key) {
      cur[key] = (cur[key] + ' ' + raw.trim()).trim();
    }
  }
  if (cur) { records.push(cur); }
  return records;
}

/** Binding = function name; may already be qualified (pkg::fun). */
function addinCall(pkg, binding) {
  const b = String(binding || '').trim();
  if (!b) { return ''; }
  if (/^[A-Za-z][\w.]*:::?/.test(b)) { return b + '()'; }
  return (/^[A-Za-z.][\w.]*$/.test(b) ? pkg + '::' + b : pkg + ':::`' + b + '`') + '()';
}

/** Scan library directories. Returns [{ pkg, name, description, binding, interactive, call }] */
function scanLibs(libs) {
  const out = [];
  const seen = new Set();
  for (const lib of libs) {
    let pkgs = [];
    try { pkgs = fs.readdirSync(lib); } catch (e) { continue; }
    for (const pkg of pkgs) {
      if (seen.has(pkg)) { continue; } // masked by an earlier library, as R does
      const dcf = path.join(lib, pkg, 'rstudio', 'addins.dcf');
      let text;
      try { text = fs.readFileSync(dcf, 'utf8'); } catch (e) { continue; }
      seen.add(pkg);
      for (const r of parseDcf(text)) {
        if (!r.Name || !r.Binding) { continue; }
        out.push({
          pkg, name: r.Name, description: r.Description || '', binding: r.Binding,
          interactive: /^(true|yes|1)$/i.test(r.Interactive || ''), call: addinCall(pkg, r.Binding),
        });
      }
    }
  }
  out.sort((a, b) => a.pkg.localeCompare(b.pkg) || a.name.localeCompare(b.name));
  return out;
}

function activate(context, api) {
  let cache; // { libs: string, addins }
  async function libPaths() {
    try {
      const st = api.panes && api.panes.rState && api.panes.rState();
      if (st && Array.isArray(st.libPaths) && st.libPaths.length) { return st.libPaths; }
    } catch (e) { /* fall through */ }
    try {
      const libs = await rscriptJson('cat("<<<RSM>>>", paste0("[", paste0("\\"", gsub(intToUtf8(92), "/", .libPaths(), fixed = TRUE), "\\"", collapse = ","), "]"), "<<<RSM>>>", sep = "")');
      if (Array.isArray(libs)) { return libs; }
    } catch (e) { /* ignore */ }
    return [];
  }
  async function load() {
    const libs = await libPaths();
    const key = libs.join('\n');
    if (!cache || cache.libs !== key || Date.now() - cache.at > 60000) {
      cache = { libs: key, at: Date.now(), addins: scanLibs(libs) };
    }
    return cache.addins;
  }

  async function run(a) {
    if (!a.call) { return; }
    await api.sendToConsole(a.call, true, false);
  }

  const items = (list, grouped) => {
    const out = [];
    let last;
    for (const a of list) {
      if (grouped && a.pkg !== last) { out.push({ label: a.pkg, kind: vscode.QuickPickItemKind.Separator }); last = a.pkg; }
      out.push({
        label: a.name,
        description: grouped ? '' : a.pkg,
        detail: a.description || undefined,
        addin: a,
      });
    }
    return out;
  };

  const choose = async (browse) => {
    const list = await load();
    if (!list.length) {
      vscode.window.showInformationMessage('No addins found: none of the installed R packages provides rstudio/addins.dcf.');
      return;
    }
    const pick = await vscode.window.showQuickPick(items(list, !browse), {
      title: browse ? 'Browse Addins' : 'Addins',
      placeHolder: browse ? 'Search all addins' : 'Search addins (grouped by package)',
      matchOnDescription: true, matchOnDetail: true,
    });
    if (pick && pick.addin) { await run(pick.addin); }
  };

  const guarded = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, async (...a) => {
    try { await fn(...a); } catch (err) {
      console.warn('[rstudio-mode] ' + id + ': ' + (err && err.message ? err.message : err));
      vscode.window.showWarningMessage('Addins: ' + (err && err.message ? err.message : err));
    }
  }));
  guarded('rstudio.addins', () => choose(false));
  guarded('rstudio.addins.browse', () => choose(true));
  guarded('rstudio.addins.run', async (arg) => {
    // arg: "pkg::Binding" call, or { package, binding }
    const call = typeof arg === 'string' ? arg : arg && arg.package && arg.binding ? addinCall(arg.package, arg.binding) : '';
    if (call) { await api.sendToConsole(call.endsWith(')') ? call : call + '()', true, false); }
  });
}

module.exports = { activate, parseDcf, scanLibs, addinCall };
