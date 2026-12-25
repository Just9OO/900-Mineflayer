'use strict'
// Full-screen terminal engine on the alternate screen:
//   row 1        header bar (state, server, version, vitals)
//   rows 2..h-2  scrollable log, or a menu / panel
//   row h-1      hint rule
//   row h        input line
// Everything is drawn from our own buffers and only rows that changed are rewritten, so incoming chat never
// moves your typing, never duplicates, and never pulls you back to the bottom while you read older messages.

const nodeUtil = require('util')
const T = require('./theme')
const W = require('./widgets')
const logfile = require('./logfile')
const { clean } = require('./names')
const { cfg } = require('./config')
const { cw, plainLen, wrapLine, clip } = require('./text')
const { MAX_LINES } = require('./constants')
const { fmtDur, pad2 } = require('./util')

const { R, G, P, DIM, ACCENT, B } = T
const out = process.stdout
const BACK = -1
const CLOSE = -2

const ui = {
  active: false,
  w: out.columns || 80,
  h: out.rows || 24,
  lines: [], // raw log entries (re-wrapped on resize)
  heights: [], // wrapped row count of each entry, so trimming needs no re-wrap
  history: [], // sent lines (Ctrl+P / Ctrl+N)
  hi: 0, // position in history
  rows: [], // wrapped log rows
  off: 0, // rows scrolled up from the bottom (0 = live)
  unread: 0, // messages that arrived while scrolled up
  panel: null, // { build(w, vh) -> { lines, focus }, rows, off } while a menu is open
  sel: null, // active selectable list
  view: null, // live full-screen view (inventory, tab list ...)
  tab: null, // Tab cycling state
  completing: false,
  chars: [], // input line (array of characters)
  cur: 0, // cursor index in chars
  prompt: null, // { q, hidden, done } while a question is being asked
  paste: false,
  timer: null,
  prev: [], // last painted rows, for differential updates
}

// the app wires these up (keeps this module free of session / menu imports)
const hooks = { quit: () => process.exit(0), menu: () => {}, afterPrompt: () => {}, status: () => ({}), line: () => {}, complete: () => [], window: () => {} }

