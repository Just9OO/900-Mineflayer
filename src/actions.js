'use strict'
// Small in-world actions: follow a player, walk to a spot, look at something, right-click an NPC.
// Walking here is a straight line with jumping over steps. There is no path finding.

const { S } = require('./state')
const { log } = require('./ui')
const { sleep, soft } = require('./util')

// a Bots-client bot keeps its own task state in b._rec; the Main client uses the shared S
const ctx = b => b._rec || S

// exact name first, then a prefix, case-insensitive
function findPlayer(b, name) {
  const q = String(name || '').toLowerCase()
  if (!q) return null
  const names = Object.keys(b.players || {}).filter(n => n !== b.username)
  const hit = names.find(n => n.toLowerCase() === q) || names.find(n => n.toLowerCase().startsWith(q))
  return hit ? b.players[hit] : null
}

function stop(b) {
  ctx(b).task = null
  try { b.clearControlStates() } catch { /* bot already gone */ }
}

// steers toward target() until it returns null, `near` is reached (once), or .stop
async function travel(b, target, near, keep) {
  const c = ctx(b)
  if (c.moving && !c.task) { log.warn('bot-check is running, try again when it is done.'); return 'stopped' }
  const task = (c.task = {})
  c.moving = true
  let best = Infinity
  let progressAt = Date.now()
  try {
    while (c.task === task && c.bot === b && b.entity) {
      const t = target()
      if (!t) return 'lost'
      const d = Math.hypot(t.x - b.entity.position.x, t.z - b.entity.position.z)
      if (d <= near) {
        if (!keep) return 'arrived'
        b.clearControlStates()
        progressAt = Date.now()
      } else {
        await soft(b.lookAt(b.entity.position.offset(t.x - b.entity.position.x, 1.62, t.z - b.entity.position.z)), 600)
        if (c.task !== task) break
        b.setControlState('forward', true)
        b.setControlState('sprint', d > 8)
        b.setControlState('jump', !!b.entity.isCollidedHorizontally)
        if (d < best - 0.5) { best = d; progressAt = Date.now() }
        else if (!keep && Date.now() - progressAt > 6000) return 'stuck'
      }
      await sleep(100)
    }
    return 'stopped'
  } finally {
    if (c.task === task || c.task === null) {
      try { b.clearControlStates() } catch { /* bot already gone */ }
      c.moving = false
    }
  }
}

// one stretch of following: returns when the player goes out of sight or .stop
async function chase(b, name) {
  const p = findPlayer(b, name)
  if (!p || !p.entity) return
  await travel(b, () => b.players[p.username] && b.players[p.username].entity && b.players[p.username].entity.position, 2.5, true)
}

async function come(b, name) {
  const p = name ? findPlayer(b, name) : Object.values(b.players || {})
    .filter(x => x.entity && x.username !== b.username)
    .sort((x, y) => x.entity.position.distanceTo(b.entity.position) - y.entity.position.distanceTo(b.entity.position))[0]
  if (!p || !p.entity) return log.warn(name ? `${name} is not in sight.` : 'No player in sight.')
  const why = await travel(b, () => p.entity && p.entity.position, 2, false)
  if (why === 'stuck') log.info('Stuck: something is in the way.')
}

async function goto(b, x, z) {
  const tx = Number(x)
  const tz = Number(z)
  if (x == null || z == null || !Number.isFinite(tx) || !Number.isFinite(tz)) return log.warn('Usage: .goto <x> <z>')
  log.info(`Walking to ${tx}, ${tz} in a straight line  (.stop to end)`)
  const why = await travel(b, () => ({ x: tx, z: tz }), 1, false)
  log.info(why === 'arrived' ? 'Arrived.' : why === 'stuck' ? 'Stuck: something is in the way.' : 'Stopped.')
}

async function lookAt(b, a) {
  if (a.length === 3 && a.every(n => Number.isFinite(Number(n)))) {
    const p = b.entity.position
    return soft(b.lookAt(p.offset(a[0] - p.x, a[1] - p.y, a[2] - p.z)), 1500)
  }
  const pl = findPlayer(b, a[0])
  if (!pl || !pl.entity) return log.warn('Usage: .look <player in sight>  or  .look <x> <y> <z>')
  await soft(b.lookAt(pl.entity.position.offset(0, 1.6, 0)), 1500)
}

// right-click the nearest entity (or the nearest one whose name matches): lobby NPCs open menus this way
async function interact(b, name) {
  const q = String(name || '').toLowerCase()
  const label = e => String(e.username || e.name || e.displayName || e.type)
  const found = Object.values(b.entities || {})
    .filter(e => e !== b.entity && e.position && e.position.distanceTo(b.entity.position) <= 5)
    .filter(e => !q || label(e).toLowerCase().includes(q))
    .sort((x, y) => x.position.distanceTo(b.entity.position) - y.position.distanceTo(b.entity.position))[0]
  if (!found) return log.warn(q ? `Nothing called "${name}" within 5 blocks.` : 'Nothing to right-click within 5 blocks.')
  await soft(b.lookAt(found.position.offset(0, 1.2, 0)), 1000)
  try {
    b.activateEntity(found)
    log.info(`Right-clicked ${label(found)}.`)
  } catch (e) {
    log.warn('Could not right-click: ' + e.message)
  }
}

module.exports = { findPlayer, stop, chase, come, goto, lookAt, interact }
