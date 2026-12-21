// Per-post OG image generator.
//
// Reads every published blog post under <inputDir>/blog/**/*.md, slugifies the
// path, and composes a 1200x630 **8-bit sRGB** PNG into <outputDir>/og/<slug>.png using
// ImageMagick (the same tool that produces the branded default card public/og-card.png,
// see build-default-cards.ts). 8-bit is FORCED (OGCARD_8BIT_01) — 16-bit PNGs render blank
// in Facebook / LinkedIn / iMessage scrapers.
//
// Deploy contract:
//   - Local dev / CI with ImageMagick present → real per-post brand cards.
//   - Build host with no resolvable ImageMagick (e.g. Cloudflare Pages) → script copies
//     public/og-card.png into public/og/<slug>.png so the per-post meta tag still
//     resolves to a real (8-bit) image. The default-bytes case is the by-construction fallback.
//
// Idempotency: PNGs are stripped of timestamp chunks; running the script twice
// against unchanged content produces byte-identical output (cmp-verified in the test suite).
//
// TOKENIZATION: the brand palette (BG/ACCENT/FG/MUTED) and the wordmark text are read from
// design-tokens.json (the single per-client brand file) — NOT hardcoded. Re-fork by editing
// that one file; this script picks the new values up automatically.
//
// LINUX-SAFETY: the ImageMagick binary is resolved via PATH (`magick` → `convert`), with the
// homebrew path only as a last fallback and an env override (OG_MAGICK_BIN). Fonts are
// configurable (OG_TITLE_FONT / OG_WORDMARK_FONT) with a cross-platform default that ends at
// "let magick pick its built-in font" — so on Linux CI / Cloudflare we generate REAL cards
// instead of silently always copying the default (the macOS-hardcoded-path bug in the fork).
//
// No npm deps — only node:fs/node:path/node:child_process/node:url.

import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// ─── Layout tunables ──────────────────────────────────────────────────────────
const WIDTH = 1200
const HEIGHT = 630

const TITLE_MAX_CHARS = 120 // pre-truncate so caption: line-wrapping behaves
const TITLE_BOX_WIDTH = WIDTH - 160 // 80px margin each side, clears the left bar
const TITLE_BOX_HEIGHT = 360
const TITLE_POINTSIZE = 70

const PNG_BUDGET_BYTES = 100 * 1024 // hard cap per spec

// ─── Brand palette + wordmark (TOKENIZED — read from design-tokens.json) ──────
// Resolve design-tokens.json relative to this file (repo root), not cwd, so the
// script works regardless of where it is invoked from.
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..')

export interface BrandPalette {
  bg: string
  accent: string
  fg: string
  muted: string
  wordmark: string
}

// Neutral, non-brand fallbacks used only if design-tokens.json is missing/partial.
const FALLBACK_PALETTE: BrandPalette = {
  bg: '#F4F4F5',
  accent: '#6366F1',
  fg: '#18181B',
  muted: '#71717A',
  wordmark: 'WEBSITE',
}

export function loadBrandPalette(tokensPath?: string): BrandPalette {
  const path = tokensPath ?? resolve(REPO_ROOT, 'design-tokens.json')
  try {
    const tokens = JSON.parse(readFileSync(path, 'utf8'))
    const color = tokens?.brand?.color ?? {}
    const siteName = tokens?.brand?.identity?.siteName
    return {
      bg: color.bg ?? FALLBACK_PALETTE.bg,
      accent: color.accent ?? FALLBACK_PALETTE.accent,
      fg: color.fg ?? FALLBACK_PALETTE.fg,
      muted: color.muted ?? FALLBACK_PALETTE.muted,
      wordmark: (siteName ? String(siteName) : FALLBACK_PALETTE.wordmark).toUpperCase(),
    }
  } catch {
    return { ...FALLBACK_PALETTE }
  }
}

// ─── Binary + font resolution (LINUX-SAFE) ────────────────────────────────────
// Try, in order: explicit override → `magick` on PATH → `convert` on PATH →
// homebrew path (macOS dev fallback). Returns the first that answers `-version`.
const HOMEBREW_MAGICK = '/opt/homebrew/bin/magick'

function binWorks(bin: string): boolean {
  try {
    const r = spawnSync(bin, ['-version'], { encoding: 'utf8' })
    return r.status === 0
  } catch {
    return false
  }
}

