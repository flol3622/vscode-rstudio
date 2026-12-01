'use strict';
// Environment tab (extension side): feeds the webview with the global environment, answers its requests
// (str(), listing another environment, View, load/save workspace, import dataset, clear, memory) and
// polls the memory use of the R process.

const vscode = require('vscode');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const RESERVED = new Set(['if', 'else', 'repeat', 'while', 'function', 'for', 'next', 'break', 'TRUE', 'FALSE', 'NULL',
  'Inf', 'NaN', 'NA', 'NA_integer_', 'NA_real_', 'NA_character_', 'NA_complex_', 'in']);

/** Name usable in R code: backquoted when it is not syntactic. */
function rName(name) {
  const n = String(name);
  if (/^((([A-Za-z]|[.][._A-Za-z])[._A-Za-z0-9]*)|[.])$/.test(n) && !RESERVED.has(n)) {
    return n;
  }
  return '`' + n.replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`';
}

/** make.names-like variable name from a file name. */
function varName(file) {
  let base = path.basename(file).replace(/\.[^.]*$/, '');
  base = base.replace(/[^A-Za-z0-9._]/g, '.');
  if (!base || /^[0-9]/.test(base) || /^[.][0-9]/.test(base)) {
    base = 'X' + base;
  }
  return RESERVED.has(base) ? base + '.' : base;
}

/** R string literal for a path, with ~ for the home directory (like RStudio). */
function rPath(p, home) {
  const h = home || os.homedir();
  let s = p;
  if (h && (p === h || p.startsWith(h + path.sep))) {
    s = '~' + p.slice(h.length).split(path.sep).join('/');
  } else if (path.sep === '\\') {
    s = p.split(path.sep).join('/');
  }
  return JSON.stringify(s);
}

const IMPORTS = {
  text: { filters: { 'Text files': ['csv', 'tsv', 'txt', 'dat', 'tab'], 'All files': ['*'] }, lines: (v, f) => [`${v} <- read.csv(${f})`] },
  readr: { filters: { 'Text files': ['csv', 'tsv', 'txt', 'dat', 'tab'], 'All files': ['*'] }, lines: (v, f) => ['library(readr)', `${v} <- read_csv(${f})`] },
  excel: { filters: { 'Excel files': ['xls', 'xlsx', 'xlsm'], 'All files': ['*'] }, lines: (v, f) => ['library(readxl)', `${v} <- read_excel(${f})`] },
  spss: { filters: { 'SPSS files': ['sav', 'zsav', 'por'], 'All files': ['*'] }, lines: (v, f) => ['library(haven)', `${v} <- read_sav(${f})`] },
  sas: { filters: { 'SAS files': ['sas7bdat', 'xpt', 'sas7bcat'], 'All files': ['*'] }, lines: (v, f) => ['library(haven)', `${v} <- read_sas(${f})`] },
  stata: { filters: { 'Stata files': ['dta'], 'All files': ['*'] }, lines: (v, f) => ['library(haven)', `${v} <- read_dta(${f})`] },
};

function activate(ctx) {
  const rs = () => { try { return ctx.rState(); } catch (_) { return undefined; } };

  function defaultFolder() {
    const s = rs();
    if (s && s.wd) { return vscode.Uri.file(s.wd); }
    const f = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
    return f ? f.uri : vscode.Uri.file(os.homedir());
  }
  const home = () => (rs() && rs().home) || os.homedir();
  const run = (lines) => ctx.sendToConsole(Array.isArray(lines) ? lines.join('\n') : lines, true, false);

  // ---- feeding the webview -------------------------------------------------------------------
  const postEnv = () => ctx.post('env', { env: ctx.rEnv() || null });
  function postState() {
    const s = rs();
    ctx.post('state', { hasR: !!s, searchPath: (s && s.searchPath) || [], attached: (s && s.attached) || [], pid: s ? s.pid : null });
  }

  let lastMem;
  function pollMem() {
    const s = rs();
    if (!s || !s.pid || process.platform === 'win32') {
      if (lastMem !== null) { lastMem = null; ctx.post('mem', { kib: null }); }
      return;
    }
    execFile('ps', ['-o', 'rss=', '-p', String(s.pid)], { timeout: 3000 }, (err, out) => {
      const kib = err ? NaN : parseInt(String(out).trim(), 10);
      const v = Number.isFinite(kib) ? kib : null;
      if (v !== lastMem) { lastMem = v; ctx.post('mem', { kib: v }); }
    });
  }
  const timer = setInterval(() => { try { if (ctx.visible()) { pollMem(); } } catch (_) { /* ignore */ } }, 5000);
  ctx.context.subscriptions.push({ dispose: () => clearInterval(timer) });

  ctx.onReady(() => { postState(); postEnv(); lastMem = undefined; pollMem(); });
  ctx.onREnv(() => postEnv());
  ctx.onRState(() => { postState(); pollMem(); });

  // ---- requests ------------------------------------------------------------------------------
  /** Objects of an environment; the global one falls back to the last listing when R is busy. */
  ctx.on('envList', async (m) => {
    const env = (m && m.env) || '.GlobalEnv';
    try {
      return await ctx.rpc('env', { env });
    } catch (err) {
      if (env === '.GlobalEnv' && ctx.rEnv()) { return ctx.rEnv(); }
      throw new Error(rs() ? 'R is busy' : 'No R session');
    }
  });

  ctx.on('str', async (m) => {
    try {
      return await ctx.rpc('str', { name: m.name, env: m.env || '.GlobalEnv' });
    } catch (err) {
      throw new Error('R is busy');
    }
  });

  ctx.on('view', (m) => {
    if (m && m.name) { return run('View(' + rName(m.name) + ')'); }
  });

  ctx.on('load', async () => {
    const uris = await vscode.window.showOpenDialog({
      defaultUri: defaultFolder(), canSelectMany: false, title: 'Load Workspace',
      filters: { 'R workspace': ['RData', 'rda', 'Rdata', 'rdata'], 'All files': ['*'] },
    });
    if (uris && uris[0]) { await run('load(' + rPath(uris[0].fsPath, home()) + ')'); }
  });

  ctx.on('save', async () => {
    const def = vscode.Uri.joinPath(defaultFolder(), '.RData');
    const uri = await vscode.window.showSaveDialog({
      defaultUri: def, title: 'Save Workspace As', filters: { 'R workspace': ['RData'], 'All files': ['*'] },
    });
    if (uri) { await run('save.image(' + rPath(uri.fsPath, home()) + ')'); }
  });

  ctx.on('import', async (m) => {
    const spec = IMPORTS[m && m.kind];
    if (!spec) { return; }
    // RStudio's own dialogs (features/dataio.js); the plain file picker below is the fallback.
    try {
      await vscode.commands.executeCommand('rstudio.importDataset', { kind: m.kind === 'text' ? 'base' : m.kind });
      return;
    } catch (_) { /* command missing: fall back */ }
    const uris = await vscode.window.showOpenDialog({
      defaultUri: defaultFolder(), canSelectMany: false, title: 'Import Dataset', filters: spec.filters,
    });
    if (!uris || !uris[0]) { return; }
    const v = varName(uris[0].fsPath);
    await run(spec.lines(v, rPath(uris[0].fsPath, home())).concat('View(' + v + ')'));
  });

  ctx.on('clear', async (m) => {
    const names = m && Array.isArray(m.names) ? m.names.filter((n) => typeof n === 'string') : [];
    if (names.length) {
      const ok = await ctx.confirm('Are you sure you want to remove the ' + names.length + ' selected object' + (names.length > 1 ? 's' : '') + ' from the environment?', 'Yes');
      if (ok) { await run('rm(' + names.map(rName).join(', ') + ')'); }
      return;
    }
    const ok = await ctx.confirm('Are you sure you want to remove all objects from the environment?', 'Yes', 'Yes, Include Hidden Objects');
    if (ok === 'Yes') { await run('rm(list = ls())'); }
    else if (ok) { await run('rm(list = ls(all.names = TRUE))'); }
  });

  ctx.on('memoryAction', async (m) => {
    if (m && m.kind === 'free') { await run('invisible(gc())'); }
    else { await run('gc()'); }
    setTimeout(pollMem, 1000);
  });

  ctx.context.subscriptions.push(vscode.commands.registerCommand('rstudio.environment.refresh', () => {
    try { postState(); postEnv(); ctx.post('refresh', {}); } catch (_) { /* ignore */ }
  }));
}

module.exports = { activate, rName, varName, rPath };
