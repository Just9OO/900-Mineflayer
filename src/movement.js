'use strict'
// Walking, aiming, anti-AFK and the bot-check routine.
//
// The client has its own movement step, with rules per Minecraft era (1.12 to 26.1, see profileFor). It replaces
// ONLY mineflayer's simulation step: the 50ms tick, position packets, teleport confirms, tick_end and
// player_loaded stay mineflayer's. Cases the step does not model (water, ladders, cobweb, vehicles, elytra,
// flying, levitation) are handed back to mineflayer's physics for that tick.

const { S } = require('./state')
const { cfg } = require('./config')
const { log } = require('./ui')
const { sleep, soft, rad } = require('./util')
const { MOVE_BLOCKS, TURN_DEG } = require('./constants')
const { GREEN } = require('./theme')

const DIRS = { f: 'forward', forward: 'forward', b: 'back', back: 'back', l: 'left', left: 'left', r: 'right', right: 'right' }

const HW = 0.3 // half width of the player
const HH = 1.8 // height
const STEP_H = 0.6 // vanilla step height
const EPS = 1e-7
const FULL = [[0, 0, 0, 1, 1, 1]]

// a Bots-client bot keeps its own state in b._rec; the Main client uses the shared S
const ctx = b => b._rec || S

const useSim = b => ((b && b._engine) || cfg.engine) !== 'mineflayer'

// per-version rules
// '1.14.4' -> 1.14, '26.1' -> 26. Every release from 1.x sorts below the year-numbered ones.
function atLeast(version, major, minor = 0) {
  const [x = 0, y = 0] = String(version).split('.').map(n => parseInt(n, 10) || 0)
  return x !== major ? x > major : y >= minor
}
function profileFor(version) {
  const v114 = atLeast(version, 1, 14)
  const v115 = atLeast(version, 1, 15)
  return {
    name: atLeast(version, 1, 21) ? '1.21+' : atLeast(version, 1, 16) ? '1.16-1.20' : v115 ? '1.15' : v114 ? '1.14' : atLeast(version, 1, 13) ? '1.13' : '1.12',
    sneakHeight: v114 ? 1.5 : 1.65, // lower sneaking box since 1.14
    longAxisFirst: v114, // 1.14+ resolves the longer horizontal axis first; older: always x, then z
    frictionDepth: v115 ? 0.5000001 : 1, // how far below the feet the slipperiness block is read
    blueIce: atLeast(version, 1, 13),
    honey: v115,
  }
}

// simple controls
// One look per physics tick (50ms) - the server only sees what is sent per tick.
async function tick(b, yaw, pitch) {
  const t = Date.now()
  await soft(b.look(yaw, pitch), 300, e => log.dbg('look failed: ' + e.message))
  const w = 55 - (Date.now() - t)
  if (w > 0) await sleep(w)
}

async function jump(b) {
  try {
    b.setControlState('jump', true)
    await sleep(150)
  } finally {
    try { b.setControlState('jump', false) } catch { /* bot already gone */ }
  }
}

async function turn(b, deg) {
  const d = parseFloat(deg)
  if (Number.isNaN(d)) return log.warn('Usage: .turn <degrees>')
  await tick(b, b.entity.yaw + rad(d), b.entity.pitch)
}

async function setPitch(b, deg) {
  const d = parseFloat(deg)
  if (Number.isNaN(d)) return log.warn('Usage: .pitch <degrees, up is positive>')
  await tick(b, b.entity.yaw, rad(Math.max(-90, Math.min(90, d))))
}

function setToggle(b, name, v) {
  const on = v === 'on' ? true : v === 'off' ? false : !(b.controlState && b.controlState[name])
  try { b.setControlState(name, on) } catch (e) { return log.warn(`${name}: ${e.message}`) }
  log.info(`${name} ${on ? 'ON' : 'OFF'}`)
}

// smooth aim sweep: 12 degrees per tick out to `deg` (passes exactly 180) and back to the start
async function sweep(b, deg) {
  const y0 = b.entity.yaw
  const p0 = b.entity.pitch
  const n = Math.ceil(deg / 12)
  const yaw = i => y0 + rad(Math.min(i * 12, deg))
  const pitch = i => (i ? p0 + Math.sin(i / 3) * 0.15 : p0)
  for (let i = 1; i <= n; i++) await tick(b, yaw(i), pitch(i))
  for (let i = n - 1; i >= 0; i--) await tick(b, yaw(i), pitch(i))
}

