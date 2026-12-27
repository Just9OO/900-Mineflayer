'use strict'
// Full-screen live views: inventory, server window (chest / menu), tab list, scoreboard.
// A view is { build(w, vh) -> { lines, focus }, key(t), hints }. The UI rebuilds it every half second.

const { S } = require('./state')
const { openView, closeView, refreshPanel, log, scrollBy, viewH, ask, hooks, tailLines } = require('./ui')
const { box, boxWidth, marginFor } = require('./widgets')
const { fmtItem, clickSlot, confirm, winTitle, winEnd, loreOf } = require('./gui')
const { plainLen, padTo, clip } = require('./text')
const { strip, soft, clamp } = require('./util')
const T = require('./theme')
const { cfg } = require('./config')

// the bot the views look at: the Main client's, or the one picked in the Bots client
const cur = () => (cfg.client === 'bots' ? S.viewBot : S.bot)

const { B, DIM, ACCENT, SOFT, G, P } = T

// "diamond_sword" -> "Dswo": enough to recognise an item in a 4 column cell
const short = name => {
  const w = String(name).split('_')
  return w.length === 1 ? w[0].slice(0, 4) : w[0][0].toUpperCase() + w[w.length - 1].slice(0, 3)
}

function cell(it, sel, size) {
  const n = size - 1
  const name = (it ? short(it.name) : '·').slice(0, n).padEnd(n)
  const count = (it && it.count > 1 ? (n > 2 ? `x${it.count}` : String(it.count)) : '').slice(0, n).padEnd(n)
  if (sel) {
    const hi = s => T.paint(`1;48;5;${P.badge};38;5;${P.bright}`, s)
    return [hi(name) + ' ', hi(count) + ' ']
  }
  return [(it ? name : DIM(name)) + ' ', DIM(count) + ' ']
}

// sections: [{ label, slots: [slot numbers], cols }]. The cursor is (section, index).
function grid(sections, items, pos, size) {
  const body = []
  let focus = 0
  sections.forEach((s, si) => {
    body.push(B(ACCENT(s.label)))
    for (let i = 0; i < s.slots.length; i += s.cols) {
      const top = []
      const bottom = []
      s.slots.slice(i, i + s.cols).forEach((slot, j) => {
        const sel = si === pos.s && i + j === pos.i
        if (sel) focus = body.length
        const [a, b] = cell(items[slot], sel, size)
        top.push(a)
        bottom.push(b)
      })
      body.push(top.join(''), bottom.join(''))
    }
  })
  return { body, focus }
}

function detail(it, slot) {
  if (!it) return [DIM(`slot ${slot}: empty`)]
  return [`${B(fmtItem(it))}`, DIM(`slot ${slot}  ·  ${it.name}`), ...loreOf(it).slice(0, 4).map(l => SOFT(l))]
}

// narrow screens (a phone held upright) use the whole width, so nine columns still fit
const viewWidth = w => (w < 56 ? w : boxWidth(w))

function frame(title, body, w, focus = 0, foot = []) {
  const bw = viewWidth(w)
  const margin = marginFor(w, bw)
  const lines = ['', ...box(title, body, bw), ...foot.map(l => clip(l, bw))]
  return { lines: lines.map(l => margin + l), focus: focus + 2 }
}

