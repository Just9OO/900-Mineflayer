'use strict'
/* Shared helpers: the link to the engine, DOM building, ANSI colours, dialogs and toasts.
   Written for Chrome 52+ (old Android 7 WebViews): no async/await, object spread or optional chaining. */

var App = { state: null, config: null, logs: [], pages: {}, current: 'dashboard', versions: [], commands: [], info: {}, listeners: {} }

// ---------- the platform ----------
App.platform = window.desktop ? 'windows' : window.Android ? 'android' : 'browser'

var Host = {
  send: function (msg) {
    if (window.desktop) window.desktop.send(msg)
    else if (window.Android) window.Android.send(JSON.stringify(msg))
  },
  copy: function (text) {
    if (window.desktop) window.desktop.copy(text)
    else if (window.Android) window.Android.copy(text)
    toast('Copied to the clipboard')
  },
  saveFile: function (name, text) {
    if (window.desktop) window.desktop.saveFile(name, text).then(function (ok) { if (ok) toast('Saved ' + name) })
    else if (window.Android) window.Android.saveFile(name, text)
  },
  // cb(name, content). binary content arrives base64 encoded
  openFile: function (kind, cb) {
    if (window.desktop) window.desktop.openFile(kind).then(function (f) { if (f) cb(f.name, f.content) })
    else if (window.Android) {
      window.__file = cb
      window.Android.openFile(kind)
    }
  },
  appSetting: function (key, value) {
    if (window.desktop) window.desktop.appSetting(key, value)
    else if (window.Android) window.Android.appSetting(key, String(value))
  }
}

var seq = 0
var waiting = {}
function call(method, params) {
  return new Promise(function (resolve, reject) {
    var id = ++seq
    waiting[id] = { resolve: resolve, reject: reject }
    Host.send({ id: id, method: method, params: params || {} })
  })
}
// for buttons: report failures as a toast
function act(method, params, done) {
  return call(method, params).then(function (data) {
    if (done) toast(done)
    return data
  }, function (e) {
    toast(e.message, 'error')
  })
}
function command(line) { return act('line', { text: line }) }

function on(ev, fn) { (App.listeners[ev] = App.listeners[ev] || []).push(fn) }
function fire(ev, arg) { (App.listeners[ev] || []).forEach(function (fn) { fn(arg) }) }

function receive(msg) {
  if (msg.ev === 'result') {
    var w = waiting[msg.id]
    if (!w) return
    delete waiting[msg.id]
    if (msg.ok) w.resolve(msg.data)
    else w.reject(new Error(msg.error))
    return
  }
  fire(msg.ev, msg)
}
window.__engine = receive
if (window.desktop) window.desktop.onMessage(receive)

// ---------- DOM ----------
function h(tag, attrs) {
  var el = document.createElement(tag)
  if (attrs) {
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k]
      if (v === undefined || v === null || v === false) return
      if (k === 'class') el.className = v
      else if (k === 'text') el.textContent = v
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v)
      else if (k === 'value') el.value = v
      else el.setAttribute(k, v === true ? '' : v)
    })
  }
  for (var i = 2; i < arguments.length; i++) add(el, arguments[i])
  return el
}
function add(el, child) {
  if (child === null || child === undefined || child === false) return el
  if (Array.isArray(child)) child.forEach(function (c) { add(el, c) })
  else el.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)))
  return el
}
function fill(el) {
  while (el.firstChild) el.removeChild(el.firstChild)
  for (var i = 1; i < arguments.length; i++) add(el, arguments[i])
  return el
}
// rebuild a part of the page only when its data changed, so taps and scrolling are not interrupted
function changed(el, data) {
  var key = JSON.stringify(data)
  if (el._key === key) return false
  el._key = key
  return true
}

