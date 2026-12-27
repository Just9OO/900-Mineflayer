'use strict'
// Commands that manage the Bots client. Movement, items and automation are in play.js.

const swarm = require('./swarm')
const play = require('./play')
const auto = require('./auto')
const builder = require('./builder')
const { cfg, save } = require('./config')
const { log, push, ask, openView, closeView, refreshPanel } = require('./ui')
const { parseAddr, addrStr, fmtDur, fmtMB, pad2 } = require('./util')
const { B, DIM, ACCENT, GREEN, YELLOW, RED, G } = require('./theme')
const C = require('./constants')

const num = (v, lo, hi) => {
  const n = parseInt(v, 10)
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null
}
const mem = () => fmtMB(process.memoryUsage().rss)

function lastServer() {
  return swarm.server() || cfg.last
}

async function askPassword(name) {
  const pw = await ask(name ? `Password for ${name}:` : 'Shared password for all bots (Enter to skip):', true)
  if (!pw) return
  if (name) return swarm.setPassword(pw, name)
  const keep = (await ask('Save it for next time? [y/N]')).trim().toLowerCase() === 'y'
  swarm.setPassword(pw, null, keep)
  log.ok(keep ? 'Password set and saved (plain text in config.json).' : 'Password set until you close the client.')
}

async function start(count, target) {
  if (count != null && count !== '') {
    const n = num(count, 1, C.MAX_BOTS)
    if (!n) return log.warn(`Bot count must be 1-${C.MAX_BOTS}.`)
    cfg.bots.count = n
    save()
  }
  const t = target || lastServer()
  if (!t) return log.warn('No server yet. Use .connect <ip[:port]>')
  if (!swarm.hasPassword()) await askPassword()
  cfg.last = { host: t.host, port: t.port }
  save()
  swarm.start(t.host, t.port, cfg.bots.count)
}

// dashboard
const STATE_COLOR = { online: GREEN, joining: YELLOW, queued: DIM, waiting: YELLOW, failed: RED, off: DIM }

function detailOf(r) {
  if (r.state === 'online' && r.bot) {
    const ping = r.bot.player && r.bot.player.ping != null ? `${r.bot.player.ping}ms ` : ''
    return `${G.heart}${Math.round(r.bot.health || 0)} ${ping}${fmtDur(Date.now() - r.spawnedAt)}`
  }
  if (r.state === 'waiting') return `in ${Math.max(0, Math.ceil((r.nextAt - Date.now()) / 1000))}s`
  return String(r.note || '').slice(0, 40)
}

function dashboard() {
  let index = 0
  openView({
    route: 'bots',
    hints: [['↑↓', 'pick'], ['Enter', 'watch'], ['r', 'rejoin'], ['x', 'leave'], ['i', 'inv'], ['g', 'gui'], ['q', 'close']],
    build(w) {
      const list = swarm.all()
      index = Math.max(0, Math.min(index, list.length - 1))
      const watched = swarm.watchedRec()
      const wide = Math.min(16, Math.max(6, ...list.map(r => r.name.length)))
      const rows = list.map((r, i) => {
        const color = STATE_COLOR[r.state] || DIM
        const mark = i === index ? ACCENT(G.arrow) : ' '
        const name = r.name.padEnd(wide)
        return `${mark} ${color(G.dot)} ${i === index ? B(name) : name} ${color(String(r.state).padEnd(7))} ${DIM(detailOf(r))}${r.hits ? YELLOW(` ★${r.hits}`) : ''}${r === watched ? ACCENT(' (watched)') : ''}`
      })
      const head = `${GREEN(swarm.online().length + ' online')}  ${DIM(`of ${list.length}  ·  memory ${mem()}`)}${swarm.paused() ? '  ' + YELLOW('paused') : ''}`
      const lines = ['', ' ' + head, '', ...(rows.length ? rows.map(x => ' ' + x) : [DIM('  No bots yet. .start <count>')])]
      return { lines: lines.map(l => (w > 80 ? '  ' : '') + l), focus: 3 + index }
    },
    key(t) {
      const r = swarm.all()[index]
      switch (t) {
        case '\x1b[A': case '\x1bOA': case 'k': index--; break
        case '\x1b[B': case '\x1bOB': case 'j': index++; break
        case '\x1b[5~': index -= 10; break
        case '\x1b[6~': index += 10; break
        case '\x1b': case 'q': case '\t': return closeView()
        case '\r': case '\n': case '\r\n': if (r) swarm.setWatched(r.name); break
        case 'r': if (r) swarm.rejoin(r.name); break
        case 'x': if (r) swarm.leave(r.name); break
        case 'i': if (r) { closeView(); return play.BY.get('inv').f([r.name]) } break
        case 'g': if (r) { closeView(); return play.BY.get('gui').f([r.name]) } break
      }
      refreshPanel()
    },
  })
}

