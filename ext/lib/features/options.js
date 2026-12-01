'use strict';
// RStudio's Tools > Global Options… and Tools > Project Options… dialogs, the Tools menu (quick pick) and
// Compile PDF for Sweave documents (the Sweave options need it).
//
// The dialogs are editor-area webview panels drawn like RStudio's modal Options dialog
// (media/dialogs/options/*). Every option maps to the VS Code / extension setting that implements it
// (options-global.js), to R behaviour through environment variables read by R/features/options.R, or, for
// Project Options, to the project's .Rproj file plus workspace-folder settings (options-project.js).

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const G = require('./options-global');
const P = require('./options-project');
const { run, rBinaries, writeScript, removeScript } = require('../rutil');

let TABS = [];
try { TABS = require('../panes').TABS || []; } catch (_) { TABS = []; }
const TAB_LABELS = {
  environment: 'Environment', history: 'History', connections: 'Connections', build: 'Build', git: 'VCS', files: 'Files',
  plots: 'Plots', packages: 'Packages', help: 'Help', viewer: 'Viewer', presentation: 'Presentation', tutorial: 'Tutorial',
};
const PAGE_ALIASES = {
  panes: 'paneLayout', 'pane layout': 'paneLayout', panelayout: 'paneLayout', layout: 'paneLayout', cran: 'packages',
  'r markdown': 'rmarkdown', rmd: 'rmarkdown', 'git/svn': 'git', vcs: 'git', claudecode: 'claude', 'claude code': 'claude',
  spellcheck: 'spelling', a11y: 'accessibility', build: 'build', 'build tools': 'build', 'code editing': 'code',
};

const warn = (where, err) => { try { console.warn('[rstudio-mode] options ' + where + ': ' + (err && err.message ? err.message : err)); } catch (_) { /* ignore */ } };
const exec = (c, ...a) => vscode.commands.executeCommand(c, ...a);
const home = os.homedir();
const expandHome = (p) => (p && /^~(?=$|\/)/.test(p) ? home + p.slice(1) : p);
const tilde = (p) => (p && (p === home || p.startsWith(home + '/')) ? '~' + p.slice(home.length) : p);

// ---------------------------------------------------------------------------
// R, Rscript, interpreters
// ---------------------------------------------------------------------------

function configuredR() {
  const p = G.get('r.executablePath', '') || G.get('r.consolePath', '');
  return p ? expandHome(p) : '';
}
function rscriptPath() {
  const r = configuredR();
  if (r && path.isAbsolute(r)) {
    const rs = path.join(path.dirname(r), 'Rscript');
    if (fs.existsSync(rs)) { return rs; }
  }
  return rBinaries().Rscript;
}
async function rVersionOf(bin) {
  try {
    const { stdout, stderr } = await run(expandHome(bin), ['--version'], { timeout: 15000 });
    const m = /R version (\d+\.\d+\.\d+)/.exec(stdout + '\n' + stderr);
    return m ? m[1] : undefined;
  } catch (_) { return undefined; }
}
function detectR() {
  const out = new Set();
  for (const p of ['/opt/homebrew/bin/R', '/usr/local/bin/R', '/Library/Frameworks/R.framework/Resources/bin/R']) { if (fs.existsSync(p)) { out.add(p); } }
  try {
    const v = '/Library/Frameworks/R.framework/Versions';
    for (const d of fs.readdirSync(v)) {
      const p = path.join(v, d, 'Resources', 'bin', 'R');
      if (d !== 'Current' && fs.existsSync(p)) { out.add(p); }
    }
  } catch (_) { /* no framework R */ }
  try {
    const rig = path.join(home, '.local', 'share', 'rig');
    for (const d of fs.readdirSync(rig)) { const p = path.join(rig, d, 'bin', 'R'); if (fs.existsSync(p)) { out.add(p); } }
  } catch (_) { /* no rig */ }
  return [...out];
}
function detectPython() {
  const out = new Set();
  const add = (p) => { try { if (p && fs.existsSync(p) && fs.statSync(p).isFile()) { out.add(p); } } catch (_) { /* ignore */ } };
  for (const f of vscode.workspace.workspaceFolders || []) {
    if (f.uri.scheme === 'file') { for (const v of ['.venv', 'venv', 'env']) { add(path.join(f.uri.fsPath, v, 'bin', 'python')); } }
  }
  for (const d of (process.env.PATH || '').split(':').concat(['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'])) { add(path.join(d, 'python3')); }
  const glob = (dir, sub) => { try { for (const e of fs.readdirSync(dir)) { add(path.join(dir, e, sub)); } } catch (_) { /* missing */ } };
  glob(path.join(home, '.pyenv', 'versions'), 'bin/python');
  glob(path.join(home, '.virtualenvs'), 'bin/python');
  for (const c of ['miniconda3', 'anaconda3', 'miniforge3', 'mambaforge', '.local/share/r-miniconda', 'Library/r-miniconda', 'Library/r-miniconda-arm64']) {
    add(path.join(home, c, 'bin', 'python'));
    glob(path.join(home, c, 'envs'), 'bin/python');
  }
  return [...out];
}
function sshPublicKey() {
  for (const n of ['id_ed25519.pub', 'id_ecdsa.pub', 'id_rsa.pub']) {
    const p = path.join(home, '.ssh', n);
    if (fs.existsSync(p)) { return p; }
  }
  return '';
}

