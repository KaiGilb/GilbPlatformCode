// Fonts from design-tokens.json: the @font-face rules, and for each a stand-in face made from a
// font every computer has, sized to take the same room, so text does not jump when the font arrives.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { openSync } from 'fontkit'

export const firstFamily = (stack) => stack.split(',')[0].trim().replace(/["']/g, '')

export function headingWeight(font) {
  if (font.headingWeight) return Number(font.headingWeight)
  if (font.display?.weight) return Number(font.display.weight)
  const family = firstFamily(font.heading ?? font.sans).toLowerCase()
  const file = font.files?.find((f) => f.family.toLowerCase() === family)
  if (!file) return 700
  const [low, high = low] = String(file.weight).split(/\s+/).map(Number)
  return Math.min(Math.max(700, low), high)
}

export function fontsToPreload(brand) {
  const { font } = brand
  return [
    { family: firstFamily(font.sans), weight: 400 },
    { family: firstFamily(font.heading ?? font.sans), weight: headingWeight(font) },
  ]
}

// Letter widths (per 1000) of the metric twins of Arial and Times New Roman, a to z, then the space.
const widths = (letters) => letters.split(' ').map(Number)
const STAND_INS = {
  Arial: { ascent: 0.905, descent: 0.212, gap: 0.033, regular: widths('556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 278'), bold: widths('556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 278') },
  'Times New Roman': { ascent: 0.891, descent: 0.216, gap: 0.042, regular: widths('444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 500 722 500 500 444 250'), bold: widths('500 556 444 556 444 333 500 556 278 333 556 278 833 556 500 556 556 444 389 333 556 500 722 500 500 444 250') },
}
const SAMPLE = 'the quick brown fox jumps over a lazy dog and then we wait at the old stone gate for the rest of the day to end '
// The same for capitals A to Z, for a display face set in capitals.
const CAPITALS = {
  Arial: { regular: widths('667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611'), bold: widths('722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611') },
  'Times New Roman': { regular: widths('722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611'), bold: widths('722 667 722 722 667 611 778 778 389 500 778 667 944 722 778 611 778 722 556 667 722 722 1000 722 722 667') },
}

/** size-adjust and line metrics that make the stand-in take the room of the real font. */
export function fallbackMetrics(font, standIn, bold, { capitals = false, advance = (code) => font.glyphForCodePoint(code).advanceWidth } = {}) {
  const base = STAND_INS[standIn]
  const table = bold ? base.bold : base.regular
  const upper = CAPITALS[standIn][bold ? 'bold' : 'regular']
  let real = 0
  let fake = 0
  for (const letter of capitals ? SAMPLE.toUpperCase() : SAMPLE) {
    real += advance(letter.codePointAt(0)) / font.unitsPerEm
    fake += (letter === ' ' ? table[26] : capitals ? upper[letter.charCodeAt(0) - 65] : table[letter.charCodeAt(0) - 97]) / 1000
  }
  const size = real / fake
  const percent = (value) => `${Number((value * 100).toFixed(2))}%`
  return {
    'size-adjust': percent(size),
    'ascent-override': percent(font.ascent / font.unitsPerEm / size),
    'descent-override': percent(Math.abs(font.descent) / font.unitsPerEm / size),
    'line-gap-override': percent(font.lineGap / font.unitsPerEm / size),
  }
}

/** '"wdth" 135, "opsz" 72' -> { wdth: 135, opsz: 72 } */
export function variationAxes(text) {
  if (text === undefined) return {}
  const axis = /^\s*(["'])([A-Za-z]{4})\1\s+(-?[0-9]+(?:\.[0-9]+)?)\s*$/
  return Object.fromEntries(
    String(text).split(',').map((part) => {
      const found = axis.exec(part)
      if (!found) throw new Error(`design-tokens.json: brand.font.display.variation must be like "wdth" 135 (got ${text}).`)
      return [found[2], Number(found[3])]
    }),
  )
}

/** Letter widths of a variable font at these axis values, read from its width tables: fontkit cannot make the instance of a .woff2. */
export function advanceAt(font, settings) {
  if (!font.fvar || !font.HVAR) return undefined
  font.variationCoords = font.fvar.axis.map(({ axisTag, minValue, maxValue, defaultValue }) => Math.max(minValue, Math.min(maxValue, settings[axisTag.trim()] ?? defaultValue)))
  const { metrics } = font.hmtx
  return (code) => {
    const glyph = font._cmapProcessor.lookup(code)
    return metrics.get(Math.min(glyph, metrics.length - 1)).advance + font._variationProcessor.getAdvanceAdjustment(glyph, font.HVAR)
  }
}

const FORMATS = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' }
const coversLatin = (range) => !range || /U\+0{1,4}(?![0-9a-f])/i.test(range)

/** @returns {{ css: string, stack: (stack: string) => string }} */
export function fontFaces(font, { root, open = openSync }) {
  const rules = []
  const withFallback = new Set()
  const stacks = [font.sans, font.serif, font.heading ?? font.sans]
  const display = font.display ?? {}
  const displayFamily = firstFamily(font.heading ?? font.sans).toLowerCase()
  // A face of its own for display: its stand-in is measured as the headlines are set.
  const ownFace = displayFamily !== firstFamily(font.sans).toLowerCase()
  const axes = variationAxes(display.variation)
  for (const [index, file] of (font.files ?? []).entries()) {
    const where = `design-tokens.json: brand.font.files[${index}]`
    const { family, src, weight, style = 'normal', unicodeRange } = file
    if (!family || !src || !weight) throw new Error(`${where} needs family, src and weight.`)
    if (/["'{};<>]/.test(family + src + style + weight + (unicodeRange ?? ''))) throw new Error(`${where} holds a character that does not belong there.`)
    const format = FORMATS[src.split('.').pop().toLowerCase()]
    const path = join(root, 'public', src)
    if (!src.startsWith('/') || !format || !existsSync(path)) throw new Error(`${where}: src must be a font file in public/, such as /fonts/name.woff2 (got ${src}).`)
    const range = unicodeRange ? `\n  unicode-range: ${unicodeRange};` : ''
    const shown = family.toLowerCase() === displayFamily
    // Set on the face, so it holds wherever the family is used. font-stretch is for browsers without the other.
    const variation = shown && display.variation ? `\n  font-variation-settings: ${Object.entries(axes).map(([tag, value]) => `"${tag}" ${value}`).join(', ')};${axes.wdth ? `\n  font-stretch: ${axes.wdth}%;` : ''}` : ''
    rules.push(`@font-face {\n  font-family: '${family}';\n  src: url('${src}') format('${format}');\n  font-weight: ${weight};\n  font-style: ${style};\n  font-display: swap;${variation}${range}\n}`)
    if (!coversLatin(unicodeRange)) continue

    // A serif stack gets a serif stand-in.
    const used = stacks.find((s) => firstFamily(s).toLowerCase() === family.toLowerCase()) ?? ''
    const standIn = /(^|,)\s*serif\s*(,|$)/.test(used) ? 'Times New Roman' : 'Arial'
    const asDisplay = shown && ownFace && font.display !== undefined
    const at = asDisplay ? headingWeight(font) : 400
    const bold = (asDisplay ? at : Number(String(weight).split(/\s+/)[0])) >= 600
    const local = [standIn, bold ? 'Bold' : '', style === 'italic' ? 'Italic' : ''].filter(Boolean).join(' ')
    const opened = open(path)
    const advance = shown && font.display !== undefined ? advanceAt(opened, { wght: at, ...axes }) : undefined
    const measured = fallbackMetrics(opened, standIn, bold, { capitals: asDisplay && Boolean(display.capitals), ...(advance ? { advance } : {}) })
    const metrics = Object.entries(measured).map(([k, v]) => `  ${k}: ${v};`).join('\n')
    rules.push(`@font-face {\n  font-family: '${family} fallback';\n  src: local('${local}');\n  font-weight: ${weight};\n  font-style: ${style};\n${metrics}${range}\n}`)
    withFallback.add(family.toLowerCase())
  }
  const stack = (value) =>
    value
      .split(',')
      .map((part) => part.trim())
      .flatMap((part) => {
        const name = part.replace(/["']/g, '')
        return withFallback.has(name.toLowerCase()) ? [part, `'${name} fallback'`] : [part]
      })
      .join(', ')
  return { css: rules.join('\n'), stack }
}
