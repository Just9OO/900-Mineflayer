'use strict'
// One list drives everything: typed commands, .help and the Commands menu.
//   g = group   n = name   a = arguments   q = questions the menu asks for them   d = description
//   slash = also works as /name (and is shown as /name)   alt = other names

const { S } = require('./state')
const { cfg, save } = require('./config')
const { log, push, clearLog, search, hooks } = require('./ui')
const session = require('./session')
const mv = require('./movement')
const play = require('./play')
const auto = require('./auto')
const builder = require('./builder')
const views = require('./views')
const diagnostics = require('./diagnostics')
const swarm = require('./swarm')
const botcommands = require('./botcommands')
const { parseAddr, fmtDur, fmtMB, addrStr } = require('./util')
const { B, DIM, ACCENT, GREEN, RED, grad, G } = require('./theme')
const { ENGINES, RETRY_CHOICES, VIEW_CHOICES, CLIENTS } = require('./constants')

const online = () => {
  const b = S.bot
  if (b && b.entity) return b
  log.warn('Not connected, or not spawned yet.')
  return null
}
const withBot = fn => a => {
  const b = online()
  return b ? fn(b, a) : undefined
}

function setFlag(key, v, label) {
  cfg[key] = v === 'on' ? true : v === 'off' ? false : !cfg[key]
  save()
  log.info(`${label}: ${cfg[key] ? GREEN('ON') : RED('OFF')}`)
}
function cmdAfk(v) {
  setFlag('afk', v, 'Anti-AFK')
  if (cfg.afk) mv.afkLoop()
  else clearTimeout(S.afk)
}
function cmdReconnect(v) {
  setFlag('autoReconnect', v, 'Auto-reconnect')
  if (!cfg.autoReconnect) { clearTimeout(S.timer); S.timer = null }
}
function cmdRetries(v) {
  const n = parseInt(v, 10)
  if (!RETRY_CHOICES.includes(n)) return log.info(`Max reconnect attempts: ${B(cfg.maxRetries || 'unlimited')}  ${DIM('(' + RETRY_CHOICES.join(' | ') + ', 0 = unlimited)')}`)
  cfg.maxRetries = n
  save()
  log.info(`Max reconnect attempts: ${B(n || 'unlimited')}`)
}
function cmdEngine(v) {
  const e = String(v || '').toLowerCase()
  if (!ENGINES.includes(e)) return log.info(`Movement engine: ${B(cfg.engine)}  ${DIM('(' + ENGINES.join(' | ') + ')')}`)
  cfg.engine = e
  save()
  if (S.bot) mv.applyMode(S.bot)
  log.info(`Movement engine: ${B(e)}${e === 'auto' ? DIM('  (built-in movement, all versions)') : ''}`)
}
function cmdResourcePack(v) {
  const m = String(v || '').toLowerCase()
  if (!['accept', 'deny'].includes(m)) return log.info(`Resource packs: ${B(cfg.resourcePacks)}  ${DIM('(accept | deny)')}`)
  cfg.resourcePacks = m
  save()
  log.info(`Resource packs: ${B(m)}${DIM('  (applies to the next pack a server offers)')}`)
}
function cmdViewDist(v) {
  const m = String(v || '').toLowerCase()
  if (!VIEW_CHOICES.includes(m)) return log.info(`View distance: ${B(cfg.viewDistance)}  ${DIM('(' + VIEW_CHOICES.join(' | ') + ')')}`)
  cfg.viewDistance = m
  save()
  let live = ''
  try {
    if (S.bot && S.spawned) { S.bot.setSettings({ viewDistance: session.viewValue(m) }); live = '  (sent to the server now)' }
  } catch (e) { live = `  (could not apply live: ${e.message}; applies on the next join)` }
  log.info(`View distance: ${B(m)}${DIM(live || '  (applies on the next join)')}`)
}
function cmdClient(v) {
  const m = String(v || '').toLowerCase()
  if (!CLIENTS.includes(m)) return log.info(`Client: ${B(cfg.client)}  ${DIM('(' + CLIENTS.join(' | ') + ')')}`)
  if (m === cfg.client) return log.info(`Already on the ${B(m)} client.`)
  // only one client is connected at a time, to save memory and data
  auto.clear()
  builder.stop()
  if (m === 'bots' && (S.bot || S.timer)) session.disconnect()
  if (m === 'main') { swarm.stopAll(); S.viewBot = null }
  cfg.client = m
  save()
  log.ok(m === 'bots' ? `Bots client. ${DIM('.start <count> joins them  ·  .help lists commands')}` : 'Main client.')
}

