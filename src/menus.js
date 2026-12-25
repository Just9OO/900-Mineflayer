'use strict'
// Menu screens. Every menu function resolves true when the whole menu should close (so you can see the result).

const { S } = require('./state')
const { cfg, save } = require('./config')
const { ui, log, ask, choose, hidePanel, BACK, CLOSE, hooks } = require('./ui')
const session = require('./session')
const commands = require('./commands')
const views = require('./views')
const swarm = require('./swarm')
const botcommands = require('./botcommands')
const W = require('./widgets')
const { addrStr, parseAddr, fmtDur, fmtMB } = require('./util')
const { VERSION_FAMILIES, TESTED, ENGINES, RETRY_CHOICES, VIEW_CHOICES, MAX_BOTS } = require('./constants')
const { DIM, P, G, paint, fg } = require('./theme')

let open = false

// choose() + the id of the picked item (items must not change between the key press and here)
async function pick(spec) {
  const r = await choose(spec)
  if (r === BACK || r === CLOSE) return { r }
  const items = typeof spec.items === 'function' ? spec.items() : spec.items
  return { r, id: items[r] && items[r].id }
}

const onOff = v => ({ value: v ? 'ON' : 'OFF', valueColor: v ? P.ok : P.bad })

// command browser
async function runCmd(c) {
  hidePanel() // output shows in the chat window
  const a = []
  for (const q of c.q || []) a.push((await ask(q + ':')).trim())
  if (c.q && c.a && c.a[0] === '<' && !a[0]) return
  await commands.exec(c, a.filter(Boolean))
}

async function groupMenu(g) {
  const list = commands.active().filter(c => c.g === g)
  const { r } = await pick({
    crumbs: ['Main menu', 'Commands'],
    title: g,
    items: list.map(c => ({ label: (c.slash && cfg.client === 'main' ? '/' : '.') + c.n, hint: c.a || '', desc: c.d })),
  })
  if (r === CLOSE) return true
  if (r === BACK) return false
  await runCmd(list[r])
  return true
}

async function commandsMenu() {
  let index = 0
  for (;;) {
    const { r } = await pick({
      crumbs: ['Main menu'],
      title: 'Commands',
      index,
      items: commands.groups().map(g => ({ label: g, hint: commands.active().filter(c => c.g === g).map(c => c.n).slice(0, 4).join(', ') + ', ...' })),
    })
    if (r === CLOSE) return true
    if (r === BACK) return false
    index = r
    if (await groupMenu(commands.groups()[r])) return true
  }
}

// connect
async function serverMenu() {
  for (;;) {
    const last = cfg.last && addrStr(cfg.last.host, cfg.last.port)
    const { r, id } = await pick({
      crumbs: ['Main menu'],
      title: 'Connect',
      items: () => [
        ...cfg.servers.map(s => ({ id: 'srv', label: s, hint: s === last ? 'last used' : '' })),
        { sep: true },
        { id: 'new', label: 'New server...', hint: 'type an address' },
        { id: 'remove', label: 'Remove a saved server...', disabled: !cfg.servers.length },
      ],
    })
    if (r === CLOSE) return true
    if (r === BACK) return false
    if (id === 'srv') {
      const t = parseAddr(cfg.servers[r])
      if (t) session.connect(t.host, t.port)
      return true
    }
    if (id === 'new') {
      const text = (await ask('Server IP[:port]:')).trim()
      if (!text) continue
      const t = parseAddr(text)
      if (!t) { log.warn(`"${text}" is not a valid address (host or host:port, port 1-65535).`); continue }
      session.connect(t.host, t.port)
      return true
    }
    if (id === 'remove') {
      const rm = await pick({ crumbs: ['Main menu', 'Connect'], title: 'Remove a saved server', items: () => cfg.servers.map(s => ({ label: s })) })
      if (rm.r === CLOSE) return true
      if (rm.r >= 0) { log.info('Removed ' + cfg.servers[rm.r]); cfg.servers.splice(rm.r, 1); save() }
    }
  }
}

// version / account
const mark = v => (v === cfg.version ? { value: `${G.dot} current`, valueColor: P.ok } : {})

