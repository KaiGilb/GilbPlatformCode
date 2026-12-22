// Lighthouse, phone setting, on every page in the sitemap: 3 runs each (--runs N), the middle one by
// largest paint. Fails under 95 in speed, accessibility, best practice or SEO.
// Needs Google Chrome on this computer and a built site (npm run build).
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo']

export const middleRun = (results) =>
  [...results].sort((a, b) => a.audits['largest-contentful-paint'].numericValue - b.audits['largest-contentful-paint'].numericValue)[Math.floor((results.length - 1) / 2)]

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
  const at = process.argv.indexOf('--runs')
  const runs = at > 0 ? Number(process.argv[at + 1]) : 3
  if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs needs a whole number of at least 1.')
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
    const pages = [...readFileSync('dist/sitemap.xml', 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
    const width = Math.max(4, ...pages.map((p) => p.length))
    const row = (cells) => cells.map((c, i) => (i === 0 ? String(c).padEnd(width) : String(c).padStart(8))).join(' ')
    console.log(row(['Page', 'Speed', 'Access.', 'Practice', 'SEO', 'LCP s', 'Shift', 'Total KB', 'Pic. KB', 'JS KB']))
    for (const page of pages) {
      const results = []
      for (let i = 0; i < runs; i++) {
        const { lhr } = await lighthouse(`${origin}${page}`, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: CATEGORIES })
        if (lhr.runtimeError) throw new Error(`${page}: ${lhr.runtimeError.message}`)
        results.push(lhr)
      }
      const s = summary(middleRun(results))
      console.log(row([page, ...s.scores, s.lcp.toFixed(2), s.cls.toFixed(3), s.total.toFixed(0), s.pictures.toFixed(0), s.scripts.toFixed(0)]))
      if (s.scores.some((score) => score < 95)) failed = true
    }
    console.log(`\nMiddle of ${runs} runs by largest paint.${failed ? ' A score is under 95.' : ''}`)
  } finally {
    await chrome?.kill()
    server.kill()
  }
  process.exitCode = failed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
