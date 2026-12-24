// Settings of the header, the type and the colours, and the warnings about large type.
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'node-html-parser'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router'
import { afterAll, describe, expect, it, vi } from 'vitest'
import tokens from '../design-tokens.json'
import * as config from '../site.config'
import { checkPalette, darkPalette } from '../scripts/contrast-check.mjs'
import { cssWarnings, typeWarnings } from '../scripts/gates/check-type.mjs'
import { buildMenu, menuPath } from '../scripts/lib/model.mjs'
import { tokensCss } from '../scripts/tokens.mjs'
import { build, fixtureSite } from './fixtures/site'
import { fixtureTokens } from './fixtures/tokens'
import { scratch, SITE, writeFiles } from './helpers'

const folders: string[] = []
afterAll(() => folders.forEach((f) => rmSync(f, { recursive: true, force: true })))

describe('the menu button', () => {
  const button = async (menuButton: 'section' | 'menu') => {
    vi.resetModules()
    vi.doMock('../site.config', () => ({ ...config, menuButton }))
    // The pages themselves are not needed here.
    vi.doMock('../app/content', () => ({ findPage: () => undefined, site: { locales: ['en'], pages: [], posts: { en: [] } } }))
    const { Header } = await import('../app/parts/Header')
    const page = parse(renderToStaticMarkup(<StaticRouter location="/"><Header /></StaticRouter>))
    vi.doUnmock('../site.config')
    vi.doUnmock('../app/content')
    return { text: page.querySelector('.gw-menu-trigger-label')!.text, name: page.querySelector('summary')!.getAttribute('aria-label')! }
  }
  it('shows the section by default', async () => {
    expect(config.menuButton).toBe('section')
    expect((await button('section')).text).toBe('Home')
  })
  it('can show the word for "Menu", and its name begins with it', async () => {
    const found = await button('menu')
    expect(found.text).toBe('Menu')
    expect(found.name.startsWith('Menu')).toBe(true)
  })
})

describe('a menu link to a place on a page', () => {
  const items = [{ label: 'Home', to: '/' }, { label: 'Food', to: '/#menu' }, { label: 'Team', to: '/about#team' }]
  it('is written for each language, with the slash before the place', () => {
    const to = (lang: string) => buildMenu({ items, lang, main: 'en', pages: [], hasPosts: false }).sections.map((s: { to: string }) => s.to)
    expect(to('en')).toEqual(['/', '/#menu', '/about/#team'])
    expect(to('nb')).toEqual(['/nb/', '/nb/#menu', '/nb/about/#team'])
    const menu = buildMenu({ items: items.slice(1), lang: 'en', main: 'en', pages: [], hasPosts: false })
    expect(menuPath(menu, '/', '/')).toBe('/_/')
  })
  it('builds when the id is there, and stops the build with the reason when it is not', async () => {
    const copy = await fixtureSite('anchor', { menu: [{ label: 'Home', to: '/' }, { label: 'Food', to: '/#menu' }] })
    folders.push(copy)
    const front = readFileSync(join(copy, 'content/index.mdx'), 'utf8')
    let printed = ''
    try {
      build(copy)
    } catch (error) {
      printed = String((error as { stderr: string }).stderr)
    }
    expect(printed).toContain('points at #menu, which is not on that page. It is a menu link: see "menu" in words/en.json.')
    writeFiles(copy, { 'content/index.mdx': `${front}\n<section id="menu">\n\nSoup.\n\n</section>\n` })
    build(copy)
    const page = parse(readFileSync(join(copy, 'dist/index.html'), 'utf8'))
    const link = page.querySelector('.gw-menu a[href="/#menu"]')!
    expect(link).toBeTruthy()
    expect(link.getAttribute('aria-current')).toBeUndefined()
  }, 180_000)
})

describe('the header above a scene that keeps to a column', () => {
  const css = readFileSync(join(SITE, 'app/styles/blocks/scene-header.css'), 'utf8')
  it.each(['.gw-bento', '.gw-split', '.gw-mosaic, .gw-points', '.gw-slides'])('takes the edges of %s', (scene) => {
    expect(css).toContain(`:first-child:is(${scene})) .site-header .site-header-row { max-width:`)
  })
})

