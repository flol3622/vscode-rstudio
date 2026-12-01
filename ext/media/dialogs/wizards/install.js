// RStudio's "Install Packages" dialog.
(function () {
  'use strict';
  const { h, field, checkbox, pathChooser, frame, mount, keys, start, cancel, post, on } = window.RSD;

  start((init) => {
    let names = init.packages || [];
    let loading = !!init.loading;
    const from = h('select', {}, h('option', { value: 'repo' }, 'Repository (CRAN)'), h('option', { value: 'file' }, 'Package Archive File (.tgz; .tar.gz)'));
    const libs = init.libs && init.libs.length ? init.libs : [];
    const lib = h('select', {}, libs.map((l) => h('option', { value: l.path, selected: l.path === init.defaultLib }, l.display)));
    const deps = checkbox('Install dependencies', true);

    // Repository mode: package names with autocomplete.
    const input = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'data-noenter': 'ac', role: 'combobox', 'aria-autocomplete': 'list' });
    const list = h('div', { class: 'ac-list', role: 'listbox', style: 'display:none' });
    const status = h('div', { class: 'hint' });
    let matches = [];
    let sel = -1;
    const tokenStart = () => input.value.slice(0, input.selectionStart).search(/[^\s,]*$/);
    function currentToken() { return input.value.slice(tokenStart(), input.selectionStart); }
    function refresh() {
      const tok = currentToken().toLowerCase();
      matches = [];
      if (tok.length >= 1) {
        const starts = []; const contains = [];
        for (const n of names) {
          const l = n.toLowerCase();
          if (l.startsWith(tok)) { starts.push(n); if (starts.length >= 60) { break; } }
        }
        matches = starts;
        if (matches.length < 60) {
          for (const n of names) { if (matches.length >= 60) { break; } if (!n.toLowerCase().startsWith(tok) && n.toLowerCase().includes(tok)) { contains.push(n); } }
          matches = starts.concat(contains).slice(0, 60);
        }
      }
      sel = matches.length ? 0 : -1;
      draw();
    }
    function draw() {
      list.textContent = '';
      if (!matches.length || document.activeElement !== input) { list.style.display = 'none'; return; }
      matches.forEach((m, i) => {
        const tok = currentToken();
        const idx = m.toLowerCase().indexOf(tok.toLowerCase());
        const item = h('div', { class: 'ac-item' + (i === sel ? ' sel' : ''), role: 'option', onmousedown: (e) => { e.preventDefault(); pick(i); } },
          idx === 0 ? [h('b', {}, m.slice(0, tok.length)), m.slice(tok.length)] : m);
        list.appendChild(item);
      });
      list.style.display = 'block';
      const s = list.querySelector('.sel');
      if (s) { s.scrollIntoView({ block: 'nearest' }); }
    }
    function pick(i) {
      const st = tokenStart();
      const end = input.selectionStart;
      const rest = input.value.slice(end);
      input.value = input.value.slice(0, st) + matches[i] + ' ' + rest.replace(/^[^\s,]*/, '').replace(/^\s+/, '');
      const pos = st + matches[i].length + 1;
      input.setSelectionRange(pos, pos);
      matches = []; draw();
    }
    input.addEventListener('input', refresh);
    input.addEventListener('blur', () => { matches = []; draw(); });
    input.addEventListener('keydown', (e) => {
      if (matches.length && list.style.display !== 'none') {
        if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % matches.length; draw(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + matches.length) % matches.length; draw(); return; }
        if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); pick(sel); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); matches = []; draw(); return; }
      } else if (e.key === 'Enter') {
        e.preventDefault(); ok.click();
      }
    });
    function setStatus() {
      status.textContent = '';
      if (loading) { status.appendChild(h('span', { class: 'spin' })); status.appendChild(document.createTextNode('Loading the list of available packages…')); }
      else if (!names.length) { status.textContent = 'The list of available packages could not be loaded; type the package names.'; }
    }
    setStatus();
    on('packages', (m) => { names = m.packages || []; loading = false; setStatus(); refresh(); });

    const repoRow = h('div', { class: 'field' }, h('label', { class: 'lbl' }, 'Packages (separate multiple with space or comma):'), h('div', { class: 'ac' }, input, list), status);
    const archive = pathChooser('', { kind: 'file', title: 'Choose Package Archive File', filters: { 'Package archives': ['tgz', 'gz', 'zip'] } });
    const fileRow = h('div', { class: 'field', style: 'display:none' }, h('label', { class: 'lbl' }, 'Package archive:'), archive.el);
    from.addEventListener('change', () => {
      const f = from.value === 'file';
      repoRow.style.display = f ? 'none' : ''; fileRow.style.display = f ? '' : 'none';
      deps.el.style.display = f ? 'none' : '';
      (f ? archive.btn : input).focus();
    });

    const body = [
      field('Install from:', from), repoRow, fileRow,
      field('Install to Library:', lib), h('div', {}, deps.el),
    ];
    const fr = frame('Install Packages', 440, body, [
      { id: 'ok', label: 'Install', right: true, default: true, onclick: submit },
      { id: 'cancel', label: 'Cancel', onclick: cancel },
    ]);
    const ok = fr.btn.ok;
    function submit() {
      const mode = from.value;
      const data = { mode, lib: lib.value, deps: deps.input.checked };
      if (mode === 'repo') {
        data.packages = input.value.split(/[\s,]+/).filter(Boolean);
        if (!data.packages.length) { fr.err.textContent = 'Please enter the name of at least one package.'; input.focus(); return; }
      } else {
        data.file = archive.get();
        if (!data.file) { fr.err.textContent = 'Please choose a package archive file.'; return; }
      }
      post('install', data);
    }
    mount(fr.dlg);
    keys(() => ok, cancel);
    input.focus();
  });
})();
