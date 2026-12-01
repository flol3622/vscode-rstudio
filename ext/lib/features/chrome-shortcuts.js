'use strict';
// Keyboard Shortcut Quick Reference (RStudio: Option+Shift+K), a webview like RStudio's overlay.
// The rows come from a curated table (RStudio's own action names and Mac shortcuts, in RStudio's categories),
// checked at runtime against the real bindings: the user's keybindings.json (the profile's) and the keybindings
// that the installed extensions contribute. A shortcut that is bound is shown as bound; a RStudio shortcut that
// has no binding in this profile is dimmed.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fmtKey } = require('./chrome');

// category | action | RStudio keys (VS Code syntax, alternatives separated by " ; ") | commands that implement it | flag
// flag: d = same key is a VS Code default (nothing to bind), x = no equivalent in this profile
const TABLE = `
Console|Move cursor to Console|ctrl+2|rstudio.focusConsole,rstudio.console.focus|
Console|Clear console|ctrl+l|rstudio.clearConsole|
Console|Move cursor to beginning of line|cmd+left|-|d
Console|Move cursor to end of line|cmd+right|-|d
Console|Navigate command history|up ; down|-|d
Console|Popup command history|cmd+up|-|x
Console|Interrupt currently executing command|escape|rstudio.session.interrupt,workbench.action.terminal.sendSequence|x
Console|Change working directory|ctrl+shift+h|rstudio.session.chooseDirectory|x
Source|Undo|cmd+z|undo|d
Source|Redo|cmd+shift+z|redo|d
Source|Cut|cmd+x|-|d
Source|Copy|cmd+c|-|d
Source|Paste|cmd+v|-|d
Source|Paste with indentation|cmd+shift+v|-|x
Source|Select all|cmd+a|-|d
Source|Insert assignment operator|alt+-|rstudio.insertAssign|
Source|Insert pipe operator|cmd+shift+m|rstudio.insertPipe|
Source|Comment/uncomment lines|cmd+shift+c|rstudio.editor.commentUncomment,editor.action.commentLine|
Source|Reindent lines|cmd+i|rstudio.editor.reindent,editor.action.reindentselectedlines|
Source|Reformat selection|cmd+shift+a|rstudio.editor.reformatSelection,editor.action.formatSelection,editor.action.formatDocument|
Source|Reflow comment|ctrl+shift+/|rstudio.editor.reflowComment|x
Source|Insert code chunk|cmd+alt+i|rstudio.insertChunk|
Source|Insert section|cmd+shift+r|rstudio.insertSection|
Source|Delete line|cmd+d|editor.action.deleteLines|
Source|Copy lines up/down|cmd+alt+up ; cmd+alt+down|editor.action.copyLinesUpAction,editor.action.copyLinesDownAction|
Source|Move lines up/down|alt+up ; alt+down|editor.action.moveLinesUpAction,editor.action.moveLinesDownAction|d
Source|Add cursor above/below|ctrl+alt+up ; ctrl+alt+down|editor.action.insertCursorAbove,editor.action.insertCursorBelow|
Source|Expand/shrink selection|cmd+alt+shift+up ; cmd+alt+shift+down|editor.action.smartSelect.expand,editor.action.smartSelect.shrink|
Source|Jump to matching brace/paren|ctrl+p|editor.action.jumpToBracket|
Source|Select to matching brace/paren|ctrl+shift+e|editor.action.selectToBracket|
Source|Collapse/expand fold|cmd+alt+l ; cmd+alt+shift+l|editor.fold,editor.unfold|
Source|Collapse/expand all folds|cmd+alt+o ; cmd+alt+shift+o|editor.foldAll,editor.unfoldAll|
Source|Rename in scope|cmd+alt+shift+m|rstudio.editor.renameInScope,editor.action.changeAll|
Source|Extract function|cmd+alt+x|rstudio.editor.extractFunction|x
Source|Extract variable|cmd+alt+v|rstudio.editor.extractVariable|x
Source|Insert Roxygen skeleton|cmd+alt+shift+r|rstudio.editor.insertRoxygenSkeleton|x
Source|Show help for function at cursor|f1|rstudio.help.atCursor|
Source|Go to function definition|f2|editor.action.revealDefinition|
Source|Find usages|cmd+alt+u|editor.action.goToReferences|
Source|Find|cmd+f|-|d
Source|Find next / previous|cmd+g ; cmd+shift+g|-|d
Source|Use selection for find|cmd+e|-|d
Source|Replace and find|cmd+shift+j|editor.action.replaceOne|
Source|Find in files|cmd+shift+f|-|d
Source|Trigger code completion|ctrl+space|-|d
Source|Check spelling|f7|-|x
Source Navigation|Go to file/function|ctrl+.|rstudio.editor.goToFileFunction,workbench.action.quickOpen|
Source Navigation|Go to line|cmd+alt+shift+g|workbench.action.gotoLine|
Source Navigation|Jump to function in file|cmd+alt+shift+j|rstudio.editor.jumpTo,workbench.action.gotoSymbol|
Source Navigation|Show document outline|cmd+shift+o|rstudio.editor.showOutline,outline.focus|
Source Navigation|Switch to tab|ctrl+shift+.|workbench.action.showAllEditors|
Source Navigation|Previous/next tab|ctrl+alt+left ; ctrl+alt+right|workbench.action.previousEditor,workbench.action.nextEditor|
Source Navigation|First/last tab|ctrl+alt+shift+left ; ctrl+alt+shift+right|workbench.action.firstEditorInGroup,workbench.action.lastEditorInGroup|
Source Navigation|Navigate back/forward|cmd+f9 ; cmd+f10|workbench.action.navigateBack,workbench.action.navigateForward|
Source Navigation|Go to next/previous chunk|cmd+pagedown ; cmd+pageup|rstudio.editor.goToNextSection,rstudio.editor.goToPreviousSection,r.goToNextChunk,r.goToPreviousChunk,quarto.goToNextCell,quarto.goToPreviousCell|
Source Navigation|Next/previous change|cmd+alt+pagedown ; cmd+alt+pageup|workbench.action.editor.nextChange,workbench.action.editor.previousChange|
Source Navigation|Close source tab|cmd+w|-|d
Source Navigation|Close all tabs|cmd+shift+w|workbench.action.closeAllEditors|
Source Navigation|Close all other tabs|cmd+alt+shift+w|workbench.action.closeOtherEditors|
Execute|Run current line/selection|cmd+enter|rstudio.editor.run,r.runSelection,quarto.runCurrent|
Execute|Run current line/selection (keep cursor)|alt+enter|rstudio.editor.runRetainCursor,r.runSelectionRetainCursor|
Execute|Re-run previous execution|cmd+alt+p|rstudio.editor.rerunPrevious|x
Execute|Source with echo|cmd+shift+enter|rstudio.editor.sourceWithEcho,r.runSourcewithEcho|
Execute|Source file|cmd+shift+s|rstudio.editor.source,r.runSource|
Execute|Run all|cmd+alt+r|rstudio.editor.runAll,r.runAllChunks,quarto.runAllCells,r.runSourcewithEcho|
Execute|Run from start to current line|cmd+alt+b|rstudio.editor.runFromBeginningToLine,rstudio.runFromStart|
Execute|Run from current line to end|cmd+alt+e|rstudio.editor.runFromLineToEnd,rstudio.runToEnd|
Execute|Run current function definition|cmd+alt+f|rstudio.editor.runFunction|x
Execute|Run current section|cmd+alt+t|rstudio.editor.runSection|x
Execute|Run current chunk|cmd+alt+c|rstudio.editor.runCurrentChunk,r.runCurrentChunk,quarto.runCurrentCell|
Execute|Run next chunk|cmd+alt+n|rstudio.editor.runNextChunk,r.runNextChunk,quarto.runNextCell|
Execute|Run all chunks above|cmd+alt+shift+p|rstudio.editor.runChunksAbove,r.runAboveChunks,quarto.runCellsAbove|
Execute|Send selection to terminal|cmd+alt+enter|workbench.action.terminal.runSelectedText|
Debug|Toggle breakpoint|shift+f9|editor.debug.action.toggleBreakpoint|
Debug|Execute next line|f10|workbench.action.debug.stepOver|d
Debug|Step into function|shift+f4|workbench.action.debug.stepInto|
Debug|Finish function/loop|shift+f7|workbench.action.debug.stepOut|
Debug|Continue|shift+f5|workbench.action.debug.continue|
Debug|Stop debugging|shift+f8|workbench.action.debug.stop|
Plots|Previous plot|cmd+alt+f11|rstudio.plots.prev,r.plot.prevPlot|
Plots|Next plot|cmd+alt+f12|rstudio.plots.next,r.plot.nextPlot|
Files|New R script|cmd+shift+n|workbench.action.files.newUntitledFile,rstudio.newFile,rstudio.newDocument|
Files|Open file|cmd+o|-|d
Files|Save|cmd+s|-|d
Files|Save all|cmd+alt+s|-|d
Build|Build all / install package and restart|cmd+shift+b|rstudio.build.buildAll,r.install,rstudio.build.install|
Build|Load all|cmd+shift+l|r.loadAll,rstudio.build.loadAll|
Build|Test package|cmd+shift+t|r.test,rstudio.build.test|
Build|Check package|cmd+shift+e|r.check,rstudio.build.check|
Build|Document package|cmd+shift+d|r.document,rstudio.build.document|
Build|Knit / render document|cmd+shift+k|rstudio.editor.knit,r.knitRmd,quarto.preview|
Git/SVN|Diff selected file|ctrl+alt+d|rstudio.git.diffActive|x
Git/SVN|Commit changes|ctrl+alt+m|rstudio.git.commit|x
Git/SVN|Show version control pane|cmd+f1|workbench.view.scm|
Session|Restart R|cmd+shift+0|rstudio.restartR|
Session|New terminal|alt+shift+r|workbench.action.terminal.new,rstudio.session.newTerminal|
Session|Move focus to terminal|alt+shift+m|workbench.action.terminal.focus|
Panes|Move focus to Source|ctrl+1|rstudio.focusSource|
Panes|Move focus to Console|ctrl+2|rstudio.focusConsole,rstudio.console.focus|
Panes|Show Help|ctrl+3|rstudio.show.help,rstudio.panes.show|
Panes|Show History|ctrl+4|rstudio.show.history,rstudio.panes.show|
Panes|Show Files|ctrl+5|rstudio.show.files,rstudio.panes.show|
Panes|Show Plots|ctrl+6|rstudio.show.plots,rstudio.panes.show|
Panes|Show Packages|ctrl+7|rstudio.show.packages,rstudio.panes.show|
Panes|Show Environment|ctrl+8|rstudio.show.environment,rstudio.panes.show|
Panes|Show Viewer|ctrl+9|rstudio.show.viewer,rstudio.panes.show|
Panes|Zoom Source|ctrl+shift+1|workbench.action.maximizeEditorHideSidebar|
Panes|Zoom Console|ctrl+shift+2|runCommands|
Panes|Zoom pane (Help ... Viewer)|ctrl+shift+3 - 9|rstudio.panes.show|
Panes|Show all panes|ctrl+shift+0|rstudio.resetLayout|
Other|Keyboard shortcut quick reference|alt+shift+k|rstudio.shortcutsHelp|
Other|Command palette|cmd+shift+p|workbench.action.showCommands|d
Other|Preferences (Global Options)|cmd+,|rstudio.globalOptions|d
Other|Toggle full screen|ctrl+cmd+f|-|d
Other|Zoom in / out / actual size|cmd+= ; cmd+- ; cmd+0|-|d
Other|Focus next/previous pane|f6 ; shift+f6|-|d
`;

