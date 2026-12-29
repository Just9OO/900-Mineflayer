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
  // selfDefending is deliberately left off: it ties the obfuscated code to its exact source layout and is
  // known to misbehave (silently exiting instead of running) once that code is moved to a different path or
  // run through something other than a plain `node file.js` invocation — both of which happen here (the
  // engine runs via Electron's utilityProcess.fork and from inside an Android-bundled Node runtime, and the
  // Android build re-zips the staged copy into engine.zip before it ever runs).
  selfDefending: false,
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
