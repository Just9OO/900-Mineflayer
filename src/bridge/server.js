'use strict'
// Engine process of the desktop and Android apps. It runs the same bot code as the terminal client and talks
// to the graphical front end with one JSON message per line (Android) or per IPC message (desktop).
//
//   front end -> engine   { "id": 1, "method": "connect", "params": { ... } }
//   engine -> front end   { "ev": "result", "id": 1, "ok": true, "data": ... }
//                         { "ev": "state" | "log" | "prompt" | "choose" | "nav" | "notify" | "cleared" | "ready", ... }

process.env.MCBOT_APP = '1'

const parentPort = process.parentPort || null // set inside an Electron utility process
const PLATFORM = process.env.MCBOT_PLATFORM || ''
const rawWrite = process.stdout.write.bind(process.stdout)
let active = true // false while the app is in the background: state and log events are not sent
let bellHandler = () => {}

function emit(msg) {
  if (!active && (msg.ev === 'log' || msg.ev === 'state')) return
  try {
    if (parentPort) parentPort.postMessage(msg)
    else rawWrite(JSON.stringify(msg) + '\n')
  } catch (e) {
    process.stderr.write('emit failed: ' + e.message + '\n')
  }
}

// stdout carries the protocol, so nothing else may write to it. The terminal bell means "tell the user".
process.stdout.write = chunk => {
  if (String(chunk) === '\x07') bellHandler()
  else process.stderr.write(String(chunk))
  return true
}
process.stdout.on('error', () => process.exit(0))
console.log = console.info = console.warn = console.error = (...a) => process.stderr.write(a.map(String).join(' ').slice(0, 500) + '\n')

const dns = require('dns')
function useDns(list) {
  const servers = (list || []).filter(x => typeof x === 'string' && x)
  if (!servers.length) return
  try { dns.setServers(servers) } catch (e) { process.stderr.write('dns: ' + e.message + '\n') }
}
// Android has no resolv.conf, so the app passes the system's DNS servers (needed for SRV records)
useDns((process.env.MCBOT_DNS || '').split(','))

const fs = require('fs')
const path = require('path')
const config = require('../config')
const { cfg, save } = config
const ui = require('../ui')
const logfile = require('../logfile')
const secrets = require('../secrets')
const { S } = require('../state')
const session = require('../session')
const commands = require('../commands')
const swarm = require('../swarm')
const botcommands = require('../botcommands')
const auto = require('../auto')
const builder = require('../builder')
const chests = require('../chests')
const combat = require('../combat')
const actions = require('../actions')
const gui = require('../gui')
const names = require('../names')
const links = require('../links')
const cloud = require('../cloud')
const update = require('../update')
const { targets, one } = require('../targets')
const { safeAhead } = require('../movement')
const { makeCompleter } = require('../complete')
const C = require('../constants')
const { allow, parseAddr, addrStr, soft, rad, strip } = require('../util')

const { log } = ui
ui.setEmitter(msg => (msg.ev === 'dirty' ? dirty() : emit(msg)))

// ---------- wiring, as in app.js ----------
const bots = () => cfg.client === 'bots'
const botNow = () => { const r = swarm.watchedRec(); return r && r.spawned ? r.bot : null }
const complete = makeCompleter(
  () => commands.active().map(c => c.n),
  () => (bots() ? botNow() : S.spawned ? S.bot : null),
  () => (bots() ? swarm.all().map(r => r.name) : []),
)
config.setErrorHandler(m => log.warn(m))
ui.hooks.quit = () => quit()
ui.hooks.menu = () => emit({ ev: 'nav', route: 'control' })
ui.hooks.window = () => emit({ ev: 'nav', route: 'items', reason: 'window' })
ui.hooks.afterPrompt = session.afterPrompt
ui.hooks.line = line => Promise.resolve(commands.handleLine(line)).catch(e => log.warn('Error: ' + (e && e.message)))
auto.setRunner((line, t) => {
  if (!bots()) return ui.hooks.line(line)
  const r = swarm.get(t.name)
  if (!r) return
  if (line[0] === '.') botcommands.runFor(r, line).catch(e => log.dbg('repeat: ' + e.message))
  else swarm.chat(r, line)
})

