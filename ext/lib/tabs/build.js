'use strict';
// Build tab (extension side). Shown, like RStudio, only when the workspace is something RStudio can build: an R
// package (DESCRIPTION with Package:), a Makefile project, a Quarto project / R Markdown website, or a .Rproj
// with a BuildType. Builds run in a separate process (never the user's console) and stream their output into
// the tab: "==> devtools::check()" etc. Install and Restart restarts the console R session and loads the package.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { rBinaries, rscriptJson } = require('../rutil');

const fsp = fs.promises;
const home = os.homedir();
const MAX_OUTPUT = 3 * 1024 * 1024; // characters of output kept for webview reloads
const QUARTO_URL = /(?:Browse at|Listening on)\s+(https?:\/\/(?:localhost|127\.0\.0\.1):\d+\S*)/i;

const LIBPATHS_CODE = String.raw`cat("<<<RSM>>>[", paste0('"', gsub(intToUtf8(92), "/", .libPaths(), fixed = TRUE), '"', collapse = ","), "]<<<RSM>>>", sep = "")`;

const tilde = (p) => (p === home ? '~' : p && p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p);
const errMsg = (e) => (e && e.message ? e.message : String(e));
const rq = (s) => JSON.stringify(String(s)); // R string literal

async function readText(p) {
  try { return await fsp.readFile(p, 'utf8'); } catch (_) { return undefined; }
}
async function isFile(p) {
  try { return (await fsp.stat(p)).isFile(); } catch (_) { return false; }
}

/** Fields of a DCF file (DESCRIPTION, .Rproj, whose groups are separated by blank lines): { Field: value }. */
function parseDcf(text) {
  const out = {};
  let cur = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) { cur = null; continue; }
    if (/^\s/.test(line)) { if (cur) { out[cur] += ' ' + line.trim(); } continue; }
    const m = /^([^:\s]+):\s*(.*)$/.exec(line);
    cur = m ? m[1] : null;
    if (cur) { out[cur] = m[2].trim(); }
  }
  return out;
}

/** Shell-like split of an argument string ("--a 'b c'" -> ['--a', 'b c']). */
function splitArgs(s) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(s || '')))) {
    out.push(m[1] != null ? m[1].replace(/\\(.)/g, '$1') : m[2] != null ? m[2] : m[3]);
  }
  return out;
}

/** R vector literal for args: c('--a', '--b'). */
const rVec = (args) => 'c(' + args.map((a) => "'" + a.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'").join(', ') + ')';

