'use strict';
// Data import and plot export dialogs, the way RStudio shows them (webviews in the editor area):
//   rstudio.importDataset { kind: 'base'|'readr'|'excel'|'spss'|'sas'|'stata', path? }
//   rstudio.exportPlot    { kind: 'image'|'pdf'|'clipboard', index?, width?, height? }
// This file holds what both share (the webview panel); dataio-import.js and dataio-export.js have the dialogs.

const vscode = require('vscode');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { rBinaries } = require('../rutil');

const MEDIA = (context) => vscode.Uri.file(path.join(context.extensionPath, 'media', 'dialogs', 'dataio'));

/**
 * Open (or replace) a dialog panel. spec = { key, title, script, imgSrc?, handlers: { type: fn(msg, dlg) },
 * onClose? }. Returns dlg = { panel, post(type, data), close() }.
 */
const open = new Map();
function createDialog(context, spec) {
  const old = open.get(spec.key);
  if (old) { try { old.panel.dispose(); } catch (_) { /* gone */ } }
  const media = MEDIA(context);
  const panel = vscode.window.createWebviewPanel('rstudio.dataio.' + spec.key, spec.title,
    { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
    { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] });
  const w = panel.webview;
  const nonce = crypto.randomBytes(16).toString('base64');
  const uri = (f) => w.asWebviewUri(vscode.Uri.joinPath(media, f)).toString();
  const csp = ["default-src 'none'", 'style-src ' + w.cspSource + " 'unsafe-inline'", 'script-src \'nonce-' + nonce + '\'',
    'img-src ' + w.cspSource + ' data: blob:' + (spec.imgSrc ? ' ' + spec.imgSrc : ''), 'font-src ' + w.cspSource].join('; ');
  w.html = '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="' + csp + '">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<link rel="stylesheet" href="' + uri('dialog.css') + '"></head><body>'
    + '<div id="app"></div>'
    + ['codegen.js', 'dialog.js', spec.script].map((f) => '<script nonce="' + nonce + '" src="' + uri(f) + '"></script>').join('')
    + '</body></html>';
  const dlg = {
    panel,
    post: (type, data) => { try { return w.postMessage(Object.assign({}, data || {}, { type })); } catch (_) { return undefined; } },
    close: () => { try { panel.dispose(); } catch (_) { /* gone */ } },
  };
  w.onDidReceiveMessage(async (m) => {
    if (!m || typeof m.type !== 'string') { return; }
    try {
      if (m.type === 'cancel') { dlg.close(); return; }
      if (m.type === 'copyText') { await vscode.env.clipboard.writeText(String(m.text || '')); return; }
      const fn = spec.handlers[m.type];
      if (fn) { await fn(m, dlg); }
    } catch (err) {
      console.warn('[rstudio-mode] dialog ' + spec.key + ' ' + m.type + ': ' + (err && err.message));
      dlg.post('error', { message: String((err && err.message) || err) });
    }
  });
  panel.onDidDispose(() => {
    if (open.get(spec.key) === dlg) { open.delete(spec.key); }
    if (spec.onClose) { try { spec.onClose(); } catch (_) { /* ignore */ } }
  });
  open.set(spec.key, dlg);
  return dlg;
}

/** Run a command line with a timeout; resolves { stdout, stderr, code, killed }, never rejects. Returns { promise, kill }. */
function spawn(file, args, options) {
  let child;
  const promise = new Promise((resolve) => {
    child = execFile(file, args, Object.assign({ maxBuffer: 64 * 1024 * 1024, timeout: 30000, killSignal: 'SIGKILL' }, options || {}),
      (err, stdout, stderr) => resolve({ stdout: String(stdout || ''), stderr: String(stderr || ''), code: err ? err.code : 0, killed: !!(err && (err.killed || err.signal)) }));
  });
  return { promise, kill: () => { try { child.kill('SIGKILL'); } catch (_) { /* done */ } } };
}

function rEnvFor(api) {
  const env = Object.assign({}, process.env);
  try {
    const s = api.panes && api.panes.rState && api.panes.rState();
    if (s && Array.isArray(s.libPaths) && s.libPaths.length) { env.R_LIBS = s.libPaths.join(path.delimiter); }
  } catch (_) { /* no state */ }
  return env;
}

function activate(context, api) {
  require('./dataio-import').register(context, api, { createDialog, spawn, rEnvFor, rBinaries, MEDIA });
  require('./dataio-export').register(context, api, { createDialog, spawn, rEnvFor, rBinaries, MEDIA });
}

module.exports = { activate, createDialog, spawn, rEnvFor };
