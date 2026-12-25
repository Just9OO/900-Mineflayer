'use strict'
// Wires the modules together, installs process-level safety nets and starts the UI.

const { S } = require('./state')
const config = require('./config')
const logfile = require('./logfile')
const ui = require('./ui')
const session = require('./session')
const commands = require('./commands')
const menus = require('./menus')
const views = require('./views')
const swarm = require('./swarm')
const auto = require('./auto')
const { makeCompleter } = require('./complete')
const T = require('./theme')
const { VERSION } = require('./constants')
const { allow } = require('./util')

const { log } = ui

let quitting = false
function quit() {
  if (quitting) return
  quitting = true
  S.stopped = true
  auto.clear()
  try { swarm.stopAll() } catch (e) { logfile.write('ERROR', 'stopAll: ' + e.message) }
  try { session.stopBot() } catch (e) { logfile.write('ERROR', 'stopBot: ' + e.message) }
  logfile.write('INFO', 'client closed')
  ui.stop()
  process.stdout.write(T.DIM('Disconnected. Bye.') + '\n')
  setTimeout(() => process.exit(0), 200) // gives the disconnect packet time to leave
}

// Keep a long-running session alive through stray errors, but never silently: show it (once per few
// seconds per message) and keep the stack in bot.log.
function fatal(what, e) {
  const msg = e && e.message ? e.message : String(e)
  logfile.write('ERROR', `${what}: ${(e && e.stack) || msg}`)
  if (allow(`${what}:${msg}`, 5000)) log.error(`${what}: ${msg}  ${T.DIM('(stack in bot.log)')}`)
}

function banner() {
  const pad = '  '
  ui.push([
    '',
    ...T.logoRows(ui.ui.w - 4).map(l => pad + l),
    pad + T.DIM(`offline accounts  ·  v${VERSION}`),
    pad + T.DIM('Tab menu  ·  .help commands  ·  PgUp/PgDn scroll'),
    '',
  ].join('\n'))
}

function main() {
  if (!process.stdout.isTTY || !process.stdin.isTTY) {
    console.error('This client needs an interactive terminal. Run it directly: node bot.js')
    process.exit(1)
  }

  config.setErrorHandler(m => log.warn(m))
  ui.hooks.quit = quit
  const bots = () => config.cfg.client === 'bots'
  const botNow = () => { const r = swarm.watchedRec(); return r && r.spawned ? r.bot : null }
  ui.hooks.complete = makeCompleter(
    () => commands.active().map(c => c.n),
    () => (bots() ? botNow() : S.spawned ? S.bot : null),
    () => (bots() ? swarm.all().map(r => r.name) : []),
  )
  ui.hooks.window = () => views.serverWindow()
  ui.hooks.menu = () => menus.menu()
  ui.hooks.status = () => ({ ...(bots() ? swarm.status() : session.status()), auto: auto.label() })
  auto.setRunner((line, t) => {
    if (!bots()) return ui.hooks.line(line)
    const r = swarm.get(t.name)
    if (!r) return
    if (line[0] === '.') require('./botcommands').runFor(r, line).catch(e => log.dbg('repeat: ' + e.message))
    else swarm.chat(r, line)
  })
  ui.hooks.afterPrompt = session.afterPrompt
  ui.hooks.line = line => Promise.resolve(commands.handleLine(line)).catch(e => log.warn('Error: ' + (e && e.message)))

  process.on('uncaughtException', e => fatal('Uncaught exception', e))
  process.on('unhandledRejection', e => fatal('Unhandled rejection', e))
  process.on('exit', ui.stop)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, quit)
  process.stdout.on('error', e => { if (e.code === 'EPIPE') quit() }) // the terminal went away

  logfile.write('INFO', `client v${VERSION} started (node ${process.version})`)
  ui.start()
  banner()
  for (const w of config.warnings) log.warn(w)
  if (config.cfg.client === 'bots') log.info(`Bots client  ${T.DIM('.start <count> to join  ·  .client main to switch back')}`)
  if (config.cfg.last) log.info(`Last server: ${T.B(require('./util').addrStr(config.cfg.last.host, config.cfg.last.port))}  ${T.DIM('(.rejoin to join it again)')}`)
  setTimeout(() => menus.menu(), 150)
}

module.exports = { main }
