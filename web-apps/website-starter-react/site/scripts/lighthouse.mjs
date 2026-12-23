// Lighthouse, phone setting: 3 runs each (--runs N), the middle one by largest paint. Fails under 95 in
// speed, accessibility, best practice or SEO. Without addresses it measures every page in the sitemap,
// and only those; give addresses for others (npm run lighthouse -- /contact/sent/ /404.html). A page
// that asks not to be found (noindex) is not held to the SEO score.
// Needs Google Chrome on this computer and a built site (npm run build).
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

async function main() {
  const chromePath = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p))
  if (!chromePath) {
    console.log('Lighthouse not run: Google Chrome is not on this computer.')
    return
  }
  const { runs, pages: asked } = readArgs(process.argv.slice(2))
  const { default: lighthouse } = await import('lighthouse')
  const { launch } = await import('chrome-launcher')

  const server = spawn(process.execPath, ['scripts/preview.mjs'], { env: { ...process.env, PORT: '5196' }, stdio: ['ignore', 'pipe', 'inherit'] })
  const origin = await new Promise((resolve, reject) => {
    server.stdout.once('data', (data) => resolve(/http:\/\/localhost:\d+/.exec(String(data))[0]))
    server.once('exit', () => reject(new Error('The preview server did not start.')))
  })
  let chrome
  let failed = false
  try {
    chrome = await launch({ chromePath, chromeFlags: ['--headless=new'] })
    const pages = asked.length ? asked : [...readFileSync('dist/sitemap.xml', 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
    const width = Math.max(4, ...pages.map((p) => p.length))
    const row = (cells) => cells.map((c, i) => (i === 0 ? String(c).padEnd(width) : String(c).padStart(8))).join(' ')
    console.log(row(['Page', 'Speed', 'Access.', 'Practice', 'SEO', 'LCP s', 'Shift', 'Total KB', 'Pic. KB', 'JS KB']))
    for (const page of pages) {
      const results = []
      const hidden = isHidden(await (await fetch(`${origin}${page}`)).text())
      for (let i = 0; i < runs; i++) {
        const { lhr } = await lighthouse(`${origin}${page}`, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: CATEGORIES })
        if (lhr.runtimeError) throw new Error(`${page}: ${lhr.runtimeError.message}`)
        results.push(lhr)
      }
      const s = summary(middleRun(results))
      // SEO is the last of the four.
      const shown = hidden ? [...s.scores.slice(0, 3), '-'] : s.scores
      console.log(row([page, ...shown, s.lcp.toFixed(2), s.cls.toFixed(3), s.total.toFixed(0), s.pictures.toFixed(0), s.scripts.toFixed(0)]))
      if (shown.some((score) => score !== '-' && score < 95)) failed = true
    }
    console.log(`\nMiddle of ${runs} runs by largest paint.${failed ? ' A score is under 95.' : ''}`)
  } finally {
    await chrome?.kill()
    server.kill()
  }
  process.exitCode = failed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
