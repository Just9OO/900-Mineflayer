'use strict'
// The build job: one shared list of blocks, any number of bots. Each bot claims the nearest block that can be
// placed now (lowest layers first, away from the others), fetches materials, walks or pillars into reach,
// places it and checks the result.

const { Vec3 } = require('vec3')
const { cfg } = require('./config')
const { log } = require('./ui')
const { targets } = require('./targets')
const { sleep, soft } = require('./util')
const nav = require('./nav')
const chests = require('./chests')
const P = require('./placement')
const { B, DIM } = require('./theme')

const REACH = 4.3
const UNBREAKABLE = /^(chest|trapped_chest|ender_chest|barrel|.*shulker_box|bedrock|spawner|command_block|hopper|furnace)$/
// right-clicking these opens or toggles them, so placing against one needs sneak
const INTERACTIVE = /(chest|furnace|smoker|barrel|shulker_box|crafting_table|anvil|hopper|dispenser|dropper|_door|trapdoor|fence_gate|button|lever|repeater|comparator|note_block|_bed|loom|stonecutter|grindstone|lectern|enchanting_table|brewing_stand|beacon|cartography_table|smithing_table|daylight_detector)$/
const SOFT_BLOCK = /^(air|cave_air|water|lava|short_grass|grass|tall_grass|fern|snow|dead_bush|vine)$/

const job = {
  plan: null, // { file, schematic }
  origin: null,
  turns: 0,
  host: '',
  todo: new Map(), // "x,y,z" -> task
  scaffold: new Set(),
  claims: new Map(), // key -> worker name
  wanted: new Set(), // accounts that should be building ('' = the Main account)
  missing: new Set(), // item names no chest has
  placed: 0,
  total: 0,
  failed: [],
  timer: null,
}

const keyOf = (x, y, z) => `${x},${y},${z}`
const vec = t => new Vec3(t.x, t.y, t.z)
const running = () => !!job.timer

// turns the schematic into world positions
function prepare(schematic, origin, turns, host) {
  stop()
  Object.assign(job, { origin, turns, host, placed: 0, failed: [] })
  job.todo.clear()
  job.missing.clear()
  for (const raw of schematic.blocks) {
    if (P.skip(raw.name, raw.props)) continue
    const r = P.rotate(raw, turns)
    const t = { x: origin[0] + r.x, y: origin[1] + r.y, z: origin[2] + r.z, name: r.name, props: r.props, item: P.itemFor(r.name), phase: P.phase(r.name), tries: 0, wait: 0 }
    job.todo.set(keyOf(t.x, t.y, t.z), t)
    if (r.props.waterlogged === 'true') job.todo.set(keyOf(t.x, t.y, t.z) + 'w', { ...t, name: 'water', props: { level: '0' }, item: 'water_bucket', phase: 2, logged: true })
  }
  job.total = job.todo.size
}

function materials() {
  const need = new Map()
  for (const t of job.todo.values()) need.set(t.item, (need.get(t.item) || 0) + 1)
  return need
}

const finish = (key, ok) => {
  job.todo.delete(key)
  job.claims.delete(key)
  if (ok) { job.placed++; job.scaffold.delete(key) } // a real block now: cleanup must leave it
}

// choosing the next block
const solidAt = (b, v) => { const k = b.blockAt(v); return !!k && k.boundingBox === 'block' }

// a face of a neighbouring block that can be clicked to create this one
function reference(b, t) {
  const plan = P.plan(t.name, t.props)
  if (t.logged) { // water goes into the block itself, once that block is there
    const self = b.blockAt(vec(t))
    return self && self.name !== 'air' ? { plan, ref: self, face: new Vec3(0, 1, 0) } : null
  }
  for (const name of plan.faces) {
    const d = P.DIR[name]
    if (!d) continue
    const ref = b.blockAt(new Vec3(t.x - d[0], t.y - d[1], t.z - d[2]))
    if (ref && ref.boundingBox === 'block') return { plan, ref, face: new Vec3(...d) }
  }
  return null
}

const clickPoint = (ref, face) => ref.position.offset(0.5 + face.x * 0.5, 0.5 + face.y * 0.5, 0.5 + face.z * 0.5)
const done = (world, t) => (t.logged ? world.getProperties().waterlogged === true : P.matches(world, t))

