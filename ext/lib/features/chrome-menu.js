'use strict';
// RStudio's menu bar as a two-level quick pick ("rstudio.menu"). macOS menus cannot be extended by an
// extension, so the menu bar is opened from the ☰ status bar item (leftmost) or from the command palette.
// Every entry maps an RStudio menu item to the first command that really exists at runtime
// (vscode.commands.getCommands), so commands registered by other features show up without any change here.
// Entries without an existing command are left out; empty submenus and menus are dropped.

const vscode = require('vscode');
const { fmtKey, commandSet, NEW_DOCS } = require('./chrome');

const SEP = '-';
const exec = (c, ...a) => vscode.commands.executeCommand(c, ...a);

// [label, RStudio shortcut (VS Code key syntax) or '', command | [candidate commands], args...]  /  SEP  /  { label, sub: [...] }
const it = (label, keys, cmd, ...args) => ({ label, keys, cmd, args });
const sm = (label, sub) => ({ label, sub });

const newFileSub = () => [
  it('New File…', '', 'rstudio.newFile'),
  // rstudio.newFile (wizards) opens RStudio's dialogs for R Markdown… / Quarto Document…
  ...NEW_DOCS.map((d) => it(d.label, d.id === 'r' ? 'cmd+shift+n' : '', ['rstudio.newFile', 'rstudio.newDocument'], d.id === 'r' ? 'rscript' : d.id)),
  it('Quarto Presentation…', '', 'quarto.newPresentation'),
  it('Quarto Notebook…', '', 'quarto.newNotebook'),
];

const zoom = (label, keys, tab) => it(label, keys, 'rstudio.panes.show', { tab, zoom: true });