bellHandler = () => {
  const last = ui.entries().pop()
  if (last && allow('notify', 3000)) emit({ ev: 'notify', title: '900 Mineflayer', body: last.text.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 200) })
}

// ---------- snapshots ----------
const isOnline = () => (bots() ? swarm.online().length > 0 : !!(S.bot && S.spawned))

function activity() {
  const out = []
  if (builder.running()) {
    const p = builder.progress()
    out.push(`Building ${p.placed}/${p.total}`)
  }
  const rules = auto.describe()
  if (rules.length) out.push(...rules)
  if (S.task) out.push('Walking to target')
  if (S.moving) out.push('Moving')
  if (swarm.paused()) out.push('Join queue paused: ' + swarm.paused())
  if (out.length) return out.join(' · ')
  return isOnline() ? 'Idle' : 'Not connected'
}

// settings as shown to the front end: saved passwords never leave the engine
function safeConfig() {
  const c = JSON.parse(JSON.stringify(cfg))
  c.savedPasswords = Object.keys(c.passwords || {})
  delete c.passwords
  c.bots.hasPassword = swarm.hasPassword()
  c.bots.ownPasswords = Object.keys(c.bots.passwords || {})
  delete c.bots.password
  delete c.bots.passwords
  return c
}

function position() {
  const t = one('', undefined)
  if (!t || !t.bot.entity) return null
  const p = t.bot.entity.position
  return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, z: Math.round(p.z * 10) / 10, yaw: Math.round((t.bot.entity.yaw * 180) / Math.PI), name: t.name || S.name }
}

function botRows() {
  const watched = swarm.watchedRec()
  return swarm.all().map(r => ({
    name: r.name,
    state: r.state || 'off',
    note: String(r.note || '').slice(0, 120),
    wait: r.state === 'waiting' ? Math.max(0, Math.ceil((r.nextAt - Date.now()) / 1000)) : 0,
    hp: r.bot && r.spawned ? Math.round(r.bot.health || 0) : null,
    ping: r.bot && r.spawned && r.bot.player ? r.bot.player.ping : null,
    uptime: r.spawned ? Date.now() - r.spawnedAt : 0,
    hits: r.hits || 0,
    watched: r === watched,
  }))
}

function state() {
  const conn = bots() ? swarm.status() : session.status()
  const main = !bots() && S.bot && S.spawned ? S.bot : null
  const eyes = main || (bots() ? botNow() : null)
  const p = builder.progress()
  const windowBot = bots() ? botNow() : main
  return {
    client: cfg.client,
    conn,
    username: bots() ? swarm.status().count : S.bot ? S.name : cfg.username,
    activity: activity(),
    address: conn.host || (cfg.last ? addrStr(cfg.last.host, cfg.last.port) : ''),
    server: eyes ? { brand: (eyes.game && eyes.game.serverBrand) || '', players: Object.keys(eyes.players || {}).length, mode: (eyes.game && eyes.game.gameMode) || '' } : null,
    position: position(),
    bots: bots() ? botRows() : [],
    window: windowBot && windowBot.currentWindow ? gui.winTitle(windowBot.currentWindow) : '',
    build: { total: p.total, placed: p.placed, left: p.left, running: p.running, missing: p.missing.slice(0, 12), failed: p.failed.length },
    auto: auto.describe(),
    memory: process.memoryUsage().rss,
    wantsConnection: bots() ? swarm.busy() : !S.stopped,
  }
}

let lastState = ''
let dirtyTimer = null
function sendState(force) {
  clearTimeout(dirtyTimer)
  dirtyTimer = null
  let s
  try { s = state() } catch (e) { return logfile.write('ERROR', 'state: ' + e.stack) }
  const json = JSON.stringify({ ...s, memory: 0 })
  if (!force && json === lastState) return
  lastState = json
  emit({ ev: 'state', data: s })
}
function dirty() {
  if (!dirtyTimer) dirtyTimer = setTimeout(sendState, 150)
}

