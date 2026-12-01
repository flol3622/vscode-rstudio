'use strict';
// Pure helpers of the Console / Session features (no vscode dependency, unit tested).

const os = require('os');
const path = require('path');

/** R string literal for a JS string: "..." with \\ \" and control characters escaped. */
function rString(s) {
  let out = '"';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (ch === '\\') { out += '\\\\'; }
    else if (ch === '"') { out += '\\"'; }
    else if (ch === '\n') { out += '\\n'; }
    else if (ch === '\r') { out += '\\r'; }
    else if (ch === '\t') { out += '\\t'; }
    else if (c < 32 || c === 127) { out += '\\x' + c.toString(16).padStart(2, '0'); }
    else { out += ch; }
  }
  return out + '"';
}

/** "/Users/me/demo" -> "~/demo" (no trailing slash; "~" for home itself). */
function tilde(p, home) {
  const h = home || os.homedir();
  if (!p) { return '~'; }
  const s = p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
  if (s === h) { return '~'; }
  return s.startsWith(h + '/') ? '~' + s.slice(h.length) : s;
}

/** The setwd() call RStudio echoes. */
function setwdCode(dir, home) { return 'setwd(' + rString(tilde(dir, home)) + ')'; }

function loadCode(file, home) { return 'load(' + rString(tilde(file, home)) + ')'; }
function saveCode(file, home) { return 'save.image(' + rString(tilde(file, home)) + ')'; }
function clearWorkspaceCode(includeHidden) {
  return includeHidden ? 'rm(list = ls(all.names = TRUE))' : 'rm(list = ls())';
}
function quitCode(save) { return 'q(save = "' + (save ? 'yes' : 'no') + '")'; }

/** Console header text: "R 4.6.2 · ~/demo/". */
function consoleTitle(version, wd, home, max) {
  let d = tilde(wd, home);
  if (max && d.length > max) {
    // keep the last folders: "…/thesis/analysis"
    const parts = d.split('/').filter(Boolean);
    let t = parts.pop() || d;
    while (parts.length && t.length + parts[parts.length - 1].length + 3 <= max) { t = parts.pop() + '/' + t; }
    d = '…/' + t;
  }
  return 'R' + (version ? ' ' + version : '') + ' · ' + (d.endsWith('/') ? d : d + '/');
}

/** "Terminal 1", "Terminal 2", ...: the lowest number not used by the given terminal names. */
function nextTerminalName(names) {
  const used = new Set();
  for (const n of names) {
    const m = /^Terminal (\d+)$/.exec(n || '');
    if (m) { used.add(Number(m[1])); }
  }
  let i = 1;
  while (used.has(i)) { i++; }
  return 'Terminal ' + i;
}

/** Name of a background job terminal. */
function jobName(file) { return 'Background Job: ' + path.basename(file); }

/**
 * Command line of a background job. Without copying, Rscript runs the file itself; with copying, a wrapper
 * sources it in a fresh environment and saves that environment to resultFile for the console to load.
 * Returns { args, wrapper } where wrapper is the R code of the wrapper script (or null).
 */
function jobCommand(file, resultFile) {
  if (!resultFile) {
    return { args: ['--no-save', '--no-restore', file], wrapper: null };
  }
  const wrapper = [
    '.rsm_env <- new.env(parent = globalenv())',
    'source(commandArgs(TRUE)[1], local = .rsm_env, echo = FALSE)',
    'saveRDS(as.list(.rsm_env, all.names = TRUE), commandArgs(TRUE)[2])',
    '',
  ].join('\n');
  return { args: ['--no-save', '--no-restore', '@WRAPPER@', file, resultFile], wrapper };
}

/** Pseudoterminal text: lone \n -> \r\n. */
function crlf(s) { return String(s).replace(/\r?\n/g, '\r\n'); }

/** "1 job" / "3 jobs". */
function jobsLabel(n) { return n + (n === 1 ? ' job' : ' jobs'); }

/** Completion message text for a finished job. */
function jobResultMessage(name, code, signal, stopped) {
  if (stopped) { return name + ' was stopped'; }
  if (code === 0) { return name + ' completed'; }
  if (signal) { return name + ' was killed (' + signal + ')'; }
  return name + ' failed with exit status ' + code;
}

module.exports = {
  rString, tilde, setwdCode, loadCode, saveCode, clearWorkspaceCode, quitCode, consoleTitle,
  nextTerminalName, jobName, jobCommand, crlf, jobsLabel, jobResultMessage,
};
