#!/usr/bin/env node
'use strict'
// Obfuscates every .js file under a directory, in place. Used only while packaging the Windows and Android
// apps, always on a throwaway copy made for that build — never on the repository's own files, and never on
// a dependency under node_modules (only this project's own code is worth hiding; the libraries are already
// public and obfuscating a whole dependency tree would just make crashes unreadable for no benefit).

const fs = require('fs')
const path = require('path')
const obfuscator = require('javascript-obfuscator')

const [, , dir, target] = process.argv
if (!dir) {
  console.error('usage: node obfuscate.js <directory> [node|browser]')
  process.exit(1)
}

const node = target === 'node'
const options = {
  target: node ? 'node' : 'browser-no-eval', // the interface runs under a strict CSP: no eval-based tricks there
  compact: true,
  simplify: true,
  identifierNamesGenerator: 'mangled',
  renameGlobals: false,
  stringArray: true,
  stringArrayEncoding: ['base64'],
  stringArrayThreshold: 0.75,
  selfDefending: node,
}

let count = 0
function walk(p) {
  for (const name of fs.readdirSync(p)) {
    if (name === 'node_modules') continue
    const f = path.join(p, name)
    if (fs.statSync(f).isDirectory()) { walk(f); continue }
    if (!f.endsWith('.js')) continue
    const code = fs.readFileSync(f, 'utf8')
    fs.writeFileSync(f, obfuscator.obfuscate(code, options).getObfuscatedCode())
    count++
  }
}

walk(path.resolve(dir))
console.log(`obfuscated ${count} file(s) in ${dir}`)
