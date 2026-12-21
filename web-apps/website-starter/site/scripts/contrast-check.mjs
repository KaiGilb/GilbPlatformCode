#!/usr/bin/env node
// CONTRAST_GATE_01 — WCAG contrast gate for the brand tokens.
//
// `npm run tokens:validate` runs `ajv` (schema shape) AND THEN this script (semantic
// contrast). ajv only proves the JSON is well-formed; it cannot prove the chosen
// colors are legible. This gate computes the WCAG 2.1 contrast ratio for every
// (foreground, background) token pair the design system ACTUALLY uses together and
// fails the build when a pair is below its threshold:
//
//   • body / normal text ...... < 4.5:1  -> FAIL   (WCAG 1.4.3 AA)
//   • large text (>=24px, or >=18.66px bold) and UI component / graphical
//     boundaries ................ < 3.0:1  -> FAIL   (WCAG 1.4.3 large + 1.4.11)
//
// THE PAIR LIST IS THE CONTRACT. It is derived from how the starter's
// components/layouts/pages actually consume the `brand-*` Tailwind utilities
// (grepped at authoring time), NOT from an all-pairs matrix. An all-pairs matrix
// would flag color combinations that never render together (e.g. accent-on-white)
// and force brand-damaging "fixes" to colors that are never actually paired. If a
// fork starts using a new pair, add it here so the gate keeps protecting it.
//
// NOTE on `accent` (#f59e0b in the default tokens): it is currently UNUSED by any
// component (0 usages). It is intentionally absent from the
// pair list below. accent-on-white is 2.15:1 (fails both bars) — so the moment a
// fork uses accent as text or as a text/background surface, it MUST be darkened or
// paired with a dark foreground. A latent-accent guard is included at the bottom:
// if accent ever differs from the shipped default, the fork author is reminded to
// add the real pair(s) it forms. This keeps the gate honest without hard-failing on
// a color nobody renders.

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const TOKENS_PATH = resolve(REPO_ROOT, 'design-tokens.json')

// WCAG thresholds.
const BODY_MIN = 4.5
const LARGE_OR_UI_MIN = 3.0

// The shipped-default accent — used only by the latent-accent reminder below.
const DEFAULT_ACCENT = '#f59e0b'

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
    { name: 'fg text on bg surface', fg: color.fg, bg: color.bg, kind: 'body', usage: 'text-brand-fg on bg-brand-bg (layouts/default.vue, headings, body copy)' },
    { name: 'muted text on bg surface', fg: color.muted, bg: color.bg, kind: 'body', usage: 'text-brand-muted on bg-brand-bg (captions, descriptions, footers)' },
    { name: 'primary link/heading text on bg surface', fg: color.primary, bg: color.bg, kind: 'body', usage: 'text-brand-primary on bg-brand-bg (links, post titles, nav hover)' },
    { name: 'success status text on bg surface', fg: color.success, bg: color.bg, kind: 'body', usage: 'text-brand-success on bg-brand-bg (ContactForm/NewsletterSignup success)' },
    { name: 'danger status text on bg surface', fg: color.danger, bg: color.bg, kind: 'body', usage: 'text-brand-danger on bg-brand-bg (ContactForm/NewsletterSignup error)' },

    // Button label (primaryFg / white) on the primary fill — UI component text.
    { name: 'primaryFg label on primary fill', fg: color.primaryFg, bg: color.primary, kind: 'body', usage: 'text-brand-primaryFg on bg-brand-primary (SiteHero / ContactForm / CTASection buttons)' },

    // Primary-tinted CTA surface: white button face with primary label (CTASection).
    { name: 'primary label on primaryFg CTA face', fg: color.primary, bg: color.primaryFg, kind: 'body', usage: 'accent label on on-accent face (CtaSection inverse button: --site-block-accent on --site-block-on-accent)' },

    // Hairline borders / outlines derived from muted — UI boundary (3:1 bar). These
    // use opacity in-app (border-brand-muted/20) so they are softer in practice; we
    // gate the full-strength token to keep a defensible floor on outlined controls.
    { name: 'muted border on bg surface (UI boundary)', fg: color.muted, bg: color.bg, kind: 'large-or-ui', usage: 'border-brand-muted on bg-brand-bg (card/input outlines, dividers)' },
    { name: 'primary outline on bg surface (UI boundary)', fg: color.primary, bg: color.bg, kind: 'large-or-ui', usage: 'border-brand-primary / ring-brand-primary on bg-brand-bg (featured cards, focus)' },
  ]
}