function serverInfo(b) {
  log.info(`${addrStr(S.host, S.port)}  ·  MC ${b.version}  ·  brand ${(b.game && b.game.serverBrand) || 'unknown'}  ·  ${Object.keys(b.players || {}).length} players  ·  ${b.game && b.game.gameMode}`)
}
function cmdNotify(word) {
  if (word === 'clear') cfg.notify = []
  else if (word) cfg.notify = cfg.notify.includes(word) ? cfg.notify.filter(x => x !== word) : [...cfg.notify, word]
  save()
  log.info(`Watch words: ${cfg.notify.join(', ') || 'none'}`)
}

function cmdProtoErrors(v) {
  setFlag('protocolErrors', v, 'Packet decode errors in the log')
  log.info(DIM('Applies on the next join.'))
}

const CMDS = [
  // Server
  { g: 'Server', n: 'connect', a: '<ip[:port]>', q: ['Server IP[:port]'], d: 'Join a server', f: a => { const t = parseAddr(a[0]); t ? session.connect(t.host, t.port) : log.warn('Usage: .connect <ip[:port]>') } },
  { g: 'Server', n: 'login', d: 'Log in on servers with an auth plugin (asks for the password, hidden)', f: () => session.askCredentials('login') },
  { g: 'Server', n: 'register', d: 'Register on servers with an auth plugin (asks for the password, hidden)', f: () => session.askCredentials('register') },
  { g: 'Server', n: 'rejoin', d: 'Reconnect to the last server', f: () => session.rejoin() },
  { g: 'Server', n: 'disconnect', slash: true, d: 'Leave the server and stop auto-reconnect', f: () => { auto.clear(); builder.stop(); session.disconnect() } },
  // Chat
  { g: 'Chat', n: 'say', a: '<text>', q: ['Message'], d: 'Send text exactly as typed, even if it starts with . or /', f: a => a.length && session.send(a.join(' ')) },
  { g: 'Chat', n: 'turnchat', slash: true, a: '[on|off]', d: 'Show or hide incoming chat (toggles without an argument)', f: a => setFlag('showChat', a[0], 'Chat') },
  { g: 'Chat', n: 'time', a: '[on|off]', d: 'Show a timestamp before every chat line', f: a => setFlag('timestamps', a[0], 'Timestamps') },
  { g: 'Chat', n: 'search', a: '<text>', q: ['Text to find'], d: 'Show earlier lines that contain the text', f: a => find(a.join(' ')) },
  { g: 'Chat', n: 'ignore', a: '[word|clear]', d: 'Hide chat lines containing a word (again to un-hide)', f: a => cmdIgnore(a.join(' ')) },
  { g: 'Chat', n: 'onjoin', a: '[add <line> | del <n> | clear]', d: 'Lines typed automatically after each join, e.g. .onjoin add /survival', f: a => cmdOnJoin(a) },
  // Info
  { g: 'Info', n: 'tab', alt: ['list'], d: 'The tab list: header, players, ping, footer', f: withBot(() => views.tabList()) },
  { g: 'Info', n: 'board', alt: ['sb'], d: 'The sidebar scoreboard', f: withBot(() => views.scoreboard()) },
  { g: 'Info', n: 'ping', d: 'Show your ping', f: withBot(b => log.info(`Ping ${b.player && b.player.ping != null ? b.player.ping + 'ms' : 'unknown'}`)) },
  { g: 'Info', n: 'status', d: 'Overview card: state, server, version, vitals, memory', f: () => diagnostics.showStatus() },
  { g: 'Info', n: 'players', d: 'List the players on the server', f: withBot(b => showPlayers(b)) },
  { g: 'Info', n: 'nearby', d: 'Show entities and players within 40 blocks', f: withBot(b => showNearby(b)) },
  { g: 'Info', n: 'pos', d: 'Show your coordinates', f: withBot(b => { const p = b.entity.position; log.info(`Position: ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`) }) },
  { g: 'Info', n: 'health', d: 'Show health and food', f: withBot(b => log.info(`Health ${b.health}  ·  Food ${b.food}`)) },
  { g: 'Info', n: 'diag', d: 'One-line state dump: version, position, chunks, setbacks', f: () => diagnostics.diag() },
  { g: 'Info', n: 'report', d: 'Self-test (~8s): runs bot-check and a chat test, then prints a diagnosis', f: () => diagnostics.report() },
  // Settings
  { g: 'Settings', n: 'version', a: '[auto|1.21.4|26.1|...]', q: ['Version (auto, 1.21.4, 26.1 ...)'], d: 'Minecraft version to join with (auto, or 1.12 up to 26.1). Try an older one if a server misbehaves', f: a => (a[0] ? session.setVersion(a[0]) : log.info(`Game version: ${B(cfg.version)}`)) },
  { g: 'Settings', n: 'engine', a: `[${ENGINES.join('|')}]`, q: [`Engine (${ENGINES.join(', ')})`], d: 'Movement engine. auto/sim = built-in movement with per-version rules, mineflayer = mineflayer physics', f: a => cmdEngine(a[0]) },
  { g: 'Settings', n: 'name', a: '<ign>', q: ['New account name'], d: 'Change the account name (offline mode) and rejoin', f: a => (a[0] ? session.setName(a[0]) : log.info(`Account: ${B(cfg.username)}  ${DIM('saved: ' + (cfg.accounts.join(', ') || 'none'))}`)) },
  { g: 'Settings', n: 'afk', a: '[on|off]', d: 'Anti-AFK: small random looks and jumps', f: a => cmdAfk(a[0]) },
  { g: 'Settings', n: 'reconnect', a: '[on|off]', d: 'Rejoin automatically after a disconnect', f: a => cmdReconnect(a[0]) },
  { g: 'Settings', n: 'retries', a: '[0|5|10|25|50]', d: 'Give up auto-reconnect after this many failed attempts (0 = never)', f: a => cmdRetries(a[0]) },
  { g: 'Settings', n: 'resourcepack', alt: ['rp'], a: '[accept|deny]', d: 'Answer server resource-pack offers (many servers require accepting)', f: a => cmdResourcePack(a[0]) },
  { g: 'Settings', n: 'viewdist', a: '[min|tiny|short|normal|far]', d: 'Chunk radius requested from the server. Bigger = more terrain and traffic; try normal if movement or terrain misbehaves', f: a => cmdViewDist(a[0]) },
  { g: 'Settings', n: 'protoerrors', a: '[on|off]', d: 'Show packet decode errors (PartialReadError ...) in the log', f: a => cmdProtoErrors(a[0]) },
  { g: 'Settings', n: 'guiview', a: '[on|off]', d: 'Open server windows as a view automatically', f: a => setFlag('guiView', a[0], 'Auto-open windows') },
  { g: 'Settings', n: 'mention', a: '[on|off]', d: 'Mark chat lines that contain your name', f: a => setFlag('mention', a[0], 'Mention marker') },
  { g: 'Settings', n: 'bell', a: '[on|off]', d: 'Ring the terminal bell when you are mentioned', f: a => setFlag('bell', a[0], 'Mention bell') },
  { g: 'Settings', n: 'titles', a: '[on|off]', d: 'Log the on-screen titles servers send', f: a => setFlag('titles', a[0], 'Titles') },
  { g: 'Settings', n: 'respawn', a: '[on|off]', d: 'Respawn automatically after dying (next join)', f: a => setFlag('autoRespawn', a[0], 'Auto-respawn') },
  { g: 'Settings', n: 'forget', d: 'Delete every saved password', f: () => { session.forgetPasswords(); swarm.forgetPasswords() } },
  { g: 'Info', n: 'server', d: 'Server address, version, brand and player count', f: withBot(b => serverInfo(b)) },
  { g: 'Info', n: 'uptime', d: 'How long you have been online', f: withBot(() => log.info(`Online for ${fmtDur(Date.now() - S.spawnedAt)}`)) },
  { g: 'Info', n: 'mem', d: 'Memory used by the client', f: () => log.info(`Memory ${fmtMB(process.memoryUsage().rss)}`) },
  { g: 'Chat', n: 'notify', a: '[word|clear]', d: 'Bell and highlight for messages with a word (default: key)', f: a => cmdNotify(a.join(' ')) },
  { g: 'Settings', n: 'glyphs', a: '[on|off]', d: 'Show resource-pack glyph characters instead of removing them', f: a => setFlag('glyphs', a[0], 'Glyphs') },
  // App
  { g: 'App', n: 'client', a: '[main|bots]', q: ['main or bots'], d: 'Switch between one account (main) and many (bots)', f: a => cmdClient(a[0]) },
  { g: 'App', n: 'menu', d: 'Open the menu (same as Tab on an empty line)', f: () => require('./menus').menu() }, // lazy: menus needs this file
  { g: 'App', n: 'help', d: 'Show this list', f: () => help() },
  { g: 'App', n: 'clear', d: 'Clear the chat window', f: () => clearLog() },
  { g: 'App', n: 'exit', alt: ['quit'], d: 'Disconnect and close the client', f: () => hooks.quit() },
]
const BY = new Map()
for (const c of CMDS) for (const n of [c.n, ...(c.alt || [])]) BY.set(n, c)

