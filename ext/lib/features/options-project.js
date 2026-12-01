'use strict';
// Project Options model (helper of options.js; no activation of its own).
// Reads and writes the project's .Rproj file (DCF "Key: Value" lines; unknown keys, comments, blank lines
// and order are preserved, new keys go where RStudio writes them) and applies what VS Code can do as
// settings of the workspace folder (indentation, encoding, newline/whitespace, R's --save/--restore flags,
// Git), like RStudio's project-level overrides of the global options.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const G = require('./options-global');

// ---------------------------------------------------------------------------
// .Rproj (DCF)
// ---------------------------------------------------------------------------

// RStudio's order of keys (RProjectFile.cpp); a blank line separates the groups.
const KEY_GROUPS = [
  ['Version', 'ProjectId'],
  ['RestoreWorkspace', 'SaveWorkspace', 'AlwaysSaveHistory'],
  ['EnableCodeIndexing', 'UseSpacesForTab', 'NumSpacesForTab', 'Encoding'],
  ['RnwWeave', 'LaTeX'],
  ['AutoAppendNewline', 'StripTrailingWhitespace', 'LineEndingConversion'],
  ['BuildType', 'PackageUseDevtools', 'PackageCleanBeforeInstall', 'PackagePath', 'PackageInstallArgs', 'PackageBuildArgs',
    'PackageBuildBinaryArgs', 'PackageCheckArgs', 'PackageRoxygenize', 'MakefilePath', 'WebsitePath', 'CustomScriptPath'],
  ['QuitChildProcessesOnExit', 'DisableExecuteRprofile'],
];
const KEY_POS = new Map();
KEY_GROUPS.forEach((g, gi) => g.forEach((k, ki) => KEY_POS.set(k, { g: gi, i: ki })));

const KEY_RE = /^([A-Za-z][A-Za-z0-9._-]*):[ \t]?(.*)$/;

class Rproj {
  constructor(text) {
    this.eol = /\r\n/.test(text) ? '\r\n' : '\n';
    this.lines = String(text).split(/\r?\n/);
    this.finalNewline = this.lines.length > 0 && this.lines[this.lines.length - 1] === '';
    if (this.finalNewline) { this.lines.pop(); }
  }
  /** index of the line holding key, or -1 */
  find(key) { return this.lines.findIndex((l) => { const m = KEY_RE.exec(l); return m && m[1] === key; }); }
  /** last line index of the field starting at i (DCF continuation lines start with white space) */
  end(i) { let j = i; while (j + 1 < this.lines.length && /^[ \t]+\S/.test(this.lines[j + 1])) { j++; } return j; }
  get(key) {
    const i = this.find(key);
    if (i < 0) { return undefined; }
    const m = KEY_RE.exec(this.lines[i]);
    const parts = [m[2]];
    for (let j = i + 1; j <= this.end(i); j++) { parts.push(this.lines[j].trim()); }
    return parts.join(' ').trim();
  }
  keys() { return this.lines.map((l) => KEY_RE.exec(l)).filter(Boolean).map((m) => m[1]); }
  set(key, value) {
    const i = this.find(key);
    if (value === undefined || value === null) {
      if (i >= 0) { this.lines.splice(i, this.end(i) - i + 1); this.tidy(); }
      return;
    }
    const line = key + ': ' + String(value).replace(/[\r\n]+/g, ' ');
    if (i >= 0) { this.lines.splice(i, this.end(i) - i + 1, line); return; }
    this.insert(key, line);
  }
  /** Insert a new key where RStudio writes it: next to the keys of its group, else as a new block. */
  insert(key, line) {
    const pos = KEY_POS.get(key);
    const present = new Set(this.keys());
    if (pos) {
      const group = KEY_GROUPS[pos.g];
      const before = group.slice(0, pos.i).filter((k) => present.has(k));
      if (before.length) { this.lines.splice(this.end(this.find(before[before.length - 1])) + 1, 0, line); return; }
      const after = group.slice(pos.i + 1).filter((k) => present.has(k));
      if (after.length) { this.lines.splice(this.find(after[0]), 0, line); return; }
      for (let g = pos.g + 1; g < KEY_GROUPS.length; g++) {
        const k = KEY_GROUPS[g].find((x) => present.has(x));
        if (k) {
          let i = this.find(k);
          while (i > 0 && this.lines[i - 1].trim() !== '') { i--; }
          this.lines.splice(i, 0, line, '');
          return;
        }
      }
    }
    while (this.lines.length && this.lines[this.lines.length - 1].trim() === '') { this.lines.pop(); }
    if (this.lines.length) { this.lines.push(''); }
    this.lines.push(line);
  }
  tidy() {
    // no double blank lines, no blank line at the end
    this.lines = this.lines.filter((l, i, a) => !(l.trim() === '' && i > 0 && a[i - 1].trim() === ''));
    while (this.lines.length && this.lines[this.lines.length - 1].trim() === '') { this.lines.pop(); }
  }
  toString() { return this.lines.join(this.eol) + (this.finalNewline || this.lines.length ? this.eol : ''); }
}

