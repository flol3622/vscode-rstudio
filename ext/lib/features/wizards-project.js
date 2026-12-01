'use strict';
// New Project Wizard: creates the directory, the .Rproj file and the type-specific skeleton like RStudio.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { rememberProject } = require('../project');

const fsp = fs.promises;

/** The .Rproj file RStudio writes for a new project (extra lines are appended, e.g. the package build settings). */
function rprojText(extra) {
  return ['Version: 1.0', '',
    'RestoreWorkspace: Default', 'SaveWorkspace: Default', 'AlwaysSaveHistory: Default', '',
    'EnableCodeIndexing: Yes', 'UseSpacesForTab: Yes', 'NumSpacesForTab: 2', 'Encoding: UTF-8', '',
    'RnwWeave: Sweave', 'LaTeX: pdfLaTeX'].concat(extra || []).join('\n') + '\n';
}
const PACKAGE_RPROJ_EXTRA = ['', 'BuildType: Package', 'PackageUseDevtools: Yes', 'PackageInstallArgs: --no-multiarch --with-keep.source'];
const GITIGNORE = '.Rproj.user\n.Rhistory\n.RData\n.Ruserdata\n';

function descriptionText(name) {
  return ['Package: ' + name, 'Type: Package', 'Title: What the Package Does (Title Case)', 'Version: 0.1.0',
    'Author: Who wrote it', 'Maintainer: The package maintainer <yourself@somewhere.net>',
    'Description: More about what it does (maybe more than one line)',
    '    Use four spaces when indenting paragraphs within the Description.',
    'License: What license is it under?', 'Encoding: UTF-8', 'LazyData: true', ''].join('\n');
}
const HELLO_R = `# Hello, world!
#
# This is an example function named 'hello' 
# which prints 'Hello, world!'.
#
# You can learn more about package authoring with RStudio at:
#
#   http://r-pkgs.had.co.nz/
#
# Some useful keyboard shortcuts for package authoring:
#
#   Install Package:           'Cmd + Shift + B'
#   Check Package:             'Cmd + Shift + E'
#   Test Package:              'Cmd + Shift + T'

hello <- function() {
  print("Hello, world!")
}
`;
const HELLO_RD = `\\name{hello}
\\alias{hello}
\\title{Hello, World!}
\\usage{
hello()
}
\\description{
Prints 'Hello, world!'.
}
\\examples{
hello()
}
`;

const QUARTO_TYPES = { 'quarto-default': 'default', 'quarto-website': 'website', 'quarto-blog': 'blog', 'quarto-book': 'book', 'quarto-manuscript': 'manuscript' };

const isEmptyDir = (d) => { try { return fs.readdirSync(d).length === 0; } catch (_) { return false; } };

