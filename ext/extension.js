'use strict';
// RStudio Mode: commands, console bootstrap and one-time pane layout.
// Plain JavaScript, no build step, no runtime dependencies.
// Every entry point is wrapped so that a failure can never break the editor.

const vscode = require('vscode');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { sleep, rVersion, tildePath, activateR } = require('./lib/rutil');
const { historyFile } = require('./lib/history');
const { createQueue } = require('./lib/console-queue');
const { activatePanes, TABS } = require('./lib/panes');
const { activateProject } = require('./lib/project');

const ARRANGED_KEY = 'rstudio.arranged.v9';

// View containers contributed in package.json. VS Code names them "workbench.view.extension.<id>".
const PANES = 'workbench.view.extension.rstudioPanes'; // secondary side bar: RStudio's two right-hand panes
const TOOLS = 'workbench.view.extension.rstudioTools'; // primary side bar (hidden): Problems, Output, ...
const CONSOLE = 'workbench.view.extension.rstudioConsole'; // panel: the Console

// The RStudio container holds a single webview that draws both right-hand panes with their tabs.
const PANE_VIEWS = ['rstudio.panes'];
// Out of the way, in the hidden primary side bar. The R extension's own Workspace and Help views are
// replaced by the Environment and Help tabs but stay reachable here.
const TOOL_VIEWS = [
  'workspaceViewer',
  'rHelpPages',
  'rInteractiveSessions',
  'workbench.scm', // Git: RStudio only shows it in Git projects; Ctrl+Shift+G opens it
  'cSpellIssuesViewByFile', // Spell Checker panel views (keep the bottom pane = Console only)
  'cSpellIssuesViewByIssue',
  'workbench.panel.markers.view', // Problems
  'workbench.panel.output', // Output
  'workbench.panel.repl.view', // Debug Console
  '~remote.forwardedPorts', // Ports
  'workbench.panel.testResults.view', // Test Results (the chunk triangles of notebooks are test items)
];
const CONSOLE_VIEWS = ['terminal'];

const R_TERMINAL_NAME = 'R Interactive';

const CHUNK_LANGUAGES = new Set(['rmd', 'quarto', 'markdown', 'rmarkdown']);
const R_LANGUAGES = new Set(['r', 'rmd', 'quarto']);

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function cfg() {
  return vscode.workspace.getConfiguration('rstudio');
}

function log(err, where) {
  try {
    console.warn('[rstudio-mode] ' + where + ': ' + (err && err.message ? err.message : err));
  } catch (_) { /* ignore */ }
}

async function safely(where, fn) {
  try {
    return await fn();
  } catch (err) {
    log(err, where);
    return undefined;
  }
}

function exec(command, ...args) {
  return vscode.commands.executeCommand(command, ...args);
}

/** The R console created by the R extension. It is renamed ("R 4.6.2 · ~/demo/"), so identify it by its launch name. */
function isRTerminal(t) {
  // Only the R extension's console is wired to the session watcher (plots, workspace, View()).
  const created = t.creationOptions && t.creationOptions.name;
  return created === R_TERMINAL_NAME
    || /^R Interactive/i.test(t.name || '')
    || /^R \d+\.\d+\.\d+ \u00b7 /.test(t.name || '');
}

function rTerminals() {
  return vscode.window.terminals.filter(isRTerminal);
}

let creating = null;

/** Create an R console through the R extension unless one exists. */
async function ensureConsole(preserveFocus) {
  if (rTerminals().length > 0) {
    return rTerminals()[0];
  }
  if (!creating) {
    creating = (async () => {
      try {
        await activateR();
        await exec('r.createRTerm', preserveFocus);
        // The terminal is registered a tick later.
        for (let i = 0; i < 20 && rTerminals().length === 0; i++) {
          await sleep(100);
        }
      } finally {
        creating = null;
      }
    })();
  }
  await creating;
  return rTerminals()[0];
}

// ---------------------------------------------------------------------------
// text insertion (pure helpers are exported for tests)
// ---------------------------------------------------------------------------

/**
 * Smart spacing for operators like " <- " and " |> ".
 * Given the text of the line, the selection columns and the operator, return the replacement
 * and the range (columns on the same line) it replaces.
 */