// ---------------------------------------------------------------------------
// locating the project
// ---------------------------------------------------------------------------

/** { folder, file } of the first .Rproj at the root of a (file) workspace folder. */
function findProject() {
  for (const f of vscode.workspace.workspaceFolders || []) {
    if (f.uri.scheme !== 'file') { continue; }
    try {
      const names = fs.readdirSync(f.uri.fsPath).filter((n) => /\.Rproj$/i.test(n)).sort();
      if (names.length) { return { folder: f, file: path.join(f.uri.fsPath, names[0]) }; }
    } catch (_) { /* unreadable folder */ }
  }
  return undefined;
}
function readProject(p) {
  try { return new Rproj(fs.readFileSync(p.file, 'utf8')); } catch (_) { return undefined; }
}

// ---------------------------------------------------------------------------
// encodings (RStudio names <-> VS Code files.encoding ids)
// ---------------------------------------------------------------------------

const ENCODINGS = [
  ['UTF-8', 'utf8'], ['ISO-8859-1', 'iso88591'], ['ISO-8859-2', 'iso88592'], ['ISO-8859-7', 'iso88597'], ['ISO-8859-15', 'iso885915'],
  ['WINDOWS-1250', 'windows1250'], ['WINDOWS-1251', 'windows1251'], ['WINDOWS-1252', 'windows1252'], ['WINDOWS-1253', 'windows1253'],
  ['MACINTOSH', 'macroman'], ['KOI8-R', 'koi8r'], ['SHIFT-JIS', 'shiftjis'], ['EUC-JP', 'eucjp'], ['EUC-KR', 'euckr'],
  ['GB2312', 'gb2312'], ['GBK', 'gbk'], ['GB18030', 'gb18030'], ['BIG5', 'cp950'], ['UTF-16LE', 'utf16le'], ['UTF-16BE', 'utf16be'],
];
const toVsEncoding = (rs) => { const e = ENCODINGS.find((x) => x[0].toLowerCase() === String(rs || '').toLowerCase()); return e ? e[1] : 'utf8'; };
const toRsEncoding = (vs) => { const e = ENCODINGS.find((x) => x[1] === vs); return e ? e[0] : 'UTF-8'; };

// ---------------------------------------------------------------------------
// workspace-folder settings
// ---------------------------------------------------------------------------

