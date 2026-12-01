// Help tab (webview side): an iframe on R's help server (through the extension's proxy) with RStudio's toolbar.
(function () {
  'use strict';
  const HOME = '/doc/html/index.html';
  RS.tab({
    id: 'help',
    title: 'Help',
    init(api) {
      const h = api.h;
      const style = document.createElement('style');
      style.textContent = '.help-suggest{position:fixed;z-index:50;background:#fff;border:1px solid #b9c1c8;box-shadow:0 2px 6px rgba(0,0,0,.18);'
        + 'max-height:240px;overflow:auto;font-size:12px;min-width:140px}'
        + '.help-suggest div{padding:2px 8px;white-space:nowrap;cursor:default}'
        + '.help-suggest div.sel,.help-suggest div:hover{background:var(--rs-select)}'
        + '.help-title{flex:1 1 auto;min-width:0;padding:0 4px}'
        + '.help-find{flex:0 1 130px !important;min-width:80px !important}'
        + '.help-err{color:#b3261e}';
      document.head.appendChild(style);

      let cfg = { base: '', port: 0 };
      let stack = [];   // visited { href, title }
      let idx = -1;
      let pendingPath = api.state.get('last', '');
      let loadedPort = 0;
      let iframe = null;

      // ---- content ----
      const wrap = h('div', { class: 'frame-wrap' });
      const msg = h('div', { class: 'empty-msg', text: 'Help will be available once an R console is running.' });
      wrap.appendChild(msg);
      api.el.classList.add('no-scroll');
      api.el.append(wrap);

      // ---- toolbar row 1 ----
      const back = api.button({ icon: 'back', title: 'Back', onClick: () => step(-1) });
      const fwd = api.button({ icon: 'forward', title: 'Forward', onClick: () => step(1) });
      const home = api.button({ icon: 'home', title: 'R Help', onClick: () => go(HOME) });
      const newWin = api.button({
        icon: 'newWindow', title: 'Show in new window',
        onClick: () => { const c = cur(); if (cfg.port && c) { api.openExternal('http://127.0.0.1:' + cfg.port + c.href); } },
      });
      const print = api.button({ icon: 'print', title: 'Print', onClick: () => send({ rsm: 'print' }) });
      const refresh = api.button({ icon: 'refresh', title: 'Refresh', onClick: () => { const c = cur(); go(c ? c.href : HOME); } });
      let reqSeq = 0;
      let suggestions = [];
      let sel = -1;
      const box = api.searchBox({
        placeholder: 'Search help', width: 190, delay: 150,
        onInput: (v) => suggest(v),
        onEnter: (v) => { if (sel >= 0 && suggestions[sel]) { lookup(suggestions[sel]); } else { lookup(v); } },
      });
      api.toolbar.append(back, fwd, home, api.sep(), newWin, print, refresh, api.spacer(), box.el);

      // ---- toolbar row 2 ----
      const title = h('span', { class: 'ttext muted help-title' });
      const find = api.searchBox({ placeholder: 'Find in Topic', width: 130, delay: 200, onInput: (v) => { if (v) { send({ rsm: 'find', text: v }); } } });
      find.el.classList.add('help-find');
      find.input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && find.value()) { send({ rsm: 'find', text: find.value(), back: e.shiftKey }); }
      });
      api.toolbar2.append(title, api.spacer(), find.el);

      // ---- navigation ----
      const cur = () => stack[idx];
      const send = (m) => { try { if (iframe && iframe.contentWindow) { iframe.contentWindow.postMessage(m, '*'); } } catch (_) { /* gone */ } };

      function updateUi() {
        back.setDisabled(idx <= 0);
        fwd.setDisabled(idx >= stack.length - 1);
        const c = cur();
        title.textContent = c ? c.title : '';
        title.title = c ? c.title : '';
        home.setDisabled(!cfg.port);
        newWin.setDisabled(!cfg.port || !c);
      }

      /** Load a help path in the iframe (the iframe then reports it back with a 'nav' message). */
      function go(path) {
        if (!path) { return; }
        pendingPath = path;
        if (!cfg.port || !cfg.base) { showMsg(); return; }
        if (msg.parentNode) { msg.remove(); }
        if (!iframe) {
          iframe = h('iframe', { title: 'R Help' });
          wrap.appendChild(iframe);
        }
        iframe.src = cfg.base + path;
        loadedPort = cfg.port;
      }
      function showMsg() {
        if (iframe) { iframe.remove(); iframe = null; }
        stack = []; idx = -1; loadedPort = 0;
        if (!msg.parentNode) { wrap.appendChild(msg); }
        updateUi();
      }
      function step(d) {
        const n = idx + d;
        if (n < 0 || n >= stack.length) { return; }
        idx = n;
        send({ rsm: d < 0 ? 'back' : 'forward' });
        updateUi();
      }

      window.addEventListener('message', (e) => {
        const m = e.data;
        if (!m || typeof m !== 'object' || !iframe || e.source !== iframe.contentWindow) { return; }
        if (m.rsm === 'nav') {
          const href = String(m.href || '');
          const c = cur();
          if (c && c.href === href) { c.title = m.title || c.title; }
          else {
            stack = stack.slice(0, idx + 1);
            stack.push({ href, title: m.title || '' });
            idx = stack.length - 1;
          }
          pendingPath = href;
          api.state.set('last', href);
          updateUi();
        } else if (m.rsm === 'external') {
          if (m.href) { api.openExternal(String(m.href)); }
        } else if (m.rsm === 'findRequest') {
          find.input.focus(); find.input.select();
        }
      });

      // ---- topic search ----
      const list = h('div', { class: 'help-suggest' });
      list.style.display = 'none';
      document.body.appendChild(list);
      function closeList() { list.style.display = 'none'; suggestions = []; sel = -1; }
      function drawList() {
        list.textContent = '';
        suggestions.forEach((t, i) => {
          const row = h('div', { text: t, class: i === sel ? 'sel' : '' });
          row.addEventListener('mousedown', (e) => { e.preventDefault(); lookup(t); });
          list.appendChild(row);
        });
        if (!suggestions.length) { list.style.display = 'none'; return; }
        const r = box.el.getBoundingClientRect();
        list.style.left = r.left + 'px';
        list.style.top = (r.bottom + 1) + 'px';
        list.style.minWidth = r.width + 'px';
        list.style.display = 'block';
        const s = list.querySelector('.sel');
        if (s) { s.scrollIntoView({ block: 'nearest' }); }
      }
      async function suggest(q) {
        const my = ++reqSeq;
        if (!q.trim() || !cfg.port) { closeList(); return; }
        try {
          const r = await api.request('topics', { q: q.trim() });
          if (my !== reqSeq) { return; }
          suggestions = ((r && r.topics) || []).map((t) => (typeof t === 'string' ? t : t && t.name)).filter(Boolean).slice(0, 30);
          sel = -1;
          drawList();
        } catch (_) { closeList(); }
      }
      box.input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          if (!suggestions.length) { return; }
          e.preventDefault();
          const n = suggestions.length;
          sel = e.key === 'ArrowDown' ? (sel + 1) % n : (sel <= 0 ? n - 1 : sel - 1);
          drawList();
        } else if (e.key === 'Escape') { closeList(); }
      });
      box.input.addEventListener('blur', () => setTimeout(closeList, 100));

      let errTimer;
      function flash(text) {
        const c = cur();
        title.textContent = text;
        title.classList.add('help-err');
        clearTimeout(errTimer);
        errTimer = setTimeout(() => { title.classList.remove('help-err'); title.textContent = c ? c.title : ''; }, 3500);
      }
      async function lookup(topic) {
        topic = String(topic || '').trim();
        closeList();
        if (!topic) { return; }
        box.set(topic);
        try {
          const r = await api.request('help', { topic });
          if (r && r.path) { go(r.path); } else { flash('No help found for ‘' + topic + '’'); }
        } catch (err) { flash('Help unavailable: ' + err.message); }
      }

      // ---- messages from the extension ----
      api.on('config', (m) => {
        const oldPort = cfg.port;
        cfg = { base: m.base || '', port: m.port || 0 };
        if (!cfg.port) { showMsg(); return; }
        // First load, or R restarted on another port: (re)load the last page.
        if (!iframe || cfg.port !== loadedPort || cfg.port !== oldPort) { go(pendingPath || HOME); }
        updateUi();
      });
      api.on('navigate', (m) => go(m.path));
      api.on('back', () => step(-1));
      api.on('forward', () => step(1));
      updateUi();
    },
  });
})();
