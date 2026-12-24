#!/usr/bin/env node
// Cuts one object off a flat, even ground: node tools/pictures/cut-out.mjs <file in pictures/> [--shadow keep|drop]
// writes pictures/<name>-cut.webp with a transparent ground. sharp only: no service, nothing is sent anywhere.
// What it can and cannot cut: README.md in this folder.
import { existsSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

export class CutError extends Error {}

const UNEVEN = 'The ground is not flat and even, so nothing was cut.'
const CROPPED = 'The object touches three or more edges of the picture, so nothing was cut.'

/** A smooth surface (quadratic) through the ground colour, one channel at a time: studio grounds fade a little. */
const terms = (x, y) => [1, x, y, x * x, x * y, y * y]

function solve(rows, values) {
  const n = 6
  const m = Array.from({ length: n }, () => new Array(n + 1).fill(0))
  rows.forEach((row, k) => {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) m[i][j] += row[i] * row[j]
      m[i][n] += row[i] * values[k]
    }
  })
  for (let i = 0; i < n; i++) m[i][i] += 1e-6
  for (let i = 0; i < n; i++) {
    for (let r = i + 1; r < n; r++) {
      const f = m[r][i] / m[i][i]
      for (let c = i; c <= n; c++) m[r][c] -= f * m[i][c]
    }
  }
  const out = new Array(n).fill(0)
  for (let i = n - 1; i >= 0; i--) {
    let sum = m[i][n]
    for (let j = i + 1; j < n; j++) sum -= m[i][j] * out[j]
    out[i] = sum / m[i][i]
  }
  return out
}

const median = (list) => list.sort((a, b) => a - b)[list.length >> 1]

/** The ground, read from the edges; what does not fit it (the object, its shadow) is left out of the fit. */
function groundFrom(px, width, height) {
  const ring = []
  const depth = Math.max(2, Math.round(Math.min(width, height) * 0.02))
  const step = Math.max(1, Math.round(Math.min(width, height) / 400))
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (x >= depth && x < width - depth && y >= depth && y < height - depth) continue
      const i = (y * width + x) * 3
      ring.push({ row: terms(x / width, y / height), c: [px[i], px[i + 1], px[i + 2]] })
    }
  }
  const middle = [0, 1, 2].map((c) => median(ring.map((p) => p.c[c])))
  let inliers = ring.filter((p) => Math.hypot(...p.c.map((v, c) => v - middle[c])) < 40)
  let fit
  for (let round = 0; round < 4; round++) {
    if (inliers.length < ring.length * 0.4) throw new CutError(UNEVEN)
    fit = [0, 1, 2].map((c) => solve(inliers.map((p) => p.row), inliers.map((p) => p.c[c])))
    const off = (p) => Math.hypot(...p.c.map((v, c) => v - p.row.reduce((s, t, i) => s + t * fit[c][i], 0)))
    inliers = ring.filter((p) => off(p) < [30, 20, 14, 12][round])
  }
  if (inliers.length < ring.length * 0.5) throw new CutError(UNEVEN)
  const errors = inliers.map((p) => Math.hypot(...p.c.map((v, c) => v - p.row.reduce((s, t, i) => s + t * fit[c][i], 0))))
  return { fit, noise: median(errors) }
}

/** Gives each pixel of a yes-or-no picture the answer of most pixels in the square around it. */
function even(mask, width, height, r) {
  const sums = new Int32Array((width + 1) * (height + 1))
  for (let y = 0; y < height; y++) {
    let row = 0
    for (let x = 0; x < width; x++) {
      row += mask[y * width + x]
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row
    }
  }
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - r) * (width + 1)
    const bottom = Math.min(height, y + r + 1) * (width + 1)
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - r)
      const right = Math.min(width, x + r + 1)
      const count = sums[bottom + right] - sums[bottom + left] - sums[top + right] + sums[top + left]
      const all = ((bottom - top) / (width + 1)) * (right - left)
      mask[y * width + x] = count * 2 > all ? 1 : 0
    }
  }
}

