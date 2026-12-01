'use strict';
// Source pane: pure structure model of R scripts, R Markdown and Quarto documents (no vscode dependency,
// unit-testable). Gives RStudio's scope tree: code sections (`# Title ----`), Markdown headers, chunks,
// named functions; plus the R tokenizer used by the code tools (free variables for Extract Function,
// symbols for Rename in Scope, roxygen parameters, comment reflow).
// Loaded by lib/features/source.js. The feature loader also loads this file: activate() is a no-op.

const KEYWORDS = new Set([
  'if', 'else', 'repeat', 'while', 'function', 'for', 'in', 'next', 'break',
  'TRUE', 'FALSE', 'NULL', 'Inf', 'NaN', 'NA', 'NA_integer_', 'NA_real_', 'NA_character_', 'NA_complex_',
]);
const OPS = ['<<-', '->>', ':::', '|>', '<-', '->', '<=', '>=', '==', '!=', '&&', '||', '::', ':=', '\\',
  '+', '-', '*', '/', '^', '<', '>', '!', '&', '|', '~', '?', ':', '=', '$', '@'];
const OPEN = { '(': ')', '[': ']', '{': '}' };
const CLOSE = { ')': '(', ']': '[', '}': '{' };
const ASSIGN = new Set(['<-', '<<-', '=', ':=']);
const R_ENGINES = new Set(['r']);

// ---------------------------------------------------------------------------------------------------
// R tokenizer
// ---------------------------------------------------------------------------------------------------

/**
 * Tokenize R code. Tokens: { type: 'nl'|'comment'|'string'|'number'|'ident'|'op'|'punct'|'unknown',
 * value, quoted (backtick names), line, col, endLine, endCol } with lines shifted by lineOffset.
 */
function tokenize(text, lineOffset) {
  const off = lineOffset || 0;
  const toks = [];
  const n = text.length;
  let i = 0;
  let line = 0;
  let col = 0;
  const advance = (to) => {
    for (; i < to; i++) {
      if (text[i] === '\n') { line++; col = 0; } else { col++; }
    }
  };
  const push = (type, start, end, extra) => {
    const sl = line;
    const sc = col;
    advance(end);
    const t = { type, value: text.slice(start, end), line: sl + off, col: sc, endLine: line + off, endCol: col };
    if (extra) { Object.assign(t, extra); }
    toks.push(t);
    return t;
  };
  while (i < n) {
    const c = text[i];
    if (c === '\n') { push('nl', i, i + 1); continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === ' ') { i++; col++; continue; }
    if (c === '#') {
      let j = text.indexOf('\n', i);
      if (j < 0) { j = n; }
      push('comment', i, j);
      continue;
    }
    if ((c === 'r' || c === 'R') && (text[i + 1] === '"' || text[i + 1] === "'")) {
      const m = /^[rR](["'])(-*)([([{])/.exec(text.slice(i, i + 200));
      if (m) {
        const close = OPEN[m[3]] + m[2] + m[1];
        let j = text.indexOf(close, i + m[0].length);
        j = j < 0 ? n : j + close.length;
        push('string', i, j);
        continue;
      }
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && text[j] !== c) { j += text[j] === '\\' ? 2 : 1; }
      j = Math.min(n, j + 1);
      if (c === '`') { push('ident', i, j, { quoted: true }); } else { push('string', i, j); }
      continue;
    }
    if ((c >= '0' && c <= '9') || (c === '.' && text[i + 1] >= '0' && text[i + 1] <= '9')) {
      const m = /^(?:0[xX][0-9a-fA-F]*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[Li]?/.exec(text.slice(i, i + 100));
      push('number', i, i + (m ? m[0].length : 1));
      continue;
    }
    if (/[A-Za-z.\u0080-￿]/.test(c)) {
      const m = /^[A-Za-z.\u0080-￿][A-Za-z0-9._\u0080-￿]*/.exec(text.slice(i, i + 500));
      push('ident', i, i + m[0].length);
      continue;
    }
    if (c === '%') {
      let j = i + 1;
      while (j < n && text[j] !== '%' && text[j] !== '\n') { j++; }
      push('op', i, text[j] === '%' ? j + 1 : j);
      continue;
    }
    if ('()[]{},;'.includes(c)) { push('punct', i, i + 1); continue; }
    const op = OPS.find((o) => text.startsWith(o, i));
    if (op) { push('op', i, i + op.length); continue; }
    push('unknown', i, i + 1);
  }
  return annotate(toks);
}

/** Bracket mates, enclosing open bracket, and indices into the list of significant (non-comment) tokens. */
function annotate(toks) {
  const stack = [];
  for (const t of toks) {
    t.encl = stack.length ? stack[stack.length - 1] : null;
    if (t.type !== 'punct') { continue; }
    if (OPEN[t.value]) {
      stack.push(t);
    } else if (CLOSE[t.value]) {
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].value === CLOSE[t.value]) {
          stack[k].mate = t;
          t.mate = stack[k];
          stack.length = k;
          break;
        }
      }
      t.encl = stack.length ? stack[stack.length - 1] : null;
    }
  }
  const sig = toks.filter((t) => t.type !== 'comment');
  sig.forEach((t, k) => { t.si = k; });
  toks.sig = sig;
  return toks;
}