// main-client commands that also make sense with many bots
const SHARED = new Set(['glyphs', 'turnchat', 'time', 'search', 'notify', 'mem', 'client', 'version', 'reconnect', 'resourcepack', 'bell', 'forget', 'menu', 'help', 'clear', 'exit'])
const bots = () => cfg.client === 'bots'
const active = () => (bots() ? [...botcommands.CMDS, ...play.CMDS, ...CMDS.filter(c => SHARED.has(c.n))] : [...CMDS, ...play.CMDS])
const groups = () => [...new Set(active().map(c => c.g))]
const lookup = name => {
  const n = name.toLowerCase()
  if (!bots()) return BY.get(n) || play.BY.get(n)
  const c = botcommands.BY.get(n) || play.BY.get(n)
  if (c) return c
  const m = BY.get(n)
  return m && SHARED.has(m.n) ? m : null
}

// info helpers
function showPlayers(b) {
  const ps = Object.values(b.players || {})
  const shown = ps.slice(0, 60).map(p => p.username + (p.ping != null ? ` ${p.ping}ms` : ''))
  log.info(`Players (${ps.length}): ${shown.join(', ')}${ps.length > 60 ? ` ...+${ps.length - 60}` : ''}`)
}

function showNearby(b) {
  const me = b.entity.position
  const rows = Object.values(b.entities || {})
    .filter(e => e !== b.entity && e.position)
    .map(e => [e.position.distanceTo(me), e.type === 'player' ? e.username || e.name : e.displayName || e.name || e.type])
    .filter(r => r[0] <= 40)
    .sort((x, y) => x[0] - y[0])
    .slice(0, 15)
  log.info('Nearby: ' + (rows.map(([d, n]) => `${n} ${d.toFixed(0)}m`).join(', ') || 'nothing within 40 blocks'))
}