function planOperator(lineText, startCol, endCol, op) {
  let from = startCol;
  let to = endCol;
  const before = from > 0 ? lineText[from - 1] : '';
  const after = to < lineText.length ? lineText[to] : '';
  const atLineStart = lineText.slice(0, from).trim() === '';
  const needLead = !(atLineStart || before === ' ' || before === '\t');
  let trail = ' ';
  if (startCol === endCol && (after === ' ' || after === '\t')) {
    // swallow one existing space so the spacing never doubles
    to += 1;
  }
  return { from, to, text: (needLead ? ' ' : '') + op + trail };
}

async function insertOperator(op) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const doc = editor.document;
  const sorted = editor.selections
    .slice()
    .sort((a, b) => doc.offsetAt(a.start) - doc.offsetAt(b.start));
  const plans = sorted.map((sel) => {
    let p;
    if (sel.isSingleLine) {
      const line = doc.lineAt(sel.start.line).text;
      p = planOperator(line, sel.start.character, sel.end.character, op);
      p.range = new vscode.Range(sel.start.line, p.from, sel.start.line, p.to);
    } else {
      p = { text: ' ' + op + ' ', range: new vscode.Range(sel.start, sel.end) };
    }
    p.startOffset = doc.offsetAt(p.range.start);
    p.removed = doc.offsetAt(p.range.end) - p.startOffset;
    return p;
  });
  const ok = await editor.edit((eb) => {
    for (const p of plans) {
      eb.replace(p.range, p.text);
    }
  }, { undoStopBefore: true, undoStopAfter: true });
  if (!ok) {
    return;
  }
  let delta = 0;
  const cursors = plans.map((p) => {
    const offset = p.startOffset + delta + p.text.length;
    delta += p.text.length - p.removed;
    const pos = editor.document.positionAt(offset);
    return new vscode.Selection(pos, pos);
  });
  editor.selections = cursors;
}

async function insertSection() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const label = await vscode.window.showInputBox({
    prompt: 'Section label',
    placeHolder: 'Load data',
  });
  if (label === undefined) {
    return;
  }
  const width = cfg().get('sectionWidth', 75);
  const head = '# ' + label.trim() + ' ';
  const text = head + '-'.repeat(Math.max(4, width - head.length));
  const doc = editor.document;
  const line = doc.lineAt(editor.selection.active.line);
  await editor.edit((eb) => {
    if (line.isEmptyOrWhitespace) {
      eb.replace(line.range, text);
    } else {
      eb.insert(line.range.end, '\n' + text);
    }
  });
  const target = line.isEmptyOrWhitespace ? line.lineNumber : line.lineNumber + 1;
  const end = editor.document.lineAt(target).range.end;
  editor.selection = new vscode.Selection(end, end);
}

async function insertChunk() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const lang = editor.document.languageId;
  if (!CHUNK_LANGUAGES.has(lang)) {
    vscode.window.showWarningMessage('RStudio: code chunks can be inserted in R Markdown, Quarto and Markdown files.');
    return;
  }
  // R Markdown and Quarto both use ```{r}.
  const body = '```{r}\n$0\n```\n';
  const line = editor.document.lineAt(editor.selection.active.line);
  if (line.isEmptyOrWhitespace) {
    await editor.insertSnippet(new vscode.SnippetString(body), line.range);
  } else {
    await editor.insertSnippet(new vscode.SnippetString('\n\n' + body), line.range.end);
  }
}

async function runRange(kind) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const doc = editor.document;
  const cur = editor.selection.active.line;
  const last = doc.lineCount - 1;
  const range = kind === 'start'
    ? new vscode.Selection(0, 0, cur, doc.lineAt(cur).text.length)
    : new vscode.Selection(cur, 0, last, doc.lineAt(last).text.length);
  await sendToConsole(doc.getText(range), true, false);
}

// ---------------------------------------------------------------------------
// console
// ---------------------------------------------------------------------------

async function restartR() {
  queue.clear();
  for (const t of rTerminals()) {
    t.dispose();
  }
  await sleep(300);
  await activateR();
  await exec('r.createRTerm', false);
}

async function focusConsole() {
  const t = rTerminals()[0];
  if (t) {
    t.show(false);
  } else {
    await activateR();
    await exec('r.createRTerm', false);
  }
}

