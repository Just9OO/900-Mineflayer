'use strict'
// What Tab offers for the word before the cursor: client commands, server commands and player names.

const { S } = require('./state')

const PLAYER = /^[A-Za-z0-9_.*]{2,17}$/ // skips the decorative entries some tab lists use

async function fromServer(b, before) {
  if (!b.tabComplete) return []
  let timer
  const limit = new Promise(resolve => { timer = setTimeout(resolve, 1500, []) })
  try {
    const res = await Promise.race([b.tabComplete(before, true, false), limit])
    const word = before.slice(before.lastIndexOf(' ') + 1)
    return (res || []).map(m => String(typeof m === 'string' ? m : (m && m.match) || '')).filter(Boolean)
      .map(m => (word.startsWith('/') && !m.startsWith('/') ? '/' + m : m))
  } catch {
    return [] // the server does not answer completion requests
  } finally {
    clearTimeout(timer)
  }
}

// current() is the bot to ask (null when none); extra() adds names, e.g. the other bots
function makeCompleter(commandNames, current = () => (S.spawned ? S.bot : null), extra = () => []) {
  return async before => {
    const word = before.slice(before.lastIndexOf(' ') + 1)
    const low = word.toLowerCase()
    if (before === word && word.startsWith('.')) return commandNames().filter(n => n.startsWith(low.slice(1))).map(n => '.' + n)
    const b = current()
    if (!b) return extra().filter(n => n.toLowerCase().startsWith(low))
    const players = [...new Set([...Object.keys(b.players || {}), ...extra()])].filter(n => PLAYER.test(n) && n.toLowerCase().startsWith(low)).sort((x, y) => x.localeCompare(y))
    const server = before.startsWith('/') ? await fromServer(b, before) : []
    return [...new Set([...server.filter(m => m.toLowerCase().startsWith(low)), ...players])]
  }
}

module.exports = { makeCompleter }
