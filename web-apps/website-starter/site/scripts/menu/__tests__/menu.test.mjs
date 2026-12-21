import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findPagesWithoutMenu, readOwnerMenu, runCheck } from '../check-dist-menu.mjs'

const WITH = '<html><body><header><nav data-testid="section-menu"></nav></header></body></html>'
const PANEL_ONLY = '<html><body><header><div data-testid="section-menu-panel"></div></header></body></html>'
const WITHOUT = '<html><body><header><nav><a href="/">Home</a></nav></header></body></html>'
const REDIRECT = '<html><head><meta http-equiv="refresh" content="0;url=/"></head></html>'

function dist(files) {
  const d = join(mkdtempSync(join(tmpdir(), 'menucheck-')), 'dist')
  for (const [name, html] of Object.entries(files)) {
    const f = join(d, name)
    mkdirSync(join(f, '..'), { recursive: true })
    writeFileSync(f, html)
  }
  mkdirSync(d, { recursive: true })
  return d
}

test('a page with the menu passes', () => {
  const r = runCheck({ distDir: dist({ 'index.html': WITH, 'about/index.html': WITH }), configText: '' })
  assert.equal(r.code, 0)
  assert.equal(r.lines[0], 'MENU_GATE_01: ok, 2 pages carry the section menu.')
})

test('a page without it fails and is named', () => {
  const r = runCheck({ distDir: dist({ 'index.html': WITH, 'about/index.html': WITHOUT }), configText: '' })
  assert.equal(r.code, 1)
  assert.deepEqual(r.lines, ['MENU_GATE_01: /about has no section menu in its header. Keep <SectionMenu> (AGENTS.md 8.1c).'])
})

test('only section-menu-panel present fails', () => {
  assert.deepEqual(findPagesWithoutMenu(dist({ 'index.html': PANEL_ONLY })).missing, ['/'])
})

test('404, 200, admin, _studio-app and redirect pages are skipped', () => {
  const d = dist({
    'index.html': WITH, '404.html': WITHOUT, '200.html': WITHOUT,
    'admin/index.html': WITHOUT, '_studio-app/index.html': WITHOUT, 'old/index.html': REDIRECT,
  })
  assert.deepEqual(findPagesWithoutMenu(d), { checked: 1, missing: [] })
})

test('an empty dist fails', () => {
  const r = runCheck({ distDir: dist({ '404.html': WITHOUT }), configText: '' })
  assert.equal(r.code, 1)
  assert.match(r.lines[0], /no page was checked/)
})

test('ownerMenu with text skips', () => {
  const r = runCheck({ distDir: dist({ 'index.html': WITHOUT }), configText: "sectionMenu: {\n ownerMenu: 'a plain bar, 2026-12-22',\n}" })
  assert.equal(r.code, 0)
  assert.equal(r.lines[0], 'MENU_GATE_01: skipped, the owner asked for another menu: "a plain bar, 2026-12-22"')
})

test('ownerMenu only in a comment, or empty, does not skip', () => {
  assert.equal(readOwnerMenu('  // ownerMenu: "x"\n  /*\n  * ownerMenu: "y"\n  */'), '')
  assert.equal(readOwnerMenu("ownerMenu: ''"), '')
  const r = runCheck({ distDir: dist({ 'index.html': WITHOUT }), configText: '// ownerMenu: "x"\nownerMenu: "",' })
  assert.equal(r.code, 1)
})

test('trailing comment after code does not skip', () => {
  assert.equal(readOwnerMenu("cta: {}, // ownerMenu: 'x 2026'"), '')
})

test('ownerMenu inside a multi-line block comment without a leading * does not skip', () => {
  assert.equal(readOwnerMenu("a: 1,\n/* old:\n ownerMenu: 'x 2026'\n more */\nb: 2"), '')
})

test('a real ownerMenu after a line holding an https address skips', () => {
  assert.equal(readOwnerMenu("url: 'https://x.example',\nownerMenu: 'plain bar 2026-12-22',"), 'plain bar 2026-12-22')
})

test('ownerMenu text that contains // is kept whole', () => {
  assert.equal(readOwnerMenu('ownerMenu: "see https://x.example // bar 2026",'), 'see https://x.example // bar 2026')
})

test("an apostrophe in a comment before a real ownerMenu does not hide it", () => {
  assert.equal(readOwnerMenu("// don't touch\nownerMenu: 'bar 2026',"), 'bar 2026')
})

test("the repo's real app.config.ts does not skip", () => {
  const text = readFileSync(new URL('../../../app.config.ts', import.meta.url), 'utf8')
  assert.equal(readOwnerMenu(text), '')
})
