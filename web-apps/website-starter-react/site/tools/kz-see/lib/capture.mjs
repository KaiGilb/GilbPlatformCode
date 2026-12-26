import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const AXE_PATH = path.resolve(HERE, '..', 'node_modules', 'axe-core', 'axe.min.js')
const MAX_PX = 15000

export function routeSlug(route) {
  const s = route.replace(/^\/+|\/+$/g, '').split('/').map((seg) => seg.replace(/[^a-zA-Z0-9._-]+/g, '-')).join('__')
  return s.replace(/^\.+/, '_.') || 'root'
}

/** Unique folder name per route: '/a/b' -> a__b, '/a-b' -> a-b, '/about' and '/about/' -> about, about-2. */
export function assignSlugs(routes) {
  const used = new Set()
  return routes.map((route) => {
    const base = routeSlug(route)
    let slug = base
    for (let n = 2; used.has(slug.toLowerCase()); n++) slug = `${base}-${n}`
    used.add(slug.toLowerCase())
    return { route, slug }
  })
}

/** Basic-auth credentials for the target origin only (--auth); the browser never sends them elsewhere. */
function credsOption(auth) {
  return auth ? { httpCredentials: { username: auth.username, password: auth.password, origin: auth.origin } } : {}
}

async function newPage(browser, w, h, scheme, dsf, auth, timeout) {
  const context = await browser.newContext({
    viewport: { width: w, height: h }, deviceScaleFactor: dsf, colorScheme: scheme, ...credsOption(auth),
  })
  const page = await context.newPage()
  page.setDefaultTimeout(timeout) // screenshots and other waits get the run's timeout too
  const rec = { console: [], pageErrors: [], failed: [] }
  page.on('console', (m) => { if (m.type() === 'error') rec.console.push({ text: m.text(), url: m.location()?.url || '' }) })
  page.on('pageerror', (e) => rec.pageErrors.push(String(e.message || e)))
  page.on('requestfailed', (r) => rec.failed.push({ url: r.url(), status: null, reason: r.failure()?.errorText || 'failed' }))
  page.on('response', (r) => { if (r.status() >= 400) rec.failed.push({ url: r.url(), status: r.status(), reason: 'http' }) })
  return { context, page, rec }
}

/** Apply --click/--scroll/--type in order. A failing step is recorded, never thrown. */
export async function applyActions(page, actions) {
  const log = []
  for (const a of actions || []) {
    const entry = { ...a }
    try {
      if (a.type === 'click') await page.locator(a.selector).first().click({ timeout: 3000 })
      else if (a.type === 'type') await page.locator(a.selector).first().fill(a.text, { timeout: 3000 })
      else if (a.type === 'scroll') await page.evaluate((px) => window.scrollBy(0, px), a.px)
      entry.ok = true
    } catch (e) {
      entry.ok = false
      const m = String(e.message || e).split('\n')[0]
      entry.error = /Timeout/i.test(m) ? `selector matched nothing (or was not actionable) within 3s: ${a.selector}` : m
    }
    log.push(entry)
  }
  if (log.length) await page.waitForTimeout(300)
  return log
}

async function settle(page) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(300)
}

/**
 * Before a full-page shot: walk down the page one viewport at a time so loading="lazy" photos start loading,
 * wait (max 5 s) until every rendered <img> with a source is complete, restore the scroll position.
 * Returns { brokenImages, scrollHeight }. Instant scrolling, no style changes left behind.
 */
export async function loadLazyImages(page) {
  return page.evaluate(async () => {
    const MAX_STEPS = 60
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const jump = (x, y) => window.scrollTo({ left: x, top: y, behavior: 'instant' })
    const x0 = window.scrollX, y0 = window.scrollY
    const vh = window.innerHeight
    for (let i = 0, y = 0; i < MAX_STEPS; i++) {
      jump(x0, y)
      await sleep(60)
      if (y + vh >= document.documentElement.scrollHeight) break
      y += vh
    }
    const wanted = () => [...document.images].filter((im) => {
      if (!(im.currentSrc || im.getAttribute('src'))) return false
      const r = im.getBoundingClientRect()
      return r.width > 0 && r.height > 0
    })
    const deadline = Date.now() + 5000
    while (Date.now() < deadline && wanted().some((im) => !im.complete)) await sleep(50)
    jump(x0, y0)
    await sleep(50)
    return { brokenImages: wanted().filter((im) => im.naturalWidth === 0).length, scrollHeight: document.documentElement.scrollHeight }
  })
}

