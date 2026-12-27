'use strict'
// Headless implementation of the UI interface the engine expects (see ../ui-terminal.js). Instead of drawing,
// it turns log lines, questions and menus into events for the graphical front end.

const logfile = require('../logfile')
const { clean } = require('../names')

const BACK = -1
const CLOSE = -2
const KEEP = 1200

// the fields engine code reads before it opens something on its own
const ui = { active: true, w: 100, h: 40, lines: [], chars: [], sel: null, view: null, prompt: null, panel: null }
const hooks = { quit: () => process.exit(0), menu: () => {}, afterPrompt: () => {}, status: () => ({}), line: () => {}, complete: () => [], window: () => {} }

let emit = () => {}
const setEmitter = fn => { emit = fn }

let seq = 0
const entries = []

// passwords must never reach the log view, whatever produced the line
const SECRET = /((?:^|[\s"'>:])[\\/.](?:login|l|register|reg|changepassword|changepw|password)[ \t]+)(?!<)(\S+(?:[ \t]+\S+)?)/gi
const redact = s => String(s).replace(SECRET, '$1••••')

function add(level, text) {
  let t = clean(redact(String(text).replace(/\r/g, '').replace(/§./g, '')))
    .replace(/\x1b(?!\[[0-9;]*m)/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f]/g, '')
  if (t.length > 6000) t = t.slice(0, 6000) + '…'
  const e = { n: ++seq, t: Date.now(), level, text: t }
  entries.push(e)
  if (entries.length > KEEP) entries.splice(0, 200)
  emit({ ev: 'log', entry: e })
}

// chat lines are pushed with stamp = true, everything else is command output
const push = (text, stamp) => add(stamp ? 'chat' : 'output', text)
const sys = (level, fileLevel) => m => {
  add(level, m)
  logfile.write(fileLevel, redact(m))
}
const log = {
  info: sys('info', 'INFO'),
  ok: sys('ok', 'INFO'),
  warn: sys('warn', 'WARN'),
  error: sys('error', 'ERROR'),
  dbg: m => { add('debug', m); logfile.write('DEBUG', redact(m)) },
}

const plain = s => s.replace(/\x1b\[[0-9;]*m/g, '')
const search = (text, max = 15) => entries.map(e => plain(e.text)).filter(l => l.toLowerCase().includes(text.toLowerCase())).slice(-max)
function clearLog() {
  entries.length = 0
  emit({ ev: 'cleared' })
}

// questions and pick lists wait for the front end to answer
let askId = 0
const waiting = new Map()

function question(msg, fallback) {
  return new Promise(resolve => {
    const id = ++askId
    const full = { ...msg, id }
    waiting.set(id, { msg: full, resolve, fallback })
    emit(full)
  })
}

function ask(q, hidden) {
  ui.prompt = { q }
  return question({ ev: 'prompt', q: plain(q), hidden: !!hidden }, '').then(v => {
    ui.prompt = null
    setImmediate(() => hooks.afterPrompt())
    return String(v == null ? '' : v)
  })
}

function choose(spec) {
  const items = (typeof spec.items === 'function' ? spec.items() : spec.items)
    .map((it, index) => ({ index, label: it.label && plain(String(it.label)), hint: it.hint && plain(String(it.hint)), value: it.value && String(it.value), sep: !!it.sep, disabled: !!it.disabled }))
  return question({ ev: 'choose', title: spec.title, items }, BACK).then(v => (Number.isInteger(v) ? v : BACK))
}

function answer(id, value) {
  const w = waiting.get(id)
  if (!w) return
  waiting.delete(id)
  w.resolve(value)
}
const pending = () => [...waiting.values()].map(w => w.msg)

// a terminal view (inventory, window, bot list ...) becomes a page change in the app
const openView = view => emit({ ev: 'nav', route: (view && view.route) || 'console' })

const noop = () => {}

module.exports = {
  ui, hooks, log, push, redraw: () => emit({ ev: 'dirty' }), openView, closeView: noop, search, clearLog, ask, choose,
  showPanel: noop, hidePanel: noop, refreshPanel: noop, scrollBy: noop, start: noop, stop: noop,
  BACK, CLOSE, viewH: () => 37, R: '\x1b[0m', tailLines: () => [],
  setEmitter, answer, pending, entries: () => entries.slice(), redact,
}