/** Spreads the value of the seed pixels outwards, `reach` steps: each pixel learns its nearest seed. */
function nearest(seed, width, height, reach) {
  const from = new Int32Array(width * height).fill(-1)
  let edge = []
  for (let i = 0; i < from.length; i++) if (seed(i)) from[i] = i
  for (let i = 0; i < from.length; i++) if (from[i] === i && neighbours(i, width, height).some((j) => from[j] < 0)) edge.push(i)
  for (let step = 0; step < reach; step++) {
    const next = []
    for (const i of edge) {
      for (const j of neighbours(i, width, height)) {
        if (from[j] >= 0) continue
        from[j] = from[i]
        next.push(j)
      }
    }
    edge = next
  }
  return from
}

function neighbours(i, width, height) {
  const x = i % width
  const found = []
  if (x > 0) found.push(i - 1)
  if (x < width - 1) found.push(i + 1)
  if (i >= width) found.push(i - width)
  if (i < width * (height - 1)) found.push(i + width)
  return found
}

/** Pixels joined to each other that pass the test, as lists. */
function regions(test, width, height) {
  const seen = new Uint8Array(width * height)
  const found = []
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || !test(start)) continue
    const list = [start]
    seen[start] = 1
    for (let at = 0; at < list.length; at++) {
      for (const j of neighbours(list[at], width, height)) {
        if (!seen[j] && test(j)) {
          seen[j] = 1
          list.push(j)
        }
      }
    }
    found.push(list)
  }
  return found
}

/**
 * Where the picture is the ground in shade. A shadow is not simply a darker ground: warm light from the
 * object and the sky colour it. So its colour is learned from the picture: the large, even, darker field
 * beside the ground. A pixel is shade when it lies on the way from the ground to that colour.
 */
function shadowOf(px, ground, off, light, { width, height, near, noise, differ }) {
  const size = width * height
  const even = Math.max(9, noise * 5)
  const darker = (i) => light[i] > 0.2 && light[i] < 0.93 && off[i] >= near && [0, 1, 2].every((c) => px[i * 3 + c] <= ground[i * 3 + c] + 12)
  const calm = (i) => {
    const x = i % width
    return x > 1 && x < width - 2 && i >= 2 * width && i < size - 2 * width && [2, -2, 2 * width, -2 * width].every((d) => differ(i, i + d) < even)
  }
  const plain = new Uint8Array(size)
  for (let i = 0; i < size; i++) plain[i] = darker(i) && calm(i) ? 1 : 0
  // Only a field that lies beside the bare ground can be its shadow: a dark drink inside a cup cannot.
  const reach = Math.max(6, Math.round(Math.max(width, height) / 120))
  const fromGround = nearest((i) => off[i] < near, width, height, reach)
  const fields = regions((i) => plain[i] === 1, width, height).filter((list) => list.length > size * 0.002 && list.some((i) => fromGround[i] >= 0))
  const colours = fields.map((list) => [0, 1, 2].map((c) => median(list.map((i) => Math.max(0, ground[i * 3 + c] - px[i * 3 + c]) / Math.max(1, ground[i * 3 + c])))))
  // A plain darkening is always one way down from the ground.
  colours.push([0.6, 0.6, 0.6])

  const shaded = new Uint8Array(size)
  for (let i = 0; i < size; i++) {
    if (light[i] <= 0.15) continue
    for (const colour of colours) {
      let dot = 0
      let square = 0
      for (let c = 0; c < 3; c++) {
        const fall = colour[c] * ground[i * 3 + c]
        dot += (ground[i * 3 + c] - px[i * 3 + c]) * fall
        square += fall * fall
      }
      const depth = Math.max(0, Math.min(1.35, dot / (square || 1)))
      let miss = 0
      for (let c = 0; c < 3; c++) miss += (ground[i * 3 + c] * (1 - depth * colour[c]) - px[i * 3 + c]) ** 2
      if (Math.sqrt(miss) < near + 14) {
        shaded[i] = 1
        break
      }
    }
  }
  for (const list of fields) for (const i of list) shaded[i] = 1

  // A shadow is smooth and large, baked crust of the same colour is not. So shade counts in smooth
  // fields, and a few pixels beyond them and the bare ground: enough to cross the shadow's own edge.
  const smooth = regions((i) => shaded[i] === 1 && calm(i), width, height).filter((list) => list.length > size * 0.001)
  const seed = new Uint8Array(size)
  for (let i = 0; i < size; i++) seed[i] = off[i] < near ? 1 : 0
  for (const list of smooth) for (const i of list) seed[i] = 1
  const close = nearest((i) => seed[i] === 1, width, height, Math.max(3, Math.round(Math.max(width, height) / 250)))
  for (let i = 0; i < size; i++) if (close[i] < 0) shaded[i] = 0
  return shaded
}

