'use strict'
// The engine draws through this module. The terminal client gets the full-screen UI; the desktop and
// Android apps set MCBOT_APP and get the headless one, which sends everything to the graphical front end.
module.exports = process.env.MCBOT_APP ? require('./bridge/ui') : require('./ui-terminal')
