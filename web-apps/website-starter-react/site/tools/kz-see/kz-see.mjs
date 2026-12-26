#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startStaticServer } from './lib/server.mjs'
import { captureCombo, axeScan, assignSlugs } from './lib/capture.mjs'
import { buildMarkdown } from './lib/report.mjs'

// these two need the tool's packages, so they are loaded late: without npm ci there is a clear line, not a stack
let openBrowser, within, runLighthouse, killLighthouseChrome, PRESETS
async function loadPackages() {
  try {
    ({ openBrowser, within } = await import('./lib/browser.mjs'))
    ;({ runLighthouse, killLighthouseChrome, PRESETS } = await import('./lib/lighthouse.mjs'))
  } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND' || !e.message.startsWith('Cannot find package')) throw e
    throw new Error(`its packages are not installed. Run once: cd "${path.dirname(fileURLToPath(import.meta.url))}" && npm ci`)
  }
}

const USAGE = 'usage: kz-see.mjs <dir|http(s)-url> [--out dir] [--route /p]... [--sizes 375x812,...] [--schemes light,dark] [--dsf n] [--no-axe] [--lighthouse] [--click sel]... [--scroll px]... [--type sel=text]... [--timeout ms] [--limit seconds] [--json] [--auth user:pass]'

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
  const o = { out: './.kz-see', routes: [], sizes: '375x812,360x640,1280x800', schemes: 'light,dark', dsf: 2, axe: true, lighthouse: false, actions: [], timeout: 20000, limit: 100, json: false, auth: null, target: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const val = () => { if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`); return argv[++i] }
    if (a === '--out') o.out = val()
    else if (a === '--route') o.routes.push(val())
    else if (a === '--sizes') o.sizes = val()
    else if (a === '--schemes') o.schemes = val()
    else if (a === '--dsf') o.dsf = Number(val())
    else if (a === '--timeout') o.timeout = Number(val())
    else if (a === '--limit') o.limit = Number(val())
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
  if (!(o.limit > 0)) throw new Error('--limit must be a positive number of seconds')
  return o
}

let server = null
let browser = null
let closing = null
let signalCode = 0
function cleanup() {
  closing ??= Promise.allSettled([browser?.close(), server?.close(), killLighthouseChrome?.()])
  return closing
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => { signalCode = sig === 'SIGINT' ? 130 : 143; await cleanup(); process.exit(signalCode) })
}

/** Three at a time: quick, without a crowd of browsers. */
async function threeAtATime(items, work) {
  let next = 0
  const worker = async () => { while (next < items.length && !signalCode) { const i = next++; await work(items[i], i) } }
  await Promise.all([worker(), worker(), worker()])
}

/** Every check that was asked for and has no result. */
function missingChecks(report) {
  const out = []
  for (const c of report.combos) if (c.error) out.push(`${c.route} ${c.width}x${c.height} ${c.scheme}: ${c.error}`)
  for (const a of report.axe) if (a.error) out.push(`axe ${a.route} ${a.scheme}: ${a.error}`)
  if (report.options.lighthouse) {
    const lh = report.lighthouse
    for (const route of report.options.routes) for (const preset of PRESETS) {
      const run = lh?.runs?.find((x) => x.route === route && x.preset === preset)
      const error = run?.error || lh?.error || (run ? undefined : 'not run')
      if (error) out.push(`lighthouse ${route} ${preset}: ${error}`)
    }
  }
  return out
}

const REPORT = ['report.md', 'report.json']
const OTHER_REPORT = ['kz-see-report.md', 'kz-see-report.json']

/** Whether this tool wrote the report file: a person's own file of that name is never removed or written over. */
function isOurs(file) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    return file.endsWith('.md') ? text.split('\n')[0] === '# kz-see report' : JSON.parse(text).tool === 'kz-see'
  } catch {
    return false
  }
}

function writeReport(report, outDir, json) {
  report.finishedAt = new Date().toISOString()
  report.missing = missingChecks(report)
  const md = buildMarkdown(report)
  fs.mkdirSync(outDir, { recursive: true })
  const taken = REPORT.map((name) => path.join(outDir, name)).some((file) => fs.lstatSync(file, { throwIfNoEntry: false }) && !isOurs(file))
  const [mdName, jsonName] = taken ? OTHER_REPORT : REPORT
  fs.writeFileSync(path.join(outDir, jsonName), JSON.stringify(report, null, 2))
  fs.writeFileSync(path.join(outDir, mdName), md)
  if (taken) process.stderr.write(`kz-see: ${outDir} holds a report.md or report.json this tool did not write. It is left as it is; this report is in ${mdName} and ${jsonName}.\n`)
  process.stdout.write(md + '\n')
  if (json) process.stdout.write(JSON.stringify(report, null, 2) + '\n')
}

/** Returns the exit code, or null when the last guard has taken over. */
async function main() {
  const started = Date.now()
  let o
  try { o = parseArgs(process.argv.slice(2)) } catch (e) { e.wrongCall = true; throw e }
  const left = () => started + o.limit * 1000 - Date.now()
  const notRun = `not run: the time limit of ${o.limit} s was reached`
  const outDir = path.resolve(o.out)
  // an earlier run's report must never stand in for this one, however this one ends
  for (const file of [...REPORT, ...OTHER_REPORT].map((name) => path.join(outDir, name))) if (isOurs(file)) fs.rmSync(file, { force: true })
  await loadPackages()
  let origin, serverInfo = null
  if (/^https?:\/\//i.test(o.target)) {
    origin = o.target.replace(/\/+$/, '')
  } else {
    const dir = path.resolve(o.target)
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw Object.assign(new Error(`target directory not found: ${dir}`), { wrongCall: true })
    server = await startStaticServer(dir)
    origin = server.origin
    serverInfo = { host: '127.0.0.1', port: server.port, root: server.root }
  }
  // credentials are only ever sent to the target's own origin
  const auth = o.auth ? { ...o.auth, origin: new URL(origin).origin } : null

  // every check is listed as not run from the start, so the report is honest whenever it is written
  const slugs = assignSlugs(o.routes)
  const slugOf = Object.fromEntries(slugs.map((x) => [x.route, x.slug]))
  const pictures = []
  for (const route of o.routes) for (const { w, h } of o.sizes) for (const scheme of o.schemes) pictures.push({ route, w, h, scheme })
  const widest = o.sizes.reduce((a, b) => (b.w > a.w ? b : a))
  const scans = []
  if (o.axe) for (const route of o.routes) for (const scheme of o.schemes) scans.push({ route, scheme })
  const report = {
    tool: 'kz-see', startedAt: new Date().toISOString(), target: o.target, origin,
    server: serverInfo, browser: { channel: null, version: null, mode: null, fallbackErrors: [] },
    options: { routes: o.routes, sizes: o.sizes, schemes: o.schemes, dsf: o.dsf, axe: o.axe, lighthouse: o.lighthouse, actions: o.actions, timeout: o.timeout, limit: o.limit, auth: o.auth ? `${o.auth.username}:***` : null },
    combos: pictures.map(({ route, w, h, scheme }) => ({ route, width: w, height: h, scheme, error: notRun })),
    axe: scans.map(({ route, scheme }) => ({ route, scheme, width: widest.w, error: notRun })),
    routeFolders: slugs,
  }
  if (o.lighthouse) report.lighthouse = { error: notRun }

  // the last guard: something did not give up when it should have
  let guardFired = false
  const lastGuard = setTimeout(async () => {
    if (signalCode) return
    guardFired = true
    try { writeReport(report, outDir, o.json) } catch (e) { process.stderr.write(`kz-see: ${e.message}\n`) }
    await within(5000, 'cleaning up', cleanup()).catch(() => {})
    process.exit(3)
  }, Math.min(o.limit * 1000 + 10000, 2 ** 31 - 1))

  browser = await openBrowser()
  report.browser = { channel: browser.channel, version: browser.version, mode: browser.mode, why: browser.why, fallbackErrors: browser.fallbackErrors }
  const host = new URL(origin).hostname
  if (browser.mode === 'one-process' && !['localhost', '127.0.0.1', '[::1]'].includes(host)) {
    throw new Error(`in this sandbox the browser runs in one process, which is less protected, so it opens only pages on this computer, not ${origin}. Give the built folder, or check that address outside the chat.`)
  }
  fs.mkdirSync(outDir, { recursive: true })

  const check = async (list, i, what, work) => {
    if (left() <= 0) return
    try {
      list[i] = await browser.use(work, Math.min(30000, left()), what)
    } catch (e) {
      const { error: _, ...which } = list[i]
      list[i] = { ...which, error: String(e.message || e).split('\n')[0] }
    }
  }
  const another = (fn) => browser.use(fn, Math.min(30000, left()), 'the long picture')
  await threeAtATime(pictures, ({ route, w, h, scheme }, i) => check(report.combos, i, 'the picture', (b) =>
    captureCombo(b, { url: origin + route, route, slug: slugOf[route], actions: o.actions, w, h, scheme, dsf: o.dsf, timeout: o.timeout, outDir, auth, another })))
  await threeAtATime(scans, ({ route, scheme }, i) => check(report.axe, i, 'the axe scan', (b) =>
    axeScan(b, { url: origin + route, route, w: widest.w, h: widest.h, scheme, dsf: 1, timeout: o.timeout, auth })))
  if (o.lighthouse && !signalCode && !guardFired) {
    await browser.close() // free the machine for Lighthouse's timings
    try {
      report.lighthouse = await runLighthouse({ origin, routes: slugs, outDir, isCancelled: () => !!signalCode, auth, oneProcess: browser.mode === 'one-process', left })
      for (const run of report.lighthouse.runs || []) if (run.notRun) run.error = notRun
      if (report.lighthouse.runs?.every((run) => run.notRun)) report.lighthouse.error = notRun
    } catch (e) {
      report.lighthouse = { error: String(e.message || e).split('\n')[0] }
    }
  }
  if (guardFired) return null
  clearTimeout(lastGuard)
  if (!auth && report.combos.some((c) => c.status === 401)) {
    process.stderr.write(`kz-see: ${origin} answered 401: it is locked; pass --auth user:pass or set KZ_SEE_AUTH.\n`)
  }
  if (signalCode) return null
  writeReport(report, outDir, o.json)
  return report.missing.length ? 3 : 0
}

try {
  const code = await main()
  if (code !== null) {
    await cleanup()
    if (!signalCode) process.exit(code)
  }
} catch (e) {
  process.stderr.write(`kz-see: ${e.message}\n${e.wrongCall ? USAGE + '\n' : ''}`)
  await cleanup()
  process.exit(signalCode || 2)
}
