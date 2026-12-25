'use strict'
// In-world commands, shared by both clients. f(args, only): in the Bots client they act on every online bot,
// or on one with  .on <name> <command>.

const { log, push, choose, hidePanel, BACK, CLOSE } = require('./ui')
const { targets, one, isBots } = require('./targets')
const mv = require('./movement')
const actions = require('./actions')
const gui = require('./gui')
const views = require('./views')
const combat = require('./combat')
const auto = require('./auto')
const links = require('./links')
const swarm = require('./swarm')
const { drive } = require('./drive')
const builder = require('./builder')
const buildcmd = require('./buildcmd')
const { S } = require('./state')
const { cfg, save } = require('./config')
const { sleep, soft, rad } = require('./util')
const { B, DIM, ACCENT, P } = require('./theme')

const num = (v, lo, hi) => {
  const n = Number(v)
  return v !== undefined && Number.isFinite(n) && n >= lo && n <= hi ? n : null
}

// runs fn on every target, slightly apart. Long actions are not awaited, so menus and typing stay free.
async function each(label, only, fn, need) {
  let list = targets(only)
  if (need && list.length) {
    list = list.filter(need)
    if (!list.length) return log.warn('No window open.')
  }
  if (!list.length) return log.warn(only ? `${only.name} is not in the world yet.` : 'Not connected, or not spawned yet.')
  const failed = []
  const jobs = []
  for (const t of list) {
    if (jobs.length) await sleep(150)
    jobs.push(Promise.resolve().then(() => fn(t.bot, t)).catch(e => failed.push(`${t.name ? t.name + ': ' : ''}${e.message}`)))
  }
  if (isBots()) log.info(`${label}: ${list.length} bot${list.length === 1 ? '' : 's'}`)
  Promise.all(jobs).then(() => {
    if (failed.length) log.warn(`${label} failed${failed.length > 1 ? ` on ${failed.length}` : ''}: ${failed[0]}`)
  })
}

const hasWindow = t => !!t.bot.currentWindow
const onWindows = (label, only, fn) => each(label, only, fn, hasWindow)

// views and single-account commands
function withOne(name, only, fn) {
  const t = one(name, only)
  if (!t) return log.warn(name ? `${name} is not in the world.` : 'Not connected, or not spawned yet.')
  S.viewBot = t.bot
  return fn(t.bot, t)
}

const clicker = (button, mode) => (a, only) => {
  const spec = a.join(' ')
  if (!spec) return log.warn('Usage: .click <slot or item name>')
  return onWindows(`click ${spec}`, only, async b => {
    const said = await gui.clickSlot(b, spec, button, mode)
    if (!isBots()) log.info(said)
  })
}

async function confirm(b) {
  const said = await gui.confirm(b)
  if (!isBots()) log.info(said)
}

async function offer(b, spec) {
  const win = b.currentWindow
  if (!win) throw new Error('no window open')
  const slot = gui.slotOf(win, spec, gui.winEnd(win), win.slots.length)
  if (!win.slots[slot] || slot < gui.winEnd(win)) throw new Error(`no "${spec}" in your inventory`)
  const said = await gui.clickSlot(b, String(slot), 0, 1)
  if (!isBots()) log.info(said)
}

function press(sel, only) {
  let list = isBots() ? (only ? [only] : swarm.connected()) : S.bot ? [{ name: '', bot: S.bot }] : []
  if (!sel) {
    const owner = isBots() ? (only || swarm.watchedRec() || {}).name || '' : ''
    const rows = links.list(owner).map((x, i) => `  ${B(i + 1)}  ${x.label || ''}  ${DIM(x.cmd)}`)
    return push([B(ACCENT('Clickable messages')), ...(rows.length ? rows : ['  none yet'])].join('\n'))
  }
  if (/^\d+$/.test(sel) && isBots() && !only) list = [swarm.watchedRec()].filter(Boolean) // numbers belong to one list
  let n = 0
  for (const t of list) {
    const link = t.bot && links.find(isBots() ? t.name : '', sel)
    if (!link) continue
    n++
    setTimeout(() => {
      try { t.bot.chat(link.cmd) } catch (e) { log.dbg('press: ' + e.message) }
    }, (n - 1) * 300)
    if (n === 1) log.info(`Sending ${B(link.cmd)}`)
  }
  if (!n) log.warn(`No clickable message matching "${sel}".`)
  else if (n > 1) log.info(`Pressed on ${n} bots.`)
}

