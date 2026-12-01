'use strict';
// Packages tab (extension side): scans the R library directories for DESCRIPTION files (no R process needed once
// the library paths are known), groups them like RStudio and runs library()/detach()/install/update/remove in the console.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { rscriptJson } = require('../rutil');

const fsp = fs.promises;
const home = os.homedir();
const q = (s) => JSON.stringify(String(s)); // R string literal
const FIELDS = ['Package', 'Version', 'Title', 'URL', 'BugReports'];

// Prints .libPaths() as a JSON array between the markers (no jsonlite needed).
const LIBPATHS_CODE = String.raw`cat("<<<RSM>>>[", paste0('"', gsub(intToUtf8(92), "/", .libPaths(), fixed = TRUE), '"', collapse = ","), "]<<<RSM>>>", sep = "")`;

function tilde(p) {
  if (p === home) { return '~'; }
  return p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p;
}

/** Parse the wanted fields of a DCF file ("Field: value", continuation lines start with whitespace). */
function parseDescription(text) {
  const out = {};
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s/.test(line)) {
      if (cur) { out[cur] += ' ' + line.trim(); }
      continue;
    }
    const m = /^([^:\s]+):\s*(.*)$/.exec(line);
    cur = m && FIELDS.includes(m[1]) ? m[1] : null;
    if (cur) { out[cur] = m[2].trim(); }
  }
  return out;
}

/** Scan one library directory -> [{ n, v, t, u }] (sorted by name). */
async function scanLib(lib) {
  const items = await fsp.readdir(lib, { withFileTypes: true });
  const dirs = items.filter((d) => d.isDirectory() || d.isSymbolicLink());
  const out = [];
  const queue = dirs.slice();
  // A small worker pool keeps the number of open files bounded.
  const worker = async () => {
    for (let d = queue.pop(); d; d = queue.pop()) {
      try {
        const f = parseDescription(await fsp.readFile(path.join(lib, d.name, 'DESCRIPTION'), 'utf8'));
        if (f.Package) {
          out.push({ n: f.Package, v: f.Version || '', t: f.Title || '', u: pickUrl(f.URL) });
        }
      } catch (_) { /* not a package */ }
    }
  };
  await Promise.all(Array.from({ length: 32 }, worker));
  return out.sort((a, b) => a.n.localeCompare(b.n, undefined, { sensitivity: 'base' }));
}