// two levels: pick the family (1.12 ... 26.1), then the release
async function versionMenu() {
  for (;;) {
    const top = ['auto', ...VERSION_FAMILIES.map(f => f[0])]
    const current = VERSION_FAMILIES.find(f => f[1].includes(cfg.version))
    const { r } = await pick({
      crumbs: ['Main menu'],
      title: 'Game version',
      index: current ? top.indexOf(current[0]) : 0,
      items: () => top.map(k => (k === 'auto'
        ? { label: 'Auto', hint: 'detect from the server (recommended)', ...mark('auto') }
        : { label: k, hint: k === '26.1' ? 'newest supported' : `${k}.x releases`, ...(current && current[0] === k ? mark(cfg.version) : {}) })),
      footer: ['Applies on the next join (the client rejoins now if connected).'],
    })
    if (r === CLOSE) return true
    if (r === BACK) return false
    if (r === 0) { session.setVersion('auto'); return true }
    const [family, list] = VERSION_FAMILIES[r - 1]
    if (list.length === 1) { session.setVersion(list[0]); return true }
    const sub = await pick({
      crumbs: ['Main menu', 'Game version'],
      title: family,
      index: Math.max(0, list.indexOf(cfg.version)),
      items: () => list.map(v => ({ label: v, hint: TESTED.includes(v) ? 'tested by mineflayer' : '', ...mark(v) })),
      footer: ['Releases without a note are not on mineflayer\'s tested list.'],
    })
    if (sub.r === CLOSE) return true
    if (sub.r === BACK) continue
    session.setVersion(list[sub.r])
    return true
  }
}

async function nameMenu() {
  const { r, id } = await pick({
    crumbs: ['Main menu'],
    title: 'Account name',
    items: () => [
      ...cfg.accounts.map(n => ({ id: 'acc', label: n, ...(n === cfg.username && { value: `${G.dot} current`, valueColor: P.ok }) })),
      { sep: true },
      { id: 'new', label: 'New name...', hint: '3-16 letters, numbers, _' },
      { id: 'del', label: 'Delete a saved name...', disabled: !cfg.accounts.length },
    ],
    footer: ['Offline mode: any name works, Minecraft itself needs no password.'],
  })
  if (r === CLOSE) return true
  if (r === BACK) return false
  if (id === 'acc') { session.setName(cfg.accounts[r]); return true }
  if (id === 'new') {
    const name = (await ask('New name:')).trim()
    if (!name) return false
    session.setName(name)
    return true
  }
  const del = await pick({ crumbs: ['Main menu', 'Account name'], title: 'Delete a saved name', items: () => cfg.accounts.map(n => ({ label: n })) })
  if (del.r === CLOSE) return true
  if (del.r >= 0) { log.info('Removed ' + cfg.accounts[del.r]); cfg.accounts.splice(del.r, 1); save() }
  return false
}

// settings
const cycle = (list, cur) => list[(list.indexOf(cur) + 1) % list.length]

const SETTINGS = [
  { label: 'Auto-reconnect', hint: 'rejoin after a disconnect', view: () => onOff(cfg.autoReconnect), act: () => commands.cmdReconnect() },
  { label: 'Max reconnect attempts', hint: 'then give up', view: () => ({ value: cfg.maxRetries ? String(cfg.maxRetries) : 'unlimited' }), act: () => commands.cmdRetries(cycle(RETRY_CHOICES, cfg.maxRetries)) },
  { label: 'Anti-AFK', hint: 'small random looks and jumps', view: () => onOff(cfg.afk), act: () => commands.cmdAfk() },
  { label: 'Open windows as a view', view: () => onOff(cfg.guiView), act: () => commands.setFlag('guiView', undefined, 'Auto-open windows') },
  { label: 'Mark my name in chat', view: () => onOff(cfg.mention), act: () => commands.setFlag('mention', undefined, 'Mention marker') },
  { label: 'Bell on mention', view: () => onOff(cfg.bell), act: () => commands.setFlag('bell', undefined, 'Mention bell') },
  { label: 'Server titles', view: () => onOff(cfg.titles), act: () => commands.setFlag('titles', undefined, 'Titles') },
  { label: 'Auto-respawn', hint: 'next join', view: () => onOff(cfg.autoRespawn), act: () => commands.setFlag('autoRespawn', undefined, 'Auto-respawn') },
  { label: 'Chat timestamps', view: () => onOff(cfg.timestamps), act: () => commands.setFlag('timestamps', undefined, 'Timestamps') },
  { label: 'Show chat', view: () => onOff(cfg.showChat), act: () => commands.setFlag('showChat', undefined, 'Chat') },
  { label: 'Resource packs', hint: 'answer server offers', view: () => ({ value: cfg.resourcePacks, valueColor: cfg.resourcePacks === 'accept' ? P.ok : P.warn }), act: () => commands.cmdResourcePack(cycle(['accept', 'deny'], cfg.resourcePacks)) },
  { label: 'View distance', hint: 'chunks requested', view: () => ({ value: cfg.viewDistance }), act: () => commands.cmdViewDist(cycle(VIEW_CHOICES, cfg.viewDistance)) },
  { label: 'Packet decode errors', hint: 'shown in the log, next join', view: () => ({ value: cfg.protocolErrors ? 'show' : 'hide' }), act: () => commands.cmdProtoErrors() },
  { label: 'Movement engine', hint: 'auto/sim = built-in | mineflayer', view: () => ({ value: cfg.engine }), act: () => commands.cmdEngine(cycle(ENGINES, cfg.engine)) },
  {
    label: 'Saved passwords', hint: 'Enter deletes them all', view: () => ({ value: `${Object.keys(cfg.passwords).length} saved` }),
    act: async () => {
      if (!Object.keys(cfg.passwords).length) return
      if ((await ask('Delete every saved password? [y/N]')).trim().toLowerCase() === 'y') session.forgetPasswords()
    },
  },
]

