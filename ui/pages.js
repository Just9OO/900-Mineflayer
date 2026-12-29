'use strict'
/* One object per page: build(root) once, update(state) on every change, show() when opened, log(entry). */

function online() { return !!App.state && App.state.conn.state === 'online' }
function isMulti() { return !!App.config && App.config.client === 'bots' }
function set(key, value) { return act('set', { key: key, value: value }).then(function (c) { if (c) { App.config = c; fire('config') } }) }
function words(text) { return String(text).split(/[\n,]/).map(function (x) { return x.trim() }).filter(Boolean) }

// a scrolling list of log lines that follows the newest entry unless the reader scrolled up
function stream(el, render, keep) {
  var follow = true
  el.addEventListener('scroll', function () { follow = el.scrollHeight - el.scrollTop - el.clientHeight < 30 })
  return {
    add: function (entry) {
      var line = render(entry)
      if (!line) return
      el.appendChild(line)
      while (el.childNodes.length > keep) el.removeChild(el.firstChild)
      if (follow) el.scrollTop = el.scrollHeight
    },
    reset: function (entries) {
      fill(el)
      var self = this
      follow = true
      entries.forEach(function (e) { self.add(e) })
    },
    follow: function (v) {
      follow = v
      if (v) el.scrollTop = el.scrollHeight
    },
    stick: function () { if (follow) el.scrollTop = el.scrollHeight }
  }
}
function chatLine(e) {
  if (e.level === 'debug') return null
  var el = h('div', { class: 'line ' + e.level })
  if (e.level === 'chat') { if (App.config && App.config.timestamps) el.appendChild(h('time', { text: clock(e.t) })) }
  else if (e.level !== 'output') el.appendChild(h('span', { class: 'tag ' + e.level, text: e.level }))
  return ansi(el, e.text)
}

// ---------- dashboard ----------
App.pages.dashboard = {
  title: 'Dashboard',
  build: function (root) {
    var self = this
    var f = this.f = {}
    var fact = function (key, label) {
      f[key] = h('b', { class: 'cut selectable', text: '—' })
      return h('div', { class: 'fact' }, h('small', { text: label }), f[key])
    }
    f.dot = h('i', { class: 'dot' })
    f.head = h('div', { class: 'hero-state', text: 'Offline' })
    f.activity = h('div', { class: 'muted', text: 'Not connected' })
    f.address = textInput('play.example.net:25565')
    f.name = textInput('Account name')
    f.count = h('input', { type: 'number', min: '1', max: '500' })
    f.version = h('select')
    f.nameField = field('Username', f.name)
    f.countField = field('Number of bots', f.count)
    f.start = button('Start', function () { self.start() }, 'primary grow', 'play')
    f.stop = button('Stop', function () { act('stop') }, 'danger grow', 'stop')
    f.restart = button('Restart', function () { act('restart') }, 'grow', 'restart')
    f.address.addEventListener('keydown', function (e) { if (e.key === 'Enter') self.start() })
    f.feed = h('div', { class: 'feed mono selectable' })
    this.feed = stream(f.feed, chatLine, 120)

    add(root, h('div', { class: 'cols' },
      h('div', { class: 'col' },
        card(null,
          h('div', { class: 'row hero' }, f.dot, f.head),
          f.activity,
          h('div', { class: 'facts' }, fact('server', 'Server'), fact('user', 'Username'), fact('uptime', 'Uptime'), fact('ping', 'Ping'),
            fact('health', 'Health / food'), fact('players', 'Players'), fact('ver', 'Game version'), fact('memory', 'Engine memory')),
          h('div', { class: 'row' }, f.start, f.restart, f.stop)),
        card('Connection',
          field('Server address', f.address), f.nameField, f.countField, field('Game version', f.version))),
      h('div', { class: 'col' }, card('Live activity', f.feed))))
  },
  start: function () {
    var f = this.f
    var address = f.address.value.trim()
    if (!address) { f.address.focus(); return toast('Enter the server address first', 'error') }
    var p = { address: address, version: f.version.value }
    if (isMulti()) p.count = parseInt(f.count.value, 10) || 1
    else p.username = f.name.value.trim()
    act('connect', p)
  },
  config: function () {
    var f = this.f
    var c = App.config
    f.nameField.classList.toggle('hidden', isMulti())
    f.countField.classList.toggle('hidden', !isMulti())
    setValue(f.name, c.username)
    setValue(f.count, c.bots.count)
    var list = [['auto', 'Automatic (detect from server)']]
    App.versions.forEach(function (family) { family[1].forEach(function (v) { list.push([v, v]) }) })
    if (!list.some(function (v) { return v[0] === c.version })) list.push([c.version, c.version])
    if (changed(f.version, list)) fill(f.version, list.map(function (o) { return h('option', { value: o[0], text: o[1] }) }))
    setValue(f.version, c.version)
    if (!f.address.value) f.address.value = App.state && App.state.address ? App.state.address : c.servers[0] || ''
  },
  update: function (s) {
    var f = this.f
    var c = s.conn
    var label = { online: 'Online', joining: 'Connecting…', reconnecting: 'Reconnecting…', offline: 'Offline' }[c.state]
    f.head.textContent = label + (c.wait ? ' (' + c.wait + 's)' : '')
    f.dot.className = 'dot ' + c.state
    f.activity.textContent = c.action ? s.activity + ' — ' + c.action : s.activity
    f.server.textContent = s.address || '—'
    f.user.textContent = s.username || '—'
    f.uptime.textContent = duration(c.uptime)
    f.ping.textContent = c.ping !== null && c.ping !== undefined ? c.ping + ' ms' : '—'
    f.health.textContent = c.hp !== null && c.hp !== undefined ? c.hp + ' / ' + c.food : '—'
    f.players.textContent = s.server ? s.server.players : '—'
    f.memory.textContent = Math.round(s.memory / 1048576) + ' MB'
    f.start.disabled = c.state !== 'offline' && !isMulti()
    f.stop.disabled = !s.wantsConnection && c.state === 'offline'
    f.restart.disabled = !s.address
    f.ver.textContent = c.version || '—'
  },
  log: function (e) { this.feed.add(e) },
  reset: function () { this.feed.reset(App.logs.slice(-120)) },
  show: function () { this.feed.stick() }
}

