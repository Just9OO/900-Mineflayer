'use strict'
// Optional account sync: "Sign in with Google" plus a copy of the user's settings in Firestore, so the same
// bots and servers show up after switching devices. Nothing here runs unless the app asks for it, and the
// terminal client never loads this file.
//
// The OAuth exchange and the Firestore calls are plain HTTPS, so the same code runs unchanged on Windows
// (inside Electron) and on Android (inside the bundled Node runtime); only opening the sign-in page in the
// system browser is done by the host, which is why signIn() takes an `openUrl` callback instead of opening
// one itself.

const https = require('https')
const http = require('http')
const crypto = require('crypto')
const { cfg, save } = require('./config')

const FIREBASE_API_KEY = 'AIzaSyADbrmakMptyU_YTBXTzyABcaPdKrQbXeQ'
const PROJECT_ID = 'mineflayer-3b580'
// "Desktop app" OAuth client: Google treats these as public installed-app clients, so shipping the secret
// inside the built app (as Google's own samples do for this client type) is expected and not a leak of
// anything secret — but it must never sit in the repository's own git history, where a scanner would catch
// and could even have Google auto-revoke it. The real values are written to oauth-keys.js at build time
// (see build.yml) from GitHub repository secrets; this file is never committed (see .gitignore).
let OAUTH_CLIENT_ID = ''
let OAUTH_CLIENT_SECRET = ''
try { ({ CLIENT_ID: OAUTH_CLIENT_ID, CLIENT_SECRET: OAUTH_CLIENT_SECRET } = require('./oauth-keys')) } catch { /* not a build with sign-in configured */ }

const b64url = buf => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

function req(method, url, { headers, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const data = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body)
    const r = https.request(u, { method, headers: { ...(data ? { 'content-type': typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...headers } }, res => {
      let out = ''
      res.on('data', c => { out += c })
      res.on('end', () => {
        let parsed = null
        try { parsed = out ? JSON.parse(out) : null } catch { parsed = out }
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(parsed)
        else reject(Object.assign(new Error((parsed && parsed.error && (parsed.error.message || parsed.error)) || `HTTP ${res.statusCode}`), { status: res.statusCode, body: parsed }))
      })
    })
    r.on('error', reject)
    if (data) r.write(data)
    r.end()
  })
}

let idToken = null
let idTokenExpiry = 0

