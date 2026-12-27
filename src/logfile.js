'use strict'
// Small rotating log file (bot.log next to bot.js). The terminal uses the alternate screen, so without a
// file every error would vanish when the client exits. Chat is never written here, nor are passwords.

const fs = require('fs')
const path = require('path')
const { ROOT } = require('./config')
const secrets = require('./secrets')

const FILE = path.join(ROOT, 'bot.log')
const MAX_BYTES = 512 * 1024
let size = -1
let failures = 0
const enabled = process.env.MCBOT_NOLOG !== '1'

function write(level, msg) {
  if (!enabled || failures >= 3) return
  const text = secrets.scrub(msg).replace(/\x1b\[[0-9;]*m/g, '').replace(/\s*\n\s*/g, ' | ')
  const line = `${new Date().toISOString()} ${level.padEnd(5)} ${text}\n`
  try {
    if (size < 0) size = fs.existsSync(FILE) ? fs.statSync(FILE).size : 0
    if (size + line.length > MAX_BYTES) {
      fs.renameSync(FILE, FILE + '.1')
      size = 0
    }
    fs.appendFileSync(FILE, line, { mode: 0o600 })
    size += line.length
  } catch {
    failures++ // a broken log file must never break the client
  }
}

module.exports = { write, FILE }
