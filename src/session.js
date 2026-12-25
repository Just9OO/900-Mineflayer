'use strict'
// One bot session: connecting, reconnect/backoff, event wiring, login, chat queue.

const mineflayer = require('mineflayer')
const { S } = require('./state')
const logfile = require('./logfile')
const { cfg, save, remember, rememberServer } = require('./config')
const { ui, log, push, redraw, ask, showPanel, hooks } = require('./ui')
const { panelLines } = require('./widgets')
const { applyMode, afkLoop, useSim, profileFor } = require('./movement')
const { showWindow } = require('./gui')
const { sleep, reasonText, addrStr, fmtDur, allow } = require('./util')
const { B, DIM, R, ACCENT, G } = require('./theme')
const C = require('./constants')
const alerts = require('./alerts')
const names = require('./names')
const links = require('./links')
const { watchCursor } = require('./gui')

const { SAFE, NAME_RE, LOGIN_RE, REGISTER_RE, VERSION_RE, CHAT_GAP, CHAT_QUEUE_MAX, MIN_GAP, STABLE_MS } = C

// mineflayer plugins this client never uses (movement, chat, entities and inventory stay on)
const OFF = [
  'bed', 'book', 'boss_bar', 'command_block', 'craft', 'enchantment_table',
  'experience', 'fishing', 'furnace', 'anvil', 'villager', 'particle', 'sound',
  'rain', 'breath', 'explosion', 'place_entity', 'ray_trace',
]
const PLUGINS = Object.fromEntries(OFF.map(k => [k, false]))

const viewValue = v => (v === 'min' ? 2 : v)

let lastOpen = 0 // when the last join attempt started
let throttleUntil = 0 // the server said "connection throttled": don't try before this
let pending = null // 'login' | 'register' prompt waiting for a free input line
let regTwice = true // the server wants the password twice (/register <pw> <pw>)
const authCommand = (kind, pw) => (kind === 'login' ? `/login ${pw}` : `/register ${pw}${regTwice ? ' ' + pw : ''}`)
let loginRun = false
const sendQ = [] // outgoing chat lines, see "chat sending" below
let sending = false
let lastSend = 0

const pwKey = () => `${String(S.name).toLowerCase()}@${S.host}`
const savedPw = () => cfg.passwords[pwKey()] || cfg.passwords['*']

// error classification
const PROTO_RE = /PartialReadError|Read error for|Write error for|SizeOf error|Chunk size is|Unexpected buffer end|Failed to decode|partial packet|Missing characters in string/i
const isProtocolError = e => PROTO_RE.test(`${e && e.name} ${e && e.message}`)

function netKind(e) {
  if (!e) return null
  const t = `${e.code || ''} ${e.message || ''}`
  if (/ENOTFOUND/.test(t)) return 'dns'
  if (/ECONNREFUSED/.test(t)) return 'refused'
  if (/EHOSTUNREACH|ENETUNREACH|ENETDOWN|EAI_AGAIN/.test(t)) return 'unreachable'
  if (/ETIMEDOUT|ESOCKETTIMEDOUT|timed out/i.test(t)) return 'timeout'
  if (/ECONNRESET|EPIPE/.test(t)) return 'reset'
  return null
}
const errText = e => (e && e.code && !String(e.message).includes(e.code) ? `${e.code}: ${e.message}` : (e && e.message) || String(e))

// what a server's disconnect message means for us. fatal = retrying will not help.
const KICK_RULES = [
  { re: /\bban(ned)?\b/i, fatal: ['banned', 'this account or IP is banned'] },
  { re: /whitelist/i, fatal: ['whitelist', 'the server is whitelisted and this name is not on it'] },
  { re: /outdated (client|server)|incompatible|unsupported (client|version)|please use|multiplayer\.disconnect\.(outdated|incompatible)/i, fatal: ['version', 'the server does not accept this game version'], hint: 'Pick another one in Menu > Game version.' },
  { re: /failed to decode packet|unknown (packet|payload)|invalid (packet|payload)/i, fatal: ['protocol', 'the packet tables do not match this server'], hint: 'Try another game version, or update mineflayer / minecraft-data.' },
  { re: /throttl/i, throttle: true },
  { re: /already (connected|online|logged)|duplicate_login|another location/i, hint: 'The account is still online somewhere else; retrying with backoff.' },
  { re: /server (is )?full|server_full/i, hint: 'The server is full.' },
]

