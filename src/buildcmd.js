'use strict'
// .build and .chest

const fs = require('fs')
const os = require('os')
const path = require('path')
const { ROOT, cfg, save } = require('./config')
const { log, push } = require('./ui')
const { one } = require('./targets')
const builder = require('./builder')
const chests = require('./chests')
const litematic = require('./litematic')
const swarm = require('./swarm')
const { S } = require('./state')
const { B, DIM, ACCENT, GREEN } = require('./theme')

const FOLDERS = [path.join(ROOT, 'schematics'), path.join(os.homedir(), 'storage', 'downloads')]
let loaded = null // { file, schematic }
let turns = 0

const host = () => (cfg.client === 'bots' ? (swarm.server() || {}).host : S.host) || 'local'

function files() {
  const out = []
  for (const dir of FOLDERS) {
    try {
      for (const f of fs.readdirSync(dir)) if (f.toLowerCase().endsWith('.litematic')) out.push(path.join(dir, f))
    } catch { /* folder not there */ }
  }
  return out
}

function load(name) {
  const q = name.toLowerCase()
  const all = files()
  const file = all.find(f => path.basename(f, '.litematic').toLowerCase() === q) || all.find(f => path.basename(f).toLowerCase().includes(q))
  if (!file) return log.warn(`No schematic "${name}". Put .litematic files in ${FOLDERS[0]} or Download. .build list`)
  loaded = { file, schematic: litematic.read(file) }
  turns = 0
  builder.stop()
  builder.job.todo.clear()
  log.ok(`Loaded ${B(path.basename(file))}  ${DIM(`${loaded.schematic.size}, ${loaded.schematic.blocks.length} blocks`)}`)
  log.info(`Now stand where it goes and type .build here, or .build at <x> <y> <z>`)
}

function place(origin, only) {
  if (!loaded) return log.warn('Load a schematic first: .build load <name>')
  builder.prepare(loaded.schematic, origin, turns, host())
  builder.job.scaffold.clear()
  const first = [...builder.job.todo.values()]
  const range = k => `${Math.min(...first.slice(0, 50000).map(t => t[k]))}..${Math.max(...first.slice(0, 50000).map(t => t[k]))}`
  if (!first.length) return log.warn('That schematic has nothing to place.')
  log.ok(`Placed at ${origin.join(' ')}: x ${range('x')}, y ${range('y')}, z ${range('z')}`)
  log.info(DIM(`.chest scan finds supply chests  ·  .build materials  ·  .build start${only ? '' : ' (every account)'}`))
}

function materials() {
  if (!builder.job.todo.size) return log.warn('Nothing placed yet. .build load, then .build here')
  const stock = chests.stock()
  const rows = [...builder.materials()].sort((a, b) => b[1] - a[1])
    .map(([name, n]) => `  ${String(n).padStart(6)}  ${name}${stock.has(name) ? DIM(`  (${stock.get(name)} in chests)`) : ''}`)
  push([B(ACCENT('Materials still needed')), ...rows, DIM(`  plus scaffold: ${cfg.build.scaffold.join(', ')}. Farmland needs a hoe.`)].join('\n'))
}

function status() {
  const p = builder.progress()
  log.info(`Build: ${p.placed}/${p.total} placed, ${p.left} left, ${p.running ? GREEN(`${p.workers} working`) : 'stopped'}, ${p.scaffold} scaffold${p.missing.length ? `  ·  missing: ${p.missing.join(', ')}` : ''}`)
  if (p.failed.length) push(p.failed.slice(-8).map(x => '  ' + DIM(x)).join('\n'))
}

