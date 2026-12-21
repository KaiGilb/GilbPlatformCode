#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { startStaticServer } from './lib/server.mjs'
import { launchBrowser } from './lib/browser.mjs'
import { captureCombo, axeScan, assignSlugs } from './lib/capture.mjs'
import { buildMarkdown } from './lib/report.mjs'
import { runLighthouse, killLighthouseChrome } from './lib/lighthouse.mjs'

const USAGE = 'usage: kz-see.mjs <dir|http(s)-url> [--out dir] [--route /p]... [--sizes 375x812,...] [--schemes light,dark] [--dsf n] [--no-axe] [--lighthouse] [--click sel]... [--scroll px]... [--type sel=text]... [--timeout ms] [--json] [--auth user:pass]'

/** 'sel=text': split at the first '=' outside [...] and (...), so input[name=q]=hello works. */
function parseType(v) {
  let depth = 0
  for (let i = 0; i < v.length; i++) {
    const c = v[i]
    if (c === '[' || c === '(') depth++
    else if (c === ']' || c === ')') depth = Math.max(0, depth - 1)
    else if (c === '=' && depth === 0) return { type: 'type', selector: v.slice(0, i), text: v.slice(i + 1) }
  }
  throw new Error(`--type needs selector=text, got ${v}`)
}

function parseArgs(argv) {
  const o = { out: './.kz-see', routes: [], sizes: '375x812,360x640,1280x800', schemes: 'light,dark', dsf: 2, axe: true, lighthouse: false, actions: [], timeout: 30000, json: false, auth: null, target: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const val = () => { if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`); return argv[++i] }
    if (a === '--out') o.out = val()
    else if (a === '--route') o.routes.push(val())
    else if (a === '--sizes') o.sizes = val()
    else if (a === '--schemes') o.schemes = val()
    else if (a === '--dsf') o.dsf = Number(val())
    else if (a === '--timeout') o.timeout = Number(val())
    else if (a === '--no-axe') o.axe = false
    else if (a === '--json') o.json = true
    else if (a === '--auth') o.auth = val()
    else if (a === '--lighthouse') o.lighthouse = true
    else if (a === '--click') o.actions.push({ type: 'click', selector: val() })
    else if (a === '--scroll') { const px = Number(val()); if (!Number.isFinite(px)) throw new Error('--scroll needs a number of px'); o.actions.push({ type: 'scroll', px }) }
    else if (a === '--type') o.actions.push(parseType(val()))
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`)
    else if (!o.target) o.target = a
    else throw new Error(`unexpected argument ${a}`)
  }
  if (!o.target) throw new Error('missing <target>')
  // --auth wins over KZ_SEE_AUTH; split on the FIRST colon only
  const rawAuth = o.auth ?? process.env.KZ_SEE_AUTH ?? ''
  o.auth = null
  if (rawAuth) {
    const c = rawAuth.indexOf(':')
    if (c < 0) throw new Error('--auth (or KZ_SEE_AUTH) needs user:pass')
    o.auth = { username: rawAuth.slice(0, c), password: rawAuth.slice(c + 1) }
  }
  if (!o.routes.length) o.routes = ['/']
  o.routes = [...new Set(o.routes.map((r) => (r.startsWith('/') ? r : '/' + r)))]
  o.sizes = o.sizes.split(',').map((s) => { const m = /^(\d+)x(\d+)$/.exec(s.trim()); if (!m) throw new Error(`bad size ${s}`); return { w: +m[1], h: +m[2] } })
  o.schemes = o.schemes.split(',').map((s) => s.trim())
  for (const s of o.schemes) if (!['light', 'dark'].includes(s)) throw new Error(`bad scheme ${s}`)
  if (!(o.dsf > 0) || !(o.timeout > 0)) throw new Error('--dsf and --timeout must be positive numbers')
  return o
}