async function walk(b, dir, secs) {
  const d = DIRS[String(dir || '').toLowerCase()]
  if (!d) return log.warn('Usage: .walk <f|b|l|r> [seconds]')
  const t = Math.min(Math.max(parseFloat(secs) || 1, 0.1), 30)
  if (useSim(b)) {
    const why = await manualWalk(b, d, t)
    if (why === 'blocked') log.info('Stopped: wall or edge ahead.')
    else if (why === 'pulled') log.warn('The server keeps pulling you back.')
    return
  }
  try {
    b.setControlState(d, true)
    await sleep(t * 1000)
  } finally {
    try { b.setControlState(d, false) } catch { /* bot already gone */ }
  }
}

// anti-AFK
function afkLoop() {
  clearTimeout(S.afk)
  const b = S.bot
  if (!cfg.afk || !b) return
  S.afk = setTimeout(async () => {
    if (S.bot === b && b.entity && !S.moving) {
      try {
        const { yaw, pitch } = b.entity
        const p = Math.max(-1.2, Math.min(1.2, pitch + (Math.random() - 0.5) * 0.2))
        await tick(b, yaw + (Math.random() - 0.5) * 0.8, p)
        if (Math.random() < 0.6) await jump(b)
      } catch (e) {
        log.dbg('anti-AFK step failed: ' + e.message)
      }
    }
    if (S.bot === b) afkLoop()
  }, 15000 + Math.random() * 20000)
}

// built-in walking
function unit(yaw, d) {
  const f = d === 'forward' ? 1 : d === 'back' ? -1 : 0
  const r = d === 'right' ? 1 : d === 'left' ? -1 : 0
  return [-Math.sin(yaw) * f + Math.cos(yaw) * r, -Math.cos(yaw) * f - Math.sin(yaw) * r]
}
const isSolid = k => !!k && k.boundingBox !== 'empty' && !/(^|_)air$/.test(k.name)

// block collision boxes (world coordinates) overlapping the region; an unloaded block counts as solid
function collBoxes(b, x0, y0, z0, x1, y1, z1) {
  const p = b.entity.position
  const res = []
  for (let x = Math.floor(x0); x <= Math.floor(x1); x++) {
    for (let z = Math.floor(z0); z <= Math.floor(z1); z++) {
      for (let y = Math.floor(y0) - 1; y <= Math.floor(y1); y++) { // -1: fences/walls are 1.5 tall
        const k = b.blockAt(p.offset(x + 0.5 - p.x, y + 0.5 - p.y, z + 0.5 - p.z))
        let sh
        if (k === null) sh = FULL
        else if (!k) continue
        else if (k.shapes && k.shapes.length) sh = k.shapes
        else if (isSolid(k)) sh = FULL
        else continue
        for (const q of sh) res.push([x + q[0], y + q[1], z + q[2], x + q[3], y + q[4], z + q[5]])
      }
    }
  }
  return res
}

// how far `box` may move along axis ax (0=x 1=y 2=z) by d before touching a collision box
function clipAxis(box, boxes, ax, d) {
  const a = (ax + 1) % 3
  const c = (ax + 2) % 3
  for (const o of boxes) {
    if (box[a + 3] <= o[a] + EPS || box[a] >= o[a + 3] - EPS) continue
    if (box[c + 3] <= o[c] + EPS || box[c] >= o[c + 3] - EPS) continue
    if (d > 0 && box[ax + 3] <= o[ax] + EPS) d = Math.min(d, Math.max(0, o[ax] - box[ax + 3]))
    else if (d < 0 && box[ax] >= o[ax + 3] - EPS) d = Math.max(d, Math.min(0, o[ax + 3] - box[ax]))
  }
  return d
}

// vanilla collision order: y first, then the horizontal axes (order depends on the version)
function collideMove(b, x, y, z, dx, dy, dz, opt = {}) {
  const h = opt.height || HH
  const boxes = collBoxes(b, x - HW + Math.min(dx, 0), y + Math.min(dy, 0), z - HW + Math.min(dz, 0), x + HW + Math.max(dx, 0), y + h + Math.max(dy, 0), z + HW + Math.max(dz, 0))
  const box = [x - HW, y, z - HW, x + HW, y + h, z + HW]
  const shift = (ax, d) => { box[ax] += d; box[ax + 3] += d }
  const ry = clipAxis(box, boxes, 1, dy)
  shift(1, ry)
  let rx
  let rz
  if (!opt.longAxisFirst || Math.abs(dx) >= Math.abs(dz)) {
    rx = clipAxis(box, boxes, 0, dx); shift(0, rx)
    rz = clipAxis(box, boxes, 2, dz); shift(2, rz)
  } else {
    rz = clipAxis(box, boxes, 2, dz); shift(2, rz)
    rx = clipAxis(box, boxes, 0, dx); shift(0, rx)
  }
  return { dx: rx, dy: ry, dz: rz }
}

