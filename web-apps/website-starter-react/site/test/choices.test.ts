// What an owner may choose, on one build of the tests' own site: no share pictures, no logo, a page
// hidden from search, and addresses written as the words of a link in Markdown pages.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'node-html-parser'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build, fixtureSite } from './fixtures/site'
import { fixtureTokens } from './fixtures/tokens'
import { SITE, writeFiles } from './helpers'

let copy: string
let printed: string
const read = (file: string) => readFileSync(join(copy, 'dist', file), 'utf8')
const links = (file: string) => parse(read(file)).querySelector('main')!.querySelectorAll('a').map((a) => [a.getAttribute('href'), a.text.trim()])
const words = 'These words make the page long enough to count as finished, so the build has nothing to say about its length. '.repeat(3)

beforeAll(async () => {
  const config = readFileSync(join(SITE, 'test/fixtures/site.config.ts'), 'utf8').replace('off: false', 'off: true')
  copy = await fixtureSite('choices', { config, tokens: { brand: { ...fixtureTokens.brand, identity: { ...fixtureTokens.brand.identity, logo: '' } } } })
  rmSync(join(copy, 'public/logo.svg'))
  writeFiles(copy, {
    'content/links.mdx': `---
title: Test links
description: Addresses as the words of links.
image: fixture-wide.jpg
---

# Links

${words}

<a href="mailto:one@site.test">one@site.test</a>

<div><a href="https://www.site.test/">www.site.test</a> and <A href="/">https://two.site.test</A></div>

<a href="mailto:three@site.test">
three@site.test
</a>

Bare: four@site.test and www.four.test
`,
    'content/plain.md': `---
title: Test plain
description: Addresses in plain Markdown.
---

# Plain

${words}

[five@site.test](mailto:five@site.test) [www.five.test](https://www.five.test/) six@site.test
`,
    'content/hidden.md': `---\ntitle: Test hidden\ndescription: A page kept out of search.\nnoindex: true\n---\n\n# Hidden\n\n${words}\n`,
    'content/blog/post.md': `---\ntitle: Test post\ndescription: A post with a picture.\ndate: 2026-01-02\nimage: fixture-wide.jpg\n---\n\n${words}\n`,
  })
  printed = build(copy)
}, 180_000)

afterAll(() => rmSync(copy, { recursive: true, force: true }))

const PAGES = ['index.html', 'links/index.html', 'blog/post/index.html', 'blog/index.html', '404.html']

describe('share pictures turned off', () => {
  it('names none on any page, also one with its own image, and draws none', () => {
    for (const page of PAGES) {
      const html = read(page)
      expect(html, page).not.toMatch(/og:image|twitter:image/)
      expect(html, page).toContain('<meta name="twitter:card" content="summary">')
      for (const [, data] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) expect(data, page).not.toMatch(/"(image|logo)"/)
    }
    expect(existsSync(join(copy, 'dist/_og'))).toBe(false)
  })
})

describe('a site without a logo', () => {
  it('links an icon file of its own on every page, and writes it only to dist/', () => {
    for (const page of PAGES) {
      expect(read(page), page).toContain('<link rel="icon" href="/icon.svg" type="image/svg+xml">')
      expect(read(page), page).not.toContain('data:image/svg')
    }
    expect(read('icon.svg')).toContain('>T</text>')
    expect(existsSync(join(copy, 'public/icon.svg'))).toBe(false)
  })
})

describe('a hidden page that is not the front page', () => {
  it('is named by the build, which passes', () => {
    expect(printed).toContain('Hidden from search (noindex): /hidden/\n')
    expect(printed).toContain('Gates G1 to G11 passed')
  })
})

describe('addresses in links', () => {
  it('makes no link inside a link in .mdx, and still links a bare address', () => {
    expect(links('links/index.html')).toEqual([
      ['mailto:one@site.test', 'one@site.test'],
      ['https://www.site.test/', 'www.site.test'],
      ['/', 'https://two.site.test'],
      ['mailto:three@site.test', 'three@site.test'],
      ['mailto:four@site.test', 'four@site.test'],
      ['http://www.four.test', 'www.four.test'],
    ])
  })
  it('keeps links of plain .md as written', () => {
    expect(links('plain/index.html')).toEqual([
      ['mailto:five@site.test', 'five@site.test'],
      ['https://www.five.test/', 'www.five.test'],
      ['mailto:six@site.test', 'six@site.test'],
    ])
  })
})
