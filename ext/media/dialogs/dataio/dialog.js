// Shared helpers of the dialog webviews.
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const post = (type, data) => vscode.postMessage(Object.assign({ type }, data || {}));
  const handlers = {};
  window.addEventListener('message', (e) => { const m = e.data; if (m && handlers[m.type]) { handlers[m.type](m); } });

  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v === undefined || v === null || v === false) { continue; }
        if (k === 'class') { el.className = v; } else if (k === 'text') { el.textContent = v; } else if (k === 'html') { el.innerHTML = v; /* trusted constants only */ }
        else if (k.slice(0, 2) === 'on') { el.addEventListener(k.slice(2), v); }
        else if (k === 'value') { el.value = v; } else if (k === 'checked') { el.checked = !!v; } else if (v === true) { el.setAttribute(k, ''); } else { el.setAttribute(k, v); }
      }
    }
    for (let i = 2; i < arguments.length; i++) {
      const c = arguments[i];
      if (c === undefined || c === null || c === false) { continue; }
      if (Array.isArray(c)) { for (const x of c) { if (x) { el.append(x); } } } else { el.append(c); }
    }
    return el;
  }
  /** <select> from [[value, label]] or [value]. */
  function select(options, value, onchange) {
    const s = h('select', { onchange });
    for (const o of options) {
      const [v, l] = Array.isArray(o) ? o : [o, o];
      s.append(h('option', { value: v, text: l }));
    }
    if (value !== undefined) { s.value = value; }
    return s;
  }
  const row = (label, ctl, cls) => h('div', { class: 'row ' + (cls || '') }, label ? h('label', { class: 'lbl', text: label }) : null, h('div', { class: 'ctl' }, ctl));
  const check = (label, checked, onchange) => {
    const i = h('input', { type: 'checkbox', checked, onchange });
    return { el: h('div', { class: 'row check' }, h('label', null, i, label)), input: i };
  };
  const debounce = (fn, ms) => { let t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; };
  const COPY_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M10.5 3.5v-1a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1"/></svg>';

  /** Enter = default button, Escape = Cancel. */
  function keys(onOk, onCancel) {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onCancel(); return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        const t = e.target;
        if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'BUTTON' && !t.classList.contains('default')))) { return; }
        e.preventDefault(); onOk();
      }
    });
  }
  window.DlgKit = { vscode, post, on: (type, fn) => { handlers[type] = fn; }, h, select, row, check, debounce, keys, COPY_ICON, $: (s) => document.querySelector(s) };
})();
