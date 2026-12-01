'use strict';
// Source pane: running code like RStudio's Code > Run Region menu and the Run / Re-run / Source buttons.
// Code goes to the console one statement at a time (lib/console-queue.js). Every run remembers its region per document
// for "Re-Run Previous" (Cmd+Option+P); regions follow later edits of the document.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const M = require('./source-model');
const { rBinaries, sleep } = require('../rutil');

function register(S) {
  const { reg, exec, hasCmd, modelFor, flash, editorFor, prepR, sendCode, cfg, rStr, tilde, api, BIG } = S;
  const MD = new Set(['rmd', 'quarto']);

  // ---- region bookkeeping ---------------------------------------------------------------------------
  const lastRun = new Map(); // uri → [{ sl, sc, el, ec }]
  const record = (doc, ranges) => lastRun.set(doc.uri.toString(), ranges.map((r) => Object.assign({}, r)));
  S.context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((e) => {
    const rec = lastRun.get(e.document.uri.toString());
    if (!rec) { return; }
    for (const ch of e.contentChanges) {
      const delta = (ch.text.match(/\n/g) || []).length - (ch.range.end.line - ch.range.start.line);
      if (!delta) { continue; }
      for (const r of rec) {
        if (ch.range.start.line > r.el) { continue; }
        if (ch.range.end.line < r.sl) { r.sl += delta; r.el += delta; } else { r.el = Math.max(r.sl, r.el + delta); }
      }
    }
  }), vscode.workspace.onDidCloseTextDocument((d) => lastRun.delete(d.uri.toString())));

  const rangeText = (doc, r) => doc.getText(doc.validateRange(new vscode.Range(r.sl, r.sc, r.el, r.ec)));
  const lines = (sl, el) => ({ sl, sc: 0, el, ec: BIG });

  // ---- inline output (lib/features/notebook.js): every range must lie in one chunk -----------------
  const inlineOn = (doc) => !!(api.notebook && MD.has(doc.languageId) && api.notebook.inline(doc));
  const ENGINES = new Set(['r', 'python', 'sql', 'bash', 'sh', 'zsh', 'perl', 'ruby', 'node', 'awk', 'sed', 'lua', 'julia', 'php', 'rcpp', 'stan', 'js', 'css']);
  const inlineEngine = (c) => c.isR || ENGINES.has(c.engine.toLowerCase());
  function inlineItems(doc, ranges) {
    if (!api.notebook || !MD.has(doc.languageId)) { return undefined; }
    const m = modelFor(doc);
    const items = [];
    for (const r of ranges) {
      const c = M.chunkAt(m, r.sl);
      if (!c || !inlineEngine(c) || r.el > c.end) { return undefined; }
      const sl = Math.max(r.sl, c.codeStart);
      const el = Math.min(r.el, c.codeEnd);
      if (el >= sl) { items.push({ chunk: c, sl, el, sc: sl === r.sl ? r.sc : 0, ec: el === r.el ? r.ec : undefined }); }
    }
    return items.length ? items : undefined;
  }

  async function runRanges(doc, ranges, opts) {
    const text = ranges.map((r) => rangeText(doc, r).trim()).filter((t) => t).join('\n');
    if (!text.trim()) {
      flash('Nothing to run');
      return false;
    }
    if (!(opts && opts.noRecord)) { record(doc, ranges); }
    const items = inlineItems(doc, ranges);
    if (items) {
      await prepR();
      if (await api.notebook.run(doc, items)) { return true; }
    }
    return sendCode(text);
  }

  // ---- setup chunk: run once per R session before the first chunk (R Markdown "Run" menu option) ----
  const setupDone = new WeakMap(); // console terminal → { pid, docs: Set }
  const session = () => {
    const t = api.rTerminals ? api.rTerminals()[0] : undefined;
    if (!t) { return undefined; }
    let pid;
    try { pid = api.panes && api.panes.rState && (api.panes.rState() || {}).pid; } catch (_) { pid = undefined; }
    let s = setupDone.get(t);
    if (!s || (pid && s.pid && s.pid !== pid)) { s = { pid, docs: new Set() }; setupDone.set(t, s); }
    if (pid && !s.pid) { s.pid = pid; }
    return s;
  };
  const setupChunk = (m) => m.chunks.find((c) => c.isR && c.label === 'setup');

  /** Run R chunks (code only). quartoCmd: Quarto command used instead when non-R cells are involved. */
  async function runChunks(ed, chunks, opts) {
    const o = opts || {};
    const doc = ed.document;
    const m = modelFor(doc);
    const inl = inlineOn(doc);
    if (!inl && doc.languageId === 'quarto' && o.quartoCmd && chunks.some((c) => !c.isR && c.eval) && (await hasCmd(o.quartoCmd))) {
      await exec(o.quartoCmd);
      return;
    }
    let list = chunks.filter((c) => (c.isR || (inl && inlineEngine(c))) && c.codeEnd >= c.codeStart);
    if (!list.length) {
      flash(o.empty || 'No R code chunks to run');
      return;
    }
    const setup = setupChunk(m);
    const s0 = session();
    if (o.setup !== false && setup && !list.includes(setup) && cfg().get('rmarkdown.runSetupChunkAutomatically', true)
      && !(s0 && s0.docs.has(doc.uri.toString()))) {
      list = [setup].concat(list);
    }
    const ok = await runRanges(doc, list.map((c) => lines(c.codeStart, c.codeEnd)));
    if (ok && setup && list.includes(setup)) {
      const s = session();
      if (s) { s.docs.add(doc.uri.toString()); }
    }
  }

  const md = (doc) => MD.has(doc.languageId);
  const cursorLine = (ed) => ed.selection.active.line;

  // ---- Run Selected Line(s) (Cmd+Enter) -------------------------------------------------------------
  const runLines = (keep) => async (arg) => {
    const ed = await editorFor(arg);
    if (!ed) { return; }
    const doc = ed.document;
    const sel = ed.selection;
    const line = sel.active.line;
    let range;
    if (md(doc)) {
      const ch = M.chunkAt(modelFor(doc), line);
      const inCode = ch && line >= ch.codeStart && line <= ch.codeEnd;
      if (sel.isEmpty && !inCode) {
        if (doc.languageId === 'quarto' && (await hasCmd('quarto.runCurrent'))) { await exec('quarto.runCurrent'); }
        return; // RStudio runs nothing on Markdown text
      }
      const inl = ch && !ch.isR && inlineOn(doc) && inlineEngine(ch);
      if (inl && sel.isEmpty) { await runChunks(ed, [ch]); return; }
      if (ch && !ch.isR && sel.isEmpty) {
        if (doc.languageId === 'quarto' && (await hasCmd('quarto.runCurrent'))) { await exec('quarto.runCurrent'); return; }
        flash('Only R chunks can be run in the console (this is a ' + ch.engine + ' chunk)');
        return;
      }
      if (sel.isEmpty) {
        const e = M.extendSelection(line, (k) => (k >= ch.codeStart && k <= ch.codeEnd ? doc.lineAt(k).text : '```'), doc.lineCount);
        range = lines(e.startLine, e.endLine);
      }
    } else if (sel.isEmpty) {
      const e = M.extendSelection(line, (k) => doc.lineAt(k).text, doc.lineCount);
      range = lines(e.startLine, e.endLine);
    }
    if (!range) { range = { sl: sel.start.line, sc: sel.start.character, el: sel.end.line, ec: sel.end.character }; }
    record(doc, [range]);
    const chunk = md(doc) ? M.chunkAt(modelFor(doc), line) : undefined;
    if (!(inlineOn(doc) && chunk && inlineEngine(chunk)) && doc.languageId === 'quarto' && chunk && !chunk.isR && (await hasCmd('quarto.runCurrent'))) {
      await exec('quarto.runCurrent');
    } else {
      await runRanges(doc, [range], { noRecord: true });
      if (sel.isEmpty && !keep) {
        // the next line with something on it
        let next = range.el + 1;
        while (next < doc.lineCount - 1 && !doc.lineAt(next).text.trim()) { next++; }
        next = Math.min(doc.lineCount - 1, next);
        ed.selection = new vscode.Selection(next, 0, next, 0);
        ed.revealRange(ed.selection, vscode.TextEditorRevealType.Default);
      }
    }
  };
  reg('rstudio.editor.run', runLines(false));
  reg('rstudio.editor.runRetainCursor', runLines(true)); // Option+Enter

  // ---- Re-Run Previous (Cmd+Option+P) -----------------------------------------------------------------
  reg('rstudio.editor.rerunPrevious', async (arg) => {
    const ed = await editorFor(arg);
    if (!ed) { return; }
    const rec = lastRun.get(ed.document.uri.toString());
    if (!rec) {
      flash('No previous code execution in this document');
      return;
    }
    await runRanges(ed.document, rec, { noRecord: true });
  });

  // ---- Run All (Cmd+Option+R) / Run All Chunks ----------------------------------------------------------
  const runAll = async (arg) => {
    const ed = await editorFor(arg);
    if (!ed) { return; }
    const doc = ed.document;
    if (md(doc)) {
      await runChunks(ed, modelFor(doc).chunks.filter((c) => c.eval), { setup: false, quartoCmd: 'quarto.runAllCells' });
    } else {
      await runRanges(doc, [lines(0, doc.lineCount - 1)]);
    }
  };
  reg('rstudio.editor.runAll', runAll);
  reg('rstudio.editor.runAllChunks', runAll);

  // ---- chunks ---------------------------------------------------------------------------------------------
  reg('rstudio.editor.runCurrentChunk', async (arg) => {
    const ed = await editorFor(arg);
    if (!ed) { return; }
    const doc = ed.document;
    if (!md(doc)) {
      // R scripts: "# %%" cells of the R extension
      if (await hasCmd('r.runCurrentChunk')) { await prepR(); await exec('r.runCurrentChunk'); }
      return;
    }
    const c = M.chunkAt(modelFor(doc), cursorLine(ed));
    if (!c) { flash('The cursor is not inside a code chunk'); return; }
    if (!c.isR && !(inlineOn(doc) && inlineEngine(c))) {
      if (doc.languageId === 'quarto' && (await hasCmd('quarto.runCurrentCell'))) { await exec('quarto.runCurrentCell'); return; }
      flash('Only R chunks can be run in the console (this is a ' + c.engine + ' chunk)');
      return;
    }
    await runChunks(ed, [c]);
  });

  reg('rstudio.editor.runNextChunk', async (arg) => {
    const ed = await editorFor(arg);
    if (!ed) { return; }
    const doc = ed.document;
    if (!md(doc)) {
      if (await hasCmd('r.runNextChunk')) { await prepR(); await exec('r.runNextChunk'); }
      return;
    }
    const m = modelFor(doc);
    const line = cursorLine(ed);
    const cur = M.chunkAt(m, line);
    const nx = m.chunks.find((c) => c.start > (cur ? cur.end : line));
    if (!nx) { flash('No more chunks'); return; }
    const target = nx.codeEnd >= nx.codeStart ? nx.codeStart : nx.start;
    ed.selection = new vscode.Selection(target, 0, target, 0);
    ed.revealRange(new vscode.Range(nx.start, 0, nx.end, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    if (!nx.isR && !(inlineOn(doc) && inlineEngine(nx))) {
      if (doc.languageId === 'quarto' && (await hasCmd('quarto.runCurrentCell'))) { await exec('quarto.runCurrentCell'); return; }
      flash('Only R chunks can be run in the console (this is a ' + nx.engine + ' chunk)');
      return;
    }
    await runChunks(ed, [nx]);
  });

  const aboveBelow = (below) => async (arg) => {
    const ed = await editorFor(arg);
    if (!ed) { return; }
    const doc = ed.document;
    if (!md(doc)) {
      const id = below ? 'r.runBelowChunks' : 'r.runAboveChunks';
      if (await hasCmd(id)) { await prepR(); await exec(id); }
      return;
    }
    const m = modelFor(doc);
    const line = cursorLine(ed);
    const cur = M.chunkAt(m, line);
    const list = below
      ? m.chunks.filter((c) => c.start > (cur ? cur.end : line) && c.eval)
      : m.chunks.filter((c) => c.end < (cur ? cur.start : line) && c.eval);
    await runChunks(ed, list, {
      quartoCmd: below ? 'quarto.runCellsBelow' : 'quarto.runCellsAbove',
      empty: below ? 'No chunks below' : 'No chunks above',
      setup: !below ? false : undefined,
    });
  };
  reg('rstudio.editor.runChunksAbove', aboveBelow(false));
  reg('rstudio.editor.runChunksBelow', aboveBelow(true));

  reg('rstudio.editor.runSetupChunk', async (arg) => {
    const ed = await editorFor(arg, MD);
    if (!ed) { return; }
    const s = setupChunk(modelFor(ed.document));
    if (!s) { flash('This document has no chunk named "setup"'); return; }
    await runChunks(ed, [s], { setup: false });
  });
  reg('rstudio.editor.toggleRunSetupChunkAutomatically', async () => {
    const v = cfg().get('rmarkdown.runSetupChunkAutomatically', true);
    await cfg().update('rmarkdown.runSetupChunkAutomatically', !v, vscode.ConfigurationTarget.Global);
  });
  reg('rstudio.editor.restartRunAllChunks', async (arg) => {
    const ed = await editorFor(arg, MD);
    if (!ed) { return; }
    if (await hasCmd('rstudio.session.restartRunAllChunks')) {
      await exec('rstudio.session.restartRunAllChunks');
      return;
    }
    await api.restartR();
    for (let i = 0; i < 50 && !(api.rTerminals && api.rTerminals().length); i++) { await sleep(100); }
    await sleep(800);
    await vscode.window.showTextDocument(ed.document, ed.viewColumn);
    await exec('rstudio.editor.runAllChunks');
  });

  // ---- Run From Beginning To Line / From Line to End ------------------------------------------------------
  const partial = (toEnd) => async (arg) => {
    const ed = await editorFor(arg);
    if (!ed) { return; }
    const doc = ed.document;
    const line = cursorLine(ed);
    const last = doc.lineCount - 1;
    if (!md(doc)) {
      await runRanges(doc, [toEnd ? lines(line, last) : lines(0, line)]);
      return;
    }
    const ranges = [];
    for (const c of modelFor(doc).chunks) {
      if (!c.isR || c.codeEnd < c.codeStart) { continue; }
      const inside = line >= c.start && line <= c.end;
      if (!toEnd && c.end < line && c.eval) { ranges.push(lines(c.codeStart, c.codeEnd)); }
      if (toEnd && c.start > line && c.eval) { ranges.push(lines(c.codeStart, c.codeEnd)); }
      if (inside) {
        if (toEnd) { ranges.push(lines(Math.max(line, c.codeStart), c.codeEnd)); } else if (line >= c.codeStart) { ranges.push(lines(c.codeStart, Math.min(line, c.codeEnd))); }
      }
    }
    ranges.sort((a, b) => a.sl - b.sl);
    await runRanges(doc, ranges);
  };
  reg('rstudio.editor.runFromBeginningToLine', partial(false));
  reg('rstudio.editor.runFromLineToEnd', partial(true));

  // ---- Run Function Definition (Cmd+Option+F) / Run Code Section (Cmd+Option+T) --------------------------
  reg('rstudio.editor.runFunction', async (arg) => {
    const ed = await editorFor(arg);
    if (!ed) { return; }
    const fns = M.functionsAt(modelFor(ed.document), cursorLine(ed));
    const top = fns[fns.length - 1];
    if (!top) { flash('The cursor is not inside a function definition'); return; }
    await runRanges(ed.document, [lines(top.start, top.end)]);
  });

  reg('rstudio.editor.runSection', async (arg) => {
    const ed = await editorFor(arg);
    if (!ed) { return; }
    const doc = ed.document;
    const m = modelFor(doc);
    let nd = M.scopeAt(m, cursorLine(ed));
    while (nd && nd.kind !== 'section' && nd.kind !== 'header') { nd = nd.parent; }
    if (!nd) { flash('The cursor is not inside a code section'); return; }
    if (nd.kind === 'section') {
      await runRanges(doc, [lines(nd.start, nd.end)]);
    } else {
      await runChunks(ed, m.chunks.filter((c) => c.start >= nd.start && c.end <= nd.end && c.eval), { empty: 'No R chunks in this section' });
    }
  });

  // ---- Source / Source with Echo / Source as Background Job ----------------------------------------------
  async function sourceDocument(doc, echo) {
    const ed = vscode.window.activeTextEditor;
    if (ed && ed.document === doc && (await hasCmd('r.runSource'))) {
      await prepR();
      await exec(echo ? 'r.runSourcewithEcho' : 'r.runSource');
      return;
    }
    if (doc.isDirty && !(await doc.save())) { return; }
    const enc = vscode.workspace.getConfiguration('r').get('source.encoding', 'UTF-8');
    await sendCode('source(' + rStr(tilde(doc.uri.fsPath)) + ', encoding = ' + rStr(enc) + (echo ? ', echo = TRUE' : '') + ')');
  }
  S.sourceDocument = sourceDocument;

  const sourceCmd = (echo) => async (arg) => {
    const ed = await editorFor(arg, new Set(['r']));
    if (!ed) {
      const e = vscode.window.activeTextEditor;
      if (e && e.document.languageId === 'rmd') { await exec('rstudio.editor.knit'); }
      if (e && e.document.languageId === 'quarto') { await exec('rstudio.editor.render'); }
      return;
    }
    if (ed.document.isUntitled) {
      // RStudio sources an unsaved script by running its whole text
      await runRanges(ed.document, [lines(0, ed.document.lineCount - 1)]);
      return;
    }
    await sourceDocument(ed.document, echo);
  };
  reg('rstudio.editor.source', sourceCmd(false));
  reg('rstudio.editor.sourceWithEcho', sourceCmd(true));

  let jobN = 0;
  reg('rstudio.editor.sourceAsJob', async (arg) => {
    const ed = await editorFor(arg, new Set(['r']));
    if (!ed) { return; }
    let doc = ed.document;
    if (doc.isUntitled) {
      const uri = await vscode.workspace.save(doc.uri);
      if (!uri) { return; }
      doc = await vscode.workspace.openTextDocument(uri);
    } else if (doc.isDirty && !(await doc.save())) {
      return;
    }
    if (await hasCmd('rstudio.session.sourceAsJob')) {
      await exec('rstudio.session.sourceAsJob', doc.uri);
      return;
    }
    if (!vscode.workspace.isTrusted) { return; }
    // Fallback: run the script with Rscript in its own tab of the Console pane.
    const file = doc.uri.fsPath;
    const job = new S.ProcTerminal('Job ' + (++jobN) + ': ' + path.basename(file), 'server-process');
    job.ensure().show(true);
    job.write('\x1b[1m==> Rscript ' + tilde(file) + '\x1b[0m\n\n');
    const started = Date.now();
    const res = await job.run(rBinaries().Rscript, ['--no-save', '--no-restore', file],
      { cwd: fs.existsSync(path.dirname(file)) ? path.dirname(file) : undefined, env: S.renderEnv() });
    const secs = Math.round((Date.now() - started) / 1000);
    job.write('\n' + (res.code === 0 ? '\x1b[32m[Job succeeded' : '\x1b[31m[Job failed (exit status ' + res.code + ')') + ', ' + secs + 's]\x1b[0m\n');
  });
}

module.exports = { activate() { /* helper module of source.js */ }, register };
