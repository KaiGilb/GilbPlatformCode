import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveChromeCandidates, within } from './browser.mjs'
import { routeSlug } from './capture.mjs'

export const PRESETS = ['desktop', 'mobile']
let live = null // chrome currently running, for signal cleanup
let liveProfile = null // our own throw-away profile dir (never a real profile)

let stopped = false
let killAll = null // chrome-launcher's own: also ends a chrome that is still starting or never got ready

/** Called on exit/signals: stop for good (no further launches), then release chrome and profile. */
export async function killLighthouseChrome() {
  stopped = true
  await releaseChrome()
}

let releasing = Promise.resolve()
function releaseChrome() { // serialised: a signal and a run's own finally must not race over the same profile dir
  releasing = releasing.then(doRelease, doRelease)
  return releasing
}

async function doRelease() {
  const c = live; live = null
  if (c) { try { await c.kill() } catch { /* already gone */ } }
  try { killAll?.() } catch { /* already gone */ }
  const d = liveProfile; liveProfile = null
  if (d) {
    // chrome's helper processes may still be writing for a moment after kill: remove, wait, remove again
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }) } catch { /* retry */ }
      if (!fs.existsSync(d)) break
      await new Promise((r) => setTimeout(r, 250))
    }
  }
}

function guard(p) {
  if (/Google Chrome\.app|\/Applications\/Google Chrome|Chrome\/User Data/i.test(p)) {
    throw new Error('refusing to drive a personal Google Chrome install')
  }
  return p
}

function scores(lhr) {
  const s = {}
  for (const [id, c] of Object.entries(lhr.categories || {})) s[id] = c.score == null ? null : Math.round(c.score * 100)
  return s
}

/** One Lighthouse run in its own throw-away chrome (own temp profile, deleted after the run). */
async function runOnce(mods, cand, url, preset, auth, oneProcess) {
  try { fs.accessSync(guard(cand.path), fs.constants.X_OK) } catch (e) {
    if (/refusing/.test(e.message)) throw e
    throw new Error(`browser binary not runnable: ${cand.path}`)
  }
  if (stopped) throw new Error('cancelled')
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-see-lh-'))
  liveProfile = profile
  // chrome-launcher can emit an unhandled 'error' event on a spawn failure; turn it into a normal rejection
  let onFatal
  const fatal = new Promise((_, rej) => { onFatal = (e) => rej(e); process.once('uncaughtException', onFatal) })
  fatal.catch(() => {})
  try { return await Promise.race([launchAndRun(mods, cand, url, preset, auth, oneProcess, profile), fatal]) }
  finally {
    process.removeListener('uncaughtException', onFatal)
    // a run given up on may end late: it must not release the next run's chrome
    if (liveProfile === profile) await releaseChrome()
  }
}

async function launchAndRun({ lighthouse, desktopConfig, launch }, cand, url, preset, auth, oneProcess, profile) {
  const chrome = await launch({
    userDataDir: profile,
    handleSIGINT: false, // kz-see owns SIGINT/SIGTERM (chrome-launcher's handler would process.exit before our cleanup)
    chromePath: guard(cand.path),
    port: 0, // random free port; chrome-launcher reads the real one back
    chromeFlags: ['--headless', '--remote-debugging-port=0', '--no-first-run', '--disable-gpu', ...(oneProcess ? ['--single-process'] : [])],
    maxConnectionRetries: 20,
    logLevel: 'silent',
  })
  if (liveProfile !== profile) { // released while chrome was starting
    chrome.kill()
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
    throw new Error('cancelled')
  }
  live = chrome
  try {
    // --auth: Lighthouse drives its own Chrome, so the Basic header goes in as extraHeaders. Known limit:
    // extraHeaders go to EVERY request of the page (also third-party ones); see README.
    const flags = { port: chrome.port, output: 'json', logLevel: 'error' }
    if (auth) flags.extraHeaders = { Authorization: 'Basic ' + Buffer.from(`${auth.username}:${auth.password}`, 'utf8').toString('base64') }
    const result = await lighthouse(url, flags, preset === 'desktop' ? desktopConfig : undefined)
    if (!result?.lhr) throw new Error('no result')
    const lhr = result.lhr
    // the saved report echoes the settings: never keep the credentials in it
    if (lhr.configSettings?.extraHeaders) lhr.configSettings.extraHeaders = { Authorization: 'Basic ***' }
    if (lhr.runtimeError) throw new Error(`${lhr.runtimeError.code}: ${String(lhr.runtimeError.message).split('\n')[0]}`)
    return { lhr, port: chrome.port, version: lhr.environment?.hostUserAgent || '' }
  } finally {
    if (liveProfile === profile) await releaseChrome()
  }
}