// ---------------------------------------------------------------------------
// CRAN mirrors (fetched lazily, built-in list as fallback)
// ---------------------------------------------------------------------------

function parseCsv(text) {
  const rows = [];
  let row = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else { q = false; } } else { f += c; }
    } else if (c === '"') { q = true; } else if (c === ',') { row.push(f); f = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') { i++; }
      row.push(f); f = '';
      if (row.length > 1) { rows.push(row); }
      row = [];
    } else { f += c; }
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function mirrorsFromCsv(text) {
  const rows = parseCsv(text);
  const h = rows.shift() || [];
  const ix = (n) => h.indexOf(n);
  if (ix('URL') < 0) { throw new Error('unexpected mirror list'); }
  return rows.filter((r) => r[ix('OK')] === '1' && /^https:/.test(r[ix('URL')] || ''))
    .map((r) => ({ name: r[ix('Name')].replace(/\s*\[https\]\s*$/, '').replace(/^0-Cloud$/, 'Global (CDN)'), host: r[ix('Host')] || '', url: r[ix('URL')] }));
}
let mirrorCache;
function fallbackMirrors(context) {
  try { return JSON.parse(fs.readFileSync(context.asAbsolutePath(path.join('media', 'dialogs', 'options', 'cran-mirrors.json')), 'utf8')); } catch (_) { return []; }
}
async function cranMirrors(context) {
  if (mirrorCache) { return { mirrors: mirrorCache, fresh: true }; }
  try {
    const res = await fetch('https://cran.r-project.org/CRAN_mirrors.csv', { signal: AbortSignal.timeout(8000) });
    if (!res.ok) { throw new Error('HTTP ' + res.status); }
    const list = mirrorsFromCsv(await res.text());
    if (!list.length) { throw new Error('empty mirror list'); }
    mirrorCache = list;
    return { mirrors: list, fresh: true };
  } catch (err) {
    warn('mirrors', err);
    return { mirrors: fallbackMirrors(context), fresh: false };
  }
}

// ---------------------------------------------------------------------------
// activation
// ---------------------------------------------------------------------------