const identName = (t) => (t.quoted ? t.value.slice(1, -1) : t.value);
const isOp = (t) => t && t.type === 'op';
const nextSig = (sig, k, skipNl) => { let j = k + 1; while (skipNl && sig[j] && sig[j].type === 'nl') { j++; } return sig[j]; };
const prevSig = (sig, k, skipNl) => { let j = k - 1; while (skipNl && sig[j] && sig[j].type === 'nl') { j--; } return sig[j]; };

/** True when the expression continues after token sig[k] at the end of a line. */
function continues(sig, k) {
  const t = sig[k];
  if (!t) { return false; }
  if (t.type === 'op') { return true; }
  if (t.type === 'ident' && !t.quoted && ['if', 'else', 'for', 'while', 'function', 'repeat'].includes(t.value)) { return true; }
  if (t.value === ')' && t.mate) {
    const before = prevSig(sig, t.mate.si, false);
    return !!(before && before.type === 'ident' && ['if', 'for', 'while', 'function'].includes(before.value))
      || !!(before && before.type === 'op' && before.value === '\\');
  }
  return false;
}

/** Index (in sig) of the last token of the expression starting at sig[b]. */
function exprEnd(sig, b) {
  let last = b;
  let k = b;
  while (k < sig.length) {
    const t = sig[k];
    if (t.type === 'nl') {
      if (k > b && continues(sig, last)) { k++; continue; }
      let q = k;
      while (q < sig.length && sig[q].type === 'nl') { q++; }
      const nx = sig[q];
      if (nx && nx.type === 'ident' && nx.value === 'else' && nx.encl && nx.encl.value === '{') { k = q; continue; }
      if (k === b) { k++; b++; last = k; continue; }
      break;
    }
    if (t.value === ';' || t.value === ',' || CLOSE[t.value]) {
      if (k === b) { return b; }
      break;
    }
    if (OPEN[t.value] && t.mate) { k = t.mate.si; last = k; k++; continue; }
    last = k;
    k++;
  }
  return Math.min(last, sig.length - 1);
}

// ---------------------------------------------------------------------------------------------------
// R structure: functions and code sections
// ---------------------------------------------------------------------------------------------------

/** Parameter tokens of a function definition whose parameter list is the '(' token `open`. */
function paramTokens(sig, open) {
  const out = [];
  if (!open.mate) { return out; }
  for (let k = open.si + 1; k < open.mate.si; k++) {
    const t = sig[k];
    if (t.type !== 'ident' || t.encl !== open) { continue; }
    const p = prevSig(sig, k, true);
    const nx = nextSig(sig, k, true);
    if ((p === open || (p && p.value === ',')) && nx && (nx.value === ',' || nx.value === '=' || nx === open.mate)) {
      out.push(t);
    }
  }
  return out;
}

