// "New R Markdown" and "New Quarto Document" dialogs (RStudio: File > New File).
(function () {
  'use strict';
  const { h, small, field, checkbox, radioGroup, request, frame, mount, keys, start, cancel, post } = window.RSD;

  start((init) => {
    const quarto = init.kind === 'quarto';
    const CATS = quarto ? [
      { id: 'document', label: 'Document', icon: 'doc' },
      { id: 'presentation', label: 'Presentation', icon: 'slides' },
      { id: 'interactive', label: 'Interactive', icon: 'shinyDoc' },
    ] : [
      { id: 'document', label: 'Document', icon: 'doc' },
      { id: 'presentation', label: 'Presentation', icon: 'slides' },
      { id: 'shiny', label: 'Shiny', icon: 'shinyDoc' },
      { id: 'template', label: 'From Template', icon: 'template' },
    ];
    const FORMATS = quarto ? {
      document: [
        { id: 'html', label: 'HTML', desc: 'Recommended format for authoring (you can switch to PDF or Word output anytime).' },
        { id: 'pdf', label: 'PDF', desc: 'PDF output requires a LaTeX installation (e.g. TinyTeX, installed with "quarto install tinytex").' },
        { id: 'docx', label: 'Word', desc: 'Previewing Word documents requires an installation of MS Word (or OpenOffice/LibreOffice).' },
      ],
      presentation: [
        { id: 'revealjs', label: 'Reveal JS', desc: 'HTML presentation using the reveal.js library.' },
        { id: 'pptx', label: 'PowerPoint', desc: 'Presentation in Microsoft PowerPoint format.' },
        { id: 'beamer', label: 'Beamer', desc: 'PDF presentation (requires a LaTeX installation).' },
      ],
      interactive: [
        { id: 'shiny', label: 'Shiny', desc: 'HTML document with Shiny inputs and outputs (server: shiny).' },
      ],
    } : {
      document: [
        { id: 'html_document', label: 'HTML', desc: 'Recommended format for authoring (you can switch to PDF or Word output anytime).' },
        { id: 'pdf_document', label: 'PDF', desc: 'PDF output requires TeX (MiKTeX on Windows, MacTeX 2013+ on OS X, TeX Live 2013+ on Linux).' },
        { id: 'word_document', label: 'Word', desc: 'Previewing Word documents requires an installation of MS Word (or OpenOffice/LibreOffice).' },
      ],
      presentation: [
        { id: 'ioslides_presentation', label: 'HTML (ioslides)', desc: 'HTML presentation with ioslides' },
        { id: 'slidy_presentation', label: 'HTML (Slidy)', desc: 'HTML presentation with Slidy' },
        { id: 'beamer_presentation', label: 'PDF (Beamer)', desc: 'PDF presentation with LaTeX Beamer' },
        { id: 'powerpoint_presentation', label: 'PowerPoint', desc: 'Presentation in Microsoft PowerPoint format' },
      ],
      shiny: [
        { id: 'shiny_document', label: 'Shiny Document', desc: 'Interactive document with Shiny inputs and outputs' },
        { id: 'shiny_presentation', label: 'Shiny Presentation', desc: 'Interactive ioslides presentation with Shiny inputs and outputs' },
      ],
    };

    const s = { cat: init.cat || 'document', title: 'Untitled', author: init.author || '', date: false, dateText: init.today || '', engine: 'knitr', visual: false, tpl: null, tplName: '', tplDir: null };
    const formats = {};
    for (const c of Object.keys(FORMATS)) { formats[c] = FORMATS[c][0].id; }
    let busy = false;

    function nav() {
      return h('div', { class: 'nav', role: 'listbox' }, CATS.map((c) => h('div', {
        class: 'nav-item' + (c.id === s.cat ? ' sel' : ''), tabindex: '0', role: 'option', 'aria-selected': c.id === s.cat ? 'true' : 'false',
        onclick: () => { s.cat = c.id; render(); },
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); s.cat = c.id; render(); } },
      }, h('span', { html: small(c.icon) }), c.label)));
    }

    function render() {
      const fr0 = [];
      let pane;
      let ctl = {};
      if (s.cat === 'template') {
        pane = templatePane(ctl);
      } else {
        const title = h('input', { type: 'text', value: s.title, spellcheck: 'false' });
        const author = h('input', { type: 'text', value: s.author, spellcheck: 'false' });
        const date = checkbox('Use current date when rendering document', s.date);
        const fmtGroup = radioGroup('fmt', FORMATS[s.cat], formats[s.cat], (v) => { formats[s.cat] = v; });
        ctl = { title, author, date, fmt: fmtGroup };
        const parts = [field('Title:', title)];
        parts.push(field('Author:', author));
        if (!quarto) {
          const dateIn = h('input', { type: 'text', value: s.dateText, spellcheck: 'false', disabled: s.date });
          date.input.addEventListener('change', () => { dateIn.disabled = date.input.checked; });
          ctl.dateIn = dateIn;
          parts.push(h('div', { class: 'field' }, h('label', { class: 'lbl' }, 'Date:'), dateIn, h('div', { style: 'margin-top:6px' }, date.el)));
        }
        parts.push(h('div', { class: 'fieldset' }, h('div', { class: 'legend' }, quarto ? 'Format:' : 'Default Output Format:'), fmtGroup.el));
        if (quarto) {
          const eng = radioGroup('eng', [{ id: 'knitr', label: 'Knitr' }, { id: 'jupyter', label: 'Jupyter' }, { id: 'none', label: 'None' }], s.engine, (v) => { s.engine = v; });
          ctl.eng = eng;
          eng.el.style.cssText = 'display:flex;gap:22px';
          parts.push(h('div', { class: 'fieldset' }, h('div', { class: 'legend' }, 'Engine:'), eng.el));
          const vis = checkbox('Use visual markdown editor', s.visual);
          ctl.visual = vis;
          parts.push(vis.el);
        }
        pane = h('div', { class: 'pane' }, parts);
      }
      const split = h('div', { class: 'split' }, nav(), pane);
      const fr = frame(quarto ? 'New Quarto Document' : 'New R Markdown', quarto ? 640 : 660, [split], [
        { id: 'empty', label: 'Create Empty Document', onclick: () => { if (!busy) { post('empty'); } } },
        { id: 'ok', label: 'OK', right: true, default: true, onclick: ok },
        { id: 'cancel', label: 'Cancel', onclick: cancel },
      ]);
      async function ok() {
        if (busy) { return; }
        let data;
        if (s.cat === 'template') {
          if (!s.tpl) { fr.err.textContent = 'Please select a template.'; return; }
          data = { cat: 'template', tpl: s.tpl.id, name: ctl.name ? ctl.name.value.trim() : '', dir: ctl.dir ? ctl.dir.get() : '' };
          if (s.tpl.createDir && (!data.name || !data.dir)) { fr.err.textContent = 'Please enter a directory name and location.'; return; }
        } else {
          s.title = ctl.title.value; s.author = ctl.author.value; s.date = ctl.date ? ctl.date.input.checked : false; if (ctl.dateIn) { s.dateText = ctl.dateIn.value; }
          if (ctl.visual) { s.visual = ctl.visual.input.checked; }
          data = { cat: s.cat, format: ctl.fmt.get(), title: s.title, author: s.author, dynamicDate: s.date, date: s.dateText, engine: s.engine, visual: s.visual };
        }
        busy = true;
        const r = await request('create', data);
        busy = false;
        if (r && r.error) { fr.err.textContent = r.error; }
      }
      mount(fr.dlg);
      keys(() => fr.btn.ok, cancel);
      const t = fr.dlg.querySelector('input[type=text]');
      if (t) { t.focus(); t.select(); }
    }

    function templatePane(ctl) {
      const list = h('div', { class: 'tpl-list', role: 'listbox' });
      const desc = h('div', { class: 'tpl-desc' }, s.tpl ? s.tpl.description || '' : '');
      const extra = h('div', {});
      const refreshExtra = () => {
        extra.textContent = '';
        if (s.tpl && s.tpl.createDir) {
          const name = h('input', { type: 'text', value: '', spellcheck: 'false' });
          const dir = window.RSD.pathChooser(init.defaultDirDisplay, { kind: 'folder', title: 'Choose Directory' });
          dir.setFull(init.defaultDir, init.defaultDirDisplay);
          ctl.name = name; ctl.dir = dir;
          extra.appendChild(field('Name:', name));
          extra.appendChild(field('Create in:', dir.el));
        } else { ctl.name = null; ctl.dir = null; }
      };
      const items = init.templates || [];
      if (!items.length) {
        list.appendChild(h('div', { class: 'tpl-item', style: 'color:#777' }, 'No R Markdown templates were found in the installed packages.'));
      }
      items.forEach((t) => {
        const el = h('div', { class: 'tpl-item' + (s.tpl && s.tpl.id === t.id ? ' sel' : ''), role: 'option', onclick: () => {
          s.tpl = t; Array.from(list.children).forEach((c) => c.classList.remove('sel')); el.classList.add('sel');
          desc.textContent = t.description || ''; refreshExtra();
        } }, t.name + ' {' + t.package + '}');
        list.appendChild(el);
      });
      refreshExtra();
      return h('div', { class: 'pane' }, h('div', { class: 'field' }, h('label', { class: 'lbl' }, 'Template:'), list), desc, extra);
    }
    render();
  });
})();
