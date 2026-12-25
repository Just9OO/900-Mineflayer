'use strict'
// Mob farming: pick which mobs, hit the nearest one in reach at the weapon's attack speed.
// Players are never attacked, whatever the selection says.

const { cfg } = require('./config')
const { log } = require('./ui')
const { soft } = require('./util')
const names = require('./names')

const HOSTILE = new Set(('blaze bogged breeze cave_spider creaking creeper drowned elder_guardian ender_dragon enderman endermite evoker ghast giant guardian hoglin husk illusioner ' +
  'magma_cube phantom piglin piglin_brute pillager ravager shulker silverfish skeleton slime spider stray vex vindicator warden witch wither wither_skeleton ' +
  'zoglin zombie zombie_villager zombified_piglin zombie_pigman').split(' '))
const NOT_MOB = new Set(['player', 'armor_stand', 'mannequin', 'item', 'experience_orb', 'text_display', 'item_display', 'block_display', 'interaction'])
const SPARE = new Set(['villager', 'wandering_trader']) // "all" leaves these alone: servers use them as shop keepers
const MOB_TYPES = new Set(['mob', 'hostile', 'animal', 'passive', 'water_creature', 'ambient', 'living'])
const REACH = 3

const isMob = e => !!e && !e.username && e.type !== 'player' && !NOT_MOB.has(e.name) &&
  (HOSTILE.has(e.name) || /mobs/i.test(e.kind || '') || MOB_TYPES.has(e.type))

// nametags
function ownTag(e) {
  const m = e.metadata
  if (!m) return ''
  let v = m[2] // custom name
  if (!v && e.name === 'text_display') v = m[23] || m[22]
  return v && (typeof v === 'string' || typeof v === 'object') ? names.text(v) : ''
}

// many servers hang a mob's name on an invisible armor stand or text display above it
function holograms(b) {
  const out = []
  for (const e of Object.values(b.entities)) {
    if (e.name !== 'armor_stand' && e.name !== 'text_display') continue
    const tag = ownTag(e)
    if (tag) out.push({ p: e.position, tag })
  }
  return out
}

function tagOf(e, holos) {
  const own = ownTag(e)
  if (own) return own
  const h = holos.find(x => Math.abs(x.p.x - e.position.x) < 0.6 && Math.abs(x.p.z - e.position.z) < 0.6 && x.p.y - e.position.y > -0.5 && x.p.y - e.position.y < 3.5)
  return h ? h.tag : ''
}

// selection
const norm = s => String(s).toLowerCase().replace(/_/g, ' ').trim()

// "zombie skeleton", "skeleton king, zombie", "all -creeper". Empty = hostile mobs.
function parse(args) {
  const s = args.join(' ')
  const words = (s.includes(',') ? s.split(',') : s.split(/\s+/)).map(norm).filter(Boolean)
  return { want: words.filter(w => w[0] !== '-'), skip: words.filter(w => w[0] === '-').map(w => w.slice(1)) }
}
const describe = sel => (sel.want.join(', ') || 'hostile mobs') + (sel.skip.length ? ` (not ${sel.skip.join(', ')})` : '')

function selected(sel, e, tag) {
  const kind = norm(e.name)
  const label = norm(tag)
  const hit = w => kind === w || (label && label.includes(w))
  if (sel.skip.some(hit)) return false
  if (!sel.want.length) return HOSTILE.has(e.name)
  return sel.want.some(w => (w === 'all' ? !SPARE.has(e.name) : w === 'hostile' ? HOSTILE.has(e.name) : hit(w)))
}

// nearby mobs grouped by kind and nametag, for .mobs and the picker
function survey(b, range = 16) {
  const holos = holograms(b)
  const groups = new Map()
  for (const e of Object.values(b.entities)) {
    if (e === b.entity || !isMob(e)) continue
    const dist = e.position.distanceTo(b.entity.position)
    if (dist > range) continue
    const tag = tagOf(e, holos)
    const key = `${e.name}|${tag}`
    const g = groups.get(key) || { name: e.name, tag, count: 0, dist }
    g.count++
    g.dist = Math.min(g.dist, dist)
    groups.set(key, g)
  }
  return [...groups.values()].sort((x, y) => x.dist - y.dist)
}

// hitting
// distance from the eyes to the nearest point of the mob's box
function reachTo(eye, e) {
  const hw = (e.width || 0.6) / 2
  const gap = (v, lo, hi) => Math.max(lo - v, 0, v - hi)
  return Math.hypot(gap(eye.x, e.position.x - hw, e.position.x + hw), gap(eye.y, e.position.y, e.position.y + (e.height || 1.8)), gap(eye.z, e.position.z - hw, e.position.z + hw))
}

// no hitting through walls: sample the line against the real block shapes (slab and trapdoor gaps pass)
function clear(b, from, to) {
  const d = to.minus(from)
  const n = Math.ceil(Math.hypot(d.x, d.y, d.z) / 0.2)
  for (let i = 1; i < n; i++) {
    const p = from.offset((d.x * i) / n, (d.y * i) / n, (d.z * i) / n)
    const k = b.blockAt(p)
    if (!k || !k.shapes) continue
    const x = p.x - Math.floor(p.x)
    const y = p.y - Math.floor(p.y)
    const z = p.z - Math.floor(p.z)
    if (k.shapes.some(s => x > s[0] && x < s[3] && y > s[1] && y < s[4] && z > s[2] && z < s[5])) return false
  }
  return true
}

// ms between hits for a full-strength swing
function cooldown(b) {
  if (cfg.hitMs) return cfg.hitMs
  const n = (b.heldItem && b.heldItem.name) || ''
  const ms = /_sword$/.test(n) ? 625
    : /(wooden|stone)_axe$/.test(n) ? 1250
      : /iron_axe$/.test(n) ? 1100
        : /_axe$/.test(n) ? 1000
          : n === 'mace' ? 1670
            : n === 'trident' ? 910
              : /_pickaxe$/.test(n) ? 830
                : /_shovel$/.test(n) ? 1000 : 500
  return ms + Math.floor(Math.random() * 60)
}

// hits the nearest selected mob in reach. Resolves true when it swung at one.
async function strike(b, sel, facing) {
  const eye = b.entity.position.offset(0, 1.62, 0)
  const holos = sel.want.length || sel.skip.length ? holograms(b) : []
  const near = []
  for (const e of Object.values(b.entities)) {
    if (e === b.entity || !isMob(e)) continue
    const d = reachTo(eye, e)
    if (d > REACH || !selected(sel, e, holos.length || ownTag(e) ? tagOf(e, holos) : '')) continue
    if (facing) { // only what is in front (drive mode)
      const dx = e.position.x - eye.x
      const dz = e.position.z - eye.z
      if ((-Math.sin(b.entity.yaw) * dx - Math.cos(b.entity.yaw) * dz) / (Math.hypot(dx, dz) || 1) < 0.5) continue
    }
    near.push([d, e])
  }
  near.sort((x, y) => x[0] - y[0])
  for (const [, e] of near) {
    const h = e.height || 1.8
    const point = [0.6, 0.9, 0.2].map(f => e.position.offset(0, h * f, 0)).find(p => clear(b, eye, p))
    if (!point) continue
    await soft(b.lookAt(point), 400, err => log.dbg('look failed: ' + err.message))
    if (b.entities[e.id] !== e) return false // it died or left while we turned
    b.attack(e)
    return true
  }
  return false
}

module.exports = { isMob, survey, parse, describe, strike, cooldown }