// chat helpers

function find(text) {
  if (!text) return log.warn('Usage: .search <text>')
  const found = search(text)
  push([B(ACCENT(`Search: ${text}`)), ...(found.length ? found.map(l => '  ' + l) : ['  nothing found'])].join('\n'))
}

function cmdIgnore(word) {
  if (word === 'clear') cfg.ignore = []
  else if (word) cfg.ignore = cfg.ignore.includes(word) ? cfg.ignore.filter(x => x !== word) : [...cfg.ignore, word]
  save()
  log.info(`Ignored words: ${cfg.ignore.join(', ') || 'none'}`)
}

function cmdOnJoin([op, ...rest]) {
  const line = rest.join(' ')
  if (op === 'add' && line) {
    if (/^[\\/.](login|l|register|reg)(\s|$)/i.test(line)) return log.warn('Not saved: passwords belong in the login prompt, which can remember them.')
    cfg.onJoin.push(line)
    cfg.onJoin = cfg.onJoin.slice(0, 10)
  } else if (op === 'del') cfg.onJoin.splice(parseInt(line, 10) - 1, 1)
  else if (op === 'clear') cfg.onJoin = []
  else if (op) return log.warn('Usage: .onjoin [add <line> | del <n> | clear]')
  save()
  log.info(cfg.onJoin.length ? 'On join: ' + cfg.onJoin.map((l, i) => `${i + 1}) ${l}`).join('   ') : 'On join: nothing')
}

