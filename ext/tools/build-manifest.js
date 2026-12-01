#!/usr/bin/env node
// package.json = package.base.json + every contrib/*.json fragment (feature modules declare their own
// commands, menus, keybindings, settings, views ... there). Arrays are concatenated, objects merged.
// Run after editing a fragment:  node tools/build-manifest.js
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const base = JSON.parse(fs.readFileSync(path.join(root, 'package.base.json'), 'utf8'));

function merge(a, b, where) {
  if (Array.isArray(a) && Array.isArray(b)) { return a.concat(b); }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const out = Object.assign({}, a);
    for (const [k, v] of Object.entries(b)) { out[k] = k in out ? merge(out[k], v, where + '.' + k) : v; }
    return out;
  }
  if (a !== undefined && b !== undefined && a !== b) { throw new Error('conflict at ' + where); }
  return b === undefined ? a : b;
}

let contributes = base.contributes;
const dir = path.join(root, 'contrib');
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
  const frag = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  contributes = merge(contributes, frag.contributes || frag, 'contrib/' + f);
}
// duplicate command ids are an error
const ids = new Map();
for (const c of contributes.commands || []) {
  if (ids.has(c.command)) { throw new Error('duplicate command ' + c.command); }
  ids.set(c.command, true);
}
const pkg = Object.assign({}, base, { contributes });
fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
console.log('package.json: ' + (contributes.commands || []).length + ' commands, ' + (contributes.keybindings || []).length + ' keybindings');
