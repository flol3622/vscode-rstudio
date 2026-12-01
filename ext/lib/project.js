'use strict';
// RStudio's project menu (top right), as a status bar item: New Project, Open Project, recent projects, Close Project.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RECENT_KEY = 'rstudio.recentProjects';
const MAX_RECENT = 10;

/** Path of the .Rproj in the (first) workspace folder, if any. */
function projectFile() {
  for (const f of vscode.workspace.workspaceFolders || []) {
    if (f.uri.scheme !== 'file') {
      continue;
    }
    try {
      const rproj = fs.readdirSync(f.uri.fsPath).find((n) => /\.Rproj$/i.test(n));
      if (rproj) {
        return path.join(f.uri.fsPath, rproj);
      }
    } catch (_) { /* unreadable folder */ }
  }
  return undefined;
}

/** Name of the project in the (first) workspace folder, if any. */
function projectName() {
  const f = projectFile();
  return f ? path.basename(f, path.extname(f)) : undefined;
}

function recentProjects(context) {
  const list = context.globalState.get(RECENT_KEY);
  return (Array.isArray(list) ? list : []).filter((p) => typeof p === 'string' && fs.existsSync(p));
}

/** Remember a .Rproj file as the most recent project. */
async function rememberProject(context, rprojPath) {
  if (!rprojPath) {
    return;
  }
  const list = (context.globalState.get(RECENT_KEY) || []).filter((p) => p !== rprojPath);
  list.unshift(rprojPath);
  await context.globalState.update(RECENT_KEY, list.slice(0, MAX_RECENT));
}

const tilde = (p) => (p.startsWith(os.homedir() + path.sep) ? '~' + p.slice(os.homedir().length) : p);

/** Open a .Rproj file (or the folder holding one) as the workspace. */
async function openProjectPath(context, p, newSession) {
  let dir = p;
  let rproj;
  if (/\.Rproj$/i.test(p)) {
    dir = path.dirname(p);
    rproj = p;
  } else {
    try {
      const n = fs.readdirSync(p).find((x) => /\.Rproj$/i.test(x));
      rproj = n ? path.join(p, n) : undefined;
    } catch (_) { /* not a folder */ }
  }
  if (rproj) {
    await rememberProject(context, rproj);
  }
  await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(dir), { forceNewWindow: !!newSession });
}

async function chooseProject(context, newSession) {
  const sel = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: true,
    canSelectMany: false,
    title: 'Open Project',
    openLabel: 'Open',
    filters: { 'R Projects': ['Rproj'] },
  });
  if (sel && sel[0]) {
    await openProjectPath(context, sel[0].fsPath, newSession);
  }
}

function activateProject(context) {
  // Lowest priority = furthest to the right.
  const item = vscode.window.createStatusBarItem('rstudio.project', vscode.StatusBarAlignment.Right, -10000);
  item.name = 'RStudio Project';
  item.command = 'rstudio.projectMenu';
  context.subscriptions.push(item);
  const update = () => {
    const name = projectName();
    item.text = '$(project) Project: ' + (name || '(None)');
    item.tooltip = name ? 'R project ' + name + ' (click for the project menu)' : 'No R project (click for the project menu)';
    const f = projectFile();
    if (f) {
      rememberProject(context, f).catch(() => {});
    }
  };
  update();
  item.show();
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(update));
  // A .Rproj created or removed in the folder.
  const watcher = vscode.workspace.createFileSystemWatcher('*.Rproj');
  context.subscriptions.push(watcher, watcher.onDidCreate(update), watcher.onDidDelete(update));

  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  reg('rstudio.openProject', (arg) => (typeof arg === 'string' ? openProjectPath(context, arg, false) : chooseProject(context, false)));
  reg('rstudio.openProjectNewSession', (arg) => (typeof arg === 'string' ? openProjectPath(context, arg, true) : chooseProject(context, true)));
  reg('rstudio.closeProject', () => vscode.commands.executeCommand('workbench.action.closeFolder'));

  reg('rstudio.projectMenu', async () => {
    const current = projectFile();
    const items = [
      { label: '$(new-folder) New Project…', id: 'new' },
      { label: '$(folder-opened) Open Project…', id: 'open' },
      { label: '$(multiple-windows) Open Project in New Session…', id: 'openNew' },
    ];
    const recent = recentProjects(context).filter((p) => p !== current);
    if (recent.length) {
      items.push({ label: 'Recent Projects', kind: vscode.QuickPickItemKind.Separator });
      for (const p of recent) {
        items.push({ label: '$(project) ' + path.basename(p, path.extname(p)), description: tilde(path.dirname(p)), id: 'recent', file: p });
      }
    }
    items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
    let hasOptions = false;
    if (current) {
      try { hasOptions = (await vscode.commands.getCommands(true)).includes('rstudio.projectOptions'); } catch (_) { /* ignore */ }
      if (hasOptions) {
        items.push({ label: '$(settings-gear) Project Options…', id: 'options' });
      }
      items.push({ label: '$(close) Close Project', id: 'close' });
    }
    const pick = await vscode.window.showQuickPick(items, { placeHolder: 'Project: ' + (projectName() || '(None)') });
    if (!pick) {
      return;
    }
    if (pick.id === 'new') {
      await vscode.commands.executeCommand('rstudio.newProject');
    } else if (pick.id === 'open') {
      await chooseProject(context, false);
    } else if (pick.id === 'openNew') {
      await chooseProject(context, true);
    } else if (pick.id === 'recent') {
      await openProjectPath(context, pick.file, false);
    } else if (pick.id === 'options') {
      await vscode.commands.executeCommand('rstudio.projectOptions');
    } else if (pick.id === 'close') {
      await vscode.commands.executeCommand('rstudio.closeProject');
    }
  });
}

module.exports = { activateProject, rememberProject, projectName, projectFile };
