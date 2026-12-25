'use strict'
// Runtime state of the single bot session, shared by session, movement, diagnostics and the UI.

const S = {
  viewBot: null, // Bots client: the bot whose inventory / window is on screen
  bot: null, name: null, host: null, port: 25565,
  spawned: false, loggedIn: false, stopped: true,
  spawnedAt: 0, attemptAt: 0,
  retry: 0, thr: 0, dnsFails: 0, nextAt: 0, // reconnect backoff / throttle counters
  timer: null, afk: null, joinT: null, stableT: null,
  fatal: null, // { code, text }: a failure that retrying cannot fix
  lastErr: null, // last error of the current attempt
  proto: { count: 0, shownAt: 0 }, // packet decode errors this connection
  actionbar: '', actionbarAt: 0,
  task: null, // running .come / .goto / follow
  moving: false, forced: 0, // movement: bot-check running / times the server moved us
  loginTried: false, loginAt: 0, // auto-login already attempted / last login prompt time
  walkTried: [], lastRun: null, // bot-check bookkeeping
}

module.exports = { S }
