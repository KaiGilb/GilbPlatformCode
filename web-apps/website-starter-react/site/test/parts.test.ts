// The whole build on a copy of the site with its pages and pictures replaced by the ones of the tests
// (test/fixtures/), so it does not depend on your content.
import { execFileSync } from 'node:child_process'
import { cpSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { scratch, SITE, writeFiles } from './helpers'

let copy: string
const read = (file: string) => readFileSync(join(copy, 'dist', file), 'utf8')
const scripts = (html: string) => [...html.matchAll(/<script(?![^>]*ld\+json)[^>]*>/g)].map((m) => /src="([^"]*)"/.exec(m[0])?.[1] ?? 'inline')

beforeAll(async () => {
  copy = scratch('e2e')
  for (const entry of readdirSync(SITE)) {
    if (!['node_modules', 'dist', 'build', 'test', 'tools', 'content', 'pictures', '.react-router', '.kz-see', '.env'].includes(entry)) cpSync(join(SITE, entry), join(copy, entry), { recursive: true })
  }
  cpSync(join(SITE, 'test/fixtures/enhance'), join(copy, 'app/enhance'), { recursive: true })
  cpSync(join(SITE, 'test/fixtures/islands'), join(copy, 'app/islands'), { recursive: true })
  cpSync(join(SITE, 'test/fixtures/sections'), join(copy, 'app/sections'), { recursive: true })
  // Adding these files is all it takes to make the pages.
  cpSync(join(SITE, 'test/fixtures/content'), join(copy, 'content'), { recursive: true })
  const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#336699' } }).jpeg().toBuffer()
  writeFiles(copy, { 'pictures/fixture-wide.jpg': await picture(1600, 800), 'pictures/fixture-tall.jpg': await picture(600, 800) })
  // The menu of this site points at pages the tests do not have.
  const words = JSON.parse(readFileSync(join(copy, 'words/en.json'), 'utf8'))
  writeFiles(copy, { 'words/en.json': JSON.stringify({ ...words, menu: [{ label: 'Home', to: '/' }], menuCta: undefined }) })
  // An owner's rules with the same selectors as the starter's and a part's.
  writeFiles(copy, { 'app/styles/site.css': '.site-header { min-height: 101px; }\n.gw-footer { min-height: 102px; }\n.prose-h1 { min-height: 103px; }\n.gw-footer-link { min-height: 104px; }\n' })
  // Vitest sets NODE_ENV=test; the build must be the production one.
  const env = { ...process.env, NODE_ENV: 'production', SITE_URL: 'https://example.com', TURNSTILE_SITE_KEY: '' }
  execFileSync('npm', ['run', 'build'], { cwd: copy, env, stdio: 'pipe' })
}, 180_000)

afterAll(() => rmSync(copy, { recursive: true, force: true }))

describe('parts in a built site', () => {
  it('sends scripts only to the page that holds the parts', () => {
    // The header menu's script is on every page; a page with nothing else has only that.
    expect(scripts(read('index.html'))).toEqual([expect.stringMatching(/enhance-section-menu-[\w-]+\.js$/)])
    const demo = scripts(read('parts-demo/index.html')).filter((s) => !s.includes('section-menu'))
    expect(demo).toHaveLength(2)
    expect(demo[0]).toMatch(/^\/assets\/parts\/enhance-toggle-[\w-]+\.js$/)
    expect(demo[1]).toMatch(/^\/assets\/parts\/island-counter-[\w-]+\.js$/)
    expect(read('sitemap.xml')).toContain('https://example.com/parts-demo/')
  })
  it('puts site.css after the starter\'s styles and the parts\', so the same selector wins', () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(read('index.html'))![1]!
    expect(css).not.toContain('site-css-starts')
    for (const [selector, value] of [['.site-header', 101], ['.gw-footer', 102], ['.prose-h1', 103], ['.gw-footer-link', 104]] as const) {
      const own = css.indexOf(`${selector}{min-height:${value}px}`)
      expect(own, selector).toBeGreaterThan(-1)
      // Nothing for that selector follows it.
      expect(css.slice(own + 1).split('}').filter((rule) => rule.split('{')[0]!.split(',').includes(selector))).toEqual([])
    }
  })
  it('has React in one shared file, apart from the small entry', () => {
    const files = readdirSync(join(copy, 'dist/assets/parts'))
    expect(files.filter((f) => f.startsWith('react-'))).toHaveLength(1)
    expect(readFileSync(join(copy, 'dist/assets/parts', files.find((f) => f.startsWith('island-counter'))!)).length).toBeLessThan(4000)
  })
  it('has the finished island in the HTML', () => {
    expect(read('parts-demo/index.html')).toMatch(/data-island="counter"[^>]*><button[^>]*>count <!-- -->3<\/button>/)
  })
  it('styles Markdown by class and leaves a section of your own as written', () => {
    const html = read('index.html')
    expect(html).toContain('<h1 class="prose-h1">')
    expect(html).toContain('<p class="prose-p">')
    expect(html).toContain('class="prose-a"')
    const section = /<section id="fixture-steps">[\s\S]*?<\/section>/.exec(html)![0]
    expect(section).toContain('<h2>Fixture steps</h2>')
    expect(section).not.toContain('prose-')
  })
  it('preloads the phone crop and the wide one apart', () => {
    const preloads = read('index.html').match(/<link rel="preload" as="image"[^>]*>/g)!
    expect(preloads).toHaveLength(2)
    expect(preloads[0]).toContain('media="(max-width: 767.98px)"')
    expect(preloads[0]).toContain('fixture-tall')
    expect(preloads[1]).toContain('media="not all and (max-width: 767.98px)"')
  })
  it('comes alive: plain script at once, eager island at once, the other when near', () => {
    const out = JSON.parse(execFileSync(process.execPath, [join(SITE, 'test/fixtures/run-page.mjs'), join(copy, 'dist'), 'parts-demo/index.html'], { encoding: 'utf8' }))
    expect(out.errors).toEqual([])
    expect(out.before).toEqual(['off', 'count 3', 'count 10'])
    expect(out.afterFirstClick).toEqual(['on', 'count 4', 'count 10'])
    expect(out.afterNear).toEqual(['off', 'count 5', 'count 11'])
  })
})
