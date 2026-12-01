'use strict';
// Locating R, running Rscript, and a few shared helpers. No dependencies.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function configuredR() {
  try {
    const c = vscode.workspace.getConfiguration('r');
    const p = c.get('executablePath') || c.get('consolePath') || c.get('rpath.mac') || c.get('rpath.linux') || c.get('rpath.windows') || '';
    return typeof p === 'string' ? p.replace(/^~(?=\/)/, os.homedir()) : '';
  } catch (_) {
    return '';
  }
}

/** Paths of R and Rscript: the R extension's setting first, then the usual macOS/Homebrew places. */
function rBinaries() {
  const dirs = [];
  const conf = configuredR();
  if (conf && fs.existsSync(conf)) {
    dirs.push(path.dirname(conf));
  }
  dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/Library/Frameworks/R.framework/Resources/bin');
  for (const d of dirs) {
    if (fs.existsSync(path.join(d, 'Rscript')) && fs.existsSync(path.join(d, 'R'))) {
      return { R: path.join(d, 'R'), Rscript: path.join(d, 'Rscript') };
    }
  }
  return { R: 'R', Rscript: 'Rscript' };
}

function run(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, Object.assign({ maxBuffer: 32 * 1024 * 1024, timeout: 60000 }, options || {}),
      (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr })) : resolve({ stdout, stderr })));
  });
}

let versionPromise;
/** "4.6.2" (cached). Resolves to undefined when R cannot be run. */
function rVersion() {
  if (!versionPromise) {
    versionPromise = run(rBinaries().R, ['--version'], { timeout: 15000 })
      .then(({ stdout, stderr }) => {
        const m = /R version (\d+\.\d+\.\d+)/.exec(stdout + '\n' + stderr);
        return m ? m[1] : undefined;
      })
      .catch(() => undefined);
  }
  return versionPromise;
}

/**
 * Write R code to a temporary script file. Code is never passed with "Rscript -e": R's shell front end
 * halves backslashes in -e arguments, so an R string such as "\\" (or a path with a backslash) breaks.
 * Returns the file path; the caller removes it (removeScript).
 */
function writeScript(code) {
  const file = path.join(os.tmpdir(), 'rstudio-mode-' + process.pid + '-' + Date.now().toString(36) + '-'
    + Math.random().toString(36).slice(2) + '.R');
  fs.writeFileSync(file, String(code) + '\n');
  return file;
}
function removeScript(file) {
  fs.promises.unlink(file).catch(() => { /* already gone */ });
}

/** Evaluate R code with Rscript and return the text between the <<<RSM>>> markers. */
async function rscriptJson(code) {
  const file = writeScript(code);
  let stdout;
  try {
    ({ stdout } = await run(rBinaries().Rscript, ['--no-save', '--no-restore', file]));
  } finally {
    removeScript(file);
  }
  const m = /<<<RSM>>>([\s\S]*?)<<<RSM>>>/.exec(stdout);
  if (!m) {
    throw new Error('No output from R');
  }
  return JSON.parse(m[1]);
}

/** "/Users/me/demo" -> "~/demo/" */
function tildePath(p) {
  if (!p) {
    return '~/';
  }
  const home = os.homedir();
  let s = p === home ? '~' : p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p;
  if (!s.endsWith('/')) {
    s += '/';
  }
  return s;
}

async function activateR() {
  try {
    const ext = vscode.extensions.getExtension('reditorsupport.r');
    if (ext && !ext.isActive) {
      await ext.activate();
    }
  } catch (_) { /* the R extension is optional */ }
}

module.exports = { sleep, rBinaries, rVersion, rscriptJson, tildePath, activateR, run, writeScript, removeScript };
