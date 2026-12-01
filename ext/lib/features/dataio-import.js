'use strict';
// Import Dataset dialogs (From Text (base), From Text (readr), From Excel, From SPSS / SAS / Stata).
// Previews are computed in a separate Rscript process (media/dialogs/dataio/preview.R), never in the console.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const code = require('../../media/dialogs/dataio/codegen.js');

const KINDS = {
  base: { title: 'Import Dataset', label: 'From Text (base)', pkg: '', filters: { 'Text files': ['csv', 'tsv', 'txt', 'dat', 'tab', 'prn'], 'All files': ['*'] } },
  readr: { title: 'Import Text Data', label: 'From Text (readr)', pkg: 'readr', filters: { 'Text files': ['csv', 'tsv', 'txt', 'dat', 'tab', 'prn'], 'All files': ['*'] } },
  excel: { title: 'Import Excel Data', label: 'From Excel', pkg: 'readxl', filters: { 'Excel files': ['xls', 'xlsx', 'xlsm'], 'All files': ['*'] } },
  spss: { title: 'Import Statistical Data', label: 'From SPSS', pkg: 'haven', filters: { 'SPSS files': ['sav', 'zsav', 'por'], 'All files': ['*'] } },
  sas: { title: 'Import Statistical Data', label: 'From SAS', pkg: 'haven', filters: { 'SAS files': ['sas7bdat', 'xpt'], 'All files': ['*'] } },
  stata: { title: 'Import Statistical Data', label: 'From Stata', pkg: 'haven', filters: { 'Stata files': ['dta'], 'All files': ['*'] } },
};
const BY_EXT = {
  csv: 'readr', tsv: 'readr', txt: 'base', dat: 'base', tab: 'base', prn: 'base', xlsx: 'excel', xls: 'excel', xlsm: 'excel',
  sav: 'spss', zsav: 'spss', por: 'spss', dta: 'stata', sas7bdat: 'sas', xpt: 'sas',
};