let server = null
let browser = null
let closing = null
let signalCode = 0
function cleanup() {
  closing ??= Promise.allSettled([browser?.close(), server?.close(), killLighthouseChrome()])
  return closing
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => { signalCode = sig === 'SIGINT' ? 130 : 143; await cleanup(); process.exit(signalCode) })
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  const outDir = path.resolve(o.out)
  let origin, serverInfo = null
  if (/^https?:\/\//i.test(o.target)) {
    origin = o.target.replace(/\/+$/, '')
  } else {
    const dir = path.resolve(o.target)
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`target directory not found: ${dir}`)
    server = await startStaticServer(dir)
    origin = server.origin
    serverInfo = { host: '127.0.0.1', port: server.port, root: server.root }
  }
  // credentials are only ever sent to the target's own origin
  const auth = o.auth ? { ...o.auth, origin: new URL(origin).origin } : null
  const launched = await launchBrowser()
  browser = launched.browser
  fs.mkdirSync(outDir, { recursive: true })

  const slugs = assignSlugs(o.routes)
  const slugOf = Object.fromEntries(slugs.map((x) => [x.route, x.slug]))
  const report = {
    tool: 'kz-see', startedAt: new Date().toISOString(), target: o.target, origin,
    server: serverInfo, browser: { channel: launched.channel, version: browser.version(), fallbackErrors: launched.fallbackErrors },
    options: { routes: o.routes, sizes: o.sizes, schemes: o.schemes, dsf: o.dsf, axe: o.axe, lighthouse: o.lighthouse, actions: o.actions, timeout: o.timeout, auth: o.auth ? `${o.auth.username}:***` : null },
    combos: [], axe: [], routeFolders: slugs,
  }
  for (const route of o.routes) for (const { w, h } of o.sizes) for (const scheme of o.schemes) {
    if (signalCode) break
    try {
      report.combos.push(await captureCombo(browser, { url: origin + route, route, slug: slugOf[route], actions: o.actions, w, h, scheme, dsf: o.dsf, timeout: o.timeout, outDir, auth }))
    } catch (e) {
      report.combos.push({ route, width: w, height: h, scheme, error: String(e.message || e).split('\n')[0] })
    }
  }
  if (o.axe) {
    const widest = o.sizes.reduce((a, b) => (b.w > a.w ? b : a))
    for (const route of o.routes) for (const scheme of o.schemes) {
      if (signalCode) break
      try {
        report.axe.push(await axeScan(browser, { url: origin + route, route, w: widest.w, h: widest.h, scheme, dsf: 1, timeout: o.timeout, auth }))
      } catch (e) {
        report.axe.push({ route, scheme, width: widest.w, error: String(e.message || e).split('\n')[0] })
      }
    }
  }
  if (o.lighthouse && !signalCode) {
    await browser.close().catch(() => {}) // free the machine for Lighthouse's timings
    try {
      report.lighthouse = await runLighthouse({ origin, routes: slugs, outDir, isCancelled: () => !!signalCode, auth })
    } catch (e) {
      report.lighthouse = { error: String(e.message || e).split('\n')[0] }
    }
  }
  if (!auth && report.combos.some((c) => c.status === 401)) {
    process.stderr.write(`kz-see: ${origin} answered 401 — it is locked; pass --auth user:pass or set KZ_SEE_AUTH.\n`)
  }
  if (signalCode) return
  report.finishedAt = new Date().toISOString()
  const md = buildMarkdown(report)
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2))
  fs.writeFileSync(path.join(outDir, 'report.md'), md)
  process.stdout.write(md + '\n')
  if (o.json) process.stdout.write(JSON.stringify(report, null, 2) + '\n')
}

try {
  await main()
  await cleanup()
  if (!signalCode) process.exit(0)
} catch (e) {
  process.stderr.write(`kz-see: ${e.message}\n${USAGE}\n`)
  await cleanup()
  process.exit(signalCode || 2)
}
