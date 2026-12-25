'use strict'
// .status, .diag and .report

const { S } = require('./state')
const { cfg } = require('./config')
const { push, log } = require('./ui')
const { box, kv, boxWidth } = require('./widgets')
const { botCheck, describeState } = require('./movement')
const { send, status: sessionStatus } = require('./session')
const { sleep, strip, fmtDur, fmtMB } = require('./util')
const { VERSION } = require('./constants')
const { YELLOW, GREEN, RED, DIM, B, P, paint, fg, G } = require('./theme')

// .status
function showStatus() {
  const b = S.bot
  const st = sessionStatus()
  const col = { online: P.ok, joining: P.warn, reconnecting: P.warn, offline: P.bad }[st.state]
  const rows = [
    kv('State', paint(fg(col), `${G.dot} ${st.state.toUpperCase()}`) + (st.uptime ? DIM(`   up ${fmtDur(st.uptime)}`) : '')),
    kv('Server', st.host || DIM('none')),
    kv('Account', cfg.username),
    kv('Version', `${st.version}${cfg.version === 'auto' ? DIM('  (auto)') : ''}`),
    kv('Engine', b && b._man && b._man.on ? 'built-in walking' : 'mineflayer physics'),
  ]
  if (b && S.spawned) {
    rows.push(kv('Vitals', `hp ${st.hp}  food ${st.food}${st.ping != null ? `  ${st.ping}ms` : ''}`))
    if (b.entity) {
      const p = b.entity.position
      rows.push(kv('Position', `${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`))
    }
    rows.push(kv('Players', String(Object.keys(b.players || {}).length)))
    if (S.proto.count) rows.push(kv('Decode', `${S.proto.count} packet decode errors this session`))
  }
  rows.push(kv('Reconnect', `${cfg.autoReconnect ? GREEN('auto') : RED('off')}${cfg.maxRetries ? `, max ${cfg.maxRetries}` : ''}${S.retry ? DIM(`   backoff step ${S.retry}`) : ''}`))
  const m = process.memoryUsage()
  rows.push(kv('Memory', `rss ${fmtMB(m.rss)}  heap ${fmtMB(m.heapUsed)}`))
  push(box(`900 Mineflayer  ·  v${VERSION}`, rows, Math.min(60, boxWidth(80))).join('\n'))
}

// .diag
function diag() {
  const b = S.bot
  if (!b) return log.warn('diag: not connected.')
  const r = [`client v${VERSION}`, `mc ${b.version}`, `mode ${b.game && b.game.gameMode}, dim ${b.game && b.game.dimension}`]
  try {
    if (!b.entity) return log.info('diag: ' + r.join(' | ') + ' | not spawned yet')
    const p = b.entity.position
    r.push(`pos ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`)
    r.push(`onGround ${b.entity.onGround}, engine ${cfg.engine}, step ${b._man && b._man.on ? 'built-in' : 'mineflayer'}, vehicle ${b.vehicle ? 'yes' : 'no'}, hp ${b.health}`)
    r.push(`server pulled you back ${S.forced}x since join`)
    r.push(describeState(b))
    if (typeof b.blockAt === 'function') {
      const nm = v => { const k = b.blockAt(v); return k === null ? 'NOT LOADED' : k ? k.name : '?' }
      r.push(`feet ${nm(p)}, head ${nm(p.offset(0, 1, 0))}, below ${nm(p.offset(0, -1, 0))}`)
      let ok = 0
      const ring = [[0, 0], [16, 0], [-16, 0], [0, 16], [0, -16], [32, 0], [-32, 0], [0, 32], [0, -32]]
      for (const [dx, dz] of ring) if (b.blockAt(p.offset(dx, 0, dz)) !== null) ok++
      r.push(`chunks around you loaded: ${ok}/${ring.length}`)
    }
  } catch (e) {
    r.push('diag error: ' + e.message)
  }
  log.info('diag: ' + r.join(' | '))
}

// .report
// 2s standing still (does the server teleport us on its own?), then bot-check, then a chat test,
// counting the movement packets in both directions. Prints a short verdict.
const fmtCounts = o => Object.entries(o).map(([k, v]) => `${k} x${v}`).join(', ') || 'nothing'
const fmtIds = x => (x.ids.length ? ` (teleport ids ${x.ids[0]}..${x.ids[x.ids.length - 1]})` : '')
const f2 = n => (typeof n === 'number' ? n.toFixed(2) : String(n))

function newRec() {
  const r = { phase: 'idle', p: {}, last: null, lastName: '', first: null }
  r.cur = () => r.p[r.phase] || (r.p[r.phase] = { inc: 0, ids: [], cnt: {}, moves: 0 })
  r.tp = d => {
    const c = r.cur()
    c.inc++
    if (d && d.teleportId !== undefined) c.ids.push(d.teleportId)
    if (!r.first && d) r.first = { phase: r.phase, x: d.x, y: d.y, z: d.z, ours: r.last && { x: r.last.x, y: r.last.y, z: r.last.z } }
  }
  r.out = (name, p) => {
    if (/pos|look|fly|ground|move|teleport/.test(name)) { const c = r.cur(); c.cnt[name] = (c.cnt[name] || 0) + 1 }
    if (p && typeof p.x === 'number') {
      r.last = { x: p.x, y: p.y, z: p.z, onGround: p.onGround, flags: p.flags }
      r.lastName = name
    }
  }
  return r
}

