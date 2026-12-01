// RStudio's Options / Project Options dialog (webview side). Pages come from pages.js (window.RS_OPTIONS);
// values, lists and results come from lib/features/options.js. Enter = OK, Escape = Cancel.
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const { ICONS, GLOBAL, PROJECT } = window.RS_OPTIONS;
  const BOOT = window.RS_OPT_BOOT || { mode: 'global' };

  let pages = BOOT.mode === 'project' ? PROJECT : GLOBAL;
  let vals = {};
  let orig = {};
  let meta = {};
  let curPage = null;
  const curTab = {};
  let rendered = []; // [{ item, el, input }] of the current page
  let modal = null;
  let busy = false;

  // ---- messaging ----
  const pending = new Map();
  let seq = 0;
  function request(type, data) {
    return new Promise((resolve) => {
      const reqId = ++seq;
      pending.set(reqId, resolve);
      vscode.postMessage(Object.assign({ type, reqId }, data || {}));
    });
  }
  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'reply') {
      const f = pending.get(m.reqId);
      pending.delete(m.reqId);
      if (f) { f(m.result || {}); }
    } else if (m.type === 'init') {
      init(m);
    } else if (m.type === 'select') {
      if (m.page) { selectPage(m.page, m.tab); }
    }
  });

  // ---- helpers ----
  const $ = (tag, cls, text) => { const e = document.createElement(tag); if (cls) { e.className = cls; } if (text !== undefined) { e.textContent = text; } return e; };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changes = () => { const c = {}; for (const k of Object.keys(vals)) { if (!same(vals[k], orig[k])) { c[k] = vals[k]; } } return c; };
  const dirty = () => Object.keys(changes()).length > 0;
  function cond(c) {
    if (!c) { return true; }
    if (typeof c === 'string') { return c[0] === '!' ? !vals[c.slice(1)] : !!vals[c]; }
    return c.slice(1).some((v) => vals[c[0]] === v);
  }
  function tilde(p) {
    const home = meta.home || '';
    return home && p && (p === home || p.startsWith(home + '/')) ? '~' + p.slice(home.length) : p;
  }
  function options(item) {
    let list = item.options || meta[item.from] || [];
    const v = vals[item.id];
    if (item.id && v !== undefined && !list.some((o) => same(o[0], v))) { list = list.concat([[v, String(v)]]); }
    return list;
  }
  function status(text, kind) {
    const s = document.getElementById('status');
    s.textContent = text || '';
    s.className = 'status' + (kind ? ' ' + kind : '');
    s.title = text || '';
  }
  function setVal(id, v) {
    vals[id] = v;
    refresh();
  }

  // ---- skeleton ----
  function init(m) {
    meta = m.meta || {};
    orig = JSON.parse(JSON.stringify(m.values || {}));
    vals = JSON.parse(JSON.stringify(m.values || {}));
    pages = (m.mode === 'project' ? PROJECT : GLOBAL).filter((p) => !p.requires || meta[p.requires]);
    document.getElementById('title').textContent = m.mode === 'project' ? 'Project Options' + (meta.projectName ? ' — ' + meta.projectName : '') : 'Options';
    const nav = document.getElementById('cats');
    nav.textContent = '';
    for (const p of pages) {
      const b = $('button', 'cat');
      b.type = 'button';
      b.dataset.page = p.id;
      b.setAttribute('role', 'tab');
      const ic = $('span', 'cat-icon');
      ic.innerHTML = ICONS[p.icon] || '';
      b.append(ic, $('span', 'cat-label', p.label));
      b.addEventListener('click', () => selectPage(p.id));
      nav.append(b);
    }
    status('');
    selectPage(m.page && pages.some((p) => p.id === m.page) ? m.page : (curPage && pages.some((p) => p.id === curPage) ? curPage : pages[0].id), m.tab);
  }

  function selectPage(id, tab) {
    const page = pages.find((p) => p.id === id) || pages[0];
    curPage = page.id;
    if (tab !== undefined) {
      const ti = typeof tab === 'number' ? tab : page.tabs.findIndex((t) => t.label && t.label.toLowerCase() === String(tab).toLowerCase());
      if (ti >= 0) { curTab[page.id] = ti; }
    }
    for (const b of document.querySelectorAll('.cat')) {
      const on = b.dataset.page === page.id;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    }
    renderPage(page);
  }

  function renderPage(page) {
    const host = document.getElementById('page');
    host.textContent = '';
    rendered = [];
    const ti = Math.min(curTab[page.id] || 0, page.tabs.length - 1);
    if (page.tabs.length > 1) {
      const bar = $('div', 'ptabs');
      bar.setAttribute('role', 'tablist');
      page.tabs.forEach((t, i) => {
        const b = $('button', 'ptab' + (i === ti ? ' active' : ''), t.label);
        b.type = 'button';
        b.addEventListener('click', () => { curTab[page.id] = i; renderPage(page); });
        bar.append(b);
      });
      host.append(bar);
    }
    const body = $('div', 'pbody' + (page.tabs.length > 1 ? ' tabbed' : ''));
    for (const item of page.tabs[ti].items) { const el = renderItem(item); if (el) { body.append(el); } }
    host.append(body);
    refresh();
  }

  // ---- items ----
  function track(item, el, input) { rendered.push({ item, el, input }); return el; }
  function indent(el, item) { if (item.indent) { el.style.marginLeft = (item.indent * 20) + 'px'; } return el; }
  function tip(el, item) { if (item.tooltip) { el.title = item.tooltip; } return el; }

  function renderItem(item) {
    switch (item.type) {
      case 'section': return $('div', 'sec', item.label);
      case 'rule': return $('hr', 'rule');
      case 'note': { const n = $('div', 'note' + (item.strong ? ' strong' : ''), item.text); return track(item, n); }
      case 'check': return renderCheck(item);
      case 'select': return renderSelect(item);
      case 'number': return renderNumber(item);
      case 'text': return renderText(item);
      case 'path': return renderPath(item);
      case 'button': return track(item, indent(renderButton(item), item));
      case 'row': {
        const r = indent($('div', 'row-group'), item);
        for (const sub of item.items) { const e = renderItem(sub); if (e) { r.append(e); } }
        return track(item, r);
      }
      case 'theme': return renderTheme(item);
      case 'paneLayout': return renderPaneLayout(item);
      case 'mirror': return renderMirror(item);
      case 'sshKey': return renderSsh(item);
      case 'claudeItems': {
        const wrap = $('div');
        for (const sub of meta.claude || []) { wrap.append(renderItem(sub)); }
        return wrap;
      }
      case 'gitInfo': {
        const n = $('div', 'note');
        n.textContent = meta.isGit ? 'Origin: ' + (meta.origin || '(None)') : 'This folder is not a Git repository.';
        return n;
      }
      default: return null;
    }
  }

  function renderCheck(item) {
    const l = tip(indent($('label', 'opt check'), item), item);
    const cb = $('input');
    cb.type = 'checkbox';
    cb.checked = !!vals[item.id];
    cb.addEventListener('change', () => setVal(item.id, cb.checked));
    l.append(cb, $('span', null, item.label));
    return track(item, l, cb);
  }

  function renderSelect(item) {
    const row = tip(indent($('div', 'opt line' + (item.right ? ' right' : '')), item), item);
    const lab = $('label', null, item.label);
    const sel = $('select');
    sel.id = 'f-' + item.id;
    lab.htmlFor = sel.id;
    if (item.width) { sel.style.width = item.width + 'px'; }
    fillSelect(sel, item);
    sel.addEventListener('change', () => {
      try { setVal(item.id, JSON.parse(sel.value)); } catch (_) { setVal(item.id, sel.value); }
    });
    row.append(lab, sel);
    return track(item, row, sel);
  }
  function fillSelect(sel, item) {
    sel.textContent = '';
    for (const [v, l] of options(item)) {
      const o = $('option', null, l);
      o.value = JSON.stringify(v);
      if (same(v, vals[item.id])) { o.selected = true; }
      sel.append(o);
    }
  }

  function renderNumber(item) {
    const row = tip(indent($('div', 'opt line'), item), item);
    const lab = $('label', null, item.label);
    const inp = $('input', 'num');
    inp.type = 'number';
    inp.id = 'f-' + item.id;
    lab.htmlFor = inp.id;
    if (item.min !== undefined) { inp.min = item.min; }
    if (item.max !== undefined) { inp.max = item.max; }
    if (item.width) { inp.style.width = item.width + 'px'; }
    inp.value = vals[item.id] === undefined ? '' : vals[item.id];
    inp.addEventListener('input', () => {
      const n = Number(inp.value);
      const ok = inp.value !== '' && Number.isFinite(n) && (item.min === undefined || n >= item.min) && (item.max === undefined || n <= item.max);
      inp.classList.toggle('invalid', !ok);
      if (ok) { setVal(item.id, n); }
    });
    row.append(lab, inp);
    return track(item, row, inp);
  }

  function renderText(item) {
    const row = tip(indent($('div', 'opt stack'), item), item);
    const lab = $('label', null, item.label);
    const inp = $('input', 'text');
    inp.type = 'text';
    inp.id = 'f-' + item.id;
    lab.htmlFor = inp.id;
    inp.spellcheck = false;
    inp.value = vals[item.id] || '';
    inp.addEventListener('input', () => setVal(item.id, inp.value));
    row.append(lab, inp);
    return track(item, row, inp);
  }

  function renderPath(item) {
    const row = tip(indent($('div', 'opt stack'), item), item);
    const lab = $('label', null, item.label);
    const line = $('div', 'pathline');
    const inp = $('input', 'text path');
    inp.type = 'text';
    inp.readOnly = true;
    inp.id = 'f-' + item.id;
    lab.htmlFor = inp.id;
    inp.placeholder = item.placeholder || '';
    const show = () => { const v = vals[item.id] || ''; inp.value = item.tilde ? tilde(v) : v; inp.title = v; };
    show();
    const btn = $('button', 'btn small', item.button || 'Browse…');
    btn.type = 'button';
    btn.addEventListener('click', async () => {
      const r = await request('pick', { kind: item.pick, id: item.id, current: vals[item.id] || '' });
      if (r.error) { status(r.error, 'error'); return; }
      if (r.path !== undefined && r.path !== null) {
        if (r.label !== undefined && item.showMeta) { meta[item.showMeta] = r.label; }
        vals[item.id] = r.path;
        show();
        refresh();
      }
    });
    line.append(inp, btn);
    if (item.clearable) {
      const clr = $('button', 'btn small', 'Clear');
      clr.type = 'button';
      clr.title = 'Use the default';
      clr.addEventListener('click', () => { vals[item.id] = ''; show(); refresh(); });
      line.append(clr);
    }
    row.append(lab, line);
    if (item.showMeta) {
      const info = $('div', 'pathinfo');
      info.dataset.meta = item.showMeta;
      row.append(info);
    }
    return track(item, row, inp);
  }

  function renderButton(item) {
    const b = $('button', 'btn small', item.label);
    b.type = 'button';
    b.addEventListener('click', () => vscode.postMessage({ type: 'command', command: item.command, args: item.args || [], close: !!item.close }));
    return b;
  }

  // ---- Appearance: theme list + preview ----
  const SAMPLE = [
    [['comment', '# plotting of R objects']],
    [['fn', 'plot'], ['plain', ' '], ['op', '<-'], ['plain', ' '], ['keyword', 'function'], ['plain', ' ('], ['param', 'x'], ['plain', ', '], ['param', 'y'], ['plain', ', ...)']],
    [['plain', '{']],
    [['plain', '  '], ['keyword', 'if'], ['plain', ' ('], ['call', 'is.function'], ['plain', '(x) && '], ['call', 'is.null'], ['plain', '('], ['call', 'attr'], ['plain', '(x, '], ['string', '"class"'], ['plain', ')))']],
    [['plain', '  {']],
    [['plain', '    '], ['keyword', 'if'], ['plain', ' ('], ['call', 'missing'], ['plain', '(y))']],
    [['plain', '      y '], ['op', '<-'], ['plain', ' '], ['constant', 'NULL']],
    [['plain', '    hasylab '], ['op', '<-'], ['plain', ' '], ['keyword', 'function'], ['plain', '(...) '], ['op', '!'], ['call', 'all'], ['plain', '('], ['call', 'is.na'], ['plain', '('], ['call', 'pmatch'], ['plain', '('], ['call', 'names'], ['plain', '(...), '], ['string', '"ylab"'], ['plain', ')))']],
    [['plain', '    '], ['keyword', 'if'], ['plain', ' ('], ['call', 'hasylab'], ['plain', '(...))']],
    [['plain', '      '], ['call', 'plot.function'], ['plain', '(x, y, ...)']],
    [['plain', '    '], ['keyword', 'else'], ['plain', ' '], ['call', 'plot.function'], ['plain', '(x, y, ylab '], ['op', '='], ['plain', ' '], ['call', 'paste'], ['plain', '('], ['call', 'deparse'], ['plain', '('], ['call', 'substitute'], ['plain', '(x)), '], ['string', '"(x)"'], ['plain', '), ...)']],
    [['plain', '  }']],
    [['plain', '  '], ['keyword', 'else'], ['plain', ' '], ['call', 'UseMethod'], ['plain', '('], ['string', '"plot"'], ['plain', ')']],
    [['plain', '}']],
    [],
    [['plain', 'x '], ['op', '<-'], ['plain', ' '], ['call', 'seq'], ['plain', '('], ['number', '0'], ['plain', ', '], ['number', '2'], ['plain', ' '], ['op', '*'], ['plain', ' pi, length.out '], ['op', '='], ['plain', ' '], ['number', '100'], ['plain', ')']],
  ];
  function renderTheme(item) {
    const wrap = $('div', 'theme');
    const left = $('div', 'theme-left');
    const lab = $('label', null, item.label);
    const list = $('select', 'theme-list');
    list.size = 14;
    list.id = 'f-' + item.id;
    lab.htmlFor = list.id;
    for (const t of meta.themes || []) {
      const o = $('option', null, t.label);
      o.value = t.id;
      if (t.id === vals[item.id]) { o.selected = true; }
      list.append(o);
    }
    const prev = $('div', 'theme-preview');
    const show = async () => {
      const p = await request('themePreview', { id: list.value });
      drawPreview(prev, p.preview);
    };
    list.addEventListener('change', () => { setVal(item.id, list.value); show(); });
    left.append(lab, list);
    wrap.append(left, prev);
    show();
    return track(item, wrap, list);
  }
  function drawPreview(host, p) {
    host.textContent = '';
    if (!p) { host.append($('div', 'note', 'Preview unavailable')); return; }
    host.style.background = p.bg;
    host.style.color = p.fg;
    const pre = $('div', 'code');
    SAMPLE.forEach((line, i) => {
      const l = $('div', 'cl');
      const n = $('span', 'ln', String(i + 1));
      n.style.color = p.lineNo || '';
      l.append(n);
      for (const [cls, text] of line) {
        const s = $('span', null, text);
        const t = (p.tokens || {})[cls] || {};
        if (t.fg) { s.style.color = t.fg; }
        if (t.style && /italic/.test(t.style)) { s.style.fontStyle = 'italic'; }
        if (t.style && /bold/.test(t.style)) { s.style.fontWeight = 'bold'; }
        l.append(s);
      }
      pre.append(l);
    });
    host.append(pre);
  }

  // ---- Pane Layout: RStudio's four quadrants ----
  function renderPaneLayout(item) {
    const wrap = $('div', 'panes');
    wrap.append($('div', 'note', 'Choose the layout of the panes in the main window. In VS Code the Source editor (top left) and the Console (bottom left) stay on the left; choose the tabs of the two right-hand panes.'));
    const grid = $('div', 'pgrid');
    const quad = (title, fixed, q) => {
      const box = $('div', 'quad' + (fixed ? ' fixed' : ''));
      const sel = $('select');
      sel.disabled = true;
      const o = $('option', null, title);
      sel.append(o);
      box.append(sel);
      if (fixed) {
        box.title = title + ' is fixed in VS Code.';
        box.append($('div', 'quad-fixed', title));
      } else {
        box.dataset.q = q;
        const list = $('div', 'quad-list');
        for (const t of meta.tabs || []) {
          const l = $('label', 'opt check');
          const cb = $('input');
          cb.type = 'checkbox';
          cb.dataset.tab = t.id;
          cb.addEventListener('change', () => {
            const cur = vals[item.id] || { top: [], bottom: [], hidden: [] };
            const other = q === 'top' ? 'bottom' : 'top';
            const order = (meta.tabs || []).map((x) => x.id);
            const next = { top: cur.top.filter((x) => x !== t.id), bottom: cur.bottom.filter((x) => x !== t.id), hidden: (cur.hidden || []).filter((x) => x !== t.id) };
            if (cb.checked) { next[q].push(t.id); } else { next.hidden.push(t.id); }
            next[other] = next[other].filter((x) => x !== t.id);
            for (const k of ['top', 'bottom', 'hidden']) { next[k].sort((a, b) => order.indexOf(a) - order.indexOf(b)); }
            setVal(item.id, next);
            drawPanes(grid, item);
          });
          l.append(cb, $('span', null, t.label));
          list.append(l);
        }
        box.append(list);
      }
      return box;
    };
    grid.append(quad('Source', true), quad('TabSet1', false, 'top'), quad('Console', true), quad('TabSet2', false, 'bottom'));
    wrap.append(grid);
    drawPanes(grid, item);
    return track(item, wrap);
  }
  function drawPanes(grid, item) {
    const cur = vals[item.id] || { top: [], bottom: [] };
    const label = (ids) => ids.map((id) => ((meta.tabs || []).find((t) => t.id === id) || { label: id }).label).join(', ') || '(Empty)';
    for (const box of grid.querySelectorAll('.quad[data-q]')) {
      const q = box.dataset.q;
      box.querySelector('select option').textContent = label(cur[q] || []);
      for (const cb of box.querySelectorAll('input[type=checkbox]')) { cb.checked = (cur[q] || []).includes(cb.dataset.tab); }
    }
  }

  // ---- Packages: CRAN mirror ----
  function mirrorName(url) {
    if (!url) { return meta.rCran ? '(Default: ' + meta.rCran + ')' : '(Default: set by R)'; }
    const m = (meta.mirrors || []).find((x) => x.url.replace(/\/$/, '') === url.replace(/\/$/, ''));
    return m ? m.name + ' — ' + m.url : url;
  }
  function renderMirror(item) {
    const row = $('div', 'opt stack');
    const lab = $('label', null, item.label);
    const line = $('div', 'pathline');
    const inp = $('input', 'text path');
    inp.readOnly = true;
    inp.id = 'f-' + item.id;
    lab.htmlFor = inp.id;
    const show = () => { inp.value = mirrorName(vals[item.id]); inp.title = vals[item.id] || ''; };
    show();
    const btn = $('button', 'btn small', 'Change…');
    btn.type = 'button';
    btn.addEventListener('click', () => chooseMirror(item, show));
    line.append(inp, btn);
    row.append(lab, line);
    return track(item, row, inp);
  }
  async function chooseMirror(item, show) {
    const box = openModal('Choose Primary Repository', 560);
    const listWrap = $('div', 'mlist');
    listWrap.append($('div', 'note', 'Retrieving list of CRAN mirrors…'));
    const custom = $('div', 'opt line');
    const cl = $('label', null, 'Custom:');
    const ci = $('input', 'text');
    ci.type = 'text';
    ci.id = 'mirror-custom';
    cl.htmlFor = ci.id;
    ci.placeholder = 'https://';
    ci.value = vals[item.id] || '';
    ci.spellcheck = false;
    custom.append(cl, ci);
    box.body.append(listWrap, custom);
    let chosen = vals[item.id] || '';
    const r = await request('mirrors');
    meta.mirrors = r.mirrors || [];
    listWrap.textContent = '';
    const table = $('div', 'mtable');
    table.tabIndex = 0;
    const rows = [{ name: '(Default: set by R)', host: meta.rCran || '', url: '' }].concat(meta.mirrors);
    const els = [];
    rows.forEach((m) => {
      const tr = $('div', 'mrow');
      tr.append($('span', 'mname', m.name), $('span', 'mhost', m.url ? m.host : m.host));
      tr.title = m.url;
      tr.addEventListener('click', () => { chosen = m.url; ci.value = m.url; mark(); });
      tr.addEventListener('dblclick', () => { chosen = m.url; box.ok(); });
      els.push([tr, m]);
      table.append(tr);
    });
    const mark = () => {
      for (const [tr, m] of els) { tr.classList.toggle('selected', m.url.replace(/\/$/, '') === (chosen || '').replace(/\/$/, '')); }
      const s = table.querySelector('.selected');
      if (s) { s.scrollIntoView({ block: 'nearest' }); }
    };
    table.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') { return; }
      e.preventDefault();
      let i = els.findIndex(([, m]) => m.url === chosen);
      i = Math.max(0, Math.min(els.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
      chosen = els[i][1].url;
      ci.value = chosen;
      mark();
    });
    ci.addEventListener('input', () => { chosen = ci.value.trim(); mark(); });
    listWrap.append(table);
    if (!r.fresh) { listWrap.append($('div', 'note', 'Could not retrieve the mirror list from CRAN; showing a built-in list.')); }
    mark();
    table.focus();
    box.onOk = () => {
      const url = (ci.value || '').trim();
      if (url && !/^https?:\/\/\S+$/i.test(url)) { status('The repository URL must start with https:// or http://', 'error'); return false; }
      vals[item.id] = url ? url.replace(/\/?$/, '/') : '';
      show();
      refresh();
      return true;
    };
  }

  // ---- Git/SVN: SSH key ----
  function renderSsh(item) {
    const row = $('div', 'opt stack');
    row.append($('label', null, item.label));
    const line = $('div', 'pathline');
    const inp = $('input', 'text path');
    inp.readOnly = true;
    inp.value = meta.sshKey ? tilde(meta.sshKey) : '(None)';
    const btn = $('button', 'btn small', 'View public key');
    btn.type = 'button';
    btn.disabled = !meta.sshKey;
    btn.addEventListener('click', async () => {
      const r = await request('sshKey');
      if (r.error) { status(r.error, 'error'); return; }
      const box = openModal('Public Key', 520);
      box.body.append($('div', 'note', 'Copy the public key below and paste it into the SSH keys settings of your Git host.'));
      const ta = $('textarea', 'keytext');
      ta.readOnly = true;
      ta.value = r.key;
      box.body.append(ta);
      setTimeout(() => { ta.focus(); ta.select(); }, 0);
      box.okLabel('Copy and Close');
      box.onOk = () => { vscode.postMessage({ type: 'copy', text: r.key }); return true; };
    });
    line.append(inp, btn);
    row.append(line);
    return track(item, row, btn);
  }

  // ---- modal (inside the dialog) ----
  function openModal(title, width) {
    closeModal();
    const back = $('div', 'mback');
    const dlg = $('div', 'mdlg');
    dlg.style.width = Math.min(width || 480, window.innerWidth - 40) + 'px';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-label', title);
    const head = $('div', 'mhead', title);
    const body = $('div', 'mbody');
    const foot = $('div', 'mfoot');
    const ok = $('button', 'btn primary', 'OK');
    const cancel = $('button', 'btn', 'Cancel');
    ok.type = 'button';
    cancel.type = 'button';
    foot.append(ok, cancel);
    dlg.append(head, body, foot);
    back.append(dlg);
    document.body.append(back);
    const m = {
      body,
      onOk: () => true,
      ok: () => { if (m.onOk() !== false) { closeModal(); } },
      okLabel: (t) => { ok.textContent = t; },
      el: back,
    };
    ok.addEventListener('click', () => m.ok());
    cancel.addEventListener('click', closeModal);
    back.addEventListener('mousedown', (e) => { if (e.target === back) { closeModal(); } });
    modal = m;
    return m;
  }
  function closeModal() {
    if (modal) { modal.el.remove(); modal = null; }
  }

  // ---- states ----
  function refresh() {
    for (const { item, el, input } of rendered) {
      if (!el) { continue; }
      const visible = cond(item.visibleIf);
      el.hidden = !visible;
      const enabled = cond(item.enabledIf);
      el.classList.toggle('disabled', !enabled);
      if (input) { input.disabled = !enabled; }
      if (input && item.type === 'path') {
        for (const b of el.querySelectorAll('button')) { b.disabled = !enabled; }
        const v = vals[item.id] || '';
        input.value = item.tilde ? tilde(v) : v;
        const clr = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Clear');
        if (clr) { clr.hidden = !v; }
      }
      if (item.type === 'check' && input) { input.checked = !!vals[item.id]; }
      if (item.type === 'row') {
        for (const inp of el.querySelectorAll('input,select,button')) { if (!enabled) { inp.disabled = true; } }
      }
    }
    for (const info of document.querySelectorAll('.pathinfo')) { info.textContent = meta[info.dataset.meta] || ''; }
    document.getElementById('apply').disabled = busy || !dirty();
  }

  // ---- OK / Cancel / Apply ----
  async function apply(close) {
    if (busy) { return; }
    const c = changes();
    if (!Object.keys(c).length) {
      if (close) { vscode.postMessage({ type: 'cancel' }); }
      return;
    }
    busy = true;
    refresh();
    status('Applying…');
    const r = await request('apply', { changes: c, close });
    busy = false;
    if (r.values) {
      orig = JSON.parse(JSON.stringify(r.values));
      vals = JSON.parse(JSON.stringify(r.values));
      if (r.meta) { Object.assign(meta, r.meta); }
    }
    if (r.errors && r.errors.length) {
      status(r.errors.join(' • '), 'error');
    } else if (r.notes && r.notes.length) {
      status(r.notes.join(' '), 'info');
    } else {
      status('');
    }
    selectPage(curPage);
  }

  document.getElementById('ok').addEventListener('click', () => apply(true));
  document.getElementById('cancel').addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));
  document.getElementById('close').addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));
  document.getElementById('apply').addEventListener('click', () => apply(false));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (modal) { closeModal(); } else { vscode.postMessage({ type: 'cancel' }); }
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const t = e.target;
      if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'BUTTON' && t.id !== 'ok') || t.tagName === 'SELECT' && t.size > 1)) { return; }
      e.preventDefault();
      if (modal) { modal.ok(); } else { apply(true); }
      return;
    }
    // Up/Down in the category list
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target && e.target.classList && e.target.classList.contains('cat')) {
      e.preventDefault();
      const i = pages.findIndex((p) => p.id === curPage) + (e.key === 'ArrowDown' ? 1 : -1);
      if (i >= 0 && i < pages.length) {
        selectPage(pages[i].id);
        const b = document.querySelector('.cat.selected');
        if (b) { b.focus(); }
      }
    }
  });

  vscode.postMessage({ type: 'ready' });
}());
