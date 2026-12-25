'use strict'
// Colours, glyphs and branding for 900 Mineflayer. Red on black, 256-colour (works in Termux).
// NO_COLOR=1 turns colour off, ASCII=1 swaps the box-drawing glyphs for plain ASCII.

const COLOR = !process.env.NO_COLOR && process.env.TERM !== 'dumb'
const ASCII = process.env.ASCII === '1'

const R = COLOR ? '\x1b[0m' : ''
const sgr = code => (COLOR ? `\x1b[${code}m` : '')
const paint = (code, t) => (COLOR ? `\x1b[${code}m${t}\x1b[0m` : String(t))
const fg = n => `38;5;${n}`

const P = { brand: 167, bright: 231, soft: 181, text: 253, dim: 244, line: 239, ok: 108, warn: 179, bad: 174, bar: 235, sel: 52, badge: 131 }
const BACKDROP = { bg: '#121214', fg: '#d9d6d3' } // the terminal's own colours while the client runs

const B = t => paint('1', t)
const DIM = t => paint(fg(P.dim), t)
const ACCENT = t => paint(fg(P.brand), t)
const SOFT = t => paint(fg(P.soft), t)
const BADGE = t => paint(`1;48;5;${P.badge};38;5;${P.bright}`, ` ${t} `)
const LINE = t => paint(fg(P.line), t)
const GREEN = t => paint(fg(P.ok), t)
const YELLOW = t => paint(fg(P.warn), t)
const RED = t => paint(fg(P.bad), t)

const G = ASCII
  ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', dot: '*', arrow: '>', prompt: '>', info: '>', ok: '+', warn: '!', err: 'x', sep: '|', crumb: '>', heart: 'hp', down: 'v', ell: '...', bar: '>' }
  : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', dot: '●', arrow: '❯', prompt: '❯', info: '›', ok: '✔', warn: '▲', err: '✖', sep: '│', crumb: '›', heart: '♥', down: '▼', ell: '…', bar: '▌' }

const RAMP = [95, 131, 131, 167, 167, 174]
function grad(text) {
  const chars = [...String(text)]
  return chars.map((c, i) => (c === ' ' ? c : sgr(fg(RAMP[Math.floor((i * RAMP.length) / chars.length)])) + c)).join('') + R
}

// re-applies a background after every reset inside s, so coloured parts keep the bar
function onBg(s, bg) {
  if (!COLOR) return s
  const code = `\x1b[${bg}m`
  return code + s.split(R).join(R + code) + R
}

// one highlighted menu row: segments are [text, colour]; padded to `width` columns
function selRow(segments, width, used) {
  if (!COLOR) return segments.map(s => s[0]).join('')
  const body = segments.map(([t, c]) => `\x1b[${fg(c)}m${t}`).join('')
  return `\x1b[48;5;${P.sel}m\x1b[1m${body}${' '.repeat(Math.max(0, width - used))}${R}`
}

// logo: 2-row block lettering
const FONT = {
  9: ['█▀█', '▀▀█'], 0: ['█▀█', '█▄█'],
  M: ['█▀▄▀█', '█ ▀ █'], I: ['█', '█'], N: ['█▄ █', '█ ▀█'], E: ['█▀▀', '██▄'], F: ['█▀▀', '█▀ '],
  L: ['█  ', '█▄▄'], A: ['▄▀█', '█▀█'], Y: ['█▄█', ' █ '], R: ['█▀█', '█▀▄'],
}
const block = word => [0, 1].map(r => [...word].map(ch => FONT[ch][r]).join(' '))
const white = s => paint(`1;${fg(P.bright)}`, s)

// the widest form of "900 MINEFLAYER" that fits: one line (55 columns), stacked (41), or plain text
function logoRows(width) {
  if (ASCII || width < 41) return [`${BADGE('900')} ${B(grad('MINEFLAYER'))}`]
  const num = block('900')
  const word = block('MINEFLAYER')
  if (width >= 55) return [0, 1].map(r => `${white(num[r])}   ${grad(word[r])}`)
  const pad = ' '.repeat(Math.floor((word[0].length - num[0].length) / 2))
  return [...num.map(l => pad + white(l)), ...word.map(grad)]
}

module.exports = { COLOR, BACKDROP, R, sgr, paint, fg, P, B, DIM, ACCENT, SOFT, BADGE, LINE, GREEN, YELLOW, RED, G, grad, onBg, selRow, logoRows }