async function clearConsole(args) {
  const active = vscode.window.activeTerminal;
  if (args && args.terminal && active && !isRTerminal(active)) {
    // Ctrl+L in a non-R terminal: behave like a normal terminal.
    active.sendText('\x0c', false);
    return;
  }
  const t = rTerminals()[0];
  if (!t) {
    return;
  }
  if (vscode.window.activeTerminal !== t) {
    t.show(true);
  }
  await exec('workbench.action.terminal.clear');
  // Ctrl+L: readline redraws the prompt at the top, like RStudio's Ctrl+L.
  t.sendText('\x0c', false);
}

// ---------------------------------------------------------------------------
// console title and sending text to the console
// ---------------------------------------------------------------------------

const renamed = new WeakSet();

/**
 * Rename the R console to RStudio's console header style ("R 4.6.2 · ~/demo/").
 * The R extension finds its terminal by NAME ("R" / "R Interactive") unless r.alwaysUseActiveTerminal
 * is on, so the rename is only done when that setting is true; otherwise Run would open a new console.
 */
async function renameConsole(t) {
  const conf = vscode.workspace.getConfiguration();
  if (!conf.get('rstudio.renameConsole', true) || !conf.get('r.alwaysUseActiveTerminal', false)) {
    return;
  }
  if (renamed.has(t)) {
    return;
  }
  renamed.add(t);
  const version = await rVersion();
  const opts = t.creationOptions || {};
  const folder = (vscode.workspace.workspaceFolders || [])[0];
  const cwd = typeof opts.cwd === 'string' ? opts.cwd : folder && folder.uri.scheme === 'file' ? folder.uri.fsPath : os.homedir();
  const name = 'R' + (version ? ' ' + version : '') + ' · ' + tildePath(cwd);
  // renameWithArg acts on the active terminal: make this one active without taking focus.
  t.show(true);
  for (let i = 0; i < 20 && vscode.window.activeTerminal !== t; i++) {
    await sleep(100);
  }
  if (vscode.window.activeTerminal === t) {
    await exec('workbench.action.terminal.renameWithArg', { name });
  }
}

/** Send text to the R console. focus: move the keyboard to the console (like RStudio's "To Console"). */
const queue = createQueue(); // statements waiting for R to be ready

async function sendToConsole(text, execute, focus) {
  if (!vscode.workspace.isTrusted) {
    return;
  }
  const t = await ensureConsole(!focus);
  if (!t) {
    return;
  }
  t.show(!focus);
  if (execute) { queue.push(t, text); } else { t.sendText(text, false); }
}

// ---------------------------------------------------------------------------
// layout
// ---------------------------------------------------------------------------

async function moveTo(container, viewIds) {
  await safely('moveViews ' + container, () =>
    exec('vscode.moveViews', { viewIds, destinationId: container }));
}

/**
 * Build RStudio's layout. vscode.moveViews appends to the destination, and moving a view that is
 * already there is a no-op, so the pane views are first parked in the Tools container and then moved
 * to the RStudio container one by one, in order.
 */
async function moveViews() {
  await moveTo(PANES, PANE_VIEWS);
  await moveTo(TOOLS, TOOL_VIEWS);
  // Files is a tab of the panes now: the VS Code Explorer goes back home (Cmd+Shift+E).
  await moveTo('workbench.view.explorer', ['workbench.explorer.fileView']);
  await moveTo(CONSOLE, CONSOLE_VIEWS);
}

async function arrangeLayout(context, resetting) {
  if (resetting) {
    await safely('positionPanelBottom', () => exec('workbench.action.positionPanelBottom'));
    await safely('alignPanelCenter', () => exec('workbench.action.alignPanelCenter'));
  }
  await moveViews();
  if (resetting) {
    await safely('console', () => ensureConsole(true));
  }
  // Show the RStudio panes in the secondary side bar; the primary side bar stays hidden.
  await safely('openPanes', () => exec(PANES));
  await safely('closeSidebar', () => exec('workbench.action.closeSidebar'));
  await safely('focusEditor', () => exec('workbench.action.focusActiveEditorGroup'));
  await context.globalState.update(ARRANGED_KEY, true);
}

// ---------------------------------------------------------------------------
// httpgd / history plumbing (environment of every terminal in this window)
// ---------------------------------------------------------------------------

function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.on('error', () => resolve(0));
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

/**
 * Inject RSTUDIO_MODE_HGD_PORT / _TOKEN / _HISTORY and R_PROFILE into every terminal.
 * The collection is not persisted: a reload picks a new port and rewrites it.
 */
const extraEnv = new Map(); // api.setREnv(): variables features want in the R console's environment

