// OG image generator — unit tests.
//
// Uses isolated tmp dirs (calling the exported buildOgImages function directly) so the
// live content/ tree is never touched. No fixture files land in content/blog/.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  statSync,
  readdirSync,
  copyFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildOgImages,
  parseFrontmatter,
  slugForBlogFile,
  loadBrandPalette,
  resolveMagickBin,
} from '../build-og-images.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const REPO_ROOT = resolve(__dirname, '..', '..', '..')
const REAL_DEFAULT = resolve(REPO_ROOT, 'public', 'og-card.png')

interface Sandbox {
  root: string
  inputDir: string
  outputDir: string
  defaultImage: string
}

function makeSandbox(): Sandbox {
  const root = mkdtempSync(join(tmpdir(), 'og-gen-'))
  const inputDir = join(root, 'content')
  const outputDir = join(root, 'public')
  const blogDir = join(inputDir, 'blog')
  mkdirSync(blogDir, { recursive: true })
  mkdirSync(outputDir, { recursive: true })
  const defaultImage = join(outputDir, 'og-card.png')
  if (existsSync(REAL_DEFAULT)) {
    copyFileSync(REAL_DEFAULT, defaultImage)
  } else {
    // Minimal placeholder PNG bytes — only used if real default is missing in CI.
    writeFileSync(defaultImage, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  }
  return { root, inputDir, outputDir, defaultImage }
}

function writePost(sb: Sandbox, name: string, frontmatter: string, body = 'hello'): string {
  const file = join(sb.inputDir, 'blog', name)
  writeFileSync(file, `---\n${frontmatter}\n---\n\n${body}\n`)
  return file
}

function makeLog(): { write: (s: string) => boolean; out: () => string } {
  let buf = ''
  return { write: (s) => { buf += s; return true }, out: () => buf }
}

// Use the SAME binary resolution as production code so the skip-guard tests the
// real generation path (not a different hardcoded binary than what ships).
function magickPresent(): boolean {
  return resolveMagickBin() !== null
}

test('og-gen: parseFrontmatter extracts title, date, draft', () => {
  const raw = '---\ntitle: Hello world\ndate: 2026-05-30\ndraft: true\n---\n\nbody'
  const fm = parseFrontmatter(raw)
  assert.deepEqual(fm, { title: 'Hello world', date: '2026-05-30', draft: true })
})

test('og-gen: parseFrontmatter defaults draft to false', () => {
  const raw = '---\ntitle: x\ndate: 2026-05-30\n---\nb'
  assert.equal(parseFrontmatter(raw)?.draft, false)
})

test('og-gen: parseFrontmatter strips wrapping quotes from title', () => {
  const raw = '---\ntitle: "Quoted title"\ndate: 2026-05-30\n---\nb'
  assert.equal(parseFrontmatter(raw)?.title, 'Quoted title')
})

test('og-gen: parseFrontmatter returns null on malformed input', () => {
  assert.equal(parseFrontmatter('no frontmatter'), null)
  assert.equal(parseFrontmatter('---\ntitle: only\n'), null) // no closing ---
})

test('og-gen: slugForBlogFile flat file → date-title slug', () => {
  const root = '/tmp/blog'
  const file = '/tmp/blog/2026-05-30-welcome.md'
  assert.equal(slugForBlogFile(root, file), '2026-05-30-welcome')
})

test('og-gen: slugForBlogFile nested dir → dash-joined', () => {
  const root = '/tmp/blog'
  const file = '/tmp/blog/sub/dir/foo.md'
  assert.equal(slugForBlogFile(root, file), 'sub-dir-foo')
})

test('og-gen: loadBrandPalette reads color + uppercased siteName from design-tokens.json', () => {
  const sbRoot = mkdtempSync(join(tmpdir(), 'og-tokens-'))
  const tokensPath = join(sbRoot, 'design-tokens.json')
  writeFileSync(tokensPath, JSON.stringify({
    brand: {
      identity: { siteName: 'Acme Co' },
      color: { bg: '#111111', accent: '#22aa22', fg: '#333333', muted: '#444444' },
    },
  }))
  const p = loadBrandPalette(tokensPath)
  assert.equal(p.bg, '#111111')
  assert.equal(p.accent, '#22aa22')
  assert.equal(p.fg, '#333333')
  assert.equal(p.muted, '#444444')
  assert.equal(p.wordmark, 'ACME CO') // uppercased from identity.siteName, not a literal
})

test('og-gen: loadBrandPalette falls back to neutral palette when file missing', () => {
  const p = loadBrandPalette('/nonexistent/design-tokens.json')
  assert.ok(p.bg.startsWith('#'))
  assert.ok(p.wordmark.length > 0)
  // The neutral fallback must NOT be a client-specific wordmark.
  assert.equal(p.wordmark, 'WEBSITE')
})

test('og-gen: empty content/blog → zero outputs', () => {
  const sb = makeSandbox()
  const log = makeLog()
  const res = buildOgImages({
    inputDir: sb.inputDir,
    outputDir: sb.outputDir,
    logStream: log,
  })
  assert.equal(res.generated.length, 0)
  assert.equal(res.skipped.length, 0)
  assert.equal(res.totalBytes, 0)
  const ogDir = join(sb.outputDir, 'og')
  assert.ok(existsSync(ogDir))
  assert.equal(readdirSync(ogDir).length, 0)
})

test('og-gen: drafts are excluded from output', () => {
  const sb = makeSandbox()
  writePost(sb, 'real-post.md', 'title: Real\ndate: 2026-05-30')
  writePost(sb, 'draft-post.md', 'title: Draft\ndate: 2026-05-30\ndraft: true')
  const log = makeLog()
  const res = buildOgImages({
    inputDir: sb.inputDir,
    outputDir: sb.outputDir,
    logStream: log,
  })
  const written = readdirSync(join(sb.outputDir, 'og'))
  assert.equal(written.length, 1)
  assert.ok(written.includes('real-post.png'))
  assert.ok(!written.includes('draft-post.png'))
  assert.equal(res.skipped.length, 1)
})

test('og-gen: generates 1200x630 PNG under budget for a real post', { skip: !magickPresent() }, () => {
  const sb = makeSandbox()
  writePost(sb, 'fixture-post.md', 'title: When the road is long and the day is short\ndate: 2026-05-30')
  const log = makeLog()
  const res = buildOgImages({
    inputDir: sb.inputDir,
    outputDir: sb.outputDir,
    logStream: log,
  })
  const out = join(sb.outputDir, 'og', 'fixture-post.png')
  assert.ok(existsSync(out), `expected ${out} to exist. Log:\n${log.out()}`)
  const size = statSync(out).size
  assert.ok(size < 200 * 1024, `size ${size} should be < 200KB`)
  assert.ok(size > 1000, `size ${size} suspiciously small (default-fallback?)`)
  // PNG IHDR: width (4B BE) at offset 16, height (4B BE) at offset 20, bit depth (1B) at offset 24.
  const buf = readFileSync(out)
  assert.equal(buf.readUInt32BE(16), 1200)
  assert.equal(buf.readUInt32BE(20), 630)
  // OGCARD_8BIT_01: the per-post card MUST be 8-bit (16-bit renders blank in FB/LinkedIn/iMessage).
  assert.equal(buf[24], 8, 'per-post OG card must be 8-bit (IHDR bit depth at offset 24)')
  assert.equal(res.fellBackToDefault, false)
})

test('og-gen: idempotent — same input produces byte-identical output', { skip: !magickPresent() }, () => {
  const sb = makeSandbox()
  writePost(sb, 'idem-post.md', 'title: Stable output across runs\ndate: 2026-05-30')
  const log1 = makeLog()
  buildOgImages({ inputDir: sb.inputDir, outputDir: sb.outputDir, logStream: log1 })
  const first = readFileSync(join(sb.outputDir, 'og', 'idem-post.png'))
  const log2 = makeLog()
  buildOgImages({ inputDir: sb.inputDir, outputDir: sb.outputDir, logStream: log2 })
  const second = readFileSync(join(sb.outputDir, 'og', 'idem-post.png'))
  assert.equal(Buffer.compare(first, second), 0, 'PNG bytes drifted between runs')
})

test('og-gen: missing/unresolvable magick → copies default for each post (fallback)', () => {
  const sb = makeSandbox()
  writePost(sb, 'fallback-post.md', 'title: Test\ndate: 2026-05-30')
  const log = makeLog()
  const res = buildOgImages({
    inputDir: sb.inputDir,
    outputDir: sb.outputDir,
    magickBin: '/nonexistent/magick-binary-that-does-not-exist',
    logStream: log,
  })
  const out = join(sb.outputDir, 'og', 'fallback-post.png')
  assert.ok(existsSync(out), `expected fallback to write ${out}. Log:\n${log.out()}`)
  const defaultBytes = readFileSync(sb.defaultImage)
  const fallbackBytes = readFileSync(out)
  assert.equal(Buffer.compare(defaultBytes, fallbackBytes), 0)
  assert.equal(res.fellBackToDefault, true)
})

test('og-gen: skips _-prefixed and dot-prefixed files', () => {
  const sb = makeSandbox()
  writeFileSync(join(sb.inputDir, 'blog', '_dir.yml'), 'navigation: false\n')
  writeFileSync(
    join(sb.inputDir, 'blog', '_draft-scratch.md'),
    '---\ntitle: Scratch\ndate: 2026-05-30\n---\nbody\n',
  )
  writePost(sb, 'real.md', 'title: Real post\ndate: 2026-05-30')
  const log = makeLog()
  buildOgImages({ inputDir: sb.inputDir, outputDir: sb.outputDir, logStream: log })
  const written = readdirSync(join(sb.outputDir, 'og'))
  assert.deepEqual(written, ['real.png'])
})

test('og-gen: OG_MAGICK_FORCE_MISSING=1 makes the finder answer "not found"; the build copies the default card and says so in one line', () => {
  const before = process.env.OG_MAGICK_FORCE_MISSING
  process.env.OG_MAGICK_FORCE_MISSING = '1'
  try {
    assert.equal(resolveMagickBin(), null)
    const sb = makeSandbox()
    writePost(sb, 'p.md', 'title: Test\ndate: 2026-05-30')
    const chunks: string[] = []
    const res = buildOgImages({ inputDir: sb.inputDir, outputDir: sb.outputDir, logStream: { write: (s: string) => { chunks.push(s); return true } } })
    assert.equal(res.fellBackToDefault, true)
    assert.equal(Buffer.compare(readFileSync(sb.defaultImage), readFileSync(join(sb.outputDir, 'og', 'p.png'))), 0)
    const notices = chunks.join('').split('\n').filter((l) => l.includes('NOTICE: ImageMagick was not found'))
    assert.equal(notices.length, 1)
  } finally {
    if (before === undefined) delete process.env.OG_MAGICK_FORCE_MISSING
    else process.env.OG_MAGICK_FORCE_MISSING = before
  }
})

test('og-gen: the shipped default cards are neutral (no starter name baked in): small, text-free PNGs', () => {
  for (const f of ['og-card.png', 'og-card-nb.png']) {
    const b = readFileSync(resolve(REPO_ROOT, 'public', f))
    assert.ok(b.length < 8000, `${f} is ${b.length} B: a text card is bigger; run npm run og:neutral-cards`)
  }
})
