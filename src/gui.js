'use strict'
// Server windows (chests, lobby menus), inventory and held-item actions.

const { log, push } = require('./ui')
const { strip, soft } = require('./util')
const names = require('./names')
const { DIM, YELLOW, B } = require('./theme')

// shows the name the server gave the item (menus and custom items use these) plus the real item type
function fmtItem(it) {
  const custom = names.itemName(it)
  const base = strip(it.displayName || it.name)
  return (custom && custom !== base ? `${custom} (${base})` : base) + (it.count > 1 ? ` x${it.count}` : '')
}

const winTitle = win => names.text(win.title) || String(win.type || 'window')

const winEnd = win => (win.inventoryStart != null ? win.inventoryStart : win.slots.length)

function slotRows(win) {
  const rows = []
  for (let i = 0; i < winEnd(win); i++) {
    const it = win.slots[i]
    if (it) rows.push(`${DIM(String(i).padStart(2))}  ${fmtItem(it)}`)
  }
  return rows.length ? rows : ['(no items yet - run .win again)']
}

function showWindow(win) {
  push(`${YELLOW('[GUI]')} ${B(winTitle(win))} ${DIM(`(${winEnd(win)} slots)`)}\n${slotRows(win).map(r => '  ' + r).join('\n')}\n${DIM('  .gui opens it as a view  ·  .click <slot|name>   .closewin')}`)
}

// slot number, or the first slot in [from, to) whose item name contains the text
function slotOf(win, spec, from = 0, to = winEnd(win)) {
  if (/^\d+$/.test(spec)) return +spec
  const q = String(spec).toLowerCase()
  for (let i = from; i < to; i++) {
    const it = win.slots[i]
    if (it && (fmtItem(it).toLowerCase().includes(q) || it.name.includes(q.replace(/ /g, '_')))) return i
  }
  return -1
}

function loreOf(it) {
  try { return (it.customLore || []).map(names.text).filter(Boolean) } catch { return [] } // odd lore component
}

// name, type and the lore lines servers put on menu items
function itemInfo(it) {
  const lore = loreOf(it)
  return `  ${fmtItem(it)}\n   ${DIM('type:')} ${it.name}${lore.length ? '\n   ' + lore.join('\n   ') : ''}`
}

// menu plugins often close or replace the window before confirming, so a missing confirmation is normal
const clickError = e => {
  if (!/respond|timeout|timed out/i.test(String(e && e.message))) log.warn('Click failed: ' + (e && e.message))
  else log.dbg('click: ' + e.message)
}

// mode 0 = click, 1 = shift-click. Returns what was clicked. An empty slot is valid while holding an item.
async function clickSlot(b, spec, button = 0, mode = 0) {
  const win = b.currentWindow
  if (!win) throw new Error('no window open')
  const slot = slotOf(win, spec, 0, mode ? win.slots.length : winEnd(win))
  const it = win.slots[slot]
  if (!(slot >= 0 && slot < win.slots.length) || (!it && (mode || !win.selectedItem))) throw new Error(/^\d+$/.test(spec) ? `slot ${spec} is empty` : `no item named "${spec}"`)
  const what = `${mode ? 'Shift-' : ''}${button ? 'right' : 'left'}-clicked ${slot}: ${fmtItem(it || win.selectedItem)}`
  await soft(b.clickWindow(slot, button, mode), 3000, clickError)
  return what
}

// The server corrects the item on the mouse cursor with packets mineflayer does not read. Without this a
// cancelled click in a menu or trade leaves the client thinking it still holds something.
function watchCursor(b) {
  const c = b._client
  if (!c || b._cursor) return
  b._cursor = true
  const Item = require('prismarine-item')(b.registry)
  const set = raw => {
    try {
      const win = b.currentWindow || b.inventory
      if (win) win.selectedItem = Item.fromNotch(raw)
    } catch (e) {
      log.dbg('cursor: ' + e.message)
    }
  }
  c.on('set_cursor_item', p => { if (p && 'contents' in p) set(p.contents) })
  c.on('set_slot', p => { if (p && p.windowId === -1 && p.item) set(p.item) })
}

// the confirm button of a trade or menu window, only when exactly one slot fits
const YES = /\b(confirm|accept|ready|agree)/i
const NO = /\b(cancel|deny|decline|not|un|waiting|other|their|partner)/i
async function confirm(b) {
  const win = b.currentWindow
  if (!win) throw new Error('no window open')
  const top = []
  for (let i = 0; i < winEnd(win); i++) if (win.slots[i]) top.push([i, win.slots[i]])
  const fits = read => top.filter(([, it]) => { const s = read(it); return YES.test(s) && !NO.test(s) })
  let hits = fits(fmtItem)
  if (!hits.length) hits = fits(it => loreOf(it).join(' '))
  if (hits.length !== 1) {
    const list = hits.map(([i, it]) => `${i} ${fmtItem(it)}`).join(', ')
    throw new Error(list ? `several buttons fit, use .click <slot>: ${list}` : 'no confirm button found, use .gui')
  }
  return clickSlot(b, String(hits[0][0]), 0, 0)
}

async function equip(b, name) {
  const q = name.toLowerCase()
  if (!q) throw new Error('usage: .equip <item name>')
  const it = b.inventory.items().find(i => fmtItem(i).toLowerCase().includes(q) || i.name.includes(q.replace(/ /g, '_')))
  if (!it) throw new Error(`no item called "${name}"`)
  await b.equip(it, 'hand')
}

async function dropAll(b) {
  for (const it of b.inventory.items()) await soft(b.tossStack(it), 3000, e => log.dbg('drop: ' + e.message))
}

function showInv(b) {
  const held = 36 + (b.quickBarSlot || 0)
  const rows = []
  b.inventory.slots.forEach((it, i) => {
    if (!it || i < 5) return
    const t = i >= 36 && i <= 44 ? 'H' + (i - 36) : i <= 8 ? 'armor' : i === 45 ? 'off' : 's' + i
    rows.push(`${i === held ? '*' : ' '}${t.padEnd(5)} ${fmtItem(it)}`)
  })
  push(`${YELLOW('[INV]')} ${DIM('H0-H8 = hotbar, * = held.  .slot N then .use')}\n` + (rows.join('\n') || '  (empty)'))
}

function useItem(b) {
  b.activateItem()
}

async function dropHeld(b) {
  const it = b.inventory.slots[36 + (b.quickBarSlot || 0)]
  if (it) await soft(b.tossStack(it), 3000, e => log.warn('Drop failed: ' + e.message))
}

module.exports = { slotOf, winTitle, winEnd, loreOf, fmtItem, showWindow, itemInfo, clickSlot, confirm, watchCursor, showInv, useItem, equip, dropHeld, dropAll }
