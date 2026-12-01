'use strict';
// The RStudio panes: one webview view ("rstudio.panes") in the secondary side bar that draws RStudio's two
// right-hand panes (top: Environment, History; bottom: Files, Plots, Packages, Help, Viewer) with real tabs,
// a splitter and minimize/maximize buttons.
//
// Plumbing shared by the tabs:
//  - the R session (R/rstudio-site.R) writes state.json and env.json into a per-window directory after every
//    top-level command, and appends events (help pages, viewer URLs, ...) to events.jsonl;
//  - rpc(): JSON endpoint registered on R's own help server (works while R is idle at the prompt);
//  - a local HTTP server that proxies R's help server (and injects a small script so the Help tab can follow
//    navigation) and serves local files for the Viewer (htmlwidgets).
//
// Each tab has a webview part (media/tabs/<id>.js) and an extension part (lib/tabs/<id>.js); they talk through
// messages { tab, type, ... }. See the TabContext doc below.

const vscode = require('vscode');
const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');

const VIEW_ID = 'rstudio.panes';
// Every tab, in RStudio's default order. optional: hidden until its module calls ctx.setVisible(true)
// (RStudio only shows Build in package projects and Git in Git repositories).
const TABS = [
  { id: 'environment', quadrant: 'top' },
  { id: 'history', quadrant: 'top' },
  { id: 'connections', quadrant: 'top' },
  { id: 'build', quadrant: 'top', optional: true },
  { id: 'git', quadrant: 'top', optional: true },
  { id: 'files', quadrant: 'bottom' },
  { id: 'plots', quadrant: 'bottom' },
  { id: 'packages', quadrant: 'bottom' },
  { id: 'help', quadrant: 'bottom' },
  { id: 'viewer', quadrant: 'bottom' },
];

/** Tabs in display order with their pane, from the setting rstudio.panes.layout ({ top: [...], bottom: [...] }). */
function layoutTabs() {
  let conf;
  try { conf = vscode.workspace.getConfiguration('rstudio').get('panes.layout'); } catch (_) { conf = undefined; }
  const known = new Map(TABS.map((t) => [t.id, t]));
  const out = [];
  const seen = new Set();
  for (const q of ['top', 'bottom']) {
    const ids = conf && Array.isArray(conf[q]) ? conf[q] : [];
    for (const id of ids) {
      if (known.has(id) && !seen.has(id)) { seen.add(id); out.push(Object.assign({}, known.get(id), { quadrant: q })); }
    }
  }
  const hidden = new Set(conf && Array.isArray(conf.hidden) ? conf.hidden : []);
  for (const t of TABS) { if (!seen.has(t.id) && !hidden.has(t.id)) { out.push(Object.assign({}, t)); } }
  // stable: top tabs first, each pane in listed order
  return out.filter((t) => t.quadrant === 'top').concat(out.filter((t) => t.quadrant === 'bottom'));
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.eot': 'application/vnd.ms-fontobject', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.wasm': 'application/wasm',
  '.map': 'application/json', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return undefined;
  }
}

/**
 * @typedef TabContext  what lib/tabs/<id>.js receives in activate(ctx)
 * @property {vscode.ExtensionContext} context
 * @property {(type:string, data?:object) => void} post        message to this tab's webview part
 * @property {(type:string, fn:(msg:object)=>any) => void} on   handle a message from the webview part. When the webview
 *           used api.request(), the handler's return value (or promise) is sent back as the reply.
 * @property {() => void} onReady(fn)        webview (re)loaded: post your full state again
 * @property {() => void} select             make this tab the active one in its pane and reveal the panes (no focus)
 * @property {() => object|undefined} rState latest R state (state.json), undefined before an R session wrote one
 * @property {(fn) => void} onRState         R state changed
 * @property {() => object|undefined} rEnv   latest global environment listing (env.json)
 * @property {(fn) => void} onREnv
 * @property {(type:string, fn:(ev:object)=>void) => void} onREvent   'help' | 'viewer' | 'open'
 * @property {(cmd:string, params?:object, timeoutMs?:number) => Promise<object>} rpc  JSON endpoint in the R session
 * @property {(text:string, execute:boolean, focus:boolean) => Promise<void>} sendToConsole
 * @property {() => string} helpBase         http://127.0.0.1:<port>  (R's help server, through the proxy)
 * @property {(absPath:string) => string} fileUrl  URL of a local file, for iframes
 * @property {() => boolean} visible         the panes view is visible
 * @property {(text:string, ...items:string[]) => Thenable<string|undefined>} confirm  modal question
 */

