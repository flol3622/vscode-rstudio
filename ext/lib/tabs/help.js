'use strict';
// Help tab (extension side): resolves topics through R (rpc), follows R's help events and offers the
// commands rstudio.help.show / search / atCursor / back / forward. The page itself is an iframe in the webview.

const vscode = require('vscode');

/** "pkg::fun" -> { package, topic }; anything else -> { topic }. */
function parseTopic(text) {
  const t = String(text || '').trim();
  const m = /^([A-Za-z][\w.]*):{2,3}(.+)$/.exec(t);
  return m ? { package: m[1], topic: m[2] } : { topic: t };
}

function activate(ctx) {
  const reg = (id, fn) => ctx.context.subscriptions.push(vscode.commands.registerCommand(id, async (...a) => {
    try { return await fn(...a); } catch (err) { console.warn('[rstudio-mode] ' + id + ': ' + (err && err.message)); }
  }));
  const port = () => { try { const s = ctx.rState(); return (s && s.helpPort) || 0; } catch (_) { return 0; } };

  const config = () => ({ base: ctx.helpBase(), port: port() });
  ctx.onReady(() => ctx.post('config', config()));
  ctx.onRState(() => ctx.post('config', config()));

  /** Look a topic up in R; returns a help path or undefined (after telling the user). */
  async function resolve(spec) {
    const p = spec.package ? { topic: spec.topic, package: spec.package } : { topic: spec.topic };
    try {
      const r = await ctx.rpc('help', p);
      return r && r.path;
    } catch (err) {
      vscode.window.showWarningMessage('Help: ' + (err && err.message ? err.message : err)
        + (port() ? '' : ' (start an R console first)'));
      return undefined;
    }
  }

  function navigate(p, select) {
    if (!p) { return; }
    ctx.post('navigate', { path: p });
    if (select) { ctx.select(); }
  }

  /** arg: { path } | { topic, package? } | { package } | string (a topic) */
  async function show(arg) {
    const a = typeof arg === 'string' ? { topic: arg } : (arg || {});
    let p = a.path;
    if (!p && a.topic) { p = await resolve(a.package ? a : parseTopic(a.topic)); }
    else if (!p && a.package) { p = '/library/' + encodeURIComponent(a.package) + '/html/00Index.html'; }
    if (!p) { p = '/doc/html/index.html'; }
    navigate(p, true);
  }

  ctx.on('topics', async (m) => {
    try { return await ctx.rpc('topics', { q: String(m.q || '') }, 4000); } catch (_) { return { topics: [] }; }
  });
  ctx.on('help', async (m) => {
    const spec = m.package ? { topic: m.topic, package: m.package } : parseTopic(m.topic);
    try { return await ctx.rpc('help', spec.package ? spec : { topic: spec.topic }); } catch (err) { return { error: String(err && err.message || err) }; }
  });

  ctx.onREvent('help', (ev) => {
    if (!ev || !ev.path) { return; }
    navigate(ev.path, vscode.workspace.getConfiguration('rstudio').get('help.autoReveal', true));
  });

  reg('rstudio.help.show', show);
  reg('rstudio.help.search', async () => {
    const q = await vscode.window.showInputBox({ prompt: 'Search R help for…', placeHolder: 'topic, e.g. lm or stats::lm' });
    if (q && q.trim()) { await show({ topic: q.trim() }); }
  });
  // F1: the word under the cursor (dots/underscores included, pkg::fun -> package + topic), else the selection.
  reg('rstudio.help.atCursor', async () => {
    const ed = vscode.window.activeTextEditor;
    let text = '';
    if (ed) {
      const range = ed.document.getWordRangeAtPosition(ed.selection.active, /[\w.]+(?::{2,3}[\w.]+)?/);
      if (range) { text = ed.document.getText(range); }
      if (!text) { text = ed.document.getText(ed.selection).trim(); }
    }
    if (!text) { vscode.window.showInformationMessage('Place the cursor on a function name to get help.'); return; }
    await show({ topic: text });
  });
  reg('rstudio.help.back', () => ctx.post('back'));
  reg('rstudio.help.forward', () => ctx.post('forward'));
}

module.exports = { activate };