// shared keys for the two slot views
function slotView(title, layout, actions, hints, route = 'items') {
  const pos = { s: 0, i: 0 }
  let note = ''
  let asList = false
  const current = () => {
    const l = layout()
    if (!l) return null
    pos.s = clamp(pos.s, 0, l.sections.length - 1)
    pos.i = clamp(pos.i, 0, l.sections[pos.s].slots.length - 1)
    return { ...l, slot: l.sections[pos.s].slots[pos.i] }
  }
  const move = (dx, dy) => {
    const l = current()
    if (!l) return
    const sec = l.sections[pos.s]
    let i = pos.i + dx + dy * sec.cols
    if (dy > 0 && i >= sec.slots.length && pos.s < l.sections.length - 1) { pos.s++; i = pos.i % sec.cols }
    else if (dy < 0 && i < 0 && pos.s > 0) { pos.s--; i = l.sections[pos.s].slots.length - 1 }
    pos.i = clamp(i, 0, l.sections[pos.s].slots.length - 1)
  }
  // list mode: only the filled slots, with their full names
  const filled = l => l.sections.flatMap((s, si) => s.slots.map((slot, i) => ({ s: si, i, slot, label: s.label }))).filter(x => l.items[x.slot])
  const moveList = d => {
    const l = current()
    if (!l) return
    const all = filled(l)
    if (!all.length) return
    const at = all.findIndex(x => x.s === pos.s && x.i === pos.i)
    const next = all[clamp(at < 0 ? 0 : at + d, 0, all.length - 1)]
    pos.s = next.s
    pos.i = next.i
  }
  const listBody = l => {
    const body = []
    let focus = 0
    let label = ''
    for (const x of filled(l)) {
      if (x.label !== label) body.push(B(ACCENT((label = x.label))))
      const sel = x.s === pos.s && x.i === pos.i
      if (sel) focus = body.length
      body.push(`${sel ? ACCENT(G.arrow) : ' '} ${DIM(String(x.slot).padStart(2))} ${sel ? B(fmtItem(l.items[x.slot])) : fmtItem(l.items[x.slot])}`)
    }
    return { body: body.length ? body : [DIM('No items.')], focus }
  }
  const view = {
    route,
    hints,
    build(w) {
      const l = current()
      if (!l) return frame(title(), [DIM('Nothing to show (not connected, or the window closed).')], w)
      const size = clamp(Math.floor((viewWidth(w) - 4) / 9), 3, 5)
      const g = asList ? listBody(l) : grid(l.sections, l.items, pos, size)
      const info = detail(l.items[l.slot], l.slot)
      const cursor = l.cursor ? [T.YELLOW(`On cursor: ${fmtItem(l.cursor)}`)] : []
      const head = [info[0], ...cursor, ...(note ? [ACCENT(note)] : [])] // the selected item stays above the grid
      const tail = tailLines().map(x => clip(x, viewWidth(w) - 4))
      return frame(title(), [...head, ...g.body, ...(info.length > 1 ? [DIM(G.h.repeat(20)), ...info.slice(1)] : []), ...(tail.length ? [DIM(G.h.repeat(20)), ...tail] : [])], w, g.focus + head.length)
    },
    async key(t) {
      switch (t) {
        case '\x1b[A': case '\x1bOA': case 'k': if (asList) moveList(-1); else move(0, -1); break
        case '\x1b[B': case '\x1bOB': case 'j': if (asList) moveList(1); else move(0, 1); break
        case '\x1b[C': case '\x1bOC': case 'l': if (!asList) move(1, 0); break
        case '\x1b[D': case '\x1bOD': case 'h': if (!asList) move(-1, 0); break
        case '\x1b[5~': return scrollBy(viewH() - 1)
        case '\x1b[6~': return scrollBy(-(viewH() - 1))
        case 'v': asList = !asList; if (asList) moveList(0); break
        case 't': { // chat or run a command without leaving the window
          const line = (await ask('Say or command:')).trim()
          if (line) hooks.line(line)
          break
        }
        case '\x1b': case 'q': case '\t': return closeView()
        default: {
          const l = current()
          if (l && actions[t]) {
            try { note = (await actions[t](cur(), l.slot, l.items[l.slot])) || '' } catch (e) { note = e.message }
          }
        }
      }
      refreshPanel()
    },
  }
  return view
}

const range = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i)

// inventory
function inventory() {
  const layout = () => {
    const b = cur()
    if (!b || !b.inventory) return null
    const items = b.inventory.slots
    return {
      items,
      sections: [
        { label: 'Armor and off-hand', cols: 9, slots: [5, 6, 7, 8, ...(items.length > 45 ? [45] : [])] },
        { label: 'Inventory', cols: 9, slots: range(9, 36) },
        { label: 'Hotbar', cols: 9, slots: range(36, 45) },
      ],
    }
  }
  const hold = async (b, slot, it) => {
    if (slot >= 36 && slot <= 44) { b.setQuickBarSlot(slot - 36); return `holding hotbar ${slot - 36}` }
    if (!it) return 'empty slot'
    let err = ''
    await soft(b.equip(it, 'hand'), 4000, e => { err = e.message })
    return err ? `could not move it: ${err}` : `moved to hand: ${fmtItem(it)}`
  }
  const use = async (b, slot, it) => {
    const said = await hold(b, slot, it)
    b.activateItem()
    return `${said}, right-clicked`
  }
  const drop = async (b, slot, it) => {
    if (!it) return 'empty slot'
    let err = ''
    await soft(b.tossStack(it), 4000, e => { err = e.message })
    return err ? `drop failed: ${err}` : `dropped ${fmtItem(it)}`
  }
  openView(slotView(() => 'Inventory', layout, { '\r': hold, u: use, d: drop },
    [['Enter', 'hold'], ['u', 'use'], ['d', 'drop'], ['v', 'list'], ['q', 'close']]))
}

