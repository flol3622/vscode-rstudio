'use strict';
// Source pane: RStudio's Code Tools (magic wand menu) and navigation: Reformat, Reindent, Comment,
// Reflow Comment, Insert Roxygen Skeleton, Extract Function / Variable, Rename in Scope, Show Diagnostics,
// Jump To, Go To File/Function, document outline, section navigation, chunk insertion.

const vscode = require('vscode');
const path = require('path');
const M = require('./source-model');

const NBSP = ' ';
const ICON = { function: 'symbol-method', section: 'symbol-number', header: 'symbol-number', chunk: 'symbol-snippet' };
const CHUNKS = {
  R: 'r', Bash: 'bash', D3: 'd3 data=', Python: 'python', Rcpp: 'Rcpp', SQL: 'sql connection=', Stan: 'stan output.var=',
};

function register(S) {
  const { reg, exec, modelFor, flash, editorFor, BIG } = S;
  const MDX = new Set(['rmd', 'quarto', 'markdown', 'rmarkdown']);
  const ANY = new Set(['r', 'rmd', 'quarto']);
  const docLines = (doc) => { const a = []; for (let i = 0; i < doc.lineCount; i++) { a.push(doc.lineAt(i).text); } return a; };
  const indentOf = (s) => /^\s*/.exec(s)[0];
  const indentUnit = (ed) => (ed.options.insertSpaces === false ? '\t' : ' '.repeat(Number(ed.options.tabSize) || 2));
  const reveal = (ed, line, col) => {
    const p = new vscode.Position(line, col || 0);
    ed.selection = new vscode.Selection(p, p);
    ed.revealRange(new vscode.Range(p, p), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  };
  /** getLine for M.extendSelection bounded to the code of the R region containing `line`. */
  const boundedLine = (doc, m, line) => {
    const rg = M.regionAt(m, line);
    return (k) => (rg && k >= rg.start && k <= rg.end ? doc.lineAt(k).text : '```');
  };
  /** Whole-line range of the selection (or of the statement at the cursor). */
  const selectedLines = (ed, m) => {
    const sel = ed.selection;
    if (sel.isEmpty) {
      const e = M.extendSelection(sel.active.line, boundedLine(ed.document, m, sel.active.line), ed.document.lineCount);
      return { sl: e.startLine, el: e.endLine };
    }
    const el = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line - 1 : sel.end.line;
    return { sl: sel.start.line, el };
  };

  // ---- simple wrappers (shown in the Code Tools menu with RStudio's names) -----------------------------
  const wrap = (id, cmd) => reg(id, async (arg) => { if (await editorFor(arg, null) || vscode.window.activeTextEditor) { await exec(cmd); } });
  wrap('rstudio.editor.findReplace', 'editor.action.startFindReplaceAction');
  wrap('rstudio.editor.commentUncomment', 'editor.action.commentLine');
  wrap('rstudio.editor.reindent', 'editor.action.reindentselectedlines');
  wrap('rstudio.editor.reformatDocument', 'editor.action.formatDocument');

  // Reformat Selection (Cmd+Shift+A): the selection, or the statement at the cursor (RStudio).
  reg('rstudio.editor.reformatSelection', async (arg) => {
    const ed = (await editorFor(arg, ANY)) || vscode.window.activeTextEditor;
    if (!ed) { return; }
    if (!ed.selection.isEmpty || !ANY.has(ed.document.languageId)) {
      await exec(ed.selection.isEmpty ? 'editor.action.formatDocument' : 'editor.action.formatSelection');
      return;
    }
    const m = modelFor(ed.document);
    if (!M.regionAt(m, ed.selection.active.line)) { return; }
    const cur = ed.selection.active;
    const r = selectedLines(ed, m);
    ed.selection = new vscode.Selection(r.sl, 0, r.el, ed.document.lineAt(r.el).text.length);
    try {
      await exec('editor.action.formatSelection');
    } finally {
      const line = Math.min(cur.line, ed.document.lineCount - 1);
      const p = ed.document.validatePosition(new vscode.Position(line, cur.character));
      ed.selection = new vscode.Selection(p, p);
    }
  });

  // ---- Reflow Comment (Ctrl+Shift+/) -----------------------------------------------------------------------
  reg('rstudio.editor.reflowComment', async (arg) => {
    const ed = await editorFor(arg, ANY);
    if (!ed) { return; }
    const doc = ed.document;
    const all = docLines(doc);
    const sel = ed.selection;
    let block;
    if (!sel.isEmpty && sel.end.line > sel.start.line) {
      const el = sel.end.character === 0 ? sel.end.line - 1 : sel.end.line;
      block = { start: sel.start.line, end: el };
      if (!all.slice(block.start, block.end + 1).every((l) => /^\s*#/.test(l))) { block = undefined; }
    } else {
      block = M.commentBlock(all, sel.active.line);
    }
    if (!block) {
      flash('Place the cursor in a comment to reflow it');
      return;
    }
    const rulers = vscode.workspace.getConfiguration('editor', doc).get('rulers') || [];
    const r0 = rulers.length ? rulers[0] : 80;
    const width = typeof r0 === 'number' ? r0 : (r0 && r0.column) || 80;
    const out = M.reflowComment(all.slice(block.start, block.end + 1), width);
    const range = new vscode.Range(block.start, 0, block.end, all[block.end].length);
    await ed.edit((eb) => eb.replace(range, out.join('\n')));
  });

  // ---- Insert Roxygen Skeleton (Cmd+Option+Shift+R) --------------------------------------------------------
  reg('rstudio.editor.insertRoxygenSkeleton', async (arg) => {
    const ed = await editorFor(arg, ANY);
    if (!ed) { return; }
    const doc = ed.document;
    const m = modelFor(doc);
    const line = ed.selection.active.line;
    const all = docLines(doc);
    let f = M.functionsAt(m, line).find((x) => !x.anonymous);
    if (!f) {
      // cursor just above a function (blank or roxygen lines in between)
      f = m.functions.filter((x) => !x.anonymous && x.start >= line).sort((a, b) => a.start - b.start)[0];
      if (f && !all.slice(line, f.start).every((l) => /^\s*(#'.*)?$/.test(l))) { f = undefined; }
    }
    if (!f) {
      flash('Place the cursor inside a function to insert a roxygen skeleton');
      return;
    }
    const params = f.params.map((p) => M.identName(p));
    const indent = indentOf(all[f.start]);
    const existing = M.roxygenAbove(all, f.start);
    if (existing) {
      const missing = params.filter((p) => !existing.params.includes(p));
      if (!missing.length) {
        flash('The roxygen documentation of ' + f.name + ' is up to date');
        return;
      }
      let at = -1;
      for (let i = existing.start; i <= existing.end; i++) { if (/^\s*#'\s*@param\b/.test(all[i])) { at = i + 1; } }
      if (at < 0) {
        for (let i = existing.start; i <= existing.end; i++) { if (/^\s*#'\s*@/.test(all[i])) { at = i; break; } }
      }
      if (at < 0) { at = existing.end + 1; }
      const text = missing.map((p) => indent + "#' @param " + p + ' ').join('\n') + '\n';
      await ed.edit((eb) => eb.insert(new vscode.Position(at, 0), text));
      const p = new vscode.Position(at, (indent + "#' @param " + missing[0] + ' ').length);
      ed.selection = new vscode.Selection(p, p);
      return;
    }
    const sk = M.roxygenSkeleton(indent, params);
    const snip = new vscode.SnippetString();
    snip.appendText(indent + "#' ");
    snip.appendPlaceholder('Title');
    snip.appendText('\n' + sk.slice(1).join('\n') + '\n');
    await ed.insertSnippet(snip, new vscode.Position(f.start, 0));
  });

  // ---- Extract Function (Cmd+Option+X) / Extract Variable (Cmd+Option+V) -----------------------------------
  const askName = (title, placeHolder) => vscode.window.showInputBox({
    title, prompt: placeHolder, placeHolder,
    validateInput: (v) => {
      const s = (v || '').trim();
      if (!s) { return 'Please enter a name'; }
      return M.isSyntacticName(s) || /^`[^`]+`$/.test(s) ? undefined : 'Not a valid R name (use `backticks` for other names)';
    },
  });

  reg('rstudio.editor.extractFunction', async (arg) => {
    const ed = await editorFor(arg, ANY);
    if (!ed) { return; }
    const doc = ed.document;
    const m = modelFor(doc);
    const { sl, el } = selectedLines(ed, m);
    const region = M.regionAt(m, sl);
    if (!region || el > region.end) {
      flash('Select the R code to extract into a function');
      return;
    }
    const src = [];
    for (let i = sl; i <= el; i++) { src.push(doc.lineAt(i).text); }
    if (src.every((l) => !l.trim())) { flash('Select the R code to extract into a function'); return; }
    const args = M.freeVariables(region.toks, { line: sl, col: 0 }, { line: el, col: BIG });
    const name = await askName('Extract Function', 'Function name');
    if (name === undefined) { return; }
    const base = indentOf(src.find((l) => l.trim()) || '');
    const min = Math.min(...src.filter((l) => l.trim()).map((l) => indentOf(l).length));
    const unit = indentUnit(ed);
    const body = src.map((l) => (l.trim() ? base + unit + l.slice(min) : ''));
    const text = base + name.trim() + ' <- function(' + args.join(', ') + ') {\n' + body.join('\n') + '\n' + base + '}';
    const range = new vscode.Range(sl, 0, el, doc.lineAt(el).text.length);
    await ed.edit((eb) => eb.replace(range, text));
    const p = new vscode.Position(sl, base.length);
    ed.selection = new vscode.Selection(p, new vscode.Position(sl, base.length + name.trim().length));
  });

  reg('rstudio.editor.extractVariable', async (arg) => {
    const ed = await editorFor(arg, ANY);
    if (!ed) { return; }
    const doc = ed.document;
    const m = modelFor(doc);
    let sel = ed.selection;
    if (sel.isEmpty) {
      const w = doc.getWordRangeAtPosition(sel.active, /[A-Za-z0-9._]+/);
      if (!w) { flash('Select the expression to extract into a variable'); return; }
      sel = new vscode.Selection(w.start, w.end);
    }
    if (!M.regionAt(m, sel.start.line)) { flash('Select R code to extract'); return; }
    const expr = doc.getText(sel).trim();
    if (!expr) { return; }
    const name = await askName('Extract Variable', 'Variable name');
    if (name === undefined) { return; }
    const stmt = M.extendSelection(sel.start.line, boundedLine(doc, m, sel.start.line), doc.lineCount).startLine;
    const at = Math.min(stmt, sel.start.line);
    const indent = indentOf(doc.lineAt(at).text);
    const n = name.trim();
    await ed.edit((eb) => {
      eb.insert(new vscode.Position(at, 0), indent + n + ' <- ' + expr + '\n');
      eb.replace(sel, n);
    });
    // the inserted "name <- expr" line(s) push the expression down
    const line = sel.start.line + 1 + (expr.match(/\n/g) || []).length;
    const p = new vscode.Position(line, sel.start.character);
    ed.selection = new vscode.Selection(p, new vscode.Position(line, sel.start.character + n.length));
  });

  // ---- Rename in Scope (Cmd+Option+Shift+M) -----------------------------------------------------------------
  reg('rstudio.editor.renameInScope', async (arg) => {
    const ed = await editorFor(arg, ANY);
    if (!ed) { await exec('editor.action.changeAll'); return; }
    const pos = ed.selection.active;
    const occ = M.renameOccurrences(modelFor(ed.document), pos.line, pos.character);
    if (!occ || !occ.ranges.length) {
      await exec('editor.action.changeAll');
      return;
    }
    const sels = occ.ranges.map((r) => new vscode.Selection(r.line, r.col, r.line, r.endCol));
    const i = sels.findIndex((s) => s.start.line === pos.line && s.start.character <= pos.character && pos.character <= s.end.character);
    if (i > 0) { sels.unshift(sels.splice(i, 1)[0]); }
    ed.selections = sels;
    flash('Rename in Scope: ' + sels.length + ' occurrence' + (sels.length === 1 ? '' : 's') + ' of ' + occ.name
      + (occ.scope === 'document' ? '' : ' in ' + occ.scope + '()'));
  });

  // ---- Show Diagnostics --------------------------------------------------------------------------------------
  reg('rstudio.editor.showDiagnostics', async (arg) => {
    const ed = (await editorFor(arg, null)) || vscode.window.activeTextEditor;
    if (!ed) { return; }
    const doc = ed.document;
    const name = path.basename(doc.fileName);
    const diags = vscode.languages.getDiagnostics(doc.uri).slice().sort((a, b) => a.range.start.line - b.range.start.line || a.severity - b.severity);
    if (!diags.length) {
      vscode.window.showInformationMessage('No problems found in ' + name + '.');
      return;
    }
    const SEV = ['error', 'warning', 'info', 'lightbulb'];
    const qp = vscode.window.createQuickPick();
    qp.title = 'Diagnostics: ' + name;
    qp.placeholder = diags.length + ' problem' + (diags.length === 1 ? '' : 's') + ' (Enter: go to the line)';
    qp.matchOnDescription = true;
    qp.buttons = [{ iconPath: new vscode.ThemeIcon('list-flat'), tooltip: 'Show in the Problems pane' }];
    qp.items = diags.map((d) => ({
      label: '$(' + SEV[d.severity] + ') Line ' + (d.range.start.line + 1) + ': ' + d.message.split('\n')[0],
      description: [d.source, d.code && (typeof d.code === 'object' ? d.code.value : d.code)].filter(Boolean).join(' '),
      d,
    }));
    const go = (it, keep) => {
      if (!it) { return; }
      ed.selection = new vscode.Selection(it.d.range.start, it.d.range.start);
      ed.revealRange(it.d.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      if (!keep) { vscode.window.showTextDocument(doc, ed.viewColumn); }
    };
    qp.onDidChangeActive((a) => go(a[0], true));
    qp.onDidAccept(() => { go(qp.selectedItems[0] || qp.activeItems[0]); qp.hide(); });
    qp.onDidTriggerButton(() => { qp.hide(); exec('workbench.actions.view.problems'); });
    qp.onDidHide(() => qp.dispose());
    qp.show();
  });

  // ---- Jump To (Cmd+Option+Shift+J, status bar) ------------------------------------------------------------
  reg('rstudio.editor.jumpTo', async (arg) => {
    const ed = await editorFor(arg, ANY);
    if (!ed) { await exec('workbench.action.gotoSymbol'); return; }
    const m = modelFor(ed.document);
    const nodes = M.flatten(m);
    if (!nodes.length) {
      flash('No sections, functions or chunks in this document');
      return;
    }
    const here = M.scopeAt(m, ed.selection.active.line);
    const items = nodes.map((nd) => ({
      label: NBSP.repeat(nd.depth * 2) + '$(' + ICON[nd.kind] + ') ' + M.nodeLabel(nd).replace(/\$\(/g, '$​('),
      description: 'line ' + (nd.start + 1),
      nd,
    }));
    const qp = vscode.window.createQuickPick();
    qp.placeholder = 'Jump to section, function or chunk';
    qp.items = items;
    const cur = items.find((it) => it.nd === here);
    if (cur) { qp.activeItems = [cur]; }
    qp.onDidAccept(() => {
      const it = qp.selectedItems[0] || qp.activeItems[0];
      qp.hide();
      if (!it) { return; }
      vscode.window.showTextDocument(ed.document, ed.viewColumn).then((e) => {
        const nd = it.nd;
        reveal(e, nd.kind === 'chunk' && nd.codeEnd >= nd.codeStart ? nd.codeStart : nd.start, nd.kind === 'function' ? nd.startCol : 0);
      });
    });
    qp.onDidHide(() => qp.dispose());
    qp.show();
  });

  // ---- Go To File/Function (Ctrl+.) -------------------------------------------------------------------------
  reg('rstudio.editor.goToFileFunction', async () => {
    const qp = vscode.window.createQuickPick();
    qp.placeholder = 'Go to file/function';
    qp.matchOnDescription = true;
    qp.busy = true;
    const byKey = new Map();
    const add = (key, item) => { if (!byKey.has(key)) { byKey.set(key, item); } };
    const publish = () => {
      const active = qp.activeItems;
      qp.items = [...byKey.values()];
      if (active.length) { qp.activeItems = qp.items.filter((x) => active.includes(x)); }
    };
    const rel = (uri) => {
      const f = vscode.workspace.getWorkspaceFolder(uri);
      const d = path.dirname(f ? path.relative(f.uri.fsPath, uri.fsPath) : S.tilde(uri.fsPath));
      return d === '.' ? '' : d;
    };
    // functions of the open R documents (immediately)
    for (const doc of vscode.workspace.textDocuments) {
      if (!ANY.has(doc.languageId)) { continue; }
      for (const f of modelFor(doc).functions) {
        if (f.anonymous) { continue; }
        add('f:' + doc.uri.toString() + ':' + f.name, {
          label: '$(symbol-method) ' + f.name, description: path.basename(doc.fileName) + ':' + (f.start + 1),
          uri: doc.uri, pos: new vscode.Position(f.start, f.startCol),
        });
      }
    }
    publish();
    qp.show();
    const symbols = async (query) => {
      try {
        const res = await exec('vscode.executeWorkspaceSymbolProvider', query);
        for (const s of res || []) {
          if (s.kind !== vscode.SymbolKind.Function && s.kind !== vscode.SymbolKind.Method) { continue; }
          const uri = s.location.uri;
          add('f:' + uri.toString() + ':' + s.name, {
            label: '$(symbol-method) ' + s.name, description: path.basename(uri.fsPath) + ':' + (s.location.range.start.line + 1),
            uri, pos: s.location.range.start,
          });
        }
        publish();
      } catch (e) { S.log('workspace symbols', e); }
    };
    let timer;
    qp.onDidChangeValue((v) => { clearTimeout(timer); if (v.trim()) { timer = setTimeout(() => symbols(v.trim()), 250); } });
    qp.onDidAccept(async () => {
      const it = qp.selectedItems[0] || qp.activeItems[0];
      qp.hide();
      if (!it) { return; }
      const e = await vscode.window.showTextDocument(it.uri, { preview: false });
      if (it.pos) { reveal(e, it.pos.line, it.pos.character); }
    });
    qp.onDidHide(() => { clearTimeout(timer); qp.dispose(); });
    try {
      const files = await vscode.workspace.findFiles('**/*', '{**/node_modules/**,**/.git/**,**/.Rproj.user/**,**/renv/library/**,**/.quarto/**,**/*_cache/**}', 20000);
      for (const uri of files) {
        add('u:' + uri.toString(), { label: '$(file) ' + path.basename(uri.fsPath), description: rel(uri), uri });
      }
      publish();
      await symbols('');
    } finally {
      qp.busy = false;
    }
  });

  // ---- Document outline ---------------------------------------------------------------------------------------
  reg('rstudio.editor.showOutline', async () => {
    await exec('outline.focus');
    await exec('workbench.action.focusActiveEditorGroup');
  });
  reg('rstudio.editor.hideOutline', () => exec('workbench.action.closeSidebar'));
  let outlineShown = false;
  reg('rstudio.editor.toggleOutline', async () => {
    outlineShown = !outlineShown;
    await exec(outlineShown ? 'rstudio.editor.showOutline' : 'rstudio.editor.hideOutline');
  });

  // ---- Next / previous section (Cmd+PageDown / Cmd+PageUp in R scripts) --------------------------------
  const section = (dir) => async (arg) => {
    const ed = await editorFor(arg, ANY);
    if (!ed) { return; }
    const m = modelFor(ed.document);
    const marks = [].concat(m.sections, m.headers, MDX.has(ed.document.languageId) ? m.chunks : [])
      .map((n) => n.start).sort((a, b) => a - b);
    const line = ed.selection.active.line;
    const target = dir > 0 ? marks.find((l) => l > line) : marks.filter((l) => l < line).pop();
    if (target === undefined) { flash(dir > 0 ? 'No next section' : 'No previous section'); return; }
    reveal(ed, target, 0);
  };
  reg('rstudio.editor.goToNextSection', section(1));
  reg('rstudio.editor.goToPreviousSection', section(-1));

  // ---- Insert chunk ▾ (R, Bash, D3, Python, Rcpp, SQL, Stan) -------------------------------------------------
  async function insertChunk(arg, head) {
    const ed = await editorFor(arg, MDX);
    if (!ed) {
      vscode.window.showWarningMessage('RStudio: code chunks can be inserted in R Markdown, Quarto and Markdown files.');
      return;
    }
    const doc = ed.document;
    const sel = ed.selection;
    const line = sel.active.line;
    const ch = M.chunkAt(modelFor(doc), line);
    const needsArg = /=$/.test(head);
    if (ch && line > ch.start && line < ch.end && sel.isEmpty) {
      // inside a chunk: split it at the cursor line (RStudio)
      const fence = '```';
      await ed.edit((eb) => eb.insert(new vscode.Position(line, 0), fence + '\n\n' + fence + '{' + head + '}\n'));
      const p = needsArg ? new vscode.Position(line + 2, 3 + 1 + head.length) : new vscode.Position(line + 3, 0);
      ed.selection = new vscode.Selection(p, p);
      return;
    }
    if (!sel.isEmpty) {
      // wrap the selected lines in a chunk
      const el = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line - 1 : sel.end.line;
      await ed.edit((eb) => {
        eb.insert(new vscode.Position(sel.start.line, 0), '```{' + head + '}\n');
        eb.insert(doc.lineAt(el).range.end, '\n```');
      });
      return;
    }
    const body = '```{' + head + (needsArg ? '$1' : '') + '}\n$0\n```\n';
    const cur = doc.lineAt(line);
    if (cur.isEmptyOrWhitespace) {
      await ed.insertSnippet(new vscode.SnippetString(body), cur.range);
    } else {
      await ed.insertSnippet(new vscode.SnippetString('\n\n' + body), cur.range.end);
    }
  }
  for (const [label, head] of Object.entries(CHUNKS)) {
    reg('rstudio.editor.insertChunk' + label, (arg) => insertChunk(arg, head));
  }
  reg('rstudio.editor.insertChunk', (arg) => insertChunk(arg instanceof vscode.Uri ? arg : undefined,
    typeof arg === 'string' ? (CHUNKS[arg] || arg) : (arg && arg.engine ? (CHUNKS[arg.engine] || arg.engine) : 'r')));
}

module.exports = { activate() { /* helper module of source.js */ }, register };
