'use strict'
// Readable text for whatever the server sends as a name: chat components (JSON or NBT), translations with
// arguments, custom item names, and the resource-pack glyphs a terminal can only draw as junk.

const { cfg } = require('./config')
const { flat, strip } = require('./util')

let Chat = null // prismarine-chat for the game version in use
function use(registry) {
  try { Chat = require('prismarine-chat')(registry) } catch { Chat = null }
}

// private-use characters and the Yi block: servers map these to images in their resource pack
const GLYPHS = /[\uE000-\uF8FF\uA000-\uA4CF\u{F0000}-\u{10FFFD}]/gu
const clean = s => (cfg.glyphs ? s : s.replace(GLYPHS, ''))

function text(c) {
  if (c == null) return ''
  let s
  try {
    if (typeof c.toAnsi === 'function') s = c.toString()
    else s = Chat ? Chat.fromNotch(c).toString() : flat(c)
  } catch {
    s = flat(c) // a component prismarine-chat refuses
  }
  return clean(strip(s)).trim()
}

// the name the server gave an item: custom_name (renamed) or item_name (custom items since 1.20.5)
function itemName(it) {
  try {
    const own = it.customName ? text(it.customName) : ''
    if (own) return own
  } catch { /* odd component */ }
  try {
    const c = it.componentMap && it.componentMap.get('item_name')
    return c ? text(c.data) : ''
  } catch { return '' }
}

module.exports = { use, clean, text, itemName }