// status for the header
function status() {
  const b = S.bot
  const on = !!(b && S.spawned)
  return {
    state: b ? (S.spawned ? 'online' : 'joining') : S.timer ? 'reconnecting' : 'offline',
    host: S.host ? addrStr(S.host, S.port) : null,
    version: b && b.version ? String(b.version) : cfg.version === 'auto' ? 'auto' : cfg.version,
    hp: on && b.health != null ? Math.round(b.health) : null,
    food: on ? b.food : null,
    ping: on && b.player && b.player.ping != null ? b.player.ping : null,
    uptime: on ? Date.now() - S.spawnedAt : 0,
    wait: S.timer && S.nextAt ? Math.max(0, Math.ceil((S.nextAt - Date.now()) / 1000)) : 0,
    action: S.actionbar && Date.now() - S.actionbarAt < 6000 ? S.actionbar : '',
  }
}

// connect / reconnect
// every join goes through here: spaces attempts out so the server never sees a rapid reconnect
function openWhenReady() {
  const wait = Math.max(lastOpen + MIN_GAP, throttleUntil) - Date.now()
  if (wait <= 1000) return open()
  log.info(`Waiting ${Math.ceil(wait / 1000)}s before joining, so the server does not throttle us ...`)
  clearTimeout(S.timer)
  S.nextAt = Date.now() + wait
  S.timer = setTimeout(() => {
    S.timer = null
    if (!S.stopped && !S.bot) openWhenReady()
  }, wait)
  redraw()
}

function stopBot() {
  clearTimeout(S.timer)
  clearTimeout(S.afk)
  clearTimeout(S.joinT)
  clearTimeout(S.stableT)
  S.timer = null
  S.nextAt = 0
  S.fatal = null
  const b = S.bot
  S.bot = null
  S.spawned = false
  sendQ.length = 0
  if (b) {
    try { b.quit() } catch (e) { log.dbg('quit failed: ' + e.message) }
  }
}

function connect(host, port = 25565) {
  stopBot()
  S.host = host
  S.port = port
  S.stopped = false
  S.retry = 0
  S.thr = 0
  S.dnsFails = 0
  cfg.last = { host, port }
  rememberServer(host, port)
  openWhenReady()
}

function disconnect() {
  if (S.stopped && !S.bot) return log.info('Not connected.')
  S.stopped = true
  stopBot()
  log.info('Disconnected.')
  redraw()
}

function rejoin() {
  const t = S.host ? { host: S.host, port: S.port } : cfg.last
  if (!t) return log.warn('No previous server yet. Use Tab > Connect.')
  connect(t.host, t.port)
}

function scheduleReconnect() {
  if (cfg.maxRetries && S.retry >= cfg.maxRetries) {
    S.stopped = true
    log.warn(`Giving up after ${S.retry} reconnect attempts. Use .rejoin to try again.`)
    return redraw()
  }
  let wait = Math.round(Math.min(60, 8 * 2 ** S.retry) * (0.8 + Math.random() * 0.4)) // ~8, 16, 32, 60s
  if (throttleUntil > Date.now()) wait = Math.max(wait, Math.ceil((throttleUntil - Date.now()) / 1000))
  S.retry++
  log.info(`Reconnecting in ${wait}s  ${DIM(`(attempt ${S.retry}${cfg.maxRetries ? '/' + cfg.maxRetries : ''}  ·  .disconnect cancels)`)}`)
  clearTimeout(S.timer)
  S.nextAt = Date.now() + wait * 1000
  S.timer = setTimeout(() => {
    S.timer = null
    if (!S.stopped && !S.bot) openWhenReady()
  }, wait * 1000)
  redraw()
}

