'use strict'
// The Bots client: many accounts on one server from one process. Joins are queued one at a time (servers
// throttle bursts), each bot asks for the smallest chunk radius and loads fewer mineflayer plugins, and only
// the watched bot's chat is printed.

const mineflayer = require('mineflayer')
const logfile = require('./logfile')
const alerts = require('./alerts')
const names = require('./names')
const links = require('./links')
const { cfg, save } = require('./config')
const { ui, log, push, redraw, hooks } = require('./ui')
const { S } = require('./state')
const { KICK_RULES, netKind, OFF } = require('./session')
const { applyMode, jump, turn } = require('./movement')
const { winTitle, watchCursor } = require('./gui')
const { sleep, reasonText, addrStr, allow } = require('./util')
const { B, DIM, R, SOFT } = require('./theme')
const C = require('./constants')

const PLUGINS = Object.fromEntries([...OFF, 'block_actions', 'scoreboard', 'tablist', 'spawn_point'].map(k => [k, false]))
const BOT_VIEW = 2 // chunks: the lowest radius the game has
const MAX_TRIES = 6
const IP_LIMIT_RE = /too many (accounts|connections|players|users|logins)|(per|same) ip|ip (address )?limit|max(imum)? (accounts|connections)/i

const bots = new Map() // lower-case name -> record
const queue = []
let pumpT = null
let afkT = null
let lastOpen = 0
let throttleUntil = 0
let throttles = 0
let paused = '' // why the join queue is paused ('' = running)
let server = null // { host, port }
let detected = null // game version found by the first bot, so the others skip the server ping
let password = '' // shared password typed this run (cfg.bots.password if saved)
let watched = '' // '' = first online bot, 'off' = no chat
let sayAs = 'auto' // who typed lines come from: 'auto' | 'all' | a bot name

const all = () => [...bots.values()]
const online = () => all().filter(r => r.bot && r.spawned)
const connected = () => all().filter(r => r.bot && (r.spawned || r.loggedIn))
const get = name => bots.get(String(name || '').toLowerCase())
const passwordFor = name => cfg.bots.passwords[name.toLowerCase()] || password || cfg.bots.password
const tag = r => B(r.name)

// called for every chat line of every bot, so it must not build lists
function watchedRec() {
  if (watched === 'off') return null
  const w = get(watched)
  if (w && w.bot) return w
  for (const r of bots.values()) if (r.bot && (r.spawned || r.loggedIn)) return r
  return null
}

// chat target: everything typed comes from there (.chat)
function setSayAs(v) {
  if (v === 'all' || v === 'auto') sayAs = v
  else {
    const r = get(v)
    if (!r) return false
    sayAs = r.name
    watched = r.name // so the replies are visible
  }
  redraw()
  return true
}

function setWatched(name) {
  if (name === 'off' || name === '') { watched = name; return true }
  const r = get(name)
  if (!r) return false
  watched = r.name
  return true
}

// account list
// saved names first, then <prefix>1, <prefix>2 ... until there are `count`
function roster(count) {
  const list = cfg.bots.names.slice(0, count)
  const taken = new Set(cfg.bots.names.map(n => n.toLowerCase()))
  for (let i = 1; list.length < count && i < 10000; i++) {
    const n = cfg.bots.prefix + i
    if (!taken.has(n.toLowerCase()) && C.NAME_RE.test(n)) list.push(n)
  }
  return list
}

// join queue
function enqueue(r) {
  if (r.stopped) return
  r.state = 'queued'
  if (!queue.includes(r)) queue.push(r)
  pump()
}

function pump() {
  if (pumpT || paused || !queue.length) return
  const wait = Math.max(lastOpen + cfg.bots.delay * 1000, throttleUntil) - Date.now()
  if (wait > 0) {
    pumpT = setTimeout(() => { pumpT = null; pump() }, wait)
    return
  }
  const r = queue.shift()
  if (!r.stopped && !r.bot) open(r)
  pump()
}

function pause(why) {
  if (paused) return
  paused = why
  clearTimeout(pumpT)
  pumpT = null
  log.warn(`Join queue paused: ${why}. ${DIM('.resume continues  ·  .leave ends it')}`)
}

function resume() {
  paused = ''
  pump()
}

