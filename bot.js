#!/usr/bin/env node
'use strict'
/*
 * 900 Mineflayer
 * A full-screen terminal client for offline-mode (cracked) Minecraft accounts.
 * Works in any ANSI terminal (Linux, macOS, Windows Terminal) and in Termux on Android.
 *
 *   node bot.js          Tab opens the menu, .help lists every command
 *   SAFE=1 node bot.js   show protocol errors and keep every mineflayer plugin loaded
 *   NO_COLOR=1 / ASCII=1 plain colours / plain ASCII borders      MCBOT_NOLOG=1 disables bot.log
 */

const major = Number(process.versions.node.split('.')[0])
if (major < 22) {
  console.error(`Node.js 22 or newer is required (found ${process.version}). In Termux: pkg upgrade nodejs`)
  process.exit(1)
}
const { MIN_MINEFLAYER } = require('./src/constants')
let installed
try {
  installed = require('mineflayer/package.json').version
} catch {
  console.error('The "mineflayer" package is not installed here. Run:  npm install')
  process.exit(1)
}
const num = v => String(v).split('.').reduce((n, part) => n * 1000 + (parseInt(part, 10) || 0), 0)
if (num(installed) < num(MIN_MINEFLAYER)) {
  console.error(`mineflayer ${installed} is too old, ${MIN_MINEFLAYER} or newer is needed. Run:  npm install mineflayer@latest`)
  process.exit(1)
}

require('./src/app').main()