// movement
const FACING = { n: 0, north: 0, w: 90, west: 90, s: 180, south: 180, e: -90, east: -90 }
const look = (b, yaw, pitch = b.entity.pitch) => soft(b.look(yaw, pitch), 1000)
const stepCmd = (dir, word) => ({ g: 'Movement', n: dir, a: '[blocks]', d: `Walk ${word} (default 3 blocks)`, f: (a, only) => each(`${word} ${a[0] || 3}`, only, b => mv.step(b, dir, a[0])) })
const turnCmd = (n, deg, d) => ({ g: 'Movement', n, a: '[degrees]', d, f: (a, only) => each(n, only, b => look(b, b.entity.yaw + rad((num(a[0], 0, 360) ?? 90) * deg))) })

function halt(only) {
  auto.set(only, { follow: '' })
  builder.stop(only)
  return each('stop', only, b => actions.stop(b))
}

// auto
async function pickMobs(only) {
  const t = one('', only)
  if (!t) return log.warn('Not connected, or not spawned yet.')
  const found = combat.survey(t.bot)
  if (!found.length) return log.warn('No mobs within 16 blocks. Name them instead: .farm zombie skeleton')
  const keys = [...new Set(found.map(g => g.tag || g.name.replace(/_/g, ' ')))]
  const picked = new Set()
  let index = 0
  for (;;) {
    const r = await choose({
      title: 'Which mobs to hit',
      index,
      items: () => [
        ...keys.map(k => ({ label: k, value: picked.has(k) ? 'ON' : 'OFF', valueColor: picked.has(k) ? P.ok : P.bad })),
        { sep: true },
        { label: 'Start farming', hint: picked.size ? `${picked.size} picked` : 'hostile mobs' },
      ],
    })
    if (r === BACK || r === CLOSE) return hidePanel()
    if (r >= keys.length) break
    index = r
    if (!picked.delete(keys[r])) picked.add(keys[r])
  }
  hidePanel()
  startFarm([...picked].join(', ') + (picked.size ? ',' : ''), only)
}

function startFarm(spec, only) {
  const sel = combat.parse([spec])
  auto.set(only, { farm: sel })
  log.ok(`Farming ${B(combat.describe(sel))}.  ${DIM('.farm off stops. Players are never hit.')}`)
}

function farm(a, only) {
  if (a[0] === 'off') { auto.set(only, { farm: null }); return log.info('Farming stopped.') }
  if (a[0] === 'speed') {
    cfg.hitMs = a[1] === 'auto' ? 0 : num(a[1], 100, 5000) ?? cfg.hitMs
    save()
    return log.info(`Time between hits: ${cfg.hitMs ? cfg.hitMs + 'ms' : 'from the held weapon'}`)
  }
  if (!a.length) return pickMobs(only)
  startFarm(a.join(' '), only)
}

function repeat([first, ...rest], only) {
  if (first === 'off') { auto.set(only, { every: [] }); return log.info('Repeating stopped.') }
  const sec = num(first, 2, 3600)
  const line = rest.join(' ')
  if (!sec || !line) return log.warn('Usage: .every <seconds, 2 or more> <command or text>   .every off')
  if (/^[\\/.](login|l|register|reg|every)(\s|$)/i.test(line)) return log.warn('That command cannot be repeated.')
  const t = only ? auto.get(only.name) : auto.get('')
  auto.set(only, { every: [...t.every, { sec, line }].slice(-5) })
  log.ok(`Every ${sec}s: ${B(line)}`)
}