// ---------- console ----------
App.pages.console = {
  title: 'Console',
  fill: true,
  build: function (root) {
    var self = this
    var out = h('div', { class: 'term selectable' })
    this.out = stream(out, chatLine, 600)
    var input = this.input = textInput(window.innerWidth > 760 ? 'Message, /server command or .client command' : 'Message or command')
    this.history = []
    this.at = 0
    this.suggest = h('div', { class: 'suggest' })
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') self.send()
      else if (e.key === 'Tab') { e.preventDefault(); self.complete() }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        self.at = Math.max(0, Math.min(self.history.length, self.at + (e.key === 'ArrowUp' ? -1 : 1)))
        input.value = self.history[self.at] || ''
      }
    })
    input.addEventListener('input', function () { fill(self.suggest) })
    add(root, [out, this.suggest, h('div', { class: 'composer' },
      button('Commands', function () { self.palette() }, ''),
      h('div', { style: 'width:8px;flex:none' }),
      input,
      button('Tab', function () { self.complete() }, ''),
      h('div', { style: 'width:8px;flex:none' }),
      button('', function () { self.send() }, 'primary icon', 'send'))])
  },
  send: function () {
    var t = this.input.value.trim()
    if (!t) return
    // lines that carry a password are never kept in the history
    if (!/^(@\S+\s+)?[\/.](login|l|register|reg|password)(\s|$)/i.test(t)) this.history.push(t)
    if (this.history.length > 50) this.history.shift()
    this.at = this.history.length
    this.input.value = ''
    fill(this.suggest)
    this.out.follow(true)
    command(t)
  },
  complete: function () {
    var self = this
    var text = this.input.value
    call('complete', { before: text }).then(function (list) {
      var head = text.slice(0, text.lastIndexOf(' ') + 1)
      fill(self.suggest, list.slice(0, 20).map(function (m) {
        return button(m, function () { self.input.value = head + m + ' '; fill(self.suggest); self.input.focus() }, 'small')
      }))
      if (list.length === 1) { self.input.value = head + list[0] + ' '; fill(self.suggest) }
      self.input.focus()
    }, function () {})
  },
  palette: function () {
    var self = this
    call('hello').then(function (info) {
      var group = ''
      var rows = []
      var d
      info.commands.forEach(function (c) {
        if (c.group !== group) rows.push(h('h2', { text: (group = c.group), style: 'margin-top:12px' }))
        var prefix = c.slash && !isMulti() ? '/' : '.'
        rows.push(h('div', { class: 'item-row' }, h('div', { class: 'grow' }, h('b', { class: 'mono', text: prefix + c.name + ' ' + c.args }), h('div', { class: 'muted', text: c.desc })),
          button('Use', function () {
            d.close()
            self.input.value = prefix + c.name + (c.args ? ' ' : '')
            self.input.focus()
          }, 'small')))
      })
      d = dialog({ title: 'Commands', body: rows, actions: [['Close', '']] })
    })
  },
  log: function (e) { this.out.add(e) },
  reset: function () { this.out.reset(App.logs.slice(-600)) },
  show: function () { this.out.stick() }
}