const occupied = (b, t) => Object.values(b.entities).some(e => e !== b.entity && e.type === 'player' && Math.abs(e.position.x - (t.x + 0.5)) < 0.8 && Math.abs(e.position.z - (t.z + 0.5)) < 0.8 && e.position.y < t.y + 1 && e.position.y + 1.8 > t.y)

function next(b, name) {
  const now = Date.now()
  let low = Infinity
  let lowPhase = 2
  for (const t of job.todo.values()) if (!job.missing.has(t.item)) { if (t.phase < 2) { lowPhase = 0; low = Math.min(low, t.y) } }
  if (lowPhase === 2) for (const t of job.todo.values()) if (!job.missing.has(t.item)) low = Math.min(low, t.y)
  const others = [...job.claims].filter(([, who]) => who !== name).map(([k]) => job.todo.get(k)).filter(Boolean)
  const p = b.entity.position
  let best = null
  let bestScore = Infinity
  let lowestStuck = null
  // the lowest layers first; higher up only when nothing down there can be placed and nobody is busy
  for (const limit of [low + 1, Infinity]) {
    for (const [key, t] of job.todo) {
      if (job.claims.has(key) || job.missing.has(t.item) || t.wait > now || t.y > limit || (lowPhase !== 2 && t.phase === 2)) continue
      let score = Math.hypot(t.x - p.x, t.z - p.z) + (t.y - low) * 6 + t.phase * 4
      if (others.some(o => Math.abs(o.x - t.x) + Math.abs(o.z - t.z) < 4)) score += 8 // leave room for each other
      if (score >= bestScore) continue
      const world = b.blockAt(vec(t))
      if (world && done(world, t)) { finish(key, true); continue } // already there
      if (world && !reference(b, t)) { if (!lowestStuck || t.y < lowestStuck.y) lowestStuck = t; continue }
      if (world && occupied(b, t)) continue
      best = [key, t]
      bestScore = score
    }
    if (best || job.claims.size) break
  }
  return { best, lowestStuck }
}

// getting materials
const count = (b, name) => b.inventory.items().reduce((n, i) => n + (i.name === name ? i.count : 0), 0)
const has = (b, match) => b.inventory.items().find(i => match.test(i.name))
const isCreative = b => b.game && b.game.gameMode === 'creative'
const scaffoldItem = b => b.inventory.items().find(i => cfg.build.scaffold.includes(i.name))

// what this bot should carry: the item it needs now, the next few kinds, and scaffold
function shoppingList(b, first) {
  const want = new Map()
  const share = Math.max(1, job.wanted.size)
  const need = materials()
  const add = name => {
    if (want.has(name)) return
    const info = b.registry.itemsByName[name]
    const stack = info ? info.stackSize : 64
    const amount = Math.min(Math.ceil((need.get(name) || 1) / share), stack === 1 ? 3 : stack * 2) - count(b, name)
    if (amount > 0) want.set(name, amount)
  }
  add(first)
  for (const name of need.keys()) { if (want.size >= 6) break; if (!job.missing.has(name)) add(name) }
  if (!scaffoldItem(b)) for (const s of cfg.build.scaffold) want.set(s, 64)
  return want
}

async function creativeGive(b, name) {
  const info = b.registry.itemsByName[name]
  if (!info || !b.creative) return false
  const Item = require('prismarine-item')(b.registry)
  let slot = 36
  while (slot < 44 && b.inventory.slots[slot]) slot++
  await soft(b.creative.setInventorySlot(slot, new Item(info.id, info.stackSize)), 3000)
  return !!has(b, new RegExp(`^${name}$`))
}

async function fetch(w, name) {
  const b = w.bot
  if (count(b, name)) return true
  if (isCreative(b)) return creativeGive(b, name)
  const want = shoppingList(b, name)
  let waiting = chests.list(job.host).some(c => chests.busy.has(c.join()))
  for (const c of chests.candidates(b, job.host, want).slice(0, 12)) {
    if (!w.alive()) return false
    const key = c.join()
    if (chests.busy.has(key)) { waiting = true; continue }
    chests.busy.add(key)
    try {
      if (!await approach(w, new Vec3(c[0] + 0.5, c[1] + 0.5, c[2] + 0.5), null)) continue
      await chests.take(b, c, want)
    } catch (e) {
      log.dbg(`chest ${key}: ${e.message}`)
    } finally {
      chests.busy.delete(key)
    }
    if (count(b, name)) return true
  }
  return waiting ? null : false // null: another bot has a chest open, try again shortly
}

