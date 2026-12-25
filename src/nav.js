'use strict'
// Small 3D path finder for building: walk, step up, drop up to 3, pillar up and bridge with scaffold blocks.
// It only presses keys, so the client's own movement engine does the moving.

const { Vec3 } = require('vec3')
const { sleep, soft } = require('./util')

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const AVOID = /^(water|lava|fire|soul_fire|cobweb|sweet_berry_bush|powder_snow|cactus|magma_block|campfire|soul_campfire)$/
const TALL = /(_fence|_fence_gate|_wall)$/

const at = (b, x, y, z) => b.blockAt(new Vec3(x, y, z))
const open = (b, x, y, z) => { const k = at(b, x, y, z); return !!k && k.boundingBox === 'empty' && !AVOID.test(k.name) }
const floor = (b, x, y, z) => { const k = at(b, x, y, z); return !!k && k.boundingBox === 'block' && !TALL.test(k.name) && !AVOID.test(k.name) }
const stand = (b, x, y, z) => open(b, x, y, z) && open(b, x, y + 1, z) && floor(b, x, y - 1, z)

const cellOf = b => { const p = b.entity.position; return [Math.floor(p.x), Math.ceil(p.y - 0.05), Math.floor(p.z)] }

function neighbours(b, x, y, z, scaffold, out) {
  out.length = 0
  for (const [dx, dz] of SIDES) {
    const nx = x + dx
    const nz = z + dz
    if (stand(b, nx, y, nz)) out.push([nx, y, nz, 1, 'walk'])
    else if (stand(b, nx, y + 1, nz) && open(b, x, y + 2, z)) out.push([nx, y + 1, nz, 2, 'up'])
    else if (open(b, nx, y, nz) && open(b, nx, y + 1, nz)) {
      let landed = false
      for (let d = 1; d <= 3 && open(b, nx, y - d, nz); d++) {
        if (stand(b, nx, y - d, nz)) { out.push([nx, y - d, nz, 1 + d, 'walk']); landed = true; break }
      }
      if (!landed && scaffold && open(b, nx, y - 1, nz)) out.push([nx, y, nz, 8, 'bridge'])
    }
  }
  if (scaffold && open(b, x, y + 2, z)) out.push([x, y + 1, z, 7, 'pillar'])
  return out
}

// A* to any cell for which goal(x, y, z) is true. Returns the steps, [] when already there. When the goal is out
// of the search range it returns the way to the closest cell found (path.partial), or null if none is closer.
function findPath(b, goal, toward, scaffold, limit = 2500) {
  const start = cellOf(b)
  if (goal(...start)) return []
  const h = (x, y, z) => Math.max(0, Math.abs(x - toward.x) + Math.abs(y - toward.y) + Math.abs(z - toward.z) - 4)
  const heap = []
  const push = n => {
    heap.push(n)
    for (let i = heap.length - 1; i > 0;) {
      const p = (i - 1) >> 1
      if (heap[p].f <= heap[i].f) break
      ;[heap[p], heap[i]] = [heap[i], heap[p]]
      i = p
    }
  }
  const pop = () => {
    const top = heap[0]
    const last = heap.pop()
    if (heap.length) {
      heap[0] = last
      for (let i = 0; ;) {
        let m = i
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c].f < heap[m].f) m = c
        if (m === i) break
        ;[heap[m], heap[i]] = [heap[i], heap[m]]
        i = m
      }
    }
    return top
  }
  const best = new Map([[start.join(), 0]])
  push({ c: start, g: 0, f: h(...start), from: null, kind: '' })
  const out = []
  const trace = k => {
    const path = []
    for (; k.from; k = k.from) path.push({ x: k.c[0], y: k.c[1], z: k.c[2], kind: k.kind })
    return path.reverse()
  }
  let closest = null
  let closestH = h(...start) - 2
  for (let n = 0; heap.length && n < limit; n++) {
    const node = pop()
    if (goal(...node.c)) return trace(node)
    const near = h(...node.c)
    if (near < closestH) { closest = node; closestH = near }
    for (const [x, y, z, cost, kind] of neighbours(b, ...node.c, scaffold, out)) {
      const g = node.g + cost
      const key = `${x},${y},${z}`
      if (best.has(key) && best.get(key) <= g) continue
      best.set(key, g)
      push({ c: [x, y, z], g, f: g + h(x, y, z), from: node, kind })
    }
  }
  return closest ? Object.assign(trace(closest), { partial: true }) : null
}

const flatDist = (b, x, z) => Math.hypot(b.entity.position.x - (x + 0.5), b.entity.position.z - (z + 0.5))
const faceTo = (b, x, z) => soft(b.look(Math.atan2(-(x + 0.5 - b.entity.position.x), -(z + 0.5 - b.entity.position.z)), 0, true), 300)

async function walkTo(b, s, alive) {
  const t0 = Date.now()
  try {
    while (alive() && Date.now() - t0 < 3500) {
      const d = flatDist(b, s.x, s.z)
      const dy = s.y - b.entity.position.y
      if (d < 0.3 && Math.abs(dy) < 0.6 && b.entity.onGround) return true
      if (d > 0.12) await faceTo(b, s.x, s.z)
      b.setControlState('forward', d > 0.2)
      b.setControlState('sneak', d < 0.7 && Math.abs(dy) < 0.1) // slow down, do not overshoot an edge
      b.setControlState('jump', dy > 0.55 && d < 1.4)
      await sleep(40)
    }
    return false
  } finally {
    for (const k of ['forward', 'jump', 'sneak']) { try { b.setControlState(k, false) } catch { /* bot gone */ } }
  }
}

// jump and put a block under the feet. place(refBlock) does the placing.
async function pillar(b, s, place, alive) {
  if (!await walkTo(b, { x: s.x, y: s.y - 1, z: s.z }, alive)) return false
  const base = at(b, s.x, s.y - 2, s.z)
  await soft(b.look(b.entity.yaw, -Math.PI / 2, true), 300)
  try {
    b.setControlState('jump', true)
    for (const t0 = Date.now(); b.entity.position.y < s.y + 0.05 && Date.now() - t0 < 900 && alive();) await sleep(15)
    await place(base, new Vec3(0, 1, 0), new Vec3(s.x, s.y - 1, s.z))
  } finally {
    try { b.setControlState('jump', false) } catch { /* bot gone */ }
  }
  await sleep(250)
  return floor(b, s.x, s.y - 1, s.z)
}

// follows a path from findPath. false = something was in the way (find a new path)
async function follow(b, path, place, alive) {
  for (const s of path) {
    if (!alive()) return false
    if (s.kind === 'pillar') {
      if (!await pillar(b, s, place, alive)) return false
      continue
    }
    if (s.kind === 'bridge') {
      const [x, , z] = cellOf(b)
      await place(at(b, x, s.y - 1, z), new Vec3(s.x - x, 0, s.z - z), new Vec3(s.x, s.y - 1, s.z))
    }
    if (!await walkTo(b, s, alive)) return false
  }
  return true
}

module.exports = { findPath, follow, stand, open, floor, cellOf }
