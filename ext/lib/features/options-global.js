'use strict';
// Global Options model (helper of options.js; no activation of its own).
// Every option shown in the dialog has an id here, with get() (current value, read from VS Code settings)
// and set(value) (writes the VS Code / extension setting that implements it, user level). Options that
// must be written together (e.g. R's --save/--restore flags) share a group writer.
// Editor settings are read the way they apply to R documents ([r] wins over the plain setting), and are
// written to the plain setting plus every [r]/[rmd]/[quarto] override that already exists, so that a
// language override in the profile can never hide what the dialog says.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');

const G = () => vscode.ConfigurationTarget.Global;
const R_LANGS = ['r', 'rmd', 'quarto'];

function conf(scope) { return vscode.workspace.getConfiguration(undefined, scope); }
function get(key, dflt) { const v = conf().get(key); return v === undefined ? dflt : v; }
/** Value as it applies to R files. */
function getR(key, dflt) { const v = conf({ languageId: 'r' }).get(key); return v === undefined ? dflt : v; }
async function setGlobal(key, value) { await conf().update(key, value, G()); }
/** Plain user setting + the existing user-level language overrides of R documents. */
async function setEditor(key, value, langs) {
  await setGlobal(key, value);
  for (const lang of langs || R_LANGS) {
    const i = conf({ languageId: lang }).inspect(key);
    if (i && i.globalLanguageValue !== undefined) {
      await conf({ languageId: lang }).update(key, value, G(), true);
    }
  }
}
/** Only the language overrides (e.g. "[r]": { "editor.wordWrap" }). */
async function setLangs(key, value, langs) {
  for (const lang of langs) { await conf({ languageId: lang }).update(key, value, G(), true); }
}
/** Keys whose workspace / folder value hides the user value. */
function overridden(keys) {
  const out = [];
  for (const k of keys) {
    for (const scope of [undefined, { languageId: 'r' }]) {
      try {
        const i = conf(scope).inspect(k);
        if (i && (i.workspaceValue !== undefined || i.workspaceFolderValue !== undefined
          || i.workspaceLanguageValue !== undefined || i.workspaceFolderLanguageValue !== undefined)) { out.push(k); break; }
      } catch (_) { /* unknown key */ }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// R console arguments (restore / save workspace)
// ---------------------------------------------------------------------------

const ARG_FLAGS = new Set(['--save', '--no-save', '--restore', '--no-restore', '--no-restore-data', '--restore-data', '--no-init-file']);

function globalConsoleArgs() {
  const i = conf().inspect('r.consoleArgs') || {};
  const v = i.globalValue !== undefined ? i.globalValue : i.defaultValue;
  return Array.isArray(v) ? v.slice() : ['--no-save', '--no-restore'];
}
function parseArgs(args) {
  const a = new Set(args || []);
  return {
    restore: !(a.has('--no-restore') || a.has('--no-restore-data') || a.has('--vanilla')),
    save: a.has('--save') ? 'always' : (a.has('--no-save') || a.has('--vanilla')) ? 'never' : 'ask',
    noInitFile: a.has('--no-init-file') || a.has('--vanilla'),
  };
}
/** args without our flags, then: restore (no flag) / --no-restore-data, save --save / --no-save / (ask: none). */
function buildArgs(base, restore, save, noInitFile) {
  const out = (base || []).filter((x) => !ARG_FLAGS.has(x));
  if (save === 'always') { out.push('--save'); } else if (save === 'never') { out.push('--no-save'); }
  if (!restore) { out.push('--no-restore-data'); }
  if (noInitFile) { out.push('--no-init-file'); }
  return out;
}

// ---------------------------------------------------------------------------
// lists shown by the dialog
// ---------------------------------------------------------------------------

const MONO_FONTS = ['Monaco', 'Menlo', 'SF Mono', 'Courier New', 'Courier', 'Andale Mono', 'PT Mono', 'Fira Code', 'Fira Mono',
  'JetBrains Mono', 'Source Code Pro', 'Hack', 'Inconsolata', 'Cascadia Code', 'Cascadia Mono', 'Ubuntu Mono', 'IBM Plex Mono',
  'Roboto Mono', 'DejaVu Sans Mono', 'Consolas', 'Victor Mono', 'Iosevka', 'Anonymous Pro', 'Monaspace Neon', 'Lucida Console'];
const FONT_FILES = { 'SF Mono': ['sfmono', 'sfnsmono'], 'Courier New': ['couriernew'], 'Andale Mono': ['andalemono'], 'PT Mono': ['ptmono'] };

let fontCache;
/** Monospace fonts installed on this Mac (font file names under the usual font folders). */
function installedFonts() {
  if (fontCache) { return fontCache; }
  const names = new Set();
  const dirs = ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts', path.join(os.homedir(), 'Library', 'Fonts'),
    '/System/Applications/Utilities/Terminal.app/Contents/Resources/Fonts'];
  for (const d of dirs) {
    try {
      for (const f of fs.readdirSync(d)) { names.add(f.toLowerCase().replace(/[^a-z0-9]/g, '')); }
    } catch (_) { /* missing folder */ }
  }
  const has = (font) => {
    const keys = FONT_FILES[font] || [font.toLowerCase().replace(/[^a-z0-9]/g, '')];
    for (const n of names) { if (keys.some((k) => n.startsWith(k))) { return true; } }
    return false;
  };
  fontCache = MONO_FONTS.filter(has);
  return fontCache;
}
/** First family of a CSS font-family list, unquoted. */
function firstFamily(s) {
  const m = /^\s*(?:'([^']+)'|"([^"]+)"|([^,]+))/.exec(String(s || ''));
  return m ? (m[1] || m[2] || m[3]).trim() : '';
}
function familyValue(name) {
  const q = /[^A-Za-z0-9-]/.test(name) ? "'" + name + "'" : name;
  return name === 'Menlo' ? 'Menlo, monospace' : q + ', Menlo, monospace';
}

/** Color themes contributed by the installed extensions, RStudio Textmate first. */
function colorThemes() {
  const out = [];
  const seen = new Set();
  for (const ext of vscode.extensions.all) {
    const c = ext.packageJSON && ext.packageJSON.contributes;
    for (const t of (c && Array.isArray(c.themes) ? c.themes : [])) {
      const id = t.id || t.label;
      if (!id || seen.has(id)) { continue; }
      seen.add(id);
      out.push({ id, label: t.label || id, ui: t.uiTheme || 'vs', ext: ext.extensionPath, path: t.path });
    }
  }
  const rank = (t) => (t.id === 'RStudio Textmate' ? 0 : 1);
  out.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
  return out;
}

// ---- theme preview: colours of a few TextMate scopes, read from the theme file ----

function readJsonc(file) {
  let s = fs.readFileSync(file, 'utf8');
  // strip comments (outside strings) and trailing commas
  s = s.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str || '');
  s = s.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(s);
}
function loadTheme(file, depth) {
  const j = readJsonc(file);
  let colors = {};
  let rules = [];
  if (j.include && depth < 5) {
    try {
      const inc = loadTheme(path.join(path.dirname(file), j.include), depth + 1);
      colors = inc.colors;
      rules = inc.rules;
    } catch (_) { /* broken include */ }
  }
  colors = Object.assign({}, colors, j.colors || {});
  if (Array.isArray(j.tokenColors)) {
    rules = rules.concat(j.tokenColors);
  } else if (typeof j.tokenColors === 'string') {
    try {
      const tm = parsePlist(fs.readFileSync(path.join(path.dirname(file), j.tokenColors), 'utf8'));
      if (tm && Array.isArray(tm.settings)) { rules = rules.concat(tm.settings); }
    } catch (_) { /* unreadable tmTheme */ }
  }
  return { colors, rules };
}
/** Minimal plist (XML) reader for .tmTheme files: dict, array, key, string, integer, real, true, false. */
function parsePlist(xml) {
  const re = /<(\/?)(dict|array|key|string|integer|real|true|false|date|data)(\s*\/)?>|([^<]+)/g;
  const decode = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const body = String(xml).replace(/<\?xml[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<!--[\s\S]*?-->/g, '').replace(/<\/?plist[^>]*>/g, '');
  const toks = [];
  let m;
  while ((m = re.exec(body))) { if (m[4] === undefined) { toks.push({ close: !!m[1], tag: m[2], empty: !!m[3] }); } else if (toks.length && !toks[toks.length - 1].close && ['key', 'string', 'integer', 'real', 'date', 'data'].includes(toks[toks.length - 1].tag)) { toks[toks.length - 1].text = (toks[toks.length - 1].text || '') + m[4]; } }
  let i = 0;
  const value = () => {
    const t = toks[i++];
    if (!t) { return undefined; }
    if (t.tag === 'dict') {
      const o = {};
      if (t.empty) { return o; }
      while (toks[i] && !(toks[i].close && toks[i].tag === 'dict')) {
        const k = toks[i++];
        if (k.tag !== 'key') { continue; }
        if (!k.empty) { i++; } // </key>
        o[decode(k.text || '')] = value();
      }
      i++;
      return o;
    }
    if (t.tag === 'array') {
      const a = [];
      if (t.empty) { return a; }
      while (toks[i] && !(toks[i].close && toks[i].tag === 'array')) { a.push(value()); }
      i++;
      return a;
    }
    if (t.tag === 'true' || t.tag === 'false') { return t.tag === 'true'; }
    const text = decode(t.text || '');
    if (!t.empty) { i++; } // closing tag
    return t.tag === 'integer' || t.tag === 'real' ? Number(text) : text;
  };
  return value();
}
const PREVIEW_SCOPES = {
  comment: 'comment.line.number-sign.r', string: 'string.quoted.double.r', number: 'constant.numeric.r',
  keyword: 'keyword.control.r', op: 'keyword.operator.assignment.r', fn: 'entity.name.function.r',
  call: 'support.function.r', constant: 'constant.language.r', param: 'variable.parameter.r', plain: 'source.r',
};
function scopeColor(rules, scope) {
  let best;
  let bestLen = -1;
  for (const r of rules) {
    if (!r || !r.settings) { continue; }
    if (!r.scope) {
      if (bestLen < 0 && r.settings.foreground) { best = r.settings; bestLen = 0; }
      continue;
    }
    const sels = Array.isArray(r.scope) ? r.scope : String(r.scope).split(',');
    for (let sel of sels) {
      sel = sel.trim().split(/\s+/).pop(); // descendant selectors: match on the last part
      if (sel && (scope === sel || scope.startsWith(sel + '.')) && sel.length >= bestLen && (r.settings.foreground || r.settings.fontStyle !== undefined)) {
        best = Object.assign({}, best && sel.length === bestLen ? best : {}, r.settings);
        bestLen = sel.length;
      }
    }
  }
  return best ? { fg: best.foreground, style: best.fontStyle } : {};
}
function themePreview(id) {
  const t = colorThemes().find((x) => x.id === id);
  if (!t) { return null; }
  const dark = /dark|black/.test(t.ui) && !/light/.test(t.ui);
  const base = { bg: dark ? '#1e1e1e' : '#ffffff', fg: dark ? '#d4d4d4' : '#000000', dark };
  try {
    const { colors, rules } = loadTheme(path.join(t.ext, t.path), 0);
    const out = Object.assign(base, {
      bg: colors['editor.background'] || base.bg,
      fg: colors['editor.foreground'] || base.fg,
      lineNo: colors['editorLineNumber.foreground'] || (dark ? '#858585' : '#999999'),
      selection: colors['editor.selectionBackground'] || (dark ? '#264f78' : '#add6ff'),
      tokens: {},
    });
    for (const [k, s] of Object.entries(PREVIEW_SCOPES)) { out.tokens[k] = scopeColor(rules, s); }
    return out;
  } catch (_) {
    return Object.assign(base, { tokens: {} });
  }
}

/** Terminal profiles that exist on this Mac: { id, label }. */
function shellProfiles() {
  const profiles = get('terminal.integrated.profiles.osx', {}) || {};
  const out = [];
  const exists = (p) => {
    if (!p) { return false; }
    if (path.isAbsolute(p)) { return fs.existsSync(p); }
    return (process.env.PATH || '/usr/bin:/bin').split(':').concat(['/bin', '/usr/bin', '/opt/homebrew/bin', '/usr/local/bin'])
      .some((d) => fs.existsSync(path.join(d, p)));
  };
  for (const [name, p] of Object.entries(profiles)) {
    if (!p || typeof p !== 'object') { continue; }
    const paths = Array.isArray(p.path) ? p.path : [p.path];
    if (p.source || paths.some(exists)) {
      const label = { zsh: 'Zsh', bash: 'Bash', fish: 'Fish', tmux: 'tmux', pwsh: 'PowerShell' }[name] || name;
      out.push({ id: name, label });
    }
  }
  return out;
}

const SPELL_PACKS = {
  'british-english': ['en-GB', 'English (United Kingdom)'], 'canadian-english': ['en-CA', 'English (Canada)'],
  'australian-english': ['en-AU', 'English (Australia)'], bulgarian: ['bg', 'Bulgarian'], catalan: ['ca', 'Catalan'],
  czech: ['cs', 'Czech'], danish: ['da', 'Danish'], dutch: ['nl', 'Dutch'], french: ['fr', 'French'], german: ['de', 'German'],
  greek: ['el', 'Greek'], hungarian: ['hu', 'Hungarian'], indonesian: ['id', 'Indonesian'], italian: ['it', 'Italian'],
  latvian: ['lv', 'Latvian'], lithuanian: ['lt', 'Lithuanian'], 'norwegian-bokmal': ['nb', 'Norwegian'], polish: ['pl', 'Polish'],
  portuguese: ['pt-PT', 'Portuguese (Portugal)'], 'portuguese-brazilian': ['pt-BR', 'Portuguese (Brazil)'],
  romanian: ['ro', 'Romanian'], russian: ['ru', 'Russian'], slovak: ['sk', 'Slovak'], slovenian: ['sl', 'Slovenian'],
  spanish: ['es', 'Spanish'], swedish: ['sv', 'Swedish'], ukrainian: ['uk', 'Ukrainian'], vietnamese: ['vi', 'Vietnamese'],
};
/** RStudio's dictionary languages that cSpell can check here (English is built in, others need their dictionary extension). */
function spellLanguages() {
  const out = [['en', 'English (United States)'], ['en-GB', 'English (United Kingdom)']];
  for (const [suffix, entry] of Object.entries(SPELL_PACKS)) {
    if (vscode.extensions.getExtension('streetsidesoftware.code-spell-checker-' + suffix) && !out.some((o) => o[0] === entry[0])) {
      out.push(entry);
    }
  }
  return out.slice(0, 2).concat(out.slice(2).sort((a, b) => a[1].localeCompare(b[1])));
}

// ---------------------------------------------------------------------------
// Claude Code page: its main settings, as declared by the installed extension
// ---------------------------------------------------------------------------

const CLAUDE_EXT = 'anthropic.claude-code';
const CLAUDE_KEYS = [
  ['claudeCode.preferredLocation', 'Open Claude Code in:', { sidebar: 'Side bar (next to the RStudio panes)', panel: 'Bottom panel' }],
  ['claudeCode.initialPermissionMode', 'Initial permission mode:', { default: 'Ask before edits', manual: 'Manual', acceptEdits: 'Accept edits', plan: 'Plan mode', bypassPermissions: 'Bypass permissions' }],
  ['claudeCode.useTerminal', 'Launch Claude in the terminal instead of the native UI'],
  ['claudeCode.useCtrlEnterToSend', 'Use ⌘Enter to send prompts (Enter inserts a new line)'],
  ['claudeCode.autosave', 'Save files before Claude reads or writes them'],
  ['claudeCode.attachOpenFile', 'Add the file open in the editor to messages'],
  ['claudeCode.attachSelection', 'Add the selected text to messages'],
  ['claudeCode.showFixActions', 'Show “Fix with Claude Code” where the editor reports a problem'],
  ['claudeCode.respectGitIgnore', 'Respect .gitignore when searching files'],
  ['claudeCode.escapeStopsClaude', 'Escape stops Claude while it works'],
  ['claudeCode.promptSuggestions', 'Suggest a next prompt after Claude replies'],
  ['claudeCode.focusView', 'Focus view: hide tool calls, show only prompts and replies'],
];
function claudeItems() {
  const ext = vscode.extensions.getExtension(CLAUDE_EXT);
  if (!ext) { return null; }
  const c = ext.packageJSON && ext.packageJSON.contributes && ext.packageJSON.contributes.configuration;
  const props = Object.assign({}, ...(Array.isArray(c) ? c : [c]).filter(Boolean).map((x) => x.properties || {}));
  const items = [];
  for (const [key, label, enumLabels] of CLAUDE_KEYS) {
    const p = props[key];
    if (!p) { continue; }
    const tooltip = String(p.markdownDescription || p.description || '').replace(/\s+/g, ' ').trim();
    if (p.type === 'boolean') {
      items.push({ type: 'check', id: 'claude:' + key, label, tooltip, dflt: p.default === undefined ? false : !!p.default });
    } else if (Array.isArray(p.enum)) {
      const options = p.enum.map((v) => [String(v), (enumLabels && enumLabels[v]) || String(v)]);
      if (p.default === undefined) { options.unshift(['', '(Default)']); }
      items.push({ type: 'select', id: 'claude:' + key, label, options, tooltip, dflt: p.default === undefined ? '' : String(p.default) });
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// the options
// ---------------------------------------------------------------------------

const ZOOMS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];
const pctToLevel = (p) => Math.round((Math.log(p / 100) / Math.log(1.2)) * 1000) / 1000;
const levelToPct = (l) => Math.round(100 * Math.pow(1.2, Number(l) || 0));

const SPELL_UPPER = '/\\b[A-Z][A-Z0-9]*[A-Z][A-Z0-9]*s?\\b/g';
const SPELL_DIGITS = '/\\b[A-Za-z]*\\d[A-Za-z0-9]*\\b/g';
async function toggleIgnore(pattern, on) {
  const i = conf().inspect('cSpell.ignoreRegExpList') || {};
  const list = Array.isArray(i.globalValue) ? i.globalValue.slice() : [];
  const has = list.includes(pattern);
  if (on && !has) { list.push(pattern); } else if (!on && has) { list.splice(list.indexOf(pattern), 1); } else { return; }
  await setGlobal('cSpell.ignoreRegExpList', list.length ? list : undefined);
}
function ignoreHas(pattern) {
  const i = conf().inspect('cSpell.ignoreRegExpList') || {};
  return Array.isArray(i.globalValue) && i.globalValue.includes(pattern);
}

/** Every option: get() and either set(value) or group (written by GROUPS[group](state)). keys: settings it touches. */
function buildOptions(ctx) {
  const O = {};
  const simple = (id, key, dflt, opts) => {
    O[id] = Object.assign({ keys: [key], get: () => get(key, dflt), set: (v) => setGlobal(key, v) }, opts || {});
  };
  const editor = (id, key, dflt, toVal, fromVal, langs) => {
    O[id] = {
      keys: [key],
      get: () => (fromVal ? fromVal(getR(key, dflt)) : getR(key, dflt)),
      set: (v) => setEditor(key, toVal ? toVal(v) : v, langs),
    };
  };

  // ---- General ----
  O['general.rPath'] = {
    keys: ['r.consolePath', 'r.executablePath'],
    get: () => get('r.consolePath', '') || get('r.executablePath', '') || ctx.defaultR(),
    set: async (v) => { await setGlobal('r.consolePath', v); await setGlobal('r.executablePath', v); },
  };
  simple('general.defaultWd', 'rstudio.general.defaultWorkingDirectory', '~');
  O['general.restoreLastProject'] = {
    keys: ['window.restoreWindows'],
    get: () => get('window.restoreWindows', 'all') !== 'none',
    set: (v) => setGlobal('window.restoreWindows', v ? (get('window.restoreWindows', 'all') === 'none' ? 'all' : get('window.restoreWindows', 'all')) : 'none'),
  };
  O['general.restoreRData'] = { keys: ['r.consoleArgs'], get: () => parseArgs(globalConsoleArgs()).restore, group: 'consoleArgs' };
  O['general.saveWorkspace'] = { keys: ['r.consoleArgs'], get: () => parseArgs(globalConsoleArgs()).save, group: 'consoleArgs' };
  simple('general.alwaysSaveHistory', 'rstudio.general.alwaysSaveHistory', true);
  O['general.notifyUpdates'] = {
    keys: ['update.mode'],
    get: () => !['none', 'manual'].includes(get('update.mode', 'default')),
    set: (v) => setGlobal('update.mode', v ? 'default' : 'manual'),
  };
  O['general.fullPathInTitle'] = {
    keys: ['window.title'],
    get: () => /\$\{(folderPath|rootPath)\}/.test(get('window.title', '')),
    set: (v) => {
      let t = get('window.title', '${activeEditorShort}${separator}${rootName}');
      if (v) {
        t = /\$\{(rootName|folderName)\}/.test(t) ? t.replace(/\$\{(rootName|folderName)\}/, '${rootPath}') : t + '${separator}${rootPath}';
      } else {
        t = t.replace(/\$\{(folderPath|rootPath)\}/, '${rootName}');
      }
      return setGlobal('window.title', t);
    },
  };

  // ---- Code > Editing ----
  O['code.insertMatching'] = {
    keys: ['editor.autoClosingBrackets', 'editor.autoClosingQuotes'],
    get: () => getR('editor.autoClosingBrackets', 'languageDefined') !== 'never',
    set: async (v) => { await setEditor('editor.autoClosingBrackets', v ? 'always' : 'never'); await setEditor('editor.autoClosingQuotes', v ? 'always' : 'never'); },
  };
  simple('code.nativePipe', 'rstudio.useNativePipe', true);
  editor('code.reindentOnPaste', 'editor.formatOnPaste', false);
  editor('code.insertSpaces', 'editor.insertSpaces', true);
  editor('code.tabWidth', 'editor.tabSize', 2, (v) => Math.max(1, Math.min(16, Math.round(Number(v) || 2))));
  editor('code.detectIndent', 'editor.detectIndentation', false);
  O['code.softWrapR'] = {
    keys: ['editor.wordWrap'],
    get: () => getR('editor.wordWrap', 'off') !== 'off',
    set: (v) => setLangs('editor.wordWrap', v ? 'on' : 'off', ['r']),
  };
  editor('code.surround', 'editor.autoSurround', 'languageDefined', null, (v) => (v === 'brackets' ? 'languageDefined' : v));
  O['code.snippets'] = {
    keys: ['editor.snippetSuggestions'],
    get: () => getR('editor.snippetSuggestions', 'inline') !== 'none',
    set: (v) => setEditor('editor.snippetSuggestions', v ? 'inline' : 'none'),
  };

  // ---- Code > Display ----
  O['code.highlightWord'] = {
    keys: ['editor.occurrencesHighlight', 'editor.selectionHighlight'],
    get: () => { const v = getR('editor.occurrencesHighlight', 'singleFile'); return v !== 'off' && v !== false; },
    set: async (v) => { await setEditor('editor.occurrencesHighlight', v ? 'singleFile' : 'off'); await setEditor('editor.selectionHighlight', !!v); },
  };
  editor('code.highlightLine', 'editor.renderLineHighlight', 'line', (v) => (v ? 'line' : 'none'), (v) => v !== 'none');
  O['code.lineNumbers'] = { keys: ['editor.lineNumbers'], get: () => getR('editor.lineNumbers', 'on') !== 'off', group: 'lineNumbers' };
  O['code.relativeLineNumbers'] = { keys: ['editor.lineNumbers'], get: () => getR('editor.lineNumbers', 'on') === 'relative', group: 'lineNumbers' };
  O['code.showMargin'] = { keys: ['editor.rulers'], get: () => (getR('editor.rulers', []) || []).length > 0, group: 'margin' };
  O['code.marginColumn'] = {
    keys: ['editor.rulers'],
    get: () => { const r = (getR('editor.rulers', []) || [])[0]; return typeof r === 'number' ? r : (r && r.column) || 80; },
    group: 'margin',
  };
  editor('code.showInvisibles', 'editor.renderWhitespace', 'selection', (v) => (v ? 'all' : 'none'), (v) => v === 'all' || v === 'boundary' || v === 'trailing');
  editor('code.indentGuides', 'editor.guides.indentation', true, (v) => v === 'gray', (v) => (v ? 'gray' : 'none'));
  O['code.blinkingCursor'] = {
    keys: ['editor.cursorBlinking', 'terminal.integrated.cursorBlinking'],
    get: () => getR('editor.cursorBlinking', 'blink') !== 'solid',
    set: async (v) => { await setEditor('editor.cursorBlinking', v ? 'blink' : 'solid'); await setGlobal('terminal.integrated.cursorBlinking', !!v); },
  };
  editor('code.scrollPastEnd', 'editor.scrollBeyondLastLine', true);
  editor('code.dragDrop', 'editor.dragAndDrop', true);
  editor('code.colorPreview', 'editor.colorDecorators', true);
  editor('code.rainbowParens', 'editor.bracketPairColorization.enabled', true);

  // ---- Code > Saving ----
  editor('code.ensureNewline', 'files.insertFinalNewline', false);
  editor('code.stripWhitespace', 'files.trimTrailingWhitespace', false);
  simple('code.restoreCursor', 'workbench.editor.restoreViewState', true);
  O['code.lineEnding'] = {
    keys: ['files.eol'],
    get: () => { const v = get('files.eol', 'auto'); return v === '\n' ? 'posix' : v === '\r\n' ? 'windows' : 'native'; },
    set: (v) => setGlobal('files.eol', v === 'posix' ? '\n' : v === 'windows' ? '\r\n' : 'auto'),
  };
  editor('code.encoding', 'files.encoding', 'utf8');
  O['code.autoSaveBlur'] = { keys: ['files.autoSave'], get: () => ['onFocusChange', 'onWindowChange'].includes(get('files.autoSave', 'off')), group: 'autosave' };
  O['code.autoSaveIdle'] = {
    keys: ['files.autoSave', 'files.hotExit'],
    get: () => (get('files.autoSave', 'off') === 'afterDelay' ? 'commit' : get('files.hotExit', 'onExit') === 'off' ? 'none' : 'backup'),
    group: 'autosave',
  };
  O['code.autoSaveDelay'] = { keys: ['files.autoSaveDelay'], get: () => get('files.autoSaveDelay', 1000), group: 'autosave' };

  // ---- Code > Completion ----
  O['code.completions'] = {
    keys: ['editor.quickSuggestions', 'editor.suggestOnTriggerCharacters'],
    get: () => {
      const q = getR('editor.quickSuggestions', true);
      const on = q === true || q === 'on' || (q && typeof q === 'object' && Object.values(q).some((x) => x === true || x === 'on' || x === 'inline'));
      if (on) { return 'auto'; }
      return getR('editor.suggestOnTriggerCharacters', true) ? 'triggered' : 'manual';
    },
    set: async (v) => {
      const qs = v === 'auto' ? { other: 'on', comments: 'off', strings: 'on' } : { other: 'off', comments: 'off', strings: 'off' };
      await setEditor('editor.quickSuggestions', qs);
      await setEditor('editor.suggestOnTriggerCharacters', v !== 'manual');
    },
  };
  editor('code.paramHints', 'editor.parameterHints.enabled', true);
  editor('code.tabCompletion', 'editor.tabCompletion', 'off', (v) => (v ? 'on' : 'off'), (v) => v !== 'off');
  editor('code.completionDelay', 'editor.quickSuggestionsDelay', 10, (v) => Math.max(0, Math.min(5000, Math.round(Number(v) || 0))));

  // ---- Code > Diagnostics ----
  simple('code.diagnosticsR', 'r.lsp.diagnostics', true);

  // ---- Console ----
  O['console.scrollback'] = {
    keys: ['terminal.integrated.scrollback'],
    get: () => get('terminal.integrated.scrollback', 1000),
    set: (v) => setGlobal('terminal.integrated.scrollback', Math.max(100, Math.min(1000000, Math.round(Number(v) || 1000)))),
  };
  O['console.focusAfterRun'] = {
    keys: ['r.source.focus'],
    get: () => get('r.source.focus', 'editor') === 'terminal',
    set: (v) => setGlobal('r.source.focus', v ? 'terminal' : 'editor'),
  };

  // ---- Appearance ----
  O['appearance.zoom'] = {
    keys: ['window.zoomLevel'],
    get: () => levelToPct(get('window.zoomLevel', 0)),
    set: (v) => setGlobal('window.zoomLevel', pctToLevel(Number(v) || 100)),
  };
  O['appearance.font'] = {
    keys: ['editor.fontFamily', 'terminal.integrated.fontFamily'],
    get: () => firstFamily(getR('editor.fontFamily', 'Menlo')),
    set: async (v) => { await setEditor('editor.fontFamily', familyValue(v)); await setGlobal('terminal.integrated.fontFamily', familyValue(v)); },
  };
  O['appearance.fontSize'] = {
    keys: ['editor.fontSize', 'terminal.integrated.fontSize'],
    get: () => Math.round(Number(getR('editor.fontSize', 12)) * 0.75 * 2) / 2,
    set: async (v) => {
      const px = Math.max(6, Math.round(Number(v) * 4 / 3));
      await setEditor('editor.fontSize', px);
      await setGlobal('terminal.integrated.fontSize', px);
    },
  };
  simple('appearance.helpFontSize', 'rstudio.help.fontSize', 10);
  simple('appearance.theme', 'workbench.colorTheme', 'RStudio Textmate');

  // ---- Pane Layout ----
  O['panes.layout'] = {
    keys: ['rstudio.panes.layout'],
    get: () => normalizeLayout(get('rstudio.panes.layout', {}), ctx.tabs),
    set: (v) => {
      const l = normalizeLayout(v, ctx.tabs);
      const out = { top: l.top, bottom: l.bottom };
      if (l.hidden.length) { out.hidden = l.hidden; }
      return setGlobal('rstudio.panes.layout', out);
    },
  };

  // ---- Packages ----
  simple('packages.cran', 'rstudio.packages.cranMirror', '');
  simple('packages.secure', 'rstudio.packages.secureDownload', true);

  // ---- R Markdown ----
  simple('rmd.showOutline', 'rstudio.rmarkdown.showOutline', false);
  O['rmd.softWrap'] = {
    keys: ['editor.wordWrap'],
    get: () => conf({ languageId: 'rmd' }).get('editor.wordWrap', 'off') !== 'off',
    set: (v) => setLangs('editor.wordWrap', v ? 'on' : 'off', ['rmd', 'quarto']),
  };
  simple('rmd.previewIn', 'rstudio.rmarkdown.previewIn', 'window');
  simple('rmd.knitDir', 'r.rmarkdown.knit.defaults.knitWorkingDirectory', 'document directory');
  simple('rmd.chunkToolbar', 'rstudio.rmarkdown.chunkToolbar', true);
  simple('rmd.inline', 'rstudio.rmarkdown.chunkOutputInline', true);

  // ---- Python ----
  O['python.interpreter'] = {
    keys: ['rstudio.python.interpreter'],
    get: () => get('rstudio.python.interpreter', ''),
    set: async (v) => {
      await setGlobal('rstudio.python.interpreter', v || undefined);
      if (v && vscode.extensions.getExtension('ms-python.python')) {
        await setGlobal('python.defaultInterpreterPath', v);
      }
    },
  };

  // ---- Sweave ----
  simple('sweave.weave', 'rstudio.sweave.weaveRnwUsing', 'Sweave');
  simple('sweave.latex', 'rstudio.sweave.latexProgram', 'pdflatex');
  simple('sweave.pdfPreview', 'rstudio.sweave.pdfPreview', 'vscode');

  // ---- Spelling ----
  simple('spelling.language', 'cSpell.language', 'en');
  simple('spelling.realtime', 'cSpell.enabled', true);
  O['spelling.ignoreUpper'] = { keys: ['cSpell.ignoreRegExpList'], get: () => ignoreHas(SPELL_UPPER), set: (v) => toggleIgnore(SPELL_UPPER, v) };
  O['spelling.ignoreNumbers'] = { keys: ['cSpell.ignoreRegExpList'], get: () => ignoreHas(SPELL_DIGITS), set: (v) => toggleIgnore(SPELL_DIGITS, v) };

  // ---- Git/SVN ----
  simple('git.enabled', 'git.enabled', true);
  O['git.path'] = {
    keys: ['git.path'],
    get: () => { const p = get('git.path', null); return Array.isArray(p) ? p[0] || '' : p || ''; },
    set: (v) => setGlobal('git.path', v || undefined),
  };

  // ---- Terminal ----
  simple('terminal.shell', 'terminal.integrated.defaultProfile.osx', 'zsh');
  O['terminal.initialDir'] = {
    keys: ['terminal.integrated.cwd'],
    get: () => {
      const c = get('terminal.integrated.cwd', '');
      if (!c) { return 'project'; }
      return ['~', '${userHome}', os.homedir()].includes(c) ? 'home' : c;
    },
    set: (v) => setGlobal('terminal.integrated.cwd', v === 'project' ? undefined : v === 'home' ? os.homedir() : v),
  };
  O['terminal.confirmKill'] = {
    keys: ['terminal.integrated.confirmOnKill'],
    get: () => get('terminal.integrated.confirmOnKill', 'editor') !== 'never',
    set: (v) => setGlobal('terminal.integrated.confirmOnKill', v ? 'always' : 'never'),
  };

  // ---- Accessibility ----
  O['a11y.reduceMotion'] = {
    keys: ['workbench.reduceMotion'],
    get: () => get('workbench.reduceMotion', 'auto') === 'on',
    set: (v) => setGlobal('workbench.reduceMotion', v ? 'on' : 'off'),
  };
  simple('a11y.tabFocus', 'editor.tabFocusMode', false);
  O['a11y.screenReader'] = {
    keys: ['editor.accessibilitySupport'],
    get: () => get('editor.accessibilitySupport', 'auto') === 'on',
    set: (v) => setGlobal('editor.accessibilitySupport', v ? 'on' : 'off'),
  };

  // ---- Claude Code ----
  for (const it of claudeItems() || []) {
    const key = it.id.slice('claude:'.length);
    O[it.id] = {
      keys: [key],
      get: () => { const v = get(key); return v === undefined || v === null ? it.dflt : v; },
      set: (v) => setGlobal(key, v === '' ? undefined : v),
    };
  }
  return O;
}

const GROUPS = {
  consoleArgs: async (s) => {
    await setGlobal('r.consoleArgs', buildArgs(globalConsoleArgs(), !!s['general.restoreRData'], s['general.saveWorkspace'], parseArgs(globalConsoleArgs()).noInitFile));
  },
  lineNumbers: (s) => setEditor('editor.lineNumbers', !s['code.lineNumbers'] ? 'off' : s['code.relativeLineNumbers'] ? 'relative' : 'on'),
  margin: (s) => {
    const col = Math.max(1, Math.min(500, Math.round(Number(s['code.marginColumn']) || 80)));
    return setEditor('editor.rulers', s['code.showMargin'] ? [col] : []);
  },
  autosave: async (s) => {
    const idle = s['code.autoSaveIdle'];
    const mode = idle === 'commit' ? 'afterDelay' : s['code.autoSaveBlur'] ? 'onFocusChange' : 'off';
    await setGlobal('files.autoSave', mode);
    await setGlobal('files.autoSaveDelay', Math.max(100, Math.round(Number(s['code.autoSaveDelay']) || 1000)));
    await setGlobal('files.hotExit', idle === 'none' ? 'off' : 'onExit');
  },
};

/** { top:[ids], bottom:[ids], hidden:[ids] } with every known tab exactly once. */
function normalizeLayout(l, tabs) {
  const ids = (tabs || []).map((t) => t.id);
  const known = new Set(ids);
  const seen = new Set();
  const out = { top: [], bottom: [], hidden: [] };
  for (const q of ['top', 'bottom', 'hidden']) {
    for (const id of (l && Array.isArray(l[q]) ? l[q] : [])) {
      if (known.has(id) && !seen.has(id)) { seen.add(id); out[q].push(id); }
    }
  }
  for (const t of tabs || []) { if (!seen.has(t.id)) { out[t.quadrant === 'top' ? 'top' : 'bottom'].push(t.id); } }
  return out;
}

module.exports = {
  activate() { /* helper module of options.js */ },
  buildOptions, GROUPS, overridden, conf, get, getR, setGlobal, setEditor, R_LANGS,
  globalConsoleArgs, parseArgs, buildArgs, installedFonts, colorThemes, themePreview, shellProfiles, spellLanguages,
  claudeItems, normalizeLayout, ZOOMS, firstFamily, familyValue, levelToPct, pctToLevel,
};