const MENUS = [
  ['File', () => [
    sm('New File', newFileSub()),
    it('New Project…', '', 'rstudio.newProject'),
    it('New Quarto Project…', '', ['quarto.fileCreateProject', 'quarto.createProject']),
    SEP,
    it('Open File…', 'cmd+o', 'workbench.action.files.openFile'),
    it('Open File from Web URL…', '', 'rstudio.openFromUrl'),
    it('Recent Files…', '', 'workbench.action.openRecent'),
    it('Open Project…', '', ['rstudio.openProject', 'workbench.action.files.openFolder']),
    it('Open Project in New Session…', '', ['rstudio.openProjectNewSession', 'workbench.action.newWindow']),
    it('Recent Projects', '', 'rstudio.projectMenu'),
    SEP,
    sm('Import Dataset', [
      it('From Text (base)…', '', 'rstudio.importDataset', { kind: 'base' }),
      it('From Text (readr)…', '', 'rstudio.importDataset', { kind: 'readr' }),
      it('From Excel…', '', 'rstudio.importDataset', { kind: 'excel' }),
      it('From SPSS…', '', 'rstudio.importDataset', { kind: 'spss' }),
      it('From SAS…', '', 'rstudio.importDataset', { kind: 'sas' }),
      it('From Stata…', '', 'rstudio.importDataset', { kind: 'stata' }),
    ]),
    it('Import Dataset…', '', 'rstudio.importDataset'),
    SEP,
    it('Save', 'cmd+s', 'workbench.action.files.save'),
    it('Save As…', '', 'workbench.action.files.saveAs'),
    it('Rename…', '', 'rstudio.renameFile'),
    it('Save with Encoding…', '', 'workbench.action.files.saveWithEncoding'),
    it('Save All', 'cmd+alt+s', 'workbench.action.files.saveAll'),
    it('Revert File', '', 'workbench.action.files.revert'),
    SEP,
    it('Print…', '', 'rstudio.print'),
    SEP,
    it('Close', 'cmd+w', 'workbench.action.closeActiveEditor'),
    it('Close All', 'cmd+shift+w', 'workbench.action.closeAllEditors'),
    it('Close All Except Current', 'cmd+alt+shift+w', 'workbench.action.closeOtherEditors'),
    SEP,
    it('Quit Session…', '', 'rstudio.session.quit'),
  ]],
  ['Edit', () => [
    it('Undo', 'cmd+z', 'undo'),
    it('Redo', 'cmd+shift+z', 'redo'),
    SEP,
    it('Cut', 'cmd+x', 'editor.action.clipboardCutAction'),
    it('Copy', 'cmd+c', 'editor.action.clipboardCopyAction'),
    it('Paste', 'cmd+v', 'editor.action.clipboardPasteAction'),
    it('Paste with Indentation', 'cmd+shift+v', 'rstudio.pasteWithIndent'),
    it('Select All', 'cmd+a', 'editor.action.selectAll'),
    SEP,
    it('Find…', 'cmd+f', 'actions.find'),
    it('Find Next', 'cmd+g', 'editor.action.nextMatchFindAction'),
    it('Find Previous', 'cmd+shift+g', 'editor.action.previousMatchFindAction'),
    it('Use Selection for Find', 'cmd+e', 'actions.findWithSelection'),
    it('Replace and Find', 'cmd+shift+j', 'editor.action.replaceOne'),
    it('Find in Files…', 'cmd+shift+f', 'workbench.action.findInFiles'),
    SEP,
    sm('Folding', [
      it('Collapse', 'cmd+alt+l', 'editor.fold'),
      it('Expand', 'cmd+alt+shift+l', 'editor.unfold'),
      it('Collapse All', 'cmd+alt+o', 'editor.foldAll'),
      it('Expand All', 'cmd+alt+shift+o', 'editor.unfoldAll'),
    ]),
    SEP,
    it('Check Spelling…', 'f7', ['rstudio.checkSpelling', 'cSpell.goToNextSpellingIssue']),
    it('Clear Console', 'ctrl+l', 'rstudio.clearConsole'),
  ]],
  ['Code', () => [
    it('Insert Chunk', 'cmd+alt+i', 'rstudio.insertChunk'),
    it('Insert Section…', 'cmd+shift+r', 'rstudio.insertSection'),
    it('Insert Assignment Operator (<-)', 'alt+-', 'rstudio.insertAssign'),
    it('Insert Pipe Operator', 'cmd+shift+m', 'rstudio.insertPipe'),
    it('Insert Roxygen Skeleton', 'cmd+alt+shift+r', 'rstudio.editor.insertRoxygenSkeleton'),
    SEP,
    it('Toggle Comment', 'cmd+shift+c', 'editor.action.commentLine'),
    it('Reindent Lines', 'cmd+i', 'editor.action.reindentselectedlines'),
    it('Reformat Code', 'cmd+shift+a', ['rstudio.editor.reformatSelection', 'editor.action.formatSelection']),
    it('Reflow Comment', 'ctrl+shift+/', ['rstudio.editor.reflowComment', 'quarto.reflowCommentInCell']),
    it('Rename in Scope', 'cmd+alt+shift+m', ['rstudio.editor.renameInScope', 'editor.action.changeAll']),
    it('Extract Function', 'cmd+alt+x', 'rstudio.editor.extractFunction'),
    it('Extract Variable', 'cmd+alt+v', 'rstudio.editor.extractVariable'),
    SEP,
    sm('Jump To', [
      it('Go to File/Function…', 'ctrl+.', ['rstudio.editor.goToFileFunction', 'workbench.action.quickOpen']),
      it('Go to Line…', 'cmd+alt+shift+g', 'workbench.action.gotoLine'),
      it('Jump To…', 'cmd+alt+shift+j', ['rstudio.editor.jumpTo', 'workbench.action.gotoSymbol']),
      it('Go to Function Definition', 'f2', 'editor.action.revealDefinition'),
      it('Find Usages', 'cmd+alt+u', 'editor.action.goToReferences'),
      it('Show Document Outline', 'cmd+shift+o', ['rstudio.editor.showOutline', 'outline.focus']),
      it('Next Chunk', 'cmd+pagedown', ['r.goToNextChunk', 'quarto.goToNextCell']),
      it('Previous Chunk', 'cmd+pageup', ['r.goToPreviousChunk', 'quarto.goToPreviousCell']),
    ]),
    sm('Tabs', [
      it('Switch to Tab…', 'ctrl+shift+.', 'workbench.action.showAllEditors'),
      it('Previous Tab', 'ctrl+alt+left', 'workbench.action.previousEditor'),
      it('Next Tab', 'ctrl+alt+right', 'workbench.action.nextEditor'),
      it('First Tab', 'ctrl+alt+shift+left', 'workbench.action.firstEditorInGroup'),
      it('Last Tab', 'ctrl+alt+shift+right', 'workbench.action.lastEditorInGroup'),
      it('Go Back', 'cmd+f9', 'workbench.action.navigateBack'),
      it('Go Forward', 'cmd+f10', 'workbench.action.navigateForward'),
    ]),
    sm('Multiple Cursors', [
      it('Add Cursor Above', 'ctrl+alt+up', 'editor.action.insertCursorAbove'),
      it('Add Cursor Below', 'ctrl+alt+down', 'editor.action.insertCursorBelow'),
      it('Expand Selection', 'cmd+alt+shift+up', 'editor.action.smartSelect.expand'),
      it('Shrink Selection', 'cmd+alt+shift+down', 'editor.action.smartSelect.shrink'),
      it('Delete Line', 'cmd+d', 'editor.action.deleteLines'),
      it('Move Lines Up', 'alt+up', 'editor.action.moveLinesUpAction'),
      it('Move Lines Down', 'alt+down', 'editor.action.moveLinesDownAction'),
      it('Copy Lines Up', 'cmd+alt+up', 'editor.action.copyLinesUpAction'),
      it('Copy Lines Down', 'cmd+alt+down', 'editor.action.copyLinesDownAction'),
    ]),
    SEP,
    sm('Run Region', [
      it('Run Selected Line(s)', 'cmd+enter', ['rstudio.editor.run', 'r.runSelection']),
      it('Re-Run Previous', 'cmd+alt+p', 'rstudio.editor.rerunPrevious'),
      it('Run From Start to Current Line', 'cmd+alt+b', ['rstudio.editor.runFromBeginningToLine', 'rstudio.runFromStart']),
      it('Run From Current Line to End', 'cmd+alt+e', ['rstudio.editor.runFromLineToEnd', 'rstudio.runToEnd']),
      it('Run Current Function Definition', 'cmd+alt+f', 'rstudio.editor.runFunction'),
      it('Run Current Section', 'cmd+alt+t', 'rstudio.editor.runSection'),
      it('Run Current Chunk', 'cmd+alt+c', ['rstudio.editor.runCurrentChunk', 'r.runCurrentChunk']),
      it('Run Next Chunk', 'cmd+alt+n', ['rstudio.editor.runNextChunk', 'r.runNextChunk']),
      it('Run Chunks Above', 'cmd+alt+shift+p', ['rstudio.editor.runChunksAbove', 'r.runAboveChunks']),
      it('Run Chunks Below', '', ['rstudio.editor.runChunksBelow', 'r.runBelowChunks']),
      it('Run All', 'cmd+alt+r', ['rstudio.editor.runAll', 'r.runAllChunks']),
    ]),
    it('Source', 'cmd+shift+s', ['rstudio.editor.source', 'r.runSource']),
    it('Source with Echo', 'cmd+shift+enter', ['rstudio.editor.sourceWithEcho', 'r.runSourcewithEcho']),
    it('Source as Background Job…', '', 'rstudio.session.sourceAsJob'),
    SEP,
    it('Knit Document', 'cmd+shift+k', ['rstudio.editor.knit', 'r.knitRmd']),
    it('Render Quarto Document', 'cmd+shift+k', 'rstudio.editor.render'),
    it('Edit Snippets…', '', 'workbench.action.openSnippets'),
  ]],
  ['View', () => [
    it('Move Focus to Source', 'ctrl+1', 'rstudio.focusSource'),
    it('Move Focus to Console', 'ctrl+2', 'rstudio.focusConsole'),
    SEP,
    it('Show Help', 'ctrl+3', 'rstudio.show.help'),
    it('Show History', 'ctrl+4', 'rstudio.show.history'),
    it('Show Files', 'ctrl+5', 'rstudio.show.files'),
    it('Show Plots', 'ctrl+6', 'rstudio.show.plots'),
    it('Show Packages', 'ctrl+7', 'rstudio.show.packages'),
    it('Show Environment', 'ctrl+8', 'rstudio.show.environment'),
    it('Show Viewer', 'ctrl+9', 'rstudio.show.viewer'),
    it('Show Connections', '', 'rstudio.show.connections'),
    it('Show Build', 'cmd+f2', 'rstudio.show.build'),
    it('Show Git', 'cmd+f1', ['rstudio.show.git', 'workbench.view.scm']),
    SEP,
    sm('Zoom Panes', [
      it('Zoom Source', 'ctrl+shift+1', 'workbench.action.maximizeEditorHideSidebar'),
      it('Zoom Console', 'ctrl+shift+2', 'runCommands', { commands: ['rstudio.focusConsole', 'workbench.action.toggleMaximizedPanel'] }),
      zoom('Zoom Help', 'ctrl+shift+3', 'help'),
      zoom('Zoom History', 'ctrl+shift+4', 'history'),
      zoom('Zoom Files', 'ctrl+shift+5', 'files'),
      zoom('Zoom Plots', 'ctrl+shift+6', 'plots'),
      zoom('Zoom Packages', 'ctrl+shift+7', 'packages'),
      zoom('Zoom Environment', 'ctrl+shift+8', 'environment'),
      zoom('Zoom Viewer', 'ctrl+shift+9', 'viewer'),
    ]),
    it('Show All Panes', 'ctrl+shift+0', 'rstudio.resetLayout'),
    it('Pane Layout…', '', 'rstudio.globalOptions', 'paneLayout'),
    SEP,
    it('Toggle Full Screen', 'ctrl+cmd+f', 'workbench.action.toggleFullScreen'),
    it('Zoom In', 'cmd+=', 'workbench.action.zoomIn'),
    it('Zoom Out', 'cmd+-', 'workbench.action.zoomOut'),
    it('Actual Size', 'cmd+0', 'workbench.action.zoomReset'),
    SEP,
    it('Show Source Control', '', 'workbench.view.scm'),
    it('Show Problems', '', 'workbench.actions.view.problems'),
    it('Show Output', '', 'workbench.action.output.toggleOutput'),
  ]],
  ['Plots', () => [
    it('Previous Plot', 'cmd+alt+f11', 'rstudio.plots.prev'),
    it('Next Plot', 'cmd+alt+f12', 'rstudio.plots.next'),
    SEP,
    it('Zoom Plot', '', 'rstudio.plots.zoom'),
    it('Save as Image…', '', 'rstudio.exportPlot', { kind: 'image' }),
    it('Save as PDF…', '', 'rstudio.exportPlot', { kind: 'pdf' }),
    it('Export Plot…', '', 'rstudio.plots.export'),
    it('Copy to Clipboard…', '', 'rstudio.exportPlot', { kind: 'clipboard' }),
    SEP,
    it('Remove Plot…', '', 'rstudio.plots.remove'),
    it('Clear All…', '', 'rstudio.plots.clearAll'),
  ]],
  ['Session', () => [
    it('New Session', '', 'rstudio.session.new'),
    it('Interrupt R', 'escape', 'rstudio.session.interrupt'),
    it('Restart R', 'cmd+shift+0', 'rstudio.restartR'),
    it('Terminate R…', '', 'rstudio.session.terminate'),
    it('Restart R and Clear Output', '', 'rstudio.session.restartClearOutput'),
    it('Restart R and Run All Chunks', '', 'rstudio.session.restartRunAllChunks'),
    SEP,
    sm('Set Working Directory', [
      it('To Source File Location', '', 'rstudio.session.setWdToSource'),
      it('To Files Pane Location', '', 'rstudio.session.setWdToFilesPane'),
      it('Choose Directory…', 'ctrl+shift+h', 'rstudio.session.chooseDirectory'),
    ]),
    SEP,
    it('Load Workspace…', '', 'rstudio.session.loadWorkspace'),
    it('Save Workspace As…', '', 'rstudio.session.saveWorkspaceAs'),
    it('Clear Workspace…', '', 'rstudio.session.clearWorkspace'),
    SEP,
    it('Show Background Jobs', '', 'rstudio.session.showJobs'),
    it('Stop All Background Jobs', '', 'rstudio.session.stopAllJobs'),
    it('New Terminal', 'alt+shift+r', ['rstudio.session.newTerminal', 'workbench.action.terminal.new']),
    SEP,
    it('Quit Session…', '', 'rstudio.session.quit'),
  ]],
  ['Build', () => [
    it('Install Package', 'cmd+shift+b', ['rstudio.build.install', 'r.install']),
    it('Clean and Rebuild', '', 'rstudio.build.cleanRebuild'),
    it('Load All', 'cmd+shift+l', ['rstudio.build.loadAll', 'r.loadAll']),
    SEP,
    it('Test Package', 'cmd+shift+t', ['rstudio.build.test', 'r.test']),
    it('Check Package', 'cmd+shift+e', ['rstudio.build.check', 'r.check']),
    it('Document Package', 'cmd+shift+d', ['rstudio.build.document', 'r.document']),
    SEP,
    it('Build Source Package', '', ['rstudio.build.source', 'r.build']),
    it('Build Binary Package', '', ['rstudio.build.binary', 'r.buildBinary']),
    it('Build All', 'cmd+shift+b', 'rstudio.build.all'),
    SEP,
    it('Configure Build Tools…', '', 'rstudio.projectOptions', 'build'),
  ]],
  ['Debug', () => [
    it('Toggle Breakpoint', 'shift+f9', 'editor.debug.action.toggleBreakpoint'),
    it('Execute Next Line', 'f10', 'workbench.action.debug.stepOver'),
    it('Step Into Function', 'shift+f4', 'workbench.action.debug.stepInto'),
    it('Finish Function/Loop', 'shift+f7', 'workbench.action.debug.stepOut'),
    it('Continue', 'shift+f5', 'workbench.action.debug.continue'),
    it('Stop Debugging', 'shift+f8', 'workbench.action.debug.stop'),
    SEP,
    it('Debug Source with Breakpoints', '', 'rstudio.debug.sourceWithBreakpoints'),
    it('On Error: Message Only', '', 'rstudio.debug.onError.message'),
    it('On Error: Error Inspector', '', 'rstudio.debug.onError.inspector'),
    it('On Error: Break in Code', '', 'rstudio.debug.onError.break'),
    it('Debug Function (debugonce)', '', 'rstudio.debug.debugonce'),
    SEP,
    it('Clear All Breakpoints', '', 'workbench.debug.viewlet.action.removeAllBreakpoints'),
  ]],
  ['Profile', () => [
    it('Start Profiling', '', ['rstudio.profile.start', 'rstudio.profile.toggle']),
    it('Stop Profiling', '', ['rstudio.profile.stop', 'rstudio.profile.toggle']),
    SEP,
    it('Open Profile…', '', 'rstudio.profile.open'),
    it('Profile Selected Line(s)', 'cmd+alt+shift+p', 'rstudio.profile.selectedLines'),
  ]],
  ['Tools', () => [
    it('Install Packages…', '', ['rstudio.installPackages', 'r.helpPanel.installPackages']),
    it('Check for Package Updates…', '', ['rstudio.updatePackages', 'r.helpPanel.updateInstalledPackages']),
    SEP,
    it('Addins', '', 'rstudio.addins'),
    it('Browse Addins…', '', 'rstudio.addins.browse'),
    SEP,
    sm('Version Control', [
      it('Project Setup…', '', ['rstudio.git.setup', 'git.init']),
      it('Commit…', 'ctrl+alt+m', ['rstudio.git.commit', 'git.commit']),
      it('Pull Branches', '', ['rstudio.git.pull', 'git.pull']),
      it('Push Branch', '', ['rstudio.git.push', 'git.push']),
      it('Show Source Control', 'cmd+f1', 'workbench.view.scm'),
    ]),
    sm('Terminal', [
      it('New Terminal', 'alt+shift+r', 'workbench.action.terminal.new'),
      it('Move Focus to Terminal', 'alt+shift+m', 'workbench.action.terminal.focus'),
      it('Clear Terminal', '', 'workbench.action.terminal.clear'),
    ]),
    it('Shell…', '', 'workbench.action.terminal.new'),
    SEP,
    it('Command Palette…', 'cmd+shift+p', 'workbench.action.showCommands'),
    it('Modify Keyboard Shortcuts…', '', ['rstudio.modifyShortcuts', 'workbench.action.openGlobalKeybindings']),
    SEP,
    it('Project Options…', '', 'rstudio.projectOptions'),
    it('Global Options…', 'cmd+,', ['rstudio.globalOptions', 'workbench.action.openSettings']),
  ]],
  ['Help', () => [
    it('R Help', '', 'rstudio.help.rHelp'),
    it('Help on Selected Text', 'f1', 'rstudio.help.atCursor'),
    it('Search R Help…', 'ctrl+alt+f1', 'rstudio.help.search'),
    SEP,
    it('Keyboard Shortcuts Help', 'alt+shift+k', 'rstudio.shortcutsHelp'),
    it('Cheat Sheets', '', 'rstudio.help.cheatSheets'),
    it('RStudio Docs', '', 'rstudio.help.docs'),
    SEP,
    it('Show Command Palette', 'cmd+shift+p', 'workbench.action.showCommands'),
    it('Report an Issue…', '', 'workbench.action.openIssueReporter'),
    SEP,
    it('About RStudio Mode', '', 'rstudio.help.about'),
  ]],
];