function register(context, api, c) {
  const home = os.homedir();
  const rstate = () => { try { return api.panes && api.panes.rState && api.panes.rState(); } catch (_) { return undefined; } };
  const wd = () => {
    const s = rstate();
    if (s && s.wd) { return s.wd; }
    const f = (vscode.workspace.workspaceFolders || [])[0];
    return f && f.uri.scheme === 'file' ? f.uri.fsPath : home;
  };

  const previewScript = path.join(context.extensionPath, 'media', 'dialogs', 'dataio', 'preview.R');
  /** Run preview.R; resolves with the parsed JSON, or { ok:false, error }. */
  function rPreview(mode, pkg, file, expr) {
    const { Rscript } = c.rBinaries();
    const job = c.spawn(Rscript, ['--no-save', '--no-restore', previewScript, mode, pkg || '', file || '', expr || ''],
      { env: c.rEnvFor(api), cwd: os.tmpdir(), timeout: 30000 });
    const promise = job.promise.then((r) => {
      const m = /<<<RSM>>>([\s\S]*?)<<<RSM>>>/.exec(r.stdout);
      if (m) { try { return JSON.parse(m[1]); } catch (_) { /* fall through */ } }
      if (r.killed) { return { ok: false, aborted: true, error: 'The preview timed out.' }; }
      const detail = (r.stderr || r.stdout || '').trim().split('\n').slice(-3).join(' ');
      return { ok: false, error: 'Could not run R' + (detail ? ': ' + detail : '.') };
    });
    return { promise, kill: job.kill };
  }

  async function packageInstalled(pkg) {
    if (!pkg) { return true; }
    const r = await rPreview('check', pkg, '', '').promise;
    return r.error ? true : r.installed !== false;
  }

  async function offerInstall(kind, pkg) {
    const choice = await vscode.window.showWarningMessage('Install Required Packages',
      { modal: true, detail: 'Importing ' + KINDS[kind].label.replace('From ', '') + ' data requires installation of the following package:\n\n    ' + pkg
        + '\n\nDo you want to install this package now?' }, 'Yes');
    if (choice === 'Yes') { await api.sendToConsole('install.packages(' + code.q(pkg) + ')', true, true); }
  }

  async function readHead(file, encoding) {
    let buf;
    if (code.isUrl(file)) {
      const res = await fetch(file, { signal: AbortSignal.timeout(15000), headers: { Range: 'bytes=0-262143' } });
      if (!res.ok) { throw new Error('HTTP ' + res.status); }
      buf = Buffer.from(await res.arrayBuffer()).subarray(0, 262144);
    } else {
      const fd = await fs.promises.open(file.replace(/^~(?=\/)/, home), 'r');
      try {
        const b = Buffer.alloc(262144);
        const { bytesRead } = await fd.read(b, 0, b.length, 0);
        buf = b.subarray(0, bytesRead);
      } finally { await fd.close(); }
    }
    let text;
    try { text = new TextDecoder(encoding && encoding !== 'Automatic' ? encoding : 'utf-8').decode(buf); } catch (_) { text = buf.toString('utf8'); }
    const lines = text.replace(/^﻿/, '').split(/\r\n|\n|\r/);
    if (lines.length > 1 && lines[lines.length - 1] === '') { lines.pop(); }
    return lines.slice(0, 50).map((l) => (l.length > 2000 ? l.slice(0, 2000) + '…' : l));
  }

  async function openImport(arg) {
    arg = arg || {};
    let kind = arg.kind === 'text' ? 'base' : arg.kind;
    let file = arg.path ? String(arg.path) : '';
    if (file && !KINDS[kind]) { kind = BY_EXT[code.extOf(file)] || 'base'; }
    if (!KINDS[kind]) { kind = 'base'; }
    // csv/tsv: RStudio's default is "From Text (readr)" when readr is installed.
    if (file && !arg.kind && kind === 'readr' && !(await packageInstalled('readr'))) { kind = 'base'; }
    const spec = KINDS[kind];
    if (spec.pkg && !(await packageInstalled(spec.pkg))) { await offerInstall(kind, spec.pkg); return; }
    if (!file && kind === 'base') {
      const uris = await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(wd()), canSelectMany: false, title: 'Import Dataset', filters: spec.filters });
      if (!uris || !uris[0]) { return; }
      file = uris[0].fsPath;
    }
    let job;
    const dlg = c.createDialog(context, {
      key: 'import', title: spec.title, script: 'import.js',
      onClose: () => { if (job) { job.kill(); } },
      handlers: {
        ready: (m, d) => d.post('init', { kind, label: spec.label, pkg: spec.pkg, file, home, wd: wd() }),
        browse: async (m, d) => {
          const uris = await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(m.current && !code.isUrl(m.current) ? path.dirname(m.current.replace(/^~(?=\/)/, home)) : wd()),
            canSelectMany: false, title: m.what === 'catalog' ? 'Select Format File' : 'Import Dataset',
            filters: m.what === 'catalog' ? { 'SAS catalog': ['sas7bcat'], 'All files': ['*'] } : spec.filters });
          if (uris && uris[0]) { d.post('file', { path: uris[0].fsPath, what: m.what || 'file' }); }
        },
        load: async (m, d) => {
          try { d.post('loaded', { id: m.id, lines: await readHead(m.file, m.encoding) }); } catch (err) { d.post('loaded', { id: m.id, error: String((err && err.message) || err) }); }
        },
        preview: async (m, d) => {
          if (job) { job.kill(); }
          const mine = rPreview('preview', spec.pkg, m.file, m.expr);
          job = mine;
          const out = await mine.promise;
          if (job !== mine) { return; }
          job = undefined;
          const extra = {};
          if (kind === 'base' && m.wantLines) { try { extra.lines = await readHead(m.file, m.encoding); } catch (_) { /* shown by R's error */ } }
          d.post('previewResult', Object.assign({ id: m.id }, out, extra));
        },
        import: async (m, d) => {
          const lines = (Array.isArray(m.lines) ? m.lines : []).filter((l) => typeof l === 'string' && l.trim());
          if (!lines.length) { return; }
          d.close();
          for (const l of lines) { await api.sendToConsole(l, true, false); }
        },
        install: async (m, d) => { d.close(); await api.sendToConsole('install.packages(' + code.q(spec.pkg) + ')', true, true); },
      },
    });
    return dlg;
  }

  context.subscriptions.push(vscode.commands.registerCommand('rstudio.importDataset', async (arg) => {
    try { return await openImport(arg); } catch (err) {
      vscode.window.showErrorMessage('Import Dataset: ' + ((err && err.message) || err));
    }
  }));
}

module.exports = { register, activate() {} };