/**
 * @param {Buffer | string} input the picture
 * @returns the cut object as {data (RGBA), width, height}
 */
export async function cutOut(input, { shadow = 'keep' } = {}) {
  const { data: px, info } = await sharp(input).rotate().flatten({ background: '#ffffff' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const size = width * height
  const { fit, noise } = groundFrom(px, width, height)
  const near = Math.max(10, noise * 4)

  const ground = new Float32Array(size * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const row = terms(x / width, y / height)
      for (let c = 0; c < 3; c++) ground[(y * width + x) * 3 + c] = row.reduce((s, t, i) => s + t * fit[c][i], 0)
    }
  }

  // For each pixel: how far from the ground, and how much light is left if it is the ground in shade.
  const off = new Float32Array(size)
  const light = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const p = i * 3
    let dot = 0
    let square = 0
    for (let c = 0; c < 3; c++) {
      dot += px[p + c] * ground[p + c]
      square += ground[p + c] ** 2
    }
    off[i] = Math.hypot(px[p] - ground[p], px[p + 1] - ground[p + 1], px[p + 2] - ground[p + 2])
    light[i] = Math.min(1, dot / square)
  }

  const differ = (i, j) => Math.hypot(px[i * 3] - px[j * 3], px[i * 3 + 1] - px[j * 3 + 1], px[i * 3 + 2] - px[j * 3 + 2])
  const shaded = shadowOf(px, ground, off, light, { width, height, near, noise, differ })
  const passable = (i) => off[i] < near || shaded[i] === 1

  // Inwards from the edges, never across a sharp change: that is the object's own outline.
  const back = new Uint8Array(size)
  const queue = []
  const take = (i) => {
    back[i] = 1
    queue.push(i)
  }
  for (let x = 0; x < width; x++) for (const i of [x, (height - 1) * width + x]) if (!back[i] && passable(i)) take(i)
  for (let y = 0; y < height; y++) for (const i of [y * width, y * width + width - 1]) if (!back[i] && passable(i)) take(i)
  for (let at = 0; at < queue.length; at++) {
    const i = queue[at]
    for (const j of neighbours(i, width, height)) if (!back[j] && passable(j) && (off[j] < near || differ(i, j) < 45)) take(j)
  }

  // Ground seen through a handle: enclosed, sizeable, and the very colour of the ground, not merely like it.
  for (const list of regions((i) => !back[i] && off[i] < near, width, height)) {
    if (list.length < size * 0.0008) continue
    const mean = list.reduce((s, i) => s + off[i], 0) / list.length
    if (mean < Math.max(5, noise * 2)) for (const i of list) back[i] = 1
  }

  // Specks of grain are not the object.
  const parts = regions((i) => !back[i], width, height)
  const largest = parts.reduce((m, list) => Math.max(m, list.length), 0)
  if (largest < size * 0.005) throw new CutError('No object was found on the ground, so nothing was cut.')
  for (const list of parts) if (list.length < largest * 0.02) for (const i of list) back[i] = 1

  const side = (from, to, step) => {
    let count = 0
    for (let i = from; i <= to; i += step) count += back[i] ? 0 : 1
    return count > ((to - from) / step) * 0.01
  }
  const touched = [side(0, width - 1, 1), side(size - width, size - 1, 1), side(0, size - width, width), side(width - 1, size - 1, width)]
  if (touched.filter(Boolean).length >= 3) throw new CutError(CROPPED)

  // A ragged outline is evened out: each pixel goes with most of those around it.
  even(back, width, height, Math.max(1, Math.round(Math.max(width, height) / 350)))

  // The outline, a few pixels wide, is part object and part ground: work out how much of each.
  const band = Math.max(2, Math.round(Math.max(width, height) / 700))
  const toBack = nearest((i) => back[i] === 1, width, height, band)
  const toObject = nearest((i) => back[i] === 0, width, height, band)
  const edge = (i) => (back[i] ? toObject[i] >= 0 : toBack[i] >= 0)
  const inner = nearest((i) => !back[i] && toBack[i] < 0, width, height, band * 3)
  const outer = nearest((i) => back[i] === 1 && toObject[i] < 0, width, height, band * 3)

  /** The see-through black that darkens a new ground as the shadow darkened the old one. */
  const fade = Math.round(Math.min(width, height) * 0.06)
  const shade = (i) => {
    if (shadow !== 'keep') return 0
    const dark = 1 - light[i]
    if (dark < 0.035) return 0
    // A shadow that runs out of the picture ends softly, not in a straight line.
    const x = i % width
    const y = (i / width) | 0
    const room = Math.min(x, y, width - 1 - x, height - 1 - y)
    return Math.min(1, (dark - 0.035) * 1.04) * Math.min(1, room / fade)
  }

  const out = Buffer.alloc(size * 4)
  for (let i = 0; i < size; i++) {
    let alpha = back[i] ? 0 : 1
    let colour = [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]]
    let under = back[i] ? shade(i) : 0
    if (edge(i)) {
      const object = inner[i]
      const behind = outer[i]
      if (object >= 0 && behind >= 0) {
        const f = [0, 1, 2].map((c) => px[object * 3 + c])
        const g = [0, 1, 2].map((c) => px[behind * 3 + c])
        const span = f.reduce((s, v, c) => s + (v - g[c]) ** 2, 0)
        if (span > 900) {
          alpha = Math.max(0, Math.min(1, f.reduce((s, v, c) => s + (colour[c] - g[c]) * (v - g[c]), 0) / span))
          // Too little contrast either way is read as all or nothing, so no faint ring stays.
          alpha = alpha < 0.08 ? 0 : alpha > 0.92 ? 1 : (alpha - 0.08) / 0.84
        }
        // The ground's colour is taken out of the outline: its pixels get the object's own.
        if (alpha < 1 || !back[i]) colour = colour.map((v, c) => (span > 900 && alpha === 1 && inside(colour, f, g) ? v : f[c]))
        under = shade(behind)
      }
    }
    const whole = alpha + (1 - alpha) * under
    for (let c = 0; c < 3; c++) out[i * 4 + c] = whole ? Math.round((colour[c] * alpha) / whole) : 0
    out[i * 4 + 3] = Math.round(whole * 255)
  }
  return trim(out, width, height)
}