const viewH = () => Math.max(1, ui.h - 3)
const clock = () => { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}` }

// log
function rewrap() {
  const wrapped = ui.lines.map(l => wrapLine(l, ui.w))
  ui.heights = wrapped.map(r => r.length)
  ui.rows = wrapped.flat()
  if (ui.panel) buildPanel()
}

// adds one entry to the log. stamp = timestamp prefix (chat only)
function push(text, stamp) {
  let t = String(text)
    .replace(/\r/g, '')
    .replace(/\t/g, '  ')
    .replace(/\x1b(?!\[[0-9;]*m)/g, '') // server text can't move the cursor or change the screen
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f]/g, '')
    .replace(/§./g, '')
  t = clean(t)
  if (stamp && cfg.timestamps) t = DIM(clock()) + ' ' + t
  const rows = wrapLine(t, ui.w)
  ui.lines.push(t)
  ui.heights.push(rows.length)
  ui.rows.push(...rows)
  if (ui.off > 0) { // reading older messages: keep the view where it is
    ui.off += rows.length
    ui.unread++
  }
  if (ui.lines.length > MAX_LINES) {
    ui.lines.splice(0, 300)
    ui.rows.splice(0, ui.heights.splice(0, 300).reduce((a, n) => a + n, 0))
  }
  redraw()
}

// the last few chat lines, shown under a window so a trade partner's messages are not hidden
const tailLines = (n = 3) => ui.rows.slice(-n)

// system lines: dim time, coloured glyph, message. Also written to bot.log.
function sys(glyph, color, msg, level) {
  push(`${ui.w >= 56 ? DIM(clock()) + ' ' : ''}${color(glyph)} ${msg}`)
  logfile.write(level, msg)
}
const log = {
  info: m => sys(G.info, ACCENT, m, 'INFO'),
  ok: m => sys(G.ok, T.GREEN, m, 'INFO'),
  warn: m => sys(G.warn, T.YELLOW, m, 'WARN'),
  error: m => sys(G.err, T.RED, m, 'ERROR'),
  dbg: m => logfile.write('DEBUG', m), // file only
}

// log entries containing the text (newest last), without colour codes
function search(text, max = 15) {
  const q = text.toLowerCase()
  return ui.lines.map(l => l.replace(/\x1b\[[0-9;]*m/g, '')).filter(l => l.toLowerCase().includes(q)).slice(-max)
}

function clearLog() {
  ui.lines = []
  ui.heights = []
  ui.rows = []
  ui.off = 0
  ui.unread = 0
  redraw(true)
}

// drawing
const STATE_STYLE = {
  online: ['ONLINE', P.ok], joining: ['JOINING', P.warn], reconnecting: ['RECONNECTING', P.warn], offline: ['OFFLINE', P.bad],
}

function header(st) {
  const w = ui.w
  const [label, color] = STATE_STYLE[st.state] || STATE_STYLE.offline
  const tone = (c, t) => T.paint(T.fg(c), t)
  const sep = tone(P.line, ` ${G.sep} `)
  const segs = [tone(color, `${G.dot} ${label}${st.wait ? ' ' + st.wait + 's' : ''}`)]
  if (st.count) segs.push(tone(P.bright, st.count))
  if (st.say) segs.push(tone(P.warn, `say: ${st.say}`))
  if (st.auto) segs.push(tone(P.ok, st.auto))
  if (st.host) segs.push(tone(P.text, st.host))
  if (st.version) segs.push(tone(P.soft, `MC ${st.version}`))
  if (st.hp != null) segs.push(tone(st.hp > 12 ? P.ok : st.hp > 6 ? P.warn : P.bad, `${G.heart} ${st.hp}`) + DIM(`  food ${st.food}`))
  if (st.ping != null) segs.push(tone(P.soft, `${st.ping}ms`))
  if (st.uptime) segs.push(DIM(fmtDur(st.uptime)))
  const badge = T.BADGE('900')
  const full = `${badge} ${B(tone(P.text, 'MINEFLAYER'))}`
  // as many segments as fit beside the badge; the word "MINEFLAYER" only when there is still room
  let right = ''
  for (let n = segs.length; n > 0; n--) {
    const cand = segs.slice(0, n).join(sep) + ' '
    if (plainLen(badge) + plainLen(cand) < w) { right = cand; break }
  }
  const lead = plainLen(full) + plainLen(right) < w ? full : badge
  const gap = Math.max(0, w - plainLen(lead) - plainLen(right))
  return T.onBg(lead + ' '.repeat(gap) + right, `48;5;${P.bar}`)
}

const keys = pairs => ' ' + pairs.map(([k, v]) => `${B(ACCENT(k))} ${DIM(v)}`).join('  ') + ' '

function hintRow(st) {
  const w = ui.w
  const typed = !ui.prompt && !ui.sel ? ui.chars.join('') : ''
  let opts
  if (ui.prompt) opts = [keys([['Enter', 'confirm'], ['Esc', 'cancel']])]
  else if (ui.sel) opts = [keys([['↑↓', 'move'], ['Enter', 'select'], ['1-9', 'jump'], ['Esc', 'back'], ['q', 'close']]), keys([['↑↓', ''], ['Enter', ''], ['Esc', 'back'], ['q', 'close']]), keys([['Esc', 'back']])]
  else if (ui.view) opts = [keys(ui.view.hints), keys([['q', 'close']])]
  else if (ui.panel) opts = [keys([['PgUp/Dn', 'scroll'], ['Esc', 'back']]), keys([['Esc', 'back']])]
  else if (ui.tab) {
    const { matches, i } = ui.tab
    const list = matches.slice(i, i + 6).map((m, n) => (n ? DIM(m) : B(ACCENT(m)))).join('  ')
    opts = [clip(` ${DIM(`${i + 1}/${matches.length}`)}  ${list} `, w - 2)]
  } else if (/^\.\S*$/.test(typed)) opts = [keys([['Tab', 'complete'], ['.help', 'all commands']])]
  else if (ui.off > 0) opts = [` ${T.YELLOW(`${G.down} ${ui.unread} new`)}${keys([['End', 'latest'], ['PgUp/Dn', 'scroll']])}`, ` ${T.YELLOW(`${G.down} ${ui.unread} new`)}${keys([['End', '']])}`]
  else opts = [keys([['Tab', 'menu / name'], ['.help', 'commands'], ['^P', 'history']]), keys([['Tab', 'menu'], ['.help', '']])]
  const t = opts.find(o => plainLen(o) < w) || ''
  let right = ''
  if (!ui.panel && !ui.prompt && !typed && st.action) {
    const room = w - plainLen(t) - 4
    if (room >= 8) right = ' ' + T.SOFT(clip(st.action, room)) + ' '
  }
  const fill = Math.max(0, w - plainLen(t) - plainLen(right))
  return t + T.LINE(G.h.repeat(fill)) + right
}

// the input line, horizontally scrolled so the cursor is always visible
function inputRow() {
  const w = ui.w
  let q = ui.prompt ? ui.prompt.q + ' ' : G.prompt + ' '
  if (plainLen(q) > Math.floor(w / 2)) q = q.slice(0, Math.floor(w / 2) - 1) + ' '
  const pl = plainLen(q)
  const prefix = B(ACCENT(q))
  if (!ui.prompt && ui.view) return { text: prefix + DIM('view open: q closes it'), col: pl + 1 }
  if (!ui.prompt && ui.sel) return { text: prefix + DIM('menu: use the arrow keys'), col: pl + 1 }
  if (!ui.prompt && !ui.chars.length) return { text: prefix + DIM(clip('message, /command or .command', Math.max(0, w - pl - 1))), col: pl + 1 }
  const shown = ui.prompt && ui.prompt.hidden ? ui.chars.map(() => '•') : ui.chars
  const avail = Math.max(1, w - pl - 1)
  const wsum = (a, b) => { let n = 0; for (let i = a; i < b; i++) n += cw(shown[i].codePointAt(0)) || 1; return n }
  let start = 0
  while (start < ui.cur && wsum(start, ui.cur) > avail - 1) start++
  let end = start
  let acc = 0
  while (end < shown.length && acc + (cw(shown[end].codePointAt(0)) || 1) <= avail) { acc += cw(shown[end].codePointAt(0)) || 1; end++ }
  return { text: prefix + shown.slice(start, end).join(''), col: pl + wsum(start, ui.cur) + 1 }
}

function compose() {
  const vh = viewH()
  const v = ui.panel || ui
  const max = Math.max(0, v.rows.length - vh)
  v.off = Math.min(Math.max(v.off, 0), max)
  if (v === ui && ui.off === 0) ui.unread = 0
  const end = v.rows.length - v.off
  let vis = v.rows.slice(Math.max(0, end - vh), end)
  const blanks = Array(vh - vis.length).fill('')
  vis = ui.panel ? vis.concat(blanks) : blanks.concat(vis) // log sticks to the bottom, menus to the top
  const inp = inputRow()
  const st = hooks.status()
  return { rows: [header(st), ...vis, hintRow(st), inp.text], col: inp.col }
}

function paint() {
  ui.timer = null
  if (!ui.active) return
  if (out.writableNeedDrain) { ui.timer = setTimeout(paint, 40); return } // slow terminal: don't pile up writes
  const { rows, col } = compose()
  let o = ''
  for (let i = 0; i < rows.length; i++) {
    if (ui.prev[i] !== rows[i]) { o += `\x1b[${i + 1};1H\x1b[2K${rows[i]}`; ui.prev[i] = rows[i] }
  }
  ui.prev.length = rows.length
  out.write((o ? '\x1b[?25l' + o : '') + `\x1b[${ui.h};${Math.min(col, ui.w)}H` + (o ? '\x1b[?25h' : ''))
}

// now = true paints immediately (typing); otherwise paints are coalesced to ~30 per second (easier on a phone)
function redraw(now) {
  if (!ui.active) return
  if (now) { clearTimeout(ui.timer); return paint() }
  if (!ui.timer) ui.timer = setTimeout(paint, 33)
}

function scrollBy(n) {
  const v = ui.panel || ui
  v.off = Math.min(Math.max(v.off + n, 0), Math.max(0, v.rows.length - viewH()))
  redraw(true)
}

// panels
// build is (w, vh) => { lines, focus } or a plain array of lines
function buildPanel() {
  const p = ui.panel
  const vh = viewH()
  const r = p.build(ui.w, vh)
  const rows = []
  let focusRow = -1
  r.lines.forEach((l, i) => {
    if (i === r.focus) focusRow = rows.length
    rows.push(...wrapLine(l, ui.w))
  })
  p.rows = rows
  p.off = Math.min(p.off, Math.max(0, rows.length - vh))
  if (focusRow >= 0) { // keep the focused row on screen
    let top = Math.max(0, rows.length - vh - p.off)
    if (focusRow < top + 1) top = Math.max(0, focusRow - 1)
    else if (focusRow > top + vh - 2) top = Math.min(Math.max(0, rows.length - vh), focusRow - vh + 2)
    p.off = Math.max(0, rows.length - vh - top)
  }
}

function showPanel(build) {
  ui.panel = { build: typeof build === 'function' ? build : () => ({ lines: build }), rows: [], off: 1e9 }
  buildPanel()
  redraw(true)
}
function hidePanel() {
  ui.panel = null
  redraw(true)
}
function refreshPanel() {
  if (!ui.panel) return
  buildPanel()
  redraw(true)
}

// live views
function openView(view) {
  ui.view = view
  showPanel((w, vh) => view.build(w, vh))
}
function closeView() {
  if (!ui.view) return
  ui.view = null
  hidePanel()
}

// questions & selectable lists
// asks one question on the input line. Resolves with the text ('' on Esc). Anything already typed is kept.
function ask(q, hidden) {
  return new Promise(resolve => {
    const keep = { chars: ui.chars, cur: ui.cur, prompt: ui.prompt }
    ui.chars = []
    ui.cur = 0
    ui.prompt = {
      q, hidden,
      done: v => {
        ui.prompt = keep.prompt
        ui.chars = keep.chars
        ui.cur = keep.cur
        redraw(true)
        resolve(v)
        setImmediate(() => !ui.prompt && hooks.afterPrompt()) // a login request that arrived meanwhile
      },
    }
    redraw(true)
  })
}

const HOTKEYS = [...'123456789abcdefghilmnoprstuvwxyz'] // j/k move, q closes, 0 goes back

// hotkeys follow list position, so they stay put when an item becomes disabled
function withKeys(items) {
  let n = 0
  return items.map(it => {
    if (it.sep) return it
    const k = HOTKEYS[n++]
    return { ...it, key: it.disabled ? undefined : k }
  })
}
const selectable = it => it && !it.sep && !it.disabled

// Shows a menu and resolves with the chosen index, BACK (Esc) or CLOSE (q / Tab).
// spec: { title, crumbs, hero, card(bw), footer, index, items: () => [{ label, hint, desc, value, valueColor, sep, disabled }] }
function choose(spec) {
  return new Promise(resolve => {
    const list = () => withKeys(typeof spec.items === 'function' ? spec.items() : spec.items)
    const first = list().findIndex(selectable)
    const s = {
      items: list,
      index: Math.max(0, first),
      done: v => { if (ui.sel === s) ui.sel = null; redraw(true); resolve(v) },
    }
    const want = spec.index || 0
    if (selectable(s.items()[want])) s.index = want
    ui.sel = s
    showPanel((w, vh) => {
      const items = s.items()
      if (!selectable(items[s.index])) s.index = Math.max(0, items.findIndex(selectable)) // the list changed underneath us
      return W.menuLines(spec, items, s.index, w, vh)
    })
  })
}

function selKey(t) {
  const s = ui.sel
  const items = s.items()
  const move = d => {
    let i = s.index
    for (let n = 0; n < items.length; n++) {
      i = (i + d + items.length) % items.length
      if (selectable(items[i])) break
    }
    s.index = i
    refreshPanel()
  }
  switch (t) {
    case '\x1b[A': case '\x1bOA': case 'k': return move(-1)
    case '\x1b[B': case '\x1bOB': case 'j': return move(1)
    case '\x1b[H': case '\x1b[1~': case '\x1bOH': s.index = Math.max(0, items.findIndex(selectable)); return refreshPanel()
    case '\x1b[F': case '\x1b[4~': case '\x1bOF': { let i = items.length - 1; while (i > 0 && !selectable(items[i])) i--; s.index = Math.max(0, i); return refreshPanel() }
    case '\x1b[5~': return scrollBy(viewH() - 1)
    case '\x1b[6~': return scrollBy(-(viewH() - 1))
    case '\r': case '\n': case '\r\n': if (selectable(items[s.index])) s.done(s.index); return
    case '\x1b': case '\x7f': case '\b': case '\x1b[D': case '\x1bOD': case '0': return s.done(BACK)
    case 'q': case '\t': return s.done(CLOSE)
  }
  const i = items.findIndex(x => selectable(x) && x.key === t)
  if (i >= 0) { s.index = i; s.done(i) }
}

// keyboard
function insert(ch) {
  if (ui.chars.length >= 500) return
  ui.chars.splice(ui.cur++, 0, ch)
  redraw(true)
}

// sent lines can be brought back with Ctrl+P / Ctrl+N. Lines carrying a password are never kept.
const SECRET = /^\s*(@\S+\s+)?[\/.](login|l|register|reg|password)(\s|$)/i
function remember(t) {
  if (!SECRET.test(t) && ui.history[ui.history.length - 1] !== t) ui.history.push(t)
  if (ui.history.length > 50) ui.history.shift()
  ui.hi = ui.history.length
}

function recall(step) {
  if (ui.prompt || !ui.history.length) return
  ui.hi = Math.min(Math.max(ui.hi + step, 0), ui.history.length)
  ui.chars = [...(ui.history[ui.hi] || '')]
  ui.cur = ui.chars.length
  redraw(true)
}

// Tab completes the word before the cursor like the game does: press again for the next match
function applyMatch() {
  const t = ui.tab
  const match = [...t.matches[t.i]]
  ui.chars = [...t.head, ...match, ...t.tail]
  ui.cur = t.head.length + match.length
  t.line = ui.chars.join('')
  redraw(true)
}

async function tabComplete() {
  if (ui.completing) return
  if (ui.tab && ui.tab.line === ui.chars.join('')) {
    ui.tab.i = (ui.tab.i + 1) % ui.tab.matches.length
    return applyMatch()
  }
  let start = ui.cur
  while (start > 0 && ui.chars[start - 1] !== ' ') start--
  const before = ui.chars.slice(0, ui.cur).join('')
  const line = ui.chars.join('')
  ui.completing = true
  try {
    const matches = await hooks.complete(before)
    if (!matches.length || ui.chars.join('') !== line) return // nothing found, or you kept typing
    ui.tab = { head: ui.chars.slice(0, start), tail: ui.chars.slice(ui.cur), matches, i: 0, line: '' }
    applyMatch()
    if (matches.length === 1) {
      if (!ui.tab.tail.length) { ui.chars.push(' '); ui.cur++ }
      ui.tab = null
      redraw(true)
    }
  } finally {
    ui.completing = false
  }
}

function submit() {
  const text = ui.chars.join('')
  if (ui.prompt) return ui.prompt.done(text)
  ui.chars = []
  ui.cur = 0
  ui.off = 0 // sending a message returns to the live view
  ui.unread = 0
  redraw(true)
  const t = text.trim()
  if (t) { remember(t); hooks.line(t) }
}

function textKey(t) {
  if (t === '\r' || t === '\n' || t === '\r\n') return ui.paste ? insert(' ') : submit()
  const empty = ui.chars.length === 0
  switch (t) {
    case '\x7f': case '\b':
      if (ui.cur > 0) { ui.chars.splice(--ui.cur, 1); redraw(true) }
      return
    case '\x1b[3~':
      if (ui.cur < ui.chars.length) { ui.chars.splice(ui.cur, 1); redraw(true) }
      return
    case '\x1b[D': case '\x1bOD': if (ui.cur > 0) { ui.cur--; redraw(true) } return
    case '\x1b[C': case '\x1bOC': if (ui.cur < ui.chars.length) { ui.cur++; redraw(true) } return
    case '\x1b[A': case '\x1bOA': return scrollBy(3)
    case '\x1b[B': case '\x1bOB': return scrollBy(-3)
    case '\x1b[5~': return scrollBy(viewH() - 1)
    case '\x1b[6~': return scrollBy(-(viewH() - 1))
    case '\x1b[H': case '\x1b[1~': case '\x1bOH':
      if (empty) return scrollBy(1e9)
      ui.cur = 0
      return redraw(true)
    case '\x1b[F': case '\x1b[4~': case '\x1bOF':
      if (empty) return scrollBy(-1e9)
      ui.cur = ui.chars.length
      return redraw(true)
    case '\x01': ui.cur = 0; return redraw(true)
    case '\x05': ui.cur = ui.chars.length; return redraw(true)
    case '\x15': ui.chars = []; ui.cur = 0; return redraw(true)
    case '\x17': { // delete the previous word
      let i = ui.cur
      while (i > 0 && ui.chars[i - 1] === ' ') i--
      while (i > 0 && ui.chars[i - 1] !== ' ') i--
      ui.chars.splice(i, ui.cur - i)
      ui.cur = i
      return redraw(true)
    }
    case '\x0c': ui.prev = []; out.write('\x1b[2J'); return redraw(true)
    case '\t':
      if (ui.prompt) return
      return empty ? hooks.menu() : tabComplete()
    case '\x10': return recall(-1)
    case '\x0e': return recall(1)
    case '\x1b':
      if (ui.prompt) return ui.prompt.done('')
      if (ui.off > 0) return scrollBy(-1e9)
      ui.chars = []
      ui.cur = 0
      return redraw(true)
  }
  const cp = t.codePointAt(0)
  if (cp >= 32 && cp !== 127 && t[0] !== '\x1b') insert(t)
}

function key(t) {
  if (t === '\x1b[200~') { ui.paste = true; return } // bracketed paste: a pasted newline must not send the message
  if (t === '\x1b[201~') { ui.paste = false; return }
  if (t === '\x03') return hooks.quit()
  if (t !== '\t') ui.tab = null
  if (ui.prompt) return textKey(t)
  if (ui.view) return void Promise.resolve(ui.view.key(t)).catch(e => log.warn('View: ' + e.message))
  if (ui.sel) return selKey(t)
  textKey(t)
}

const TOKENS = /\x1b\[[0-9;?<>]*[ -/]*[@-~]|\x1bO[@-~]|\r\n|\x1b[\s\S]?|[\s\S]/gu

// start / stop
let ticker = null
function fullRepaint() {
  ui.prev = []
  out.write('\x1b[2J')
}

function sink(...a) {
  const s = a.map(x => (typeof x === 'string' ? x : nodeUtil.inspect(x, { depth: 2, breakLength: 120 }))).join(' ')
  const now = Date.now()
  if (now - sink.t > 1000) { // a library spamming the console must not stall the UI
    if (sink.dropped) logfile.write('WARN', `${sink.dropped} console lines suppressed`)
    sink.t = now
    sink.n = 0
    sink.dropped = 0
  }
  if (++sink.n > 30) { sink.dropped++; return }
  push(DIM(s.length > 500 ? s.slice(0, 500) + '…' : s))
  logfile.write('DEBUG', 'console: ' + s.slice(0, 300))
}
sink.t = 0
sink.n = 0
sink.dropped = 0

const backdrop = T.COLOR && process.env.KEEP_BG !== '1'

function start() {
  ui.active = true
  out.write('\x1b[?1049h\x1b[?2004h') // alternate screen + bracketed paste
  out.write('\x1b]0;900 Mineflayer\x07')
  if (backdrop) out.write(`\x1b]10;${T.BACKDROP.fg}\x07\x1b]11;${T.BACKDROP.bg}\x07`)
  fullRepaint()
  process.stdin.setRawMode(true)
  process.stdin.setEncoding('utf8')
  process.stdin.resume()
  process.stdin.on('data', d => { for (const t of String(d).match(TOKENS) || []) key(t) })
  out.on('resize', () => {
    ui.w = Math.max(20, out.columns || 80)
    ui.h = Math.max(8, out.rows || 24)
    rewrap()
    fullRepaint()
    redraw(true)
  })
  ui.w = Math.max(20, out.columns || 80)
  ui.h = Math.max(8, out.rows || 24)
  rewrap()
  // the header clock / vitals; only rows that changed are written, so an idle tick costs almost nothing
  ticker = setInterval(() => {
    if ((ui.sel || ui.view) && ui.panel && !ui.prompt) buildPanel() // menus and views show live state
    redraw()
  }, 500)
  ticker.unref()
  // nothing may write to the screen behind our back
  console.log = console.info = console.warn = console.error = sink
  process.stderr.write = s => (sink(String(s).trimEnd()), true)
  redraw(true)
}

function stop() {
  if (!ui.active) return
  ui.active = false
  clearInterval(ticker)
  clearTimeout(ui.timer)
  try { out.write((backdrop ? '\x1b]110\x07\x1b]111\x07' : '') + '\x1b[?2004l\x1b[?25h\x1b[?1049l') } catch { /* terminal already gone */ }
  try { process.stdin.setRawMode(false) } catch { /* not a TTY any more */ }
}

module.exports = {
  ui, hooks, log, push, redraw, openView, closeView, search, clearLog, ask, choose, showPanel, hidePanel, refreshPanel, scrollBy, start, stop,
  BACK, CLOSE, viewH, R, tailLines
}
