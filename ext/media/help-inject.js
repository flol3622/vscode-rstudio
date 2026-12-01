// Injected by the extension into every R help page shown in the Help tab (proxied through the extension).
// Tells the pane where the frame is, and lets the pane drive back/forward/find/print.
(function () {
  'use strict';
  if (window.parent === window) { return; }
  var post = function (msg) { try { window.parent.postMessage(msg, '*'); } catch (_) { /* ignore */ } };
  var nav = function () {
    post({ rsm: 'nav', href: location.pathname + location.search + location.hash, title: document.title || '' });
  };
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', nav); } else { nav(); }
  window.addEventListener('hashchange', nav);

  // External links open in the system browser; links to other help pages stay in the pane.
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) { return; }
    var url;
    try { url = new URL(a.getAttribute('href'), location.href); } catch (_) { return; }
    if (url.origin !== location.origin) {
      e.preventDefault();
      post({ rsm: 'external', href: url.href });
    }
  }, true);

  // Keyboard shortcuts the pane would otherwise not see while the frame has focus.
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      post({ rsm: 'findRequest' });
    }
  });

  window.addEventListener('message', function (e) {
    var m = e.data || {};
    if (m.rsm === 'back') { history.back(); }
    else if (m.rsm === 'forward') { history.forward(); }
    else if (m.rsm === 'print') { window.print(); }
    else if (m.rsm === 'find' && typeof m.text === 'string') {
      // window.find: case-insensitive, wraps, backwards when m.back.
      if (m.text) { window.find(m.text, false, !!m.back, true, false, false, false); }
    }
  });
})();
