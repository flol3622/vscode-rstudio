'use strict';
// RStudio's History pane: a flat list of the commands run in the R console.
// The R side (R/rstudio-site.R) appends one escaped line per top-level call to a file;
// this view watches that file.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const MAX_FILE_LINES = 5000;
const MAX_SHOWN = 2000;

function unescapeLine(s) {
  return s.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
}

function readEntries(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (_) {
    return [];
  }
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.slice(-MAX_SHOWN).filter((l) => l.length > 0).map(unescapeLine);
}

function trimFile(file) {
  try {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    if (lines.length > MAX_FILE_LINES + 500) {
      fs.writeFileSync(file, lines.slice(-MAX_FILE_LINES).join('\n'));
    }
  } catch (_) { /* no file yet */ }
}

/** Where this window's history lives (per workspace, or global without a folder). */
function historyFile(context) {
  try {
    const dir = (context.storageUri || context.globalStorageUri).fsPath;
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, context.storageUri ? 'history.txt' : 'history-nofolder.txt');
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, '');
    }
    trimFile(file);
    return file;
  } catch (_) {
    return undefined;
  }
}

module.exports = { historyFile, readEntries, unescapeLine };
