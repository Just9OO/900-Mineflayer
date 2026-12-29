'use strict'
// Electron shell: one window, plus the bot engine in its own utility process.

const { app, BrowserWindow, Menu, Tray, Notification, ipcMain, dialog, clipboard, utilityProcess, nativeTheme, nativeImage, shell } = require('electron')
const { autoUpdater } = require('electron-updater')
const fs = require('fs')
const path = require('path')

if (process.env.MCBOT_USERDATA) app.setPath('userData', path.resolve(process.env.MCBOT_USERDATA))
app.setAppUserModelId('com.just900.mineflayer')

let win = null
let tray = null
let engine = null
let quitting = false
let keepInTray = false
let notifications = true
let restarts = []

const toWindow = msg => {
  if (win && !win.isDestroyed()) win.webContents.send('engine', msg)
}

function notify(title, body) {
  if (!notifications || !Notification.isSupported() || (win && win.isFocused())) return
  new Notification({ title, body, icon: path.join(__dirname, 'build', 'icon.png') }).show()
}

function startEngine() {
  const data = app.getPath('userData')
  fs.mkdirSync(data, { recursive: true })
  engine = utilityProcess.fork(path.join(__dirname, 'src', 'bridge', 'server.js'), [], {
    env: { ...process.env, MCBOT_APP: '1', MCBOT_DATA: data, MCBOT_PLATFORM: 'windows' },
    stdio: 'pipe',
    serviceName: '900 Mineflayer engine',
  })
  engine.stdout.on('data', d => process.stdout.write(d))
  engine.stderr.on('data', d => process.stderr.write(d))
  engine.on('message', msg => {
    if (msg.ev === 'notify') notify(msg.title, msg.body)
    if (msg.ev === 'status' && msg.dropped) notify('900 Mineflayer', `Lost connection to ${msg.host}`)
    if (msg.ev === 'open') return shell.openExternal(msg.url) // a sign-in page; never opened inside the app's own window
    toWindow(msg)
  })
  engine.on('exit', code => {
    engine = null
    if (quitting) return
    console.error(`engine exited with code ${code}`)
    toWindow({ ev: 'down' })
    const now = Date.now()
    restarts = restarts.filter(t => now - t < 60000)
    if (restarts.length >= 3) {
      if (process.env.MCBOT_SMOKE) return app.exit(1) // nobody is there to close a dialog
      return dialog.showMessageBox({ type: 'error', title: '900 Mineflayer', message: 'The bot engine keeps stopping. Restart the app; if it happens again, check bot.log in the app data folder.' })
    }
    restarts.push(now)
    setTimeout(startEngine, 1000)
  })
}

function showWindow() {
  if (!win) return createWindow()
  win.show()
  win.focus()
}

function createTray() {
  if (tray) return
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 16, height: 16 }))
  tray.setToolTip('900 Mineflayer')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open', click: showWindow },
    { label: 'Disconnect all', click: () => engine && engine.postMessage({ method: 'stop' }) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]))
  tray.on('click', showWindow)
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 420,
    minHeight: 560,
    backgroundColor: '#0c0d10',
    title: '900 Mineflayer',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  })
  win.loadFile(path.join(__dirname, 'ui', 'index.html'))
  // the page shows server text; it must never navigate or open windows
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.on('close', e => {
    if (!quitting && keepInTray) {
      e.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => { win = null })
}

ipcMain.on('engine', (e, msg) => { if (engine) engine.postMessage(msg) })
ipcMain.on('copy', (e, text) => clipboard.writeText(text))
ipcMain.on('appSetting', (e, key, value) => {
  if (key === 'tray') {
    keepInTray = !!value
    if (keepInTray) createTray()
    else if (tray) { tray.destroy(); tray = null }
  } else if (key === 'notifications') notifications = !!value
  else if (key === 'theme') nativeTheme.themeSource = value === 'light' ? 'light' : 'dark'
})
ipcMain.handle('saveFile', async (e, name, text) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), path.basename(String(name))) })
  if (r.canceled || !r.filePath) return false
  await fs.promises.writeFile(r.filePath, String(text), 'utf8')
  return true
})
ipcMain.handle('openFile', async (e, kind) => {
  const schematic = kind === 'schematic'
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [schematic ? { name: 'Litematica schematic', extensions: ['litematic'] } : { name: 'Configuration', extensions: ['json'] }],
  })
  if (r.canceled || !r.filePaths[0]) return null
  const file = r.filePaths[0]
  if ((await fs.promises.stat(file)).size > 16 * 1024 * 1024) return null
  const bytes = await fs.promises.readFile(file)
  return { name: path.basename(file), content: bytes.toString(schematic ? 'base64' : 'utf8') }
})

// ---------- automated check used by the build (MCBOT_SMOKE=host:port) ----------
// Connects the real app to a real server, walks through every page and saves screenshots.
async function smoke(address) {
  const shots = path.resolve(process.env.MCBOT_SHOTS || 'shots')
  fs.mkdirSync(shots, { recursive: true })
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const run = code => win.webContents.executeJavaScript(code)
  const until = async (code, what, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
      if (await run(code)) return
      await wait(500)
    }
    throw new Error('timed out waiting for ' + what)
  }
  const shot = async name => {
    await wait(1800)
    fs.writeFileSync(path.join(shots, name + '.png'), (await win.webContents.capturePage()).toPNG())
  }
  try {
    win.setContentSize(1180, 760)
    await until('!!(window.App && App.config)', 'the engine', 60)
    await run(`call('connect', { address: ${JSON.stringify(address)}, username: 'Just900', version: 'auto' })`)
    await until("App.state.conn.state === 'online'", 'the bot to join', 120)
    await run("call('line', { text: 'Hello from 900 Mineflayer' })")
    await wait(3000)
    for (const page of ['dashboard', 'console', 'control', 'items', 'world', 'logs', 'bots', 'settings']) {
      await run(`App.show('${page}')`)
      await shot(page)
    }
    await run("App.show('dashboard'); call('set', { key: 'app', value: { theme: 'light' } }).then(function (c) { App.config = c; fire('config') })")
    await shot('dashboard-light')
    await run("call('stop')")
    await until("App.state.conn.state === 'offline'", 'the bot to leave', 30)
    fs.writeFileSync(path.join(shots, 'result.txt'), 'ok\n')
    app.exit(0)
  } catch (e) {
    fs.writeFileSync(path.join(shots, 'result.txt'), 'failed: ' + e.message + '\n' + await run('JSON.stringify(App.logs.slice(-40))').catch(() => ''))
    app.exit(1)
  }
}

autoUpdater.autoDownload = true
autoUpdater.autoInstallOnAppQuit = true
autoUpdater.on('update-downloaded', () => {
  notify('900 Mineflayer', 'An update was downloaded. It will be installed next time the app closes.')
})
autoUpdater.on('error', () => {}) // offline, or no release published yet: fine, just keep running this version

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', showWindow)
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    startEngine()
    createWindow()
    if (process.env.MCBOT_SMOKE) smoke(process.env.MCBOT_SMOKE)
    else {
      autoUpdater.checkForUpdates().catch(() => {})
      setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 6 * 60 * 60 * 1000)
    }
  })
}
app.on('before-quit', () => {
  quitting = true
  if (engine) engine.postMessage({ method: 'shutdown' })
})
app.on('window-all-closed', () => app.quit())