// move with step-up: blocked on the ground -> try lifting 0.6, moving, and settling back down
function moveStep(b, p, dx, dy, dz, wasGround, opt) {
  const a = collideMove(b, p.x, p.y, p.z, dx, dy, dz, opt)
  const hit = Math.abs(a.dx - dx) > 1e-9 || Math.abs(a.dz - dz) > 1e-9
  if (wasGround && hit && dy <= 0) {
    const up = collideMove(b, p.x, p.y, p.z, 0, STEP_H, 0, opt)
    const h = collideMove(b, p.x, p.y + up.dy, p.z, dx, 0, dz, opt)
    const dn = collideMove(b, p.x + h.dx, p.y + up.dy, p.z + h.dz, 0, -up.dy, 0, opt)
    if (h.dx * h.dx + h.dz * h.dz > a.dx * a.dx + a.dz * a.dz + 1e-9) {
      return { dx: h.dx, dy: up.dy + dn.dy, dz: h.dz, hx: Math.abs(h.dx - dx) > 1e-9, hz: Math.abs(h.dz - dz) > 1e-9, vy: false, stepped: true }
    }
  }
  return { dx: a.dx, dy: a.dy, dz: a.dz, hx: Math.abs(a.dx - dx) > 1e-9, hz: Math.abs(a.dz - dz) > 1e-9, vy: Math.abs(a.dy - dy) > 1e-9, stepped: false }
}

const blockName = (b, dy) => (b.blockAt(b.entity.position.offset(0, dy, 0)) || {}).name || ''

function slipOf(b, prof) {
  try {
    const n = blockName(b, -prof.frictionDepth)
    if (prof.blueIce && /blue_ice/.test(n)) return 0.989
    if (/ice/.test(n)) return 0.98
    if (/slime/.test(n)) return 0.8
  } catch { /* block lookup failed: assume normal ground */ }
  return 0.6
}

// Final value of an entity attribute (base value + the server's modifiers), e.g. movement_speed. A vanilla
// client walks with whatever the server set, so a player the server slowed or froze moves accordingly.
const SPRINT_MOD = /662a6b8d|sprint/i // sprinting is applied by the step itself
function attrValue(b, re, dflt) {
  const attrs = b.entity && b.entity.attributes
  if (!attrs) return dflt
  const key = Object.keys(attrs).find(k => re.test(k))
  const a = key && attrs[key]
  if (!a || typeof a.value !== 'number') return dflt
  const OPS = { add_value: 0, add_multiplied_base: 1, add_multiplied_total: 2 }
  const mods = (Array.isArray(a.modifiers) ? a.modifiers : [])
    .filter(x => x && !SPRINT_MOD.test(String(x.uuid || x.id || '')))
    .map(x => ({ amount: Number(x.amount) || 0, op: typeof x.operation === 'string' ? OPS[x.operation.replace(/^minecraft:/, '')] : x.operation }))
  let x = a.value
  for (const q of mods) if (q.op === 0) x += q.amount
  let y = x
  for (const q of mods) if (q.op === 1) y += x * q.amount
  for (const q of mods) if (q.op === 2) y *= 1 + q.amount
  return y
}

function jumpBoost(b) {
  const eff = b.entity && b.entity.effects
  const reg = b.registry && b.registry.effects
  if (!eff || !reg) return 0
  for (const id of Object.keys(eff)) if (reg[id] && /jump/i.test(reg[id].name || '')) return 0.1 * ((eff[id].amplifier || 0) + 1)
  return 0
}

