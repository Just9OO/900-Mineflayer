'use strict'
// Clickable chat ("[Click to accept]"). A terminal cannot click, so run_command links are remembered per
// account and .press / .accept sends them.

const { log } = require('./ui')
const { flat, strip } = require('./util')
const { clean } = require('./names')
const { B, DIM } = require('./theme')

const KEEP = 15
const links = new Map() // owner ('' = Main client, else bot name) -> [{ cmd, label, at }], newest last
const WORTH_A_HINT = /accept|confirm|click|claim|join|trade|party|key|deny|tpa/i

function walk(node, found, depth) {
  if (!node || typeof node !== 'object' || depth > 12) return
  if (Array.isArray(node)) {
    for (const x of node) walk(x, found, depth + 1)
    return
  }
  const ev = node.click_event || node.clickEvent // 1.21.5 renamed it
  const cmd = ev && ev.action === 'run_command' && String(ev.command || ev.value || '')
  if (cmd) found.push({ cmd: cmd.startsWith('/') ? cmd : '/' + cmd, label: clean(strip(flat(node))).trim() })
  for (const k of ['extra', 'with']) walk(node[k], found, depth + 1)
}

function collect(msg, owner, show) {
  const found = []
  walk(msg && msg.json, found, 0)
  if (!found.length) return
  let list = links.get(owner)
  if (!list) links.set(owner, (list = []))
  for (const f of found) {
    const old = list.findIndex(x => x.cmd === f.cmd)
    const seen = old >= 0 && Date.now() - list[old].at < 60000
    if (old >= 0) list.splice(old, 1)
    list.push({ ...f, at: Date.now() })
    if (list.length > KEEP) list.shift()
    if (show && !seen && WORTH_A_HINT.test(f.cmd + ' ' + f.label)) log.info(`${B('.press ' + list.length)}  ${f.label || ''}  ${DIM(f.cmd)}`)
  }
}

const list = owner => links.get(owner) || []
// sel: a number from the list, or text found in the label or command (newest first). Empty = newest.
function find(owner, sel) {
  const l = list(owner)
  if (/^\d+$/.test(sel)) return l[+sel - 1]
  const q = sel.toLowerCase()
  return [...l].reverse().find(x => !q || `${x.label} ${x.cmd}`.toLowerCase().includes(q))
}

module.exports = { collect, list, find }