function activate(context, api) {
  api = api || {};
  const panels = {}; // mode -> panel
  const lastEnv = new Map();

  const setREnv = (name, value) => {
    const v = value === undefined || value === null ? '' : String(value);
    if (lastEnv.get(name) === v) { return; }
    lastEnv.set(name, v);
    try { if (api.setREnv) { api.setREnv(name, v); } } catch (err) { warn('setREnv', err); }
  };
  const project = () => { const p = P.findProject(); return p ? { p, doc: P.readProject(p) } : undefined; };

  /** Environment of new R consoles from the current settings (+ the project's overrides). */
  function syncREnv() {
    try {
      setREnv('RSTUDIO_MODE_CRAN', G.get('rstudio.packages.cranMirror', ''));
      setREnv('RSTUDIO_MODE_SECURE_DL', G.get('rstudio.packages.secureDownload', true) ? '1' : '0');
      const pr = project();
      const ph = pr && P.projectHistory(pr.doc);
      const hist = ph ? ph === 'Yes' : !!G.get('rstudio.general.alwaysSaveHistory', true);
      setREnv('RSTUDIO_MODE_SAVE_HISTORY', hist ? '1' : '0');
      const folders = (vscode.workspace.workspaceFolders || []).filter((f) => f.uri.scheme === 'file');
      const wd = expandHome(G.get('rstudio.general.defaultWorkingDirectory', '~') || '~');
      setREnv('RSTUDIO_MODE_DEFAULT_WD', folders.length ? '' : wd);
      setREnv('RSTUDIO_MODE_PYTHON', expandHome(G.get('rstudio.python.interpreter', '') || ''));
    } catch (err) { warn('env', err); }
  }

  /** Push R-side options into a running console that is idle (best effort; new sessions read the environment). */
  async function liveUpdateR() {
    try {
      if (!api.panes || !api.panes.rState || !api.panes.rState()) { return; }
      await api.panes.rpc('options_apply', {
        cran: G.get('rstudio.packages.cranMirror', ''),
        secure: G.get('rstudio.packages.secureDownload', true) ? '1' : '0',
        history: lastEnv.get('RSTUDIO_MODE_SAVE_HISTORY') || '0',
        python: expandHome(G.get('rstudio.python.interpreter', '') || ''),
      }, 3000);
    } catch (_) { /* R busy or not running: applied at next start */ }
  }
  async function rCran() {
    try {
      if (!api.panes || !api.panes.rState || !api.panes.rState()) { return ''; }
      const r = await api.panes.rpc('options_get', {}, 1500);
      return r && typeof r.cran === 'string' && r.cran !== '@CRAN@' ? r.cran : '';
    } catch (_) { return ''; }
  }

  // ---- context key: is there an .Rproj? ----
  const updateContext = () => {
    exec('setContext', 'rstudio.options.hasRproj', !!P.findProject()).then(undefined, () => {});
  };
  updateContext();
  syncREnv();
  const watchers = [];
  const watch = () => {
    for (const w of watchers.splice(0)) { w.dispose(); }
    for (const f of vscode.workspace.workspaceFolders || []) {
      if (f.uri.scheme !== 'file') { continue; }
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(f, '*.Rproj'));
      const on = () => { updateContext(); syncREnv(); indentApplied.clear(); applyProjectIndent(); };
      w.onDidCreate(on); w.onDidDelete(on); w.onDidChange(on);
      watchers.push(w);
    }
  };
  watch();
  context.subscriptions.push({ dispose: () => watchers.forEach((w) => w.dispose()) });
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => { watch(); updateContext(); syncREnv(); }));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (['rstudio.packages', 'rstudio.general', 'rstudio.python'].some((k) => e.affectsConfiguration(k))) { syncREnv(); }
  }));

  // ---- project indentation applied to the editors of the project's files (like RStudio) ----
  const indentApplied = new Set();
  function applyProjectIndent() {
    try {
      const pr = project();
      if (!pr || !pr.doc) { return; }
      const ind = P.projectIndent(pr.doc);
      if (!ind) { return; }
      const root = pr.p.folder.uri.fsPath + path.sep;
      for (const ed of vscode.window.visibleTextEditors) {
        const d = ed.document;
        const key = d.uri.toString();
        if (indentApplied.has(key) || d.uri.scheme !== 'file' || !d.uri.fsPath.startsWith(root) || d.languageId === 'makefile') { continue; }
        const i = vscode.workspace.getConfiguration('editor', d).inspect('tabSize') || {};
        if (i.workspaceFolderValue !== undefined || i.workspaceValue !== undefined || i.workspaceLanguageValue !== undefined || i.workspaceFolderLanguageValue !== undefined) { continue; }
        indentApplied.add(key);
        if (ed.options.tabSize !== ind.tabSize || ed.options.insertSpaces !== ind.insertSpaces) {
          ed.options = { tabSize: ind.tabSize, insertSpaces: ind.insertSpaces };
        }
      }
    } catch (err) { warn('indent', err); }
  }
  applyProjectIndent();
  context.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(applyProjectIndent));
  context.subscriptions.push(vscode.workspace.onDidCloseTextDocument((d) => indentApplied.delete(d.uri.toString())));

  // ---- R Markdown: "Show document outline by default" ----
  const outlined = new Set();
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(async (ed) => {
    try {
      if (!ed || !['rmd', 'quarto'].includes(ed.document.languageId) || !G.get('rstudio.rmarkdown.showOutline', false)) { return; }
      const key = ed.document.uri.toString();
      if (outlined.has(key)) { return; }
      outlined.add(key);
      await exec('outline.focus');
      await exec('workbench.action.focusActiveEditorGroup');
    } catch (err) { warn('outline', err); }
  }));
  context.subscriptions.push(vscode.workspace.onDidCloseTextDocument((d) => outlined.delete(d.uri.toString())));

  // ---------------------------------------------------------------------------
  // dialog panel
  // ---------------------------------------------------------------------------

  const ctx = {
    tabs: TABS.map((t) => ({ id: t.id, quadrant: t.quadrant })),
    defaultR: () => rBinaries().R,
  };

  function readValues(O) {
    const v = {};
    for (const [id, o] of Object.entries(O)) {
      try { v[id] = o.get(); } catch (err) { warn('get ' + id, err); }
    }
    return v;
  }

  async function globalMeta() {
    const O = G.buildOptions(ctx);
    const rPath = O['general.rPath'].get();
    const version = await rVersionOf(rPath);
    const fonts = G.installedFonts().slice();
    const curFont = O['appearance.font'].get();
    if (curFont && !fonts.includes(curFont)) { fonts.unshift(curFont); }
    const shells = G.shellProfiles().map((s) => [s.id, s.label]);
    const td = O['terminal.initialDir'].get();
    const termDirs = [['project', 'Project directory'], ['home', 'Home directory']];
    if (td !== 'project' && td !== 'home') { termDirs.push([td, tilde(td)]); }
    const claude = G.claudeItems();
    return {
      home,
      rVersionLabel: version ? 'R ' + version + (fs.existsSync(expandHome(rPath)) ? '' : '') : 'R was not found at this path',
      fonts: fonts.map((f) => [f, f]),
      themes: G.colorThemes().map((t) => ({ id: t.id, label: t.label })),
      zooms: G.ZOOMS.map((z) => [z, z + '%']),
      encodings: P.ENCODINGS.map(([rs, vs]) => [vs, rs]),
      shells,
      termDirs,
      spellLangs: G.spellLanguages(),
      claude: claude && claude.length ? claude : null,
      hasCSpell: !!vscode.extensions.getExtension('streetsidesoftware.code-spell-checker'),
      tabs: TABS.map((t) => ({ id: t.id, label: TAB_LABELS[t.id] || t.id })),
      rCran: await rCran(),
      mirrors: mirrorCache || fallbackMirrors(context),
      sshKey: sshPublicKey(),
    };
  }

  function projectMeta(pr) {
    return {
      home,
      projectName: path.basename(pr.p.file, path.extname(pr.p.file)),
      projectFile: pr.p.file,
      isGit: P.isGitRepo(pr.p.folder),
      origin: P.gitOrigin(pr.p.folder),
      encodings: P.ENCODINGS.map(([rs, vs]) => [vs, rs]),
      vcsList: [['none', '(None)'], ['git', 'Git']],
    };
  }

  async function initMessage(mode, page, tab) {
    if (mode === 'project') {
      const pr = project();
      if (!pr || !pr.doc) { throw new Error('No .Rproj file in the workspace folder.'); }
      return { type: 'init', mode, page, tab, values: readValues(P.buildProjectOptions(pr.p, pr.doc)), meta: projectMeta(pr) };
    }
    return { type: 'init', mode, page, tab, values: readValues(G.buildOptions(ctx)), meta: await globalMeta() };
  }

  async function applyGlobal(changes) {
    const O = G.buildOptions(ctx);
    const state = Object.assign(readValues(O), changes);
    const errors = [];
    const groups = new Set();
    const keys = new Set();
    for (const [id, v] of Object.entries(changes)) {
      const o = O[id];
      if (!o) { continue; }
      (o.keys || []).forEach((k) => keys.add(k));
      if (o.group) { groups.add(o.group); continue; }
      try { await o.set(v); } catch (err) { errors.push(id.replace(/^[^.:]+[.:]/, '') + ': ' + (err && err.message ? err.message : err)); }
    }
    for (const g of groups) {
      try { await G.GROUPS[g](state); } catch (err) { errors.push(g + ': ' + (err && err.message ? err.message : err)); }
    }
    // keep the project's own --save/--restore overrides in step with the global ones
    if (groups.has('consoleArgs')) {
      try { const pr = project(); if (pr && pr.doc) { await P.syncConsoleArgs(pr.p, pr.doc, context.workspaceState); } } catch (err) { errors.push(err.message); }
    }
    syncREnv();
    await liveUpdateR();
    const notes = [];
    const hidden = G.overridden([...keys]);
    if (hidden.length) { notes.push('Overridden by this workspace’s settings: ' + hidden.join(', ') + '.'); }
    if (['r.consoleArgs', 'r.consolePath', 'r.executablePath'].some((k) => keys.has(k))) { notes.push('Restart R (⇧⌘0) for the R session options to take effect.'); }
    const O2 = G.buildOptions(ctx);
    return { values: readValues(O2), errors, notes, meta: { rCran: await rCran() } };
  }

  async function applyProject(changes) {
    const pr = project();
    if (!pr || !pr.doc) { return { errors: ['The .Rproj file is gone.'] }; }
    const { p, doc } = pr;
    const before = doc.toString();
    const O = P.buildProjectOptions(p, doc);
    const state = Object.assign(readValues(O), changes);
    const errors = [];
    const groups = new Set();
    const applies = new Set();
    for (const [id, v] of Object.entries(changes)) {
      const o = O[id];
      if (!o) { continue; }
      if (o.apply) { applies.add(o.apply); }
      if (o.group) { groups.add(o.group); continue; }
      try { await o.set(v); } catch (err) { errors.push(err && err.message ? err.message : String(err)); }
    }
    for (const g of groups) { P.PROJECT_GROUPS[g](state, doc); }
    if (doc.toString() !== before) {
      try { fs.writeFileSync(p.file, doc.toString()); } catch (err) { errors.push('Could not write ' + path.basename(p.file) + ': ' + err.message); }
    }
    for (const a of applies) {
      try {
        if (a === 'consoleArgs') { await P.syncConsoleArgs(p, doc, context.workspaceState); } else if (a === 'env') { syncREnv(); await liveUpdateR(); } else { await P.PROJECT_APPLY[a](p, doc); }
      } catch (err) { errors.push(err && err.message ? err.message : String(err)); }
    }
    if (applies.has('indent')) { indentApplied.clear(); }
    const notes = applies.has('consoleArgs') ? ['Restart R (⇧⌘0) for the workspace options to take effect.'] : [];
    const fresh = project();
    return { values: fresh && fresh.doc ? readValues(P.buildProjectOptions(fresh.p, fresh.doc)) : {}, errors, notes, meta: fresh ? projectMeta(fresh) : {} };
  }

  async function pick(m, mode) {
    const kind = m.kind;
    if (kind === 'rpath') {
      const found = detectR();
      const items = [];
      for (const r of found) {
        items.push({ label: tilde(r), description: 'R ' + ((await rVersionOf(r)) || '?'), path: r });
      }
      items.push({ label: '$(folder-opened) Browse…', browse: true });
      const sel = await vscode.window.showQuickPick(items, { placeHolder: 'Choose R Installation', title: 'Choose R Installation' });
      if (!sel) { return {}; }
      let p = sel.path;
      if (sel.browse) {
        const uri = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, openLabel: 'Choose R', title: 'Choose the R executable', defaultUri: vscode.Uri.file('/opt/homebrew/bin') });
        if (!uri || !uri[0]) { return {}; }
        p = uri[0].fsPath;
      }
      const v = await rVersionOf(p);
      if (!v) { return { error: p + ' is not an R executable (“R --version” failed).' }; }
      return { path: p, label: 'R ' + v };
    }
    if (kind === 'python') {
      const items = detectPython().map((p) => ({ label: tilde(p), path: p }));
      items.push({ label: '$(folder-opened) Browse…', browse: true });
      const sel = await vscode.window.showQuickPick(items, { placeHolder: 'Choose Python Interpreter', title: 'Choose Python Interpreter' });
      if (!sel) { return {}; }
      if (!sel.browse) { return { path: sel.path }; }
      const uri = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, openLabel: 'Choose Python', title: 'Choose the Python interpreter' });
      return uri && uri[0] ? { path: uri[0].fsPath } : {};
    }
    const pr = mode === 'project' ? project() : undefined;
    const root = pr ? pr.p.folder.uri.fsPath : undefined;
    const folder = kind === 'folder' || kind === 'projfolder';
    const cur = m.current ? (root && !path.isAbsolute(expandHome(m.current)) ? path.join(root, m.current) : expandHome(m.current)) : root || home;
    const uri = await vscode.window.showOpenDialog({
      canSelectFiles: !folder, canSelectFolders: folder, canSelectMany: false,
      defaultUri: vscode.Uri.file(fs.existsSync(cur) ? cur : home),
      openLabel: folder ? 'Choose Folder' : 'Choose File',
    });
    if (!uri || !uri[0]) { return {}; }
    let p = uri[0].fsPath;
    if (kind === 'projfolder' || kind === 'projfile') {
      if (root && (p === root || p.startsWith(root + path.sep))) { p = path.relative(root, p); }
      return { path: p };
    }
    if (kind === 'folder') { return { path: tilde(p) }; }
    return { path: p };
  }

  const COMMANDS_ALLOWED = new Set(['workbench.action.openSnippets', 'workbench.action.openGlobalKeybindings', 'workbench.action.openSettings', 'claude-vscode.sidebar.open']);

  function openPanel(mode, page, tab) {
    const existing = panels[mode];
    if (existing) {
      existing.reveal(vscode.ViewColumn.Active, false);
      if (page) { existing.webview.postMessage({ type: 'select', page, tab }); }
      return;
    }
    const mediaRoot = vscode.Uri.joinPath(context.extensionUri, 'media', 'dialogs', 'options');
    const panel = vscode.window.createWebviewPanel('rstudio.options.' + mode, mode === 'project' ? 'Project Options' : 'Options',
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [mediaRoot] });
    panels[mode] = panel;
    try { panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'images', 'tools.svg'); } catch (_) { /* optional */ }
    const nonce = crypto.randomBytes(16).toString('base64');
    const res = (f) => panel.webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, f));
    const csp = panel.webview.cspSource;
    panel.webview.html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${csp} data:; style-src ${csp} 'unsafe-inline'; font-src ${csp}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${res('dialog.css')}">