function slowDown() {
  throttles++
  const s = Math.min(30 * throttles, 120)
  throttleUntil = Date.now() + s * 1000
  log.info(`The server is throttling joins. Waiting ${s}s before the next one.`)
}

// one bot
function clearTimers(r) {
  clearTimeout(r.retryT)
  clearTimeout(r.joinT)
  clearTimeout(r.stableT)
}

function chat(r, text) {
  if (!r.bot || !(r.spawned || r.loggedIn)) return false
  try {
    r.bot.chat(text)
    r.sentAt = Date.now()
    return true
  } catch (e) {
    log.dbg(`${r.name}: could not send: ${e.message}`)
    return false
  }
}

function sendAuth(r) {
  const pw = passwordFor(r.name)
  if (!r.needs || !pw) return false
  const text = r.needs === 'login' ? `/login ${pw}` : `/register ${pw}${r.twice ? ' ' + pw : ''}`
  if (!chat(r, text)) return false
  r.needs = null
  r.sent = text.startsWith('/login') ? 'login' : 'register'
  return true
}

function onText(r, str) {
  const kind = C.LOGIN_RE.test(str) ? 'login' : C.REGISTER_RE.test(str) ? 'register' : null
  if (kind && r.sent !== kind) {
    r.needs = kind
    r.twice = /\/reg(ister)?\s+<[^>]+>\s*<[^>]+>|confirm|repeat|twice/i.test(str)
    if (!sendAuth(r) && allow('bots-nopw', 30000)) log.warn('The server wants a login. Set the shared password with .password')
    return
  }
  if (!str.startsWith('<') && alerts.check(str, r.name) && str.toLowerCase().includes(r.name.toLowerCase())) r.hits++
}

async function runOnJoin(r, b) {
  await sleep(4000)
  for (const line of cfg.bots.onJoin) {
    if (r.bot !== b) return
    if (line[0] === '.') await require('./botcommands').runFor(r, line) // lazy: botcommands needs this file
    else chat(r, line)
    await sleep(1500)
  }
}

