'use strict';
// Sends code to the R console the way RStudio does: one top-level statement at a time, each one once R is back
// at its prompt. Text that reaches the terminal while R is computing goes through the kernel's line editor,
// which holds 1024 bytes on macOS: longer code used to be truncated and mixed up.
//
// R is at its prompt when (a) readline has put the terminal in raw mode (no ICANON), and (b) the previous
// statement is known to have finished ("idle" event of the R side) or, when no event comes (comments, syntax
// errors, no bridge), some time has passed.

const { execFile } = require('child_process');
const M = require('./features/source-model');

const PIECE = 400; // bytes of one statement sent at once
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEEP_GOING = new Set(['if', 'else', 'for', 'while', 'function', 'repeat']);
function unfinished(sig, k) {
  const t = sig[k];
  if (!t) { return false; }
  if (t.type === 'op') { return true; }
  if (t.type === 'ident' && !t.quoted && KEEP_GOING.has(t.value)) { return true; }
  if (t.value === ')' && t.mate) {
    const b = sig[t.mate.si - 1];
    return !!b && ((b.type === 'ident' && ['if', 'for', 'while', 'function'].includes(b.value)) || (b.type === 'op' && b.value === '\\'));
  }
  return false;
}

/** Split R code at the line ends where the parser would be back at the prompt: [{ text, code }] (code: false = comments only). */
function splitStatements(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const toks = M.tokenize(lines.join('\n'), 0);
  const sig = toks.sig;
  const out = [];
  let from = 0;
  const cut = (to, code) => { // lines from..to inclusive
    const t = lines.slice(from, to + 1).join('\n');
    from = to + 1;
    if (t.trim()) { out.push({ text: t.replace(/^\n+/, '').replace(/\s+$/, ''), code }); }
  };
  let last = -1; // index in sig of the last code token of the current statement
  for (let k = 0; k < sig.length; k++) {
    const t = sig[k];
    if (t.type !== 'nl') { last = k; continue; }
    if (t.encl || last < 0 || unfinished(sig, last)) { continue; }
    cut(t.line, true);
    last = -1;
  }
  if (from < lines.length) { cut(lines.length - 1, last >= 0); }
  return out;
}

/** Pieces of one statement, cut at line ends. */
function pieces(text) {
  const out = [];
  let cur = '';
  for (const l of text.split('\n')) {
    if (cur && Buffer.byteLength(cur) + Buffer.byteLength(l) > PIECE) { out.push(cur); cur = l; } else { cur = cur ? cur + '\n' + l : l; }
  }
  out.push(cur);
  return out;
}

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 2000 }, (err, stdout) => resolve(err ? '' : String(stdout)));
});


function createQueue() {
  const items = [];
  let working = false;
  let idleCount = 0;
  let generation = 0; // bumped by clear(): the running loop stops
  const ttys = new WeakMap();
  const clearFns = [];

  async function ttyOf(t) {
    if (!ttys.has(t)) {
      ttys.set(t, (async () => {
        const pid = await t.processId;
        if (!pid || process.platform === 'win32') { return ''; }
        const name = (await run('/bin/ps', ['-o', 'tty=', '-p', String(pid)])).trim();
        return /^[\w/]+$/.test(name) ? '/dev/' + name : '';
      })().catch(() => ''));
    }
    return ttys.get(t);
  }
  /** true / false, or undefined when it cannot be told. */
  async function atPrompt(t) {
    const tty = await ttyOf(t);
    if (!tty) { return undefined; }
    const s = await run('/bin/stty', [process.platform === 'darwin' ? '-f' : '-F', tty, '-a']);
    const m = /(-?)\bicanon\b/.exec(s);
    return m ? m[1] === '-' : undefined;
  }
  /** Wait until R reads input. since: idle count when the last statement was sent; undefined = only check the mode. */
  async function waitReady(t, gen, since, graceMs) {
    const start = Date.now();
    let raw = 0;
    let delay = 15;
    while (gen === generation && t.exitStatus === undefined) {
      const p = await atPrompt(t);
      raw = p ? raw + 1 : 0;
      const waited = Date.now() - start;
      const finished = since === undefined || idleCount > since;
      if (p === undefined) { // no terminal information: trust the event, else a delay
        if (finished || waited > graceMs * 2) { return; }
      } else if (finished ? raw >= 1 : raw >= 3 && waited > graceMs) { return; }
      await sleep(delay);
      if (waited > 2000) { delay = 60; }
    }
  }

  async function loop() {
    if (working) { return; }
    working = true;
    try {
      while (items.length) {
        const gen = generation;
        const { terminal: t, text, code } = items[0];
        await waitReady(t, gen, undefined, 0); // R may be busy with something typed in the console
        if (gen !== generation) { continue; }
        if (t.exitStatus !== undefined) { items.shift(); continue; }
        items.shift();
        const since = idleCount;
        const ps = pieces(text);
        for (let i = 0; i < ps.length && gen === generation; i++) {
          t.sendText(ps[i], true);
          // VS Code writes 50 characters every 5 ms
          if (i < ps.length - 1) { await sleep(30 + Math.ceil(ps[i].length / 50) * 6); await waitReady(t, gen, undefined, 0); }
        }
        if (gen === generation && items.length) {
          const tail = ps[ps.length - 1].length;
          await waitReady(t, gen, since, (code ? 700 : 60) + Math.ceil(tail / 50) * 6);
        }
      }
    } finally { working = false; }
    if (items.length) { loop(); }
  }

  return {
    /** Queue code for the console; statements go out in order. */
    push(terminal, text) {
      const list = splitStatements(text);
      if (!list.length) { terminal.sendText('', true); return; }
      for (const s of list) { items.push({ terminal, text: s.text, code: s.code }); }
      loop().catch((e) => console.warn('[rstudio-mode] console queue: ' + (e && e.message)));
    },
    idle() { idleCount++; },
    /** Drop what has not been sent yet (error, interrupt, restart). */
    clear() { items.length = 0; generation++; idleCount++; clearFns.forEach((f) => { try { f(); } catch (_) { /* ignore */ } }); },
    onClear: (f) => clearFns.push(f),
    pending: () => items.length,
  };
}

module.exports = { createQueue, splitStatements, pieces };