// ---------- bots ----------
App.pages.bots = {
  title: 'Bots',
  build: function (root) {
    var f = this.f = {}
    f.single = button('One account', function () { set('client', 'main') }, 'grow')
    f.multi = button('Many bots', function () { set('client', 'bots') }, 'grow')
    f.prefix = textInput('Bot')
    f.delay = h('input', { type: 'number', min: '4', max: '60' })
    f.names = h('textarea', { placeholder: 'Your own account names, one per line' })
    f.password = textInput('Shared password (for /login)', 'password')
    f.keep = toggle('Remember this password', 'Stored as plain text in the app data folder', function () {})
    f.afk = toggle('Anti-AFK', 'One bot at a time looks around and jumps', function (v) { set('bots.afk', v) })
    f.onjoin = h('textarea', { placeholder: 'Commands every bot runs after joining, one per line' })
    f.all = textInput('Message or /command from every bot')
    f.list = h('div')
    f.listCard = card('Bot list', f.list)
    var send = function () { if (f.all.value.trim()) { command('.all ' + f.all.value.trim()); f.all.value = '' } }
    f.all.addEventListener('keydown', function (e) { if (e.key === 'Enter') send() })
    f.sendCard = card('Send from all bots', h('div', { class: 'row' }, h('div', { class: 'grow' }, f.all), button('Send', send, 'primary')))
    f.prefix.addEventListener('change', function () { set('bots.prefix', f.prefix.value.trim()) })
    f.delay.addEventListener('change', function () { set('bots.delay', parseInt(f.delay.value, 10)) })
    f.names.addEventListener('change', function () { set('bots.names', words(f.names.value)) })
    f.onjoin.addEventListener('change', function () { set('bots.onJoin', f.onjoin.value.split('\n').filter(Boolean)) })
    f.setupCard = card('Bot accounts',
      field('Name prefix (Bot1, Bot2 …)', f.prefix), field('Seconds between joins', f.delay), field('Saved names', f.names), field('On join', f.onjoin), f.afk,
      h('div', { style: 'height:10px' }), field('Password', f.password), f.keep,
      h('div', { style: 'height:10px' }),
      button('Set password', function () {
        if (!f.password.value) return
        act('botPassword', { password: f.password.value, keep: f.keep.classList.contains('on') }, 'Password set')
        f.password.value = ''
      }))
    add(root, h('div', { class: 'cols' },
      h('div', { class: 'col' }, card('Mode', h('div', { class: 'row' }, f.single, f.multi),
        h('p', { class: 'muted', style: 'margin-top:10px', text: 'Only one mode is connected at a time. Start the bots from the Dashboard. Only run bots where the server allows it.' })), f.listCard, f.sendCard),
      h('div', { class: 'col' }, f.setupCard)))
  },
  config: function () {
    var f = this.f
    var b = App.config.bots
    f.single.classList.toggle('on', !isMulti())
    f.multi.classList.toggle('on', isMulti())
    f.listCard.classList.toggle('hidden', !isMulti())
    f.sendCard.classList.toggle('hidden', !isMulti())
    f.setupCard.classList.toggle('hidden', !isMulti())
    setValue(f.prefix, b.prefix)
    setValue(f.delay, b.delay)
    setValue(f.names, b.names.join('\n'))
    setValue(f.onjoin, b.onJoin.join('\n'))
    f.afk.set(b.afk)
    f.password.placeholder = b.hasPassword ? 'A shared password is set' : 'Shared password (for /login)'
  },
  update: function (s) {
    var list = this.f.list
    var rows = s.bots.map(function (r) { return [r.name, r.state, r.hp, r.ping, r.wait, r.note, r.watched, r.hits] })
    if (!changed(list, rows)) return
    if (!s.bots.length) return fill(list, h('div', { class: 'empty', text: 'No bots running. Press Start on the Dashboard.' }))
    fill(list, s.bots.map(function (r) {
      var detail = r.state === 'online' ? 'health ' + r.hp + (r.ping !== null && r.ping !== undefined ? ' · ' + r.ping + ' ms' : '') : r.state === 'waiting' ? 'retry in ' + r.wait + 's' : r.note || r.state
      return h('div', { class: 'item-row' },
        h('i', { class: 'dot ' + r.state }),
        h('div', { class: 'grow' }, h('div', { class: 'cut' }, h('b', { text: r.name }), r.watched ? h('span', { class: 'muted', text: '  · watching' }) : null, r.hits ? '  ★' + r.hits : ''), h('div', { class: 'muted cut', text: detail })),
        button('Watch', function () { act('botAction', { name: r.name, action: 'watch' }) }, 'small'),
        button('Rejoin', function () { act('botAction', { name: r.name, action: 'rejoin' }) }, 'small'),
        button('Leave', function () { act('botAction', { name: r.name, action: 'leave' }) }, 'small danger'))
    }))
  }
}