async function settingsMenu() {
  let index = 0
  for (;;) {
    const { r } = await pick({
      crumbs: ['Main menu'],
      title: 'Settings',
      index,
      items: () => SETTINGS.map(s => ({ label: s.label, hint: s.hint, ...s.view() })),
      footer: ['Enter toggles or cycles the selected setting.'],
    })
    if (r === CLOSE) return true
    if (r === BACK) return false
    index = r
    await SETTINGS[r].act()
  }
}

// main menu
function card(bw) {
  const st = session.status()
  const col = { online: P.ok, joining: P.warn, reconnecting: P.warn, offline: P.bad }[st.state]
  const state = paint(fg(col), `${G.dot} ${st.state.toUpperCase()}${st.wait ? ` ${st.wait}s` : ''}`) + (st.hp != null ? DIM(`   hp ${st.hp}  food ${st.food}${st.ping != null ? '  ' + st.ping + 'ms' : ''}`) : '')
  return W.box('Session', [
    W.kv('State', state),
    ...(st.uptime ? [W.kv('Online', fmtDur(st.uptime))] : []),
    W.kv('Server', st.host || DIM('not connected')),
    W.kv('Account', cfg.username),
    W.kv('Version', `MC ${st.version}${cfg.version === 'auto' ? DIM('  (auto)') : ''}`),
  ], bw)
}

const idle = () => !S.bot && !S.timer
const clientItem = () => ({ id: 'client', label: 'Client type', value: cfg.client === 'bots' ? 'Bots' : 'Main', hint: cfg.client === 'bots' ? 'many accounts' : 'one account' })
const tail = () => [
  { sep: true, label: 'MORE' },
  { id: 'commands', label: 'Commands', hint: 'all, with descriptions' },
  { id: 'help', label: 'Help', hint: 'command list' },
  { id: 'quit', label: 'Quit', hint: 'Ctrl+C' },
]
const mainItems = () => [
  clientItem(),
  { sep: true, label: 'SERVER' },
  { id: 'connect', label: 'Connect', hint: 'join a server' },
  { id: 'rejoin', label: 'Rejoin', hint: cfg.last ? addrStr(cfg.last.host, cfg.last.port) : 'none yet', disabled: !cfg.last },
  { id: 'disconnect', label: 'Disconnect', hint: 'and stop auto-reconnect', disabled: idle() },
  { sep: true, label: 'VIEWS' },
  { id: 'move', label: 'Drive', hint: 'walk with w a s d', disabled: !S.spawned },
  { id: 'farm', label: 'Mob farm', hint: 'pick mobs to hit', disabled: !S.spawned },
  { id: 'inv', label: 'Inventory', hint: 'see and use your items', disabled: !S.spawned },
  { id: 'gui', label: 'Server window', hint: 'the open chest or menu', disabled: !(S.spawned && S.bot && S.bot.currentWindow) },
  { id: 'tab', label: 'Tab list', hint: 'players and ping', disabled: !S.spawned },
  { id: 'board', label: 'Scoreboard', hint: 'the sidebar', disabled: !S.spawned },
  { sep: true, label: 'SETUP' },
  { id: 'name', label: 'Account name', value: cfg.username },
  { id: 'version', label: 'Game version', value: cfg.version },
  { id: 'settings', label: 'Settings' },
  { id: 'status', label: 'Status', hint: 'overview card' },
  ...tail(),
]
const botItems = () => [
  clientItem(),
  { sep: true, label: 'BOTS' },
  { id: 'start', label: 'Start bots', hint: cfg.last ? addrStr(cfg.last.host, cfg.last.port) : 'pick a server' },
  { id: 'dash', label: 'Dashboard', hint: 'every bot, live', disabled: !swarm.busy() },
  { id: 'build', label: 'Build status', hint: '.build load, here, start' },
  { id: 'move', label: 'Drive all', hint: 'walk with w a s d', disabled: !swarm.online().length },
  { id: 'farm', label: 'Mob farm', hint: 'pick mobs to hit', disabled: !swarm.online().length },
  { id: 'chat', label: 'Chat as', value: swarm.sayAs(), hint: 'Enter: all / auto', disabled: !swarm.busy() },
  { id: 'leave', label: 'Disconnect all', disabled: !swarm.busy() },
  { sep: true, label: 'SETUP' },
  { id: 'count', label: 'How many bots', value: String(cfg.bots.count) },
  { id: 'prefix', label: 'Name prefix', value: cfg.bots.prefix, hint: cfg.bots.names.length ? `after ${cfg.bots.names.length} saved` : '' },
  { id: 'password', label: 'Shared password', value: swarm.hasPassword() ? 'set' : 'not set' },
  { id: 'version', label: 'Game version', value: cfg.version },
  ...tail(),
]

