import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'

const require = createRequire(import.meta.url)

/** Never userDataDir, never Chrome.app: bundled headless shell, then bundled chromium. */
export async function launchBrowser() {
  const attempts = [
    ['chromium-headless-shell', () => chromium.launch({ channel: 'chromium-headless-shell' })],
    ['chromium', () => chromium.launch({ channel: 'chromium' })],
    ['default', () => chromium.launch()],
  ]
  const errors = []
  for (const [name, fn] of attempts) {
    try { return { browser: await fn(), channel: name, fallbackErrors: errors } }
    catch (e) { errors.push(`${name}: ${String(e.message).split('\n')[0]}`) }
  }
  throw new Error('no browser could be launched: ' + errors.join(' | '))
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
 * (read from its browsers.json, never hardcoded). Same browsers launchBrowser() uses.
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