const CMDS = [
  { g: 'Server', n: 'bot-check', slash: true, alt: ['67move'], d: 'Removes the chat restrictions of some servers by moving aim and walking', f: (a, only) => each('bot-check', only, b => mv.botCheck(b)) },
  // Movement
  { g: 'Movement', n: 'move', alt: ['drive', 'm'], d: 'Drive with the keyboard: w a s d, q e to turn, space to jump', f: (a, only) => drive(only) },
  stepCmd('w', 'forward'), stepCmd('s', 'back'), stepCmd('a', 'left'), stepCmd('d', 'right'),
  turnCmd('tl', 1, 'Turn left (default 90)'), turnCmd('tr', -1, 'Turn right (default 90)'),
  { g: 'Movement', n: 'around', d: 'Turn around', f: (a, only) => each('turn around', only, b => look(b, b.entity.yaw + Math.PI)) },
  { g: 'Movement', n: 'face', a: '<n|s|e|w>', q: ['Direction (n, s, e or w)'], d: 'Look north, south, east or west', f: (a, only) => {
    const d = FACING[String(a[0] || '').toLowerCase()]
    return d === undefined ? log.warn('Usage: .face <n|s|e|w>') : each(`face ${a[0]}`, only, b => look(b, rad(d), 0))
  } },
  { g: 'Movement', n: 'come', a: '[player]', d: 'Walk to a player (default: the nearest one)', f: (a, only) => each('come', only, b => actions.come(b, a[0])) },
  { g: 'Movement', n: 'follow', a: '<player>', q: ['Player name'], d: 'Keep following a player until .stop', f: (a, only) => {
    if (!a[0]) return log.warn('Usage: .follow <player>')
    auto.set(only, { follow: a[0] })
    log.ok(`Following ${B(a[0])}. ${DIM('.stop ends it')}`)
  } },
  { g: 'Movement', n: 'stop', d: 'Stop walking and following', f: (a, only) => halt(only) },
  { g: 'Movement', n: 'goto', a: '<x> <z>', q: ['X', 'Z'], d: 'Walk to a spot in a straight line', f: (a, only) => each(`goto ${a.join(' ')}`, only, b => actions.goto(b, a[0], a[1])) },
  { g: 'Movement', n: 'walk', a: '<f|b|l|r> [seconds]', q: ['Direction (f, b, l or r)', 'Seconds [1]'], d: 'Walk for a number of seconds', f: (a, only) => each(`walk ${a.join(' ')}`, only, b => mv.walk(b, a[0], a[1])) },
  { g: 'Movement', n: 'jump', d: 'Jump once', f: (a, only) => each('jump', only, b => mv.jump(b)) },
  { g: 'Movement', n: 'sneak', a: '[on|off]', d: 'Sneak on or off', f: (a, only) => each('sneak', only, b => mv.setToggle(b, 'sneak', a[0])) },
  { g: 'Movement', n: 'sprint', a: '[on|off]', d: 'Sprint on or off', f: (a, only) => each('sprint', only, b => mv.setToggle(b, 'sprint', a[0])) },
  { g: 'Movement', n: 'turn', a: '<degrees>', q: ['Degrees to rotate'], d: 'Rotate the camera sideways', f: (a, only) => each('turn', only, b => mv.turn(b, a[0])) },
  { g: 'Movement', n: 'pitch', a: '<degrees>', q: ['Degrees (up is positive)'], d: 'Look up or down', f: (a, only) => each('pitch', only, b => mv.setPitch(b, a[0])) },
  { g: 'Movement', n: 'look', a: '<player | x y z>', q: ['Player name'], d: 'Look at a player or a point', f: (a, only) => each('look', only, b => actions.lookAt(b, a)) },
  // Auto
  { g: 'Auto', n: 'farm', a: '[mobs | all | off]', d: 'Keep hitting mobs in reach. No argument: pick from a list. e.g. .farm zombie, skeleton king', f: farm },
  { g: 'Auto', n: 'mobs', d: 'Mobs around you with their nametags', f: (a, only) => withOne('', only, b => {
    const rows = combat.survey(b).map(g => `  ${String(g.count).padStart(3)} x ${g.name}${g.tag ? `  "${g.tag}"` : ''}  ${DIM(g.dist.toFixed(0) + 'm')}`)
    push([B(ACCENT('Mobs within 16 blocks')), ...(rows.length ? rows : ['  none'])].join('\n'))
  }) },
  { g: 'Auto', n: 'guard', a: '<player> [mobs]', q: ['Player to stay with'], d: 'Follow a player and hit mobs on the way', f: (a, only) => {
    if (!a[0]) return log.warn('Usage: .guard <player> [mobs]')
    auto.set(only, { follow: a[0] })
    startFarm(a.slice(1).join(' '), only)
  } },
  { g: 'Auto', n: 'eat', a: '<on|off>', q: ['on or off'], d: 'Eat from the inventory when hungry', f: (a, only) => {
    auto.set(only, { eat: a[0] !== 'off' })
    log.info(`Auto-eat ${a[0] !== 'off' ? 'ON' : 'OFF'}`)
  } },
  { g: 'Auto', n: 'every', a: '<seconds> <command>', q: ['Seconds', 'Command or text'], d: 'Repeat a command, e.g. .every 30 .use', f: (a, only) => repeat(a.length === 2 ? [a[0], ...a[1].split(/\s+/)] : a, only) },
  { g: 'Auto', n: 'auto', a: '[off]', d: 'Show what is running, or stop all of it', f: (a, only) => {
    if (a[0] === 'off') {
      auto.set(only, { farm: null, follow: '', eat: false, every: [] })
      builder.stop(only)
      each('stop', only, b => actions.stop(b))
      return log.info('Automation off.')
    }
    const rows = auto.describe()
    log.info(rows.length ? rows.join('   |   ') : 'Nothing automated. .farm  .follow  .guard  .eat  .every')
  } },
  // Items
  { g: 'Items', n: 'inv', a: '[bot]', d: 'Inventory as a grid: hold, use or drop items', f: (a, only) => withOne(a[0], only, () => views.inventory()) },
  { g: 'Items', n: 'items', a: '[bot]', d: 'Inventory as text', f: (a, only) => withOne(a[0], only, b => gui.showInv(b)) },
  { g: 'Items', n: 'hand', d: 'Show the held item', f: (a, only) => withOne('', only, b => {
    const it = b.inventory.slots[36 + (b.quickBarSlot || 0)]
    push(it ? gui.itemInfo(it) : '  (empty hand)')
  }) },
  { g: 'Items', n: 'equip', a: '<item name>', q: ['Item name'], d: 'Put the first matching item in your hand', f: (a, only) => each(`equip ${a.join(' ')}`, only, b => gui.equip(b, a.join(' '))) },
  { g: 'Items', n: 'slot', a: '<0-8>', q: ['Hotbar slot 0-8'], d: 'Select a hotbar slot', f: (a, only) => (num(a[0], 0, 8) === null ? log.warn('Usage: .slot <0-8>') : each(`slot ${a[0]}`, only, b => b.setQuickBarSlot(+a[0]))) },
  { g: 'Items', n: 'use', d: 'Right-click with the held item (opens lobby menus)', f: (a, only) => each('use', only, b => b.activateItem()) },
  { g: 'Items', n: 'interact', alt: ['npc'], a: '[name]', d: 'Right-click the nearest entity or NPC', f: (a, only) => each('interact', only, b => actions.interact(b, a.join(' '))) },
  { g: 'Items', n: 'swing', d: 'Swing the arm', f: (a, only) => each('swing', only, b => b.swingArm()) },
  { g: 'Items', n: 'drop', d: 'Drop the held stack', f: (a, only) => each('drop', only, b => gui.dropHeld(b)) },
  { g: 'Items', n: 'dropall', a: 'yes', d: 'Drop everything in the inventory', f: (a, only) => (a[0] === 'yes' ? each('drop everything', only, b => gui.dropAll(b)) : log.warn('This throws away every item. Type .dropall yes')) },
  // Windows and trading
  { g: 'Windows', n: 'gui', a: '[bot]', d: 'The open window: click, shift-click, type, confirm', f: (a, only) => withOne(a[0], only, () => views.serverWindow()) },
  { g: 'Windows', n: 'win', d: 'Print the open window', f: (a, only) => withOne('', only, b => (b.currentWindow ? gui.showWindow(b.currentWindow) : log.warn('No window open.'))) },
  { g: 'Windows', n: 'click', alt: ['c'], a: '<slot|name>', q: ['Slot number or item name'], d: 'Left-click a slot in the window', f: clicker(0, 0) },
  { g: 'Windows', n: 'rclick', alt: ['rc'], a: '<slot|name>', q: ['Slot number or item name'], d: 'Right-click a slot', f: clicker(1, 0) },
  { g: 'Windows', n: 'shift', a: '<slot|name>', q: ['Slot number or item name'], d: 'Shift-click a slot', f: clicker(0, 1) },
  { g: 'Windows', n: 'offer', a: '<item name>', q: ['Item in your inventory'], d: 'Trading: move an item from your inventory into the window', f: (a, only) => (a.length ? onWindows(`offer ${a.join(' ')}`, only, b => offer(b, a.join(' '))) : log.warn('Usage: .offer <item name>')) },
  { g: 'Windows', n: 'confirm', d: 'Click the confirm / accept button of the window', f: (a, only) => onWindows('confirm', only, confirm) },
  { g: 'Windows', n: 'item', alt: ['i'], a: '<slot>', q: ['Slot number'], d: 'Name and lore of a slot', f: (a, only) => withOne('', only, b => {
    const it = b.currentWindow && b.currentWindow.slots[parseInt(a[0], 10)]
    push(it ? gui.itemInfo(it) : '  (no window, or that slot is empty)')
  }) },
  { g: 'Windows', n: 'closewin', d: 'Close the window (cancels a trade)', f: (a, only) => onWindows('close window', only, b => b.closeWindow(b.currentWindow)) },
  { g: 'Windows', n: 'press', a: '[number|text]', d: 'Click a clickable chat message. No argument lists them', f: (a, only) => press(a.join(' '), only) },
  { g: 'Windows', n: 'accept', d: 'Press the newest clickable "accept" message', f: (a, only) => press('accept', only) },
  ...buildcmd.CMDS,
]
const BY = new Map()
for (const c of CMDS) for (const n of [c.n, ...(c.alt || [])]) BY.set(n, c)

module.exports = { CMDS, BY }
