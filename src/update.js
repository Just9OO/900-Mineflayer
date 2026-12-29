'use strict'
// Checks GitHub for a newer release. Windows updates itself through electron-updater (desktop/main.js), which
// this file has nothing to do with; this file's job is Android, which has no equivalent and has to download
// its own APK and ask the system installer to apply it.

const https = require('https')
const fs = require('fs')
const path = require('path')
const { ROOT } = require('./config')
const current = require('../package.json').version

function get(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'user-agent': '900-Mineflayer' } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume()
        return resolve(get(res.headers.location, redirects - 1))
      }
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, buffer: Buffer.concat(chunks) }))
    }).on('error', reject)
  })
}

function newer(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0
    if (x !== y) return x > y
  }
  return false
}

function abiAsset() {
  const map = { arm64: 'arm64', arm: 'armv7', x64: 'x86_64' }
  return map[process.arch] || 'universal'
}

// resolves to null when already current, otherwise { version, notes, download() }
async function check() {
  const r = await get('https://api.github.com/repos/Just9OO/900-Mineflayer/releases/latest')
  if (r.status !== 200) throw new Error(`GitHub returned ${r.status}`)
  const rel = JSON.parse(r.buffer.toString('utf8'))
  const version = String(rel.tag_name || '').replace(/^v/, '')
  if (!version || !newer(version, current)) return null
  const abi = abiAsset()
  const asset = (rel.assets || []).find(a => a.name === `900-Mineflayer-${version}-${abi}.apk`)
  if (!asset) return null
  return {
    version,
    notes: String(rel.body || '').slice(0, 2000),
    async download() {
      const dir = path.join(ROOT, 'updates')
      fs.mkdirSync(dir, { recursive: true })
      const file = path.join(dir, `900-Mineflayer-${version}.apk`)
      const d = await get(asset.browser_download_url)
      if (d.status !== 200) throw new Error(`download failed: HTTP ${d.status}`)
      fs.writeFileSync(file, d.buffer)
      return file
    },
  }
}

module.exports = { check, current }