function open(r) {
  lastOpen = Date.now()
  r.state = 'joining'
  const version = cfg.version !== 'auto' ? cfg.version : detected
  let b
  try {
    b = mineflayer.createBot({
      host: server.host,
      port: server.port,
      username: r.name,
      auth: 'offline',
      viewDistance: BOT_VIEW,
      hideErrors: true,
      logErrors: false,
      checkTimeoutInterval: 90000,
      plugins: PLUGINS,
      respawn: true,
      ...(version && { version }),
    })
  } catch (e) {
    r.state = 'failed'
    r.note = e.message
    return log.error(`${r.name}: could not start: ${e.message}`)
  }
  Object.assign(r, { bot: b, spawned: false, loggedIn: false, needs: null, sent: null, kicked: false, fatal: null, err: null, note: '', task: null, moving: false, forced: 0 })
  b._rec = r
  const cur = () => r.bot === b
  const on = (event, handler) => b.on(event, (...args) => {
    if (!cur()) return
    try {
      handler(...args)
    } catch (e) {
      logfile.write('ERROR', `${r.name} ${event}: ${(e && e.stack) || e}`)
    }
  })

  r.joinT = setTimeout(() => {
    if (!cur() || r.spawned) return
    log.warn(`${tag(r)} did not finish joining in 4 minutes, retrying.`)
    try { b.end('joinTimeout') } catch (e) { log.dbg('end failed: ' + e.message) }
    setTimeout(() => cur() && b.emit('end', 'joinTimeout'), 3000)
  }, C.JOIN_TIMEOUT_MS)

  on('login', () => {
    r.loggedIn = true
    detected = detected || String(b.version)
    names.use(b.registry)
    watchCursor(b)
  })
  on('spawn', () => {
    clearTimeout(r.joinT)
    applyMode(b)
    if (r.spawned) return
    r.spawned = true
    r.state = 'online'
    r.spawnedAt = Date.now()
    clearTimeout(r.stableT)
    r.stableT = setTimeout(() => { r.tries = 0; throttles = 0 }, C.STABLE_MS)
    log.ok(`${tag(r)} online  ${DIM(`${online().length}/${bots.size}`)}`)
    if (cfg.bots.onJoin.length) runOnJoin(r, b).catch(e => log.dbg('onjoin: ' + e.message))
    redraw()
  })
  on('forcedMove', () => { r.forced++ })
  on('messagestr', str => onText(r, String(str)))
  on('message', (m, position) => {
    if (position === 'game_info') return
    const msg = m.unsigned || m
    const seen = cfg.showChat && watchedRec() === r
    if (seen) push(`${SOFT(r.name)} ${DIM('│')} ${typeof msg.toAnsi === 'function' ? msg.toAnsi() : msg.toString()}${R}`, true)
    links.collect(msg, r.name, seen)
  })
  on('title', raw => {
    const text = reasonText(raw)
    if (text) alerts.check(text, r.name)
  })
  on('windowOpen', w => {
    if (watchedRec() !== r) return
    // a window that answers something you just typed (/trade, a menu command) opens by itself
    if (cfg.guiView && Date.now() - (r.sentAt || 0) < 15000 && !ui.sel && !ui.view && !ui.prompt && !ui.chars.length) {
      setTimeout(() => {
        if (!cur() || b.currentWindow !== w || ui.view) return
        S.viewBot = b
        hooks.window()
      }, 700)
    } else if (allow('botwin-' + winTitle(w), 5000)) log.info(`${tag(r)} opened ${B(winTitle(w))}  ${DIM(`.gui ${r.name}`)}`)
  })
  on('resourcePack', () => {
    if (cfg.resourcePacks === 'accept') b.acceptResourcePack()
    else b.denyResourcePack()
  })
  on('kicked', reason => {
    r.kicked = true
    const why = reasonText(reason) || 'no reason given'
    r.note = why
    const rule = KICK_RULES.find(x => x.re.test(why))
    log.warn(`${tag(r)} kicked: ${why.slice(0, 200)}`)
    if (IP_LIMIT_RE.test(why)) {
      r.fatal = 'IP limit'
      pause('the server limits accounts per IP')
    } else if (rule && rule.fatal) {
      r.fatal = rule.fatal[0]
      pause(rule.fatal[1])
    } else if (rule && rule.throttle) slowDown()
  })
  // not through on(): an 'error' without a listener would crash the client, also after the bot was dropped
  b.on('error', e => {
    if (!cur()) return
    r.err = e
    if (!netKind(e)) log.dbg(`${r.name}: ${e && e.message}`)
  })
  on('end', reason => {
    clearTimers(r)
    r.bot = null
    r.spawned = false
    r.task = null
    r.moving = false
    const kind = netKind(r.err)
    if (kind === 'dns') pause(`cannot resolve "${server.host}"`)
    if (!r.loggedIn && !r.kicked && !kind && /socketClosed/i.test(String(reason))) slowDown()
    r.loggedIn = false
    if (!r.note) r.note = kind || String(reason || '')
    if (r.stopped) r.state = 'off'
    else if (r.fatal || !cfg.autoReconnect || r.tries >= MAX_TRIES) {
      r.state = 'failed'
      log.warn(`${tag(r)} stays offline: ${r.fatal || (cfg.autoReconnect ? `gave up after ${MAX_TRIES} tries` : 'auto-reconnect is off')}. ${DIM('.rejoin ' + r.name)}`)
    } else {
      const wait = Math.round(Math.min(120, 15 * 2 ** r.tries++) * (0.8 + Math.random() * 0.4))
      r.state = 'waiting'
      r.nextAt = Date.now() + wait * 1000
      r.retryT = setTimeout(() => {
        if (cfg.autoReconnect) enqueue(r)
        else r.state = 'failed'
      }, wait * 1000)
      log.info(`${tag(r)} disconnected (${String(r.note).slice(0, 60)}). Back in ${wait}s.`)
    }
    redraw()
  })
}

// controls
function drop(r) {
  r.stopped = true
  r.state = 'off'
  clearTimers(r)
  const i = queue.indexOf(r)
  if (i >= 0) queue.splice(i, 1)
  const b = r.bot
  r.bot = null
  r.spawned = false
  r.loggedIn = false
  r.task = null
  if (b) {
    try { b.quit() } catch (e) { log.dbg('quit failed: ' + e.message) }
  }
}