// the app shell (notification, lifecycle) needs to know about connection changes even in the background
let lastStatus = ''
function watchStatus() {
  const conn = bots() ? swarm.status() : session.status()
  const want = bots() ? swarm.busy() : !S.stopped
  const text = [conn.state, conn.host || '', conn.count || '', want ? 1 : 0].join('|')
  if (text === lastStatus) return
  const before = lastStatus.split('|')[0]
  lastStatus = text
  emit({ ev: 'status', state: conn.state, host: conn.host || '', count: conn.count || '', wantsConnection: want, dropped: before === 'online' && conn.state !== 'online' && want })
}
setInterval(() => {
  watchStatus()
  if (active) sendState()
}, 1000)

// ---------- items and world ----------
function slot(it, i) {
  if (!it) return null
  let custom = ''
  try { custom = names.itemName(it) } catch { /* odd component */ }
  return { i, name: it.name, label: strip(it.displayName || it.name), custom, count: it.count, lore: gui.loreOf(it).slice(0, 12) }
}
const slots = list => Array.from(list, (it, i) => slot(it, i))

function viewBot(name) {
  const t = one(name || '', undefined)
  if (t) S.viewBot = t.bot
  return t
}

function items({ bot }) {
  const t = viewBot(bot)
  if (!t || !t.bot.inventory) return null
  const b = t.bot
  const win = b.currentWindow
  return {
    bot: t.name,
    held: 36 + (b.quickBarSlot || 0),
    inventory: slots(b.inventory.slots),
    size: b.inventory.slots.length,
    window: win ? { title: gui.winTitle(win), end: gui.winEnd(win), size: win.slots.length, slots: slots(win.slots), cursor: slot(win.selectedItem, -1) } : null,
  }
}

const ansi = m => {
  if (!m) return ''
  try { return (typeof m.toAnsi === 'function' ? m.toAnsi() : String(m)).replace(/\s+$/, '') } catch { return '' }
}

function world({ bot }) {
  const t = viewBot(bot)
  if (!t) return null
  const b = t.bot
  const me = b.entity.position
  const players = Object.values(b.players || {}).slice(0, 300).map(p => {
    let shown = ansi(p.displayName) || p.username
    const team = b.teamMap && b.teamMap[p.username]
    if (team && shown === p.username) {
      try { shown = ansi(team.displayName(p.username)) || shown } catch { /* odd team data */ }
    }
    return { name: p.username, shown, ping: p.ping }
  }).sort((x, y) => x.name.localeCompare(y.name))
  const side = b.scoreboard && b.scoreboard.sidebar
  return {
    bot: t.name,
    header: ansi(b.tablist && b.tablist.header),
    footer: ansi(b.tablist && b.tablist.footer),
    players,
    board: side ? { title: strip(String(side.title || side.name || '')), lines: (side.items || []).map(i => ansi(i.displayName) || strip(i.name)) } : null,
    nearby: Object.values(b.entities || {}).filter(e => e !== b.entity && e.position)
      .map(e => ({ name: String(e.type === 'player' ? e.username || e.name : e.displayName || e.name || e.type), type: e.type, dist: Math.round(e.position.distanceTo(me)) }))
      .filter(e => e.dist <= 40).sort((x, y) => x.dist - y.dist).slice(0, 30),
    mobs: combat.survey(b).map(g => ({ name: g.name, tag: g.tag, count: g.count, dist: Math.round(g.dist) })),
    links: links.list(bots() ? t.name : '').map(x => ({ cmd: x.cmd, label: x.label })).reverse(),
    chests: chests.list(S.host || (swarm.server() || {}).host || 'local'),
  }
}

// ---------- controls ----------
const releaseTimers = new Map()
const HOLD = ['forward', 'back', 'left', 'right', 'jump']

// held buttons release by themselves unless the front end keeps renewing them
function control({ dir, on }) {
  if (![...HOLD, 'sneak', 'sprint'].includes(dir)) throw new Error('unknown control')
  const list = targets()
  if (!list.length) throw new Error('No spawned account.')
  let blocked = false
  for (const t of list) {
    const b = t.bot
    let value = !!on
    if (value && HOLD.includes(dir) && dir !== 'jump' && !b.controlState.sneak && !safeAhead(b, dir)) { value = false; blocked = true }
    b.setControlState(dir, value)
  }
  clearTimeout(releaseTimers.get(dir))
  if (on && HOLD.includes(dir)) {
    releaseTimers.set(dir, setTimeout(() => {
      for (const t of targets()) t.bot.setControlState(dir, false)
    }, 700))
  }
  return { blocked }
}