<title>${mode === 'project' ? 'Project Options' : 'Options'}</title>
</head><body>
<div class="dlg" role="dialog" aria-labelledby="title">
  <div class="titlebar"><span class="title" id="title">${mode === 'project' ? 'Project Options' : 'Options'}</span>
    <button type="button" class="x" id="close" title="Close" aria-label="Close"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div>
  <div class="main">
    <nav class="cats" id="cats" role="tablist" aria-label="Categories"></nav>
    <section class="page" id="page" role="tabpanel"></section>
  </div>
  <div class="footer"><span class="status" id="status" role="status"></span>
    <button type="button" class="btn primary" id="ok">OK</button>
    <button type="button" class="btn" id="cancel">Cancel</button>
    <button type="button" class="btn" id="apply" disabled>Apply</button>
  </div>
</div>
<script nonce="${nonce}">window.RS_OPT_BOOT = ${JSON.stringify({ mode })};</script>
<script nonce="${nonce}" src="${res('pages.js')}"></script>
<script nonce="${nonce}" src="${res('dialog.js')}"></script>
</body></html>`;

    const reply = (m, result) => panel.webview.postMessage({ type: 'reply', reqId: m.reqId, result });
    let firstPage = page;
    let firstTab = tab;
    panel.webview.onDidReceiveMessage(async (m) => {
      try {
        if (!m || typeof m.type !== 'string') { return; }
        switch (m.type) {
          case 'ready': {
            const msg = await initMessage(mode, firstPage, firstTab);
            firstPage = undefined;
            firstTab = undefined;
            panel.webview.postMessage(msg);
            break;
          }
          case 'cancel':
            panel.dispose();
            break;
          case 'apply': {
            const changes = m.changes && typeof m.changes === 'object' ? m.changes : {};
            const result = mode === 'project' ? await applyProject(changes) : await applyGlobal(changes);
            reply(m, result);
            if (m.close && !(result.errors && result.errors.length)) { panel.dispose(); }
            break;
          }
          case 'pick':
            reply(m, await pick(m, mode));
            break;
          case 'mirrors':
            reply(m, await cranMirrors(context));
            break;
          case 'themePreview':
            reply(m, { preview: G.themePreview(String(m.id || '')) });
            break;
          case 'sshKey': {
            const f = sshPublicKey();
            if (!f) { reply(m, { error: 'No SSH public key in ~/.ssh.' }); break; }
            reply(m, { path: f, key: fs.readFileSync(f, 'utf8').trim() });
            break;
          }
          case 'copy':
            if (typeof m.text === 'string') { await vscode.env.clipboard.writeText(m.text); }
            break;
          case 'command':
            if (COMMANDS_ALLOWED.has(m.command)) {
              await exec(m.command, ...(Array.isArray(m.args) ? m.args : []));
              if (m.close) { panel.dispose(); }
            }
            break;
          default:
            break;
        }
      } catch (err) {
        warn(m && m.type, err);
        if (m && m.reqId !== undefined) { reply(m, { error: err && err.message ? err.message : String(err), errors: [err && err.message ? err.message : String(err)] }); }
        if (m && m.type === 'ready') {
          vscode.window.showErrorMessage('RStudio: ' + (err && err.message ? err.message : err));
          panel.dispose();
        }
      }
    }, undefined, context.subscriptions);
    panel.onDidDispose(() => { if (panels[mode] === panel) { delete panels[mode]; } }, undefined, context.subscriptions);
  }

  function pageArg(arg) {
    let page;
    let tab;
    if (typeof arg === 'string') { page = arg; } else if (arg && typeof arg === 'object' && !(arg instanceof vscode.Uri)) { page = arg.page; tab = arg.tab; }
    if (typeof page === 'string') { const k = page.toLowerCase(); page = PAGE_ALIASES[k] || PAGE_ALIASES[k.replace(/\s+/g, '')] || page; }
    return { page, tab };
  }

  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (err) { warn(id, err); vscode.window.showErrorMessage('RStudio: ' + (err && err.message ? err.message : err)); return undefined; }
  }));

  reg('rstudio.globalOptions', (arg) => { const { page, tab } = pageArg(arg); openPanel('global', page, tab); });
  reg('rstudio.projectOptions', async (arg) => {
    if (!P.findProject()) {
      const pick2 = await vscode.window.showInformationMessage('Project Options are available when the folder open in this window has an .Rproj file.', 'New Project…');
      if (pick2) {
        const all = await vscode.commands.getCommands(true);
        const cmd = ['rstudio.newProject', 'rstudio.project.new'].find((c) => all.includes(c));
        if (cmd) { await exec(cmd); }
      }
      return;
    }
    const { page, tab } = pageArg(arg);
    openPanel('project', page, tab);
  });
  reg('rstudio.toolsMenu', () => toolsMenu());
  reg('rstudio.compilePdf', (uri) => compilePdf(uri));

  // ---------------------------------------------------------------------------
  // Tools menu
  // ---------------------------------------------------------------------------

  async function toolsMenu() {
    const all = new Set(await vscode.commands.getCommands(true));
    const first = (ids) => (Array.isArray(ids) ? ids : [ids]).find((c) => all.has(c));
    const SEP = null;
    const defs = [
      ['Install Packages…', ['rstudio.installPackages', 'r.helpPanel.installPackages']],
      ['Check for Package Updates…', ['rstudio.updatePackages', 'rstudio.checkPackageUpdates', 'rstudio.packages.update', 'r.helpPanel.updateInstalledPackages']],
      SEP,
      ['Browse Addins…', ['rstudio.addins.browse', 'rstudio.addins']],
      SEP,
      ['Terminal ▸ New Terminal', 'workbench.action.terminal.new', '⌥⇧R'],
      ['Terminal ▸ Move Focus to Terminal', 'workbench.action.terminal.focus', '⌥⇧M'],
      SEP,
      ['Keyboard Shortcuts Help', 'rstudio.shortcutsHelp', '⌥⇧K'],
      ['Modify Keyboard Shortcuts…', ['rstudio.modifyShortcuts', 'workbench.action.openGlobalKeybindings']],
      SEP,
      ['Project Options…', P.findProject() ? 'rstudio.projectOptions' : []],
      ['Global Options…', 'rstudio.globalOptions', '⌘,'],
    ];
    const items = [];
    for (const d of defs) {
      if (d === SEP) {
        if (items.length && items[items.length - 1].kind !== vscode.QuickPickItemKind.Separator) { items.push({ label: '', kind: vscode.QuickPickItemKind.Separator }); }
        continue;
      }
      const cmd = first(d[1]);
      if (cmd) { items.push({ label: d[0], description: d[2] || '', cmd }); }
    }
    while (items.length && items[items.length - 1].kind === vscode.QuickPickItemKind.Separator) { items.pop(); }
    const sel = await vscode.window.showQuickPick(items, { placeHolder: 'Tools', title: 'Tools' });
    if (sel && sel.cmd) { await exec(sel.cmd); }
  }

  // ---------------------------------------------------------------------------
  // Compile PDF (Sweave / knitr .Rnw), following the Sweave options
  // ---------------------------------------------------------------------------

  let compileOut;
  let compiling = false;
  function pdfViewerInstalled() {
    for (const ext of vscode.extensions.all) {
      const ce = ext.packageJSON && ext.packageJSON.contributes && ext.packageJSON.contributes.customEditors;
      if (Array.isArray(ce) && ce.some((e) => (e.selector || []).some((s) => /\.pdf$/i.test(s.filenamePattern || '')))) { return true; }
    }
    return false;
  }
  async function compilePdf(uri) {
    const ed = vscode.window.activeTextEditor;
    const target = uri instanceof vscode.Uri ? uri : ed && ed.document.uri;
    if (!target || target.scheme !== 'file' || !/\.(rnw|snw|nw)$/i.test(target.fsPath)) {
      vscode.window.showWarningMessage('Compile PDF works on Sweave documents (.Rnw).');
      return;
    }
    if (compiling) { vscode.window.showInformationMessage('A PDF is already being compiled.'); return; }
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === target.toString());
    if (doc && doc.isDirty) { await doc.save(); }
    const pr = project();
    const inProject = pr && pr.doc && target.fsPath.startsWith(pr.p.folder.uri.fsPath + path.sep);
    let weave = inProject ? pr.doc.get('RnwWeave') : undefined;
    if (!weave || weave === 'Default') { weave = G.get('rstudio.sweave.weaveRnwUsing', 'Sweave'); }
    let latex = inProject ? pr.doc.get('LaTeX') : undefined;
    if (!latex || latex === 'Default') { latex = G.get('rstudio.sweave.latexProgram', 'pdflatex'); }
    latex = String(latex).toLowerCase();
    if (!['pdflatex', 'xelatex', 'lualatex'].includes(latex)) { latex = 'pdflatex'; }
    const file = target.fsPath;
    const dir = path.dirname(file);
    const base = path.basename(file);
    const stem = base.replace(/\.[^.]+$/, '');
    const q = (s) => JSON.stringify(s);
    const code = String(weave).toLowerCase() === 'knitr'
      ? 'if (!requireNamespace("knitr", quietly = TRUE)) stop("The knitr package is needed to weave with knitr (Tools > Global Options > Sweave)"); knitr::knit2pdf(' + q(base) + ', compiler = ' + q(latex) + ')'
      : 'utils::Sweave(' + q(base) + '); tools::texi2pdf(' + q(stem + '.tex') + ', clean = TRUE)';
    if (!compileOut) { compileOut = vscode.window.createOutputChannel('Compile PDF'); context.subscriptions.push(compileOut); }
    compileOut.clear();
    compileOut.appendLine('==> ' + (String(weave).toLowerCase() === 'knitr' ? 'knitr' : 'Sweave') + ' + ' + latex + ': ' + tilde(file));
    compileOut.show(true);
    const env = Object.assign({}, process.env, { PDFLATEX: latex });
    const pathDirs = (env.PATH || '').split(':');
    for (const d of ['/Library/TeX/texbin', '/opt/homebrew/bin', '/usr/local/bin']) { if (!pathDirs.includes(d) && fs.existsSync(d)) { pathDirs.push(d); } }
    env.PATH = pathDirs.join(':');
    compiling = true;
    let ok = false;
    try {
      ok = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Compiling PDF…', cancellable: true }, (progress, token) =>
        new Promise((resolve) => {
          // a script file, not -e: R's front end halves the backslashes of -e code
          const script = writeScript(code);
          const child = spawn(rscriptPath(), ['--no-save', '--no-restore', script], { cwd: dir, env });
          child.on('close', () => removeScript(script));
          child.stdout.on('data', (b) => compileOut.append(b.toString()));
          child.stderr.on('data', (b) => compileOut.append(b.toString()));
          child.on('error', (err) => { compileOut.appendLine(String(err.message)); resolve(false); });
          child.on('close', (status) => resolve(status === 0));
          token.onCancellationRequested(() => { try { child.kill(); } catch (_) { /* gone */ } });
        }));
    } finally {
      compiling = false;
    }
    const pdf = path.join(dir, stem + '.pdf');
    if (!ok || !fs.existsSync(pdf)) {
      const a = await vscode.window.showErrorMessage('Compile PDF failed for ' + base + '.', 'Show Output');
      if (a) { compileOut.show(false); }
      return;
    }
    compileOut.appendLine('Output created: ' + path.basename(pdf));
    const how = G.get('rstudio.sweave.pdfPreview', 'vscode');
    if (how === 'none') { return; }
    if (how === 'vscode' && pdfViewerInstalled()) {
      await exec('vscode.open', vscode.Uri.file(pdf), { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
    } else {
      await vscode.env.openExternal(vscode.Uri.file(pdf));
    }
  }
}

module.exports = { activate, parseCsv, mirrorsFromCsv };