export function resolveMagickBin(override?: string): string | null {
  // Test and "no ImageMagick here" switch, read only here: OG_MAGICK_FORCE_MISSING=1 makes every lookup answer "not found".
  if (process.env.OG_MAGICK_FORCE_MISSING === '1') return null
  const candidates = [
    override,
    process.env.OG_MAGICK_BIN,
    'magick', // PATH (Linux + macOS)
    'convert', // PATH (older ImageMagick / Linux distros)
    HOMEBREW_MAGICK, // macOS homebrew last resort
  ].filter((c): c is string => Boolean(c))
  for (const c of candidates) {
    if (binWorks(c)) return c
  }
  return null
}

// Font is configurable; default ends at `null` → omit `-font` and let ImageMagick
// use its built-in default. On Linux the macOS font files don't exist, so a hardcoded
// path would error and force the copy-default path — returning null avoids that.
export function resolveTitleFont(): string | null {
  const candidates = [
    process.env.OG_TITLE_FONT,
    '/System/Library/Fonts/Supplemental/Georgia.ttf', // macOS
    '/System/Library/Fonts/Times.ttc', // macOS
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf', // Debian/Ubuntu
    '/usr/share/fonts/dejavu/DejaVuSerif.ttf', // Fedora/Alpine
  ].filter((c): c is string => Boolean(c))
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return null // magick's built-in default font
}

export function resolveWordmarkFont(): string | null {
  const candidates = [
    process.env.OG_WORDMARK_FONT,
    '/System/Library/Fonts/Times.ttc', // macOS
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', // Debian/Ubuntu
    '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf', // Fedora/Alpine
  ].filter((c): c is string => Boolean(c))
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return null // magick's built-in default font
}

// ─── Public types ─────────────────────────────────────────────────────────────
export interface BuildOgImagesOptions {
  /** Directory containing the `blog/` subtree of markdown files. Defaults to <repo>/content. */
  inputDir: string
  /** Public dir into which `og/<slug>.png` will be written. Defaults to <repo>/public. */
  outputDir: string
  /** Path to existing fallback PNG (1200x630, 8-bit). Defaults to <outputDir>/og-card.png (the branded default card). */
  defaultImage?: string
  /** Override magick binary (test seam). When set, ONLY this binary is tried. */
  magickBin?: string
  /** Override the brand palette (test seam). Defaults to design-tokens.json. */
  palette?: BrandPalette
  /** Print the one-line "ImageMagick not found" notice (default true). */
  noticeWhenMissing?: boolean
  /** Write progress to this stream. Defaults to silent. */
  logStream?: { write: (s: string) => boolean | void }
}

export interface BuildOgImagesResult {
  generated: string[] // absolute paths written (both real + copy-of-default)
  skipped: string[] // markdown files skipped (drafts / no frontmatter)
  fellBackToDefault: boolean // true if magick was not invokable
  totalBytes: number
}

export interface PostMeta {
  title: string
  date: string
  draft: boolean
  filePath: string // absolute md path
  slug: string
}

// ─── Frontmatter parsing (no YAML dep — only the fields we need) ──────────────
const TITLE_RE = /^title:\s*(.+?)\s*$/m
const DATE_RE = /^date:\s*(.+?)\s*$/m
const DRAFT_RE = /^draft:\s*(true|false)\s*$/m

export function parseFrontmatter(raw: string): { title: string; date: string; draft: boolean } | null {
  if (!raw.startsWith('---')) return null
  const end = raw.indexOf('\n---', 3)
  if (end < 0) return null
  const block = raw.slice(3, end)
  const tm = TITLE_RE.exec(block)
  const dm = DATE_RE.exec(block)
  const drm = DRAFT_RE.exec(block)
  if (!tm || !dm) return null
  return {
    title: stripQuotes(tm[1]),
    date: stripQuotes(dm[1]),
    draft: drm ? drm[1] === 'true' : false,
  }
}

function stripQuotes(s: string): string {
  const t = s.trim()
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1)
  }
  return t
}

// ─── Slug from filesystem path under blog/ ────────────────────────────────────
// content/blog/2026-05-30-welcome.md   → "2026-05-30-welcome"
// content/blog/sub/dir/foo.md          → "sub-dir-foo"   (mirrors @nuxt/content URL slug)
export function slugForBlogFile(blogRoot: string, absMdPath: string): string {
  const rel = relative(blogRoot, absMdPath).replace(/\.md$/i, '')
  return rel.split(sep).join('-').replace(/-+/g, '-').replace(/^-|-$/g, '')
}

