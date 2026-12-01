// History tab (webview side): RStudio's History pane, a selectable list of the commands run in the console.
(function () {
  'use strict';

  const CSS = `
.hist-content:focus { outline: none; }
.hist-tbl td { font-family: var(--rs-mono); font-size: 11.5px; user-select: none; cursor: default; height: 19px; }
.hist-tbl tr.selected td { background: var(--rs-select-strong); }
.hist-content:focus .hist-tbl tr.selected td { background: var(--rs-select-strong); }
.hist-content:not(:focus) .hist-tbl tr.selected td { background: var(--rs-select); }
`;

  RS.tab({
    id: 'history',
    title: 'History',
    init(api) {
      const { h } = api;
      const st = document.createElement('style');
      st.textContent = CSS;
      document.head.appendChild(st);
      api.el.classList.add('hist-content');
      api.el.setAttribute('tabindex', '0');

      let entries = [];
      let filter = '';
      let selected = new Set(); // indices into entries
      let anchor = -1; // last clicked index (range start / keyboard cursor)
      let cursor = -1;
      let stickBottom = true; // keep the newest entry in view
      let rows = []; // [{ index, tr }] currently shown, in order

      // ---- actions -------------------------------------------------------------------------
      const selectedIdx = () => Array.from(selected).filter((i) => i < entries.length).sort((a, b) => a - b);
      const selectedText = () => selectedIdx().map((i) => entries[i]);
      const toConsole = () => { const t = selectedText(); if (t.length) { api.post('toConsole', { entries: t }); } };
      const toSource = () => { const t = selectedText(); if (t.length) { api.post('toSource', { entries: t }); } };
      const removeSel = () => {
        const idx = selectedIdx();
        if (idx.length) { api.post('remove', { items: idx.map((i) => ({ index: i, text: entries[i] })), total: entries.length }); }
      };

      const btnConsole = api.button({ icon: 'toConsole', label: 'To Console', title: 'Send the selected items to the R console', onClick: toConsole });
      const btnSource = api.button({ icon: 'toSource', label: 'To Source', title: 'Insert the selected items into the active source document', onClick: toSource });
      const btnRemove = api.button({ icon: 'remove', title: 'Remove the selected history entries', onClick: removeSel });
      api.toolbar.append(
        api.button({ icon: 'open', title: 'Load history from an existing file', onClick: () => api.post('load') }),
        api.button({ icon: 'save', title: 'Save history into a file', onClick: () => api.post('save') }),
        api.sep(), btnConsole, btnSource, api.sep(), btnRemove,
        api.button({ icon: 'broom', title: 'Clear all history entries', onClick: () => api.post('clear') }),
        api.spacer(),
        api.searchBox({ placeholder: '', width: 150, onInput: (v) => { filter = v.trim().toLowerCase(); draw(); } }).el,
      );

      function syncButtons() {
        const none = selected.size === 0;
        btnConsole.setDisabled(none);
        btnSource.setDisabled(none);
        btnRemove.setDisabled(none);
      }

      // ---- rendering -----------------------------------------------------------------------
      const atBottom = () => api.el.scrollTop + api.el.clientHeight >= api.el.scrollHeight - 6;
      const scrollBottom = () => { api.el.scrollTop = api.el.scrollHeight; };

      function draw() {
        const wasBottom = stickBottom;
        const top = api.el.scrollTop;
        api.el.textContent = '';
        rows = [];
        syncButtons();
        if (!entries.length) { api.el.appendChild(h('div', { class: 'empty-msg', text: 'History is empty' })); return; }
        const tbody = h('tbody');
        entries.forEach((text, index) => {
          if (filter && !text.toLowerCase().includes(filter)) { return; }
          const tr = h('tr', { class: selected.has(index) ? 'selected' : '', 'data-i': String(index) },
            h('td', { title: text, text: text.replace(/\n/g, ' ↵ ') }));
          tbody.appendChild(tr);
          rows.push({ index, tr });
        });
        if (!rows.length) { api.el.appendChild(h('div', { class: 'empty-msg', text: 'No matching history entries' })); return; }
        api.el.appendChild(h('table', { class: 'rs-table hist-tbl' }, h('colgroup', {}, h('col')), tbody));
        if (wasBottom) { scrollBottom(); } else { api.el.scrollTop = top; }
      }

      function paintSelection() {
        for (const r of rows) { r.tr.classList.toggle('selected', selected.has(r.index)); }
        syncButtons();
      }

      function ensureVisible(index) {
        const r = rows.find((x) => x.index === index);
        if (r) { r.tr.scrollIntoView({ block: 'nearest' }); }
      }

      // ---- selection -----------------------------------------------------------------------
      api.el.addEventListener('scroll', () => { stickBottom = atBottom(); });

      api.el.addEventListener('mousedown', (e) => {
        const tr = e.target.closest && e.target.closest('tr[data-i]');
        if (!tr) { return; }
        const index = Number(tr.getAttribute('data-i'));
        if (e.shiftKey && anchor >= 0) {
          const a = rows.findIndex((r) => r.index === anchor);
          const b = rows.findIndex((r) => r.index === index);
          if (a >= 0 && b >= 0) {
            selected = new Set(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.index));
          }
        } else if (e.metaKey || e.ctrlKey) {
          if (selected.has(index)) { selected.delete(index); } else { selected.add(index); }
          anchor = index;
        } else {
          selected = new Set([index]);
          anchor = index;
        }
        cursor = index;
        paintSelection();
        api.el.focus();
      });
      api.el.addEventListener('dblclick', (e) => {
        if (e.target.closest && e.target.closest('tr[data-i]')) { toConsole(); }
      });

      api.el.addEventListener('keydown', (e) => {
        const mod = e.metaKey || e.ctrlKey;
        if (e.key === 'Enter') {
          e.preventDefault();
          if (e.shiftKey) { toSource(); } else { toConsole(); }
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          removeSel();
        } else if (mod && (e.key === 'a' || e.key === 'A')) {
          e.preventDefault();
          selected = new Set(rows.map((r) => r.index));
          paintSelection();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          if (!rows.length) { return; }
          const pos = rows.findIndex((r) => r.index === cursor);
          const next = pos < 0 ? (e.key === 'ArrowUp' ? rows.length - 1 : 0)
            : Math.max(0, Math.min(rows.length - 1, pos + (e.key === 'ArrowUp' ? -1 : 1)));
          const index = rows[next].index;
          if (e.shiftKey && anchor >= 0) {
            const a = rows.findIndex((r) => r.index === anchor);
            selected = new Set(rows.slice(Math.min(a, next), Math.max(a, next) + 1).map((r) => r.index));
          } else {
            selected = new Set([index]);
            anchor = index;
          }
          cursor = index;
          paintSelection();
          ensureVisible(index);
        }
      });

      // ---- data ----------------------------------------------------------------------------
      api.on('entries', (m) => {
        const next = Array.isArray(m.entries) ? m.entries : [];
        const first = entries.length === 0;
        // Keep the selection (by index) only when the list merely grew at the end.
        const grew = next.length >= entries.length && (entries.length === 0 || next[entries.length - 1] === entries[entries.length - 1]);
        if (!grew) { selected = new Set(); anchor = -1; cursor = -1; }
        else { selected = new Set(Array.from(selected).filter((i) => i < next.length)); }
        if (first) { stickBottom = true; }
        entries = next;
        draw();
      });
      api.onShow(() => { if (stickBottom) { scrollBottom(); } });

      draw();
    },
  });
})();
