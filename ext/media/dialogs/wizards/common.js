// Shared runtime of the RStudio-style dialogs: messaging with the extension, DOM helpers, inline SVG icons.
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  let rid = 0;
  const pending = new Map();
  const listeners = {};
  let initFn = null;

  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === '__reply') {
      const p = pending.get(m.reqId);
      if (p) { pending.delete(m.reqId); p(m.result); }
    } else if (m.type === 'init' && initFn) {
      initFn(m.data || {});
    } else if (listeners[m.type]) {
      listeners[m.type](m);
    }
  });

  /** h('div', { class: 'x', onclick: fn }, child, 'text', ...) */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) { continue; }
      if (k.startsWith('on')) { el.addEventListener(k.slice(2), v); }
      else if (k === 'class') { el.className = v; }
      else if (k === 'style') { el.style.cssText = v; }
      else if (k === 'html') { el.innerHTML = v; }
      else if (k === 'value') { el.value = v; }
      else if (k === 'checked') { el.checked = !!v; }
      else if (k === 'disabled') { el.disabled = !!v; }
      else { el.setAttribute(k, v === true ? '' : v); }
    }
    for (const kid of kids.flat()) {
      if (kid === undefined || kid === null || kid === false) { continue; }
      el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    }
    return el;
  }

  const svg = (body, vb) => '<svg viewBox="' + (vb || '0 0 40 40') + '" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' + body + '</svg>';
  const folder = (fill, edge) => '<path d="M4 10h11l3 4h18v18H4z" fill="' + fill + '" stroke="' + edge + '" stroke-width="1.5" stroke-linejoin="round"/><path d="M4 16h32" stroke="' + edge + '" stroke-opacity=".5"/>';
  const rBubble = '<ellipse cx="20" cy="20" rx="17" ry="14" fill="#9aa4ad"/><ellipse cx="22" cy="20" rx="14" ry="11" fill="#fff"/>';
  const ICONS = {
    newDir: svg(folder('#f5cb55', '#b8891b') + '<circle cx="30" cy="29" r="7" fill="#4b9a2a"/><path d="M26 29h8M30 25v8" stroke="#fff" stroke-width="2.4"/>'),
    existingDir: svg(folder('#8fb4e3', '#4a76ad') + '<path d="M12 27h14M21 21l6 6-6 6" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    git: svg('<path d="M20 3 37 20 20 37 3 20z" fill="#f05133"/><circle cx="16" cy="25" r="2.6" fill="#fff"/><circle cx="16" cy="14" r="2.6" fill="#fff"/><circle cx="25" cy="19" r="2.6" fill="#fff"/><path d="M16 14v11M16 15l9 4" stroke="#fff" stroke-width="2" fill="none"/>'),
    project: svg(folder('#f5cb55', '#b8891b') + '<circle cx="28" cy="27" r="7" fill="#2f78c4"/><text x="28" y="31" font-family="Helvetica,Arial,sans-serif" font-size="10" font-weight="700" text-anchor="middle" fill="#fff">R</text>'),
    rpackage: svg('<path d="M20 4 35 11v18L20 36 5 29V11z" fill="#c9a36b" stroke="#8d6b34" stroke-width="1.5" stroke-linejoin="round"/><path d="M5 11 20 18 35 11M20 18v18" stroke="#8d6b34" fill="none" stroke-width="1.5"/><circle cx="29" cy="28" r="6.5" fill="#2f78c4"/><text x="29" y="31.6" font-family="Helvetica,Arial,sans-serif" font-size="9" font-weight="700" text-anchor="middle" fill="#fff">R</text>'),
    shiny: svg('<path d="M20 3 34 11v18L20 37 6 29V11z" fill="#4b8ccf" stroke="#2b66a8" stroke-width="1.5" stroke-linejoin="round"/><text x="20" y="25" font-family="Georgia,serif" font-size="14" font-style="italic" font-weight="700" text-anchor="middle" fill="#fff">Sh</text>'),
    quarto: svg('<circle cx="20" cy="20" r="15" fill="#fff" stroke="#39729e" stroke-width="5"/><path d="M20 5a15 15 0 0 1 15 15h-15z" fill="#75aadb"/><path d="M5 20a15 15 0 0 1 15-15v15z" fill="#4e8dc3"/><path d="M20 35a15 15 0 0 1-15-15h15z" fill="#4e8dc3"/><path d="M35 20a15 15 0 0 1-15 15v-15z" fill="#75aadb"/><rect x="17.5" y="17.5" width="5" height="5" fill="#fff"/>'),
    doc: svg('<path d="M10 4h15l7 7v25H10z" fill="#fff" stroke="#7c848b" stroke-width="1.5" stroke-linejoin="round"/><path d="M25 4v7h7" fill="none" stroke="#7c848b" stroke-width="1.5"/><path d="M14 18h14M14 23h14M14 28h9" stroke="#6b9bd2" stroke-width="2"/>'),
    slides: svg('<rect x="4" y="8" width="32" height="22" rx="2" fill="#fff" stroke="#7c848b" stroke-width="1.5"/><path d="M12 36l8-6 8 6" fill="none" stroke="#7c848b" stroke-width="1.5"/><rect x="9" y="14" width="10" height="10" fill="#6b9bd2"/><path d="M23 15h8M23 20h8" stroke="#9aa4ad" stroke-width="2"/>'),
    shinyDoc: svg('<path d="M10 4h15l7 7v25H10z" fill="#fff" stroke="#7c848b" stroke-width="1.5" stroke-linejoin="round"/><path d="M25 4v7h7" fill="none" stroke="#7c848b" stroke-width="1.5"/><path d="M20 15 27 19v8l-7 4-7-4v-8z" fill="#4b8ccf"/>'),
    template: svg('<path d="M10 4h15l7 7v25H10z" fill="#fff" stroke="#7c848b" stroke-width="1.5" stroke-linejoin="round"/><path d="M25 4v7h7" fill="none" stroke="#7c848b" stroke-width="1.5"/><rect x="14" y="16" width="8" height="6" fill="#c7d7ec"/><rect x="24" y="16" width="4" height="6" fill="#c7d7ec"/><rect x="14" y="25" width="14" height="6" fill="#c7d7ec"/>'),
    arrow: svg('<path d="M5 2l6 6-6 6" fill="none" stroke="#5f6a75" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>', '0 0 16 16'),
  };
  const small = (name) => ICONS[name].replace('viewBox="0 0 40 40"', 'viewBox="0 0 40 40" width="20" height="20"');

  function field(label, control) { return h('div', { class: 'field' }, label ? h('label', { class: 'lbl' }, label) : null, control); }
  function checkbox(label, checked, onchange) {
    const input = h('input', { type: 'checkbox', checked, onchange: onchange ? () => onchange(input.checked) : null });
    return { el: h('label', { class: 'chk' }, input, label), input };
  }
  function radioGroup(name, options, value, onchange) {
    const inputs = options.map((o) => h('input', { type: 'radio', name, value: o.id, checked: o.id === value, onchange: () => onchange && onchange(o.id) }));
    const el = h('div', {}, options.map((o, i) => h('label', { class: 'radio' }, inputs[i], h('span', {}, h('span', { class: 'rt' }, o.label), o.desc ? h('div', { class: 'rd' }, o.desc) : null))));
    return { el, get: () => (inputs.find((i) => i.checked) || inputs[0]).value, set: (v) => inputs.forEach((i) => { i.checked = i.value === v; }) };
  }
  /** Path chooser: read-only box + Browse… button. kind: 'folder' | 'file' (handled by the extension via 'browse'). */
  function pathChooser(initial, opts) {
    let value = initial || '';
    const text = h('span', {}, value);
    const box = h('div', { class: 'pathbox', title: value }, text);
    const set = (v) => { value = v; text.textContent = v; box.title = v; };
    const btn = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const r = await request('browse', Object.assign({ current: value }, opts || {}));
      if (r && r.path) { set(r.display || r.path); chooser.full = r.path; if (chooser.onchange) { chooser.onchange(r); } }
    } }, 'Browse…');
    const chooser = { el: h('div', { class: 'row' }, box, btn), set, get: () => chooser.full || value, full: initial, onchange: null, btn };
    chooser.setFull = (p, d) => { chooser.full = p; set(d || p); };
    return chooser;
  }

  function request(type, data) {
    return new Promise((resolve) => {
      const id = ++rid;
      pending.set(id, resolve);
      vscode.postMessage(Object.assign({}, data || {}, { type, reqId: id }));
    });
  }

  /** Build the dialog frame. buttons: [{ label, id, default, left, onclick }] */
  function frame(title, width, body, buttons, height) {
    const err = h('div', { class: 'dlg-err', role: 'alert' });
    const foot = h('div', { class: 'dlg-foot' });
    const btnEls = {};
    for (const b of buttons) {
      if (b.right && !foot.querySelector('.sp')) { foot.appendChild(h('div', { class: 'sp' })); }
      const el = h('button', { class: 'btn' + (b.default ? ' default' : ''), type: 'button', onclick: b.onclick, disabled: b.disabled }, b.label);
      btnEls[b.id] = el;
      foot.appendChild(el);
    }
    const dlg = h('div', { class: 'dlg', style: 'width:' + width + 'px' + (height ? ';height:' + height + 'px' : ''), role: 'dialog', 'aria-label': title },
      h('div', { class: 'dlg-title' }, title), h('div', { class: 'dlg-body' }, body, err), foot);
    return { dlg, err, foot, btn: btnEls, body: dlg.querySelector('.dlg-body') };
  }

  function mount(el) {
    const app = document.getElementById('app');
    app.textContent = '';
    app.appendChild(el);
  }

  /** Enter = default button (unless in a list / button), Escape = cancel. */
  function keys(getDefault, cancel) {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      else if (e.key === 'Enter' && !e.isComposing) {
        const t = e.target;
        if (t && (t.tagName === 'BUTTON' || t.classList.contains('choice') || t.classList.contains('nav-item') || t.dataset.noenter)) { return; }
        const b = getDefault();
        if (b && !b.disabled) { e.preventDefault(); b.click(); }
      }
    });
  }

  function start(fn) {
    initFn = fn;
    vscode.postMessage({ type: 'ready' });
  }

  function cancel() { vscode.postMessage({ type: 'cancel' }); }
  function on(type, fn) { listeners[type] = fn; }

  window.RSD = { h, ICONS, small, field, checkbox, radioGroup, pathChooser, request, frame, mount, keys, start, cancel, on, post: (t, d) => vscode.postMessage(Object.assign({}, d || {}, { type: t })) };
})();
