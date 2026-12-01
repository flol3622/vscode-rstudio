'use strict';
// Files tab (extension side): lists the current directory, runs every file operation, talks to the R console.
// The webview (media/tabs/files.js) only renders what is posted here ('listing') and posts user actions back.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fsp = fs.promises;
const wfs = vscode.workspace.fs;
const home = os.homedir();

// Files that are never opened inside VS Code (binary office documents, archives, media).
const EXTERNAL = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers',
  'key', 'zip', 'gz', 'tgz', 'bz2', 'xz', 'tar', '7z', 'rar', 'dmg', 'pkg', 'exe', 'mp4', 'mov', 'avi', 'mkv', 'mp3',
  'wav', 'm4a', 'flac', 'sqlite', 'db']);

// Templates for new files: [default name, content].
const TEMPLATES = {
  r: ['Untitled.R', ''],
  rmd: ['Untitled.Rmd', '---\ntitle: "Untitled"\noutput: html_document\n---\n\n```{r setup, include=FALSE}\nknitr::opts_chunk$set(echo = TRUE)\n```\n\n'],
  qmd: ['Untitled.qmd', '---\ntitle: "Untitled"\nformat: html\n---\n\n'],
  txt: ['Untitled.txt', ''],
  md: ['Untitled.md', ''],
  css: ['Untitled.css', ''],
  js: ['Untitled.js', ''],
  notebook: ['Untitled.Rmd', '---\ntitle: "R Notebook"\noutput: html_notebook\n---\n\n'],
};

/** "/Users/me/x" -> "~/x" (what RStudio sends to R). */
function tilde(p) {
  if (p === home) { return '~'; }
  return p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p;
}
const q = (s) => JSON.stringify(String(s)); // R string literal
const extOf = (name) => path.extname(name).slice(1).toLowerCase();
/** make.names()-like R variable name from a file name. */
function rName(file) {
  let v = file.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9._]/g, '.');
  if (!/^([A-Za-z]|\.(?![0-9]))/.test(v)) { v = 'X' + v; }
  return v || 'data';
}
const validName = (n) => !!n && n !== '.' && n !== '..' && !/[\\/]/.test(n);
const msg = (e) => (e && e.message ? e.message : String(e));

