'use strict';
// RStudio main toolbar, Help menu items and shared helpers for the chrome-*.js features.
// VS Code has no customizable top toolbar, so the toolbar is a row of compact status bar items at the
// left end of the status bar, in RStudio's order:  ☰ (menu) | New File ▾ | New Project | Open | Save | Save All
// | Go to file/function | Addins ▾.   The Command Center in the title bar is the "Go to file/function" box.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const exec = (c, ...a) => vscode.commands.executeCommand(c, ...a);

/** Set of every registered command id (fresh each call: other features register theirs while we start). */
async function commandSet() {
  try { return new Set(await vscode.commands.getCommands(true)); } catch (e) { return new Set(); }
}

const SYMBOLS = {
  cmd: '⌘', meta: '⌘', ctrl: '⌃', alt: '⌥', option: '⌥', shift: '⇧',
  enter: '↩', return: '↩', up: '↑', down: '↓', left: '←', right: '→', backspace: '⌫', delete: '⌦', tab: '⇥',
  escape: '⎋', esc: '⎋', space: '␣', pageup: '⇞', pagedown: '⇟', home: '↖', end: '↘',
  '[equal]': '=', '[minus]': '-', '[period]': '.', '[comma]': ',', '[slash]': '/', '[backslash]': '\\',
};
const MOD_ORDER = ['ctrl', 'alt', 'shift', 'cmd'];

/** "cmd+shift+alt+p" or chord "cmd+k cmd+s" -> "⌥⇧⌘P" (macOS order: ⌃ ⌥ ⇧ ⌘). */
function fmtKey(key) {
  if (!key) { return ''; }
  return String(key).trim().split(/\s+/).map((chord) => {
    const parts = chord.toLowerCase().split('+');
    let last = parts.pop();
    if (last === '' && parts.length) { last = '+'; }
    const mods = new Set(parts.map((m) => (m === 'meta' || m === 'win' || m === 'super' ? 'cmd' : m === 'option' ? 'alt' : m)));
    const sym = MOD_ORDER.filter((m) => mods.has(m)).map((m) => SYMBOLS[m]).join('');
    const k = SYMBOLS[last] || (/^f\d+$/.test(last) ? last.toUpperCase() : last.length === 1 ? last.toUpperCase() : last);
    return sym + k;
  }).join(' ');
}

/** Documents created by "New File" when rstudio.newFile (the dialog feature) is not available. */
const NEW_DOCS = [
  { id: 'r', label: 'R Script', language: 'r', content: '' },
  { id: 'rmd', label: 'R Markdown…', language: 'rmd', content: '---\ntitle: "Untitled"\nauthor: ""\ndate: "`r Sys.Date()`"\noutput: html_document\n---\n\n```{r setup, include=FALSE}\nknitr::opts_chunk$set(echo = TRUE)\n```\n\n## R Markdown\n\nThis is an R Markdown document.\n\n```{r}\nsummary(cars)\n```\n' },
  { id: 'quarto', label: 'Quarto Document…', language: 'quarto', content: '---\ntitle: "Untitled"\nformat: html\neditor: visual\n---\n\n## Quarto\n\n```{r}\n1 + 1\n```\n' },
  { id: 'text', label: 'Text File', language: 'plaintext', content: '' },
  { id: 'markdown', label: 'Markdown File', language: 'markdown', content: '' },
  { id: 'sql', label: 'SQL Script', language: 'sql', content: '' },
  { id: 'cpp', label: 'C++ File', language: 'cpp', content: '' },
];

async function newDocument(arg) {
  let id = typeof arg === 'string' ? arg : arg && arg.type;
  if (id === 'rscript') { id = 'r'; }
  const spec = NEW_DOCS.find((d) => d.id === id);
  if (!spec) { return undefined; }
  const doc = await vscode.workspace.openTextDocument({ language: spec.language, content: spec.content });
  return vscode.window.showTextDocument(doc, { preview: false });
}

const CHEAT_SHEETS = [
  ['Cheat Sheets (all)', 'https://rstudio.github.io/cheatsheets/'],
  ['RStudio IDE', 'https://rstudio.github.io/cheatsheets/rstudio-ide.pdf'],
  ['Base R', 'https://rstudio.github.io/cheatsheets/base-r.pdf'],
  ['Data Transformation with dplyr', 'https://rstudio.github.io/cheatsheets/data-transformation.pdf'],
  ['Data Visualization with ggplot2', 'https://rstudio.github.io/cheatsheets/data-visualization.pdf'],
  ['Data Tidying with tidyr', 'https://rstudio.github.io/cheatsheets/tidyr.pdf'],
  ['Data Import with readr', 'https://rstudio.github.io/cheatsheets/data-import.pdf'],
  ['Apply Functions with purrr', 'https://rstudio.github.io/cheatsheets/purrr.pdf'],
  ['Dates and Times with lubridate', 'https://rstudio.github.io/cheatsheets/lubridate.pdf'],
  ['Factors with forcats', 'https://rstudio.github.io/cheatsheets/factors.pdf'],
  ['Regular Expressions', 'https://rstudio.github.io/cheatsheets/regex.pdf'],
  ['R Markdown', 'https://rstudio.github.io/cheatsheets/rmarkdown.pdf'],
  ['Quarto', 'https://rstudio.github.io/cheatsheets/quarto.pdf'],
  ['Shiny', 'https://rstudio.github.io/cheatsheets/shiny.pdf'],
];

