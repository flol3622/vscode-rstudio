// Closes the Keyboard Shortcut Quick Reference on Escape or on a click (a click that ends a text selection keeps it open).
(function () {
  const vscode = acquireVsCodeApi();
  const close = () => vscode.postMessage({ type: 'close' });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  document.addEventListener('click', () => {
    const sel = window.getSelection && window.getSelection().toString();
    if (!sel) { close(); }
  });
  document.body.focus();
})();
