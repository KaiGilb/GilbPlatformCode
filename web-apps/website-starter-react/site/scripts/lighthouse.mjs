// Runs Lighthouse (phone setting) on every page in the sitemap; fails under 95 in any category.
// Needs Google Chrome on this computer and a built site (npm run build).
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const chromePath = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p))
if (!chromePath) {
  console.log('Lighthouse not run: Google Chrome is not on this computer.')
  process.exit(0)
}
const { default: lighthouse } = await import('lighthouse')
const { launch } = await import('chrome-launcher')

const port = 5196
const server = spawn(process.execPath, ['scripts/preview.mjs'], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise((resolve, reject) => {
  server.stdout.once('data', resolve)
  server.once('exit', () => reject(new Error('The preview server did not start.')))
})
let chrome
let failed = false
try {
  chrome = await launch({ chromePath, chromeFlags: ['--headless=new'] })
  const pages = [...readFileSync('dist/sitemap.xml', 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
  for (const page of pages) {
    const { lhr } = await lighthouse(`http://localhost:${port}${page}`, { port: chrome.port, output: 'json', logLevel: 'error' })
    const scores = Object.values(lhr.categories).map((c) => [c.title, Math.round((c.score ?? 0) * 100)])
    console.log(`${page}  ${scores.map(([t, s]) => `${t} ${s}`).join(', ')}, largest paint ${lhr.audits['largest-contentful-paint'].displayValue}`)
    if (scores.some(([, s]) => s < 95)) failed = true
  }
} finally {
  await chrome?.kill()
  server.kill()
}
process.exit(failed ? 1 : 0)
