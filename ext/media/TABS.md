# Writing a tab for the RStudio panes

The right column of VS Code shows ONE webview view (`rstudio.panes`) that draws RStudio's two right-hand
panes: top = Environment, History, Connections, Build (package projects only), Git (Git repositories only);
bottom = Files, Plots, Packages, Help, Viewer (the user can rearrange them: setting `rstudio.panes.layout`).
Read `../FEATURES.md` too (manifest fragments in `contrib/`, R-side features, testing rules). The shell (tab strips,
splitter, minimize/maximize, toolbars, menus, messaging) is done. Each tab is two files:

| part | file | runs in |
|---|---|---|
| UI | `media/tabs/<id>.js` | the webview (browser, no Node, no imports; plain ES2020 in an IIFE) |
| logic | `lib/tabs/<id>.js` | the extension host (Node, `require('vscode')`), exports `activate(ctx)` |

Do NOT edit shared files: `media/panes.js`, `media/panes.css`, `media/icons.js`, `lib/panes.js`,
`extension.js`, `package.json`, `R/rstudio-site.R`. If you need a change there, say so in your report.
Read them to understand the API (they are short). Plain JavaScript, no build step, no npm dependencies.

## Look and feel

Match RStudio (light "Modern" theme) as closely as possible: compact 12px UI font, toolbar of small colored
icons (some with text labels, e.g. "Import Dataset ▾", "Export ▾", "To Console"), sticky gray table headers,
22px rows, section header rows, blue links. Use the classes in `media/panes.css`
(`rs-table`, `section`, `selected`, `icon`, `num`, `empty-msg`, `mono`, `muted`, `link`, `crumbs`, `frame-wrap`,
`ttext`). Tab-specific CSS: inject one `<style>` element in `init` with selectors prefixed by your tab
(e.g. `.env-...`). Icons: `api.icons.<name>` (see `media/icons.js`); for an icon that does not exist, define
the SVG string in your own file in the same style (16x16 viewBox, class "ic").

## Webview side: `media/tabs/<id>.js`

```js
(function () {
  'use strict';
  RS.tab({
    id: 'environment',
    title: 'Environment',
    init(api) { /* build toolbar + content once */ },
  });
})();
```

`api`:

- `api.el` content element (scrolls; add class `no-scroll` to manage scrolling yourself). `api.toolbar`,
  `api.toolbar2`: the two toolbar rows (a row with no children is hidden).
- `api.h(tag, attrs, ...children)` DOM builder (`attrs`: class, text, html, style object, onClick..., any attribute).
- `api.esc(s)` HTML escape, `api.fmtSize(bytes)`.
- `api.button({ icon, label, title, onClick, menu })` → `<button>` with `.setDisabled(b)`, `.setLabel(s)`,
  `.setIcon(name)`, `.setTitle(s)`, `.setPressed(b)`. With `menu` (array or function returning one) it opens a
  drop-down: items `{ label, icon, onClick, checked, disabled, hint }`, `{ separator: true }`, `{ header: 'x' }`.
- `api.sep()`, `api.spacer()` toolbar separator / flexible space.
- `api.searchBox({ placeholder, onInput(v), onEnter(v), width, delay })` → `{ el, input, value(), set(v) }`.
- `api.menu(anchorEl, items)`, `api.contextMenu(mouseEvent, items)`.
- `api.post(type, data)` message to the extension part. `api.request(type, data)` → Promise of the
  handler's return value (rejects with the thrown error). `api.on(type, fn)` messages from the extension.
- `api.state.get(key, def)` / `api.state.set(key, value)` persisted UI state (survives reloads).
- `api.select()` make this tab active; `api.isActive()`, `api.isVisible()`; `api.onShow(fn)` called when the tab
  becomes visible and when the pane is resized.
- `api.icons`, `api.fileIcon(name, isDir)`, `api.openExternal(url)`.

