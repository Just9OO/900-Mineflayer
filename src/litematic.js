'use strict'
// Reads Litematica .litematic files (gzipped NBT). Its own small NBT reader: block data stays in one
// Uint32Array instead of thousands of objects, which matters on a phone.

const fs = require('fs')
const zlib = require('zlib')

const MAX_VOLUME = 4e6
const MAX_BLOCKS = 200000
const SKIP = new Set(['air', 'cave_air', 'void_air', 'structure_void', 'moving_piston', 'piston_head'])

function parseNbt(buf) {
  let o = 0
  const u8 = () => buf.readUInt8(o++)
  const i32 = () => { const v = buf.readInt32BE(o); o += 4; return v }
  const str = () => { const n = buf.readUInt16BE(o); o += 2; const s = buf.toString('utf8', o, o + n); o += n; return s }
  const skip = n => { const v = buf.subarray(o, o + n); o += n; return v }
  function value(type, depth) {
    if (depth > 64) throw new Error('NBT nested too deeply')
    switch (type) {
      case 1: return buf.readInt8(o++)
      case 2: o += 2; return buf.readInt16BE(o - 2)
      case 3: return i32()
      case 4: o += 8; return buf.readBigInt64BE(o - 8)
      case 5: o += 4; return buf.readFloatBE(o - 4)
      case 6: o += 8; return buf.readDoubleBE(o - 8)
      case 7: return skip(i32())
      case 8: return str()
      case 9: {
        const t = u8()
        const n = i32()
        const out = []
        for (let i = 0; i < n; i++) out.push(value(t, depth + 1))
        return out
      }
      case 10: {
        const out = {}
        for (let t = u8(); t !== 0; t = u8()) { const k = str(); out[k] = value(t, depth + 1) }
        return out
      }
      case 11: return skip(i32() * 4)
      case 12: { // long array -> 32 bit words, low word of each long first
        const n = i32()
        const words = new Uint32Array(n * 2)
        for (let i = 0; i < n; i++, o += 8) {
          words[2 * i] = buf.readUInt32BE(o + 4)
          words[2 * i + 1] = buf.readUInt32BE(o)
        }
        return words
      }
      default: throw new Error('not a NBT file (unknown tag ' + type + ')')
    }
  }
  if (u8() !== 10) throw new Error('not a NBT file')
  str()
  return value(10, 0)
}

// entry i of a tightly packed array; entries may straddle two words
function unpack(words, i, bits) {
  const at = i * bits
  const j = Math.floor(at / 32)
  const s = at % 32
  let v = words[j] >>> s
  if (s + bits > 32) v |= words[j + 1] << (32 - s)
  return (v & ((1 << bits) - 1)) >>> 0
}

// -> { name, blocks: [{ x, y, z, name, props }], size }  with positions relative to the schematic origin,
// the same point Litematica calls the placement origin
function read(file) {
  let buf = fs.readFileSync(file)
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf, { maxOutputLength: 64 * 1048576 })
  const root = parseNbt(buf)
  if (!root.Regions) throw new Error('no Regions: this is not a .litematic file')
  const blocks = []
  let volume = 0
  for (const r of Object.values(root.Regions)) {
    const size = [r.Size.x, r.Size.y, r.Size.z]
    const [sx, sy, sz] = size.map(Math.abs)
    const min = [r.Position.x, r.Position.y, r.Position.z].map((p, k) => p + (size[k] < 0 ? size[k] + 1 : 0))
    volume += sx * sy * sz
    if (volume > MAX_VOLUME) throw new Error('schematic is too big for a phone (over 4 million cells)')
    const palette = r.BlockStatePalette.map(p => ({ name: String(p.Name).replace(/^minecraft:/, ''), props: p.Properties || {} }))
    const bits = Math.max(2, 32 - Math.clz32(palette.length - 1))
    if (r.BlockStates.length * 32 < sx * sy * sz * bits) throw new Error('block data is shorter than the region: damaged file')
    for (let i = 0; i < sx * sy * sz; i++) {
      const p = palette[unpack(r.BlockStates, i, bits)]
      if (!p || SKIP.has(p.name)) continue
      blocks.push({ x: min[0] + (i % sx), y: min[1] + Math.floor(i / (sx * sz)), z: min[2] + (Math.floor(i / sx) % sz), name: p.name, props: p.props })
      if (blocks.length > MAX_BLOCKS) throw new Error(`more than ${MAX_BLOCKS} blocks: split the schematic`)
    }
  }
  const s = root.Metadata && root.Metadata.EnclosingSize
  return { name: (root.Metadata && root.Metadata.Name) || '', size: s ? `${s.x}x${s.y}x${s.z}` : '?', blocks }
}

module.exports = { read, unpack, parseNbt }
