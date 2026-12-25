'use strict'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Resolves with p's value, or undefined after `ms` or on rejection. Never throws, never hangs.
// Pass onError to be told about a rejection instead of losing it.
function soft(p, ms = 3000, onError) {
  let timer
  const limit = new Promise(resolve => { timer = setTimeout(resolve, ms) })
  const safe = Promise.resolve(p).catch(e => { if (onError) onError(e) })
  return Promise.race([safe, limit]).finally(() => clearTimeout(timer))
}

const rad = d => (d * Math.PI) / 180
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const strip = s => String(s == null ? '' : s).replace(/§./g, '')

// prismarine-nbt "anonymous" structure -> plain object (1.20.3+ sends chat components as NBT)
function unnbt(n) {
  if (n && typeof n === 'object' && 'type' in n && 'value' in n) {
    const v = n.value
    if (n.type === 'compound') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unnbt(x)]))
    if (n.type === 'list') return ((v && v.value) || []).map(x => unnbt({ type: v.type, value: x }))
    return v
  }
  return n
}

// chat component (JSON string, object, NBT or prismarine ChatMessage) -> plain text.
// Servers send many shapes (a list still wrapped in NBT, a single child instead of a list), so never assume one.
function flat(o, depth = 0) {
  if (o == null || depth > 24) return ''
  if (typeof o === 'string') {
    let parsed
    try { parsed = JSON.parse(o) } catch { return o }
    return parsed !== null && typeof parsed === 'object' ? flat(parsed, depth + 1) : o
  }
  if (typeof o !== 'object') return String(o)
  const next = x => flat(x, depth + 1)
  if (Array.isArray(o)) return o.map(next).join('')
  if (typeof o.toString === 'function' && o.toString !== Object.prototype.toString) {
    const s = o.toString()
    if (s) return s
  }
  const c = unnbt(o)
  if (c !== o) return next(c)
  const list = v => {
    const x = unnbt(v)
    return Array.isArray(x) ? x : x == null ? [] : [x]
  }
  // the "" key is how NBT wraps a bare string inside a mixed list
  return [c.text, c[''], c.translate, ...list(c.extra), ...list(c.with)].map(next).join('')
}
const reasonText = r => strip(flat(r)).replace(/\s+/g, ' ').trim()

// "host", "host:port", "[v6]:port" or a bare IPv6 address. null when invalid.
function parseAddr(input) {
  const s = String(input || '').trim()
  if (!s) return null
  let host
  let port = 25565
  let m
  if ((m = s.match(/^\[([0-9a-fA-F:.]+)\](?::(\d{1,5}))?$/))) {
    host = m[1]
    if (m[2]) port = +m[2]
  } else if ((s.match(/:/g) || []).length > 1) {
    if (!/^[0-9a-fA-F:.]+$/.test(s)) return null
    host = s
  } else if ((m = s.match(/^([^:\s]+)(?::(\d{1,5}))?$/))) {
    host = m[1]
    if (m[2]) port = +m[2]
  } else return null
  if (!(port >= 1 && port <= 65535)) return null
  if (!host.includes(':') && !/^[A-Za-z0-9._-]+$/.test(host)) return null
  return { host, port }
}

const addrStr = (host, port) => {
  const h = String(host).includes(':') ? `[${host}]` : host
  return port && port !== 25565 ? `${h}:${port}` : String(host)
}

const pad2 = n => String(n).padStart(2, '0')
function fmtDur(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${pad2(m)}:${pad2(s % 60)}` : `${m}:${pad2(s % 60)}`
}
const fmtMB = n => `${Math.round(n / 1048576)} MB`

// true at most once per `ms` for the same key (keeps error storms readable)
const seen = new Map()
function allow(key, ms) {
  const now = Date.now()
  const t = seen.get(key)
  if (t !== undefined && now - t < ms) return false
  seen.set(key, now)
  if (seen.size > 200) for (const [k, v] of seen) if (now - v > 60000) seen.delete(k)
  return true
}

module.exports = { sleep, soft, rad, clamp, strip, flat, reasonText, parseAddr, addrStr, pad2, fmtDur, fmtMB, allow }
