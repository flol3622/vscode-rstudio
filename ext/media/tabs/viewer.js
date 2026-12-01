// Viewer tab (webview side): an iframe with RStudio's Viewer toolbar. The history lives in the extension.
(function () {
  'use strict';
  RS.tab({
    id: 'viewer',
    title: 'Viewer',
    init(api) {
      const h = api.h;
      let st = { url: '', label: '', local: false, seq: 0, canBack: false, canForward: false };
      let iframe = null;
      let shownSeq = -1;

      const wrap = h('div', { class: 'frame-wrap' });
      api.el.classList.add('no-scroll');
      api.el.appendChild(wrap);

      const back = api.button({ icon: 'back', title: 'Back', onClick: () => api.post('back') });
      const fwd = api.button({ icon: 'forward', title: 'Forward', onClick: () => api.post('forward') });
      const zoom = api.button({ icon: 'zoom', label: 'Zoom', title: 'Show in a larger panel', onClick: () => api.post('zoom') });
      const exportBtn = api.button({
        icon: 'export', label: 'Export', title: 'Export',
        menu: () => [
          { label: 'Save as Web Page…', disabled: !st.local, onClick: () => api.post('saveAs') },
          { label: 'Copy URL', disabled: !st.url, onClick: () => api.post('copyUrl') },
        ],
      });
      const clear = api.button({ icon: 'broom', title: 'Clear viewer', onClick: () => api.post('clear') });
      const newWin = api.button({ icon: 'newWindow', title: 'Show in new window', onClick: () => api.post('newWindow') });
      const refresh = api.button({ icon: 'refresh', title: 'Refresh', onClick: () => { if (iframe && st.url) { iframe.src = st.url; } } });
      const where = h('span', { class: 'ttext muted' });
      where.style.flex = '1 1 auto';
      where.style.minWidth = '0';
      api.toolbar.append(back, fwd, api.sep(), zoom, exportBtn, api.sep(), clear, newWin, refresh, api.spacer(), where);

      function render() {
        back.setDisabled(!st.canBack);
        fwd.setDisabled(!st.canForward);
        const on = !!st.url;
        for (const b of [zoom, exportBtn, clear, newWin, refresh]) { b.setDisabled(!on); }
        where.textContent = st.label || '';
        where.title = st.label || '';
        where.style.textAlign = 'right';
        if (!on) {
          if (iframe) { iframe.remove(); iframe = null; }
          shownSeq = -1;
          return;
        }
        if (shownSeq === st.seq && iframe) { return; } // only a toolbar update
        shownSeq = st.seq;
        if (!iframe) {
          iframe = h('iframe', { title: 'Viewer' });
          wrap.appendChild(iframe);
        }
        iframe.src = st.url;
      }

      api.on('state', (m) => {
        st = { url: m.url || '', label: m.label || '', local: !!m.local, seq: m.seq || 0, canBack: !!m.canBack, canForward: !!m.canForward };
        render();
      });
      render();
    },
  });
})();