function look({ yaw = 0, pitch = 0 }) {
  for (const t of targets()) {
    const b = t.bot
    const p = Math.max(-1.55, Math.min(1.55, b.entity.pitch + rad(pitch)))
    soft(b.look(b.entity.yaw + rad(yaw), p, true), 500)
  }
}

async function windowClick({ bot, slot: n, button = 0, mode = 0 }) {
  const t = viewBot(bot)
  if (!t) throw new Error('Not in the world.')
  return gui.clickSlot(t.bot, String(n), button, mode)
}

async function windowAction({ bot, action }) {
  const t = viewBot(bot)
  if (!t || !t.bot.currentWindow) throw new Error('No window open.')
  if (action === 'confirm') return gui.confirm(t.bot)
  if (action === 'close') t.bot.closeWindow(t.bot.currentWindow)
  return ''
}

async function itemAction({ bot, slot: n, action }) {
  const t = viewBot(bot)
  if (!t) throw new Error('Not in the world.')
  const b = t.bot
  const it = b.inventory.slots[n]
  if (action === 'hold' || action === 'use') {
    if (n >= 36 && n <= 44) b.setQuickBarSlot(n - 36)
    else if (it) await b.equip(it, 'hand')
    if (action === 'use') b.activateItem()
  } else if (action === 'drop' && it) await b.tossStack(it)
  return ''
}

function attack() {
  for (const t of targets()) combat.strike(t.bot, { want: ['all'], skip: [] }, true).catch(e => log.dbg('hit: ' + e.message))
}

function interact() {
  for (const t of targets()) Promise.resolve(actions.interact(t.bot, '')).catch(e => log.warn(e.message))
}

// ---------- connection ----------
const run = line => commands.handleLine(line)

async function connect({ address, count, username, version }) {
  const t = parseAddr(address)
  if (!t) throw new Error('Enter a server address such as play.example.net or 192.168.1.5:25565')
  if (username && !bots()) {
    if (!C.NAME_RE.test(username)) throw new Error('Name must be 3-16 characters: letters, numbers, _')
    cfg.username = username
    config.remember(username)
  }
  if (version) {
    if (version !== 'auto' && !C.VERSION_RE.test(version)) throw new Error('Version must be auto or a number such as 1.21.4')
    cfg.version = version
  }
  save()
  if (bots()) {
    config.rememberServer(t.host, t.port)
    botcommands.start(count, t).catch(e => log.warn(e.message)) // may wait for a password
  } else session.connect(t.host, t.port)
  dirty()
}

function stop() {
  auto.clear()
  builder.stop()
  if (bots()) swarm.stopAll()
  else if (!S.stopped || S.bot) session.disconnect()
  dirty()
}

function restart() {
  if (!bots()) return session.rejoin()
  if (!swarm.rejoin('all') && cfg.last) botcommands.start(null, cfg.last).catch(e => log.warn(e.message))
}

// ---------- settings ----------
const PLAIN_KEYS = ['maxRetries', 'timestamps', 'showChat', 'resourcePacks', 'protocolErrors', 'guiView', 'mention', 'bell', 'titles', 'autoRespawn', 'glyphs', 'hitMs', 'ignore', 'notify', 'onJoin']
const BOT_KEYS = ['prefix', 'names', 'count', 'delay', 'onJoin', 'afk']

function setSetting({ key, value }) {
  if (key === 'client') commands.cmdClient(value)
  else if (key === 'username') session.setName(value)
  else if (key === 'version') session.setVersion(value)
  else if (key === 'viewDistance') commands.cmdViewDist(value)
  else if (key === 'engine') commands.cmdEngine(value)
  else if (key === 'afk') commands.cmdAfk(value ? 'on' : 'off')
  else if (key === 'autoReconnect') commands.cmdReconnect(value ? 'on' : 'off')
  else if (PLAIN_KEYS.includes(key)) cfg[key] = value
  else if (key === 'app') cfg.app = { ...cfg.app, ...value }
  else if (key.startsWith('bots.') && BOT_KEYS.includes(key.slice(5))) {
    cfg.bots[key.slice(5)] = value
    if (key === 'bots.afk') swarm.setAfk(!!value)
  } else throw new Error('Unknown setting: ' + key)
  config.normalize()
  save()
  dirty()
  return safeConfig()
}

