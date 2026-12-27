'use strict'
// Keeps passwords out of anything shown or saved. A server can echo a password back in its own words
// ("Unknown command: login hunter2<--[HERE]"), so matching the command is not enough: every value that is
// known to be a password is replaced wherever it turns up.

const { cfg } = require('./config')

// the word or two after a login command
const AUTH = /(?:^|[\s"'>:])[\\/.](?:login|l|register|reg|changepassword|changepw)[ \t]+(?!<)(\S+)(?:[ \t]+(\S+))?/gi
const typed = new Set()

function add(value) {
  const v = String(value == null ? '' : value).trim()
  if (v.length >= 3) typed.add(v)
}

// remember the passwords in a line the user is about to send
function learn(line) {
  for (const m of String(line).matchAll(AUTH)) {
    add(m[1])
    add(m[2])
  }
}

function scrub(text) {
  let out = String(text).replace(AUTH, (all, a, b) => all.slice(0, all.indexOf(a)) + '••••' + (b ? ' ••••' : ''))
  const saved = [...Object.values(cfg.passwords || {}), cfg.bots.password, ...Object.values(cfg.bots.passwords || {})]
  // longest first, so a password containing another one is removed whole
  for (const v of [...typed, ...saved].filter(s => s && s.length >= 3).sort((x, y) => y.length - x.length)) out = out.split(v).join('••••')
  return out
}

module.exports = { add, learn, scrub }
