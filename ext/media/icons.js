// RStudio-style toolbar and file icons (16x16 inline SVG). RS_ICONS[name] -> SVG markup.
(function () {
  'use strict';
  const S = (body, vb) => '<svg class="ic" viewBox="' + (vb || '0 0 16 16') + '" width="16" height="16" aria-hidden="true">' + body + '</svg>';
  const GREEN = '#4b9a2a', BLUE = '#3f7fc0', RED = '#d24a43', YELLOW = '#f3c742', YDARK = '#c99a18', GRAY = '#6b7177', DARK = '#3d4247';
  const folderShape = (fill, stroke) => '<path d="M1.5 3.5h4.2l1.3 1.4h7.5v8.6h-13z" fill="' + fill + '" stroke="' + stroke + '"/><path d="M1.5 6h13" stroke="' + stroke + '" stroke-opacity=".5"/>';
  const page = (fill) => '<path d="M3.5 1.5h6l3 3v10h-9z" fill="' + (fill || '#fff') + '" stroke="#8a9096"/><path d="M9.5 1.5v3h3" fill="none" stroke="#8a9096"/>';
  const plusBadge = (x, y) => '<circle cx="' + x + '" cy="' + y + '" r="3.6" fill="' + GREEN + '"/><path d="M' + (x - 2) + ' ' + y + 'h4M' + x + ' ' + (y - 2) + 'v4" stroke="#fff" stroke-width="1.4"/>';
  const letterDoc = (letter, color) => page() + '<text x="8" y="12.6" font-family="Helvetica,Arial,sans-serif" font-size="7.5" font-weight="700" text-anchor="middle" fill="' + color + '">' + letter + '</text>';

  window.RS_ICONS = {
    back: S('<path d="M9.8 3.2 5 8l4.8 4.8" fill="none" stroke="' + GREEN + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
    forward: S('<path d="M6.2 3.2 11 8l-4.8 4.8" fill="none" stroke="' + GREEN + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
    up: S('<path d="M8 13V4M4 7.5 8 3.5l4 4" fill="none" stroke="' + GREEN + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'),
    home: S('<path d="M2.5 8 8 3l5.5 5" fill="none" stroke="' + DARK + '" stroke-width="1.5" stroke-linejoin="round"/><path d="M4 7.3V13h3v-3.2h2V13h3V7.3" fill="#fff" stroke="' + DARK + '" stroke-width="1.3" stroke-linejoin="round"/>'),
    refresh: S('<path d="M12.6 6.3A5 5 0 1 0 13 9.2" fill="none" stroke="' + GREEN + '" stroke-width="1.9" stroke-linecap="round"/><path d="M13.6 2.6v4.3H9.3z" fill="' + GREEN + '"/>'),
    zoom: S('<circle cx="6.8" cy="6.8" r="4.3" fill="#fff" stroke="' + BLUE + '" stroke-width="1.6"/><path d="M10 10l4 4" stroke="' + BLUE + '" stroke-width="2.2" stroke-linecap="round"/><path d="M4.7 6.8h4.2M6.8 4.7v4.2" stroke="' + BLUE + '" stroke-width="1.3"/>'),
    search: S('<circle cx="6.8" cy="6.8" r="4.1" fill="none" stroke="' + GRAY + '" stroke-width="1.5"/><path d="M9.9 9.9l3.8 3.8" stroke="' + GRAY + '" stroke-width="1.8" stroke-linecap="round"/>'),
    export: S('<rect x="2" y="4.5" width="9" height="9" rx="1" fill="#fff" stroke="' + BLUE + '" stroke-width="1.2"/><path d="M7 9l6.5-6.5M9.3 2.5h4.2v4.2" fill="none" stroke="' + BLUE + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    remove: S('<circle cx="8" cy="8" r="6" fill="' + RED + '"/><path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>'),
    close: S('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="' + GRAY + '" stroke-width="1.6" stroke-linecap="round"/>'),
    xsmall: S('<circle cx="8" cy="8" r="5.5" fill="#b9bec3"/><path d="M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>'),
    broom: S('<path d="M12.8 1.8 8.4 7.6" stroke="#8b5a2b" stroke-width="1.8" stroke-linecap="round"/><path d="M6.3 6.6l3.6 2.7-1.2 1.6-3.6-2.7z" fill="' + RED + '"/><path d="M4.6 8.4l3.8 2.9c-.8 1.7-2.3 3.1-4.6 3.5-.6-.5-.6-.5-1.1-.9.4-.5.9-1.2 1.2-1.9-.8.4-1.6.6-2.4.6-.3-.4-.3-.4-.5-.8 1.6-.7 2.9-1.9 3.6-3.4z" fill="' + YELLOW + '" stroke="' + YDARK + '" stroke-width=".7"/>'),
    save: S('<path d="M2.5 2.5h9l2 2v9h-11z" fill="' + BLUE + '"/><rect x="4.5" y="2.5" width="6" height="4" fill="#fff"/><rect x="8.3" y="3.3" width="1.4" height="2.4" fill="' + BLUE + '"/><rect x="4" y="9" width="8" height="4.5" rx=".5" fill="#e9f0f8"/>'),
    open: S(folderShape(YELLOW, YDARK) + '<path d="M3 13.5l2-6h10l-2 6z" fill="#fbe08a" stroke="' + YDARK + '"/>'),
    folder: S(folderShape(YELLOW, YDARK)),
    folderUp: S(folderShape(YELLOW, YDARK) + '<path d="M8 12.6V7.4M5.8 9.4 8 7.2l2.2 2.2" fill="none" stroke="' + GREEN + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    newFolder: S(folderShape(YELLOW, YDARK) + plusBadge(11.8, 11.6)),
    newFile: S(page() + plusBadge(11.8, 11.6)),
    upload: S('<path d="M2.5 11v2.5h11V11" fill="none" stroke="' + GRAY + '" stroke-width="1.4"/><path d="M8 11V3M4.8 6 8 2.8 11.2 6" fill="none" stroke="' + GREEN + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'),
    rename: S(page() + '<path d="M6 12.5l.4-2.2 5.3-5.3 1.8 1.8-5.3 5.3z" fill="' + YELLOW + '" stroke="' + YDARK + '" stroke-width=".8"/>'),
    gear: S('<path d="M8 1.8l1.1.2.4 1.6 1.2.6 1.5-.7 1.5 1.5-.7 1.5.5 1.2 1.6.5v2.2l-1.6.4-.5 1.2.7 1.5-1.5 1.5-1.5-.7-1.2.5-.4 1.6H6.9l-.4-1.6-1.2-.5-1.5.7-1.5-1.5.7-1.5-.5-1.2-1.6-.4V6.9l1.6-.4.5-1.2-.7-1.5 1.5-1.5 1.5.7 1.2-.5.4-1.6z" fill="' + BLUE + '"/><circle cx="8" cy="8" r="2.3" fill="#fff"/>'),
    chevronDown: S('<path d="M4.5 6.5 8 10l3.5-3.5" fill="none" stroke="' + DARK + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>', '0 0 16 16'),
    caret: '<svg class="caret" viewBox="0 0 8 8" width="8" height="8" aria-hidden="true"><path d="M1 2.5h6L4 6z" fill="#555"/></svg>',
    expand: S('<circle cx="8" cy="8" r="6" fill="' + BLUE + '"/><path d="M6.6 5v6l4.2-3z" fill="#fff"/>'),
    collapse: S('<circle cx="8" cy="8" r="6" fill="' + BLUE + '"/><path d="M5 6.6h6l-3 4.2z" fill="#fff"/>'),
    table: S('<rect x="1.5" y="2.5" width="13" height="11" fill="#fff" stroke="' + GRAY + '"/><path d="M1.5 5.5h13M1.5 8.5h13M1.5 11h13M5.8 2.5v11M10.2 2.5v11" stroke="' + GRAY + '" stroke-width=".8"/><rect x="1.5" y="2.5" width="13" height="3" fill="#cfe0f1" stroke="' + GRAY + '"/>'),
    list: S('<path d="M2 4h12M2 8h12M2 12h12" stroke="' + DARK + '" stroke-width="1.5"/>'),
    grid: S('<rect x="2" y="2.5" width="12" height="11" fill="#fff" stroke="' + DARK + '"/><path d="M2 6h12M2 9.5h12M6.5 2.5v11" stroke="' + DARK + '" stroke-width=".9"/>'),
    importData: S('<rect x="4.5" y="1.5" width="10" height="9" fill="#fff" stroke="' + GRAY + '"/><path d="M4.5 4.5h10M4.5 7.5h10M8 1.5v9M11.3 1.5v9" stroke="' + GRAY + '" stroke-width=".7"/><path d="M1.5 12.5h5.5M5 10l2.5 2.5L5 15" fill="none" stroke="' + GREEN + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    pie: S('<circle cx="8" cy="8" r="6" fill="#e3ead9" stroke="' + GREEN + '"/><path d="M8 8V2a6 6 0 0 1 5.2 3z" fill="' + GREEN + '"/>'),
    console: S('<rect x="1.5" y="2.5" width="13" height="11" rx="1" fill="#fff" stroke="' + GRAY + '"/><path d="M3.8 6l2.2 2-2.2 2" fill="none" stroke="' + BLUE + '" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 10.5h4" stroke="' + GRAY + '" stroke-width="1.3"/>'),
    toConsole: S('<rect x="1.5" y="2.5" width="13" height="11" rx="1" fill="#fff" stroke="' + GRAY + '"/><path d="M3.8 6l2.2 2-2.2 2" fill="none" stroke="' + BLUE + '" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 10.5h4" stroke="' + GRAY + '" stroke-width="1.3"/>'),
    toSource: S(page() + '<path d="M5.5 7h5M5.5 9h5M5.5 11h3.5" stroke="' + BLUE + '" stroke-width="1"/>'),
    install: S('<path d="M2.5 5.5 8 3l5.5 2.5v6L8 14l-5.5-2.5z" fill="#e6c48f" stroke="#a0773e"/><path d="M2.5 5.5 8 8l5.5-2.5M8 8v6" fill="none" stroke="#a0773e"/>' + plusBadge(12, 11.8)),
    update: S('<path d="M8 2.5a5.5 5.5 0 1 0 5.5 5.5" fill="none" stroke="' + GREEN + '" stroke-width="1.8"/><path d="M8 4.8v6M5.4 8.4 8 11l2.6-2.6" fill="none" stroke="' + GREEN + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    globe: S('<circle cx="8" cy="8" r="6" fill="#dbe9f7" stroke="' + BLUE + '"/><path d="M2 8h12M8 2c-2.2 2.2-2.2 9.8 0 12M8 2c2.2 2.2 2.2 9.8 0 12" fill="none" stroke="' + BLUE + '" stroke-width=".9"/>'),
    package: S('<path d="M2.5 5.5 8 3l5.5 2.5v6L8 14l-5.5-2.5z" fill="#e6c48f" stroke="#a0773e"/><path d="M2.5 5.5 8 8l5.5-2.5M8 8v6" fill="none" stroke="#a0773e"/>'),
    print: S('<rect x="4.5" y="2" width="7" height="4" fill="#fff" stroke="' + GRAY + '"/><rect x="1.5" y="6" width="13" height="6" rx="1" fill="#c9ced3" stroke="' + GRAY + '"/><rect x="4.5" y="9.5" width="7" height="5" fill="#fff" stroke="' + GRAY + '"/>'),
    newWindow: S('<rect x="1.5" y="3.5" width="10" height="10" fill="#fff" stroke="' + GRAY + '"/><path d="M1.5 5.5h10" stroke="' + GRAY + '"/><path d="M8 8l6-6M10 2h4v4" fill="none" stroke="' + BLUE + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'),
    stop: S('<rect x="3" y="3" width="10" height="10" rx="1.5" fill="' + RED + '"/>'),
    copy: S('<rect x="5.5" y="5.5" width="8" height="9" fill="#fff" stroke="' + GRAY + '"/><path d="M3.5 11.5h-1v-9h8v1" fill="none" stroke="' + GRAY + '"/>'),
    minimize: S('<rect x="2.5" y="9.5" width="11" height="4" fill="#fff" stroke="#7d8388"/>'),
    maximize: S('<rect x="2.5" y="2.5" width="11" height="11" fill="#fff" stroke="#7d8388"/><path d="M2.5 5h11" stroke="#7d8388" stroke-width="1.6"/>'),
    restore: S('<rect x="2.5" y="5.5" width="11" height="8" fill="#fff" stroke="#7d8388"/><path d="M2.5 7.5h11" stroke="#7d8388" stroke-width="1.6"/>'),
    rlogo: S('<ellipse cx="7.3" cy="7.2" rx="6.6" ry="4.8" fill="#a5a7ab"/><ellipse cx="7.6" cy="7.6" rx="4.6" ry="3" fill="#fff"/><path d="M5.3 4.6h5.3c2.4 0 2.6 3.2.4 3.6l2.2 4.6H10.6L8.8 8.5H7.4v4.3H5.3z" fill="#2369bc"/><path d="M7.4 6v1.3h2.4c.8 0 .8-1.3 0-1.3z" fill="#fff"/>'),
    rproj: S('<path d="M2.5 4.5 8 2l5.5 2.5v7L8 14l-5.5-2.5z" fill="#cfe0f3" stroke="' + BLUE + '"/><text x="8" y="11.4" font-family="Helvetica,Arial,sans-serif" font-size="7" font-weight="700" text-anchor="middle" fill="#2369bc">R</text>'),
    fileR: S(letterDoc('R', '#2369bc')),
    fileRmd: S(page() + '<text x="8" y="12.4" font-family="Helvetica,Arial,sans-serif" font-size="5.2" font-weight="700" text-anchor="middle" fill="#2369bc">Rmd</text>'),
    fileQmd: S(page() + '<circle cx="8" cy="9.5" r="2.8" fill="none" stroke="#447099" stroke-width="1.3"/><path d="M9.6 11.1l1.6 1.6" stroke="#447099" stroke-width="1.3"/>'),
    fileMd: S(page() + '<text x="8" y="12.3" font-family="Helvetica,Arial,sans-serif" font-size="5.4" font-weight="700" text-anchor="middle" fill="#555">MD</text>'),
    fileText: S(page() + '<path d="M5.5 7h5M5.5 9h5M5.5 11h5" stroke="#9aa0a6" stroke-width=".9"/>'),
    fileData: S(page() + '<path d="M5 7h6v5H5zM5 9.5h6M8 7v5" fill="#e3f0dc" stroke="' + GREEN + '" stroke-width=".8"/>'),
    fileImage: S(page() + '<rect x="5" y="7" width="6" height="5" fill="#dbe9f7"/><path d="M5 12l2-2.3 1.4 1.4 1.1-1 1.5 1.9z" fill="' + GREEN + '"/>'),
    filePdf: S(page() + '<rect x="4.5" y="8" width="7" height="4" fill="' + RED + '"/><text x="8" y="11.2" font-family="Helvetica,Arial,sans-serif" font-size="3.6" font-weight="700" text-anchor="middle" fill="#fff">PDF</text>'),
    fileHtml: S(page() + '<path d="M6.5 7.5 5 9.5l1.5 2M9.5 7.5l1.5 2-1.5 2" fill="none" stroke="#e06c2d" stroke-width="1.1"/>'),
    fileCode: S(page() + '<path d="M6.5 7.5 5 9.5l1.5 2M9.5 7.5l1.5 2-1.5 2" fill="none" stroke="' + BLUE + '" stroke-width="1.1"/>'),
    fileRData: S(page() + '<ellipse cx="8" cy="8.3" rx="2.8" ry="1" fill="#cfe0f3" stroke="' + BLUE + '" stroke-width=".7"/><path d="M5.2 8.3v3c0 .6 1.3 1 2.8 1s2.8-.4 2.8-1v-3" fill="#cfe0f3" stroke="' + BLUE + '" stroke-width=".7"/>'),
    file: S(page()),
    function: S('<text x="8" y="12" font-family="Georgia,serif" font-style="italic" font-size="11" text-anchor="middle" fill="' + BLUE + '">f</text>'),
    check: S('<path d="M3 8.5l3 3 7-7" fill="none" stroke="' + GREEN + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'),
    more: S('<circle cx="3.5" cy="8" r="1.3" fill="' + DARK + '"/><circle cx="8" cy="8" r="1.3" fill="' + DARK + '"/><circle cx="12.5" cy="8" r="1.3" fill="' + DARK + '"/>'),
    ellipsis: S('<rect x="1.5" y="4.5" width="13" height="7" rx="1.5" fill="#fff" stroke="#9aa0a6"/><circle cx="5" cy="8" r=".9" fill="' + DARK + '"/><circle cx="8" cy="8" r=".9" fill="' + DARK + '"/><circle cx="11" cy="8" r=".9" fill="' + DARK + '"/>'),
    filter: S('<path d="M2 3h12l-4.6 5.2v4.6l-2.8 1.4V8.2z" fill="#fff" stroke="' + GRAY + '" stroke-linejoin="round"/>'),
    publish: S('<circle cx="8" cy="8" r="6" fill="#75aadb"/><path d="M8 11.5V5M5.3 7.5 8 4.8l2.7 2.7" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    git: S('<path d="M8 1.5l6.5 6.5L8 14.5 1.5 8z" fill="#f05033"/><circle cx="8" cy="5.3" r="1.1" fill="#fff"/><circle cx="8" cy="10.7" r="1.1" fill="#fff"/><circle cx="10.6" cy="8" r="1.1" fill="#fff"/><path d="M8 5.3v5.4M8 5.3l2.6 2.7" stroke="#fff" stroke-width=".9"/>'),
  };

  /** Icon for a file name in the Files tab. */
  window.RS_FILE_ICON = function (name, isDir) {
    const I = window.RS_ICONS;
    if (isDir) { return I.folder; }
    const ext = (name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
    if (ext === 'rproj') { return I.rproj; }
    if (ext === 'r') { return I.fileR; }
    if (ext === 'rmd' || ext === 'rmarkdown') { return I.fileRmd; }
    if (ext === 'qmd') { return I.fileQmd; }
    if (ext === 'md' || ext === 'markdown') { return I.fileMd; }
    if (['csv', 'tsv', 'xls', 'xlsx', 'sav', 'dta', 'sas7bdat', 'parquet', 'feather'].includes(ext)) { return I.fileData; }
    if (['rdata', 'rda', 'rds'].includes(ext)) { return I.fileRData; }
    if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'tif', 'tiff'].includes(ext)) { return I.fileImage; }
    if (ext === 'pdf') { return I.filePdf; }
    if (ext === 'html' || ext === 'htm') { return I.fileHtml; }
    if (['js', 'ts', 'py', 'cpp', 'c', 'h', 'css', 'json', 'yml', 'yaml', 'toml', 'sh', 'sql', 'stan', 'jl'].includes(ext)) { return I.fileCode; }
    return I.fileText;
  };
})();
