// Build tab (webview side): RStudio's Build pane. Toolbar for the project type (package: Install ▾, Test, Check,
// More ▾; Makefile: Build All, More ▾; Quarto / website: Render, Preview, More ▾), a Stop button while a build
// runs, a broom to clear, and the build output (monospace, ANSI colors, auto-scroll). Logic in lib/tabs/build.js.
(function () {
  'use strict';

  const S = (body) => '<svg class="ic" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">' + body + '</svg>';
  const ICONS = {
    hammer: S('<path d="M7.6 6.2 2.2 11.6a1.2 1.2 0 0 0 0 1.7l.5.5a1.2 1.2 0 0 0 1.7 0l5.4-5.4z" fill="#a0773e"/><path d="M6.4 3.6 9.2.9l1.1.4-.6 1.2 3.8 3.8 1.3-.4.9.9-2.9 2.9-.9-.9.5-1.1-1.3-1.3-1.6 1.6-2.6-2.6 1.6-1.6-.6-.6-1.6.2z" fill="#6b7177"/>'),
    test: S('<path d="M5.5 1.5h5M6.5 1.5v4.2L2.6 12.6c-.5.9.1 1.9 1.1 1.9h8.6c1 0 1.6-1 1.1-1.9L9.5 5.7V1.5" fill="#fff" stroke="#6b7177" stroke-linejoin="round"/><path d="M4.4 9.5h7.2l1.6 3c.3.5 0 1-.6 1H3.4c-.6 0-.9-.5-.6-1z" fill="#4b9a2a"/>'),
    checkPkg: S('<path d="M3.5 1.5h6l3 3v10h-9z" fill="#fff" stroke="#8a9096"/><path d="M9.5 1.5v3h3" fill="none" stroke="#8a9096"/><path d="M5 9.3l2 2 4-4.5" fill="none" stroke="#4b9a2a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'),
    render: S('<circle cx="8" cy="8" r="6.2" fill="#dbe9f7" stroke="#447099"/><path d="M6.4 5v6l4.8-3z" fill="#447099"/>'),
    preview: S('<path d="M1.5 8c1.6-2.7 3.8-4 6.5-4s4.9 1.3 6.5 4c-1.6 2.7-3.8 4-6.5 4S3.1 10.7 1.5 8z" fill="#fff" stroke="#3f7fc0" stroke-width="1.2"/><circle cx="8" cy="8" r="2.2" fill="#3f7fc0"/>'),
    loadAll: S('<path d="M2.5 5.5 8 3l5.5 2.5v6L8 14l-5.5-2.5z" fill="#e6c48f" stroke="#a0773e"/><path d="M2.5 5.5 8 8l5.5-2.5M8 8v6" fill="none" stroke="#a0773e"/><path d="M11.5 1v5M9.5 4l2 2 2-2" fill="none" stroke="#3f7fc0" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'),
    doc: S('<path d="M3.5 1.5h6l3 3v10h-9z" fill="#fff" stroke="#8a9096"/><path d="M9.5 1.5v3h3" fill="none" stroke="#8a9096"/><path d="M5.5 7h5M5.5 9h5M5.5 11h3.5" stroke="#3f7fc0" stroke-width="1"/>'),
  };

  const CSS = `
.bld-out { margin: 0; padding: 4px 6px 8px; font-family: var(--rs-mono); font-size: 11.5px; line-height: 1.38; color: #222; user-select: text; cursor: text; min-height: 100%; }
.bld-line { white-space: pre-wrap; word-break: break-word; min-height: 1.38em; }
.bld-line.bld-title { font-weight: bold; color: #000; }
.bld-line .bld-b { font-weight: bold; }
.bld-line .bld-d { opacity: .7; }
.bld-line .bld-i { font-style: italic; }
.bld-line .bld-u { text-decoration: underline; }
.bld-note { color: #333; }
.bld-running { color: var(--rs-muted); padding: 0 4px; white-space: nowrap; display: inline-flex; align-items: center; gap: 4px; }
.bld-spin { width: 10px; height: 10px; border: 2px solid #c9d3de; border-top-color: #3f7fc0; border-radius: 50%; animation: bldspin .8s linear infinite; }
@keyframes bldspin { to { transform: rotate(360deg); } }
.bld-stop .ic { filter: none; }
`;

  // xterm 16-color palette, tuned for a white background (RStudio's light theme)
  const BASIC = ['#000000', '#c4291f', '#2e8b35', '#a8820a', '#1e5fa8', '#a03ca0', '#0f8a99', '#8a8a8a',
    '#666666', '#e0443a', '#3a9e45', '#b8930f', '#3a7bd5', '#b54db5', '#1597a7', '#9a9a9a'];
  function color256(n) {
    if (n < 16) { return BASIC[n]; }
    if (n < 232) {
      const v = n - 16;
      const c = (x) => (x === 0 ? 0 : 55 + x * 40);
      return 'rgb(' + c(Math.floor(v / 36)) + ',' + c(Math.floor(v / 6) % 6) + ',' + c(v % 6) + ')';
    }
    const g = 8 + (n - 232) * 10;
    return 'rgb(' + g + ',' + g + ',' + g + ')';
  }

  RS.tab({
    id: 'build',
    title: 'Build',
    init(api) {
      const { h } = api;
      const I = Object.assign({}, api.icons, ICONS);
      const st = document.createElement('style');
      st.textContent = CSS;
      document.head.appendChild(st);

      let project = { type: 'none' };
      let running = false;
      let runLabel = '';
      const MAX_LINES = 25000;

      // ---- output writer (ANSI SGR -> spans, \r overwrites the current line) -------------------------------
      const out = h('div', { class: 'bld-out', role: 'log', 'aria-live': 'off' });
      api.el.appendChild(out);
      let lineEl = null;
      let lineKind = '';
      let cr = false;
      let sgr = {};
      let lines = 0;

      const atBottom = () => api.el.scrollHeight - api.el.scrollTop - api.el.clientHeight < 24;
      function newLine(kind) {
        lineEl = h('div', { class: 'bld-line' + (kind === 'title' ? ' bld-title' : kind === 'note' ? ' bld-note' : '') });
        lineKind = kind;
        out.appendChild(lineEl);
        lines++;
        if (lines > MAX_LINES) {
          for (let i = 0; i < 1000 && out.firstChild; i++) { out.firstChild.remove(); }
          lines -= 1000;
        }
      }
      function applySgr(params) {
        const p = params === '' ? [0] : params.split(';').map((x) => parseInt(x, 10) || 0);
        for (let i = 0; i < p.length; i++) {
          const c = p[i];
          if (c === 0) { sgr = {}; } else if (c === 1) { sgr.b = true; } else if (c === 2) { sgr.d = true; } else if (c === 3) { sgr.i = true; } else if (c === 4) { sgr.u = true; } else if (c === 22) { sgr.b = false; sgr.d = false; } else if (c === 23) { sgr.i = false; } else if (c === 24) { sgr.u = false; } else if (c >= 30 && c <= 37) { sgr.fg = BASIC[c - 30]; } else if (c >= 90 && c <= 97) { sgr.fg = BASIC[c - 90 + 8]; } else if (c === 39) { sgr.fg = null; } else if (c >= 40 && c <= 47) { sgr.bg = BASIC[c - 40]; } else if (c >= 100 && c <= 107) { sgr.bg = BASIC[c - 100 + 8]; } else if (c === 49) { sgr.bg = null; } else if ((c === 38 || c === 48) && p[i + 1] === 5) {
            sgr[c === 38 ? 'fg' : 'bg'] = color256(p[i + 2] || 0);
            i += 2;
          } else if ((c === 38 || c === 48) && p[i + 1] === 2) {
            sgr[c === 38 ? 'fg' : 'bg'] = 'rgb(' + (p[i + 2] || 0) + ',' + (p[i + 3] || 0) + ',' + (p[i + 4] || 0) + ')';
            i += 4;
          }
        }
      }
      function emitText(kind, s) {
        if (!s) { return; }
        if (!lineEl || (lineKind !== kind && (kind === 'title' || lineKind === 'title'))) { newLine(kind); }
        if (cr) { lineEl.textContent = ''; cr = false; }
        const span = document.createElement('span');
        span.textContent = s;
        const cls = [sgr.b && 'bld-b', sgr.d && 'bld-d', sgr.i && 'bld-i', sgr.u && 'bld-u'].filter(Boolean).join(' ');
        if (cls) { span.className = cls; }
        if (sgr.fg) { span.style.color = sgr.fg; }
        if (sgr.bg) { span.style.background = sgr.bg; }
        lineEl.appendChild(span);
      }
      function endLine(kind) {
        if (!lineEl) { newLine(kind); }
        lineEl = null;
        cr = false;
      }
      function write(kind, text) {
        // OSC sequences (hyperlinks, titles) are dropped; their visible text stays.
        const t = String(text).replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
        const re = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b[()][A-Za-z0-9]|\r\n|\n|\r|[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f]/g;
        let last = 0;
        let m;
        while ((m = re.exec(t))) {
          emitText(kind, t.slice(last, m.index));
          last = re.lastIndex;
          const s = m[0];
          if (s === '\n' || s === '\r\n') { endLine(kind); } else if (s === '\r') { cr = true; } else if (m[2] === 'm') { applySgr(m[1]); } else if (m[2] === 'K' && lineEl && (m[1] === '2' || m[1] === '1')) { lineEl.textContent = ''; } else if (s === '\b' && lineEl && lineEl.lastChild) {
            const lc = lineEl.lastChild;
            lc.textContent = lc.textContent.slice(0, -1);
          }
        }
        emitText(kind, t.slice(last));
        if (kind === 'title' || kind === 'note') { sgr = {}; }
      }
      function writeChunks(chunks) {
        const stick = atBottom();
        for (const c of chunks || []) { write(c.k, c.t); }
        if (stick) { api.el.scrollTop = api.el.scrollHeight; }
      }
      function clear() {
        out.textContent = '';
        lineEl = null;
        cr = false;
        sgr = {};
        lines = 0;
      }

      // ---- toolbar --------------------------------------------------------------------------------------------
      const run = (action) => () => api.post('run', { action });
      const status = h('span', { class: 'bld-running' }, h('span', { class: 'bld-spin' }), h('span', { class: 'bld-running-label' }));
      const stopBtn = api.button({ icon: 'stop', title: 'Stop the current build', class: 'bld-stop', onClick: run('stop') });
      const clearBtn = api.button({ icon: 'broom', title: 'Clear build output', onClick: () => { if (!running) { clear(); api.post('run', { action: 'clear' }); } } });
      let actionButtons = [];

      function buildToolbar() {
        api.toolbar.textContent = '';
        actionButtons = [];
        const add = (b) => { actionButtons.push(b); return b; };
        const items = [];
        const configure = { label: 'Configure Build Tools…', icon: I.gear, onClick: run('configure') };
        if (project.type === 'package') {
          items.push(
            add(api.button({ icon: I.hammer, label: 'Install', title: 'Install the package and restart R', menu: () => [
              { label: 'Install Package', icon: I.hammer, hint: '⇧⌘B', onClick: run('install') },
              { label: 'Clean and Install', onClick: run('cleanInstall') },
              { separator: true },
              { label: 'Install with Configure Args…', onClick: run('installConfigure') },
            ] })),
            add(api.button({ icon: I.test, label: 'Test', title: 'Test package (⇧⌘T)', onClick: run('test') })),
            add(api.button({ icon: I.checkPkg, label: 'Check', title: 'Check package (⇧⌘E)', onClick: run('check') })),
            api.sep(),
            add(api.button({ icon: I.gear, label: 'More', title: 'More build commands', menu: () => [
              { label: 'Load All', icon: I.loadAll, hint: '⇧⌘L', onClick: run('loadAll') },
              { label: 'Clean and Rebuild', onClick: run('cleanRebuild') },
              { separator: true },
              { label: 'Test Package', icon: I.test, hint: '⇧⌘T', onClick: run('test') },
              { label: 'Check Package', icon: I.checkPkg, hint: '⇧⌘E', onClick: run('check') },
              { separator: true },
              { label: 'Document', icon: I.doc, hint: '⇧⌘D', onClick: run('document') },
              { separator: true },
              { label: 'Build Source Package', onClick: run('buildSource') },
              { label: 'Build Binary Package', onClick: run('buildBinary') },
              { separator: true },
              configure,
            ] })));
        } else if (project.type === 'makefile' || project.type === 'custom') {
          items.push(add(api.button({ icon: I.hammer, label: 'Build All', title: 'Build all (⇧⌘B)', onClick: run('buildAll') })));
          items.push(api.sep(), add(api.button({ icon: I.gear, label: 'More', title: 'More build commands', menu: () => (project.type === 'makefile' ? [
            { label: 'Clean All', onClick: run('clean') },
            { label: 'Clean and Rebuild', onClick: run('cleanRebuild') },
            { separator: true },
            configure,
          ] : [configure]) })));
        } else if (project.type === 'quarto' || project.type === 'website') {
          const what = project.type === 'website' || project.kind === 'website' ? 'Website' : project.kind === 'book' ? 'Book' : 'Project';
          items.push(add(api.button({ icon: I.render, label: (project.type === 'website' ? 'Build ' : 'Render ') + what, title: (project.type === 'website' ? 'Build ' : 'Render ') + what + ' (⇧⌘B)', onClick: run('render') })));
          if (project.type === 'quarto') {
            items.push(add(api.button({ icon: I.preview, label: 'Preview ' + what, title: 'Preview ' + what.toLowerCase() + ' in the Viewer (quarto preview)', onClick: run('preview') })));
          }
          items.push(api.sep(), add(api.button({ icon: I.gear, label: 'More', title: 'More build commands', menu: () => [
            { label: project.type === 'website' ? 'Clean Website' : 'Clean ' + what + ' Output', onClick: run('clean') },
            { label: 'Clean and Rebuild', onClick: run('cleanRebuild') },
            { separator: true },
            configure,
          ] })));
        }
        api.toolbar.append(...items, api.spacer(), status, stopBtn, clearBtn);
        syncRunning();
      }

      function syncRunning() {
        status.style.display = running ? '' : 'none';
        status.querySelector('.bld-running-label').textContent = running ? (runLabel || 'Building') + '…' : '';
        stopBtn.style.display = running ? '' : 'none';
        clearBtn.setDisabled(running);
        for (const b of actionButtons) { b.setDisabled(running); }
      }

      // ---- context menu on the output --------------------------------------------------------------------------
      api.el.addEventListener('contextmenu', (e) => {
        const sel = String(window.getSelection() || '');
        api.contextMenu(e, [
          { label: 'Copy', icon: I.copy, disabled: !sel, onClick: () => api.post('copy', { text: sel }) },
          { label: 'Copy All', onClick: () => api.post('copy', { text: out.innerText }) },
          { separator: true },
          { label: 'Clear Build Output', icon: I.broom, disabled: running, onClick: () => { clear(); api.post('run', { action: 'clear' }); } },
        ]);
      });

      // ---- messages from the extension -----------------------------------------------------------------------------
      api.on('project', (m) => { project = { type: m.ptype, name: m.name, kind: m.kind, pkg: m.pkg }; buildToolbar(); });
      api.on('status', (m) => { running = !!m.running; runLabel = m.label || ''; syncRunning(); });
      api.on('clear', () => clear());
      api.on('out', (m) => writeChunks(m.chunks));
      api.on('replay', (m) => { clear(); writeChunks(m.chunks); api.el.scrollTop = api.el.scrollHeight; });

      buildToolbar();
      api.post('load');
    },
  });
})();
