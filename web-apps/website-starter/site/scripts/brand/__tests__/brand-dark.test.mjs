import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { checkPalette } from '../../contrast-check.mjs'

const require = createRequire(import.meta.url)
const { brandCss, brandBaseRules, hexToChannels } = require('../../brand-vars.cjs')
const preset = require('../../../tailwind.tokens.cjs')
const tokens = JSON.parse(readFileSync(new URL('../../../design-tokens.json', import.meta.url), 'utf8')).brand

const light = { primary: '#2563eb', primaryFg: '#ffffff', bg: '#ffffff', fg: '#0f172a', muted: '#475569', accent: '#f59e0b', success: '#15803d', danger: '#b91c1c' }
const dark = { primary: '#8fb0ff', primaryFg: '#0b1220', bg: '#0e1420', fg: '#e6eaf2', muted: '#9aa7bd', accent: '#fbbf24', success: '#4ade80', danger: '#fb7185' }

test('hex becomes space separated channels', () => {
  assert.equal(hexToChannels('#2563eb'), '37 99 235')
  assert.equal(hexToChannels('#fff'), '255 255 255')
})

test('css has the dark media block when colorDark exists', () => {
  const css = brandCss({ color: light, colorDark: dark })
  assert.match(css, /:root \{[^}]*--brand-bg: 255 255 255;[^}]*color-scheme: light dark;/s)
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\s*:root \{[^}]*--brand-bg: 14 20 32;/s)
})

test('css has no dark block and stays light when colorDark is absent', () => {
  const css = brandCss({ color: light })
  assert.doesNotMatch(css, /prefers-color-scheme/)
  assert.match(css, /color-scheme: light;/)
  assert.equal(brandBaseRules({ color: light })['@media (prefers-color-scheme: dark)'], undefined)
})

test('the preset outputs var() colours that keep opacity modifiers', () => {
  const c = preset.theme.extend.colors.brand
  for (const k of Object.keys(light)) assert.equal(c[k], `rgb(var(--brand-${k}) / <alpha-value>)`)
})

test('the preset writes the variables from the tokens through addBase', () => {
  const calls = []
  const p = preset.plugins[0]
  p.handler({ addBase: (r) => calls.push(r) })
  assert.equal(calls.length, 1)
  assert.ok(calls[0][':root']['--brand-primary'])
  assert.equal(Boolean(calls[0]['@media (prefers-color-scheme: dark)']), Boolean(tokens.colorDark))
})

test('the shipped default tokens define a dark palette that clears the contrast gate', () => {
  assert.ok(tokens.colorDark)
  assert.equal(checkPalette(tokens.colorDark).failures.length, 0)
  assert.equal(checkPalette(tokens.color).failures.length, 0)
})

test('the contrast check fails on a bad dark pair', () => {
  assert.equal(checkPalette(dark).failures.length, 0)
  const bad = checkPalette({ ...dark, muted: '#2a3140' })
  assert.ok(bad.failures.some((f) => /muted/.test(f.name)))
  const bad2 = checkPalette({ ...dark, primaryFg: '#9fbaff' })
  assert.ok(bad2.failures.some((f) => /primaryFg/.test(f.name)))
})
