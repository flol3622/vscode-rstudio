'use strict';
// Source pane: Knit (R Markdown) and Render (Quarto). Like RStudio, knitting runs rmarkdown::render() in a
// separate R process (never in the console session), shows its log in a "Render" tab of the Console pane,
// then previews the output according to the gear menu: in a window, in the Viewer pane, or not at all.
// Also: Knit to HTML / PDF / Word, Knit with Parameters…, and the pseudo-terminal used by the
// "Source as Background Job" fallback.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { rBinaries, rscriptJson, writeScript, removeScript } = require('../rutil');

const MARK = '<<<RSM>>>';

/** A terminal tab in the Console pane that shows the output of a child process (RStudio's Render / Job tabs). */
class ProcTerminal {
  constructor(name, icon) {
    this.name = name;
    this.icon = icon;
    this.term = undefined;
    this.child = undefined;
  }

  ensure() {
    if (this.term) { return this.term; }
    const emitter = new vscode.EventEmitter();
    this.emitter = emitter;
    this.opened = false;
    this.buf = [];
    const pty = {
      onDidWrite: emitter.event,
      open: () => {
        this.opened = true;
        for (const s of this.buf) { emitter.fire(s); }
        this.buf = [];
      },
      close: () => {
        this.term = undefined;
        this.kill();
      },
      handleInput: (data) => {
        if (data === '\x03') { this.kill('SIGINT'); }
      },
    };
    this.term = vscode.window.createTerminal({ name: this.name, pty, iconPath: new vscode.ThemeIcon(this.icon) });
    return this.term;
  }

  write(s) {
    const t = String(s).replace(/\r?\n/g, '\r\n');
    if (this.opened) { this.emitter.fire(t); } else { this.buf.push(t); }
  }

  clear() { this.write('\x1b[2J\x1b[3J\x1b[H'); }

  busy() { return !!(this.child && this.child.exitCode === null && this.child.signalCode === null); }

  kill(sig) {
    if (this.busy()) {
      try { this.child.kill(sig || 'SIGTERM'); } catch (_) { /* gone */ }
    }
  }

  /** Run a process; every output line goes through filter(line) → text to show (or null). */
  run(file, args, opts, filter) {
    return new Promise((resolve) => {
      let child;
      try {
        child = cp.spawn(file, args, opts);
      } catch (err) {
        this.write('\x1b[31m' + err.message + '\x1b[0m\n');
        resolve({ code: -1 });
        return;
      }
      this.child = child;
      const pump = (stream, color) => {
        let rest = '';
        stream.setEncoding('utf8');
        stream.on('data', (d) => {
          const lines = (rest + d).split('\n');
          rest = lines.pop();
          for (const l of lines) {
            const shown = filter ? filter(l) : l;
            if (shown !== null && shown !== undefined) { this.write((color ? color + shown + '\x1b[0m' : shown) + '\n'); }
          }
        });
        stream.on('end', () => {
          if (rest) {
            const shown = filter ? filter(rest) : rest;
            if (shown !== null && shown !== undefined) { this.write(shown + '\n'); }
          }
        });
      };
      pump(child.stdout, '');
      pump(child.stderr, '');
      child.on('error', (err) => { this.write('\x1b[31m' + err.message + '\x1b[0m\n'); });
      child.on('close', (code, signal) => resolve({ code, signal }));
    });
  }
}

