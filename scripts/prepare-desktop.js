'use strict'
// Copies the shared engine and interface into desktop/ so Electron can package them.

const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
for (const dir of ['src', 'ui']) {
  const to = path.join(root, 'desktop', dir)
  fs.rmSync(to, { recursive: true, force: true })
  fs.cpSync(path.join(root, dir), to, { recursive: true })
}
console.log('desktop/src and desktop/ui are up to date')