/** Whether a colour is nearer the object's than the ground's. */
const inside = (colour, f, g) => colour.reduce((s, v, c) => s + (v - f[c]) ** 2, 0) < colour.reduce((s, v, c) => s + (v - g[c]) ** 2, 0)

/** To the object (and its shadow), with a small margin. */
function trim(rgba, width, height) {
  let [left, top, right, bottom] = [width, height, -1, -1]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] < 10) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  const margin = Math.round(Math.max(right - left, bottom - top) * 0.03)
  left = Math.max(0, left - margin)
  top = Math.max(0, top - margin)
  right = Math.min(width - 1, right + margin)
  bottom = Math.min(height - 1, bottom + margin)
  const w = right - left + 1
  const h = bottom - top + 1
  const data = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++) rgba.copy(data, y * w * 4, ((top + y) * width + left) * 4, ((top + y) * width + left + w) * 4)
  return { data, width: w, height: h }
}

export async function run(args, root = process.cwd()) {
  const at = args.indexOf('--shadow')
  const shadow = at >= 0 ? args[at + 1] : 'keep'
  const names = args.filter((_, i) => at < 0 || (i !== at && i !== at + 1))
  if (names.length !== 1 || !['keep', 'drop'].includes(shadow)) throw new CutError('Use: node tools/pictures/cut-out.mjs <file in pictures/> [--shadow keep|drop]')
  const name = basename(names[0])
  const source = join(root, 'pictures', name)
  if (!existsSync(source)) throw new CutError(`There is no picture "${name}" in the folder pictures/.`)
  const cut = await cutOut(source, { shadow })
  const target = `${name.slice(0, -extname(name).length)}-cut.webp`
  await sharp(cut.data, { raw: { width: cut.width, height: cut.height, channels: 4 } }).webp({ quality: 90, alphaQuality: 100 }).toFile(join(root, 'pictures', target))
  return { target, width: cut.width, height: cut.height }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).then(
    ({ target, width, height }) => console.log(`Wrote pictures/${target}, ${width} x ${height}. Look at it on the new colour before you use it.`),
    (error) => {
      console.error(error instanceof CutError ? error.message : error)
      process.exitCode = 1
    },
  )
}
