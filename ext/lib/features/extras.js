'use strict';
// Smaller RStudio menu items: Tools > Check for Package Updates, Debug > On Error / debugonce,
// Profile > Start/Stop Profiling / Profile Selected Line(s), File > Open File from Web URL, Session > New Session.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { rscriptJson } = require('../rutil');

const q = (s) => JSON.stringify(String(s));
const tilde = (p) => (p.startsWith(os.homedir() + path.sep) ? '~' + p.slice(os.homedir().length) : p);

function activate(context, api) {
  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (err) { vscode.window.showErrorMessage(String((err && err.message) || err)); }
  }));
  const send = (code) => api.sendToConsole(code, true, false);

  // ---- Tools > Check for Package Updates… (RStudio's "Update Packages" dialog) ----------------------
  reg('rstudio.updatePackages', async () => {
    const libs = (api.panes.rState() && api.panes.rState().libPaths) || null;
    const rows = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Checking for package updates…' },
      () => rscriptJson([
        libs ? '.libPaths(' + 'c(' + libs.map(q).join(', ') + '))' : 'invisible()',
        'r <- getOption("repos"); if (is.null(r) || identical(unname(r["CRAN"]), "@CRAN@")) options(repos = c(CRAN = "https://cloud.r-project.org"))',
        'op <- old.packages()',
        'out <- if (is.null(op)) list() else lapply(seq_len(nrow(op)), function(i) list(p = op[i, "Package"], i = op[i, "Installed"], a = op[i, "ReposVer"], l = op[i, "LibPath"]))',
        'cat("<<<RSM>>>", jsonlite::toJSON(out, auto_unbox = TRUE), "<<<RSM>>>", sep = "")',
      ].join('; ')));
    if (!rows || !rows.length) {
      vscode.window.showInformationMessage('All packages are up to date.');
      return;
    }
    const picks = await vscode.window.showQuickPick(rows.map((r) => ({
      label: r.p, description: r.i + ' → ' + r.a, detail: r.l, picked: true, r,
    })), { canPickMany: true, title: 'Update Packages', placeHolder: 'Select the packages to update (' + rows.length + ' available)' });
    if (!picks || !picks.length) { return; }
    const names = picks.map((p) => p.label);
    await send('install.packages(' + (names.length === 1 ? q(names[0]) : 'c(' + names.map(q).join(', ') + ')') + ')');
  });

  // ---- Debug ----------------------------------------------------------------------------------------
  reg('rstudio.debug.onError.message', () => send('options(error = NULL)'));
  reg('rstudio.debug.onError.inspector', () => send('options(error = function() traceback(3))'));
  reg('rstudio.debug.onError.break', () => send('options(error = browser)'));
  reg('rstudio.debug.debugonce', async () => {
    const ed = vscode.window.activeTextEditor;
    let name = '';
    if (ed) {
      const sel = ed.document.getText(ed.selection).trim();
      if (sel) { name = sel; } else {
        const r = ed.document.getWordRangeAtPosition(ed.selection.active, /[A-Za-z.][\w.]*(::[A-Za-z.][\w.]*)?/);
        if (r) { name = ed.document.getText(r); }
      }
    }
    name = await vscode.window.showInputBox({ title: 'Debug Function', prompt: 'Function to debug the next time it is called (debugonce)', value: name });
    if (name) { await send('debugonce(' + name.trim() + ')'); }
  });

  // ---- Profile (profvis, like RStudio) ---------------------------------------------------------------
  const profFile = path.join(os.tmpdir(), 'rstudio-mode-profile.out');
  let profiling = false;
  const setProfiling = (v) => { profiling = v; vscode.commands.executeCommand('setContext', 'rstudio.profiling', v); };
  reg('rstudio.profile.start', async () => {
    setProfiling(true);
    await send('Rprof(' + q(profFile) + ', interval = 0.01, line.profiling = TRUE, gc.profiling = TRUE, memory.profiling = TRUE)');
  });
  reg('rstudio.profile.stop', async () => {
    setProfiling(false);
    await send('Rprof(NULL); if (requireNamespace("profvis", quietly = TRUE)) profvis::profvis(prof_input = ' + q(profFile) + ') else summaryRprof(' + q(profFile) + ', lines = "show")');
  });
  reg('rstudio.profile.toggle', () => vscode.commands.executeCommand(profiling ? 'rstudio.profile.stop' : 'rstudio.profile.start'));
  reg('rstudio.profile.selectedLines', async () => {
    const ed = vscode.window.activeTextEditor;
    if (!ed) { return; }
    let text = ed.document.getText(ed.selection);
    if (!text.trim()) { text = ed.document.lineAt(ed.selection.active.line).text; }
    await send('profvis::profvis({\n' + text + '\n})');
  });
  reg('rstudio.profile.open', async () => {
    const pick = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Profiles': ['Rprofvis', 'out', 'Rprof'] }, title: 'Open Profile' });
    if (pick && pick[0]) { await send('profvis::profvis(prof_input = ' + q(tilde(pick[0].fsPath)) + ')'); }
  });

  // ---- File > Open File from Web URL… --------------------------------------------------------------
  reg('rstudio.openFromUrl', async () => {
    const url = await vscode.window.showInputBox({ title: 'Open File from Web URL', prompt: 'URL', placeHolder: 'https://' , validateInput: (v) => (/^https?:\/\/\S+$/i.test(v.trim()) ? undefined : 'Enter an http(s) URL') });
    if (!url) { return; }
    const res = await fetch(url.trim(), { signal: AbortSignal.timeout(30000) });
    if (!res.ok) { throw new Error('Download failed (HTTP ' + res.status + ').'); }
    const name = decodeURIComponent(path.basename(new URL(url.trim()).pathname)) || 'download.txt';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstudio-url-'));
    const file = path.join(dir, name);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file));
  });

  // ---- Session > New Session: a new window with its own R session (VS Code cannot open one folder twice) ----
  reg('rstudio.session.new', () => vscode.commands.executeCommand('workbench.action.newWindow'));
}

module.exports = { activate };
