// RStudio's Global Options and Project Options pages (declarative). Each item id is an option of
// lib/features/options-global.js / options-project.js; the extension sends values for them and writes them back.
// Item: { type, id, label, tooltip, options:[[value,label]] | from:'metaKey', enabledIf, visibleIf, indent, ... }
// enabledIf / visibleIf: 'id' (truthy), '!id' (falsy) or ['id', value1, value2...] (one of the values).
(function () {
  'use strict';
  const SVG = (body) => '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">' + body + '</svg>';
  // RStudio's category icons (Modern theme), redrawn as inline SVG.
  const ICONS = {
    general: SVG('<circle cx="12" cy="12" r="10" fill="#4a86c5"/><circle cx="12" cy="12" r="10" fill="none" stroke="#2f6aa5"/>' +
      '<text x="12" y="16.6" font-family="Helvetica,Arial,sans-serif" font-size="13" font-weight="700" text-anchor="middle" fill="#fff">R</text>'),
    code: SVG('<path d="M5.5 2.5h9l4 4v15h-13z" fill="#fff" stroke="#7b8590"/><path d="M14.5 2.5v4h4" fill="#e9edf1" stroke="#7b8590"/>' +
      '<path d="M10 11l-2.6 2.6L10 16.2M14 11l2.6 2.6L14 16.2" fill="none" stroke="#3f7fc0" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    console: SVG('<rect x="2.5" y="4.5" width="19" height="15" rx="1.5" fill="#fff" stroke="#6b7177"/><rect x="2.5" y="4.5" width="19" height="3.2" rx="1.5" fill="#d6dde4" stroke="#6b7177"/>' +
      '<path d="M5.5 11l3 2.2-3 2.2" fill="none" stroke="#3f7fc0" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 16h5" stroke="#6b7177" stroke-width="1.4"/>'),
    appearance: SVG('<path d="M12 2.8c-5.2 0-9.3 3.8-9.3 8.6 0 4.5 3.7 8.1 8.3 8.1 1.4 0 1.9-.9 1.4-2-.6-1.2.1-2.3 1.5-2.3h2.6c2.6 0 4.8-1.9 4.8-4.6 0-4.3-4.1-7.8-9.3-7.8z" fill="#f2dfb7" stroke="#b08a4a"/>' +
      '<circle cx="7.4" cy="10.4" r="1.6" fill="#d24a43"/><circle cx="10.6" cy="6.8" r="1.6" fill="#f3c742"/><circle cx="15" cy="6.9" r="1.6" fill="#4b9a2a"/><circle cx="17.6" cy="10.2" r="1.5" fill="#3f7fc0"/>'),
    paneLayout: SVG('<rect x="2.5" y="3.5" width="19" height="17" rx="1" fill="#fff" stroke="#6b7177"/><path d="M12 3.5v17M2.5 12h19" stroke="#6b7177"/>' +
      '<rect x="3.5" y="4.5" width="7.5" height="6.5" fill="#cfe0f1"/><rect x="13" y="4.5" width="7.5" height="6.5" fill="#e3e8ed"/><rect x="3.5" y="13" width="7.5" height="6.5" fill="#e3e8ed"/><rect x="13" y="13" width="7.5" height="6.5" fill="#e3e8ed"/>'),
    packages: SVG('<path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4z" fill="#e2b46a" stroke="#9a6a24"/><path d="M3.5 7.5 12 11.5l8.5-4M12 11.5v9" fill="none" stroke="#9a6a24"/>' +
      '<path d="M7.7 5.5l8.5 4v3" fill="none" stroke="#f6e1b5" stroke-width="1.6"/>'),
    rmarkdown: SVG('<path d="M5.5 2.5h9l4 4v15h-13z" fill="#fff" stroke="#7b8590"/><path d="M14.5 2.5v4h4" fill="#e9edf1" stroke="#7b8590"/>' +
      '<circle cx="12" cy="14" r="4.6" fill="#4a86c5"/><text x="12" y="16.8" font-family="Helvetica,Arial,sans-serif" font-size="7.6" font-weight="700" text-anchor="middle" fill="#fff">R</text>'),
    python: SVG('<path d="M11.8 2.5c-4.4 0-4.2 1.9-4.2 1.9v2.2h4.3v.7H6S3 7 3 11.5s2.6 4.4 2.6 4.4h1.6v-2.2s-.1-2.6 2.6-2.6h4.3s2.5 0 2.5-2.4V4.9s.4-2.4-4.8-2.4z" fill="#3a74a8"/>' +
      '<circle cx="9.4" cy="4.6" r=".85" fill="#fff"/><path d="M12.2 21.5c4.4 0 4.2-1.9 4.2-1.9v-2.2h-4.3v-.7H18s3 .3 3-4.2-2.6-4.4-2.6-4.4h-1.6v2.2s.1 2.6-2.6 2.6H9.9s-2.5 0-2.5 2.4v3.8s-.4 2.4 4.8 2.4z" fill="#f0c43a"/><circle cx="14.6" cy="19.4" r=".85" fill="#fff"/>'),
    sweave: SVG('<path d="M5.5 2.5h9l4 4v15h-13z" fill="#fff" stroke="#7b8590"/><path d="M14.5 2.5v4h4" fill="#e9edf1" stroke="#7b8590"/>' +
      '<text x="12" y="17" font-family="Times New Roman,serif" font-size="8.2" font-style="italic" font-weight="700" text-anchor="middle" fill="#2e7d32">TeX</text>'),
    spelling: SVG('<text x="2.4" y="12" font-family="Helvetica,Arial,sans-serif" font-size="8.6" font-weight="700" fill="#3d4247">ABC</text>' +
      '<path d="M7 16.5l3.3 3.3 7.2-8.2" fill="none" stroke="#4b9a2a" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>'),
    git: SVG('<rect x="3.2" y="3.2" width="17.6" height="17.6" rx="2.6" transform="rotate(45 12 12)" fill="#e8553f"/>' +
      '<path d="M9.3 7.6l3.3 3.3M12.6 10.9v5.2M12.6 10.9l3 3" stroke="#fff" stroke-width="1.5"/><circle cx="12.6" cy="10.9" r="1.4" fill="#fff"/><circle cx="12.6" cy="16.3" r="1.4" fill="#fff"/><circle cx="15.7" cy="14" r="1.4" fill="#fff"/>'),
    terminal: SVG('<rect x="2.5" y="4" width="19" height="16" rx="1.6" fill="#2f3337" stroke="#1d2023"/>' +
      '<path d="M6 9l3.2 2.8L6 14.6" fill="none" stroke="#e8eaed" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 15.5h6" stroke="#e8eaed" stroke-width="1.6" stroke-linecap="round"/>'),
    accessibility: SVG('<circle cx="12" cy="12" r="10" fill="#3f7fc0"/><circle cx="12" cy="6.7" r="1.7" fill="#fff"/>' +
      '<path d="M6.5 9.6l5.5 1.2 5.5-1.2M12 10.8v3.4l-2.4 4.6M12 14.2l2.4 4.6" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'),
    claude: SVG('<g transform="translate(12 12)" fill="#d97757">' +
      [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((a, i) => '<rect x="-1.05" y="-10" width="2.1" height="' + (i % 2 ? 7.4 : 9.2) + '" rx="1.05" transform="rotate(' + a + ')"/>').join('') + '</g>'),
    build: SVG('<path d="M14.6 3.3a5 5 0 0 0-5.3 6.6l-6.1 6.1a1.8 1.8 0 0 0 2.6 2.6l6.1-6.1a5 5 0 0 0 6.6-5.3l-2.9 2.9-2.6-.7-.7-2.6z" fill="#8a9096" stroke="#5c6166" stroke-linejoin="round"/>'),
  };

  const YES_NO_DEFAULT = [['Default', '(Default)'], ['Yes', 'Yes'], ['No', 'No']];
  const FONT_SIZES = [7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 36].map((n) => [n, String(n)]);
  const IDLE_MS = [500, 1000, 1500, 2000, 3000, 4000, 5000, 10000].map((n) => [n, n + 'ms']);

  const GLOBAL = [
    { id: 'general', label: 'General', icon: 'general', tabs: [
      { label: 'Basic', items: [
        { type: 'section', label: 'R Sessions' },
        { type: 'path', id: 'general.rPath', label: 'R version:', pick: 'rpath', button: 'Change…', showMeta: 'rVersionLabel',
          tooltip: 'The R used for the console and for background R processes (R extension settings r.consolePath and r.executablePath). Takes effect when R restarts.' },
        { type: 'path', id: 'general.defaultWd', label: 'Default working directory (when not in a project):', pick: 'folder', button: 'Browse…', tilde: true,
          tooltip: 'Working directory of new R sessions when no folder is open in the window.' },
        { type: 'check', id: 'general.restoreLastProject', label: 'Restore most recently opened project at startup', tooltip: 'Reopens the last window(s) and folder at startup (window.restoreWindows).' },
        { type: 'section', label: 'Workspace' },
        { type: 'check', id: 'general.restoreRData', label: 'Restore .RData into workspace at startup', tooltip: 'Takes effect the next time R starts (r.consoleArgs: --no-restore-data when unchecked).' },
        { type: 'select', id: 'general.saveWorkspace', label: 'Save workspace to .RData on exit:', options: [['ask', 'Ask'], ['always', 'Always'], ['never', 'Never']],
          tooltip: 'Takes effect the next time R starts. Ask: R asks “Save workspace image?” when you quit with q(); closing or restarting the console never saves (r.consoleArgs: --save / --no-save / none).' },
        { type: 'section', label: 'History' },
        { type: 'check', id: 'general.alwaysSaveHistory', label: 'Always save history (even when not saving .RData)', tooltip: 'R writes the console history (.Rhistory in the starting directory, or R_HISTFILE) when it exits.' },
        { type: 'section', label: 'Other' },
        { type: 'check', id: 'general.notifyUpdates', label: 'Automatically notify me of updates', tooltip: 'VS Code update checks (update.mode). Takes effect after a restart.' },
      ] },
      { label: 'Advanced', items: [
        { type: 'section', label: 'Other' },
        { type: 'check', id: 'general.fullPathInTitle', label: 'Show full path to project in window title', tooltip: 'window.title uses ${rootPath} instead of ${rootName}.' },
      ] },
    ] },
    { id: 'code', label: 'Code', icon: 'code', tabs: [
      { label: 'Editing', items: [
        { type: 'section', label: 'General' },
        { type: 'check', id: 'code.insertMatching', label: 'Insert matching parens/quotes' },
        { type: 'check', id: 'code.nativePipe', label: 'Use native pipe operator, |> (requires R 4.1+)', tooltip: 'Insert Pipe Operator (⇧⌘M) inserts |> instead of %>%.' },
        { type: 'check', id: 'code.reindentOnPaste', label: 'Auto-indent code after paste', tooltip: 'Formats the pasted lines (editor.formatOnPaste, with the R formatter).' },
        { type: 'check', id: 'code.insertSpaces', label: 'Insert spaces for Tab' },
        { type: 'number', id: 'code.tabWidth', label: 'Tab width', min: 1, max: 16, indent: 1 },
        { type: 'check', id: 'code.detectIndent', label: 'Auto-detect code indentation' },
        { type: 'check', id: 'code.softWrapR', label: 'Soft-wrap R source files' },
        { type: 'select', id: 'code.surround', label: 'Surround selection on text insertion:', options: [['languageDefined', 'Quotes & Brackets'], ['quotes', 'Quotes'], ['never', 'Never']] },
        { type: 'section', label: 'Snippets' },
        { type: 'row', items: [
          { type: 'check', id: 'code.snippets', label: 'Enable code snippets' },
          { type: 'button', label: 'Edit Snippets…', command: 'workbench.action.openSnippets' },
        ] },
        { type: 'section', label: 'Keyboard Shortcuts' },
        { type: 'button', label: 'Modify Keyboard Shortcuts…', command: 'workbench.action.openGlobalKeybindings' },
      ] },
      { label: 'Display', items: [
        { type: 'section', label: 'General' },
        { type: 'check', id: 'code.highlightWord', label: 'Highlight selected word' },
        { type: 'check', id: 'code.highlightLine', label: 'Highlight selected line' },
        { type: 'check', id: 'code.lineNumbers', label: 'Show line numbers' },
        { type: 'check', id: 'code.relativeLineNumbers', label: 'Relative line numbers', indent: 1, enabledIf: 'code.lineNumbers' },
        { type: 'row', items: [
          { type: 'check', id: 'code.showMargin', label: 'Show margin' },
          { type: 'number', id: 'code.marginColumn', label: 'Margin column', min: 1, max: 500, enabledIf: 'code.showMargin' },
        ] },
        { type: 'check', id: 'code.showInvisibles', label: 'Show whitespace characters' },
        { type: 'select', id: 'code.indentGuides', label: 'Indentation guides:', options: [['none', 'None'], ['gray', 'Gray lines']] },
        { type: 'check', id: 'code.blinkingCursor', label: 'Blinking cursor' },
        { type: 'check', id: 'code.scrollPastEnd', label: 'Allow scroll past end of document' },
        { type: 'check', id: 'code.dragDrop', label: 'Allow drag and drop of text' },
        { type: 'check', id: 'code.colorPreview', label: 'Enable preview of named and hexadecimal colors' },
        { type: 'check', id: 'code.rainbowParens', label: 'Use rainbow parentheses' },
      ] },
      { label: 'Saving', items: [
        { type: 'section', label: 'General' },
        { type: 'check', id: 'code.ensureNewline', label: 'Ensure that source files end with newline' },
        { type: 'check', id: 'code.stripWhitespace', label: 'Strip trailing horizontal whitespace when saving' },
        { type: 'check', id: 'code.restoreCursor', label: 'Restore last cursor position when opening file' },
        { type: 'section', label: 'Serialization' },
        { type: 'select', id: 'code.lineEnding', label: 'Line ending conversion:', options: [['native', 'Platform Native'], ['posix', 'Posix (LF)'], ['windows', 'Windows (CR/LF)']],
          tooltip: 'Line endings of new files. Existing files keep theirs.' },
        { type: 'select', id: 'code.encoding', label: 'Default text encoding:', from: 'encodings' },
        { type: 'section', label: 'Auto-save' },
        { type: 'check', id: 'code.autoSaveBlur', label: 'Automatically save when editor loses focus', enabledIf: ['code.autoSaveIdle', 'backup', 'none'],
          tooltip: 'VS Code saves either when the editor loses focus or after an idle period: “Save and write changes” wins.' },
        { type: 'select', id: 'code.autoSaveIdle', label: 'When editor is idle:', options: [['backup', 'Backup unsaved changes'], ['commit', 'Save and write changes'], ['none', 'Do nothing']],
          tooltip: 'Backup: unsaved changes survive closing the window (hot exit). Save: files are written after the idle period.' },
        { type: 'select', id: 'code.autoSaveDelay', label: 'Idle period:', options: IDLE_MS, enabledIf: ['code.autoSaveIdle', 'commit'] },
      ] },
      { label: 'Completion', items: [
        { type: 'section', label: 'R and C/C++' },
        { type: 'select', id: 'code.completions', label: 'Show code completions:', options: [['auto', 'Automatically'], ['triggered', 'When Triggered ($, ::)'], ['manual', 'Manually (⌃Space)']] },
        { type: 'check', id: 'code.paramHints', label: 'Show help tooltip after function completions' },
        { type: 'check', id: 'code.tabCompletion', label: 'Use tab for autocompletions' },
        { type: 'section', label: 'Completion Delay' },
        { type: 'number', id: 'code.completionDelay', label: 'Show completions after keyboard idle (ms):', min: 0, max: 5000, enabledIf: ['code.completions', 'auto'] },
      ] },
      { label: 'Diagnostics', items: [
        { type: 'section', label: 'R Diagnostics' },
        { type: 'check', id: 'code.diagnosticsR', label: 'Show diagnostics for R', tooltip: 'Problems reported by the R language server (lintr). Takes effect when the language server restarts.' },
        { type: 'note', text: 'Which problems are reported is set by a .lintr file in the project (lintr::use_lintr()).' },
      ] },
    ] },
    { id: 'console', label: 'Console', icon: 'console', tabs: [
      { label: null, items: [
        { type: 'section', label: 'Display' },
        { type: 'number', id: 'console.scrollback', label: 'Limit visible console output (lines):', min: 100, max: 1000000, width: 80 },
        { type: 'section', label: 'Other' },
        { type: 'check', id: 'console.focusAfterRun', label: 'Move focus to console after executing code from source' },
      ] },
    ] },
    { id: 'appearance', label: 'Appearance', icon: 'appearance', tabs: [
      { label: null, items: [
        { type: 'select', id: 'appearance.zoom', label: 'Zoom:', from: 'zooms', width: 110 },
        { type: 'select', id: 'appearance.font', label: 'Editor font:', from: 'fonts', width: 200 },
        { type: 'select', id: 'appearance.fontSize', label: 'Editor font size:', options: FONT_SIZES, width: 70, tooltip: 'Points; also used by the console.' },
        { type: 'select', id: 'appearance.helpFontSize', label: 'Help panel font size:', options: FONT_SIZES, width: 70 },
        { type: 'theme', id: 'appearance.theme', label: 'Editor theme:' },
      ] },
    ] },
    { id: 'paneLayout', label: 'Pane Layout', icon: 'paneLayout', tabs: [{ label: null, items: [{ type: 'paneLayout', id: 'panes.layout' }] }] },
    { id: 'packages', label: 'Packages', icon: 'packages', tabs: [
      { label: 'Management', items: [
        { type: 'section', label: 'Package Management' },
        { type: 'mirror', id: 'packages.cran', label: 'Primary CRAN repository:' },
        { type: 'check', id: 'packages.secure', label: 'Use secure download method for HTTP', tooltip: 'libcurl downloads and an https:// CRAN URL.' },
        { type: 'note', text: 'Applied to new R sessions, and to the running console when it is idle.' },
      ] },
    ] },
    { id: 'rmarkdown', label: 'R Markdown', icon: 'rmarkdown', tabs: [
      { label: 'Basic', items: [
        { type: 'section', label: 'R Markdown' },
        { type: 'check', id: 'rmd.showOutline', label: 'Show document outline by default', tooltip: 'Opens the Outline view when an R Markdown or Quarto document is opened.' },
        { type: 'check', id: 'rmd.softWrap', label: 'Soft-wrap R Markdown files' },
        { type: 'check', id: 'rmd.inline', label: 'Show output inline for all R Markdown documents' },
        { type: 'select', id: 'rmd.previewIn', label: 'Show output preview in:', options: [['window', 'Window'], ['viewer', 'Viewer Pane'], ['none', '(None)']] },
        { type: 'select', id: 'rmd.knitDir', label: 'Evaluate chunks in directory:', options: [['document directory', 'Document'], ['workspace root', 'Project']] },
      ] },
      { label: 'Advanced', items: [
        { type: 'section', label: 'R Markdown' },
        { type: 'check', id: 'rmd.chunkToolbar', label: 'Show inline toolbar for R code chunks', tooltip: 'Green triangle beside each chunk, and Run / Run Above / options links when hovering its header.' },
      ] },
    ] },
    { id: 'python', label: 'Python', icon: 'python', tabs: [
      { label: null, items: [
        { type: 'path', id: 'python.interpreter', label: 'Python interpreter:', pick: 'python', button: 'Select…', placeholder: '(Default: chosen by reticulate)', clearable: true,
          tooltip: 'RETICULATE_PYTHON of new R sessions; also the Python extension’s default interpreter when it is installed.' },
      ] },
    ] },
    { id: 'sweave', label: 'Sweave', icon: 'sweave', tabs: [
      { label: null, items: [
        { type: 'section', label: 'PDF Generation' },
        { type: 'select', id: 'sweave.weave', label: 'Weave Rnw files using:', options: [['Sweave', 'Sweave'], ['knitr', 'knitr']] },
        { type: 'select', id: 'sweave.latex', label: 'Typeset LaTeX into PDF using:', options: [['pdflatex', 'pdfLaTeX'], ['xelatex', 'XeLaTeX'], ['lualatex', 'LuaLaTeX']] },
        { type: 'section', label: 'PDF Preview' },
        { type: 'select', id: 'sweave.pdfPreview', label: 'Preview PDF after compile using:', options: [['vscode', 'Editor tab (beside the source)'], ['system', 'System Viewer'], ['none', '(No Preview)']] },
        { type: 'note', text: 'Compile PDF: ⇧⌘K in an .Rnw document (Tools ▸ Compile PDF).' },
      ] },
    ] },
    { id: 'spelling', label: 'Spelling', icon: 'spelling', requires: 'hasCSpell', tabs: [
      { label: null, items: [
        { type: 'section', label: 'Dictionaries' },
        { type: 'select', id: 'spelling.language', label: 'Main dictionary language:', from: 'spellLangs', width: 220 },
        { type: 'button', label: 'Edit User Dictionary…', command: 'workbench.action.openSettings', args: ['cSpell.userWords'] },
        { type: 'section', label: 'Ignore' },
        { type: 'check', id: 'spelling.ignoreUpper', label: 'Ignore words in UPPERCASE' },
        { type: 'check', id: 'spelling.ignoreNumbers', label: 'Ignore words with numbers' },
        { type: 'section', label: 'Checking' },
        { type: 'check', id: 'spelling.realtime', label: 'Use real time spell-checking' },
      ] },
    ] },
    { id: 'git', label: 'Git/SVN', icon: 'git', tabs: [
      { label: null, items: [
        { type: 'check', id: 'git.enabled', label: 'Enable version control interface for RStudio projects' },
        { type: 'path', id: 'git.path', label: 'Git executable:', pick: 'gitpath', button: 'Browse…', placeholder: '(detected automatically)', clearable: true, enabledIf: 'git.enabled' },
        { type: 'sshKey', label: 'SSH key:', enabledIf: 'git.enabled' },
      ] },
    ] },
    { id: 'terminal', label: 'Terminal', icon: 'terminal', tabs: [
      { label: 'General', items: [
        { type: 'section', label: 'Shell' },
        { type: 'select', id: 'terminal.shell', label: 'New terminals open with:', from: 'shells', width: 160 },
        { type: 'select', id: 'terminal.initialDir', label: 'Initial directory:', from: 'termDirs', width: 160 },
      ] },
      { label: 'Closing', items: [
        { type: 'section', label: 'Process Termination' },
        { type: 'check', id: 'terminal.confirmKill', label: 'Ask before killing processes', tooltip: 'When a terminal running a program other than its shell is closed.' },
      ] },
    ] },
    { id: 'accessibility', label: 'Accessibility', icon: 'accessibility', tabs: [
      { label: null, items: [
        { type: 'section', label: 'General' },
        { type: 'check', id: 'a11y.screenReader', label: 'Screen reader support (requires restart)' },
        { type: 'check', id: 'a11y.reduceMotion', label: 'Reduce user interface motion (animation)' },
        { type: 'check', id: 'a11y.tabFocus', label: 'Tab key always moves focus' },
      ] },
    ] },
    { id: 'claude', label: 'Claude Code', icon: 'claude', requires: 'claude', tabs: [
      { label: null, items: [
        { type: 'section', label: 'Claude Code' },
        { type: 'claudeItems' },
        { type: 'section', label: 'More' },
        { type: 'row', items: [
          { type: 'button', label: 'Open Claude Code', command: 'claude-vscode.sidebar.open', close: true },
          { type: 'button', label: 'All Claude Code Settings…', command: 'workbench.action.openSettings', args: ['@ext:anthropic.claude-code'] },
        ] },
      ] },
    ] },
  ];

  const PROJECT = [
    { id: 'general', label: 'General', icon: 'general', tabs: [
      { label: null, items: [
        { type: 'note', text: 'Use (Default) to inherit the global default setting', strong: true },
        { type: 'section', label: 'Workspace' },
        { type: 'select', id: 'proj.restoreWorkspace', label: 'Restore .RData into workspace at startup', options: YES_NO_DEFAULT, right: true },
        { type: 'select', id: 'proj.saveWorkspace', label: 'Save workspace to .RData on exit', options: YES_NO_DEFAULT.concat([['Ask', 'Ask']]), right: true },
        { type: 'select', id: 'proj.alwaysSaveHistory', label: 'Always save history (even if not saving .RData)', options: YES_NO_DEFAULT, right: true },
        { type: 'section', label: 'Miscellaneous' },
        { type: 'check', id: 'proj.disableRprofile', label: 'Disable .Rprofile execution on session start/resume' },
        { type: 'note', text: 'Workspace and .Rprofile options take effect the next time R starts.' },
      ] },
    ] },
    { id: 'code', label: 'Code Editing', icon: 'code', tabs: [
      { label: null, items: [
        { type: 'check', id: 'proj.codeIndexing', label: 'Index source files (for code navigation)', tooltip: 'Stored in the .Rproj for RStudio; the R language server indexes the workspace in either case.' },
        { type: 'check', id: 'proj.useSpaces', label: 'Insert spaces for tab' },
        { type: 'number', id: 'proj.tabWidth', label: 'Tab width', min: 1, max: 16, indent: 1 },
        { type: 'check', id: 'proj.ensureNewline', label: 'Ensure that source files end with newline' },
        { type: 'check', id: 'proj.stripWhitespace', label: 'Strip trailing horizontal whitespace when saving' },
        { type: 'select', id: 'proj.lineEnding', label: 'Line ending conversion:', options: [['default', '(Use Default)'], ['native', 'Platform Native'], ['posix', 'Posix (LF)'], ['windows', 'Windows (CR/LF)']] },
        { type: 'select', id: 'proj.encoding', label: 'Text encoding:', from: 'encodings' },
      ] },
    ] },
    { id: 'sweave', label: 'Sweave', icon: 'sweave', tabs: [
      { label: null, items: [
        { type: 'section', label: 'PDF Generation' },
        { type: 'select', id: 'proj.rnwWeave', label: 'Weave Rnw files using:', options: [['Default', '(Default)'], ['Sweave', 'Sweave'], ['knitr', 'knitr']] },
        { type: 'select', id: 'proj.latex', label: 'Typeset LaTeX into PDF using:', options: [['Default', '(Default)'], ['pdfLaTeX', 'pdfLaTeX'], ['XeLaTeX', 'XeLaTeX'], ['LuaLaTeX', 'LuaLaTeX']] },
      ] },
    ] },
    { id: 'build', label: 'Build Tools', icon: 'build', tabs: [
      { label: null, items: [
        { type: 'select', id: 'proj.buildType', label: 'Project build tools:', options: [['None', '(None)'], ['Package', 'Package'], ['Makefile', 'Makefile'], ['Website', 'Website'], ['Custom', 'Custom']] },
        { type: 'rule' },
        { type: 'path', id: 'proj.packagePath', label: 'Package directory:', pick: 'projfolder', button: 'Browse…', placeholder: '(Project Root)', clearable: true, visibleIf: ['proj.buildType', 'Package'] },
        { type: 'check', id: 'proj.useDevtools', label: 'Use devtools package functions if available', visibleIf: ['proj.buildType', 'Package'] },
        { type: 'check', id: 'proj.cleanBeforeInstall', label: 'Clean before install', visibleIf: ['proj.buildType', 'Package'] },
        { type: 'check', id: 'proj.roxygenize', label: 'Generate documentation with Roxygen', visibleIf: ['proj.buildType', 'Package'] },
        { type: 'row', indent: 1, visibleIf: ['proj.buildType', 'Package'], items: [
          { type: 'check', id: 'proj.roxy.rd', label: 'Rd files', enabledIf: 'proj.roxygenize' },
          { type: 'check', id: 'proj.roxy.collate', label: 'Collate field', enabledIf: 'proj.roxygenize' },
          { type: 'check', id: 'proj.roxy.namespace', label: 'NAMESPACE file', enabledIf: 'proj.roxygenize' },
          { type: 'check', id: 'proj.roxy.vignette', label: 'Vignettes', enabledIf: 'proj.roxygenize' },
        ] },
        { type: 'text', id: 'proj.installArgs', label: 'Install Package — R CMD INSTALL additional options:', visibleIf: ['proj.buildType', 'Package'] },
        { type: 'text', id: 'proj.checkArgs', label: 'Check Package — R CMD check additional options:', visibleIf: ['proj.buildType', 'Package'] },
        { type: 'text', id: 'proj.buildArgs', label: 'Build Source Package — R CMD build additional options:', visibleIf: ['proj.buildType', 'Package'] },
        { type: 'path', id: 'proj.makefilePath', label: 'Makefile directory:', pick: 'projfolder', button: 'Browse…', placeholder: '(Project Root)', clearable: true, visibleIf: ['proj.buildType', 'Makefile'] },
        { type: 'path', id: 'proj.websitePath', label: 'Site directory:', pick: 'projfolder', button: 'Browse…', placeholder: '(Project Root)', clearable: true, visibleIf: ['proj.buildType', 'Website'] },
        { type: 'path', id: 'proj.customScript', label: 'Custom build script:', pick: 'projfile', button: 'Browse…', placeholder: '(None)', clearable: true, visibleIf: ['proj.buildType', 'Custom'] },
      ] },
    ] },
    { id: 'git', label: 'Git/SVN', icon: 'git', tabs: [
      { label: null, items: [
        { type: 'select', id: 'proj.vcs', label: 'Version control system:', from: 'vcsList', tooltip: 'Choosing Git in a folder that is not a Git repository runs git init.' },
        { type: 'gitInfo' },
      ] },
    ] },
  ];

  window.RS_OPTIONS = { ICONS, GLOBAL, PROJECT };
}());
