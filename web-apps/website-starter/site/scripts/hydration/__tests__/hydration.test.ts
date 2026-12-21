// F14 — Headless-browser hydration test (CONTRAST with curl-based QA).
//
// WHY THIS EXISTS: the first real client post went down because a
// sqlite-wasm / CSP failure threw `createError(404)` AFTER hydration — the prerendered
// HTML looked fine to curl, but the moment Vue hydrated in a real browser the client
// router resolved the route to a 404 error page. curl never executes JS, so all four
// prior QA layers (build, lighthouse, pa11y, link-check) were blind to it. This test
// boots a real headless Chromium, serves the built `dist/`, and asserts each route
// still shows its real content after `networkidle` — i.e. it survived hydration.
//
// It deliberately uses the existing `node:test` runner (same as og-gen tests) driving
// Playwright's chromium directly, rather than introducing a second test framework.
//
// Assertions per route:
//   1. document.title matches the expected title (proves the right page resolved).
//   2. Expected on-page content is present (NOT the Nuxt error/404 page).
//   3. No post-hydration createError(404): the error-page signature is absent.
//   4. Console messages at severity warning-or-above (and uncaught page errors) are empty.
//
// Routes are the STARTER's own generic seed routes — no client content.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..', '..', '..')
const DIST_DIR = resolve(REPO_ROOT, 'dist')
const PORT = 8079
const BASE = `http://localhost:${PORT}`

// Generic starter routes + the title each must show once hydrated. These are the
// starter's seed content (content/index.md, content/about.md, content/blog/hello-world.md);
// the brand name "Engine A" comes from design-tokens.json identity.siteName.
const ROUTES: Array<{ path: string; titleIncludes: string; contentIncludes: string }> = [
  { path: '/', titleIncludes: 'Engine A website starter', contentIncludes: 'Engine A website starter' },
  { path: '/blog/', titleIncludes: 'Blog', contentIncludes: 'Hello, world' },
  { path: '/blog/hello-world/', titleIncludes: 'Hello, world', contentIncludes: 'sample blog post' },
]

// Signatures that mean "the route degraded to the Nuxt error/404 page after hydration".
const ERROR_PAGE_SIGNATURES = [
  'Page not found',
  'This page could not be found',
  '404',
]

let server: ChildProcess
let browser: import('playwright').Browser

before(async () => {
  assert.ok(existsSync(DIST_DIR), `dist/ not found at ${DIST_DIR} — run \`npm run build\` first`)

  // Serve the static dist on a fixed port. http-server resolves clean URLs to index.html.
  server = spawn(
    'npx',
    ['-y', 'http-server', DIST_DIR, '-p', String(PORT), '-s', '-c-1'],
    { stdio: 'ignore' },
  )

  // Wait until the port answers.
  const deadline = Date.now() + 30_000
  for (;;) {
    try {
      const res = await fetch(`${BASE}/`)
      if (res.ok) break
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error('static server did not start within 30s')
    await new Promise((r) => setTimeout(r, 300))
  }

  const { chromium } = await import('playwright')
  browser = await chromium.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] })
})

after(async () => {
  if (browser) await browser.close()
  if (server && !server.killed) server.kill('SIGTERM')
})

for (const route of ROUTES) {
  test(`hydration: ${route.path} renders real content (not a 404) with no console errors`, async () => {
    const page = await browser.newPage()

    // Collect console messages at severity warning-or-above + uncaught page
    // errors raised during hydration. F14 specifies warning-or-above (not
    // error-only) because Vue/Nuxt report hydration mismatches — the exact
    // silent-degradation class this test exists to catch — as 'warning', not 'error'.
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      const type = msg.type()
      if (type === 'error' || type === 'warning') consoleErrors.push(`[${type}] ${msg.text()}`)
    })
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`))

    await page.goto(`${BASE}${route.path}`, { waitUntil: 'networkidle' })

    // 1. Title resolved to the expected page (proves the route hydrated correctly).
    const title = await page.title()
    assert.ok(
      title.includes(route.titleIncludes),
      `${route.path}: document.title "${title}" should include "${route.titleIncludes}"`,
    )

    const bodyText = await page.evaluate(() => document.body.innerText)

    // 2. Expected real content is present.
    assert.ok(
      bodyText.includes(route.contentIncludes),
      `${route.path}: expected content "${route.contentIncludes}" missing post-hydration`,
    )

    // 3. The page did NOT degrade to the Nuxt error/404 page after hydration.
    for (const sig of ERROR_PAGE_SIGNATURES) {
      assert.ok(
        !bodyText.includes(sig),
        `${route.path}: error-page signature "${sig}" present — route degraded to 404 after hydration`,
      )
    }

    // 4. No console errors / uncaught errors fired during hydration.
    assert.deepEqual(
      consoleErrors,
      [],
      `${route.path}: console errors during hydration:\n${consoleErrors.join('\n')}`,
    )

    await page.close()
  })
}