/** First http(s) URL of a DESCRIPTION URL field (comma/whitespace separated). */
function pickUrl(u) {
  return (u || '').split(/[,\s]+/).find((s) => /^https?:\/\//i.test(s)) || '';
}

function activate(ctx) {
  const cache = new Map(); // lib -> { mtime, pkgs }
  let libPathsPromise;
  let lastSig = '';
  let lastAttachedSig = '';
  let last = { libs: [], loading: true };
  let scanning;
  let rescanAgain = false;
  let lastScan = 0;

  const send = (code) => ctx.sendToConsole(code, true, false);

  async function libPaths() {
    const s = ctx.rState();
    if (s && Array.isArray(s.libPaths) && s.libPaths.length) { return s.libPaths; }
    if (!libPathsPromise) {
      libPathsPromise = rscriptJson(LIBPATHS_CODE).then((v) => { if (!Array.isArray(v)) { throw new Error('bad output'); } return v; })
        .catch((e) => { libPathsPromise = undefined; throw e; });
    }
    return libPathsPromise;
  }

  function label(lib, i, all) {
    if (lib === home || lib.startsWith(home + path.sep)) { return 'User Library'; }
    return i === all.length - 1 ? 'System Library' : 'Site Library';
  }

  async function scan(force) {
    if (scanning) { rescanAgain = rescanAgain || !!force; return scanning; }
    scanning = (async () => {
      try {
        const libs = await libPaths();
        if (force) { cache.clear(); }
        const result = await Promise.all(libs.map(async (lib, i) => {
          let pkgs;
          try {
            const mtime = (await fsp.stat(lib)).mtimeMs;
            const c = cache.get(lib);
            if (c && c.mtime === mtime) { pkgs = c.pkgs; } else {
              pkgs = await scanLib(lib);
              cache.set(lib, { mtime, pkgs });
            }
          } catch (_) { pkgs = []; } // missing library directory
          return { label: label(lib, i, libs), path: lib, tilde: tilde(lib), pkgs };
        }));
        last = { libs: result.filter((l) => l.pkgs.length), loading: false };
      } catch (e) {
        last = { libs: [], loading: false, error: 'Could not list packages: ' + (e && e.message ? e.message : e) };
      }
      lastScan = Date.now();
      const sig = JSON.stringify(last);
      if (sig !== lastSig) { lastSig = sig; ctx.post('packages', last); }
      postAttached(true);
    })().finally(() => {
      scanning = undefined;
      if (rescanAgain) { rescanAgain = false; scan(false).catch(() => {}); }
    });
    return scanning;
  }

  function attached() {
    const s = ctx.rState();
    return s && Array.isArray(s.attached) ? s.attached : [];
  }
  function postAttached(force) {
    const a = attached();
    const sig = a.join('\n');
    if (force || sig !== lastAttachedSig) { lastAttachedSig = sig; ctx.post('attached', { attached: a }); }
  }

  // R state changes after every top-level command: cheap stat-based rescans catch installs and removals.
  let timer;
  ctx.onRState(() => {
    postAttached(false);
    clearTimeout(timer);
    timer = setTimeout(() => scan(false).catch(() => {}), 400);
  });
  ctx.context.subscriptions.push({ dispose: () => clearTimeout(timer) });

  const on = (type, fn) => ctx.on(type, async (m) => {
    try { return await fn(m || {}); } catch (e) {
      vscode.window.showErrorMessage('Packages: ' + (e && e.message ? e.message : e));
      return undefined;
    }
  });

  on('load', async () => {
    // Full state again for a (re)loaded webview.
    ctx.post('packages', last);
    postAttached(true);
    await scan(false);
  });
  on('rescan', () => (Date.now() - lastScan > 2000 ? scan(false) : undefined));
  on('refresh', () => scan(true));

  on('check', (m) => {
    if (typeof m.pkg !== 'string' || !/^[A-Za-z][A-Za-z0-9.]*$/.test(m.pkg)) { return undefined; }
    return send(m.on ? 'library(' + m.pkg + ')' : 'detach(' + q('package:' + m.pkg) + ', unload = TRUE)');
  });

  on('help', async (m) => {
    const pkg = String(m.pkg || '');
    try {
      await vscode.commands.executeCommand('rstudio.help.show', { path: '/library/' + pkg + '/html/00Index.html' });
    } catch (_) {
      await send('help(package = ' + q(pkg) + ')');
    }
  });

  on('install', async () => {
    try {
      const cmds = await vscode.commands.getCommands(true);
      if (cmds.includes('rstudio.installPackages')) {
        await vscode.commands.executeCommand('rstudio.installPackages');
        return;
      }
    } catch (_) { /* fall back to the input box */ }
    const v = await vscode.window.showInputBox({ title: 'Install Packages', prompt: 'Packages (separate multiple with space or comma):' });
    const names = (v || '').split(/[\s,]+/).filter(Boolean);
    if (names.length) {
      await send('install.packages(' + (names.length === 1 ? q(names[0]) : 'c(' + names.map(q).join(', ') + ')') + ')');
    }
  });

  on('update', async () => {
    if (await ctx.confirm('Update all packages that have newer versions available?', 'Yes') === 'Yes') {
      await send('update.packages(ask = FALSE, checkBuilt = TRUE)');
    }
  });

  on('uninstall', async (m) => {
    const pkg = String(m.pkg || '');
    const lib = String(m.lib || '');
    if (!pkg || !lib) { return; }
    if (await ctx.confirm("Are you sure you wish to permanently uninstall the '" + pkg + "' package?", 'Yes') === 'Yes') {
      await send('remove.packages(' + q(pkg) + ', lib = ' + q(tilde(lib)) + ')');
    }
  });
}

module.exports = { activate, parseDescription };
