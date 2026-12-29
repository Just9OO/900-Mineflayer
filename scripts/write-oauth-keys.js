#!/usr/bin/env node
'use strict'
// Writes src/oauth-keys.js from the OAUTH_CLIENT_ID / OAUTH_CLIENT_SECRET environment variables (GitHub
// repository secrets in CI; see build.yml). The file is in .gitignore and is never committed — the real
// values must never sit in the repository's own history. Builds without these variables set still work;
// they just ship without "Sign in with Google".

const fs = require('fs')
const path = require('path')

const id = process.env.OAUTH_CLIENT_ID || ''
const secret = process.env.OAUTH_CLIENT_SECRET || ''
const file = path.join(__dirname, '..', 'src', 'oauth-keys.js')

if (!id || !secret) {
  console.log('OAUTH_CLIENT_ID / OAUTH_CLIENT_SECRET are not set; building without Google sign-in')
  fs.rmSync(file, { force: true })
} else {
  fs.writeFileSync(file, `'use strict'\nmodule.exports = { CLIENT_ID: ${JSON.stringify(id)}, CLIENT_SECRET: ${JSON.stringify(secret)} }\n`)
  console.log('wrote src/oauth-keys.js')
}
