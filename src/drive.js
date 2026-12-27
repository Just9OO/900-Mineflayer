'use strict'
// Drive mode (.move): steer with single keys. A terminal reports no key release, so each press walks a short
// burst and a held key (which repeats) keeps walking. In the Bots client every online bot moves together.

const { S } = require('./state')
const { ui, openView, closeView, refreshPanel, log } = require('./ui')
const { box, boxWidth, marginFor } = require('./widgets')
const { targets } = require('./targets')
const { safeAhead } = require('./movement')
const combat = require('./combat')
const actions = require('./actions')
const gui = require('./gui')
const { soft, rad } = require('./util')
const T = require('./theme')

const { B, DIM, ACCENT, G } = T
const WALK = { w: 'forward', s: 'back', a: 'left', d: 'right' }
const COMPASS = ['north', 'north-west', 'west', 'south-west', 'south', 'south-east', 'east', 'north-east']

function drive(only) {
  if (!targets(only).length) return log.warn('No spawned account to drive yet.')
  const held = new Map() // "<direction>" -> release time (Infinity = auto-walk)
  let note = ''
  let lastKey = ''
  let lastAt = 0
  let guard = null

  const each = fn => {
    for (const t of targets(only)) {
      try { fn(t.bot, t) } catch (e) { log.dbg('drive: ' + e.message) }
    }
  }
  const release = dir => {
    held.delete(dir)
    each(b => b.setControlState(dir, false))
  }
  const stopAll = () => {
    held.clear()
    each(b => b.clearControlStates())
  }
  const close = () => {
    clearInterval(guard)
    stopAll()
    closeView()
  }
  const press = (dir, until) => {
    held.set(dir, until)
    each(b => {
      if (b.controlState.sneak || safeAhead(b, dir)) b.setControlState(dir, true)
      else note = 'Edge or wall ahead. Sneak (x) to go on.'
    })
  }
  const turn = (yaw, pitch) => each(b => soft(b.look(b.entity.yaw + rad(yaw), Math.max(-1.55, Math.min(1.55, b.entity.pitch + rad(pitch))), true), 500))

  const view = {
    route: 'control',
    hints: [['wasd', 'walk'], ['q e', 'turn'], ['space', 'jump'], ['Esc', 'close']],
    build(w) {
      const list = targets(only)
      const bw = boxWidth(w)
      const margin = marginFor(w, bw)
      const rows = []
      if (list.length) {
        const b = list[0].bot
        const p = b.entity.position
        const deg = (((b.entity.yaw * 180) / Math.PI) % 360 + 360) % 360
        const mobs = combat.survey(b, 6).reduce((n, g) => n + g.count, 0)
        const on = ['sneak', 'sprint'].filter(k => b.controlState[k])
        rows.push(
          `${B(list.length > 1 ? `${list.length} bots` : list[0].name || 'You')}  ${DIM(`at ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`)}`,
          `Facing ${ACCENT(COMPASS[Math.round(deg / 45) % 8])}  ${DIM(`${mobs} mob(s) within 6`)}`,
          held.size ? T.GREEN('Walking ' + [...held.keys()].join(' + ')) : DIM('Standing'),
          ...(on.length ? [T.YELLOW(on.join(' + ') + ' on')] : []),
        )
      } else rows.push(DIM('No spawned account.'))
      if (note) rows.push(T.YELLOW(note))
      const help = [
        `${B('w a s d')}  walk (hold)     ${B('W')}  auto-walk`,
        `${B('q e')}  turn 45°   ${B('← →')}  15°   ${B('↑ ↓')}  look`,
        `${B('space')} jump  ${B('x')} sneak  ${B('r')} sprint  ${B('z')} stop`,
        `${B('f')} hit mob  ${B('u')} use  ${B('i')} interact  ${B('1-9')} slot`,
      ]
      return { lines: ['', ...box('Drive', [...rows, DIM(G.h.repeat(16)), ...help], bw)].map(l => margin + l), focus: -1 }
    },
    key(t) {
      const now = Date.now()
      // a repeat of the same key means it is being held: bridge the gap until the next one
      const ms = t === lastKey && now - lastAt < 700 ? 550 : 250
      lastKey = t
      lastAt = now
      note = ''
      if (WALK[t]) {
        const opposite = { forward: 'back', back: 'forward', left: 'right', right: 'left' }[WALK[t]]
        if (held.has(opposite)) release(opposite)
        if (held.get(WALK[t]) !== Infinity) press(WALK[t], now + ms)
        else release(WALK[t])
      } else if (/^[1-9]$/.test(t)) each(b => b.setQuickBarSlot(+t - 1))
      else switch (t) {
        case 'W': if (held.get('forward') === Infinity) release('forward'); else press('forward', Infinity); break
        case 'q': turn(45, 0); break
        case 'e': turn(-45, 0); break
        case '\x1b[D': case '\x1bOD': turn(15, 0); break
        case '\x1b[C': case '\x1bOC': turn(-15, 0); break
        case '\x1b[A': case '\x1bOA': turn(0, 10); break
        case '\x1b[B': case '\x1bOB': turn(0, -10); break
        case ' ': press('jump', now + 150); break
        case 'x': each(b => b.setControlState('sneak', !b.controlState.sneak)); break
        case 'r': each(b => b.setControlState('sprint', !b.controlState.sprint)); break
        case 'z': stopAll(); break
        case 'f': each(b => combat.strike(b, { want: ['all'], skip: [] }, true).catch(e => log.dbg('hit: ' + e.message))); break
        case 'u': each(b => gui.useItem(b)); break
        case 'i': each(b => actions.interact(b, '')); break
        case '\x1b': case '\t': return close()
      }
      refreshPanel()
    },
  }

  S.viewBot = targets(only)[0].bot
  openView(view)
  guard = setInterval(() => {
    if (ui.view !== view) { // something else replaced the view
      clearInterval(guard)
      return stopAll()
    }
    const now = Date.now()
    for (const [dir, until] of held) {
      if (now >= until) release(dir)
      else if (dir !== 'jump') {
        each(b => {
          if (b.controlState[dir] && !b.controlState.sneak && !safeAhead(b, dir)) {
            b.setControlState(dir, false)
            note = 'Stopped at an edge or wall.'
          }
        })
      }
    }
  }, 50)
}

module.exports = { drive }
