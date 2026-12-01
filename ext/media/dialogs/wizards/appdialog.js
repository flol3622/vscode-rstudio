// "New Shiny Web Application" / "New Plumber API" dialogs and the R Documentation / small name+directory dialogs.
(function () {
  'use strict';
  const { h, field, radioGroup, pathChooser, request, frame, mount, keys, start, cancel } = window.RSD;

  start((init) => {
    const shiny = init.kind === 'shiny';
    const title = shiny ? 'New Shiny Web Application' : 'New Plumber API';
    const name = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', value: shiny ? '' : '' });
    const dir = pathChooser(init.defaultDirDisplay, { kind: 'folder', title: 'Choose Directory' });
    dir.setFull(init.defaultDir, init.defaultDirDisplay);
    const parts = [field(shiny ? 'Application name:' : 'Name:', name)];
    let type = null;
    if (shiny) {
      type = radioGroup('apptype', [
        { id: 'single', label: 'Single File (app.R)' },
        { id: 'multi', label: 'Multiple File (ui.R/server.R)' },
      ], 'single');
      parts.push(h('div', { class: 'field' }, h('label', { class: 'lbl' }, 'Application type:'), type.el));
    }
    parts.push(field('Create within directory:', dir.el));
    let busy = false;
    const fr = frame(title, 480, parts, [
      { id: 'ok', label: 'Create', right: true, default: true, onclick: async () => {
        if (busy) { return; }
        const n = name.value.trim();
        if (!n) { fr.err.textContent = 'Please enter a name.'; return; }
        if (/[\/\\:*?"<>|]/.test(n) || n === '.' || n === '..') { fr.err.textContent = 'The name contains characters that are not allowed in a directory name.'; return; }
        busy = true; fr.err.textContent = '';
        const r = await request('create', { name: n, dir: dir.get(), appType: type ? type.get() : 'single' });
        busy = false;
        if (r && r.error) { fr.err.textContent = r.error; }
      } },
      { id: 'cancel', label: 'Cancel', onclick: cancel },
    ]);
    mount(fr.dlg);
    keys(() => fr.btn.ok, cancel);
    name.focus();
  });
})();