function noteThrottle() {
  S.thr++
  throttleUntil = Date.now() + Math.min(30 * S.thr, 120) * 1000
}

// why a connection died before login completed (server down, wrong address, throttle ...)
function explainPreLogin(reason, kicked) {
  const e = S.lastErr
  switch (netKind(e)) {
    case 'dns':
      log.error(`Cannot resolve "${S.host}". Check the address.`)
      if (++S.dnsFails >= 3) S.fatal = { code: 'dns', text: `"${S.host}" does not resolve` }
      return
    case 'refused': return log.warn('Connection refused: the server is offline or the port is wrong.')
    case 'unreachable': return log.warn('Server unreachable: check your network connection and the address.')
    case 'timeout': return log.warn('Connection timed out before login.')
  }
  if (!kicked && /socketClosed|ECONNRESET/i.test(`${reason} ${e && e.code}`)) {
    // closed before login even finished: almost always an IP throttle, so stop hammering the server
    noteThrottle()
    log.info('The server closes the connection before login - looks like an IP throttle. Backing off.')
  }
}

// the saved .onjoin lines, typed one by one after the server has settled (and auto-login had its turn)
async function runOnJoin(b) {
  if (!cfg.onJoin.length) return
  await sleep(4000)
  for (const line of cfg.onJoin) {
    if (S.bot !== b || !S.spawned) return
    hooks.line(line)
    await sleep(1500)
  }
}

