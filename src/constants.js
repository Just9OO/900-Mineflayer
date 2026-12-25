'use strict'

let VERSION = '4.0.0'
try { VERSION = require('../package.json').version } catch { /* running without package.json */ }

module.exports = {
  VERSION,
  // SAFE=1: load every mineflayer plugin and show protocol errors (debugging aid)
  SAFE: process.env.SAFE === '1',

  // every release from 1.12, grouped for the menu; .version also accepts any x.y or x.y.z (VERSION_RE)
  VERSION_FAMILIES: [
    ['26.1', ['26.1']],
    ['1.21', ['1.21.11', '1.21.10', '1.21.9', '1.21.8', '1.21.7', '1.21.6', '1.21.5', '1.21.4', '1.21.3', '1.21.2', '1.21.1', '1.21']],
    ['1.20', ['1.20.6', '1.20.5', '1.20.4', '1.20.3', '1.20.2', '1.20.1', '1.20']],
    ['1.19', ['1.19.4', '1.19.3', '1.19.2', '1.19.1', '1.19']],
    ['1.18', ['1.18.2', '1.18.1', '1.18']],
    ['1.17', ['1.17.1', '1.17']],
    ['1.16', ['1.16.5', '1.16.4', '1.16.3', '1.16.2', '1.16.1', '1.16']],
    ['1.15', ['1.15.2', '1.15.1', '1.15']],
    ['1.14', ['1.14.4', '1.14.3', '1.14.2', '1.14.1', '1.14']],
    ['1.13', ['1.13.2', '1.13.1', '1.13']],
    ['1.12', ['1.12.2', '1.12.1', '1.12']],
  ],
  // the releases mineflayer says it tests (the others in a family may or may not work)
  TESTED: ['1.12.2', '1.13.2', '1.14.4', '1.15.2', '1.16.5', '1.17.1', '1.18.2', '1.19', '1.19.2', '1.19.3', '1.19.4', '1.20.1', '1.20.2', '1.20.4', '1.20.6', '1.21.1', '1.21.3', '1.21.4', '1.21.5', '1.21.6', '1.21.8', '1.21.9', '1.21.11', '26.1'],
  MIN_MINEFLAYER: '4.39.1',
  VERSION_RE: /^\d+\.\d+(\.\d+)?$/,
  ENGINES: ['auto', 'sim', 'mineflayer'],
  NAME_RE: /^[A-Za-z0-9_]{3,16}$/,
  LOGIN_RE: /(please\s+login|\/login\s+<?\w*pass)/i,
  REGISTER_RE: /(please\s+register|\/reg(ister)?\s+<?\w*pass)/i,

  MOVE_BLOCKS: 4, // bot-check walks at least this far (servers want ~3)
  TURN_DEG: 210, // bot-check aim sweep peak (servers want >= 180)
  CHAT_GAP: 350, // ms between outgoing chat lines (keeps spam filters happy)
  CHAT_QUEUE_MAX: 25, // outgoing lines waiting to be sent
  MAX_LINES: 1500, // log entries kept for scrolling

  MIN_GAP: 7000, // minimum ms between join attempts (servers throttle quick rejoins)
  STABLE_MS: 30000, // a session this long counts as healthy and resets the retry backoff
  JOIN_NOTICE_MS: 20000, // tell the user we are still joining (queues)
  JOIN_TIMEOUT_MS: 240000, // give up on a join that never spawns
  MAX_BOTS: 500,
  MIN_BOT_DELAY: 4, // seconds between two bot joins
  BROADCAST_GAP: 700, // ms between bots sending the same line
  CLIENTS: ['main', 'bots'],
  VIEW_CHOICES: ['min', 'tiny', 'short', 'normal', 'far'], // chunk radius requested from the server (min = 2 chunks)
  RETRY_CHOICES: [0, 5, 10, 25, 50], // 0 = unlimited
}