// one line for .diag / .report: what the server did to our movement
function describeState(b) {
  try {
    const eff = b.entity.effects || {}
    const reg = (b.registry && b.registry.effects) || {}
    const names = Object.keys(eff).map(id => `${(reg[id] && reg[id].name) || id} x${(eff[id].amplifier || 0) + 1}`)
    const jump = attrValue(b, /jump_?strength$/i, 0.42) + jumpBoost(b)
    return `walk speed ${attrValue(b, /movement_?speed$/i, 0.1).toFixed(4)} (vanilla 0.1000), jump ${jump.toFixed(2)} (vanilla 0.42), effects [${names.join(', ') || 'none'}], gamemode ${b.game && b.game.gameMode}`
  } catch (e) {
    return 'unavailable: ' + e.message
  }
}

// 1.21.2+ clients report which movement keys are held, whenever that changes. mineflayer only reports sneak.
function sendInput(b, man) {
  try {
    const c = b._client
    if (man.hasInput === undefined) { // asked every tick, so work it out once
      const types = b.registry && b.registry.protocol && b.registry.protocol.play && b.registry.protocol.play.toServer && b.registry.protocol.play.toServer.types
      man.hasInput = !!(types && types.packet_player_input && JSON.stringify(types.packet_player_input).includes('forward'))
    }
    if (!man.hasInput || !c || c.state !== 'play') return
    const cs = b.controlState || {}
    const key = !!cs.forward | (!!cs.back << 1) | (!!cs.left << 2) | (!!cs.right << 3) | (!!cs.jump << 4) | (!!cs.sneak << 5) | (!!cs.sprint << 6)
    if (key === man.input) return
    man.input = key
    const inputs = { forward: !!cs.forward, backward: !!cs.back, left: !!cs.left, right: !!cs.right, jump: !!cs.jump, shift: !!cs.sneak, sprint: !!cs.sprint }
    c.write('player_input', { inputs })
  } catch (e) {
    log.dbg('player_input failed: ' + e.message)
  }
}

// things the built-in step does not model
const HANDOVER = /^(water|flowing_water|lava|flowing_lava|bubble_column|ladder|vine|scaffolding|cobweb|web|powder_snow|sweet_berry_bush|.*_vines(_plant)?)$/
function needsVanilla(b) {
  const e = b.entity
  if (b.vehicle || e.elytraFlying || (b.abilities && b.abilities.flying) || (b.game && b.game.gameMode === 'spectator')) return true
  const reg = (b.registry && b.registry.effects) || {}
  if (Object.keys(e.effects || {}).some(id => reg[id] && /levitation|slow.?falling/i.test(reg[id].name || ''))) return true
  const p = e.position
  for (const dx of [-HW, HW]) {
    for (const dz of [-HW, HW]) {
      for (const dy of [0.05, 1.0]) {
        const k = b.blockAt(p.offset(dx, dy, dz))
        if (k && HANDOVER.test(k.name)) return true
      }
    }
  }
  return false
}

