// The whole build on a copy of the site with one part of each level added (test/fixtures/).
import { execFileSync } from 'node:child_process'
import { cpSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { scratch, SITE } from './helpers'

let copy: string
const read = (file: string) => readFileSync(join(copy, 'dist', file), 'utf8')
const scripts = (html: string) => [...html.matchAll(/<script(?![^>]*ld\+json)[^>]*>/g)].map((m) => /src="([^"]*)"/.exec(m[0])?.[1] ?? 'inline')

beforeAll(() => {
  copy = scratch('e2e')
  for (const entry of readdirSync(SITE)) {
    if (!['node_modules', 'dist', 'build', 'test', '.react-router', '.env'].includes(entry)) cpSync(join(SITE, entry), join(copy, entry), { recursive: true })
  }
  cpSync(join(SITE, 'test/fixtures/enhance'), join(copy, 'app/enhance'), { recursive: true })
  cpSync(join(SITE, 'test/fixtures/islands'), join(copy, 'app/islands'), { recursive: true })
  // Adding this one file is all it takes to make the page.
  cpSync(join(SITE, 'test/fixtures/content'), join(copy, 'content'), { recursive: true })
  // Vitest sets NODE_ENV=test; the build must be the production one.
  const env = { ...process.env, NODE_ENV: 'production', SITE_URL: 'https://site.test', TURNSTILE_SITE_KEY: '' }
  execFileSync('npm', ['run', 'build'], { cwd: copy, env, stdio: 'pipe' })
}, 180_000)

afterAll(() => rmSync(copy, { recursive: true, force: true }))

describe('parts in a built site', () => {
  it('sends scripts only to the page that holds the parts', () => {
    const demo = scripts(read('parts-demo/index.html'))
    expect(demo).toHaveLength(2)
    expect(demo[0]).toMatch(/^\/assets\/parts\/enhance-toggle-[\w-]+\.js$/)
    expect(demo[1]).toMatch(/^\/assets\/parts\/island-counter-[\w-]+\.js$/)
    expect(scripts(read('about/index.html'))).toEqual([])
    expect(read('sitemap.xml')).toContain('https://site.test/parts-demo/')
  })
  it('has React in one shared file, apart from the small entry', () => {
    const files = readdirSync(join(copy, 'dist/assets/parts'))
    expect(files.filter((f) => f.startsWith('react-'))).toHaveLength(1)
    expect(readFileSync(join(copy, 'dist/assets/parts', files.find((f) => f.startsWith('island-counter'))!)).length).toBeLessThan(4000)
  })
  it('has the finished island in the HTML', () => {
    expect(read('parts-demo/index.html')).toMatch(/data-island="counter"[^>]*><button[^>]*>count <!-- -->3<\/button>/)
  })
  it('comes alive: plain script at once, eager island at once, the other when near', () => {
    const out = JSON.parse(execFileSync(process.execPath, [join(SITE, 'test/fixtures/run-page.mjs'), join(copy, 'dist'), 'parts-demo/index.html'], { encoding: 'utf8' }))
    expect(out.errors).toEqual([])
    expect(out.before).toEqual(['off', 'count 3', 'count 10'])
    expect(out.afterFirstClick).toEqual(['on', 'count 4', 'count 10'])
    expect(out.afterNear).toEqual(['off', 'count 5', 'count 11'])
  })
})
