// Plots tab (webview side): RStudio-like toolbar + an <img> served by httpgd, sized to the pane.
(function () {
  'use strict';
  RS.tab({
    id: 'plots',
    title: 'Plots',
    init(api) {
      const h = api.h;
      const style = document.createElement('style');
      style.textContent = '.plots-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#fff;display:none}'
        + '.plots-count{padding:0 6px;color:var(--rs-muted)}';
      document.head.appendChild(style);

      let st = { connected: false, count: 0, index: 0, upid: 0, base: '', token: '' };
      let last = '';
      let timer;

      const img = h('img', { class: 'plots-img', alt: '' });
      img.addEventListener('error', () => { img.style.display = 'none'; last = ''; });
      img.addEventListener('load', () => { img.style.display = 'block'; });
      api.el.classList.add('no-scroll');
      api.el.appendChild(img);

      const has = () => st.connected && st.count > 0;
      const size = () => ({ w: Math.round(api.el.clientWidth), h: Math.round(api.el.clientHeight) });
      api.onShow(() => { const z = size(); if (z.w > 0 && z.h > 0) { api.post('size', z); } });
      // w, hh in device pixels; zoom = devicePixelRatio keeps text at its normal size on HiDPI screens
      // (without it httpgd draws a 2x-sized image at 1x scale: half-size text, unlike RStudio).
      const plotUrl = (w, hh, extra) => st.base + '/plot?index=' + st.index + '&width=' + w + '&height=' + hh
        + '&zoom=' + (window.devicePixelRatio || 1) + (extra || '') + '&token=' + st.token + '&_=' + st.upid;

      // ---- toolbar ----
      const back = api.button({ icon: 'back', title: 'Previous plot', onClick: () => api.post('go', { delta: -1 }) });
      const fwd = api.button({ icon: 'forward', title: 'Next plot', onClick: () => api.post('go', { delta: 1 }) });
      const zoomBtn = api.button({ icon: 'zoom', label: 'Zoom', title: 'Zoom plot', onClick: () => api.post('zoom') });
      const exportBtn = api.button({
        icon: 'export', label: 'Export', title: 'Export plot',
        menu: () => [
          { label: 'Save as Image…', onClick: () => api.post('exportImage', size()), disabled: !has() },
          { label: 'Save as PDF…', onClick: () => api.post('exportPdf', size()), disabled: !has() },
          { label: 'Copy to Clipboard…', onClick: () => api.post('copyPlot', size()), disabled: !has() },
        ],
      });
      const removeBtn = api.button({ icon: 'remove', title: 'Remove the current plot', onClick: () => api.post('remove') });
      const clearBtn = api.button({ icon: 'broom', title: 'Clear all plots', onClick: () => api.post('clearAll') });
      const counter = h('span', { class: 'ttext plots-count' });
      const refreshBtn = api.button({ icon: 'refresh', title: 'Refresh', onClick: () => { last = ''; api.post('refresh'); render(); } });
      api.toolbar.append(back, fwd, api.sep(), zoomBtn, exportBtn, api.sep(), removeBtn, clearBtn, api.spacer(), counter, refreshBtn);

      // Copy the PNG to the clipboard; the extension shows a warning if the browser refuses.
      async function copy() {
        try {
          const s = size();
          const dpr = window.devicePixelRatio || 1;
          const res = await fetch(plotUrl(Math.round(s.w * dpr), Math.round(s.h * dpr), '&renderer=png'));
          if (!res.ok) { throw new Error('HTTP ' + res.status); }
          const blob = await res.blob();
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        } catch (_) { api.post('copyFailed'); }
      }

      function render() {
        const on = has();
        back.setDisabled(!on || st.index <= 0);
        fwd.setDisabled(!on || st.index >= st.count - 1);
        for (const b of [zoomBtn, exportBtn, removeBtn, clearBtn]) { b.setDisabled(!on); }
        counter.textContent = on ? (st.index + 1) + ' / ' + st.count : '';
        if (!on) { img.style.display = 'none'; img.removeAttribute('src'); last = ''; return; }
        if (!api.isVisible()) { return; }
        if (api.el.clientWidth < 30 || api.el.clientHeight < 30) { return; } // not laid out yet: onShow draws it
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(60, Math.round(api.el.clientWidth * dpr));
        const hh = Math.max(60, Math.round(api.el.clientHeight * dpr));
        const src = plotUrl(w, hh);
        if (src !== last) { last = src; img.src = src; }
      }
      const rerender = () => { clearTimeout(timer); timer = setTimeout(render, 150); };

      api.on('state', (m) => {
        st = { connected: !!m.connected, count: m.count || 0, index: m.index || 0, upid: m.upid, base: m.base || '', token: m.token || '' };
        render();
      });
      api.onShow(rerender);
      new ResizeObserver(rerender).observe(api.el);
      render();
    },
  });
})();
