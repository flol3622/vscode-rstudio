'use strict';
// Plots tab (extension side), backed by httpgd. The extension fixes httpgd's port and token for the window
// (ctx.shared.hgd), so the plots of a session can be found without any message from R. We poll httpgd's
// /state every second; the webview only shows an <img> (and does "Copy to Clipboard" itself).

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const POLL_MS = 1000;
// Image formats offered by "Save as Image…" (when httpgd has the renderer), with RStudio-like labels.
const IMAGE_FORMATS = [
  ['png', 'PNG', 'png'], ['jpeg', 'JPEG', 'jpeg'], ['tiff', 'TIFF', 'tiff'], ['bmp', 'BMP', 'bmp'],
  ['svg', 'SVG', 'svg'], ['eps', 'EPS', 'eps'], ['ps', 'PostScript', 'ps'], ['tikz', 'TikZ', 'tex'],
];
// PDF page sizes in inches (RStudio's list); 'Device size' uses the pane size.
const PDF_SIZES = [
  { label: 'Device size' },
  { label: 'US Letter 8.5 x 11 in', w: 8.5, h: 11 },
  { label: 'US Legal 8.5 x 14 in', w: 8.5, h: 14 },
  { label: 'A4 8.27 x 11.69 in', w: 8.27, h: 11.69 },
  { label: 'A5 5.83 x 8.27 in', w: 5.83, h: 8.27 },
  { label: '6 x 6 in', w: 6, h: 6 },
  { label: '5 x 7 in', w: 5, h: 7 },
];

