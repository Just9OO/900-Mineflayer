'use strict'
// Which account(s) an in-world command acts on: the Main client's bot, or the Bots client's online bots.

const { S } = require('./state')
const { cfg } = require('./config')
const swarm = require('./swarm')

const isBots = () => cfg.client === 'bots'
const ready = r => r && r.bot && r.spawned && r.bot.entity

// only = one bot record (.on <name> ...)
function targets(only) {
  if (isBots()) return (only ? [only] : swarm.online()).filter(ready).map(r => ({ name: r.name, bot: r.bot, state: r }))
  return S.bot && S.spawned && S.bot.entity ? [{ name: '', bot: S.bot, state: S }] : []
}

// the single account a view is about: a named bot, else the watched one
function one(name, only) {
  if (!isBots()) return targets()[0]
  if (name && !swarm.get(name)) return undefined
  return targets(only || (name ? swarm.get(name) : swarm.watchedRec()))[0]
}

module.exports = { targets, one, isBots }