/** Named and anonymous function definitions in R tokens. */
function findFunctions(toks, text) {
  const sig = toks.sig;
  const fns = [];
  for (let k = 0; k < sig.length; k++) {
    const t = sig[k];
    const isFn = (t.type === 'ident' && !t.quoted && t.value === 'function') || (t.type === 'op' && t.value === '\\');
    if (!isFn) { continue; }
    const open = nextSig(sig, k, true);
    if (!open || open.value !== '(' || !open.mate) { continue; }
    const close = open.mate;
    let b = close.si + 1;
    while (b < sig.length && sig[b].type === 'nl') { b++; }
    if (b >= sig.length) { continue; }
    const endTok = sig[b].value === '{' && sig[b].mate ? sig[b].mate : sig[exprEnd(sig, b)];
    let name;
    let nameTok;
    const a = prevSig(sig, k, true);
    if (a && a.type === 'op' && ASSIGN.has(a.value)) {
      const q = prevSig(sig, a.si, false);
      const namedArg = a.value === '=' && a.encl && a.encl.value === '(';
      if (q && (q.type === 'ident' || q.type === 'string') && !namedArg) {
        nameTok = q;
        name = q.type === 'string' ? q.value.slice(1, -1) : identName(q);
        // obj$method <- function(): keep the qualified name
        let r = q;
        while (true) {
          const dollar = prevSig(sig, r.si, false);
          const obj = dollar && (dollar.value === '$' || dollar.value === '@') ? prevSig(sig, dollar.si, false) : null;
          if (!obj || obj.type !== 'ident') { break; }
          name = identName(obj) + dollar.value + name;
          nameTok = obj;
          r = obj;
        }
      }
    }
    const args = sliceText(text, open, close).replace(/#[^\n]*/g, '').replace(/\s+/g, ' ').trim();
    const first = nameTok || t;
    fns.push({
      kind: 'function', name, args, anonymous: !name,
      start: first.line, startCol: first.col, end: endTok.endLine,
      keyword: t, open, close, bodyStart: sig[b], endTok, params: paramTokens(sig, open),
    });
  }
  return fns;
}

/** Text between two tokens (exclusive), using their line/col positions in `text` (relative lines). */
function sliceText(text, a, b) {
  const lines = text.split('\n');
  const base = a.lineBase || 0;
  const sl = a.endLine - base;
  const el = b.line - base;
  if (sl === el) { return (lines[sl] || '').slice(a.endCol, b.col); }
  const parts = [(lines[sl] || '').slice(a.endCol)];
  for (let l = sl + 1; l < el; l++) { parts.push(lines[l] || ''); }
  parts.push((lines[el] || '').slice(0, b.col));
  return parts.join('\n');
}

const SECTION_RE = /^(\s*)(#+)(?!')\s*(.*?)\s*[-=#]{4,}\s*$/;

/** Parse a comment as an RStudio code section ("# Title ----"); undefined when it is not one. */
function sectionOf(comment) {
  const m = SECTION_RE.exec(comment);
  if (!m) { return undefined; }
  const label = m[3].replace(/^#+\s*/, '').trim();
  return { level: m[2].length, label: label || '(Untitled)' };
}

/** Code sections in R tokens. Sections end before the next section of the same or a higher level in the
 *  same brace block, or at the end of their block / of the code (lastLine). */
function findSections(toks, lines, lastLine) {
  const secs = [];
  for (const t of toks) {
    if (t.type !== 'comment') { continue; }
    const lineText = lines[t.line];
    if (lineText === undefined || lineText.slice(0, t.col).trim() !== '') { continue; }
    const s = sectionOf(t.value);
    if (s) { secs.push({ kind: 'section', label: s.label, level: s.level, start: t.line, encl: t.encl, end: lastLine }); }
  }
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    let end = s.encl && s.encl.mate ? s.encl.mate.line - 1 : lastLine;
    for (let j = i + 1; j < secs.length; j++) {
      const o = secs[j];
      if (o.start > end) { break; }
      if (o.encl === s.encl && o.level <= s.level) { end = o.start - 1; break; }
    }
    s.end = Math.max(s.start, end);
  }
  return secs;
}

/** Functions and sections of one region of R code (a whole script, or the code of one chunk). */
function parseR(text, lineOffset, allLines, lastLine) {
  const toks = tokenize(text, lineOffset);
  for (const t of toks) { t.lineBase = lineOffset; }
  return {
    toks,
    functions: findFunctions(toks, text),
    sections: findSections(toks, allLines, lastLine),
  };
}

// ---------------------------------------------------------------------------------------------------
// R Markdown / Quarto structure: YAML, chunks, headers
// ---------------------------------------------------------------------------------------------------

/** Split a chunk header's option text at top-level commas. */
function splitOptions(s) {
  const out = [];
  let depth = 0;
  let q = null;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === '\\') { cur += s[++i] || ''; } else if (c === q) { q = null; } continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if ('([{'.includes(c)) { depth++; } else if (')]}'.includes(c)) { depth--; }
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) { out.push(cur.trim()); }
  return out;
}

