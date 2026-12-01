'use strict';
// Git tab (extension side) and RStudio's "Review Changes" window.
//
// The tab (media/tabs/git.js) and the Review Changes webview panel (media/dialogs/git/review.js) only draw what is
// posted here and send requests back; every git operation runs here. Status, diffs, history, staging of lines and
// chunks use the git binary (porcelain output, `git apply` for partial staging); the built-in Git extension
// (vscode.git API) is used for its change events, its git path and as a credential-aware fallback for pull/push.
// The tab is only shown when the workspace folder is inside a Git work tree, like RStudio.

const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { StringDecoder } = require('string_decoder');

const fsp = fs.promises;
const MAX_DIFF_BYTES = 6 * 1024 * 1024; // per file
const MAX_UNTRACKED_BYTES = 2 * 1024 * 1024; // untracked files shown as new
const MAX_LOG = 20000; // commits read when filtering/searching the history
const GRAPH_LIMIT = 4000; // commits read to draw the graph of a page
const AUTH_RE = /Authentication failed|could not read (Username|Password)|terminal prompts disabled|Permission denied \(publickey|Host key verification failed|Invalid username or password|HTTP Basic: Access denied|returned error: 40[13]/i;

const msgOf = (e) => (e && e.message ? e.message : String(e));
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

// ---- git process -------------------------------------------------------------------------------
let gitPath = 'git';

function gitApi() {
  try {
    const ext = vscode.extensions.getExtension('vscode.git');
    if (!ext || !ext.isActive || !ext.exports || typeof ext.exports.getAPI !== 'function') { return undefined; }
    if (ext.exports.enabled === false) { return undefined; }
    return ext.exports.getAPI(1);
  } catch (_) {
    return undefined;
  }
}

/** Run git. Resolves { code, stdout, stderr, truncated }; rejects only when git cannot be started. */
function runGit(cwd, args, opts) {
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const env = Object.assign({}, process.env, {
      GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true', GIT_PAGER: 'cat', PAGER: 'cat',
      GIT_MERGE_AUTOEDIT: 'no',
    }, opts.env || {});
    if (opts.noLocks) { env.GIT_OPTIONAL_LOCKS = '0'; }
    let child;
    try {
      child = cp.spawn(gitPath, ['-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args], { cwd, env });
    } catch (e) {
      reject(e);
      return;
    }
    const out = [];
    const err = [];
    let size = 0;
    let truncated = false;
    const max = opts.maxBytes || 256 * 1024 * 1024;
    const dOut = new StringDecoder('utf8');
    const dErr = new StringDecoder('utf8');
    let timer;
    if (opts.timeout) {
      timer = setTimeout(() => { try { child.kill(); } catch (_) { /* gone */ } }, opts.timeout);
    }
    child.stdout.on('data', (b) => {
      if (size < max) { out.push(b); size += b.length; } else if (!truncated) { truncated = true; try { child.kill(); } catch (_) { /* gone */ } }
      if (opts.onData) { opts.onData(dOut.write(b)); }
    });
    child.stderr.on('data', (b) => {
      err.push(b);
      if (opts.onData) { opts.onData(dErr.write(b)); }
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      let stdout = Buffer.concat(out).toString('utf8');
      if (truncated) { stdout = stdout.slice(0, max); }
      resolve({ code: truncated ? 0 : code, stdout, stderr: Buffer.concat(err).toString('utf8'), truncated });
    });
    child.stdin.on('error', () => { /* git closed stdin */ });
    if (opts.input != null) { child.stdin.end(opts.input); } else { child.stdin.end(); }
    if (opts.onChild) { opts.onChild(child); }
  });
}

/** Display form of a command line (RStudio prints ">>> /usr/bin/git pull"). */
function cmdLine(args) {
  return '>>> ' + [gitPath].concat(args).map((a) => (/^[\w@%+=:,./^~-]+$/.test(a) ? a : "'" + a.replace(/'/g, "'\\''") + "'")).join(' ');
}

function chunks(list, n) {
  const out = [];
  for (let i = 0; i < list.length; i += n) { out.push(list.slice(i, i + n)); }
  return out;
}

// ---- parsing ------------------------------------------------------------------------------------
function parseBranchLine(line) {
  // "## main...origin/main [ahead 1, behind 2]", "## No commits yet on main", "## HEAD (no branch)"
  const b = { branch: '', upstream: '', ahead: 0, behind: 0, gone: false, detached: false, unborn: false };
  let s = line.replace(/^## /, '');
  let m = s.match(/^(?:No commits yet on|Initial commit on) (.+)$/);
  if (m) { b.branch = m[1]; b.unborn = true; return b; }
  if (/^HEAD \(no branch\)/.test(s)) { b.detached = true; return b; }
  m = s.match(/ \[(.*)\]$/);
  if (m) {
    s = s.slice(0, m.index);
    const a = m[1].match(/ahead (\d+)/);
    const be = m[1].match(/behind (\d+)/);
    if (a) { b.ahead = +a[1]; }
    if (be) { b.behind = +be[1]; }
    if (/gone/.test(m[1])) { b.gone = true; }
  }
  const dots = s.indexOf('...');
  if (dots >= 0) { b.branch = s.slice(0, dots); b.upstream = s.slice(dots + 3); } else { b.branch = s; }
  return b;
}

function aheadText(b) {
  if (!b.upstream) { return ''; }
  const c = (n) => n + ' commit' + (n === 1 ? '' : 's');
  if (b.gone) { return "Your branch is based on '" + b.upstream + "', but the upstream is gone."; }
  if (b.ahead && b.behind) {
    return "Your branch and '" + b.upstream + "' have diverged, and have " + b.ahead + ' and ' + b.behind + ' different commits each, respectively.';
  }
  if (b.ahead) { return "Your branch is ahead of '" + b.upstream + "' by " + c(b.ahead) + '.'; }
  if (b.behind) { return "Your branch is behind '" + b.upstream + "' by " + c(b.behind) + ', and can be fast-forwarded.'; }
  return '';
}

const UNMERGED = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

function parseStatus(text) {
  const parts = text.split('\0');
  let head = parseBranchLine('## HEAD (no branch)');
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i];
    if (!s) { continue; }
    if (s.startsWith('## ')) { head = parseBranchLine(s); continue; }
    const x = s[0];
    const y = s[1];
    const p = s.slice(3);
    let orig = '';
    if (x === 'R' || x === 'C') { orig = parts[++i] || ''; }
    const conflict = UNMERGED.has(x + y);
    const untracked = x === '?';
    const staged = !untracked && !conflict && x !== ' ' && x !== '!';
    const unstaged = untracked || conflict || y !== ' ';
    files.push({ path: p, orig, x, y, staged, unstaged, partial: staged && y !== ' ', untracked, conflict, dir: p.endsWith('/') });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { head, files };
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

/** Unified diff text -> [{ header[], oldPath, newPath, binary, combined, newFile, deleted, modes, hunks[{...lines}] }] */
function parseDiff(text) {
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') { lines.pop(); }
  const files = [];
  let f = null;
  let hk = null;
  let o = 0;
  let n = 0;
  const strip = (p) => p.replace(/\t$/, '').replace(/^"(.*)"$/, '$1').replace(/^[ab]\//, '');
  for (const line of lines) {
    if (line.startsWith('diff --git ') || line.startsWith('diff --cc ') || line.startsWith('diff --combined ')) {
      f = { header: [line], hunks: [], binary: false, combined: !line.startsWith('diff --git '), newFile: false, deleted: false, oldPath: '', newPath: '', modes: null, rename: false };
      const m = line.match(/^diff --git a\/(.*) b\/(.*)$/);
      if (m) { f.oldPath = m[1]; f.newPath = m[2]; }
      if (f.combined) { f.newPath = f.oldPath = line.replace(/^diff --(cc|combined) /, ''); }
      files.push(f);
      hk = null;
      continue;
    }
    if (!f) { continue; }
    if (line.startsWith('@@')) {
      const m = line.match(HUNK_RE);
      hk = { header: line, lines: [], oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, section: '' };
      if (m) {
        hk.oldStart = +m[1]; hk.oldCount = m[2] == null ? 1 : +m[2];
        hk.newStart = +m[3]; hk.newCount = m[4] == null ? 1 : +m[4];
        hk.section = m[5] || '';
      }
      o = hk.oldStart; n = hk.newStart;
      f.hunks.push(hk);
      continue;
    }
    if (!hk) {
      f.header.push(line);
      if (line.startsWith('new file mode')) { f.newFile = true; }
      else if (line.startsWith('deleted file mode')) { f.deleted = true; }
      else if (line.startsWith('old mode ')) { f.modes = { from: line.slice(9) }; }
      else if (line.startsWith('new mode ') && f.modes) { f.modes.to = line.slice(9); }
      else if (line.startsWith('rename from ')) { f.rename = true; f.oldPath = line.slice(12); }
      else if (line.startsWith('rename to ')) { f.newPath = line.slice(10); }
      else if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) { f.binary = true; }
      else if (line.startsWith('--- ') && line !== '--- /dev/null') { f.oldPath = strip(line.slice(4)); }
      else if (line.startsWith('+++ ') && line !== '+++ /dev/null') { f.newPath = strip(line.slice(4)); }
      continue;
    }
    if (f.combined) {
      const pre = line.slice(0, 2);
      hk.lines.push({ t: pre.includes('+') ? '+' : pre.includes('-') ? '-' : ' ', text: line.slice(2), raw: true });
      continue;
    }
    const c = line[0];
    if (c === '+') { hk.lines.push({ t: '+', text: line.slice(1), n: n++ }); }
    else if (c === '-') { hk.lines.push({ t: '-', text: line.slice(1), o: o++ }); }
    else if (c === '\\') { hk.lines.push({ t: '\\', text: line }); }
    else { hk.lines.push({ t: ' ', text: line.slice(1), o: o++, n: n++ }); }
  }
  return files;
}

/**
 * Patch with only the selected lines of a file diff.
 * sel: { [hunkIndex]: true | number[] (line indexes) }. reverse: the patch will be applied with -R
 * (unstage from the staged diff, discard from the unstaged diff); otherwise forward (stage from the unstaged diff).
 */
function buildPatch(f, sel, reverse) {
  const body = [];
  let full = true;
  for (let hi = 0; hi < f.hunks.length; hi++) {
    const hk = f.hunks[hi];
    const s = sel[hi];
    const picked = s === true ? null : new Set(s || []);
    if (!s) {
      if (hk.lines.some((l) => l.t === '+' || l.t === '-')) { full = false; }
      continue;
    }
    const out = [];
    let oc = 0;
    let nc = 0;
    let changes = 0;
    let lastKept = false;
    hk.lines.forEach((L, li) => {
      const on = !picked || picked.has(li);
      if (L.t === '\\') { if (lastKept) { out.push(L.text); } return; }
      if (L.t === ' ') { out.push(' ' + L.text); oc++; nc++; lastKept = true; return; }
      if (!on) { full = false; }
      if (L.t === '+') {
        if (on) { out.push('+' + L.text); nc++; changes++; lastKept = true; }
        else if (reverse) { out.push(' ' + L.text); oc++; nc++; lastKept = true; }
        else { lastKept = false; }
      } else if (L.t === '-') {
        if (on) { out.push('-' + L.text); oc++; changes++; lastKept = true; }
        else if (!reverse) { out.push(' ' + L.text); oc++; nc++; lastKept = true; }
        else { lastKept = false; }
      }
    });
    if (!changes) { continue; }
    let os_ = hk.oldStart;
    let ns = hk.newStart;
    if (hk.oldCount === 0 && oc > 0) { os_ += 1; } else if (hk.oldCount > 0 && oc === 0) { os_ -= 1; }
    if (hk.newCount === 0 && nc > 0) { ns += 1; } else if (hk.newCount > 0 && nc === 0) { ns -= 1; }
    body.push('@@ -' + os_ + ',' + oc + ' +' + ns + ',' + nc + ' @@', ...out);
  }
  if (!body.length) { return null; }
  let header = f.header;
  if (!full) {
    // A partial patch of a created/deleted file is a modification of the (empty) file.
    header = f.header.filter((l) => !/^(new file mode|deleted file mode|index )/.test(l)).map((l) => {
      if (l === '--- /dev/null') { return '--- a/' + f.newPath; }
      if (l === '+++ /dev/null') { return '+++ b/' + f.oldPath; }
      return l;
    });
  }
  return header.join('\n') + '\n' + body.join('\n') + '\n';
}

/** Parse "HEAD -> main, origin/main, tag: v1" (%D). */
function parseRefs(d, remotes) {
  if (!d) { return []; }
  return d.split(', ').filter(Boolean).map((r) => {
    if (r.startsWith('tag: ')) { return { name: r.slice(5), kind: 'tag' }; }
    if (r.startsWith('HEAD -> ')) { return { name: r.slice(8), kind: 'head' }; }
    if (r === 'HEAD') { return { name: 'HEAD', kind: 'head' }; }
    const slash = r.indexOf('/');
    if (slash > 0 && remotes.includes(r.slice(0, slash))) { return { name: r, kind: 'remote' }; }
    return { name: r, kind: 'local' };
  }).filter((r) => !/\/HEAD$/.test(r.name));
}

/** Lanes of the commit graph: per row { c: column, pass: [cols], into: [cols], out: [cols], w: width }. */
function computeGraph(commits) {
  const lanes = [];
  for (const c of commits) {
    let col = lanes.indexOf(c.sha);
    if (col < 0) {
      col = lanes.indexOf(null);
      if (col < 0) { col = lanes.length; lanes.push(null); }
    }
    const pass = [];
    const into = [];
    lanes.forEach((v, j) => {
      if (v == null) { return; }
      if (v === c.sha) { if (j !== col) { into.push(j); } } else { pass.push(j); }
    });
    const hadTop = lanes[col] === c.sha;
    lanes.forEach((v, j) => { if (v === c.sha) { lanes[j] = null; } });
    const out = [];
    if (c.parents.length) {
      lanes[col] = c.parents[0];
      out.push(col);
      for (const p of c.parents.slice(1)) {
        let k = lanes.indexOf(p);
        if (k < 0) {
          k = lanes.indexOf(null);
          if (k < 0) { k = lanes.length; lanes.push(null); }
          lanes[k] = p;
        }
        out.push(k);
      }
    }
    while (lanes.length && lanes[lanes.length - 1] == null) { lanes.pop(); }
    const w = Math.max(col + 1, ...pass.map((x) => x + 1), ...into.map((x) => x + 1), ...out.map((x) => x + 1), 1);
    c.graph = { c: col, top: hadTop, pass, into, out, w };
  }
}

// ---- the tab ------------------------------------------------------------------------------------
function activate(ctx) {
  const ext = ctx.context;
  let root = null; // repo top level
  let status = null; // last posted status
  let remotes = [];
  let panel; // Review Changes webview panel
  let panelReady = false;
  let panelQueue = [];
  let pendingFocus = null;
  const running = new Map(); // opId -> child process
  const disposables = [];
  let watcher;
  let repoSub;

  const git = (args, opts) => runGit(root, args, opts);

  // ---- messaging to both webviews ------------------------------------------------------------
  function panelPost(type, data) {
    const m = Object.assign({}, data || {}, { type });
    if (panel && panelReady) { panel.webview.postMessage(m); } else if (panel) { panelQueue.push(m); }
  }
  function broadcast(type, data) {
    ctx.post(type, data);
    panelPost(type, data);
  }

  // ---- repository detection ------------------------------------------------------------------
  async function findRoot() {
    for (const f of vscode.workspace.workspaceFolders || []) {
      if (f.uri.scheme !== 'file') { continue; }
      try {
        const r = await runGit(f.uri.fsPath, ['rev-parse', '--show-toplevel'], { timeout: 15000 });
        if (r.code === 0 && r.stdout.trim()) { return r.stdout.trim(); }
      } catch (_) {
        return null; // git not installed
      }
    }
    return null;
  }

  async function detect() {
    const api = gitApi();
    if (api && api.git && api.git.path) { gitPath = api.git.path; }
    let r = null;
    try { r = await findRoot(); } catch (_) { r = null; }
    if (r !== root) {
      root = r;
      status = null;
      setupWatchers();
    }
    ctx.setVisible(!!root);
    if (root) { await refresh(); } else {
      broadcast('status', { status: null });
    }
  }

  function setupWatchers() {
    if (watcher) { watcher.dispose(); watcher = undefined; }
    if (repoSub) { repoSub.dispose(); repoSub = undefined; }
    if (!root) { return; }
    try {
      watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root), '**/*'));
      const on = (uri) => {
        const p = uri && uri.fsPath ? uri.fsPath : '';
        if (/[\\/]\.git[\\/](objects|logs)[\\/]/.test(p) || /\.lock$/.test(p)) { return; }
        scheduleRefresh(400);
      };
      watcher.onDidChange(on); watcher.onDidCreate(on); watcher.onDidDelete(on);
    } catch (_) { watcher = undefined; }
    hookRepo();
  }

  function apiRepo() {
    const api = gitApi();
    if (!api || !root) { return undefined; }
    try {
      return api.repositories.find((r) => path.resolve(r.rootUri.fsPath) === path.resolve(root)) ||
        (api.getRepository ? api.getRepository(vscode.Uri.file(root)) : undefined) || undefined;
    } catch (_) {
      return undefined;
    }
  }
  function hookRepo() {
    if (repoSub || !root) { return; }
    const r = apiRepo();
    if (r && r.state && r.state.onDidChange) {
      try { repoSub = r.state.onDidChange(() => scheduleRefresh(150)); } catch (_) { repoSub = undefined; }
    }
  }
  /** Let the built-in Source Control view catch up after we changed something. */
  function nudgeApi() {
    const r = apiRepo();
    if (r && typeof r.status === 'function') { r.status().then(() => {}, () => {}); }
  }

  // ---- status ---------------------------------------------------------------------------------
  let refreshTimer;
  let refreshing = false;
  let again = false;
  function scheduleRefresh(ms) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { refresh(); }, ms == null ? 250 : ms);
  }
  async function readStatus() {
    const [st, rm] = await Promise.all([
      git(['status', '--porcelain=v1', '-z', '-b', '--untracked-files=normal'], { noLocks: true, timeout: 60000 }),
      git(['remote'], { noLocks: true, timeout: 15000 }),
    ]);
    if (st.code !== 0) { throw new Error(st.stderr.trim() || 'git status failed'); }
    const { head, files } = parseStatus(st.stdout);
    remotes = rm.code === 0 ? rm.stdout.split('\n').map((s) => s.trim()).filter(Boolean) : [];
    let shortHead = '';
    if (head.detached) {
      const h = await git(['rev-parse', '--short', 'HEAD'], { noLocks: true });
      shortHead = h.stdout.trim();
    }
    return {
      root, name: path.basename(root), branch: head.branch, detached: head.detached, unborn: head.unborn, shortHead,
      upstream: head.upstream, ahead: head.ahead, behind: head.behind, gone: head.gone, info: aheadText(head),
      remotes, files,
    };
  }
  async function refresh() {
    if (!root) { return; }
    if (refreshing) { again = true; return; }
    refreshing = true;
    try {
      const s = await readStatus();
      if (JSON.stringify(s) !== JSON.stringify(status)) {
        status = s;
        broadcast('status', { status: s });
      }
      hookRepo();
    } catch (e) {
      // The repository may have been removed (e.g. .git deleted): re-detect.
      if (!fs.existsSync(root)) { root = null; ctx.setVisible(false); }
      else {
        const r = await runGit(root, ['rev-parse', '--show-toplevel']).catch(() => ({ code: 1 }));
        if (r.code !== 0) { root = null; setupWatchers(); ctx.setVisible(false); status = null; broadcast('status', { status: null }); }
      }
    } finally {
      refreshing = false;
      if (again) { again = false; scheduleRefresh(60); }
    }
  }
  const fileOf = (p) => (status && status.files.find((f) => f.path === p)) || null;

  // ---- operations -----------------------------------------------------------------------------
  function needRepo() {
    if (!root) { throw new Error('This folder is not inside a Git repository.'); }
  }
  function cleanPaths(paths) {
    if (!Array.isArray(paths)) { return []; }
    return paths.filter((p) => typeof p === 'string' && p && !p.startsWith('/') && !p.split('/').includes('..'));
  }
  async function check(r, what) {
    if (r.code !== 0) { throw new Error((r.stderr || r.stdout).trim() || (what + ' failed')); }
    return r;
  }

  async function stage(paths) {
    needRepo();
    paths = cleanPaths(paths);
    const rm = [];
    const add = [];
    for (const p of paths) {
      const f = fileOf(p);
      if (f && f.y === 'D' && !f.conflict) { rm.push(p); } else { add.push(p); }
    }
    for (const c of chunks(add, 200)) { await check(await git(['add', '-A', '--', ...c]), 'git add'); }
    for (const c of chunks(rm, 200)) { await check(await git(['rm', '--cached', '-r', '--quiet', '--ignore-unmatch', '--', ...c]), 'git rm'); }
  }
  async function unstage(paths) {
    needRepo();
    paths = cleanPaths(paths);
    const all = [];
    for (const p of paths) {
      all.push(p);
      const f = fileOf(p);
      if (f && f.orig) { all.push(f.orig); }
    }
    const unborn = status && status.unborn;
    for (const c of chunks(all, 200)) {
      if (unborn) { await check(await git(['rm', '--cached', '-r', '--quiet', '--ignore-unmatch', '--', ...c]), 'git rm'); }
      else { await check(await git(['reset', '-q', 'HEAD', '--', ...c]), 'git reset'); }
    }
  }
  async function afterChange() {
    nudgeApi();
    await refresh();
    return { status };
  }

  async function revert(paths) {
    needRepo();
    paths = cleanPaths(paths);
    if (!paths.length) { return { status }; }
    const files = paths.map((p) => fileOf(p) || { path: p, x: ' ', y: 'M' });
    const fresh = files.filter((f) => f.untracked || f.x === 'A' || f.x === 'R' || f.x === 'C');
    const what = paths.length === 1 ? "'" + paths[0] + "'" : 'the selected files';
    const ans = await ctx.confirm('Changes to ' + what + ' will be lost, including staged changes.' +
      (fresh.length ? ' New files will be moved to the Trash.' : '') + '\n\nAre you sure you want to continue?', 'Yes');
    if (ans !== 'Yes') { return { status, cancelled: true }; }
    const inHead = [];
    const toTrash = [];
    const indexPaths = [];
    for (const f of files) {
      if (f.untracked) { toTrash.push(f.path); continue; }
      indexPaths.push(f.path);
      if (f.orig) { indexPaths.push(f.orig); inHead.push(f.orig); }
      if (f.x === 'A' || f.x === 'R' || f.x === 'C') { toTrash.push(f.path); } else { inHead.push(f.path); }
    }
    const unborn = status && status.unborn;
    for (const c of chunks(indexPaths, 200)) {
      if (unborn) { await git(['rm', '--cached', '-r', '--quiet', '--ignore-unmatch', '--', ...c]); }
      else { await check(await git(['reset', '-q', 'HEAD', '--', ...c]), 'git reset'); }
    }
    for (const c of chunks(inHead, 200)) { await check(await git(['checkout', '--', ...c]), 'git checkout'); }
    for (const p of toTrash) {
      try { await vscode.workspace.fs.delete(vscode.Uri.file(path.join(root, p)), { recursive: true, useTrash: true }); } catch (_) { /* already gone */ }
    }
    return afterChange();
  }

  async function ignoreInfo(paths) {
    needRepo();
    paths = cleanPaths(paths);
    const bare = paths.map((p) => p.replace(/\/$/, ''));
    const dirs = new Set(bare.map((p) => path.posix.dirname(p)));
    let dir = '.';
    let entries = paths.slice();
    if (dirs.size === 1) {
      dir = [...dirs][0];
      entries = paths.map((p) => path.posix.basename(p.replace(/\/$/, '')) + (p.endsWith('/') ? '/' : ''));
    }
    const rel = dir === '.' ? '.gitignore' : dir + '/.gitignore';
    let content = '';
    try { content = await fsp.readFile(path.join(root, rel), 'utf8'); } catch (_) { content = ''; }
    const have = new Set(content.split(/\r?\n/).map((s) => s.trim()));
    const add = entries.filter((e) => !have.has(e));
    if (content && !content.endsWith('\n') && add.length) { content += '\n'; }
    content += add.map((e) => e + '\n').join('');
    return { file: rel, dir: dir === '.' ? root : path.join(root, dir), content };
  }
  async function saveIgnore(file, content) {
    needRepo();
    if (typeof file !== 'string' || path.posix.basename(file) !== '.gitignore' || cleanPaths([file]).length !== 1) {
      throw new Error('Invalid .gitignore path');
    }
    await fsp.writeFile(path.join(root, file), String(content == null ? '' : content), 'utf8');
    return afterChange();
  }

  /** Streamed git command for the output dialogs. */
  async function streamed(args, m, origin, opts) {
    const opId = m && m.opId;
    const emit = (text) => { if (text && opId) { origin('opOutput', { opId, text }); } };
    let all = cmdLine(opts && opts.display ? opts.display : args) + '\n';
    emit(all);
    const r = await git(args, {
      onData: (t) => { all += t; emit(t); },
      onChild: (c) => { if (opId) { running.set(opId, c); } },
      input: opts && opts.input,
    });
    if (opId) { running.delete(opId); }
    r.all = all;
    return r;
  }

  async function pull(m, origin) {
    needRepo();
    const args = m.rebase ? ['pull', '--rebase'] : ['pull'];
    let r = await streamed(args, m, origin);
    let out = r.all;
    if (r.code !== 0 && AUTH_RE.test(r.stderr) && !m.rebase) {
      const repo = apiRepo();
      if (repo && typeof repo.pull === 'function') {
        const note = '\nRetrying with the credentials of VS Code\'s Git…\n';
        out += note; origin('opOutput', { opId: m.opId, text: note });
        try {
          await repo.pull();
          const ok = 'Pull completed.\n';
          out += ok; origin('opOutput', { opId: m.opId, text: ok });
          r = { code: 0 };
        } catch (e) {
          const t = msgOf(e) + '\n'; out += t; origin('opOutput', { opId: m.opId, text: t });
        }
      }
    }
    await afterChange();
    return { ok: r.code === 0, output: out };
  }

  async function push(m, origin) {
    needRepo();
    await refresh();
    let args = ['push'];
    if (status && !status.upstream && !status.detached) {
      if (!remotes.length) {
        return { ok: false, output: cmdLine(args) + '\nfatal: No configured push destination.\nAdd a remote first, e.g. in the Terminal:\n  git remote add origin <url>\n' };
      }
      const remote = remotes.includes('origin') ? 'origin' : remotes[0];
      const ans = await ctx.confirm("The current branch '" + status.branch + "' has no upstream branch.\n\nPush it to '" + remote + "' and set '" + remote + '/' + status.branch + "' as its upstream?", 'Push');
      if (ans !== 'Push') { return { ok: false, cancelled: true, output: '' }; }
      args = ['push', '-u', remote, status.branch];
    }
    let r = await streamed(args, m, origin);
    let out = r.all;
    if (r.code !== 0 && AUTH_RE.test(r.stderr)) {
      const repo = apiRepo();
      if (repo && typeof repo.push === 'function') {
        const note = '\nRetrying with the credentials of VS Code\'s Git…\n';
        out += note; origin('opOutput', { opId: m.opId, text: note });
        try {
          if (args.length > 1) { await repo.push(args[2], args[3], true); } else { await repo.push(); }
          const ok = 'Push completed.\n';
          out += ok; origin('opOutput', { opId: m.opId, text: ok });
          r = { code: 0 };
        } catch (e) {
          const t = msgOf(e) + '\n'; out += t; origin('opOutput', { opId: m.opId, text: t });
        }
      }
    }
    await afterChange();
    return { ok: r.code === 0, output: out };
  }

  async function commit(m, origin) {
    needRepo();
    const message = String(m.message || '');
    if (!message.trim() && !m.amend) {
      return { ok: false, output: 'Aborting commit due to empty commit message.\n' };
    }
    const tmp = path.join(os.tmpdir(), 'git-commit-message-' + crypto.randomBytes(6).toString('hex') + '.txt');
    let text = message.replace(/\r\n/g, '\n');
    if (!text.endsWith('\n')) { text += '\n'; }
    const args = ['commit', '-F', tmp];
    if (m.amend) { args.push('--amend'); }
    let r;
    try {
      await fsp.writeFile(tmp, text, 'utf8');
      r = await streamed(args, m, origin);
    } finally {
      fsp.unlink(tmp).catch(() => {});
    }
    await afterChange();
    return { ok: r.code === 0, output: r.all };
  }

  async function branches() {
    needRepo();
    const r = await check(await git(['for-each-ref', '--format=%(refname)%00%(refname:short)%00%(upstream:short)%00%(HEAD)', 'refs/heads', 'refs/remotes']), 'git for-each-ref');
    const local = [];
    const byRemote = new Map();
    for (const line of r.stdout.split('\n')) {
      if (!line) { continue; }
      const [full, short, up, head] = line.split('\0');
      if (full.startsWith('refs/heads/')) { local.push({ name: short, upstream: up, current: head === '*' }); }
      else if (full.startsWith('refs/remotes/')) {
        const rest = full.slice(13);
        const slash = rest.indexOf('/');
        if (slash < 0 || rest.slice(slash + 1) === 'HEAD') { continue; }
        const remote = rest.slice(0, slash);
        if (!byRemote.has(remote)) { byRemote.set(remote, []); }
        byRemote.get(remote).push(rest);
      }
    }
    return {
      current: status ? (status.detached ? '' : status.branch) : '',
      local,
      remotes: [...byRemote.entries()].map(([remote, list]) => ({ remote, branches: list })),
      remoteNames: remotes,
    };
  }

  async function checkout(m) {
    needRepo();
    const name = String(m.name || '');
    if (!name || name.startsWith('-')) { throw new Error('Invalid branch name'); }
    let args;
    if (m.remote) {
      const local = name.slice(name.indexOf('/') + 1);
      const exists = await git(['rev-parse', '--verify', '--quiet', 'refs/heads/' + local]);
      args = exists.code === 0 ? ['checkout', local, '--'] : ['checkout', '-b', local, '--track', name];
    } else {
      args = ['checkout', name, '--']; // '--': a branch, even when a file has the same name
    }
    const r = await git(args);
    await afterChange();
    return { ok: r.code === 0, output: cmdLine(args) + '\n' + r.stdout + r.stderr };
  }

  async function newBranch(m, origin) {
    needRepo();
    const name = String(m.name || '').trim();
    const v = await git(['check-ref-format', '--branch', name]);
    if (!name || v.code !== 0) { return { ok: false, invalid: true, output: "'" + name + "' is not a valid branch name." }; }
    const exists = (await git(['rev-parse', '--verify', '--quiet', 'refs/heads/' + name])).code === 0;
    if (exists && !m.mode) { return { exists: true }; }
    const args = m.mode === 'checkout' ? ['checkout', name, '--'] : m.mode === 'overwrite' ? ['checkout', '-B', name] : ['checkout', '-b', name];
    let r = await streamed(args, m, origin);
    let out = r.all;
    if (r.code === 0 && m.sync && m.remote && remotes.includes(m.remote)) {
      const p = await streamed(['push', '-u', m.remote, name], m, origin);
      out += p.all;
      r = p;
      if (p.code !== 0 && AUTH_RE.test(p.stderr)) {
        const repo = apiRepo();
        if (repo && typeof repo.push === 'function') {
          try { await repo.push(m.remote, name, true); out += '\nPushed with VS Code\'s Git credentials.\n'; r = { code: 0 }; } catch (e) { out += msgOf(e) + '\n'; }
        }
      }
    }
    await afterChange();
    return { ok: r.code === 0, output: out };
  }

  // ---- diffs ------------------------------------------------------------------------------------
  const DIFF_OPTS = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/'];

  async function untrackedDiff(p, context) {
    const abs = path.join(root, p);
    let st;
    try { st = await fsp.stat(abs); } catch (_) { return { text: '', missing: true }; }
    if (st.isDirectory()) { return { text: '', dir: true }; }
    if (st.size > MAX_UNTRACKED_BYTES) { return { text: '', tooLarge: st.size }; }
    const r = await git(['diff', '--no-index', '-U' + context, ...DIFF_OPTS, '--', '/dev/null', p], { maxBytes: MAX_DIFF_BYTES });
    return { text: r.stdout, truncated: r.truncated };
  }

  /** Diff text of one status entry. */
  async function diffText(p, staged, context, ignoreWs) {
    const f = fileOf(p) || { path: p, x: ' ', y: 'M', untracked: false };
    if (!staged && f.untracked) {
      if (f.dir) {
        const ls = await git(['ls-files', '--others', '--exclude-standard', '-z', '--', p]);
        const list = ls.stdout.split('\0').filter(Boolean);
        const texts = [];
        let truncated = list.length > 100;
        for (const q of list.slice(0, 100)) {
          const d = await untrackedDiff(q, context);
          if (d.tooLarge) { texts.push('diff --git a/' + q + ' b/' + q + '\nnew file mode 100644\nBinary files /dev/null and b/' + q + ' differ\n'); }
          else { texts.push(d.text); }
          if (d.truncated) { truncated = true; }
        }
        return { text: texts.join(''), truncated, untracked: true };
      }
      const d = await untrackedDiff(p, context);
      return Object.assign(d, { untracked: true });
    }
    const args = ['diff'];
    if (staged) { args.push('--cached'); }
    args.push('-U' + context, ...DIFF_OPTS);
    if (ignoreWs) { args.push('-w'); }
    args.push('--', p);
    const r = await git(args, { maxBytes: MAX_DIFF_BYTES });
    if (r.code !== 0 && !r.stdout) { throw new Error(r.stderr.trim() || 'git diff failed'); }
    return { text: r.stdout, truncated: r.truncated };
  }

  const ctxLines = (c) => (c === 'all' ? 999999 : Math.max(0, Math.min(999999, parseInt(c, 10) || 5)));

  async function diff(m) {
    needRepo();
    const paths = cleanPaths(m.paths).slice(0, 50);
    const context = ctxLines(m.context);
    const out = [];
    for (const p of paths) {
      const f = fileOf(p);
      const d = await diffText(p, !!m.staged, context, !!m.ignoreWs);
      const parsed = parseDiff(d.text || '');
      out.push({
        path: p, hash: sha1(d.text || ''), untracked: !!d.untracked, tooLarge: d.tooLarge || 0, truncated: !!d.truncated,
        conflict: !!(f && f.conflict), files: parsed.map(slimFile),
      });
    }
    return { items: out, staged: !!m.staged };
  }
  const slimFile = (f) => ({
    oldPath: f.oldPath, newPath: f.newPath, binary: f.binary, combined: f.combined, newFile: f.newFile, deleted: f.deleted,
    modes: f.modes, rename: f.rename,
    hunks: f.hunks.map((h) => ({ header: h.header, lines: h.lines })),
  });

  /** Stage / unstage / discard chunks or lines. m: { path, staged, context, hash, action, sel: { [h]: true|[lines] } } */
  async function applyLines(m) {
    needRepo();
    const p = cleanPaths([m.path])[0];
    if (!p) { throw new Error('Invalid path'); }
    if (m.ignoreWs) { throw new Error('Changes cannot be staged or discarded while whitespace is ignored.'); }
    const staged = !!m.staged;
    const action = m.action;
    if (!['stage', 'unstage', 'discard'].includes(action)) { throw new Error('Unknown action'); }
    if ((action === 'unstage') !== staged) { throw new Error('Invalid action for this view'); }
    const f = fileOf(p);
    if (f && f.conflict) { throw new Error('Resolve the merge conflict in this file, then stage the whole file.'); }
    const d = await diffText(p, staged, ctxLines(m.context), false);
    if (sha1(d.text || '') !== m.hash) { await refresh(); return { stale: true, status }; }
    if (d.untracked) {
      if (action === 'stage') { await stage([p]); return afterChange(); }
      throw new Error('This file is not tracked by Git yet. Use Revert to delete it.');
    }
    const files = parseDiff(d.text);
    if (files.length !== 1) { throw new Error('Nothing to apply.'); }
    const fd = files[0];
    if (fd.binary || fd.combined) { throw new Error('Chunks of this file cannot be staged; stage the whole file instead.'); }
    const sel = m.sel || {};
    const patch = buildPatch(fd, sel, action !== 'stage');
    if (!patch) { return { status, nothing: true }; }
    const partial = Object.keys(sel).length < fd.hunks.length || Object.values(sel).some((v) => v !== true);
    if (partial && ((staged && fd.deleted) || (!staged && fd.newFile && f && f.x === '?'))) {
      throw new Error('Part of a deleted file cannot be unstaged; unstage the whole file instead.');
    }
    if (action === 'discard') {
      const ans = await ctx.confirm('Are you sure you want to discard the selected changes?\n\nThis action cannot be undone.', 'Discard');
      if (ans !== 'Discard') { return { status, cancelled: true }; }
    }
    const args = ['apply', '--recount', '--whitespace=nowarn'];
    if (action !== 'discard') { args.push('--cached'); }
    if (action !== 'stage') { args.push('-R'); }
    args.push('-');
    const r = await git(args, { input: patch });
    if (r.code !== 0) { throw new Error('git apply failed:\n' + (r.stderr || r.stdout).trim()); }
    return afterChange();
  }

  /** Stage All / Unstage All / Discard All of the shown files. */
  async function fileAction(m) {
    needRepo();
    const paths = cleanPaths(m.paths);
    if (!paths.length) { return { status }; }
    if (m.action === 'stage') { await stage(paths); return afterChange(); }
    if (m.action === 'unstage') { await unstage(paths); return afterChange(); }
    if (m.action === 'discard') {
      const files = paths.map((p) => fileOf(p)).filter(Boolean);
      if (files.some((f) => f.untracked)) { return revert(paths); }
      const ans = await ctx.confirm('All unstaged changes to ' + (paths.length === 1 ? "'" + paths[0] + "'" : 'the selected files') +
        ' will be lost.\n\nAre you sure you want to continue?', 'Discard All');
      if (ans !== 'Discard All') { return { status, cancelled: true }; }
      for (const c of chunks(paths, 200)) { await check(await git(['checkout', '--', ...c]), 'git checkout'); }
      return afterChange();
    }
    throw new Error('Unknown action');
  }

  // ---- history ----------------------------------------------------------------------------------
  const LOG_FMT = '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1e';
  function parseLog(text) {
    return text.split('\x1e').map((s) => s.replace(/^\n/, '')).filter(Boolean).map((s) => {
      const [sha, parents, author, email, at, refs, subject] = s.split('\x1f');
      return { sha, parents: parents ? parents.split(' ') : [], author, email, time: +at * 1000, refs: parseRefs(refs, remotes), subject: subject || '' };
    });
  }

  async function history(m) {
    needRepo();
    if (status && status.unborn) { return { commits: [], total: 0, graph: false }; }
    const skip = Math.max(0, parseInt(m.skip, 10) || 0);
    const limit = Math.max(1, Math.min(1000, parseInt(m.limit, 10) || 100));
    const rev = m.rev === '(all)' ? ['--all'] : [typeof m.rev === 'string' && m.rev && !m.rev.startsWith('-') ? m.rev : 'HEAD'];
    const filter = m.path ? cleanPaths([m.path]) : [];
    const pathArgs = filter.length ? ['--', filter[0] || '.'] : ['--'];
    const query = String(m.query || '').trim().toLowerCase();
    if (!query) {
      const count = await git(['rev-list', '--count', ...rev, ...pathArgs]);
      const total = parseInt(count.stdout, 10) || 0;
      const withGraph = !filter.length && skip + limit <= GRAPH_LIMIT;
      const args = ['log', '--topo-order', LOG_FMT];
      if (withGraph) { args.push('--max-count=' + (skip + limit)); } else { args.push('--skip=' + skip, '--max-count=' + limit); }
      const r = await check(await git([...args, ...rev, ...pathArgs]), 'git log');
      let commits = parseLog(r.stdout);
      if (withGraph) { computeGraph(commits); commits = commits.slice(skip, skip + limit); }
      return { commits, total, graph: withGraph };
    }
    const r = await check(await git(['log', '--topo-order', LOG_FMT, '--max-count=' + MAX_LOG, ...rev, ...pathArgs]), 'git log');
    const all = parseLog(r.stdout).filter((c) => c.subject.toLowerCase().includes(query) || c.author.toLowerCase().includes(query) ||
      c.email.toLowerCase().includes(query) || c.sha.startsWith(query) || c.refs.some((x) => x.name.toLowerCase().includes(query)));
    return { commits: all.slice(skip, skip + limit), total: all.length, graph: false };
  }

  async function show(m) {
    needRepo();
    const sha = String(m.sha || '');
    if (!/^[0-9a-f]{4,64}$/i.test(sha)) { throw new Error('Invalid commit'); }
    const info = await check(await git(['show', '-s', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1f%b', sha]), 'git show');
    const [full, parents, author, email, at, refs, subject, body] = info.stdout.split('\x1f');
    const ps = parents ? parents.trim().split(' ').filter(Boolean) : [];
    let base = ps[0];
    if (!base) {
      const e = await git(['hash-object', '-t', 'tree', '/dev/null']);
      base = e.stdout.trim() || '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
    }
    const args = ['diff', '-U' + ctxLines(m.context), '--no-color', '--no-ext-diff', '-M', '--src-prefix=a/', '--dst-prefix=b/', base, full];
    if (m.path) { const pf = cleanPaths([m.path]); if (pf.length) { args.push('--', pf[0]); } }
    const d = await git(args, { maxBytes: MAX_DIFF_BYTES * 2 });
    return {
      sha: full, parents: ps, author, email, time: +at * 1000, refs: parseRefs(refs, remotes), subject, body: (body || '').replace(/\s+$/, ''),
      files: parseDiff(d.stdout).map(slimFile), truncated: d.truncated,
    };
  }

  async function pickFilter(m) {
    needRepo();
    const res = await vscode.window.showOpenDialog({
      defaultUri: vscode.Uri.file(root), canSelectFiles: !m.dir, canSelectFolders: !!m.dir, canSelectMany: false,
      openLabel: 'Filter', title: m.dir ? 'Filter by Directory' : 'Filter by File',
    });
    if (!res || !res[0]) { return { path: null }; }
    let real = res[0].fsPath;
    try { real = await fsp.realpath(real); } catch (_) { /* keep */ }
    let rootReal = root;
    try { rootReal = await fsp.realpath(root); } catch (_) { /* keep */ }
    const rel = path.relative(rootReal, real).split(path.sep).join('/');
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      vscode.window.showWarningMessage('The selected path is not inside the Git repository.');
      return { path: null };
    }
    return { path: rel || '.' };
  }

  function openShell() {
    needRepo();
    const t = vscode.window.createTerminal({ name: 'Shell', cwd: root });
    t.show();
  }
  async function openFile(m) {
    needRepo();
    const p = cleanPaths([m.path])[0];
    if (!p) { return; }
    const abs = path.join(root, p.replace(/\/$/, ''));
    try {
      const st = await fsp.stat(abs);
      if (st.isDirectory()) { await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(abs)); return; }
    } catch (_) {
      vscode.window.showWarningMessage("'" + p + "' does not exist in the working tree.");
      return;
    }
    await vscode.window.showTextDocument(vscode.Uri.file(abs), { preview: false });
  }

  // ---- request table (shared by the tab and the Review Changes panel) --------------------------
  const ops = {
    status: async () => { await refresh(); return { status }; },
    refresh: async () => { await refresh(); return { status }; },
    stage: async (m) => { await stage(m.paths); return afterChange(); },
    unstage: async (m) => { await unstage(m.paths); return afterChange(); },
    toggle: async (m) => { if (m.stage) { await stage(m.paths); } else { await unstage(m.paths); } return afterChange(); },
    revert: (m) => revert(m.paths),
    ignoreInfo: (m) => ignoreInfo(m.paths),
    saveIgnore: (m) => saveIgnore(m.file, m.content),
    pull: (m, origin) => pull(m, origin),
    push: (m, origin) => push(m, origin),
    commit: (m, origin) => commit(m, origin),
    lastMessage: async () => {
      needRepo();
      const r = await git(['log', '-1', '--format=%B']);
      return { message: r.code === 0 ? r.stdout.replace(/\s+$/, '') : '' };
    },
    branches: () => branches(),
    checkout: (m) => checkout(m),
    newBranch: (m, origin) => newBranch(m, origin),
    remotes: async () => { await refresh(); return { remotes, upstream: status && status.upstream }; },
    cancelOp: (m) => {
      const c = running.get(m.opId);
      if (c) { try { c.kill('SIGTERM'); } catch (_) { /* gone */ } }
      return { ok: true };
    },
    shell: () => { openShell(); return {}; },
    openFile: (m) => openFile(m),
    openReview: (m) => { openReview({ view: m.view, paths: m.paths, filter: m.filter }); return {}; },
    diff: (m) => diff(m),
    applyLines: (m) => applyLines(m),
    fileAction: (m) => fileAction(m),
    history: (m) => history(m),
    show: (m) => show(m),
    pickFilter: (m) => pickFilter(m),
  };

  for (const [type, fn] of Object.entries(ops)) {
    ctx.on(type, (m) => fn(m || {}, (t, d) => ctx.post(t, d)));
  }
  ctx.onReady(() => { ctx.post('status', { status }); });

  // ---- Review Changes panel --------------------------------------------------------------------
  function reviewHtml(webview) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const media = (f) => webview.asWebviewUri(vscode.Uri.joinPath(ext.extensionUri, 'media', ...f.split('/')));
    return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${media('panes.css')}">
<link rel="stylesheet" href="${media('dialogs/git/review.css')}">
<title>RStudio: Review Changes</title>
</head><body class="rv-body">
<div id="rv"></div>
<script nonce="${nonce}" src="${media('icons.js')}"></script>
<script nonce="${nonce}" src="${media('tabs/git.js')}"></script>
<script nonce="${nonce}" src="${media('dialogs/git/review.js')}"></script>
</body></html>`;
  }

  function openReview(opts) {
    opts = opts || {};
    if (!root) {
      vscode.window.showInformationMessage('Version control is not enabled for this folder: it is not inside a Git repository.');
      return;
    }
    if (panel) {
      panel.reveal(panel.viewColumn || vscode.ViewColumn.Active, false);
      panelPost('focus', opts);
      return;
    }
    panelReady = false;
    panelQueue = [];
    pendingFocus = opts;
    panel = vscode.window.createWebviewPanel('rstudio.git.review', 'RStudio: Review Changes', { viewColumn: vscode.ViewColumn.Active, preserveFocus: false }, {
      enableScripts: true, retainContextWhenHidden: true, enableFindWidget: true,
      localResourceRoots: [vscode.Uri.joinPath(ext.extensionUri, 'media')],
    });
    panel.iconPath = vscode.Uri.joinPath(ext.extensionUri, 'media', 'dialogs', 'git', 'git.svg');
    const p = panel;
    p.webview.onDidReceiveMessage(async (m) => {
      if (!m || typeof m !== 'object') { return; }
      if (m.type === 'ready') {
        panelReady = true;
        p.webview.postMessage({ type: 'init', status, focus: pendingFocus || {} });
        pendingFocus = null;
        while (panelQueue.length) { p.webview.postMessage(panelQueue.shift()); }
        return;
      }
      if (m.type === 'close') { p.dispose(); return; }
      const fn = ops[m.type];
      let result;
      let error;
      try {
        result = fn ? await fn(m, (t, d) => { if (panel === p) { p.webview.postMessage(Object.assign({}, d, { type: t })); } }) : undefined;
      } catch (e) {
        error = msgOf(e);
      }
      if (m.reqId !== undefined && panel === p) { p.webview.postMessage({ type: '__reply', reqId: m.reqId, result, error }); }
    }, null, ext.subscriptions);
    p.onDidDispose(() => { if (panel === p) { panel = undefined; panelReady = false; } }, null, ext.subscriptions);
    p.webview.html = reviewHtml(p.webview);
    if (vscode.workspace.getConfiguration('rstudio.git').get('reviewChangesWindow', 'editor') === 'window') {
      vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow').then(() => {}, () => {});
    }
  }

  // ---- commands ---------------------------------------------------------------------------------
  function activeRel() {
    const ed = vscode.window.activeTextEditor;
    if (!ed || ed.document.uri.scheme !== 'file' || !root) { return null; }
    const rel = path.relative(root, ed.document.uri.fsPath).split(path.sep).join('/');
    return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel;
  }
  function tabCommand(name) {
    if (!root) {
      vscode.window.showInformationMessage('Version control is not enabled for this folder: it is not inside a Git repository.');
      return;
    }
    ctx.select();
    ctx.post('command', { name });
  }
  const reg = (id, fn) => disposables.push(vscode.commands.registerCommand(id, (...a) => {
    try { return fn(...a); } catch (e) { vscode.window.showErrorMessage(msgOf(e)); return undefined; }
  }));
  reg('rstudio.git.commit', () => openReview({ view: 'changes' }));
  reg('rstudio.git.reviewChanges', (arg) => openReview(Object.assign({ view: 'changes' }, arg && typeof arg === 'object' && !arg.fsPath ? arg : {})));
  reg('rstudio.git.diffActive', () => { const rel = activeRel(); openReview({ view: 'changes', paths: rel ? [rel] : [] }); });
  reg('rstudio.git.history', () => openReview({ view: 'history' }));
  reg('rstudio.git.historyActive', () => { const rel = activeRel(); openReview({ view: 'history', filter: rel || undefined }); });
  reg('rstudio.git.revertActive', async () => {
    const rel = activeRel();
    if (!rel) { vscode.window.showInformationMessage('The active document is not inside the Git repository.'); return; }
    await refresh();
    if (!fileOf(rel)) { vscode.window.showInformationMessage("'" + rel + "' has no changes to revert."); return; }
    try { await revert([rel]); } catch (e) { vscode.window.showErrorMessage(msgOf(e)); }
  });
  reg('rstudio.git.pull', () => tabCommand('pull'));
  reg('rstudio.git.pullRebase', () => tabCommand('pullRebase'));
  reg('rstudio.git.push', () => tabCommand('push'));
  reg('rstudio.git.newBranch', () => tabCommand('newBranch'));
  reg('rstudio.git.shell', () => { try { openShell(); } catch (e) { vscode.window.showInformationMessage(msgOf(e)); } });
  reg('rstudio.git.refresh', () => detect());
  reg('rstudio.git.show', () => { if (root) { ctx.select(); } else { vscode.window.showInformationMessage('This folder is not inside a Git repository.'); } });

  // ---- events -----------------------------------------------------------------------------------
  disposables.push(vscode.workspace.onDidChangeWorkspaceFolders(() => { detect(); }));
  disposables.push(vscode.window.onDidChangeWindowState((w) => { if (w.focused) { if (root) { scheduleRefresh(100); } else { detect(); } } }));
  disposables.push(vscode.workspace.onDidSaveTextDocument(() => { if (root) { scheduleRefresh(200); } }));
  // R may create a repository (usethis::use_git()): look again after R commands while we have none.
  try { ctx.onRState(() => { if (!root) { clearTimeout(detect.t); detect.t = setTimeout(detect, 500); } }); } catch (_) { /* no R */ }
  // The git extension activates after us: hook its events and its git path once it is there.
  (async () => {
    try {
      const gx = vscode.extensions.getExtension('vscode.git');
      if (gx && !gx.isActive) { await gx.activate(); }
      const api = gitApi();
      if (api) {
        if (api.onDidOpenRepository) { disposables.push(api.onDidOpenRepository(() => { if (!root) { detect(); } else { hookRepo(); } })); }
        if (api.git && api.git.path) { gitPath = api.git.path; }
      }
    } catch (_) { /* git extension disabled */ }
    await detect();
  })().catch(() => {});
  ext.subscriptions.push({
    dispose: () => {
      disposables.forEach((d) => { try { d.dispose(); } catch (_) { /* ignore */ } });
      if (watcher) { watcher.dispose(); }
      if (repoSub) { repoSub.dispose(); }
      clearTimeout(refreshTimer);
      for (const c of running.values()) { try { c.kill(); } catch (_) { /* gone */ } }
    },
  });
}

module.exports = { activate, parseStatus, parseDiff, buildPatch, parseBranchLine, aheadText, computeGraph, parseRefs, runGit };
