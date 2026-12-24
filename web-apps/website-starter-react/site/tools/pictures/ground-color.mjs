#!/usr/bin/env node
// The colour of a photo's ground, and whether the photo can stand on a field of that colour.
//   node tools/pictures/ground-color.mjs <picture...>
//
// The picture is made small (at most 400 pixels on its long side), which takes away grain, and the two
// outermost rows of pixels along each edge are read. The field colour is the median of all four edges.
// A side's difference is the largest Delta E (CIE76: the distance in Lab) of a pixel on it from that
// colour. About 2 is the smallest difference an eye sees; up to EVEN a side passes.
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'

export const EVEN = 5
const SIDES = ['top', 'right', 'bottom', 'left']
const BAND = 2

const linear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
/** sRGB to CIE Lab, white D65. */
function lab([r, g, b]) {
  const [R, G, B] = [r, g, b].map(linear)
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116)
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047)
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B)
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}
export const deltaE = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]))

const median = (values) => values.sort((a, b) => a - b)[values.length >> 1]
const hex = (color) => `#${color.map((v) => v.toString(16).padStart(2, '0')).join('')}`

/** @returns {Promise<{ color: string, sides: Record<string, number>, seeThrough: boolean }>} */
export async function groundColor(file) {
  const { data, info } = await sharp(file)
    .rotate()
    .resize(400, 400, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const at = (x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
  const edges = { top: [], right: [], bottom: [], left: [] }
  for (let d = 0; d < Math.min(BAND, width, height); d++) {
    for (let x = 0; x < width; x++) {
      edges.top.push(at(x, d))
      edges.bottom.push(at(x, height - 1 - d))
    }
    for (let y = 0; y < height; y++) {
      edges.left.push(at(d, y))
      edges.right.push(at(width - 1 - d, y))
    }
  }
  const all = SIDES.flatMap((side) => edges[side])
  const solid = all.filter((p) => p[3] > 250)
  // A picture with see-through edges, such as a cut-out, has no ground of its own.
  const seeThrough = solid.length < all.length / 2
  const color = [0, 1, 2].map((i) => median((solid.length ? solid : all).map((p) => p[i])))
  const sides = Object.fromEntries(SIDES.map((side) => [side, edges[side].reduce((most, p) => (p[3] > 250 ? Math.max(most, deltaE(p.slice(0, 3), color)) : most), 0)]))
  return { color: hex(color), sides, seeThrough }
}

export function report(name, { color, sides, seeThrough }) {
  if (seeThrough) return `${name}: the edges are see-through: it has no ground, and can stand on any colour.`
  const uneven = SIDES.filter((side) => sides[side] > EVEN)
  const verdict = uneven.length ? `uneven on the ${uneven.join(', ')}: an edge will show` : 'even: safe on a field of this colour'
  return `${name}: ${color}  (difference ${SIDES.map((side) => `${side} ${sides[side].toFixed(1)}`).join(', ')})  ${verdict}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2)
  if (!files.length) {
    console.error('Use: node tools/pictures/ground-color.mjs <picture...>')
    process.exit(2)
  }
  for (const file of files) {
    try {
      console.log(report(basename(file), await groundColor(file)))
    } catch (error) {
      console.error(`${basename(file)}: cannot be read (${error.message.split('\n')[0]}).`)
      process.exitCode = 1
    }
  }
}