// moving and placing
// is `ref` the first block on the line from the eye to `point`? Buckets act on what the eye sees.
function sees(b, eye, point, ref) {
  const hit = b.world.raycast(eye, point.minus(eye).normalize(), 5)
  return !!hit && hit.position.equals(ref.position)
}

// gets the eyes within reach of `point` without standing in `keepOut`
async function approach(w, point, keepOut, sight) {
  const b = w.bot
  const goal = (x, y, z) => Math.hypot(x + 0.5 - point.x, y + 1.62 - point.y, z + 0.5 - point.z) <= REACH &&
    !(keepOut && x === keepOut.x && z === keepOut.z && (y === keepOut.y || y + 1 === keepOut.y)) &&
    (!sight || sees(b, new Vec3(x + 0.5, y + 1.62, z + 0.5), point, sight))
  // several legs: a far target is reached in pieces
  for (let legs = 0, failed = 0; legs < 40 && failed < 3 && w.alive(); legs++) {
    let path = nav.findPath(b, goal, point, false)
    if (!path || path.partial) path = nav.findPath(b, goal, point, !!scaffoldItem(b) || isCreative(b)) || path
    if (!path) return false
    if (!path.length && !path.partial) return true
    if (!await nav.follow(b, path, (ref, face, cell) => placeScaffold(w, ref, face, cell), w.alive)) failed++
    else if (!path.partial) return true
  }
  return false
}

async function placeScaffold(w, ref, face, cell) {
  const b = w.bot
  if (!scaffoldItem(b) && isCreative(b)) await creativeGive(b, cfg.build.scaffold[0])
  const item = scaffoldItem(b)
  if (!item || !ref) return
  await b.equip(item, 'hand')
  await soft(b.lookAt(clickPoint(ref, face), true), 300)
  try {
    await b._placeBlockWithOptions(ref, face, { forceLook: 'ignore', swingArm: 'right' })
    job.scaffold.add(keyOf(cell.x, cell.y, cell.z))
  } catch (e) {
    log.dbg('scaffold: ' + e.message)
  }
}

async function aim(b, plan, point) {
  const eye = b.entity.position.offset(0, 1.62, 0)
  const d = point.minus(eye)
  let yaw = Math.atan2(-d.x, -d.z)
  let pitch = Math.atan2(d.y, Math.hypot(d.x, d.z))
  if (plan.yaw !== null) yaw = plan.yaw
  else if (plan.look === 'up' || plan.look === 'down') pitch = plan.look === 'up' ? 1.55 : -1.55
  else if (plan.look) {
    yaw = P.YAW[plan.look]
    pitch = Math.max(-0.7, Math.min(0.7, pitch)) // steep pitch would turn 6-way blocks up or down
  }
  await soft(b.look(yaw, pitch, true), 500)
  await sleep(150) // the server must have our rotation before the click
}

async function dig(w, block) {
  if (!await approach(w, block.position.offset(0.5, 0.5, 0.5), null)) return false
  await soft(w.bot.dig(block, true), 20000, e => log.dbg('dig: ' + e.message))
  return true
}

