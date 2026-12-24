// Draws the share cards (1200 by 630, PNG) that show when a page is shared: one for the site and one
// for each page and post without its own `image`. Text is drawn as shapes, so no browser and no fonts
// of the computer are needed. A card is drawn again only when something in it changes.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openSync } from 'fontkit'
import sharp from 'sharp'
import { readSettings, readTokens } from '../lib/env.mjs'
import { firstFamily, headingWeight, variationAxes } from '../lib/fonts.mjs'
import { loadSite, readConfig } from '../lib/load.mjs'

export const WIDTH = 1200
export const HEIGHT = 630
const MARGIN = 80
const TEXT_WIDTH = WIDTH - 2 * MARGIN
const LINES = 3
/** Raise it when the drawing changes, so cards are drawn again. */
const DRAWING = 2

const require = createRequire(import.meta.url)
const bundled = (weight) => ['latin', 'latin-ext'].map((set) => require.resolve(`@fontsource/inter/files/inter-${set}-${weight}-normal.woff`))

const point = (onCurve, endContour, x, y) => ({ onCurve, endContour, x, y, copy() { return point(this.onCurve, this.endContour, this.x, this.y) } })

/**
 * A variable .woff2 at one weight. fontkit's getVariation() cannot read such a file again once it has
 * unpacked it, so the same is done here on the unpacked font: each letter's points are moved by the
 * font's own variation data.
 */
function woff2Instance(font, settings) {
  font._decompress()
  const { glyf, gvar } = font.directory.tables
  if (!glyf || !gvar) return undefined
  // Unpack the letters before there are any weights: fontkit cannot do both at once.
  if (glyf.transformed && !font._transformedGlyphs) font._transformGlyfTable()
  const coords = font.fvar.axis.map((a) => Math.max(a.minValue, Math.min(a.maxValue, settings[a.axisTag.trim()] ?? a.defaultValue)))
  const at = Object.create(font, { variationCoords: { value: coords }, _glyphs: { value: {} } })
  // fontkit has remembered "no variation" on the font itself: ask its own getter again.
  let proto = Object.getPrototypeOf(font)
  while (!Object.getOwnPropertyDescriptor(proto, '_variationProcessor')) proto = Object.getPrototypeOf(proto)
  Object.defineProperty(at, '_variationProcessor', Object.getOwnPropertyDescriptor(proto, '_variationProcessor'))
  if (!glyf.transformed) return at
  const moved = (id) => {
    const letter = font._transformedGlyphs[id]
    const parts = letter.components
    if (!parts && !letter.points) return letter
    const points = parts ? parts.map((c) => point(true, true, c.dx, c.dy)) : letter.points.map((p) => point(p.onCurve, p.endContour, p.x, p.y))
    // Four more stand for the letter's room; the width comes from the font's width table.
    for (let i = 0; i < 4; i++) points.push(point(false, true, 0, 0))
    at._variationProcessor.transformPoints(id, points)
    return parts ? { ...letter, components: parts.map((c, i) => ({ ...c, dx: points[i].x, dy: points[i].y })) } : { ...letter, points: points.slice(0, -4) }
  }
  at._getBaseGlyph = function (id, characters) {
    if (!this._glyphs[id]) {
      font._getBaseGlyph.call(this, id, characters)
      this._glyphs[id]._decode = () => moved(id)
    }
    return this._glyphs[id]
  }
  return at
}

/** How far a file's weight ("400" or "100 900") is from the one asked for. */
const off = (file, weight) => {
  const [low, high = low] = String(file.weight ?? 400).split(/\s+/).map(Number)
  return Math.max(0, low - weight, weight - high)
}

