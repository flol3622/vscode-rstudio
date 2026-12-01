'use strict';
// Notebooks: inline chunk output for R Markdown and Quarto documents, like RStudio's "Chunk Output Inline".
//  - run(): writes a request file, runs  .rs$nb("id")  in the console, collects the events of R/features/notebook.R;
//  - the output of a chunk is an editor inset (a webview between two lines) below the closing fence. Editor insets are a
//    proposed API of VS Code: they work when "enable-proposed-api": ["local.rstudio-mode"] is in argv.json (offered once,
//    see offerInsets()). Without it, output goes to the console and the Plots pane;
//  - outputs are stored per document and restored when it is reopened.
// Pure helpers are exported for tests.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const M = require('./source-model');
const { rBinaries } = require('../rutil');

const MD = new Set(['rmd', 'quarto']);
const RUNNABLE = new Set(['r', 'python', 'sql', 'bash', 'sh', 'zsh', 'perl', 'ruby', 'node', 'awk', 'sed', 'lua', 'julia', 'php', 'rcpp', 'stan']);
const EXT_ID = 'local.rstudio-mode';
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const esc1 = (s) => String(s).replace(/\\/g, '\\').replace(/\r?\n/g, '\\n');

// ---------------------------------------------------------------------------------------------------
// outputs → pages (RStudio's gallery: console text, plots, tables, widgets)
// ---------------------------------------------------------------------------------------------------

/** Apply a terminal's carriage returns and backspaces, drop ANSI control sequences other than colours. */
function cleanText(s) {
  // eslint-disable-next-line no-control-regex
  let t = s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-HJKSTfhlsu]/g, '').replace(/\r\n/g, '\n');
  if (t.includes('\r')) { t = t.split('\n').map((l) => l.split('\r').reduce((acc, p) => p + acc.slice(p.length), '')).join('\n'); }
  while (/[^\n]\x08/.test(t)) { t = t.replace(/[^\n]\x08/g, ''); } // eslint-disable-line no-control-regex
  return t;
}

/** [{ kind: 'console', parts: [{ kind, text }] } | { kind: 'plot' | 'data' | 'html', ... }] */
function toPages(outputs) {
  const pages = [];
  for (const o of outputs) {
    if (['text', 'message', 'warning', 'error'].includes(o.kind)) {
      let p = pages[pages.length - 1];
      if (!p || p.kind !== 'console') { p = { kind: 'console', parts: [] }; pages.push(p); }
      const last = p.parts[p.parts.length - 1];
      if (last && last.kind === o.kind && o.kind === 'text') { last.text += o.text; } else { p.parts.push({ kind: o.kind, text: o.text }); }
    } else { pages.push(o); }
  }
  for (const p of pages) {
    if (p.kind === 'console') { p.parts = p.parts.map((x) => ({ kind: x.kind, text: cleanText(x.text).replace(/\n$/, '') })).filter((x) => x.text); }
  }
  return pages.filter((p) => p.kind !== 'console' || p.parts.length);
}

/** Height in pixels of the output (an estimate; the webview corrects it). */
function estimateHeight(pages, width, collapsed) {
  if (collapsed) { return 24; }
  const CONSOLE_MAX = 400;
  let h = 0;
  for (const p of pages) {
    let ph;
    if (p.kind === 'console') {
      const n = p.parts.reduce((a, x) => a + x.text.split('\n').length, 0);
      ph = Math.min(CONSOLE_MAX, n * 16 + 14 + p.parts.length * 4);
    } else if (p.kind === 'plot') {
      const w = Math.min(p.width || 672, Math.max(200, width - 24));
      ph = w * ((p.height || 480) / (p.width || 672)) + 14;
    } else if (p.kind === 'data') {
      const rows = Math.min(10, p.table.cols.length ? Math.min(p.table.nrow, 1000) : 0);
      ph = 62 + rows * 24 + (p.table.nrow > 10 || p.table.cols.length > 8 ? 28 : 0);
    } else { ph = Math.min(800, (p.height || 400)) + 14; }
    h = Math.max(h, ph);
  }
  return Math.ceil(h + 14 + (pages.length > 1 ? 74 : 0));
}