async function placeOne(w, t) {
  const b = w.bot
  const found = reference(b, t)
  if (!found) return false
  const { plan, ref, face } = found
  const world = b.blockAt(vec(t))
  const toolOnly = world && /^(farmland|dirt_path)$/.test(t.name) && /^(dirt|grass_block)$/.test(world.name)
  if (toolOnly) { // the ground is there, it only needs the hoe or shovel
    if (!await approach(w, vec(t).offset(0.5, 1, 0.5), vec(t))) return false
    await afterwards(w, t, plan)
    return P.matches(b.blockAt(vec(t)), t)
  }
  if (!t.logged && world && !SOFT_BLOCK.test(world.name) && !P.matches(world, t)) {
    const ours = job.scaffold.has(keyOf(t.x, t.y, t.z))
    if ((!cfg.build.replace && !ours) || UNBREAKABLE.test(world.name)) throw new Error(`${world.name} is in the way`)
    if (!await dig(w, world)) return false
  }
  const point = clickPoint(ref, face)
  if (!await approach(w, point, vec(t), plan.bucket ? ref : null)) return false
  const item = b.inventory.items().find(i => i.name === plan.item)
  if (!item) return false
  await b.equip(item, 'hand')
  const sneak = !plan.bucket && INTERACTIVE.test(ref.name)
  try {
    if (sneak || (plan.bucket && t.logged)) { b.setControlState('sneak', true); await sleep(150) }
    await aim(b, plan, point)
    if (plan.bucket) {
      if (!sees(b, b.entity.position.offset(0, 1.62, 0), point, ref)) throw new Error('cannot see the spot for the bucket')
      b.activateItem()
      await sleep(250)
    } else await b._placeBlockWithOptions(ref, face, { half: plan.half, forceLook: 'ignore', swingArm: 'right' })
  } finally {
    if (b.entity) b.setControlState('sneak', false)
  }
  await afterwards(w, t, plan)
  await sleep(plan.bucket ? 400 : 80)
  const now = b.blockAt(vec(t))
  return !!now && done(now, t)
}

// second slab, repeater delay, hoeing, potting ...
async function afterwards(w, t, plan) {
  const b = w.bot
  for (const step of plan.post) {
    const block = () => b.blockAt(vec(t))
    if (step.kind === 'click') {
      for (let i = 0; i < step.times; i++) { await soft(b.activateBlock(block()), 2000); await sleep(150) }
    } else if (step.kind === 'stack') {
      for (let i = 0; i < step.times; i++) {
        const item = b.inventory.items().find(x => x.name === plan.item) || (await fetch(w, plan.item) && b.inventory.items().find(x => x.name === plan.item))
        if (!item) return
        await b.equip(item, 'hand')
        await soft(b._genericPlace(block(), new Vec3(...P.DIR[step.face]), { forceLook: true, swingArm: 'right' }), 2000, e => log.dbg('stack: ' + e.message))
        await sleep(200)
      }
    } else {
      const match = step.kind === 'tool' ? step.match : new RegExp(`^${step.item}$`)
      let item = has(b, match)
      if (!item) {
        const name = step.kind === 'hold' ? step.item : `iron${match.source.replace('$', '')}`
        if (await fetch(w, name)) item = has(b, match)
      }
      if (!item) { job.missing.add(step.kind === 'hold' ? step.item : 'hoe/shovel'); return }
      await b.equip(item, 'hand')
      await soft(b.activateBlock(block()), 2000)
      await sleep(300)
    }
  }
}

// a floating block with nothing to click: put a temporary support under it
async function prop(w, t) {
  const b = w.bot
  const below = new Vec3(t.x, t.y - 1, t.z)
  if (solidAt(b, below) || job.todo.has(keyOf(t.x, t.y - 1, t.z)) || !solidAt(b, below.offset(0, -1, 0))) return false
  if (!scaffoldItem(b) && !await fetch(w, cfg.build.scaffold[0])) return false
  if (!await approach(w, below.offset(0.5, 0, 0.5), below)) return false
  await placeScaffold(w, b.blockAt(below.offset(0, -1, 0)), new Vec3(0, 1, 0), below)
  return solidAt(b, below)
}

// cleanup
async function cleanup(w) {
  const b = w.bot
  // again after each pass: getting to a high block can add new scaffold
  for (let pass = 0; pass < 3 && job.scaffold.size; pass++) {
    const order = [...job.scaffold].map(k => k.split(',').map(Number)).sort((x, y) => y[1] - x[1])
    for (const [x, y, z] of order) {
      if (!w.alive()) return
      const key = keyOf(x, y, z)
      if (!job.scaffold.has(key) || job.claims.has(key)) continue
      job.claims.set(key, w.name)
      const block = b.blockAt(new Vec3(x, y, z))
      if (block && !cfg.build.scaffold.includes(block.name)) job.scaffold.delete(key) // replaced by a real block
      else if (block && await dig(w, block)) job.scaffold.delete(key)
      job.claims.delete(key)
    }
  }
}

