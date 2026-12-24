import { join } from 'node:path'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { locales } from '../site.config'
import { buildSite, checkDate, inLanguage, slugify, tagSlugs } from '../scripts/lib/model.mjs'
import { frontmatter, readWords } from '../scripts/lib/load.mjs'
import { feedXml } from '../scripts/lib/feed.mjs'
import { draftNeedles, readFeed } from '../scripts/gates/check-site.mjs'
import { buildCards, cardFonts, fitTitle, widthOf } from '../scripts/og/build.mjs'
import { fixtureTokens } from './fixtures/tokens'
import { scratch, SITE, writeFiles } from './helpers'

// The tests' own words, so they do not depend on yours.
const words = readWords(join(SITE, 'test/fixtures'))
const post = (n: number, more: object = {}) => ({ file: `blog/post-${n}.md`, meta: { title: `T${n}`, description: 'D', date: `2026-01-${String(n).padStart(2, '0')}`, ...more } })
const home = { file: 'index.md', meta: { title: 'Home', description: 'H' } }
const build = (files: any[], locales = ['en'], drafts = false) => buildSite({ files, locales, words, siteName: 'S', drafts })

describe('blog', () => {
  it('lists newest first, 12 to a page, with its own addresses', () => {
    const site = build([home, ...Array.from({ length: 30 }, (_, i) => post(i + 1))])
    const lists = site.pages.filter((p: any) => p.kind === 'list')
    expect(lists.map((p: any) => p.route)).toEqual(['/blog/', '/blog/page/2/', '/blog/page/3/'])
    expect(lists[0].posts.map((p: any) => p.meta.title).slice(0, 2)).toEqual(['T30', 'T29'])
    expect(lists[2].posts).toHaveLength(6)
    const second = site.byRoute.get('/blog/post-2/')
    expect([second.newer.meta.title, second.older.meta.title]).toEqual(['T3', 'T1'])
  })
  it('has no blog pages without posts, and leaves drafts out of the built site only', () => {
    expect(build([home]).pages.some((p: any) => p.kind !== 'page')).toBe(false)
    const files = [home, post(1, { draft: true, tags: ['a'] })]
    expect(build(files).pages).toHaveLength(1)
    expect(build(files, ['en'], true).byRoute.has('/blog/post-1/')).toBe(true)
  })
  it('names the file with a bad or missing date', () => {
    for (const date of [undefined, 'soon', '2026-02-30', '2026-13-01', 20260101]) {
      expect(() => build([home, post(1, { date })]), String(date)).toThrow('content/blog/post-1.md: "date"')
    }
    expect(() => build([home, post(1, { updated: 'x' })])).toThrow('"updated"')
    expect(checkDate('2026-02-28T10:00:00+01:00', 'f', 'date')).toBe('2026-02-28T10:00:00+01:00')
  })
  it('makes tag addresses from any letters, and never two the same', () => {
    expect(slugify('Vårdag på øya, Ärlig & é')).toBe('vaardag-paa-oeya-aerlig-e')
    const slugs = tagSlugs(['blå', 'blaa', 'Blå', 'C++', 'C', '日本'])
    expect(new Set(slugs.values()).size).toBe(slugs.size)
    expect(slugs.get('blaa')).toBe('blaa')
    expect(slugs.get('blå')).toMatch(/^blaa-[0-9a-f]{5}$/)
    expect(slugs.get('日本')).toMatch(/^tag-/)
  })
  it('reads frontmatter the way the pages do', () => {
    expect(frontmatter('---\ntitle: A\ndate: 2026-01-02\n---\nText', 'f')).toEqual({ meta: { title: 'A', date: '2026-01-02' }, body: 'Text' })
    expect(() => frontmatter('---\ntitle: [\n---\n', 'content/x.md')).toThrow('content/x.md')
  })
})