/** Resolve one definition list against the registered commands: drops missing items, tidies separators. */
function resolve(defs, all) {
  const out = [];
  for (const d of defs) {
    if (d === SEP) { out.push(SEP); continue; }
    if (d.sub) {
      const sub = resolve(d.sub, all);
      if (sub.length) { out.push({ label: d.label, sub }); }
      continue;
    }
    const cands = Array.isArray(d.cmd) ? d.cmd : [d.cmd];
    const cmd = cands.find((c) => all.has(c));
    if (cmd) { out.push({ label: d.label, keys: d.keys, cmd, args: d.args }); }
  }
  const tidy = [];
  for (const x of out) {
    if (x === SEP && (!tidy.length || tidy[tidy.length - 1] === SEP)) { continue; }
    tidy.push(x);
  }
  while (tidy.length && tidy[tidy.length - 1] === SEP) { tidy.pop(); }
  return tidy;
}

/** The full resolved menu bar: [{ label, items }] (menus without any item are left out). */
async function buildMenus(all) {
  const set = all || await commandSet();
  return MENUS.map(([label, make]) => ({ label, items: resolve(make(), set) })).filter((m) => m.items.length);
}

const toQuickPick = (items) => items.map((x) => {
  if (x === SEP) { return { label: '', kind: vscode.QuickPickItemKind.Separator }; }
  if (x.sub) { return { label: x.label, description: '▸', node: x }; }
  return { label: x.label, description: fmtKey(x.keys), node: x };
});

