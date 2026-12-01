'use strict';
// File > New File: the RStudio menu as a quick pick, untitled documents with RStudio's templates, and the
// New R Markdown / New Quarto Document / New Shiny Web Application / New Plumber API / New R Documentation dialogs.

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fsp = fs.promises;

const quote = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const isoToday = () => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); };

/** YAML front matter like RStudio's New R Markdown dialog writes it. */
function rmdHeader(o) {
  const lines = ['---', 'title: ' + quote(o.title)];
  if (o.author) { lines.push('author: ' + quote(o.author)); }
  if (o.dynamicDate) { lines.push('date: "`r format(Sys.time(), \'%d %B, %Y\')`"'); }
  else if (o.date) { lines.push('date: ' + quote(o.date)); }
  lines.push('output: ' + o.output);
  if (o.runtime) { lines.push('runtime: ' + o.runtime); }
  lines.push('---', '', '');
  return lines.join('\n');
}

const QUARTO_FORMAT = { html: 'html', pdf: 'pdf', docx: 'docx', revealjs: 'revealjs', pptx: 'pptx', beamer: 'beamer', shiny: 'html' };

function quartoHeader(o) {
  const lines = ['---', 'title: ' + quote(o.title)];
  if (o.author) { lines.push('author: ' + quote(o.author)); }
  lines.push('format: ' + (QUARTO_FORMAT[o.format] || 'html'));
  if (o.format === 'shiny') { lines.push('server: shiny'); }
  if (o.engine === 'jupyter') { lines.push('jupyter: python3'); }
  if (o.visual) { lines.push('editor: visual'); }
  lines.push('---', '', '');
  return lines.join('\n');
}