describe('languages', () => {
  const nb = { file: 'nb/index.md', meta: { title: 'Hjem', description: 'H' } }
  it('pairs the same file path, and only that', () => {
    const site = build([home, nb, { file: 'a.md', meta: { title: 'A' } }, { file: 'nb/a.md', meta: { title: 'A' } }, { file: 'b.md', meta: { title: 'B' } }], ['en', 'nb'])
    expect(site.byRoute.get('/nb/a/').alternates).toEqual([{ lang: 'en', route: '/a/' }, { lang: 'nb', route: '/nb/a/' }])
    expect(site.byRoute.get('/b/').alternates).toEqual([])
  })
  it('says what is missing', () => {
    expect(() => build([home], ['en', 'nb'])).toThrow('content/nb/index.md')
    expect(() => build([home, nb])).toThrow('not in locales')
    expect(() => build([home], ['en', 'xx'])).toThrow('words/xx.json')
  })
  it('takes an address into the language', () => {
    expect(inLanguage('/contact/', 'nb', 'en')).toBe('/nb/contact/')
    for (const same of ['/nb/contact/', '/file.pdf', 'https://a.test/', '#x']) expect(inLanguage(same, 'nb', 'en')).toBe(same)
    expect(inLanguage('/contact/', 'en', 'en')).toBe('/contact/')
  })
  // This one reads your own words/ folder: the languages site.config.ts lists.
  it('your words files all have the same keys: add each missing key to the file that lacks it', () => {
    const keys = (value: any, path = ''): string[] => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).flatMap(([k, v]) => keys(v, `${path}.${k}`)) : [path])
    const own = readWords(SITE)
    // What a site may set or leave out in any language.
    const optional = ['.menuCta.label', '.menuCta.to', '.menuCta.href', '.footer.tagline', '.footer.links', '.footer.legal']
    const needed = (lang: string) => keys(own[lang]).filter((key) => !optional.includes(key)).sort()
    for (const lang of locales) expect(needed(lang), `words/${lang}.json`).toEqual(needed(locales[0]!))
  })
})

describe('feed', () => {
  it('is well formed with any text', () => {
    const post = { heading: 'A < B & "C"\u0001', canonical: 'https://site.test/blog/a/', published: '2026-01-02', author: 'Å', tags: ['æ&'], description: 'D ]]>' }
    const xml = feedXml({ channel: { title: 'T', canonical: 'https://site.test/blog/', description: 'D', lang: 'en' }, address: 'https://site.test/blog/rss.xml', items: [post] })
    expect(readFeed(xml)[0]).toMatchObject({ title: 'A < B & "C"', description: 'D ]]>', pubDate: 'Fri, 02 Jan 2026 00:00:00 GMT' })
    expect(() => readFeed(xml.replace('</rss>', ''))).toThrow()
  })
  it('finds the sentences only a draft has', () => {
    const needles = draftNeedles({ meta: { title: 'Not yet shown', description: 'x' }, body: 'A sentence that others also have written.\n\nOnly the draft says this **very** special thing here.' }, 'A sentence that others also have written.')
    expect(needles).toContain('Not yet shown')
    expect(needles.join('|')).not.toContain('others also')
  })
})

describe('share cards', () => {
  const folders: string[] = []
  afterAll(() => folders.forEach((f) => rmSync(f, { recursive: true, force: true })))
  const fonts = cardFonts(SITE, fixtureTokens.brand.font)

  it('fits a title in three lines without cutting words', () => {
    for (const title of ['Kort', 'Blåbærsyltetøy og rømmegrøt på Østlandet', 'word '.repeat(60)]) {
      const { size, lines } = fitTitle(fonts.title, title)
      expect(lines.length).toBeLessThanOrEqual(3)
      for (const line of lines) expect(widthOf(fonts.title, line, size)).toBeLessThanOrEqual(1040)
      for (const word of lines.join(' ').replace(/…$/, '').split(' ')) expect(title).toContain(word)
    }
    expect(fitTitle(fonts.title, 'a'.repeat(200)).lines.length).toBeLessThanOrEqual(3)
  })
  it('draws nothing and removes old cards when share pictures are off', async () => {
    const root = scratch('cards')
    folders.push(root)
    writeFiles(root, {
      'design-tokens.json': JSON.stringify(fixtureTokens),
      'site.config.ts': "export const locales = ['en']\nexport const shareCard = { off: true, path: '/none.png', alt: '' }\n",
      'public/_og/old.png': 'x',
    })
    expect(await buildCards(root)).toEqual({ drawn: 0, cards: 0 })
    expect(existsSync(join(root, 'public/_og'))).toBe(false)
    expect(JSON.parse(readFileSync(join(root, 'app/generated/cards.json'), 'utf8'))).toEqual({ site: null, routes: {} })
  })
  it('draws each once, 1200 by 630 in 8 bits, and clears old ones', async () => {
    const root = scratch('cards')
    folders.push(root)
    writeFiles(root, {
      'design-tokens.json': JSON.stringify(fixtureTokens),
      'site.config.ts': "export const locales = ['en']\nexport const shareCard = { path: '', alt: '' }\n",
      'words/en.json': JSON.stringify(words.en),
      'content/index.md': '---\ntitle: Home\ndescription: D\n---\n',
      'public/_og/old.png': 'x',
    })
    expect((await buildCards(root)).drawn).toBe(2)
    expect((await buildCards(root)).drawn).toBe(0)
    const names = readdirSync(join(root, 'public/_og'))
    expect(names).toHaveLength(2)
    for (const name of names) {
      const png = readFileSync(join(root, 'public/_og', name))
      expect([png.readUInt32BE(16), png.readUInt32BE(20), png[24]]).toEqual([1200, 630, 8])
      expect(png.length).toBeLessThan(300 * 1024)
    }
  })
})
