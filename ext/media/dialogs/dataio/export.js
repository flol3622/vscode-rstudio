// Plot export dialogs (webview side): Save Plot as Image / as PDF / Copy Plot to Clipboard.
(function () {
  'use strict';
  const K = window.DlgKit;
  const { post, h, select, row, check, debounce } = K;

  const PDF_SIZES = [
    ['device', 'Device Size', 0, 0], ['letter', 'US Letter (8.5 x 11 inches)', 8.5, 11], ['legal', 'US Legal (8.5 x 14 inches)', 8.5, 14],
    ['a4', 'A4 (8.27 x 11.69 inches)', 8.27, 11.69], ['a5', 'A5 (5.83 x 8.27 inches)', 5.83, 8.27], ['a6', 'A6 (4.13 x 5.83 inches)', 4.13, 5.83],
    ['4x6', '4 x 6 inches', 4, 6], ['5x7', '5 x 7 inches', 5, 7], ['6x8', '6 x 8 inches', 6, 8], ['custom', 'Custom', 0, 0],
  ];

  let I;
  const S = { dir: '', dirTilde: '', w: 0, h: 0, ratio: 1, maintain: true, orientation: 'portrait', size: 'device', inW: 7, inH: 7, saving: false };
  const els = {};

  K.on('init', (m) => { I = m; S.dir = m.dir; S.dirTilde = m.dirTilde; S.w = m.width; S.h = m.height; S.ratio = m.width / m.height; build(); });
  K.on('dir', (m) => { S.dir = m.dir; S.dirTilde = m.dirTilde; els.dirBtn.textContent = S.dirTilde; els.dirBtn.title = S.dir; });
  K.on('notSaved', () => { setSaving(false); });
  K.on('error', (m) => { setSaving(false); els.msg.textContent = m.message; });
  post('ready');

  const clamp = (v) => Math.max(10, Math.min(20000, Math.round(v) || 10));

  function setSaving(on) { S.saving = on; if (els.ok) { els.ok.disabled = on; } if (els.preview) { els.preview.disabled = on; } if (on) { els.msg.textContent = ''; } }

  function sizeFields() {
    els.w = h('input', { type: 'number', min: '10', max: '20000', value: S.w, oninput: () => { S.w = clamp(+els.w.value); if (S.maintain) { S.h = clamp(S.w / S.ratio); els.h.value = S.h; } previewSoon(); } });
    els.h = h('input', { type: 'number', min: '10', max: '20000', value: S.h, oninput: () => { S.h = clamp(+els.h.value); if (S.maintain) { S.w = clamp(S.h * S.ratio); els.w.value = S.w; } previewSoon(); } });
    const mt = check('Maintain aspect ratio', true, () => { S.maintain = mt.input.checked; if (S.maintain) { S.ratio = S.w / S.h; } });
    return h('div', null,
      h('div', { class: 'row' }, h('label', { class: 'lbl', text: 'Width:' }), els.w, h('span', { class: 'hint', text: 'px' })),
      h('div', { class: 'row' }, h('label', { class: 'lbl', text: 'Height:' }), els.h, h('span', { class: 'hint', text: 'px' })),
      mt.el);
  }

  function dirFile(defName) {
    els.dirBtn = h('button', { class: 'pathbtn', text: S.dirTilde, title: S.dir, onclick: () => post('chooseDir', { dir: S.dir }) });
    els.name = h('input', { type: 'text', value: defName, spellcheck: 'false' });
    return h('div', null,
      h('div', { class: 'row' }, h('label', { class: 'lbl', text: 'Directory...' }), els.dirBtn),
      h('div', { class: 'row' }, h('label', { class: 'lbl', text: 'File name:' }), els.name));
  }

  // ---- live preview image ----------------------------------------------------------------------------------
  let reload = 0;
  function previewUrl() {
    const w = S.w, hh = S.h;
    return I.base + '/plot?index=' + I.index + '&width=' + w + '&height=' + hh + '&renderer=png&token=' + I.token + '&_=' + I.upid + '.' + reload;
  }
  const previewSoon = debounce(() => updatePreview(), 400);
  function updatePreview() {
    if (!els.img) { return; }
    els.pbox.dataset.state = 'loading';
    els.img.src = previewUrl();
  }

  function previewPane() {
    els.img = h('img', { alt: 'Plot preview', onload: () => { els.pbox.dataset.state = ''; els.perr.textContent = ''; }, onerror: () => { els.pbox.dataset.state = ''; els.perr.textContent = 'Could not render the preview.'; } });
    els.perr = h('div', { class: 'err' });
    els.pbox = h('div', { class: 'preview-box' }, els.img, els.perr);
    return h('div', { class: 'col grow', style: 'gap:4px' }, h('div', { class: 'sect', text: 'Preview:' }), els.pbox);
  }

  function build() {
    const app = document.getElementById('app');
    app.textContent = '';
    els.msg = h('div', { class: 'err', style: 'padding:0 4px' });
    let left; let right = null; let okLabel = 'Save';
    if (I.kind === 'image') {
      const fmt = select(I.formats.map((f) => [f.id, f.label]), I.formats[0].id, () => {
        const f = I.formats.find((x) => x.id === fmt.value);
        els.name.value = els.name.value.replace(/\.[A-Za-z0-9]+$/, '') + '.' + f.ext;
      });
      els.fmt = fmt;
      const view = check('View plot after saving', true, () => {}); els.view = view.input;
      left = h('div', { class: 'col opts', style: 'width:280px' },
        row('Image format:', fmt), dirFile('Rplot.' + I.formats[0].ext), h('div', { style: 'height:6px' }), sizeFields(), view.el);
      right = previewPane();
    } else if (I.kind === 'clipboard') {
      okLabel = 'Copy Plot';
      left = h('div', { class: 'col opts', style: 'width:280px' }, sizeFields());
      right = previewPane();
    } else {
      left = pdfLeft();
    }
    els.ok = h('button', { class: 'default', text: okLabel, onclick: doOk });
    const footer = h('div', { class: 'footer' },
      I.kind === 'pdf' ? (els.preview = h('button', { text: 'Preview', onclick: () => { setSaving(true); post('previewPdf', pdfDims()); } })) : h('button', { text: 'Update Preview', onclick: () => { reload++; updatePreview(); } }),
      h('span', { class: 'spacer' }), els.ok, h('button', { text: 'Cancel', onclick: () => post('cancel') }));
    app.append(h('div', { class: 'dlg-main' }, left, right), els.msg, footer);
    K.keys(doOk, () => post('cancel'));
    if (right) { updatePreview(); }
  }

  function pdfDims() {
    const sz = PDF_SIZES.find((x) => x[0] === S.size);
    let w; let hh;
    if (S.size === 'device') { w = S.w; hh = S.h; }
    else {
      const iw = S.size === 'custom' ? S.inW : sz[2]; const ih = S.size === 'custom' ? S.inH : sz[3];
      w = Math.round(iw * 72); hh = Math.round(ih * 72);
      if (S.orientation === 'landscape') { [w, hh] = [hh, w]; }
    }
    return { width: Math.max(10, w), height: Math.max(10, hh) };
  }

  function pdfLeft() {
    const sizeSel = select(PDF_SIZES.map((s) => [s[0], s[1]]), 'device', () => { S.size = sizeSel.value; sync(); });
    const mkNum = (key) => { const i = h('input', { type: 'number', min: '0.5', max: '200', step: '0.01', value: String(S[key]), oninput: () => { S[key] = Math.max(0.5, +i.value || 0.5); } }); return i; };
    els.cw = mkNum('inW'); els.ch = mkNum('inH');
    els.custom = h('div', { class: 'row' }, h('label', { class: 'lbl', text: 'Custom:' }), els.cw, h('span', { class: 'hint', text: 'x' }), els.ch, h('span', { class: 'hint', text: 'in' }));
    const rb = (val, label) => h('label', { class: 'inline' }, h('input', { type: 'radio', name: 'orient', value: val, checked: val === 'portrait', onchange: () => { S.orientation = val; } }), label);
    els.orient = h('div', { class: 'inline', style: 'gap:14px' }, rb('portrait', 'Portrait'), rb('landscape', 'Landscape'));
    const view = check('View plot after saving', true, () => {}); els.view = view.input;
    function sync() {
      els.custom.style.display = S.size === 'custom' ? '' : 'none';
      for (const r of els.orient.querySelectorAll('input')) { r.disabled = S.size === 'device'; }
    }
    const el = h('div', { class: 'col opts', style: 'width:340px' },
      row('PDF Size:', sizeSel), els.custom, row('Orientation:', els.orient), h('div', { style: 'height:6px' }), dirFile('Rplot.pdf'), view.el,
      h('div', { class: 'hint', style: 'margin-top:6px', text: 'Device Size uses the size of the plots pane (' + S.w + ' x ' + S.h + ' px).' }));
    sync();
    return el;
  }

  function doOk() {
    if (S.saving) { return; }
    els.msg.textContent = '';
    if (I.kind === 'clipboard') { setSaving(true); post('copy', { width: S.w, height: S.h }); return; }
    const name = els.name.value.trim();
    if (!name) { els.msg.textContent = 'Enter a file name.'; els.name.focus(); return; }
    setSaving(true);
    if (I.kind === 'image') { post('save', { format: els.fmt.value, dir: S.dir, name, width: S.w, height: S.h, view: els.view.checked }); }
    else { post('save', Object.assign({ dir: S.dir, name, view: els.view.checked }, pdfDims())); }
  }
})();