// ---------- control ----------
App.pages.control = {
  title: 'Control',
  build: function (root) {
    var self = this
    var f = this.f = {}
    // press and hold: the engine releases the key by itself unless it is renewed
    var hold = function (dir, iconName, label) {
      var b = h('button', { type: 'button', class: 'btn', 'aria-label': dir }, iconName ? icon(iconName) : label)
      var timer = null
      var up = function () {
        if (!timer) return
        clearInterval(timer)
        timer = null
        b.classList.remove('held')
        call('control', { dir: dir, on: false }).catch(function () {})
      }
      var down = function (e) {
        e.preventDefault()
        if (timer) return
        b.classList.add('held')
        var press = function () { call('control', { dir: dir, on: true }).catch(function (err) { up(); toast(err.message, 'error') }) }
        press()
        timer = setInterval(press, 300)
      }
      b.addEventListener('mousedown', down)
      b.addEventListener('touchstart', down)
      ;['mouseup', 'mouseleave', 'touchend', 'touchcancel'].forEach(function (ev) { b.addEventListener(ev, up) })
      return b
    }
    var look = function (iconName, yaw, pitch) { return button('', function () { act('look', { yaw: yaw, pitch: pitch }) }, '', iconName) }
    var mode = function (dir, label) {
      var b = button(label, function () {
        var v = !b.classList.contains('on')
        b.classList.toggle('on', v)
        act('control', { dir: dir, on: v })
      })
      return b
    }
    var cmd = function (label, line, cls) { return button(label, function () { command(line) }, cls) }

    f.follow = textInput('Player name')
    f.farm = textInput('Mobs, e.g. zombie, skeleton (empty = hostile)')
    f.every = h('input', { type: 'number', min: '2', max: '3600', value: '30' })
    f.everyLine = textInput('Command to repeat, e.g. .use')
    f.eat = toggle('Auto eat', 'Eat from the inventory when hungry', function (v) { command('.eat ' + (v ? 'on' : 'off')) })
    f.rules = h('div', { class: 'muted' })
    var needName = function (fn) { return function () { var n = f.follow.value.trim(); if (n) fn(n); else toast('Enter a player name', 'error') } }

    f.schematic = h('select')
    f.x = h('input', { type: 'number', placeholder: 'X' })
    f.y = h('input', { type: 'number', placeholder: 'Y' })
    f.z = h('input', { type: 'number', placeholder: 'Z' })
    f.rotate = select([['0', 'No rotation'], ['90', 'Rotate 90°'], ['180', 'Rotate 180°'], ['270', 'Rotate 270°']])
    f.bar = h('i')
    f.build = h('div', { class: 'muted', text: 'No schematic placed.' })
    var place = function (where) {
      command('.build rotate ' + f.rotate.value)
      command('.build ' + where)
    }

    add(root, h('div', { class: 'cols' },
      h('div', { class: 'col' },
        card('Movement',
          h('div', { class: 'pads' },
            h('div', { class: 'pad' }, h('div', { class: 'pad-name', text: 'Move' }), h('div', { class: 'row' }, hold('forward', 'up')), h('div', { class: 'row' }, hold('left', 'left'), hold('back', 'down'), hold('right', 'right'))),
            h('div', { class: 'pad' }, h('div', { class: 'pad-name', text: 'Look' }), h('div', { class: 'row' }, look('up', 0, 15)), h('div', { class: 'row' }, look('turnl', 45, 0), look('down', 0, -15), look('turnr', -45, 0)))),
          h('div', { class: 'row wrap', style: 'margin-top:6px' }, hold('jump', null, 'Jump'), mode('sneak', 'Sneak'), mode('sprint', 'Sprint'),
            button('Attack', function () { act('attack') }), button('Use item', function () { command('.use') }), button('Interact', function () { act('interact') }))),
        card('Quick actions', h('div', { class: 'row wrap' }, cmd('Bot check', '.bot-check'), cmd('Turn around', '.around'), cmd('Come to me', '.come'), cmd('Stop moving', '.stop', 'danger'), cmd('Report', '.report'))),
        card('Automation',
          field('Player', f.follow),
          h('div', { class: 'row wrap' },
            button('Follow', needName(function (n) { command('.follow ' + n) })),
            button('Guard', needName(function (n) { command('.guard ' + n) })),
            button('Walk to', needName(function (n) { command('.come ' + n) }))),
          h('div', { style: 'height:12px' }),
          field('Mob farm (players are never hit)', f.farm),
          h('div', { class: 'row wrap' },
            button('Start farming', function () { command('.farm ' + (f.farm.value.trim() || 'hostile')) }, 'primary'),
            cmd('Stop farming', '.farm off'), cmd('List mobs', '.mobs')),
          h('div', { style: 'height:12px' }),
          h('div', { class: 'row' }, h('div', { style: 'width:80px' }, field('Seconds', f.every)), h('div', { class: 'grow' }, field('Repeat', f.everyLine))),
          h('div', { class: 'row wrap' },
            button('Add repeat', function () { if (f.everyLine.value.trim()) command('.every ' + f.every.value + ' ' + f.everyLine.value.trim()) }),
            cmd('Stop all automation', '.auto off', 'danger')),
          f.eat, f.rules)),
      h('div', { class: 'col' },
        card('Auto build',
          field('Schematic (.litematic)', f.schematic),
          h('div', { class: 'row wrap' },
            button('Import file', function () {
              Host.openFile('schematic', function (name, data) {
                act('importSchematic', { name: name, base64: data }, 'Schematic added').then(function () { self.files() })
              })
            }),
            button('Load', function () { if (f.schematic.value) command('.build load ' + f.schematic.value.replace(/\.litematic$/i, '')) }, 'primary')),
          h('div', { style: 'height:12px' }),
          field('Rotation', f.rotate),
          h('div', { class: 'row' }, f.x, f.y, f.z),
          h('div', { class: 'row wrap', style: 'margin-top:8px' },
            button('Place at X Y Z', function () {
              if (f.x.value === '' || f.y.value === '' || f.z.value === '') return toast('Enter X, Y and Z', 'error')
              place('at ' + parseInt(f.x.value, 10) + ' ' + parseInt(f.y.value, 10) + ' ' + parseInt(f.z.value, 10))
            }),
            button('Place here', function () { place('here') })),
          h('div', { style: 'height:12px' }),
          h('div', { class: 'row wrap' }, cmd('Scan chests', '.chest scan'), cmd('List chests', '.chest list'), cmd('Forget chests', '.chest clear'), cmd('Materials', '.build materials')),
          h('div', { style: 'height:12px' }),
          h('div', { class: 'row wrap' }, cmd('Start building', '.build start', 'primary'), cmd('Pause', '.build stop'), cmd('Status', '.build status')),
          h('div', { class: 'progress' }, f.bar), f.build,
          h('p', { class: 'muted', style: 'margin-top:8px', text: 'Results of these buttons appear in the Console.' })))))
  },
  files: function () {
    var el = this.f.schematic
    call('schematics').then(function (list) {
      fill(el, list.length ? list.map(function (n) { return h('option', { value: n, text: n }) }) : h('option', { value: '', text: 'No schematics yet — import one' }))
    }, function () {})
  },
  show: function () { this.files() },
  update: function (s) {
    var f = this.f
    var b = s.build
    f.bar.style.width = (b.total ? Math.round(100 * b.placed / b.total) : 0) + '%'
    f.build.textContent = b.total ? b.placed + ' of ' + b.total + ' blocks placed' + (b.running ? ', building' : '') + (b.missing.length ? '. Missing: ' + b.missing.join(', ') : '') : 'No schematic placed.'
    f.rules.textContent = s.auto.join(' | ')
    f.eat.set(s.auto.join(' ').indexOf('auto-eat') >= 0)
  }
}

