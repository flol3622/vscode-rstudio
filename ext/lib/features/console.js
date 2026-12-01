'use strict';
// Console header equivalents and the Session menu (RStudio). The console is the R extension's terminal.
// - view/title buttons (Interrupt R, Clear Console), working directory status bar item;
// - Session commands (interrupt, terminate, restart variants, working directory, workspace, quit, terminal);
// - "R session ended" notification / auto restart.
// Pure helpers live in lib/console-util.js.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const U = require('../console-util');
const { sleep, rVersion, tildePath } = require('../rutil');

function conf() { return vscode.workspace.getConfiguration('rstudio'); }

function activate(context, api) {
  const sub = (d) => context.subscriptions.push(d);
  const reg = (id, fn) => sub(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (err) {
      console.warn('[rstudio-mode] ' + id + ': ' + (err && err.message ? err.message : err));
      return undefined;
    }
  }));
  const exec = (c, ...a) => vscode.commands.executeCommand(c, ...a);
  const setContext = (k, v) => exec('setContext', k, v);
  const home = os.homedir();

  let version;
  let busy = false;
  let quitting = false; // Quit Session: no "session ended" notice and no auto restart

  // ---- context keys -----------------------------------------------------------------------
  const refreshContext = () => {
    const active = vscode.window.activeTerminal;
    setContext('rstudio.rConsoleActive', !!(active && api.isRTerminal(active)));
    setContext('rstudio.rBusy', busy);
  };
  const setBusy = (b) => { if (busy !== b) { busy = b; setContext('rstudio.rBusy', b); } };

  // Code sent through api.sendToConsole (Run, Source, session commands) marks R busy until the next
  // top-level command finishes ("console.idle" event from R/features/console.R). Commands typed in the
  // terminal itself cannot be seen, so the Interrupt button is always present (grey when idle).
  const origSend = api.sendToConsole;
  if (typeof origSend === 'function' && !origSend.__rsmWrapped) {
    const wrapped = async (text, execute, focus) => {
      if (execute) { setBusy(true); }
      return origSend(text, execute, focus);
    };
    wrapped.__rsmWrapped = true;
    api.sendToConsole = wrapped;
  }
  const send = (text, execute = true, focus = false) => api.sendToConsole(text, execute, focus);

  if (api.panes && api.panes.onREvent) {
    api.panes.onREvent('console.idle', () => { if (api.queue) { api.queue.idle(); } if (!api.queue || !api.queue.pending()) { setBusy(false); } });
    // RStudio discards the code still to be run when a command fails or is interrupted.
    api.panes.onREvent('console.abort', () => { if (api.queue) { api.queue.clear(); } setBusy(false); });
  }

  // ---- status bar: "R 4.6.2 · ~/demo/" ------------------------------------------------------
  const wdItem = vscode.window.createStatusBarItem('rstudio.console.workingDirectory', vscode.StatusBarAlignment.Left, 100);
  wdItem.name = 'RStudio: R Working Directory';
  wdItem.command = 'rstudio.console.workingDirectoryMenu';
  sub(wdItem);
  const currentWd = () => {
    const s = api.panes && api.panes.rState && api.panes.rState();
    return s && s.wd ? s.wd : undefined;
  };
  const refreshWd = async () => {
    const wd = currentWd();
    if (!wd || api.rTerminals().length === 0) { wdItem.hide(); return; }
    if (version === undefined) { version = (await rVersion()) || ''; }
    const s = api.panes.rState();
    const m = s && s.version ? /\d+\.\d+\.\d+/.exec(String(s.version)) : null;
    wdItem.text = U.consoleTitle(m ? m[0] : version, wd, undefined, 40);
    wdItem.tooltip = 'Working directory: ' + wd + '\nClick for options';
    wdItem.show();
  };
  if (api.panes && api.panes.onRState) { api.panes.onRState(() => { refreshWd().catch(() => {}); }); }
  refreshWd().catch(() => {});

  // ---- terminal lifecycle ------------------------------------------------------------------
  sub(vscode.window.onDidChangeActiveTerminal((t) => {
    refreshContext();
    if (t && api.isRTerminal(t)) { exec('workbench.action.terminal.scrollToBottom').then(undefined, () => {}); }
  }));
  sub(vscode.window.onDidOpenTerminal(() => refreshContext()));

  let notified = false;
  async function sessionEnded(code) {
    wdItem.hide();
    setBusy(false);
    if (conf().get('console.autoRestart', false)) {
      await api.ensureConsole(true);
      return;
    }
    if (notified) { return; }
    notified = true;
    const detail = typeof code === 'number' && code !== 0 ? ' (exit status ' + code + ')' : '';
    const pick = await vscode.window.showWarningMessage('R session ended' + detail, 'Start New Session');
    notified = false;
    if (pick === 'Start New Session' && api.rTerminals().length === 0) { await api.ensureConsole(false); }
  }
  sub(vscode.window.onDidCloseTerminal((t) => {
    refreshContext();
    if (!api.isRTerminal(t)) { return; }
    const st = t.exitStatus;
    const reasonProcess = vscode.TerminalExitReason ? vscode.TerminalExitReason.Process : 2;
    // Disposed by us (restartR: Extension) or by the user closing the tab (User): not an ended session.
    if (!st || st.reason !== reasonProcess || quitting || api.rTerminals().length > 0) { return; }
    sessionEnded(st.code).catch(() => {});
  }));
  refreshContext();

  // ---- helpers ----------------------------------------------------------------------------
  const rTerm = () => api.rTerminals()[0];

  async function waitNewSession(oldPid, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const s = api.panes && api.panes.rState();
      if (api.rTerminals().length > 0 && s && s.pid && s.pid !== oldPid) { return true; }
      await sleep(200);
    }
    return false;
  }
  async function restartAnd(after) {
    const old = api.panes && api.panes.rState && api.panes.rState();
    await exec('rstudio.restartR');
    await waitNewSession(old && old.pid, 20000);
    if (after) { await after(); }
  }

  // ---- interrupt / terminate / restart ---------------------------------------------------------
  reg('rstudio.session.interrupt', async () => {
    if (api.queue) { api.queue.clear(); }
    const t = rTerm();
    if (t) { t.sendText('\x03', false); }
  });
  reg('rstudio.console.interruptBusy', () => exec('rstudio.session.interrupt'));
  reg('rstudio.console.interruptIdle', () => exec('rstudio.session.interrupt'));
  reg('rstudio.console.clearButton', () => exec('rstudio.clearConsole'));

  reg('rstudio.session.terminate', async () => {
    if (!rTerm()) { return; }
    const ok = await vscode.window.showWarningMessage(
      'Terminate R?',
      { modal: true, detail: 'Terminating R will cause your R session to immediately abort. Active computations will be interrupted and unsaved objects in the workspace lost.' },
      'Terminate');
    if (ok !== 'Terminate') { return; }
    api.rTerminals().forEach((x) => x.dispose());
    await sessionEnded();
  });
  reg('rstudio.session.restartClearOutput', () => restartAnd(() => exec('rstudio.clearConsole')));
  reg('rstudio.session.restartRunAllChunks', () => restartAnd(async () => {
    const ed = vscode.window.activeTextEditor;
    if (!ed || !['rmd', 'quarto', 'markdown'].includes(ed.document.languageId)) {
      vscode.window.showWarningMessage('Restart R and Run All Chunks: open an R Markdown or Quarto document first.');
      return;
    }
    await exec('rstudio.editor.runAllChunks');
  }));

  // ---- working directory ----------------------------------------------------------------------
  const setwd = async (dir) => { if (dir) { await send(U.setwdCode(dir, home), true, false); } };
  reg('rstudio.session.setWdToSource', async () => {
    const ed = vscode.window.activeTextEditor;
    if (!ed || ed.document.uri.scheme !== 'file') {
      vscode.window.showInformationMessage('Set Working Directory: the active editor is not a saved file.');
      return;
    }
    await setwd(path.dirname(ed.document.uri.fsPath));
  });
  reg('rstudio.session.setWdToFilesPane', async () => {
    const all = await vscode.commands.getCommands(true);
    if (!all.includes('rstudio.files.currentDir')) {
      vscode.window.showInformationMessage('The Files tab does not report its directory in this build.');
      return;
    }
    const dir = await exec('rstudio.files.currentDir');
    if (typeof dir === 'string' && dir) { await setwd(dir); }
  });
  reg('rstudio.session.chooseDirectory', async () => {
    const start = currentWd();
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
      title: 'Choose Working Directory', openLabel: 'Choose',
      defaultUri: start ? vscode.Uri.file(start) : undefined,
    });
    if (picked && picked[0]) { await setwd(picked[0].fsPath); }
  });
  reg('rstudio.console.workingDirectoryMenu', async () => {
    const wd = currentWd();
    const items = [
      { label: '$(folder) Go To Directory in Files', id: 'goto' },
      { label: '$(folder-opened) Set Working Directory…', id: 'set' },
      { label: '$(copy) Copy Path', id: 'copy' },
    ];
    const pick = await vscode.window.showQuickPick(items, { placeHolder: wd ? tildePath(wd) : 'R working directory' });
    if (!pick) { return; }
    if (pick.id === 'set') { await exec('rstudio.session.chooseDirectory'); }
    else if (pick.id === 'copy' && wd) { await vscode.env.clipboard.writeText(wd); }
    else if (pick.id === 'goto' && wd) {
      const all = await vscode.commands.getCommands(true);
      if (all.includes('rstudio.files.goTo')) { await exec('rstudio.files.goTo', wd); }
      else if (api.panes) { api.panes.select('files'); }
    }
  });

  // ---- workspace -------------------------------------------------------------------------------
  reg('rstudio.session.loadWorkspace', async () => {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false, title: 'Load Workspace', openLabel: 'Load',
      defaultUri: vscode.Uri.file(currentWd() || home),
      filters: { 'R workspace': ['RData', 'rda', 'Rdata'], 'All files': ['*'] },
    });
    if (picked && picked[0]) { await send(U.loadCode(picked[0].fsPath, home)); }
  });
  reg('rstudio.session.saveWorkspaceAs', async () => {
    const target = await vscode.window.showSaveDialog({
      title: 'Save Workspace As', saveLabel: 'Save',
      defaultUri: vscode.Uri.file(path.join(currentWd() || home, 'workspace.RData')),
      filters: { 'R workspace': ['RData', 'rda'] },
    });
    if (target) { await send(U.saveCode(target.fsPath, home)); }
  });
  reg('rstudio.session.clearWorkspace', async () => {
    const pick = await vscode.window.showWarningMessage(
      'Clear Workspace',
      { modal: true, detail: 'Are you sure you want to remove all objects from the workspace? This cannot be undone.' },
      'Yes', 'Yes, include hidden objects');
    if (!pick) { return; }
    await send(U.clearWorkspaceCode(pick !== 'Yes'));
  });
  reg('rstudio.session.quit', async () => {
    if (!rTerm()) { return; }
    const target = U.tilde(currentWd() || home) + '/.RData';
    const pick = await vscode.window.showWarningMessage(
      'Quit R Session',
      { modal: true, detail: 'Save workspace image to ' + target + '?' },
      'Save', "Don't Save");
    if (!pick) { return; }
    quitting = true;
    await send(U.quitCode(pick === 'Save'));
    setTimeout(() => { quitting = false; }, 15000);
  });

  // ---- terminals -----------------------------------------------------------------------------------
  reg('rstudio.session.newTerminal', async () => {
    const opts = { name: U.nextTerminalName(vscode.window.terminals.map((t) => t.name)) };
    if (fs.existsSync('/bin/zsh')) { opts.shellPath = '/bin/zsh'; }
    const wd = currentWd();
    if (wd && fs.existsSync(wd)) { opts.cwd = wd; }
    // A tab of the Console pane next to the R console (RStudio's Terminal tab). Not { parentTerminal }:
    // that would split the R console in two.
    if (vscode.TerminalLocation) { opts.location = vscode.TerminalLocation.Panel; }
    vscode.window.createTerminal(opts).show(false);
  });

  // ---- focus (Ctrl+2): show the console and scroll to the bottom ---------------------------------------
  reg('rstudio.console.focus', async () => {
    await exec('rstudio.focusConsole');
    await exec('workbench.action.terminal.scrollToBottom');
  });
}

function deactivate() { /* nothing */ }

module.exports = { activate, deactivate };