function activate(ctx) {
  const hgd = () => (ctx.shared && ctx.shared.hgd) || undefined;
  const base = () => (hgd() ? 'http://127.0.0.1:' + hgd().port : '');
  const tok = () => (hgd() ? encodeURIComponent(hgd().token) : '');
  const url = (p, query) => base() + '/' + p + '?' + (query ? query + '&' : '') + 'token=' + tok();

  const st = { connected: false, hsize: 0, upid: -1, sid: undefined, index: 0 };
  let polling = false;
  let zoomPanel;

  const get = (p, query) => fetch(url(p, query), { signal: AbortSignal.timeout(2500) });
  const subscribe = (d) => ctx.context.subscriptions.push(d);
  const reg = (id, fn) => subscribe(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (err) { console.warn('[rstudio-mode] ' + id + ': ' + (err && err.message)); }
  }));

  // ---- state -> webviews ----------------------------------------------------------------------
  function snapshot() {
    return { connected: st.connected, count: st.hsize, index: st.index, upid: st.upid, base: base(), token: tok() };
  }
  function post() {
    const s = snapshot();
    ctx.post('state', s);
    if (zoomPanel) { try { zoomPanel.webview.postMessage(Object.assign({ type: 'state' }, s)); } catch (_) { /* disposed */ } }
  }

  function reveal() {
    if (vscode.workspace.getConfiguration('rstudio').get('plots.autoReveal', true)) { ctx.select(); }
  }

  async function tick() {
    if (polling || !hgd() || !vscode.workspace.isTrusted) { return; }
    polling = true;
    try {
      let s;
      try {
        const res = await get('state');
        s = res.ok ? await res.json() : undefined;
      } catch (_) { s = undefined; }
      const before = JSON.stringify([st.connected, st.hsize, st.upid, st.index]);
      if (!s || typeof s.hsize !== 'number') {
        st.connected = false; st.hsize = 0; st.sid = undefined;
      } else {
        const known = st.connected;
        const newSession = st.sid !== undefined && s.id !== st.sid;
        // httpgd only starts with the first plot of a session: a server that appears after we already
        // polled once (st.polled) with plots in it is a new plot too.
        const appeared = !known && st.polled && s.hsize > 0;
        const grew = appeared || (known && !newSession ? s.hsize > st.hsize : newSession && s.hsize > 0);
        st.connected = true; st.sid = s.id; st.upid = s.upid; st.hsize = s.hsize;
        if (!known || newSession) { st.index = Math.max(0, s.hsize - 1); }
        if (grew) { st.index = s.hsize - 1; reveal(); }
        else if (st.index > s.hsize - 1) { st.index = Math.max(0, s.hsize - 1); }
      }
      st.polled = true;
      if (before !== JSON.stringify([st.connected, st.hsize, st.upid, st.index])) { post(); }
    } finally { polling = false; }
  }
  const timer = setInterval(() => { tick().catch(() => {}); }, POLL_MS);
  subscribe({ dispose: () => clearInterval(timer) });
  ctx.onReady(() => { post(); tick().catch(() => {}); });
  tick().catch(() => {});

  const go = (i) => {
    if (st.hsize > 0) { st.index = Math.min(st.hsize - 1, Math.max(0, i)); post(); }
  };

  // ---- actions ---------------------------------------------------------------------------------
  const startDir = () => {
    let s;
    try { s = ctx.rState(); } catch (_) { /* none */ }
    if (s && s.wd) { return s.wd; }
    const f = (vscode.workspace.workspaceFolders || [])[0];
    return f && f.uri.scheme === 'file' ? f.uri.fsPath : os.homedir();
  };
  const ready = () => hgd() && st.connected && st.hsize > 0;

  async function saveImage(w, h, id, ext, label) {
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(startDir(), 'Rplot.' + ext)),
      filters: { [label]: [ext] },
    });
    if (!target) { return; }
    const res = await get('plot', 'index=' + st.index + '&width=' + w + '&height=' + h + '&renderer=' + id);
    if (!res.ok) { vscode.window.showWarningMessage('Could not export the plot (HTTP ' + res.status + ').'); return; }
    await fs.promises.writeFile(target.fsPath, Buffer.from(await res.arrayBuffer()));
    vscode.window.showInformationMessage('Plot saved to ' + target.fsPath);
  }

  /** RStudio's export dialogs (features/dataio.js); false when they are not available. */
  async function dialog(kind, size) {
    try {
      await vscode.commands.executeCommand('rstudio.exportPlot', { kind, index: st.index, width: size && size.w, height: size && size.h });
      return true;
    } catch (_) { return false; }
  }

  async function exportImage(size) {
    if (!ready()) { return; }
    if (await dialog('image', size)) { return; }
    let avail;
    try {
      const r = await (await get('renderers')).json();
      avail = new Set((r.renderers || []).filter((x) => !x.type || x.type === 'plot').map((x) => x.id));
    } catch (_) { avail = undefined; }
    const formats = IMAGE_FORMATS.filter((f) => (avail ? avail.has(f[0]) : ['png', 'svg'].includes(f[0])));
    if (!formats.length) { vscode.window.showWarningMessage('httpgd offers no image renderers.'); return; }
    const fmt = await vscode.window.showQuickPick(formats.map((f) => ({ label: f[1], f })), { placeHolder: 'Save plot as image…' });
    if (!fmt) { return; }
    const def = size && size.w && size.h ? Math.round(size.w) + 'x' + Math.round(size.h) : '800x600';
    const input = await vscode.window.showInputBox({
      prompt: 'Image size in pixels (Width x Height)', value: def,
      validateInput: (v) => (/^\s*\d+\s*[x,×]\s*\d+\s*$/i.test(v) ? undefined : 'Use the form 800x600'),
    });
    if (!input) { return; }
    const [w, h] = input.split(/[x,×]/i).map((n) => parseInt(n, 10));
    await saveImage(w, h, fmt.f[0], fmt.f[2], fmt.f[1]);
  }

  async function exportPdf(size) {
    if (!ready()) { return; }
    if (await dialog('pdf', size)) { return; }
    const pick = await vscode.window.showQuickPick(PDF_SIZES.map((s) => ({ label: s.label, s })), { placeHolder: 'PDF page size' });
    if (!pick) { return; }
    let w = Math.round((size && size.w) || 800);
    let h = Math.round((size && size.h) || 600);
    if (pick.s.w) {
      const o = await vscode.window.showQuickPick(['Portrait', 'Landscape'], { placeHolder: 'Orientation' });
      if (!o) { return; }
      w = Math.round(pick.s.w * 72); h = Math.round(pick.s.h * 72); // httpgd's pdf renderer works at 72 dpi
      if (o === 'Landscape') { [w, h] = [h, w]; }
    }
    await saveImage(w, h, 'pdf', 'pdf', 'PDF');
  }

  async function mutate(p, query) {
    try {
      const res = await get(p, query);
      const text = await res.text();
      if (!res.ok || !text.trim().startsWith('{')) {
        vscode.window.showWarningMessage('R is busy; try again when the console is idle.');
      }
    } catch (_) { /* httpgd gone */ }
    await tick();
  }
  const removeCurrent = async () => { if (ready()) { await mutate('remove', 'index=' + st.index); } };
  const clearAll = async () => {
    if (!ready()) { return; }
    const ok = await vscode.window.showWarningMessage(
      'Remove all plots?', { modal: true, detail: 'This clears the plot history of the R session.' }, 'Clear All');
    if (ok === 'Clear All') { await mutate('clear'); }
  };

  // ---- zoom panel -------------------------------------------------------------------------------
  function zoom() {
    if (!ready()) { return; }
    if (zoomPanel) { zoomPanel.reveal(undefined, false); post(); return; }
    const panel = vscode.window.createWebviewPanel('rstudio.plotZoom', 'Plot Zoom',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, { enableScripts: true, retainContextWhenHidden: true });
    zoomPanel = panel;
    panel.onDidDispose(() => { if (zoomPanel === panel) { zoomPanel = undefined; } });
    panel.webview.onDidReceiveMessage((m) => {
      if (!m) { return; }
      if (m.type === 'ready') { post(); }
      else if (m.type === 'go') { go(st.index + (m.delta < 0 ? -1 : 1)); }
    });
    panel.webview.html = zoomHtml(base());
  }

  // ---- messages from the webview and commands -------------------------------------------------
  ctx.on('go', (m) => go(typeof m.index === 'number' ? m.index : st.index + (m.delta || 0)));
  ctx.on('zoom', zoom);
  ctx.on('exportImage', (m) => exportImage(m));
  ctx.on('exportPdf', (m) => exportPdf(m));
  ctx.on('remove', removeCurrent);
  ctx.on('clearAll', clearAll);
  ctx.on('refresh', () => { post(); return tick(); });
  ctx.on('copyPlot', (m) => { if (ready()) { return dialog('clipboard', m).then((ok) => { if (!ok) { vscode.window.showWarningMessage('Could not copy the plot to the clipboard.'); } }); } });
  // the webview's own clipboard copy failed: RStudio's "Copy Plot to Clipboard" dialog does it natively
  ctx.on('copyFailed', async () => {
    if (!(await dialog('clipboard'))) { vscode.window.showWarningMessage('Could not copy the plot to the clipboard.'); }
  });

  reg('rstudio.plots.prev', () => go(st.index - 1));
  reg('rstudio.plots.next', () => go(st.index + 1));
  reg('rstudio.plots.zoom', zoom);
  reg('rstudio.plots.export', () => exportImage());
  reg('rstudio.plots.remove', removeCurrent);
  reg('rstudio.plots.clearAll', clearAll);
  reg('rstudio.plots.refresh', () => { post(); return tick(); });
  // Current plot and pane size, for the export dialogs.
  let paneSize = { w: 800, h: 600 };
  ctx.on('size', (m) => { if (m && m.w > 0 && m.h > 0) { paneSize = { w: m.w, h: m.h }; } });
  reg('rstudio.plots.current', () => ({ index: st.index, count: st.hsize, width: paneSize.w, height: paneSize.h }));
}

