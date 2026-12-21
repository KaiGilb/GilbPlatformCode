import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kebabize, buildSlug, dateFromCapturedAt } from '../lib/slug.ts'

test('slug: kebabize basic', () => {
  assert.equal(kebabize('Hello World'), 'hello-world')
})

test('slug: kebabize strips punctuation', () => {
  assert.equal(kebabize("When the waiting feels heavier than the day before"), 'when-the-waiting-feels-heavier-than-the-day-before')
})

test('slug: kebabize strips diacritics', () => {
  assert.equal(kebabize('Café Résumé'), 'cafe-resume')
})

test('slug: kebabize collapses runs', () => {
  assert.equal(kebabize('a -- b __ c!!'), 'a-b-c')
})

test('slug: dateFromCapturedAt extracts YYYY-MM-DD', () => {
  assert.equal(dateFromCapturedAt('2026-05-30T07:42:11Z'), '2026-05-30')
})

test('slug: buildSlug combines date + title', () => {
  const s = buildSlug('Waiting on God', '2026-05-30T07:42:11Z')
  assert.equal(s, '2026-05-30-waiting-on-god')
})

test('slug: buildSlug caps tail length', () => {
  const long = 'word '.repeat(50)
  const s = buildSlug(long, '2026-05-30T07:42:11Z')
  // date prefix (10) + '-' (1) + tail max 80 = 91
  assert.ok(s.length <= 91, `slug too long: ${s.length}`)
})