const CATEGORIES = ['Console', 'Source', 'Source Navigation', 'Execute', 'Debug', 'Plots', 'Files', 'Build', 'Git/SVN', 'Session', 'Panes', 'Other'];

function parseJsonc(text) {
  // Strip // and /* */ comments outside strings, and trailing commas.
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') { j += text[j] === '\\' ? 2 : 1; }
      out += text.slice(i, j + 1); i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') { i++; }
    } else if (c === '/' && text[i + 1] === '*') {
      const j = text.indexOf('*/', i + 2); i = j < 0 ? text.length : j + 2;
    } else { out += c; i++; }
  }
  return JSON.parse(out.replace(/,(\s*[\]}])/g, '$1'));
}

/** Every keybinding the profile and the extensions define: [{ key, command }] (removals "-command" dropped). */
function collectBindings(context) {
  const list = [];
  const add = (arr) => {
    for (const b of Array.isArray(arr) ? arr : []) {
      if (b && b.key && b.command && !String(b.command).startsWith('-')) { list.push({ key: b.mac || b.key, command: b.command }); }
    }
  };
  // The user keybindings.json of the active profile is <User>[/profiles/<id>]/keybindings.json: find it from
  // the extension's globalStorage folder; fall back to the profile folder next to the extension (development).
  const candidates = [];
  try {
    let p = context.globalStorageUri.fsPath;
    for (let n = 0; n < 6; n++) {
      if (path.basename(p) === 'globalStorage') { candidates.push(path.join(path.dirname(p), 'keybindings.json')); break; }
      p = path.dirname(p);
    }
  } catch (e) { /* no globalStorage */ }
  candidates.push(path.join(context.extensionPath, '..', 'profile', 'keybindings.json'));
  for (const f of candidates) {
    try { add(parseJsonc(fs.readFileSync(f, 'utf8'))); break; } catch (e) { /* try the next one */ }
  }
  for (const ext of vscode.extensions.all) {
    try {
      const kb = ext.packageJSON && ext.packageJSON.contributes && ext.packageJSON.contributes.keybindings;
      add(kb);
    } catch (e) { /* ignore */ }
  }
  return list;
}