async function ensureIdToken() {
  if (!cfg.account) throw new Error('not signed in')
  if (idToken && Date.now() < idTokenExpiry - 60000) return idToken
  const r = await req('POST', `https://securetoken.googleapis.com/v1/token?key=${FIREBASE_API_KEY}`, {
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(cfg.account.refreshToken)}`,
  })
  idToken = r.id_token || r.idToken
  idTokenExpiry = Date.now() + Number(r.expires_in || r.expiresIn || 3600) * 1000
  const rt = r.refresh_token || r.refreshToken
  if (rt && rt !== cfg.account.refreshToken) { cfg.account.refreshToken = rt; save() }
  return idToken
}

function docUrl() {
  return `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${cfg.account.uid}`
}

async function pullNow() {
  const token = await ensureIdToken()
  let doc
  try {
    doc = await req('GET', docUrl(), { headers: { authorization: `Bearer ${token}` } })
  } catch (e) {
    if (e.status === 404) return null
    throw e
  }
  const raw = doc && doc.fields && doc.fields.payload && doc.fields.payload.stringValue
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

function snapshot() {
  const { account, ...rest } = cfg
  return rest
}

let pushTimer = null
async function pushNow() {
  const token = await ensureIdToken()
  const url = `${docUrl()}?updateMask.fieldPaths=payload&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=email`
  await req('PATCH', url, {
    headers: { authorization: `Bearer ${token}` },
    body: {
      fields: {
        payload: { stringValue: JSON.stringify(snapshot()) },
        updatedAt: { timestampValue: new Date().toISOString() },
        email: { stringValue: (cfg.account && cfg.account.email) || '' },
      },
    },
  })
}

// called after any settings change; harmless if nobody is signed in
function markDirty() {
  if (!cfg.account) return
  clearTimeout(pushTimer)
  pushTimer = setTimeout(() => { pushNow().catch(() => {}) }, 4000)
}

function authUrl(port, challenge, state) {
  const p = new URLSearchParams({
    client_id: OAUTH_CLIENT_ID,
    redirect_uri: `http://localhost:${port}`,
    response_type: 'code',
    scope: 'openid email profile',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    prompt: 'consent',
    access_type: 'offline',
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`
}

const PAGE = ok => `<!doctype html><html><body style="font:16px sans-serif;background:#0c0d10;color:#eceef2;display:flex;height:100vh;align-items:center;justify-content:center;text-align:center">
<div>${ok ? 'Signed in. You can close this tab and go back to 900 Mineflayer.' : 'Sign-in failed. You can close this tab and try again.'}</div></body></html>`

// opens a one-shot local server on 127.0.0.1 to catch Google's redirect; nothing outside this device can
// reach it. The page it shows only confirms Google sent back something that looks right - it does not
// keep the browser tab open waiting for the token exchange and Firebase call that still have to happen
// after this, so the caller finishes the response itself (see respond() below) once it knows the real
// outcome, instead of this claiming success for a sign-in that can still fail a moment later.
function waitForCode(server, state) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { server.close(); reject(new Error('timed out waiting for sign-in')) }, 180000)
    server.on('request', (request, response) => {
      const u = new URL(request.url, 'http://localhost')
      const code = u.searchParams.get('code')
      const gotState = u.searchParams.get('state')
      const err = u.searchParams.get('error')
      clearTimeout(timer)
      server.close()
      if (err || !code || gotState !== state) { response.end(PAGE(false)); return reject(new Error(err || 'bad response from Google')) }
      resolve({ code, respond: ok => response.end(PAGE(ok)) })
    })
  })
}

// shared by every sign-in path (Google, email sign-in, email sign-up): stores the account, caches the
// fresh idToken we were just handed so the very next call doesn't have to refresh it again, and then
// either pulls down a returning user's cloud settings or pushes this device's settings up for a new one
async function finishAuth(fb) {
  cfg.account = { uid: fb.localId, email: fb.email, refreshToken: fb.refreshToken }
  save()
  idToken = fb.idToken
  idTokenExpiry = Date.now() + Number(fb.expiresIn || 3600) * 1000

  const cloud = await pullNow().catch(() => null)
  if (cloud) {
    Object.assign(cfg, cloud)
    save()
  } else {
    await pushNow().catch(() => {})
  }
  return { email: fb.email }
}

// translates Firebase Auth's error codes into something worth showing someone, instead of e.g. "INVALID_LOGIN_CREDENTIALS"
const AUTH_ERRORS = {
  EMAIL_EXISTS: 'An account with that email already exists — sign in instead.',
  EMAIL_NOT_FOUND: "That email doesn't have an account yet — sign up instead.",
  INVALID_PASSWORD: 'Wrong password.',
  INVALID_LOGIN_CREDENTIALS: 'Wrong email or password.',
  INVALID_EMAIL: "That doesn't look like a valid email address.",
  MISSING_PASSWORD: 'Enter a password.',
  WEAK_PASSWORD: 'Use a password of at least 6 characters.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many attempts — wait a bit and try again.',
}
function friendlyAuthError(e) {
  // Firebase Auth returns a bare code ("EMAIL_EXISTS") for most errors, but an older API still returns
  // "WEAK_PASSWORD : Password should be at least 6 characters" for that one specific case
  const code = (e && e.body && e.body.error && e.body.error.message) || ''
  const msg = AUTH_ERRORS[code] || AUTH_ERRORS[code.split(' : ')[0]]
  return Object.assign(new Error(msg || e.message || 'Sign-in failed.'), { cause: e })
}

async function signUpEmail(email, password) {
  let fb
  try {
    fb = await req('POST', `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FIREBASE_API_KEY}`, {
      body: { email, password, returnSecureToken: true },
    })
  } catch (e) { throw friendlyAuthError(e) }
  return finishAuth(fb)
}

async function signInEmail(email, password) {
  let fb
  try {
    fb = await req('POST', `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_API_KEY}`, {
      body: { email, password, returnSecureToken: true },
    })
  } catch (e) { throw friendlyAuthError(e) }
  return finishAuth(fb)
}

async function signIn(openUrl) {
  if (!OAUTH_CLIENT_ID) throw new Error('Sign-in is not available in this build.')
  const verifier = b64url(crypto.randomBytes(32))
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest())
  const state = b64url(crypto.randomBytes(16))
  const server = http.createServer()
  await new Promise((resolve, reject) => { server.listen(0, '127.0.0.1', resolve).on('error', reject) })
  const port = server.address().port
  const waiting = waitForCode(server, state)
  openUrl(authUrl(port, challenge, state))
  const { code, respond } = await waiting

  try {
    const tok = await req('POST', 'https://oauth2.googleapis.com/token', {
      body: `code=${encodeURIComponent(code)}&client_id=${OAUTH_CLIENT_ID}&client_secret=${OAUTH_CLIENT_SECRET}` +
        `&redirect_uri=${encodeURIComponent(`http://localhost:${port}`)}&grant_type=authorization_code&code_verifier=${verifier}`,
    })

    const fb = await req('POST', `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${FIREBASE_API_KEY}`, {
      body: { postBody: `id_token=${tok.id_token}&providerId=google.com`, requestUri: 'http://localhost', returnSecureToken: true },
    })

    const result = await finishAuth(fb)
    respond(true)
    return result
  } catch (e) {
    respond(false)
    throw e
  }
}

function signOut() {
  cfg.account = null
  idToken = null
  idTokenExpiry = 0
  save()
}

async function sync() {
  if (!cfg.account) throw new Error('not signed in')
  const cloud = await pullNow()
  if (cloud) { Object.assign(cfg, cloud); save() }
  else await pushNow()
}

function status() {
  return cfg.account ? { signedIn: true, email: cfg.account.email } : { signedIn: false, email: '' }
}

module.exports = { signIn, signUpEmail, signInEmail, signOut, sync, status, markDirty }