function open() {
  const name = cfg.username
  S.name = name
  lastOpen = Date.now()
  log.info(`Connecting to ${B(addrStr(S.host, S.port))} as ${B(name)}${cfg.version === 'auto' ? '' : DIM(`  (MC ${cfg.version})`)} ...`)
  let b
  try {
    b = mineflayer.createBot({
      host: S.host,
      port: S.port,
      username: name,
      auth: 'offline',
      hideErrors: !(SAFE || cfg.protocolErrors), // false = decode errors reach our 'error' handler (rate limited below)
      viewDistance: SAFE ? 'normal' : viewValue(cfg.viewDistance),
      checkTimeoutInterval: 60000, // slow connections: don't drop on a 30s lag spike
      plugins: SAFE ? {} : PLUGINS,
      respawn: cfg.autoRespawn,
      ...(cfg.version !== 'auto' && { version: cfg.version }),
    })
  } catch (e) {
    S.stopped = true
    log.error('Could not start: ' + e.message)
    if (/version|support/i.test(e.message)) log.info(DIM('This mineflayer build may not know that game version. Pick another one, or update mineflayer / minecraft-data.'))
    return redraw()
  }
  S.bot = b
  S.spawned = false
  S.loggedIn = false
  S.loginTried = false
  S.forced = 0
  S.fatal = null
  S.lastErr = null
  S.proto = { count: 0, shownAt: 0 }
  S.actionbar = ''
  S.attemptAt = Date.now()
  const cur = () => S.bot === b
  // a bug in one of our handlers must never stall packet processing and cost the connection
  const on = (event, handler) => b.on(event, (...args) => {
    try {
      return handler(...args)
    } catch (e) {
      logfile.write('ERROR', `${event} handler: ${(e && e.stack) || e}`)
      if (allow('handler-' + event, 10000)) log.warn(`Could not process a "${event}" event: ${e && e.message}  ${DIM('(details in bot.log)')}`)
    }
  })
  let kicked = false
  let lastPack = ''

  // Some servers hold you in a queue before letting you in. Never cut that short: say so after 20s,
  // and only give up after 4 minutes (cutting early and rejoining is what gets an IP throttled).
  clearTimeout(S.joinT)
  S.joinT = setTimeout(() => {
    if (!cur() || S.spawned) return
    log.info('Still joining - some servers keep you waiting in a queue. Waiting ...')
    S.joinT = setTimeout(() => {
      if (!cur() || S.spawned) return
      log.warn('Join timed out after 4 minutes, retrying.')
      try { b.end('joinTimeout') } catch (e) { log.dbg('end failed: ' + e.message) }
      setTimeout(() => cur() && b.emit('end', 'joinTimeout'), 3000)
    }, C.JOIN_TIMEOUT_MS - C.JOIN_NOTICE_MS)
  }, C.JOIN_NOTICE_MS)

  if (SAFE) log.info('SAFE mode: nothing trimmed, errors visible.')

  on('forcedMove', () => { if (cur()) S.forced++ }) // the server moved / corrected our position

  // resource-pack traffic from the server (also during configuration), so a pack that holds players is visible
  if (b._client && typeof b._client.on === 'function') {
    for (const name of ['add_resource_pack', 'remove_resource_pack', 'resource_pack_send']) {
      b._client.on(name, d => {
        if (cur()) log.info(`Server packet: ${name}${d && d.url ? '  ' + DIM(String(d.url).slice(0, 80)) : ''}${d && d.forced ? '  (required)' : ''}`)
      })
    }
  }

  on('login', () => {
    if (!cur()) return
    S.loggedIn = true
    S.dnsFails = 0
    names.use(b.registry)
    watchCursor(b)
    log.info('Logged in.')
  })

  on('spawn', () => {
    if (!cur()) return
    clearTimeout(S.joinT)
    applyMode(b)
    if (!S.spawned) {
      S.spawned = true
      S.spawnedAt = Date.now()
      // the backoff only resets after a stable session, so a spawn-then-kick loop keeps slowing down
      clearTimeout(S.stableT)
      S.stableT = setTimeout(() => { S.retry = 0; S.thr = 0 }, STABLE_MS)
      runOnJoin(b)
      log.ok(`Spawned. ${DIM(`MC ${b.version}  ·  movement: ${useSim(b) ? `built-in (${profileFor(b.version).name} rules)` : 'mineflayer'}`)}`)
    }
    if (cfg.afk) afkLoop()
    redraw()
  })

  on('health', () => cur() && redraw())

  on('message', (m, position, sender) => {
    if (!cur()) return
    if (position === 'game_info') { // action bar: servers refresh it every second, so it lives in the hint rule, not the log
      S.actionbar = m.toString().replace(/§./g, '').trim()
      S.actionbarAt = Date.now()
      return redraw()
    }
    const msg = m.unsigned || m // the server's own formatting of a player's chat line, when it sends one
    links.collect(msg, '', cfg.showChat)
    if (!cfg.showChat) return
    const plain = msg.toString().toLowerCase()
    if (cfg.ignore.some(word => plain.includes(word.toLowerCase()))) return
    const own = (sender && b.player && sender === b.player.uuid) || plain.startsWith(`<${String(b.username).toLowerCase()}>`)
    const mentioned = cfg.mention && !own && plain.includes(String(b.username).toLowerCase())
    if (mentioned && cfg.bell) process.stdout.write('\x07')
    let text = typeof msg.toAnsi === 'function' ? msg.toAnsi() : msg.toString()
    // 1.19+ sends the sender apart from the text. If their name is not in the line, put it back.
    if (sender && !m.unsigned) {
      const p = Object.values(b.players || {}).find(x => x.uuid === sender)
      if (p && p.username && !plain.includes(p.username.toLowerCase())) {
        const nm = p.displayName && typeof p.displayName.toAnsi === 'function' ? p.displayName.toAnsi() : p.username
        text = `${DIM('<')}${nm}${R}${DIM('>')} ${text}`
      }
    }
    push(mentioned ? `${ACCENT(G.bar)} ${text}` : text, true)
  })

  // login prompts are matched on every message type (action bar included)
  on('messagestr', str => {
    if (!cur()) return
    if (!String(str).startsWith('<')) alerts.check(String(str))
    const kind = LOGIN_RE.test(str) ? 'login' : REGISTER_RE.test(str) ? 'register' : null
    if (!kind) return
    if (kind === 'register') regTwice = /\/reg(ister)?\s+<[^>]+>\s*<[^>]+>|confirm|repeat|twice/i.test(str)
    const pw = savedPw()
    if (pw && !S.loginTried) {
      S.loginTried = true // a wrong saved password falls through to the prompt next time
      b.chat(authCommand(kind, pw))
      return log.info(kind === 'login' ? 'Auto-login sent.' : 'Auto-register sent.')
    }
    needLogin(kind)
  })

  on('windowOpen', w => {
    // slots fill in a moment after the window opens
    setTimeout(() => {
      if (!cur() || b.currentWindow !== w) return
      // never take the keyboard away while you are typing or in a menu
      if (cfg.guiView && !ui.sel && !ui.view && !ui.prompt && !ui.chars.length) hooks.window()
      else showWindow(w)
    }, 700)
  })

  let lastTitle = ''
  let lastTitleAt = 0
  on('title', raw => {
    if (!cur()) return
    const text = reasonText(raw)
    if (!text || (text === lastTitle && Date.now() - lastTitleAt < 5000)) return
    lastTitle = text
    lastTitleAt = Date.now()
    if (!alerts.check(text) && cfg.titles) log.info(`${DIM('title')}  ${B(text)}`)
  })

  // the server may ask for a resource pack; many refuse to let you play until it is answered
  on('resourcePack', (url, hash) => {
    if (!cur()) return
    const id = `${url}|${hash}`
    if (id === lastPack) return // the same offer repeated
    lastPack = id
    const where = DIM(String(url || '').slice(0, 90))
    try {
      if (cfg.resourcePacks === 'accept') {
        b.acceptResourcePack()
        log.info(`Resource pack accepted  ${where}`)
      } else {
        b.denyResourcePack()
        log.info(`Resource pack declined  ${where}`)
      }
    } catch (e) {
      log.warn('Resource pack reply failed: ' + e.message)
    }
  })

  on('kicked', r => {
    if (!cur()) return
    kicked = true
    const why = reasonText(r) || 'no reason given'
    const rule = KICK_RULES.find(x => x.re.test(why))
    if (rule && rule.fatal) S.fatal = { code: rule.fatal[0], text: rule.fatal[1] }
    if (rule && rule.throttle) noteThrottle() // joined too fast: back off 30s, then 60s, up to 2 minutes
    log.warn('Kicked: ' + why)
    if (rule && rule.hint) log.info(DIM(rule.hint))
  })

  on('error', e => {
    if (!cur()) return
    S.lastErr = e
    if (isProtocolError(e)) return protocolError(e)
    if (netKind(e)) return log.dbg('network error: ' + errText(e)) // 'end' explains these in plain words
    log.warn('Error: ' + errText(e))
  })

  on('end', reason => {
    if (!cur()) return
    const lived = S.spawned ? Date.now() - S.spawnedAt : 0
    S.bot = null
    S.spawned = false
    clearTimeout(S.afk)
    clearTimeout(S.joinT)
    clearTimeout(S.stableT)
    sendQ.length = 0
    S.task = null
    S.moving = false
    log.info(`Disconnected${reason ? ` (${reason})` : ''}${lived ? ` after ${fmtDur(lived)}` : ''}.`)
    if (!S.loggedIn) explainPreLogin(reason, kicked)
    if (S.stopped) return redraw()
    if (S.fatal) {
      S.stopped = true
      log.warn(`Auto-reconnect stopped: ${S.fatal.text}.`)
      log.info('Fix that, then Tab > Connect, or type .rejoin')
    } else if (cfg.autoReconnect) {
      return scheduleReconnect()
    } else {
      S.stopped = true
      log.info('Press Tab > Connect, or type .rejoin')
    }
    redraw()
  })
  redraw()
}

