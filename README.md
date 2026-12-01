<div align="center">

<img src="assets/logo.svg" alt="Logo: four panes" width="112" height="112">

# vscode-rstudio

### RStudio's panes, shortcuts and notebooks in VS Code, with Claude Code alongside

[![macOS](https://img.shields.io/badge/macOS-Apple_Silicon_&_Intel-lightgrey.svg?style=flat-square&logo=apple)](#-install)
[![VS Code](https://img.shields.io/badge/VS_Code-1.148%2B-0078d4.svg?style=flat-square)](#-install)
[![R](https://img.shields.io/badge/R-tested_on_4.6-276dc3.svg?style=flat-square&logo=r&logoColor=white)](#-install)
[![R Markdown and Quarto](https://img.shields.io/badge/R_Markdown_&_Quarto-inline_output-39729e.svg?style=flat-square)](#-notebooks)
[![Release](https://img.shields.io/github/v/release/flol3622/vscode-rstudio?style=flat-square&color=brightgreen)](https://github.com/flol3622/vscode-rstudio/releases/latest)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue.svg?style=flat-square)](LICENSE)

<br/>

<img src="assets/hero.png" alt="VS Code with four panes: an R script, the R console, the environment and a ggplot2 plot" width="100%">

<br/>

A separate VS Code profile. Your own VS Code setup stays as it is, and switching back takes one click.

```sh
git clone https://github.com/flol3622/vscode-rstudio.git
cd vscode-rstudio && ./install.sh
```

</div>

<br/>

---

## ✨ At a glance

| In RStudio | Here |
| :--- | :--- |
| **Four panes** | Source and Console on the left; Environment, History, Connections, Build, Git, Files, Plots, Packages, Help and Viewer on the right |
| **Shortcuts** | RStudio's Mac keys: <kbd>⌘↩</kbd> run, <kbd>⌥-</kbd> `<-`, <kbd>⇧⌘M</kbd> pipe, <kbd>⌃1</kbd>–<kbd>⌃9</kbd> panes, <kbd>⌥⇧K</kbd> quick reference. [Full list](profile/KEYBINDINGS.md) |
| **Running code** | One statement at a time, when R is ready; an error stops the rest |
| **Notebooks** | Output below each chunk, for R, Python, SQL and shell |
| **Dialogs** | Global and Project Options, New Project, Import Dataset, Install Packages, Export Plot, Review Changes |
| **Look** | Textmate theme, Monaco, RStudio-style toolbars and icons |
| *(new)* | **Claude Code**, one tab away from the panes |

Every pane and menu is described in the **[guide](docs/GUIDE.md)**.

---

## 📓 Notebooks

<img src="assets/notebook.png" alt="An R Markdown notebook: green run triangles in the gutter, and a gallery with console text, a data frame and a plot below the chunk" width="100%">

- **Inline output:** text, warnings, errors, plots, paged data frames and htmlwidgets, with a thumbnail strip. It comes back when you reopen the file.
- **Run** with the green triangle, <kbd>⇧⌘↩</kbd> (chunk), <kbd>⌘↩</kbd> (line) or <kbd>⌥⌘R</kbd> (all). Bars mark queued, running and failed lines.
- **Python** through `reticulate`, in one session shared by all chunks. **SQL** through DBI. **Shell** chunks too.
- **Visual editor** for Quarto and R Markdown, with <kbd>⇧⌘F4</kbd>.
- **`html_notebook`:** saving writes the `.nb.html` without running anything.

---

## 🚀 Install

**You need** a Mac, with:

| | |
| :--- | :--- |
| [VS Code](https://code.visualstudio.com) | 1.148 or later, with the `code` command: <kbd>⇧⌘P</kbd> → *Shell Command: Install 'code' command in PATH* |
| [R](https://cran.r-project.org) | on your PATH (`brew install r`, or the CRAN installer) |
| [Quarto](https://quarto.org/docs/get-started/) and [pandoc](https://pandoc.org) | optional, for rendering Quarto and R Markdown |

**1. Run the installer**

```sh
git clone https://github.com/flol3622/vscode-rstudio.git
cd vscode-rstudio
./install.sh
```

It creates a VS Code profile named **RStudio**, installs the extensions and settings into that profile only, and adds the R packages that are missing. If you already have a profile with that name, its settings and shortcuts are replaced and the old ones kept as `*.bak.*` files.

**2. Open a folder**

```sh
code --profile RStudio ~/my-project
```

**3. Answer two questions, once**

- **"Install bundled sess"** (a notification, or under the bell at the bottom right): say yes. The R console waits for this answer.
- **"Show chunk output below each chunk"** (the first time you run a chunk): choose **Enable**, quit VS Code with <kbd>⌘Q</kbd> and reopen it. See [why](#why-does-inline-output-need-a-permission).

Drag the edge of the right column to the width you like; VS Code remembers it.

<details>
<summary><b>Install by hand, without the script</b></summary>

<br/>

1. Download `rstudio-mode.vsix` and `RStudio.code-profile` from the [latest release](https://github.com/flol3622/vscode-rstudio/releases/latest).
2. In VS Code, <kbd>⇧⌘P</kbd> → *Profiles: Import Profile…* → `RStudio.code-profile`.
3. With that profile active, <kbd>⇧⌘P</kbd> → *Extensions: Install from VSIX…* → `rstudio-mode.vsix`.
4. If R is not at `/opt/homebrew/bin/R`, change that path in the profile's `settings.json`.
5. In R: `install.packages(c("httpgd", "languageserver", "rmarkdown", "knitr", "jsonlite", "rstudioapi"), repos = c("https://nx10.r-universe.dev", "https://cloud.r-project.org"))`

</details>

<details>
<summary><b>Update</b></summary>

<br/>

```sh
git pull && rm -f ext/rstudio-mode.vsix && ./install.sh
```

Then <kbd>⇧⌘P</kbd> → *Developer: Reload Window* (this ends the R session).

</details>

<details>
<summary><b>Uninstall</b></summary>

<br/>

Delete the profile: gear icon → *Profiles* → RStudio → delete. If you enabled inline output, remove `"local.rstudio-mode"` from `enable-proposed-api` in `~/.vscode/argv.json`. The R packages stay.

</details>

---

## 🧩 What gets installed

| Extension | For |
| :--- | :--- |
| `local.rstudio-mode` | everything RStudio-specific; the code in [`ext/`](ext) |
| [R](https://marketplace.visualstudio.com/items?itemName=REditorSupport.r) | console, language server, `View()` |
| [Air](https://marketplace.visualstudio.com/items?itemName=Posit.air-vscode) | Reformat Code |
| [Quarto](https://marketplace.visualstudio.com/items?itemName=quarto.quarto) | Quarto documents, visual editor |
| [Shiny](https://marketplace.visualstudio.com/items?itemName=Posit.shiny) | Run App |
| [Code Spell Checker](https://marketplace.visualstudio.com/items?itemName=streetsidesoftware.code-spell-checker) | spelling in prose and comments |
| [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code) | the assistant (needs an Anthropic account; the rest works without it) |

<img src="assets/options.png" alt="The Options dialog" width="70%">

---

## ❓ Questions

#### Why does inline output need a permission?

VS Code lets extensions put content between editor lines only through an experimental interface ("editor insets"). The prompt adds one line to `~/.vscode/argv.json`, for this extension only, and keeps a backup:

```json
"enable-proposed-api": ["local.rstudio-mode"]
```

The file applies to all your VS Code profiles. If you decline, or a VS Code update changes the interface, output goes to the console and the Plots pane.

#### What is missing?

The visual debugger (`browser()` and `debug()` work in the console), the Tutorial and Presentation panes, and a real menu bar: RStudio's menus are under ☰ at the bottom left. Jupyter notebooks are not covered. The guide has the [full list](docs/GUIDE.md#cannot-be-replicated).

#### Windows or Linux?

Not supported: the shortcuts, installer and console handling were made for, and tested on, macOS.

#### How well tested is it?

It is young. It was developed on one Mac with VS Code 1.148 and R 4.6, so expect rough edges. Please [open an issue](https://github.com/flol3622/vscode-rstudio/issues).

---

## 🛠️ Development

Plain JavaScript and R, no build step.

```sh
cd ext
node tools/build-manifest.js         # package.json = package.base.json + contrib/*.json
node tools/build-keybindings-doc.js  # profile/KEYBINDINGS.md
npx @vscode/vsce package -o rstudio-mode.vsix
```

How it fits together: [`ext/FEATURES.md`](ext/FEATURES.md). `build-profile.py` regenerates the importable `RStudio.code-profile`.

---

## 📄 License

[AGPL-3.0](LICENSE), because parts derive from RStudio's AGPL sources: see [NOTICE](NOTICE.md).

Not affiliated with or endorsed by Posit Software, PBC. RStudio is a trademark of Posit Software, PBC. Written largely with Claude Code.
