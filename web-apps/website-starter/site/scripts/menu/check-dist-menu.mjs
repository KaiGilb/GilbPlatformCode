#!/usr/bin/env node
// MENU_GATE_01 — fail `npm run build` when a page has lost the shared section menu
// (`SectionMenu` in layouts/default.vue). Runs after check-dist-images, on dist/.
//
// A page passes if its html holds an element with data-testid="section-menu" (exactly; the
// "section-menu-panel" and other section-menu-* ids do not count). Skipped: 200.html, 404.html,
// anything under admin/ or _studio-app/, and pages that are only a redirect (meta refresh, no <header>).
// Owner exception: `sectionMenu.ownerMenu` in app.config.ts, a non-empty string, skips the check.

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SKIP_FILES = new Set(['200.html', '404.html'])
const SKIP_DIRS = new Set(['admin', '_studio-app'])

function* htmlFiles(dir, root = dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const rel = relative(root, p)
    if (statSync(p).isDirectory()) {
      if (SKIP_DIRS.has(rel.split(sep)[0]) && rel.split(sep).length === 1) continue
      yield* htmlFiles(p, root)
    } else if (name.endsWith('.html') && !(SKIP_FILES.has(name) && rel === name)) yield p
  }
}

export const hasSectionMenu = (html) => /\bdata-testid=["']section-menu["']/.test(html)
export const isRedirectOnly = (html) =>
  /<meta[^>]+http-equiv=["']?refresh/i.test(html) && !/<header\b/i.test(html)

// Returns { checked, missing: [page] }.
export function findPagesWithoutMenu(distDir) {
  const missing = []
  let checked = 0
  for (const file of htmlFiles(distDir)) {
    const html = readFileSync(file, 'utf8')
    if (isRedirectOnly(html)) continue
    checked++
    if (!hasSectionMenu(html)) {
      const page = '/' + relative(distDir, file).split(sep).join('/').replace(/index\.html$/, '').replace(/\.html$/, '').replace(/\/$/, '')
      missing.push(page === '/' ? '/' : page)
    }
  }
  return { checked, missing }
}

// Source text with // and /* */ comments blanked out; quoted strings (', ", `) are kept whole.
export function stripComments(text) {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i], n = text[i + 1]
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j + 1
    } else if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2)
      const stop = end === -1 ? text.length : end + 2
      out += text.slice(i, stop).replace(/[^\n]/g, ' ')
      i = stop
    } else {
      out += c
      i++
    }
  }
  return out
}

// The owner's own words from `ownerMenu: "..."` in app.config.ts text; '' if none. Comments are ignored.
export function readOwnerMenu(configText) {
  const m = stripComments(configText).match(/\bownerMenu\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`([^`]*)`)/)
  return ((m && (m[1] ?? m[2] ?? m[3])) || '').trim()
}

// Returns { ok, lines, code } for printing; pure given the inputs.
export function runCheck({ distDir, configText }) {
  const owner = readOwnerMenu(configText || '')
  if (owner) return { ok: true, code: 0, lines: [`MENU_GATE_01: skipped, the owner asked for another menu: "${owner}"`] }
  if (!existsSync(distDir)) return { ok: false, code: 2, lines: [`MENU_GATE_01: no ${distDir}; run it after nuxt generate`] }
  const { checked, missing } = findPagesWithoutMenu(distDir)
  if (checked === 0) return { ok: false, code: 1, lines: ['MENU_GATE_01: no page was checked in dist/, so nothing proves the section menu is there.'] }
  if (missing.length) {
    return {
      ok: false, code: 1,
      lines: missing.map((p) => `MENU_GATE_01: ${p} has no section menu in its header. Keep <SectionMenu> (AGENTS.md 8.1c).`),
    }
  }
  return { ok: true, code: 0, lines: [`MENU_GATE_01: ok, ${checked} pages carry the section menu.`] }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..')
  const distDir = resolve(process.argv[2] || join(root, 'dist'))
  const cfg = join(root, 'app.config.ts')
  const r = runCheck({ distDir, configText: existsSync(cfg) ? readFileSync(cfg, 'utf8') : '' })
  for (const l of r.lines) (r.ok ? console.log : console.error)(l)
  process.exit(r.code)
}