function activatePanes(context, api) {
  const token = crypto.randomBytes(16).toString('hex');
  const dir = path.join((context.storageUri || context.globalStorageUri).fsPath, 'r-session');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['events.jsonl', 'state.json', 'env.json']) {
    try { fs.unlinkSync(path.join(dir, f)); } catch (_) { /* none */ }
  }
  fs.writeFileSync(path.join(dir, 'events.jsonl'), '');

  // ---- R session files ----------------------------------------------------------------------
  let rState;
  let rEnv;
  const stateFns = [];
  const envFns = [];
  const eventFns = {};
  let eventsOffset = 0;

  const fire = (fns, v) => fns.forEach((fn) => { try { fn(v); } catch (e) { console.warn('[rstudio-mode]', e); } });

  function readState() {
    const s = readJson(path.join(dir, 'state.json'));
    if (s && JSON.stringify(s) !== JSON.stringify(rState)) {
      rState = s;
      fire(stateFns, s);
    }
  }
  function readEnv() {
    const e = readJson(path.join(dir, 'env.json'));
    if (e && JSON.stringify(e) !== JSON.stringify(rEnv)) {
      rEnv = e;
      fire(envFns, e);
    }
  }
  function readEvents() {
    const file = path.join(dir, 'events.jsonl');
    let size;
    try { size = fs.statSync(file).size; } catch (_) { return; }
    if (size < eventsOffset) { eventsOffset = 0; }
    if (size === eventsOffset) { return; }
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size - eventsOffset);
    fs.readSync(fd, buf, 0, buf.length, eventsOffset);
    fs.closeSync(fd);
    const text = buf.toString('utf8');
    const end = text.lastIndexOf('\n');
    if (end < 0) { return; }
    eventsOffset += Buffer.byteLength(text.slice(0, end + 1));
    for (const line of text.slice(0, end).split('\n')) {
      let ev;
      try { ev = JSON.parse(line); } catch (_) { continue; }
      fire(eventFns[ev.type] || [], ev);
    }
  }
  let pending;
  const scan = () => {
    clearTimeout(pending);
    pending = setTimeout(() => { readState(); readEnv(); readEvents(); }, 40);
  };
  try {
    const w = fs.watch(dir, scan);
    context.subscriptions.push({ dispose: () => w.close() });
  } catch (_) { /* fall back to polling only */ }
  const poll = setInterval(() => { readState(); readEnv(); readEvents(); }, 1500);
  context.subscriptions.push({ dispose: () => clearInterval(poll) });

  // ---- RPC into R ---------------------------------------------------------------------------
  async function rpc(cmd, params, timeoutMs) {
    const port = rState && rState.helpPort;
    if (!port) {
      throw new Error('No R session');
    }
    const q = new URLSearchParams(Object.assign({}, params || {}, { token }));
    const res = await fetch('http://127.0.0.1:' + port + '/custom/rsm/' + cmd + '?' + q.toString(),
      { signal: AbortSignal.timeout(timeoutMs || 8000) });
    const body = await res.json();
    if (body && body.error) {
      throw new Error(body.error);
    }
    return body;
  }

  // ---- local server: help proxy + local files -----------------------------------------------
  const injectJs = fs.readFileSync(context.asAbsolutePath(path.join('media', 'help-inject.js')), 'utf8');
  const fsPrefix = '/__rsm_fs/' + token;
  let serverPort = 0;

  function allowedFile(p) {
    const roots = [];
    if (rState && rState.tempdir) { roots.push(path.dirname(rState.tempdir)); }
    for (const f of vscode.workspace.workspaceFolders || []) { if (f.uri.scheme === 'file') { roots.push(f.uri.fsPath); } }
    roots.push(require('os').homedir(), require('os').tmpdir(), '/private/var/folders', '/var/folders', '/tmp', '/private/tmp');
    if (rState && rState.libPaths) { roots.push(...rState.libPaths); }
    const real = path.resolve(p);
    return roots.some((r) => real === r || real.startsWith(r.endsWith('/') ? r : r + '/'));
  }

  function serveFile(req, res, rel) {
    let p;
    try { p = decodeURIComponent(rel.split('?')[0]); } catch (_) { p = rel; }
    if (!allowedFile(p)) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    fs.stat(p, (err, st) => {
      if (!err && st.isDirectory()) {
        p = path.join(p, 'index.html');
      }
      fs.readFile(p, (err2, data) => {
        if (err2) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(p).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
      });
    });
  }

  async function proxyHelp(req, res) {
    const port = rState && rState.helpPort;
    if (!port) {
      res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<p style="font:12px sans-serif;color:#888;padding:8px">Help is available once an R console is running.</p>');
      return;
    }
    try {
      const up = await fetch('http://127.0.0.1:' + port + req.url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
      const headers = {};
      up.headers.forEach((v, k) => {
        if (!['content-length', 'content-encoding', 'transfer-encoding', 'connection'].includes(k)) { headers[k] = v; }
      });
      headers['cache-control'] = 'no-store';
      const type = up.headers.get('content-type') || '';
      if (up.status >= 300 && up.status < 400 && up.headers.get('location')) {
        // R redirects to absolute http://127.0.0.1:<R port>/... : keep the browser on the proxy.
        headers.location = up.headers.get('location').replace(/^https?:\/\/(127\.0\.0\.1|localhost):\d+/, '');
        res.writeHead(up.status, headers);
        res.end();
        return;
      }
      if (/text\/html/i.test(type)) {
        let html = await up.text();
        // Help font size (Global Options > Appearance), in points like RStudio.
        let pt = 0;
        try { pt = Number(vscode.workspace.getConfiguration('rstudio').get('help.fontSize')) || 0; } catch (_) { pt = 0; }
        const style = pt > 0 ? '<style>body{font-size:' + (pt * 4 / 3).toFixed(1) + 'px}</style>' : '';
        const tag = style + '<script src="/__rsm/inject.js"></script>';
        html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, tag + '</head>') : tag + html;
        res.writeHead(up.status, headers);
        res.end(html);
        return;
      }
      res.writeHead(up.status, headers);
      res.end(Buffer.from(await up.arrayBuffer()));
    } catch (err) {
      res.writeHead(504, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<p style="font:12px sans-serif;color:#888;padding:8px">R did not answer (is the console busy?).</p>');
    }
  }

  const server = http.createServer((req, res) => {
    try {
      const url = req.url || '/';
      if (url.startsWith(fsPrefix + '/')) {
        serveFile(req, res, url.slice(fsPrefix.length));
      } else if (url === '/__rsm/inject.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(injectJs);
      } else {
        proxyHelp(req, res);
      }
    } catch (_) {
      try { res.writeHead(500); res.end(); } catch (__) { /* closed */ }
    }
  });
  const listening = new Promise((resolve) => {
    server.on('error', () => resolve(0));
    server.listen(0, '127.0.0.1', () => { serverPort = server.address().port; resolve(serverPort); });
  });
  context.subscriptions.push({ dispose: () => server.close() });

  const helpBase = () => 'http://127.0.0.1:' + serverPort;
  const fileUrl = (p) => helpBase() + fsPrefix + p.split('/').map(encodeURIComponent).join('/');

  // ---- webview view -------------------------------------------------------------------------
  let view;
  let ready = false;
  const queue = [];
  const handlers = {}; // tab -> type -> fn
  const readyFns = {}; // tab -> [fn]

  function postRaw(msg) {
    if (view && ready) {
      view.webview.postMessage(msg);
    } else {
      queue.push(msg);
      if (queue.length > 500) { queue.shift(); }
    }
  }

  function reveal(focus) {
    if (view) {
      view.show(!focus);
    } else {
      vscode.commands.executeCommand(VIEW_ID + '.focus').then(() =>
        vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup'), () => {});
    }
  }

  async function onMessage(m) {
    if (!m || typeof m !== 'object') { return; }
    if (m.tab === '*') {
      if (m.type === 'ready') {
        ready = true;
        for (const [id, v] of visibility) { view.webview.postMessage({ tab: '*', type: 'visibility', id, visible: v }); }
        while (queue.length) { view.webview.postMessage(queue.shift()); }
        for (const t of TABS) { fire(readyFns[t.id] || [], undefined); }
      } else if (m.type === 'visibilityRequest') {
        for (const [id, v] of visibility) { postRaw({ tab: '*', type: 'visibility', id, visible: v }); }
      } else if (m.type === 'layout') {
        await context.globalState.update('rstudio.panes.layout', m.layout);
      } else if (m.type === 'openExternal' && typeof m.url === 'string' && /^https?:/i.test(m.url)) {
        vscode.env.openExternal(vscode.Uri.parse(m.url));
      }
      return;
    }
    const fn = handlers[m.tab] && handlers[m.tab][m.type];
    let result;
    let error;
    try {
      result = fn ? await fn(m) : undefined;
    } catch (err) {
      error = err && err.message ? err.message : String(err);
    }
    if (m.reqId !== undefined) {
      postRaw({ tab: m.tab, type: '__reply', reqId: m.reqId, result, error });
    }
  }

  function html(webview) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const media = (f) => webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', f));
    const tabs = layoutTabs();
    const scripts = ['icons.js', 'panes.js'].concat(tabs.map((t) => 'tabs/' + t.id + '.js'))
      .filter((f) => fs.existsSync(path.join(context.extensionPath, 'media', f)));
    const layout = context.globalState.get('rstudio.panes.layout') || null;
    return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} http://127.0.0.1:* data: blob:; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src 'nonce-${nonce}'; frame-src http://127.0.0.1:* http://localhost:* https:; connect-src http://127.0.0.1:*;">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${media('panes.css')}">
</head><body>
<div id="app"></div>
<script nonce="${nonce}">window.RS_BOOT = ${JSON.stringify({ tabs: tabs.filter((t) => fs.existsSync(path.join(context.extensionPath, 'media', 'tabs', t.id + '.js'))), layout })};</script>
${scripts.map((s) => `<script nonce="${nonce}" src="${media(s)}"></script>`).join('\n')}
<script nonce="${nonce}">RS.start();</script>
</body></html>`;
  }

  context.subscriptions.push(vscode.window.registerWebviewViewProvider(VIEW_ID, {
    async resolveWebviewView(v) {
      await listening;
      view = v;
      ready = false;
      v.webview.options = {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
      };
      v.webview.onDidReceiveMessage(onMessage);
      v.onDidDispose(() => { if (view === v) { view = undefined; ready = false; } });
      v.webview.html = html(v.webview);
    },
  }, { webviewOptions: { retainContextWhenHidden: true } }));

  // Re-draw the panes when the tab layout setting changes.
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('rstudio.panes.layout') && view) {
      ready = false;
      view.webview.html = html(view.webview);
    }
  }));

  // ---- per-tab contexts ---------------------------------------------------------------------
  const visibility = new Map(); // optional tabs: id -> visible
  const confirm = (text, ...items) => vscode.window.showWarningMessage(text, { modal: true }, ...items);

  function tabContext(id) {
    handlers[id] = handlers[id] || {};
    readyFns[id] = readyFns[id] || [];
    return {
      id,
      context,
      post: (type, data) => postRaw(Object.assign({}, data || {}, { tab: id, type })),
      on: (type, fn) => { handlers[id][type] = fn; },
      onReady: (fn) => { readyFns[id].push(fn); },
      select: () => { postRaw({ tab: '*', type: 'select', id }); reveal(); },
      rState: () => rState,
      onRState: (fn) => stateFns.push(fn),
      rEnv: () => rEnv,
      onREnv: (fn) => envFns.push(fn),
      onREvent: (type, fn) => { (eventFns[type] = eventFns[type] || []).push(fn); },
      rpc,
      sendToConsole: api.sendToConsole,
      helpBase,
      fileUrl,
      visible: () => !!(view && view.visible),
      confirm,
      shared: api, // { sendToConsole, hgd: {port, token}, historyFile, ensureConsole, rTerminals, ... }
      /** Show or hide this tab (optional tabs start hidden). */
      setVisible: (v) => { visibility.set(id, !!v); postRaw({ tab: '*', type: 'visibility', id, visible: !!v }); },
    };
  }

  for (const t of TABS) {
    if (!fs.existsSync(path.join(__dirname, 'tabs', t.id + '.js'))) { continue; }
    try {
      // eslint-disable-next-line global-require
      require('./tabs/' + t.id).activate(tabContext(t.id));
    } catch (err) {
      console.warn('[rstudio-mode] tab ' + t.id + ': ' + (err && err.stack ? err.stack : err));
    }
  }

  // External links / files R asked to open ("open" events), e.g. browseURL("https://...") or a PDF.
  (eventFns.open = eventFns.open || []).push((ev) => {
    if (!ev || !ev.url) { return; }
    const uri = ev.local ? vscode.Uri.file(ev.url) : vscode.Uri.parse(ev.url);
    vscode.env.openExternal(uri);
  });

  /** Show a tab (Ctrl+3..9). zoom: maximize its pane (Ctrl+Shift+3..9). Takes the keyboard focus. */
  function select(id, zoom) {
    postRaw({ tab: '*', type: 'select', id, zoom: !!zoom });
    reveal(true);
  }

  return {
    dir, token, reveal, rpc, select,
    rState: () => rState,
    onRState: (fn) => stateFns.push(fn),
    rEnv: () => rEnv,
    onREnv: (fn) => envFns.push(fn),
    onREvent: (type, fn) => { (eventFns[type] = eventFns[type] || []).push(fn); },
    helpBase, fileUrl,
  };
}

module.exports = { activatePanes, TABS, VIEW_ID, layoutTabs };
