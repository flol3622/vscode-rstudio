# RStudio Mode: how the extension is put together (read before changing anything)

Goal of the product: VS Code (profile "RStudio") that looks and behaves like RStudio, with Claude Code as the
only addition. Plain JavaScript, no build step, no npm runtime dependencies (VS Code API + Node built-ins).

## Layout of the code

| path | what |
|---|---|
| `extension.js` | activation: commands, console bootstrap, layout, then loads `lib/panes.js` and every `lib/features/*.js` |
| `lib/panes.js` + `media/panes.js|css`, `media/icons.js` | the RStudio right-hand panes (one webview, two panes with tabs). Tab contract: `media/TABS.md` |
| `lib/tabs/<id>.js` + `media/tabs/<id>.js` | one tab each: environment, history, connections, build, git, files, plots, packages, help, viewer |
| `lib/features/<name>.js` | everything else (source pane tools, console/session, dialogs, menus, ...). `activate(context, api)` |
| `contrib/<name>.json` | the `package.json` "contributes" of a feature (commands, menus, keybindings, configuration, ...) |
| `package.base.json` | the base manifest. `package.json` is GENERATED: `node tools/build-manifest.js` merges base + contrib/*.json |
| `R/rstudio-site.R` | R side (site profile of the console): history, panes bridge, help/viewer routing |
| `R/features/<name>.R` | R side of a feature, sourced into the bridge environment at startup (see below) |
| `media/dialogs/...` | webview dialogs (if you build one, put its files here) |
| `../profile/settings.json`, `../profile/keybindings.json` | the VS Code profile (user settings/keybindings, win over extension defaults) |

Never edit `package.json` by hand (it is regenerated). Never edit another feature's files. Shared files
(`extension.js`, `lib/panes.js`, `media/panes.*`, `media/icons.js`, `R/rstudio-site.R`, `package.base.json`,
`profile/*`) are owned by the integrator: if you need a change there, describe it precisely in your report.
Exception: a task may explicitly give you a shared file.

## `api` given to `lib/features/*.js`

`activate(context, api)` (may be async; must not throw; wrap event handlers in try/catch):

- `api.sendToConsole(text, execute, focus)` paste (`execute=false`) or run code in the R console. RStudio echoes
  the code it runs for you (e.g. `setwd("~/x")`, `devtools::check()`): do the same.
- `api.ensureConsole(preserveFocus)` → the R console terminal (creates it via the R extension if needed);
  `api.rTerminals()`, `api.isRTerminal(t)`, `api.restartR()`, `api.focusConsole()`, `api.clearConsole()`.
- `api.panes`: `select(tabId, zoom)` show a tab of the right-hand panes; `reveal(focus)`;
  `rState()` / `onRState(fn)` R state after every top-level command: `{ pid, version, wd, home, tempdir,
  libPaths[], attached[], loaded[], helpPort, searchPath[] }` (undefined before an R console ran);
  `rEnv()` / `onREnv(fn)` global environment listing; `onREvent(type, fn)` events emitted by R (see below);
  `rpc(cmd, params, timeoutMs)` → JSON from the R session (answers only while R is idle at the prompt);
  `helpBase()` (R help server through the proxy), `fileUrl(absPath)` (serve a local file to a webview iframe).
- `api.setREnv(name, value)` environment variable for R consoles started afterwards (read it in `R/features/*.R`);
  use the prefix `RSTUDIO_MODE_`.
- `api.hgd` `{ port, token }` (httpgd of the Plots tab), `api.historyFile`.
- `api.R_LANGUAGES` Set of language ids treated as R documents (`r`, `rmd`, `quarto`).
- Utilities in `lib/rutil.js`: `rBinaries()`, `run(file, args)`, `rscriptJson(code)` (Rscript, prints JSON between
  `<<<RSM>>>` markers), `rVersion()`, `tildePath(p)`, `sleep(ms)`, `activateR()`.

## R side: `R/features/<name>.R`

Evaluated once at console startup inside the bridge environment, so these are in scope: `emit(type, ...)`
(sends an event to the extension: `api.panes.onREvent(type, fn)` receives `{ type, time, ... }`), `js(x)` (JSON),
`arr(x)` (force a JSON array), `commands` (add rpc commands: `commands$foo <- function(q) list(...)`, `q` = named
list of query strings; call from the extension with `api.panes.rpc('foo', { a: 1 })`), `hooks` (functions run after
every top-level command: `hooks$foo <- function() ...`; keep them fast), `rsm` (the environment itself).
Use only base R / recommended packages unless you check `requireNamespace()` first. Never print anything at
startup. Never change user-visible R behaviour beyond what the feature needs.

## Webviews (dialogs, panels)

Look like RStudio (light "Modern" theme, 12px system font, gray dialog chrome, blue default buttons, OK/Cancel
at the bottom right). Use a strict CSP (`default-src 'none'`, scripts with a nonce from your media folder),
`localResourceRoots` limited to the extension's media folder. Reuse `media/icons.js` (`RS_ICONS`) if useful by
loading it as a script. Keyboard: Enter = OK, Escape = Cancel, sensible tab order.

## Testing

- `node --check` on every file; `node tools/build-manifest.js` and `node tools/build-keybindings-doc.js` must succeed.
- R code: run a separate R process. The bridge can be exercised with
  `RSTUDIO_MODE_DIR=<tmpdir> RSTUDIO_MODE_TOKEN=tok R_PROFILE=<ext>/R/rstudio-site.R R --interactive --no-save --no-restore -q < script.R`
  (then call `http://127.0.0.1:<tools:::httpdPort()>/custom/rsm/<cmd>?token=tok` while it sleeps).
- In VS Code: use a separate instance (`--user-data-dir`, `--extensions-dir`), with `--remote-debugging-port` to drive
  it and `--enable-proposed-api=local.rstudio-mode` for inline chunk output.