var ICONS = {
  dashboard: 'M3 3h8v10H3zM13 3h8v6h-8zM13 11h8v10h-8zM3 15h8v6H3z',
  console: 'M4 17l6-5-6-5M12 19h8',
  bots: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.900M16 3.100a4 4 0 0 1 0 7.800',
  control: 'M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3',
  items: 'M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8',
  world: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.500 2.500 3.800 5.500 3.800 9s-1.300 6.500-3.800 9c-2.500-2.500-3.800-5.500-3.800-9S9.500 5.500 12 3z',
  logs: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8',
  settings: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4',
  more: 'M5 12h.010M12 12h.010M19 12h.010',
  play: 'M6 4l14 8-14 8z',
  stop: 'M6 6h12v12H6z',
  restart: 'M3 12a9 9 0 1 0 3-6.700L3 8M3 3v5h5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14',
  save: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  up: 'M12 19V5M5 12l7-7 7 7',
  down: 'M12 5v14M5 12l7 7 7-7',
  left: 'M19 12H5M12 19l-7-7 7-7',
  right: 'M5 12h14M12 5l7 7-7 7',
  turnl: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  turnr: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3'
}
function icon(name) {
  var ns = 'http://www.w3.org/2000/svg'
  var svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  var path = document.createElementNS(ns, 'path')
  path.setAttribute('d', ICONS[name])
  svg.appendChild(path)
  return svg
}
function button(label, onclick, cls, iconName) {
  return h('button', { type: 'button', class: 'btn ' + (cls || ''), onclick: onclick }, iconName ? icon(iconName) : null, label)
}
function card(title) {
  var el = h('div', { class: 'card' }, title ? h('h2', { text: title }) : null)
  for (var i = 1; i < arguments.length; i++) add(el, arguments[i])
  return el
}
function field(label, input) { return h('label', { class: 'field' }, h('span', { text: label }), input) }
function textInput(placeholder, type) {
  return h('input', { type: type || 'text', placeholder: placeholder, autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false' })
}
function select(options) {
  return h('select', null, options.map(function (o) { return h('option', { value: o[0], text: o[1] }) }))
}
// a row with a switch; set(value) updates it from the engine
function toggle(title, hint, onchange) {
  var el = h('div', { class: 'check', role: 'switch', tabindex: '0' },
    h('div', { class: 'grow' }, h('b', { text: title }), hint ? h('small', { text: hint }) : null), h('div', { class: 'switch' }))
  el.addEventListener('click', function () {
    el.classList.toggle('on')
    onchange(el.classList.contains('on'))
  })
  el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') el.click() })
  el.set = function (v) { el.classList.toggle('on', !!v) }
  return el
}
// do not overwrite a field while someone is typing in it
function setValue(el, value) { if (document.activeElement !== el && el.value !== String(value)) el.value = value }

// ---------- ANSI colours ----------
var BASE16 = ['#3b3f48', '#f4646c', '#3ecf8e', '#f5b942', '#6c9ef8', '#c678dd', '#4fc4cf', '#c9ccd3', '#6d7280', '#ff8a90', '#6fe3ad', '#ffd070', '#96bbff', '#e0a0f0', '#7fdde6', '#ffffff']
function color256(n) {
  if (n < 16) return BASE16[n]
  if (n >= 232) { var g = 8 + (n - 232) * 10; return 'rgb(' + g + ',' + g + ',' + g + ')' }
  n -= 16
  var step = function (v) { return v ? 55 + v * 40 : 0 }
  return 'rgb(' + step(Math.floor(n / 36)) + ',' + step(Math.floor(n / 6) % 6) + ',' + step(n % 6) + ')'
}
// appends text with SGR colour codes to el. Text only ever goes in as text nodes, never as HTML.
function ansi(el, text) {
  var parts = String(text).split(/\x1b\[([0-9;]*)m/)
  var fg = null
  var bg = null
  var bold = false
  var under = false
  var strike = false
  for (var i = 0; i < parts.length; i++) {
    if (i % 2) {
      var c = parts[i].split(';').map(Number)
      for (var j = 0; j < c.length; j++) {
        var n = c[j]
        if (n === 0) { fg = bg = null; bold = under = strike = false }
        else if (n === 1) bold = true
        else if (n === 22) bold = false
        else if (n === 4) under = true
        else if (n === 9) strike = true
        else if (n >= 30 && n <= 37) fg = BASE16[n - 30]
        else if (n >= 90 && n <= 97) fg = BASE16[n - 82]
        else if (n === 39) fg = null
        else if (n === 49) bg = null
        else if (n >= 40 && n <= 47) bg = BASE16[n - 40]
        else if (n === 38 || n === 48) {
          var v = null
          if (c[j + 1] === 5) { v = color256(c[j + 2]); j += 2 } else if (c[j + 1] === 2) { v = 'rgb(' + c[j + 2] + ',' + c[j + 3] + ',' + c[j + 4] + ')'; j += 4 }
          if (n === 38) fg = v
          else bg = v
        }
      }
    } else if (parts[i]) {
      if (!fg && !bg && !bold && !under && !strike) el.appendChild(document.createTextNode(parts[i]))
      else {
        var s = document.createElement('span')
        s.textContent = parts[i]
        if (fg) s.style.color = fg
        if (bg) s.style.backgroundColor = bg
        if (bold) s.style.fontWeight = '700'
        if (under || strike) s.style.textDecoration = under ? 'underline' : 'line-through'
        el.appendChild(s)
      }
    }
  }
  return el
}
function plain(text) { return String(text).replace(/\x1b\[[0-9;]*m/g, '') }

function two(n) { return (n < 10 ? '0' : '') + n }
function clock(t) { var d = new Date(t); return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()) }
function duration(ms) {
  var s = Math.floor(ms / 1000)
  var hh = Math.floor(s / 3600)
  var m = Math.floor(s / 60) % 60
  return ms ? (hh ? hh + 'h ' + two(m) + 'm' : m + 'm ' + two(s % 60) + 's') : '—'
}

// ---------- dialogs and toasts ----------
function toast(text, kind) {
  var box = document.getElementById('toasts')
  var el = h('div', { class: 'toast ' + (kind || ''), text: text })
  box.appendChild(el)
  while (box.childNodes.length > 3) box.removeChild(box.firstChild)
  setTimeout(function () { if (el.parentNode) box.removeChild(el) }, kind === 'error' ? 5000 : 2800)
}

var dialogs = [] // queued; the first one is on screen
function showDialog() {
  var modal = document.getElementById('modal')
  if (!dialogs.length) {
    modal.classList.add('hidden')
    return fill(modal)
  }
  fill(modal, dialogs[0].el)
  modal.classList.remove('hidden')
  var input = modal.querySelector('input')
  if (input) input.focus()
}
// spec: { id, title, body, actions: [[label, class, fn]], cancel }
function dialog(spec) {
  var entry = { id: spec.id, cancel: spec.cancel }
  var close = function () {
    var i = dialogs.indexOf(entry)
    if (i >= 0) dialogs.splice(i, 1)
    showDialog()
  }
  entry.close = close
  entry.el = h('div', { class: 'dialog', role: 'dialog' },
    h('h3', { class: 'selectable', text: spec.title }),
    h('div', { class: 'body' }, spec.body),
    h('div', { class: 'actions' }, spec.actions.map(function (a) {
      return button(a[0], function () { close(); if (a[2]) a[2]() }, a[1])
    })))
  if (spec.id !== undefined) dialogs = dialogs.filter(function (d) { return d.id !== spec.id })
  dialogs.push(entry)
  showDialog()
  return entry
}
function confirmDialog(title, text, label, fn) {
  dialog({ title: title, body: h('p', { class: 'muted', text: text }), actions: [['Cancel', ''], [label, 'primary', fn]] })
}
// Android's back button: true when something was closed
window.__back = function () {
  if (dialogs.length) {
    var d = dialogs[0]
    if (d.cancel) d.cancel()
    d.close()
    return true
  }
  if (App.current !== 'dashboard') {
    App.show('dashboard')
    return true
  }
  return false
}
