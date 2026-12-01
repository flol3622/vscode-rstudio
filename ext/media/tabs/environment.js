// Environment tab (webview side): RStudio's Environment pane with List/Grid views.
(function () {
  'use strict';

  const CSS = `
.env-name { display: flex; align-items: center; gap: 3px; min-width: 0; }
.env-name .env-label { overflow: hidden; text-overflow: ellipsis; }
.env-exp { flex: 0 0 16px; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; cursor: default; }
.env-exp .ic { width: 14px; height: 14px; }
.env-val { color: #555; }
.env-tbl td.env-tblicon { width: 26px; padding: 0 4px 0 2px; text-align: right; }
.env-tbl td.env-tblicon .ic { width: 15px; height: 15px; cursor: default; }
.env-tbl tr.env-row td { cursor: default; }
.env-tbl tr.env-child td { padding-left: 38px; height: 17px; white-space: pre; border-bottom: 0; color: #444; background: #fff; }
.env-tbl tr.env-child:hover td { background: #fff; }
.env-tbl tr.env-child.env-note td { font-family: var(--rs-font); }
.env-grid td.env-chk, .env-grid th.env-chk { width: 26px; text-align: center; padding: 0; }
.env-grid td.num, .env-grid th.num { text-align: right; }
.env-grid td.env-link { color: var(--rs-link); }
.env-mem-sep, .env-mem { display: none; }
.env-mem-on .env-mem-sep { display: block; }
.env-mem-on .env-mem { display: inline-flex; }
`;

  RS.tab({
    id: 'environment',
    title: 'Environment',
    init(api) {
      const { h, icons: I } = api;
      const st = document.createElement('style');
      st.textContent = CSS;
      document.head.appendChild(st);

      const GLOBAL = '.GlobalEnv';
      const GROUPS = [['data', 'Data'], ['values', 'Values'], ['functions', 'Functions']];
      let hasR = false;
      let searchPath = [];
      let globalData = null; // { objects, truncated } of the global environment
      let envName = GLOBAL;
      let other = { state: 'ok', objects: [], error: '' }; // listing of a non-global environment
      let mode = api.state.get('mode', 'list') === 'grid' ? 'grid' : 'list';
      let sort = { key: 'name', dir: 1 };
      let filter = '';
      let loadSeq = 0;
      const expanded = new Set(api.state.get('expanded', []));
      const strCache = new Map(); // env \0 name -> { lines } | { error }
      const checked = new Set();

      const keyOf = (name) => envName + '\u0000' + name;

      // ---- toolbar row 1 -------------------------------------------------------------------
      const importItem = (label, kind) => ({ label, onClick: () => api.post('import', { kind }) });
      const memBtn = api.button({
        icon: 'pie', label: '', title: 'Memory usage', class: 'env-mem',
        menu: [
          { label: 'Memory Usage Report…', onClick: () => api.post('memoryAction', { kind: 'report' }) },
          { label: 'Free Unused R Memory', onClick: () => api.post('memoryAction', { kind: 'free' }) },
        ],
      });
      const memSep = api.sep();
      memSep.classList.add('env-mem-sep');
      const viewBtn = api.button({
        icon: mode === 'grid' ? 'grid' : 'list', label: mode === 'grid' ? 'Grid' : 'List', title: 'Switch between list and grid view',
        menu: () => [
          { label: 'List', icon: 'list', checked: mode === 'list', onClick: () => setMode('list') },
          { label: 'Grid', icon: 'grid', checked: mode === 'grid', onClick: () => setMode('grid') },
        ],
      });
      api.toolbar.append(
        api.button({ icon: 'open', title: 'Load workspace…', onClick: () => api.post('load') }),
        api.button({ icon: 'save', title: 'Save workspace as…', onClick: () => api.post('save') }),
        api.sep(),
        api.button({
          icon: 'importData', label: 'Import Dataset', title: 'Import dataset',
          menu: [
            importItem('From Text (base)…', 'text'), importItem('From Text (readr)…', 'readr'),
            { separator: true }, importItem('From Excel…', 'excel'),
            { separator: true }, importItem('From SPSS…', 'spss'), importItem('From SAS…', 'sas'), importItem('From Stata…', 'stata'),
          ],
        }),
        memSep, memBtn,
        api.sep(),
        api.button({
          icon: 'broom', title: 'Clear objects from the workspace',
          onClick: () => api.post('clear', { names: mode === 'grid' && envName === GLOBAL && checked.size ? Array.from(checked) : [] }),
        }),
        api.spacer(), viewBtn,
        api.button({ icon: 'refresh', title: 'Refresh the list of objects in the environment', onClick: () => refresh() }),
      );

      // ---- toolbar row 2 -------------------------------------------------------------------
      const envBtn = api.button({
        label: 'Global Environment', title: 'Environment to display',
        menu: () => {
          const items = [{ label: 'Global Environment', checked: envName === GLOBAL, onClick: () => setEnv(GLOBAL) }];
          for (const n of searchPath) {
            if (n !== GLOBAL) { items.push({ label: n, checked: envName === n, onClick: () => setEnv(n) }); }
          }
          return items;
        },
      });
      const search = api.searchBox({ placeholder: '', width: 150, onInput: (v) => { filter = v.trim().toLowerCase(); render(); } });
      api.toolbar2.append(
        api.button({ icon: 'rlogo', label: 'R', title: 'Language', menu: [{ label: 'R', checked: true }] }),
        envBtn, api.spacer(), search.el,
      );

      // ---- data ----------------------------------------------------------------------------
      const objects = () => (envName === GLOBAL ? ((globalData && globalData.objects) || []) : other.objects);
      const matches = (o) => !filter || String(o.name).toLowerCase().includes(filter) || String(o.value == null ? '' : o.value).toLowerCase().includes(filter);

      function setMode(m) {
        mode = m;
        api.state.set('mode', m);
        viewBtn.setIcon(m === 'grid' ? 'grid' : 'list');
        viewBtn.setLabel(m === 'grid' ? 'Grid' : 'List');
        render();
      }

      function setEnv(name) {
        envName = name;
        envBtn.setLabel(name === GLOBAL ? 'Global Environment' : name);
        checked.clear();
        if (name === GLOBAL) { render(); fetchExpanded(); return; }
        loadOther();
      }

      function loadOther() {
        const seq = ++loadSeq;
        other = { state: 'loading', objects: [], error: '' };
        render();
        api.request('envList', { env: envName }).then((res) => {
          if (seq !== loadSeq) { return; }
          other = { state: 'ok', objects: (res && res.objects) || [], error: '' };
          render();
          fetchExpanded();
        }, (err) => {
          if (seq !== loadSeq) { return; }
          other = { state: 'error', objects: [], error: (err && err.message) || 'Error' };
          render();
        });
      }

      function refresh() {
        if (envName !== GLOBAL) { loadOther(); return; }
        api.request('envList', { env: GLOBAL }).then((res) => {
          if (res) { globalData = res; }
          render();
          fetchExpanded();
        }, () => { render(); });
      }

      /** str() of every expanded object (re-run after each environment change; old text stays meanwhile). */
      let strSeq = 0;
      function fetchExpanded() {
        const seq = ++strSeq;
        const env = envName;
        for (const o of objects()) {
          const k = keyOf(o.name);
          if (!expanded.has(k) || !o.expandable) { continue; }
          api.request('str', { name: o.name, env }).then((res) => {
            if (seq !== strSeq || env !== envName) { return; }
            strCache.set(k, { lines: (res && res.lines) || [] });
            render();
          }, (err) => {
            if (seq !== strSeq || env !== envName) { return; }
            strCache.set(k, { error: (err && err.message) || 'R is busy' });
            render();
          });
        }
      }

      function toggle(o) {
        const k = keyOf(o.name);
        if (expanded.has(k)) { expanded.delete(k); } else { expanded.add(k); strCache.delete(k); }
        api.state.set('expanded', Array.from(expanded).slice(-200));
        render();
        if (expanded.has(k)) { fetchExpanded(); }
      }

      const view = (o) => { if (envName === GLOBAL) { api.post('view', { name: o.name }); } };

      // ---- rendering -----------------------------------------------------------------------
      let raf = 0;
      function render() {
        if (raf) { return; }
        raf = requestAnimationFrame(() => { raf = 0; draw(); });
      }

      function message(text) {
        api.el.textContent = '';
        api.el.appendChild(h('div', { class: 'empty-msg', text }));
      }

      function draw() {
        const top = api.el.scrollTop;
        const list = objects();
        if (envName !== GLOBAL && other.state === 'loading') { message('Loading…'); return; }
        if (envName !== GLOBAL && other.state === 'error') { message(other.error); return; }
        if (!hasR || !list.length) { message(filter && list.length ? 'No matching objects' : 'Environment is empty'); return; }
        const shown = list.filter(matches);
        if (!shown.length) { message('No matching objects'); return; }
        // forget checks of objects that are gone
        const names = new Set(list.map((o) => o.name));
        for (const n of Array.from(checked)) { if (!names.has(n)) { checked.delete(n); } }
        api.el.textContent = '';
        api.el.appendChild(mode === 'grid' ? gridTable(shown) : listTable(shown));
        api.el.scrollTop = top;
      }

      function listTable(shown) {
        const tbody = h('tbody');
        const tbl = h('table', { class: 'rs-table env-tbl' },
          h('colgroup', {}, h('col', { style: { width: 'max(35%, 90px)' } }), h('col'), h('col', { style: { width: '26px' } })), tbody);
        for (const [group, title] of GROUPS) {
          const rows = shown.filter((o) => (o.group || 'values') === group);
          if (!rows.length) { continue; }
          tbody.appendChild(h('tr', { class: 'section' }, h('td', { colspan: '3', text: title })));
          for (const o of rows) { addListRows(tbody, o, group); }
        }
        return tbl;
      }

      function addListRows(tbody, o, group) {
        const k = keyOf(o.name);
        const isOpen = expanded.has(k) && o.expandable;
        const clickable = group !== 'values' || o.expandable;
        const exp = h('span', { class: 'env-exp', html: o.expandable ? (isOpen ? I.collapse : I.expand) : '' });
        if (o.expandable) { exp.addEventListener('click', (e) => { e.stopPropagation(); toggle(o); }); }
        const onView = clickable ? () => view(o) : null;
        const nameTd = h('td', { class: 'env-nm', title: o.name }, h('span', { class: 'env-name' }, exp, h('span', { class: 'env-label', text: o.name })));
        const valText = o.value == null ? '' : String(o.value);
        const valTd = h('td', { class: 'env-val', title: valText, text: valText });
        const iconTd = h('td', { class: 'env-tblicon' });
        if (group === 'data') {
          iconTd.innerHTML = I.table;
          iconTd.firstChild && iconTd.firstChild.setAttribute('title', 'View data frame');
        }
        const tr = h('tr', { class: 'env-row' }, nameTd, valTd, iconTd);
        if (onView) { tr.addEventListener('click', onView); }
        tbody.appendChild(tr);
        if (isOpen) {
          const c = strCache.get(k);
          const lines = c && c.lines ? c.lines : null;
          if (!c) { tbody.appendChild(childRow('Loading…', true)); }
          else if (c.error) { tbody.appendChild(childRow(c.error, true)); }
          else { for (const l of lines) { tbody.appendChild(childRow(l, false)); } }
        }
      }

      function childRow(text, note) {
        return h('tr', { class: 'env-child' + (note ? ' env-note muted' : '') },
          h('td', { colspan: '3', class: note ? '' : 'mono', title: text, text }));
      }

      const clsOf = (o) => (Array.isArray(o.cls) ? o.cls.join(', ') : String(o.cls == null ? '' : o.cls));
      const COLS = [
        ['name', 'Name', (o) => String(o.name).toLowerCase(), ''],
        ['cls', 'Type', (o) => clsOf(o).toLowerCase(), ''],
        ['length', 'Length', (o) => Number(o.length) || 0, 'num'],
        ['size', 'Size', (o) => Number(o.size) || 0, 'num'],
        ['value', 'Value', (o) => String(o.value == null ? '' : o.value).toLowerCase(), ''],
      ];

      function gridTable(shown) {
        const col = COLS.find((c) => c[0] === sort.key) || COLS[0];
        const rows = shown.slice().sort((a, b) => {
          const x = col[2](a), y = col[2](b);
          return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
        });
        const all = h('input', { type: 'checkbox', title: 'Select all' });
        const nChecked = rows.filter((o) => checked.has(o.name)).length;
        all.checked = nChecked > 0 && nChecked === rows.length;
        all.indeterminate = nChecked > 0 && nChecked < rows.length;
        all.addEventListener('change', () => {
          for (const o of rows) { if (all.checked) { checked.add(o.name); } else { checked.delete(o.name); } }
          render();
        });
        const head = h('tr', {}, h('th', { class: 'env-chk' }, all));
        for (const [key, title, , cls] of COLS) {
          const th = h('th', { class: 'sortable ' + cls, title: 'Sort by ' + title }, title,
            key === sort.key ? h('span', { class: 'sort', text: sort.dir > 0 ? '▲' : '▼' }) : null);
          th.addEventListener('click', () => { sort = { key, dir: sort.key === key ? -sort.dir : 1 }; render(); });
          head.appendChild(th);
        }
        const tbody = h('tbody');
        for (const o of rows) {
          const cb = h('input', { type: 'checkbox' });
          cb.checked = checked.has(o.name);
          cb.addEventListener('change', () => { if (cb.checked) { checked.add(o.name); } else { checked.delete(o.name); } render(); });
          const valText = o.value == null ? '' : String(o.value);
          const nameTd = h('td', { class: 'env-link', title: o.name, text: o.name });
          nameTd.addEventListener('click', () => view(o));
          tbody.appendChild(h('tr', { class: checked.has(o.name) ? 'selected' : '' },
            h('td', { class: 'env-chk' }, cb), nameTd,
            h('td', { title: clsOf(o), text: clsOf(o) }),
            h('td', { class: 'num', text: o.length == null ? '' : String(o.length) }),
            h('td', { class: 'num', text: o.size == null ? '' : api.fmtSize(o.size) }),
            h('td', { class: 'env-val', title: valText, text: valText })));
        }
        return h('table', { class: 'rs-table env-tbl env-grid' },
          h('colgroup', {}, h('col', { style: { width: '26px' } }), h('col', { style: { width: '24%' } }), h('col', { style: { width: '16%' } }),
            h('col', { style: { width: '12%' } }), h('col', { style: { width: '12%' } }), h('col')),
          h('thead', {}, head), tbody);
      }

      // ---- memory label --------------------------------------------------------------------
      function setMem(kib) {
        const on = typeof kib === 'number';
        api.toolbar.classList.toggle('env-mem-on', on);
        if (!on) { return; }
        const mib = kib / 1024;
        const label = mib >= 1024 ? (mib / 1024).toFixed(2).replace(/\.?0+$/, '') + ' GiB' : Math.round(mib) + ' MiB';
        memBtn.setLabel(label);
        memBtn.setTitle('Memory used by R: ' + label);
      }

      // ---- messages from the extension -----------------------------------------------------
      api.on('env', (m) => {
        globalData = m.env || null;
        if (envName === GLOBAL) { render(); fetchExpanded(); }
      });
      api.on('state', (m) => {
        hasR = !!m.hasR;
        searchPath = Array.isArray(m.searchPath) ? m.searchPath : [];
        if (!hasR) { globalData = null; setMem(null); }
        render();
      });
      api.on('mem', (m) => setMem(m.kib));
      api.on('refresh', () => refresh());
      api.onShow(() => render());

      render();
    },
  });
})();