// ---------- inventory and windows ----------
function shortName(name) {
  var w = String(name).split('_')
  return w.length === 1 ? w[0].slice(0, 6) : w[0].slice(0, 5) + ' ' + w[w.length - 1].slice(0, 5)
}
function range(a, b) { var out = []; for (var i = a; i < b; i++) out.push(i); return out }

App.pages.items = {
  title: 'Items',
  build: function (root) {
    this.sel = null // { window: bool, i }
    this.grid = h('div')
    this.detail = h('div')
    add(root, h('div', { class: 'cols' }, h('div', { class: 'col' }, card(null, this.grid)), h('div', { class: 'col' }, card('Selected', this.detail))))
  },
  refresh: function () {
    var self = this
    call('items').then(function (d) { self.data = d; self.render() }, function () {})
  },
  show: function () {
    var self = this
    this.refresh()
    this.timer = setInterval(function () { self.refresh() }, 800)
  },
  hide: function () { clearInterval(this.timer) },
  render: function () {
    var self = this
    var d = this.data
    if (!changed(this.grid, [d, this.sel])) return
    if (!d) {
      fill(this.detail)
      return fill(this.grid, h('div', { class: 'empty', text: 'Connect and join the world to see the inventory.' }))
    }
    var slots = function (title, list, indexes, win) {
      return [h('h2', { text: title }), h('div', { class: 'slots' }, indexes.map(function (i) {
        var it = list[i]
        var sel = self.sel && self.sel.window === win && self.sel.i === i
        return h('div', { class: 'slot' }, h('button', {
          type: 'button',
          class: (it ? 'full ' : '') + (sel ? 'sel ' : '') + (!win && i === d.held ? 'held' : ''),
          title: it ? it.custom || it.label : 'Empty slot ' + i,
          onclick: function () { self.sel = { window: win, i: i }; self.render() }
        }, it ? shortName(it.custom || it.name) : '', it && it.count > 1 ? h('em', { text: it.count }) : null))
      }))]
    }
    var parts = []
    var w = d.window
    if (w) {
      parts.push(slots(w.title + ' (' + w.end + ' slots)', w.slots, range(0, w.end), true))
      if (w.size > w.end) parts.push(slots('Your inventory', w.slots, range(w.end, w.size), true))
      if (w.cursor) parts.push(h('p', { class: 'muted', text: 'On cursor: ' + (w.cursor.custom || w.cursor.label) }))
      parts.push(h('div', { class: 'row wrap' },
        button('Confirm', function () { act('windowAction', { action: 'confirm' }).then(function (m) { if (m) toast(m); self.refresh() }) }, 'primary'),
        button('Close window', function () { self.sel = null; act('windowAction', { action: 'close' }).then(function () { self.refresh() }) }, 'danger')))
    } else {
      parts.push(slots('Armour and off-hand', d.inventory, d.size > 45 ? [5, 6, 7, 8, 45] : [5, 6, 7, 8], false))
      parts.push(slots('Inventory', d.inventory, range(9, 36), false))
      parts.push(slots('Hotbar', d.inventory, range(36, 45), false))
    }
    fill(this.grid, parts)
    this.details()
  },
  details: function () {
    var self = this
    var d = this.data
    var s = this.sel
    if (!s || !d || (s.window && !d.window)) return fill(this.detail, h('div', { class: 'empty', text: 'Tap a slot.' }))
    var it = s.window ? d.window.slots[s.i] : d.inventory[s.i]
    var go = function (method, params) { return function () { act(method, params).then(function (m) { if (m) toast(m); self.refresh() }) } }
    var actions = s.window
      ? [button('Left click', go('windowClick', { slot: s.i }), 'primary'), button('Right click', go('windowClick', { slot: s.i, button: 1 })), button('Shift click', go('windowClick', { slot: s.i, mode: 1 }))]
      : [button('Hold', go('itemAction', { slot: s.i, action: 'hold' }), 'primary'), button('Use', go('itemAction', { slot: s.i, action: 'use' })), button('Drop', go('itemAction', { slot: s.i, action: 'drop' }), 'danger')]
    fill(this.detail,
      h('div', { class: 'selectable' },
        h('h3', { text: it ? (it.custom || it.label) + (it.count > 1 ? ' × ' + it.count : '') : 'Empty slot' }),
        h('p', { class: 'muted', text: 'Slot ' + s.i + (it ? ' · ' + it.name : '') }),
        it ? it.lore.map(function (l) { return h('p', { text: l }) }) : null),
      h('div', { class: 'row wrap', style: 'margin-top:12px' }, actions))
  }
}