// ─── Walk content/blog/**/*.md ───────────────────────────────────────────────
function walkMarkdown(root: string): string[] {
  if (!existsSync(root)) return []
  const out: string[] = []
  for (const entry of readdirSync(root)) {
    if (entry.startsWith('_') || entry.startsWith('.')) continue // _dir.yml, _test-*, hidden
    const full = join(root, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      out.push(...walkMarkdown(full))
    } else if (st.isFile() && entry.endsWith('.md')) {
      out.push(full)
    }
  }
  return out
}

// ─── Title shaping ────────────────────────────────────────────────────────────
function clampTitle(title: string): string {
  const t = title.trim().replace(/\s+/g, ' ')
  if (t.length <= TITLE_MAX_CHARS) return t
  return t.slice(0, TITLE_MAX_CHARS - 1).replace(/\s+\S*$/, '') + '…'
}

function formatDateForCard(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return iso
  const months = ['January', 'February', 'March', 'April', 'May', 'June',
                  'July', 'August', 'September', 'October', 'November', 'December']
  const y = m[1]
  const mo = months[Number(m[2]) - 1] ?? m[2]
  const d = String(Number(m[3]))
  return `${mo} ${d}, ${y}`
}

// ─── Magick argument composition ──────────────────────────────────────────────
// A `-font <path>` arg is only emitted when a font file resolves; otherwise the
// flag is omitted so ImageMagick uses its built-in default (Linux-safe).
function composeMagickArgs(post: PostMeta, outPath: string, palette: BrandPalette): string[] {
  const title = clampTitle(post.title)
  const dateLabel = formatDateForCard(post.date)
  const titleFont = resolveTitleFont()
  const wordmarkFont = resolveWordmarkFont()
  const titleFontArgs = titleFont ? ['-font', titleFont] : []
  const wordmarkFontArgs = wordmarkFont ? ['-font', wordmarkFont] : []

  // Deterministic argument vector — same inputs always produce the same command —
  // which combined with png:exclude-chunk=date,time gives byte-stable output run-to-run.
  return [
    '-size', `${WIDTH}x${HEIGHT}`,
    `xc:${palette.bg}`,
    // Left accent bar (16px wide, full height)
    '-fill', palette.accent,
    '-draw', `rectangle 0,0 16,${HEIGHT}`,
    // Title caption block (auto-wraps to box width)
    ...titleFontArgs,
    '-fill', palette.fg,
    '-pointsize', String(TITLE_POINTSIZE),
    '-background', 'none',
    '-gravity', 'NorthWest',
    '-size', `${TITLE_BOX_WIDTH}x${TITLE_BOX_HEIGHT}`,
    `caption:${title}`,
    '-geometry', '+80+120',
    '-composite',
    // Date stamp under the title block
    ...titleFontArgs,
    '-fill', palette.muted,
    '-pointsize', '34',
    '-gravity', 'SouthWest',
    '-annotate', '+80+130', dateLabel,
    // Brand wordmark — bottom-right, uppercase, accent colour
    ...wordmarkFontArgs,
    '-fill', palette.accent,
    '-pointsize', '42',
    '-gravity', 'SouthEast',
    '-annotate', '+80+80', palette.wordmark,
    // Force 8-bit sRGB (OGCARD_8BIT_01) — the machine's Q16 ImageMagick emits 16-bit PNGs by
    // default, which render BLANK in Facebook / LinkedIn / iMessage scrapers. Must be explicit.
    '-depth', '8',
    '-colorspace', 'sRGB',
    // Strip metadata and timestamps for idempotency and size
    '-strip',
    '-define', 'png:exclude-chunk=date,time',
    '-define', 'png:compression-level=9',
    '-define', 'png:compression-filter=5',
    '-define', 'png:compression-strategy=1',
    outPath,
  ]
}

function generatePng(bin: string, post: PostMeta, outPath: string, palette: BrandPalette): { ok: boolean; stderr: string } {
  const r = spawnSync(bin, composeMagickArgs(post, outPath, palette), { encoding: 'utf8' })
  if (r.status === 0 && existsSync(outPath)) {
    return { ok: true, stderr: '' }
  }
  return { ok: false, stderr: r.stderr ?? '' }
}