function activate(ctx) {
  let cwd;
  let entries = [];
  let seq = 0;
  let lastList = 0;
  let watcher;
  let timer;

  const showHidden = () => !!vscode.workspace.getConfiguration('rstudio.files').get('showHidden', false);
  const send = (code) => ctx.sendToConsole(code, true, false);

  function defaultDir() {
    const wf = vscode.workspace.workspaceFolders;
    if (wf && wf[0] && wf[0].uri.scheme === 'file') { return wf[0].uri.fsPath; }
    const s = ctx.rState();
    return (s && s.wd) || home;
  }

  function crumbsFor(dir) {
    const out = [];
    let base;
    if (dir === home || dir.startsWith(home + path.sep)) {
      base = home;
      out.push({ label: 'Home', path: home, home: true });
    } else {
      base = path.parse(dir).root || '/';
      out.push({ label: base, path: base });
    }
    let acc = base;
    for (const part of dir.slice(base.length).split(path.sep).filter(Boolean)) {
      acc = path.join(acc, part);
      out.push({ label: part, path: acc });
    }
    return out;
  }

  function friendly(e) {
    if (e && e.code === 'ENOENT') { return 'This folder does not exist.'; }
    if (e && (e.code === 'EACCES' || e.code === 'EPERM')) { return 'Permission denied: you cannot read this folder.'; }
    if (e && e.code === 'ENOTDIR') { return 'This is not a folder.'; }
    return 'Cannot read this folder: ' + msg(e);
  }

  async function readDir(dir) {
    const hidden = showHidden();
    const items = await fsp.readdir(dir, { withFileTypes: true });
    const out = await Promise.all(items.map(async (d) => {
      if (!hidden && d.name.startsWith('.')) {
        return { skip: true, name: d.name };
      }
      const full = path.join(dir, d.name);
      let st;
      try { st = await fsp.stat(full); } catch (_) {
        try { st = await fsp.lstat(full); } catch (__) { return null; } // vanished
      }
      const isDir = st.isDirectory();
      return { name: d.name, dir: isDir, size: isDir ? null : st.size, mtime: st.mtimeMs };
    }));
    return out.filter(Boolean);
  }

  /** Re-read cwd and post the listing. soft: skip if listed very recently (tab-shown refreshes). */
  async function refresh(soft) {
    if (!cwd) { cwd = defaultDir(); watch(); }
    if (soft && Date.now() - lastList < 800) { return; }
    const dir = cwd;
    const my = ++seq;
    const base = { dir, home, crumbs: crumbsFor(dir), parent: path.dirname(dir) !== dir ? path.dirname(dir) : null, hidden: showHidden() };
    let payload;
    try {
      const all = await readDir(dir);
      const rproj = all.find((e) => e.name.toLowerCase().endsWith('.rproj'));
      entries = all.filter((e) => !e.skip);
      // .Rproj files are dot-free, but look at skipped names too in case of unusual setups.
      payload = Object.assign(base, { entries, rproj: rproj ? rproj.name.replace(/\.rproj$/i, '') : undefined });
    } catch (e) {
      entries = [];
      payload = Object.assign(base, { entries: [], error: friendly(e) });
    }
    if (my !== seq) { return; }
    lastList = Date.now();
    ctx.post('listing', payload);
  }

  function watch() {
    try { if (watcher) { watcher.close(); } } catch (_) { /* closed */ }
    watcher = undefined;
    try {
      watcher = fs.watch(cwd, () => {
        clearTimeout(timer);
        timer = setTimeout(() => refresh(false).catch(() => {}), 250);
      });
      watcher.on('error', () => { try { watcher.close(); } catch (_) { /* closed */ } watcher = undefined; });
    } catch (_) { /* unwatchable (missing folder): refresh button still works */ }
  }
  ctx.context.subscriptions.push({ dispose: () => { clearTimeout(timer); try { if (watcher) { watcher.close(); } } catch (_) { /* closed */ } } });

  async function go(dir) {
    if (!dir || typeof dir !== 'string') { return; }
    cwd = path.resolve(dir);
    watch();
    await refresh(false);
  }

  // Names from the webview are always plain file names inside cwd.
  const files = (names) => (Array.isArray(names) ? names : []).filter(validName);
  const pathOf = (n) => path.join(cwd, n);
  const exists = (p) => fsp.lstat(p).then(() => true, () => false);

  // ---- opening ------------------------------------------------------------------------------
  async function looksBinary(p) {
    let fd;
    try {
      fd = await fsp.open(p, 'r');
      const buf = Buffer.alloc(4096);
      const { bytesRead } = await fd.read(buf, 0, 4096, 0);
      return buf.subarray(0, bytesRead).includes(0);
    } catch (_) {
      return false;
    } finally {
      if (fd) { await fd.close().catch(() => {}); }
    }
  }

  function importCode(name, p) {
    const v = rName(name);
    const ext = extOf(name);
    const f = q(tilde(p));
    if (ext === 'xlsx' || ext === 'xls') { return ['library(readxl)', v + ' <- read_excel(' + f + ')', 'View(' + v + ')']; }
    const fn = ext === 'csv' ? 'read.csv(' + f + ')' : ext === 'tsv' ? 'read.delim(' + f + ')' : 'read.table(' + f + ', header = TRUE)';
    return [v + ' <- ' + fn, 'View(' + v + ')'];
  }

  async function openFile(name, mode) {
    const p = pathOf(name);
    const uri = vscode.Uri.file(p);
    const ext = extOf(name);
    let st;
    try { st = await fsp.stat(p); } catch (e) { vscode.window.showErrorMessage('Cannot open ' + name + ': ' + msg(e)); return; }
    if (st.isDirectory()) { await go(p); return; }
    if (mode === 'editor') { await vscode.commands.executeCommand('vscode.open', uri); return; }
    if (mode === 'external') { await vscode.env.openExternal(uri); return; }
    if (mode === 'browser') {
      try { await vscode.commands.executeCommand('rstudio.viewer.open', { path: p }); } catch (_) { await vscode.env.openExternal(uri); }
      return;
    }
    if (mode === 'import') {
      // RStudio's Import Dataset dialogs (features/dataio.js); the old direct import is the fallback.
      try {
        const kind = { csv: 'readr', tsv: 'readr', txt: 'base', dat: 'base', tab: 'base', xlsx: 'excel', xls: 'excel', sav: 'spss', zsav: 'spss', por: 'spss', dta: 'stata', sas7bdat: 'sas', xpt: 'sas' }[ext];
        await vscode.commands.executeCommand('rstudio.importDataset', { path: p, kind });
        return;
      } catch (_) { /* command missing: fall back */ }
      for (const line of importCode(name, p)) { await send(line); }
      return;
    }
    // default action by type
    if (ext === 'rdata' || ext === 'rda') {
      if (await ctx.confirm('Load R objects from "' + name + '" into the global environment?', 'Yes') === 'Yes') { await send('load(' + q(tilde(p)) + ')'); }
    } else if (ext === 'rds') {
      await send(rName(name) + ' <- readRDS(' + q(tilde(p)) + ')');
    } else if (ext === 'rproj') {
      if (await ctx.confirm('Do you want to open the project "' + name + '"?', 'Yes') === 'Yes') {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(cwd));
      }
    } else if (EXTERNAL.has(ext) || (!/^(png|jpe?g|gif|svg|webp|bmp|ico)$/.test(ext) && await looksBinary(p))) {
      await vscode.env.openExternal(uri);
    } else {
      await vscode.commands.executeCommand('vscode.open', uri);
    }
  }

  // ---- creating -----------------------------------------------------------------------------
  function uniqueName(def) {
    const ext = path.extname(def);
    const base = def.slice(0, def.length - ext.length);
    let n = def;
    for (let i = 1; fs.existsSync(pathOf(n)); i++) { n = base + i + ext; }
    return n;
  }
  const checkName = (orig) => (v) => {
    if (!validName(v.trim())) { return 'Enter a valid name (no slashes).'; }
    if (v !== orig && fs.existsSync(pathOf(v.trim()))) { return 'A file or folder with this name already exists.'; }
    return undefined;
  };

  async function newFolder() {
    const name = await vscode.window.showInputBox({ title: 'New Folder', prompt: 'Enter the new folder name:', validateInput: checkName('') });
    if (!name) { return; }
    await wfs.createDirectory(vscode.Uri.file(pathOf(name.trim())));
    await refresh(false);
  }

  async function newFile(kind) {
    const t = TEMPLATES[kind];
    if (!t) { return; }
    const value = uniqueName(t[0]);
    const base = value.length - path.extname(value).length;
    const name = await vscode.window.showInputBox({
      title: 'New Blank File', prompt: 'Enter the new file name:', value, valueSelection: [0, base], validateInput: checkName(''),
    });
    if (!name) { return; }
    const p = pathOf(name.trim());
    await wfs.writeFile(vscode.Uri.file(p), Buffer.from(t[1], 'utf8'));
    await refresh(false);
    await vscode.window.showTextDocument(vscode.Uri.file(p));
  }

  // ---- copy / move / upload -----------------------------------------------------------------
  /** Copy or move `sources` (absolute paths) into `destDir`, asking before overwriting. */
  async function transfer(sources, destDir, move) {
    for (const src of sources) {
      const target = path.join(destDir, path.basename(src));
      if (target === src) { continue; }
      if (await exists(target)) {
        const ok = await ctx.confirm('"' + path.basename(src) + '" already exists in the destination. Overwrite it?', 'Overwrite');
        if (ok !== 'Overwrite') { continue; }
      }
      if (move) { await wfs.rename(vscode.Uri.file(src), vscode.Uri.file(target), { overwrite: true }); } else { await wfs.copy(vscode.Uri.file(src), vscode.Uri.file(target), { overwrite: true }); }
    }
    await refresh(false);
  }

  async function upload() {
    const picked = await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFiles: true, canSelectFolders: false, openLabel: 'Upload', title: 'Upload Files' });
    if (picked && picked.length) { await transfer(picked.map((u) => u.fsPath), cwd, false); }
  }

  async function copyMove(names, move) {
    const list = files(names);
    if (!list.length) { return; }
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true, canSelectFiles: false, canSelectMany: false, defaultUri: vscode.Uri.file(cwd),
      openLabel: move ? 'Move Here' : 'Copy Here', title: (move ? 'Move' : 'Copy') + ' to Folder',
    });
    if (picked && picked[0]) { await transfer(list.map(pathOf), picked[0].fsPath, move); }
  }

  // ---- delete / rename ----------------------------------------------------------------------
  async function remove(names) {
    const list = files(names);
    if (!list.length) { return; }
    const what = list.length === 1 ? 'the selected ' + (entries.find((e) => e.name === list[0] && e.dir) ? 'folder' : 'file') + ' "' + list[0] + '"' : 'the ' + list.length + ' selected items';
    if (await ctx.confirm('Are you sure you want to permanently delete ' + what + '?', 'Delete') !== 'Delete') { return; }
    for (const n of list) {
      try { await wfs.delete(vscode.Uri.file(pathOf(n)), { recursive: true, useTrash: true }); } catch (e) { vscode.window.showErrorMessage('Cannot delete ' + n + ': ' + msg(e)); }
    }
    await refresh(false);
  }

  async function rename(names) {
    const list = files(names);
    if (list.length !== 1) { return; }
    const old = list[0];
    const isDir = !!entries.find((e) => e.name === old && e.dir);
    const base = isDir ? old.length : old.length - path.extname(old).length || old.length;
    const name = await vscode.window.showInputBox({ title: 'Rename', prompt: 'Enter the new name:', value: old, valueSelection: [0, base], validateInput: checkName(old) });
    if (!name || name.trim() === old) { return; }
    await wfs.rename(vscode.Uri.file(pathOf(old)), vscode.Uri.file(pathOf(name.trim())), { overwrite: false });
    await refresh(false);
  }

  // ---- misc ---------------------------------------------------------------------------------
  async function pickDir() {
    const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, defaultUri: vscode.Uri.file(cwd || home), openLabel: 'Choose', title: 'Go to Directory' });
    if (picked && picked[0]) { await go(picked[0].fsPath); }
  }

  async function goWd() {
    const s = ctx.rState();
    if (s && s.wd) { await go(s.wd); } else { vscode.window.showInformationMessage('The R working directory is not known yet (start an R console first).'); }
  }

  // Every handler is wrapped so nothing escapes to the shell.
  const on = (type, fn) => ctx.on(type, async (m) => {
    try { return await fn(m || {}); } catch (e) {
      vscode.window.showErrorMessage('Files: ' + msg(e));
      refresh(false).catch(() => {});
      return undefined;
    }
  });

  on('init', async (m) => {
    if (!cwd) {
      let d = typeof m.dir === 'string' && m.dir ? m.dir : undefined;
      if (d) { try { if (!(await fsp.stat(d)).isDirectory()) { d = undefined; } } catch (_) { d = undefined; } }
      cwd = d || defaultDir();
      watch();
    }
    await refresh(false);
  });
  on('refresh', (m) => refresh(!!m.soft));
  on('go', (m) => go(m.dir));
  on('up', () => { const p = path.dirname(cwd || home); return p !== cwd ? go(p) : undefined; });
  on('open', (m) => (validName(m.name) ? openFile(m.name, m.mode) : undefined));
  on('newFolder', newFolder);
  on('newFile', (m) => newFile(m.kind));
  on('upload', upload);
  on('delete', (m) => remove(m.names));
  on('rename', (m) => rename(m.names));
  on('copy', (m) => copyMove(m.names, false));
  on('move', (m) => copyMove(m.names, true));
  on('setwd', () => send('setwd(' + q(tilde(cwd)) + ')'));
  on('gowd', goWd);
  on('pickDir', pickDir);
  on('copyPath', async (m) => {
    const list = files(m.names);
    await vscode.env.clipboard.writeText(list.length ? list.map(pathOf).join('\n') : cwd);
  });
  on('reveal', (m) => vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(validName(m.name) ? pathOf(m.name) : cwd)));
  on('terminal', () => { vscode.window.createTerminal({ cwd }).show(); });
  on('toggleHidden', () => vscode.workspace.getConfiguration('rstudio.files').update('showHidden', !showHidden(), vscode.ConfigurationTarget.Global));

  ctx.context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('rstudio.files.showHidden')) { refresh(false).catch(() => {}); }
  }));

  // For other features (Session > Set Working Directory > To Files Pane Location, console title menu).
  ctx.context.subscriptions.push(
    vscode.commands.registerCommand('rstudio.files.currentDir', () => cwd || defaultDir()),
    vscode.commands.registerCommand('rstudio.files.goTo', async (dir) => {
      const d = typeof dir === 'string' ? dir : dir && dir.fsPath;
      if (!d) { return; }
      ctx.select();
      await go(d);
    }));
}

module.exports = { activate };
