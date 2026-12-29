'use strict'
// Copies the shared engine and interface into desktop/ so Electron can package them. If the obfuscator is
// installed (a CI-only build step; see build.yml), the copies are obfuscated before packaging — the repo's
// own src/ and ui/ are never touched.

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const root = path.resolve(__dirname, '..')
let canObfuscate = true
try { require.resolve('javascript-obfuscator') } catch { canObfuscate = false }

for (const dir of ['src', 'ui']) {
  const to = path.join(root, 'desktop', dir)
  fs.rmSync(to, { recursive: true, force: true })
  fs.cpSync(path.join(root, dir), to, { recursive: true })
  // ui/ is not obfuscated: core.js, pages.js and app.js load as separate sibling <script> tags and share
  // plain top-level functions (App, h, fire, act, ...) across files; obfuscating each file independently
  // hides those names from one another and breaks the UI at runtime. Only the Node-side engine (src/),
  // which uses explicit require()/module.exports instead of implicit script globals, is obfuscated.
  if (canObfuscate && dir === 'src') execFileSync('node', [path.join(__dirname, 'obfuscate.js'), to, 'node'], { stdio: 'inherit' })
}
console.log('desktop/src and desktop/ui are up to date' + (canObfuscate ? ' (src obfuscated)' : ''))
