'use strict'
/* Builds the shell, connects to the engine and routes its events to the pages. */

;(function () {
  var ORDER = ['dashboard', 'console', 'bots', 'control', 'items', 'world', 'logs', 'settings']
  var PRIMARY = 4 // pages shown directly in the phone's bottom bar; the rest are under "More"
  var nav = document.getElementById('nav')
  var pages = document.getElementById('pages')
  var gate = document.getElementById('gate')
  var navButtons = {}
  var ready = false

  // A signed-in account is required before the app can be used, so settings (and the servers, bots and
  // passwords tied to them) always follow the person to their other device. This overlay sits on top of
  // everything else until App.info.account.signedIn is true, and is rebuilt after every sign in/out so
  // it reflects the current state even if the person signs out from the Settings page. Email+password is
  // the default path (fully in-app, no browser); "Continue with Google" stays as an alternative for
  // people who'd rather use that — it still needs the system browser, since Google blocks its own
  // sign-in page from being embedded inside another app.
  var gateMode = 'signup'
  function afterSignedIn(r, msg) {
    if (!r) return
    App.info.account = r
    App.config = r.config
    fire('config')
    renderGate()
    toast(msg)
  }
  function signInGoogle() {
    toast('Continue in the browser that just opened')
    act('cloudSignIn', {}).then(function (r) { afterSignedIn(r, 'Signed in as ' + r.email) })
  }
  function submitPassword(email, password) {
    if (!email || !password) return toast('Enter an email and a password', 'error')
    var method = gateMode === 'signup' ? 'cloudSignUp' : 'cloudSignInEmail'
    act(method, { email: email, password: password }).then(function (r) {
      afterSignedIn(r, gateMode === 'signup' ? 'Account created' : 'Signed in as ' + r.email)
    })
  }
  function renderGate() {
    var signedIn = !!(App.info && App.info.account && App.info.account.signedIn)
    gate.classList.toggle('hidden', signedIn)
    if (signedIn) return
    var isSignup = gateMode === 'signup'
    var email = h('input', { type: 'email', placeholder: 'Email', autocomplete: 'email' })
    var password = h('input', { type: 'password', placeholder: 'Password', autocomplete: isSignup ? 'new-password' : 'current-password' })
    var submit = function () { submitPassword(email.value.trim(), password.value) }
    password.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit() })
    fill(gate, h('div', { class: 'box' },
      h('div', { class: 'mark' }, h('span', { text: '900' })),
      h('h2', { text: isSignup ? 'Create an account' : 'Sign in' }),
      h('p', { text: 'An account keeps your servers, bots and settings the same across Windows and Android.' }),
      h('div', { class: 'field' }, email),
      h('div', { class: 'field' }, password),
      button(isSignup ? 'Sign up' : 'Sign in', submit, 'primary'),
      h('div', { style: 'margin-top:12px' }, button(isSignup ? 'Already have an account? Sign in' : "Don't have an account? Sign up", function () {
        gateMode = isSignup ? 'signin' : 'signup'
        renderGate()
      }, 'link')),
      h('p', { class: 'muted or', text: 'or' }),
      button('Continue with Google', signInGoogle)))
  }

  function navButton(id, label, iconName, onclick, cls) {
    return h('button', { type: 'button', class: 'nav-btn ' + cls, 'data-page': id, onclick: onclick }, icon(iconName), h('span', { text: label }))
  }

  App.show = function (id) {
    var page = App.pages[id]
    if (!page) return
    var before = App.pages[App.current]
    if (before.hide && before.shown) before.hide()
    before.shown = false
    before.root.classList.remove('on')
    navButtons[App.current].classList.remove('on')
    App.current = id
    page.root.classList.add('on')
    navButtons[id].classList.add('on')
    more.classList.toggle('on', ORDER.indexOf(id) >= PRIMARY)
    document.getElementById('title').textContent = page.title
    page.shown = true
    if (ready && page.show) page.show()
  }

  function moreMenu() {
    var d
    d = dialog({
      title: 'More',
      body: ORDER.slice(PRIMARY).map(function (id) {
        return h('div', { class: 'item-row' }, button(App.pages[id].title, function () { d.close(); App.show(id) }, 'grow', id))
      }),
      actions: [['Close', '']]
    })
  }

  ORDER.forEach(function (id, i) {
    var page = App.pages[id]
    page.root = h('div', { class: 'page' + (page.fill ? ' fill' : '') })
    pages.appendChild(page.root)
    page.build(page.root)
    navButtons[id] = navButton(id, page.title, id, function () { App.show(id) }, i >= PRIMARY ? 'extra' : '')
    nav.appendChild(navButtons[id])
  })
  var more = navButton('more', 'More', 'more', moreMenu, 'nav-more')
  nav.appendChild(more)

  // ---------- theme ----------
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null
  function applyTheme() {
    var want = (App.config && App.config.app && App.config.app.theme) || 'dark'
    if (want === 'system') want = media && media.matches ? 'light' : 'dark'
    document.documentElement.setAttribute('data-theme', want)
    Host.appSetting('theme', want)
  }
  if (media && media.addListener) media.addListener(applyTheme)

  // ---------- engine events ----------
  function eachPage(fn) { ORDER.forEach(function (id) { fn(App.pages[id]) }) }
  function paintState(s) {
    var pill = document.getElementById('pill')
    pill.className = 'pill ' + s.conn.state
    var label = { online: 'Online', joining: 'Connecting', reconnecting: 'Reconnecting', offline: 'Offline' }[s.conn.state]
    pill.lastChild.textContent = s.conn.count ? label + ' · ' + s.conn.count : label
    eachPage(function (p) { if (p.update) p.update(s) })
  }

  on('config', function () {
    applyTheme()
    eachPage(function (p) { if (p.config) p.config() })
    if (App.state) paintState(App.state)
    renderGate() // covers signing out from the Settings page, not just the initial boot
  })
  on('state', function (m) {
    var old = App.state
    var stale = (App.config && App.config.client !== m.data.client) ||
      (old && (old.address !== m.data.address || old.username !== m.data.username))
    App.state = m.data
    if (stale) refreshConfig()
    paintState(m.data)
  })
  on('log', function (m) {
    App.logs.push(m.entry)
    if (App.logs.length > 1200) App.logs.splice(0, 200)
    eachPage(function (p) { if (p.log) p.log(m.entry) })
  })
  on('cleared', function () {
    App.logs = []
    eachPage(function (p) { if (p.reset) p.reset() })
  })
  on('nav', function (m) {
    if (m.route === 'items' && m.reason === 'window' && App.current !== 'console') toast('A server window opened — see Items')
    else App.show(m.route)
  })
  on('notify', function (m) { toast(m.body) })

  function answer(id, value) { act('answer', { id: id, value: value }) }
  function prompt(m) {
    if (/\[y\/N\]/i.test(m.q)) {
      return dialog({
        id: 'ask' + m.id, title: m.q.replace(/\s*\[y\/N\]/i, ''), body: null,
        cancel: function () { answer(m.id, 'n') },
        actions: [['No', '', function () { answer(m.id, 'n') }], ['Yes', 'primary', function () { answer(m.id, 'y') }]]
      })
    }
    var input = textInput('', m.hidden ? 'password' : 'text')
    var send = function () { answer(m.id, input.value) }
    var d = dialog({
      id: 'ask' + m.id, title: m.q.replace(/:$/, ''), body: input,
      cancel: function () { answer(m.id, '') },
      actions: [['Cancel', '', function () { answer(m.id, '') }], ['OK', 'primary', send]]
    })
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { d.close(); send() } })
  }
  function choose(m) {
    var d
    d = dialog({
      id: 'choose' + m.id,
      title: m.title,
      cancel: function () { answer(m.id, -1) },
      body: m.items.filter(function (it) { return !it.sep }).map(function (it) {
        return h('div', { class: 'item-row' }, button(it.label + (it.value ? '  ·  ' + it.value : ''), function () { d.close(); answer(m.id, it.index) }, 'grow' + (it.value === 'ON' ? ' on' : '')))
      }),
      actions: [['Cancel', '', function () { answer(m.id, -1) }]]
    })
  }
  on('prompt', prompt)
  on('choose', choose)

  function refreshConfig() {
    call('config').then(function (c) { App.config = c; fire('config') }, function () {})
  }

  // everything the engine already knows, after a start or after the app came back to the foreground
  function hello() {
    call('hello').then(function (info) {
      ready = true
      App.info = info
      App.config = info.config
      App.versions = info.versions
      App.logs = info.logs
      App.state = info.state
      eachPage(function (p) { if (p.reset) p.reset() })
      fire('config') // also re-renders the sign-in gate, via the 'config' listener below
      info.pending.forEach(function (m) { (m.ev === 'prompt' ? prompt : choose)(m) })
      var page = App.pages[App.current]
      if (page.show && !page.hide) page.show()
    }, function (e) { toast(e.message, 'error') })
  }
  on('ready', hello)
  on('down', function () {
    ready = false
    dialogs = []
    showDialog()
    toast('The bot engine stopped. Restarting it…', 'error')
  })
  window.__resume = function () { Host.send({ method: 'active', params: { active: true } }); hello() }

  // settings changed by typed commands show up too
  setInterval(function () { if (ready && !document.hidden && (App.current === 'settings' || App.current === 'bots')) refreshConfig() }, 2500)

  navButtons.dashboard.classList.add('on')
  App.pages.dashboard.root.classList.add('on')
  App.pages.dashboard.shown = true
  // shown immediately, before hello() has told us whether an account is already signed in, so there is
  // never a moment where the dashboard is visible to someone who isn't signed in
  fill(gate, h('div', { class: 'box' }, h('div', { class: 'mark' }, h('span', { text: '900' })), h('p', { class: 'muted', text: 'Loading…' })))
  hello()
})()
