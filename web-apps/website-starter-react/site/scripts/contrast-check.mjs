#!/usr/bin/env node
// CONTRAST_GATE_01: WCAG contrast check of the brand colors (runs in "npm run build").
// Only pairs the starter really draws together are checked: normal text needs 4.5:1,
// large text and control borders 3:1. A new pair in your design: add it in buildPairs.

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { colorFields, onColor } from './tokens.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const TOKENS_PATH = resolve(REPO_ROOT, 'design-tokens.json')

// WCAG thresholds.
const BODY_MIN = 4.5
const LARGE_OR_UI_MIN = 3.0

/** sRGB channel -> linear, per WCAG 2.1 relative-luminance definition. */
function channelToLinear(value8bit) {
  const c = value8bit / 255
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** Relative luminance of a #rgb / #rrggbb hex color. */
function relativeLuminance(hex) {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const r = parseInt(full.slice(0, 2), 16)
  const g = parseInt(full.slice(2, 4), 16)
  const b = parseInt(full.slice(4, 6), 16)
  return 0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b)
}

/** WCAG contrast ratio between two hex colors (1..21). */
function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

/**
 * Build the pair contract from real component usage of the brand tokens.
 * `kind: 'body'` => 4.5 bar; `kind: 'large-or-ui'` => 3.0 bar.
 * The default page surface is `bg` (`bg-brand-bg` on every layout root).
 */
function buildPairs(color) {
  return [
    // Body / normal text on the page surface.
    { name: 'fg text on bg surface', fg: color.fg, bg: color.bg, kind: 'body', usage: 'body copy and headings' },
    { name: 'muted text on bg surface', fg: color.muted, bg: color.bg, kind: 'body', usage: 'captions, descriptions, footer' },
    { name: 'primary link/heading text on bg surface', fg: color.primary, bg: color.bg, kind: 'body', usage: 'links and the current menu item' },
    { name: 'success status text on bg surface', fg: color.success, bg: color.bg, kind: 'body', usage: 'form success message' },
    { name: 'danger status text on bg surface', fg: color.danger, bg: color.bg, kind: 'body', usage: 'form error message' },

    // Button label (primaryFg / white) on the primary fill: UI component text.
    { name: 'primaryFg label on primary fill', fg: color.primaryFg, bg: color.primary, kind: 'body', usage: 'button labels' },

    { name: 'accentFg text on accent fill', fg: color.accentFg ?? onColor(color.accent), bg: color.accent, kind: 'body', usage: 'text on an accent band or button (text-brand-accentFg)' },

    // Primary-tinted CTA surface: white button face with primary label (CTASection).
    { name: 'primary label on primaryFg CTA face', fg: color.primary, bg: color.primaryFg, kind: 'body', usage: 'reversed buttons' },

    // Hairline borders / outlines derived from muted: UI boundary (3:1 bar). These
    // use opacity in-app (border-brand-muted/20) so they are softer in practice; we
    // gate the full-strength token to keep a defensible floor on outlined controls.
    { name: 'muted border on bg surface (UI boundary)', fg: color.muted, bg: color.bg, kind: 'large-or-ui', usage: 'outlines and dividers' },
    { name: 'primary outline on bg surface (UI boundary)', fg: color.primary, bg: color.bg, kind: 'large-or-ui', usage: 'featured cards and focus ring' },
    // What the parts read as --site-block-focus and --site-block-field-border (scripts/tokens.mjs).
    { name: 'focus ring on bg surface', fg: color.primary, bg: color.bg, kind: 'large-or-ui', usage: 'keyboard focus ring' },
    { name: 'form field border on field background', fg: color.muted, bg: color.bg, kind: 'large-or-ui', usage: 'form fields' },
  ]
}

