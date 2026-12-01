# Guide

What each part of RStudio became in VS Code. Back to the [README](../README.md).

## RStudio to VS Code panes

| RStudio | VS Code |
|---|---|
| Source | the editor area (left) |
| Console | bottom panel: only the "R Interactive" R console (Problems, Output, Debug Console, Ports and Spell Checker are moved to the hidden left side bar) |
| Environment, History (top-right) and Files, Plots, Packages, Help, Viewer (bottom-right) | the "RStudio" tab of the right-hand side bar: one view that draws RStudio's two panes with their tab strips, a draggable splitter, minimize/maximize buttons, toolbars and RStudio-style icons. Ctrl+3..9 show a tab, Ctrl+Shift+3..9 maximize its pane |
| Environment | Data / Values / Functions sections, blue expand arrows (`str()` of data frames and lists), click = `View()`; List/Grid view, Global Environment or any package environment, memory usage, Import Dataset (base, readr, readxl, haven), load/save workspace, broom = `rm(list = ls())`, search |
| History | every top-level command; To Console, To Source, remove, clear, load/save, search; double-click/Enter = To Console |
| Files | RStudio's file table (checkboxes, size, modified, sort), breadcrumb, New Folder, New Blank File (R, Rmd, Quarto…), Upload, Delete (to the Trash), Rename, More (Copy, Move, Set As / Go To Working Directory, …); `.csv`/`.xlsx` offer Import Dataset, `.RData` loads, `.html` can open in the Viewer |
| Plots | httpgd on a fixed port/token: back/forward, Zoom, Export (image, PDF, clipboard), remove, clear; switches to Plots on a new plot |
| Packages | User/Site/System libraries, checkbox = `library()` / `detach()`, name = package help, website, uninstall, Install, Update, search |
| Help | R's own HTML help inside the pane (`?topic`, `help()`, `help.search()`, F1 in the editor): back/forward/home, topic search with suggestions, Find in Topic, open in a browser |
| Viewer | htmlwidgets, Shiny apps and other local web pages (`viewer`, `browser` and `page_viewer` options): back/forward, Zoom, Save as Web Page, open in a browser, clear |
| Connections | RStudio's connections contract (`odbc`, `DBI`, `sparklyr`… and plain DBI connections): object tree, preview, New Connection dialog, connection history |
| Build (package, Makefile, Quarto/website projects only) | Install and Restart, Check, Test, Document, Load All, Build Source/Binary; output streamed in the tab |
| Git (Git repositories only) | file list with staged checkboxes and RStudio's status badges, Pull/Push, branches, New Branch; **Review Changes** window: diff, stage/discard chunks or lines, commit (amend), history graph |
| Project menu (top-right) | "Project: …" in the status bar (detects `*.Rproj`) |
| (no equivalent) | Claude Code, a separate tab in the same side bar. Switch with the two icons at the top of the right column (RStudio / Claude Code) |

`View()` opens RStudio-style data viewer tabs in the source pane (R extension). Plain web links from R open in your browser. "RStudio: Reset Layout" (Ctrl+Shift+0) restores the arrangement. Shortcuts: [profile/KEYBINDINGS.md](../profile/KEYBINDINGS.md), or ⌥⇧K for the quick reference.

## Notebooks (R Markdown and Quarto)

- **Inline output** below each chunk: console text, messages, warnings, errors, plots (`fig.width`, `fig.height`, `fig.asp`), paged data frames, htmlwidgets; a thumbnail strip when there are several. Buttons: open in a tab, collapse, clear. Outputs are stored and come back when the document is reopened.
  - VS Code allows this only through an experimental API ("editor insets") that has to be enabled once: the first chunk you run offers it ("RStudio: Enable Inline Chunk Output…" later). It adds `"enable-proposed-api": ["local.rstudio-mode"]` to `~/.vscode/argv.json` (backed up first); quit VS Code completely and reopen it. A VS Code update could change this API; output then goes to the console and the Plots pane, as when it is not enabled.
  - Per document: gear menu > Chunk Output Inline / in Console (`editor_options: chunk_output_type` in the YAML header). For all documents: Options > R Markdown.
