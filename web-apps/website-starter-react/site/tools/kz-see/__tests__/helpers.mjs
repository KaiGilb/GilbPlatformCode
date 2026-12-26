import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import zlib from 'node:zlib'

export const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'kz-see.mjs')

// ---- tiny PNG writer / reader (no dependencies, no downloads) ----
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function chunk(type, data) {
  const t = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(t)); return Buffer.concat([len, t, crc])
}
export function solidPng(w, h, [r, g, b]) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
/** Decode an 8-bit non-interlaced RGB/RGBA PNG; returns { width, height, px(x, y) -> [r,g,b] }. */
export function readPng(buf) {
  let pos = 8, width, height, bpp; const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); assert.equal(data[8], 8); assert.equal(data[12], 0); bpp = data[9] === 6 ? 4 : 3; assert.ok(data[9] === 6 || data[9] === 2) }
    if (type === 'IDAT') idat.push(data)
    pos += 12 + len
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)); const stride = width * bpp; const out = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]; const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[y * stride + i - bpp] : 0, b = y ? out[(y - 1) * stride + i] : 0, c = i >= bpp && y ? out[(y - 1) * stride + i - bpp] : 0
      let v = src[i]
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
      out[y * stride + i] = v & 255
    }
  }
  return { width, height, px: (x, y) => [out[y * stride + x * bpp], out[y * stride + x * bpp + 1], out[y * stride + x * bpp + 2]] }
}

export async function site(html) {
  const dir = await mkdtemp(join(tmpdir(), 'kzsee-'))
  await writeFile(join(dir, 'index.html'), html)
  await writeFile(join(dir, 'red.png'), solidPng(300, 200, [255, 0, 0]))
  return dir
}
export function run(dir, extra = []) {
  const out = join(dir, '..', 'out-' + Math.random().toString(36).slice(2))
  const t = Date.now()
  const r = spawnSync(process.execPath, [CLI, dir, '--out', out, '--sizes', '400x600', '--schemes', 'light', '--dsf', '1', '--no-axe', ...extra], { encoding: 'utf8', timeout: 120000 })
  return { ...r, ms: Date.now() - t, out }
}
export const report = async (out) => JSON.parse(await readFile(join(out, 'report.json'), 'utf8'))
export const near = (px, want, tol = 8) => px.every((v, i) => Math.abs(v - want[i]) <= tol)

/** A run with its own TMPDIR: the browser's profile lies in it, so its processes can be told from others. */
export async function runOwn(target, args = [], { env = {}, wrap = [], cli = CLI } = {}) {
  const tmp = await mkdtemp(join(tmpdir(), 'kzsee-run-'))
  const out = join(tmp, 'out')
  const cmd = [...wrap, process.execPath, cli, target, '--out', out, ...args]
  const t = Date.now()
  const r = spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8', timeout: 120000, env: { ...process.env, ...env, TMPDIR: tmp } })
  return { ...r, ms: Date.now() - t, out, tmp }
}
export const processesOf = (tmp) => spawnSync('ps', ['-axo', 'command'], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout.split('\n').filter((l) => l.includes(tmp))