/** Rows grouped by category: [{ name, rows: [{ action, keys: [string], state: 'bound'|'default'|'none' }] }] */
function buildReference(context) {
  const bound = new Set(collectBindings(context).map((b) => b.command));
  const cats = new Map(CATEGORIES.map((c) => [c, []]));
  for (const line of TABLE.split('\n')) {
    if (!line.trim()) { continue; }
    const [cat, action, keyStr, cmdStr, flag] = line.split('|');
    const cmds = cmdStr === '-' ? [] : cmdStr.split(',');
    // bound in this profile / by an extension > same key as the VS Code default > no equivalent
    const state = cmds.some((c) => bound.has(c)) ? 'bound' : flag === 'd' ? 'default' : 'none';
    if (!cats.has(cat)) { cats.set(cat, []); }
    cats.get(cat).push({ action, keys: keyStr.split(' ; ').map((k) => k.trim()), state });
  }
  return [...cats.entries()].filter(([, r]) => r.length).map(([name, rows]) => ({ name, rows }));
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtRow = (keys) => keys.map((k) => {
  const m = /^(ctrl\+shift\+)(\d) - (\d)$/.exec(k);
  return m ? fmtKey('ctrl+shift+' + m[2]) + ' … ' + m[3] : fmtKey(k);
}).join('  /  ');

function renderHtml(webview, media, groups) {
  const nonce = crypto.randomBytes(16).toString('hex');
  const csp = `default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; img-src ${webview.cspSource};`;
  const body = groups.map((g) => `<section class="cat"><h2>${esc(g.name)}</h2><table>${g.rows.map((r) =>
    `<tr class="${r.state}"${r.state === 'none' ? ' title="Not bound in this profile (no equivalent command)"' : ''}><td class="act">${esc(r.action)}</td><td class="key">${esc(fmtRow(r.keys))}</td></tr>`).join('')}</table></section>`).join('');
  const css = webview.asWebviewUri(vscode.Uri.joinPath(media, 'shortcuts.css'));
  const js = webview.asWebviewUri(vscode.Uri.joinPath(media, 'shortcuts.js'));
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${css}"><title>Keyboard Shortcut Quick Reference</title></head><body tabindex="-1"><div id="sheet"><header><h1>Keyboard Shortcut Quick Reference</h1><span class="hint">Esc or click outside to close</span></header><main>${body}</main><footer>Dimmed shortcuts exist in RStudio but have no equivalent in this profile.</footer></div><script nonce="${nonce}" src="${js}"></script></body></html>`;
}

function activate(context) {
  let panel;
  const show = () => {
    if (panel) { panel.reveal(vscode.ViewColumn.Active); return; }
    const media = vscode.Uri.joinPath(context.extensionUri, 'media', 'dialogs', 'shortcuts');
    panel = vscode.window.createWebviewPanel('rstudio.shortcuts', 'Keyboard Shortcut Quick Reference', vscode.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [media], retainContextWhenHidden: false });
    panel.webview.html = renderHtml(panel.webview, media, buildReference(context));
    panel.webview.onDidReceiveMessage((m) => { if (m && m.type === 'close' && panel) { panel.dispose(); } });
    panel.onDidDispose(() => { panel = undefined; });
  };
  context.subscriptions.push(vscode.commands.registerCommand('rstudio.shortcutsHelp', () => {
    try { show(); } catch (err) {
      console.warn('[rstudio-mode] rstudio.shortcutsHelp: ' + (err && err.message ? err.message : err));
      return vscode.commands.executeCommand('workbench.action.openGlobalKeybindings');
    }
    return undefined;
  }));
  context.subscriptions.push({ dispose: () => { if (panel) { panel.dispose(); } } });
}

module.exports = { activate, buildReference, parseJsonc, TABLE };