// one vanilla tick of movement (called by mineflayer's own tick, right before it sends the packet)
function stepMotion(b, man) {
  const e = b.entity
  const p = e.position
  const prof = man.prof
  const cs = b.controlState || {}
  // the entity velocity is the truth: the server changes it on knockback and teleports, so start from it
  const v = man.v
  v.x = e.velocity.x
  v.y = e.velocity.y
  v.z = e.velocity.z
  const F = (cs.forward ? 1 : 0) - (cs.back ? 1 : 0)
  const Rt = (cs.right ? 1 : 0) - (cs.left ? 1 : 0)
  const was = !!e.onGround
  if (Math.abs(v.x) < 0.003) v.x = 0
  if (Math.abs(v.z) < 0.003) v.z = 0
  if (man.jumpTicks > 0) man.jumpTicks--
  if (!cs.jump) man.jumpTicks = 0
  // nothing pressed, standing, no leftover speed: stay exactly where the server put us
  if (!F && !Rt && !cs.jump && was && !v.x && !v.z && v.y <= 0) { e.velocity.set(0, -0.0784, 0); return }
  const opt = { height: cs.sneak ? prof.sneakHeight : HH, longAxisFirst: prof.longAxisFirst }
  const yaw = e.yaw
  const m = cs.sneak ? 0.3 : man.mult
  let iF = F * 0.98 * m
  let iR = Rt * 0.98 * m
  const len = Math.hypot(iF, iR)
  if (len > 1) { iF /= len; iR /= len }
  const slip = was ? slipOf(b, prof) : 1
  const sprint = !!cs.sprint && F > 0
  const base = attrValue(b, /movement_?speed$/i, 0.1)
  const speed = was ? base * (sprint ? 1.3 : 1) * (0.16277136 / Math.pow(slip * 0.91, 3)) : sprint ? 0.026 : 0.02
  v.x += (-Math.sin(yaw) * iF + Math.cos(yaw) * iR) * speed
  v.z += (-Math.cos(yaw) * iF - Math.sin(yaw) * iR) * speed
  if (cs.jump && was && !man.jumpTicks) {
    const honey = prof.honey && /honey_block/.test(blockName(b, -0.1))
    v.y = (attrValue(b, /jump_?strength$/i, 0.42) + jumpBoost(b)) * (honey ? 0.5 : 1)
    man.jumpTicks = 10 // vanilla waits 10 ticks before jumping again while the key stays down
    if (sprint) { v.x += -Math.sin(yaw) * 0.2; v.z += -Math.cos(yaw) * 0.2 }
  }
  const r = moveStep(b, p, v.x, v.y, v.z, was, opt)
  p.x += r.dx
  p.y += r.dy
  p.z += r.dz
  // onGround = is there floor right under the feet now. (Looking at this tick's own dy is wrong on the first
  // tick after standing/teleport, when dy is 0: it sent onGround=false while standing, which servers reject.)
  e.onGround = r.stepped || (v.y <= 0 && collideMove(b, p.x, p.y, p.z, 0, -0.002, 0, opt).dy > -0.002 + 1e-9)
  e.isCollidedHorizontally = r.hx || r.hz
  const under = blockName(b, -0.1)
  const bounce = r.vy && v.y < 0 && !cs.sneak && /slime_block/.test(under)
  if (r.hx) v.x = 0
  if (r.hz) v.z = 0
  if (bounce) v.y = -v.y
  else if (r.vy || r.stepped) v.y = 0
  if (/soul_sand/.test(blockName(b, 0.05)) || (prof.honey && /honey_block/.test(under))) { v.x *= 0.4; v.z *= 0.4 }
  v.y = (v.y - 0.08) * 0.98
  const fr = was ? slip * 0.91 : 0.91
  e.velocity.set(v.x * fr, v.y, v.z * fr)
}

// needsVanilla reads eight blocks. Standing still nothing changes, so look again only every 10th tick.
function handOver(b, man) {
  const e = b.entity
  const cs = b.controlState || {}
  const still = !cs.forward && !cs.back && !cs.left && !cs.right && !cs.jump && e.onGround && !e.velocity.x && !e.velocity.z
  const p = e.position
  const c = man.idle
  if (still && c && c.age < 10 && c.x === p.x && c.y === p.y && c.z === p.z) {
    c.age++
    return c.r
  }
  const r = needsVanilla(b)
  man.idle = still ? { x: p.x, y: p.y, z: p.z, r, age: 0 } : null
  return r
}

// installs/removes our step according to the movement engine. Safe to call any time, any number of times.
function applyMode(b) {
  if (!b) return false
  const ph = b.physics
  if (!ph || typeof ph.simulatePlayer !== 'function') { b.physicsEnabled = true; return false }
  const man = b._man || (b._man = { orig: ph.simulatePlayer, v: { x: 0, y: 0, z: 0 }, mult: 1, on: false, jumpTicks: 0, input: 0, prof: null, sender: null })
  man.prof = profileFor(b.version)
  if (!man.sender) {
    man.sender = () => sendInput(b, man) // emitted before mineflayer sends this tick's position
    b.on('physicsTick', man.sender)
  }
  const want = useSim(b)
  if (want && !man.on) {
    man.on = true
    ph.simulatePlayer = (state, world) => {
      try {
        if (b.entity && !handOver(b, man)) return { apply: () => stepMotion(b, man) }
      } catch (e) {
        log.dbg('built-in step unavailable: ' + e.message)
      }
      return man.orig(state, world)
    }
  } else if (!want && man.on) {
    man.on = false
    ph.simulatePlayer = man.orig
  }
  b.physicsEnabled = true
  return man.on
}

// is there floor ahead? (no walking off platforms)
function groundAhead(b, d, dist) {
  if (typeof b.blockAt !== 'function') return true
  const p = b.entity.position
  const [ux, uz] = unit(b.entity.yaw, d)
  const k = b.blockAt(p.offset(ux * dist, -0.6, uz * dist))
  return k !== null && isSolid(k)
}