/** Write the files of a project type into dir (which exists). Returns the files to open afterwards. */
async function writeSkeleton(type, name, dir, host, templates) {
  const w = (rel, text) => fsp.writeFile(path.join(dir, rel), text);
  if (type === 'package') {
    await fsp.mkdir(path.join(dir, 'R'), { recursive: true });
    await fsp.mkdir(path.join(dir, 'man'), { recursive: true });
    await w('DESCRIPTION', descriptionText(name));
    await w('NAMESPACE', 'exportPattern("^[[:alpha:]]+")\n');
    await w(path.join('R', 'hello.R'), HELLO_R);
    await w(path.join('man', 'hello.Rd'), HELLO_RD);
    await w('.Rbuildignore', '^.*\\.Rproj$\n^\\.Rproj\\.user$\n');
    await w(name + '.Rproj', rprojText(PACKAGE_RPROJ_EXTRA));
    return [path.join(dir, 'R', 'hello.R')];
  }
  if (type === 'shiny') {
    await w('app.R', fs.readFileSync(path.join(templates, 'shiny_app.R'), 'utf8'));
    await w(name + '.Rproj', rprojText());
    return [path.join(dir, 'app.R')];
  }
  if (QUARTO_TYPES[type]) {
    const quarto = host.findTool('quarto');
    if (!quarto) { throw new Error('The quarto command line tool was not found. Install Quarto (https://quarto.org) to create Quarto projects.'); }
    // quarto creates the directory itself and refuses to reuse an existing one.
    const parent = path.dirname(dir);
    if (isEmptyDir(dir)) { fs.rmdirSync(dir); }
    try {
      await host.exec(quarto, ['create', 'project', QUARTO_TYPES[type], path.basename(dir), '--no-open', '--no-prompt'], { cwd: parent, env: host.envWithPath(), timeout: 180000 });
    } catch (e) {
      throw new Error('quarto create project failed: ' + ((e.stderr || e.message || '').trim().split('\n').slice(-3).join(' ')));
    }
    await w(name + '.Rproj', rprojText());
    const qmd = ['index.qmd', name + '.qmd'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
    return qmd ? [qmd] : [];
  }
  await w(name + '.Rproj', rprojText());
  return [];
}

async function initRenv(dir, host) {
  const { rBinaries } = require('../rutil');
  await host.exec(rBinaries().Rscript, ['--no-save', '--no-restore', '-e', 'renv::init(project = ".", restart = FALSE)'], { cwd: dir, timeout: 600000 });
}

function register(context, api, host) {
  const templates = path.join(context.extensionPath, 'templates');
  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));

  async function openProject(dir, files, newSession) {
    const rprojs = fs.readdirSync(dir).filter((n) => /\.Rproj$/i.test(n));
    if (rprojs[0]) { await rememberProject(context, path.join(dir, rprojs[0])); }
    if (files && files.length) { await context.globalState.update(host.PENDING_KEY, { folder: dir, files }); }
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(dir), { forceNewWindow: !!newSession });
  }

  async function createNew(m, panel) {
    const parent = host.expandTilde(m.parent);
    const name = String(m.name || '').trim();
    if (!parent || !fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) { return { error: 'The directory "' + m.parent + '" does not exist.' }; }
    const dir = path.join(parent, name);
    if (fs.existsSync(dir) && !isEmptyDir(dir)) { return { error: 'The directory "' + name + '" already exists in ' + host.folderDisplay(parent) + '. Please choose another name.' }; }
    let files = [];
    let warning = '';
    const existed = fs.existsSync(dir);
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Creating project ' + name + '…' }, async (progress) => {
      await fsp.mkdir(dir, { recursive: true });
      try {
        files = await writeSkeleton(m.ptype, name, dir, host, templates);
      } catch (e) {
        if (!existed) { await fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
        throw e;
      }
      await fsp.writeFile(path.join(dir, '.gitignore'), GITIGNORE);
      if (m.git) {
        try { await host.exec('git', ['init'], { cwd: dir, env: host.envWithPath() }); } catch (e) { warning = 'git init failed: ' + ((e.stderr || e.message || '').trim()); }
      }
      if (m.renv) {
        progress.report({ message: 'initializing renv…' });
        try { await initRenv(dir, host); } catch (e) { warning = 'renv::init() failed: ' + ((e.stderr || e.message || '').trim().split('\n').slice(-2).join(' ')); }
      }
    });
    await context.globalState.update('rstudio.wizards.lastDir', parent);
    if (warning) { vscode.window.showWarningMessage('Project created, but ' + warning); }
    panel.dispose();
    await openProject(dir, files, m.newSession);
    return { ok: true };
  }

  async function createExisting(m, panel) {
    const dir = host.expandTilde(m.dir);
    if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { return { error: 'The directory does not exist.' }; }
    const existing = fs.readdirSync(dir).filter((n) => /\.Rproj$/i.test(n));
    if (!existing.length) {
      await fsp.writeFile(path.join(dir, path.basename(dir) + '.Rproj'), rprojText());
    }
    panel.dispose();
    await openProject(dir, [], m.newSession);
    return { ok: true };
  }

  async function cloneGit(m, panel) {
    const parent = host.expandTilde(m.parent);
    const url = String(m.url || '').trim();
    const name = String(m.name || '').trim();
    if (!fs.existsSync(parent)) { return { error: 'The directory "' + m.parent + '" does not exist.' }; }
    const dir = path.join(parent, name);
    if (fs.existsSync(dir) && !isEmptyDir(dir)) { return { error: 'The directory "' + name + '" already exists in ' + host.folderDisplay(parent) + '.' }; }
    if (/^-/.test(url)) { return { error: 'Invalid repository URL.' }; }
    const git = host.findTool('git') || 'git';
    const err = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Cloning ' + url, cancellable: true }, (progress, token) => new Promise((resolve) => {
      const cp = require('child_process').spawn(git, ['clone', '--progress', '--', url, name], { cwd: parent, env: Object.assign({}, host.envWithPath(), { GIT_TERMINAL_PROMPT: '0' }) });
      let last = '';
      let tail = '';
      cp.stderr.on('data', (d) => {
        tail = (tail + d.toString()).slice(-4000);
        const line = d.toString().split(/[\r\n]+/).filter(Boolean).pop();
        if (line) { last = line; progress.report({ message: line.trim() }); }
      });
      cp.on('error', (e) => resolve(e.code === 'ENOENT' ? 'git was not found. Install git to clone repositories.' : String(e.message)));
      cp.on('close', (code) => resolve(code === 0 ? '' : (token.isCancellationRequested ? 'Cancelled.' : (tail.trim().split(/[\r\n]+/).filter(Boolean).slice(-3).join('\n') || last || 'git clone failed.'))));
      token.onCancellationRequested(() => cp.kill());
    }));
    if (err) { try { if (isEmptyDir(dir)) { fs.rmdirSync(dir); } } catch (_) { /* ignore */ } return { error: err }; }
    if (!fs.readdirSync(dir).some((n) => /\.Rproj$/i.test(n))) {
      await fsp.writeFile(path.join(dir, name + '.Rproj'), rprojText());
    }
    await context.globalState.update('rstudio.wizards.lastDir', parent);
    panel.dispose();
    await openProject(dir, [], m.newSession);
    return { ok: true };
  }

  reg('rstudio.newProject', async () => {
    host.openDialog(context, {
      kind: 'newProject', title: 'New Project Wizard', script: 'newproject.js',
      init: async () => {
        const parent = host.defaultParentDir(context, api);
        let renv = false;
        try {
          const libs = await host.libPaths(api);
          renv = libs.some((l) => fs.existsSync(path.join(l, 'renv', 'DESCRIPTION')));
        } catch (_) { /* no renv */ }
        return { defaultDir: parent, defaultDirDisplay: host.folderDisplay(parent), renv, quarto: !!host.findTool('quarto') };
      },
      handlers: {
        create: (m, panel) => (m.kind === 'new' ? createNew(m, panel) : m.kind === 'existing' ? createExisting(m, panel) : cloneGit(m, panel)),
      },
    });
  });
}

module.exports = { activate() {}, register, rprojText, descriptionText };
