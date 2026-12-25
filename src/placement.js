'use strict'
// How to place each block state the way vanilla decides it: which item, which face to click, where to look,
// which half of the face, and what to do afterwards. Also rotation of a whole schematic.

const DIR = { north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0] }
const OPPOSITE = { north: 'south', south: 'north', west: 'east', east: 'west', up: 'down', down: 'up' }
const CLOCKWISE = { north: 'east', east: 'south', south: 'west', west: 'north' }
const YAW = { north: 0, west: Math.PI / 2, south: Math.PI, east: -Math.PI / 2 } // mineflayer angles
const ANY = ['up', 'north', 'south', 'west', 'east', 'down'] // "up" = against the block below

const CROPS = { wheat: 'wheat_seeds', carrots: 'carrot', potatoes: 'potato', beetroots: 'beetroot_seeds', melon_stem: 'melon_seeds', attached_melon_stem: 'melon_seeds', pumpkin_stem: 'pumpkin_seeds', attached_pumpkin_stem: 'pumpkin_seeds', sweet_berry_bush: 'sweet_berries', cocoa: 'cocoa_beans' }
const ITEM_OF = { ...CROPS, redstone_wire: 'redstone', tripwire: 'string', kelp_plant: 'kelp', bamboo_sapling: 'bamboo', farmland: 'dirt', dirt_path: 'dirt', water: 'water_bucket', lava: 'lava_bucket', powder_snow: 'powder_snow_bucket' }
const FACES_PLAYER = /^(furnace|blast_furnace|smoker|chest|trapped_chest|ender_chest|carved_pumpkin|jack_o_lantern|lectern|stonecutter|loom|repeater|comparator|beehive|bee_nest|chiseled_bookshelf|.*_glazed_terracotta)$/
const ATTACHED = /(torch|lantern|_sign|banner|button|lever|pressure_plate|rail$|redstone_wire|repeater|comparator|carpet|sapling|flower|tulip|orchid|dandelion|poppy|allium|bluet|daisy|cornflower|lily|fern|grass$|bush|mushroom$|sugar_cane|cactus|wart$|_door$|_bed$|ladder|vine|tripwire|head$|skull$|candle|coral$|_fan$|snow$|amethyst|end_rod|lightning_rod|^bell$)/

// flowing liquid, door tops, bed heads and tall plant tops appear by themselves
function skip(name, props) {
  if ((name === 'water' || name === 'lava') && +props.level !== 0) return true
  if (/_door$|^(sunflower|lilac|rose_bush|peony|tall_grass|large_fern|tall_seagrass|pitcher_plant)$/.test(name) && props.half === 'upper') return true
  if (/_bed$/.test(name) && props.part === 'head') return true
  return /^(fire|soul_fire|nether_portal|end_portal|bubble_column|frosted_ice)$/.test(name)
}

function itemFor(name) {
  if (ITEM_OF[name]) return ITEM_OF[name]
  if (name.startsWith('potted_')) return 'flower_pot'
  return name.replace(/wall_(?=torch|sign|hanging_sign|banner|head|skull|fan)/, '')
}

// 0 = structure, 1 = things that hang on it, 2 = liquids (last, so they do not wash anything away)
const phase = name => (/^(water|lava|powder_snow)$/.test(name) ? 2 : CROPS[name] || ATTACHED.test(name) ? 1 : 0)