const WF = () => vscode.ConfigurationTarget.WorkspaceFolder;
function folderConf(folder, languageId) { return vscode.workspace.getConfiguration(undefined, languageId ? { uri: folder.uri, languageId } : folder.uri); }
function folderValue(folder, key) {
  const i = folderConf(folder).inspect(key) || {};
  return i.workspaceFolderValue !== undefined ? i.workspaceFolderValue : i.workspaceValue;
}
async function setFolder(folder, key, value) {
  if (JSON.stringify(folderValue(folder, key)) === JSON.stringify(value)) { return; }
  await folderConf(folder).update(key, value, WF());
}
/** Plain folder setting + [r]/[rmd]/[quarto] folder overrides (a user-level [r] override would win otherwise). */
async function setFolderEditor(folder, key, value) {
  await setFolder(folder, key, value);
  for (const lang of G.R_LANGS) {
    const c = folderConf(folder, lang);
    const i = c.inspect(key) || {};
    const userLang = i.globalLanguageValue !== undefined;
    const cur = i.workspaceFolderLanguageValue !== undefined ? i.workspaceFolderLanguageValue : i.workspaceLanguageValue;
    if ((userLang || cur !== undefined) && JSON.stringify(cur) !== JSON.stringify(value)) {
      await c.update(key, value, WF(), true);
    }
  }
}

const WROTE_ARGS = 'rstudio.options.wroteConsoleArgs';

/** r.consoleArgs of the folder from the project's workspace overrides (or removed when all are "Default"). */
async function syncConsoleArgs(p, doc, state) {
  if (!p || !doc) { return; }
  const rw = doc.get('RestoreWorkspace') || 'Default';
  const sw = doc.get('SaveWorkspace') || 'Default';
  const noProfile = doc.get('DisableExecuteRprofile') === 'Yes';
  const any = rw !== 'Default' || sw !== 'Default' || noProfile;
  const current = folderValue(p.folder, 'r.consoleArgs');
  if (!any) {
    if (current !== undefined && state && state.get(WROTE_ARGS)) {
      await folderConf(p.folder).update('r.consoleArgs', undefined, WF());
      await state.update(WROTE_ARGS, false);
    }
    return;
  }
  const g = G.parseArgs(G.globalConsoleArgs());
  const restore = rw === 'Yes' ? true : rw === 'No' ? false : g.restore;
  const save = sw === 'Yes' ? 'always' : sw === 'No' ? 'never' : sw === 'Ask' ? 'ask' : g.save;
  const args = G.buildArgs(G.globalConsoleArgs(), restore, save, noProfile || g.noInitFile);
  if (JSON.stringify(current) !== JSON.stringify(args)) {
    await folderConf(p.folder).update('r.consoleArgs', args, WF());
  }
  if (state) { await state.update(WROTE_ARGS, true); }
}

function isGitRepo(folder) { return fs.existsSync(path.join(folder.uri.fsPath, '.git')); }
function gitOrigin(folder) {
  try {
    const cfg = fs.readFileSync(path.join(folder.uri.fsPath, '.git', 'config'), 'utf8');
    const m = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(cfg);
    return m ? m[1] : '';
  } catch (_) { return ''; }
}
function gitInit(folder) {
  const git = (() => { const p = G.get('git.path', null); return Array.isArray(p) ? p[0] : p; })() || 'git';
  return new Promise((resolve, reject) => execFile(git, ['init'], { cwd: folder.uri.fsPath, timeout: 20000 },
    (err, out, errOut) => (err ? reject(new Error(String(errOut || err.message).trim())) : resolve())));
}

// ---------------------------------------------------------------------------
// the options
// ---------------------------------------------------------------------------

const yn = (v) => (v ? 'Yes' : 'No');
const isYes = (v, dflt) => (v === undefined ? !!dflt : /^(yes|true)$/i.test(v));
const ROXY = ['rd', 'collate', 'namespace', 'vignette'];