/** The fonts to try for each letter, first that has it wins: your own heading font, then Inter. */
export function cardFonts(root, font) {
  const family = firstFamily(font.heading ?? font.sans)
  const weight = headingWeight(font)
  const hosted = (font.files ?? []).filter((f) => f.family.toLowerCase() === family.toLowerCase())
  // Upright files if there are any, else the slanted ones; the nearest weight first.
  const upright = hosted.filter((f) => (f.style ?? 'normal') === 'normal')
  const own = (upright.length ? upright : hosted).sort((a, b) => off(a, weight) - off(b, weight)).map((f) => join(root, 'public', f.src))
  // A face that cannot be drawn is left out.
  const open = (file) => {
    try {
      const opened = openSync(file)
      if (!opened.variationAxes?.wght) return opened
      const settings = { wght: weight, ...variationAxes(font.display?.variation) }
      const instance = opened.type === 'WOFF2' ? woff2Instance(opened, settings) : opened.getVariation(settings)
      instance.hasGlyphForCodePoint(97)
      if (opened.type === 'WOFF2') instance.layout('a').glyphs[0].path.toSVG()
      return instance
    } catch {
      return undefined
    }
  }
  const drawn = own.map(open).filter(Boolean)
  const bold = bundled(700)
  const text = bundled(400)
  // Computers' own fonts ('system-ui' and the like) have no file to draw from, and none to ask for.
  const note = drawn.length || /^(system-ui|-apple-system|ui-[a-z-]+|sans-serif|serif|monospace)$/i.test(family)
    ? undefined
    : `Share cards: drawn in Inter, not ${family}: list an upright .woff2 or .ttf file of ${family} in brand.font.files (design-tokens.json).`
  return { title: [...drawn, ...bold.map(open)], text: text.map(open), files: [...own, ...bold, ...text], weight, note }
}

const fontFor = (fonts, code) => fonts.find((f) => f.hasGlyphForCodePoint(code))

/** The text cut into stretches drawn by one font each. A letter no font has is left out. */
function stretches(fonts, text) {
  const out = []
  for (const letter of text.normalize('NFC')) {
    const font = fontFor(fonts, letter.codePointAt(0))
    if (!font) continue
    if (out.at(-1)?.font === font) out.at(-1).text += letter
    else out.push({ font, text: letter })
  }
  return out
}

export function widthOf(fonts, text, size) {
  return stretches(fonts, text).reduce((sum, s) => sum + (s.font.layout(s.text).advanceWidth / s.font.unitsPerEm) * size, 0)
}

function shapes(fonts, text, size, x, y, color) {
  let at = x
  let out = ''
  for (const stretch of stretches(fonts, text)) {
    const scale = size / stretch.font.unitsPerEm
    const run = stretch.font.layout(stretch.text)
    run.glyphs.forEach((glyph, i) => {
      const position = run.positions[i]
      const path = glyph.path.toSVG()
      if (path) out += `<path transform="translate(${(at + position.xOffset * scale).toFixed(2)} ${(y - position.yOffset * scale).toFixed(2)}) scale(${scale} ${-scale})" d="${path}"/>`
      at += position.xAdvance * scale
    })
  }
  return `<g fill="${color}">${out}</g>`
}

function wrap(fonts, words, size, width) {
  const lines = []
  for (const word of words) {
    const last = lines.at(-1)
    // A long word may continue on the next line after its own hyphen.
    const joined = `${last}${last?.endsWith('-') ? '' : ' '}${word}`
    if (last !== undefined && widthOf(fonts, joined, size) <= width) lines[lines.length - 1] = joined
    else lines.push(word)
  }
  return lines
}

/**
 * The size and lines of a title: the largest size at which it takes at most three lines and no word is
 * cut. A title too long even for the smallest size ends with "…" after a whole word. Only a single
 * word wider than the card at the smallest size is cut, as there is no other way to show it.
 */
export function fitTitle(fonts, title, width = TEXT_WIDTH) {
  const words = title.trim().split(/\s+|(?<=\p{L}{2}-)(?=\p{L})/u)
  const widest = (size) => Math.max(...words.map((w) => widthOf(fonts, w, size)))
  for (let size = 84; size >= 44; size -= 4) {
    if (widest(size) > width) continue
    const lines = wrap(fonts, words, size, width)
    if (lines.length <= LINES) return { size, lines }
  }
  let size = 44
  while (size > 30 && widest(size) > width) size -= 2
  const pieces = words.flatMap((word) => {
    const parts = []
    let part = ''
    for (const letter of word) {
      if (part && widthOf(fonts, part + letter, size) > width) {
        parts.push(part)
        part = ''
      }
      part += letter
    }
    return [...parts, part]
  })
  let lines = wrap(fonts, pieces, size, width)
  if (lines.length > LINES) {
    lines = lines.slice(0, LINES)
    const last = lines[LINES - 1].split(' ')
    while (last.length > 1 && widthOf(fonts, `${last.join(' ')}…`, size) > width) last.pop()
    lines[LINES - 1] = `${last.join(' ').replace(/[.,;:!?-]+$/, '')}…`
  }
  return { size, lines }
}