// PartialReadError & co: the packet is skipped by the protocol layer. Count them, show the first and then
// one summary a minute, so a flood stays readable and the details land in bot.log.
function protocolError(e) {
  const P = S.proto
  P.count++
  const first = String(e.message).split('\n')[0].slice(0, 160)
  const field = e.field ? ` [${e.field}]` : ''
  if (allow('proto-file', 10000)) log.dbg(`protocol error #${P.count}${field}: ${first}`)
  if (P.count === 1 || Date.now() - P.shownAt > 60000) {
    P.shownAt = Date.now()
    log.warn(`Packet decode error${field}: ${first}${P.count > 1 ? DIM(`  (${P.count} so far)`) : ''}`)
    if (P.count === 1) log.info(DIM('Usually harmless: that packet is skipped. If it keeps happening and things break, pick another game version.'))
  }
}

// name / version
function setName(name) {
  if (!NAME_RE.test(name || '')) return log.warn('Name must be 3-16 characters: letters, numbers, _')
  cfg.username = name
  remember(name)
  save()
  log.info('Account name: ' + B(name))
  if (S.bot || S.timer) rejoin() // a new name means a new login
  redraw()
}

function setVersion(v) {
  v = String(v || '').toLowerCase()
  if (v !== 'auto' && !VERSION_RE.test(v)) return log.warn('Version must be auto or a number like 1.21.4 or 26.1')
  cfg.version = v
  save()
  log.info(`Game version: ${B(v)}${v === 'auto' ? DIM('  (detected from the server)') : ''}`)
  if (S.bot || S.timer) rejoin() // applies on the next join
  redraw()
}