async function showMenu(startAt) {
  const menus = await buildMenus();
  if (!menus.length) { return; }
  const qp = vscode.window.createQuickPick();
  qp.matchOnDescription = true;
  qp.ignoreFocusOut = false;
  const stack = []; // each level: { title, items }
  const level = (title, items, placeholder) => {
    stack.push({ title, items, placeholder });
    qp.title = title;
    qp.placeholder = placeholder;
    qp.items = items;
    qp.value = '';
    qp.buttons = stack.length > 1 ? [vscode.QuickInputButtons.Back] : [];
  };
  const root = toQuickPick(menus.map((m) => ({ label: m.label, sub: m.items })));
  level('Menu', root, 'File, Edit, Code, View, Plots, Session, Build, Debug, Profile, Tools, Help');
  const want = typeof startAt === 'string' ? startAt : startAt && startAt.menu;
  const start = want && menus.find((m) => m.label.toLowerCase() === String(want).toLowerCase());
  if (start) { level(start.label, toQuickPick(start.items), 'Search ' + start.label + ' menu'); }
  qp.onDidTriggerButton(() => {
    if (stack.length > 1) {
      stack.pop();
      const top = stack[stack.length - 1];
      qp.title = top.title; qp.placeholder = top.placeholder; qp.items = top.items; qp.value = '';
      qp.buttons = stack.length > 1 ? [vscode.QuickInputButtons.Back] : [];
    }
  });
  qp.onDidAccept(() => {
    const sel = qp.selectedItems[0];
    const node = sel && sel.node;
    if (!node) { return; }
    if (node.sub) {
      // the root level lists menus, deeper levels list submenus
      level(node.label, toQuickPick(node.sub), 'Search ' + node.label);
      return;
    }
    qp.hide();
    setTimeout(() => {
      Promise.resolve(exec(node.cmd, ...(node.args || []))).catch((e) => {
        vscode.window.showWarningMessage(node.label + ': ' + (e && e.message ? e.message : e));
      });
    }, 30);
  });
  qp.onDidHide(() => qp.dispose());
  qp.show();
}

function activate(context) {
  context.subscriptions.push(vscode.commands.registerCommand('rstudio.menu', async (arg) => {
    try { await showMenu(arg); } catch (err) {
      console.warn('[rstudio-mode] rstudio.menu: ' + (err && err.message ? err.message : err));
    }
  }));
}

module.exports = { activate, buildMenus, MENUS };