function register(context, api, host) {
  const tdir = path.join(context.extensionPath, 'templates');
  const tpl = (name) => fs.readFileSync(path.join(tdir, name), 'utf8');
  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  let languages;

  async function pickLanguage(cands) {
    if (!languages) {
      try { languages = new Set(await vscode.languages.getLanguages()); } catch (_) { languages = new Set(); }
    }
    return cands.find((c) => languages.has(c)) || 'plaintext';
  }

  async function openUntitled(content, cands) {
    const language = await pickLanguage(cands);
    const doc = await vscode.workspace.openTextDocument({ language, content });
    await vscode.window.showTextDocument(doc, { preview: false });
    return doc;
  }
  const openFile = async (f) => { await vscode.window.showTextDocument(vscode.Uri.file(f), { preview: false }); };

  // ------------------------------------------------------------------------------------ templates

  function quartoBody(o) {
    if (o.format === 'shiny') { return tpl('quarto_interactive.qmd'); }
    const pres = o.cat === 'presentation';
    let body = tpl(pres ? 'quarto_presentation.qmd' : 'quarto.qmd');
    if (o.engine === 'none') {
      body = body.split(/\n## /)[0].replace(/\n+$/, '\n') ; // keep the intro section only, no code chunks
    }
    return body.replace(/%ENGINE%/g, o.engine === 'jupyter' ? 'python' : 'r');
  }

  function rmdContent(o) {
    if (o.cat === 'presentation') {
      return rmdHeader({ title: o.title, author: o.author, date: o.date, dynamicDate: o.dynamicDate, output: o.format }) + tpl('r_markdown_presentation.Rmd');
    }
    if (o.cat === 'shiny') {
      const pres = o.format === 'shiny_presentation';
      return rmdHeader({ title: o.title, author: o.author, date: o.date, dynamicDate: o.dynamicDate, output: pres ? 'ioslides_presentation' : 'html_document', runtime: 'shiny' }) + tpl('r_markdown_shiny.Rmd');
    }
    return rmdHeader({ title: o.title, author: o.author, date: o.date, dynamicDate: o.dynamicDate, output: o.format }) + tpl('r_markdown.Rmd');
  }

  async function userName() {
    try { const { stdout } = await host.exec('git', ['config', '--get', 'user.name'], { env: host.envWithPath(), timeout: 4000 }); if (stdout.trim()) { return stdout.trim(); } } catch (_) { /* no git config */ }
    try { return os.userInfo().username; } catch (_) { return ''; }
  }

  /** R Markdown templates of the installed packages: <lib>/<pkg>/rmarkdown/templates/<id>/template.yaml */
  async function rmdTemplates() {
    const out = [];
    let libs = [];
    try { libs = await host.libPaths(api); } catch (_) { /* none */ }
    for (const lib of libs) {
      let pkgs = [];
      try { pkgs = fs.readdirSync(lib); } catch (_) { continue; }
      for (const pkg of pkgs) {
        const root = path.join(lib, pkg, 'rmarkdown', 'templates');
        let ids = [];
        try { ids = fs.readdirSync(root); } catch (_) { continue; }
        for (const id of ids) {
          try {
            const yaml = fs.readFileSync(path.join(root, id, 'template.yaml'), 'utf8');
            const get = (k) => { const m = new RegExp('^' + k + ':\\s*(.*)$', 'm').exec(yaml); return m ? m[1].trim().replace(/^["']|["']$/g, '') : ''; };
            if (get('hidden') === 'true') { continue; }
            const skeleton = path.join(root, id, 'skeleton', 'skeleton.Rmd');
            if (!fs.existsSync(skeleton)) { continue; }
            out.push({ id: pkg + '/' + id, name: get('name') || id, description: get('description'), createDir: get('create_dir') === 'true', package: pkg, dir: path.join(root, id) });
          } catch (_) { /* skip */ }
        }
      }
    }
    const seen = new Set();
    return out.filter((t) => !seen.has(t.id) && seen.add(t.id)).sort((a, b) => a.name.localeCompare(b.name));
  }

  // ------------------------------------------------------------------------------------ dialogs

  function dialogInit(extra) {
    const parent = host.defaultParentDir(context, api);
    return Object.assign({ defaultDir: parent, defaultDirDisplay: host.folderDisplay(parent) }, extra);
  }

  function newRMarkdown() {
    let templates = [];
    host.openDialog(context, {
      kind: 'rmd', title: 'New R Markdown', script: 'newdoc.js',
      init: async () => {
        templates = await rmdTemplates();
        return dialogInit({ kind: 'rmd', author: await userName(), today: isoToday(), templates: templates.map(({ dir, ...t }) => t) });
      },
      handlers: {
        empty: async (m, panel) => { panel.dispose(); await openUntitled('', ['rmd', 'markdown']); },
        create: async (m, panel) => {
          if (m.cat === 'template') {
            const t = templates.find((x) => x.id === m.tpl);
            if (!t) { return { error: 'Template not found.' }; }
            if (!t.createDir) {
              const text = fs.readFileSync(path.join(t.dir, 'skeleton', 'skeleton.Rmd'), 'utf8');
              panel.dispose();
              await openUntitled(text, ['rmd', 'markdown']);
              return { ok: true };
            }
            const parent = host.expandTilde(m.dir);
            const dest = path.join(parent, m.name);
            if (/[\/\\]/.test(m.name) || fs.existsSync(dest)) { return { error: 'The directory "' + m.name + '" already exists or is not a valid name.' }; }
            await fsp.cp(path.join(t.dir, 'skeleton'), dest, { recursive: true });
            const main = path.join(dest, m.name + '.Rmd');
            await fsp.rename(path.join(dest, 'skeleton.Rmd'), main);
            await context.globalState.update('rstudio.wizards.lastDir', parent);
            panel.dispose();
            await openFile(main);
            return { ok: true };
          }
          const o = Object.assign({}, m, { title: m.title || 'Untitled' });
          panel.dispose();
          await openUntitled(rmdContent(o), ['rmd', 'markdown']);
          return { ok: true };
        },
      },
    });
  }

  function newQuarto(cat) {
    host.openDialog(context, {
      kind: 'quarto', title: 'New Quarto Document', script: 'newdoc.js',
      init: async () => dialogInit({ kind: 'quarto', cat: cat || 'document', author: await userName() }),
      handlers: {
        empty: async (m, panel) => { panel.dispose(); await openUntitled('', ['quarto', 'markdown']); },
        create: async (m, panel) => {
          const o = Object.assign({}, m, { title: m.title || 'Untitled' });
          panel.dispose();
          await openUntitled(quartoHeader(o) + quartoBody(o), ['quarto', 'markdown']);
          return { ok: true };
        },
      },
    });
  }

  function newApp(kind) {
    const shiny = kind === 'shiny';
    host.openDialog(context, {
      kind, title: shiny ? 'New Shiny Web Application' : 'New Plumber API', script: 'appdialog.js',
      init: async () => dialogInit({ kind }),
      handlers: {
        create: async (m, panel) => {
          const parent = host.expandTilde(m.dir);
          if (!parent || !fs.existsSync(parent)) { return { error: 'The directory "' + m.dir + '" does not exist.' }; }
          const dir = path.join(parent, m.name);
          if (fs.existsSync(dir)) { return { error: 'The directory "' + m.name + '" already exists in ' + host.folderDisplay(parent) + '.' }; }
          await fsp.mkdir(dir, { recursive: true });
          const files = [];
          const put = async (n, t) => { const f = path.join(dir, n); await fsp.writeFile(f, t); files.push(f); };
          if (!shiny) { await put('plumber.R', tpl('plumber.R')); }
          else if (m.appType === 'multi') { await put('ui.R', tpl('shiny_ui.R')); await put('server.R', tpl('shiny_server.R')); }
          else { await put('app.R', tpl('shiny_app.R')); }
          await context.globalState.update('rstudio.wizards.lastDir', parent);
          panel.dispose();
          for (const f of files) { await openFile(f); }
          return { ok: true };
        },
      },
    });
  }

  async function newRd() {
    const topic = await vscode.window.showInputBox({ title: 'New R Documentation File', prompt: 'Topic name:', validateInput: (v) => (/^\s*$/.test(v) ? 'Enter a topic name' : undefined) });
    if (!topic) { return; }
    const kind = await vscode.window.showQuickPick([
      { label: 'Function', id: 'rd_function.Rd', description: 'Documentation for a function' },
      { label: 'Data', id: 'rd_data.Rd', description: 'Documentation for a data set' },
      { label: 'Package', id: 'rd_package.Rd', description: 'Documentation for a package' },
      { label: 'Normal', id: 'rd_normal.Rd', description: 'Plain Rd file' },
    ], { title: 'New R Documentation File', placeHolder: 'Topic template' });
    if (!kind) { return; }
    await openUntitled(tpl(kind.id).replace(/TOPICNAME/g, topic.trim()), ['rd', 'latex', 'plaintext']);
  }

  // ------------------------------------------------------------------------------------ New File menu

  const SIMPLE = {
    rscript: { langs: ['r'], content: () => '' },
    notebook: { langs: ['rmd', 'markdown'], content: () => rmdHeader({ title: 'R Notebook', output: 'html_notebook' }) + tpl('r_notebook.Rmd') },
    c: { langs: ['c'], content: () => '' },
    cpp: { langs: ['cpp'], content: () => tpl('cpp.cpp') },
    header: { langs: ['c', 'cpp'], content: () => '' },
    markdown: { langs: ['markdown'], content: () => '' },
    html: { langs: ['html'], content: () => '' },
    css: { langs: ['css'], content: () => '' },
    js: { langs: ['javascript'], content: () => '' },
    d3: { langs: ['javascript'], content: () => tpl('d3.js') },
    python: { langs: ['python'], content: () => '' },
    shell: { langs: ['shellscript'], content: () => '' },
    sql: { langs: ['sql'], content: () => tpl('sql.sql') },
    stan: { langs: ['stan', 'plaintext'], content: () => tpl('stan.stan') },
    text: { langs: ['plaintext'], content: () => '' },
    sweave: { langs: ['rsweave', 'latex'], content: () => tpl('sweave.Rnw') },
    rhtml: { langs: ['rhtml', 'html'], content: () => tpl('rhtml.Rhtml') },
    rpres: { langs: ['markdown'], content: () => tpl('rpres.Rpres') },
  };

  const ENTRIES = [
    { label: '$(file-code) R Script', id: 'rscript', description: '⇧⌘N' },
    { label: '$(book) Quarto Document…', id: 'quarto' },
    { label: '$(preview) Quarto Presentation…', id: 'quartoPres' },
    { label: '$(notebook) R Notebook', id: 'notebook' },
    { label: '$(markdown) R Markdown…', id: 'rmd' },
    { label: '$(globe) Shiny Web App…', id: 'shiny' },
    { label: '$(server) Plumber API…', id: 'plumber' },
    { label: '', kind: vscode.QuickPickItemKind.Separator },
    { label: '$(file-code) C File', id: 'c' },
    { label: '$(file-code) C++ File', id: 'cpp' },
    { label: '$(file-code) Header File', id: 'header' },
    { label: '$(markdown) Markdown File', id: 'markdown' },
    { label: '$(code) HTML File', id: 'html' },
    { label: '$(symbol-color) CSS File', id: 'css' },
    { label: '$(symbol-event) JavaScript File', id: 'js' },
    { label: '$(graph) D3 Script', id: 'd3' },
    { label: '$(symbol-misc) Python Script', id: 'python' },
    { label: '$(terminal) Shell Script', id: 'shell' },
    { label: '$(database) SQL Script', id: 'sql' },
    { label: '$(file-code) Stan File', id: 'stan' },
    { label: '$(file-text) Text File', id: 'text' },
    { label: '', kind: vscode.QuickPickItemKind.Separator },
    { label: '$(file-text) R Sweave', id: 'sweave' },
    { label: '$(code) R HTML', id: 'rhtml' },
    { label: '$(preview) R Presentation', id: 'rpres' },
    { label: '$(book) R Documentation…', id: 'rd' },
  ];

  async function newFile(id) {
    if (typeof id !== 'string') {
      const pick = await vscode.window.showQuickPick(ENTRIES, { title: 'New File', placeHolder: 'Select the type of file to create', matchOnDescription: true });
      if (!pick) { return; }
      id = pick.id;
    }
    if (SIMPLE[id]) { await openUntitled(SIMPLE[id].content(), SIMPLE[id].langs); }
    else if (id === 'quarto') { newQuarto('document'); }
    else if (id === 'quartoPres') { newQuarto('presentation'); }
    else if (id === 'rmd') { newRMarkdown(); }
    else if (id === 'shiny') { newApp('shiny'); }
    else if (id === 'plumber') { newApp('plumber'); }
    else if (id === 'rd') { await newRd(); }
  }

  reg('rstudio.newFile', newFile);
  reg('rstudio.newRScript', () => newFile('rscript'));
  reg('rstudio.newRMarkdown', () => newRMarkdown());
  reg('rstudio.newQuartoDocument', () => newQuarto('document'));
  reg('rstudio.newShinyApp', () => newApp('shiny'));
}

module.exports = { activate() {}, register, rmdHeader, quartoHeader };