describe('h3 and colour fields', () => {
  const brand = { ...fixtureTokens.brand }
  it('gives h3 the display settings of h1 and h2, but not in a post', () => {
    const css = tokensCss({ brand: { ...brand, font: { ...brand.font, display: { capitals: true, letterSpacing: '-0.02em' } } } })
    expect(css).toContain('h1,\nh2,\nh3:not(.post h3) {')
  })
  const color = { ...brand.color, fields: { oak: '#d8c3a5', night: { color: '#102030', text: '#ffffff' }, paper: { color: '#ffffff', text: 'fg' } } }
  it('writes each field as a variable', () => {
    const css = tokensCss({ brand: { ...brand, color } })
    for (const line of ['--brand-field-oak: #d8c3a5;', '--brand-field-night: #102030;', '--brand-field-night-text: #ffffff;', '--brand-field-paper-text: var(--brand-fg);']) expect(css).toContain(line)
    expect(() => tokensCss({ brand: { ...brand, color: { ...brand.color, fields: { 'a; }': '#fff' } } } })).toThrow('fields')
    expect(() => tokensCss({ brand: { ...brand, color: { ...brand.color, fields: { a: 'red' } } } })).toThrow('fields.a')
  })
  it('checks a field against its text colour, in light and dark', () => {
    expect(checkPalette(color).failures).toEqual([])
    expect(checkPalette({ ...color, fields: { dim: { color: '#777777', text: '#888888' } } }).failures.map((f) => f.name)).toEqual(['field dim'])
    // At night "fg" turns light, and the field that stayed white cannot carry it.
    expect(checkPalette(darkPalette(color, brand.colorDark)).failures.map((f) => f.name)).toEqual(['field paper'])
    expect(checkPalette(color, [{ name: 'own', fg: 'fg', bg: 'field-oak' }]).failures).toEqual([])
  })
  it('keeps a corner of 0 a length', () => {
    const css = tokensCss({ brand: { ...brand, radius: { sm: '0', md: '0', lg: '0' } } })
    expect(css).toContain('--site-block-radius: 0px;')
  })
})

describe('the success colour of the starter', () => {
  const mix = (a: string, b: string, part: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * part + parseInt(b.slice(i, i + 2), 16) * (1 - part)).toString(16).padStart(2, '0')).join('')}`
  it.each([['light', tokens.brand.color], ['dark', tokens.brand.colorDark]])('reads as text on the page and on its tinted grounds (%s)', (_, c) => {
    const grounds = [c.bg, mix(c.fg, c.bg, 0.07), mix(c.primary, c.bg, 0.08), mix(c.accent, c.bg, 0.16), mix(c.success, c.bg, 0.1)]
    const pairs = grounds.map((bg, i) => ({ name: `success ${i}`, fg: 'success', bg }))
    expect(checkPalette(c, pairs).failures.map((f) => f.name)).toEqual([])
  })
})

describe('warnings about large type', () => {
  it('names the line of spacing that is too tight', () => {
    const found = cssWarnings('/* -0.09em */\n.a { letter-spacing: -0.04em }\n.b {\n  color: red;\n  letter-spacing: -.062em;\n}\n@media (x) { .c { letter-spacing: -0.05em; } }', 'app/styles/site.css')
    expect(found.map((w) => w.split(':').slice(0, 2).join(':'))).toEqual(['app/styles/site.css:5', 'app/styles/site.css:7'])
    expect(found[0]).toContain('run into each other')
  })
  it('asks for paint-order beside a text stroke', () => {
    expect(cssWarnings('.a { -webkit-text-stroke: 2px red; color: transparent }', 'x.css')[0]).toContain('paint-order: stroke fill')
    expect(cssWarnings('.a { -webkit-text-stroke: 2px red; paint-order: stroke fill }\n.b { -webkit-text-stroke: 0 }', 'x.css')).toEqual([])
    expect(cssWarnings('.a { -webkit-text-stroke: 2px red } .b { paint-order: stroke fill }', 'x.css')).toHaveLength(1)
  })
  it('reads the site\'s own styles and the display face, and the build goes on', async () => {
    const root = scratch('type')
    folders.push(root)
    writeFiles(root, {
      'design-tokens.json': '{ "brand": { "font": { "display": {\n  "letterSpacing": "-0.05em"\n} } } }',
      'app/styles/site.css': '.a { letter-spacing: -0.07em }',
      'app/generated/tokens.css': '.a { letter-spacing: -0.07em }',
    })
    expect(typeWarnings(root).map((w) => w.split(':').slice(0, 2).join(':'))).toEqual(['design-tokens.json:2', 'app/styles/site.css:1'])
    expect(typeWarnings(SITE)).toEqual([])
    const copy = await fixtureSite('warned')
    folders.push(copy)
    writeFiles(copy, { 'app/styles/site.css': '.a { letter-spacing: -0.07em }' })
    expect(build(copy)).toContain('passed')
  }, 180_000)
})

describe('global class names', () => {
  it('the blog\'s small boxes have names of their own', () => {
    const css = readFileSync(join(SITE, 'app/styles/blocks/blog.css'), 'utf8')
    for (const name of ['tag', 'pager', 'author']) expect(css).not.toMatch(new RegExp(`\\.${name}(?![-\\w])`))
    expect(css).toContain('.post-tag[aria-current]')
  })
})
