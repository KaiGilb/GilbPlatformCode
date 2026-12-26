import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const require = createRequire(import.meta.url)

const TOOL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LAUNCH_MS = 15000

/** Rejects after ms with `${what} took longer than ${ms / 1000} s`. The caller closes what the work was using. */
export async function within(ms, what, work) {
  let timer
  const tooLong = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${what} took longer than ${ms / 1000} s`), { timedOut: true })), ms)
  })
  try {
    return await Promise.race([work, tooLong])
  } finally {
    clearTimeout(timer)
  }
}

const firstLine = (e) => String(e.message || e).split('\n')[0]

// a browser that will not close is left: Playwright ends it when Node exits
const shut = (browser) => within(3000, 'closing the browser', browser.close()).catch(() => {})

// some browsers start and then cannot draw, so starting is not enough
async function proveItDraws(browser) {
  await within(8000, 'drawing a first page', (async () => {
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.setContent('<p>ok</p>')
    await context.close()
  })())
}

const launchOneProcess = () => chromium.launch({ channel: 'chromium-headless-shell', args: ['--single-process'], timeout: LAUNCH_MS })

function anyBrowserHere() {
  if (resolveChromeCandidates().length) return true
  try { return fs.existsSync(chromium.executablePath()) } catch { return false }
}

/**
 * A browser that works here. Never userDataDir, never Chrome.app: bundled headless shell, then bundled chromium.
 * Where none of them starts the normal way (a chat's sandbox), one process with a fresh browser for each use.
 */
export async function openBrowser() {
  if (!anyBrowserHere()) {
    throw new Error(`there is no browser for this tool on this computer yet. Ask the person to paste this in Terminal once (about 100 MB): cd "${TOOL_DIR}" && npx playwright-core install chromium-headless-shell`)
  }
  const errors = []
  const asked = process.env.KZ_SEE_ONE_PROCESS === '1'
  if (!asked) {
    const attempts = [
      ['chromium-headless-shell', { channel: 'chromium-headless-shell' }],
      ['chromium', { channel: 'chromium' }],
      ['default', {}],
    ]
    for (const [channel, options] of attempts) {
      let shared = null
      try {
        shared = await chromium.launch({ ...options, timeout: LAUNCH_MS })
        await proveItDraws(shared)
        return {
          mode: 'normal', channel, version: shared.version(), fallbackErrors: errors,
          use: (fn, ms, what) => within(ms, what, fn(shared)),
          close: () => shut(shared),
        }
      } catch (e) {
        if (shared) await shut(shared)
        errors.push(`${channel}: ${firstLine(e)}`)
      }
    }
  }
  let proof = null
  try {
    proof = await launchOneProcess()
    await proveItDraws(proof)
  } catch (e) {
    errors.push(`one process: ${firstLine(e)}`)
    throw new Error('no browser could be launched: ' + errors.join(' | '))
  } finally {
    if (proof) await shut(proof)
  }
  return {
    mode: 'one-process', why: asked ? 'KZ_SEE_ONE_PROCESS=1' : 'the normal way does not start here', channel: 'chromium-headless-shell', version: proof.version(), fallbackErrors: errors,
    // a one-process browser waits for ever (or crashes) when asked for a second context, so each use gets its own browser
    async use(fn, ms, what) {
      const fresh = await launchOneProcess()
      try { return await within(ms, what, fn(fresh)) } finally { await shut(fresh) }
    },
    async close() {},
  }
}

function browsersRoot() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== '0') return process.env.PLAYWRIGHT_BROWSERS_PATH
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ms-playwright')
  return path.join(os.homedir(), '.cache', 'ms-playwright')
}

function walkFor(dir, names, depth = 0) {
  if (depth > 5 || !fs.existsSync(dir)) return null
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isFile() && names.includes(e.name)) return p
    if (e.isDirectory() && !e.name.endsWith('.app')) { const r = walkFor(p, names, depth + 1); if (r) return r }
  }
  return null
}

/**
 * Paths of the Playwright-bundled binaries, found for the revision this playwright-core pins
 * (read from its browsers.json, never hardcoded). Same browsers openBrowser() uses.
 */
export function resolveChromeCandidates() {
  const list = []
  const root = browsersRoot()
  const pkgDir = path.dirname(require.resolve('playwright-core/package.json'))
  const spec = JSON.parse(fs.readFileSync(path.join(pkgDir, 'browsers.json'), 'utf8')).browsers
  const rev = (n) => spec.find((b) => b.name === n)?.revision
  const shellRev = rev('chromium-headless-shell')
  if (shellRev) {
    const p = walkFor(path.join(root, `chromium_headless_shell-${shellRev}`), ['chrome-headless-shell', 'chrome-headless-shell.exe'])
    if (p) list.push({ channel: 'chromium-headless-shell', path: p })
  }
  try {
    const p = chromium.executablePath() // the full chromium build of the same revision
    if (p && fs.existsSync(p)) list.push({ channel: 'chromium', path: p })
  } catch { /* none */ }
  return list
}
