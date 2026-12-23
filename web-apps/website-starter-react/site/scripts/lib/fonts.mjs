// Fonts from design-tokens.json: the @font-face rules, and for each a stand-in face made from a
// font every computer has, sized to take the same room, so text does not jump when the font arrives.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { openSync } from 'fontkit'

export const firstFamily = (stack) => stack.split(',')[0].trim().replace(/["']/g, '')

export function headingWeight(font) {
  if (font.headingWeight) return Number(font.headingWeight)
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

/** size-adjust and line metrics that make the stand-in take the room of the real font. */
export function fallbackMetrics(font, standIn, bold) {
  const base = STAND_INS[standIn]
  const table = bold ? base.bold : base.regular
  let real = 0
  let fake = 0
  for (const letter of SAMPLE) {
    real += font.glyphForCodePoint(letter.codePointAt(0)).advanceWidth / font.unitsPerEm
    fake += table[letter === ' ' ? 26 : letter.charCodeAt(0) - 97] / 1000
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

const FORMATS = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' }
const coversLatin = (range) => !range || /U\+0{1,4}(?![0-9a-f])/i.test(range)

/** @returns {{ css: string, stack: (stack: string) => string }} */
export function fontFaces(font, { root, open = openSync }) {
  const rules = []
  const withFallback = new Set()
  const stacks = [font.sans, font.serif, font.heading ?? font.sans]
  for (const [index, file] of (font.files ?? []).entries()) {
    const where = `design-tokens.json: brand.font.files[${index}]`
    const { family, src, weight, style = 'normal', unicodeRange } = file
    if (!family || !src || !weight) throw new Error(`${where} needs family, src and weight.`)
    if (/["'{};<>]/.test(family + src + style + weight + (unicodeRange ?? ''))) throw new Error(`${where} holds a character that does not belong there.`)
    const format = FORMATS[src.split('.').pop().toLowerCase()]
    const path = join(root, 'public', src)
    if (!src.startsWith('/') || !format || !existsSync(path)) throw new Error(`${where}: src must be a font file in public/, such as /fonts/name.woff2 (got ${src}).`)
    const range = unicodeRange ? `\n  unicode-range: ${unicodeRange};` : ''
    rules.push(`@font-face {\n  font-family: '${family}';\n  src: url('${src}') format('${format}');\n  font-weight: ${weight};\n  font-style: ${style};\n  font-display: swap;${range}\n}`)
    if (!coversLatin(unicodeRange)) continue

    // A serif stack gets a serif stand-in.
    const used = stacks.find((s) => firstFamily(s).toLowerCase() === family.toLowerCase()) ?? ''
    const standIn = /(^|,)\s*serif\s*(,|$)/.test(used) ? 'Times New Roman' : 'Arial'
    const bold = Number(String(weight).split(/\s+/)[0]) >= 600
    const local = [standIn, bold ? 'Bold' : '', style === 'italic' ? 'Italic' : ''].filter(Boolean).join(' ')
    const metrics = Object.entries(fallbackMetrics(open(path), standIn, bold)).map(([k, v]) => `  ${k}: ${v};`).join('\n')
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
