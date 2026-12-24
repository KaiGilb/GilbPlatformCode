// Styles per page, pictures in Markdown, the post's script and "Read next".
import { describe, expect, it } from 'vitest'
import { letterIcon } from '../app/lib'
import { readPictureAddress } from '../app/parts/markdown'
import { finishPage } from '../scripts/finish.mjs'
import { rehypeNoLinkInLink, rehypePictures } from '../scripts/lib/markdown.mjs'
import { buildMenu, menuPath, readNext } from '../scripts/lib/model.mjs'
import { blockSheets, classesOf, sheetsFor } from '../scripts/lib/part-styles.mjs'

const sheet = (name: string, css: string) => ({ id: name, name, css, classes: classesOf(css) })
const sheets = [sheet('faq', '.gw-faq{margin:0}.gw-faq .gw-faq-q{margin:0}'), sheet('blog', '.post>:is(.prose-p,.pictures){margin:0}')]
const page = (body: string) => `<html><head></head><body>${body}</body></html>`
const finish = (body: string) => finishPage(page(body), { readAsset: () => '', parts: { enhance: {}, island: {} }, sheets })

describe('only the styles a page uses', () => {
  it('puts in a whole sheet when its block is there, and none when it is not', () => {
    expect(finish('<div class="gw-faq"></div>')).toContain(`<style>${sheets[0]!.css}</style>`)
    expect(finish('<p class="prose-p pictures"></p>')).not.toContain('<style>')
  })

  it('keeps the starter\'s own block sheets off pages that have none of their blocks', () => {
    const own = blockSheets(process.cwd()).filter((s) => ['blog', 'pictures', 'pullquote'].includes(s.name))
    expect(own).toHaveLength(3)
    expect(sheetsFor(own, { classes: new Set(['content', 'prose-h1', 'prose-p', 'table-scroll']), names: new Set() })).toEqual([])
  })

  it('takes the classes a selector starts with', () => {
    expect([...classesOf('.post > :is(.prose-p, .pictures){a:b} @media (min-width:1px){.x,.y .z{a:b}}')]).toEqual(['post', 'x', 'y'])
  })
})

describe('the post and its pictures', () => {
  it('gives the article the viewer only when a picture in it opens', () => {
    expect(finish('<article data-post="" data-words="{}"><a data-lightbox="" href="/a.webp">a</a></article>')).toContain('data-enhance="image-lightbox"')
    const none = finish('<article data-post="" data-words="{}"><p>text</p></article>')
    expect(none).not.toContain('data-enhance')
    expect(none).not.toContain('data-words')
  })

  it('reads the words after # in a picture address', () => {
    expect(readPictureAddress('boat.jpg')).toEqual({ src: 'boat.jpg' })
    expect(readPictureAddress('../../pictures/a/boat.jpg#wide,no-zoom')).toEqual({ src: 'a/boat.jpg', size: 'wide', zoom: false })
    expect(readPictureAddress('boat.jpg#full')).toMatchObject({ size: 'full' })
    expect(() => readPictureAddress('boat.jpg#wid')).toThrow('"#wid" is not one of')
  })

  it('puts pictures on following lines side by side, and leaves out linked ones', () => {
    const img = () => ({ type: 'element', tagName: 'img', properties: {}, children: [] })
    const p = (children: object[]) => ({ type: 'element', tagName: 'p', properties: {}, children })
    const link = { type: 'element', tagName: 'a', properties: {}, children: [img()] }
    const tree = { type: 'root', children: [p([img()]), p([img(), { type: 'text', value: '\n' }, img()]), p([link])] }
    rehypePictures()(tree)
    const [one, row, linked] = tree.children as any[]
    expect(one.properties).toEqual({ 'data-block': '' })
    expect(row.properties.className).toEqual(['pictures'])
    expect(row.children.map((c: any) => c.properties)).toEqual([{ 'data-row': '' }, { 'data-row': '' }])
    expect(linked.children[0].children[0].properties).toEqual({ 'data-no-zoom': '' })
  })
})

describe('a link inside a link', () => {
  const el = (tagName: string, children: any[] = []) => ({ type: 'element', tagName, properties: {}, children })
  const jsx = (name: string, children: any[]) => ({ type: 'mdxJsxFlowElement', name, attributes: [], children })
  const text = { type: 'text', value: 'x@site.test' }

  it('takes the inner Markdown link away and keeps its words, in <a> and <A>, however deep', () => {
    for (const outer of ['a', 'A']) {
      const tree = { type: 'root', children: [jsx(outer, [el('p', [el('a', [text])])])] }
      rehypeNoLinkInLink()(tree)
      expect((tree.children[0] as any).children[0].children).toEqual([text])
    }
  })
  it('leaves a link that stands alone', () => {
    const tree = { type: 'root', children: [el('p', [el('a', [text])])] }
    rehypeNoLinkInLink()(tree)
    expect(tree.children[0]!.children).toEqual([el('a', [text])])
  })
})

