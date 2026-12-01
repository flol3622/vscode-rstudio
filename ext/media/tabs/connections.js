// Connections tab (webview side): RStudio's Connections pane. A list of open (green) and recent (gray)
// connections; selecting one opens the connection explorer (object tree with schemas, tables, views and
// columns, table preview, Connect / Disconnect / actions); "New Connection" opens RStudio's dialog.
// Data comes from lib/tabs/connections.js.
(function () {
  'use strict';

  const S = (body) => '<svg class="ic" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">' + body + '</svg>';
  const GREEN = '#4b9a2a';
  const GRAY = '#8a9096';
  const BLUE = '#3f7fc0';
  const cylinder = (fill, stroke) => '<ellipse cx="8" cy="3.8" rx="5.3" ry="2" fill="' + fill + '" stroke="' + stroke + '"/>' +
    '<path d="M2.7 3.8v8.3c0 1.1 2.4 2 5.3 2s5.3-.9 5.3-2V3.8" fill="' + fill + '" stroke="' + stroke + '"/>' +
    '<path d="M2.7 7.9c0 1.1 2.4 2 5.3 2s5.3-.9 5.3-2" fill="none" stroke="' + stroke + '" stroke-opacity=".6"/>';
  const ICONS = {
    connOpen: S(cylinder('#d9edcf', GREEN)),
    connClosed: S(cylinder('#eceef0', GRAY)),
    newConn: S(cylinder('#dbe9f7', BLUE) + '<circle cx="11.8" cy="11.8" r="3.6" fill="' + GREEN + '"/><path d="M9.8 11.8h4M11.8 9.8v4" stroke="#fff" stroke-width="1.4"/>'),
    connect: S('<path d="M2 14l3-3" stroke="' + GRAY + '" stroke-width="1.6" stroke-linecap="round"/><path d="M4.2 8.6l3.2 3.2 1.4-1.4c1.2-1.2 1.2-3 0-4.2-1.2-1.2-3-1.2-4.2 0z" fill="' + GREEN + '"/><path d="M11.8 7.4L8.6 4.2l1.4-1.4c1.2-1.2 3-1.2 4.2 0 1.2 1.2 1.2 3 0 4.2z" fill="' + GREEN + '"/><path d="M14 2l-1 1M9.2 5.3l-1.4 1.4M10.7 6.8 9.3 8.2" stroke="' + GRAY + '" stroke-width="1.3" stroke-linecap="round"/>'),
    disconnect: S('<circle cx="8" cy="8" r="6" fill="#d24a43"/><path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>'),
    database: S(cylinder('#dbe9f7', BLUE)),
    schema: S('<rect x="1.5" y="2.5" width="6" height="4.5" rx=".8" fill="#e6eef7" stroke="' + BLUE + '"/><rect x="8.5" y="9" width="6" height="4.5" rx=".8" fill="#e6eef7" stroke="' + BLUE + '"/><path d="M4.5 7v4.2h4" fill="none" stroke="' + BLUE + '"/>'),
    view: S('<rect x="1.5" y="2.5" width="13" height="11" fill="#fff" stroke="' + GRAY + '"/><rect x="1.5" y="2.5" width="13" height="3" fill="#e5dcf2" stroke="' + GRAY + '"/><path d="M3.5 10c1.2-1.6 2.8-2.4 4.5-2.4s3.3.8 4.5 2.4c-1.2 1.6-2.8 2.4-4.5 2.4S4.7 11.6 3.5 10z" fill="#fff" stroke="#7b5ea7"/><circle cx="8" cy="10" r="1.2" fill="#7b5ea7"/>'),
    column: S('<rect x="5.5" y="1.5" width="5" height="13" fill="#fff" stroke="' + GRAY + '"/><rect x="5.5" y="1.5" width="5" height="3" fill="#cfe0f1" stroke="' + GRAY + '"/>'),
    other: S('<rect x="2.5" y="2.5" width="11" height="11" rx="1.5" fill="#eef1f4" stroke="' + GRAY + '"/>'),
    action: S('<path d="M9 1.5 3.5 9h4l-1 5.5L12.5 7h-4z" fill="#f3c742" stroke="#c99a18" stroke-width=".8" stroke-linejoin="round"/>'),
    triRight: '<svg class="cx-tri" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M3 1.5 7.5 5 3 8.5z" fill="#6b7177"/></svg>',
    triDown: '<svg class="cx-tri" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M1.5 3h7L5 7.5z" fill="#6b7177"/></svg>',
    chevron: S('<path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="' + GRAY + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
  };

  const CSS = `
.cx-list td.icon { width: 26px; }
.cx-list td.icon img { width: 16px; height: 16px; vertical-align: middle; }
.cx-list tr.cx-closed td.icon img { opacity: .45; filter: grayscale(1); }
.cx-list tr.cx-row td { cursor: default; }
.cx-list td.cx-status { color: ${GREEN}; }
.cx-list td.cx-type { color: #555; }
.cx-list td.cx-go, .cx-list td.cx-x { width: 22px; padding: 0 3px; text-align: center; }
.cx-list td.cx-go .ic, .cx-list td.cx-x .ic { width: 14px; height: 14px; vertical-align: middle; }
.cx-list td.cx-x .ic { opacity: .8; }
.cx-list td.cx-x .ic:hover { opacity: 1; }
.cx-head { display: flex; align-items: center; gap: 5px; min-width: 0; flex: 1 1 auto; }
.cx-head img, .cx-head .ic { width: 16px; height: 16px; flex: 0 0 auto; }
.cx-head .cx-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cx-head .cx-sub { color: var(--rs-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cx-tree { padding: 2px 0; user-select: none; }
.cx-node { display: flex; align-items: center; height: 22px; padding-right: 4px; white-space: nowrap; cursor: default; }
.cx-node:hover { background: var(--rs-row-hover); }
.cx-node.selected { background: var(--rs-select); }
.cx-node .cx-exp { flex: 0 0 14px; width: 14px; display: inline-flex; align-items: center; justify-content: center; }
.cx-node .cx-ico { flex: 0 0 18px; width: 18px; display: inline-flex; align-items: center; }
.cx-node .cx-ico .ic, .cx-node .cx-ico img { width: 15px; height: 15px; }
.cx-node .cx-name { flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; }
.cx-node .cx-ctype { flex: 1 1 auto; text-align: right; color: var(--rs-muted); padding-left: 10px; overflow: hidden; text-overflow: ellipsis; }
.cx-node .cx-prev { flex: 0 0 auto; margin-left: auto; padding: 0 2px 0 8px; display: inline-flex; align-items: center; }
.cx-node .cx-prev .ic { width: 15px; height: 15px; }
.cx-node .cx-prev:hover .ic { opacity: .7; }
.cx-node.cx-col { height: 20px; }
.cx-node.cx-msg { color: var(--rs-muted); font-style: italic; }
.cx-node.cx-err { color: #b0322b; white-space: normal; height: auto; min-height: 20px; padding-top: 2px; padding-bottom: 2px; }
.cx-off { padding: 10px 12px; }
.cx-off p { margin: 0 0 8px; color: #444; }
.cx-off pre { margin: 0 0 10px; padding: 6px 8px; background: #f7f8fa; border: 1px solid #d9dee3; border-radius: 3px; white-space: pre-wrap; word-break: break-all; font-family: var(--rs-mono); font-size: 11.5px; color: #222; }
.cx-btn { display: inline-flex; align-items: center; gap: 4px; height: 23px; padding: 0 12px; border: 1px solid #a9b2bb; border-radius: 3px; background: linear-gradient(#fff, #eef0f2); color: #222; font-size: 12px; cursor: default; }
.cx-btn:hover { background: linear-gradient(#fff, #e4e8ec); }
.cx-btn:focus-visible { outline: 2px solid rgba(80, 140, 210, .45); outline-offset: 0; }
.cx-btn.primary { background: linear-gradient(#5d9be0, #3b7dc8); border-color: #2f6db4; color: #fff; }
.cx-btn.primary:hover { background: linear-gradient(#6aa5e6, #3373bd); }
.cx-btn .ic { width: 14px; height: 14px; }
/* New Connection dialog */
.cx-back { position: fixed; inset: 0; z-index: 900; background: rgba(40, 44, 48, .28); display: flex; align-items: center; justify-content: center; }
.cx-dlg { width: min(470px, calc(100vw - 12px)); max-height: calc(100vh - 12px); display: flex; flex-direction: column; background: #f3f4f6; border: 1px solid #9ea6ae; border-radius: 5px; box-shadow: 0 8px 28px rgba(0, 0, 0, .28); font-size: 12px; color: #222; }
.cx-dlg-title { flex: 0 0 auto; height: 28px; line-height: 28px; padding: 0 10px; font-weight: 600; background: linear-gradient(#f9fafb, #e7eaed); border-bottom: 1px solid #c9cfd5; border-radius: 5px 5px 0 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cx-dlg-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 10px 12px; }
.cx-dlg-foot { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; padding: 8px 12px 10px; }
.cx-dlg-foot .grow { flex: 1 1 auto; }
.cx-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 6px; background: #fff; border: 1px solid #c9cfd5; padding: 6px; min-height: 120px; max-height: 300px; overflow: auto; }
.cx-tile { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 4px 6px; border: 1px solid transparent; border-radius: 4px; text-align: center; cursor: default; }
.cx-tile:hover { background: #eef4fb; border-color: #c8daee; }
.cx-tile:focus { outline: none; background: #d0e4f8; border-color: #9cc0e6; }
.cx-tile img, .cx-tile .ic { width: 32px; height: 32px; }
.cx-tile .cx-tname { line-height: 1.25; word-break: break-word; }
.cx-tile .cx-tpkg { color: #888; font-size: 11px; }
.cx-dlg .cx-empty { padding: 18px 10px; color: #777; text-align: center; line-height: 1.5; }
.cx-field { display: grid; grid-template-columns: 90px 1fr auto; align-items: center; gap: 6px; margin-bottom: 7px; }
.cx-field label { color: #333; text-align: right; }
.cx-field.multi { align-items: start; }
.cx-field.multi label { padding-top: 4px; }
.cx-dlg input[type=text], .cx-dlg textarea, .cx-dlg select { border: 1px solid #b4bcc4; border-radius: 2px; background: #fff; color: #222; font-size: 12px; outline: none; }
.cx-dlg input[type=text] { height: 22px; padding: 0 5px; min-width: 0; }
.cx-dlg textarea { padding: 4px 5px; resize: vertical; }
.cx-dlg input:focus, .cx-dlg textarea:focus, .cx-dlg select:focus { border-color: #6a9fd6; box-shadow: 0 0 0 2px rgba(80, 140, 210, .18); }
.cx-code-label { margin: 8px 0 4px; color: #333; }
.cx-dlg textarea.cx-code { width: 100%; min-height: 86px; font-family: var(--rs-mono); font-size: 11.5px; white-space: pre-wrap; word-break: break-all; }
.cx-dlg select { height: 22px; }
.cx-help { color: var(--rs-link); cursor: pointer; }
.cx-help:hover { text-decoration: underline; }
`;

  RS.tab({
    id: 'connections',
    title: 'Connections',
    init(api) {
      const { h } = api;
      const I = Object.assign({}, api.icons, ICONS);
      const st = document.createElement('style');
      st.textContent = CSS;
      document.head.appendChild(st);

      let items = [];
      let loaded = false;
      let hasR = false;
      let current = api.state.get('current', null); // key of the connection shown in the explorer
      let filter = '';
      let selectedNode = null;
      const trees = new Map(); // key -> { nodes: Map(pathKey -> { state, children, error }), expanded: Set }

      const byKey = (k) => items.find((c) => c.key === k) || null;
      const pathKey = (p) => JSON.stringify(p.map((o) => [o.type, o.name]));
      const iconHtml = (uri, fallback) => (uri ? '<img src="' + api.esc(uri) + '" alt="">' : fallback);

      // ---- toolbars ------------------------------------------------------------------------------
      const search = api.searchBox({ placeholder: 'Filter by connection', width: 160, onInput: (v) => { filter = v.trim().toLowerCase(); render(); } });
      const newBtn = api.button({ icon: I.newConn, label: 'New Connection', title: 'New Connection', onClick: () => openNewConnection() });
      const connectMenu = (c) => [
        { label: 'R Console', icon: I.console, onClick: () => api.post('connect', { key: c.key, where: 'console' }) },
        { label: 'New R Script', icon: I.fileR, onClick: () => api.post('connect', { key: c.key, where: 'script' }) },
        { label: 'New R Notebook', icon: I.fileRmd, onClick: () => api.post('connect', { key: c.key, where: 'notebook' }) },
        { separator: true },
        { label: 'Copy to Clipboard', icon: I.copy, onClick: () => api.post('connect', { key: c.key, where: 'clipboard' }) },
      ];
      const refreshBtn = api.button({ icon: 'refresh', title: 'Refresh connection data', onClick: () => refresh() });

      function buildToolbar() {
        api.toolbar.textContent = '';
        api.toolbar2.textContent = '';
        const c = current ? byKey(current) : null;
        if (!c) {
          api.toolbar.append(newBtn, api.spacer(), search.el, refreshBtn);
          return;
        }
        const tb = [
          api.button({ icon: I.connect, label: 'Connect', title: 'Connect to this connection', menu: () => connectMenu(c) }),
        ];
        if (c.open) {
          for (const a of c.actions || []) {
            tb.push(api.button({ icon: a.icon ? '<img class="ic" src="' + api.esc(a.icon) + '" alt="">' : I.action, label: a.name, title: a.name,
              onClick: () => api.request('action', { key: c.key, name: a.name }).catch((e) => alertBox(e.message)) }));
          }
          tb.push(api.sep(), api.button({ icon: I.disconnect, title: 'Disconnect from this connection', onClick: () => disconnect(c) }));
        }
        tb.push(api.spacer(), refreshBtn);
        api.toolbar.append(...tb);
        const back = api.button({ icon: 'back', title: 'View all connections', onClick: () => show(null) });
        const head = h('span', { class: 'cx-head', title: c.host },
          h('span', { html: iconHtml(c.icon, c.open ? I.connOpen : I.connClosed) }),
          h('span', { class: 'cx-title', text: c.displayName }),
          h('span', { class: 'cx-sub', text: c.type + (c.open ? '' : ' (not connected)') }));
        api.toolbar2.append(back, head);
      }

      function disconnect(c) {
        api.request('disconnect', { key: c.key }).catch((e) => alertBox(e.message));
      }

      // ---- list view ------------------------------------------------------------------------------
      function renderList() {
        api.el.textContent = '';
        const rows = items.filter((c) => !filter || (c.displayName + ' ' + c.type + ' ' + c.host).toLowerCase().includes(filter));
        if (!rows.length) {
          api.el.appendChild(h('div', { class: 'empty-msg', text: filter ? 'No matching connections' : (hasR ? 'No connections. Use New Connection, or connect from R (for example with DBI and odbc), to see your connections here.' : 'No connections') }));
          return;
        }
        const tbody = h('tbody');
        for (const c of rows) {
          const tr = h('tr', { class: 'cx-row' + (c.open ? '' : ' cx-closed') + (c.key === current ? ' selected' : ''), title: c.host },
            h('td', { class: 'icon', html: iconHtml(c.icon, c.open ? I.connOpen : I.connClosed) }),
            h('td', { text: c.displayName }),
            h('td', { class: 'cx-type', text: c.type }),
            h('td', { class: 'cx-status', text: c.open ? 'Connected' : '' }),
            c.open ? h('td', { class: 'cx-x' }) : h('td', { class: 'cx-x' }, h('span', { html: api.icons.xsmall, title: 'Remove connection from history',
              onClick: (e) => { e.stopPropagation(); api.post('remove', { key: c.key }); } })),
            h('td', { class: 'cx-go', html: I.chevron, title: 'Explore connection' }));
          tr.addEventListener('click', () => show(c.key));
          tr.addEventListener('dblclick', () => { if (!c.open && c.connectCode) { api.post('connect', { key: c.key, where: 'console' }); } });
          tr.addEventListener('contextmenu', (e) => api.contextMenu(e, [
            { label: 'Explore Connection', onClick: () => show(c.key) },
            { separator: true },
            ...(c.connectCode ? connectMenu(c).map((it) => (it.label && !it.separator ? Object.assign({}, it, { label: it.label === 'Copy to Clipboard' ? 'Copy Connection Code' : 'Connect from ' + it.label }) : it)) : []),
            c.open ? { separator: true } : null,
            c.open ? { label: 'Disconnect', icon: I.disconnect, onClick: () => disconnect(c) } : { label: 'Remove from History', icon: api.icons.xsmall, onClick: () => api.post('remove', { key: c.key }) },
          ]));
          tbody.appendChild(tr);
        }
        api.el.appendChild(h('table', { class: 'rs-table cx-list' },
          h('colgroup', {}, h('col', { style: { width: '26px' } }), h('col'), h('col', { style: { width: '28%' } }), h('col', { style: { width: '78px' } }),
            h('col', { style: { width: '22px' } }), h('col', { style: { width: '22px' } })),
          h('thead', {}, h('tr', {}, h('th'), h('th', { text: 'Connection' }), h('th', { text: 'Type' }), h('th', { text: 'Status' }), h('th'), h('th'))),
          tbody));
      }

      // ---- explorer: object tree --------------------------------------------------------------------
      function tree(key) {
        if (!trees.has(key)) {
          const saved = api.state.get('expanded', {});
          trees.set(key, { nodes: new Map(), expanded: new Set(Array.isArray(saved[key]) ? saved[key] : []) });
        }
        return trees.get(key);
      }
      function saveExpanded(key) {
        const saved = Object.assign({}, api.state.get('expanded', {}));
        saved[key] = Array.from(tree(key).expanded).slice(0, 200);
        api.state.set('expanded', saved);
      }
      function iconFor(type, def) {
        if (def && def.icon) { return '<img src="' + api.esc(def.icon) + '" alt="">'; }
        const t = String(type || '').toLowerCase();
        if (/^(catalog|database|db|dataset|project|cluster|server)$/.test(t)) { return I.database; }
        if (/^(schema|namespace|folder)$/.test(t)) { return I.schema; }
        if (/view/.test(t)) { return I.view; }
        if (def && def.contains === 'data') { return I.table; }
        if (/table/.test(t)) { return I.table; }
        return def && def.contains ? I.schema : I.other;
      }

      async function load(c, objPath, kind) {
        const t = tree(c.key);
        const pk = pathKey(objPath) + (kind === 'columns' ? '#c' : '');
        const node = { state: 'loading', children: [], error: '' };
        t.nodes.set(pk, node); // the caller is rendering: it shows "Loading…" for this node
        await Promise.resolve();
        try {
          const r = await api.request(kind, { key: c.key, path: objPath });
          node.children = (r && (r.objects || r.columns)) || [];
          node.state = 'ok';
        } catch (e) {
          node.state = 'error';
          node.error = e.message || String(e);
        }
        if (current === c.key && t === tree(c.key) && t.nodes.get(pk) === node) { renderTree(); }
      }

      function renderTree() {
        const c = current ? byKey(current) : null;
        if (!c) { return; }
        const top = api.el.scrollTop;
        api.el.textContent = '';
        if (!c.open) { renderDisconnected(c); return; }
        const t = tree(c.key);
        const wrap = h('div', { class: 'cx-tree' });
        const addMsg = (depth, text, cls) => wrap.appendChild(h('div', { class: 'cx-node ' + (cls || 'cx-msg'), style: { paddingLeft: (6 + depth * 16 + 14) + 'px' }, text }));
        const walk = (objPath, types, depth) => {
          const isCols = types === 'columns';
          const pk = pathKey(objPath) + (isCols ? '#c' : '');
          const node = t.nodes.get(pk);
          if (!node) { load(c, objPath, isCols ? 'columns' : 'objects'); addMsg(depth, 'Loading…'); return; }
          if (node.state === 'loading') { addMsg(depth, 'Loading…'); return; }
          if (node.state === 'error') { addMsg(depth, node.error, 'cx-err'); return; }
          if (!node.children.length) { addMsg(depth, isCols ? 'No columns' : 'No objects'); return; }
          for (const o of node.children) {
            const pad = (6 + depth * 16) + 'px';
            if (isCols) {
              wrap.appendChild(h('div', { class: 'cx-node cx-col', style: { paddingLeft: pad }, title: o.name + (o.type ? ' (' + o.type + ')' : '') },
                h('span', { class: 'cx-exp' }), h('span', { class: 'cx-ico', html: I.column }),
                h('span', { class: 'cx-name', text: o.name }), h('span', { class: 'cx-ctype', text: o.type || '' })));
              continue;
            }
            const def = types && typeof types === 'object' ? types[o.type] : undefined;
            const isData = !def || def.contains === 'data';
            const childPath = objPath.concat([{ type: o.type, name: o.name }]);
            const ck = pathKey(childPath);
            const expanded = t.expanded.has(ck);
            const row = h('div', { class: 'cx-node' + (selectedNode === ck ? ' selected' : ''), style: { paddingLeft: pad }, title: o.name + ' (' + o.type + ')' },
              h('span', { class: 'cx-exp', html: expanded ? I.triDown : I.triRight }),
              h('span', { class: 'cx-ico', html: iconFor(o.type, def) }),
              h('span', { class: 'cx-name', text: o.name }));
            if (isData) {
              row.appendChild(h('span', { class: 'cx-prev', html: I.table, title: 'View table (up to 1,000 records)',
                onClick: (e) => { e.stopPropagation(); preview(c, childPath); } }));
            }
            row.addEventListener('click', () => {
              selectedNode = ck;
              if (t.expanded.has(ck)) { t.expanded.delete(ck); } else { t.expanded.add(ck); }
              saveExpanded(c.key);
              renderTree();
            });
            row.addEventListener('contextmenu', (e) => api.contextMenu(e, [
              { label: expanded ? 'Collapse' : 'Expand', onClick: () => row.click() },
              isData ? { label: 'Preview Data', icon: I.table, onClick: () => preview(c, childPath) } : null,
              { separator: true },
              { label: 'Copy Name', icon: I.copy, onClick: () => api.post('copy', { text: o.name }) },
            ]));
            wrap.appendChild(row);
            if (expanded) { walk(childPath, isData ? 'columns' : def.contains, depth + 1); }
          }
        };
        walk([], c.types || {}, 0);
        api.el.appendChild(wrap);
        api.el.scrollTop = top;
      }

      function renderDisconnected(c) {
        const box = h('div', { class: 'cx-off' },
          h('p', { text: c.connectCode ? 'This connection is not open. Connect using the code below:' : 'This connection is not open.' }),
          c.connectCode ? h('pre', { text: c.connectCode }) : null);
        if (c.connectCode) {
          const btn = h('button', { class: 'cx-btn primary', type: 'button', html: I.connect + '<span>Connect</span>', title: 'Run the connection code in the R console',
            onClick: () => api.post('connect', { key: c.key, where: 'console' }) });
          box.appendChild(btn);
        }
        api.el.appendChild(box);
      }

      function preview(c, objPath) {
        api.request('preview', { key: c.key, path: objPath }).catch((e) => alertBox(e.message));
      }

      function refresh() {
        api.request('refresh', {}).then(() => {
          if (current) { trees.delete(current); renderTree(); }
        }).catch(() => {});
      }

      // ---- views -------------------------------------------------------------------------------------
      function show(key) {
        current = key && byKey(key) ? key : null;
        api.state.set('current', current);
        selectedNode = null;
        render();
      }
      function render() {
        // (before the first state arrives the remembered connection is kept: it is not known yet)
        if (loaded && current && !byKey(current)) { current = null; api.state.set('current', null); }
        buildToolbar();
        if (current && byKey(current)) { renderTree(); } else { renderList(); }
      }

      // ---- small modal message --------------------------------------------------------------------------
      function modal(title, body, foot, onKey) {
        const back = h('div', { class: 'cx-back' });
        const dlg = h('div', { class: 'cx-dlg', role: 'dialog', 'aria-label': title },
          h('div', { class: 'cx-dlg-title', text: title }), body, foot);
        back.appendChild(dlg);
        const close = () => { back.remove(); document.removeEventListener('keydown', key, true); };
        const key = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
          if (onKey) { onKey(e, close); }
        };
        document.addEventListener('keydown', key, true);
        back.addEventListener('mousedown', (e) => { if (e.target === back) { close(); } });
        document.body.appendChild(back);
        return { back, dlg, close };
      }
      function alertBox(text) {
        const ok = h('button', { class: 'cx-btn primary', type: 'button', text: 'OK' });
        const m = modal('Connections', h('div', { class: 'cx-dlg-body', text }),
          h('div', { class: 'cx-dlg-foot' }, h('span', { class: 'grow' }), ok),
          (e, close) => { if (e.key === 'Enter') { e.preventDefault(); close(); } });
        ok.addEventListener('click', m.close);
        ok.focus();
      }

      // ---- New Connection dialog --------------------------------------------------------------------------
      function openNewConnection() {
        const tiles = h('div', { class: 'cx-tiles' }, h('div', { class: 'cx-empty', style: { gridColumn: '1 / -1' }, text: 'Loading connection types…' }));
        const cancel = h('button', { class: 'cx-btn', type: 'button', text: 'Cancel' });
        const helpLink = h('span', { class: 'cx-help', text: 'Using RStudio Connections',
          onClick: () => api.post('help', { url: 'https://docs.posit.co/ide/user/ide/guide/data/data-connections.html' }) });
        const m = modal('New Connection', h('div', { class: 'cx-dlg-body' }, tiles),
          h('div', { class: 'cx-dlg-foot' }, helpLink, h('span', { class: 'grow' }), cancel));
        cancel.addEventListener('click', m.close);
        cancel.focus();
        api.request('drivers', {}).then((list) => {
          tiles.textContent = '';
          if (!list || !list.length) {
            tiles.appendChild(h('div', { class: 'cx-empty', style: { gridColumn: '1 / -1' },
              text: 'No connection types were found. Install the odbc package and an ODBC driver, RSQLite or duckdb, or a package that provides RStudio connections (such as sparklyr or bigrquery).' }));
            return;
          }
          list.forEach((d, i) => {
            const tile = h('div', { class: 'cx-tile', tabindex: '0', title: d.name + (d.pkg ? ' (' + d.pkg + ')' : '') },
              h('span', { html: iconHtml(d.icon, I.database) }),
              h('span', { class: 'cx-tname', text: d.name }),
              d.kind === 'odbc' ? h('span', { class: 'cx-tpkg', text: 'ODBC' }) : null);
            const go = () => { m.close(); openSnippet(d); };
            tile.addEventListener('click', go);
            tile.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
            tiles.appendChild(tile);
            if (i === 0) { tile.focus(); }
          });
        }).catch((e) => {
          tiles.textContent = '';
          tiles.appendChild(h('div', { class: 'cx-empty', style: { gridColumn: '1 / -1' }, text: 'Could not list connection types: ' + e.message }));
        });
      }

      function fillTemplate(template, values) {
        return template.replace(/\$\{(\d+):([^}=]*)(?:=([^}]*))?\}/g, (all, n) => (n in values ? values[n] : ''));
      }

      function openSnippet(d) {
        const values = {};
        let codeEdited = false;
        const code = h('textarea', { class: 'cx-code', spellcheck: 'false', rows: '6', 'aria-label': 'Connection Code' });
        const regen = () => { if (!codeEdited) { code.value = fillTemplate(d.template, values); } };
        code.addEventListener('input', () => { codeEdited = true; });
        const fields = (d.fields || []).map((f) => {
          values[f.n] = f.def || '';
          const input = f.multiline
            ? h('textarea', { rows: '2', spellcheck: 'false', placeholder: f.label === 'Parameters' ? 'e.g. Server=myserver;Database=mydb;UID=me;' : '' })
            : h('input', { type: 'text', spellcheck: 'false' });
          input.value = values[f.n];
          input.addEventListener('input', () => { values[f.n] = input.value; regen(); });
          const browse = f.browse ? h('button', { class: 'cx-btn', type: 'button', text: 'Browse…', onClick: () => {
            api.request('browse', { title: 'Choose ' + f.label }).then((p) => { if (p) { input.value = p; values[f.n] = p; regen(); } }).catch(() => {});
          } }) : h('span');
          return h('div', { class: 'cx-field' + (f.multiline ? ' multi' : '') }, h('label', { text: f.label + ':' }), input, browse);
        });
        regen();
        const where = h('select', { 'aria-label': 'Connect from' },
          h('option', { value: 'console', text: 'R Console' }), h('option', { value: 'script', text: 'New R Script' }),
          h('option', { value: 'notebook', text: 'New R Notebook' }), h('option', { value: 'clipboard', text: 'Copy to Clipboard' }));
        where.value = api.state.get('connectFrom', 'console');
        const ok = h('button', { class: 'cx-btn primary', type: 'button', text: 'OK' });
        const cancel = h('button', { class: 'cx-btn', type: 'button', text: 'Cancel' });
        const body = h('div', { class: 'cx-dlg-body' }, ...fields,
          h('div', { class: 'cx-code-label', text: 'Connection Code:' }), code,
          d.help ? h('div', { style: { marginTop: '6px' } }, h('span', { class: 'cx-help', text: 'Using ' + d.name, onClick: () => api.post('help', { url: d.help }) })) : null);
        const submit = (close) => {
          api.state.set('connectFrom', where.value);
          api.post('newConnection', { code: code.value, where: where.value });
          close();
        };
        const m = modal(d.name, body,
          h('div', { class: 'cx-dlg-foot' }, h('span', { text: 'Connect from:' }), where, h('span', { class: 'grow' }), ok, cancel),
          (e, close) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || (e.target && e.target.tagName === 'INPUT'))) { e.preventDefault(); submit(close); }
          });
        ok.addEventListener('click', () => submit(m.close));
        cancel.addEventListener('click', m.close);
        const first = m.dlg.querySelector('.cx-field input, .cx-field textarea') || code;
        first.focus();
        if (first.select) { first.select(); }
      }

      // ---- messages from the extension --------------------------------------------------------------------
      api.on('state', (m) => {
        const prev = new Map(items.map((c) => [c.key, c]));
        items = m.items || [];
        hasR = !!m.hasR;
        loaded = true;
        for (const c of items) {
          const p = prev.get(c.key);
          // re-opened connection: start with a fresh tree
          if (p && !p.open && c.open) { trees.delete(c.key); }
        }
        if (m.reveal && byKey(m.reveal)) {
          trees.delete(m.reveal);
          current = m.reveal;
          api.state.set('current', current);
        }
        render();
      });
      api.on('updated', (m) => { if (m.key) { trees.delete(m.key); if (m.key === current) { renderTree(); } } });
      api.on('newConnection', () => openNewConnection());
      api.on('refreshTree', () => refresh());

      render();
      api.post('load');
    },
  });
})();