- **Run**: green triangle in the gutter, Cmd+Shift+Enter (chunk), Cmd+Enter (line or selection), Cmd+Option+R (all), Run menu. Green bars mark queued and running lines, red the failing one; an error or Esc drops the rest. The `setup` chunk runs first, `params` comes from the YAML header, chunks run in the document's folder.
- **Engines**: R; Python through `reticulate` (one session for all chunks, DataFrames and matplotlib inline); SQL (`connection=`); bash, sh, zsh, perl, ruby, node, julia…; Rcpp and Stan with their packages. Missing packages are offered for installation. Output of a long loop appears inline when the statement ends (live in the console).
- **Chunk options**: hover a chunk header > Chunk Options.
- **Visual editor**: toolbar button or Cmd+Shift+F4 (Quarto's editor, also for R Markdown). It reformats the Markdown, as in RStudio.
- **html_notebook**: saving writes the `.nb.html` from the outputs shown, without running code.
- Jupyter `.ipynb` files are not covered (RStudio does not run them either).

## The rest of RStudio

| RStudio | Here |
|---|---|
| Menu bar (File … Help) | ☰ at the far left of the status bar: every RStudio menu as a two-level picker (macOS menus cannot be extended) |
| Main toolbar | left of the status bar: New File ▾, New Project, Open, Save, Save All, Go to file/function, Addins ▾; the title bar search box is "Go to file/function" |
| Source pane toolbar | per file type: Source ▾ / Source on Save / Code Tools ▾ / Run / Re-run / Outline for R; Knit ▾ / gear ▾ / Insert chunk ▾ / Run ▾ for R Markdown; Render for Quarto |
| Bottom of the editor | status bar: scope "(Top Level)" / function / section / chunk (click = Jump To), file type |
| Code menu | Insert Roxygen Skeleton, Reflow Comment, Extract Function/Variable, Rename in Scope, Reformat (Air), Reindent, Run Function/Section/Chunk/All, Re-run Previous, foldable `# Section ----` |
| Console header | terminal toolbar: broom (clear), stop (interrupt; red while busy); status bar "R 4.6.2 · ~/dir/" (click: working directory menu) |
| Session menu | Interrupt (Esc), Restart (⌘⇧F10), Terminate, Set Working Directory ▸, Load/Save/Clear Workspace, Quit; "R session ended — Start New Session" |
| Background Jobs | Source as Background Job, jobs list, status bar spinner |
| Tools > Global Options / Project Options | RStudio's Options dialogs (⌘,); every option shown is wired to a real setting, the `.Rproj` file or R start-up options |
| New Project / New File / Install Packages | RStudio's wizards and templates (R package, Shiny, Quarto projects, Git clone; R Markdown and Quarto dialogs) |
| Import Dataset / Save Plot | RStudio's dialogs with live previews and generated code (base, readr, readxl, haven; PNG/SVG/PDF/clipboard) |
| Debug / Profile menus | On Error options, debugonce, Start/Stop Profiling and Profile Selected Lines (profvis) |
| Addins | from installed packages' `rstudio/addins.dcf` |

## Cannot be replicated

- Minimum number of characters before completion pops up (RStudio: 3).
- The bottom pane is labelled "Terminal" rather than "Console", and the right column keeps VS Code's small "RStudio" title bar above the panes.
- The Environment, Help and Packages tabs ask R for data through R's help server, which only answers while the console is idle (as in RStudio, a busy R shows the last state).
- The Viewer cannot stop a running Shiny app (press Esc / Ctrl+C in the console).
- RStudio's visual debugger (environment browser, breakpoints in the gutter), the Tutorial and Presentation panes.
- Dialogs open as editor tabs, not floating windows.
- RStudio's exact spell dictionary (the spell checker uses cSpell's `en`).
