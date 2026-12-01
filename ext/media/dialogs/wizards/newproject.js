// New Project Wizard (RStudio: File > New Project...).
(function () {
  'use strict';
  const { h, ICONS, field, checkbox, pathChooser, request, frame, mount, keys, start, cancel } = window.RSD;

  start((init) => {
    const TYPES = [
      { id: 'empty', icon: 'project', title: 'New Project', desc: 'Start a project in a brand new working directory', head: 'Create New Project', nameLabel: 'Directory name:' },
      { id: 'package', icon: 'rpackage', title: 'R Package', desc: 'Create an R package with the standard layout', head: 'Create R Package', nameLabel: 'Package name:' },
      { id: 'shiny', icon: 'shiny', title: 'Shiny Application', desc: 'Create a new Shiny web application', head: 'Create Shiny Application', nameLabel: 'Directory name:' },
    ];
    if (init.quarto) {
      TYPES.push(
        { id: 'quarto-default', icon: 'quarto', title: 'Quarto Project', desc: 'Create a Quarto project', head: 'Create Quarto Project', nameLabel: 'Directory name:' },
        { id: 'quarto-website', icon: 'quarto', title: 'Quarto Website', desc: 'Create a Quarto website', head: 'Create Quarto Website', nameLabel: 'Directory name:' },
        { id: 'quarto-blog', icon: 'quarto', title: 'Quarto Blog', desc: 'Create a Quarto blog', head: 'Create Quarto Blog', nameLabel: 'Directory name:' },
        { id: 'quarto-book', icon: 'quarto', title: 'Quarto Book', desc: 'Create a Quarto book', head: 'Create Quarto Book', nameLabel: 'Directory name:' },
        { id: 'quarto-manuscript', icon: 'quarto', title: 'Quarto Manuscript', desc: 'Create a Quarto manuscript', head: 'Create Quarto Manuscript', nameLabel: 'Directory name:' });
    }
    // Remembered between invocations by the extension (last parent directory).
    let parentDir = { full: init.defaultDir, display: init.defaultDirDisplay };
    const stack = []; // page names
    let state = {};
    let busy = false;

    const choice = (icon, title, desc, onpick) => h('div', {
      class: 'choice', tabindex: '0', role: 'button', onclick: onpick,
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onpick(); } },
    }, h('div', { class: 'cic', html: ICONS[icon] }), h('div', { class: 'ctx' }, h('div', { class: 'ct' }, title), h('div', { class: 'cd' }, desc)), h('div', { class: 'arr', html: ICONS.arrow }));

    function go(page, s) { stack.push(page); state = Object.assign(state, s || {}); render(); }
    function back() { if (busy) { return; } stack.pop(); render(); }

    function listPage(head, items, f) {
      const fr = frame('New Project Wizard', 540, [h('h2', { class: 'page' }, head), h('div', { class: 'choices' }, items)], [
        stack.length > 1 ? { id: 'back', label: '‹ Back', onclick: back } : null,
        { id: 'cancel', label: 'Cancel', right: true, onclick: cancel },
      ].filter(Boolean), 440);
      mount(fr.dlg);
      const first = fr.dlg.querySelector('.choice');
      if (first) { first.focus(); }
      keys(() => null, cancel);
    }

    function formPage(head, buildFields, submitLabel, collect, validate) {
      const fields = [h('h2', { class: 'page' }, head)];
      const ctl = buildFields(fields);
      const fr = frame('New Project Wizard', 540, fields, [
        { id: 'back', label: '‹ Back', onclick: back },
        { id: 'ok', label: submitLabel, right: true, default: true, onclick: submit },
        { id: 'cancel', label: 'Cancel', onclick: () => { if (!busy) { cancel(); } } },
      ], 440);
      async function submit() {
        if (busy) { return; }
        const data = collect(ctl);
        const bad = validate ? validate(data) : null;
        if (bad) { fr.err.textContent = bad; return; }
        busy = true;
        fr.err.textContent = '';
        fr.btn.ok.disabled = true; fr.btn.back.disabled = true;
        fr.btn.ok.textContent = 'Creating…';
        const r = await request('create', data);
        busy = false;
        if (r && r.error) {
          fr.err.textContent = r.error;
          fr.btn.ok.disabled = false; fr.btn.back.disabled = false;
          fr.btn.ok.textContent = submitLabel;
        }
      }
      mount(fr.dlg);
      keys(() => fr.btn.ok, () => { if (!busy) { cancel(); } });
      const t = fr.dlg.querySelector('input[type=text]');
      if (t) { t.focus(); t.select(); }
    }

    function parentField(fields, label) {
      const pc = pathChooser(parentDir.display, { kind: 'folder', title: 'Choose Directory', current: parentDir.full });
      pc.setFull(parentDir.full, parentDir.display);
      pc.onchange = (r) => { parentDir = { full: r.path, display: r.display || r.path }; };
      fields.push(field(label || 'Create project as subdirectory of:', pc.el));
      return pc;
    }

    function render() {
      const page = stack[stack.length - 1];
      if (page === 'start') {
        listPage('Create Project', [
          choice('newDir', 'New Directory', 'Start a project in a brand new working directory', () => go('type')),
          choice('existingDir', 'Existing Directory', 'Associate a project with an existing working directory', () => go('existing')),
          choice('git', 'Version Control', 'Checkout a project from a version control repository', () => go('vcs')),
        ]);
      } else if (page === 'type') {
        listPage('Project Type', TYPES.map((t) => choice(t.icon, t.title, t.desc, () => go('form', { type: t })))); 
      } else if (page === 'form') {
        const t = state.type;
        formPage(t.head, (fields) => {
          const name = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', value: '' });
          fields.push(field(t.nameLabel, name));
          const pc = parentField(fields);
          const git = checkbox('Create a git repository', false);
          const boxes = [git.el];
          let renv = null;
          if (init.renv) { renv = checkbox('Use renv with this project', false); boxes.push(renv.el); }
          const ns = checkbox('Open in new session', false);
          boxes.push(ns.el);
          fields.push(h('div', { style: 'margin-top:14px' }, boxes));
          return { name, pc, git, renv, ns };
        }, 'Create Project', (c) => ({
          kind: 'new', ptype: t.id, name: c.name.value.trim(), parent: c.pc.get(), git: c.git.input.checked,
          renv: !!(c.renv && c.renv.input.checked), newSession: c.ns.input.checked,
        }), (d) => {
          if (!d.name) { return 'Please enter a ' + (t.id === 'package' ? 'package' : 'directory') + ' name.'; }
          if (/[\/\\:*?"<>|]/.test(d.name) || d.name === '.' || d.name === '..') { return 'The name contains characters that are not allowed in a directory name.'; }
          if (t.id === 'package' && !/^[A-Za-z][A-Za-z0-9.]*[A-Za-z0-9]$/.test(d.name)) {
            return 'Invalid package name. Package names must start with a letter, contain only letters, numbers and periods, and end with a letter or number (at least two characters).';
          }
          return null;
        });
      } else if (page === 'existing') {
        formPage('Create Project from Existing Directory', (fields) => {
          const pc = pathChooser('', { kind: 'folder', title: 'Choose Existing Directory' });
          fields.push(field('Project working directory:', pc.el));
          const ns = checkbox('Open in new session', false);
          fields.push(h('div', { style: 'margin-top:14px' }, ns.el));
          return { pc, ns };
        }, 'Create Project', (c) => ({ kind: 'existing', dir: c.pc.get(), newSession: c.ns.input.checked }),
        (d) => (d.dir ? null : 'Please choose the existing directory to use as the project working directory.'));
      } else if (page === 'vcs') {
        listPage('Create Project from Version Control', [
          choice('git', 'Git', 'Clone a project from a Git repository', () => go('git')),
        ]);
      } else if (page === 'git') {
        formPage('Clone Git Repository', (fields) => {
          const url = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'https://github.com/username/repository' });
          const dir = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off' });
          let edited = false;
          dir.addEventListener('input', () => { edited = true; });
          url.addEventListener('input', () => {
            if (!edited) {
              const m = /([^\/:\\]+?)(?:\.git)?\/?$/.exec(url.value.trim());
              dir.value = m ? m[1] : '';
            }
          });
          fields.push(field('Repository URL:', url), field('Project directory name:', dir));
          const pc = parentField(fields);
          const ns = checkbox('Open in new session', false);
          fields.push(h('div', { style: 'margin-top:14px' }, ns.el));
          return { url, dir, pc, ns };
        }, 'Create Project', (c) => ({ kind: 'git', url: c.url.value.trim(), name: c.dir.value.trim(), parent: c.pc.get(), newSession: c.ns.input.checked }),
        (d) => {
          if (!d.url) { return 'Please enter the repository URL.'; }
          if (!d.name) { return 'Please enter the project directory name.'; }
          if (/[\/\\:*?"<>|]/.test(d.name)) { return 'The directory name contains characters that are not allowed.'; }
          return null;
        });
      }
    }
    stack.push('start');
    render();
  });
})();