describe('the icon of a site without a logo', () => {
  const svg = (name: string) => decodeURIComponent(letterIcon(name, { primary: '#14532d', primaryFg: '#f0fdf4' }).replace('data:image/svg+xml,', ''))

  it('is the first letter of the name on the brand color', () => {
    expect(svg('  north Studio')).toContain('>N</text>')
    expect(svg('north')).toContain('fill="#14532d"')
    expect(svg('north')).toContain('fill="#f0fdf4">N<')
    expect(svg('"Øya" bakeri')).toContain('>Ø</text>')
    expect(svg('7 Seas')).toContain('>7</text>')
  })
  it('is well formed with any name', () => {
    expect(svg('<&>')).toContain('>&lt;</text>')
    expect(svg('&')).toContain('>&amp;</text>')
  })
})

describe('read next', () => {
  const post = (route: string, ...tags: string[]) => ({ route, tags: tags.map((slug) => ({ slug, name: slug })) }) as any

  it('takes posts with the same tags first, then the newest, and never the post itself', () => {
    const all = [post('/e/'), post('/d/', 'a'), post('/c/', 'b'), post('/b/', 'a', 'b'), post('/a/', 'a', 'b')]
    expect(readNext(all[4]!, all).map((p) => p.route)).toEqual(['/b/', '/d/', '/c/'])
    expect(readNext(all[0]!, [all[0]!])).toEqual([])
  })
})

describe('the header menu', () => {
  const page = (route: string, title: string, more: Record<string, unknown> = {}) => ({ kind: 'page', lang: 'en', route, key: route, meta: { title, ...more } })
  const pages = [page('/services/b/', 'Beta'), page('/services/a/', 'Alpha'), page('/services/first/', 'Zulu', { order: 1 }), page('/services/hidden/', 'No', { noindex: true }), page('/about/', 'About')]
  const build = (items: any[], more: Record<string, unknown> = {}) => buildMenu({ items, lang: 'en', main: 'en', pages, hasPosts: false, ...more })

  it('takes a plain list and lists the pages under each section once', () => {
    const menu = build([{ label: 'Home', to: '/' }, { label: 'Services', to: '/services', pages: [{ label: 'Our beta', to: '/services/b/' }] }, { label: 'Blog', to: '/blog/' }])
    expect(menu.sections.map((s: any) => s.to)).toEqual(['/', '/services/'])
    expect(menu.sections[0].links).toBeUndefined()
    expect(menu.sections[1].links.map((l: any) => l.label)).toEqual(['Our beta', 'Zulu', 'Alpha'])
  })

  it('lists the newest posts under the blog', () => {
    const posts = [1, 2, 3, 4, 5, 6].map((n) => ({ kind: 'post', lang: 'en', route: `/blog/p${n}/`, key: `/blog/p${n}/`, meta: { title: `Post ${n}` } }))
    const menu = buildMenu({ items: [{ label: 'Blog', to: '/blog/' }], lang: 'en', main: 'en', pages: posts, hasPosts: true })
    expect(menu.sections[0].links.map((l: any) => l.label)).toEqual(['Post 1', 'Post 2', 'Post 3', 'Post 4'])
  })

  it('takes places elsewhere and a call to action', () => {
    const menu = build([{ label: 'Home', to: '/', also: [{ label: 'Shop', href: 'https://shop.example.com' }] }], { cta: { label: 'Call', to: '/contact' } })
    expect(menu.sections[0].also).toEqual(['place-1'])
    expect(menu.places[0]).toMatchObject({ id: 'place-1', label: 'Shop' })
    expect(menu.cta.to).toBe('/contact/')
  })

  it('marks no section for a page outside all of them, also in a second language', () => {
    const menu = buildMenu({ items: [{ label: 'Hjem', to: '/' }, { label: 'Blogg', to: '/blog/' }], lang: 'nb', main: 'en', pages: [], hasPosts: true })
    expect(menuPath(menu, '/nb/', '/nb/')).toBe('/nb/')
    expect(menuPath(menu, '/nb/blog/page/2/', '/nb/')).toBe('/nb/blog/page/2/')
    expect(menuPath(menu, '/nb/about/', '/nb/')).toBe('/_/')
    expect(menuPath(menu, '/404/', '/nb/')).toBe('/_/')
  })
})