function plan(name, p) {
  const out = { item: itemFor(name), faces: ANY, look: null, yaw: null, half: null, bucket: /^(water|lava|powder_snow)$/.test(name), post: [] }
  const f = p.facing
  if (out.bucket) return out
  if (p.axis) out.faces = { x: ['east', 'west'], y: ['up', 'down'], z: ['south', 'north'] }[p.axis]
  else if (/_slab$/.test(name)) {
    out.half = p.type === 'top' ? 'top' : 'bottom'
    out.faces = [p.type === 'top' ? 'down' : 'up', 'north', 'south', 'west', 'east']
    if (p.type === 'double') out.post.push({ kind: 'stack', times: 1, face: 'up' })
  } else if (/_stairs$/.test(name)) {
    out.look = f
    out.half = p.half
    out.faces = [p.half === 'top' ? 'down' : 'up', 'north', 'south', 'west', 'east']
  } else if (/_trapdoor$/.test(name)) {
    out.half = p.half
    out.faces = [f, p.half === 'top' ? 'down' : 'up']
    out.look = OPPOSITE[f]
  } else if (/(_button|^lever|^grindstone)$/.test(name)) {
    out.faces = p.face === 'wall' ? [f] : [p.face === 'ceiling' ? 'down' : 'up']
    if (p.face !== 'wall') out.look = f
  } else if (/wall_(torch|sign|banner|head|skull|fan)$|^ladder$|^tripwire_hook$/.test(name)) out.faces = [f]
  else if (/(^|_)torch$/.test(name)) out.faces = ['up']
  else if (/lantern$/.test(name) && !/^(jack_o|sea)_/.test(name)) out.faces = [p.hanging === 'true' ? 'down' : 'up']
  else if (/shulker_box$|^end_rod$|^lightning_rod$|amethyst/.test(name)) out.faces = [f || 'up']
  else if (name === 'hopper') out.faces = f === 'down' ? ['up', 'down'] : [OPPOSITE[f]]
  else if (name === 'observer') out.look = f
  else if (/^(piston|sticky_piston|dispenser|dropper|barrel)$/.test(name)) out.look = OPPOSITE[f]
  else if (FACES_PLAYER.test(name)) out.look = OPPOSITE[f]
  else if (/anvil$/.test(name)) out.look = CLOCKWISE[OPPOSITE[f]]
  else if (f) out.look = f // doors, fence gates, beds, campfires
  if (CROPS[name] || /^(redstone_wire|tripwire|farmland|dirt_path)$|_door$|_bed$|pressure_plate$|rail$|carpet$|sapling$/.test(name)) out.faces = ['up']
  if (p.rotation !== undefined) { // standing signs, banners and heads
    out.faces = ['up']
    // signs and banners face the player, heads look the same way as the player
    out.yaw = (-(+p.rotation) * Math.PI) / 8 + (/(head|skull)$/.test(name) ? Math.PI : 0)
  }
  if (name === 'farmland') out.post.push({ kind: 'tool', match: /_hoe$/ })
  if (name === 'dirt_path') out.post.push({ kind: 'tool', match: /_shovel$/ })
  if (name.startsWith('potted_')) out.post.push({ kind: 'hold', item: name.slice(7) })
  const clicks = name === 'repeater' ? +p.delay - 1
    : name === 'comparator' ? (p.mode === 'subtract' ? 1 : 0)
      : name === 'note_block' ? +p.note || 0
        : (name === 'lever' && p.powered === 'true') || (p.open === 'true' && !/^iron_/.test(name)) || (name === 'daylight_detector' && p.inverted === 'true') ? 1 : 0
  if (clicks > 0) out.post.push({ kind: 'click', times: clicks })
  const many = +(p.candles || p.pickles || p.eggs || (name === 'snow' && p.layers) || 1)
  if (many > 1) out.post.push({ kind: 'stack', times: many - 1, face: 'up' })
  return out
}

// is the block in the world already what the schematic wants? Only properties placement controls are compared.
const CHECK = ['facing', 'axis', 'half', 'type', 'face', 'rotation', 'delay', 'mode', 'layers']
function matches(block, want) {
  if (!block || block.name !== want.name) return false
  if (want.name === 'water' || want.name === 'lava') return +(block.getProperties().level || 0) === 0
  const have = block.getProperties ? block.getProperties() : {}
  // chest halves and redstone / connection states set themselves
  return CHECK.every(k => want.props[k] === undefined || have[k] === undefined || String(have[k]) === String(want.props[k]) || (k === 'type' && /chest$/.test(want.name)))
}

// turn a block about the schematic origin, clockwise seen from above (quarters = 0..3)
function rotate(b, quarters) {
  let { x, z } = b
  const props = { ...b.props }
  for (let i = 0; i < quarters; i++) {
    ;[x, z] = [-z, x]
    if (CLOCKWISE[props.facing]) props.facing = CLOCKWISE[props.facing]
    if (props.axis === 'x') props.axis = 'z'
    else if (props.axis === 'z') props.axis = 'x'
    if (props.rotation !== undefined) props.rotation = String((+props.rotation + 4) % 16)
  }
  return { x, y: b.y, z, name: b.name, props }
}

module.exports = { DIR, YAW, ANY, skip, itemFor, phase, plan, matches, rotate }
