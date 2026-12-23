// An owner's Footer in app/sections/ replaces the starter's, on a copy of the site with its samples.
import { execFileSync } from 'node:child_process'
import { cpSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { scratch, SITE } from './helpers'

let copy: string
const footers = (file: string) => readFileSync(join(copy, 'dist', file), 'utf8').match(/<footer[\s\S]*?<\/footer>/g) ?? []

beforeAll(() => {
  copy = scratch('footer')
  for (const entry of readdirSync(SITE)) {
    if (!['node_modules', 'dist', 'build', 'test', 'tools', '.react-router', '.kz-see', '.env'].includes(entry)) cpSync(join(SITE, entry), join(copy, entry), { recursive: true })
  }
  // The one file an owner adds.
  cpSync(join(SITE, 'test/fixtures/footer/Footer.tsx'), join(copy, 'app/sections/Footer.tsx'))
  const env = { ...process.env, NODE_ENV: 'production', SITE_URL: 'https://example.com', TURNSTILE_SITE_KEY: '' }
  execFileSync('npm', ['run', 'build'], { cwd: copy, env, stdio: 'pipe' })
}, 180_000)

afterAll(() => rmSync(copy, { recursive: true, force: true }))

describe('a footer of your own', () => {
  it('stands alone on every kind of page, with the links and the feed the starter gave it', () => {
    for (const page of ['index.html', 'about/index.html', 'blog/index.html', 'blog/welcome/index.html', '404.html']) {
      const found = footers(page)
      expect(found, page).toHaveLength(1)
      expect(found[0], page).not.toContain('gw-footer')
      expect(found[0], page).toContain('href="/about/"')
      expect(found[0], page).toContain('href="/blog/rss.xml"')
    }
  })
  it('brings none of the starter\'s footer styles with it', () => {
    expect(readFileSync(join(copy, 'dist/about/index.html'), 'utf8')).not.toContain('.gw-footer')
  })
})