/** Options of one project: get() from the .Rproj, set(v) edits doc in memory; apply* functions run after. */
function buildProjectOptions(p, doc) {
  const O = {};
  const enumKey = (id, key, dflt, values) => {
    O[id] = {
      get: () => { const v = doc.get(key); return v === undefined ? dflt : (values.find((x) => x.toLowerCase() === v.toLowerCase()) || v); },
      set: (v) => doc.set(key, v),
    };
  };
  const boolKey = (id, key, dflt, removeWhenNo) => {
    O[id] = { get: () => isYes(doc.get(key), dflt), set: (v) => doc.set(key, v ? 'Yes' : removeWhenNo ? undefined : 'No') };
  };
  const textKey = (id, key) => { O[id] = { get: () => doc.get(key) || '', set: (v) => doc.set(key, String(v || '').trim() ? String(v).trim() : undefined) }; };

  // General
  enumKey('proj.restoreWorkspace', 'RestoreWorkspace', 'Default', ['Default', 'Yes', 'No']);
  enumKey('proj.saveWorkspace', 'SaveWorkspace', 'Default', ['Default', 'Yes', 'No', 'Ask']);
  enumKey('proj.alwaysSaveHistory', 'AlwaysSaveHistory', 'Default', ['Default', 'Yes', 'No']);
  boolKey('proj.disableRprofile', 'DisableExecuteRprofile', false, true);
  for (const id of ['proj.restoreWorkspace', 'proj.saveWorkspace', 'proj.disableRprofile']) { O[id].apply = 'consoleArgs'; }
  O['proj.alwaysSaveHistory'].apply = 'env';

  // Code Editing
  boolKey('proj.codeIndexing', 'EnableCodeIndexing', true);
  boolKey('proj.useSpaces', 'UseSpacesForTab', true);
  O['proj.tabWidth'] = {
    get: () => { const n = parseInt(doc.get('NumSpacesForTab'), 10); return Number.isFinite(n) && n > 0 ? n : 2; },
    set: (v) => doc.set('NumSpacesForTab', String(Math.max(1, Math.min(16, Math.round(Number(v) || 2))))),
  };
  O['proj.useSpaces'].apply = 'indent';
  O['proj.tabWidth'].apply = 'indent';
  boolKey('proj.ensureNewline', 'AutoAppendNewline', false, true);
  O['proj.ensureNewline'].apply = 'saving';
  boolKey('proj.stripWhitespace', 'StripTrailingWhitespace', false, true);
  O['proj.stripWhitespace'].apply = 'saving';
  O['proj.lineEnding'] = {
    get: () => { const v = (doc.get('LineEndingConversion') || 'Default').toLowerCase(); return ['native', 'posix', 'windows'].includes(v) ? v : 'default'; },
    set: (v) => doc.set('LineEndingConversion', v === 'native' ? 'Native' : v === 'posix' ? 'Posix' : v === 'windows' ? 'Windows' : undefined),
    apply: 'saving',
  };
  O['proj.encoding'] = {
    get: () => toVsEncoding(doc.get('Encoding') || 'UTF-8'),
    set: (v) => doc.set('Encoding', toRsEncoding(v)),
    apply: 'saving',
  };

  // Sweave
  enumKey('proj.rnwWeave', 'RnwWeave', 'Default', ['Default', 'Sweave', 'knitr']);
  enumKey('proj.latex', 'LaTeX', 'Default', ['Default', 'pdfLaTeX', 'XeLaTeX', 'LuaLaTeX']);

  // Build Tools
  O['proj.buildType'] = {
    get: () => { const v = doc.get('BuildType'); return ['Package', 'Makefile', 'Website', 'Custom'].find((x) => v && x.toLowerCase() === v.toLowerCase()) || 'None'; },
    set: (v) => doc.set('BuildType', v === 'None' ? undefined : v),
  };
  textKey('proj.packagePath', 'PackagePath');
  boolKey('proj.useDevtools', 'PackageUseDevtools', false);
  boolKey('proj.cleanBeforeInstall', 'PackageCleanBeforeInstall', false, true);
  textKey('proj.installArgs', 'PackageInstallArgs');
  textKey('proj.buildArgs', 'PackageBuildArgs');
  textKey('proj.checkArgs', 'PackageCheckArgs');
  const roxy = () => (doc.get('PackageRoxygenize') || '').split(',').map((s) => s.trim()).filter(Boolean);
  O['proj.roxygenize'] = { get: () => roxy().length > 0, group: 'roxy' };
  for (const r of ROXY) { O['proj.roxy.' + r] = { get: () => (roxy().length ? roxy().includes(r) : r !== 'vignette'), group: 'roxy' }; }
  textKey('proj.makefilePath', 'MakefilePath');
  textKey('proj.websitePath', 'WebsitePath');
  textKey('proj.customScript', 'CustomScriptPath');

  // Git/SVN
  O['proj.vcs'] = {
    get: () => (folderValue(p.folder, 'git.enabled') === false || !isGitRepo(p.folder) ? 'none' : 'git'),
    set: async (v) => {
      if (v === 'git' && !isGitRepo(p.folder)) { await gitInit(p.folder); }
      await setFolder(p.folder, 'git.enabled', v === 'git' ? (G.get('git.enabled', true) === false ? true : undefined) : false);
    },
  };
  return O;
}