// one worker
async function work(w) {
  const b = w.bot
  let idle = 0
  while (w.alive()) {
    if (!job.todo.size) {
      await cleanup(w)
      break
    }
    const { best, lowestStuck } = next(b, w.name)
    if (!best) {
      if (lowestStuck && idle > 2 && await prop(w, lowestStuck)) { idle = 0; continue }
      // nothing this bot can do right now: others may be building the support it waits for
      // while others are busy this bot just waits for them
      if (++idle > 40 && !job.claims.size) {
        log.warn(`${w.label}nothing left that can be placed (${job.todo.size} blocks remain). ${DIM('.build status')}`)
        break
      }
      await sleep(700)
      continue
    }
    const [key, t] = best
    job.claims.set(key, w.name)
    try {
      let got = true
      const block = b.blockAt(vec(t))
      if (!block) { // chunk not loaded: walk towards it
        await approach(w, vec(t), null)
        t.wait = Date.now() + 3000
      } else if ((got = await fetch(w, t.item)) === null) {
        t.wait = Date.now() + 1500
      } else if (!got) {
        if (w.alive()) {
          if (chests.freeSlots(b) === 0) { log.warn(`${w.label}inventory is full, empty it and run .build start again.`); break }
          job.missing.add(t.item)
          log.warn(`${w.label}could not get ${B(t.item)} from any saved chest. ${DIM('Fill one nearby, then .build start')}`)
        }
      } else if (await placeOne(w, t)) {
        finish(key, true)
        idle = 0
      } else throw new Error('did not come out as planned')
    } catch (e) {
      t.tries++
      t.wait = Date.now() + 2000 * t.tries
      log.dbg(`build ${w.name} ${t.name} ${key}: ${e.message}`)
      if (t.tries >= 4) {
        job.failed.push(`${t.name} at ${t.x} ${t.y} ${t.z}: ${e.message}`)
        finish(key, false)
      }
    } finally {
      job.claims.delete(key)
    }
    await sleep(30)
  }
}

// starts a worker for every wanted account that is in the world and not already working
function supervise() {
  let working = 0
  for (const t of targets()) {
    if (!job.wanted.has(t.name)) continue
    const b = t.bot
    if (b._building) { working++; continue }
    if (b._built) continue // finished or gave up on this connection
    working++
    b._building = true
    t.state.moving = true
    try { b.setSettings({ viewDistance: 4 }) } catch (e) { log.dbg('view distance: ' + e.message) }
    const w = { bot: b, name: t.name, label: t.name ? t.name + ': ' : '', alive: () => running() && job.wanted.has(t.name) && b._building && t.state.bot === b && !!b.entity }
    work(w).catch(e => log.warn(`${w.label}build stopped: ${e.message}`)).finally(() => {
      b._building = false
      b._built = true
      t.state.moving = false
      try { b.clearControlStates() } catch { /* bot gone */ }
    })
  }
  if (!working && !job.todo.size) {
    log.ok(`Build finished: ${job.placed}/${job.total} blocks.${job.failed.length ? `  ${job.failed.length} could not be placed (.build status)` : ''}`)
    stop()
  } else if (!working) { // everyone gave up, but the build is not complete
    const here = targets().filter(t => job.wanted.has(t.name))
    if (here.length === job.wanted.size && here.every(t => t.bot._built)) stop()
  }
}

function start(only) {
  if (!job.todo.size && !job.scaffold.size) return 0
  const list = targets(only)
  for (const t of list) {
    job.wanted.add(t.name)
    t.bot._built = false
  }
  job.missing.clear()
  chests.contents.clear() // chests may have been refilled
  for (const t of job.todo.values()) { t.tries = 0; t.wait = 0 }
  job.claims.clear()
  if (!job.timer && list.length) job.timer = setInterval(supervise, 2000)
  if (list.length) supervise()
  return list.length
}

function stop(only) {
  if (only) return void job.wanted.delete(only.name)
  clearInterval(job.timer)
  job.timer = null
  job.wanted.clear()
  job.claims.clear()
}

const progress = () => ({ placed: job.placed, total: job.total, left: job.todo.size, scaffold: job.scaffold.size, workers: job.wanted.size, missing: [...job.missing], failed: job.failed, running: running() })

module.exports = { job, prepare, start, stop, materials, progress, running }
