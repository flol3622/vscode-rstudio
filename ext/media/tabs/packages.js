// Packages tab (webview side): installed packages grouped by library, with load checkboxes. Data comes from lib/tabs/packages.js.
(function () {
  'use strict';
  RS.tab({
    id: 'packages',
    title: 'Packages',
    init(api) {
      const h = api.h;
      const I = api.icons;
      let data = { libs: [], loading: true };
      let attached = new Set();
      let filter = '';

      const style = document.createElement('style');
      style.textContent = [
        '.pk-table td.pk-chk, .pk-table th.pk-chk { width: 24px; padding: 0 0 0 6px; }',
        '.pk-table td.pk-desc { color: #444; }',
        '.pk-table td.pk-ico { width: 22px; padding: 0 2px; text-align: center; }',
        '.pk-table td.pk-ico .ic { width: 14px; height: 14px; cursor: pointer; }',
        '.pk-table td.pk-ico .ic:hover { opacity: .75; }',
        '.pk-table tr.section td { cursor: default; }',
      ].join('\n');
      document.head.appendChild(style);

      const post = (t, d) => api.post(t, d);
      const search = api.searchBox({ placeholder: 'Search', width: 170, onInput: (v) => { filter = v.trim().toLowerCase(); render(); } });
      api.toolbar.append(
        api.button({ icon: 'install', label: 'Install', title: 'Install packages', onClick: () => post('install') }),
        api.button({ icon: 'update', label: 'Update', title: 'Update installed packages', onClick: () => post('update') }),
        api.spacer(), search.el,
        api.button({ icon: 'refresh', title: 'Refresh', onClick: () => post('refresh') }));

      function render() {
        const top = api.el.scrollTop;
        api.el.textContent = '';
        if (data.error) { api.el.appendChild(h('div', { class: 'empty-msg', text: data.error })); return; }
        if (data.loading && !data.libs.length) { api.el.appendChild(h('div', { class: 'empty-msg', text: 'Loading packages…' })); return; }
        const tbody = h('tbody');
        let shown = 0;
        for (const lib of data.libs) {
          const rows = lib.pkgs.filter((p) => !filter || p.n.toLowerCase().includes(filter) || p.t.toLowerCase().includes(filter));
          if (!rows.length) { continue; }
          tbody.appendChild(h('tr', { class: 'section', title: lib.path }, h('td', { colspan: '6', text: lib.label })));
          for (const p of rows) {
            shown++;
            const box = h('input', { type: 'checkbox', title: attached.has(p.n) ? 'Detach ' + p.n : 'Load ' + p.n });
            box.checked = attached.has(p.n);
            box.addEventListener('change', () => {
              // optimistic: keep the new state; the next R state confirms or reverts it
              if (box.checked) { attached.add(p.n); } else { attached.delete(p.n); }
              post('check', { pkg: p.n, on: box.checked });
            });
            tbody.appendChild(h('tr', { 'data-pkg': p.n },
              h('td', { class: 'pk-chk' }, box),
              h('td', { title: p.n }, h('a', { class: 'link', text: p.n, onClick: () => post('help', { pkg: p.n }) })),
              h('td', { class: 'pk-desc', title: p.t, text: p.t }),
              h('td', { text: p.v }),
              h('td', { class: 'pk-ico' }, p.u ? h('span', { html: I.globe, title: p.u, onClick: () => api.openExternal(p.u) }) : null),
              h('td', { class: 'pk-ico' }, h('span', { html: I.xsmall, title: 'Remove package', onClick: () => post('uninstall', { pkg: p.n, lib: lib.path }) }))));
          }
        }
        if (!shown) {
          api.el.appendChild(h('div', { class: 'empty-msg', text: filter ? 'No matching packages' : 'No packages found' }));
          return;
        }
        api.el.appendChild(h('table', { class: 'rs-table pk-table' },
          h('colgroup', {}, h('col', { style: { width: '24px' } }), h('col', { style: { width: '25%' } }), h('col'),
            h('col', { style: { width: '70px' } }), h('col', { style: { width: '22px' } }), h('col', { style: { width: '22px' } })),
          h('thead', {}, h('tr', {}, h('th', { class: 'pk-chk' }), h('th', { text: 'Name' }), h('th', { text: 'Description' }),
            h('th', { text: 'Version' }), h('th'), h('th'))),
          tbody));
        api.el.scrollTop = top;
      }

      // Cheap in-place update of the checkboxes when only the attached set changed.
      function syncChecks() {
        api.el.querySelectorAll('tr[data-pkg]').forEach((tr) => {
          tr.querySelector('input').checked = attached.has(tr.dataset.pkg);
        });
      }

      api.on('packages', (m) => { data = { libs: m.libs || [], loading: !!m.loading, error: m.error }; render(); });
      api.on('attached', (m) => { attached = new Set(m.attached || []); syncChecks(); });
      api.onShow(() => post('rescan'));
      render();
      post('load');
    },
  });
})();