function exportConfig({ passwords }) {
  const c = JSON.parse(JSON.stringify(cfg))
  delete c.account
  if (!passwords) {
    delete c.passwords
    delete c.bots.password
    delete c.bots.passwords
  }
  return JSON.stringify(c, null, 2)
}

function replaceConfig(data) {
  stop()
  const fresh = config.defaults()
  for (const k of Object.keys(cfg)) delete cfg[k]
  Object.assign(cfg, fresh, data)
  config.normalize()
  save()
  dirty()
  return safeConfig()
}

function importConfig({ json }) {
  let data
  try { data = JSON.parse(json) } catch { throw new Error('That file is not valid JSON.') }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('username' in data || 'bots' in data || 'servers' in data)) throw new Error('That file is not a 900 Mineflayer configuration.')
  // a file without passwords keeps the ones saved here
  if (!data.passwords) data.passwords = cfg.passwords
  data.account = cfg.account // never replaced by an imported file
  data.bots = { ...data.bots }
  if (data.bots.password === undefined) data.bots.password = cfg.bots.password
  if (!data.bots.passwords) data.bots.passwords = cfg.bots.passwords
  const out = replaceConfig(data)
  log.ok('Configuration imported.')
  return out
}

function resetConfig() {
  swarm.forgetPasswords()
  const out = replaceConfig({ account: cfg.account }) // Reset settings does not sign you out
  log.ok('Settings reset to defaults.')
  return out
}

function importSchematic({ name, base64 }) {
  const clean = path.basename(String(name)).replace(/[^A-Za-z0-9 _.()-]/g, '_')
  if (!clean.toLowerCase().endsWith('.litematic')) throw new Error('Choose a .litematic file.')
  const dir = path.join(config.ROOT, 'schematics')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, clean), Buffer.from(base64, 'base64'))
  log.ok(`Schematic added: ${clean}`)
  return clean
}

function schematics() {
  try { return fs.readdirSync(path.join(config.ROOT, 'schematics')).filter(f => f.toLowerCase().endsWith('.litematic')) } catch { return [] }
}

let pendingUpdate = null

async function updateCheck() {
  pendingUpdate = await update.check()
  return pendingUpdate ? { available: true, version: pendingUpdate.version, notes: pendingUpdate.notes } : { available: false, version: C.VERSION }
}

async function updateInstall() {
  if (!pendingUpdate) throw new Error('No update has been found yet.')
  const file = await pendingUpdate.download()
  emit({ ev: 'update-ready', version: pendingUpdate.version, path: file })
}

function clearLogFiles() {
  for (const f of [logfile.FILE, logfile.FILE + '.1']) fs.rmSync(f, { force: true })
  ui.clearLog()
}

const hello = () => ({
  version: C.VERSION,
  platform: PLATFORM || 'desktop',
  account: cloud.status(),
  node: process.versions.node,
  config: safeConfig(),
  state: state(),
  logs: ui.entries(),
  pending: ui.pending(),
  versions: C.VERSION_FAMILIES,
  commands: commands.active().map(c => ({ group: c.g, name: c.n, args: c.a || '', desc: c.d, slash: !!c.slash })),
})