/** Webview of the "Plot Zoom" panel: the current plot sized to the panel; arrow keys move through the history. */
function zoomHtml(base) {
  const nonce = crypto.randomBytes(16).toString('base64');
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${base} data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#fff}
  #plot{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:none}
  #count{position:fixed;right:8px;bottom:6px;font:11px sans-serif;color:#888;user-select:none}
</style></head>
<body tabindex="0"><img id="plot" alt=""><div id="count"></div>
<script nonce="${nonce}">
  const api = acquireVsCodeApi();
  const img = document.getElementById('plot'), count = document.getElementById('count');
  let st = null, timer = null, last = '';
  function render() {
    if (!st || !st.connected || !st.count) { img.style.display = 'none'; count.textContent = ''; last = ''; return; }
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(60, Math.round(innerWidth * dpr)), h = Math.max(60, Math.round(innerHeight * dpr));
    const src = st.base + '/plot?index=' + st.index + '&width=' + w + '&height=' + h + '&zoom=' + dpr + '&token=' + st.token + '&_=' + st.upid;
    if (src !== last) { last = src; img.src = src; }
    img.style.display = 'block';
    count.textContent = (st.index + 1) + ' / ' + st.count;
  }
  window.addEventListener('message', (e) => { if (e.data && e.data.type === 'state') { st = e.data; render(); } });
  window.addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(render, 150); });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { api.postMessage({ type: 'go', delta: -1 }); e.preventDefault(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { api.postMessage({ type: 'go', delta: 1 }); e.preventDefault(); }
  });
  api.postMessage({ type: 'ready' });
</script></body></html>`;
}

module.exports = { activate };
