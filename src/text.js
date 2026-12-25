'use strict'
// Display-width aware string helpers. Strings may contain SGR colour codes (ESC [ ... m).

const { R } = require('./theme')

const SGR = /^\x1b\[[0-9;]*m/

// display width of one code point (0 = invisible, 2 = wide CJK / emoji)
function cw(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0
  if ((cp >= 0x300 && cp <= 0x36f) || (cp >= 0x200b && cp <= 0x200f) || cp === 0xfe0f || (cp >= 0x20d0 && cp <= 0x20ff)) return 0
  if (
    cp >= 0x1100 &&
    (cp <= 0x115f || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd))
  ) return 2
  return 1
}

function plainLen(s) {
  let n = 0
  for (const ch of String(s).replace(/\x1b\[[0-9;]*m/g, '')) n += cw(ch.codePointAt(0))
  return n
}

// truncates to n columns (adds an ellipsis), keeping colour codes intact
function clip(s, n, ell = '…') {
  s = String(s)
  if (plainLen(s) <= n) return s
  const limit = Math.max(0, n - plainLen(ell))
  let out = ''
  let w = 0
  for (let i = 0; i < s.length;) {
    if (s.charCodeAt(i) === 27) {
      const m = SGR.exec(s.slice(i, i + 32))
      if (m) { out += m[0]; i += m[0].length; continue }
    }
    const cp = s.codePointAt(i)
    const ch = String.fromCodePoint(cp)
    const k = cw(cp)
    if (w + k > limit) break
    out += ch
    w += k
    i += ch.length
  }
  return out + R + ell
}

const padTo = (s, n) => s + ' '.repeat(Math.max(0, n - plainLen(s)))
const center = (s, w) => ' '.repeat(Math.max(0, Math.floor((w - plainLen(s)) / 2))) + s

// wraps one entry into rows of at most w columns: breaks on spaces, keeps colours across rows
function wrapLine(s, w) {
  const rows = []
  let line = ''
  let n = 0
  let active = ''
  let sp = -1
  let nSp = 0
  let actSp = ''
  for (let i = 0; i < s.length;) {
    if (s.charCodeAt(i) === 27) {
      const m = SGR.exec(s.slice(i, i + 32))
      if (m) {
        line += m[0]
        active = /^\x1b\[0*m$/.test(m[0]) ? '' : active + m[0]
        i += m[0].length
        continue
      }
    }
    const cp = s.codePointAt(i)
    const ch = String.fromCodePoint(cp)
    i += ch.length
    if (cp === 10) { rows.push(line + R); line = active; n = 0; sp = -1; continue }
    const k = cw(cp)
    if (k === 0) continue
    if (n + k > w) {
      if (sp > 0 && nSp >= w / 3) { // break at the last space
        rows.push(line.slice(0, sp) + R)
        line = actSp + line.slice(sp + 1)
        n = n - nSp - 1
      } else {
        rows.push(line + R)
        line = active
        n = 0
      }
      sp = -1
    }
    if (ch === ' ') { sp = line.length; nSp = n; actSp = active }
    line += ch
    n += k
  }
  rows.push(line + R)
  return rows
}

module.exports = { cw, plainLen, clip, padTo, center, wrapLine }