const unq = (s) => s.trim().replace(/^(["'])(.*)\1$/, '$2');

function parseChunkHeader(inner) {
  // inner: text between { and }, e.g. "r setup, include=FALSE" or "r, label='x'"
  const m = /^\s*([A-Za-z0-9_.-]+)\s*,?(.*)$/.exec(inner) || ['', '', inner];
  const engine = m[1];
  const opts = splitOptions(m[2] || '');
  let label = '';
  const options = {};
  opts.forEach((o, i) => {
    const eq = /^([A-Za-z0-9_.]+)\s*=\s*([\s\S]*)$/.exec(o);
    if (eq) { options[eq[1]] = eq[2].trim(); } else if (i === 0 && o) { label = unq(o); }
  });
  if (!label && options.label) { label = unq(options.label); }
  return { engine, label, options };
}

const isFalse = (v) => /^(FALSE|F|false|no)$/.test(String(v || '').trim());

/** Chunks, plain fenced code blocks, YAML front matter, and Markdown (ATX) headers. */
function parseMarkdown(lines) {
  const chunks = [];
  const headers = [];
  let yaml = null;
  const n = lines.length;
  let i = 0;
  if (n && /^---\s*$/.test(lines[0])) {
    for (let k = 1; k < n; k++) {
      if (/^(---|\.\.\.)\s*$/.test(lines[k])) { yaml = { start: 0, end: k }; i = k + 1; break; }
    }
  }
  for (; i < n; i++) {
    const line = lines[i];
    const ch = /^(\s*)(`{3,})\s*\{([^}]*)\}\s*$/.exec(line);
    const fence = ch ? null : /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line);
    if (ch || fence) {
      const mark = ch ? ch[2] : fence[2];
      let end = n - 1;
      for (let k = i + 1; k < n; k++) {
        const c = new RegExp('^\\s*' + (mark[0] === '`' ? '`' : '~') + '{' + mark.length + ',}\\s*$');
        if (c.test(lines[k])) { end = k; break; }
      }
      if (ch) {
        const h = parseChunkHeader(ch[3]);
        // Quarto-style options at the top of the chunk: "#| label: x", "#| eval: false"
        for (let k = i + 1; k < end; k++) {
          const o = /^\s*#\|\s*([A-Za-z0-9_.-]+)\s*:\s*(.*?)\s*$/.exec(lines[k]);
          if (!o) { break; }
          if (o[1] === 'label' && !h.label) { h.label = unq(o[2]); }
          if (!(o[1] in h.options)) { h.options[o[1]] = o[2]; }
        }
        chunks.push({
          kind: 'chunk', index: chunks.length + 1, engine: h.engine, label: h.label, options: h.options,
          isR: R_ENGINES.has(h.engine.toLowerCase()), eval: !isFalse(h.options.eval),
          start: i, end, codeStart: i + 1, codeEnd: end - 1,
        });
      }
      i = end;
      continue;
    }
    const hm = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
    if (hm) {
      const label = hm[2].replace(/\s+#+$/, '').replace(/\s*\{[^}]*\}\s*$/, '').trim();
      headers.push({ kind: 'header', label: label || '(Untitled)', level: hm[1].length, start: i, end: n - 1 });
    }
  }
  for (let k = 0; k < headers.length; k++) {
    const h = headers[k];
    for (let j = k + 1; j < headers.length; j++) {
      if (headers[j].level <= h.level) { h.end = headers[j].start - 1; break; }
    }
  }
  return { chunks, headers, yaml };
}

// ---------------------------------------------------------------------------------------------------
// Document model
// ---------------------------------------------------------------------------------------------------

const isMarkdownLang = (lang) => lang === 'rmd' || lang === 'quarto' || lang === 'markdown' || lang === 'rmarkdown';

/** Build the scope tree from nodes with { start, end } (inclusive lines). */
function buildTree(nodes) {
  const sorted = nodes.slice().sort((a, b) => a.start - b.start || b.end - a.end || rank(a) - rank(b));
  const roots = [];
  const stack = [];
  for (const nd of sorted) {
    nd.children = [];
    while (stack.length && !(stack[stack.length - 1].start <= nd.start && nd.end <= stack[stack.length - 1].end)) { stack.pop(); }
    nd.parent = stack.length ? stack[stack.length - 1] : null;
    nd.depth = stack.length;
    (nd.parent ? nd.parent.children : roots).push(nd);
    stack.push(nd);
  }
  return roots;
}
const rank = (n) => ({ header: 0, chunk: 1, section: 2, function: 3 })[n.kind] || 9;

/**
 * Parse a document. lang: 'r' | 'rmd' | 'quarto' | other markdown ids.
 * Returns { lang, lines, regions: [{ start, end, toks, chunk? }], chunks, headers, sections, functions,
 *           nodes, tree, yaml }.
 */
function parseDocument(text, lang) {
  const lines = text.split(/\r?\n/);
  const last = Math.max(0, lines.length - 1);
  const model = { lang, lines, regions: [], chunks: [], headers: [], sections: [], functions: [], yaml: null };
  if (isMarkdownLang(lang)) {
    const md = parseMarkdown(lines);
    Object.assign(model, md);
    for (const c of md.chunks) {
      if (!c.isR || c.codeEnd < c.codeStart) { continue; }
      const code = lines.slice(c.codeStart, c.codeEnd + 1).join('\n');
      const r = parseR(code, c.codeStart, lines, c.codeEnd);
      model.regions.push({ start: c.codeStart, end: c.codeEnd, toks: r.toks, chunk: c });
      model.functions.push(...r.functions);
      model.sections.push(...r.sections);
    }
  } else {
    const r = parseR(lines.join('\n'), 0, lines, last);
    model.regions.push({ start: 0, end: last, toks: r.toks });
    model.functions = r.functions;
    model.sections = r.sections;
  }
  model.nodes = [].concat(model.headers, model.chunks, model.sections, model.functions.filter((f) => !f.anonymous));
  model.tree = buildTree(model.nodes);
  return model;
}

/** Display label of a scope node, as in RStudio's status bar and Jump To menu. */
function nodeLabel(nd) {
  if (!nd) { return '(Top Level)'; }
  if (nd.kind === 'function') { return nd.name + '(' + nd.args + ')'; }
  if (nd.kind === 'chunk') { return 'Chunk ' + nd.index + (nd.label ? ': ' + nd.label : ''); }
  return nd.label;
}

/** Innermost scope node containing the line (undefined at top level). */
function scopeAt(model, line) {
  let found;
  let level = model.tree;
  for (;;) {
    const nd = level.find((x) => x.start <= line && line <= x.end);
    if (!nd) { return found; }
    found = nd;
    level = nd.children;
  }
}

/** Depth-first list of scope nodes (for Jump To). */
function flatten(model) {
  const out = [];
  const walk = (arr) => { for (const nd of arr) { out.push(nd); walk(nd.children); } };
  walk(model.tree);
  return out;
}

/** Folding ranges: sections, headers, chunks. */
function foldingRanges(model) {
  const out = [];
  const seen = new Set();
  for (const nd of [].concat(model.headers, model.chunks, model.sections)) {
    let end = nd.end;
    // a section or header range never swallows the closing fence of the chunk it lives in
    if (end > nd.start && !seen.has(nd.start + ':' + end)) {
      seen.add(nd.start + ':' + end);
      out.push({ start: nd.start, end, kind: nd.kind });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

const chunkAt = (model, line) => model.chunks.find((c) => c.start <= line && line <= c.end);
const regionAt = (model, line) => model.regions.find((r) => r.start <= line && line <= r.end);

/** The innermost / outermost named-or-anonymous function containing the line. */
function functionsAt(model, line) {
  return model.functions.filter((f) => f.start <= line && line <= f.end).sort((a, b) => (a.end - a.start) - (b.end - b.start));
}

// ---------------------------------------------------------------------------------------------------
// Cmd+Enter block detection: port of vscode-R's extendSelection (MIT, REditorSupport/vscode-R), so
// "Re-run Previous" knows the exact lines the R extension sent.
// ---------------------------------------------------------------------------------------------------

function stripLineComment(line) {
  let out = '';
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q && c === '\\') { out += c; if (i + 1 < line.length) { out += line[++i]; } continue; }
    if (c === '"' || c === "'" || c === '`') { if (q === null) { q = c; } else if (q === c) { q = null; } }
    if (c === '#' && !q) { break; }
    out += c;
  }
  return out.trimEnd();
}

function endsInOperator(stripped) {
  return stripped.search(/(\(|,|\+|!|\$|\^|&|\*|-|=|:|~|\||\/|\?|<|>|%.*%)(\s*|\s*#.*)$/) >= 0 || /^\s*$/.test(stripped);
}

/** { startLine, endLine } of the code block Cmd+Enter runs from `line` (getLine(k) → text of line k). */
function extendSelection(line, getLine0, lineCount) {
  const cache = new Map();
  const getLine = (k) => { if (!cache.has(k)) { cache.set(k, stripLineComment(getLine0(k) || '')); } return cache.get(k); };
  const endsOp = (k) => endsInOperator(getLine(k));
  const isQuote = (c) => c === '"' || c === "'" || c === '`';
  const isBracket = (c, open) => (open ? c === '(' || c === '[' || c === '{' : c === ')' || c === ']' || c === '}');
  const pair = { '(': ')', '[': ']', '{': '}', ')': '(', ']': '[', '}': '{' };
  const step = (pos, fwd) => {
    const s = getLine(pos.line);
    let o;
    let eol = false;
    let eof = false;
    if (fwd) {
      if (pos.character !== s.length) { o = { line: pos.line, character: pos.character + 1 }; } else if (pos.line < lineCount - 1) { o = { line: pos.line + 1, character: -1 }; } else { eof = true; o = { line: pos.line, character: pos.character }; }
      const l = getLine(o.line);
      if (o.character === l.length && (o.line === lineCount - 1 || !endsOp(o.line))) { eol = true; }
    } else {
      if (pos.character !== -1) { o = { line: pos.line, character: pos.character - 1 }; } else if (pos.line > 0) { o = { line: pos.line - 1, character: getLine(pos.line - 1).length - 1 }; } else { eof = true; o = { line: pos.line, character: pos.character }; }
      if (o.character === -1 && (o.line <= 0 || !endsOp(o.line - 1))) { eol = true; }
    }
    return { ch: getLine(o.line)[o.character], pos: o, eol, eof };
  };
  let fwd = true;
  const pos = { 0: { line, character: 0 }, 1: { line, character: -1 } };
  const done = { 0: false, 1: false };
  const stacks = { 0: [], 1: [] };
  let bad = false;
  let quote = '';
  let guard = 0;
  while (!bad && !(done[0] && done[1]) && guard++ < 2000000) {
    const k = fwd ? 1 : 0;
    const r = step(pos[k], fwd);
    pos[k] = r.pos;
    const A = r.ch;
    if (quote === '') {
      if (isQuote(A)) { quote = A; } else if (isBracket(A, fwd)) { stacks[k].push(A); } else if (isBracket(A, !fwd)) {
        if (stacks[k].length === 0) { fwd = !fwd; stacks[fwd ? 1 : 0].push(A); done[fwd ? 1 : 0] = false; } else if (pair[A] !== stacks[k].pop()) { bad = true; }
      }
    } else if (A === quote) {
      const E = getLine(r.pos.line);
      let bs = 0;
      for (let b = r.pos.character - 1; b >= 0 && E[b] === '\\'; b--) { bs++; }
      if (bs % 2 === 0) { quote = ''; }
    }
    if (r.eol) {
      if (stacks[fwd ? 1 : 0].length === 0) { done[fwd ? 1 : 0] = true; fwd = !fwd; } else if (r.eof) { bad = true; }
    }
  }
  return bad ? { startLine: line, endLine: line } : { startLine: pos[0].line, endLine: pos[1].line };
}

// ---------------------------------------------------------------------------------------------------
// Code tools helpers
// ---------------------------------------------------------------------------------------------------

const before = (t, line, col) => t.line < line || (t.line === line && t.col < col);
const within = (t, a, b) => !before(t, a.line, a.col) && (t.endLine < b.line || (t.endLine === b.line && t.endCol <= b.col));

/** Classify an identifier token: 'member' (x$y, pkg::f), 'call', 'argname', 'param', 'assign', 'use'. */
function identRole(sig, t) {
  const p = prevSig(sig, t.si, false);
  const nx = nextSig(sig, t.si, true);
  if (p && ['$', '@', '::', ':::'].includes(p.value)) { return 'member'; }
  if (nx && (nx.value === '::' || nx.value === ':::')) { return 'member'; }
  if (t.encl && t.encl.value === '(') {
    const fnTok = prevSig(sig, t.encl.si, true);
    const isDef = fnTok && ((fnTok.type === 'ident' && fnTok.value === 'function') || fnTok.value === '\\');
    if (isDef) {
      const pp = prevSig(sig, t.si, true);
      if (pp === t.encl || (pp && pp.value === ',')) { return 'param'; }
    } else if (nx && nx.value === '=') {
      const pp = prevSig(sig, t.si, true);
      if (pp === t.encl || (pp && pp.value === ',')) { return 'argname'; }
    }
    if (fnTok && fnTok.type === 'ident' && fnTok.value === 'for' && nextSig(sig, t.si, true) && nextSig(sig, t.si, true).value === 'in') { return 'assign'; }
  }
  if (nx && nx.value === '(' && !t.quoted) { return 'call'; }
  if (nx && nx.value === '(' && t.quoted) { return 'call'; }
  if (nx && (nx.value === '<-' || nx.value === '<<-' || nx.value === ':=')) { return 'assign'; }
  if (nx && nx.value === '=' && (!t.encl || t.encl.value === '{')) { return 'assign'; }
  if (p && (p.value === '->' || p.value === '->>')) { return 'assign'; }
  return 'use';
}

/**
 * Free variables of a selection (Extract Function): symbols read before being assigned, excluding
 * function calls, member names, argument names, keywords, and names defined inside the selection.
 */
function freeVariables(toks, from, to) {
  const sig = toks.sig;
  const defined = new Set();
  const free = [];
  for (const t of sig) {
    if (t.type !== 'ident' || !within(t, from, to)) { continue; }
    const name = identName(t);
    if (!t.quoted && KEYWORDS.has(name)) { continue; }
    const role = identRole(sig, t);
    if (role === 'member' || role === 'call' || role === 'argname') { continue; }
    if (role === 'param' || role === 'assign') { defined.add(name); continue; }
    if (!defined.has(name) && !free.includes(name)) { free.push(name); }
  }
  return free;
}

/** Does the function f define `name` (parameter, or assigned in its body)? */
function definesName(sig, f, name) {
  if (f.params.some((p) => identName(p) === name)) { return true; }
  for (let k = f.close.si + 1; k <= f.endTok.si && k < sig.length; k++) {
    const t = sig[k];
    if (t.type === 'ident' && identName(t) === name && identRole(sig, t) === 'assign') { return true; }
  }
  return false;
}

/**
 * Occurrences to rename for the symbol at (line, col), RStudio "Rename in Scope": within the innermost
 * function that defines the symbol, otherwise the whole document; functions that shadow the name are
 * skipped. Returns { name, ranges: [{ line, col, endCol }] } or undefined.
 */
function renameOccurrences(model, line, col) {
  const region = regionAt(model, line);
  if (!region) { return undefined; }
  const sig = region.toks.sig;
  const target = sig.find((t) => t.type === 'ident' && t.line === line && t.col <= col && col <= t.endCol);
  if (!target) { return undefined; }
  const name = identName(target);
  if (!target.quoted && KEYWORDS.has(name)) { return undefined; }
  const fns = (f) => f.keyword && region.toks.includes(f.keyword);
  const enclosing = model.functions.filter((f) => fns(f) && f.start <= line && line <= f.end
    && f.keyword.si <= target.si && target.si <= f.endTok.si)
    .sort((a, b) => (a.endTok.si - a.keyword.si) - (b.endTok.si - b.keyword.si));
  const scopeFn = enclosing.find((f) => definesName(sig, f, name));
  const regions = scopeFn ? [region] : model.regions;
  const ranges = [];
  for (const rg of regions) {
    const s = rg.toks.sig;
    const shadows = model.functions.filter((f) => f.keyword && rg.toks.includes(f.keyword) && f !== scopeFn
      && (!scopeFn || (f.keyword.si > scopeFn.keyword.si && f.endTok.si <= scopeFn.endTok.si))
      && definesName(s, f, name));
    for (const t of s) {
      if (t.type !== 'ident' || identName(t) !== name) { continue; }
      if (scopeFn && (t.si < scopeFn.open.si || t.si > scopeFn.endTok.si)) { continue; }
      const role = identRole(s, t);
      if (role === 'member' || role === 'argname') { continue; }
      if (t !== target && shadows.some((f) => t.si >= f.open.si && t.si <= f.endTok.si)) { continue; }
      ranges.push({ line: t.line, col: t.quoted ? t.col + 1 : t.col, endCol: t.quoted ? t.endCol - 1 : t.endCol });
    }
  }
  return { name, ranges, scope: scopeFn ? scopeFn.name || 'function' : 'document' };
}

/** Roxygen skeleton lines (RStudio). */
function roxygenSkeleton(indent, params) {
  const out = [indent + "#' Title", indent + "#'"];
  for (const p of params) { out.push(indent + "#' @param " + p + ' '); }
  if (params.length) { out.push(indent + "#'"); }
  out.push(indent + "#' @returns", indent + "#' @export", indent + "#'", indent + "#' @examples");
  return out;
}

/** Existing roxygen block just above line `start`: { start, end, params[] } or undefined. */
function roxygenAbove(lines, start) {
  let k = start - 1;
  while (k >= 0 && /^\s*#'/.test(lines[k])) { k--; }
  if (k === start - 1) { return undefined; }
  const block = { start: k + 1, end: start - 1, params: [] };
  for (let i = block.start; i <= block.end; i++) {
    const m = /^\s*#'\s*@param\s+([^\s]+)/.exec(lines[i]);
    if (m) { m[1].split(',').forEach((p) => block.params.push(p.trim())); }
  }
  return block;
}

/** Reflow a block of comment lines (all with the same prefix) to `width` columns. */
function reflowComment(lines, width) {
  const m = /^(\s*)(#+'?)\s?/.exec(lines[0] || '');
  if (!m) { return lines.slice(); }
  const prefix = m[1] + m[2] + ' ';
  const avail = Math.max(10, width - prefix.length);
  const out = [];
  let para = [];
  const flush = () => {
    if (!para.length) { return; }
    const words = para.join(' ').split(/\s+/).filter(Boolean);
    let cur = '';
    for (const w of words) {
      if (cur && cur.length + 1 + w.length > avail) { out.push(prefix + cur); cur = w; } else { cur = cur ? cur + ' ' + w : w; }
    }
    if (cur) { out.push(prefix + cur); }
    para = [];
  };
  let verbatim = false;
  for (const l of lines) {
    const body = l.replace(/^\s*#+'?\s?/, '');
    if (/^\s*$/.test(body)) { flush(); out.push((m[1] + m[2]).trimEnd()); continue; }
    if (/^@/.test(body)) {
      flush();
      verbatim = /^@(examples|examplesIf|example|usage|format|section|eval|evalRd|includeRmd|code)\b/.test(body);
      if (verbatim) { out.push(prefix + body.trimEnd()); continue; }
      para.push(body.trim());
      continue;
    }
    if (verbatim || /^\s{2,}/.test(body) || /^([-*+]|\d+[.)])\s/.test(body) || /^```/.test(body)) {
      if (/^([-*+]|\d+[.)])\s/.test(body) && !verbatim) { flush(); para.push(body.trim()); continue; }
      flush();
      out.push(prefix + body.trimEnd());
      continue;
    }
    para.push(body.trim());
  }
  flush();
  return out;
}

/** Contiguous comment block around `line` sharing its prefix: { start, end } or undefined. */
function commentBlock(lines, line) {
  const m = /^(\s*)(#+'?)/.exec(lines[line] || '');
  if (!m) { return undefined; }
  const key = m[1] + m[2];
  const same = (l) => { const x = /^(\s*)(#+'?)/.exec(l || ''); return x && x[1] + x[2] === key && !sectionOf(l); };
  if (!same(lines[line])) { return undefined; }
  let s = line;
  let e = line;
  while (s > 0 && same(lines[s - 1])) { s--; }
  while (e < lines.length - 1 && same(lines[e + 1])) { e++; }
  return { start: s, end: e };
}

const SYNTACTIC = /^((([A-Za-z]|[.][._A-Za-z])[._A-Za-z0-9]*)|[.])$/;
const RESERVED = new Set([...KEYWORDS, '...']);
/** A name usable without backticks. */
const isSyntacticName = (s) => SYNTACTIC.test(s) && !RESERVED.has(s);

module.exports = {
  activate() { /* helper module of source.js */ },
  tokenize, parseDocument, parseMarkdown, parseChunkHeader, sectionOf, nodeLabel, scopeAt, flatten, foldingRanges,
  chunkAt, regionAt, functionsAt, extendSelection, freeVariables, renameOccurrences, roxygenSkeleton, roxygenAbove,
  reflowComment, commentBlock, identName, isSyntacticName, exprEnd, KEYWORDS,
};