/**
 * Returns the report's `lighthouse` value. Never throws: failure becomes {error}.
 * routes: [{route, slug}]. KZ_SEE_LH_CHROME_PATH overrides the binary (test hook).
 */
export async function runLighthouse({ origin, routes, outDir, isCancelled, auth, oneProcess = false, left = () => Infinity }) {
  let mods
  try {
    const [lh, cl, desk] = await Promise.all([
      import('lighthouse'), import('chrome-launcher'), import('lighthouse/core/config/desktop-config.js'),
    ])
    mods = { lighthouse: lh.default, launch: cl.launch, desktopConfig: desk.default }
    killAll = cl.killAll
  } catch (e) {
    return { error: `lighthouse could not be loaded: ${String(e.message).split('\n')[0]}` }
  }
  let cands = process.env.KZ_SEE_LH_CHROME_PATH
    ? [{ channel: 'override', path: process.env.KZ_SEE_LH_CHROME_PATH }]
    : resolveChromeCandidates().filter((c) => !oneProcess || c.channel === 'chromium-headless-shell')
  if (!cands.length) return { error: 'no bundled chromium binary found for lighthouse' }

  const out = { lighthouseVersion: null, browser: null, fallbackErrors: [], runs: [] }
  try { out.lighthouseVersion = (await import('lighthouse/package.json', { with: { type: 'json' } })).default.version } catch { /* optional */ }
  let ci = 0
  for (const { route, slug } of routes) for (const preset of PRESETS) {
    if (isCancelled?.()) return out
    const run = { route, preset }
    let done = false
    if (left() < 5000) { // too little time to get a score
      run.notRun = true
      run.error = 'not run: the time limit was reached'
      done = true
    }
    while (!done && ci < cands.length) {
      try {
        const r = await within(Math.min(30000, left()), 'Lighthouse', runOnce(mods, cands[ci], origin + route, preset, auth, oneProcess))
        run.scores = scores(r.lhr)
        run.finalUrl = r.lhr.finalDisplayedUrl || r.lhr.finalUrl
        run.chrome = r.version
        run.browser = cands[ci].channel
        const dir = path.join(outDir, slug); fs.mkdirSync(dir, { recursive: true })
        run.reportJson = path.join(dir, `lighthouse-${preset}.json`)
        fs.writeFileSync(run.reportJson, JSON.stringify(r.lhr))
        out.browser = { channel: cands[ci].channel, path: cands[ci].path }
        done = true
      } catch (e) {
        const msg = String(e.message || e).split('\n')[0]
        // until one binary has worked, any failure may be the binary's fault: try the next one
        if (stopped || isCancelled?.()) { run.error = 'cancelled'; done = true }
        else if (e.timedOut) { await releaseChrome(); run.error = msg; done = true } // slow is not the binary's fault
        else if (!out.browser && ci + 1 < cands.length) { out.fallbackErrors.push(`${cands[ci].channel}: ${msg}`); ci++ }
        else { run.error = msg; done = true }
      }
    }
    if (!done) run.error = 'no usable browser binary: ' + out.fallbackErrors.join(' | ')
    out.runs.push(run)
  }
  if (!out.browser && out.runs.every((r) => r.error)) out.error = out.runs[0]?.error || 'lighthouse produced no result'
  return out
}
