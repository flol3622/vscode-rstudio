'use strict';
// Source pane (RStudio's editor): toolbar commands, editor status bar (scope + file type), code sections
// (folding, outline), Source on Save, and the Code menu tools. Split in:
//   source-model.js  pure parser (scope tree, tokens, code-tool helpers)
//   source-run.js    Run / Re-run / chunks / sections / Source / background job
//   source-knit.js   Knit (rmarkdown::render in a separate R process, "Render" terminal), preview, params
//   source-tools.js  Code Tools (roxygen, reflow, extract, rename in scope, diagnostics, Jump To, ...)
// Toolbar layout and keybindings: contrib/source.json.

const vscode = require('vscode');
const os = require('os');
const M = require('./source-model');
const { activateR } = require('../rutil');

const LANGS = new Set(['r', 'rmd', 'quarto']);
const MD_LANGS = new Set(['rmd', 'quarto', 'markdown', 'rmarkdown']);
const FILE_TYPES = { r: 'R Script', rmd: 'R Markdown', quarto: 'Quarto' };
const ON_SAVE_KEY = 'rstudio.source.onSave.v1';
const BIG = 1e9;

function log(where, err) {
  try { console.warn('[rstudio-mode] source ' + where + ': ' + (err && err.message ? err.message : err)); } catch (_) { /* ignore */ }
}

/** Shared helpers handed to the source-*.js modules. */
function makeShared(context, api) {
  const exec = (id, ...args) => vscode.commands.executeCommand(id, ...args);
  const cfg = () => vscode.workspace.getConfiguration('rstudio');

  let cmdCache = null;
  let cmdAt = 0;
  async function hasCmd(id) {
    if (!cmdCache || !cmdCache.has(id) && Date.now() - cmdAt > 3000) {
      cmdCache = new Set(await vscode.commands.getCommands(true));
      cmdAt = Date.now();
    }
    return cmdCache.has(id);
  }

  const cache = new Map();
  function modelFor(doc) {
    const key = doc.uri.toString();
    const c = cache.get(key);
    if (c && c.version === doc.version && c.lang === doc.languageId) { return c.model; }
    const model = M.parseDocument(doc.getText(), doc.languageId);
    cache.set(key, { version: doc.version, lang: doc.languageId, model });
    return model;
  }
  context.subscriptions.push(vscode.workspace.onDidCloseTextDocument((d) => cache.delete(d.uri.toString())));

  const flash = (msg) => vscode.window.setStatusBarMessage(msg, 4000);

  /**
   * The editor a command acts on: editor-title buttons pass the editor's resource URI (the button may
   * belong to an inactive editor group), keyboard shortcuts act on the active editor.
   * langs: accepted language ids (default R, R Markdown, Quarto).
   */
  async function editorFor(arg, langs) {
    const ok = langs || LANGS;
    let ed = vscode.window.activeTextEditor;
    if (arg instanceof vscode.Uri) {
      const other = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === arg.toString());
      if (other && other !== ed) {
        ed = await vscode.window.showTextDocument(other.document, { viewColumn: other.viewColumn, preserveFocus: false });
      }
    }
    if (!ed || !ok.has(ed.document.languageId)) {
      return undefined;
    }
    return ed;
  }

  async function prepR() {
    await activateR();
    if (cfg().get('autoStartConsole', true) && vscode.workspace.isTrusted && api.ensureConsole) {
      try { await api.ensureConsole(true); } catch (e) { log('ensureConsole', e); }
    }
  }

  /** Run R code in the console like the R extension does (echoed, focus stays in the editor). */
  async function sendCode(text) {
    if (!vscode.workspace.isTrusted) {
      vscode.window.showWarningMessage('RStudio: code is not run in an untrusted workspace.');
      return false;
    }
    await prepR();
    await api.sendToConsole(text, true, false);
    return true;
  }

  const rStr = (s) => JSON.stringify(String(s));
  const tilde = (p) => {
    const home = os.homedir();
    return p === home ? '~' : p.startsWith(home + '/') ? '~' + p.slice(home.length) : p;
  };

  function reg(id, fn) {
    context.subscriptions.push(vscode.commands.registerCommand(id, async (...args) => {
      try {
        return await fn(...args);
      } catch (err) {
        log(id, err);
        vscode.window.showErrorMessage('RStudio: ' + (err && err.message ? err.message : String(err)));
        return undefined;
      }
    }));
  }

  return {
    context, api, exec, cfg, hasCmd, modelFor, flash, editorFor, prepR, sendCode, rStr, tilde, reg, log,
    LANGS, MD_LANGS, BIG, isMd: (doc) => MD_LANGS.has(doc.languageId),
  };
}

