'use strict';
// RStudio's wizards and creation dialogs: New Project Wizard, New File menu (+ New R Markdown / New Quarto
// Document / New Shiny Web Application dialogs) and Install Packages. This file holds the dialog host
// (webview panels styled like RStudio's modal dialogs) and the shared helpers; the dialogs live in
// wizards-project.js, wizards-files.js and wizards-install.js (each exports a no-op activate for the loader).

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { rscriptJson, tildePath } = require('../rutil');

const home = os.homedir();
const PENDING_KEY = 'rstudio.pendingOpen';

/** "~/x" -> "/Users/me/x" */
const expandTilde = (p) => (typeof p === 'string' && /^~(?=\/|$)/.test(p) ? home + p.slice(1) : p);
/** "/Users/me/x" -> "~/x" (no trailing slash) */
const tilde = (p) => {
  if (p === home) { return '~'; }
  return p && p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p;
};

/** Run a command, resolve { stdout, stderr } or reject with the error (stderr attached). */
function exec(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, Object.assign({ maxBuffer: 16 * 1024 * 1024, timeout: 120000 }, options || {}),
      (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr: String(stderr || '') })) : resolve({ stdout: String(stdout), stderr: String(stderr) })));
  });
}

const PATH_EXTRA = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/Applications/quarto/bin', '/usr/local/share/quarto/bin'];
const envWithPath = () => Object.assign({}, process.env, { PATH: [process.env.PATH || '']
  .concat(PATH_EXTRA).filter(Boolean).join(path.delimiter) });

/** Absolute path of an executable found in the usual places or on PATH, or undefined. */
function findTool(name) {
  const dirs = (process.env.PATH || '').split(path.delimiter).concat(PATH_EXTRA);
  for (const d of dirs) {
    if (!d) { continue; }
    const p = path.join(d, name);
    try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) { return p; } } catch (_) { /* next */ }
  }
  return undefined;
}

/** Library paths: from the live R session when there is one, otherwise from Rscript. */
async function libPaths(api) {
  try {
    const st = api.panes && api.panes.rState && api.panes.rState();
    if (st && Array.isArray(st.libPaths) && st.libPaths.length) { return st.libPaths; }
  } catch (_) { /* fall through */ }
  try {
    const out = await rscriptJson('cat("<<<RSM>>>[", paste0(\'"\', gsub(intToUtf8(92), "/", .libPaths(), fixed = TRUE), \'"\', collapse = ","), "]<<<RSM>>>", sep = "")');
    return Array.isArray(out) ? out : [];
  } catch (_) { return []; }
}

/** The directory the wizards start in: the R working directory, else the home folder (RStudio: ~/). */
function defaultParentDir(context, api) {
  const last = context.globalState.get('rstudio.wizards.lastDir');
  if (last && fs.existsSync(last)) { return last; }
  return home;
}

function folderDisplay(p) { return tildePath(p); }

// ---------------------------------------------------------------------------------------------- dialog host

const open = new Map(); // kind -> panel

/**
 * Open a dialog as a webview panel.
 * opts: { kind, title, script (file in media/dialogs/wizards), init: async () => data, handlers: { name: async (msg, panel) => result } }
 * A handler's return value is sent back as the reply to a webview request; throwing replies { error }.
 */
function openDialog(context, opts) {
  const existing = open.get(opts.kind);
  if (existing) {
    existing.reveal(undefined, false);
    return existing;
  }
  const mediaRoot = vscode.Uri.joinPath(context.extensionUri, 'media', 'dialogs', 'wizards');
  const panel = vscode.window.createWebviewPanel('rstudio.dialog.' + opts.kind, opts.title, { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
    { enableScripts: true, localResourceRoots: [mediaRoot], retainContextWhenHidden: true });
  open.set(opts.kind, panel);
  panel.iconPath = undefined;
  const wv = panel.webview;
  const nonce = crypto.randomBytes(16).toString('base64').replace(/[^A-Za-z0-9]/g, '');
  const uri = (f) => wv.asWebviewUri(vscode.Uri.joinPath(mediaRoot, f)).toString();
  wv.html = dialogHtml(wv.cspSource, nonce, uri('dialog.css'), [uri('common.js'), uri(opts.script)], opts.title);

  const reply = (m, result) => { if (m.reqId !== undefined) { wv.postMessage({ type: '__reply', reqId: m.reqId, result }); } };
  panel.onDidDispose(() => { open.delete(opts.kind); });
  wv.onDidReceiveMessage(async (m) => {
    try {
      if (m.type === 'ready') {
        const data = opts.init ? await opts.init(panel) : {};
        await wv.postMessage({ type: 'init', data });
      } else if (m.type === 'cancel') {
        panel.dispose();
      } else if (m.type === 'browse') {
        reply(m, await browse(m));
      } else if (opts.handlers && opts.handlers[m.type]) {
        reply(m, await opts.handlers[m.type](m, panel));
      }
    } catch (e) {
      reply(m, { error: (e && e.message) || String(e) });
    }
  });
  return panel;
}

function dialogHtml(csp, nonce, css, scripts, title) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src ' + csp + '; img-src ' + csp + ' data:; script-src \'nonce-' + nonce + '\';">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>' + title.replace(/[<>&]/g, '') + '</title>' +
    '<link rel="stylesheet" href="' + css + '"></head><body><div id="app"></div>' +
    scripts.map((s) => '<script nonce="' + nonce + '" src="' + s + '"></script>').join('') + '</body></html>';
}

/** Folder / file chooser for the dialogs' Browse… buttons. */
async function browse(m) {
  const isFile = m.kind === 'file';
  let cur = expandTilde(String(m.current || ''));
  if (cur && !fs.existsSync(cur)) { cur = path.dirname(cur); }
  const sel = await vscode.window.showOpenDialog({
    canSelectFiles: isFile, canSelectFolders: !isFile, canSelectMany: false,
    defaultUri: cur && fs.existsSync(cur) ? vscode.Uri.file(cur) : vscode.Uri.file(home),
    title: m.title || (isFile ? 'Choose File' : 'Choose Directory'), openLabel: 'Choose',
    filters: m.filters || undefined,
  });
  if (!sel || !sel[0]) { return {}; }
  const p = sel[0].fsPath;
  return { path: p, display: isFile ? tilde(p) : folderDisplay(p) };
}

/** Open files after the folder was opened in a new window (see wizards-project.js). */
async function openPending(context) {
  const pend = context.globalState.get(PENDING_KEY);
  if (!pend || !pend.folder) { return; }
  const folders = (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
  if (!folders.includes(pend.folder)) { return; }
  await context.globalState.update(PENDING_KEY, undefined);
  for (const f of pend.files || []) {
    try {
      if (fs.existsSync(f)) { await vscode.window.showTextDocument(vscode.Uri.file(f), { preview: false }); }
    } catch (_) { /* file vanished */ }
  }
}

const host = { openDialog, exec, findTool, envWithPath, libPaths, expandTilde, tilde, defaultParentDir, folderDisplay, PENDING_KEY };

async function activate(context, api) {
  const mods = ['./wizards-project', './wizards-files', './wizards-install'];
  for (const m of mods) {
    try {
      // eslint-disable-next-line global-require
      require(m).register(context, api, host);
    } catch (e) {
      console.error('[rstudio-mode] ' + m + ': ' + (e && e.stack || e));
    }
  }
  setTimeout(() => { openPending(context).catch(() => {}); }, 1500);
}

module.exports = { activate, host, openDialog, expandTilde, tilde, exec, findTool, dialogHtml };