function botCard(bw) {
  const st = swarm.status()
  return W.box('Swarm', [
    W.kv('Online', paint(fg(st.state === 'online' ? P.ok : P.dim), st.count)),
    W.kv('Server', st.host || (cfg.last ? addrStr(cfg.last.host, cfg.last.port) : DIM('none yet'))),
    W.kv('Version', `MC ${st.version}`),
    W.kv('Memory', fmtMB(process.memoryUsage().rss)),
  ], bw)
}

// pick a server (if needed) and a count, then join
async function startMenu() {
  let target = cfg.last
  const text = (await ask(`Server IP[:port]${target ? ` [${addrStr(target.host, target.port)}]` : ''}:`)).trim()
  if (text) target = parseAddr(text)
  if (!target) { log.warn('No valid server address.'); return true }
  const count = (await ask(`How many bots [${cfg.bots.count}]:`)).trim()
  hidePanel()
  await botcommands.start(count, target)
  return true
}

async function menu() {
  if (open || ui.prompt || ui.view) return
  open = true
  try {
    let index = 0
    for (;;) {
      const bots = cfg.client === 'bots'
      const { r, id } = await pick({ title: bots ? 'Bots menu' : 'Main menu', hero: true, card: bots ? botCard : card, items: bots ? botItems : mainItems, index })
      if (r === BACK || r === CLOSE) return
      index = r
      let close = false
      const run = async name => { const c = commands.active().find(x => x.n === name); hidePanel(); await commands.exec(c, []) }
      switch (id) {
        case 'client': commands.cmdClient(bots ? 'main' : 'bots'); index = 0; break
        case 'start': close = await startMenu(); break
        case 'dash': botcommands.dashboard(); return
        case 'leave': await run('leave'); close = true; break
        case 'move': await run('move'); return
        case 'build': await run('build'); close = true; break
        case 'farm': await run('farm'); close = true; break
        case 'chat': swarm.setSayAs(swarm.sayAs() === 'all' ? 'auto' : 'all'); break
        case 'count': {
          const n = parseInt(await ask('How many bots:'), 10)
          if (n >= 1 && n <= MAX_BOTS) { cfg.bots.count = n; save() }
          break
        }
        case 'prefix': {
          const p = (await ask('Name prefix:')).trim()
          if (p) await commands.exec(botcommands.BY.get('prefix'), [p])
          break
        }
        case 'password': await botcommands.askPassword(); break
        case 'inv': views.inventory(); return
        case 'gui': views.serverWindow(); return
        case 'tab': views.tabList(); return
        case 'board': views.scoreboard(); return
        case 'connect': close = await serverMenu(); break
        case 'rejoin': session.rejoin(); close = true; break
        case 'disconnect': await run('disconnect'); close = true; break
        case 'commands': close = await commandsMenu(); break
        case 'version': close = await versionMenu(); break
        case 'name': close = await nameMenu(); break
        case 'settings': close = await settingsMenu(); break
        case 'status': await run('status'); close = true; break
        case 'help': commands.help(); close = true; break
        case 'quit': return hooks.quit()
      }
      if (close) return
    }
  } finally {
    open = false
    if (!ui.view) hidePanel() // the cleanup must not hide a view the menu just opened
  }
}

module.exports = { menu }
