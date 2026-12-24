import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import zlib from 'node:zlib'

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'kz-see.mjs')

// ---- tiny PNG writer / reader (no dependencies, no downloads) ----
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function chunk(type, data) {
  const t = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(t)); return Buffer.concat([len, t, crc])
}
function solidPng(w, h, [r, g, b]) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
/** Decode an 8-bit non-interlaced RGB/RGBA PNG; returns { width, height, px(x, y) -> [r,g,b] }. */
function readPng(buf) {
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

async function site(html) {
  const dir = await mkdtemp(join(tmpdir(), 'kzsee-'))
  await writeFile(join(dir, 'index.html'), html)
  await writeFile(join(dir, 'red.png'), solidPng(300, 200, [255, 0, 0]))
  return dir
}
function run(dir, extra = []) {
  const out = join(dir, '..', 'out-' + Math.random().toString(36).slice(2))
  const t = Date.now()
  const r = spawnSync(process.execPath, [CLI, dir, '--out', out, '--sizes', '400x600', '--schemes', 'light', '--dsf', '1', '--no-axe', ...extra], { encoding: 'utf8', timeout: 120000 })
  return { ...r, ms: Date.now() - t, out }
}
const report = async (out) => JSON.parse(await readFile(join(out, 'report.json'), 'utf8'))
const near = (px, want, tol = 8) => px.every((v, i) => Math.abs(v - want[i]) <= tol)

const LAZY_PAGE = '<!doctype html><body style="margin:0"><div style="height:6000px;background:#fff"></div><img src="red.png" loading="lazy" width="300" height="200" style="display:block"><div style="height:800px"></div></body>'

test('lazy photo 6000px down is present in the full-page PNG', async () => {
  const r = run(await site(LAZY_PAGE))
  assert.equal(r.status, 0, r.stderr)
  const full = readPng(await readFile(join(r.out, 'root', '400x600-light-full.png')))
  assert.ok(full.height >= 7000)
  assert.ok(near(full.px(100, 6100), [255, 0, 0]), 'photo pixel should be red, got ' + full.px(100, 6100))
  assert.ok(near(full.px(350, 6100), [255, 255, 255]), 'right of the photo stays white')
  assert.equal((await report(r.out)).combos[0].brokenImages, 0)
})

test('a rendered image with a broken URL is reported as 1 broken image; exit code stays 0', async () => {
  const dir = await site('<!doctype html><body><img src="missing.png" width="100" height="50"><img src="red.png" width="30" height="20"></body>')
  const r = run(dir)
  assert.equal(r.status, 0, r.stderr)
  assert.equal((await report(r.out)).combos[0].brokenImages, 1)
  const md = await readFile(join(r.out, 'report.md'), 'utf8')
  const lines = md.split('\n')
  assert.match(lines.find((l) => l.startsWith('| route')), /\| broken images \|$/)
  assert.match(lines.find((l) => l.startsWith('| /')), /\| 1 \|$/)
})

test('a page that keeps growing on scroll ends within the 60-step cap', async () => {
  const dir = await site('<!doctype html><body style="margin:0"><div id="a" style="height:1000px"></div><script>addEventListener("scroll",()=>{const d=document.createElement("div");d.style.height="600px";document.body.appendChild(d)})</script></body>')
  const r = run(dir)
  assert.equal(r.status, 0, r.stderr)
  assert.ok(r.ms < 60000, `took ${r.ms} ms`)
  assert.ok((await report(r.out)).combos[0].full)
})

test('fold shot of a page scrolled with --scroll is the scrolled view, and the scroll is restored', async () => {
  const bands = '<!doctype html><body style="margin:0"><div style="height:300px;background:#00f"></div><div style="height:600px;background:#0f0"></div><div style="height:6000px;background:#00f"></div><img src="red.png" loading="lazy" width="300" height="200" style="display:block"></body>'
  const r = run(await site(bands), ['--scroll', '300'])
  assert.equal(r.status, 0, r.stderr)
  const fold = readPng(await readFile(join(r.out, 'root', '400x600-light-fold.png')))
  assert.ok(near(fold.px(10, 5), [0, 255, 0]), 'fold top is the green band (scrolled 300px), got ' + fold.px(10, 5))
  assert.ok(near(fold.px(10, 595), [0, 255, 0]))
  const full = readPng(await readFile(join(r.out, 'root', '400x600-light-full.png')))
  assert.ok(near(full.px(10, 5), [0, 0, 255]), 'full page starts at the top')
})

test('the full-page shot is taken with movement reduced; the fold shot keeps the movement', async () => {
  // A block that stands aside while movement is allowed, as a name that rises into view does.
  const page = '<!doctype html><style>body{margin:0}div{width:100px;height:100px;background:#f00}@media (prefers-reduced-motion:no-preference){div{margin-left:200px}}</style><div></div>'
  const r = run(await site(page))
  assert.equal(r.status, 0, r.stderr)
  const fold = readPng(await readFile(join(r.out, 'root', '400x600-light-fold.png')))
  const full = readPng(await readFile(join(r.out, 'root', '400x600-light-full.png')))
  assert.ok(near(fold.px(250, 50), [255, 0, 0]), 'fold keeps the movement, got ' + fold.px(250, 50))
  assert.ok(near(full.px(50, 50), [255, 0, 0]), 'full page is at rest, got ' + full.px(50, 50))
})