function activate(context, api) {
  const sub = (d) => { context.subscriptions.push(d); return d; };
  const reg = (id, fn) => sub(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (err) {
      console.warn('[rstudio-mode] ' + id + ': ' + (err && err.message ? err.message : err));
      return undefined;
    }
  }));
  const open = (url) => vscode.env.openExternal(vscode.Uri.parse(url));

  // ---- New File ▾ ------------------------------------------------------------------------------
  reg('rstudio.newDocument', newDocument);
  reg('rstudio.chrome.newFile', async () => {
    // RStudio: the toolbar button opens the same list as File > New File (R Script, R Markdown, ...).
    const all = await commandSet();
    if (all.has('rstudio.newFile')) { return exec('rstudio.newFile'); }
    const pick = await vscode.window.showQuickPick(
      NEW_DOCS.map((d) => ({ label: d.label, id: d.id })), { placeHolder: 'New File', title: 'New File' });
    return pick ? newDocument(pick.id) : undefined;
  });
  reg('rstudio.chrome.newProject', async () => {
    const all = await commandSet();
    if (all.has('rstudio.newProject')) { return exec('rstudio.newProject'); }
    return vscode.window.showWarningMessage('New Project is not available in this session.');
  });

  // ---- Help menu ---------------------------------------------------------------------------------
  reg('rstudio.help.rHelp', async () => {
    const all = await commandSet();
    if (all.has('rstudio.help.show')) { return exec('rstudio.help.show', { path: '/doc/html/index.html' }); }
    return exec('r.showHelp');
  });
  reg('rstudio.help.cheatSheets', async () => {
    const pick = await vscode.window.showQuickPick(
      CHEAT_SHEETS.map(([label, url]) => ({ label, description: url.replace('https://', ''), url })),
      { title: 'Cheat Sheets', placeHolder: 'Open a cheat sheet in the browser', matchOnDescription: true });
    return pick ? open(pick.url) : undefined;
  });
  reg('rstudio.help.docs', () => open('https://docs.posit.co/ide/user/'));
  reg('rstudio.help.about', async () => {
    let ver = '';
    try { ver = JSON.parse(fs.readFileSync(path.join(context.extensionPath, 'package.json'), 'utf8')).version; } catch (e) { /* ignore */ }
    let rver = '';
    try { const st = api.panes && api.panes.rState && api.panes.rState(); rver = (st && st.version) || ''; } catch (e) { /* ignore */ }
    if (!rver) { try { rver = (await require('../rutil').rVersion()) || ''; } catch (e) { /* ignore */ } }
    const lines = [
      'RStudio Mode ' + ver,
      'VS Code ' + vscode.version + (rver ? '  |  ' + (/^\d/.test(String(rver)) ? 'R ' : '') + String(rver) : ''),
      'VS Code profile that looks and behaves like RStudio (light "Modern" theme), with Claude Code as the only addition.',
    ];
    const pick = await vscode.window.showInformationMessage(lines[0], { modal: true, detail: lines.slice(1).join('\n') }, 'Keyboard Shortcuts', 'RStudio Docs');
    if (pick === 'Keyboard Shortcuts') { return exec('rstudio.shortcutsHelp'); }
    if (pick === 'RStudio Docs') { return open('https://docs.posit.co/ide/user/'); }
    return undefined;
  });

  // ---- Toolbar (status bar items, left aligned) --------------------------------------------------
  // Priorities: higher = further left. Left of everything else VS Code and other features add.
  const P = 100000;
  const items = [];
  const add = (key, text, tooltip, command, extra) => {
    const it = vscode.window.createStatusBarItem('rstudio.toolbar.' + key, vscode.StatusBarAlignment.Left, P - items.length);
    it.name = 'RStudio Toolbar: ' + tooltip;
    it.text = text;
    it.tooltip = tooltip;
    it.command = command;
    sub(it);
    items.push(Object.assign({ it, key }, extra || {}));
    return it;
  };
  add('menu', '$(menu)', 'Menu (File, Edit, Code, View, Plots, Session, Build, Debug, Profile, Tools, Help)', 'rstudio.menu');
  add('new', '$(new-file)$(chevron-down)', 'New File', 'rstudio.chrome.newFile');
  add('project', '$(root-folder)', 'New Project…', 'rstudio.chrome.newProject', { needs: 'rstudio.newProject' });
  add('open', '$(folder-opened)', 'Open File… (⌘O)', 'workbench.action.files.openFile');
  add('save', '$(save)', 'Save current document (⌘S)', 'workbench.action.files.save');
  add('saveAll', '$(save-all)', 'Save all open documents (⌘⌥S)', 'workbench.action.files.saveAll');
  add('goto', '$(search) Go to file/function', 'Go to file/function (⌃.)', 'workbench.action.quickOpen');
  add('addins', 'Addins $(chevron-down)', 'Addins', 'rstudio.addins');

  const refresh = async () => {
    const all = await commandSet();
    for (const x of items) {
      if (x.needs && !all.has(x.needs)) { x.it.hide(); } else { x.it.show(); }
    }
  };
  // The commands of other features appear while they activate: look again a few times.
  refresh();
  for (const ms of [2000, 6000, 15000]) {
    const t = setTimeout(() => refresh(), ms);
    sub({ dispose: () => clearTimeout(t) });
  }
  // The Command Center already is the search box: keep the status bar entry compact when it is on.
  const compact = () => {
    const on = vscode.workspace.getConfiguration('window').get('commandCenter', false);
    const g = items.find((x) => x.key === 'goto');
    if (g) { g.it.text = on ? '$(search)' : '$(search) Go to file/function'; }
  };
  compact();
  sub(vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('window.commandCenter')) { compact(); } }));
}

module.exports = { activate, fmtKey, commandSet, NEW_DOCS, CHEAT_SHEETS };
