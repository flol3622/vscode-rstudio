// Import Dataset dialogs (webview side): From Text (base), From Text (readr), From Excel, From SPSS/SAS/Stata.
(function () {
  'use strict';
  const K = window.DlgKit;
  const C = window.DataIOCode;
  const { post, h, select, row, check, debounce } = K;

  const ENCODINGS = [['', 'Automatic'], ['UTF-8', 'UTF-8'], ['latin1', 'ISO-8859-1 (latin1)'], ['CP1252', 'Windows-1252'], ['UTF-16', 'UTF-16'], ['UTF-16LE', 'UTF-16LE'], ['UTF-16BE', 'UTF-16BE'], ['ASCII', 'ASCII']];
  const TEXT_LABEL = { '': 'utf-8', 'UTF-8': 'utf-8', latin1: 'latin1', CP1252: 'windows-1252', 'UTF-16': 'utf-16le', 'UTF-16LE': 'utf-16le', 'UTF-16BE': 'utf-16be', ASCII: 'ascii' };
  const TYPES = ['guess', 'character', 'double', 'integer', 'logical', 'date', 'time', 'datetime', 'factor', 'skip', 'only'];

  let init;
  let kind;
  const S = { file: '', name: '', nameTouched: false, catalog: '', previewId: 0, loadId: 0, cols: [], sheets: [], lastErr: '', busy: false };
  let o; // options of the current kind
  const els = {};

  K.on('init', (m) => { init = m; kind = m.kind; build(); if (m.file) { setFile(m.file); } });
  K.on('file', (m) => { if (m.what === 'catalog') { S.catalog = m.path; els.catalog.value = m.path; update(); } else { setFile(m.path); } });
  K.on('loaded', onLoaded);
  K.on('previewResult', onPreview);
  K.on('error', (m) => showError(m.message));
  post('ready');

  // ---- option defaults -------------------------------------------------------------------------
  function defaults() {
    if (kind === 'base') { return { header: true, rowNames: 'auto', sep: 'comma', dec: 'period', quote: 'double', comment: '', na: 'NA', factors: false, encoding: '' }; }
    if (kind === 'readr') { return { delim: 'comma', quote: 'default', escape: 'double', escapeTouched: false, comment: '', na: '', skip: 0, names: true, trim: true, view: true, locale: {}, types: {} }; }
    if (kind === 'excel') { return { sheet: '', range: '', maxRows: 0, skip: 0, na: '', names: true, view: true }; }
    return { fn: 'read_sav', view: true };
  }

  // ---- UI ------------------------------------------------------------------------------------------
  const pkgNs = () => (kind === 'readr' ? 'readr' : kind === 'excel' ? 'readxl' : kind === 'base' ? '' : 'haven');
  function fileExpr(preview) { return preview ? '.f' : (C.isUrl(S.file) ? C.q(S.file) : C.q(C.tilde(S.file, init.home))); }
  function callFor(preview) {
    const f = fileExpr(preview);
    if (kind === 'base') { return C.baseCall(o, f, preview); }
    if (kind === 'readr') { return C.readrCall(previewOpts(o, preview), f, preview); }
    if (kind === 'excel') { return C.excelCall(o, f, preview); }
    return C.havenCall(o, f, preview, S.catalog ? C.q(S.catalog) : null);
  }
  /** Columns marked skip / only are left in the preview (shown dimmed) so they can be changed back. */
  function previewOpts(op, preview) {
    if (!preview) { return Object.assign({}, op, { types: typeList(op) }); }
    const list = typeList(op).map((t) => (t.type === 'skip' || t.type === 'only' ? { name: t.name, type: 'guess' } : t));
    return Object.assign({}, op, { types: list });
  }
  function typeList(op) {
    const names = S.cols.map((c) => c.name);
    return names.map((n) => ({ name: n, type: op.types[n] || 'guess', base: op.types[n] }));
  }

  function build() {
    const app = document.getElementById('app');
    o = defaults();
    app.textContent = '';
    // file row
    els.file = h('input', { type: 'text', spellcheck: 'false', placeholder: kind === 'base' ? '' : 'File path or URL',
      onkeydown: (e) => { if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); if (els.file.value.trim()) { setFile(els.file.value.trim()); } } },
      onchange: () => { if (els.file.value.trim() && els.file.value.trim() !== S.file) { setFile(els.file.value.trim()); } } });
    const fileRow = h('div', { class: 'fileline' }, h('label', { text: kind === 'base' ? 'Input File:' : 'File/URL:' }), els.file,
      h('button', { text: 'Browse...', onclick: () => post('browse', { current: S.file }) }));
    els.err = h('div', { class: 'err' });
    els.busy = h('div', { class: 'busy', text: 'Updating preview…', style: 'display:none' });
    els.tableBox = h('div', { class: 'box table' }, els.busy);
    els.tableHost = h('div');
    els.tableBox.insertBefore(els.tableHost, els.busy);

    els.name = h('input', { type: 'text', spellcheck: 'false', oninput: () => { o.name = els.name.value; S.nameTouched = true; update(false); } });
    o.name = '';
    const nameRow = row('Name:', els.name);

    let main;
    if (kind === 'base') { main = buildBase(nameRow); } else { main = buildOther(nameRow); }

    els.code = h('div', { class: 'code' });
    const codeBox = h('div', { class: 'code-wrap' },
      h('div', { class: 'sect', text: 'Code Preview:' }), els.code,
      h('button', { class: 'copy-ic', title: 'Copy code to clipboard', html: K.COPY_ICON, onclick: () => post('copyText', { text: els.code.textContent }) }));
    els.importBtn = h('button', { class: 'default', text: 'Import', onclick: doImport });
    els.updateBtn = h('button', { text: 'Update Preview', onclick: () => refresh(true) });
    const footer = h('div', { class: 'footer' }, els.updateBtn, h('span', { class: 'spacer' }), els.importBtn, h('button', { text: 'Cancel', onclick: () => post('cancel') }));
    app.append(fileRow, main); if (kind !== 'base') { app.append(codeBox); } app.append(footer);
    // the "Code Preview" box also exists for base (hidden): update() writes into it
    K.keys(doImport, () => post('cancel'));
    syncControls();
    update(false);
    els.file.focus();
  }

  function buildBase(nameRow) {
    const sel = (key, opts) => { const s = select(opts, o[key], () => { o[key] = s.value; refresh(); }); els[key] = s; return s; };
    const rowNames = sel('rowNames', [['auto', 'Automatic'], ['first', 'Use first column'], ['numbers', 'Use numbers']]);
    const heading = h('div', { class: 'inline' },
      h('label', { class: 'inline' }, h('input', { type: 'radio', name: 'hd', value: 'yes', onchange: () => { o.header = true; refresh(); } }), 'Yes'),
      h('label', { class: 'inline' }, h('input', { type: 'radio', name: 'hd', value: 'no', onchange: () => { o.header = false; refresh(); } }), 'No'));
    els.hdYes = heading.querySelector('input[value=yes]'); els.hdNo = heading.querySelector('input[value=no]');
    const naIn = h('input', { type: 'text', value: 'NA', spellcheck: 'false', oninput: () => { o.na = naIn.value; refresh(); } }); els.na = naIn;
    const fac = check('Strings as factors', false, () => { o.factors = fac.input.checked; refresh(); }); els.factors = fac.input;
    const opts = h('div', { class: 'col opts' },
      h('div', { class: 'sect', text: 'Import Options' }),
      nameRow,
      row('Encoding:', sel('encoding', ENCODINGS)),
      row('Heading:', heading),
      row('Row names:', rowNames),
      row('Separator:', sel('sep', [['whitespace', 'Whitespace'], ['comma', 'Comma'], ['semicolon', 'Semicolon'], ['tab', 'Tab']])),
      row('Decimal:', sel('dec', [['period', 'Period'], ['comma', 'Comma']])),
      row('Quote:', sel('quote', [['double', 'Double quote (")'], ['single', "Single quote (')"], ['none', 'None']])),
      row('Comment:', sel('comment', [['', 'None'], ['#', '#'], ['!', '!'], ['%', '%'], ['@', '@'], ['/', '/'], ['~', '~']])),
      row('na.strings:', naIn),
      fac.el);
    els.raw = h('pre', { class: 'raw' });
    const rawBox = h('div', { class: 'box raw' }, els.raw);
    const right = h('div', { class: 'col grow', style: 'gap:4px' },
      h('div', { class: 'sect', text: 'Input File:' }), rawBox,
      h('div', { class: 'sect gap', text: 'Data Frame:' }), els.tableBox);
    return h('div', { class: 'dlg-main' }, opts, right);
  }

  function buildOther(nameRow) {
    const opts = h('div', { class: 'col opts' }, h('div', { class: 'sect', text: 'Import Options' }), nameRow);
    const add = (el) => opts.append(el);
    const num = (key, label, min) => {
      const i = h('input', { type: 'number', min: min === undefined ? '0' : min, step: '1', oninput: () => { o[key] = parseInt(i.value, 10) || 0; refresh(); } });
      els[key] = i; return row(label, i);
    };
    const txt = (key, label, ph) => {
      const i = h('input', { type: 'text', spellcheck: 'false', placeholder: ph || '', oninput: () => { o[key] = i.value; refresh(); } });
      els[key] = i; return row(label, i);
    };
    const sel = (key, label, optsList, after) => { const s = select(optsList, o[key], () => { o[key] = s.value; if (after) { after(); } refresh(); }); els[key] = s; return row(label, s); };
    const chk = (key, label, rf) => { const c = check(label, o[key], () => { o[key] = c.input.checked; if (rf) { refresh(); } else { update(false); } }); els[key] = c.input; return c.el; };
    if (kind === 'readr') {
      add(num('skip', 'Skip:'));
      add(chk('names', 'First Row as Names', true));
      add(chk('trim', 'Trim Spaces', true));
      add(chk('view', 'Open Data Viewer', false));
      add(sel('delim', 'Delimiter:', [['comma', 'Comma'], ['semicolon', 'Semicolon'], ['tab', 'Tab'], ['whitespace', 'Whitespace'], ['pipe', 'Pipe (|)'], ['colon', 'Colon (:)']], () => {
        if (!o.escapeTouched) { o.escape = o.delim === 'comma' ? 'double' : 'none'; els.escape.value = o.escape; }
      }));
      add(sel('quote', 'Quotes:', [['default', 'Default'], ['single', 'Single (\')'], ['none', 'None']]));
      add(sel('escape', 'Escape:', [['none', 'None'], ['backslash', 'Backslash'], ['double', 'Double'], ['both', 'Both']], () => { o.escapeTouched = true; }));
      add(sel('comment', 'Comment:', [['', 'Default'], ['#', '#'], ['%', '%'], ['//', '//'], ['!', '!'], ['|', '|'], ['\\', '\\'], ['@', '@'], ['~', '~']]));
      add(sel('na', 'NA:', [['', 'Default'], ['NA', 'NA'], ['0', '0'], ['-', '-'], ['""', 'Empty'], ['N/A', 'N/A']]));
      els.localeText = h('span', { class: 'hint', text: 'Default' });
      add(h('div', { class: 'row' }, h('label', { class: 'lbl', text: 'Locale:' }), els.localeText, h('span', { style: 'flex:1' }),
        h('button', { class: 'small-btn', text: 'Configure...', onclick: configureLocale })));
    } else if (kind === 'excel') {
      els.sheet = select([['', '(loading)']], '', () => { o.sheet = els.sheet.selectedIndex === 0 ? '' : els.sheet.value; refresh(); });
      add(row('Sheet:', els.sheet));
      add(txt('range', 'Range:', 'A1:D10'));
      add(num('maxRows', 'Max Rows:'));
      add(num('skip', 'Skip:'));
      add(txt('na', 'NA:'));
      add(chk('names', 'First Row as Names', true));
      add(chk('view', 'Open Data Viewer', false));
    } else {
      o.fn = C.havenFn(kind, '');
      if (kind === 'sas') {
        els.catalog = h('input', { type: 'text', spellcheck: 'false', onchange: () => { S.catalog = els.catalog.value.trim(); refresh(); } });
        add(h('div', { class: 'row' }, h('label', { class: 'lbl', text: 'Format file:' }), els.catalog));
        add(h('div', { class: 'row' }, h('span', { style: 'flex:1' }), h('button', { class: 'small-btn', text: 'Browse...', onclick: () => post('browse', { what: 'catalog', current: S.file }) })));
      }
      add(chk('view', 'Open Data Viewer', false));
    }
    const left = h('div', { class: 'col grow', style: 'gap:4px' }, h('div', { class: 'sect', text: kind === 'readr' ? 'Data Preview:' : 'Data Preview:' }), els.tableBox);
    return h('div', { class: 'dlg-main' }, left, opts);
  }

  function syncControls() {
    if (kind === 'base') {
      for (const k of ['encoding', 'rowNames', 'sep', 'dec', 'quote', 'comment']) { els[k].value = o[k]; }
      els.na.value = o.na; els.factors.checked = o.factors; els.hdYes.checked = o.header; els.hdNo.checked = !o.header;
    } else if (kind === 'readr') {
      for (const k of ['delim', 'quote', 'escape', 'comment', 'na']) { els[k].value = o[k]; }
      els.skip.value = o.skip; els.names.checked = o.names; els.trim.checked = o.trim; els.view.checked = o.view;
    } else if (kind === 'excel') {
      els.range.value = ''; els.maxRows.value = ''; els.skip.value = 0; els.na.value = ''; els.names.checked = true; els.view.checked = true;
    } else { els.view.checked = true; }
  }

  // ---- locale dialog ---------------------------------------------------------------------------------
  function configureLocale() {
    const L = Object.assign({}, o.locale);
    const f = (key, label, ph) => { const i = h('input', { type: 'text', value: L[key] || '', placeholder: ph, spellcheck: 'false', oninput: () => { L[key] = i.value; } }); return row(label, i); };
    const enc = select([['UTF-8', 'UTF-8'], ['latin1', 'ISO-8859-1 (latin1)'], ['windows-1252', 'Windows-1252'], ['UTF-16LE', 'UTF-16LE'], ['UTF-16BE', 'UTF-16BE'], ['ASCII', 'ASCII']], L.encoding || 'UTF-8', () => { L.encoding = enc.value; });
    const close = () => ov.remove();
    const ov = h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      h('h4', { text: 'Locale Configuration' }),
      row('Encoding:', enc), f('decimal', 'Decimal mark:', '.'), f('grouping', 'Grouping:', ','),
      f('dateFormat', 'Date format:', '%AD'), f('timeFormat', 'Time format:', '%AT'), f('tz', 'Time zone:', 'UTC'),
      h('div', { class: 'footer' }, h('button', { text: 'Restore Defaults', onclick: () => { o.locale = {}; localeLabel(); close(); refresh(); } }), h('span', { class: 'spacer' }),
        h('button', { class: 'default', text: 'OK', onclick: () => { o.locale = L; localeLabel(); close(); refresh(); } }), h('button', { text: 'Cancel', onclick: close }))));
    ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } else if (e.key === 'Enter') { e.stopPropagation(); } });
    document.body.append(ov);
    enc.focus();
  }
  function localeLabel() { els.localeText.textContent = Object.keys(o.locale).some((k) => o.locale[k]) ? 'Customized' : 'Default'; }

  // ---- file loading -----------------------------------------------------------------------------------
  function setFile(file) {
    S.file = file; els.file.value = file; S.cols = []; S.sheets = [];
    if (!S.nameTouched || !o.name) { o.name = C.varName(file); els.name.value = o.name; S.nameTouched = false; }
    if (kind === 'base') {
      post('load', { id: ++S.loadId, file, encoding: decLabel() });
      busy(true);
    } else {
      if (kind !== 'readr' && kind !== 'excel') { o.fn = C.havenFn(kind, file); }
      if (kind === 'readr') { applyDetect(file, null); }
      if (kind === 'excel') { o.sheet = ''; }
      refresh(true);
    }
  }
  const decLabel = () => TEXT_LABEL[o.encoding || ''] || 'utf-8';

  function applyDetect(file, lines) {
    const ext = C.extOf(file);
    const d = lines ? C.detectText(lines, ext) : { sep: ext === 'tsv' ? 'tab' : ext === 'csv' ? 'comma' : 'comma', header: true, dec: 'period' };
    if (kind === 'base') { o.sep = d.sep; o.header = d.header; o.dec = d.dec; syncControls(); }
    else if (kind === 'readr') {
      o.delim = d.sep === 'semicolon' ? 'semicolon' : d.sep === 'tab' ? 'tab' : d.sep === 'whitespace' && lines ? 'whitespace' : 'comma';
      o.names = d.header; if (d.dec === 'comma') { o.locale = Object.assign({}, o.locale, { decimal: ',' }); localeLabel(); }
      if (!o.escapeTouched) { o.escape = o.delim === 'comma' ? 'double' : 'none'; }
      syncControls();
    }
  }

  function onLoaded(m) {
    if (m.id !== S.loadId) { return; }
    if (m.error) { busy(false); showError('Could not read the file: ' + m.error); return; }
    els.raw.textContent = m.lines.join('\n');
    applyDetect(S.file, m.lines);
    refresh(true);
  }

  // ---- preview ------------------------------------------------------------------------------------------
  const refreshSoon = debounce(() => doPreview(), 350);
  function refresh(now) { update(false); if (now === true) { doPreview(); } else { refreshSoon(); } }
  function doPreview() {
    if (!S.file) { renderTable(null); return; }
    busy(true);
    post('preview', { id: ++S.previewId, file: S.file, expr: callFor(true), encoding: kind === 'base' ? decLabel() : undefined, wantLines: kind === 'base' });
  }
  function busy(on) { S.busy = on; els.busy.style.display = on ? 'flex' : 'none'; update(false); }

  function onPreview(m) {
    if (m.id !== S.previewId) { return; }
    busy(false);
    if (m.lines && els.raw) { els.raw.textContent = m.lines.join('\n'); }
    if (m.sheets && kind === 'excel') { setSheets(m.sheets); }
    if (m.missing) { renderTable(null, 'Package ' + m.missing + ' is required.'); return; }
    if (!m.ok) { renderTable(null, m.error || 'Preview failed.', true); return; }
    S.lastErr = '';
    S.cols = m.columns.map((c) => ({ name: c.name, type: c.type }));
    renderTable(m);
    update(false);
  }

  function setSheets(sheets) {
    const same = sheets.length === S.sheets.length && sheets.every((s, i) => s === S.sheets[i]);
    S.sheets = sheets;
    if (same) { return; }
    els.sheet.textContent = '';
    for (const s of sheets) { els.sheet.append(h('option', { value: s, text: s })); }
    els.sheet.selectedIndex = Math.max(0, o.sheet ? sheets.indexOf(o.sheet) : 0);
  }

  function showError(msg) { els.err.textContent = msg; }

  function renderTable(res, message, isErr) {
    const host = els.tableHost;
    host.textContent = '';
    if (!res) { host.append(h('div', { class: isErr ? 'err' : 'msg', text: message || (S.file ? '' : 'Choose a file to see a preview.') })); S.lastErr = isErr ? message : ''; update(false); return; }
    const tbl = h('table', { class: 'grid' });
    const head = h('tr', null, h('th', { class: 'rn', text: '' }));
    const readr = kind === 'readr';
    const onlyCols = readr && Object.keys(o.types).some((n) => o.types[n] === 'only');
    res.columns.forEach((c) => {
      const th = h('th', { title: c.name }, h('span', { text: c.name }));
      if (readr) {
        const sel = select(TYPES, o.types[c.name] || 'guess', () => { o.types[c.name] = sel.value; refresh(true); });
        th.append(h('span', { class: 'ty', text: '(' + c.type + ')' }), sel);
        const dim = o.types[c.name] === 'skip' || (onlyCols && o.types[c.name] !== 'only');
        if (dim) { th.dataset.dim = '1'; }
      } else { th.append(h('span', { class: 'ty', text: c.type })); }
      head.append(th);
    });
    tbl.append(h('thead', null, head));
    const body = h('tbody');
    for (let r = 0; r < res.rows; r++) {
      const tr = h('tr', null, h('td', { class: 'rn', text: String(r + 1) }));
      res.columns.forEach((c) => {
        const v = c.values[r];
        const dim = readr && (o.types[c.name] === 'skip' || (onlyCols && o.types[c.name] !== 'only'));
        tr.append(h('td', { class: (v === null ? 'na' : '') , style: dim ? 'opacity:.35' : '', text: v === null ? 'NA' : v }));
      });
      body.append(tr);
    }
    tbl.append(body);
    if (!res.rows) { host.append(h('div', { class: 'msg', text: 'The file has no rows.' })); }
    host.append(tbl);
    if (readr) { tbl.querySelectorAll('th[data-dim]').forEach((th) => { th.style.opacity = '.45'; }); }
  }

  // ---- code and import ------------------------------------------------------------------------------------
  function importLinesNow() {
    const kk = kind;
    const op = kk === 'readr' ? previewOpts(o, false) : o;
    return C.importLines(kk, Object.assign({}, op, { name: o.name || 'dataset' }), S.file, init.home, S.catalog);
  }
  function update(rebuildCode) {
    if (!els.code) { return; }
    const ready = !!S.file && !!(o.name || '').trim();
    els.importBtn.disabled = !ready || S.busy || !!S.lastErr;
    els.updateBtn.disabled = !S.file;
    els.code.textContent = S.file ? importLinesNow().join('\n') : '';
  }
  function doImport() {
    if (els.importBtn.disabled) { return; }
    post('import', { lines: importLinesNow() });
  }
})();