export async function drawCard({ title, name, host, colors, fonts, logo }) {
  const { size, lines } = fitTitle(fonts.title, title)
  const step = size * 1.18
  // The title sits in the middle of the space between the name and the address.
  const top = 190 + (340 - lines.length * step) / 2 + size * 0.95
  const nameX = logo ? MARGIN + logo.width + 20 : MARGIN
  const nameSize = 36
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
<rect width="${WIDTH}" height="${HEIGHT}" fill="${colors.bg}"/>
<rect width="${WIDTH}" height="14" fill="${colors.primary}"/>
${widthOf(fonts.title, name, nameSize) <= WIDTH - MARGIN - nameX ? shapes(fonts.title, name, nameSize, nameX, 118, colors.fg) : ''}
${lines.map((line, i) => shapes(fonts.title, line, size, MARGIN, top + i * step, colors.fg)).join('')}
${shapes(fonts.text, host, 28, MARGIN, HEIGHT - 56, colors.muted)}
</svg>`
  const layers = logo ? [{ input: logo.data, left: MARGIN, top: 74 }] : []
  return sharp(Buffer.from(svg)).composite(layers).flatten({ background: colors.bg }).removeAlpha().png({ compressionLevel: 9 }).toBuffer()
}

async function readLogo(root, brand) {
  const file = brand.identity.logo && join(root, 'public', brand.identity.logo)
  if (!file || !existsSync(file)) return undefined
  const { data, info } = await sharp(file, { density: 300 }).resize({ height: 64, width: 320, fit: 'inside' }).png().toBuffer({ resolveWithObject: true })
  return { data, width: info.width }
}

export async function buildCards(root = process.cwd()) {
  const { brand } = readTokens(root)
  const { locales, shareCard } = await readConfig(root)
  const folder = join(root, 'public/_og')
  const save = (site, routes) => {
    mkdirSync(join(root, 'app/generated'), { recursive: true })
    writeFileSync(join(root, 'app/generated/cards.json'), `${JSON.stringify({ site, routes }, null, 2)}\n`)
  }
  // Share pictures are off: nothing is drawn, and cards drawn earlier are not published.
  if (shareCard.off) {
    rmSync(folder, { recursive: true, force: true })
    save(null, {})
    return { drawn: 0, cards: 0 }
  }
  const { siteUrl } = readSettings(root)
  const { pages } = loadSite(root, { locales })
  const fonts = cardFonts(root, brand.font)
  const logo = await readLogo(root, brand)
  const host = new URL(siteUrl).host
  const name = brand.identity.siteName
  mkdirSync(folder, { recursive: true })
  const base = createHash('sha256')
    .update(JSON.stringify([DRAWING, name, host, brand.color, fonts.weight, brand.font.display?.variation]))
    .update(logo?.data ?? '')
  for (const file of fonts.files) base.update(readFileSync(file))
  const seed = base.digest('hex')

  const used = new Set()
  let drawn = 0
  async function card(label, title) {
    const file = `${label}-${createHash('sha256').update(seed + title).digest('hex').slice(0, 10)}.png`
    if (!used.has(file) && !existsSync(join(folder, file))) {
      writeFileSync(join(folder, file), await drawCard({ title, name, host, colors: brand.color, fonts, logo }))
      drawn++
    }
    used.add(file)
    return { url: `/_og/${file}`, width: WIDTH, height: HEIGHT, type: 'image/png', alt: title === name ? name : `${title} | ${name}` }
  }

  let siteCard
  if (shareCard.path) {
    const { width, height, format } = await sharp(join(root, 'public', shareCard.path)).metadata()
    siteCard = { url: shareCard.path, width, height, type: `image/${format === 'jpg' ? 'jpeg' : format}`, alt: shareCard.alt || name }
  } else {
    siteCard = await card('site', brand.identity.tagline || name)
  }
  const routes = {}
  for (const page of pages) {
    if (page.meta.image || page.meta.noindex || !page.meta.title) continue
    // Your own card for the whole site replaces the drawn ones.
    if (shareCard.path) continue
    const label = page.route.replace(/^\/|\/$/g, '').replaceAll('/', '-').replace(/[^a-z0-9-]/gi, '').slice(0, 60) || 'home'
    routes[page.route] = await card(label, page.meta.title)
  }
  for (const file of readdirSync(folder)) if (!used.has(file)) rmSync(join(folder, file))
  save(siteCard, routes)
  // Nothing drawn (a card of your own): nothing to say about its font.
  return { drawn, cards: used.size, note: used.size ? fonts.note : undefined }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { drawn, cards, note } = await buildCards()
  console.log(`Share cards: ${cards}, ${drawn} drawn now.`)
  if (note) console.log(note)
}