/** Environment for a separate R process: UTF-8 locale and a pandoc (Quarto bundles one) like RStudio. */
function renderEnv() {
  const env = Object.assign({}, process.env);
  if (!env.LANG || !/UTF-?8/i.test(env.LANG)) { env.LANG = 'en_US.UTF-8'; }
  const dirs = (env.PATH || '').split(path.delimiter).concat(['/opt/homebrew/bin', '/usr/local/bin']);
  if (!env.RSTUDIO_PANDOC && !dirs.some((d) => d && fs.existsSync(path.join(d, 'pandoc')))) {
    for (const d of ['/Applications/quarto/bin/tools/aarch64', '/Applications/quarto/bin/tools/x86_64', '/Applications/quarto/bin/tools']) {
      if (fs.existsSync(path.join(d, 'pandoc'))) { env.RSTUDIO_PANDOC = d; break; }
    }
  }
  if (!dirs.includes('/opt/homebrew/bin')) { env.PATH = (env.PATH ? env.PATH + path.delimiter : '') + '/opt/homebrew/bin:/usr/local/bin'; }
  return env;
}

function register(S) {
  const { reg, exec, cfg, rStr, tilde, flash, hasCmd } = S;
  const render = new ProcTerminal('Render', 'book');
  let running = Promise.resolve();

  /** Save the document first (Save As for an untitled one). Returns the saved document or undefined. */
  async function saved(doc) {
    if (doc.isUntitled) {
      const uri = await vscode.workspace.save(doc.uri);
      if (!uri) { return undefined; }
      return vscode.workspace.openTextDocument(uri);
    }
    if (doc.isDirty && !(await doc.save())) { return undefined; }
    return doc;
  }

  /** Open the rendered file like RStudio's "Preview in Window / Viewer Pane / (No Preview)". */
  async function preview(out) {
    const mode = cfg().get('rmarkdown.previewIn', 'window');
    if (mode === 'none' || !out || !fs.existsSync(out)) { return; }
    const ext = path.extname(out).toLowerCase();
    if ((ext === '.html' || ext === '.htm') && mode === 'viewer' && (await hasCmd('rstudio.viewer.open'))) {
      await exec('rstudio.viewer.open', out);
      return;
    }
    await vscode.env.openExternal(vscode.Uri.file(out));
  }

  /**
   * Knit an R Markdown document. opts: { format: 'html_document' | 'pdf_document' | 'word_document',
   * params: R code of a list() }.
   */
  async function knit(doc0, opts) {
    const o = opts || {};
    if (!vscode.workspace.isTrusted) {
      vscode.window.showWarningMessage('RStudio: documents are not knitted in an untrusted workspace.');
      return;
    }
    const doc = await saved(doc0);
    if (!doc) { return; }
    const file = doc.uri.fsPath;
    const dir = path.dirname(file);
    const kwd = vscode.workspace.getConfiguration('r').get('rmarkdown.knit.defaults.knitWorkingDirectory', 'document directory');
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const root = kwd === 'workspace root' && folder ? folder.uri.fsPath : undefined;

    const shownArgs = [rStr(tilde(file))];
    if (o.format) { shownArgs.push('output_format = ' + rStr(o.format)); }
    if (o.params) { shownArgs.push('params = ' + o.params); }
    if (root) { shownArgs.push('knit_root_dir = ' + rStr(tilde(root))); }
    const code = [
      'local({',
      '  out <- rmarkdown::render(' + rStr(file)
        + ', output_format = ' + (o.format ? rStr(o.format) : 'NULL')
        + ', params = ' + (o.params || 'NULL')
        + ', knit_root_dir = ' + (root ? rStr(root) : 'NULL')
        + ', envir = new.env(parent = globalenv()))',
      "  cat('\\n" + MARK + "', normalizePath(out[[1]]), '" + MARK + "\\n', sep = '')",
      '})',
    ].join('\n');

    if (render.busy()) {
      render.kill();
      render.write('\n\x1b[33m[Render stopped: a new render was started]\x1b[0m\n');
      await running;
    }
    const term = render.ensure();
    term.show(true);
    render.clear();
    render.write('\x1b[1m==> rmarkdown::render(' + shownArgs.join(', ') + ')\x1b[0m\n\n');
    let out;
    const job = (async () => {
      // a script file, not -e: R's front end halves the backslashes of -e code (paths, params)
      const script = writeScript(code);
      const res = await render.run(rBinaries().Rscript, ['--no-save', '--no-restore', script],
        { cwd: dir, env: renderEnv() },
        (line) => {
          const i = line.indexOf(MARK);
          if (i >= 0) {
            const j = line.indexOf(MARK, i + MARK.length);
            out = line.slice(i + MARK.length, j > i ? j : undefined).trim();
            return null;
          }
          return line;
        });
      removeScript(script);
      if (res.code === 0 && out) {
        await preview(out);
      } else if (res.signal) {
        render.write('\n\x1b[33m[Render stopped]\x1b[0m\n');
      } else {
        flash('$(error) Knit failed: see the Render tab');
      }
    })();
    running = job;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Knitting ' + path.basename(file) }, () => job);
  }
  S.knit = knit;

  // ---- Knit with Parameters… ----------------------------------------------------------------------
  async function askParams(doc) {
    const code = 'local({ p <- knitr::knit_params(readLines(' + rStr(doc.uri.fsPath) + ', encoding = "UTF-8", warn = FALSE));'
      + ' out <- lapply(unname(p), function(x) { v <- x$value;'
      + ' list(name = x$name, label = if (is.null(x$label)) x$name else as.character(x$label)[1],'
      + ' cls = if (is.null(v)) "NULL" else class(v)[1],'
      + ' value = if (is.null(v)) "" else if (inherits(v, c("Date", "POSIXt"))) format(v) else as.character(v),'
      + ' input = if (is.null(x$input)) "" else as.character(x$input)[1],'
      + ' choices = if (is.null(x$choices)) character() else as.character(x$choices),'
      + ' multiple = isTRUE(x$multiple)) });'
      + ' cat("' + MARK + '", jsonlite::toJSON(out, auto_unbox = FALSE, null = "null", na = "string"), "' + MARK + '", sep = "") })';
    let ps;
    try {
      ps = await rscriptJson(code);
    } catch (err) {
      vscode.window.showErrorMessage('Knit with Parameters: could not read the parameters (' + ((err.stderr || err.message || '').trim().split('\n').pop()) + ').');
      return undefined;
    }
    const one = (x) => (Array.isArray(x) ? x[0] : x);
    if (!ps.length) {
      vscode.window.showInformationMessage('Knit with Parameters: there are no parameters defined in the YAML header of this document.');
      return undefined;
    }
    const entries = [];
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const name = one(p.name);
      const cls = one(p.cls);
      const values = [].concat(p.value || []);
      const label = one(p.label) || name;
      const title = 'Knit with Parameters (' + (i + 1) + '/' + ps.length + ')';
      const choices = [].concat(p.choices || []);
      let rcode;
      if (cls === 'logical' || one(p.input) === 'checkbox') {
        const cur = values[0] === 'TRUE' ? 'TRUE' : 'FALSE';
        const pick = await vscode.window.showQuickPick([cur, cur === 'TRUE' ? 'FALSE' : 'TRUE'], { title, placeHolder: label, ignoreFocusOut: true });
        if (!pick) { return undefined; }
        rcode = pick;
      } else if (choices.length) {
        const items = choices.map((c) => ({ label: c, picked: values.includes(c) }));
        const multi = one(p.multiple) === true;
        const pick = await vscode.window.showQuickPick(items.sort((a, b) => (b.picked ? 1 : 0) - (a.picked ? 1 : 0)), { title, placeHolder: label, canPickMany: multi, ignoreFocusOut: true });
        if (!pick || (multi && !pick.length)) { return undefined; }
        const chosen = multi ? pick.map((x) => x.label) : [pick.label];
        const lit = (v) => (cls === 'numeric' || cls === 'integer' ? v + (cls === 'integer' ? 'L' : '') : rStr(v));
        rcode = chosen.length === 1 ? lit(chosen[0]) : 'c(' + chosen.map(lit).join(', ') + ')';
      } else if (one(p.input) === 'file') {
        const uris = await vscode.window.showOpenDialog({ title: title + ': ' + label, canSelectMany: false, defaultUri: vscode.Uri.file(path.dirname(doc.uri.fsPath)) });
        if (!uris || !uris.length) { return undefined; }
        rcode = rStr(uris[0].fsPath);
      } else {
        const numeric = cls === 'numeric' || cls === 'integer';
        const v = await vscode.window.showInputBox({
          title, prompt: label + (label !== name ? ' (' + name + ')' : ''), value: values.join(', '), ignoreFocusOut: true,
          validateInput: (s) => {
            if (numeric && !/^\s*-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(s)) { return 'Enter a number'; }
            if (cls === 'Date' && !/^\s*\d{4}-\d{2}-\d{2}\s*$/.test(s)) { return 'Enter a date as YYYY-MM-DD'; }
            return undefined;
          },
        });
        if (v === undefined) { return undefined; }
        if (numeric) { rcode = v.trim() + (cls === 'integer' && !/[.eE]/.test(v) ? 'L' : ''); }
        else if (cls === 'Date') { rcode = 'as.Date(' + rStr(v.trim()) + ')'; }
        else if (cls === 'POSIXct' || cls === 'POSIXt') { rcode = 'as.POSIXct(' + rStr(v.trim()) + ')'; }
        else if (cls === 'NULL' && v.trim() === '') { rcode = 'NULL'; }
        else { rcode = rStr(v); }
      }
      entries.push('`' + name.replace(/`/g, '') + '` = ' + rcode);
    }
    return 'list(' + entries.join(', ') + ')';
  }

  const rmdEditor = (arg) => S.editorFor(arg, new Set(['rmd']));
  const knitCmd = (format) => async (arg) => {
    const ed = await rmdEditor(arg);
    if (!ed) {
      const e = vscode.window.activeTextEditor;
      if (e && e.document.languageId === 'quarto') { await exec('rstudio.editor.render'); return; }
      vscode.window.showWarningMessage('Knit: open an R Markdown document first.');
      return;
    }
    await knit(ed.document, { format });
  };
  reg('rstudio.editor.knit', knitCmd(undefined));
  reg('rstudio.editor.knitToHtml', knitCmd('html_document'));
  reg('rstudio.editor.knitToPdf', knitCmd('pdf_document'));
  reg('rstudio.editor.knitToWord', knitCmd('word_document'));
  reg('rstudio.editor.knitWithParameters', async (arg) => {
    const ed = await rmdEditor(arg);
    if (!ed) { vscode.window.showWarningMessage('Knit with Parameters: open an R Markdown document first.'); return; }
    const doc = await saved(ed.document);
    if (!doc) { return; }
    const params = await askParams(doc);
    if (params) { await knit(doc, { params }); }
  });
  reg('rstudio.editor.render', async (arg) => {
    const ed = await S.editorFor(arg, new Set(['quarto', 'markdown']));
    if (!ed) {
      const e = vscode.window.activeTextEditor;
      if (e && e.document.languageId === 'rmd') { await knit(e.document, {}); return; }
    }
    if (await hasCmd('quarto.preview')) {
      await exec('quarto.preview');
    } else {
      vscode.window.showWarningMessage('Install the Quarto extension to render this document.');
    }
  });

  // ---- gear menu (R Markdown) -------------------------------------------------------------------
  const setPreview = (v) => async () => {
    await cfg().update('rmarkdown.previewIn', v, vscode.ConfigurationTarget.Global);
  };
  reg('rstudio.editor.previewInWindow', setPreview('window'));
  reg('rstudio.editor.previewInViewer', setPreview('viewer'));
  reg('rstudio.editor.previewNone', setPreview('none'));

  S.ProcTerminal = ProcTerminal;
  S.renderEnv = renderEnv;
}

module.exports = { activate() { /* helper module of source.js */ }, register, ProcTerminal, renderEnv };
