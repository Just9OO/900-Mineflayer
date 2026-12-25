'use strict'
// Watch words (.notify): flag chat lines and titles that matter, once, however many accounts saw them.

const { cfg } = require('./config')
const { log } = require('./ui')
const { B } = require('./theme')

const seen = new Map() // text -> when it was last flagged
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const compiled = new Map()
function pattern(w) {
  let re = compiled.get(w)
  if (!re) compiled.set(w, (re = new RegExp(`(^|\\W)${esc(w)}s?(\\W|$)`, 'i')))
  return re
}
const match = text => cfg.notify.find(w => pattern(w).test(text))

// returns true when the text contains a watch word
function check(text, who) {
  const word = match(text)
  if (!word) return false
  const now = Date.now()
  if (now - (seen.get(text) || 0) < 10000) return true
  seen.set(text, now)
  if (seen.size > 100) seen.delete(seen.keys().next().value)
  process.stdout.write('\x07')
  log.ok(`★ ${B(word)}  ${text.slice(0, 200)}${who ? `  (${who})` : ''}`)
  return true
}

module.exports = { check }
