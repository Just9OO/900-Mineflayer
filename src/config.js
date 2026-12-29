'use strict'
// Persistent settings (config.json next to bot.js). Loaded defensively, saved atomically.

const fs = require('fs')
const path = require('path')
const { VERSION_RE, ENGINES, NAME_RE, RETRY_CHOICES, VIEW_CHOICES, CLIENTS, MAX_BOTS, MIN_BOT_DELAY } = require('./constants')
const { parseAddr, addrStr } = require('./util')

// where settings, logs and schematics live: next to the code, or the app's data folder
const ROOT = process.env.MCBOT_DATA ? path.resolve(process.env.MCBOT_DATA) : path.resolve(__dirname, '..')
const FILE = process.env.MCBOT_CONFIG ? path.resolve(process.env.MCBOT_CONFIG) : path.join(ROOT, 'config.json')

const defaults = () => ({
  username: 'Player' + Math.floor(Math.random() * 9000 + 1000),
  accounts: [], // saved names
  servers: [], // recent servers, "host" or "host:port"
  last: null, // { host, port }
  version: 'auto', // 'auto' | '26.1' | '1.21.11'
  engine: 'auto', // movement: 'auto' or 'sim' (built-in, per-version rules) | 'mineflayer'
  autoReconnect: true,
  maxRetries: 0, // consecutive failed reconnects before giving up (0 = never give up)
  afk: false,
  timestamps: false,
  showChat: true,
  viewDistance: 'tiny', // chunks requested from the server: tiny | short | normal | far (less traffic vs. more terrain)
  resourcePacks: 'accept', // 'accept' | 'deny'
  protocolErrors: false, // show packet decode errors (PartialReadError ...) in the log
  guiView: true, // open server windows as a view automatically
  mention: true, // mark chat lines that contain your name
  bell: false, // and ring the terminal bell for them
  titles: true, // log the big on-screen titles servers send
  autoRespawn: true,
  ignore: [], // chat lines containing one of these are hidden
  onJoin: [], // lines typed automatically after each join
  build: { scaffold: ['dirt', 'cobblestone', 'netherrack'], chests: {}, replace: true },
  glyphs: false, // show resource-pack glyph characters as they are
  hitMs: 0, // .farm: ms between hits, 0 = from the held weapon
  notify: ['key'], // watch words: flagged with a bell
  client: 'main', // 'main' (one account) | 'bots' (many)
  bots: { prefix: 'Bot', names: [], count: 5, delay: 6, password: '', passwords: {}, onJoin: [], afk: false },
  passwords: {}, // "name@host" (or "*") -> password, plain text, only if you choose to save
  account: null, // { uid, email, refreshToken } once signed in to sync settings; null otherwise
})

const cfg = defaults()
const warnings = [] // load problems, shown in the log once the UI is up
let onError = () => {}

