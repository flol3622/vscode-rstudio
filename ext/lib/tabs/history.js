'use strict';
// History tab (extension side): reads the history file written by the R session (one backslash-escaped
// entry per line), feeds the webview and implements To Console / To Source / load / save / remove / clear.

const vscode = require('vscode');
const fs = require('fs');

const MAX_ENTRIES = 5000;

const unescapeLine = (s) => s.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
const escapeEntry = (s) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');

function readEntries(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return []; }
  return text.split('\n').filter((l) => l.length > 0).slice(-MAX_ENTRIES).map(unescapeLine);
}

function writeEntries(file, entries) {
  fs.writeFileSync(file, entries.map((e) => escapeEntry(e) + '\n').join(''));
}

function activate(ctx) {
  const file = ctx.shared && ctx.shared.historyFile;
  let sig = '';

  function post(force) {
    if (!file) { ctx.post('entries', { entries: [] }); return; }
    const entries = readEntries(file);
    const s = entries.length + ':' + (entries[entries.length - 1] || '');
    if (!force && s === sig) { return; }
    sig = s;
    ctx.post('entries', { entries });
  }

  /** Keep the file small like lib/history.js trimFile. */
  function trim() {
    try {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      if (lines.length > MAX_ENTRIES + 500) { fs.writeFileSync(file, lines.slice(-MAX_ENTRIES).join('\n')); }
    } catch (_) { /* no file */ }
  }

  if (file) {
    trim();
    const onChange = () => { try { post(false); } catch (_) { /* ignore */ } };
    fs.watchFile(file, { interval: 700 }, onChange);
    ctx.context.subscriptions.push({ dispose: () => fs.unwatchFile(file, onChange) });
  }
  ctx.onReady(() => post(true));

  const clean = (m) => (m && Array.isArray(m.entries) ? m.entries.filter((e) => typeof e === 'string' && e.length) : []);

  ctx.on('toConsole', (m) => {
    const t = clean(m);
    if (t.length) { return ctx.sendToConsole(t.join('\n'), false, true); }
  });

  ctx.on('toSource', async (m) => {
    const t = clean(m);
    if (!t.length) { return; }
    const text = t.join('\n') + '\n';
    let editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.scheme === 'output') { editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme !== 'output'); }
    if (!editor) {
      const doc = await vscode.workspace.openTextDocument({ language: 'r', content: text });
      await vscode.window.showTextDocument(doc);
      return;
    }
    await editor.edit((eb) => eb.insert(editor.selection.active, text));
    await vscode.window.showTextDocument(editor.document, editor.viewColumn);
  });

  ctx.on('remove', async (m) => {
    // Remove by index (the webview shows the same list); verify the text to avoid removing a shifted entry.
    if (!file || !m || !Array.isArray(m.items) || !m.items.length) { return; }
    const ok = await ctx.confirm('Are you sure you want to remove the selected history entries?', 'Remove');
    if (ok !== 'Remove') { return; }
    const entries = readEntries(file);
    const offset = entries.length - (m.total || entries.length); // entries appended since the webview's list
    const drop = new Set();
    for (const it of m.items) {
      const i = it.index + offset;
      if (entries[i] === it.text) { drop.add(i); }
    }
    writeEntries(file, entries.filter((_, i) => !drop.has(i)));
    post(true);
  });

  ctx.on('clear', async () => {
    if (!file) { return; }
    const ok = await ctx.confirm('Are you sure you want to clear all history entries?', 'Yes');
    if (ok !== 'Yes') { return; }
    fs.writeFileSync(file, '');
    post(true);
  });

  ctx.on('load', async () => {
    if (!file) { return; }
    const uris = await vscode.window.showOpenDialog({
      canSelectMany: false, title: 'Load History',
      filters: { 'History files': ['Rhistory', 'txt', 'R'], 'All files': ['*'] },
    });
    if (!uris || !uris[0]) { return; }
    const text = Buffer.from(await vscode.workspace.fs.readFile(uris[0])).toString('utf8');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length);
    if (lines.length) {
      fs.appendFileSync(file, lines.map((l) => escapeEntry(l) + '\n').join(''));
      post(true);
    }
  });

  ctx.on('save', async () => {
    if (!file) { return; }
    const wd = ctx.rState() && ctx.rState().wd;
    const folder = wd ? vscode.Uri.file(wd) : (vscode.workspace.workspaceFolders || [{}])[0].uri;
    const uri = await vscode.window.showSaveDialog({
      defaultUri: folder ? vscode.Uri.joinPath(folder, '.Rhistory') : undefined, title: 'Save History',
      filters: { 'History files': ['Rhistory', 'txt'], 'All files': ['*'] },
    });
    if (!uri) { return; }
    const text = readEntries(file).join('\n') + '\n';
    await vscode.workspace.fs.writeFile(uri, Buffer.from(text, 'utf8'));
  });
}

module.exports = { activate, escapeEntry, unescapeLine };
