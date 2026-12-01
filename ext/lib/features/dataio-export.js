'use strict';
// Plot export dialogs: Save Plot as Image, Save Plot as PDF, Copy Plot to Clipboard (httpgd renders the files).

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tildePath } = require('../rutil');

// Image formats offered when httpgd has the renderer: [renderer id, RStudio label, extension]
const IMAGE_FORMATS = [['png', 'PNG', 'png'], ['jpeg', 'JPEG', 'jpeg'], ['tiff', 'TIFF', 'tiff'], ['bmp', 'BMP', 'bmp'],
  ['svg', 'SVG', 'svg'], ['eps', 'EPS', 'eps'], ['ps', 'PostScript', 'ps']];

function register(context, api, c) {
  const hgd = () => api.hgd;
  const base = () => 'http://127.0.0.1:' + hgd().port;
  const tok = () => encodeURIComponent(hgd().token);
  const get = (p, query) => fetch(base() + '/' + p + '?' + (query ? query + '&' : '') + 'token=' + tok(), { signal: AbortSignal.timeout(15000) });
  const clampPx = (n, def) => { const v = Math.round(Number(n)); return Number.isFinite(v) && v > 0 ? Math.min(v, 20000) : def; };

  const startDir = () => {
    let s;
    try { s = api.panes && api.panes.rState && api.panes.rState(); } catch (_) { /* none */ }
    if (s && s.wd) { return s.wd; }
    const f = (vscode.workspace.workspaceFolders || [])[0];
    return f && f.uri.scheme === 'file' ? f.uri.fsPath : os.homedir();
  };

  async function plotState() {
    const res = await get('state');
    if (!res.ok) { throw new Error('HTTP ' + res.status); }
    return res.json();
  }

  async function fetchPlot(index, w, h, renderer) {
    const res = await get('plot', 'index=' + index + '&width=' + w + '&height=' + h + '&renderer=' + renderer);
    if (!res.ok) { throw new Error('httpgd could not render the plot (HTTP ' + res.status + ').'); }
    return Buffer.from(await res.arrayBuffer());
  }

  async function exportPlot(arg) {
    arg = arg || {};
    const kind = arg.kind === 'pdf' || arg.kind === 'clipboard' ? arg.kind : 'image';
    if (!hgd()) { vscode.window.showWarningMessage('The plot server is not available.'); return; }
    let st;
    try { st = await plotState(); } catch (_) { vscode.window.showWarningMessage('There is no plot to export (the plot server is not running yet).'); return; }
    if (!st || !st.hsize) { vscode.window.showWarningMessage('There is no plot to export.'); return; }
    let index = Number.isInteger(arg.index) ? arg.index : undefined;
    let width = arg.width || arg.w;
    let height = arg.height || arg.h;
    if (index === undefined || !width || !height) {
      try {
        const cur = await vscode.commands.executeCommand('rstudio.plots.current');
        if (cur) { if (index === undefined && Number.isInteger(cur.index)) { index = cur.index; } width = width || cur.width; height = height || cur.height; }
      } catch (_) { /* command not available */ }
    }
    index = Math.min(st.hsize - 1, Math.max(0, index === undefined ? st.hsize - 1 : index));
    width = clampPx(width, 640); height = clampPx(height, 480);

    let avail = new Set(['png', 'svg']);
    try {
      const r = await (await get('renderers')).json();
      avail = new Set((r.renderers || []).filter((x) => !x.type || x.type === 'plot').map((x) => x.id));
    } catch (_) { /* keep defaults */ }
    const formats = IMAGE_FORMATS.filter((f) => avail.has(f[0])).map((f) => ({ id: f[0], label: f[1], ext: f[2] }));
    if (kind === 'image' && !formats.length) { vscode.window.showWarningMessage('The plot server offers no image formats.'); return; }
    if (kind === 'pdf' && !avail.has('pdf')) { vscode.window.showWarningMessage('The plot server cannot produce PDF files.'); return; }

    const dir = startDir();
    const titles = { image: 'Save Plot as Image', pdf: 'Save Plot as PDF', clipboard: 'Copy Plot to Clipboard' };
    const dlg = c.createDialog(context, {
      key: 'export', title: titles[kind], script: 'export.js', imgSrc: base(),
      handlers: {
        ready: (m, d) => d.post('init', { kind, base: base(), token: tok(), index, count: st.hsize, upid: st.upid, width, height, formats, dir, dirTilde: tildePath(dir) }),
        chooseDir: async (m, d) => {
          const uris = await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(m.dir || dir), canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: 'Choose Directory', openLabel: 'Choose' });
          if (uris && uris[0]) { d.post('dir', { dir: uris[0].fsPath, dirTilde: tildePath(uris[0].fsPath) }); }
        },
        save: async (m, d) => {
          const fmt = kind === 'pdf' ? { id: 'pdf', ext: 'pdf' } : formats.find((f) => f.id === m.format);
          if (!fmt) { throw new Error('Unknown image format.'); }
          const dirPath = String(m.dir || dir);
          let name = String(m.name || '').trim();
          if (!name || /[\\/]/.test(name)) { throw new Error('Enter a valid file name (no slashes).'); }
          if (!new RegExp('\\.' + fmt.ext + '$', 'i').test(name)) { name += '.' + fmt.ext; }
          const target = path.join(dirPath, name);
          if (!fs.existsSync(dirPath)) { throw new Error('The directory ' + tildePath(dirPath) + ' does not exist.'); }
          if (fs.existsSync(target)) {
            const ok = await vscode.window.showWarningMessage('The file "' + name + '" already exists. Overwrite it?', { modal: true }, 'Overwrite');
            if (ok !== 'Overwrite') { d.post('notSaved'); return; }
          }
          const buf = await fetchPlot(index, clampPx(m.width, width), clampPx(m.height, height), fmt.id);
          await fs.promises.writeFile(target, buf);
          d.close();
          if (m.view) { await openFile(target); }
        },
        previewPdf: async (m, d) => {
          const buf = await fetchPlot(index, clampPx(m.width, width), clampPx(m.height, height), 'pdf');
          const tmp = path.join(os.tmpdir(), 'rstudio-plot-preview-' + process.pid + '.pdf');
          await fs.promises.writeFile(tmp, buf);
          await openFile(tmp);
          d.post('notSaved');
        },
        copy: async (m, d) => {
          const buf = await fetchPlot(index, clampPx(m.width, width), clampPx(m.height, height), 'png');
          await copyPng(buf);
          d.close();
        },
      },
    });
    return dlg;
  }

  async function openFile(file) {
    const ext = path.extname(file).toLowerCase();
    if (ext === '.png' || ext === '.jpeg' || ext === '.jpg') { await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file)); } else { await vscode.env.openExternal(vscode.Uri.file(file)); }
  }

  /** PNG bytes to the macOS clipboard (osascript only touches the clipboard). */
  async function copyPng(buf) {
    if (process.platform !== 'darwin') { throw new Error('Copying plots to the clipboard is only supported on macOS.'); }
    const tmp = path.join(os.tmpdir(), 'rstudio-plot-' + process.pid + '-' + Date.now() + '.png');
    await fs.promises.writeFile(tmp, buf);
    try {
      const r = await c.spawn('osascript', ['-e', 'set the clipboard to (read (POSIX file "' + tmp.replace(/["\\]/g, '\\$&') + '") as «class PNGf»)'], { timeout: 15000 }).promise;
      if (r.code) { throw new Error('Could not copy the plot to the clipboard: ' + (r.stderr || '').trim()); }
    } finally { fs.promises.unlink(tmp).catch(() => {}); }
  }

  context.subscriptions.push(vscode.commands.registerCommand('rstudio.exportPlot', async (arg) => {
    try { return await exportPlot(arg); } catch (err) {
      vscode.window.showErrorMessage('Export plot: ' + ((err && err.message) || err));
    }
  }));
}

module.exports = { register, activate() {} };
