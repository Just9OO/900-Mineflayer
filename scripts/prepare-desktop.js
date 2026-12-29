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
  if (canObfuscate) execFileSync('node', [path.join(__dirname, 'obfuscate.js'), to, dir === 'src' ? 'node' : 'browser'], { stdio: 'inherit' })
}
console.log('desktop/src and desktop/ui are up to date' + (canObfuscate ? ' (obfuscated)' : ''))
