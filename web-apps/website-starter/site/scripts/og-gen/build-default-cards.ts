// Default OG card generator — the site-wide, per-locale social-share cards (OGCARD_BRANDED_01 /
// OGCARD_LOCALE_01 / OGCARD_8BIT_01).
//
// Composes the branded default Open Graph card every page falls back to when it has no per-page
// image. Unlike a client fork (which ships real brand imagery), the STARTER has no brand hero
// art, so this card is PURELY TOKENIZED — it auto-brands from design-tokens.json:
//   - background / accent bar / foreground colours  ← brand.color
//   - wordmark (uppercased siteName)                ← brand.identity.siteName
//   - tagline                                       ← brand.identity.tagline
//                                                     (per-locale: brand.identity.taglineByLocale)
// A fresh fork therefore inherits a WORKING, NON-BLANK, on-brand card per locale the instant it
// edits design-tokens.json — never the old blank "ENGINE A" placeholder.
//
//   en → public/og-card.png     (default locale)
//   nb → public/og-card-nb.png
//
// Output is 1200x630, **8-bit sRGB, opaque** (NOT 16-bit — 16-bit PNGs render blank/white in
// Facebook / LinkedIn / iMessage scrapers). Timestamp chunks are stripped so runs are
// byte-identical (idempotent).
//
// NOT wired into `npm run build` / `npm run og:gen` on purpose. These cards are committed as
// authoritative binaries (public/og-card*.png) so the exact bytes reviewed locally are the exact
// bytes that ship — no per-build font drift on the CI runner. Regenerate BY HAND only when
// rebranding (new siteName / tagline / palette):  `npm run og:default-cards`  then commit.
//
// OGCARD_BRANDED_01: this tokenized card is a starting point, NOT a production card. A fork MUST
// replace it with real branded imagery before its first production deploy (see docs/BRAND-SETUP.md).
//
// LOCALES below mirrors nuxt.config `i18n.locales`. Keep in sync when adding/removing a locale.
//
// No npm deps — only node:fs/node:path/node:url + ImageMagick (resolved via PATH). If magick is
// not resolvable the script logs and exits 0 WITHOUT touching the committed cards.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadBrandPalette, resolveMagickBin, resolveTitleFont, resolveWordmarkFont, type BrandPalette } from './build-og-images.ts'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..')

const WIDTH = 1200
const HEIGHT = 630

// Locale → output filename. First entry = default locale (og-card.png); others → og-card-<code>.png.
// MIRROR nuxt.config `i18n.locales`. Add a row (and rerun `npm run og:default-cards`) per new locale.
const LOCALES: readonly { code: string; outFile: string }[] = [
  { code: 'en', outFile: 'og-card.png' },
  { code: 'nb', outFile: 'og-card-nb.png' },
]

interface Identity {
  siteName: string
  tagline: string
  taglineByLocale?: Record<string, string>
}

// Read the identity block (siteName + taglines) from design-tokens.json. The palette + wordmark
// come from loadBrandPalette (shared with the per-post generator); taglines are read here.
function loadIdentity(tokensPath?: string): Identity {
  const path = tokensPath ?? resolve(REPO_ROOT, 'design-tokens.json')
  try {
    const tokens = JSON.parse(readFileSync(path, 'utf8'))
    const id = tokens?.brand?.identity ?? {}
    return {
      siteName: id.siteName ? String(id.siteName) : 'Website',
      tagline: id.tagline ? String(id.tagline) : '',
      taglineByLocale: id.taglineByLocale && typeof id.taglineByLocale === 'object' ? id.taglineByLocale : undefined,
    }
  } catch {
    return { siteName: 'Website', tagline: '' }
  }
}

function taglineFor(code: string, id: Identity): string {
  return id.taglineByLocale?.[code] ?? id.tagline
}

// Compose one tokenized card in a single deterministic magick invocation. No imagery — a solid
// brand field, a left accent bar, the wordmark + a short accent rule, and the tagline.
function composeArgs(tagline: string, palette: BrandPalette, outPath: string): string[] {
  const bg = palette.bg
  const accent = palette.accent
  const fg = palette.fg
  const titleFont = resolveTitleFont()
  const wordFont = resolveWordmarkFont()
  const titleFontArgs = titleFont ? ['-font', titleFont] : []
  const wordFontArgs = wordFont ? ['-font', wordFont] : []

  return [
    '-size', `${WIDTH}x${HEIGHT}`, `xc:${bg}`,
    // Left accent bar (16px, full height).
    '-fill', accent, '-draw', `rectangle 0,0 16,${HEIGHT}`,
    // Wordmark (uppercase, letter-spaced, accent) + a short accent rule beneath it.
    ...wordFontArgs, '-fill', accent, '-pointsize', '56', '-kerning', '6',
    '-gravity', 'NorthWest', '-annotate', '+80+96', palette.wordmark,
    '-fill', accent, '-draw', 'rectangle 82,182 300,186',
    // Tagline — foreground colour, left-justified, in a box below the wordmark.
    '(', '-background', 'none', '-fill', fg, ...titleFontArgs, '-pointsize', '58',
    '-size', `${WIDTH - 160}x300`, '-gravity', 'NorthWest', `caption:${tagline}`, ')',
    '-gravity', 'NorthWest', '-geometry', '+80+236', '-composite',
    // 8-bit sRGB, opaque, stripped, deterministic PNG (OGCARD_8BIT_01).
    '-background', bg, '-flatten', '-alpha', 'off',
    '-depth', '8', '-colorspace', 'sRGB', '-strip',
    '-define', 'png:exclude-chunk=date,time',
    '-define', 'png:compression-level=9',
    outPath,
  ]
}

export interface BuildDefaultCardsResult {
  generated: string[]
  skipped: boolean // true if magick missing → committed cards left untouched
}

export function buildDefaultCards(
  log: { write: (s: string) => boolean | void } = { write: () => true },
  tokensPath?: string,
): BuildDefaultCardsResult {
  const bin = resolveMagickBin()
  if (!bin) {
    log.write('[og-default] ImageMagick not resolvable — leaving committed cards untouched.\n')
    return { generated: [], skipped: true }
  }
  const palette = loadBrandPalette(tokensPath)
  const identity = loadIdentity(tokensPath)
  const generated: string[] = []
  for (const loc of LOCALES) {
    const outPath = resolve(REPO_ROOT, 'public', loc.outFile)
    const tagline = taglineFor(loc.code, identity)
    const r = spawnSync(bin, composeArgs(tagline, palette, outPath), { encoding: 'utf8' })
    if (r.status === 0 && existsSync(outPath)) {
      const size = statSync(outPath).size
      generated.push(outPath)
      log.write(`[og-default] wrote ${outPath} (${loc.code}, ${size}B)\n`)
    } else {
      log.write(`[og-default] magick failed for ${loc.outFile}: ${r.stderr ?? ''}\n`)
    }
  }
  return { generated, skipped: false }
}

// CLI — run directly.
const invokedDirectly = process.argv[1]
  && (process.argv[1].endsWith('build-default-cards.ts') || process.argv[1].endsWith('build-default-cards.js'))
if (invokedDirectly) {
  const res = buildDefaultCards(process.stdout)
  if (res.skipped) {
    process.stdout.write('[og-default] skipped (no magick); nothing regenerated.\n')
  } else {
    process.stdout.write(`[og-default] done — ${res.generated.length} card(s).\n`)
  }
  process.exit(0)
}