// table
const CMDS = [
  { g: 'Bots', n: 'start', a: '[count]', q: ['How many bots (Enter = last count)'], d: 'Join that many bots on the last server', f: a => start(a[0]) },
  { g: 'Bots', n: 'connect', a: '<ip[:port]> [count]', q: ['Server IP[:port]', 'How many bots'], d: 'Pick the server and join', f: a => { const t = parseAddr(a[0]); return t ? start(a[1], t) : log.warn('Usage: .connect <ip[:port]> [count]') } },
  { g: 'Bots', n: 'leave', slash: true, alt: ['disconnect'], a: '[name|all]', d: 'Disconnect one bot, or all of them', f: a => {
    if (a[0] && a[0] !== 'all') return swarm.leave(a[0]) ? log.info(`${a[0]} left.`) : log.warn(`No bot called ${a[0]}.`)
    swarm.stopAll()
    auto.clear()
    builder.stop()
    log.info('All bots disconnected.')
  } },
  { g: 'Bots', n: 'rejoin', a: '[name|all]', d: 'Reconnect one bot, or all of them', f: a => { const n = swarm.rejoin(a[0]); log.info(n ? `Rejoining ${n}.` : 'Nothing to rejoin.') } },
  { g: 'Bots', n: 'resume', d: 'Continue the join queue after it paused', f: () => { swarm.resume(); log.info('Join queue running.') } },
  { g: 'Bots', n: 'dash', alt: ['list', 'bots'], d: 'Live list of every bot', f: () => dashboard() },
  // Accounts
  { g: 'Accounts', n: 'add', a: '<names...>', q: ['Names, separated by spaces'], d: 'Save your own account names (used before prefix names)', f: a => {
    const bad = a.filter(n => !C.NAME_RE.test(n))
    for (const n of a.filter(x => C.NAME_RE.test(x))) if (!cfg.bots.names.some(x => x.toLowerCase() === n.toLowerCase())) cfg.bots.names.push(n)
    save()
    if (bad.length) log.warn('Not valid names: ' + bad.join(' '))
    log.info(`Saved names (${cfg.bots.names.length}): ${cfg.bots.names.join(', ') || 'none'}`)
  } },
  { g: 'Accounts', n: 'remove', a: '<name|all>', q: ['Name (or all)'], d: 'Delete saved account names', f: a => {
    cfg.bots.names = a[0] === 'all' ? [] : cfg.bots.names.filter(n => n.toLowerCase() !== String(a[0]).toLowerCase())
    save()
    log.info(`Saved names: ${cfg.bots.names.join(', ') || 'none'}`)
  } },
  { g: 'Accounts', n: 'prefix', a: '<text>', q: ['Name prefix'], d: 'Generated names are prefix1, prefix2 ...', f: a => {
    if (a[0] && !/^[A-Za-z0-9_]{2,12}$/.test(a[0])) return log.warn('Prefix: 2-12 letters, numbers or _')
    if (a[0]) { cfg.bots.prefix = a[0]; save() }
    log.info(`Names: ${swarm.roster(Math.min(cfg.bots.count, 6)).join(', ')}${cfg.bots.count > 6 ? ' ...' : ''}`)
  } },
  { g: 'Accounts', n: 'password', a: '[name|clear]', d: 'Set the shared password, or a different one for one bot', f: a => {
    if (a[0] === 'clear') { swarm.forgetPasswords(); return log.info('Bot passwords cleared.') }
    if (a[0] && !C.NAME_RE.test(a[0])) return log.warn('Type only .password, the password is asked hidden.')
    return askPassword(a[0])
  } },
  { g: 'Accounts', n: 'delay', a: `[${C.MIN_BOT_DELAY}-60]`, q: ['Seconds between joins'], d: 'Time between two joins. Longer is safer against throttling', f: a => {
    const n = num(a[0], C.MIN_BOT_DELAY, 60)
    if (n) { cfg.bots.delay = n; save() }
    log.info(`One join every ${cfg.bots.delay}s.`)
  } },
  // Talk
  { g: 'Talk', n: 'all', a: '<text or /command>', q: ['Text or /command'], d: 'Send from every bot (a /command typed alone does this too)', f: (a, only) => a.length && (only ? swarm.chat(only, a.join(' ')) : swarm.broadcast(a.join(' '))) },
  { g: 'Talk', n: 'to', a: '<name> <text>', q: ['Bot name', 'Text or /command'], d: 'Send from one bot', f: a => {
    const r = swarm.get(a[0])
    if (!r || a.length < 2) return log.warn('Usage: .to <name> <text>')
    if (!swarm.chat(r, a.slice(1).join(' '))) log.warn(`${r.name} is not connected.`)
  } },
  { g: 'Talk', n: 'watch', a: '[name|off]', q: ['Bot name (or off)'], d: 'Choose whose chat you see', f: a => {
    if (a[0] && !swarm.setWatched(a[0])) return log.warn(`No bot called ${a[0]}.`)
    const r = swarm.watchedRec()
    log.info(r ? `Watching ${B(r.name)}.` : 'Not watching any bot.')
  } },
  { g: 'Talk', n: 'onjoin', a: '[add <line> | del <n> | clear]', d: 'Lines every bot runs after joining, e.g. .onjoin add .use', f: ([op, ...rest]) => {
    const line = rest.join(' ')
    if (op === 'add' && line) {
      if (/^[\\/.](login|l|register|reg)(\s|$)/i.test(line)) return log.warn('Not needed: bots log in with .password by themselves.')
      cfg.bots.onJoin = [...cfg.bots.onJoin, line].slice(0, 10)
    } else if (op === 'del') cfg.bots.onJoin.splice(parseInt(line, 10) - 1, 1)
    else if (op === 'clear') cfg.bots.onJoin = []
    else if (op) return log.warn('Usage: .onjoin [add <line> | del <n> | clear]')
    save()
    log.info(cfg.bots.onJoin.length ? 'Bots on join: ' + cfg.bots.onJoin.map((l, i) => `${i + 1}) ${l}`).join('   ') : 'Bots on join: nothing')
  } },
  { g: 'Talk', n: 'hits', d: 'Which bots were named in watch-word messages', f: () => {
    const list = swarm.all().filter(r => r.hits).sort((x, y) => y.hits - x.hits)
    log.info(list.length ? list.map(r => `${r.name} ${r.hits}`).join('  ·  ') : 'No watch-word messages have named a bot yet.')
  } },
  { g: 'Talk', n: 'chat', a: '[all|auto|name]', q: ['all, auto or a bot name'], d: 'Who your typed lines come from. auto = chat from the watched bot, /commands from all', f: a => {
    if (a[0] && !swarm.setSayAs(a[0])) return log.warn(`No bot called ${a[0]}.`)
    const s = swarm.sayAs()
    log.info(s === 'auto' ? 'Chat from the watched bot, /commands from every bot.' : `Everything you type comes from ${B(s)}.`)
  } },
  { g: 'Talk', n: 'on', a: '<name> <command>', q: ['Bot name', 'Command (e.g. .use)'], d: 'Run a command on one bot, e.g. .on Bot2 farm', f: a => {
    const r = swarm.get(a[0])
    if (!r || a.length < 2) return log.warn('Usage: .on <name> <command>')
    return runFor(r, a.slice(1).join(' '))
  } },
  // Look
  { g: 'Look', n: 'pos', d: 'Where every bot is', f: (a, only) => {
    const list = only ? [only] : swarm.online()
    const rows = list.filter(r => r.bot && r.bot.entity).map(r => { const p = r.bot.entity.position; return `  ${r.name.padEnd(16)} ${p.x.toFixed(0)} ${p.y.toFixed(0)} ${p.z.toFixed(0)}` })
    push([B(ACCENT('Positions')), ...(rows.length ? rows : ['  no bot is online'])].join('\n'))
  } },
  { g: 'Look', n: 'status', d: 'Summary of the swarm', f: () => {
    const t = lastServer()
    const count = s => swarm.all().filter(r => r.state === s).length
    const d = new Date()
    log.info(`${t ? addrStr(t.host, t.port) : 'no server'}  ·  ${swarm.online().length} online, ${count('joining') + count('queued')} joining, ${count('waiting')} waiting, ${count('failed')} failed  ·  memory ${mem()}  ·  ${pad2(d.getHours())}:${pad2(d.getMinutes())}`)
  } },
  // Settings
  { g: 'Bot settings', n: 'afk', a: '[on|off]', d: 'Anti-AFK for bots, one at a time', f: a => {
    cfg.bots.afk = a[0] === 'on' ? true : a[0] === 'off' ? false : !cfg.bots.afk
    save()
    swarm.setAfk(cfg.bots.afk)
    log.info(`Bot anti-AFK: ${cfg.bots.afk ? GREEN('ON') : RED('OFF')}`)
  } },
]
const BY = new Map()
for (const c of CMDS) for (const n of [c.n, ...(c.alt || [])]) BY.set(n, c)

// one command line for one bot (.on and .onjoin)
async function runFor(r, line) {
  const [first, ...a] = line.replace(/^\./, '').split(/\s+/)
  if (first.startsWith('/')) return swarm.chat(r, line)
  const c = play.BY.get(first.toLowerCase()) || BY.get(first.toLowerCase())
  if (!c || c.g === 'Bots' || c.n === 'on') return log.warn(`Cannot run "${first}" for one bot.`)
  await c.f(a, r)
}

module.exports = { CMDS, BY, runFor, start, dashboard, askPassword }
