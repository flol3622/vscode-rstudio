'use strict';
// Viewer tab (extension side): owns the history of viewed items (htmlwidgets, Shiny apps, local URLs) and
// tells the webview which one to show. Items: { url (iframe src), file (local path, if any), label }.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

function activate(ctx) {
  const items = [];
  let idx = -1;
  let seq = 0; // bumped on every show so the webview reloads even when the URL is unchanged
  let zoomPanel;

  const reg = (id, fn) => ctx.context.subscriptions.push(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (err) { console.warn('[rstudio-mode] ' + id + ': ' + (err && err.message)); }
  }));
  const cur = () => items[idx];

  function post() {
    const c = cur();
    ctx.post('state', {
      url: c ? c.url : '', label: c ? c.label : '', local: !!(c && c.file), seq,
      canBack: idx > 0, canForward: idx >= 0 && idx < items.length - 1,
    });
    if (zoomPanel) { try { zoomPanel.webview.postMessage({ type: 'url', url: c ? c.url : '' }); } catch (_) { /* disposed */ } }
  }
  ctx.onReady(post);

  /** Make an item out of a viewer event / command argument; undefined when unusable. */
  function toItem(a) {
    if (!a) { return undefined; }
    if (a.local && a.url) { return { url: ctx.fileUrl(a.url), file: a.url, label: path.basename(a.url) }; }
    if (a.path) { return { url: ctx.fileUrl(a.path), file: a.path, label: path.basename(a.path) }; }
    if (a.url && /^https?:\/\//i.test(a.url)) { return { url: a.url, label: a.url }; }
    return undefined;
  }

  function open(arg, forceSelect) {
    const it = toItem(arg);
    if (!it) { return; }
    const c = cur();
    if (!(c && c.url === it.url)) {
      items.splice(idx + 1); // drop the forward part
      items.push(it);
      idx = items.length - 1;
    }
    seq++;
    post();
    if (forceSelect || vscode.workspace.getConfiguration('rstudio').get('viewer.autoReveal', true)) { ctx.select(); }
  }

  ctx.onREvent('viewer', (ev) => { try { open(ev, false); } catch (e) { console.warn('[rstudio-mode] viewer: ' + e.message); } });
  reg('rstudio.viewer.open', (arg) => open(typeof arg === 'string' ? (/^https?:/i.test(arg) ? { url: arg } : { path: arg }) : arg, true));

  // ---- toolbar actions --------------------------------------------------------------------------
  ctx.on('back', () => { if (idx > 0) { idx--; seq++; post(); } });
  ctx.on('forward', () => { if (idx < items.length - 1) { idx++; seq++; post(); } });
  ctx.on('clear', () => { items.length = 0; idx = -1; seq++; post(); });

  ctx.on('newWindow', () => {
    const c = cur();
    if (!c) { return; }
    vscode.env.openExternal(c.file ? vscode.Uri.file(c.file) : vscode.Uri.parse(c.url));
  });

  ctx.on('copyUrl', async () => {
    const c = cur();
    if (c) { await vscode.env.clipboard.writeText(c.file ? vscode.Uri.file(c.file).toString() : c.url); }
  });

  /** Copy a file or folder recursively. */
  async function copyAny(src, dst) {
    await fs.promises.cp(src, dst, { recursive: true, force: true });
  }

  ctx.on('saveAs', async () => {
    const c = cur();
    if (!c || !c.file) { return; }
    let dir;
    try { const s = ctx.rState(); dir = s && s.wd; } catch (_) { /* none */ }
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(dir || os.homedir(), path.basename(c.file))),
      filters: { 'Web Page': ['html', 'htm'] },
    });
    if (!target) { return; }
    try {
      const srcDir = path.dirname(c.file);
      const dstDir = path.dirname(target.fsPath);
      await fs.promises.copyFile(c.file, target.fsPath);
      if (path.resolve(srcDir) !== path.resolve(dstDir)) {
        // Dependencies next to the page: 'lib' (htmlwidgets) and '<name>_files' (R Markdown).
        const stem = path.basename(c.file).replace(/\.[^.]*$/, '');
        for (const dep of ['lib', stem + '_files']) {
          const s = path.join(srcDir, dep);
          if (fs.existsSync(s) && fs.statSync(s).isDirectory()) { await copyAny(s, path.join(dstDir, dep)); }
        }
      }
      vscode.window.showInformationMessage('Saved ' + target.fsPath);
    } catch (err) {
      vscode.window.showWarningMessage('Could not save the web page: ' + err.message);
    }
  });

  ctx.on('zoom', () => {
    const c = cur();
    if (!c) { return; }
    if (zoomPanel) { zoomPanel.reveal(undefined, false); post(); return; }
    const panel = vscode.window.createWebviewPanel('rstudio.viewerZoom', 'Viewer',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, { enableScripts: true, retainContextWhenHidden: true });
    zoomPanel = panel;
    panel.onDidDispose(() => { if (zoomPanel === panel) { zoomPanel = undefined; } });
    panel.webview.onDidReceiveMessage((m) => { if (m && m.type === 'ready') { post(); } });
    panel.webview.html = zoomHtml();
  });
}

/** Panel with a full-size iframe; the extension posts { type: 'url', url }. */
function zoomHtml() {
  const nonce = crypto.randomBytes(16).toString('base64');
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src http://127.0.0.1:* http://localhost:* https:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;overflow:hidden;background:#fff}</style></head>
<body><iframe id="f"></iframe>
<script nonce="${nonce}">
  const api = acquireVsCodeApi(), f = document.getElementById('f');
  window.addEventListener('message', (e) => { if (e.data && e.data.type === 'url' && e.data.url) { f.src = e.data.url; } });
  api.postMessage({ type: 'ready' });
</script></body></html>`;
}

module.exports = { activate };
