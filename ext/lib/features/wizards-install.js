'use strict';
// RStudio's Install Packages dialog: repository (CRAN) or package archive file, library, dependencies.
// Sends exactly the install.packages() call RStudio would run to the console.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { rscriptJson } = require('../rutil');

const DAY = 24 * 3600 * 1000;
const q = (s) => JSON.stringify(String(s));

// Package names of available.packages() for the configured repositories (CRAN when none is set).
const AVAILABLE_CODE = String.raw`local({
  r <- getOption("repos")
  if (is.null(r) || isTRUE(unname(r["CRAN"]) == "@CRAN@") || !length(r)) options(repos = c(CRAN = "https://cloud.r-project.org"))
  ap <- tryCatch(rownames(available.packages()), error = function(e) character())
  ap <- sort(unique(ap[grepl("^[A-Za-z0-9.]+$", ap)]))
  cat("<<<RSM>>>[", paste0('"', ap, '"', collapse = ","), "]<<<RSM>>>", sep = "")
})`;

/** The install.packages() call for the dialog's answers. */
function installCode(m, defaultLib, tilde) {
  const args = [];
  if (m.mode === 'file') {
    args.push(q(tilde(m.file)));
  } else {
    const names = m.packages || [];
    args.push(names.length === 1 ? q(names[0]) : 'c(' + names.map(q).join(', ') + ')');
  }
  if (m.lib && m.lib !== defaultLib) { args.push('lib = ' + q(tilde(m.lib))); }
  if (m.mode === 'file') { args.push('repos = NULL', 'type = "source"'); }
  else if (!m.deps) { args.push('dependencies = FALSE'); }
  return 'install.packages(' + args.join(', ') + ')';
}

function register(context, api, host) {
  const storageDir = context.globalStorageUri && context.globalStorageUri.fsPath;
  const cacheFile = storageDir ? path.join(storageDir, 'available-packages.json') : undefined;

  function readCache() {
    try {
      const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      return c && Array.isArray(c.packages) ? c : undefined;
    } catch (_) { return undefined; }
  }

  async function fetchAvailable() {
    const names = await rscriptJson(AVAILABLE_CODE);
    if (cacheFile && Array.isArray(names) && names.length) {
      try {
        fs.mkdirSync(storageDir, { recursive: true });
        fs.writeFileSync(cacheFile, JSON.stringify({ time: Date.now(), packages: names }));
      } catch (_) { /* cache is optional */ }
    }
    return names;
  }

  function writable(d) { try { fs.accessSync(d, fs.constants.W_OK); return true; } catch (_) { return false; } }

  let defaultLib = '';
  async function openInstall() {
    host.openDialog(context, {
      kind: 'install', title: 'Install Packages', script: 'install.js',
      init: async (panel) => {
        const libs = await host.libPaths(api);
        defaultLib = libs.find(writable) || libs[0] || '';
        const cache = readCache();
        const fresh = cache && Date.now() - cache.time < DAY;
        if (!fresh) {
          fetchAvailable().then((names) => { try { panel.webview.postMessage({ type: 'packages', packages: names }); } catch (_) { /* panel closed */ } })
            .catch(() => { try { panel.webview.postMessage({ type: 'packages', packages: cache ? cache.packages : [] }); } catch (_) { /* panel closed */ } });
        }
        return {
          libs: libs.map((p) => ({ path: p, display: host.tilde(p) })), defaultLib,
          packages: cache ? cache.packages : [], loading: !fresh,
        };
      },
      handlers: {
        install: async (m, panel) => {
          const code = installCode(m, defaultLib, host.tilde);
          panel.dispose();
          await api.sendToConsole(code, true, true);
          return { ok: true };
        },
      },
    });
  }

  context.subscriptions.push(vscode.commands.registerCommand('rstudio.installPackages', openInstall));
}

module.exports = { activate() {}, register, installCode };