// ---------------------------------------------------------------------------------------------------
// Editor status bar: scope "(Top Level)", "fn(x)", "Section", "Chunk 3: name"  +  file type
// ---------------------------------------------------------------------------------------------------

function statusBar(S) {
  const { context } = S;
  const scope = vscode.window.createStatusBarItem('rstudio.source.scope', vscode.StatusBarAlignment.Left, 1000);
  scope.name = 'RStudio: Current Scope';
  scope.command = 'rstudio.editor.jumpTo';
  scope.tooltip = 'Jump To… (⌥⇧⌘J)';
  const type = vscode.window.createStatusBarItem('rstudio.source.fileType', vscode.StatusBarAlignment.Left, 999);
  type.name = 'RStudio: File Type';
  type.command = 'workbench.action.editor.changeLanguageMode';
  type.tooltip = 'Change file type';
  context.subscriptions.push(scope, type);

  const ICON = { function: 'symbol-method', section: 'symbol-number', header: 'symbol-number', chunk: 'symbol-snippet' };
  function update() {
    try {
      const ed = vscode.window.activeTextEditor;
      if (!ed || !LANGS.has(ed.document.languageId)) {
        scope.hide();
        type.hide();
        return;
      }
      const model = S.modelFor(ed.document);
      const nd = M.scopeAt(model, ed.selection.active.line);
      const label = M.nodeLabel(nd).replace(/\$\(/g, '$​(');
      scope.text = (nd ? '$(' + ICON[nd.kind] + ') ' : '') + label + ' $(unfold)';
      type.text = FILE_TYPES[ed.document.languageId] + ' $(unfold)';
      scope.show();
      type.show();
    } catch (e) {
      log('status', e);
    }
  }
  let timer;
  const later = () => { clearTimeout(timer); timer = setTimeout(update, 60); };
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(update),
    vscode.window.onDidChangeTextEditorSelection((e) => { if (e.textEditor === vscode.window.activeTextEditor) { later(); } }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      const ed = vscode.window.activeTextEditor;
      if (ed && e.document === ed.document) { later(); }
    }),
    { dispose: () => clearTimeout(timer) });
  update();
}

// ---------------------------------------------------------------------------------------------------
// Code sections: folding (all R documents) and outline symbols (only when the R language server, which
// already reports sections and chunks, is off)
// ---------------------------------------------------------------------------------------------------

function providers(S) {
  const { context } = S;
  const selector = [...LANGS].map((language) => ({ language }));
  context.subscriptions.push(vscode.languages.registerFoldingRangeProvider(selector, {
    provideFoldingRanges(doc) {
      try {
        return M.foldingRanges(S.modelFor(doc)).map((f) => new vscode.FoldingRange(f.start, f.end, vscode.FoldingRangeKind.Region));
      } catch (e) {
        log('folding', e);
        return [];
      }
    },
  }));

  const KIND = { section: vscode.SymbolKind.String, header: vscode.SymbolKind.String, chunk: vscode.SymbolKind.Key };
  const toSymbol = (doc, nd) => {
    const range = doc.validateRange(new vscode.Range(nd.start, 0, nd.end, S.BIG));
    const sel = doc.validateRange(new vscode.Range(nd.start, 0, nd.start, S.BIG));
    const sym = new vscode.DocumentSymbol(M.nodeLabel(nd), '', KIND[nd.kind], range, sel);
    sym.children = nd.children.filter((c) => c.kind !== 'function').map((c) => toSymbol(doc, c));
    return sym;
  };
  let symbols;
  const refresh = () => {
    const lsp = vscode.workspace.getConfiguration('r').get('lsp.enabled', true);
    if (lsp && symbols) { symbols.dispose(); symbols = undefined; }
    if (!lsp && !symbols) {
      symbols = vscode.languages.registerDocumentSymbolProvider(
        [{ language: 'r' }, { language: 'rmd' }],
        { provideDocumentSymbols: (doc) => S.modelFor(doc).tree.filter((n) => n.kind !== 'function').map((n) => toSymbol(doc, n)) },
        { label: 'Sections' });
    }
  };
  refresh();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('r.lsp.enabled')) { refresh(); } }),
    { dispose: () => symbols && symbols.dispose() });
}

