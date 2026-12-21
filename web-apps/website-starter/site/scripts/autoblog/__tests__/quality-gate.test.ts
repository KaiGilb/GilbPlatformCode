import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { evaluateQuality, jaccard } from '../lib/quality-gate.ts'
import type { TransformOutput } from '../lib/types.ts'

function freshBlogDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autoblog-blogdir-'))
  return dir
}

function baseOut(overrides: Partial<TransformOutput> = {}): TransformOutput {
  const body = 'word '.repeat(260).trim() // 260 words, all unique-enough
  return {
    title: 'A perfectly fine title',
    description: 'A description that is comfortably between seventy and one hundred and sixty characters long for SEO.',
    body_md: body,
    suggested_tags: ['patience'],
    hero_alt: 'alt',
    voice_match_score: 0.85,
    notes_for_human: 'n/a',
    ...overrides,
  }
}

test('quality: happy path passes', () => {
  const r = evaluateQuality(baseOut(), { blogDir: freshBlogDir() })
  assert.equal(r.passed, true, JSON.stringify(r))
  assert.equal(r.reasons.length, 0)
})

test('quality: title > 65 fails', () => {
  const r = evaluateQuality(baseOut({ title: 'x'.repeat(66) }), { blogDir: freshBlogDir() })
  assert.equal(r.passed, false)
  assert.ok(r.reasons.some((x) => x.code === 'Q_TITLE_TOO_LONG'))
})

test('quality: title trailing period fails', () => {
  const r = evaluateQuality(baseOut({ title: 'Some headline.' }), { blogDir: freshBlogDir() })
  assert.equal(r.passed, false)
  assert.ok(r.reasons.some((x) => x.code === 'Q_TITLE_TRAILING_PERIOD'))
})

test('quality: description too short fails', () => {
  const r = evaluateQuality(baseOut({ description: 'too short' }), { blogDir: freshBlogDir() })
  assert.equal(r.passed, false)
  assert.ok(r.reasons.some((x) => x.code === 'Q_DESC_BOUNDS'))
})

test('quality: description too long fails', () => {
  const r = evaluateQuality(baseOut({ description: 'x'.repeat(161) }), { blogDir: freshBlogDir() })
  assert.equal(r.passed, false)
  assert.ok(r.reasons.some((x) => x.code === 'Q_DESC_BOUNDS'))
})

test('quality: body < 250 words fails', () => {
  const r = evaluateQuality(baseOut({ body_md: 'short body of nine words only here today' }), { blogDir: freshBlogDir() })
  assert.equal(r.passed, false)
  assert.ok(r.reasons.some((x) => x.code === 'Q_BODY_TOO_SHORT'))
})

test('quality: forbidden token in body fails', () => {
  const body = 'real meaningful prose '.repeat(60) + ' let\'s dive in and so on '
  const r = evaluateQuality(baseOut({ body_md: body }), { blogDir: freshBlogDir() })
  assert.equal(r.passed, false)
  assert.ok(r.reasons.some((x) => x.code === 'Q_FORBIDDEN_TOKEN'))
})

test('quality: voice score below 0.70 fails', () => {
  const r = evaluateQuality(baseOut({ voice_match_score: 0.65 }), { blogDir: freshBlogDir() })
  assert.equal(r.passed, false)
  assert.ok(r.reasons.some((x) => x.code === 'Q_VOICE_LOW'))
})

test('quality: long line is a warn, not a fail', () => {
  const longLine = 'x'.repeat(600)
  const body = 'word '.repeat(260).trim() + '\n' + longLine
  const r = evaluateQuality(baseOut({ body_md: body }), { blogDir: freshBlogDir() })
  assert.equal(r.passed, true)
  assert.ok(r.warnings.some((w) => w.code === 'Q_LONG_LINE'))
})

test('quality: high Jaccard against existing post fails', () => {
  const dir = freshBlogDir()
  const body = 'the patient farmer waits for autumn rain and the wheat grows in due time and we learn to wait with him in the quiet hours of dawn before the work begins again and again '.repeat(4)
  // Write an existing post with identical body
  writeFileSync(join(dir, 'existing.md'), `---\ntitle: x\ndate: 2026-01-01\n---\n${body}`, 'utf-8')
  const r = evaluateQuality(baseOut({ body_md: body }), { blogDir: dir })
  assert.equal(r.passed, false)
  assert.ok(r.reasons.some((x) => x.code === 'Q_DUPLICATE'))
})

test('quality: ignores draft/ subdirectory in uniqueness scan', () => {
  const dir = freshBlogDir()
  const body = 'word '.repeat(260).trim()
  // Put an identical body inside a draft/ subfolder; it should NOT be compared.
  mkdirSync(join(dir, 'draft'))
  writeFileSync(join(dir, 'draft', 'old.md'), `---\ntitle: x\ndate: 2026-01-01\n---\n${body}`, 'utf-8')
  const r = evaluateQuality(baseOut({ body_md: body }), { blogDir: dir })
  assert.equal(r.passed, true, JSON.stringify(r))
})

test('jaccard: identical sets = 1, disjoint = 0', () => {
  const a = new Set(['a', 'b', 'c'])
  const b = new Set(['a', 'b', 'c'])
  assert.equal(jaccard(a, b), 1)
  const c = new Set(['x', 'y'])
  assert.equal(jaccard(a, c), 0)
})
