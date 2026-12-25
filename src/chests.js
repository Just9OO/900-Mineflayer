'use strict'
// Supply chests. Positions are saved per server (.chest scan / .chest add); contents are remembered while the
// client runs, so bots go straight to the chest that has what they need.

const { Vec3 } = require('vec3')
const { cfg, save } = require('./config')
const { log } = require('./ui')
const { soft, sleep } = require('./util')

const CONTAINER = /^(chest|trapped_chest|barrel|shulker_box|.*_shulker_box)$/
const contents = new Map() // "x,y,z" -> Map(item name -> count)
const busy = new Set() // a chest is used by one bot at a time

const list = host => cfg.build.chests[host] || []
function add(host, p) {
  const l = list(host)
  if (l.some(c => c.join() === p.join())) return false
  cfg.build.chests[host] = [...l, p].slice(-100)
  save()
  return true
}
function clear(host) {
  delete cfg.build.chests[host]
  contents.clear()
  save()
}

// every container block the bot can see within `radius`; the second half of a double chest is skipped
function scan(b, host, radius) {
  const ids = Object.values(b.registry.blocksByName).filter(k => CONTAINER.test(k.name)).map(k => k.id)
  let added = 0
  for (const p of b.findBlocks({ matching: ids, maxDistance: radius, count: 100 })) {
    const k = b.blockAt(p)
    if (k && k.getProperties().type === 'right') continue
    if (add(host, [p.x, p.y, p.z])) added++
  }
  return added
}

function freeSlots(b) {
  let n = 0
  for (let i = 9; i <= 44; i++) if (!b.inventory.slots[i]) n++
  return n
}

// opens the chest (the bot must be in reach) and moves stacks named in `want` (name -> how many) to the bot
async function take(b, pos, want) {
  const key = pos.join()
  const block = b.blockAt(new Vec3(...pos))
  if (!block || !CONTAINER.test(block.name)) return
  const win = await b.openContainer(block)
  try {
    await sleep(250) // contents arrive just after the window
    const end = win.inventoryStart
    for (let i = 0; i < end; i++) {
      const it = win.slots[i]
      if (!it || !(want.get(it.name) > 0) || freeSlots(b) === 0) continue
      want.set(it.name, want.get(it.name) - it.count)
      await soft(b.clickWindow(i, 0, 1), 3000, e => log.dbg('take: ' + e.message))
      await sleep(120)
    }
    const have = new Map()
    for (let i = 0; i < end; i++) { const it = win.slots[i]; if (it) have.set(it.name, (have.get(it.name) || 0) + it.count) }
    contents.set(key, have)
  } finally {
    b.closeWindow(win)
  }
}

// chests worth visiting for `want`, best first: known to hold it, then never opened
function candidates(b, host, want) {
  const p = b.entity.position
  const score = c => {
    const have = contents.get(c.join())
    if (!have) return 1
    let kinds = 0
    for (const [name, n] of want) if (n > 0 && have.get(name)) kinds++
    return kinds ? 1 + kinds : 0
  }
  const dist = c => Math.hypot(c[0] - p.x, c[1] - p.y, c[2] - p.z)
  return list(host).map(c => [score(c), dist(c), c]).filter(x => x[0] > 0 && !busy.has(x[2].join()))
    .sort((x, y) => y[0] - x[0] || x[1] - y[1]).map(x => x[2])
}

function stock() {
  const total = new Map()
  for (const have of contents.values()) for (const [name, n] of have) total.set(name, (total.get(name) || 0) + n)
  return total
}

module.exports = { list, add, clear, scan, take, candidates, stock, freeSlots, busy, contents }