// chat sending
// Messages go out in order, at most one every CHAT_GAP ms, so fast typing never trips the server's
// spam filter and nothing is dropped or reordered. Mineflayer splits over-long messages itself.
// logged in is enough: login lobbies often hold you before the world ("spawn") arrives
const canChat = () => !!S.bot && (S.spawned || S.loggedIn)

function send(text) {
  if (!canChat()) return log.warn('Not connected - message not sent. Tab > Connect.')
  if (sendQ.length >= CHAT_QUEUE_MAX) return log.warn('Chat queue is full - message dropped.')
  sendQ.push(text)
  drainSend()
}

async function drainSend() {
  if (sending) return
  sending = true
  try {
    while (sendQ.length) {
      const wait = lastSend + CHAT_GAP - Date.now()
      if (wait > 0) await sleep(wait)
      const b = S.bot
      if (!canChat()) { sendQ.length = 0; break }
      lastSend = Date.now()
      try { b.chat(sendQ.shift()) } catch (e) { log.warn('Could not send: ' + e.message) }
    }
  } finally {
    sending = false
  }
}

// login / register
function needLogin(kind) {
  if (loginRun || Date.now() - S.loginAt < 8000) return // the server repeats its "please login" line
  pending = kind
  if (!ui.prompt) promptLogin()
}

async function promptLogin() {
  if (loginRun) return
  const kind = pending || 'login'
  pending = null
  const b = S.bot
  if (!b) return
  loginRun = true
  const prevPanel = ui.panel // a menu may be open underneath
  try {
    const title = kind === 'login' ? 'Login required' : 'Registration required'
    const sent = kind === 'login' ? '/login <password>' : `/register <password>${regTwice ? ' <password>' : ''}`
    showPanel(w => ({
      lines: panelLines(title, [`The server asks ${B(S.name)} to ${kind === 'login' ? 'log in' : 'register'}.`, DIM(`Typed hidden, sent as: ${sent}`)], w),
    }))
    const pw = await ask('Password:', true)
    ui.panel = prevPanel
    redraw(true)
    if (!pw) return
    if (S.bot === b) b.chat(authCommand(kind, pw))
    const a = (await ask('Save it for auto-login? [y/N]')).trim().toLowerCase()
    if (a === 'y') {
      cfg.passwords[pwKey()] = pw
      save()
      log.ok('Password saved to config.json (plain text, owner-only file).')
    }
  } finally {
    loginRun = false
    S.loginAt = Date.now()
  }
}

// .login / .register: ask for the password on the hidden input line
function askCredentials(kind) {
  if (!S.bot) return log.warn('Not connected.')
  needLogin(kind)
}

const afterPrompt = () => { if (pending) promptLogin() }

function forgetPasswords() {
  cfg.passwords = {}
  save()
  log.info('Saved passwords cleared.')
}

module.exports = { KICK_RULES, netKind, OFF, viewValue, status, connect, disconnect, rejoin, stopBot, send, setName, setVersion, forgetPasswords, afterPrompt, askCredentials }