The webview CSP allows: scripts only from the extension's media folder (no inline event-handler attributes,
no `eval`), inline `<style>`, images from `http://127.0.0.1:*` and `data:`/`blob:`, iframes from
`http://127.0.0.1:*`, `http://localhost:*`, `https:`, fetch to `http://127.0.0.1:*`.

## Extension side: `lib/tabs/<id>.js`

```js
'use strict';
const vscode = require('vscode');
function activate(ctx) { /* ... */ }
module.exports = { activate };
```

`ctx` (see the TabContext doc comment in `lib/panes.js`):

- `ctx.post(type, data)` (a field named `type` or `tab` in `data` is overwritten: use another name), `ctx.on(type, fn)` (return value/promise = reply to `api.request`),
  `ctx.onReady(fn)` webview (re)loaded → post your full state again (the webview may reload at any time).
- `ctx.select()` activate this tab and reveal the panes without taking focus.
- `ctx.rState()` / `ctx.onRState(fn)`: written by R after every top-level command (undefined until an R
  console started): `{ pid, version, wd, home, tempdir, libPaths[], attached[] (package names on the search
  path), loaded[] (namespaces), helpPort, searchPath[] }`.
- `ctx.rEnv()` / `ctx.onREnv(fn)`: global environment listing `{ objects: [{ name, group: 'data'|'values'|'functions',
  cls, type, length, size (bytes), value (RStudio-style summary), expandable, dims }], truncated }`.
- `ctx.onREvent(type, fn)`: `'help'` `{ path }` (R help server path, e.g. `/library/stats/html/lm.html`),
  `'viewer'` `{ url, local, kind }` (local = absolute file path of an .html file; else an http URL),
  `'open'` (handled by the core).
- `ctx.rpc(cmd, params)` → JSON from the running R session (only answers while R is idle at the prompt; rejects
  otherwise or when there is no session). Commands: `env` `{env}` (`.GlobalEnv` or a `search()` entry such as
  `package:stats`) → `{ objects, truncated }`; `str` `{name, env}` → `{ lines[] }` (str() of the object, one line
  per element, first line dropped); `help` `{topic, package?}` → `{ path }`; `topics` `{q}` → `{ topics[] }`
  (apropos prefix matches); `state` → state (forces a refresh); `ping`.
- `ctx.sendToConsole(text, execute, focus)` paste (execute=false) or run code in the R console (RStudio echoes
  the code it runs for you, e.g. `View(df)`, `library(x)`, `setwd("~/x")`: do the same).
- `ctx.helpBase()` → `http://127.0.0.1:<port>`: R's help server through a proxy (append a help path).
  Help pages there have a script injected that posts `{ rsm: 'nav', href, title }`, `{ rsm: 'external', href }`,
  `{ rsm: 'findRequest' }` to the parent window, and obeys `{ rsm: 'back' | 'forward' | 'print' }` and
  `{ rsm: 'find', text, back }` sent with `iframe.contentWindow.postMessage(msg, '*')`.
- `ctx.fileUrl(absPath)` → URL that serves a local file (for the Viewer iframe; relative links work).
- `ctx.setVisible(bool)` show/hide the tab (optional tabs — build, git — start hidden; RStudio shows them only
  when they apply).
- `ctx.visible()`, `ctx.confirm(text, ...buttons)` (modal; resolves to the clicked label or undefined),
  `ctx.context` (ExtensionContext), `ctx.shared` `{ sendToConsole, hgd: { port, token } (httpgd, Plots),
  historyFile (History), ensureConsole(preserveFocus), rTerminals() }`.
- Cross-tab calls go through VS Code commands. Declare the commands, keybindings and settings of your tab in
  `contrib/tab-<id>.json` (merged into package.json by `node tools/build-manifest.js`).

Quote R strings with `JSON.stringify(s)` (valid R string literal). Paths sent to R: use `~/...` when under the
home directory, like RStudio.

Robustness: wrap handlers in try/catch, never throw out of `activate`, never block the extension host
(use async fs), and cope with no R session (show RStudio's empty states).
