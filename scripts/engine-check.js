'use strict'
// End-to-end check of the engine over the same protocol the apps use, against a real server.
//   node scripts/engine-check.js 127.0.0.1:25565

const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const address = process.argv[2] || '127.0.0.1:25565'
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'm900-'))
const engine = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'bridge', 'server.js')], {
  env: { ...process.env, MCBOT_APP: '1', MCBOT_DATA: data },
  stdio: ['pipe', 'pipe', 'inherit'],
})

const logs = []
let state = null
let seq = 0
const waiting = new Map()
let buffer = ''
engine.stdout.on('data', chunk => {
  buffer += chunk
  let i
  while ((i = buffer.indexOf('\n')) >= 0) {
    const msg = JSON.parse(buffer.slice(0, i)) // every line on stdout must be protocol
    buffer = buffer.slice(i + 1)
    if (msg.ev === 'log') logs.push(msg.entry)
    if (msg.ev === 'state') state = msg.data
    if (msg.ev === 'result') waiting.get(msg.id)(msg)
  }
})

const call = (method, params) => new Promise((resolve, reject) => {
  const id = ++seq
  const timer = setTimeout(() => reject(new Error(method + ' did not answer')), 15000)
  waiting.set(id, msg => {
    clearTimeout(timer)
    if (msg.ok) resolve(msg.data)
    else reject(new Error(method + ': ' + msg.error))
  })
  engine.stdin.write(JSON.stringify({ id, method, params }) + '\n')
})
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(test, what, seconds) {
  for (let i = 0; i < seconds * 4; i++) {
    if (test()) return
    await sleep(250)
  }
  throw new Error('timed out waiting for ' + what)
}
const has = text => logs.some(e => e.text.includes(text))
const check = (ok, what) => {
  if (!ok) throw new Error('check failed: ' + what)
  console.log('ok  ' + what)
}

async function main() {
  const hello = await call('hello')
  check(hello.config && hello.commands.length > 40, 'hello returns settings and the command list')

  await call('connect', { address, username: 'Just900' })
  await until(() => state && state.conn.state === 'online', 'the bot to join', 90)
  check(true, 'main account joined (MC ' + state.conn.version + ')')

  await sleep(3000)
  await call('line', { text: 'hello from the engine check' })
  await until(() => has('hello from the engine check'), 'the chat echo', 15)
  check(true, 'chat is sent and received')

  const items = await call('items', {})
  check(items && items.inventory.length >= 45, 'inventory is readable')
  const world = await call('world', {})
  check(world && world.players.some(p => p.name === 'Just900'), 'player list is readable')

  const from = state.position
  for (let i = 0; i < 8; i++) { await call('control', { dir: 'forward', on: true }); await sleep(250) }
  await call('control', { dir: 'forward', on: false })
  await sleep(1500)
  check(Math.hypot(state.position.x - from.x, state.position.z - from.z) > 1, 'movement controls move the bot')

  await call('line', { text: '/login hunter2secret' })
  await call('line', { text: '.status' })
  await sleep(1000)
  check(!logs.some(e => e.text.includes('hunter2secret')), 'passwords do not appear in logs')

  await call('stop')
  await until(() => state.conn.state === 'offline', 'disconnect', 15)
  check(true, 'stop disconnects')

  await call('set', { key: 'client', value: 'bots' })
  await call('set', { key: 'bots.delay', value: 4 })
  await call('botPassword', { password: 'x1y2z3', keep: false })
  await call('connect', { address, count: 3 })
  await until(() => state && state.bots.filter(b => b.state === 'online').length === 3, 'three bots', 90)
  check(true, 'three bots joined')
  await call('restart')
  await sleep(1000)
  await until(() => state.bots.filter(b => b.state === 'online').length === 3, 'bots to rejoin', 90)
  check(true, 'restart rejoins the bots')
  await call('stop')

  const exported = await call('export', { passwords: false })
  check(!exported.includes('password'), 'export leaves passwords out')
  await call('import', { json: exported })
  const reset = await call('reset')
  check(reset.client === 'main', 'reset restores defaults')
  const logFile = path.join(data, 'bot.log')
  check(fs.existsSync(logFile) && !/hunter2secret|x1y2z3/.test(fs.readFileSync(logFile, 'utf8')), 'log file has no passwords')

  await call('shutdown')
}

main().then(() => {
  console.log('engine check passed')
  setTimeout(() => process.exit(0), 500)
}).catch(e => {
  console.error(e.message)
  console.error(logs.slice(-60).map(l => l.level + ' ' + l.text).join('\n'))
  engine.kill()
  process.exit(1)
})
