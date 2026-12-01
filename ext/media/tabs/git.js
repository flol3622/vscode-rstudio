// Git tab (webview side) + RSGitUI, the pieces shared with the "Review Changes" window
// (media/dialogs/git/review.js loads this file too): icons, status badges, the file table with Staged checkboxes,
// RStudio-style modal dialogs (git output, New Branch, Git Ignore), the branch drop-down, toolbar buttons and menus.
// All git work is done by lib/tabs/git.js.
(function () {
  'use strict';

  // ---- helpers ---------------------------------------------------------------------------------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) { continue; }
      if (k === 'class') { el.className = v; }
      else if (k === 'html') { el.innerHTML = v; }
      else if (k === 'text') { el.textContent = v; }
      else if (k.startsWith('on') && typeof v === 'function') { el.addEventListener(k.slice(2).toLowerCase(), v); }
      else if (k === 'style' && typeof v === 'object') { Object.assign(el.style, v); }
      else { el.setAttribute(k, v === true ? '' : v); }
    }
    for (const c of children.flat()) {
      if (c == null || c === false) { continue; }
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }

  // ---- icons (16x16, same style as media/icons.js) -------------------------------------------------
  const S = (b) => '<svg class="ic" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">' + b + '</svg>';
  const GREEN = '#4b9a2a', BLUE = '#3f7fc0', RED = '#d24a43', PURPLE = '#8f5ab5', ORANGE = '#d9822b', GRAY = '#6b7177', DARK = '#3d4247';
  const page = '<path d="M3.5 1.5h6l3 3v10h-9z" fill="#fff" stroke="#8a9096"/><path d="M9.5 1.5v3h3" fill="none" stroke="#8a9096"/>';
  const branchShape = (c) => '<path d="M4.6 5.2v5.6M11.4 7.1c0 2.9-6.8 1.7-6.8 3.9" fill="none" stroke="' + c + '" stroke-width="1.5"/>' +
    '<circle cx="4.6" cy="3.5" r="1.8" fill="#fff" stroke="' + c + '" stroke-width="1.4"/><circle cx="4.6" cy="12.5" r="1.8" fill="#fff" stroke="' + c + '" stroke-width="1.4"/>' +
    '<circle cx="11.4" cy="5.3" r="1.8" fill="#fff" stroke="' + c + '" stroke-width="1.4"/>';
  const icons = {
    diff: S(page + '<path d="M5.6 6.6h4.8M8 4.2V9" stroke="' + GREEN + '" stroke-width="1.6"/><path d="M5.6 11.7h4.8" stroke="' + RED + '" stroke-width="1.6"/>'),
    commit: S(page + '<path d="M5.4 9.6l2.3 2.4 6-6.6" fill="none" stroke="' + GREEN + '" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>'),
    pull: S('<path d="M8 1.8v8.6" stroke="' + BLUE + '" stroke-width="2.4" stroke-linecap="round"/><path d="M3.9 7.4 8 11.5l4.1-4.1" fill="none" stroke="' + BLUE + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.8 14.4h10.4" stroke="' + BLUE + '" stroke-width="1.5"/>'),
    push: S('<path d="M8 14.2V5.6" stroke="' + GREEN + '" stroke-width="2.4" stroke-linecap="round"/><path d="M3.9 8.6 8 4.5l4.1 4.1" fill="none" stroke="' + GREEN + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.8 1.6h10.4" stroke="' + GREEN + '" stroke-width="1.5"/>'),
    history: S('<circle cx="8" cy="8" r="6.1" fill="#fff" stroke="' + BLUE + '" stroke-width="1.5"/><path d="M8 4.3V8l2.7 1.7" fill="none" stroke="' + DARK + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'),
    branch: S(branchShape(PURPLE)),
    newBranch: S(branchShape(PURPLE) + '<circle cx="12" cy="12" r="3.6" fill="' + GREEN + '"/><path d="M10 12h4M12 10v4" stroke="#fff" stroke-width="1.4"/>'),
    revert: S('<path d="M5.2 3.3 2.4 6.1l2.8 2.8" fill="none" stroke="' + ORANGE + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.8 6.1h6.7a3.6 3.6 0 0 1 0 7.2H5.8" fill="none" stroke="' + ORANGE + '" stroke-width="1.8" stroke-linecap="round"/>'),
    ignore: S('<circle cx="8" cy="8" r="5.6" fill="#fff" stroke="' + RED + '" stroke-width="1.8"/><path d="M4.1 11.9l7.8-7.8" stroke="' + RED + '" stroke-width="1.8"/>'),
    stage: S('<rect x="2.5" y="2.5" width="11" height="11" rx="1.5" fill="#fff" stroke="' + GRAY + '"/><path d="M4.9 8.2l2.1 2.2 4.2-4.6" fill="none" stroke="' + GREEN + '" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'),
    shell: S('<rect x="1.5" y="2.5" width="13" height="11" rx="1" fill="' + DARK + '"/><path d="M3.8 6l2.2 2-2.2 2" fill="none" stroke="#fff" stroke-width="1.3"/><path d="M7.5 10.5h4" stroke="#fff" stroke-width="1.3"/>'),
    refresh: S('<path d="M12.6 6.3A5 5 0 1 0 13 9.2" fill="none" stroke="' + GREEN + '" stroke-width="1.9" stroke-linecap="round"/><path d="M13.6 2.6v4.3H9.3z" fill="' + GREEN + '"/>'),
    gear: (window.RS_ICONS && window.RS_ICONS.gear) || '',
    caret: '<svg class="caret" viewBox="0 0 8 8" width="8" height="8" aria-hidden="true"><path d="M1 2.5h6L4 6z" fill="#555"/></svg>',
    filter: (window.RS_ICONS && window.RS_ICONS.filter) || '',
    folder: (window.RS_ICONS && window.RS_ICONS.folder) || '',
    file: (window.RS_ICONS && window.RS_ICONS.file) || '',
    prev: S('<path d="M9.8 3.2 5 8l4.8 4.8" fill="none" stroke="' + GREEN + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'),
    next: S('<path d="M6.2 3.2 11 8l-4.8 4.8" fill="none" stroke="' + GREEN + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'),
  };

  // ---- CSS ------------------------------------------------------------------------------------------
  const CSS = [
    // status badges (RStudio's colored squares)
    '.gs-badge { display: inline-block; width: 14px; height: 14px; line-height: 14px; border-radius: 2px; color: #fff; font: bold 10px/14px Helvetica, Arial, sans-serif; text-align: center; vertical-align: middle; margin-right: 2px; }',
    '.gs-badge.gs-none { background: transparent; }',
    '.gs-M { background: #3b7fc4; } .gs-T { background: #3b7fc4; } .gs-A { background: #46a12d; } .gs-D { background: #d0413a; }',
    '.gs-R { background: #8f5ab5; } .gs-C { background: #8f5ab5; } .gs-U { background: #e8862a; } .gs-Q { background: #9a9fa5; }',
    // file table
    '.gs-wrap { outline: none; min-height: 100%; }',
    '.gs-table th.gs-c-stage, .gs-table td.gs-c-stage { width: 50px; text-align: center; padding: 0 2px; }',
    '.gs-table th.gs-c-status, .gs-table td.gs-c-status { width: 50px; padding: 0 4px; }',
    '.gs-table td.gs-c-status { white-space: nowrap; }',
    '.gs-table td.gs-c-path { overflow: hidden; text-overflow: ellipsis; }',
    '.gs-table tbody tr { cursor: default; user-select: none; }',
    '.gs-wrap:focus .gs-table tr.selected td { background: var(--rs-select-strong); }',
    '.gs-dir { color: #8a9096; }',
    '.gs-orig { color: #8a9096; }',
    '.gs-table th.sortable .sort { color: #777; font-size: 9px; margin-left: 4px; }',
    '.gs-info { color: #555; font-size: 11.5px; padding: 0 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    '.gs-branch .tlabel { max-width: 140px; overflow: hidden; text-overflow: ellipsis; }',
    '.gs-split { margin-left: -2px; padding: 0 2px !important; min-width: 12px !important; }',
    // modal dialogs
    '.gd-back { position: fixed; inset: 0; z-index: 900; background: rgba(40, 48, 56, .22); display: flex; align-items: center; justify-content: center; }',
    '.gd { display: flex; flex-direction: column; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); background: #fff; border: 1px solid #a3abb3; border-radius: 5px; box-shadow: 0 10px 34px rgba(0,0,0,.28); font-size: 12px; color: #333; }',
    '.gd-title { flex: 0 0 auto; display: flex; align-items: center; height: 30px; padding: 0 6px 0 12px; border-bottom: 1px solid #dde2e6; background: #f2f4f6; border-radius: 5px 5px 0 0; font-weight: 600; user-select: none; }',
    '.gd-title span { flex: 1 1 auto; }',
    '.gd-x { width: 20px; height: 20px; border: 0; background: transparent; border-radius: 3px; display: flex; align-items: center; justify-content: center; padding: 0; }',
    '.gd-x:hover { background: #e1e5e9; }',
    '.gd-x .ic { width: 14px; height: 14px; }',
    '.gd-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 12px 14px; }',
    '.gd-foot { flex: 0 0 auto; display: flex; justify-content: flex-end; align-items: center; gap: 6px; padding: 8px 12px 10px; border-top: 1px solid #eceff1; }',
    '.gd-foot .gd-left { margin-right: auto; color: #777; }',
    '.gd-btn { height: 24px; min-width: 76px; padding: 0 12px; border: 1px solid #aeb6be; border-radius: 3px; background: linear-gradient(#fff, #eef1f4); color: #222; font-size: 12px; }',
    '.gd-btn:hover { background: linear-gradient(#fff, #e3e8ed); }',
    '.gd-btn:focus-visible { outline: 2px solid rgba(80,140,210,.45); outline-offset: 1px; }',
    '.gd-btn.primary { background: linear-gradient(#5b9be0, #3a7dc9); border-color: #2f69ad; color: #fff; }',
    '.gd-btn.primary:hover { background: linear-gradient(#69a6e6, #3f84d2); }',
    '.gd-btn:disabled { opacity: .5; }',
    '.gd-out { margin: 0; height: 240px; overflow: auto; padding: 6px 8px; border: 1px solid #cdd3d9; border-radius: 2px; background: #fff; white-space: pre-wrap; word-break: break-word; font-family: var(--rs-mono, Monaco, Menlo, monospace); font-size: 11.5px; line-height: 1.4; color: #222; }',
    '.gd-out.err { color: #9e1b14; }',
    '.gd-field { display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 8px 10px; }',
    '.gd-field label { color: #333; white-space: nowrap; }',
    '.gd-input, .gd-select { height: 24px; padding: 0 6px; border: 1px solid #b7bfc7; border-radius: 3px; background: #fff; font-size: 12px; color: #222; outline: none; min-width: 0; }',
    '.gd-input:focus, .gd-select:focus, .gd-text:focus { border-color: #6a9fd6; box-shadow: 0 0 0 2px rgba(80,140,210,.18); }',
    '.gd-check { display: flex; align-items: center; gap: 6px; margin-top: 10px; user-select: none; }',
    '.gd-text { width: 100%; height: 260px; resize: vertical; padding: 6px; border: 1px solid #b7bfc7; border-radius: 3px; outline: none; font-family: var(--rs-mono, Monaco, Menlo, monospace); font-size: 12px; line-height: 1.4; }',
    '.gd-note { color: #666; margin-bottom: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
    '.gd-err { color: #c0392b; min-height: 16px; margin-top: 6px; }',
    // branch drop-down
    '.gb-pop { position: fixed; z-index: 950; width: 280px; max-height: 70vh; display: flex; flex-direction: column; background: #fff; border: 1px solid #b9c0c7; border-radius: 4px; box-shadow: 0 6px 18px rgba(0,0,0,.2); font-size: 12px; }',
    '.gb-top { padding: 6px; border-bottom: 1px solid #e3e6e9; }',
    '.gb-top .search { width: 100%; flex: none; }',
    '.gb-list { overflow: auto; padding: 2px 0 4px; }',
    '.gb-head { padding: 6px 10px 2px; color: #888; font-size: 11px; letter-spacing: .02em; user-select: none; }',
    '.gb-item { display: flex; align-items: center; gap: 6px; height: 22px; padding: 0 10px 0 14px; white-space: nowrap; cursor: default; user-select: none; }',
    '.gb-item .ic { width: 13px; height: 13px; flex: 0 0 auto; }',
    '.gb-item span { overflow: hidden; text-overflow: ellipsis; }',
    '.gb-item.cur { font-weight: 600; }',
    '.gb-item.hot, .gb-item:hover { background: #dbe8f6; }',
    '.gb-empty { padding: 8px 12px; color: #888; }',
  ].join('\n');
  let cssDone = false;
  function css() {
    if (cssDone) { return; }
    cssDone = true;
    document.head.appendChild(h('style', { text: CSS }));
  }

  // ---- toolbar buttons and menus (the Review Changes window has no panes shell) -------------------------
  let openMenu = null;
  function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
  document.addEventListener('mousedown', (e) => { if (openMenu && !openMenu.contains(e.target)) { closeMenu(); } }, true);
  window.addEventListener('blur', closeMenu);
  function showMenu(x, y, items) {
    closeMenu();
    const m = h('div', { class: 'menu', role: 'menu' });
    for (const it of items) {
      if (!it) { continue; }
      if (it.separator) { m.appendChild(h('div', { class: 'menu-sep' })); continue; }
      if (it.header) { m.appendChild(h('div', { class: 'menu-header', text: it.header })); continue; }
      const row = h('div', { class: 'menu-item' + (it.disabled ? ' disabled' : ''), role: 'menuitem' },
        h('span', { class: 'menu-check', html: it.checked ? '&#10003;' : '' }),
        h('span', { class: 'menu-icon', html: it.icon ? (icons[it.icon] || (window.RS_ICONS || {})[it.icon] || it.icon) : '' }),
        h('span', { class: 'menu-label', text: it.label }),
        it.hint ? h('span', { class: 'menu-hint', text: it.hint }) : null);
      if (!it.disabled) { row.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); if (it.onClick) { it.onClick(); } }); }
      m.appendChild(row);
    }
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(2, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
    m.style.top = (y + r.height > window.innerHeight - 4 ? Math.max(2, y - r.height) : y) + 'px';
    openMenu = m;
  }
  function menu(anchor, items) {
    const r = anchor.getBoundingClientRect();
    showMenu(r.left, r.bottom + 1, typeof items === 'function' ? items() : items);
  }
  function button(opts) {
    const b = h('button', { class: 'tbtn' + (opts.label ? ' has-label' : '') + (opts.menu ? ' menu-btn' : '') + (opts.class ? ' ' + opts.class : ''), title: opts.title || opts.label || '', type: 'button' });
    const render = () => {
      const ic = opts.icon ? (icons[opts.icon] || (window.RS_ICONS || {})[opts.icon] || opts.icon) : '';
      b.innerHTML = ic + (opts.label ? '<span class="tlabel">' + esc(opts.label) + '</span>' : '') + (opts.menu ? icons.caret : '');
    };
    render();
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (b.disabled) { return; }
      if (opts.menu) { menu(b, opts.menu); } else if (opts.onClick) { opts.onClick(e); }
    });
    b.setDisabled = (d) => { b.disabled = !!d; b.classList.toggle('disabled', !!d); };
    b.setLabel = (l) => { opts.label = l; render(); };
    b.setIcon = (i) => { opts.icon = i; render(); };
    b.setTitle = (t) => { b.title = t; };
    b.setPressed = (p) => b.classList.toggle('pressed', !!p);
    return b;
  }
  function searchBox(opts) {
    const input = h('input', { type: 'text', class: 'search-input', placeholder: opts.placeholder || '', spellcheck: 'false' });
    const clear = h('span', { class: 'search-clear', html: (window.RS_ICONS || {}).xsmall || '×', title: 'Clear' });
    const wrap = h('span', { class: 'search' }, h('span', { class: 'search-icon', html: (window.RS_ICONS || {}).search || '' }), input, clear);
    if (opts.width) { wrap.style.width = opts.width + 'px'; }
    const sync = () => wrap.classList.toggle('has-text', !!input.value);
    let t;
    input.addEventListener('input', () => {
      sync();
      clearTimeout(t);
      t = setTimeout(() => opts.onInput && opts.onInput(input.value), opts.delay == null ? 150 : opts.delay);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && opts.onEnter) { opts.onEnter(input.value); }
      if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; sync(); if (opts.onInput) { opts.onInput(''); } }
      if (opts.onKey) { opts.onKey(e); }
    });
    clear.addEventListener('mousedown', (e) => { e.preventDefault(); input.value = ''; sync(); if (opts.onInput) { opts.onInput(''); } input.focus(); });
    return { el: wrap, input, value: () => input.value, set: (v) => { input.value = v || ''; sync(); } };
  }

  // ---- status badges and paths -------------------------------------------------------------------
  function badge(c) {
    if (!c || c === ' ') { return '<span class="gs-badge gs-none"></span>'; }
    const cls = c === '?' ? 'Q' : /[MTADRCU]/.test(c) ? c : 'Q';
    return '<span class="gs-badge gs-' + cls + '">' + esc(c) + '</span>';
  }
  const STATUS_WORD = { M: 'Modified', T: 'Type changed', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', U: 'Unmerged', '?': 'Untracked' };
  function statusTitle(f) {
    if (f.conflict) { return 'Unmerged (conflict)'; }
    if (f.untracked) { return 'Untracked'; }
    const parts = [];
    if (f.x !== ' ') { parts.push('Staged: ' + (STATUS_WORD[f.x] || f.x)); }
    if (f.y !== ' ') { parts.push('Unstaged: ' + (STATUS_WORD[f.y] || f.y)); }
    return parts.join(', ');
  }
  function statusHtml(f) { return badge(f.x) + badge(f.y); }
  function pathHtml(p, orig) {
    const split = (s) => {
      const bare = s.replace(/\/$/, '');
      const i = bare.lastIndexOf('/');
      if (i < 0) { return esc(s); }
      return '<span class="gs-dir">' + esc(bare.slice(0, i + 1)) + '</span>' + esc(s.slice(i + 1));
    };
    return (orig ? '<span class="gs-orig">' + esc(orig) + ' → </span>' : '') + split(p);
  }

  // ---- the file table (Git tab and Review Changes) -------------------------------------------------
  /** opts: { onToggle(files, stage), onOpen(file), onSelect(files), onContext(ev, files), sortable } */
  function fileTable(opts) {
    const tbody = h('tbody');
    const thStage = h('th', { class: 'gs-c-stage', text: 'Staged' });
    const thStatus = h('th', { class: 'gs-c-status sortable', text: 'Status' });
    const thPath = h('th', { class: 'gs-c-path sortable', text: 'Path' });
    const table = h('table', { class: 'rs-table gs-table' }, h('thead', {}, h('tr', {}, thStage, thStatus, thPath)), tbody);
    const wrap = h('div', { class: 'gs-wrap', tabindex: '0' }, table);
    let files = [];
    let shown = [];
    const sel = new Set();
    let anchor = null;
    let sort = opts.sort || { key: 'path', dir: 1 };
    const statusKey = (f) => (f.untracked ? 'z' : '') + (f.x + f.y);

    function sorted() {
      const out = files.slice();
      out.sort((a, b) => {
        let c = 0;
        if (sort.key === 'status') { c = statusKey(a) < statusKey(b) ? -1 : statusKey(a) > statusKey(b) ? 1 : 0; }
        if (!c) { c = a.path < b.path ? -1 : a.path > b.path ? 1 : 0; }
        return c * sort.dir;
      });
      return out;
    }
    function headers() {
      thStatus.innerHTML = 'Status' + (sort.key === 'status' ? '<span class="sort">' + (sort.dir > 0 ? '▲' : '▼') + '</span>' : '');
      thPath.innerHTML = 'Path' + (sort.key === 'path' ? '<span class="sort">' + (sort.dir > 0 ? '▲' : '▼') + '</span>' : '');
    }
    const byPath = (p) => files.find((f) => f.path === p);
    const selectedFiles = () => shown.filter((f) => sel.has(f.path));
    function render() {
      shown = sorted();
      headers();
      tbody.textContent = '';
      for (const f of shown) {
        const chk = h('input', { type: 'checkbox', tabindex: '-1', title: f.staged ? 'Unstage' : 'Stage' });
        chk.checked = f.staged && !f.partial;
        chk.indeterminate = !!f.partial;
        const tr = h('tr', { 'data-path': f.path, class: sel.has(f.path) ? 'selected' : null },
          h('td', { class: 'gs-c-stage' }, chk),
          h('td', { class: 'gs-c-status', html: statusHtml(f), title: statusTitle(f) }),
          h('td', { class: 'gs-c-path', html: pathHtml(f.path, f.orig), title: (f.orig ? f.orig + ' → ' : '') + f.path }));
        tbody.appendChild(tr);
      }
    }
    function paintSel() {
      tbody.querySelectorAll('tr').forEach((tr) => tr.classList.toggle('selected', sel.has(tr.dataset.path)));
    }
    function changed() { paintSel(); if (opts.onSelect) { opts.onSelect(selectedFiles()); } }
    function toggle(targets) {
      if (!targets.length) { return; }
      const stage = !targets.every((f) => f.staged && !f.partial);
      // optimistic checkbox state until the next status arrives
      for (const f of targets) {
        const tr = tbody.querySelector('tr[data-path="' + CSS_escape(f.path) + '"]');
        const c = tr && tr.querySelector('input');
        if (c) { c.checked = stage; c.indeterminate = false; }
      }
      if (opts.onToggle) { opts.onToggle(targets, stage); }
    }
    const CSS_escape = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));

    tbody.addEventListener('mousedown', (e) => {
      const tr = e.target.closest('tr');
      if (!tr || e.button !== 0) { return; }
      const p = tr.dataset.path;
      if (e.target.tagName === 'INPUT') { return; }
      if (e.shiftKey && anchor != null) {
        const a = shown.findIndex((f) => f.path === anchor);
        const b = shown.findIndex((f) => f.path === p);
        if (!(e.metaKey || e.ctrlKey)) { sel.clear(); }
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) { if (i >= 0) { sel.add(shown[i].path); } }
      } else if (e.metaKey || e.ctrlKey) {
        if (sel.has(p)) { sel.delete(p); } else { sel.add(p); }
        anchor = p;
      } else {
        sel.clear(); sel.add(p); anchor = p;
      }
      changed();
    });
    tbody.addEventListener('click', (e) => {
      if (e.target.tagName !== 'INPUT') { return; }
      e.preventDefault();
      const p = e.target.closest('tr').dataset.path;
      const f = byPath(p);
      if (!f) { return; }
      const targets = sel.has(p) && sel.size > 1 ? selectedFiles() : [f];
      // e.preventDefault() reverts the native toggle after the handler: apply our state on the next tick
      setTimeout(() => toggle(targets), 0);
    });
    tbody.addEventListener('dblclick', (e) => {
      const tr = e.target.closest('tr');
      if (!tr || e.target.tagName === 'INPUT') { return; }
      const f = byPath(tr.dataset.path);
      if (f && opts.onOpen) { opts.onOpen(f); }
    });
    tbody.addEventListener('contextmenu', (e) => {
      const tr = e.target.closest('tr');
      if (!tr || !opts.onContext) { return; }
      e.preventDefault();
      if (!sel.has(tr.dataset.path)) { sel.clear(); sel.add(tr.dataset.path); anchor = tr.dataset.path; changed(); }
      opts.onContext(e, selectedFiles());
    });
    const sortBy = (key) => {
      sort = { key, dir: sort.key === key ? -sort.dir : 1 };
      if (opts.onSort) { opts.onSort(sort); }
      render();
    };
    thStatus.addEventListener('click', () => sortBy('status'));
    thPath.addEventListener('click', () => sortBy('path'));
    wrap.addEventListener('keydown', (e) => {
      if (e.target !== wrap) { return; }
      const cur = shown.findIndex((f) => f.path === anchor);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!shown.length) { return; }
        const i = Math.max(0, Math.min(shown.length - 1, cur < 0 ? 0 : cur + (e.key === 'ArrowDown' ? 1 : -1)));
        const p = shown[i].path;
        if (e.shiftKey) { sel.add(p); } else { sel.clear(); sel.add(p); }
        anchor = p;
        changed();
        const tr = tbody.querySelector('tr[data-path="' + CSS_escape(p) + '"]');
        if (tr) { tr.scrollIntoView({ block: 'nearest' }); }
      } else if (e.key === ' ') {
        e.preventDefault();
        toggle(selectedFiles());
      } else if (e.key === 'Enter') {
        const f = selectedFiles()[0];
        if (f && opts.onOpen) { opts.onOpen(f); }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        shown.forEach((f) => sel.add(f.path));
        changed();
      }
    });
    return {
      el: wrap,
      table,
      set(list) {
        files = Array.isArray(list) ? list : [];
        const have = new Set(files.map((f) => f.path));
        let lost = false;
        for (const p of [...sel]) { if (!have.has(p)) { sel.delete(p); lost = true; } }
        if (anchor && !have.has(anchor)) { anchor = null; }
        render();
        if (lost && opts.onSelect) { opts.onSelect(selectedFiles()); }
      },
      files: () => shown.slice(),
      selected: selectedFiles,
      selectedPaths: () => selectedFiles().map((f) => f.path),
      select(paths, silent) {
        sel.clear();
        for (const p of paths || []) { if (byPath(p)) { sel.add(p); anchor = p; } }
        paintSel();
        const tr = anchor && tbody.querySelector('tr[data-path="' + CSS_escape(anchor) + '"]');
        if (tr) { tr.scrollIntoView({ block: 'nearest' }); }
        if (!silent && opts.onSelect) { opts.onSelect(selectedFiles()); }
      },
      focus: () => wrap.focus(),
    };
  }

  // ---- dialogs ----------------------------------------------------------------------------------
  /** opts: { title, body, width, buttons: [{ label, primary, cancel, onClick() -> false keeps it open }], left, onClose } */
  function dialog(opts) {
    css();
    closeMenu();
    const prevFocus = document.activeElement;
    const foot = h('div', { class: 'gd-foot' });
    const xBtn = h('button', { class: 'gd-x', type: 'button', title: 'Close', html: (window.RS_ICONS || {}).close || '×' });
    const box = h('div', { class: 'gd', role: 'dialog', 'aria-modal': 'true', style: { width: (opts.width || 420) + 'px' } },
      h('div', { class: 'gd-title' }, h('span', { text: opts.title || '' }), xBtn),
      h('div', { class: 'gd-body' }, opts.body),
      foot);
    const back = h('div', { class: 'gd-back' }, box);
    let buttons = [];
    let closed = false;
    const api = {
      el: box,
      close() {
        if (closed) { return; }
        closed = true;
        back.remove();
        document.removeEventListener('keydown', onKey, true);
        if (opts.onClose) { opts.onClose(); }
        if (prevFocus && prevFocus.focus) { try { prevFocus.focus(); } catch (_) { /* gone */ } }
      },
      setButtons(list) {
        foot.textContent = '';
        buttons = list || [];
        if (opts.left) { foot.appendChild(h('span', { class: 'gd-left' }, opts.left)); }
        for (const b of buttons) {
          const el = h('button', { class: 'gd-btn' + (b.primary ? ' primary' : ''), type: 'button', text: b.label });
          if (b.disabled) { el.disabled = true; }
          el.addEventListener('click', async () => {
            if (b.onClick) {
              const keep = await b.onClick();
              if (keep === false) { return; }
            }
            if (!b.stay) { api.close(); }
          });
          b.el = el;
          foot.appendChild(el);
        }
      },
      isClosed: () => closed,
    };
    function onKey(e) {
      if (closed) { return; }
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        const c = buttons.find((b) => b.cancel) || null;
        if (c) { c.el.click(); } else if (!opts.noEscape) { api.close(); }
      } else if (e.key === 'Enter' && (e.target.tagName !== 'TEXTAREA' || e.metaKey || e.ctrlKey)) {
        const p = buttons.find((b) => b.primary && !b.el.disabled);
        if (p && e.target.tagName !== 'BUTTON') { e.preventDefault(); e.stopPropagation(); p.el.click(); }
      }
    }
    xBtn.addEventListener('click', () => {
      const c = buttons.find((b) => b.cancel);
      if (c) { c.el.click(); } else { api.close(); }
    });
    document.addEventListener('keydown', onKey, true);
    api.setButtons(opts.buttons || [{ label: 'OK', primary: true }]);
    document.body.appendChild(back);
    setTimeout(() => {
      const f = box.querySelector('input:not([type=checkbox]), textarea, select') || box.querySelector('.gd-btn.primary');
      if (f) { f.focus(); if (f.select && f.tagName === 'INPUT') { f.select(); } }
    }, 0);
    return api;
  }

  function alert(title, text, isError) {
    const pre = h('pre', { class: 'gd-out' + (isError ? ' err' : '') });
    pre.textContent = text || '';
    pre.style.height = 'auto';
    pre.style.maxHeight = '320px';
    return dialog({ title, body: pre, width: 520, buttons: [{ label: 'OK', primary: true }] });
  }

  // Output of a git command, streamed (RStudio's "Git Pull", "Git Push", "Git Commit" windows).
  const ops = {};
  let opSeq = 0;
  function cleanCR(s) { return s.replace(/[^\n]*\r(?!\n)/g, ''); }
  function outputDialog(title, onStop) {
    const pre = h('pre', { class: 'gd-out' });
    let buf = '';
    const d = dialog({ title, body: pre, width: 580, noEscape: true, buttons: [] });
    const stopBtn = { label: 'Stop', onClick: () => { if (onStop) { onStop(); } return false; } };
    d.setButtons([stopBtn]);
    return {
      append(t) {
        buf += t;
        const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 4;
        pre.textContent = cleanCR(buf);
        if (atEnd) { pre.scrollTop = pre.scrollHeight; }
      },
      finish(r) {
        if (r && r.output && !buf.trim()) { buf = r.output; pre.textContent = cleanCR(buf); }
        pre.scrollTop = pre.scrollHeight;
        if (r && r.ok === false) { pre.classList.add('err'); }
        d.setButtons([{ label: 'Close', primary: true }]);
        setTimeout(() => { const b = d.el.querySelector('.gd-btn.primary'); if (b) { b.focus(); } }, 0);
      },
      close: () => d.close(),
      dialog: d,
    };
  }
  function onOpOutput(m) { const d = m && ops[m.opId]; if (d) { d.append(m.text || ''); } }
  /** Run a streamed git operation with its output window. Resolves the handler's result. */
  async function runOp(request, title, type, data) {
    const opId = 'op' + (++opSeq) + '-' + Date.now();
    const dlg = outputDialog(title, () => { request('cancelOp', { opId }).catch(() => {}); });
    ops[opId] = dlg;
    try {
      const r = await request(type, Object.assign({}, data || {}, { opId }));
      if (r && r.cancelled) { dlg.close(); } else { dlg.finish(r || { ok: true }); }
      return r;
    } catch (e) {
      dlg.append('\n' + (e && e.message ? e.message : String(e)) + '\n');
      dlg.finish({ ok: false });
      return { ok: false };
    } finally {
      delete ops[opId];
    }
  }

  function newBranchDialog(request) {
    const name = h('input', { class: 'gd-input', type: 'text', spellcheck: 'false' });
    const remote = h('select', { class: 'gd-select' }, h('option', { value: '', text: '(None)' }));
    const sync = h('input', { type: 'checkbox' });
    sync.checked = true;
    const err = h('div', { class: 'gd-err' });
    const body = h('div', {},
      h('div', { class: 'gd-field' }, h('label', { text: 'Branch name:' }), name, h('label', { text: 'Remote:' }), remote),
      h('label', { class: 'gd-check' }, sync, 'Sync branch with remote'),
      err);
    request('remotes').then((r) => {
      const list = (r && r.remotes) || [];
      for (const x of list) { remote.appendChild(h('option', { value: x, text: x })); }
      if (list.length) { remote.value = list.includes('origin') ? 'origin' : list[0]; }
      sync.disabled = !list.length;
      if (!list.length) { sync.checked = false; }
    }).catch(() => {});
    remote.addEventListener('change', () => { sync.disabled = !remote.value; if (!remote.value) { sync.checked = false; } });
    const create = async () => {
      const n = name.value.trim();
      if (!n) { err.textContent = 'Please enter a branch name.'; name.focus(); return false; }
      if (/\s/.test(n)) { err.textContent = 'Branch names cannot contain spaces.'; name.focus(); return false; }
      const data = { name: n, remote: remote.value, sync: sync.checked && !!remote.value };
      setTimeout(() => run(data), 0);
      return true;
    };
    async function run(data) {
      // Ask first when the branch exists (RStudio offers to check it out or overwrite it).
      const opId = 'op' + (++opSeq) + '-' + Date.now();
      let dlg = null;
      const out = { append: (t) => { if (!dlg) { dlg = outputDialog('New Branch', () => request('cancelOp', { opId }).catch(() => {})); } dlg.append(t); } };
      ops[opId] = out;
      let r;
      try { r = await request('newBranch', Object.assign({ opId }, data)); } catch (e) { r = { ok: false, output: e.message }; }
      delete ops[opId];
      if (r && r.exists) {
        if (dlg) { dlg.close(); }
        const q = dialog({
          title: 'New Branch', width: 440,
          body: h('div', { text: "A branch named '" + data.name + "' already exists. Do you want to check out the existing branch, or overwrite it with a new branch at the current commit?" }),
          buttons: [
            { label: 'Checkout', primary: true, onClick: () => { setTimeout(() => runOp(request, 'New Branch', 'newBranch', Object.assign({}, data, { mode: 'checkout' })), 0); } },
            { label: 'Overwrite', onClick: () => { setTimeout(() => runOp(request, 'New Branch', 'newBranch', Object.assign({}, data, { mode: 'overwrite' })), 0); } },
            { label: 'Cancel', cancel: true },
          ],
        });
        return q;
      }
      if (r && r.invalid) { if (dlg) { dlg.close(); } alert('New Branch', r.output, true); return undefined; }
      if (!dlg) { dlg = outputDialog('New Branch'); }
      dlg.finish(r);
      return undefined;
    }
    return dialog({ title: 'New Branch', body, width: 400, buttons: [{ label: 'Create', primary: true, onClick: create }, { label: 'Cancel', cancel: true }] });
  }

  async function ignoreDialog(request, paths) {
    let info;
    try { info = await request('ignoreInfo', { paths }); } catch (e) { alert('Git Ignore', e.message, true); return; }
    const text = h('textarea', { class: 'gd-text', spellcheck: 'false' });
    text.value = info.content;
    const body = h('div', {}, h('div', { class: 'gd-note', title: info.dir, text: 'Directory: ' + info.dir }), text);
    dialog({
      title: 'Git Ignore', body, width: 520,
      buttons: [
        { label: 'Save', primary: true, onClick: async () => {
          try { await request('saveIgnore', { file: info.file, content: text.value }); } catch (e) { alert('Git Ignore', e.message, true); }
        } },
        { label: 'Cancel', cancel: true },
      ],
    });
    setTimeout(() => { text.focus(); text.selectionStart = text.selectionEnd = text.value.length; text.scrollTop = text.scrollHeight; }, 10);
  }

  // ---- branch drop-down (search box, local and remote branches, checkout on click) ---------------
  let openPop = null;
  function closePop() { if (openPop) { openPop.remove(); openPop = null; } }
  document.addEventListener('mousedown', (e) => { if (openPop && !openPop.contains(e.target) && !e.target.closest('.gs-branch')) { closePop(); } }, true);
  window.addEventListener('blur', closePop);
  function branchPopup(anchor, request) {
    css();
    if (openPop) { closePop(); return; }
    const list = h('div', { class: 'gb-list' }, h('div', { class: 'gb-empty', text: 'Loading…' }));
    let data = null;
    let items = [];
    let hot = -1;
    const sb = searchBox({ placeholder: 'Search by branch name', delay: 0, onInput: () => render(), onKey: key });
    const pop = h('div', { class: 'gb-pop' }, h('div', { class: 'gb-top' }, sb.el), list);
    document.body.appendChild(pop);
    openPop = pop;
    const r = anchor.getBoundingClientRect();
    const w = Math.min(280, window.innerWidth - 8);
    pop.style.width = w + 'px';
    pop.style.left = Math.max(4, Math.min(r.right - w, window.innerWidth - w - 4)) + 'px';
    pop.style.top = (r.bottom + 2) + 'px';
    pop.style.maxHeight = Math.max(160, window.innerHeight - r.bottom - 12) + 'px';
    setTimeout(() => sb.input.focus(), 0);
    function key(e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) { return; }
        hot = Math.max(0, Math.min(items.length - 1, hot + (e.key === 'ArrowDown' ? 1 : -1)));
        paintHot();
      } else if (e.key === 'Enter') {
        if (items[hot]) { pick(items[hot]); } else if (items.length === 1) { pick(items[0]); }
      } else if (e.key === 'Escape') {
        e.stopPropagation(); closePop(); anchor.focus();
      }
    }
    function paintHot() {
      list.querySelectorAll('.gb-item').forEach((el, i) => el.classList.toggle('hot', i === hot));
      const el = list.querySelectorAll('.gb-item')[hot];
      if (el) { el.scrollIntoView({ block: 'nearest' }); }
    }
    async function pick(it) {
      closePop();
      if (it.current) { return; }
      try {
        const res = await request('checkout', { name: it.name, remote: it.remote });
        if (res && !res.ok) { alert('Git Checkout', res.output, true); }
      } catch (e) { alert('Git Checkout', e.message, true); }
    }
    function render() {
      if (!data) { return; }
      const q = sb.value().trim().toLowerCase();
      const match = (s) => !q || s.toLowerCase().includes(q);
      list.textContent = '';
      items = [];
      const add = (it) => {
        const el = h('div', { class: 'gb-item' + (it.current ? ' cur' : ''), title: it.name, html: icons.branch + '<span>' + esc(it.label) + '</span>' });
        el.addEventListener('click', () => pick(it));
        items.push(it);
        list.appendChild(el);
      };
      const loc = data.local.filter((b) => match(b.name));
      if (loc.length) { list.appendChild(h('div', { class: 'gb-head', text: '(LOCAL BRANCHES)' })); loc.forEach((b) => add({ name: b.name, label: b.name, current: b.current, remote: false })); }
      for (const rm of data.remotes) {
        const bs = rm.branches.filter((b) => match(b));
        if (!bs.length) { continue; }
        list.appendChild(h('div', { class: 'gb-head', text: '(REMOTE: ' + rm.remote.toUpperCase() + ')' }));
        bs.forEach((b) => add({ name: b, label: b.slice(rm.remote.length + 1), remote: true }));
      }
      if (!items.length) { list.appendChild(h('div', { class: 'gb-empty', text: q ? 'No matching branches' : 'No branches' })); }
      hot = q && items.length ? 0 : -1;
      paintHot();
    }
    request('branches').then((d) => { data = d; render(); }).catch((e) => { list.textContent = ''; list.appendChild(h('div', { class: 'gb-empty', text: e.message })); });
  }

  function branchLabel(st) {
    if (!st) { return ''; }
    if (st.detached) { return '(HEAD detached at ' + (st.shortHead || '?') + ')'; }
    return st.branch || '(no branch)';
  }

  window.RSGitUI = {
    h, esc, icons, css, button, menu, showMenu, closeMenu, searchBox, badge, statusHtml, statusTitle, pathHtml, fileTable,
    dialog, alert, outputDialog, runOp, onOpOutput, newBranchDialog, ignoreDialog, branchPopup, closePop, branchLabel,
  };

  // ---- the Git tab -------------------------------------------------------------------------------
  if (!window.RS || typeof window.RS.tab !== 'function') { return; }
  RS.tab({
    id: 'git',
    title: 'Git',
    init(api) {
      css();
      const req = api.request;
      let status = null;
      const fail = (e) => alert('Git', e && e.message ? e.message : String(e), true);
      const selectedPaths = () => table.selectedPaths();
      const targetPaths = () => {
        const s = selectedPaths();
        return s.length ? s : [];
      };

      const doPull = (rebase) => runOp(req, rebase ? 'Git Pull (Rebase)' : 'Git Pull', 'pull', { rebase: !!rebase });
      const doPush = () => runOp(req, 'Git Push', 'push', {});
      const doRevert = () => {
        const p = targetPaths();
        if (!p.length) { alert('Revert Changes', 'Please select the files to revert.'); return; }
        req('revert', { paths: p }).catch(fail);
      };
      const doIgnore = () => {
        const p = targetPaths();
        if (!p.length) { alert('Git Ignore', 'Please select the files to ignore.'); return; }
        ignoreDialog(req, p);
      };
      const commands = {
        pull: () => doPull(false),
        pullRebase: () => doPull(true),
        push: doPush,
        newBranch: () => newBranchDialog(req),
        revert: doRevert,
        ignore: doIgnore,
      };

      // ---- toolbar ----
      const bDiff = api.button({ icon: icons.diff, label: 'Diff', title: 'Diff (Ctrl+Option+D)', onClick: () => req('openReview', { view: 'changes', paths: selectedPaths() }).catch(fail) });
      const bCommit = api.button({ icon: icons.commit, label: 'Commit', title: 'Commit (Ctrl+Option+M)', onClick: () => req('openReview', { view: 'changes', paths: selectedPaths() }).catch(fail) });
      const bPull = api.button({ icon: icons.pull, label: 'Pull', title: 'Pull Branches', onClick: () => doPull(false) });
      const bPullMore = api.button({ title: 'Pull Options', class: 'gs-split', menu: [
        { label: 'Pull', icon: icons.pull, onClick: () => doPull(false) },
        { label: 'Pull with Rebase', icon: icons.pull, onClick: () => doPull(true) },
      ] });
      const bPush = api.button({ icon: icons.push, label: 'Push', title: 'Push Branch', onClick: doPush });
      const bHistory = api.button({ icon: icons.history, label: 'History', title: 'View History of Previous Commits', onClick: () => req('openReview', { view: 'history' }).catch(fail) });
      const bMore = api.button({ icon: 'gear', label: 'More', title: 'More Git Commands', menu: () => [
        { label: 'Revert…', icon: icons.revert, onClick: doRevert, disabled: !selectedPaths().length },
        { label: 'Ignore…', icon: icons.ignore, onClick: doIgnore, disabled: !selectedPaths().length },
        { separator: true },
        { label: 'Shell…', icon: icons.shell, onClick: () => req('shell').catch(fail) },
      ] });
      const bNewBranch = api.button({ icon: icons.newBranch, title: 'New Branch', onClick: () => newBranchDialog(req) });
      const bBranch = h('button', { class: 'tbtn has-label menu-btn gs-branch', type: 'button', title: 'Switch Branch' });
      const setBranch = (label) => { bBranch.innerHTML = icons.branch + '<span class="tlabel">' + esc(label || '') + '</span>' + icons.caret; };
      setBranch('');
      bBranch.addEventListener('click', (e) => { e.stopPropagation(); branchPopup(bBranch, req); });
      const bRefresh = api.button({ icon: 'refresh', title: 'Refresh Git Status', onClick: () => req('refresh').catch(fail) });
      api.toolbar.append(bDiff, bCommit, api.sep(), bPull, bPullMore, bPush, api.sep(), bHistory, bMore, api.spacer(), bNewBranch, bBranch, api.sep(), bRefresh);

      const info = h('span', { class: 'gs-info' });

      // ---- table ----
      const table = fileTable({
        onToggle: (files, stage) => req('toggle', { paths: files.map((f) => f.path), stage }).catch((e) => { fail(e); req('refresh').catch(() => {}); }),
        onOpen: (f) => req('openReview', { view: 'changes', paths: [f.path] }).catch(fail),
        onSelect: () => {},
        onContext: (e, files) => {
          const paths = files.map((f) => f.path);
          const anyUnstaged = files.some((f) => !f.staged || f.partial);
          api.contextMenu(e, [
            { label: 'Diff', icon: icons.diff, onClick: () => req('openReview', { view: 'changes', paths }).catch(fail) },
            { label: 'Open File', onClick: () => paths.forEach((p) => req('openFile', { path: p }).catch(fail)), disabled: files.every((f) => f.y === 'D' || f.x === 'D') },
            { separator: true },
            anyUnstaged ? { label: 'Stage', icon: icons.stage, onClick: () => req('stage', { paths }).catch(fail) }
              : { label: 'Unstage', icon: icons.stage, onClick: () => req('unstage', { paths }).catch(fail) },
            { label: 'Revert…', icon: icons.revert, onClick: () => req('revert', { paths }).catch(fail) },
            { label: 'Ignore…', icon: icons.ignore, onClick: () => ignoreDialog(req, paths) },
          ]);
        },
        sort: api.state.get('sort', { key: 'path', dir: 1 }),
        onSort: (s) => api.state.set('sort', s),
      });
      api.el.appendChild(table.el);

      function render() {
        const st = status;
        table.set(st ? st.files : []);
        setBranch(branchLabel(st));
        bBranch.title = st ? 'Current branch: ' + branchLabel(st) + ' (click to switch)' : 'Switch Branch';
        const noRemote = !st || !st.remotes || !st.remotes.length;
        bPull.setDisabled(noRemote || (st && st.detached));
        bPullMore.setDisabled(noRemote || (st && st.detached));
        bPush.setDisabled(noRemote || (st && st.detached));
        bPull.setTitle(noRemote ? 'Pull Branches (no remote repository configured)' : 'Pull Branches');
        bPush.setTitle(noRemote ? 'Push Branch (no remote repository configured)' : 'Push Branch');
        bHistory.setDisabled(!st || st.unborn);
        const text = st && st.info ? st.info : '';
        info.textContent = text;
        info.title = text;
        if (text && !info.parentNode) { api.toolbar2.appendChild(info); }
        if (!text && info.parentNode) { info.remove(); }
      }

      api.on('status', (m) => { status = m.status || null; render(); });
      api.on('opOutput', onOpOutput);
      api.on('command', (m) => { const fn = commands[m.name]; if (fn) { fn(); } });
      render();
      req('status').then((r) => { if (r && r.status) { status = r.status; render(); } }).catch(() => {});
    },
  });
})();