/** Check one palette; returns { rows, failures }. Exported for tests. */
export function checkPalette(color) {
  const pairs = buildPairs(color)
  const failures = []
  const rows = []
  for (const pair of pairs) {
    const ratio = contrastRatio(pair.fg, pair.bg)
    const min = pair.kind === 'body' ? BODY_MIN : LARGE_OR_UI_MIN
    const pass = ratio >= min
    if (!pass) failures.push({ ...pair, ratio, min })
    rows.push(
      `${pass ? 'PASS' : 'FAIL'}  ${ratio.toFixed(2).padStart(5)}:1  (min ${min.toFixed(1)})  ` +
        `${pair.fg} on ${pair.bg}  — ${pair.name}`,
    )
  }
  return { rows, failures, count: pairs.length }
}

function main() {
  let tokensRaw
  try {
    tokensRaw = JSON.parse(readFileSync(TOKENS_PATH, 'utf8'))
  } catch (err) {
    console.error(`CONTRAST_GATE_01: cannot read/parse design-tokens.json — ${err.message}`)
    process.exit(2)
  }

  const color = tokensRaw?.brand?.color
  if (!color) {
    console.error('CONTRAST_GATE_01: design-tokens.json has no brand.color block')
    process.exit(2)
  }

  const schemes = [['light', color]]
  if (tokensRaw.brand.colorDark) schemes.push(['dark', tokensRaw.brand.colorDark])
  const failures = []
  let total = 0

  console.log('CONTRAST_GATE_01 — WCAG contrast check (pairs derived from real usage):')
  for (const [scheme, palette] of schemes) {
    const r = checkPalette(palette)
    total += r.count
    console.log(`  [${scheme}]`)
    for (const row of r.rows) console.log('  ' + row)
    for (const f of r.failures) failures.push({ ...f, scheme })
  }

  // Latent-accent reminder: accent is unused today, so it forms no pair. If a fork
  // changed accent, remind the author to register the pair(s) it now forms. This is
  // advisory (does not fail the build) because the gate cannot know how it is paired.
  if (color.accent && color.accent.toLowerCase() !== DEFAULT_ACCENT) {
    console.log(
      `  NOTE  accent changed to ${color.accent} — if this fork renders accent as text or as a ` +
        `text-bearing surface, add its real pair(s) to scripts/contrast-check.mjs so the gate covers it.`,
    )
  }

  if (failures.length > 0) {
    console.error('\nCONTRAST_GATE_01: FAILED — the following token pairs are below the WCAG floor:')
    for (const f of failures) {
      console.error(
        `  [${f.scheme}] ${f.fg} on ${f.bg} = ${f.ratio.toFixed(2)}:1 (needs >= ${f.min.toFixed(1)}:1) — ${f.usage}`,
      )
    }
    console.error(
      '\nFix the token in design-tokens.json (darken the foreground or lighten the background) ' +
        'to the nearest value that clears the floor, then re-run `npm run tokens:validate`.',
    )
    process.exit(1)
  }

  console.log(`\nCONTRAST_GATE_01: PASS — all ${total} used token pairs (${schemes.map((x) => x[0]).join(' + ')}) clear the WCAG floor.`)
}

import { pathToFileURL } from 'node:url'
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