export async function captureCombo(browser, o) {
  const { url, route, w, h, scheme, dsf, timeout, outDir, slug = routeSlug(route), actions = [], auth } = o
  // the long-page shot needs a second context, which a one-process browser cannot give (it crashes): ask for another browser
  const another = o.another || ((fn) => fn(browser))
  const res = { route, slug, width: w, height: h, scheme }
  const { context, page, rec } = await newPage(browser, w, h, scheme, dsf, auth, timeout)
  try {
    const resp = await page.goto(url, { waitUntil: 'load', timeout })
    res.status = resp ? resp.status() : null
    // pictures of an error page are kept, but the page asked for was not checked
    if (res.status >= 400) res.error = `the page answered ${res.status}`
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
    await settle(page)
    if (actions.length) res.actions = await applyActions(page, actions)
    const m = await page.evaluate(() => {
      const iw = window.innerWidth
      const sw = document.documentElement.scrollWidth
      const offenders = []
      if (sw > iw) {
        for (const el of document.querySelectorAll('*')) {
          const r = el.getBoundingClientRect()
          if (r.right > iw + 1) {
            const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 4).map((c) => '.' + c).join('') : ''
            offenders.push({ selector: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls, right: Math.round(r.right * 10) / 10 })
            if (offenders.length >= 10) break
          }
        }
      }
      return { iw, sw, sh: document.documentElement.scrollHeight, offenders }
    })
    res.innerWidth = m.iw; res.scrollWidth = m.sw; res.overflowPx = m.sw - m.iw
    res.overflowElements = m.offenders; res.scrollHeight = m.sh
    const dir = path.join(outDir, slug)
    fs.mkdirSync(dir, { recursive: true })
    const base = path.join(dir, `${w}x${h}-${scheme}`)
    await page.screenshot({ path: base + '-fold.png', fullPage: false })
    res.fold = base + '-fold.png'
    // With movement reduced: nothing is half way in (a name that rises as it scrolls into view) and a
    // scene that holds the screen while scrolling is laid out whole. The fold shot keeps the movement.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    // lazy photos only load when scrolled to; the fold shot above is already taken
    const lazy = await loadLazyImages(page)
    res.brokenImages = lazy.brokenImages
    const fullHeight = lazy.scrollHeight
    // full-page: Chrome fails above ~16384 device px
    const opts = { path: base + '-full.png', fullPage: true }
    res.fullScale = dsf
    if (fullHeight * dsf > MAX_PX) {
      const reduced = Math.floor((MAX_PX / fullHeight) * 100) / 100
      res.fullScale = Math.min(dsf, reduced)
      await another(async (b2) => {
        const c2 = await b2.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: res.fullScale, colorScheme: scheme, reducedMotion: 'reduce', ...credsOption(auth) })
        try {
          const p2 = await c2.newPage()
          p2.setDefaultTimeout(timeout)
          await p2.goto(url, { waitUntil: 'load', timeout })
          await p2.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
          await settle(p2)
          await applyActions(p2, actions)
          await loadLazyImages(p2)
          await p2.screenshot(opts)
        } finally { await c2.close().catch(() => {}) }
      })
      res.fullScaleNote = `scrollHeight ${fullHeight}px * dsf ${dsf} > ${MAX_PX}; captured at dsf ${res.fullScale}`
    } else {
      await page.screenshot(opts)
    }
    res.full = opts.path
    res.consoleErrors = rec.console
    res.pageErrors = rec.pageErrors
    res.failedRequests = rec.failed
  } catch (e) {
    res.error = String(e.message || e).split('\n')[0]
    res.consoleErrors = rec.console; res.pageErrors = rec.pageErrors; res.failedRequests = rec.failed
  } finally {
    await context.close().catch(() => {})
  }
  return res
}

export async function axeScan(browser, o) {
  const { url, route, w, h, scheme, dsf, timeout, auth } = o
  const res = { route, scheme, width: w }
  const { context, page } = await newPage(browser, w, h, scheme, dsf, auth, timeout)
  try {
    const resp = await page.goto(url, { waitUntil: 'load', timeout })
    res.status = resp ? resp.status() : null
    if (res.status >= 400) res.error = `the page answered ${res.status}`
    await settle(page)
    await page.addScriptTag({ path: AXE_PATH })
    const r = await page.evaluate(async () => {
      const out = await window.axe.run(document)
      return out.violations.map((v) => ({
        id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length,
        targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
      }))
    })
    res.violations = r
  } catch (e) {
    res.error = String(e.message || e).split('\n')[0]
  } finally {
    await context.close().catch(() => {})
  }
  return res
}