/** The pairs of the colour fields that name a text colour. */
function fieldPairs(color) {
  return colorFields(color, 'color')
    .filter((field) => field.text)
    .map(({ name, color: bg, text }) => ({ name: `field ${name}`, fg: text.startsWith('#') ? text : color[text] ?? onColor(color.accent), bg, kind: 'body', usage: `text on the colour field "${name}"` }))
}

/** The pairs from site.config.ts, with token names turned into this palette's colors. */
export function extraPairs(color, extra = []) {
  return extra.map(({ name, fg, bg, large }) => {
    const hex = (value) => {
      const token = String(value).replace(/^brand-/, '')
      const found = String(value).startsWith('#') ? value : color[token] ?? colorFields(color, 'color').find((f) => `field-${f.name}` === token)?.color
      if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(found ?? '')) {
        throw new Error(`contrastPairs "${name}": "${value}" is not a hex color or a token name.`)
      }
      return found
    }
    return { name, fg: hex(fg), bg: hex(bg), kind: large ? 'large-or-ui' : 'body', usage: 'contrastPairs in site.config.ts' }
  })
}

export const darkPalette = (light, dark) => ({ ...dark, fields: { ...light.fields, ...dark.fields } })

/** Check one palette; returns { rows, failures }. Exported for tests. */
export function checkPalette(color, extra = []) {
  const pairs = [...buildPairs(color), ...fieldPairs(color), ...extraPairs(color, extra)]
  const failures = []
  const rows = []
  for (const pair of pairs) {
    const ratio = contrastRatio(pair.fg, pair.bg)
    const min = pair.kind === 'body' ? BODY_MIN : LARGE_OR_UI_MIN
    const pass = ratio >= min
    if (!pass) failures.push({ ...pair, ratio, min })
    rows.push(
      `${pass ? 'PASS' : 'FAIL'}  ${ratio.toFixed(2).padStart(5)}:1  (min ${min.toFixed(1)})  ` +
        `${pair.fg} on ${pair.bg} : ${pair.name}`,
    )
  }
  return { rows, failures, count: pairs.length }
}

async function main() {
  const { contrastPairs = [] } = await import('../site.config.ts')
  let tokensRaw
  try {
    tokensRaw = JSON.parse(readFileSync(TOKENS_PATH, 'utf8'))
  } catch (err) {
    console.error(`CONTRAST_GATE_01: cannot read/parse design-tokens.json: ${err.message}`)
    process.exit(2)
  }

  const color = tokensRaw?.brand?.color
  if (!color) {
    console.error('CONTRAST_GATE_01: design-tokens.json has no brand.color block')
    process.exit(2)
  }

  const schemes = [['light', color]]
  if (tokensRaw.brand.colorDark) schemes.push(['dark', darkPalette(color, tokensRaw.brand.colorDark)])
  const failures = []
  let total = 0

  console.log('CONTRAST_GATE_01: WCAG contrast check (pairs derived from real usage):')
  for (const [scheme, palette] of schemes) {
    const r = checkPalette(palette, contrastPairs)
    total += r.count
    console.log(`  [${scheme}]`)
    for (const row of r.rows) console.log('  ' + row)
    for (const f of r.failures) failures.push({ ...f, scheme })
  }

  if (failures.length > 0) {
    console.error('\nCONTRAST_GATE_01: FAILED: the following token pairs are below the WCAG floor:')
    for (const f of failures) {
      console.error(
        `  [${f.scheme}] ${f.fg} on ${f.bg} = ${f.ratio.toFixed(2)}:1 (needs >= ${f.min.toFixed(1)}:1): ${f.usage}`,
      )
    }
    console.error(
      '\nFix the token in design-tokens.json (darken the foreground or lighten the background) ' +
        'to the nearest value that clears the floor, then re-run `npm run tokens`.',
    )
    process.exit(1)
  }

  console.log(`\nCONTRAST_GATE_01: PASS: all ${total} used token pairs (${schemes.map((x) => x[0]).join(' + ')}) clear the WCAG floor.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