// ─── Main entry ───────────────────────────────────────────────────────────────
export function buildOgImages(opts: BuildOgImagesOptions): BuildOgImagesResult {
  const blogRoot = resolve(opts.inputDir, 'blog')
  const ogOutDir = resolve(opts.outputDir, 'og')
  const defaultImage = opts.defaultImage ?? resolve(opts.outputDir, 'og-card.png')
  const palette = opts.palette ?? loadBrandPalette()
  const log = opts.logStream ?? { write: (_: string) => true }

  // Binary resolution: when a test passes an explicit magickBin, honour ONLY that
  // (so the missing-binary fallback test stays deterministic). Otherwise resolve
  // via PATH → homebrew → env.
  const bin = opts.magickBin
    ? (binWorks(opts.magickBin) ? opts.magickBin : null)
    : resolveMagickBin()
  if (!bin && opts.noticeWhenMissing !== false) {
    log.write('[og-gen] NOTICE: ImageMagick was not found, so every blog post uses the default share card (public/og-card.png) instead of its own. The build is fine; install ImageMagick for per-post cards.\n')
  }

  mkdirSync(ogOutDir, { recursive: true })

  const mdFiles = walkMarkdown(blogRoot)
  const posts: PostMeta[] = []
  const skipped: string[] = []

  for (const filePath of mdFiles) {
    const raw = readFileSync(filePath, 'utf8')
    const fm = parseFrontmatter(raw)
    if (!fm) {
      log.write(`[og-gen] skip (no frontmatter): ${filePath}\n`)
      skipped.push(filePath)
      continue
    }
    if (fm.draft) {
      log.write(`[og-gen] skip (draft): ${filePath}\n`)
      skipped.push(filePath)
      continue
    }
    posts.push({
      title: fm.title,
      date: fm.date,
      draft: false,
      filePath,
      slug: slugForBlogFile(blogRoot, filePath),
    })
  }

  const hasMagick = bin !== null
  const generated: string[] = []
  let totalBytes = 0
  let fellBack = false

  for (const post of posts) {
    const outPath = join(ogOutDir, `${post.slug}.png`)
    let wrote = false

    if (hasMagick && bin) {
      const r = generatePng(bin, post, outPath, palette)
      if (r.ok) {
        wrote = true
      } else {
        log.write(`[og-gen] magick failed for ${post.slug}: ${r.stderr}\n`)
      }
    }

    if (!wrote) {
      // Fallback: copy site-wide default so the per-post path still resolves.
      if (existsSync(defaultImage)) {
        copyFileSync(defaultImage, outPath)
        wrote = true
        fellBack = true
      } else {
        log.write(`[og-gen] no default image to fall back to; skipping ${post.slug}\n`)
        continue
      }
    }

    const size = statSync(outPath).size
    if (size > PNG_BUDGET_BYTES) {
      log.write(`[og-gen] WARN ${post.slug}.png is ${size}B (> ${PNG_BUDGET_BYTES}B budget)\n`)
    }
    totalBytes += size
    generated.push(outPath)
    log.write(`[og-gen] wrote ${outPath} (${size}B)\n`)
  }

  log.write(`[og-gen] done — ${generated.length} image(s), ${totalBytes}B total, fallback=${fellBack || !hasMagick}\n`)
  return { generated, skipped, fellBackToDefault: fellBack || !hasMagick, totalBytes }
}

// ─── CLI ──────────────────────────────────────────────────────────────────────
interface CliArgs {
  inputDir: string
  outputDir: string
}

function parseCliArgs(argv: readonly string[], cwd: string): CliArgs {
  let inputDir = resolve(cwd, 'content')
  let outputDir = resolve(cwd, 'public')
  for (const a of argv) {
    const m = /^--(input-dir|output-dir)=(.+)$/.exec(a)
    if (!m) continue
    if (m[1] === 'input-dir') inputDir = resolve(cwd, m[2])
    if (m[1] === 'output-dir') outputDir = resolve(cwd, m[2])
  }
  return { inputDir, outputDir }
}

// Only run when invoked directly (not on import — tests import the module).
const invokedDirectly = process.argv[1]
  && (process.argv[1].endsWith('build-og-images.ts')
      || process.argv[1].endsWith('build-og-images.js'))

if (invokedDirectly) {
  const { inputDir, outputDir } = parseCliArgs(process.argv.slice(2), process.cwd())
  const res = buildOgImages({
    inputDir,
    outputDir,
    logStream: process.stdout,
  })
  // Exit 0 even if magick was missing — fallback to default kept the build green.
  if (res.generated.length === 0 && res.skipped.length === 0) {
    process.stdout.write('[og-gen] no posts found; nothing to do\n')
  }
  process.exit(0)
}