// listens to server packets and wraps client.write so every packet we send is counted (only while .report runs)
function tapNet(b, rec) {
  const c = b._client
  if (!c || typeof c.on !== 'function') return () => {}
  const ow = c.write
  const wrapped = typeof ow === 'function'
  let via = false
  const onPkt = (d, meta) => { if (meta && meta.name === 'position') rec.tp(d) }
  const onWP = (name, p) => { if (!via) rec.out(name, p) }
  const onMove = () => { rec.cur().moves++ }
  if (wrapped) {
    c.write = function (name, params) {
      via = true
      try { rec.out(name, params) } catch (e) { log.dbg('report tap: ' + e.message) }
      return ow.apply(this, arguments)
    }
  }
  c.on('packet', onPkt)
  c.on('writePacket', onWP)
  b.on('move', onMove)
  return () => {
    if (wrapped) c.write = ow
    c.removeListener('packet', onPkt)
    c.removeListener('writePacket', onWP)
    b.removeListener('move', onMove)
  }
}

async function report() {
  const b = S.bot
  if (!b || !b.entity) return log.warn('Not connected or not spawned yet.')
  const rec = newRec()
  const untap = tapNet(b, rec)
  const heard = []
  const onMsg = str => heard.push(strip(str).trim())
  b.on('messagestr', onMsg)
  try {
    log.info('report: 1/3 standing still for 2s ...')
    rec.phase = 'idle'
    await sleep(2000)
    log.info('report: 2/3 running bot-check ...')
    rec.phase = 'move'
    const p0x = b.entity.position.x
    const p0z = b.entity.position.z
    const f0 = S.forced || 0
    await botCheck()
    const net = Math.hypot(b.entity.position.x - p0x, b.entity.position.z - p0z)
    const pulled = (S.forced || 0) - f0
    log.info('report: 3/3 testing chat (sends "hi") ...')
    rec.phase = 'chat'
    heard.length = 0
    send('hi')
    await sleep(2500)
    const idle = rec.p.idle || { inc: 0, ids: [], cnt: {}, moves: 0 }
    const mv = rec.p.move || { inc: 0, ids: [], cnt: {}, moves: 0 }
    const said = heard.filter(m => /move/i.test(m)).slice(-2)
    const run = S.lastRun || { sweep: 0, walk: pulled, tried: [] }
    const sent = Object.keys(mv.cnt).length || mv.moves
    let v
    if (!sent) v = `No movement packets left the client at all (our step ${b._man && b._man.on ? 'installed' : 'NOT installed'}): the tick is not running. Send me this screenshot.`
    else if (idle.inc > 10) v = `The server teleports you ~${Math.round(idle.inc / 2)}x/s even while you stand still: it is holding you / rubber-banding you.`
    else if (pulled > 8) v = 'The server rejects your movement (pulled you back while walking).'
    else if (net < 3) v = 'You did not move 3 blocks and the server did not pull you back: the wall/edge check blocked it, or the position never reached the server.'
    else if (said.length) v = `Movement worked (${net.toFixed(1)} blocks) but the server still asks you to move: its rule is different from what was assumed.`
    else v = `Looks OK: moved ${net.toFixed(1)} blocks and chat was not refused.`
    const ft = rec.first
    push(
      `${YELLOW('[REPORT]')} client v${VERSION} | mc ${b.version} | engine ${cfg.engine} | step ${b._man && b._man.on ? 'built-in' : 'mineflayer'}\n` +
        `  STATE  : ${describeState(b)}\n` +
        `  IDLE 2s: server sent ${idle.inc} position packets${fmtIds(idle)}; you sent: ${fmtCounts(idle.cnt)}; move events ${idle.moves}\n` +
        `  MOVE   : net ${net.toFixed(1)} blocks, pulled back ${pulled}x (aim sweep ${run.sweep}, walking ${run.walk}); server sent ${mv.inc} position packets${fmtIds(mv)}; you sent: ${fmtCounts(mv.cnt)}; move events ${mv.moves}\n` +
        `  TRIED  : ${run.tried.length ? run.tried.join(' ') : '(n/a)'}\n` +
        `  CHAT   : ${said.length ? '"' + said.join(' / ') + '"' : 'no "move" complaint'}\n` +
        `  FIRST PULL-BACK: ${ft ? `during ${ft.phase}: server put you at ${f2(ft.x)} ${f2(ft.y)} ${f2(ft.z)}; the last position you had sent was ${ft.ours ? `${f2(ft.ours.x)} ${f2(ft.ours.y)} ${f2(ft.ours.z)}` : '(none seen)'}` : 'none'}\n` +
        `  LAST POSITION PACKET YOU SENT: ${rec.last ? JSON.stringify(rec.last).slice(0, 140) + ' (' + rec.lastName + ')' : '(none seen)'}\n` +
        `  ${B('=>')} ${v}`
    )
  } finally {
    untap()
    b.removeListener('messagestr', onMsg)
  }
}

module.exports = { showStatus, diag, report }
