// RStudio panes shell (webview side): two panes with tab strips, a splitter, minimize/maximize, toolbars,
// menus and the message plumbing every tab uses. Tabs register with RS.tab({ id, title, init(api) }).
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const BOOT = window.RS_BOOT || { tabs: [] };
  const I = window.RS_ICONS;
  const defs = {}; // id -> { id, title, init }
  const tabs = {}; // id -> runtime { def, quadrant, page, button, api, showFns, msgFns, inited }
  const panes = {}; // 'top' | 'bottom' -> { el, tabsEl, body, active }
  let reqSeq = 0;
  const pendingReq = {};

  // ---- persisted UI state --------------------------------------------------------------------
  const saved = Object.assign({ ratio: 0.45, mode: 'normal', active: {}, tabState: {} }, BOOT.layout || {}, vscode.getState() || {});
  function persist() {
    const layout = { ratio: saved.ratio, mode: saved.mode, active: saved.active, tabState: saved.tabState };
    vscode.setState(layout);
    clearTimeout(persist.t);
    persist.t = setTimeout(() => vscode.postMessage({ tab: '*', type: 'layout', layout }), 400);
  }

  // ---- small helpers ---------------------------------------------------------------------------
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
  function fmtSize(bytes) {
    if (bytes == null || isNaN(bytes)) { return ''; }
    if (bytes < 1024) { return bytes + ' B'; }
    const u = ['KB', 'MB', 'GB', 'TB'];
    let v = bytes / 1024;
    let i = 0;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(1)) + ' ' + u[i];
  }

  // ---- menus -----------------------------------------------------------------------------------
  let openMenu = null;
  function closeMenu() {
    if (openMenu) { openMenu.remove(); openMenu = null; }
  }
  document.addEventListener('mousedown', (e) => { if (openMenu && !openMenu.contains(e.target)) { closeMenu(); } }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); } });
  window.addEventListener('blur', closeMenu);
  /** items: [{ label, icon, onClick, checked, disabled, hint }, { separator: true }, { header: 'Text' }] */
  function showMenu(x, y, items) {
    closeMenu();
    const m = h('div', { class: 'menu', role: 'menu' });
    for (const it of items) {
      if (!it) { continue; }
      if (it.separator) { m.appendChild(h('div', { class: 'menu-sep' })); continue; }
      if (it.header) { m.appendChild(h('div', { class: 'menu-header', text: it.header })); continue; }
      const row = h('div', { class: 'menu-item' + (it.disabled ? ' disabled' : ''), role: 'menuitem' },
        h('span', { class: 'menu-check', html: it.checked ? '&#10003;' : '' }),
        h('span', { class: 'menu-icon', html: it.icon ? (I[it.icon] || it.icon) : '' }),
        h('span', { class: 'menu-label', text: it.label }),
        it.hint ? h('span', { class: 'menu-hint', text: it.hint }) : null);
      if (!it.disabled) {
        row.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); it.onClick && it.onClick(); });
      }
      m.appendChild(row);
    }
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(2, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
    m.style.top = (y + r.height > window.innerHeight - 4 ? Math.max(2, y - r.height) : y) + 'px';
    openMenu = m;
  }
  function menuAt(anchor, items) {
    const r = anchor.getBoundingClientRect();
    showMenu(r.left, r.bottom + 1, typeof items === 'function' ? items() : items);
  }

  // ---- toolbar widgets -------------------------------------------------------------------------
  /** opts: { icon, label, title, onClick, menu (items or () => items), class } */
  function button(opts) {
    const b = h('button', { class: 'tbtn' + (opts.label ? ' has-label' : '') + (opts.menu ? ' menu-btn' : '') + (opts.class ? ' ' + opts.class : ''), title: opts.title || opts.label || '', type: 'button' });
    const render = () => {
      b.innerHTML = (opts.icon ? (I[opts.icon] || opts.icon) : '') + (opts.label ? '<span class="tlabel">' + esc(opts.label) + '</span>' : '') + (opts.menu ? I.caret : '');
    };
    render();
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (b.disabled) { return; }
      if (opts.menu) { menuAt(b, opts.menu); } else if (opts.onClick) { opts.onClick(e); }
    });
    b.setDisabled = (d) => { b.disabled = !!d; b.classList.toggle('disabled', !!d); };
    b.setLabel = (l) => { opts.label = l; render(); };
    b.setIcon = (i) => { opts.icon = i; render(); };
    b.setTitle = (t) => { b.title = t; };
    b.setPressed = (p) => b.classList.toggle('pressed', !!p);
    return b;
  }
  const sep = () => h('span', { class: 'tsep' });
  const spacer = () => h('span', { class: 'tspacer' });
  /** opts: { placeholder, onInput(value), onEnter(value), width, value } */
  function searchBox(opts) {
    const input = h('input', { type: 'text', class: 'search-input', placeholder: opts.placeholder || '', spellcheck: 'false' });
    if (opts.value) { input.value = opts.value; }
    const clear = h('span', { class: 'search-clear', html: I.xsmall, title: 'Clear' });
    const wrap = h('span', { class: 'search' }, h('span', { class: 'search-icon', html: I.search }), input, clear);
    if (opts.width) { wrap.style.width = opts.width + 'px'; }
    const sync = () => wrap.classList.toggle('has-text', !!input.value);
    let t;
    input.addEventListener('input', () => {
      sync();
      clearTimeout(t);
      t = setTimeout(() => opts.onInput && opts.onInput(input.value), opts.delay == null ? 120 : opts.delay);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { opts.onEnter && opts.onEnter(input.value); }
      if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; sync(); opts.onInput && opts.onInput(''); }
    });
    clear.addEventListener('mousedown', (e) => { e.preventDefault(); input.value = ''; sync(); opts.onInput && opts.onInput(''); input.focus(); });
    sync();
    return { el: wrap, input, value: () => input.value, set: (v) => { input.value = v || ''; sync(); } };
  }

  // ---- toolbars that do not fit: drop labels step by step, like RStudio ----------------------------
  function fitToolbar(tb) {
    if (!tb.offsetParent) { return; } // hidden
    tb.classList.remove('compact1', 'compact2');
    if (tb.scrollWidth <= tb.clientWidth + 1) { return; }
    tb.classList.add('compact1');
    if (tb.scrollWidth <= tb.clientWidth + 1) { return; }
    tb.classList.add('compact2');
  }
  function watchToolbar(tb) {
    let t;
    const later = () => { cancelAnimationFrame(t); t = requestAnimationFrame(() => fitToolbar(tb)); };
    new ResizeObserver(later).observe(tb);
    new MutationObserver(later).observe(tb, { childList: true, subtree: true, characterData: true });
  }

  // ---- layout -----------------------------------------------------------------------------------
  function applyLayout() {
    const top = panes.top.el;
    const bottom = panes.bottom.el;
    const app = document.getElementById('app');
    app.dataset.mode = saved.mode;
    const tabbarH = 27;
    if (saved.mode === 'topMax') {
      top.style.flex = '1 1 auto';
      bottom.style.flex = '0 0 ' + tabbarH + 'px';
    } else if (saved.mode === 'bottomMax') {
      top.style.flex = '0 0 ' + tabbarH + 'px';
      bottom.style.flex = '1 1 auto';
    } else {
      const r = Math.min(0.9, Math.max(0.1, saved.ratio));
      top.style.flex = r + ' 1 0';
      bottom.style.flex = (1 - r) + ' 1 0';
    }
    for (const q of ['top', 'bottom']) {
      const p = panes[q];
      const minimized = (q === 'top' && saved.mode === 'bottomMax') || (q === 'bottom' && saved.mode === 'topMax');
      const maximized = (q === 'top' && saved.mode === 'topMax') || (q === 'bottom' && saved.mode === 'bottomMax');
      p.el.classList.toggle('minimized', minimized);
      p.minBtn.innerHTML = minimized ? I.restore : I.minimize;
      p.minBtn.title = minimized ? 'Restore Pane' : 'Minimize Pane';
      p.maxBtn.innerHTML = maximized ? I.restore : I.maximize;
      p.maxBtn.title = maximized ? 'Restore Pane' : 'Maximize Pane';
    }
    fireShow();
  }
  function setMode(mode) {
    saved.mode = mode;
    persist();
    applyLayout();
  }

  function buildPane(q) {
    const tabsEl = h('div', { class: 'tabs', role: 'tablist' });
    const minBtn = h('button', { class: 'pane-btn', type: 'button' });
    const maxBtn = h('button', { class: 'pane-btn', type: 'button' });
    const body = h('div', { class: 'pane-body' });
    const el = h('section', { class: 'pane', 'data-q': q },
      h('div', { class: 'tabbar' }, tabsEl, h('div', { class: 'pane-ctl' }, minBtn, maxBtn)),
      body);
    const other = q === 'top' ? 'bottom' : 'top';
    minBtn.addEventListener('click', () => {
      const minimized = el.classList.contains('minimized');
      setMode(minimized ? 'normal' : (other + 'Max'));
    });
    maxBtn.addEventListener('click', () => {
      const maximized = saved.mode === q + 'Max';
      setMode(maximized ? 'normal' : (q + 'Max'));
    });
    el.querySelector('.tabbar').addEventListener('dblclick', (e) => {
      if (e.target.closest('.tab') || e.target.closest('.pane-btn')) { return; }
      setMode(saved.mode === q + 'Max' ? 'normal' : q + 'Max');
    });
    panes[q] = { el, tabsEl, body, minBtn, maxBtn, active: null };
    return el;
  }

  function buildSplitter() {
    const s = h('div', { class: 'splitter', title: 'Drag to resize; double-click to reset' });
    let dragging = false;
    s.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      document.body.classList.add('resizing');
      if (saved.mode !== 'normal') { saved.mode = 'normal'; applyLayout(); }
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) { return; }
      const app = document.getElementById('app').getBoundingClientRect();
      saved.ratio = Math.min(0.92, Math.max(0.08, (e.clientY - app.top) / app.height));
      applyLayout();
    });
    window.addEventListener('mouseup', () => {
      if (dragging) { dragging = false; document.body.classList.remove('resizing'); persist(); }
    });
    s.addEventListener('dblclick', () => { saved.ratio = 0.45; setMode('normal'); });
    return s;
  }

  // ---- tabs -------------------------------------------------------------------------------------
  function select(id, opts) {
    const t = tabs[id];
    if (!t) { return; }
    const p = panes[t.quadrant];
    if (p.active && p.active !== id) {
      tabs[p.active].button.classList.remove('active');
      tabs[p.active].page.classList.remove('active');
      tabs[p.active].button.setAttribute('aria-selected', 'false');
    }
    p.active = id;
    t.button.classList.add('active');
    t.button.setAttribute('aria-selected', 'true');
    t.page.classList.add('active');
    // A fallback selection (the wanted tab is hidden for now) must not overwrite the user's choice.
    if (!(opts && opts.fallback)) {
      saved.active[t.quadrant] = id;
      persist();
    }
    // A tab of a minimized pane brings the pane back.
    if (p.el.classList.contains('minimized') && !(opts && opts.keepLayout)) {
      setMode('normal');
    }
    ensureInit(t);
    fireShow();
  }

  function setTabVisible(id, visible) {
    const t = tabs[id];
    if (!t) { return; }
    t.hidden = !visible;
    t.button.style.display = visible ? '' : 'none';
    const p = panes[t.quadrant];
    if (!visible && p.active === id) {
      const next = Object.values(tabs).find((x) => x.quadrant === t.quadrant && !x.hidden);
      if (next) { select(next.id, { keepLayout: true, fallback: true }); }
    }
    if (visible && saved.active[t.quadrant] === id && p.active !== id) { select(id, { keepLayout: true }); }
  }

  function fireShow() {
    for (const q of ['top', 'bottom']) {
      const id = panes[q] && panes[q].active;
      if (!id) { continue; }
      const t = tabs[id];
      if (!t.inited) { continue; }
      if (panes[q].el.classList.contains('minimized')) { continue; }
      for (const fn of t.showFns) { try { fn(); } catch (e) { console.error(e); } }
    }
  }

  function ensureInit(t) {
    if (t.inited || !t.def) { return; }
    t.inited = true;
    try {
      t.def.init(t.api);
    } catch (err) {
      console.error(err);
      t.content.appendChild(h('div', { class: 'empty-msg', text: 'This tab failed to load: ' + err.message }));
    }
  }

  function makeApi(t) {
    const id = t.id;
    const state = saved.tabState[id] = saved.tabState[id] || {};
    const api = {
      id,
      el: t.content,
      page: t.page,
      toolbar: t.tb1,
      toolbar2: t.tb2,
      icons: I,
      fileIcon: window.RS_FILE_ICON,
      h,
      esc,
      fmtSize,
      button,
      sep,
      spacer,
      searchBox,
      menu: menuAt,
      contextMenu: (e, items) => { e.preventDefault(); showMenu(e.clientX, e.clientY, typeof items === 'function' ? items() : items); },
      post: (type, data) => vscode.postMessage(Object.assign({}, data || {}, { tab: id, type })),
      request: (type, data) => new Promise((resolve, reject) => {
        const reqId = ++reqSeq;
        pendingReq[reqId] = { resolve, reject };
        vscode.postMessage(Object.assign({}, data || {}, { tab: id, type, reqId }));
      }),
      on: (type, fn) => { (t.msgFns[type] = t.msgFns[type] || []).push(fn); },
      state: {
        get: (k, def) => (k in state ? state[k] : def),
        set: (k, v) => { state[k] = v; persist(); },
      },
      select: (opts) => select(id, opts),
      isActive: () => panes[t.quadrant].active === id,
      isVisible: () => panes[t.quadrant].active === id && !panes[t.quadrant].el.classList.contains('minimized'),
      onShow: (fn) => t.showFns.push(fn),
      setTitle: (title) => { t.button.querySelector('.tab-title').textContent = title; },
      openExternal: (url) => vscode.postMessage({ tab: '*', type: 'openExternal', url }),
    };
    return api;
  }

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || typeof m !== 'object' || !m.tab) { return; }
    if (m.tab === '*') {
      if (m.type === 'visibility') { setTabVisible(m.id, m.visible); return; }
      if (m.type === 'select') {
        select(m.id);
        if (m.zoom && tabs[m.id]) { setMode(saved.mode === tabs[m.id].quadrant + 'Max' ? 'normal' : tabs[m.id].quadrant + 'Max'); }
      }
      return;
    }
    if (m.type === '__reply') {
      const p = pendingReq[m.reqId];
      if (p) {
        delete pendingReq[m.reqId];
        if (m.error) { p.reject(new Error(m.error)); } else { p.resolve(m.result); }
      }
      return;
    }
    const t = tabs[m.tab];
    if (!t) { return; }
    // Messages for a tab that has not been opened yet: initialise it so it can keep its state.
    ensureInit(t);
    for (const fn of t.msgFns[m.type] || []) {
      try { fn(m); } catch (err) { console.error(err); }
    }
  });

  window.RS = {
    tab(def) { defs[def.id] = def; },
    h, esc, fmtSize,
    start() {
      const app = document.getElementById('app');
      app.appendChild(buildPane('top'));
      app.appendChild(buildSplitter());
      app.appendChild(buildPane('bottom'));
      for (const spec of BOOT.tabs) {
        const def = defs[spec.id];
        const title = def ? def.title : spec.id;
        const tb1 = h('div', { class: 'toolbar' });
        const tb2 = h('div', { class: 'toolbar toolbar2' });
        watchToolbar(tb1);
        watchToolbar(tb2);
        const content = h('div', { class: 'content' });
        const page = h('div', { class: 'tabpage', 'data-tab': spec.id }, tb1, tb2, content);
        const button = h('div', { class: 'tab', role: 'tab', tabindex: '0', 'data-tab': spec.id, title },
          h('span', { class: 'tab-title', text: title }));
        const t = { id: spec.id, def, quadrant: spec.quadrant, page, button, tb1, tb2, content, showFns: [], msgFns: {}, inited: false, hidden: !!spec.optional };
        if (spec.optional) { button.style.display = 'none'; }
        t.api = makeApi(t);
        tabs[spec.id] = t;
        button.addEventListener('mousedown', (e) => { if (e.button === 0) { select(spec.id); } });
        button.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { select(spec.id); } });
        panes[spec.quadrant].tabsEl.appendChild(button);
        panes[spec.quadrant].body.appendChild(page);
      }
      for (const q of ['top', 'bottom']) {
        const first = BOOT.tabs.find((s) => s.quadrant === q && !s.optional);
        const want = saved.active[q] && tabs[saved.active[q]] && tabs[saved.active[q]].quadrant === q && !tabs[saved.active[q]].hidden ? saved.active[q] : first && first.id;
        if (want) { select(want, { keepLayout: true, fallback: want !== saved.active[q] }); }
      }
      applyLayout();
      new ResizeObserver(() => { clearTimeout(this._rt); this._rt = setTimeout(fireShow, 60); }).observe(app);
      vscode.postMessage({ tab: '*', type: 'ready' });
    },
  };
})();
