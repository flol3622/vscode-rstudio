// RStudio "Review Changes" window (webview panel): Changes view (file list with Staged checkboxes, commit message,
// unified diff with chunk and line staging) and History view (commit graph and list, filters, commit diff).
// Uses RSGitUI from media/tabs/git.js; every git operation runs in lib/tabs/git.js.
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const UI = window.RSGitUI;
  const { h, esc, icons } = UI;
  const RI = window.RS_ICONS || {};
  UI.css();

  const saved = Object.assign({
    view: 'changes', msg: '', amend: false, topH: 42, commitW: 40, histH: 48, context: '5', ignoreWs: false,
    show: 'unstaged', sort: { key: 'path', dir: 1 },
  }, vscode.getState() || {});
  const save = () => { try { vscode.setState(saved); } catch (_) { /* ignore */ } };

  // ---- plumbing ---------------------------------------------------------------------------------
  let seq = 0;
  const pending = {};
  function request(type, data) {
    return new Promise((resolve, reject) => {
      const reqId = ++seq;
      pending[reqId] = { resolve, reject };
      vscode.postMessage(Object.assign({}, data || {}, { type, reqId }));
    });
  }
  const fail = (e) => UI.alert('Review Changes', e && e.message ? e.message : String(e), true);
  let status = null;
  const sep = () => h('span', { class: 'tsep' });
  const spacer = () => h('span', { class: 'tspacer' });
  const pad = (n) => String(n).padStart(2, '0');
  const fmtDate = (t) => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };

  // ---- top toolbar ------------------------------------------------------------------------------
  const segChanges = h('button', { type: 'button', text: 'Changes', title: 'Review uncommitted changes' });
  const segHistory = h('button', { type: 'button', text: 'History', title: 'View history of previous commits' });
  segChanges.addEventListener('click', () => setView('changes'));
  segHistory.addEventListener('click', () => setView('history'));
  const bStage = UI.button({ icon: 'stage', label: 'Stage', title: 'Stage the selected files', onClick: () => {
    const p = table.selectedPaths();
    if (p.length) { request('stage', { paths: p }).catch(fail); }
  } });
  const bRevert = UI.button({ icon: 'revert', label: 'Revert', title: 'Revert changes to the selected files', onClick: () => {
    const p = table.selectedPaths();
    if (p.length) { request('revert', { paths: p }).catch(fail); }
  } });
  const bIgnore = UI.button({ icon: 'ignore', label: 'Ignore', title: 'Add the selected files to .gitignore', onClick: () => {
    const p = table.selectedPaths();
    if (p.length) { UI.ignoreDialog(request, p); }
  } });
  const gChanges = h('span', { class: 'rv-group' }, sep(), bStage, bRevert, bIgnore);

  const revSel = h('select', { class: 'rv-select', title: 'Show the history of this branch' });
  revSel.addEventListener('change', () => { hq.rev = revSel.value; hq.skip = 0; selSha = null; loadHistory(); });
  const bFilterFile = UI.button({ icon: 'file', label: 'Filter by File…', title: 'Show only commits that changed a file', onClick: () => pickFilter(false) });
  const bFilterDir = UI.button({ icon: 'folder', label: 'Filter by Directory…', title: 'Show only commits that changed a directory', onClick: () => pickFilter(true) });
  const chipText = h('span');
  const chipX = h('button', { type: 'button', title: 'Clear filter', html: RI.xsmall || '×' });
  const filterChip = h('span', { class: 'rv-filter', style: { display: 'none' } }, chipText, chipX);
  chipX.addEventListener('click', () => { hq.path = null; hq.skip = 0; selSha = null; paintFilter(); loadHistory(); });
  const gHistory = h('span', { class: 'rv-group' }, sep(), revSel, bFilterFile, bFilterDir, filterChip);
  const search = UI.searchBox({ placeholder: 'Search', width: 190, delay: 300, onInput: (v) => { hq.query = v; hq.skip = 0; selSha = null; loadHistory(); } });

  const bRefresh = UI.button({ icon: 'refresh', title: 'Refresh', onClick: () => refreshAll() });
  const doPull = (rebase) => UI.runOp(request, rebase ? 'Git Pull (Rebase)' : 'Git Pull', 'pull', { rebase: !!rebase }).then(afterRemoteOp);
  const doPush = () => UI.runOp(request, 'Git Push', 'push', {}).then(afterRemoteOp);
  const bPull = UI.button({ icon: 'pull', label: 'Pull', title: 'Pull Branches', onClick: () => doPull(false) });
  const bPullMore = UI.button({ title: 'Pull Options', class: 'gs-split', menu: [
    { label: 'Pull', icon: 'pull', onClick: () => doPull(false) },
    { label: 'Pull with Rebase', icon: 'pull', onClick: () => doPull(true) },
  ] });
  const bPush = UI.button({ icon: 'push', label: 'Push', title: 'Push Branch', onClick: doPush });
  const bNewBranch = UI.button({ icon: 'newBranch', title: 'New Branch', onClick: () => UI.newBranchDialog(request) });
  const bBranch = h('button', { class: 'tbtn has-label menu-btn gs-branch', type: 'button', title: 'Switch Branch' });
  bBranch.addEventListener('click', (e) => { e.stopPropagation(); UI.branchPopup(bBranch, request); });
  const tb = h('div', { class: 'toolbar rv-tb' },
    h('span', { class: 'rv-seg' }, segChanges, segHistory), gChanges, gHistory, spacer(), search.el, bRefresh, sep(),
    bPull, bPullMore, bPush, sep(), bNewBranch, bBranch);

  // ---- Changes view -----------------------------------------------------------------------------
  const table = UI.fileTable({
    onToggle: (files, stage) => request('toggle', { paths: files.map((f) => f.path), stage }).catch((e) => { fail(e); request('refresh').catch(() => {}); }),
    onOpen: (f) => { if (f.y !== 'D' && f.x !== 'D') { request('openFile', { path: f.path }).catch(fail); } },
    onSelect: (files) => { autoShow(files); loadDiff(false); updateToolbar(); },
    onContext: (e, files) => {
      const paths = files.map((f) => f.path);
      UI.showMenu(e.clientX, e.clientY, [
        { label: 'Open File', onClick: () => paths.forEach((p) => request('openFile', { path: p }).catch(fail)) },
        { separator: true },
        { label: 'Stage', icon: 'stage', onClick: () => request('stage', { paths }).catch(fail) },
        { label: 'Unstage', onClick: () => request('unstage', { paths }).catch(fail), disabled: !files.some((f) => f.staged) },
        { label: 'Revert…', icon: 'revert', onClick: () => request('revert', { paths }).catch(fail) },
        { label: 'Ignore…', icon: 'ignore', onClick: () => UI.ignoreDialog(request, paths) },
      ]);
    },
    sort: saved.sort,
    onSort: (s) => { saved.sort = s; save(); },
  });
  const filesBox = h('div', { class: 'rv-box rv-files' }, h('div', { class: 'rv-scroll' }, table.el));
  const infoEl = h('div', { class: 'rv-info' });
  const msgEl = h('textarea', { class: 'rv-msg', spellcheck: 'true', 'aria-label': 'Commit message' });
  msgEl.value = saved.msg || '';
  msgEl.addEventListener('input', () => { saved.msg = msgEl.value; save(); });
  msgEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); doCommit(); } });
  const amendEl = h('input', { type: 'checkbox' });
  amendEl.checked = !!saved.amend;
  amendEl.addEventListener('change', async () => {
    saved.amend = amendEl.checked; save();
    if (amendEl.checked && !msgEl.value.trim()) {
      try { const r = await request('lastMessage'); if (r && r.message && !msgEl.value.trim()) { msgEl.value = r.message; saved.msg = r.message; save(); } } catch (_) { /* none */ }
    }
  });
  const bCommit = h('button', { class: 'rv-btn primary', type: 'button', text: 'Commit', title: 'Commit the staged changes (Cmd+Enter)' });
  bCommit.addEventListener('click', () => doCommit());
  const commitBox = h('div', { class: 'rv-box rv-commit' }, infoEl,
    h('div', { class: 'rv-msg-label', text: 'Commit message' }), msgEl,
    h('div', { class: 'rv-commit-row' }, h('label', { title: 'Replace the last commit with this one' }, amendEl, 'Amend previous commit'), spacer(), bCommit));
  const vsplit = h('div', { class: 'rv-vsplit' });
  const top = h('div', { class: 'rv-top' }, filesBox, vsplit, commitBox);
  const hsplit = h('div', { class: 'rv-hsplit' });

  const rStaged = h('input', { type: 'radio', name: 'rv-show', value: 'staged' });
  const rUnstaged = h('input', { type: 'radio', name: 'rv-show', value: 'unstaged' });
  const setShow = (v) => { saved.show = v; save(); rStaged.checked = v === 'staged'; rUnstaged.checked = v !== 'staged'; };
  setShow(saved.show);
  rStaged.addEventListener('change', () => { setShow('staged'); loadDiff(false); });
  rUnstaged.addEventListener('change', () => { setShow('unstaged'); loadDiff(false); });
  const ctxSel = h('select', { class: 'rv-select', title: 'Lines of context around each change' },
    ...[['1', '1 line'], ['5', '5 line'], ['10', '10 line'], ['25', '25 line'], ['50', '50 line'], ['all', 'All lines']].map(([v, l]) => h('option', { value: v, text: l })));
  ctxSel.value = saved.context;
  ctxSel.addEventListener('change', () => { saved.context = ctxSel.value; save(); loadDiff(true); if (selSha) { showCommit(selSha); } });
  const wsChk = h('input', { type: 'checkbox' });
  wsChk.checked = !!saved.ignoreWs;
  wsChk.addEventListener('change', () => { saved.ignoreWs = wsChk.checked; save(); loadDiff(true); });
  const actions = h('span', { class: 'rv-group' });
  const dtb = h('div', { class: 'rv-dtb' },
    h('span', { class: 'rv-lbl', text: 'Show' }), h('label', {}, rStaged, 'Staged'), h('label', {}, rUnstaged, 'Unstaged'), sep(),
    h('span', { class: 'rv-lbl', text: 'Context' }), ctxSel, sep(), h('label', {}, wsChk, 'Ignore Whitespace'), spacer(), actions);
  const diffEl = h('div', { class: 'rv-diff', tabindex: '0' });
  const bottom = h('div', { class: 'rv-box rv-bottom' }, dtb, diffEl);
  const vChanges = h('div', { class: 'rv-view' }, top, hsplit, bottom);

  // ---- History view -----------------------------------------------------------------------------
  const hthead = h('thead');
  const htbody = h('tbody');
  const htable = h('table', { class: 'rs-table rv-ht' }, hthead, htbody);
  const hscroll = h('div', { class: 'rv-hscroll', tabindex: '0' }, htable);
  const pagerText = h('span');
  const bPrev = UI.button({ icon: 'prev', title: 'Previous commits', onClick: () => { hq.skip = Math.max(0, hq.skip - hq.limit); loadHistory(); } });
  const bNext = UI.button({ icon: 'next', title: 'Next commits', onClick: () => { hq.skip += hq.limit; loadHistory(); } });
  const pager = h('div', { class: 'rv-pager' }, pagerText, bPrev, bNext);
  const hlist = h('div', { class: 'rv-box rv-hlist' }, hscroll, pager);
  const hsplit2 = h('div', { class: 'rv-hsplit' });
  const detailEl = h('div', { class: 'rv-diff', tabindex: '0' });
  const hdetail = h('div', { class: 'rv-box rv-hdetail' }, detailEl);
  const vHistory = h('div', { class: 'rv-view' }, hlist, hsplit2, hdetail);

  document.getElementById('rv').append(tb, vChanges, vHistory);

  // ---- sizes and splitters ------------------------------------------------------------------------
  function applySizes() {
    top.style.flex = '0 0 ' + saved.topH + '%';
    commitBox.style.flex = '0 0 ' + saved.commitW + '%';
    hlist.style.flex = '0 0 ' + saved.histH + '%';
  }
  function splitter(el, axis, container, key) {
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) { return; }
      e.preventDefault();
      document.body.classList.add('rv-dragging', axis === 'h' ? 'rv-dragging-h' : 'rv-dragging-v');
      const move = (ev) => {
        const r = container.getBoundingClientRect();
        let v = axis === 'h' ? (ev.clientY - r.top) / r.height : (r.right - ev.clientX) / r.width;
        v = Math.max(0.12, Math.min(0.88, v));
        saved[key] = Math.round(v * 1000) / 10;
        applySizes();
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        document.body.classList.remove('rv-dragging', 'rv-dragging-h', 'rv-dragging-v');
        save();
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
  }
  splitter(hsplit, 'h', vChanges, 'topH');
  splitter(vsplit, 'v', top, 'commitW');
  splitter(hsplit2, 'h', vHistory, 'histH');
  hsplit.addEventListener('dblclick', () => { saved.topH = 42; applySizes(); save(); });
  vsplit.addEventListener('dblclick', () => { saved.commitW = 40; applySizes(); save(); });
  hsplit2.addEventListener('dblclick', () => { saved.histH = 48; applySizes(); save(); });
  applySizes();

  // ---- unified diff views -------------------------------------------------------------------------
  /** A diff container with RStudio's line selection (click, shift-click, cmd-click, drag) and chunk buttons. */
  function diffView(el, onChunk, onSel) {
    const v = { el, items: [], rows: [], sel: new Set(), anchor: null };
    let dragging = false;
    const rowOf = (t) => { const tr = t.closest && t.closest('tr.rv-l'); return tr ? +tr.dataset.r : -1; };
    function paint() {
      el.querySelectorAll('tr.rv-l').forEach((tr) => tr.classList.toggle('rv-sel', v.sel.has(+tr.dataset.r)));
      if (onSel) { onSel(); }
    }
    function range(a, b, add) {
      if (!add) { v.sel.clear(); }
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) { v.sel.add(i); }
    }
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button, a')) { return; }
      const r = rowOf(e.target);
      if (r < 0) { if (!e.target.closest('tr')) { v.sel.clear(); v.anchor = null; paint(); } return; }
      e.preventDefault();
      el.focus({ preventScroll: true });
      if (e.shiftKey && v.anchor != null) { range(v.anchor, r, e.metaKey || e.ctrlKey); }
      else if (e.metaKey || e.ctrlKey) { if (v.sel.has(r)) { v.sel.delete(r); } else { v.sel.add(r); } v.anchor = r; }
      else { v.sel.clear(); v.sel.add(r); v.anchor = r; dragging = true; }
      paint();
    });
    el.addEventListener('mousemove', (e) => {
      if (!dragging || !(e.buttons & 1)) { dragging = false; return; }
      const r = rowOf(e.target);
      if (r >= 0 && v.anchor != null) { range(v.anchor, r, false); paint(); }
    });
    window.addEventListener('mouseup', () => { dragging = false; });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && v.sel.size) { v.sel.clear(); paint(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        v.rows.forEach((_, i) => v.sel.add(i));
        paint();
      }
    });
    el.addEventListener('copy', (e) => {
      if (!v.sel.size) { return; }
      const text = [...v.sel].sort((a, b) => a - b).map((i) => v.rows[i]).filter((r) => r && r.t !== '\\').map((r) => r.text).join('\n');
      e.clipboardData.setData('text/plain', text + '\n');
      e.preventDefault();
    });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (b && !b.disabled) {
        const tr = b.closest('tr');
        onChunk(+tr.dataset.i, +tr.dataset.h, b.dataset.act);
        return;
      }
      const a = e.target.closest('[data-jump]');
      if (a) {
        const t = el.querySelector('#' + a.dataset.jump);
        if (t) { t.scrollIntoView({ block: 'start' }); }
      }
    });
    return v;
  }

  const fileStatus = (f) => (f.newFile ? 'A' : f.deleted ? 'D' : f.rename ? 'R' : 'M');

  /** HTML of the diff of items [{ path, untracked, tooLarge, truncated, conflict, files }]. mode: 'unstaged' | 'staged' | 'readonly' */
  function diffHtml(v, items, mode, opts) {
    const rows = [];
    const out = [];
    const many = mode === 'readonly' || items.length > 1 || items.some((it) => it.files.length > 1);
    items.forEach((it, ii) => {
      if (it.tooLarge) {
        if (many) { out.push(fileRow(ii, 0, 'A', it.path)); }
        out.push(msgRow('This file is too large to display (' + Math.round(it.tooLarge / 1024) + ' KB).'));
        return;
      }
      if (!it.files.length && mode !== 'readonly') {
        if (many) { out.push(fileRow(ii, 0, ' ', it.path)); }
        out.push(msgRow(mode === 'staged' ? 'No staged changes' : 'No unstaged changes'));
        return;
      }
      it.files.forEach((f, fi) => {
        const name = f.newPath || f.oldPath || it.path;
        if (many) { out.push(fileRow(ii, fi, fileStatus(f), (f.rename ? f.oldPath + ' → ' : '') + name)); }
        if (f.modes && f.modes.to) { out.push(msgRow('File mode changed from ' + f.modes.from + ' to ' + f.modes.to)); }
        if (f.binary) { out.push(msgRow('Binary file — no diff available.')); return; }
        if (!f.hunks.length && !f.modes) { out.push(msgRow(f.newFile ? 'Empty file' : f.rename ? 'File renamed without changes' : 'No changes')); return; }
        const locked = !!(opts && opts.ignoreWs) || f.combined || it.conflict;
        f.hunks.forEach((hk, hi) => {
          let btns = '';
          if (mode === 'unstaged') {
            btns = '<button class="rv-sbtn" data-act="stage"' + (locked ? ' disabled' : '') + '>Stage chunk</button>' +
              '<button class="rv-sbtn danger" data-act="discard"' + (locked || it.untracked ? ' disabled' : '') + '>Discard chunk</button>';
          } else if (mode === 'staged') {
            btns = '<button class="rv-sbtn" data-act="unstage"' + (locked ? ' disabled' : '') + '>Unstage chunk</button>';
          }
          out.push('<tr class="rv-hunk" data-i="' + ii + '" data-h="' + hi + '"><td colspan="3" class="rv-hcell"><span class="rv-hunk-h">' + esc(hk.header) + '</span>' + btns + '</td></tr>');
          hk.lines.forEach((L, li) => {
            const r = rows.length;
            rows.push({ ii, fi, hi, li, t: L.t, text: L.text });
            const cls = L.t === '+' ? 'rv-add' : L.t === '-' ? 'rv-del' : L.t === '\\' ? 'rv-nonl' : 'rv-ctx';
            out.push('<tr class="rv-l ' + cls + (v.sel.has(r) ? ' rv-sel' : '') + '" data-r="' + r + '"><td class="rv-no">' + (L.o != null ? L.o : '') +
              '</td><td class="rv-no">' + (L.n != null ? L.n : '') + '</td><td class="rv-code">' + (esc(L.text) || ' ') + '</td></tr>');
          });
        });
      });
      if (it.truncated) { out.push(msgRow('The diff is too large and was truncated.')); }
    });
    v.rows = rows;
    v.items = items;
    return '<table class="rv-dt"><tbody>' + out.join('') + '</tbody></table>';
    function fileRow(ii, fi, st, label) {
      return '<tr class="rv-file" id="rvf-' + ii + '-' + fi + '"><td colspan="3">' + UI.badge(st) + ' ' + esc(label) + '</td></tr>';
    }
    function msgRow(t) { return '<tr class="rv-msgrow"><td colspan="3">' + esc(t) + '</td></tr>'; }
  }

  // ---- Changes: diff of the selected files ----------------------------------------------------------
  const dv = diffView(diffEl, onChunk, updateActions);
  let diffSeq = 0;
  let diffMode = 'unstaged';
  let diffKey = '';

  function autoShow(files) {
    if (!files.length) { return; }
    if (files.every((f) => !f.unstaged)) { setShow('staged'); }
    else if (files.every((f) => !f.staged)) { setShow('unstaged'); }
  }

  async function loadDiff(keepScroll) {
    const files = table.selected();
    const my = ++diffSeq;
    if (!files.length) {
      dv.items = []; dv.rows = []; dv.sel.clear();
      diffKey = '';
      diffEl.innerHTML = '';
      updateActions();
      return;
    }
    const staged = saved.show === 'staged';
    let r;
    try {
      r = await request('diff', { paths: files.map((f) => f.path), staged, context: saved.context, ignoreWs: saved.ignoreWs });
    } catch (e) {
      if (my !== diffSeq) { return; }
      diffEl.innerHTML = '<div class="rv-empty">' + esc(e.message) + '</div>';
      return;
    }
    if (my !== diffSeq) { return; }
    const key = JSON.stringify([staged, saved.context, saved.ignoreWs, r.items.map((it) => [it.path, it.hash, it.tooLarge, it.untracked])]);
    if (keepScroll && key === diffKey) { return; } // unchanged: keep the line selection
    diffKey = key;
    const st = keepScroll ? diffEl.scrollTop : 0;
    dv.sel.clear();
    dv.anchor = null;
    diffMode = staged ? 'staged' : 'unstaged';
    diffEl.innerHTML = diffHtml(dv, r.items, diffMode, { ignoreWs: saved.ignoreWs });
    diffEl.scrollTop = st;
    updateActions();
  }

  function selectionGroups() {
    const groups = new Map();
    for (const r of dv.sel) {
      const row = dv.rows[r];
      if (!row || (row.t !== '+' && row.t !== '-')) { continue; }
      const it = dv.items[row.ii];
      if (!it || it.untracked || it.conflict || it.files.length !== 1) { continue; }
      const f = it.files[0];
      if (f.binary || f.combined) { continue; }
      const g = groups.get(row.ii) || {};
      (g[row.hi] = g[row.hi] || []).push(row.li);
      groups.set(row.ii, g);
    }
    return groups;
  }

  function actionBtn(label, title, fn, disabled, danger) {
    const b = h('button', { class: 'rv-sbtn' + (danger ? ' danger' : ''), type: 'button', text: label, title });
    if (disabled) { b.disabled = true; }
    b.addEventListener('click', fn);
    return b;
  }
  function updateActions() {
    actions.textContent = '';
    const items = dv.items;
    const paths = items.map((it) => it.path);
    const none = !paths.length;
    const groups = selectionGroups();
    const hasSel = groups.size > 0 && !saved.ignoreWs;
    if (diffMode === 'staged') {
      if (hasSel) { actions.append(actionBtn('Unstage selection', 'Unstage the selected lines', () => applySel('unstage'))); }
      else { actions.append(actionBtn('Unstage All', 'Unstage all changes of the shown files', () => fileAction('unstage', paths), none)); }
    } else if (hasSel) {
      actions.append(actionBtn('Stage selection', 'Stage the selected lines', () => applySel('stage')), ' ',
        actionBtn('Discard selection', 'Discard the selected lines', () => applySel('discard'), false, true));
    } else {
      actions.append(actionBtn('Stage All', 'Stage all changes of the shown files', () => fileAction('stage', paths), none), ' ',
        actionBtn('Discard All', 'Discard all unstaged changes of the shown files', () => fileAction('discard', paths), none, true));
    }
  }

  async function fileAction(action, paths) {
    try { await request('fileAction', { action, paths }); } catch (e) { fail(e); }
    loadDiff(true);
  }
  async function applyOne(ii, sel, action) {
    const it = dv.items[ii];
    const r = await request('applyLines', { path: it.path, staged: diffMode === 'staged', context: saved.context, hash: it.hash, action, sel, ignoreWs: saved.ignoreWs });
    if (r && r.stale) { UI.alert('Review Changes', 'The file changed on disk; the diff has been refreshed. Please try again.'); }
    return r;
  }
  async function applySel(action) {
    const groups = selectionGroups();
    try {
      for (const [ii, sel] of groups) {
        const r = await applyOne(ii, sel, action);
        if (r && (r.cancelled || r.stale)) { break; }
      }
    } catch (e) { fail(e); }
    loadDiff(true);
  }
  async function onChunk(ii, hi, act) {
    try { await applyOne(ii, { [hi]: true }, act); } catch (e) { fail(e); }
    loadDiff(true);
  }

  async function doCommit() {
    if (bCommit.disabled) { return; }
    bCommit.disabled = true;
    try {
      const r = await UI.runOp(request, 'Git Commit', 'commit', { message: msgEl.value, amend: amendEl.checked });
      if (r && r.ok) {
        msgEl.value = ''; amendEl.checked = false; saved.msg = ''; saved.amend = false; save();
        if (histLoaded) { selSha = null; loadHistory(); }
      }
    } finally {
      bCommit.disabled = false;
    }
  }

  // ---- History ------------------------------------------------------------------------------------
  const hq = { rev: null, path: null, query: '', skip: 0, limit: 100 };
  let commits = [];
  let selSha = null;
  let histLoaded = false;
  let histSeq = 0;
  let showSeq = 0;
  const hv = diffView(detailEl, () => {}, null);

  function paintFilter() {
    filterChip.style.display = hq.path ? '' : 'none';
    chipText.textContent = hq.path ? 'Filter: ' + hq.path : '';
    filterChip.title = hq.path || '';
  }
  async function pickFilter(dir) {
    try {
      const r = await request('pickFilter', { dir });
      if (!r || r.path == null) { return; }
      hq.path = r.path === '.' ? null : r.path;
      hq.skip = 0;
      selSha = null;
      paintFilter();
      loadHistory();
    } catch (e) { fail(e); }
  }
  async function loadBranches() {
    try {
      const b = await request('branches');
      const cur = hq.rev || b.current || 'HEAD';
      revSel.textContent = '';
      revSel.appendChild(h('option', { value: '(all)', text: '(all branches)' }));
      if (!b.current) { revSel.appendChild(h('option', { value: 'HEAD', text: 'HEAD (detached)' })); }
      for (const l of b.local) { revSel.appendChild(h('option', { value: l.name, text: l.name })); }
      for (const r of b.remotes) { for (const n of r.branches) { revSel.appendChild(h('option', { value: n, text: n })); } }
      revSel.value = cur;
      if (revSel.value !== cur) { revSel.value = revSel.options[1] ? revSel.options[1].value : '(all)'; }
      hq.rev = revSel.value;
    } catch (_) { /* keep */ }
  }

  const LANE = ['#3f7fc0', '#d24a43', '#4b9a2a', '#8f5ab5', '#e8862a', '#1aa3a3', '#c4469c', '#7d848b'];
  function graphSvg(g, W) {
    const X = (j) => 9 + j * 12;
    const c = (j) => LANE[j % LANE.length];
    const H = 22;
    const M = 11;
    let s = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" overflow="visible" style="overflow:visible" aria-hidden="true">';
    const T0 = -4;
    const B = H + 4;
    const line = (d, col) => { s += '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="1.6"/>'; };
    for (const j of g.pass) { line('M' + X(j) + ' ' + T0 + 'V' + B, c(j)); }
    for (const j of g.into) { line('M' + X(j) + ' ' + T0 + 'V0C' + X(j) + ' 6 ' + X(g.c) + ' 5 ' + X(g.c) + ' ' + M, c(j)); }
    if (g.top) { line('M' + X(g.c) + ' ' + T0 + 'V' + M, c(g.c)); }
    for (const k of g.out) {
      if (k === g.c) { line('M' + X(g.c) + ' ' + M + 'V' + B, c(k)); }
      else { line('M' + X(g.c) + ' ' + M + 'C' + X(g.c) + ' 17 ' + X(k) + ' 16 ' + X(k) + ' ' + H + 'V' + B, c(k)); }
    }
    s += '<circle cx="' + X(g.c) + '" cy="' + M + '" r="3.6" fill="' + c(g.c) + '" stroke="#fff" stroke-width="1.2"/></svg>';
    return s;
  }
  function refsHtml(refs) {
    return (refs || []).map((r) => '<span class="rv-ref ' + r.kind + '" title="' + esc(r.kind === 'tag' ? 'tag: ' + r.name : r.name) + '">' + esc(r.name) + '</span>').join('');
  }

  async function loadHistory() {
    const my = ++histSeq;
    let r;
    try {
      r = await request('history', { rev: hq.rev || 'HEAD', path: hq.path, query: hq.query, skip: hq.skip, limit: hq.limit });
    } catch (e) {
      if (my !== histSeq) { return; }
      htbody.innerHTML = '<tr><td colspan="5" class="rv-empty">' + esc(e.message) + '</td></tr>';
      return;
    }
    if (my !== histSeq) { return; }
    commits = r.commits || [];
    const W = r.graph ? Math.min(220, 12 * Math.max(1, ...commits.map((c) => (c.graph ? c.graph.w : 1))) + 8) : 0;
    hthead.innerHTML = '<tr>' + (r.graph ? '<th class="rv-c-graph" style="width:' + W + 'px"></th>' : '') +
      '<th>Subject</th><th style="width:150px">Author</th><th style="width:118px">Date</th><th style="width:76px">SHA</th></tr>';
    htbody.innerHTML = commits.map((c, i) => '<tr data-i="' + i + '"' + (c.sha === selSha ? ' class="selected"' : '') + '>' +
      (r.graph ? '<td class="rv-graph">' + (c.graph ? graphSvg(c.graph, W) : '') + '</td>' : '') +
      '<td title="' + esc(c.subject) + '">' + refsHtml(c.refs) + esc(c.subject) + '</td>' +
      '<td class="rv-author" title="' + esc(c.author + ' <' + c.email + '>') + '">' + esc(c.author) + '</td>' +
      '<td class="rv-date">' + esc(fmtDate(c.time)) + '</td>' +
      '<td class="rv-sha" title="' + esc(c.sha) + '">' + esc(c.sha.slice(0, 8)) + '</td></tr>').join('') ||
      '<tr><td colspan="' + (r.graph ? 5 : 4) + '" class="rv-empty" style="height:auto">' + (hq.query || hq.path ? 'No matching commits' : 'No commits yet') + '</td></tr>';
    const total = r.total || 0;
    pagerText.textContent = total ? (hq.skip + 1) + '–' + Math.min(hq.skip + commits.length, total) + ' of ' + total + ' commit' + (total === 1 ? '' : 's') : '';
    bPrev.setDisabled(hq.skip <= 0);
    bNext.setDisabled(hq.skip + hq.limit >= total);
    if (!commits.some((c) => c.sha === selSha)) {
      selSha = null;
      if (commits.length) { selectCommit(0); } else { detailEl.innerHTML = ''; hv.rows = []; hv.items = []; }
    }
  }
  function selectCommit(i) {
    const c = commits[i];
    if (!c) { return; }
    selSha = c.sha;
    htbody.querySelectorAll('tr').forEach((tr) => tr.classList.toggle('selected', +tr.dataset.i === i));
    const tr = htbody.querySelector('tr[data-i="' + i + '"]');
    if (tr) { tr.scrollIntoView({ block: 'nearest' }); }
    showCommit(c.sha);
  }
  htbody.addEventListener('mousedown', (e) => {
    const tr = e.target.closest('tr[data-i]');
    if (tr && e.button === 0) { selectCommit(+tr.dataset.i); }
  });
  hscroll.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') { return; }
    e.preventDefault();
    const cur = commits.findIndex((c) => c.sha === selSha);
    selectCommit(Math.max(0, Math.min(commits.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1))));
  });

  async function showCommit(sha) {
    const my = ++showSeq;
    let r;
    try {
      r = await request('show', { sha, context: saved.context, path: null });
    } catch (e) {
      if (my === showSeq) { detailEl.innerHTML = '<div class="rv-empty">' + esc(e.message) + '</div>'; }
      return;
    }
    if (my !== showSeq) { return; }
    hv.sel.clear();
    const parents = r.parents.map((p) => '<a class="link mono" data-sha="' + esc(p) + '">' + esc(p.slice(0, 8)) + '</a>').join(', ') || '<span class="muted">(none)</span>';
    const files = r.files.map((f, fi) => '<div class="rv-cf">' + UI.badge(fileStatus(f)) +
      '<a class="link" data-jump="rvf-0-' + fi + '">' + esc((f.rename ? f.oldPath + ' → ' : '') + (f.newPath || f.oldPath)) + '</a></div>').join('');
    const head = '<div class="rv-chead"><table>' +
      '<tr><td class="k">SHA</td><td class="v mono">' + esc(r.sha) + '</td></tr>' +
      '<tr><td class="k">Author</td><td class="v">' + esc(r.author + ' <' + r.email + '>') + '</td></tr>' +
      '<tr><td class="k">Date</td><td class="v">' + esc(new Date(r.time).toString().replace(/ \(.*\)$/, '')) + '</td></tr>' +
      '<tr><td class="k">Subject</td><td class="v">' + refsHtml(r.refs) + esc(r.subject) + '</td></tr>' +
      '<tr><td class="k">Parent</td><td class="v">' + parents + '</td></tr></table>' +
      (r.body ? '<pre class="rv-cbody">' + esc(r.body) + '</pre>' : '') +
      '<div class="rv-cfiles">' + files + '</div></div>';
    const item = { path: '', files: r.files, truncated: r.truncated };
    detailEl.innerHTML = head + diffHtml(hv, [item], 'readonly', {});
    detailEl.scrollTop = 0;
  }
  detailEl.addEventListener('click', async (e) => {
    const a = e.target.closest('a[data-sha]');
    if (!a) { return; }
    const sha = a.dataset.sha;
    const i = commits.findIndex((c) => c.sha === sha);
    if (i >= 0) { selectCommit(i); return; }
    selSha = sha;
    htbody.querySelectorAll('tr').forEach((tr) => tr.classList.remove('selected'));
    showCommit(sha);
  });

  // ---- view switching, status, refresh ---------------------------------------------------------------
  function setView(v) {
    saved.view = v === 'history' ? 'history' : 'changes';
    save();
    const hist = saved.view === 'history';
    segChanges.classList.toggle('on', !hist);
    segHistory.classList.toggle('on', hist);
    vChanges.classList.toggle('hidden', hist);
    vHistory.classList.toggle('hidden', !hist);
    gChanges.classList.toggle('hidden', hist);
    gHistory.classList.toggle('hidden', !hist);
    search.el.style.display = hist ? '' : 'none';
    if (hist && !histLoaded) {
      histLoaded = true;
      loadBranches().then(loadHistory);
    }
    (hist ? hscroll : table.el).focus();
  }

  function updateToolbar() {
    const st = status;
    const has = !!st;
    const sel = table.selectedPaths().length > 0;
    bStage.setDisabled(!has || !sel);
    bRevert.setDisabled(!has || !sel);
    bIgnore.setDisabled(!has || !sel);
    const noRemote = !st || !st.remotes || !st.remotes.length || st.detached;
    bPull.setDisabled(noRemote);
    bPullMore.setDisabled(noRemote);
    bPush.setDisabled(noRemote);
    bBranch.innerHTML = icons.branch + '<span class="tlabel">' + esc(UI.branchLabel(st) || '') + '</span>' + icons.caret;
    bBranch.title = st ? 'Current branch: ' + UI.branchLabel(st) + ' (click to switch)' : 'Switch Branch';
    segHistory.disabled = !st || st.unborn;
  }

  let reloadTimer;
  function onStatus(st) {
    const prevBranch = status ? status.branch + '|' + status.shortHead : '';
    status = st || null;
    table.set(status ? status.files : []);
    infoEl.textContent = status && status.info ? status.info : '';
    updateToolbar();
    if (!status) {
      diffEl.innerHTML = '<div class="rv-empty">This folder is no longer a Git repository.</div>';
      return;
    }
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      if (saved.view === 'changes') { loadDiff(true); }
      const nowBranch = status.branch + '|' + status.shortHead;
      if (histLoaded && nowBranch !== prevBranch) { loadBranches().then(() => { hq.skip = 0; loadHistory(); }); }
    }, 80);
  }

  async function refreshAll() {
    try {
      const r = await request('refresh');
      if (r) { onStatus(r.status); }
    } catch (e) { fail(e); }
    if (saved.view === 'history') { await loadBranches(); loadHistory(); } else { loadDiff(true); }
  }
  function afterRemoteOp() {
    if (histLoaded) { loadBranches().then(loadHistory); }
  }

  function applyFocus(f) {
    f = f || {};
    if (f.filter) { hq.path = f.filter; hq.skip = 0; selSha = null; paintFilter(); if (histLoaded) { loadHistory(); } }
    const view = f.view || saved.view || 'changes';
    setView(view);
    if (view === 'changes') {
      if (f.paths && f.paths.length) { table.select(f.paths); }
      else if (!table.selected().length) {
        const first = table.files()[0];
        if (first) { table.select([first.path]); }
      }
      table.focus();
    }
  }

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || typeof m !== 'object') { return; }
    switch (m.type) {
      case '__reply': {
        const p = pending[m.reqId];
        if (p) { delete pending[m.reqId]; if (m.error) { p.reject(new Error(m.error)); } else { p.resolve(m.result); } }
        break;
      }
      case 'init': onStatus(m.status); applyFocus(m.focus); break;
      case 'status': onStatus(m.status); break;
      case 'focus': applyFocus(m); break;
      case 'opOutput': UI.onOpOutput(m); break;
      default: break;
    }
  });

  paintFilter();
  updateToolbar();
  setView(saved.view);
  vscode.postMessage({ type: 'ready' });
})();