function setupEnvironment(context, hgd, histFile, panes) {
  const coll = context.environmentVariableCollection;
  coll.persistent = false;
  coll.clear();
  if (!vscode.workspace.isTrusted || !hgd) {
    return;
  }
  coll.description = 'RStudio Mode: plot viewer port, command history and R profile';
  const site = context.asAbsolutePath(path.join('R', 'rstudio-site.R'));
  coll.replace('RSTUDIO_MODE_HGD_PORT', String(hgd.port));
  coll.replace('RSTUDIO_MODE_HGD_TOKEN', hgd.token);
  if (histFile) {
    coll.replace('RSTUDIO_MODE_HISTORY', histFile);
  }
  if (panes) {
    coll.replace('RSTUDIO_MODE_DIR', panes.dir);
    coll.replace('RSTUDIO_MODE_TOKEN', panes.token);
  }
  for (const [k, v] of extraEnv) {
    if (v === undefined || v === null || v === '') { coll.delete(k); } else { coll.replace(k, String(v)); }
  }
  const prev = process.env.R_PROFILE;
  if (prev && prev !== site) {
    coll.replace('RSTUDIO_MODE_PREV_R_PROFILE', prev);
  }
  coll.replace('R_PROFILE', site);
}

// ---------------------------------------------------------------------------
// activation
// ---------------------------------------------------------------------------

/**
 * RStudio's diagnostics report likely mistakes, not style. The R language server uses lintr, whose defaults are
 * mostly style rules: give it a short list, unless the user or the project configures lintr.
 */
function quietLintr(context) {
  const fs = require('fs');
  const own = [require('os').homedir(), ...(vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath)]
    .some((d) => fs.existsSync(path.join(d, '.lintr')) || fs.existsSync(path.join(d, '.lintr.R')));
  if (!process.env.R_LINTR_LINTER_FILE && !own) {
    process.env.R_LINTR_LINTER_FILE = context.asAbsolutePath(path.join('templates', 'rstudio.lintr')); // read by the language server
  }
}

