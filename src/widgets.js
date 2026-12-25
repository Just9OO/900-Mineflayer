'use strict'
// Layout helpers: bordered boxes, menu rows, the logo block. Pure functions, no terminal I/O.

const T = require('./theme')
const { plainLen, clip, padTo, center } = require('./text')
const { clamp } = require('./util')
const { VERSION } = require('./constants')

const { G, P, DIM, ACCENT, B, LINE } = T

const boxWidth = w => clamp(w - 4, 28, 76)
const marginFor = (w, bw) => ' '.repeat(Math.max(0, Math.floor((w - bw) / 2)))

// bordered box; body lines are clipped / padded to the inner width
function box(title, body, bw) {
  const iw = bw - 4
  const t = title ? ` ${title} ` : ''
  const top = LINE(G.tl + G.h) + (t ? B(ACCENT(t)) : '') + LINE(G.h.repeat(Math.max(0, bw - 3 - plainLen(t))) + G.tr)
  const side = LINE(G.v)
  return [
    top,
    ...body.map(l => `${side} ${padTo(clip(l, iw), iw)} ${side}`),
    LINE(G.bl + G.h.repeat(bw - 2) + G.br),
  ]
}

// "Label    value" rows for status cards
const kv = (label, value, lw = 9) => `${DIM(label.padEnd(lw))}${value}`

function heroLines(bw) {
  return [
    ...T.logoRows(bw).map(l => center(l, bw)),
    center(DIM(`offline accounts  ·  v${VERSION}`), bw),
  ]
}

function itemRow(it, sel, iw) {
  if (it.disabled) return `      ${DIM(clip(it.label + (it.hint ? `  ${it.hint}` : ''), iw - 6))}`
  const prefix = 5 // "❯ 1  "
  const mark = sel ? G.bar : ' '
  const key = it.key || ' '
  const value = it.value || ''
  const vw = plainLen(value)
  const label = clip(it.label, Math.max(4, iw - prefix - (vw ? vw + 2 : 0)))
  const lw = plainLen(label)
  let hint = it.hint || ''
  const room = iw - prefix - lw - (vw ? vw + 2 : 0) - 2
  hint = hint && room >= 8 ? clip(hint, room) : ''
  const hw = hint ? plainLen(hint) + 2 : 0
  const gap = Math.max(1, iw - prefix - lw - hw - vw)
  const used = prefix + lw + hw + gap + vw
  if (sel) {
    return T.selRow([
      [`${mark} `, P.brand], [`${key}  `, P.bright], [label, P.text], [hint ? `  ${hint}` : '', P.soft],
      [' '.repeat(gap), P.text], [value, it.valueColor || P.text],
    ], iw, used)
  }
  const val = it.valueColor ? T.paint(T.fg(it.valueColor), value) : DIM(value)
  return `${mark} ${ACCENT(key)}  ${label}${hint ? '  ' + DIM(hint) : ''}${' '.repeat(gap)}${val}`
}

const descRow = (d, iw) => `      ${DIM(clip(d, iw - 6))}`

// Builds the lines of a selectable menu. spec: { title, crumbs, hero, card(bw), footer, items }.
// The extras (logo, card) are only added when the terminal is tall enough, so the menu is never pushed off-screen.
function menuLines(spec, items, index, w, vh) {
  const bw = boxWidth(w)
  const iw = bw - 4
  const margin = marginFor(w, bw)
  const body = []
  let focusBody = 0
  items.forEach((it, i) => {
    if (it.sep) {
      const t = it.label ? `${it.label} ` : ''
      body.push(t ? B(ACCENT(t)) + LINE(G.h.repeat(Math.max(0, iw - plainLen(t)))) : '')
      return
    }
    if (i === index) focusBody = body.length
    body.push(itemRow(it, i === index, iw))
    if (it.desc) body.push(descRow(it.desc, iw))
  })
  const title = [...(spec.crumbs || []), spec.title].filter(Boolean).join(` ${G.crumb} `)
  const core = box(title, body, bw)
  const foot = (spec.footer || []).map(l => DIM(clip(l, bw)))

  let total = core.length + foot.length + 1
  const tops = []
  const extras = [spec.card && (() => spec.card(bw)), spec.hero && (() => heroLines(bw))].filter(Boolean)
  for (const make of extras) {
    const lines = make()
    if (total + lines.length + 1 <= vh) { tops.unshift(lines); total += lines.length + 1 }
  }

  const lines = ['']
  for (const t of tops) lines.push(...t, '')
  const boxStart = lines.length
  lines.push(...core)
  if (foot.length) lines.push('', ...foot)
  return { lines: lines.map(l => (l ? margin + l : l)), focus: boxStart + 1 + focusBody }
}

// a static boxed panel (login prompt, window browser ...), centred like the menus
function panelLines(title, body, w, extra = []) {
  const bw = boxWidth(w)
  const margin = marginFor(w, bw)
  return ['', ...box(title, body, bw).map(l => margin + l), ...(extra.length ? [''] : []), ...extra.map(l => margin + DIM(clip(l, bw)))]
}

module.exports = { boxWidth, marginFor, box, kv, heroLines, itemRow, menuLines, panelLines }
