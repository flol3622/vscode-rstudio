#!/bin/zsh
# Installs the "RStudio" VS Code profile from this folder.
#   ./install.sh          install or update
#   ./install.sh --clean  also remove other extensions from the RStudio profile
# Other VS Code profiles are never touched. Existing settings of the profile are backed up.
set -euo pipefail
HERE="${0:A:h}"
NAME="RStudio"
REPO="flol3622/vscode-rstudio"
STORAGE="$HOME/Library/Application Support/Code/User/globalStorage/storage.json"
CLEAN=0
[[ "${1:-}" == "--clean" ]] && CLEAN=1

fail() { print -u2 "Error: $1"; exit 1; }
[[ "$(uname)" == "Darwin" ]] || fail "this installer is for macOS."
command -v code >/dev/null || fail "'code' is not on your PATH. In VS Code: Command Palette > Shell Command: Install 'code' command in PATH."
command -v python3 >/dev/null || fail "python3 is needed (xcode-select --install)."
RBIN="$(command -v R || true)"
[[ -n "$RBIN" ]] || fail "R was not found. Install it from https://cran.r-project.org or with: brew install r"

# ---- The companion extension: next to this script, else from the latest release ----
VSIX="$HERE/ext/rstudio-mode.vsix"
if [[ ! -f "$VSIX" ]]; then
  echo "Downloading rstudio-mode.vsix from the latest release..."
  curl -fsSL -o "$VSIX" "https://github.com/$REPO/releases/latest/download/rstudio-mode.vsix" || { rm -f "$VSIX"; fail "could not download rstudio-mode.vsix."; }
fi

profile_dir() {
  [[ -f "$STORAGE" ]] || return 0
  python3 - "$STORAGE" "$NAME" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
for p in d.get("userDataProfiles", []):
    if p.get("name") == sys.argv[2]:
        print(p["location"]); break
PY
}

LOC="$(profile_dir || true)"
if [[ -z "$LOC" ]]; then
  echo "Creating profile '$NAME' (a VS Code window will open)..."
  code --profile "$NAME" "$HERE/demo"
  for i in {1..30}; do sleep 1; LOC="$(profile_dir || true)"; [[ -n "$LOC" ]] && break; done
  [[ -z "$LOC" ]] && fail "the profile was not created. Open VS Code once, then run this again."
fi
DIR="$HOME/Library/Application Support/Code/User/profiles/$LOC"
echo "Profile folder: $DIR"

# ---- Extensions ----
ALLOWED=(
  reditorsupport.r
  posit.air-vscode
  quarto.quarto
  posit.shiny
  streetsidesoftware.code-spell-checker
  anthropic.claude-code
)
# Installed by the Marketplace as dependencies / local extension.
KEEP=( reditorsupport.r-syntax local.rstudio-mode )

for ext in "${ALLOWED[@]}"; do
  code --profile "$NAME" --install-extension "$ext" --force
done
code --profile "$NAME" --install-extension "$VSIX" --force

if (( CLEAN )); then
  typeset -l id
  for id in ${(f)"$(code --profile "$NAME" --list-extensions)"}; do
    if (( ${ALLOWED[(Ie)$id]} + ${KEEP[(Ie)$id]} == 0 )); then
      echo "Removing extension not in the set: $id"
      code --profile "$NAME" --uninstall-extension "$id" || true
    fi
  done
fi

# ---- Settings, keybindings, snippets (with the path of your R) ----
mkdir -p "$DIR/snippets"
for f in settings.json keybindings.json; do
  [[ -f "$DIR/$f" ]] && cp "$DIR/$f" "$DIR/$f.bak.$(date +%s)"
  sed "s#/opt/homebrew/bin/R\"#$RBIN\"#g" "$HERE/profile/$f" > "$DIR/$f"
done
cp "$HERE/profile/snippets/"* "$DIR/snippets/"

# ---- R packages the profile relies on: install only the missing ones ----
"${RBIN:h}/Rscript" - <<'RSCRIPT' || true
pkgs <- c("httpgd", "languageserver", "rmarkdown", "knitr", "jsonlite", "rstudioapi")
missing <- pkgs[!vapply(pkgs, requireNamespace, logical(1), quietly = TRUE)]
cat("R packages already installed:", paste(setdiff(pkgs, missing), collapse = ", "), "\n")
if (length(missing)) {
  cat("Installing missing R packages:", paste(missing, collapse = ", "), "\n")
  install.packages(missing, repos = c(nx10 = "https://nx10.r-universe.dev", CRAN = "https://cloud.r-project.org"))
} else cat("Nothing to install.\n")
RSCRIPT

echo "Done. Open a folder with:  code --profile $NAME <folder>"
echo "Already open? Command Palette > Developer: Reload Window."