async function activate(context) {
  await safely('lintr', async () => quietLintr(context));
  const reg = (id, fn) =>
    context.subscriptions.push(
      vscode.commands.registerCommand(id, (...args) => safely(id, () => fn(...args))));

  reg('rstudio.insertAssign', () => insertOperator('<-'));
  reg('rstudio.insertPipe', () => insertOperator(cfg().get('useNativePipe', true) ? '|>' : '%>%'));
  reg('rstudio.insertSection', insertSection);
  reg('rstudio.insertChunk', insertChunk);
  reg('rstudio.restartR', restartR);
  reg('rstudio.focusConsole', focusConsole);
  reg('rstudio.focusSource', () => exec('workbench.action.focusActiveEditorGroup'));
  reg('rstudio.clearConsole', clearConsole);
  reg('rstudio.runFromStart', () => runRange('start'));
  reg('rstudio.runToEnd', () => runRange('end'));
  reg('rstudio.resetLayout', () => arrangeLayout(context, true));

  // Source-pane toolbar and Code menu commands (rstudio.editor.*): lib/features/source.js.

  // Everything below is optional: a failure in one part must not take the others down.
  let hgd;
  let histFile;
  let panes;
  await safely('env-setup', async () => {
    const port = await freePort();
    if (port) {
      hgd = { port, token: crypto.randomBytes(12).toString('hex') };
    }
    histFile = historyFile(context);
  });
  const api = { sendToConsole, queue, hgd, historyFile: histFile, ensureConsole, rTerminals };
  await safely('panes', () => { panes = activatePanes(context, api); });
  await safely('env-vars', () => setupEnvironment(context, hgd, histFile, panes));
  context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() =>
    safely('env-trust', () => setupEnvironment(context, hgd, histFile, panes))));

  // Ctrl+3..9 (RStudio: Show Help, History, Files, Plots, Packages, Environment, Viewer).
  const showTab = (arg) => {
    const id = typeof arg === 'string' ? arg : arg && arg.tab;
    if (panes && id) {
      panes.select(id, !!(arg && arg.zoom));
    }
  };
  reg('rstudio.panes.show', showTab);
  for (const t of TABS) {
    reg('rstudio.show.' + t.id, () => showTab(t.id));
  }
  await safely('project', () => activateProject(context));

  // Feature modules (lib/features/*.js): each exports activate(context, api). See FEATURES.md.
  Object.assign(api, {
    panes, isRTerminal, restartR, focusConsole, clearConsole, R_LANGUAGES,
    /** Environment variable for R consoles started from now on (e.g. options read by R/features/*.R). */
    setREnv: (name, value) => { extraEnv.set(name, value); safely('env-extra', () => setupEnvironment(context, hgd, histFile, panes)); },
  });
  await safely('features', async () => {
    const dir = path.join(__dirname, 'lib', 'features');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort() : [];
    for (const f of files) {
      // eslint-disable-next-line global-require
      await safely('feature ' + f, () => require(path.join(dir, f)).activate(context, api));
    }
  });

  // Rename the R console once it exists.
  context.subscriptions.push(vscode.window.onDidOpenTerminal((t) => {
    if (isRTerminal(t)) {
      safely('rename', async () => {
        await sleep(500);
        await renameConsole(t);
      });
    }
  }));

  // One-time view arrangement, then keep an R console around.
  const startup = async () => {
    // The views to move are registered by other extensions: make sure they are active first,
    // otherwise vscode.moveViews silently does nothing and the layout is never arranged.
    await activateR();
    await safely('activate cSpell', async () => {
      const ext = vscode.extensions.getExtension('streetsidesoftware.code-spell-checker');
      if (ext && !ext.isActive) { await ext.activate(); }
    });
    await sleep(3000); // let restored terminals and view registrations settle
    if (cfg().get('autoArrangeViews', true) && !context.globalState.get(ARRANGED_KEY)) {
      // Create the R console first, so the Console pane is never shown empty (VS Code would then
      // spawn a default shell into it).
      if (vscode.workspace.isTrusted) {
        await safely('console-first', () => ensureConsole(true));
      }
      const before = new Set(vscode.window.terminals);
      await safely('arrange', () => arrangeLayout(context, true));
      await sleep(500);
      // Dispose any default shell VS Code opened while the terminal view was moved.
      for (const t of vscode.window.terminals) {
        if (!before.has(t) && !isRTerminal(t)) {
          t.dispose();
        }
      }
    }
    // VS Code shows the Explorer in a folder that is opened for the first time; RStudio's Files is in the panes.
    if (cfg().get('autoArrangeViews', true) && !context.workspaceState.get('rstudio.sidebarClosed')) {
      await safely('closeSidebar', () => exec('workbench.action.closeSidebar'));
      await safely('showPanes', () => exec(PANES));
      await safely('focusEditor', () => exec('workbench.action.focusActiveEditorGroup'));
      await context.workspaceState.update('rstudio.sidebarClosed', true);
    }
    // VS Code opens a default shell when it restores a visible Console pane. RStudio's Console pane is R:
    // close shells nobody has typed in yet (persistent sessions are off, so these are always fresh).
    // (The R console may come up before or after this point.)
    const closeDefaultShells = () => {
      if (!vscode.workspace.isTrusted || rTerminals().length === 0) { return; }
      for (const t of vscode.window.terminals) {
        if (startupShells.has(t) && !isRTerminal(t) && t.state && t.state.isInteractedWith === false && !(t.creationOptions && t.creationOptions.name)) {
          t.dispose();
        }
      }
    };
    const startupShells = new Set(vscode.window.terminals);
    closeDefaultShells();
    context.subscriptions.push(vscode.window.onDidOpenTerminal(() => setTimeout(() => safely('shells', async () => closeDefaultShells()), 300)));
    // Close editor groups left empty by a previous session (e.g. an old plot column), like RStudio's
    // single Source pane.
    await safely('closeEmptyGroups', async () => {
      for (const g of vscode.window.tabGroups.all) {
        if (g.tabs.length === 0 && vscode.window.tabGroups.all.length > 1) {
          await vscode.window.tabGroups.close(g);
        }
      }
    });
    if (cfg().get('autoStartConsole', true) && vscode.workspace.isTrusted) {
      await safely('autostart', () => ensureConsole(true));
    }
  };
  safely('startup', startup);

  const onDoc = (doc) => {
    if (doc && R_LANGUAGES.has(doc.languageId) && cfg().get('autoStartConsole', true) && vscode.workspace.isTrusted) {
      safely('autostart-open', () => ensureConsole(true));
    }
  };
  context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(onDoc));
}

function deactivate() { /* nothing to clean up */ }

module.exports = { activate, deactivate, planOperator, isRTerminal };