// ---------- world ----------
App.pages.world = {
  title: 'World',
  build: function (root) {
    var f = this.f = { players: h('div'), board: h('div', { class: 'mono selectable' }), near: h('div'), links: h('div'), tab: h('div', { class: 'mono selectable' }) }
    add(root, h('div', { class: 'cols' },
      h('div', { class: 'col' }, card('Players', f.tab, f.players), card('Clickable chat messages', f.links)),
      h('div', { class: 'col' }, card('Scoreboard', f.board), card('Nearby', f.near))))
  },
  refresh: function () {
    var self = this
    call('world').then(function (d) { self.render(d) }, function () {})
  },
  show: function () {
    var self = this
    this.refresh()
    this.timer = setInterval(function () { self.refresh() }, 2000)
  },
  hide: function () { clearInterval(this.timer) },
  render: function (d) {
    var f = this.f
    var empty = function (t) { return h('div', { class: 'empty', text: t }) }
    if (!d) {
      f.players._key = f.links._key = f.board._key = f.near._key = f.tab._key = null
      fill(f.tab); fill(f.board); fill(f.near); fill(f.links)
      return fill(f.players, empty('Not connected.'))
    }
    if (changed(f.tab, [d.header, d.footer])) {
      fill(f.tab)
      ;[d.header, d.footer].forEach(function (t) { if (t && t.replace(/\x1b\[[0-9;]*m/g, '').trim()) f.tab.appendChild(ansi(h('div', { class: 'line', style: 'background:var(--term);color:var(--term-text);padding:6px 8px;border-radius:6px;margin-bottom:6px' }), t)) })
    }
    if (changed(f.players, d.players)) {
      fill(f.players, h('p', { class: 'muted', text: d.players.length + (d.players.length === 1 ? ' player' : ' players') }), d.players.map(function (p) {
        return h('div', { class: 'item-row' }, h('div', { class: 'grow cut' }, ansi(h('span', { class: 'mc-name selectable' }), p.shown)),
          h('span', { class: 'muted', text: p.ping !== null && p.ping !== undefined ? p.ping + ' ms' : '' }),
          button('Follow', function () { command('.follow ' + p.name) }, 'small'))
      }))
    }
    if (changed(f.board, d.board)) {
      fill(f.board)
      if (!d.board) add(f.board, empty('The server is not showing a sidebar.'))
      else add(f.board, [h('b', { text: d.board.title }), d.board.lines.map(function (l) { return ansi(h('div', { class: 'line', style: 'background:var(--term);color:var(--term-text);padding:0 8px' }), l) })])
    }
    if (changed(f.near, [d.nearby, d.mobs])) {
      var near = d.nearby.map(function (e) { return h('div', { class: 'item-row' }, h('div', { class: 'grow cut', text: e.name }), h('span', { class: 'muted', text: e.dist + ' m' })) })
      fill(f.near, near.length ? near : empty('Nothing within 40 blocks.'))
    }
    if (changed(f.links, d.links)) {
      fill(f.links, d.links.length ? d.links.map(function (l) {
        return h('div', { class: 'item-row' }, h('div', { class: 'grow' }, h('b', { text: l.label || l.cmd }), h('div', { class: 'muted cut mono', text: l.cmd })),
          button('Press', function () { command(l.cmd) }, 'small primary'))
      }) : empty('None yet. Messages like “click to accept” appear here.'))
    }
  }
}

// ---------- logs ----------
var LEVELS = ['info', 'ok', 'warn', 'error', 'chat', 'output', 'debug']
App.pages.logs = {
  title: 'Logs',
  fill: true,
  build: function (root) {
    var self = this
    this.levels = { info: true, ok: true, warn: true, error: true, chat: true, output: true, debug: false }
    this.query = ''
    var out = h('div', { class: 'logs selectable' })
    this.out = stream(out, function (e) { return self.line(e) }, 1200)
    var search = textInput('Search logs', 'search')
    search.addEventListener('input', function () { self.query = search.value.toLowerCase(); self.reset() })
    var auto = h('button', { type: 'button', class: 'chip on', text: 'Auto-scroll' })
    auto.addEventListener('click', function () { auto.classList.toggle('on'); self.auto = auto.classList.contains('on'); self.out.follow(self.auto) })
    this.auto = true
    var chips = LEVELS.map(function (level) {
      var b = h('button', { type: 'button', class: 'chip' + (self.levels[level] ? ' on' : ''), text: level })
      b.addEventListener('click', function () {
        self.levels[level] = !self.levels[level]
        b.classList.toggle('on', self.levels[level])
        self.reset()
      })
      return b
    })
    add(root, [
      h('div', { class: 'toolbar' }, search,
        button('Copy', function () { Host.copy(self.text()) }, 'small', 'copy'),
        button('Export', function () { Host.saveFile('900-mineflayer-log.txt', self.text()) }, 'small', 'save'),
        button('Clear', function () { confirmDialog('Clear logs?', 'This removes the log view and the log file.', 'Clear', function () { act('clearLogs') }) }, 'small danger', 'trash')),
      h('div', { class: 'toolbar' }, chips, auto),
      out])
  },
  matches: function (e) { return this.levels[e.level] && (!this.query || plain(e.text).toLowerCase().indexOf(this.query) >= 0) },
  line: function (e) {
    if (!this.matches(e)) return null
    return ansi(h('div', { class: 'line ' + e.level }, h('time', { text: clock(e.t) }), h('span', { class: 'tag ' + e.level, text: e.level })), e.text)
  },
  text: function () {
    var self = this
    return App.logs.filter(function (e) { return self.matches(e) }).map(function (e) {
      return new Date(e.t).toISOString() + ' ' + e.level.toUpperCase() + ' ' + plain(e.text)
    }).join('\n')
  },
  log: function (e) {
    this.out.add(e)
    if (!this.auto) this.out.follow(false)
  },
  reset: function () { this.out.reset(App.logs) },
  show: function () { if (this.auto) this.out.stick() }
}

// ---------- settings ----------
App.pages.settings = {
  title: 'Settings',
  build: function (root) {
    var self = this
    var f = this.f = { toggles: {}, selects: {}, areas: {} }
    var tog = function (key, title, hint) { return (f.toggles[key] = toggle(title, hint, function (v) { set(key, v) })) }
    var sel = function (key, label, options, number) {
      var s = f.selects[key] = select(options)
      s.addEventListener('change', function () { set(key, number ? Number(s.value) : s.value) })
      return field(label, s)
    }
    var area = function (key, label, placeholder) {
      var a = f.areas[key] = h('textarea', { placeholder: placeholder })
      a.addEventListener('change', function () { set(key, a.value.split('\n').map(function (x) { return x.trim() }).filter(Boolean)) })
      return field(label, a)
    }
    f.theme = select([['dark', 'Dark'], ['light', 'Light'], ['system', 'Follow the system']])
    f.theme.addEventListener('change', function () { set('app', { theme: f.theme.value }) })
    f.notify = toggle('Notifications', 'Watch words, mentions and lost connections', function (v) { set('app', { notifications: v }); Host.appSetting('notifications', v) })
    f.extra = App.platform === 'android'
      ? toggle('Keep running reliably', 'Keeps the CPU and Wi-Fi awake while connected. Uses more battery.', function (v) { set('app', { wakeLock: v }); Host.appSetting('wakeLock', v) })
      : toggle('Keep running in the tray', 'Closing the window leaves the bots connected', function (v) { set('app', { tray: v }); Host.appSetting('tray', v) })
    f.hit = h('input', { type: 'number', min: '0', max: '5000' })
    f.hit.addEventListener('change', function () { set('hitMs', parseInt(f.hit.value, 10) || 0) })
    f.withPasswords = toggle('Include passwords in the export', 'Saved as plain text — keep that file private', function () {})
    f.about = h('p', { class: 'muted selectable' })
    f.account = h('div')
    f.updates = h('div')
    on('update-available', function (m) { App.update = { version: m.version, notes: m.notes }; self.renderUpdates() })

    add(root, h('div', { class: 'cols' },
      h('div', { class: 'col' },
        card('Application', field('Theme', f.theme), f.notify, f.extra,
          App.platform === 'android' ? h('div', { style: 'margin-top:10px' }, button('Battery settings', function () { Host.appSetting('battery', 'open') })) : null),
        card('Connection',
          sel('viewDistance', 'View distance', [['min', 'Minimum (2 chunks)'], ['tiny', 'Tiny'], ['short', 'Short'], ['normal', 'Normal'], ['far', 'Far']]),
          sel('engine', 'Movement engine', [['auto', 'Automatic'], ['sim', 'Built-in'], ['mineflayer', 'Mineflayer physics']]),
          sel('resourcePacks', 'Server resource packs', [['accept', 'Accept'], ['deny', 'Decline']]),
          tog('autoRespawn', 'Respawn automatically')),
        card('Reconnection',
          tog('autoReconnect', 'Reconnect automatically', 'Waits longer after each failed attempt'),
          sel('maxRetries', 'Give up after', [['0', 'Never'], ['5', '5 attempts'], ['10', '10 attempts'], ['25', '25 attempts'], ['50', '50 attempts']], true),
          area('onJoin', 'Commands to run after joining (one account)', '/survival')),
        card('Saved passwords',
          h('p', { class: 'muted', style: 'margin-bottom:10px', text: 'Servers with a login plugin ask for a password; you can save it when asked.' }),
          button('Forget all passwords', function () { confirmDialog('Forget passwords?', 'Saved account and bot passwords are deleted.', 'Forget', function () { act('forgetPasswords', {}, 'Passwords deleted') }) }, 'danger'))),
      h('div', { class: 'col' },
        card('Chat and logs',
          tog('showChat', 'Show server chat'), tog('timestamps', 'Timestamps on chat'), tog('mention', 'Highlight my name'), tog('bell', 'Alert me when mentioned'),
          tog('titles', 'Log on-screen titles'), tog('guiView', 'Open server windows automatically'), tog('glyphs', 'Show resource-pack glyphs'), tog('protocolErrors', 'Show packet decode errors'),
          h('div', { style: 'height:10px' }),
          area('notify', 'Watch words (one per line)', 'key'),
          area('ignore', 'Hide chat containing', 'advertisement'),
          field('Milliseconds between farm hits (0 = by weapon)', f.hit)),
        card('Account', f.account,
          h('p', { class: 'muted', style: 'margin-top:10px', text: 'Signing in keeps your servers, bots and settings the same across Windows and Android.' })),
        card('Updates', f.updates),
        card('Data',
          f.withPasswords,
          h('div', { class: 'row wrap', style: 'margin-top:10px' },
            button('Export settings', function () { act('export', { passwords: f.withPasswords.classList.contains('on') }).then(function (json) { if (json) Host.saveFile('900-mineflayer-config.json', json) }) }),
            button('Import settings', function () {
              Host.openFile('config', function (name, text) { act('import', { json: text }, 'Settings imported').then(function (c) { if (c) { App.config = c; self.loaded = false; fire('config') } }) })
            }),
            button('Reset everything', function () {
              confirmDialog('Reset all settings?', 'Accounts, servers, passwords and preferences are deleted.', 'Reset', function () { act('reset', {}, 'Settings reset').then(function (c) { if (c) { App.config = c; fire('config') } }) })
            }, 'danger'))),
        card('About', f.about))))
  },
  config: function () {
    var f = this.f
    var c = App.config
    var app = c.app || {}
    Object.keys(f.toggles).forEach(function (k) { f.toggles[k].set(c[k]) })
    Object.keys(f.selects).forEach(function (k) { setValue(f.selects[k], c[k]) })
    Object.keys(f.areas).forEach(function (k) { setValue(f.areas[k], (c[k] || []).join('\n')) })
    setValue(f.hit, c.hitMs)
    setValue(f.theme, app.theme || 'dark')
    f.notify.set(app.notifications !== false)
    f.extra.set(App.platform === 'android' ? app.wakeLock !== false : app.tray === true)
    f.about.textContent = '900 Mineflayer ' + (App.info.version || '') + ' · Node ' + (App.info.node || '') + ' · offline-mode (cracked) accounts'
    this.renderAccount()
    this.renderUpdates()
  },
  renderAccount: function () {
    var a = App.info.account || { signedIn: false }
    fill(this.f.account, a.signedIn
      ? [h('p', { text: 'Signed in as ' + a.email }),
        h('div', { class: 'row wrap', style: 'margin-top:10px' },
          button('Sync now', function () { act('cloudSync', {}, 'Synced').then(function (r) { if (r) { App.info.account = r; App.config = r.config; fire('config') } }) }),
          button('Sign out', function () { act('cloudSignOut', {}).then(function (r) { App.info.account = r; fire('config') }) }, 'danger'))]
      : button('Sign in with Google', function () {
        act('cloudSignIn', {}).then(function (r) {
          if (!r) return
          App.info.account = r
          App.config = r.config
          fire('config')
          toast('Signed in as ' + r.email)
        })
        toast('Continue in the browser that just opened')
      }))
  },
  renderUpdates: function () {
    var u = App.update
    fill(this.f.updates, u
      ? [h('p', { text: 'Version ' + u.version + ' is available.' }),
        h('div', { style: 'margin-top:10px' }, button('Download and install', function () {
          act('updateInstall', {}, 'Downloading the update…')
        }))]
      : [h('p', { class: 'muted', text: '900 Mineflayer ' + (App.info.version || '') + ' — up to date.' }),
        App.platform === 'android' ? h('div', { style: 'margin-top:10px' }, button('Check for updates', function () {
          act('updateCheck', {}).then(function (r) {
            if (r && r.available) { App.update = { version: r.version, notes: r.notes }; App.pages.settings.renderUpdates() }
            else toast('You already have the latest version')
          })
        })) : h('p', { class: 'muted', text: 'Windows installs updates automatically.' })]
    )
  }
}