/** What can be built in this folder, RStudio's rules (.Rproj BuildType first, then the files present). */
async function detectProject(root) {
  if (!root) { return { type: 'none' }; }
  let names = [];
  try { names = await fsp.readdir(root); } catch (_) { return { type: 'none' }; }
  const rprojName = names.find((n) => /\.Rproj$/i.test(n));
  const rproj = rprojName ? parseDcf(await readText(path.join(root, rprojName))) : {};
  const base = { root, rproj, rprojFile: rprojName ? path.join(root, rprojName) : undefined };
  const resolveIn = (p) => path.resolve(root, p || '.');

  const asPackage = async (dir) => {
    const desc = parseDcf(await readText(path.join(dir, 'DESCRIPTION')));
    if (!desc.Package || /^workflow$/i.test(desc.Type || '')) { return undefined; }
    return Object.assign(base, { type: 'package', dir, pkg: desc.Package, version: desc.Version || '', name: desc.Package });
  };
  const asQuarto = async (dir) => {
    const yml = (await readText(path.join(dir, '_quarto.yml'))) || (await readText(path.join(dir, '_quarto.yaml')));
    if (yml === undefined) { return undefined; }
    const m = /^project:[^\S\n]*\n((?:[ \t]+.*\n?|\s*\n)*)/m.exec(yml);
    const t = m && /^\s+type:\s*["']?([\w-]+)/m.exec(m[1]);
    const kind = t ? t[1].toLowerCase() : 'default';
    const od = m && /^\s+output-dir:\s*["']?([^"'\n#]+)/m.exec(m[1]);
    return Object.assign(base, { type: 'quarto', dir, kind, outputDir: od ? od[1].trim() : (kind === 'book' ? '_book' : kind === 'website' ? '_site' : ''), name: path.basename(dir) });
  };
  const asMake = async (dir) => {
    for (const f of ['GNUmakefile', 'makefile', 'Makefile']) {
      if (await isFile(path.join(dir, f))) { return Object.assign(base, { type: 'makefile', dir, makefile: f, name: path.basename(dir) }); }
    }
    return undefined;
  };

  const bt = String(rproj.BuildType || '').toLowerCase();
  if (bt === 'package') {
    const p = await asPackage(resolveIn(rproj.PackagePath));
    if (p) { return p; }
  } else if (bt === 'makefile') {
    const dir = resolveIn(rproj.MakefilePath);
    return Object.assign(base, { type: 'makefile', dir, makefile: (await asMake(dir) || {}).makefile || 'Makefile', name: path.basename(dir) });
  } else if (bt === 'website') {
    const dir = resolveIn(rproj.WebsitePath);
    const q = await asQuarto(dir);
    if (q) { return q; }
    return Object.assign(base, { type: 'website', dir, name: path.basename(dir) });
  } else if (bt === 'custom' && rproj.CustomScriptPath) {
    return Object.assign(base, { type: 'custom', dir: root, script: resolveIn(rproj.CustomScriptPath), name: path.basename(root) });
  }
  return (await asPackage(root)) || (await asQuarto(root)) || (await asMake(root)) || { type: 'none', root };
}

function cleanEnv() {
  const env = Object.assign({}, process.env);
  for (const k of Object.keys(env)) {
    if (k === 'R_PROFILE' || k.startsWith('RSTUDIO_MODE_') || k === 'ELECTRON_RUN_AS_NODE') { delete env[k]; }
  }
  env.R_CLI_NUM_COLORS = env.R_CLI_NUM_COLORS || '256';
  env.R_CLI_DYNAMIC = 'false';
  env.TESTTHAT_PARALLEL = env.TESTTHAT_PARALLEL || 'false';
  if (!env.LANG && !env.LC_ALL) { env.LANG = 'en_US.UTF-8'; }
  // GUI apps on macOS get a minimal PATH: keep the usual tool locations (quarto, make, pandoc, compilers).
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', '/Library/TeX/texbin', '/Applications/quarto/bin', '/usr/bin', '/bin'];
  const parts = (env.PATH || '').split(':').filter(Boolean);
  for (const e of extra) { if (!parts.includes(e)) { parts.push(e); } }
  env.PATH = parts.join(':');
  return env;
}

function activate(ctx) {
  let project = { type: 'none' };
  let running = null; // { label, child, stopped }
  let output = []; // [{ k: 'title'|'out'|'err'|'note', t }]
  let outputSize = 0;
  let pending = [];
  let flushTimer;
  let libPathsPromise;
  const stateWaiters = [];

  // ---- output ----------------------------------------------------------------------------------------
  function flush() {
    flushTimer = undefined;
    if (pending.length) { ctx.post('out', { chunks: pending }); pending = []; }
  }
  function append(k, t) {
    if (!t) { return; }
    const last = output[output.length - 1];
    if (last && last.k === k && last.t.length < 65536) { last.t += t; } else { output.push({ k, t }); }
    outputSize += t.length;
    while (outputSize > MAX_OUTPUT && output.length > 1) { outputSize -= output.shift().t.length; }
    const lp = pending[pending.length - 1];
    if (lp && lp.k === k) { lp.t += t; } else { pending.push({ k, t }); }
    if (!flushTimer) { flushTimer = setTimeout(flush, 40); }
  }
  function clearOutput() {
    output = [];
    outputSize = 0;
    pending = [];
    clearTimeout(flushTimer);
    flushTimer = undefined;
    ctx.post('clear', {});
  }
  function postStatus() {
    ctx.post('status', { running: !!running, label: running ? running.label : '' });
  }
  function postProject() {
    const p = project;
    ctx.post('project', { ptype: p.type, name: p.name || '', kind: p.kind || '', pkg: p.pkg || '', hasRproj: !!p.rprojFile });
  }

  // ---- project detection ------------------------------------------------------------------------------
  const rootDir = () => {
    const f = (vscode.workspace.workspaceFolders || []).find((x) => x.uri.scheme === 'file');
    return f ? f.uri.fsPath : undefined;
  };
  let detectTimer;
  let lastSig = '';
  async function redetect() {
    try {
      project = await detectProject(rootDir());
    } catch (e) {
      project = { type: 'none' };
    }
    const sig = JSON.stringify([project.type, project.dir, project.name, project.kind, project.rprojFile]);
    if (sig === lastSig) { return; }
    lastSig = sig;
    ctx.setVisible(project.type !== 'none');
    vscode.commands.executeCommand('setContext', 'rstudio.build.type', project.type === 'none' ? '' : project.type).then(undefined, () => {});
    postProject();
  }
  const scheduleDetect = () => { clearTimeout(detectTimer); detectTimer = setTimeout(redetect, 300); };
  redetect();
  ctx.context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(scheduleDetect));
  const root = rootDir();
  if (root) {
    try {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '{DESCRIPTION,Makefile,makefile,GNUmakefile,_quarto.yml,_quarto.yaml,_site.yml,*.Rproj}'));
      ctx.context.subscriptions.push(w, w.onDidCreate(scheduleDetect), w.onDidDelete(scheduleDetect), w.onDidChange(scheduleDetect));
    } catch (_) { /* no watcher: detection at startup only */ }
  }
  ctx.context.subscriptions.push({ dispose: () => { clearTimeout(detectTimer); clearTimeout(flushTimer); stop(); } });

  // ---- R packages available to the build ------------------------------------------------------------------
  async function libPaths() {
    const s = ctx.rState();
    if (s && Array.isArray(s.libPaths) && s.libPaths.length) { return s.libPaths; }
    if (!libPathsPromise) {
      libPathsPromise = rscriptJson(LIBPATHS_CODE).then((v) => { if (!Array.isArray(v)) { throw new Error('bad output'); } return v; })
        .catch((e) => { libPathsPromise = undefined; throw e; });
    }
    return libPathsPromise;
  }
  async function hasPkg(name) {
    let libs = [];
    try { libs = await libPaths(); } catch (_) { libs = []; }
    for (const l of libs) { if (await isFile(path.join(l, name, 'DESCRIPTION'))) { return true; } }
    return false;
  }

  // ---- running steps ----------------------------------------------------------------------------------------
  /** step: { title, cmd, args, cwd, onOutput? } | { title?, fn: async () => exitCode } */
  function spawnStep(step) {
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(step.cmd, step.args || [], { cwd: step.cwd, env: cleanEnv(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) {
        append('err', 'Error: could not run ' + step.cmd + ': ' + errMsg(e) + '\n');
        resolve(127);
        return;
      }
      running.child = child;
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d) => { append('out', d); if (step.onOutput) { try { step.onOutput(d); } catch (_) { /* ignore */ } } });
      child.stderr.on('data', (d) => { append('err', d); if (step.onOutput) { try { step.onOutput(d); } catch (_) { /* ignore */ } } });
      child.on('error', (e) => {
        append('err', (e && e.code === 'ENOENT' ? step.cmd + ': command not found' : 'Error: ' + errMsg(e)) + '\n');
      });
      child.on('close', (code, signal) => {
        if (running) { running.child = null; }
        resolve(code == null ? (signal ? 1 : 0) : code);
      });
    });
  }

  async function runSteps(label, steps, after) {
    if (running) {
      vscode.window.showWarningMessage('A build is already running. Stop it first (Build tab, Stop button).');
      return false;
    }
    try { await vscode.workspace.saveAll(false); } catch (_) { /* nothing to save */ }
    running = { label, child: null, stopped: false };
    ctx.setVisible(true);
    ctx.select();
    clearOutput();
    postStatus();
    let ok = true;
    try {
      for (const step of steps) {
        if (step.title) { append('title', '==> ' + step.title + '\n\n'); }
        const code = step.fn ? await step.fn() : await spawnStep(step);
        if (running.stopped) { ok = false; append('note', '\nBuild stopped.\n'); break; }
        if (code !== 0) { ok = false; append('note', '\nExited with status ' + code + '.\n'); break; }
        if (step !== steps[steps.length - 1]) { append('out', '\n'); }
      }
    } catch (e) {
      ok = false;
      append('err', '\nError: ' + errMsg(e) + '\n');
    } finally {
      running = null;
      flush();
      postStatus();
    }
    if (ok && after) {
      try { await after(); } catch (e) { append('err', 'Error: ' + errMsg(e) + '\n'); }
    }
    return ok;
  }

  function stop() {
    const r = running;
    if (!r) { return; }
    r.stopped = true;
    const child = r.child;
    if (!child || child.exitCode != null) { return; }
    const kill = (sig) => {
      try { process.kill(-child.pid, sig); } catch (_) { try { child.kill(sig); } catch (__) { /* gone */ } }
    };
    kill('SIGINT');
    setTimeout(() => { if (child.exitCode == null && child.signalCode == null) { kill('SIGTERM'); } }, 1500);
    setTimeout(() => { if (child.exitCode == null && child.signalCode == null) { kill('SIGKILL'); } }, 5000);
  }

  // ---- helpers for package builds ---------------------------------------------------------------------------
  const R = () => rBinaries().R;
  const Rscript = () => rBinaries().Rscript;
  const rStep = (expr, cwd, title) => ({ title: title || expr, cmd: Rscript(), args: ['--no-save', '--no-restore', '-e', expr], cwd });
  const rcmd = (args, cwd) => ({ title: 'R CMD ' + args.join(' '), cmd: R(), args: ['CMD'].concat(args), cwd });

  async function requirePackage() {
    await redetect();
    if (project.type !== 'package') {
      vscode.window.showInformationMessage('This command is only available in R package projects.');
      return undefined;
    }
    return project;
  }
  const roclets = (p) => {
    const want = String(p.rproj.PackageRoxygenize || 'rd,collate,namespace').split(/\s*,\s*/).filter((r) => ['rd', 'collate', 'namespace'].includes(r));
    return want.length ? want : ['rd', 'collate', 'namespace'];
  };
  async function documentStep(p) {
    const r = roclets(p);
    const vec = 'c(' + r.map((x) => "'" + x + "'").join(', ') + ')';
    if (await hasPkg('devtools')) { return rStep('devtools::document(roclets = ' + vec + ')', p.dir); }
    if (await hasPkg('roxygen2')) { return rStep('roxygen2::roxygenise(roclets = ' + vec + ')', p.dir); }
    return { title: 'devtools::document()', fn: async () => { append('err', 'Documenting a package needs the roxygen2 package (install.packages("roxygen2")).\n'); return 1; } };
  }
  const installArgs = (p) => splitArgs(p.rproj.PackageInstallArgs || '--no-multiarch --with-keep.source');

  async function cleanCompiled(p) {
    const src = path.join(p.dir, 'src');
    let names = [];
    try { names = await fsp.readdir(src); } catch (_) { return 0; }
    const gone = names.filter((n) => /\.(o|so|dll|dylib)$/i.test(n));
    for (const n of gone) { try { await fsp.unlink(path.join(src, n)); } catch (_) { /* in use */ } }
    if (gone.length) { append('out', 'Removed ' + gone.length + ' compiled file' + (gone.length === 1 ? '' : 's') + ' from src/\n\n'); }
    return 0;
  }

  // RStudio's "Install and Restart": R CMD INSTALL in the build pane, then restart R and library(pkg).
  async function install(opts) {
    const p = await requirePackage();
    if (!p) { return; }
    const o = opts || {};
    let extra = [];
    if (o.configure) {
      const v = await vscode.window.showInputBox({ title: 'Install Package', prompt: 'Configure arguments (passed to R CMD INSTALL --configure-args):',
        value: ctx.context.workspaceState.get('rstudio.build.configureArgs', ''), ignoreFocusOut: true });
      if (v === undefined) { return; }
      await ctx.context.workspaceState.update('rstudio.build.configureArgs', v);
      if (v.trim()) { extra = ['--configure-args=' + v.trim()]; }
    }
    const steps = [];
    if (p.rproj.PackageRoxygenize) { steps.push(await documentStep(p)); }
    if (o.clean) { steps.push({ fn: () => cleanCompiled(p) }); }
    steps.push(rcmd(['INSTALL', '--preclean'].concat(installArgs(p), extra, [path.basename(p.dir)]), path.dirname(p.dir)));
    await runSteps(o.clean ? 'Clean and Install' : 'Install Package', steps, () => restartAndLoad(p.pkg));
  }

  function waitForNewSession(oldPid, ms) {
    return new Promise((resolve) => {
      const check = () => { const s = ctx.rState(); return !!(s && s.pid && s.pid !== oldPid); };
      if (check()) { resolve(true); return; }
      const w = { check, resolve };
      stateWaiters.push(w);
      setTimeout(() => { const i = stateWaiters.indexOf(w); if (i >= 0) { stateWaiters.splice(i, 1); resolve(false); } }, ms);
    });
  }
  ctx.onRState(() => {
    for (const w of stateWaiters.slice()) {
      if (w.check()) { stateWaiters.splice(stateWaiters.indexOf(w), 1); w.resolve(true); }
    }
  });

  async function restartAndLoad(pkg) {
    if (!/^[A-Za-z][A-Za-z0-9.]*$/.test(pkg || '')) { return; }
    const terms = ctx.shared && typeof ctx.shared.rTerminals === 'function' ? ctx.shared.rTerminals() : [];
    if (terms.length) {
      const s = ctx.rState();
      const oldPid = s && s.pid;
      await vscode.commands.executeCommand('rstudio.restartR');
      await waitForNewSession(oldPid, 25000);
    }
    await ctx.sendToConsole('library(' + pkg + ')', true, false);
  }

  async function test() {
    const p = await requirePackage();
    if (!p) { return; }
    let step;
    if (await hasPkg('devtools')) { step = rStep('devtools::test()', p.dir); } else if (await hasPkg('testthat')) { step = rStep('testthat::test_local()', p.dir); } else {
      step = { title: 'devtools::test()', fn: async () => { append('err', 'Testing a package needs the testthat package (install.packages("testthat")).\n'); return 1; } };
    }
    await runSteps('Test Package', [step]);
  }

  async function check() {
    const p = await requirePackage();
    if (!p) { return; }
    const checkArgs = splitArgs(p.rproj.PackageCheckArgs || '');
    const buildArgs = splitArgs(p.rproj.PackageBuildArgs || '');
    if (await hasPkg('devtools')) {
      const a = [];
      if (checkArgs.length) { a.push('args = ' + rVec(checkArgs)); }
      if (buildArgs.length) { a.push('build_args = ' + rVec(buildArgs)); }
      await runSteps('Check Package', [rStep('devtools::check(' + a.join(', ') + ')', p.dir)]);
      return;
    }
    // Without devtools RStudio builds the source package and checks the tarball.
    const parent = path.dirname(p.dir);
    const tarball = p.pkg + '_' + p.version + '.tar.gz';
    await runSteps('Check Package', [
      rcmd(['build'].concat(buildArgs, [path.basename(p.dir)]), parent),
      rcmd(['check'].concat(checkArgs, [tarball]), parent),
    ]);
  }

  async function documentPkg() {
    const p = await requirePackage();
    if (!p) { return; }
    await runSteps('Document', [await documentStep(p)]);
  }

  async function buildSource() {
    const p = await requirePackage();
    if (!p) { return; }
    const buildArgs = splitArgs(p.rproj.PackageBuildArgs || '');
    if (await hasPkg('devtools')) {
      await runSteps('Build Source Package', [rStep('devtools::build(' + (buildArgs.length ? 'args = ' + rVec(buildArgs) : '') + ')', p.dir)]);
    } else {
      await runSteps('Build Source Package', [rcmd(['build'].concat(buildArgs, [path.basename(p.dir)]), path.dirname(p.dir))]);
    }
  }

  async function buildBinary() {
    const p = await requirePackage();
    if (!p) { return; }
    if (await hasPkg('devtools')) {
      await runSteps('Build Binary Package', [rStep("devtools::build(binary = TRUE, args = c('--preclean'))", p.dir)]);
    } else {
      await runSteps('Build Binary Package', [rcmd(['INSTALL', '--build', '--preclean', path.basename(p.dir)], path.dirname(p.dir))]);
    }
  }

  // Load All runs in the console, like RStudio.
  async function loadAll() {
    const p = await requirePackage();
    if (!p) { return; }
    try { await vscode.workspace.saveAll(false); } catch (_) { /* nothing to save */ }
    const s = ctx.rState();
    const where = s && s.wd && path.resolve(s.wd) === path.resolve(p.dir) ? '.' : tilde(p.dir);
    const fn = (await hasPkg('devtools')) ? 'devtools::load_all' : 'pkgload::load_all';
    await ctx.sendToConsole(fn + '(' + rq(where) + ')', true, false);
  }

  // ---- Makefile / Quarto / website / custom script ------------------------------------------------------------
  function makeStep(p, target) {
    const args = splitArgs(p.rproj.MakefileArgs || '');
    if (p.makefile && p.makefile !== 'Makefile' && p.makefile !== 'makefile' && p.makefile !== 'GNUmakefile') { args.unshift('-f', p.makefile); }
    if (target) { args.push(target); }
    return { title: ['make'].concat(args).join(' '), cmd: 'make', args, cwd: p.dir };
  }

  async function openSiteIndex(p) {
    const dir = p.type === 'website' ? '_site' : p.outputDir;
    if (!dir) { return; }
    const index = path.join(p.dir, dir, 'index.html');
    if (await isFile(index)) {
      try { await vscode.commands.executeCommand('rstudio.viewer.open', { path: index }); } catch (_) { /* no viewer */ }
    }
  }

  async function quartoRender() {
    await redetect();
    const p = project;
    if (p.type === 'quarto') {
      await runSteps('Render', [{ title: 'quarto render', cmd: 'quarto', args: ['render'], cwd: p.dir }], () => openSiteIndex(p));
    } else if (p.type === 'website') {
      await runSteps('Build Website', [rStep("rmarkdown::render_site(encoding = 'UTF-8')", p.dir)], () => openSiteIndex(p));
    }
  }

  async function quartoPreview() {
    await redetect();
    const p = project;
    if (p.type !== 'quarto') { return; }
    let opened = false;
    let buf = '';
    const step = {
      title: 'quarto preview --no-browser', cmd: 'quarto', args: ['preview', '--no-browser'], cwd: p.dir,
      onOutput: (d) => {
        if (opened) { return; }
        buf = (buf + d.replace(/\x1b\[[0-9;]*m/g, '')).slice(-4000);
        const m = QUARTO_URL.exec(buf);
        if (m) {
          opened = true;
          vscode.commands.executeCommand('rstudio.viewer.open', { url: m[1] }).then(undefined, () => vscode.env.openExternal(vscode.Uri.parse(m[1])));
        }
      },
    };
    await runSteps('Preview', [step]);
  }

  async function buildAll() {
    await redetect();
    const p = project;
    if (p.type === 'package') { await install({}); } else if (p.type === 'makefile') { await runSteps('Build All', [makeStep(p)]); } else if (p.type === 'quarto' || p.type === 'website') { await quartoRender(); } else if (p.type === 'custom') {
      let exec = false;
      try { await fsp.access(p.script, fs.constants.X_OK); exec = true; } catch (_) { exec = false; }
      await runSteps('Build All', [exec ? { title: p.script, cmd: p.script, args: [], cwd: p.dir } : { title: 'sh ' + p.script, cmd: '/bin/sh', args: [p.script], cwd: p.dir }]);
    } else {
      vscode.window.showInformationMessage('Build is not available: this folder is not an R package, Makefile, Quarto or website project.');
    }
  }

  async function cleanAll(rebuild) {
    await redetect();
    const p = project;
    if (p.type === 'makefile') {
      await runSteps(rebuild ? 'Clean and Rebuild' : 'Clean All', rebuild ? [makeStep(p, 'clean'), makeStep(p)] : [makeStep(p, 'clean')]);
    } else if (p.type === 'package') {
      await install({ clean: true });
    } else if (p.type === 'website') {
      await runSteps('Clean Website', [rStep('rmarkdown::clean_site()', p.dir)]);
    } else if (p.type === 'quarto') {
      const out = p.outputDir ? path.join(p.dir, p.outputDir) : '';
      await runSteps('Clean', [{
        title: 'Clean ' + (p.outputDir || 'output'), fn: async () => {
          if (!out || !out.startsWith(p.dir + path.sep)) { append('out', 'Nothing to clean.\n'); return 0; }
          try { await fsp.rm(out, { recursive: true, force: true }); append('out', 'Removed ' + p.outputDir + '/\n'); } catch (e) { append('err', errMsg(e) + '\n'); return 1; }
          return 0;
        },
      }].concat(rebuild ? [{ title: 'quarto render', cmd: 'quarto', args: ['render'], cwd: p.dir }] : []));
    }
  }

  async function configure() {
    const cmds = await vscode.commands.getCommands(true);
    if (cmds.includes('rstudio.projectOptions')) { await vscode.commands.executeCommand('rstudio.projectOptions', { section: 'build' }); return; }
    if (project.rprojFile) {
      await vscode.window.showTextDocument(vscode.Uri.file(project.rprojFile), { preview: false });
      return;
    }
    vscode.window.showInformationMessage('Build tools are configured in the project file (.Rproj): BuildType, PackagePath, PackageInstallArgs, PackageCheckArgs, MakefilePath, WebsitePath, CustomScriptPath.');
  }

  // ---- commands and webview messages -------------------------------------------------------------------------
  const actions = {
    buildAll, install: () => install({}), cleanInstall: () => install({ clean: true }), installConfigure: () => install({ configure: true }),
    test, check, document: documentPkg, loadAll, buildSource, buildBinary,
    clean: () => cleanAll(false), cleanRebuild: () => cleanAll(true), render: quartoRender, preview: quartoPreview,
    configure, stop: async () => stop(), clear: async () => { if (!running) { clearOutput(); } },
  };
  const safe = (fn) => async (...a) => {
    try { return await fn(...a); } catch (e) { vscode.window.showErrorMessage('Build: ' + errMsg(e)); return undefined; }
  };
  const ids = {
    'rstudio.build.buildAll': 'buildAll', 'rstudio.build.installAndRestart': 'install', 'rstudio.build.cleanAndInstall': 'cleanInstall',
    'rstudio.build.installWithConfigureArgs': 'installConfigure', 'rstudio.build.test': 'test', 'rstudio.build.check': 'check',
    'rstudio.build.document': 'document', 'rstudio.build.loadAll': 'loadAll', 'rstudio.build.buildSource': 'buildSource',
    'rstudio.build.buildBinary': 'buildBinary', 'rstudio.build.clean': 'clean', 'rstudio.build.cleanAndRebuild': 'cleanRebuild',
    'rstudio.build.render': 'render', 'rstudio.build.preview': 'preview', 'rstudio.build.configure': 'configure',
    'rstudio.build.stop': 'stop', 'rstudio.build.clearOutput': 'clear',
    // aliases used by the menu bar (lib/features/chrome-menu.js); not in the command palette
    'rstudio.build.all': 'buildAll', 'rstudio.build.install': 'install', 'rstudio.build.cleanRebuild': 'cleanRebuild',
    'rstudio.build.source': 'buildSource', 'rstudio.build.binary': 'buildBinary',
  };
  for (const [id, name] of Object.entries(ids)) {
    ctx.context.subscriptions.push(vscode.commands.registerCommand(id, safe(actions[name])));
  }
  ctx.on('run', safe(async (m) => { const fn = actions[m && m.action]; if (fn) { await fn(); } }));
  ctx.on('copy', safe(async (m) => { if (m && m.text) { await vscode.env.clipboard.writeText(String(m.text)); } }));
  ctx.on('load', () => {
    postProject();
    ctx.post('replay', { chunks: output });
    postStatus();
  });
  ctx.onReady(() => { postProject(); postStatus(); });
}

module.exports = { activate, detectProject, parseDcf, splitArgs };