// server window (chest, lobby menu ...)
function serverWindow() {
  const win = () => cur() && cur().currentWindow
  if (!win()) return log.warn('No window open. Right-click the item that opens it (.use), then .gui')
  const layout = () => {
    const w = win()
    if (!w) return null
    const end = winEnd(w)
    const sections = [{ label: `Window (${end} slots)`, cols: end === 9 && /dispenser|dropper|3x3/.test(String(w.type)) ? 3 : 9, slots: range(0, end) }]
    if (w.slots.length > end) sections.push({ label: 'Your inventory', cols: 9, slots: range(end, w.slots.length) })
    return { items: w.slots, sections, cursor: w.selectedItem }
  }
  const click = (button, mode) => async (b, slot) => clickSlot(b, String(slot), button, mode)
  const shut = async b => {
    b.closeWindow(b.currentWindow)
    closeView()
    return ''
  }
  const yes = b => confirm(b)
  openView(slotView(() => (win() ? winTitle(win()) : 'Window'), layout, { '\r': click(0, 0), r: click(1, 0), s: click(0, 1), y: yes, x: shut },
    [['Enter', 'click'], ['s', 'shift'], ['r', 'right'], ['t', 'type'], ['y', 'confirm'], ['v', 'list'], ['x', 'cancel'], ['q', 'back']]))
}

// read-only views
function textView(title, rows, hints = [['↑↓', 'scroll'], ['q', 'close']]) {
  openView({
    route: 'world',
    hints,
    build(w) {
      const b = cur()
      const inner = viewWidth(w) - 4
      return { ...frame(title, b && b.entity ? rows(b, inner) : [DIM('Not connected.')], w), focus: -1 }
    },
    key(t) {
      switch (t) {
        case '\x1b[A': case '\x1bOA': case 'k': return scrollBy(2)
        case '\x1b[B': case '\x1bOB': case 'j': return scrollBy(-2)
        case '\x1b[5~': return scrollBy(viewH() - 1)
        case '\x1b[6~': return scrollBy(-(viewH() - 1))
        case '\x1b': case 'q': case '\t': return closeView()
      }
    },
  })
  scrollBy(1e9) // start at the top
}

const chat = m => {
  if (!m) return ''
  try { return (typeof m.toAnsi === 'function' ? m.toAnsi() : String(m)).replace(/\s+$/, '') } catch { return '' }
}
const pingTone = ms => (ms < 100 ? T.GREEN : ms < 250 ? T.YELLOW : T.RED)(`${ms}ms`)

function tabList() {
  textView('Tab list', (b, inner) => {
    const players = Object.values(b.players || {}).sort((x, y) => x.username.localeCompare(y.username))
    const cols = inner >= 56 ? 2 : 1
    const cw = Math.floor(inner / cols)
    const entry = p => {
      let shown = chat(p.displayName) || p.username
      const team = b.teamMap && b.teamMap[p.username] // rank prefixes and suffixes live on the team
      if (team && shown === p.username) {
        try { shown = chat(team.displayName(p.username)) || shown } catch { /* odd team data */ }
      }
      const ping = p.ping != null ? pingTone(p.ping) : ''
      const name = clip(shown, cw - plainLen(ping) - 2)
      return padTo(`${name}${T.R}`, cw - plainLen(ping) - 1) + ping + ' '
    }
    const out = []
    const header = chat(b.tablist && b.tablist.header)
    const footer = chat(b.tablist && b.tablist.footer)
    if (header.trim()) out.push(...header.split('\n'), '')
    out.push(B(ACCENT(`${players.length} players`)))
    for (let i = 0; i < players.length; i += cols) out.push(players.slice(i, i + cols).map(entry).join(''))
    if (footer.trim()) out.push('', ...footer.split('\n'))
    return out
  })
}

function scoreboard() {
  textView('Scoreboard', b => {
    const side = b.scoreboard && b.scoreboard.sidebar
    if (!side) return [DIM('The server is not showing a sidebar.')]
    const lines = (side.items || []).map(i => `${chat(i.displayName) || strip(i.name)}${T.R}`)
    return [B(strip(String(side.title || side.name || ''))), '', ...lines]
  })
}

module.exports = { inventory, serverWindow, tabList, scoreboard }
