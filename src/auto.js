'use strict'
// Automation: farm, follow, eat and repeat. Rules apply to every account, or to one bot (.on <name> ...).
// One 100ms timer serves all of them and only runs while a rule is active.

const { log } = require('./ui')
const { targets } = require('./targets')
const combat = require('./combat')
const actions = require('./actions')
const names = require('./names')
const { soft } = require('./util')

const rules = new Map() // '' = everyone, lower-case bot name = that bot
let timer = null
let runLine = () => {} // set by the app: runs a typed line for one target

const blank = () => ({ farm: null, follow: '', eat: false, every: [] })
const get = name => rules.get(name.toLowerCase()) || rules.get('') || blank()
const active = r => !!(r.farm || r.follow || r.eat || r.every.length)

function sync() {
  const on = [...rules.values()].some(active)
  if (on && !timer) timer = setInterval(tick, 100)
  else if (!on && timer) {
    clearInterval(timer)
    timer = null
  }
}

function set(only, patch) {
  if (only) rules.set(only.name.toLowerCase(), { ...get(only.name), ...patch })
  else {
    if (!rules.has('')) rules.set('', blank())
    for (const r of rules.values()) Object.assign(r, patch)
  }
  sync()
}

function clear() {
  rules.clear()
  sync()
}

// eating
const BAD_FOOD = /rotten_flesh|spider_eye|pufferfish|poisonous|chorus_fruit|suspicious|golden_apple/

async function eat(b) {
  const foods = b.registry.foodsByName || {}
  // custom-named food is probably a server item worth keeping
  const food = b.inventory.items().find(i => foods[i.name] && !BAD_FOOD.test(i.name) && !names.itemName(i))
  if (!food) return
  const slot = b.quickBarSlot
  const held = b.heldItem && b.heldItem.name
  await soft(b.equip(food, 'hand'), 3000)
  await soft(b.consume(), 4000, e => log.dbg('eat: ' + e.message))
  b.setQuickBarSlot(slot)
  if (held && (!b.heldItem || b.heldItem.name !== held)) { // the weapon was swapped out to make room
    const back = b.inventory.items().find(i => i.name === held)
    if (back) await soft(b.equip(back, 'hand'), 3000)
  }
}

// the loop
function step(t, r, now) {
  const b = t.bot
  const st = b._auto || (b._auto = { busy: false, hitAt: 0, eatAt: 0, followAt: 0, every: new Map() })
  const run = job => {
    st.busy = true
    job.catch(e => log.dbg(`auto: ${e.message}`)).finally(() => { st.busy = false })
  }
  if (!st.busy) {
    if (r.eat && b.food < 15 && now >= st.eatAt) {
      st.eatAt = now + 5000
      run(eat(b))
    } else if (r.farm && now >= st.hitAt) {
      run(combat.strike(b, r.farm).then(hit => { st.hitAt = Date.now() + (hit ? combat.cooldown(b) : 300) }))
    }
  }
  if (r.follow && !t.state.task && !t.state.moving && now >= st.followAt) {
    st.followAt = now + 1500
    actions.chase(b, r.follow).catch(e => log.dbg('follow: ' + e.message))
  }
  for (const e of r.every) {
    const due = st.every.get(e)
    if (due === undefined) st.every.set(e, now + Math.random() * 1500) // bots do not all fire together
    else if (now >= due) {
      st.every.set(e, now + e.sec * 1000)
      runLine(e.line, t)
    }
  }
}

function tick() {
  const now = Date.now()
  for (const t of targets()) {
    try { step(t, get(t.name), now) } catch (e) { log.dbg(`auto: ${e.message}`) }
  }
}

const summary = r => [
  r.farm && `farm ${combat.describe(r.farm)}`,
  r.follow && `follow ${r.follow}`,
  r.eat && 'auto-eat',
  ...r.every.map(e => `every ${e.sec}s: ${e.line}`),
].filter(Boolean).join('  ·  ')

const describe = () => [...rules].filter(([, r]) => active(r)).map(([k, r]) => `${k || 'all'}: ${summary(r)}`)
// short marker for the header
const label = () => {
  const on = [...rules.values()]
  return [on.some(r => r.farm) && 'farm', on.some(r => r.follow) && 'follow', on.some(r => r.every.length) && 'repeat'].filter(Boolean).join('+')
}

module.exports = { set, get, clear, describe, label, setRunner: fn => { runLine = fn } }