// ---------------------------------------------------------------------------------------------------
// Source on Save (R scripts) / Knit on Save (R Markdown): per-file toggle, persisted
// ---------------------------------------------------------------------------------------------------

function onSave(S) {
  const { context, reg } = S;
  const state = new Set(context.globalState.get(ON_SAVE_KEY, []));
  const persist = () => context.globalState.update(ON_SAVE_KEY, [...state]);
  const setKey = () => {
    const ed = vscode.window.activeTextEditor;
    const on = !!(ed && state.has(ed.document.uri.toString()));
    S.exec('setContext', 'rstudio.source.onSave', on);
  };
  const toggle = async (arg, langs, what) => {
    const ed = await S.editorFor(arg, new Set(langs));
    if (!ed) { return; }
    const key = ed.document.uri.toString();
    if (state.has(key)) { state.delete(key); } else { state.add(key); }
    await persist();
    setKey();
    S.flash((state.has(key) ? '$(check) ' : '') + what + (state.has(key) ? ' on' : ' off') + ' for ' + ed.document.fileName.split('/').pop());
  };
  reg('rstudio.editor.toggleSourceOnSave', (arg) => toggle(arg, ['r'], 'Source on Save'));
  reg('rstudio.editor.toggleKnitOnSave', (arg) => toggle(arg, ['rmd'], 'Knit on Save'));
  reg('rstudio.editor.toggleRenderOnSave', async () => {
    const c = vscode.workspace.getConfiguration('quarto');
    await c.update('render.renderOnSave', !c.get('render.renderOnSave', false), vscode.ConfigurationTarget.Global);
  });

  // Only explicit saves (Cmd+S), like RStudio; auto-save never sources the file.
  const reasons = new Map();
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(setKey),
    vscode.workspace.onWillSaveTextDocument((e) => reasons.set(e.document.uri.toString(), e.reason)),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const key = doc.uri.toString();
      const reason = reasons.get(key);
      reasons.delete(key);
      if (!state.has(key) || reason !== vscode.TextDocumentSaveReason.Manual) { return; }
      (async () => {
        try {
          if (doc.languageId === 'r' && S.sourceDocument) { await S.sourceDocument(doc, false); }
          if (doc.languageId === 'rmd' && S.knit) { await S.knit(doc, {}); }
        } catch (e) { log('onSave', e); }
      })();
    }),
    vscode.workspace.onDidRenameFiles((e) => {
      let changed = false;
      for (const f of e.files) {
        if (state.delete(f.oldUri.toString())) { state.add(f.newUri.toString()); changed = true; }
      }
      if (changed) { persist(); }
    }));
  setKey();
}

async function activate(context, api) {
  const S = makeShared(context, api);
  for (const part of ['./source-knit', './source-run', './source-tools']) {
    try {
      // eslint-disable-next-line global-require
      require(part).register(S);
    } catch (e) {
      log(part, e);
    }
  }
  try { statusBar(S); } catch (e) { log('statusBar', e); }
  try { providers(S); } catch (e) { log('providers', e); }
  try { onSave(S); } catch (e) { log('onSave', e); }
}

module.exports = { activate, makeShared };