function start(host, port, count) {
  if (server && (server.host !== host || server.port !== port)) { stopAll(); detected = null }
  if (!bots.size) detected = null
  server = { host, port }
  paused = ''
  sayAs = 'auto'
  const picked = roster(count)
  const want = new Set(picked.map(n => n.toLowerCase()))
  for (const [key, r] of bots) if (!want.has(key)) { drop(r); bots.delete(key) }
  let added = 0
  for (const name of picked) {
    let r = get(name)
    if (r && (r.bot || r.state === 'queued')) continue
    if (!r) bots.set(name.toLowerCase(), (r = { name, hits: 0 }))
    clearTimers(r)
    Object.assign(r, { stopped: false, tries: 0, note: '' })
    enqueue(r)
    added++
  }
  log.info(`Starting ${B(added)} bot${added === 1 ? '' : 's'} on ${B(addrStr(host, port))}, one every ${cfg.bots.delay}s.`)
  if (count > 20) log.info(DIM('That is a lot for a phone. Watch .mem and lower the count if it gets slow.'))
  setAfk(cfg.bots.afk)
  redraw()
}

function stopAll() {
  clearTimeout(pumpT)
  clearTimeout(afkT)
  pumpT = null
  paused = ''
  queue.length = 0
  for (const r of bots.values()) drop(r)
  bots.clear()
  redraw()
}

function leave(name) {
  const r = get(name)
  if (!r) return false
  drop(r)
  redraw()
  return true
}

function rejoin(name) {
  const targets = name && name !== 'all' ? [get(name)].filter(Boolean) : all()
  if (!server) return 0
  paused = ''
  for (const r of targets) {
    drop(r)
    Object.assign(r, { stopped: false, tries: 0, note: '' })
    enqueue(r)
  }
  return targets.length
}

// every online bot gets the line, a little apart so they do not all hit the server in the same instant
async function broadcast(text, targets = connected()) {
  let sent = 0
  for (const r of targets) {
    if (sent) await sleep(C.BROADCAST_GAP)
    if (chat(r, text)) sent++
  }
  if (!sent) log.warn('No bot is connected.')
  return sent
}

function setPassword(pw, name, keep) {
  if (name) {
    cfg.bots.passwords[name.toLowerCase()] = pw
    save()
  } else {
    password = pw
    if (keep) { cfg.bots.password = pw; save() }
  }
  for (const r of connected()) sendAuth(r) // bots already waiting at the login prompt
}
const hasPassword = () => !!(password || cfg.bots.password)
function forgetPasswords() {
  password = ''
  cfg.bots.password = ''
  cfg.bots.passwords = {}
  save()
}

// anti-AFK for the swarm: one bot at a time does a small look and jump
function setAfk(on) {
  clearTimeout(afkT)
  if (!on || !bots.size) return
  let i = 0
  const step = () => {
    const list = online().filter(r => !r.moving)
    if (list.length) {
      const b = list[i++ % list.length].bot
      Promise.resolve(turn(b, (Math.random() - 0.5) * 60)).then(() => jump(b)).catch(e => log.dbg('afk: ' + e.message))
    }
    afkT = setTimeout(step, Math.max(1000, 30000 / Math.max(1, list.length)))
  }
  afkT = setTimeout(step, 10000)
}

// header
function status() {
  const list = all()
  const up = online().length
  const state = up ? 'online' : list.some(r => r.state === 'joining' || r.state === 'queued') ? 'joining' : list.some(r => r.state === 'waiting') ? 'reconnecting' : 'offline'
  return {
    state,
    count: `${up}/${list.length} bots`,
    host: server ? addrStr(server.host, server.port) : null,
    version: cfg.version !== 'auto' ? cfg.version : detected || 'auto',
    say: sayAs === 'auto' ? '' : sayAs,
    hp: null, ping: null, uptime: 0, wait: 0, action: paused ? 'queue paused: .resume' : '',
  }
}

module.exports = {
  all, online, connected, get, roster, start, stopAll, leave, rejoin, resume, broadcast, chat, setPassword, hasPassword,
  forgetPasswords, setAfk, setWatched, watchedRec, setSayAs, status,
  sayAs: () => sayAs,
  paused: () => paused, server: () => server, busy: () => bots.size > 0,
}
