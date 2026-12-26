// Lighthouse, phone setting: 3 runs each (--runs N), the middle one by largest paint. Fails under 95 in
// speed, accessibility, best practice or SEO. Without addresses it measures every page in the sitemap,
// and only those; give addresses for others (npm run lighthouse -- /contact/sent/ /404.html). A page
// that asks not to be found (noindex) is not held to the SEO score.
// Needs a built site (npm run build), and Google Chrome or the browser of tools/kz-see (npm ci there once):
// that one is used where Chrome does not start, as inside a chat's sandbox.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo']

export const middleRun = (results) =>
  [...results].sort((a, b) => a.audits['largest-contentful-paint'].numericValue - b.audits['largest-contentful-paint'].numericValue)[Math.floor((results.length - 1) / 2)]

/** --runs N, and the addresses to measure instead of the sitemap's. */
export function readArgs(args) {
  let runs = 3
  const pages = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--runs') runs = Number(args[++i])
    else if (args[i].startsWith('-')) throw new Error(`lighthouse: "${args[i]}" is not an option. Use --runs N and addresses such as /about/.`)
    else pages.push(new URL(args[i], 'http://x').pathname)
  }
  if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs needs a whole number of at least 1.')
  return { runs, pages }
}

export const isHidden = (html) => /<meta[^>]+name="robots"[^>]+noindex/i.test(html)

export function summary(lhr) {
  const requests = lhr.audits['network-requests']?.details?.items ?? []
  const kb = (type) => requests.filter((r) => !type || r.resourceType === type).reduce((sum, r) => sum + (r.transferSize ?? 0), 0) / 1024
  return {
    scores: CATEGORIES.map((id) => Math.round((lhr.categories[id].score ?? 0) * 100)),
    lcp: lhr.audits['largest-contentful-paint'].numericValue / 1000,
    cls: lhr.audits['cumulative-layout-shift'].numericValue,
    total: kb(),
    pictures: kb('Image'),
    scripts: kb('Script'),
  }
}

const CHROME = 'Google Chrome'
const NO_BROWSER = 'Lighthouse not run: no browser starts here. Run "npm ci" in tools/kz-see once, then "node tools/kz-see/kz-see.mjs ./dist": it says what is missing.'
const RUN_MS = 45_000

/** A running browser for Lighthouse: Google Chrome, else the one of tools/kz-see in one process (a chat's sandbox stops Chrome's helper processes). */
export async function startBrowser({ chromePath, toolPath, launch }) {
  const ways = [
    { name: CHROME, chromePath, chromeFlags: ['--headless=new'] },
    { name: 'the browser of tools/kz-see, one process (Google Chrome does not start here)', chromePath: toolPath, chromeFlags: ['--headless', '--single-process'] },
  ]
  for (const { name, ...way } of ways) {
    if (!way.chromePath) continue
    try {
      return { chrome: await launch({ ...way, maxConnectionRetries: 20 }), name }
    } catch {
      // the next way
    }
  }
  return null
}

/** The one browser in use. A way that worked is used from then on, so a Chrome that does not start is tried once. */
export function browserKeeper({ chromePath, toolPath, launch }) {
  let ways = { chromePath, toolPath }
  let running = null
  const close = async () => {
    const old = running
    running = null
    await old?.chrome.kill()
  }
  return {
    get running() { return running },
    close,
    /** A new browser in place of the one running; null when none starts. */
    async fresh() {
      await close()
      running = await startBrowser({ ...ways, launch })
      if (running) ways = running.name === CHROME ? { chromePath: ways.chromePath } : { toolPath: ways.toolPath }
      return running
    },
  }
}

/** The work for each page, each with a fresh browser; the one already running serves the first. */
export async function eachPage(pages, keeper, work) {
  for (const page of pages) {
    if (!keeper.running && !(await keeper.fresh())) throw new Error(`${page}: ${NO_BROWSER}`)
    try {
      await work(page)
    } finally {
      await keeper.close()
    }
  }
}

