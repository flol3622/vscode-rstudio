// Output of one notebook chunk (inside an editor inset): RStudio's gallery of console text, plots, tables, widgets.
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const out = document.getElementById('out');
  let st = null;
  let active = -1;
  let userMoved = false;

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) { continue; }
      if (k === 'class') { el.className = v; } else if (k.startsWith('on')) { el.addEventListener(k.slice(2).toLowerCase(), v); } else if (k === 'text') { el.textContent = v; } else { el.setAttribute(k, v); }
    }
    for (const kid of kids.flat()) { if (kid !== null && kid !== undefined && kid !== false) { el.append(kid); } }
    return el;
  }
  const svg = (d) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('width', '14'); s.setAttribute('height', '14');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d); p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#6a7076'); p.setAttribute('stroke-width', '1.5');
    s.append(p);
    return s;
  };
  const ICON = {
    popout: 'M6 3H3v10h10v-3M8.5 2.5h5v5M13.5 2.5L7.5 8.5', up: 'M3.5 8.5L8 4l4.5 4.5M3.5 12.5L8 8l4.5 4.5', down: 'M3.5 3.5L8 8l4.5-4.5M3.5 7.5L8 12l4.5-4.5', close: 'M4 4l8 8M12 4l-8 8', save: 'M3 3h8l2 2v8H3zM5 3v4h5V3M5 13V9h6v4',
  };
  const btn = (icon, title, fn) => h('button', { class: 'tb', title, onClick: fn }, svg(ICON[icon]));

  // ---- ANSI colours ----
  const COL = ['#000', '#c41a16', '#1b8a1b', '#8a6d00', '#1f3fbf', '#a020a0', '#0b7f8a', '#777'];
  function ansi(text, into) {
    const rx = /\x1b\[([0-9;]*)m/g; // eslint-disable-line no-control-regex
    let style = {};
    let i = 0;
    const put = (s) => {
      if (!s) { return; }
      if (!Object.keys(style).length) { into.append(s); return; }
      const e = h('span', { text: s });
      Object.assign(e.style, style);
      into.append(e);
    };
    for (let m; (m = rx.exec(text));) {
      put(text.slice(i, m.index));
      i = m.index + m[0].length;
      const c = (m[1] || '0').split(';').map(Number);
      for (let k = 0; k < c.length; k++) {
        const n = c[k];
        if (n === 0) { style = {}; } else if (n === 1) { style.fontWeight = 'bold'; } else if (n === 3) { style.fontStyle = 'italic'; } else if (n === 4) { style.textDecoration = 'underline'; } else if (n >= 30 && n <= 37) { style.color = COL[n - 30]; } else if (n >= 90 && n <= 97) { style.color = COL[n - 90]; } else if (n === 39) { delete style.color; } else if (n === 22) { delete style.fontWeight; } else if (n === 23) { delete style.fontStyle; } else if (n === 38 || n === 48) { k += c[k + 1] === 5 ? 2 : 4; }
      }
    }
    put(text.slice(i));
  }

  function consolePage(p) {
    const el = h('div', { class: 'console' });
    for (const x of p.parts) { const d = h('div', { class: 'part ' + x.kind }); ansi(x.text, d); el.append(d); }
    return el;
  }
  function plotPage(p, index) {
    const img = h('img', { src: p.src, alt: 'Plot', draggable: 'false' });
    img.style.width = p.width + 'px';
    img.style.aspectRatio = p.width + ' / ' + p.height;
    img.addEventListener('load', measure);
    const el = h('div', { class: 'plot', title: 'Double-click to save the plot' }, img);
    el.addEventListener('dblclick', () => vscode.postMessage({ type: 'savePlot', index }));
    return el;
  }
  function htmlPage(p) {
    const f = h('iframe', { src: p.src, sandbox: 'allow-scripts allow-same-origin allow-popups' });
    f.style.height = Math.min(800, p.height || 400) + 'px';
    return h('div', { class: 'widget' }, f);
  }
  // ---- paged table ----
  function dataPage(p) {
    const t = p.table;
    const el = h('div', { class: 'data' });
    const view = p.view || (p.view = { row: 0, col: 0 });
    const ROWS = 10;
    const shown = t.cols.length ? t.cols[0].values.length : 0;
    function colsThatFit() {
      const width = Math.max(300, document.body.clientWidth - 40) - (t.rownames ? 110 : 0);
      let w = 0;
      let n = 0;
      for (let j = view.col; j < t.cols.length; j++) {
        const c = t.cols[j];
        const len = Math.max(c.name.length, ('<' + c.type + '>').length, ...c.values.slice(view.row, view.row + ROWS).map((s) => Math.min(30, String(s === null ? 'NA' : s).length)));
        w += len * 7.2 + 24;
        if (w > width && n > 0) { break; }
        n++;
      }
      return Math.max(1, n);
    }
    function draw() {
      el.textContent = '';
      const n = colsThatFit();
      const cols = t.cols.slice(view.col, view.col + n);
      const more = view.col + n < t.cols.length;
      const head1 = h('tr', {}, t.rownames ? h('th', { class: 'rn' }) : null,
        cols.map((c, k) => h('th', { class: c.num ? 'num' : '', title: c.name },
          k === 0 && view.col > 0 ? h('a', { class: 'pg', title: 'Previous columns', text: '◂ ', onClick: () => { view.col = Math.max(0, view.col - (view.back || []).pop() || 0); draw(); } }) : null,
          h('div', { class: 'cn', text: c.name }), h('div', { class: 'ct', text: '<' + c.type + '>' }))),
        more ? h('th', { class: 'next', title: 'More columns', onClick: () => { (view.back = view.back || []).push(n); view.col += n; draw(); } }, '▸') : null);
      const body = h('tbody');
      for (let i = view.row; i < Math.min(view.row + ROWS, shown); i++) {
        body.append(h('tr', {}, t.rownames ? h('td', { class: 'rn', text: t.rownames[i] }) : null,
          cols.map((c) => { const v = c.values[i]; return h('td', { class: (c.num ? 'num' : '') + (v === null || v === 'NA' ? ' na' : ''), title: v === null ? 'NA' : v, text: v === null ? 'NA' : v }); }),
          more ? h('td', { class: 'next' }) : null));
      }
      const groups = t.groups ? ' | Groups: ' + t.groups.join(', ') : '';
      el.append(h('div', { class: 'dt-title', text: p.title + groups }),
        h('div', { class: 'dt-wrap' }, h('table', {}, h('thead', {}, head1), body)));
      const pages = Math.ceil(shown / ROWS);
      if (pages > 1 || t.cols.length > n) {
        const cur = Math.floor(view.row / ROWS);
        const link = (label, to, on, cls) => h('a', { class: 'pg ' + (on ? 'on ' : '') + (cls || ''), text: label, onClick: on === 'off' ? undefined : () => { view.row = to * ROWS; draw(); } });
        const nums = [];
        const from = Math.max(0, Math.min(cur - 3, pages - 7));
        for (let k = from; k < Math.min(pages, from + 7); k++) { nums.push(link(String(k + 1), k, k === cur)); }
        el.append(h('div', { class: 'dt-foot' },
          h('span', { text: (view.row + 1) + '-' + Math.min(view.row + ROWS, shown) + ' of ' + t.nrow.toLocaleString() + ' rows' + (shown < t.nrow ? ' (first ' + shown + ' shown)' : '') + (t.cols.length > n || t.ncol > t.cols.length ? ' | ' + (view.col + 1) + '-' + (view.col + cols.length) + ' of ' + t.ncol + ' columns' : '') }),
          pages > 1 ? h('span', { class: 'pager' }, cur > 0 ? link('Previous', cur - 1) : null, nums, cur < pages - 1 ? link('Next', cur + 1) : null) : null));
      }
    }
    draw();
    return el;
  }
  const PAGE = { console: consolePage, plot: plotPage, html: htmlPage, data: dataPage };
  function thumb(p, i) {
    const b = h('div', { class: 'thumb' + (i === active ? ' on' : ''), title: p.kind === 'data' ? p.title : '', onClick: () => { userMoved = true; active = i; vscode.postMessage({ type: 'active', index: i }); draw(); } });
    if (p.kind === 'plot') { b.append(h('img', { src: p.src, draggable: 'false' })); } else if (p.kind === 'console') { b.append(h('div', { class: 'tt', text: 'R Console' }), h('pre', { text: p.parts.map((x) => x.text).join('\n').replace(/\x1b\[[0-9;]*m/g, '').slice(0, 240) })); } else if (p.kind === 'data') { b.append(h('div', { class: 'tt', text: p.title.replace(/ \[.*/, '') }), h('div', { class: 'ts', text: (/\[(.*)\]/.exec(p.title) || ['', ''])[1] })); } else { b.append(h('div', { class: 'tt', text: p.title || 'HTML' })); }
    return b;
  }

  function draw() {
    out.textContent = '';
    if (!st) { return; }
    const pages = st.pages;
    if (active >= pages.length || active < 0) { active = pages.length - 1; }
    const bar = h('div', { class: 'bar' },
      st.panel ? null : btn('popout', 'Show in New Window', () => vscode.postMessage({ type: 'popout' })),
      st.panel ? null : btn(st.collapsed ? 'down' : 'up', st.collapsed ? 'Expand Output' : 'Collapse Output', () => vscode.postMessage({ type: 'collapse' })),
      st.panel ? null : btn('close', 'Clear Output', () => vscode.postMessage({ type: 'clear' })));
    const box = h('div', { class: 'box' + (st.collapsed ? ' collapsed' : '') + (st.running ? ' running' : '') }, bar);
    out.append(box);
    if (st.collapsed || !pages.length) { measure(); return; }
    if (pages.length > 1) { box.append(h('div', { class: 'strip' }, pages.map(thumb))); }
    const holder = h('div', { class: 'pages' });
    const p = pages[active];
    holder.append(PAGE[p.kind](p, active));
    box.append(holder);
    const con = holder.querySelector('.console');
    if (con && st.running) { con.scrollTop = con.scrollHeight; }
    measure();
  }
  let mt;
  function measure() {
    clearTimeout(mt);
    mt = setTimeout(() => {
      if (!st || st.panel) { return; }
      const b = out.firstElementChild;
      if (b) { vscode.postMessage({ type: 'height', height: Math.ceil(b.getBoundingClientRect().height + 8), width: document.body.clientWidth, user: userMoved }); }
    }, 60);
  }
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.type !== 'render') { return; }
    st = m;
    document.documentElement.style.setProperty('--mono', m.font || 'Monaco, monospace');
    document.documentElement.style.setProperty('--msize', Math.max(9, (m.size || 12) - 1) + 'px');
    if (m.active !== undefined && m.active !== null && active < 0) { active = m.active; }
    if (!userMoved && (m.active === undefined || m.active === null)) { active = m.pages.length - 1; }
    draw();
  });
  // The wheel scrolls the output when it can, else the editor.
  let acc = 0;
  let raf = 0;
  window.addEventListener('wheel', (e) => {
    let el = e.target;
    while (el && el !== document.body) {
      if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
        const down = e.deltaY > 0;
        if (down ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) { return; }
      }
      el = el.parentElement;
    }
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { return; }
    acc += e.deltaY;
    if (!raf) { raf = setTimeout(() => { raf = 0; const d = acc; acc = 0; vscode.postMessage({ type: 'wheel', dy: d }); }, 40); }
    e.preventDefault();
  }, { passive: false });
  document.addEventListener('copy', (e) => { const s = String(window.getSelection()); if (s) { e.clipboardData.setData('text/plain', s); e.preventDefault(); } });
  document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'c') { const s = String(window.getSelection()); if (s) { vscode.postMessage({ type: 'copy', text: s }); } } });
  let lastW = 0;
  new ResizeObserver(() => { if (Math.abs(document.body.clientWidth - lastW) > 20) { lastW = document.body.clientWidth; if (st) { draw(); } } }).observe(document.body);
  vscode.postMessage({ type: 'ready' });
})();
