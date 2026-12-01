#!/usr/bin/env python3
"""Regenerate RStudio.code-profile (VS Code profile export format) from profile/*.

The local companion extension (ext/rstudio-mode.vsix) cannot be embedded in a .code-profile:
install it separately (see README.md). Only Marketplace extensions are listed here.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROFILE = HERE / "profile"

# Keep in sync with install.sh (ALLOWED).
EXTENSIONS = [
    ("reditorsupport.r", "R"),
    ("posit.air-vscode", "Air - R Language Support"),
    ("quarto.quarto", "Quarto"),
    ("posit.shiny", "Shiny"),
    ("streetsidesoftware.code-spell-checker", "Code Spell Checker"),
    ("anthropic.claude-code", "Claude Code for VS Code"),
]


def read(name):
    return (PROFILE / name).read_text(encoding="utf-8")


snippets = {p.name: p.read_text(encoding="utf-8") for p in sorted((PROFILE / "snippets").iterdir()) if p.is_file()}

out = {
    "name": "RStudio",
    "icon": "graph",
    "settings": json.dumps({"settings": read("settings.json")}),
    "keybindings": json.dumps({"keybindings": read("keybindings.json"), "platform": 1}),
    "snippets": json.dumps({"snippets": snippets}),
    "extensions": json.dumps(
        [{"identifier": {"id": i}, "displayName": n} for i, n in EXTENSIONS]
    ),
}
target = HERE / "RStudio.code-profile"
target.write_text(json.dumps(out), encoding="utf-8")
json.loads(target.read_text())  # sanity check
print(f"wrote {target} ({target.stat().st_size} bytes), {len(EXTENSIONS)} extensions, {len(snippets)} snippet files")