/** The browser tools/kz-see draws with. That tool has its own npm ci, without which there is none. */
async function toolBrowser() {
  try {
    const { resolveChromeCandidates } = await import('../tools/kz-see/lib/browser.mjs')
    return resolveChromeCandidates().find((c) => c.channel === 'chromium-headless-shell')?.path
  } catch {
    return undefined
  }
}

/** The work's result, or undefined when it gave none in time. */
async function inTime(ms, work) {
  let timer
  try {
    return await Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, ms) })])
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  const chromePath = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p))
  const { runs, pages: asked } = readArgs(process.argv.slice(2))
  const { default: lighthouse } = await import('lighthouse')
  const { launch, killAll } = await import('chrome-launcher')

  const toolPath = await toolBrowser()
  let server
  // Stopped from outside: nothing this started may stay. Ahead of any start, so none is missed.
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    process.once(signal, () => {
      killAll()
      server?.kill()
      process.exit(code)
    })
  }
  const keeper = browserKeeper({
    chromePath,
    toolPath,
    // A Chrome that never got ready stays running unless it is stopped here. The signals are handled above.
    launch: (options) => launch({ ...options, handleSIGINT: false }).catch((error) => { killAll(); throw error }),
  })
  if (!(await keeper.fresh())) {
    console.log(NO_BROWSER)
    process.exitCode = 1
    return
  }
  console.log(`Browser: ${keeper.running.name}`)

  let failed = false
  try {
    server = spawn(process.execPath, ['scripts/preview.mjs'], { env: { ...process.env, PORT: '5196' }, stdio: ['ignore', 'pipe', 'inherit'] })
    const origin = await new Promise((resolve, reject) => {
      server.stdout.once('data', (data) => resolve(/http:\/\/localhost:\d+/.exec(String(data))[0]))
      server.once('exit', () => reject(new Error('The preview server did not start.')))
    })
    const measure = async (page) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt && !(await keeper.fresh())) throw new Error(`${page}: ${NO_BROWSER}`)
        const done = await inTime(RUN_MS, lighthouse(`${origin}${page}`, { port: keeper.running.chrome.port, output: 'json', logLevel: 'error', onlyCategories: CATEGORIES }))
        if (done) return done.lhr
      }
      throw new Error(`${page}: Lighthouse gave no answer in ${RUN_MS / 1000} s`)
    }
    const pages = asked.length ? asked : [...readFileSync('dist/sitemap.xml', 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
    const width = Math.max(4, ...pages.map((p) => p.length))
    const row = (cells) => cells.map((c, i) => (i === 0 ? String(c).padEnd(width) : String(c).padStart(8))).join(' ')
    console.log(row(['Page', 'Speed', 'Access.', 'Practice', 'SEO', 'LCP s', 'Shift', 'Total KB', 'Pic. KB', 'JS KB']))
    await eachPage(pages, keeper, async (page) => {
      const results = []
      const hidden = isHidden(await (await fetch(`${origin}${page}`)).text())
      for (let i = 0; i < runs; i++) {
        const lhr = await measure(page)
        if (lhr.runtimeError) throw new Error(`${page}: ${lhr.runtimeError.message}`)
        results.push(lhr)
      }
      const s = summary(middleRun(results))
      // SEO is the last of the four.
      const shown = hidden ? [...s.scores.slice(0, 3), '-'] : s.scores
      console.log(row([page, ...shown, s.lcp.toFixed(2), s.cls.toFixed(3), s.total.toFixed(0), s.pictures.toFixed(0), s.scripts.toFixed(0)]))
      if (shown.some((score) => score !== '-' && score < 95)) failed = true
    })
    console.log(`\nMiddle of ${runs} runs by largest paint.${failed ? ' A score is under 95.' : ''}`)
  } finally {
    await keeper.close()
    server?.kill()
  }
  process.exitCode = failed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