/** editor_options: chunk_output_type of a YAML header: 'inline' | 'console' | undefined. */
function yamlOutputType(text) {
  const m = /^---\s*\n([\s\S]*?)\n(---|\.\.\.)\s*(\n|$)/.exec(text.replace(/\r\n/g, '\n'));
  const t = m && /^\s*chunk_output_type:\s*["']?(inline|console)/m.exec(m[1]);
  return t ? t[1] : undefined;
}

/** The YAML header with editor_options: chunk_output_type set. Returns { start, end, text } (lines replaced) or undefined. */
function setYamlOutputType(lines, value) {
  if (!lines.length || !/^---\s*$/.test(lines[0])) { return undefined; }
  let end = -1;
  for (let k = 1; k < lines.length; k++) { if (/^(---|\.\.\.)\s*$/.test(lines[k])) { end = k; break; } }
  if (end < 0) { return undefined; }
  const head = lines.slice(1, end);
  const c = head.findIndex((l) => /^\s*chunk_output_type:/.test(l));
  if (c >= 0) { head[c] = head[c].replace(/chunk_output_type:.*/, 'chunk_output_type: ' + value); } else {
    const e = head.findIndex((l) => /^editor_options:\s*$/.test(l));
    if (e >= 0) { head.splice(e + 1, 0, '  chunk_output_type: ' + value); } else { head.push('editor_options:', '  chunk_output_type: ' + value); }
  }
  return { start: 1, end: end - 1, text: head.join('\n') };
}

/** Renders an html_notebook without running code: args = Rmd file, outputs (JSON), temp folder. */
const NB_R = `a <- commandArgs(TRUE)
out <- jsonlite::fromJSON(a[2], simplifyVector = FALSE)
i <- 0L
src <- function(code, context, ...) {
  i <<- if (is.numeric(context$chunk.index)) context$chunk.index else i + 1L
  res <- list()
  if (!identical(context$echo, FALSE) && !identical(context$include, FALSE))
    res <- list(rmarkdown::html_notebook_output_code(code, attributes = list(class = "r")))
  if (i > length(out)) return(res)
  for (o in out[[i]]) {
    res[[length(res) + 1L]] <- switch(o$kind,
      plot = if (file.exists(o$file)) rmarkdown::html_notebook_output_img(o$file),
      data = {
        d <- as.data.frame(lapply(o$cols, function(k) vapply(k$values, function(v) if (is.null(v)) NA_character_ else as.character(v), "")), stringsAsFactors = FALSE)
        names(d) <- vapply(o$cols, function(k) k$name, "")
        d[] <- lapply(d, utils::type.convert, as.is = TRUE)
        if (length(o$rownames)) rownames(d) <- make.unique(unlist(o$rownames))
        rmarkdown::html_notebook_output_html(paste(knitr::kable(utils::head(d, 200), format = "html", table.attr = 'class="table table-condensed"'), collapse = "\\n"))
      },
      rmarkdown::html_notebook_output_code(o$text))
  }
  Filter(Negate(is.null), res)
}
f <- a[1]
rmarkdown::render(f, output_format = "html_notebook", output_options = list(output_source = src), intermediates_dir = a[3], quiet = TRUE)
`;

// ---------------------------------------------------------------------------------------------------
// activation
// ---------------------------------------------------------------------------------------------------

function activate(context, api) {
  if (!api.panes || !api.panes.dir) { return; }
  const cfg = () => vscode.workspace.getConfiguration('rstudio');
  const log = (w, e) => { try { console.warn('[rstudio-mode] notebook ' + w + ': ' + (e && e.message ? e.message : e)); } catch (_) { /* ignore */ } };
  const reqDir = path.join(api.panes.dir, 'nb');
  fs.rmSync(reqDir, { recursive: true, force: true });
  fs.mkdirSync(reqDir, { recursive: true });
  const cacheRoot = path.join((context.storageUri || context.globalStorageUri).fsPath, 'notebooks');
  fs.mkdirSync(cacheRoot, { recursive: true });

  let insetsOk = typeof vscode.window.createWebviewTextEditorInset === 'function' || 'createWebviewTextEditorInset' in vscode.window;
  if ((context.extension.packageJSON.enabledApiProposals || []).length === 0) { insetsOk = false; }
  let insetWidth = 800;
  let seq = Date.now() % 1e6;

  /** uri → { uri, dir, cells: [cell], loaded } ; cell: { id, anchor, label, engine, hash, outputs, state, collapsed, active, views: Map(editor → view) } */
  const docs = new Map();
  const byRun = new Map(); // run id → { nd, cell }

  const modelOf = (doc) => M.parseDocument(doc.getText(), doc.languageId);
  const isNb = (doc) => !!doc && MD.has(doc.languageId) && (doc.uri.scheme === 'file' || doc.uri.scheme === 'untitled');
  const inlineWanted = (doc) => isNb(doc) && (yamlOutputType(doc.getText()) || (cfg().get('rmarkdown.chunkOutputInline', true) ? 'inline' : 'console')) === 'inline';
  const inline = (doc) => insetsOk && inlineWanted(doc) && vscode.workspace.isTrusted;
  const codeHash = (doc, c) => md5(doc.getText(new vscode.Range(c.start, 0, c.end, 0)).replace(/\s+$/gm, ''));

  function nbFor(doc) {
    const key = doc.uri.toString();
    let nd = docs.get(key);
    if (!nd) {
      nd = { uri: key, dir: path.join(cacheRoot, md5(key)), cells: [], loaded: false };
      docs.set(key, nd);
    }
    if (!nd.loaded) { nd.loaded = true; load(nd, doc); }
    return nd;
  }

  // ---- storage ------------------------------------------------------------------------------------
  function load(nd, doc) {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(path.join(nd.dir, 'index.json'), 'utf8')); } catch (_) { return; }
    const chunks = modelOf(doc).chunks;
    const hashes = chunks.map((c) => codeHash(doc, c));
    const used = new Set();
    for (const s of saved.cells || []) {
      let k = hashes.findIndex((h, i) => h === s.hash && !used.has(i));
      if (k < 0 && s.label) { k = chunks.findIndex((c, i) => c.label === s.label && c.engine === s.engine && !used.has(i)); }
      if (k < 0) { continue; }
      used.add(k);
      nd.cells.push({
        id: s.id, anchor: chunks[k].end, label: chunks[k].label, engine: s.engine, hash: s.hash,
        outputs: s.outputs || [], state: 'done', collapsed: !!s.collapsed, views: new Map(),
      });
    }
  }
  function save(nd) {
    clearTimeout(nd.saveTimer);
    nd.saveTimer = setTimeout(() => saveNow(nd), 600);
  }
  function saveNow(nd) {
    try {
      const cells = nd.cells.filter((c) => c.outputs.length && c.state === 'done')
        .map((c) => ({ id: c.id, label: c.label, engine: c.engine, hash: c.hash, outputs: c.outputs, collapsed: c.collapsed }));
      const file = path.join(nd.dir, 'index.json');
      if (!cells.length) { fs.rmSync(nd.dir, { recursive: true, force: true }); return; }
      fs.mkdirSync(nd.dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ uri: nd.uri, cells }));
      const keep = new Set(nd.cells.map((c) => c.id));
      for (const f of fs.readdirSync(nd.dir)) {
        if (f !== 'index.json' && !keep.has(f.split('-')[0])) { fs.rmSync(path.join(nd.dir, f), { recursive: true, force: true }); }
      }
    } catch (e) { log('save', e); }
  }
  // Outputs of documents not opened for 60 days.
  setTimeout(() => {
    try {
      for (const d of fs.readdirSync(cacheRoot)) {
        const p = path.join(cacheRoot, d);
        const idx = path.join(p, 'index.json');
        if (fs.existsSync(idx) && Date.now() - fs.statSync(idx).mtimeMs > 60 * 864e5) { fs.rmSync(p, { recursive: true, force: true }); }
      }
    } catch (_) { /* ignore */ }
  }, 20000);

  // ---- rendering: editor insets ----------------------------------------------------------------------
  const media = vscode.Uri.joinPath(context.extensionUri, 'media', 'notebook');
  function html(webview, cell) {
    const nonce = crypto.randomBytes(16).toString('hex');
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-src http://127.0.0.1:* http://localhost:*;">
<link rel="stylesheet" href="${webview.asWebviewUri(vscode.Uri.joinPath(media, 'output.css'))}"></head>
<body data-cell="${cell.id}"><div id="out"></div>
<script nonce="${nonce}" src="${webview.asWebviewUri(vscode.Uri.joinPath(media, 'output.js'))}"></script></body></html>`;
  }
  const payload = (webview, cell) => ({
    type: 'render', running: cell.state !== 'done', collapsed: cell.collapsed, active: cell.active,
    font: vscode.workspace.getConfiguration('editor').get('fontFamily'), size: vscode.workspace.getConfiguration('editor').get('fontSize', 12),
    pages: toPages(cell.outputs).map((p) => {
      if (p.kind === 'plot') { return Object.assign({}, p, { src: String(webview.asWebviewUri(vscode.Uri.file(p.file))) + '?' + (p.rev || 0) }); }
      if (p.kind === 'html') { return Object.assign({}, p, { src: api.panes.fileUrl(p.file) }); }
      return p;
    }),
  });
  const lineHeight = () => {
    const e = vscode.workspace.getConfiguration('editor');
    const fs0 = e.get('fontSize', 12);
    const lh = e.get('lineHeight', 0);
    const px = lh === 0 ? Math.round(1.5 * fs0) : lh < 8 ? Math.round(lh * fs0) : lh;
    return Math.max(8, px);
  };
  const toLines = (px) => Math.max(1, Math.ceil((px / lineHeight()) * 10) / 10);

  function dropView(cell, ed) {
    const v = cell.views.get(ed);
    if (!v) { return; }
    cell.views.delete(ed);
    try { v.inset.dispose(); } catch (_) { /* gone */ }
  }
  function makeView(nd, cell, ed, px) {
    if (cell.anchor >= ed.document.lineCount) { return; }
    let inset;
    try {
      inset = vscode.window.createWebviewTextEditorInset(ed, cell.anchor, toLines(px), {
        enableScripts: true, localResourceRoots: [media, vscode.Uri.file(nd.dir), vscode.Uri.file(cacheRoot)],
      });
    } catch (e) {
      if (/proposed|enabledApiProposals|editorInsets|CANNOT/i.test(String(e && e.message))) { insetsOk = false; }
      log('inset', e);
      return;
    }
    const view = { inset, px, ready: false };
    cell.views.set(ed, view);
    inset.onDidDispose(() => { if (cell.views.get(ed) === view) { cell.views.delete(ed); } });
    inset.webview.onDidReceiveMessage((m) => { try { onMessage(nd, cell, ed, view, m); } catch (e) { log('message', e); } });
    inset.webview.html = html(inset.webview, cell);
  }
  function visible(cell) { return cell.outputs.length > 0; }
  /** Bring the insets of a document in line with its cells. */
  function sync(nd) {
    if (!insetsOk) { return; }
    const eds = vscode.window.visibleTextEditors.filter((e) => e.document.uri.toString() === nd.uri);
    for (const cell of nd.cells) {
      for (const ed of [...cell.views.keys()]) { if (!eds.includes(ed)) { dropView(cell, ed); } }
      for (const ed of eds) {
        if (!visible(cell) || !inlineWanted(ed.document)) { dropView(cell, ed); continue; }
        if (!cell.views.has(ed)) { makeView(nd, cell, ed, estimateHeight(toPages(cell.outputs), insetWidth, cell.collapsed)); }
      }
    }
  }
  /** New content: post it when it fits, else make a higher (or lower) inset. */
  function update(nd, cell) {
    clearTimeout(cell.updateTimer);
    cell.updateTimer = setTimeout(() => {
      const px = estimateHeight(toPages(cell.outputs), insetWidth, cell.collapsed);
      for (const [ed, v] of [...cell.views]) {
        if (!visible(cell)) { dropView(cell, ed); continue; }
        if (Math.abs(v.px - px) > lineHeight()) { resize(nd, cell, ed, px); } else if (v.ready) { v.inset.webview.postMessage(payload(v.inset.webview, cell)); }
      }
      sync(nd);
    }, cell.state === 'done' ? 30 : 200);
  }
  function resize(nd, cell, ed, px) {
    dropView(cell, ed);
    makeView(nd, cell, ed, px);
  }

  function onMessage(nd, cell, ed, view, m) {
    if (m.type === 'ready') {
      view.ready = true;
      view.inset.webview.postMessage(payload(view.inset.webview, cell));
    } else if (m.type === 'height') {
      if (m.width > 100) { insetWidth = m.width; }
      const px = Math.max(20, Math.min(1400, Number(m.height) || 0));
      view.tries = (view.tries || 0) + 1;
      // the webview knows better than the estimate; a tolerance so that it does not flicker
      if (px - view.px > 4 || view.px - px > lineHeight() * 1.5) {
        cell.resizes = (cell.resizes || 0) + 1;
        if (cell.resizes < 12 || m.user) { resize(nd, cell, ed, px); }
      }
    } else if (m.type === 'wheel') {
      const lines = Math.round((m.dy || 0) / lineHeight());
      if (lines && vscode.window.activeTextEditor === ed) {
        vscode.commands.executeCommand('editorScroll', { to: lines > 0 ? 'down' : 'up', by: 'line', value: Math.abs(lines), revealCursor: false });
      } else if (lines) {
        const r = ed.visibleRanges[0];
        if (r) { const t = Math.max(0, (lines > 0 ? r.start.line + lines : r.start.line + lines)); ed.revealRange(new vscode.Range(t, 0, t, 0), vscode.TextEditorRevealType.AtTop); }
      }
    } else if (m.type === 'clear') {
      removeCell(nd, cell);
    } else if (m.type === 'collapse') {
      cell.collapsed = !cell.collapsed;
      cell.resizes = 0;
      save(nd);
      update(nd, cell);
      for (const e of [...cell.views.keys()]) { resize(nd, cell, e, estimateHeight(toPages(cell.outputs), insetWidth, cell.collapsed)); }
    } else if (m.type === 'popout') {
      popout(cell);
    } else if (m.type === 'active') {
      cell.active = m.index;
    } else if (m.type === 'savePlot') {
      savePlot(m.index, cell);
    } else if (m.type === 'copy') {
      vscode.env.clipboard.writeText(String(m.text || ''));
    } else if (m.type === 'external' && /^https?:/i.test(String(m.url))) {
      vscode.env.openExternal(vscode.Uri.parse(m.url));
    }
  }
  function popout(cell) {
    const panel = vscode.window.createWebviewPanel('rstudio.notebook.output', cell.label ? 'Chunk Output: ' + cell.label : 'Chunk Output', vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media, vscode.Uri.file(cacheRoot)] });
    panel.webview.onDidReceiveMessage((m) => {
      if (m.type === 'ready') { panel.webview.postMessage(Object.assign(payload(panel.webview, cell), { panel: true, collapsed: false })); } else if (m.type === 'savePlot') { savePlot(m.index, cell); } else if (m.type === 'copy') { vscode.env.clipboard.writeText(String(m.text || '')); }
    });
    panel.webview.html = html(panel.webview, cell);
  }
  async function savePlot(index, cell) {
    const p = toPages(cell.outputs)[index];
    if (!p || p.kind !== 'plot') { return; }
    const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(os.homedir(), (cell.label || 'Rplot') + '.png')), filters: { PNG: ['png'] } });
    if (target) { await fs.promises.copyFile(p.file, target.fsPath); }
  }
  function removeCell(nd, cell) {
    for (const ed of [...cell.views.keys()]) { dropView(cell, ed); }
    clearTimeout(cell.updateTimer);
    nd.cells = nd.cells.filter((c) => c !== cell);
    for (const [k, r] of byRun) { if (r.cell === cell) { byRun.delete(k); } }
    decorate(nd);
    save(nd);
  }

  // ---- gutter: queued / running / failed lines --------------------------------------------------------
  const bar = (color) => vscode.window.createTextEditorDecorationType({
    isWholeLine: true, borderStyle: 'solid', borderColor: color, borderWidth: '0 0 0 4px', overviewRulerColor: color, overviewRulerLane: vscode.OverviewRulerLane.Left,
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  });
  const DECO = { queued: bar('#B7E1B7'), running: bar('#2FA12F'), done: bar('#B7D9B7'), error: bar('#D33A2C') };
  context.subscriptions.push(...Object.values(DECO));
  function decorate(nd) {
    for (const ed of vscode.window.visibleTextEditors.filter((e) => e.document.uri.toString() === nd.uri)) {
      const r = { queued: [], running: [], error: [], done: [] };
      const add = (k, a, b) => { if (b >= a && a < ed.document.lineCount) { r[k].push(new vscode.Range(a, 0, b, 0)); } };
      for (const c of nd.cells) {
        const run = c.run;
        if (!run) { continue; }
        if (c.state === 'queued') { add('queued', run.from, run.to); }
        if (c.state === 'running') {
          const p = run.progress || { from: run.from, to: run.from };
          add('running', run.from, p.to);
          add('queued', p.to + 1, run.to);
        }
        if (run.error) { add('error', run.error.from, run.error.to); }
      }
      for (const k of Object.keys(DECO)) { ed.setDecorations(DECO[k], r[k]); }
    }
    vscode.commands.executeCommand('setContext', 'rstudio.notebook.running', [...byRun.values()].length > 0);
  }

  // ---- edits: outputs stay with their chunk --------------------------------------------------------------
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((e) => {
    const nd = docs.get(e.document.uri.toString());
    if (!nd || !e.contentChanges.length) { return; }
    for (const ch of e.contentChanges) {
      const delta = (ch.text.match(/\n/g) || []).length - (ch.range.end.line - ch.range.start.line);
      for (const c of nd.cells) {
        const shift = (l) => (ch.range.end.line < l || (ch.range.end.line === l && ch.range.end.character === 0 && ch.range.start.line < l) ? l + delta
          : ch.range.start.line === l && ch.range.end.line === l && ch.range.start.character === 0 && ch.text.endsWith('\n') ? l + delta : l);
        c.anchor = shift(c.anchor);
        if (c.run) {
          c.run.from = shift(c.run.from); c.run.to = shift(c.run.to);
          if (c.run.progress) { c.run.progress = { from: shift(c.run.progress.from), to: shift(c.run.progress.to) }; }
          c.run.error = undefined;
        }
      }
    }
    clearTimeout(nd.editTimer);
    nd.editTimer = setTimeout(() => reconcile(nd, e.document), 400);
    decorate(nd);
  }));
  /** After an edit: an output whose chunk is gone goes too; moved fences are followed. */
  function reconcile(nd, doc) {
    const chunks = modelOf(doc).chunks;
    const taken = new Set();
    for (const c of nd.cells.slice()) {
      let ch = chunks.find((k) => k.end === c.anchor && !taken.has(k));
      if (!ch) { ch = chunks.find((k) => c.label && k.label === c.label && k.engine === c.engine && !taken.has(k)); }
      if (!ch) { ch = chunks.find((k) => !taken.has(k) && Math.abs(k.end - c.anchor) <= 2 && k.engine === c.engine && codeHash(doc, k) === c.hash); }
      if (!ch) {
        if (c.state === 'done') { removeCell(nd, c); }
        continue;
      }
      taken.add(ch);
      c.label = ch.label;
      if (ch.end !== c.anchor) {
        c.anchor = ch.end;
        for (const ed of [...c.views.keys()]) { dropView(c, ed); }
      }
    }
    sync(nd);
    if (nd.cells.length) { save(nd); }
  }

  // ---- running ----------------------------------------------------------------------------------------
  const yamlOf = (doc) => {
    const m = /^---\s*\n[\s\S]*?\n(---|\.\.\.)\s*(\n|$)/.exec(doc.getText().replace(/\r\n/g, '\n'));
    return m ? m[0] : '';
  };
  /**
   * Run parts of chunks with inline output. items: [{ chunk, sl, el }] (chunk of the model; lines sl..el of its code,
   * sc/ec optional columns for a selection).
   */
  async function run(doc, items) {
    const nd = nbFor(doc);
    fs.mkdirSync(nd.dir, { recursive: true });
    const yaml = yamlOf(doc);
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri) || (vscode.workspace.workspaceFolders || [])[0];
    const inProject = vscode.workspace.getConfiguration('r').get('rmarkdown.knit.defaults.knitWorkingDirectory') === 'workspace root';
    const wd = inProject && folder ? folder.uri.fsPath : doc.uri.scheme === 'file' ? path.dirname(doc.uri.fsPath) : '';
    const calls = [];
    for (const it of items) {
      const c = it.chunk;
      const text = doc.getText(doc.validateRange(new vscode.Range(it.sl, it.sc || 0, it.el, it.ec === undefined ? 1e9 : it.ec))).replace(/\r\n/g, '\n');
      const old = nd.cells.find((x) => x.anchor === c.end);
      const id = 'c' + (++seq).toString(36) + crypto.randomBytes(2).toString('hex');
      const cell = {
        id, anchor: c.end, label: c.label, engine: c.engine, hash: codeHash(doc, c), outputs: [], state: 'queued', collapsed: false,
        views: new Map(), run: { from: it.sl, to: it.el }, stale: old,
      };
      if (old) {
        // the old output stays until the new run produces something
        cell.previous = old;
        nd.cells = nd.cells.filter((x) => x !== old);
        for (const [k, r] of byRun) { if (r.cell === old) { byRun.delete(k); } }
      }
      nd.cells.push(cell);
      byRun.set(id, { nd, cell });
      const head = [['engine', c.engine], ['line', it.sl], ['outdir', nd.dir], ['wd', wd], ['doc', nd.uri], ['yaml', yaml], ['label', c.label || '']];
      for (const [k, v] of Object.entries(c.options || {})) { head.push(['opt.' + k.replace(/^(fig|out|paged|output)-/, '$1.').replace(/^output\.false$/, 'output'), v]); }
      fs.writeFileSync(path.join(reqDir, id + '.req'), head.map(([k, v]) => k + '\t' + esc1(v)).join('\n') + '\n\n' + text + '\n');
      calls.push('.rs$nb("' + id + '")');
    }
    decorate(nd);
    for (const c of calls) { await api.sendToConsole(c, true, false); }
    return true;
  }
  function dropPrevious(cell) {
    if (!cell.previous) { return; }
    for (const ed of [...cell.previous.views.keys()]) { dropView(cell.previous, ed); }
    clearTimeout(cell.previous.updateTimer);
    cell.previous = undefined;
  }
  function finishRun(id, ok) {
    const r = byRun.get(id);
    if (!r) { return; }
    byRun.delete(id);
    r.cell.state = 'done';
    dropPrevious(r.cell);
    if (!r.cell.outputs.length && !(r.cell.run && r.cell.run.error)) { r.nd.cells = r.nd.cells.filter((c) => c !== r.cell); }
    update(r.nd, r.cell);
    decorate(r.nd);
    save(r.nd);
    try { fs.unlinkSync(path.join(reqDir, id + '.req')); } catch (_) { /* none */ }
    if (ok === false) { /* the console queue drops the rest: see cancelQueued */ }
    endFns.forEach((f) => { try { f(r.nd.uri, r.cell); } catch (e) { log('end', e); } });
  }
  const endFns = [];
  /** Chunks that were queued will not run (error, interrupt, restart). */
  function cancelQueued(all) {
    for (const [id, r] of [...byRun]) {
      if (r.cell.state === 'queued') {
        byRun.delete(id);
        // put the previous output back
        r.nd.cells = r.nd.cells.filter((c) => c !== r.cell);
        if (r.cell.previous) { r.nd.cells.push(r.cell.previous); }
        decorate(r.nd);
      } else if (all) { finishRun(id, false); }
    }
  }

  const asked = new Set();
  api.panes.onREvent('nb', (ev) => {
    const r = byRun.get(ev.id);
    if (ev.kind === 'end') { finishRun(ev.id, ev.ok); return; }
    const cell = r ? r.cell : [...docs.values()].flatMap((d) => d.cells).find((c) => c.id === ev.id);
    if (!cell) { return; }
    const nd = r ? r.nd : [...docs.values()].find((d) => d.cells.includes(cell));
    if (ev.kind === 'start') { cell.state = 'running'; decorate(nd); return; }
    if (ev.kind === 'progress') { cell.run.progress = { from: ev.from, to: ev.to }; decorate(nd); return; }
    if (ev.kind === 'errorline') { cell.run.error = { from: ev.line, to: ev.to === undefined || ev.to === null ? ev.line : ev.to }; decorate(nd); return; }
    if (ev.kind === 'needpkg') {
      if (asked.has(ev.pkg)) { return; }
      asked.add(ev.pkg);
      vscode.window.showInformationMessage("This chunk needs the R package '" + ev.pkg + "'.", 'Install').then((a) => {
        asked.delete(ev.pkg);
        if (a) { api.sendToConsole('install.packages("' + ev.pkg + '")', true, false); }
      });
      return;
    }
    dropPrevious(cell);
    const o = { kind: ev.kind };
    if (ev.kind === 'plot') {
      Object.assign(o, { file: ev.file, n: ev.n, width: ev.width, height: ev.height, rev: 0 });
      const same = cell.outputs.find((x) => x.kind === 'plot' && x.n === ev.n);
      if (same) { same.rev = (same.rev || 0) + 1; update(nd, cell); return; } // lines(), abline(): the same plot again
    } else if (ev.kind === 'data') { Object.assign(o, { title: ev.title, table: ev.table }); } else if (ev.kind === 'html') { Object.assign(o, { file: ev.file, height: ev.height, title: ev.title }); } else { o.text = String(ev.text); }
    cell.outputs.push(o);
    if (cell.state === 'done') { save(nd); }
    update(nd, cell);
  });
  api.panes.onREvent('console.abort', () => cancelQueued(false));
  if (api.queue && api.queue.onClear) { api.queue.onClear(() => cancelQueued(false)); }
  let lastPid;
  api.panes.onRState((s) => {
    const pid = s && s.pid;
    if (lastPid && pid && pid !== lastPid) { cancelQueued(true); }
    if (pid) { lastPid = pid; }
  });
  context.subscriptions.push(vscode.window.onDidCloseTerminal((t) => { if (api.isRTerminal(t)) { cancelQueued(true); } }));

  // ---- editors ------------------------------------------------------------------------------------------
  function refreshAll() {
    for (const ed of vscode.window.visibleTextEditors) {
      if (isNb(ed.document) && insetsOk) {
        const nd = nbFor(ed.document);
        sync(nd);
        decorate(nd);
      }
    }
  }
  context.subscriptions.push(
    vscode.window.onDidChangeVisibleTextEditors(() => { try { refreshAll(); } catch (e) { log('editors', e); } setContexts(); }),
    vscode.window.onDidChangeActiveTextEditor(() => { setContexts(); }),
    vscode.workspace.onDidSaveTextDocument((d) => { setContexts(); const nd = docs.get(d.uri.toString()); if (nd) { saveNow(nd); } }),
    vscode.workspace.onDidCloseTextDocument((d) => {
      const nd = docs.get(d.uri.toString());
      if (nd && ![...byRun.values()].some((r) => r.nd === nd)) { clearTimeout(nd.saveTimer); if (nd.cells.length) { saveNow(nd); } docs.delete(d.uri.toString()); }
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('rstudio.rmarkdown') || e.affectsConfiguration('editor.fontSize') || e.affectsConfiguration('editor.lineHeight')) {
        for (const nd of docs.values()) { for (const c of nd.cells) { for (const ed of [...c.views.keys()]) { dropView(c, ed); } } sync(nd); }
        setContexts();
        lensChanged.fire();
      }
    }));
  // deactivate: write what is pending
  context.subscriptions.push({ dispose: () => { for (const nd of docs.values()) { if (nd.cells.length) { saveNow(nd); } } } });

  function setContexts() {
    const ed = vscode.window.activeTextEditor;
    const nb = !!ed && isNb(ed.document);
    vscode.commands.executeCommand('setContext', 'rstudio.notebook.inline', nb && inlineWanted(ed.document));
  }

  // ---- chunk toolbar: a green triangle in the gutter of each chunk (a "test item": the only clickable thing an
  // extension can put in the gutter), and Run / Run Above / options links when hovering the chunk header. CodeLens is
  // not used: the Quarto extension's own links (console output only) cannot be told apart or hidden.
  const tc = vscode.tests.createTestController('rstudio.chunks', 'Notebook Chunks');
  const runChunkItems = async (request) => {
    const items = [];
    (request.include || []).forEach((it) => items.push(it));
    for (const it of items) {
      const m = /^(.*)#(\d+)$/.exec(it.id);
      if (m && it.range) { await vscode.commands.executeCommand('rstudio.notebook.runChunkAt', { uri: m[1], line: it.range.start.line }); }
    }
  };
  const profile = tc.createRunProfile('Run Chunk', vscode.TestRunProfileKind.Run, runChunkItems, true);
  context.subscriptions.push(tc, profile);
  let toolbarTimer;
  function refreshToolbar() {
    clearTimeout(toolbarTimer);
    toolbarTimer = setTimeout(() => {
      try {
        const on = cfg().get('rmarkdown.chunkToolbar', true);
        const items = [];
        const seen = new Set();
        for (const ed of vscode.window.visibleTextEditors) {
          const doc = ed.document;
          if (!on || !isNb(doc) || seen.has(doc.uri.toString())) { continue; }
          seen.add(doc.uri.toString());
          const file = tc.createTestItem(doc.uri.toString(), path.basename(doc.uri.path), doc.uri);
          const kids = modelOf(doc).chunks.filter((c) => RUNNABLE.has(c.engine.toLowerCase())).map((c) => {
            const it = tc.createTestItem(doc.uri.toString() + '#' + c.index, c.label ? 'Chunk ' + c.index + ': ' + c.label : 'Chunk ' + c.index, doc.uri);
            it.range = new vscode.Range(c.start, 0, c.start, 0);
            return it;
          });
          file.children.replace(kids);
          items.push(file);
        }
        tc.items.replace(items);
      } catch (e) { log('toolbar', e); }
    }, 250);
  }
  const lensChanged = { fire: refreshToolbar };
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(refreshToolbar),
    vscode.workspace.onDidChangeTextDocument((e) => { if (isNb(e.document)) { refreshToolbar(); } }),
    vscode.window.onDidChangeVisibleTextEditors(refreshToolbar),
    vscode.languages.registerHoverProvider([{ language: 'rmd' }, { language: 'quarto' }], {
      provideHover(doc, pos) {
        const c = modelOf(doc).chunks.find((x) => x.start === pos.line);
        if (!c) { return undefined; }
        const arg = encodeURIComponent(JSON.stringify([{ uri: doc.uri.toString(), line: c.start }]));
        const md = new vscode.MarkdownString('[$(play) Run Chunk](command:rstudio.notebook.runChunkAt?' + arg + ' "Run Current Chunk (⇧⌘↩)")' +
          (c.index > 1 ? '&nbsp;&nbsp;|&nbsp;&nbsp;[$(run-above) Run Above](command:rstudio.notebook.runAboveAt?' + arg + ' "Run All Chunks Above")' : '') +
          '&nbsp;&nbsp;|&nbsp;&nbsp;[$(gear) Chunk Options](command:rstudio.notebook.chunkOptions?' + arg + ' "Modify Chunk Options")', true);
        md.isTrusted = { enabledCommands: ['rstudio.notebook.runChunkAt', 'rstudio.notebook.runAboveAt', 'rstudio.notebook.chunkOptions'] };
        return new vscode.Hover(md, doc.lineAt(pos.line).range);
      },
    }));
  refreshToolbar();

  // ---- commands ---------------------------------------------------------------------------------------------
  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (e) { log(id, e); vscode.window.showErrorMessage('RStudio: ' + (e && e.message ? e.message : e)); return undefined; }
  }));
  async function editorAt(arg) {
    let ed = vscode.window.activeTextEditor;
    if (arg && arg.uri) {
      ed = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === arg.uri) || ed;
      if (ed && ed !== vscode.window.activeTextEditor) { ed = await vscode.window.showTextDocument(ed.document, { viewColumn: ed.viewColumn }); }
    }
    return ed && isNb(ed.document) ? ed : undefined;
  }
  const atLine = (id) => async (arg) => {
    const ed = await editorAt(arg);
    if (!ed) { return; }
    if (arg && arg.line !== undefined) {
      const c = modelOf(ed.document).chunks.find((x) => x.start === arg.line);
      const cur = ed.selection.active.line;
      // keep the cursor when it is already in the chunk (RStudio does not move it either)
      if (c && (cur < c.start || cur > c.end)) { const l = Math.min(c.start + 1, c.end); ed.selection = new vscode.Selection(l, 0, l, 0); }
    }
    await vscode.commands.executeCommand(id);
  };
  reg('rstudio.notebook.runChunkAt', atLine('rstudio.editor.runCurrentChunk'));
  reg('rstudio.notebook.runAboveAt', atLine('rstudio.editor.runChunksAbove'));
  const current = () => { const ed = vscode.window.activeTextEditor; return ed && isNb(ed.document) ? { ed, nd: nbFor(ed.document) } : undefined; };
  reg('rstudio.notebook.clearOutput', () => {
    const x = current();
    if (!x) { return; }
    const ch = M.chunkAt(modelOf(x.ed.document), x.ed.selection.active.line);
    const cell = ch && x.nd.cells.find((c) => c.anchor === ch.end);
    if (cell) { removeCell(x.nd, cell); }
  });
  reg('rstudio.notebook.clearAllOutput', () => { const x = current(); if (x) { for (const c of x.nd.cells.slice()) { removeCell(x.nd, c); } } });
  const collapseAll = (v) => () => {
    const x = current();
    if (!x) { return; }
    for (const c of x.nd.cells) {
      if (c.collapsed === v) { continue; }
      c.collapsed = v;
      for (const e of [...c.views.keys()]) { resize(x.nd, c, e, estimateHeight(toPages(c.outputs), insetWidth, v)); }
    }
    save(x.nd);
  };
  reg('rstudio.notebook.collapseAllOutput', collapseAll(true));
  reg('rstudio.notebook.expandAllOutput', collapseAll(false));
  reg('rstudio.notebook.toggleOutput', () => {
    const x = current();
    if (!x) { return; }
    const ch = M.chunkAt(modelOf(x.ed.document), x.ed.selection.active.line);
    const cell = ch && x.nd.cells.find((c) => c.anchor === ch.end);
    if (cell) { onMessage(x.nd, cell, x.ed, cell.views.get(x.ed), { type: 'collapse' }); }
  });
  const setType = (value) => async () => {
    const x = current();
    if (!x) { return; }
    const doc = x.ed.document;
    const lines = doc.getText().split(/\r?\n/);
    const e = setYamlOutputType(lines, value);
    if (e) {
      await x.ed.edit((b) => b.replace(new vscode.Range(e.start, 0, e.end, e.end >= e.start ? doc.lineAt(e.end).text.length : 0), e.text));
    } else {
      await cfg().update('rmarkdown.chunkOutputInline', value === 'inline', vscode.ConfigurationTarget.Global);
    }
    sync(x.nd);
    setContexts();
    if (value === 'inline' && !insetsOk) { await offerInsets(true); }
  };
  reg('rstudio.editor.chunkOutputInline', setType('inline'));
  reg('rstudio.editor.chunkOutputInConsole', setType('console'));
  reg('rstudio.notebook.enableInline', () => offerInsets(true));
  // Source / Visual: the visual editor of the Quarto extension, for Quarto and R Markdown.
  reg('rstudio.notebook.visualMode', async () => {
    const ed = vscode.window.activeTextEditor;
    if (!ed || !isNb(ed.document)) { return; }
    if (ed.document.isUntitled) { vscode.window.showInformationMessage('Save the document first to edit it in visual mode.'); return; }
    if (ed.document.languageId === 'quarto') { await vscode.commands.executeCommand('quarto.editInVisualMode'); return; }
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    await vscode.commands.executeCommand('vscode.openWith', ed.document.uri, 'quarto.visualEditor', vscode.ViewColumn.Active);
    // one tab, as with RStudio's Source / Visual switch (unless the visual editor was declined)
    const now = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (tab && now && now !== tab && now.input instanceof vscode.TabInputCustom && now.input.viewType === 'quarto.visualEditor') {
      await vscode.window.tabGroups.close(tab, true);
    }
  });

  // ---- chunk options (RStudio's gear popup) ------------------------------------------------------------------
  const OUTPUT = [
    { label: '(Use document default)', set: {} },
    { label: 'Show output only', set: { echo: 'FALSE' } },
    { label: 'Show code and output', set: { echo: 'TRUE' } },
    { label: 'Show nothing (run code)', set: { include: 'FALSE' } },
    { label: "Show nothing (don't run code)", set: { eval: 'FALSE', include: 'FALSE' } },
  ];
  reg('rstudio.notebook.chunkOptions', async (arg) => {
    const ed = await editorAt(arg);
    if (!ed) { return; }
    const find = () => {
      const m = modelOf(ed.document);
      return arg && arg.line !== undefined ? m.chunks.find((c) => c.start === arg.line) : M.chunkAt(m, ed.selection.active.line);
    };
    for (;;) {
      const c = find();
      if (!c) { return; }
      const is = (k, d) => (c.options[k] === undefined ? d : !/^(false|f|no)$/i.test(c.options[k]));
      const mode = c.options.include !== undefined && !is('include', true) ? (is('eval', true) ? 3 : 4) : c.options.echo === undefined ? 0 : is('echo', true) ? 2 : 1;
      const items = [
        { label: 'Chunk name', description: c.label || '(unnamed)', act: 'name' },
        { label: 'Output', description: OUTPUT[mode].label, act: 'output' },
        { label: (is('warning', true) ? '$(check) ' : '$(blank) ') + 'Show warnings', act: 'warning' },
        { label: (is('message', true) ? '$(check) ' : '$(blank) ') + 'Show messages', act: 'message' },
        { label: (is('paged.print', true) ? '$(check) ' : '$(blank) ') + 'Use paged tables', act: 'paged.print' },
        { label: 'Figure size', description: c.options['fig.width'] || c.options['fig-width'] || c.options['fig.height'] ? (c.options['fig.width'] || c.options['fig-width'] || '7') + ' × ' + (c.options['fig.height'] || c.options['fig-height'] || '5') + ' in' : '(default)', act: 'fig' },
        { label: '$(close) Revert all options', act: 'revert' },
      ];
      const pick = await vscode.window.showQuickPick(items, { title: 'Chunk Options', placeHolder: 'Choose an option to change (Esc to close)' });
      if (!pick) { return; }
      const set = {};
      if (pick.act === 'name') {
        const v = await vscode.window.showInputBox({ title: 'Chunk name', value: c.label, validateInput: (s) => (/[,{}"'`]/.test(s) ? 'Letters, digits, - and _ only' : undefined) });
        if (v === undefined) { continue; }
        await writeOptions(ed, c, {}, v.trim());
        continue;
      }
      if (pick.act === 'output') {
        const o = await vscode.window.showQuickPick(OUTPUT, { title: 'Output' });
        if (!o) { continue; }
        Object.assign(set, { echo: undefined, eval: undefined, include: undefined }, o.set);
      } else if (pick.act === 'fig') {
        const v = await vscode.window.showInputBox({ title: 'Figure size in inches: width x height (empty = default)', value: '', validateInput: (s) => (s.trim() && !/^\s*\d+(\.\d+)?\s*[x×, ]\s*\d+(\.\d+)?\s*$/.test(s) ? 'Example: 7 x 5' : undefined) });
        if (v === undefined) { continue; }
        const n = v.match(/\d+(\.\d+)?/g) || [];
        Object.assign(set, { 'fig.width': n[0], 'fig.height': n[1] });
      } else if (pick.act === 'revert') {
        for (const k of ['echo', 'eval', 'include', 'warning', 'message', 'paged.print', 'fig.width', 'fig.height']) { set[k] = undefined; }
      } else { set[pick.act] = is(pick.act, true) ? 'FALSE' : undefined; }
      await writeOptions(ed, c, set);
    }
  });
  async function writeOptions(ed, c, set, name) {
    const edit = optionEdits(ed.document.getText().split(/\r?\n/), c, set, name, ed.document.languageId === 'quarto');
    await ed.edit((b) => {
      for (const e of edit) {
        if (e.del) { b.delete(new vscode.Range(e.line, 0, e.line + 1, 0)); } else if (e.insert !== undefined) { b.insert(new vscode.Position(e.line, 0), e.insert + '\n'); } else { b.replace(ed.document.lineAt(e.line).range, e.text); }
      }
    });
  }

  // ---- opt-in to the proposed API ------------------------------------------------------------------------------
  const ARGV = process.env.VSCODE_PORTABLE ? path.join(process.env.VSCODE_PORTABLE, 'argv.json') : path.join(os.homedir(), '.vscode', 'argv.json');
  async function offerInsets(force) {
    if (insetsOk) { if (force) { vscode.window.showInformationMessage('Inline chunk output is on.'); } return; }
    let text = '';
    try { text = fs.readFileSync(ARGV, 'utf8'); } catch (_) { /* none yet */ }
    if (argvHas(text)) {
      vscode.window.showInformationMessage('Inline chunk output is enabled in argv.json: quit VS Code completely (⌘Q) and reopen it to use it.');
      return;
    }
    if (!force && context.globalState.get('rstudio.notebook.offered')) { return; }
    const a = await vscode.window.showInformationMessage(
      'Show chunk output below each chunk, like RStudio?', {
        modal: true,
        detail: 'VS Code only allows this through an experimental interface that you must enable. This adds one line to ' + ARGV.replace(os.homedir(), '~') +
          ' (a backup is kept), giving it to the RStudio Mode extension only:\n\n"enable-proposed-api": ["' + EXT_ID + '"]\n\nThe file applies to all VS Code profiles. VS Code must be quit (⌘Q) and reopened afterwards. Until then, chunk output goes to the console and the Plots pane.',
      }, 'Enable');
    await context.globalState.update('rstudio.notebook.offered', true);
    if (a !== 'Enable') { return; }
    const next = argvWith(text);
    if (text) { fs.writeFileSync(ARGV + '.bak.' + Math.floor(Date.now() / 1000), text); }
    fs.mkdirSync(path.dirname(ARGV), { recursive: true });
    fs.writeFileSync(ARGV, next);
    vscode.window.showInformationMessage('Done. Quit VS Code completely (⌘Q) and reopen it to get inline chunk output.');
  }

  // ---- html_notebook: the .nb.html is written on save, from the outputs shown (nothing is run) ----------------------
  let nbBusy = false;
  let nbAgain;
  async function writeNbHtml(doc) {
    if (doc.languageId !== 'rmd' || doc.uri.scheme !== 'file' || !vscode.workspace.isTrusted || !cfg().get('rmarkdown.notebookPreviewOnSave', true)) { return; }
    const head = yamlOf(doc);
    const out = /^output:\s*(\S.*)?$/m.exec(head);
    // the first output format is html_notebook
    if (!out || !(/^["']?html_notebook\b/.test(out[1] || '') || (!out[1] && /^output:\s*\n\s+html_notebook\b/m.test(head)))) { return; }
    if (nbBusy) { nbAgain = doc; return; }
    nbBusy = true;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rsm-nb-'));
    try {
      const nd = nbFor(doc);
      const chunks = modelOf(doc).chunks;
      const data = chunks.map((c) => {
        const cell = nd.cells.find((x) => x.anchor === c.end && x.state === 'done');
        return cell ? toPages(cell.outputs).flatMap((p) => (p.kind === 'console' ? p.parts.map((x) => ({ kind: x.kind, text: x.text.replace(/\x1b\[[0-9;]*m/g, '') })) // eslint-disable-line no-control-regex
          : p.kind === 'plot' ? [{ kind: 'plot', file: p.file }]
            : p.kind === 'data' ? [{ kind: 'data', cols: p.table.cols.map((k) => ({ name: k.name, values: k.values })), rownames: p.table.rownames || null }]
              : [])) : [];
      });
      fs.writeFileSync(path.join(tmp, 'out.json'), JSON.stringify(data));
      fs.writeFileSync(path.join(tmp, 'nb.R'), NB_R);
      const bin = rBinaries();
      await new Promise((resolve, reject) => {
        const { execFile } = require('child_process');
        execFile(bin.rscript || bin.Rscript || 'Rscript', ['--vanilla', path.join(tmp, 'nb.R'), doc.uri.fsPath, path.join(tmp, 'out.json'), tmp],
          { timeout: 120000, env: Object.assign({}, process.env, { PATH: process.env.PATH + ':/usr/local/bin:/opt/homebrew/bin' }), cwd: path.dirname(doc.uri.fsPath), maxBuffer: 1e7 },
          (err, so, se) => (err ? reject(new Error(String(se || err.message).slice(-800))) : resolve()));
      });
    } catch (e) { log('nb.html', e); } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      nbBusy = false;
      if (nbAgain) { const d = nbAgain; nbAgain = undefined; writeNbHtml(d).catch((e) => log('nb.html', e)); }
    }
  }
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument((d) => { if (isNb(d) && insetsOk) { writeNbHtml(d).catch((e) => log('nb.html', e)); } }));

  // ---- api for source-run.js ---------------------------------------------------------------------------------------
  api.notebook = {
    inline,
    /** True when the run was taken over (inline output). */
    run: async (doc, items) => {
      if (!inline(doc)) {
        if (inlineWanted(doc) && !insetsOk) { offerInsets(false).catch((e) => log('offer', e)); }
        return false;
      }
      return run(doc, items);
    },
    onEnd: (f) => endFns.push(f),
    /** Outputs by chunk, for the .nb.html preview. */
    outputs: (doc) => { const nd = nbFor(doc); return nd.cells.filter((c) => c.state === 'done').map((c) => ({ anchor: c.anchor, outputs: c.outputs })); },
    cacheRoot,
  };
  // The triangles make VS Code show a "Test Results" tab beside the console: park it with the other VS Code panels.
  const MOVED = 'rstudio.notebook.movedTestResults';
  if (!context.globalState.get(MOVED)) {
    setTimeout(async () => {
      try {
        await vscode.commands.executeCommand('vscode.moveViews', { viewIds: ['workbench.panel.testResults.view'], destinationId: 'workbench.view.extension.rstudioTools' });
        await vscode.commands.executeCommand('workbench.action.closeSidebar');
        await context.globalState.update(MOVED, true);
      } catch (e) { log('moveViews', e); }
    }, 6000);
  }
  setTimeout(() => { try { refreshAll(); setContexts(); } catch (e) { log('start', e); } }, 300);
}

/** Edits of a chunk's header / #| lines. set: option → value or undefined (remove). */
function optionEdits(lines, c, set, name, quarto) {
  const out = [];
  const header = lines[c.start];
  const m = /^(\s*`{3,}\s*\{)([^}]*)(\}\s*)$/.exec(header);
  if (!m) { return out; }
  const pipeLines = [];
  for (let k = c.start + 1; k < c.end; k++) { if (/^\s*#\|/.test(lines[k])) { pipeLines.push(k); } else { break; } }
  const usePipe = quarto || (pipeLines.length > 0 && !/,/.test(m[2]));
  const parts = splitTop(m[2]);
  // "r name" or "r, name": the first part is the engine, maybe with the name after a space
  const first = /^\s*(\S+)\s*(.*)$/.exec(parts[0] || 'r');
  let label = (first[2] || '').trim();
  let opts = parts.slice(1).map((s) => s.trim()).filter(Boolean);
  if (!label && opts[0] && !/=/.test(opts[0])) { label = opts.shift(); }
  const yamlName = (k) => k.replace(/\./g, '-');
  const yamlVal = (v) => (/^(TRUE|FALSE)$/.test(v) ? v.toLowerCase() : v);
  for (const [k, v] of Object.entries(set)) {
    const rx = new RegExp('^\\s*#\\|\\s*(' + k.replace(/\./g, '[.-]') + ')\\s*:');
    const at = pipeLines.find((l) => rx.test(lines[l]));
    const inHead = opts.findIndex((o) => new RegExp('^' + k.replace(/\./g, '\\.') + '\\s*=').test(o));
    if (v === undefined) {
      if (at !== undefined) { out.push({ line: at, del: true }); }
      if (inHead >= 0) { opts.splice(inHead, 1); }
    } else if (inHead >= 0) { opts[inHead] = k + '=' + v; } else if (at !== undefined) { out.push({ line: at, text: '#| ' + yamlName(k) + ': ' + yamlVal(v) }); } else if (usePipe) { out.push({ line: c.start + 1, insert: '#| ' + yamlName(k) + ': ' + yamlVal(v) }); } else { opts.push(k + '=' + v); }
  }
  if (name !== undefined) {
    const at = pipeLines.find((l) => /^\s*#\|\s*label\s*:/.test(lines[l]));
    if (at !== undefined) { out.push(name ? { line: at, text: '#| label: ' + name } : { line: at, del: true }); } else if (usePipe && !label) { if (name) { out.push({ line: c.start + 1, insert: '#| label: ' + name }); } } else { label = name; }
  }
  const next = m[1] + first[1] + (label ? ' ' + label : '') + (opts.length ? ', ' + opts.join(', ') : '') + m[3];
  if (next !== header) { out.push({ line: c.start, text: next }); }
  return out;
}
function splitTop(s) {
  const out = [];
  let cur = '';
  let depth = 0;
  let q = '';
  for (const ch of s) {
    if (q) { if (ch === q) { q = ''; } } else if (ch === '"' || ch === "'") { q = ch; } else if ('([{'.includes(ch)) { depth++; } else if (')]}'.includes(ch)) { depth--; }
    if (ch === ',' && !q && depth === 0) { out.push(cur); cur = ''; } else { cur += ch; }
  }
  out.push(cur);
  return out;
}

const stripComments = (t) => t.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s || '');
function argvHas(text) {
  const m = /"enable-proposed-api"\s*:\s*\[([^\]]*)\]/.exec(stripComments(text));
  return !!m && m[1].includes('"' + EXT_ID + '"');
}
/** argv.json (JSON with comments) with the extension added to enable-proposed-api. Throws rather than damage the file. */
function argvWith(text) {
  if (!text.trim()) { return '{\n\t"enable-proposed-api": ["' + EXT_ID + '"]\n}\n'; }
  const parse = (t) => JSON.parse(stripComments(t).replace(/,(\s*[}\]])/g, '$1'));
  const before = parse(text);
  let next;
  // an existing (uncommented) list
  const rx = /^([^\n/]*"enable-proposed-api"\s*:\s*\[)([^\]]*)(\])/m;
  if (Array.isArray(before['enable-proposed-api'])) {
    next = text.replace(rx, (m, a, b, c) => a + (b.trim() ? b.replace(/,?\s*$/, '') + ', ' : '') + '"' + EXT_ID + '"' + c);
  } else {
    const end = text.lastIndexOf('}');
    const head = text.slice(0, end).replace(/\s*$/, '');
    const bare = stripComments(head).trim();
    const comma = bare.endsWith('{') || bare.endsWith(',') ? '' : ',';
    const lastLine = head.slice(head.lastIndexOf('\n') + 1);
    // a trailing comment on the last line would swallow the comma
    const sep = comma && /\/\/|\*\//.test(lastLine) ? '\n\t,' : comma;
    next = head + sep + '\n\n\t// RStudio Mode: output of notebook chunks below the chunks (editor insets)\n\t"enable-proposed-api": ["' + EXT_ID + '"]\n' + text.slice(end);
  }
  const after = parse(next);
  if (!(after['enable-proposed-api'] || []).includes(EXT_ID)) { throw new Error('Could not edit argv.json; add "enable-proposed-api": ["' + EXT_ID + '"] by hand.'); }
  for (const k of Object.keys(before)) { if (k !== 'enable-proposed-api' && JSON.stringify(before[k]) !== JSON.stringify(after[k])) { throw new Error('argv.json was not changed: unexpected content.'); } }
  return next;
}

module.exports = { activate, toPages, cleanText, estimateHeight, yamlOutputType, setYamlOutputType, optionEdits, argvHas, argvWith };