function normalize() {
  if (!(cfg.account && typeof cfg.account.uid === 'string' && typeof cfg.account.refreshToken === 'string')) cfg.account = null
  const list = v => (Array.isArray(v) ? v : [])
  const flag = (k, d) => { if (typeof cfg[k] !== 'boolean') cfg[k] = d }
  if (!NAME_RE.test(cfg.username)) cfg.username = defaults().username
  cfg.accounts = list(cfg.accounts).filter(n => typeof n === 'string' && NAME_RE.test(n)).slice(-20)
  cfg.servers = list(cfg.servers).filter(s => typeof s === 'string' && parseAddr(s)).slice(0, 8)
  if (!(cfg.last && typeof cfg.last.host === 'string' && parseAddr(addrStr(cfg.last.host, cfg.last.port)))) cfg.last = null
  if (cfg.version !== 'auto' && !(typeof cfg.version === 'string' && VERSION_RE.test(cfg.version))) cfg.version = 'auto'
  if (!ENGINES.includes(cfg.engine)) cfg.engine = 'auto'
  if (!VIEW_CHOICES.includes(cfg.viewDistance)) cfg.viewDistance = 'tiny'
  if (!['accept', 'deny'].includes(cfg.resourcePacks)) cfg.resourcePacks = 'accept'
  if (!RETRY_CHOICES.includes(cfg.maxRetries)) cfg.maxRetries = 0
  flag('autoReconnect', true)
  flag('afk', false)
  flag('timestamps', false)
  flag('showChat', true)
  flag('protocolErrors', false)
  flag('guiView', true)
  flag('mention', true)
  flag('bell', false)
  flag('titles', true)
  flag('autoRespawn', true)
  flag('glyphs', false)
  const bd = cfg.build && typeof cfg.build === 'object' ? cfg.build : {}
  const scaffold = list(bd.scaffold).filter(x => typeof x === 'string' && x)
  cfg.build = {
    scaffold: scaffold.length ? scaffold.slice(0, 6) : defaults().build.scaffold,
    chests: Object.fromEntries(Object.entries(bd.chests || {}).map(([k, v]) => [k, list(v).filter(p => Array.isArray(p) && p.length === 3 && p.every(Number.isInteger)).slice(-100)])),
    replace: bd.replace !== false,
  }
  if (!(Number.isInteger(cfg.hitMs) && cfg.hitMs >= 0 && cfg.hitMs <= 5000)) cfg.hitMs = 0
  cfg.ignore = list(cfg.ignore).filter(x => typeof x === 'string' && x).slice(0, 30)
  cfg.onJoin = list(cfg.onJoin).filter(x => typeof x === 'string' && x).slice(0, 10)
  const pw = cfg.passwords && typeof cfg.passwords === 'object' && !Array.isArray(cfg.passwords) ? cfg.passwords : {}
  cfg.passwords = Object.fromEntries(Object.entries(pw).filter(([, v]) => typeof v === 'string'))
  cfg.notify = list(cfg.notify).filter(x => typeof x === 'string' && x).slice(0, 20)
  if (!CLIENTS.includes(cfg.client)) cfg.client = 'main'
  const d = defaults().bots
  const b = { ...d, ...(cfg.bots && typeof cfg.bots === 'object' ? cfg.bots : {}) }
  const whole = (v, lo, hi, dflt) => (Number.isInteger(v) && v >= lo && v <= hi ? v : dflt)
  b.prefix = /^[A-Za-z0-9_]{2,12}$/.test(b.prefix) ? b.prefix : d.prefix
  b.names = list(b.names).filter(n => typeof n === 'string' && NAME_RE.test(n)).slice(0, MAX_BOTS)
  b.count = whole(b.count, 1, MAX_BOTS, d.count)
  b.delay = whole(b.delay, MIN_BOT_DELAY, 60, d.delay)
  b.password = typeof b.password === 'string' ? b.password : ''
  b.passwords = Object.fromEntries(Object.entries(b.passwords || {}).filter(([, v]) => typeof v === 'string'))
  b.onJoin = list(b.onJoin).filter(x => typeof x === 'string' && x).slice(0, 10)
  b.afk = b.afk === true
  cfg.bots = b
}

function load() {
  let raw
  try {
    raw = fs.readFileSync(FILE, 'utf8')
  } catch (e) {
    if (e.code !== 'ENOENT') warnings.push(`Could not read ${path.basename(FILE)}: ${e.message}`)
    return normalize()
  }
  try {
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not a JSON object')
    Object.assign(cfg, data)
  } catch (e) {
    // never overwrite a file we could not read: keep a copy so saved passwords are not lost
    const bak = `${FILE}.corrupt-${Date.now()}`
    try {
      fs.copyFileSync(FILE, bak)
      warnings.push(`${path.basename(FILE)} is unreadable (${e.message}). Backed up as ${path.basename(bak)}; using defaults.`)
    } catch (e2) {
      warnings.push(`${path.basename(FILE)} is unreadable (${e.message}) and could not be backed up: ${e2.message}`)
    }
  }
  normalize()
}

let failedOnce = false
let onSaved = () => {}
function save() {
  const tmp = FILE + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 1), { mode: 0o600 })
    fs.renameSync(tmp, FILE)
    try { fs.chmodSync(FILE, 0o600) } catch { /* not supported on this platform */ }
    failedOnce = false
    onSaved()
  } catch (e) {
    if (!failedOnce) onError(`Could not save settings: ${e.message}`)
    failedOnce = true
  }
}

function remember(name) {
  if (cfg.accounts.includes(name)) return
  cfg.accounts.push(name)
  if (cfg.accounts.length > 20) cfg.accounts.shift()
  save()
}

function rememberServer(host, port) {
  const a = addrStr(host, port)
  cfg.servers = [a, ...cfg.servers.filter(x => x !== a)].slice(0, 8)
  save()
}

load()

module.exports = {
  cfg, warnings, ROOT, FILE, save, defaults, normalize, remember, rememberServer,
  setErrorHandler: fn => { onError = fn },
  setSaveHandler: fn => { onSaved = fn },
}