// hold a direction for `secs`. Returns why it stopped: 'time' | 'done' | 'blocked' | 'pulled' | 'gone'
// mult < 1 = slower input (the "slow" profile)
async function manualWalk(b, d, secs, stopAt, mult = 1) {
  applyMode(b)
  const man = b._man
  const e = b.entity
  if (man) man.mult = mult
  const t0 = Date.now()
  const c = ctx(b)
  const f0 = c.forced || 0
  let mx = e.position.x
  let mz = e.position.z
  let markT = t0
  try {
    b.setControlState(d, true)
    while (c.bot === b) {
      await sleep(25)
      const now = Date.now()
      if (now - t0 > secs * 1000) return 'time'
      if ((c.forced || 0) - f0 > 3) return 'pulled'
      if (stopAt && stopAt()) return 'done'
      if (Math.hypot(e.position.x - mx, e.position.z - mz) > 0.15) {
        mx = e.position.x
        mz = e.position.z
        markT = now
      } else if (now - markT > 500) return 'blocked' // wall (or it keeps resetting us)
      if (!groundAhead(b, d, 0.9)) return 'blocked' // edge
    }
    return 'gone'
  } finally {
    try { b.setControlState(d, false) } catch { /* bot already gone */ }
    if (man) man.mult = 1
  }
}

// walk until `blocks` away from the start. Tries normal walking in each direction, then slow walking.
async function walkOutSim(b, blocks) {
  const e = b.entity
  const sx = e.position.x
  const sz = e.position.z
  const net = () => Math.hypot(e.position.x - sx, e.position.z - sz)
  const t0 = Date.now()
  const c = ctx(b)
  c.walkTried = []
  for (const [name, mult] of [['walk', 1], ['slow', 0.3]]) {
    for (const d of ['back', 'left', 'right', 'forward']) {
      if (Date.now() - t0 > 25000 || c.bot !== b) return net()
      const why = await manualWalk(b, d, 6, () => net() >= blocks, mult)
      c.walkTried.push(`${name}/${d}:${why}`)
      if (why === 'done') {
        await sleep(300) // let the speed bleed off like a real player
        return net()
      }
      if (why === 'gone') return net()
    }
  }
  return net()
}

// the same with mineflayer's own physics (MC 1.21.x): hold a control key until far enough away
async function walkOutVanilla(b, blocks) {
  const c = ctx(b)
  const sx = b.entity.position.x
  const sz = b.entity.position.z
  const net = () => Math.hypot(b.entity.position.x - sx, b.entity.position.z - sz)
  const t0 = Date.now()
  try {
    for (const d of ['back', 'left', 'right', 'forward']) {
      b.clearControlStates()
      b.setControlState(d, true)
      let mark = net()
      let markT = Date.now()
      while (Date.now() - t0 < 8000 && c.bot === b) {
        await sleep(50)
        const n = net()
        if (n >= blocks) return n
        if (n - mark > 0.15) { mark = n; markT = Date.now() }
        else if (Date.now() - markT > 600) break // stuck -> next direction
      }
    }
  } finally {
    try { b.clearControlStates() } catch { /* bot already gone */ }
  }
  return net()
}

// bot-check
// Some servers keep chat locked until you have moved a few blocks and turned your aim at least 180 degrees
// (to tell real players from idle bots). This does exactly that, like a player would.
function whyStuck(b, fSweep, fWalk, tried) {
  const r = []
  try {
    const p = b.entity.position
    r.push(`y=${p.y.toFixed(1)}`)
    try {
      const blk = typeof b.blockAt === 'function' ? b.blockAt(p.offset(0, -0.5, 0)) : undefined
      if (blk === null) r.push('chunk under you NOT loaded')
      else if (blk) r.push('standing on ' + blk.name)
    } catch { /* diagnostics only */ }
    if (b.entity.onGround === false) r.push('not on ground')
    if (b.vehicle) r.push('riding something')
  } catch { /* diagnostics only */ }
  r.push(fSweep + fWalk ? `server pulled you back ${fSweep}x during the aim sweep and ${fWalk}x while walking` : 'server did NOT pull you back')
  if (tried && tried.length) r.push('tried ' + tried.join(' '))
  return r.join(', ')
}

