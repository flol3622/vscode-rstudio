// Code generation and file sniffing for the data import dialogs. UMD: used by the webviews (window.DataIOCode)
// and by Node (tests). The code produced is what RStudio's dialogs write to the console.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); } else { root.DataIOCode = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** R string literal. */
  const q = (s) => JSON.stringify(String(s));
  const RESERVED = ['if', 'else', 'repeat', 'while', 'function', 'for', 'next', 'break', 'TRUE', 'FALSE', 'NULL',
    'Inf', 'NaN', 'NA', 'NA_integer_', 'NA_real_', 'NA_character_', 'NA_complex_', 'in'];

  function rName(name) {
    const n = String(name);
    if (/^((([A-Za-z]|[.][._A-Za-z])[._A-Za-z0-9]*)|[.])$/.test(n) && RESERVED.indexOf(n) < 0) { return n; }
    return '`' + n.replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`';
  }

  /** Variable name from a file name or URL ("my-data.csv" -> "my_data"). */
  function varName(file) {
    let b = String(file || '').replace(/[?#].*$/, '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
    b = b.replace(/[^A-Za-z0-9._]/g, '_');
    if (!b || /^[0-9]/.test(b) || /^[.][0-9]/.test(b)) { b = 'X' + b; }
    return RESERVED.indexOf(b) >= 0 ? b + '_' : b;
  }

  /** Path as R code: "~/x.csv" when under home, URLs unchanged. */
  function tilde(p, home) {
    const s = String(p || '');
    if (home && (s === home || s.indexOf(home + '/') === 0)) { return '~' + s.slice(home.length); }
    return s;
  }
  const isUrl = (s) => /^(https?|ftp):\/\//i.test(String(s || ''));
  const extOf = (f) => (/\.([A-Za-z0-9]+)$/.exec(String(f || '').replace(/[?#].*$/, '')) || [, ''])[1].toLowerCase();

  // ---- From Text (base) -------------------------------------------------------------------------
  const SEPS = { whitespace: '', comma: ',', semicolon: ';', tab: '\t' };
  const COMMENTS = ['', '#', '!', '%', '@', '/', '~'];

  /**
   * o = { header, rowNames:'auto'|'first'|'numbers', sep, dec:'period'|'comma', quote:'double'|'single'|'none',
   *       comment:'' | char, na, factors, encoding:'' | name }.  f = R expression for the file.
   * preview: use utils:: and read only 50 rows.
   */
  function baseCall(o, f, preview) {
    const sep = SEPS[o.sep] !== undefined ? SEPS[o.sep] : '';
    let fn = 'read.table';
    let d = { header: false, sep: '', quote: '"\'', dec: '.', comment: '#' };
    if (o.sep === 'comma' && o.dec !== 'comma') { fn = 'read.csv'; d = { header: true, sep: ',', quote: '"', dec: '.', comment: '' }; }
    else if (o.sep === 'semicolon' && o.dec === 'comma') { fn = 'read.csv2'; d = { header: true, sep: ';', quote: '"', dec: ',', comment: '' }; }
    else if (o.sep === 'tab' && o.dec !== 'comma') { fn = 'read.delim'; d = { header: true, sep: '\t', quote: '"', dec: '.', comment: '' }; }
    else if (o.sep === 'tab') { fn = 'read.delim2'; d = { header: true, sep: '\t', quote: '"', dec: ',', comment: '' }; }
    const args = [f];
    if (!!o.header !== d.header) { args.push('header = ' + (o.header ? 'TRUE' : 'FALSE')); }
    if (sep !== d.sep) { args.push('sep = ' + q(sep)); }
    const dec = o.dec === 'comma' ? ',' : '.';
    if (dec !== d.dec) { args.push('dec = ' + q(dec)); }
    const quote = o.quote === 'single' ? '\'' : o.quote === 'none' ? '' : '"';
    const dq = fn === 'read.table' ? (o.quote === 'double' ? '"' : null) : '"';
    if (fn === 'read.table' ? (o.quote === 'single' || o.quote === 'none' || dq !== null) : quote !== d.quote) { args.push('quote = ' + q(quote)); }
    const cm = o.comment || '';
    if (cm !== d.comment) { args.push('comment.char = ' + q(cm)); }
    if (o.rowNames === 'first') { args.push('row.names = 1'); } else if (o.rowNames === 'numbers') { args.push('row.names = NULL'); }
    if (o.na !== undefined && o.na !== 'NA' && o.na !== '') { args.push('na.strings = ' + naExpr(o.na)); }
    if (o.factors) { args.push('stringsAsFactors = TRUE'); }
    if (o.encoding) { args.push('fileEncoding = ' + q(o.encoding)); }
    if (preview) { args.push('nrows = 50'); }
    return (preview ? 'utils::' : '') + fn + '(' + args.join(', ') + ')';
  }
  /** na.strings text: "NA, -" (comma separated) -> "NA" or c("NA", "-"). */
  function naExpr(s) {
    const parts = String(s).split(',').map((x) => x.trim());
    return parts.length === 1 ? q(parts[0]) : 'c(' + parts.map(q).join(', ') + ')';
  }

  // ---- readr ---------------------------------------------------------------------------------------
  const READR_DELIMS = { comma: ',', semicolon: ';', tab: '\t', whitespace: ' ', pipe: '|', colon: ':' };
  const COL_FN = {
    character: 'col_character()', double: 'col_double()', integer: 'col_integer()', logical: 'col_logical()',
    date: 'col_date(format = "")', time: 'col_time(format = "")', datetime: 'col_datetime(format = "")',
    factor: 'col_factor()', skip: 'col_skip()', guess: 'col_guess()',
  };

  function localeExpr(l, ns) {
    if (!l) { return ''; }
    const a = [];
    if (l.dateFormat) { a.push('date_format = ' + q(l.dateFormat)); }
    if (l.timeFormat) { a.push('time_format = ' + q(l.timeFormat)); }
    if (l.decimal && l.decimal !== '.') { a.push('decimal_mark = ' + q(l.decimal)); }
    const grouping = l.grouping || (l.decimal === ',' ? '.' : '');
    if (grouping && grouping !== ',') { a.push('grouping_mark = ' + q(grouping)); }
    if (l.tz) { a.push('tz = ' + q(l.tz)); }
    if (l.encoding && l.encoding !== 'UTF-8') { a.push('encoding = ' + q(l.encoding)); }
    return a.length ? (ns || '') + 'locale(' + a.join(', ') + ')' : '';
  }

  /** o.types = [{ name, type }] in column order. */
  function colTypesExpr(types, ns) {
    const list = (types || []).filter((t) => t && t.type && t.type !== 'guess' || (t && t.type === 'guess'));
    const only = list.some((t) => t.type === 'only');
    const parts = [];
    for (const t of list) {
      let type = t.type;
      if (only) {
        if (type === 'skip') { continue; }
        if (type === 'only') { type = t.base && t.base !== 'only' && t.base !== 'skip' ? t.base : 'guess'; }
        else { continue; }
      } else if (type === 'guess') { continue; }
      parts.push(rName(t.name) + ' = ' + (ns || '') + COL_FN[type]);
    }
    if (!parts.length) { return ''; }
    return (ns || '') + (only ? 'cols_only(' : 'cols(') + parts.join(', ') + ')';
  }

  /**
   * o = { delim, quote:'default'|'single'|'none', escape:'none'|'backslash'|'double'|'both', comment:''|char,
   *       na:'' (default) | text, skip, names, trim, locale, types }.
   */
  function readrCall(o, f, preview) {
    const ns = preview ? 'readr::' : '';
    const delim = READR_DELIMS[o.delim] || ',';
    const dbl = o.escape === 'double' || o.escape === 'both';
    const bs = o.escape === 'backslash' || o.escape === 'both';
    const trim = o.trim !== false;
    let fn;
    let lead = [];
    let tail = [];
    if (o.delim === 'whitespace') {
      fn = 'read_table';
    } else if ((o.delim === 'comma' || o.delim === 'tab') && dbl) {
      fn = o.delim === 'comma' ? 'read_csv' : 'read_tsv';
      if (!trim) { tail.push('trim_ws = FALSE'); }
      if (bs) { tail.push('escape_backslash = TRUE'); }
    } else {
      fn = 'read_delim';
      lead.push('delim = ' + q(delim));
      if (!dbl) { tail.push('escape_double = FALSE'); }
      if (bs) { tail.push('escape_backslash = TRUE'); }
      if (trim) { tail.push('trim_ws = TRUE'); }
    }
    const args = [f].concat(lead);
    if (fn !== 'read_table') {
      if (o.quote === 'single') { args.push('quote = ' + q('\'')); } else if (o.quote === 'none') { args.push('quote = ' + q('')); }
    }
    for (const t of tail) { if (t.indexOf('trim_ws') < 0) { args.push(t); } }
    if (o.names === false) { args.push('col_names = FALSE'); }
    const ct = colTypesExpr(o.types, ns);
    if (ct) { args.push('col_types = ' + ct); }
    const loc = localeExpr(o.locale, ns);
    if (loc) { args.push('locale = ' + loc); }
    if (o.na) { args.push('na = ' + naExpr(o.na)); }
    if (o.comment) { args.push('comment = ' + q(o.comment)); }
    for (const t of tail) { if (t.indexOf('trim_ws') === 0) { args.push(t); } }
    if (o.skip > 0) { args.push('skip = ' + (o.skip | 0)); }
    if (preview) { args.push('n_max = 50'); }
    return ns + fn + '(' + args.join(', ') + ')';
  }

  // ---- readxl ---------------------------------------------------------------------------------------
  /** o = { sheet:'' (first), range, maxRows, skip, na, names } */
  function excelCall(o, f, preview) {
    const ns = preview ? 'readxl::' : '';
    const args = [f];
    if (o.sheet) { args.push('sheet = ' + q(o.sheet)); }
    if (o.range) { args.push('range = ' + q(o.range)); }
    if (o.maxRows > 0) { args.push('n_max = ' + (preview ? Math.min(50, o.maxRows | 0) : (o.maxRows | 0))); } else if (preview) { args.push('n_max = 50'); }
    if (o.na) { args.push('na = ' + naExpr(o.na)); }
    if (o.skip > 0) { args.push('skip = ' + (o.skip | 0)); }
    if (o.names === false) { args.push('col_names = FALSE'); }
    return ns + 'read_excel(' + args.join(', ') + ')';
  }

  // ---- haven ----------------------------------------------------------------------------------------
  const HAVEN_BY_EXT = { sav: 'read_sav', zsav: 'read_sav', por: 'read_por', dta: 'read_dta', sas7bdat: 'read_sas', xpt: 'read_xpt', sas7bcat: 'read_sas' };
  const HAVEN_BY_KIND = { spss: 'read_sav', sas: 'read_sas', stata: 'read_dta' };
  function havenFn(kind, file) { return HAVEN_BY_EXT[extOf(file)] || HAVEN_BY_KIND[kind] || 'read_sav'; }
  /** o = { fn, catalog } ; fc = R expression for the catalog file or null */
  function havenCall(o, f, preview, fc) {
    const ns = preview ? 'haven::' : '';
    const args = [f];
    if (o.fn === 'read_sas' && fc) { args.push('catalog_file = ' + fc); }
    if (preview) { args.push('n_max = 50'); }
    return ns + (o.fn || 'read_sav') + '(' + args.join(', ') + ')';
  }

  /** Lines sent to the console by Import. */
  function importLines(kind, o, file, home, catalog) {
    const v = rName(o.name || 'dataset');
    const f = isUrl(file) ? q(file) : q(tilde(file, home));
    let call;
    let lib;
    if (kind === 'base') { call = baseCall(o, f, false); }
    else if (kind === 'readr') { lib = 'readr'; call = readrCall(o, f, false); }
    else if (kind === 'excel') { lib = 'readxl'; call = excelCall(o, f, false); }
    else { lib = 'haven'; call = havenCall(o, f, false, catalog ? q(tilde(catalog, home)) : null); }
    const out = [];
    if (lib) { out.push('library(' + lib + ')'); }
    out.push(v + ' <- ' + call);
    if (kind === 'base' || o.view !== false) { out.push('View(' + v + ')'); }
    return out;
  }

  // ---- sniffing -------------------------------------------------------------------------------------
  const isNum = (t) => /^[-+]?(\d+([.,]\d*)?|[.,]\d+)([eE][-+]?\d+)?$/.test(t.trim());
  function countOutsideQuotes(line, ch) {
    let n = 0; let inq = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { inq = !inq; } else if (!inq && c === ch) { n++; }
    }
    return n;
  }
  function splitRow(line, sep) {
    if (sep === 'whitespace') { return line.trim().split(/\s+/).filter((x) => x !== ''); }
    const ch = SEPS[sep];
    const out = []; let cur = ''; let inq = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { inq = !inq; } else if (!inq && c === ch) { out.push(cur); cur = ''; } else { cur += c; }
    }
    out.push(cur);
    return out;
  }

  /** Guess separator, heading and decimal mark from the first lines of a text file. */
  function detectText(lines, ext) {
    const sample = lines.filter((l) => l.trim() !== '').slice(0, 30);
    const res = { sep: 'whitespace', header: true, dec: 'period', quote: 'double' };
    if (!sample.length) { return res; }
    const cands = [['comma', ','], ['semicolon', ';'], ['tab', '\t']];
    const pref = ext === 'csv' ? 'comma' : ext === 'tsv' || ext === 'tab' ? 'tab' : '';
    let best; let bestScore = 0;
    for (const [name, ch] of cands) {
      const counts = sample.map((l) => countOutsideQuotes(l, ch));
      const first = counts[0];
      if (!first) { continue; }
      const same = counts.filter((c) => c === first).length / counts.length;
      if (same < 0.8) { continue; }
      const score = same * 100 + first + (name === pref ? 1000 : 0);
      if (score > bestScore) { best = name; bestScore = score; }
    }
    if (best) { res.sep = best; } else if (pref) { res.sep = pref; }
    const rows = sample.slice(0, 6).map((l) => splitRow(l, res.sep));
    const first = rows[0] || [];
    res.header = !first.some((t) => isNum(t.replace(/^"|"$/g, '')));
    if (res.sep !== 'comma' && sample.some((l) => splitRow(l, res.sep).some((t) => /^[-+]?\d+,\d+$/.test(t.trim().replace(/^"|"$/g, ''))))) { res.dec = 'comma'; }
    return res;
  }

  return { q, rName, varName, tilde, isUrl, extOf, baseCall, readrCall, excelCall, havenCall, havenFn, importLines, detectText, naExpr, COMMENTS, SEPS };
});