const PROJECT_GROUPS = {
  roxy: (s, doc) => {
    const on = ROXY.filter((r) => s['proj.roxy.' + r]);
    doc.set('PackageRoxygenize', s['proj.roxygenize'] && on.length ? on.join(',') : undefined);
  },
};

/** Workspace-folder settings that follow the .Rproj, per apply kind. */
const PROJECT_APPLY = {
  indent: async (p, doc) => {
    await setFolderEditor(p.folder, 'editor.insertSpaces', isYes(doc.get('UseSpacesForTab'), true));
    const n = parseInt(doc.get('NumSpacesForTab'), 10);
    await setFolderEditor(p.folder, 'editor.tabSize', Number.isFinite(n) && n > 0 ? n : 2);
  },
  saving: async (p, doc) => {
    await setFolderEditor(p.folder, 'files.insertFinalNewline', isYes(doc.get('AutoAppendNewline'), false) ? true : undefined);
    await setFolderEditor(p.folder, 'files.trimTrailingWhitespace', isYes(doc.get('StripTrailingWhitespace'), false) ? true : undefined);
    const le = (doc.get('LineEndingConversion') || '').toLowerCase();
    await setFolder(p.folder, 'files.eol', le === 'posix' ? '\n' : le === 'windows' ? '\r\n' : le === 'native' ? 'auto' : undefined);
    const enc = toVsEncoding(doc.get('Encoding') || 'UTF-8');
    await setFolderEditor(p.folder, 'files.encoding', enc === G.getR('files.encoding', 'utf8') && folderValue(p.folder, 'files.encoding') === undefined ? undefined : enc);
  },
};

/** "Yes" / "No" / undefined: the project's "Always save history" override. */
function projectHistory(doc) {
  const v = doc && doc.get('AlwaysSaveHistory');
  return v === 'Yes' || v === 'No' ? v : undefined;
}

/** Tab settings of the project for editors of files inside it (RStudio applies them to every file of the project). */
function projectIndent(doc) {
  if (!doc) { return undefined; }
  const n = parseInt(doc.get('NumSpacesForTab'), 10);
  if (!Number.isFinite(n) && doc.get('UseSpacesForTab') === undefined) { return undefined; }
  return { insertSpaces: isYes(doc.get('UseSpacesForTab'), true), tabSize: Number.isFinite(n) && n > 0 ? n : 2 };
}

module.exports = {
  activate() { /* helper module of options.js */ },
  Rproj, findProject, readProject, buildProjectOptions, PROJECT_GROUPS, PROJECT_APPLY, syncConsoleArgs, projectHistory,
  projectIndent, isGitRepo, gitOrigin, ENCODINGS, toVsEncoding, toRsEncoding, yn,
};