async function botCheck(b = S.bot) {
  if (!b || !b.entity) return log.warn('Not connected or not spawned yet.')
  const c = ctx(b)
  const who = b._rec ? b._rec.name + ' ' : ''
  if (c.moving) return log.warn(`${who}is busy walking, try again when it has stopped.`)
  c.moving = true
  let forced = 0
  const onForced = () => { forced++ } // the server teleported/corrected us
  b.on('forcedMove', onForced)
  try {
    applyMode(b)
    c.walkTried = []
    if (typeof b.waitForChunksToLoad === 'function') await soft(b.waitForChunksToLoad(), 5000, e => log.dbg('waitForChunksToLoad: ' + e.message))
    const below = () => { try { return b.blockAt(b.entity.position.offset(0, -0.5, 0)) } catch { return undefined } }
    for (let t0 = Date.now(); below() === null && Date.now() - t0 < 10000 && c.bot === b;) await sleep(200)
    if (below() === null) log.warn(who + 'bot-check: the chunk under you is still not loaded after 10s, so the server is not sending terrain. Try another game version.')
    b.clearControlStates()
    // some servers hold a fresh joiner for a few seconds (loading / queue handover), so settle first
    await sleep(Math.max(0, 3000 - (Date.now() - (c.spawnedAt || 0))))
    let fSweep = 0
    let fWalk = 0
    let d = 0
    for (let attempt = 1; attempt <= 2 && c.bot === b; attempt++) {
      const f0 = forced
      await sweep(b, TURN_DEG)
      fSweep = forced - f0
      await sleep(100)
      d = useSim(b) ? await walkOutSim(b, MOVE_BLOCKS) : await walkOutVanilla(b, MOVE_BLOCKS)
      fWalk = forced - f0 - fSweep
      if (d >= 3 || !fWalk) break // moved, or nothing pulled us back (so waiting will not help)
      if (attempt === 1) {
        log.info(who + 'bot-check: the server pulled us back, waiting 6s and trying once more ...')
        await sleep(6000)
      }
    }
    if (d < 3 && fWalk > 0 && useSim(b) && cfg.engine !== 'mineflayer') {
      log.info(who + 'bot-check: built-in walking was rejected, trying mineflayer physics ...')
      b._engine = 'mineflayer'
      try {
        applyMode(b)
        const f1 = forced
        d = await walkOutVanilla(b, MOVE_BLOCKS)
        fWalk += forced - f1
        c.walkTried.push('mineflayer-physics')
      } finally {
        b._engine = null
        applyMode(b)
      }
    }
    c.lastRun = { sweep: fSweep, walk: fWalk, tried: c.walkTried }
    if (d >= 3) log.ok(`${who}${GREEN('bot-check done')}: aim swept ${TURN_DEG}°, walked ${d.toFixed(1)} blocks. Chat should work now.`)
    else log.warn(`${who}bot-check: only moved ${d.toFixed(1)} blocks (${whyStuck(b, fSweep, fWalk, c.walkTried)}). Run it again, or run .report.`)
  } finally {
    b.removeListener('forcedMove', onForced)
    c.moving = false
  }
}


// is it safe to take a step that way? (ground within a one block drop, nothing solid at head height)
function safeAhead(b, dir) {
  if (typeof b.blockAt !== 'function') return true
  const p = b.entity.position
  const [ux, uz] = unit(b.entity.yaw, dir)
  const at = dy => b.blockAt(p.offset(ux * 0.7, dy, uz * 0.7))
  if (isSolid(at(1.2))) return false
  return [-0.6, -1.6].some(dy => { const k = at(dy); return k !== null && isSolid(k) })
}

// .w .a .s .d: walk a number of blocks
const STEP_DIR = { w: 'forward', s: 'back', a: 'left', d: 'right' }
async function step(b, key, blocks) {
  const d = STEP_DIR[key]
  const want = Math.min(Math.max(parseFloat(blocks) || 3, 0.5), 64)
  const e = b.entity
  const sx = e.position.x
  const sz = e.position.z
  const far = () => Math.hypot(e.position.x - sx, e.position.z - sz) >= want - 0.25
  if (useSim(b)) {
    const why = await manualWalk(b, d, want / 3 + 2, far)
    if (why === 'blocked') log.info(`${b._rec ? b._rec.name + ': ' : ''}stopped at a wall or edge.`)
    return
  }
  try {
    b.setControlState(d, true)
    for (const t0 = Date.now(); !far() && Date.now() - t0 < (want / 3 + 2) * 1000;) await sleep(25)
  } finally {
    try { b.setControlState(d, false) } catch { /* bot already gone */ }
  }
}

module.exports = { profileFor, describeState, useSim, applyMode, afkLoop, jump, turn, setPitch, setToggle, walk, step, safeAhead, botCheck }
