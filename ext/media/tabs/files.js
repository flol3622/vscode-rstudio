// Files tab (webview side): toolbar, breadcrumb and the file table. All file system work is done by lib/tabs/files.js.
(function () {
  'use strict';
  RS.tab({
    id: 'files',
    title: 'Files',
    init(api) {
      const h = api.h;
      const I = api.icons;
      let data = null; // last 'listing' message
      const checked = new Set(); // names of checked rows (kept across refreshes)
      let sort = api.state.get('sort', { key: 'name', dir: 1 });
      const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
      let table = null;

      const style = document.createElement('style');
      style.textContent = [
        '.fl-table td.fl-chk, .fl-table th.fl-chk { width: 24px; padding: 0 0 0 6px; }',
        '.fl-table { min-width: 420px; }', // narrow pane: scroll sideways, never lose the names
        '.fl-table td.fl-name { overflow: hidden; text-overflow: ellipsis; }',
        '.fl-table td.fl-name .link { color: var(--rs-link); }',
        '.fl-table td.fl-size { text-align: right; }',
        '.fl-table td.fl-date, .fl-table td.fl-size { color: #444; }',
        '.fl-bar { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; overflow: hidden; }',
        '.fl-head { flex: 0 0 auto; display: flex; align-items: center; }',
        '.fl-trail { flex: 1 1 0; min-width: 0; display: flex; align-items: center; justify-content: flex-end; overflow: hidden; white-space: nowrap; }',
        '.fl-trail > * { flex: 0 0 auto; }',
        '.fl-bar .crumb { display: inline-flex; align-items: center; gap: 3px; }',
        '.fl-bar .crumb .ic { width: 14px; height: 14px; }',
        '.fl-proj { display: inline-flex; align-items: center; gap: 3px; flex: 0 0 auto; padding: 0 6px; color: #444; }',
        '.fl-proj .ic { width: 15px; height: 15px; }',
      ].join('\n');
      document.head.appendChild(style);

      // ---- toolbar row 1 -----------------------------------------------------------------------
      const post = (t, d) => api.post(t, d);
      const newItems = [
        { label: 'R Script', icon: 'fileR', onClick: () => post('newFile', { kind: 'r' }) },
        { label: 'R Markdown…', icon: 'fileRmd', onClick: () => post('newFile', { kind: 'rmd' }) },
        { label: 'Quarto Document…', icon: 'fileQmd', onClick: () => post('newFile', { kind: 'qmd' }) },
        { separator: true },
        { label: 'Text File', icon: 'fileText', onClick: () => post('newFile', { kind: 'txt' }) },
        { label: 'Markdown File', icon: 'fileMd', onClick: () => post('newFile', { kind: 'md' }) },
        { label: 'CSS File', icon: 'fileCode', onClick: () => post('newFile', { kind: 'css' }) },
        { label: 'JavaScript File', icon: 'fileCode', onClick: () => post('newFile', { kind: 'js' }) },
        { separator: true },
        { label: 'R Notebook', icon: 'fileRmd', onClick: () => post('newFile', { kind: 'notebook' }) },
      ];
      const sel = () => Array.from(checked);
      const bDelete = api.button({ icon: 'remove', label: 'Delete', title: 'Delete the checked files', onClick: () => post('delete', { names: sel() }) });
      const bRename = api.button({ icon: 'rename', label: 'Rename', title: 'Rename the checked file', onClick: () => post('rename', { names: sel() }) });
      const gear = api.button({
        icon: 'gear', label: 'More', title: 'More file commands',
        menu: () => [
          { label: 'Copy…', onClick: () => post('copy', { names: sel() }), disabled: !checked.size },
          { label: 'Move…', onClick: () => post('move', { names: sel() }), disabled: !checked.size },
          { separator: true },
          { label: 'Set As Working Directory', onClick: () => post('setwd') },
          { label: 'Go To Working Directory', onClick: () => post('gowd') },
          { separator: true },
          { label: 'Copy Folder Path to Clipboard', onClick: () => post('copyPath', { names: [] }) },
          { label: 'Show Folder in New Window', onClick: () => post('reveal', {}) },
          { label: 'Open New Terminal Here', onClick: () => post('terminal') },
          { separator: true },
          { label: 'Show Hidden Files', checked: !!(data && data.hidden), onClick: () => post('toggleHidden') },
        ],
      });
      api.toolbar.append(
        api.button({ icon: 'newFolder', label: 'New Folder', onClick: () => post('newFolder') }),
        api.button({ icon: 'newFile', label: 'New Blank File', menu: newItems }),
        api.sep(),
        api.button({ icon: 'upload', label: 'Upload', onClick: () => post('upload') }),
        bDelete, bRename, gear,
        api.spacer(),
        api.button({ icon: 'refresh', title: 'Refresh', onClick: () => post('refresh') }));

      // ---- toolbar row 2: breadcrumb ----------------------------------------------------------
      const bar = h('div', { class: 'crumbs fl-bar' });
      const projEl = h('span', { class: 'fl-proj', style: { display: 'none' } });
      api.toolbar2.append(bar, projEl, api.button({ icon: 'ellipsis', title: 'Go to directory…', onClick: () => post('pickDir') }));

      function renderCrumbs() {
        bar.textContent = '';
        projEl.style.display = 'none';
        if (!data) { return; }
        const list = data.crumbs || [];
        const head = h('span', { class: 'fl-head' });
        const trail = h('span', { class: 'fl-trail' });
        list.forEach((c, i) => {
          const last = i === list.length - 1;
          const el = h('span', { class: 'crumb' + (last ? ' last' : ''), title: c.path, onClick: last ? null : () => post('go', { dir: c.path }) },
            c.home ? h('span', { html: I.home }) : null, c.label);
          const parent = i === 0 ? head : trail;
          if (i > 1) { parent.appendChild(h('span', { class: 'crumb-sep', text: '›' })); }
          if (i === 1) { head.appendChild(h('span', { class: 'crumb-sep', text: '›' })); }
          parent.appendChild(el);
        });
        bar.append(head, trail);
        if (data.rproj) {
          projEl.textContent = '';
          projEl.append(h('span', { html: I.rproj }), data.rproj);
          projEl.title = 'R project: ' + data.rproj;
          projEl.style.display = '';
        }
      }

      // ---- table ---------------------------------------------------------------------------------
      function sorted() {
        const k = sort.key;
        const d = sort.dir;
        return data.entries.slice().sort((a, b) => {
          if (a.dir !== b.dir) { return a.dir ? -1 : 1; }
          let c = 0;
          if (k === 'size') { c = d * ((a.size || 0) - (b.size || 0)); } else if (k === 'mtime') { c = d * (a.mtime - b.mtime); }
          return c || (k === 'name' ? d : 1) * collator.compare(a.name, b.name);
        });
      }
      const fmtDate = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

      function updateChecks() {
        bDelete.setDisabled(!checked.size);
        bRename.setDisabled(checked.size !== 1);
        if (!table) { return; }
        const total = data ? data.entries.length : 0;
        const all = table.querySelector('thead input');
        if (all) { all.checked = total > 0 && checked.size === total; all.indeterminate = checked.size > 0 && checked.size < total; }
        table.querySelectorAll('tbody tr[data-name]').forEach((tr) => {
          const on = checked.has(tr.dataset.name);
          tr.classList.toggle('selected', on);
          tr.querySelector('input').checked = on;
        });
      }

      // Clicking a file: some types ask what to do, like RStudio.
      function openEntry(e, ev) {
        const ext = (e.name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
        const open = (mode) => post('open', { name: e.name, mode });
        if (e.dir) { open('default'); return; }
        if (ext === 'html' || ext === 'htm') {
          api.contextMenu(ev, [{ label: 'Open in Editor', onClick: () => open('editor') }, { label: 'View in Web Browser', onClick: () => open('browser') }]);
        } else if (['csv', 'tsv', 'txt'].includes(ext)) {
          api.contextMenu(ev, [{ label: 'View File', onClick: () => open('editor') }, { label: 'Import Dataset…', onClick: () => open('import') }]);
        } else if (ext === 'xlsx' || ext === 'xls') {
          api.contextMenu(ev, [{ label: 'Open in Default Application', onClick: () => open('external') }, { label: 'Import Dataset…', onClick: () => open('import') }]);
        } else {
          open('default');
        }
      }

      function rowMenu(e, ev) {
        const names = checked.has(e.name) && checked.size > 1 ? sel() : [e.name];
        api.contextMenu(ev, [
          { label: 'Open', onClick: () => openEntry(e, ev) },
          { label: 'Rename', onClick: () => post('rename', { names: [e.name] }) },
          { label: 'Delete', onClick: () => post('delete', { names }) },
          { label: 'Copy Path', onClick: () => post('copyPath', { names }) },
          { label: 'Reveal in Finder', onClick: () => post('reveal', { name: e.name }) },
        ]);
      }

      function th(label, key, cls) {
        const arrow = sort.key === key ? h('span', { class: 'sort', text: sort.dir > 0 ? '▲' : '▼' }) : null;
        return h('th', {
          class: 'sortable ' + (cls || ''),
          onClick: () => {
            sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: 1 };
            api.state.set('sort', sort);
            render();
          },
        }, label, arrow);
      }

      function render() {
        const top = api.el.scrollTop;
        api.el.textContent = '';
        table = null;
        renderCrumbs();
        if (!data) { api.el.appendChild(h('div', { class: 'empty-msg', text: 'Loading…' })); updateChecks(); return; }
        if (data.error) {
          api.el.appendChild(h('div', { class: 'empty-msg' }, h('div', { text: data.error }),
            h('div', {}, h('a', { class: 'link', text: 'Go to Home', onClick: () => post('go', { dir: data.home }) }))));
          updateChecks();
          return;
        }
        const allBox = h('input', { type: 'checkbox', title: 'Select all', onChange: (ev) => {
          checked.clear();
          if (ev.target.checked) { data.entries.forEach((e) => checked.add(e.name)); }
          updateChecks();
        } });
        const thead = h('thead', {}, h('tr', {},
          h('th', { class: 'fl-chk' }, allBox), h('th', { class: 'icon' }),
          th('Name', 'name'), th('Size', 'size', 'fl-size'), th('Modified', 'mtime', 'fl-date')));
        const tbody = h('tbody');
        if (data.parent) {
          tbody.appendChild(h('tr', { onClick: () => post('up') },
            h('td', { class: 'fl-chk' }), h('td', { class: 'icon', html: I.folderUp }),
            h('td', { class: 'fl-name' }, h('span', { class: 'link', text: '..' })), h('td'), h('td')));
        }
        for (const e of sorted()) {
          const box = h('input', { type: 'checkbox', onChange: (ev) => {
            if (ev.target.checked) { checked.add(e.name); } else { checked.delete(e.name); }
            updateChecks();
          } });
          tbody.appendChild(h('tr', { 'data-name': e.name, onContextmenu: (ev) => rowMenu(e, ev) },
            h('td', { class: 'fl-chk' }, box),
            h('td', { class: 'icon', html: api.fileIcon(e.name, e.dir) }),
            h('td', { class: 'fl-name', title: e.name }, h('span', { class: 'link', text: e.name, onClick: (ev) => openEntry(e, ev) })),
            h('td', { class: 'fl-size', text: e.dir ? '' : api.fmtSize(e.size) }),
            h('td', { class: 'fl-date', text: fmtDate(e.mtime) })));
        }
        if (!data.entries.length) {
          tbody.appendChild(h('tr', {}, h('td', { colspan: '5', class: 'muted', style: { textAlign: 'center', height: '30px' }, text: 'No files' })));
        }
        table = h('table', { class: 'rs-table fl-table' },
          h('colgroup', {}, h('col', { style: { width: '24px' } }), h('col', { style: { width: '26px' } }), h('col'),
            h('col', { style: { width: '72px' } }), h('col', { style: { width: '152px' } })),
          thead, tbody);
        api.el.appendChild(table);
        api.el.scrollTop = top;
        updateChecks();
      }

      api.on('listing', (m) => {
        const changedDir = !data || data.dir !== m.dir;
        data = m;
        if (changedDir) { checked.clear(); api.el.scrollTop = 0; }
        for (const n of Array.from(checked)) { if (!m.entries.some((e) => e.name === n)) { checked.delete(n); } }
        api.state.set('dir', m.dir);
        render();
      });
      api.onShow(() => post('refresh', { soft: true }));
      updateChecks();
      render();
      post('init', { dir: api.state.get('dir', '') });
    },
  });
})();
