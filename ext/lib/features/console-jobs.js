'use strict';
// Background Jobs (RStudio): "Source as Background Job...", a status bar spinner while jobs run,
// a completion notification and a jobs list (Stop / Show output).
// Each job runs Rscript in a child process shown in a pseudoterminal named "Background Job: file.R";
// the terminal stays open after the job ends so its output can be read.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const U = require('../console-util');
const { rBinaries, tildePath } = require('../rutil');

function activate(context, api) {
  const sub = (d) => context.subscriptions.push(d);
  const reg = (id, fn) => sub(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (err) {
      console.warn('[rstudio-mode] ' + id + ': ' + (err && err.message ? err.message : err));
      vscode.window.showErrorMessage('Background job: ' + (err && err.message ? err.message : err));
      return undefined;
    }
  }));

  const jobs = []; // { id, name, file, child, terminal, output, state: running|done|failed|stopped, code, started, ended }
  let nextId = 1;

  const status = vscode.window.createStatusBarItem('rstudio.session.jobs', vscode.StatusBarAlignment.Left, 99);
  status.name = 'RStudio: Background Jobs';
  status.command = 'rstudio.session.showJobs';
  sub(status);
  const refreshStatus = () => {
    const running = jobs.filter((j) => j.state === 'running').length;
    if (running === 0) { status.hide(); return; }
    status.text = '$(sync~spin) ' + U.jobsLabel(running);
    status.tooltip = 'Background Jobs: click to list';
    status.show();
  };

  function showOutput(job) {
    if (job.terminal && job.terminal.exitStatus === undefined) { job.terminal.show(false); return; }
    // The terminal was closed: replay the captured output in a new read-only terminal.
    startTerminal(job, true).show(false);
  }

  /** Pseudoterminal for a job. replay: print the stored output, no process. */
  function startTerminal(job, replay) {
    const emitter = new vscode.EventEmitter();
    const closeEmitter = new vscode.EventEmitter();
    const pty = {
      onDidWrite: emitter.event,
      onDidClose: closeEmitter.event,
      open: () => {
        if (replay) { emitter.fire(U.crlf(job.output.join('')) + '\r\n[' + job.summary + ']\r\n'); return; }
        job.write = (s) => emitter.fire(U.crlf(s));
        job.begin();
      },
      close: () => {
        if (!replay && job.state === 'running') { job.stop(); }
        job.write = () => {};
      },
      handleInput: (data) => { if (!replay && job.child && data === '\x03') { job.child.kill('SIGINT'); } },
    };
    const t = vscode.window.createTerminal({ name: U.jobName(job.file), pty });
    if (!replay) { job.terminal = t; }
    return t;
  }

  async function sourceAsJob(arg) {
    let file;
    if (arg && typeof arg === 'object' && arg.fsPath) { file = arg.fsPath; }
    else if (typeof arg === 'string') { file = arg; }
    else if (vscode.window.activeTextEditor) {
      const d = vscode.window.activeTextEditor.document;
      if (d.uri.scheme === 'file') { file = d.uri.fsPath; }
    }
    if (!file || !fs.existsSync(file)) {
      vscode.window.showWarningMessage('Source as Background Job: save the R script to a file first.');
      return;
    }
    if (!vscode.workspace.isTrusted) { return; }
    const dflt = path.dirname(file);
    const wdInput = await vscode.window.showInputBox({
      title: 'Run Script as Background Job: ' + path.basename(file),
      prompt: 'Working directory',
      value: tildePath(dflt).replace(/\/$/, ''),
      validateInput: (v) => {
        const p = (v || '').replace(/^~(?=\/|$)/, os.homedir());
        try { return fs.statSync(p).isDirectory() ? undefined : 'Not a directory'; } catch (_) { return 'Directory does not exist'; }
      },
    });
    if (wdInput === undefined) { return; }
    const cwd = wdInput.replace(/^~(?=\/|$)/, os.homedir());
    const copy = await vscode.window.showQuickPick(
      [{ label: '(none)', copy: false, description: 'Copy job results: do not copy' },
        { label: 'to global environment', copy: true, description: 'Copy job results: objects created by the script' }],
      { title: 'Copy job results', placeHolder: 'Copy job results:' });
    if (!copy) { return; }
    startJob(file, cwd, copy.copy);
  }

  function startJob(file, cwd, copyResults) {
    const id = nextId++;
    const tmp = path.join(os.tmpdir(), 'rstudio-job-' + process.pid + '-' + id);
    const resultFile = copyResults ? tmp + '.rds' : '';
    const cmd = U.jobCommand(file, resultFile);
    let wrapperFile = null;
    if (cmd.wrapper) {
      wrapperFile = tmp + '.R';
      fs.writeFileSync(wrapperFile, cmd.wrapper);
    }
    const args = cmd.args.map((a) => (a === '@WRAPPER@' ? wrapperFile : a));
    const job = {
      id, file, name: U.jobName(file), state: 'running', output: [], started: Date.now(), summary: '', write: () => {},
    };
    const log = (s) => { job.output.push(s); job.write(s); };
    let stopped = false;
    job.stop = () => {
      if (job.state !== 'running') { return; }
      stopped = true;
      if (job.child) { job.child.kill('SIGTERM'); }
    };
    job.begin = () => {
      log('> Rscript ' + path.basename(file) + '\n> working directory: ' + tildePath(cwd) + '\n\n');
      let child;
      try {
        child = spawn(rBinaries().Rscript, args, { cwd, env: process.env });
      } catch (err) {
        finish(null, null, String(err && err.message ? err.message : err));
        return;
      }
      job.child = child;
      child.stdout.on('data', (d) => log(d.toString()));
      child.stderr.on('data', (d) => log(d.toString()));
      child.on('error', (err) => finish(null, null, err.message));
      child.on('close', (code, signal) => finish(code, signal));
    };
    let finished = false;
    function finish(code, signal, errText) {
      if (finished) { return; }
      finished = true;
      if (errText) { log('Error: ' + errText + '\n'); }
      job.code = code;
      job.ended = Date.now();
      job.state = stopped ? 'stopped' : code === 0 ? 'done' : 'failed';
      job.summary = stopped ? 'Job stopped'
        : code === 0 ? 'Job completed (exit status 0)'
          : 'Job failed' + (code !== null ? ' (exit status ' + code + ')' : '');
      job.write('\n[' + job.summary + '. You can close this terminal.]\n');
      job.output.push('\n[' + job.summary + ']\n');
      refreshStatus();
      if (wrapperFile) { try { fs.unlinkSync(wrapperFile); } catch (_) { /* gone */ } }
      const msg = U.jobResultMessage(job.name, code, signal, stopped);
      const toast = job.state === 'done' ? vscode.window.showInformationMessage
        : job.state === 'stopped' ? vscode.window.showInformationMessage : vscode.window.showErrorMessage;
      Promise.resolve(toast(msg, 'Show Output')).then((p) => { if (p === 'Show Output') { showOutput(job); } });
      if (job.state === 'done' && resultFile) {
        if (fs.existsSync(resultFile)) {
          api.sendToConsole('invisible(list2env(readRDS(' + U.rString(resultFile) + '), envir = globalenv())); unlink(' + U.rString(resultFile) + ')', true, false);
        } else {
          vscode.window.showWarningMessage(job.name + ': no results were saved to copy.');
        }
      } else if (resultFile) {
        try { fs.unlinkSync(resultFile); } catch (_) { /* none */ }
      }
    }
    jobs.push(job);
    startTerminal(job, false).show(true);
    refreshStatus();
    return job;
  }

  async function showJobs() {
    if (jobs.length === 0) {
      vscode.window.showInformationMessage('No background jobs.');
      return;
    }
    const qp = vscode.window.createQuickPick();
    qp.title = 'Background Jobs';
    qp.placeholder = 'Select a job to show its output';
    const stopBtn = { iconPath: new vscode.ThemeIcon('debug-stop'), tooltip: 'Stop job' };
    const build = () => jobs.slice().reverse().map((j) => ({
      label: (j.state === 'running' ? '$(sync~spin) ' : j.state === 'done' ? '$(check) ' : j.state === 'stopped' ? '$(debug-stop) ' : '$(error) ') + j.name,
      description: j.state === 'running' ? 'running' : j.summary,
      detail: tildePath(path.dirname(j.file)),
      job: j,
      buttons: j.state === 'running' ? [stopBtn] : [],
    }));
    qp.items = build();
    qp.onDidTriggerItemButton((e) => { e.item.job.stop(); setTimeout(() => { qp.items = build(); }, 300); });
    qp.onDidAccept(() => {
      const it = qp.selectedItems[0];
      qp.hide();
      if (it) { showOutput(it.job); }
    });
    qp.onDidHide(() => qp.dispose());
    qp.show();
  }

  reg('rstudio.session.sourceAsJob', sourceAsJob);
  reg('rstudio.session.showJobs', showJobs);
  reg('rstudio.session.stopAllJobs', async () => { jobs.forEach((j) => j.stop()); });

  sub({ dispose: () => jobs.forEach((j) => { try { j.stop(); } catch (_) { /* ignore */ } }) });
}

function deactivate() { /* jobs are stopped through context.subscriptions */ }

module.exports = { activate, deactivate };