const METHODS = {
  hello,
  line: ({ text }) => {
    secrets.learn(text)
    run(String(text).slice(0, 500))
  },
  connect,
  stop,
  restart,
  set: setSetting,
  config: safeConfig,
  complete: async ({ before }) => complete(String(before)),
  answer: ({ id, value }) => ui.answer(id, value),
  items,
  world,
  windowClick,
  windowAction,
  itemAction,
  control,
  look,
  attack,
  interact,
  botAction: ({ name, action }) => {
    if (action === 'watch') swarm.setWatched(name)
    else if (action === 'rejoin') swarm.rejoin(name)
    else if (action === 'leave') swarm.leave(name)
    dirty()
  },
  botPassword: ({ password, name, keep }) => {
    if (name && !C.NAME_RE.test(name)) throw new Error('Not a valid account name.')
    secrets.add(password)
    swarm.setPassword(String(password), name || null, !!keep)
    dirty()
    return safeConfig()
  },
  forgetPasswords: () => { session.forgetPasswords(); swarm.forgetPasswords(); return safeConfig() },
  export: exportConfig,
  import: importConfig,
  reset: resetConfig,
  importSchematic,
  schematics,
  clearLogs: clearLogFiles,
  active: params => {
    active = !!params.active
    if (active) lastState = ''
  },
  network: ({ dns: servers }) => {
    useDns(servers)
    // the network came back while we were waiting to retry: go now instead of sitting out the backoff
    if (!bots() && !S.stopped && !S.bot && S.timer) session.rejoin()
  },
  shutdown: () => quit(),
  cloudSignIn: () => cloud.signIn(url => emit({ ev: 'open', url })).then(() => { dirty(); return { ...cloud.status(), config: safeConfig() } }),
  cloudSignUp: ({ email, password }) => cloud.signUpEmail(email, password).then(() => { dirty(); return { ...cloud.status(), config: safeConfig() } }),
  cloudSignInEmail: ({ email, password }) => cloud.signInEmail(email, password).then(() => { dirty(); return { ...cloud.status(), config: safeConfig() } }),
  cloudSignOut: () => { cloud.signOut(); dirty(); return cloud.status() },
  cloudSync: () => cloud.sync().then(() => { dirty(); return { ...cloud.status(), config: safeConfig() } }),
  cloudStatus: cloud.status,
  updateCheck,
  updateInstall,
}

config.setSaveHandler(() => cloud.markDirty())

if (PLATFORM === 'android') {
  setInterval(() => {
    updateCheck().then(r => { if (r.available) emit({ ev: 'update-available', version: r.version, notes: r.notes }) }).catch(() => {})
  }, 6 * 60 * 60 * 1000)
}

async function handle(msg) {
  const { id, method, params } = msg || {}
  try {
    const fn = Object.prototype.hasOwnProperty.call(METHODS, method) && METHODS[method]
    if (!fn) throw new Error('unknown method ' + method)
    const data = await fn(params || {})
    if (id !== undefined) emit({ ev: 'result', id, ok: true, data: data === undefined ? null : data })
  } catch (e) {
    const error = secrets.scrub((e && e.message) || String(e))
    if (id !== undefined) emit({ ev: 'result', id, ok: false, error })
    else log.warn(error)
  }
}

// ---------- process ----------
let quitting = false
function quit() {
  if (quitting) return
  quitting = true
  try { auto.clear(); builder.stop(); swarm.stopAll(); session.stopBot() } catch (e) { logfile.write('ERROR', 'quit: ' + e.message) }
  setTimeout(() => process.exit(0), 250) // gives the disconnect packet time to leave
}

function fatal(what, e) {
  const msg = (e && e.message) || String(e)
  logfile.write('ERROR', `${what}: ${secrets.scrub((e && e.stack) || msg)}`)
  if (allow(`${what}:${msg}`, 5000)) log.error(`${what}: ${msg}`)
}
process.on('uncaughtException', e => fatal('Uncaught exception', e))
process.on('unhandledRejection', e => fatal('Unhandled rejection', e))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, quit)

if (parentPort) parentPort.on('message', e => handle(e.data))
else {
  let buffer = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', chunk => {
    buffer += chunk
    let i
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i)
      buffer = buffer.slice(i + 1)
      if (!line.trim()) continue
      try { handle(JSON.parse(line)) } catch (e) { process.stderr.write('bad message: ' + e.message + '\n') }
    }
  })
  process.stdin.on('end', quit) // the app went away
}

for (const w of config.warnings) log.warn(w)
log.info('Ready. Choose a server and press Start.')
logfile.write('INFO', `app engine v${C.VERSION} started (node ${process.version})`)
emit({ ev: 'ready' })