function build([sub, ...a], only) {
  switch (String(sub || '').toLowerCase()) {
    case 'list': {
      const all = files()
      return push([B(ACCENT('Schematics')), ...(all.length ? all.map(f => `  ${path.basename(f)}`) : [`  none. Folders: ${FOLDERS.join('  ')}`])].join('\n'))
    }
    case 'load': return a.length ? load(a.join(' ')) : log.warn('Usage: .build load <name>')
    case 'rotate': {
      const deg = Number(a[0])
      if (![0, 90, 180, 270].includes(deg)) return log.warn('Usage: .build rotate 0|90|180|270, then place it again')
      turns = deg / 90
      return log.info(`Rotation ${deg}°. Place it with .build here or .build at.`)
    }
    case 'at': {
      const p = a.slice(0, 3).map(Number)
      return p.length === 3 && p.every(Number.isInteger) ? place(p, only) : log.warn('Usage: .build at <x> <y> <z>  (the origin Litematica shows)')
    }
    case 'here': {
      const t = one('', only)
      if (!t) return log.warn('Not in the world yet.')
      const p = t.bot.entity.position.floored()
      return place([p.x, p.y, p.z], only)
    }
    case 'start': case 'resume': {
      const n = builder.start(only)
      return log[n ? 'ok' : 'warn'](n ? `${n} account${n === 1 ? '' : 's'} building.  ${DIM('.build stop  ·  .build status')}` : 'Nothing to build, or nobody in the world. .build load, .build here')
    }
    case 'stop': case 'pause': {
      builder.stop(only)
      return log.info(only ? `${only.name} stopped building.` : 'Building stopped. .build start continues where it was.')
    }
    case 'clean': {
      const n = builder.start(only)
      return log.info(n && !builder.job.todo.size ? 'Removing scaffold.' : 'Scaffold is removed automatically when the build finishes.')
    }
    case 'replace': {
      cfg.build.replace = a[0] !== 'off'
      save()
      return log.info(`Break wrong blocks in the way: ${cfg.build.replace ? 'ON' : 'OFF'}`)
    }
    case 'scaffold': {
      if (a.length) { cfg.build.scaffold = a.map(x => x.toLowerCase()).slice(0, 6); save() }
      return log.info(`Scaffold blocks: ${cfg.build.scaffold.join(', ')}`)
    }
    case 'materials': return materials()
    case 'status': case '': return status()
    default: return log.warn('Usage: .build list | load | here | at | rotate | materials | start | stop | status | scaffold | replace')
  }
}

function chest([sub, ...a], only) {
  const where = host()
  switch (String(sub || '').toLowerCase()) {
    case 'scan': {
      const t = one('', only)
      if (!t) return log.warn('Not in the world yet.')
      const radius = Math.min(Math.max(parseInt(a[0], 10) || 24, 4), 64)
      const n = chests.scan(t.bot, where, radius)
      return log.ok(`${n} new chest(s), ${chests.list(where).length} saved. Bots only take from these.`)
    }
    case 'add': {
      const p = a.slice(0, 3).map(Number)
      if (p.length !== 3 || !p.every(Number.isInteger)) return log.warn('Usage: .chest add <x> <y> <z>')
      return log.info(chests.add(where, p) ? 'Chest saved.' : 'Already saved.')
    }
    case 'clear': chests.clear(where); return log.info('Supply chests forgotten.')
    case 'list': case '': {
      const rows = chests.list(where).map(c => {
        const have = chests.contents.get(c.join())
        return `  ${c.join(' ')}  ${DIM(have ? [...have].map(([n, k]) => `${n} ${k}`).join(', ') || 'empty' : 'not opened yet')}`
      })
      return push([B(ACCENT('Supply chests')), ...(rows.length ? rows : ['  none. Stand near them and type .chest scan'])].join('\n'))
    }
    default: return log.warn('Usage: .chest scan [radius] | add <x y z> | list | clear')
  }
}

const CMDS = [
  { g: 'Build', n: 'build', a: '<list|load|here|at|rotate|materials|start|stop|status>', q: ['list, load <name>, here, at <x y z>, materials, start, stop or status'], d: 'Build a .litematic schematic with one account or all bots', f: (a, only) => build(a.join(' ').split(/\s+/).filter(Boolean), only) },
  { g: 'Build', n: 'chest', a: '<scan|add|list|clear>', q: ['scan, add <x y z>, list or clear'], d: 'Choose the supply chests bots may take materials from', f: (a, only) => chest(a.join(' ').split(/\s+/).filter(Boolean), only) },
]

module.exports = { CMDS }