// dispatch
async function exec(c, a) {
  try { await c.f(a) } catch (e) { log.warn(`${c.n}: ${e && e.message}`) }
}

// a typed line in the Bots client that is not a client command
function botsSay(t) {
  const at = /^@(\S+)\s+(.+)$/.exec(t) // @Bot2 hello   @all hello
  if (at && at[1].toLowerCase() === 'all') return swarm.broadcast(at[2])
  const who = at && swarm.get(at[1])
  if (who) return swarm.chat(who, at[2]) || log.warn(`${who.name} is not connected.`)
  const as = swarm.sayAs()
  // by default plain chat comes from one account only, so twenty bots do not repeat the same sentence
  if (as === 'all' || (as === 'auto' && t[0] === '/')) return swarm.broadcast(t)
  const r = as === 'auto' ? swarm.watchedRec() : swarm.get(as)
  if (!r || !swarm.chat(r, t)) log.warn('That bot is not connected. .chat all sends from every bot.')
}

function handleLine(line) {
  const t = line.trim()
  if (!t) return
  if (t[0] === '.') { // .command = client command
    const [n, ...a] = t.slice(1).split(/\s+/)
    const c = lookup(n)
    if (c) return exec(c, a)
    if (BY.has(n.toLowerCase())) return log.warn(`.${n} is only in the Main client. (.client main)`)
    return log.warn(`Unknown command .${n}. Type .help`)
  }
  if (t[0] === '/') { // some /names are ours, every other /command goes to the server
    const [n, ...a] = t.slice(1).split(/\s+/)
    const c = lookup(n)
    if (c && c.slash) return exec(c, a)
    if (bots() && BY.get(n.toLowerCase())?.slash) return log.warn(`/${n} is only in the Main client. (.client main)`)
  }
  return bots() ? botsSay(t) : session.send(t)
}

function help() {
  const rows = [
    '',
    grad(`${G.h.repeat(3)} ${bots() ? 'Bots' : 'Main'} commands ${G.h.repeat(24)}`),
    DIM(bots() ? '  Chat from the watched bot, /command from all  ·  @Bot2 text  ·  .chat all' : '  Type to chat  ·  /command goes to the server  ·  .command runs a client command'),
    '',
  ]
  for (const g of groups()) {
    rows.push(B(ACCENT(g)))
    for (const c of active().filter(x => x.g === g)) {
      const p = c.slash && !bots() ? '/' : '.'
      rows.push(`  ${B(p + c.n)} ${DIM(c.a || '')}${c.alt ? DIM('  also ' + c.alt.map(x => p + x).join(' ')) : ''}\n      ${c.d}`)
    }
    rows.push('')
  }
  push(rows.join('\n'))
}

module.exports = { CMDS, active, groups, cmdClient, exec, handleLine, help, setFlag, cmdAfk, cmdReconnect, cmdRetries, cmdEngine, cmdResourcePack, cmdViewDist, cmdProtoErrors }
