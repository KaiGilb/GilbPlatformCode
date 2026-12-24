import { rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { checkDist } from '../scripts/gates/check-dist.mjs'
import { scratch, writeFiles } from './helpers'

const URL_ = 'https://site.test'
const words = 'one two three four five six seven eight nine ten '.repeat(5)

function page(path: string, { title = `Title ${path}`, description = `About ${path}`, body = '', head = '' } = {}) {
  return `<!DOCTYPE html><html lang="en"><head><title>${title}</title>
<meta name="description" content="${description}"><link rel="canonical" href="${URL_}${path}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${description}">
<meta property="og:image" content="${URL_}/card.png"><meta property="og:url" content="${URL_}${path}">
<script type="application/ld+json">{}</script>${head}<style>p{margin:0}</style></head>
<body><a href="#main">Skip</a><main id="main"><h1>Heading</h1><p>${words}</p>${body}</main></body></html>`
}

const picture = '<img src="/a.jpg" width="10" height="10" alt="A">'

function good(): Record<string, string | Buffer> {
  return {
    'index.html': page('/', { body: `<section>${picture}</section><a href="/about/">About</a><p data-enhance="x">x</p>`, head: '' })
      .replace('</body>', '<script type="module" src="/assets/x.js"></script></body>'),
    'about/index.html': page('/about/'),
    'assets/x.js': 'console.log(1)',
    'a.jpg': 'x',
    'card.png': 'x',
    'sitemap.xml': `<urlset><url><loc>${URL_}/</loc></url><url><loc>${URL_}/about/</loc></url></urlset>`,
    'robots.txt': `Sitemap: ${URL_}/sitemap.xml\n`,
  }
}

const parts = () => ({ enhance: { x: { src: '/assets/x.js', files: ['/assets/x.js'] } }, island: {} as Record<string, { src: string; files: string[] }> })

const folders: string[] = []
afterAll(() => folders.forEach((f) => rmSync(f, { recursive: true, force: true })))

function run(files: Record<string, string | Buffer>, p = parts()) {
  const dir = scratch('gates')
  folders.push(dir)
  writeFiles(dir, files)
  return checkDist(dir, { parts: p, siteUrl: URL_ }).problems
}

const edit = (from: string | RegExp, to: string, file = 'index.html') => {
  const files = good()
  const before = String(files[file])
  files[file] = before.replace(from, to)
  expect(files[file]).not.toBe(before)
  return files
}

describe('gates', () => {
  it('passes a good site', () => expect(run(good())).toEqual([]))

  const broken: [string, string, () => Record<string, string | Buffer>][] = [
    ['G1', 'h1 headings', () => edit('<h1>Heading</h1>', '')],
    ['G1', 'h1 headings', () => edit('<h1>Heading</h1>', '<h1>A</h1><h1>B</h1>')],
    ['G1', 'no title', () => edit('<title>Title /</title>', '<title></title>')],
    ['G1', 'no description', () => edit('name="description"', 'name="x"')],
    ['G1', 'no canonical', () => edit('rel="canonical"', 'rel="x"')],
    ['G1', 'og:image tag', () => edit('property="og:image"', 'property="x"')],
    ['G1', 'no lang', () => edit(' lang="en"', '')],
    ['G1', 'words of text', () => edit(`<p>${words}</p>`, '<p>short</p>', 'about/index.html')],
    ['G2', 'written inside the page', () => edit('</main>', '<script>alert(1)</script></main>')],
    ['G2', 'belongs to no part', () => edit('<p data-enhance="x">x</p>', '')],
    ['G2', 'its script is not', () => edit('<script type="module" src="/assets/x.js"></script>', '')],
    ['G2', 'has no script', () => edit('data-enhance="x"', 'data-enhance="y"')],
    ['G2', 'on... attribute', () => edit('<h1>', '<h1 onclick="a()">')],
    ['G2', 'preloads a script', () => edit('<style>', '<link rel="modulepreload" href="/assets/x.js"><style>')],
    ['G2', 'React Router', () => edit('</main>', '<p>window.__reactRouterContext</p></main>')],
    ['G2', 'the script of the part "x" is', () => ({ ...good(), 'assets/x.js': randomBytes(3200) })],
    ['G2', 'belongs to no part', () => edit('</main>', '</main><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>')],
    ['G2', 'its script is not', () => edit('</main>', '<div class="cf-turnstile" data-sitekey="k"></div></main>')],
    ['G3', 'no width and height', () => edit(' width="10"', '')],
    ['G3', 'no alt text', () => edit(' alt="A"', '')],
    ['G3', 'over 400 KB', () => ({ ...good(), 'a.jpg': randomBytes(401 * 1024) })],
    ['G3', 'does not exist', () => edit('src="/a.jpg"', 'src="/a.jpg" srcset="/b.jpg 2w"')],
    ['G3', 'loaded late', () => edit('alt="A"', 'alt="A" loading="lazy"')],
    ['G3', 'at most one', () => edit('</section>', '<img src="/a.jpg" width="1" height="1" alt="" fetchpriority="high"><img src="/a.jpg" width="1" height="1" alt="" fetchpriority="high"></section>')],
    ['G4', 'leads nowhere', () => edit('href="/about/">', 'href="/gone/">')],
    ['G4', 'end with a slash', () => edit('href="/about/">', 'href="/about">')],
    ['G4', 'not on that page', () => edit('href="/about/">', 'href="/about/#nothing">')],
    ['G4', 'share picture', () => edit('/card.png"', '/none.png"')],
    ['G5', 'does not list', () => ({ ...good(), 'sitemap.xml': `<urlset><url><loc>${URL_}/</loc></url></urlset>` })],
    ['G5', 'not a page to be found', () => edit('<title>', '<meta name="robots" content="noindex"><title>', 'about/index.html')],
    ['G5', 'does not point', () => ({ ...good(), 'robots.txt': 'User-agent: *' })],
    ['G5', 'same title', () => edit('<title>Title /about/</title>', '<title>Title /</title>', 'about/index.html')],
    ['G5', 'same description', () => edit('content="About /about/"', 'content="About /"', 'about/index.html')],
    ['G6', 'stylesheet', () => edit('<style>', '<link rel="stylesheet" href="https://fonts.test/a.css"><style>')],
    ['G6', 'from another site', () => edit('p{margin:0}', '@font-face{src:url(https://fonts.test/a.woff2)}')],
    ['G6', 'meta refresh', () => edit('<style>', '<meta http-equiv="refresh" content="0"><style>')],
    ['G6', 'its HTML is', () => edit('</main>', `<p>${randomBytes(200 * 1024).toString('base64')}</p></main>`)],
  ]
  it.each(broken)('%s fails: %s', (rule, sentence, files) => {
    const problems = run(files())
    expect(problems.some((p) => p.includes(`breaks ${rule}:`) && p.includes(sentence)), problems.join('\n')).toBe(true)
  })

  // Two pages in two languages that name each other, a feed with one post, and no draft.
  const alternate = (a: string, b: string) =>
    `<link rel="alternate" hreflang="en" href="${URL_}${a}"><link rel="alternate" hreflang="nb" href="${URL_}${b}"><link rel="alternate" hreflang="x-default" href="${URL_}${a}">`
  const article = '<meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-01">'
  const feed = (link: string) =>
    `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>${URL_}/blog/</link><description>D</description><item><title>A</title><link>${link}</link><pubDate>Thu, 01 Jan 2026 00:00:00 GMT</pubDate><description>D</description></item></channel></rss>`
  function full(): Record<string, string | Buffer> {
    const urls = ['/', '/about/', '/nb/', '/blog/one/']
    return {
      ...good(),
      'index.html': String(good()['index.html']).replace('<style>', `${alternate('/', '/nb/')}<style>`),
      'nb/index.html': page('/nb/', { head: alternate('/', '/nb/') }).replace('lang="en"', 'lang="nb"'),
      'blog/one/index.html': page('/blog/one/', { head: article }),
      'blog/rss.xml': feed(`${URL_}/blog/one/`),
      'sitemap.xml': `<urlset>${urls.map((u) => `<url><loc>${URL_}${u}</loc></url>`).join('')}</urlset>`,
    }
  }
  const change = (file: string, from: string | RegExp, to: string) => {
    const files = full()
    const before = String(files[file])
    files[file] = before.replace(from, to)
    expect(files[file]).not.toBe(before)
    return files
  }
  const drafts = [{ file: 'content/blog/secret.md', route: '/blog/secret/', needles: ['A secret sentence nobody may read yet'] }]
  const runFull = (files: Record<string, string | Buffer>) => {
    const dir = scratch('gates')
    folders.push(dir)
    writeFiles(dir, files)
    return checkDist(dir, { parts: parts(), siteUrl: URL_, published: ['/blog/one/'], drafts }).problems
  }

  it('passes two languages with a blog', () => expect(runFull(full())).toEqual([]))
  const card = (width: number, depth: number) => {
    const png = Buffer.alloc(40)
    png.writeUInt32BE(0x89504e47, 0)
    png.writeUInt32BE(width, 16)
    png.writeUInt32BE(630, 20)
    png[24] = depth
    return png
  }
  const later: [string, string, () => Record<string, string | Buffer>][] = [
    ['G1', 'instead of 8', () => ({ ...good(), 'card.png': card(1200, 16) })],
    ['G1', 'instead of 1200 by 630', () => ({ ...change('index.html', '/card.png"', '/_og/a.png"'), '_og/a.png': card(800, 8) })],
    ['G8', 'does not name it back', () => change('nb/index.html', `<link rel="alternate" hreflang="en" href="${URL_}/">`, '')],
    ['G8', 'is not a page', () => change('index.html', `hreflang="nb" href="${URL_}/nb/"`, `hreflang="nb" href="${URL_}/nb/gone/"`)],
    ['G8', 'no x-default', () => change('index.html', 'hreflang="x-default"', 'hreflang="de"')],
    ['G9', 'not a valid feed', () => change('blog/rss.xml', '</channel>', '')],
    ['G9', 'not a published post', () => change('blog/rss.xml', '/blog/one/</link><pubDate>', '/blog/secret/</link><pubDate>')],
    ['G9', 'does not list the post', () => change('blog/rss.xml', /<item>.*<\/item>/, '')],
    ['G9', 'it is missing', () => Object.fromEntries(Object.entries(full()).filter(([f]) => f !== 'blog/rss.xml'))],
    ['G10', 'text of the draft', () => change('about/index.html', '</main>', '<p>A secret sentence\nnobody may read yet</p></main>')],
    ['G10', 'links to the draft', () => change('blog/rss.xml', '</channel>', '<docs>/blog/secret/</docs></channel>')],
  ]
  it.each(later)('%s fails: %s', (rule, sentence, files) => {
    const problems = runFull(files())
    expect(problems.some((p) => p.includes(`breaks ${rule}:`) && p.includes(sentence)), problems.join('\n')).toBe(true)
  })

  const gates = (files: Record<string, string | Buffer>, options: { shareCards?: boolean } = {}) => {
    const dir = scratch('gates')
    folders.push(dir)
    writeFiles(dir, files)
    return checkDist(dir, { parts: parts(), siteUrl: URL_, ...options })
  }

  it('G1 asks for no share picture when the site has turned them off', () => {
    const files = good()
    for (const file of ['index.html', 'about/index.html']) files[file] = String(files[file]).replace(/<meta property="og:image"[^>]*>/, '')
    expect(gates(files, { shareCards: false }).problems).toEqual([])
    expect(gates(files).problems.join('\n')).toContain('/about/ breaks G1: it has no og:image tag.')
  })

  const hide = '<meta name="robots" content="noindex">'
  const unlist = (files: Record<string, string | Buffer>, ...paths: string[]) => {
    for (const path of paths) files['sitemap.xml'] = String(files['sitemap.xml']).replace(`<url><loc>${URL_}${path}</loc></url>`, '')
    return files
  }

  it('G5 stops on a hidden front page, of the main language or another', () => {
    const main = unlist({ ...good(), 'index.html': String(good()['index.html']).replace('<style>', `${hide}<style>`) }, '/')
    expect(gates(main).problems).toEqual([expect.stringMatching(/^\/ breaks G5: .*cannot be found by search.*preview lock/)])
    const other = { ...good(), 'nb/index.html': page('/nb/', { head: hide }).replace('lang="en"', 'lang="nb"') }
    expect(gates(other).problems).toEqual([expect.stringContaining('/nb/ breaks G5: the front page has noindex')])
  })

  it('names the other hidden pages, without 404 and the form\'s answer pages', () => {
    const files = unlist({
      ...good(),
      'about/index.html': page('/about/', { head: hide }),
      '404.html': page('/404.html', { head: hide }),
      'contact/sent/index.html': page('/contact/sent/', { head: hide }),
      'nb/contact/failed/index.html': page('/nb/contact/failed/', { head: hide }),
    }, '/about/')
    const result = gates(files)
    expect(result.problems).toEqual([])
    expect(result.hidden).toEqual(['/about/'])
  })

  it.each(['/icon.svg', '/logo.svg', `${URL_}/icon.svg`])('G4 stops on the icon %s when it is not in dist', (href) => {
    const files = edit('<style>', `<link rel="icon" href="${href}" type="image/svg+xml"><style>`)
    expect(run(files)).toEqual([expect.stringContaining(`/ breaks G4: the icon ${href} is not in dist/`)])
    expect(run({ ...files, [href.replace(URL_, '').slice(1)]: '<svg/>' })).toEqual([])
  })

  const inMain = (html: string) => edit('</main>', `${html}</main>`)
  it.each([
    ['a link inside a link', '<a href="/about/">to <a href="mailto:a@site.test">a@site.test</a></a>', 'stands inside another link'],
    ['a link further down inside a link', '<a href="/about/"><p><a href="mailto:a@site.test">a@site.test</a></p></a>', 'stands inside another link'],
    ['an empty link', '<a href="mailto:a@site.test"></a>', 'has no text and no name'],
    ['a link holding only a picture without alt text', '<a href="/about/"><img src="/a.jpg" width="1" height="1" alt=""></a>', 'has no text and no name'],
    ['a link holding only hidden text', '<a href="/about/"><span aria-hidden="true">→</span></a>', 'has no text and no name'],
  ])('G4 fails: %s', (_, html, sentence) => {
    expect(run(inMain(html)).join('\n')).toContain(sentence)
  })
  it.each([
    ['a picture with alt text', '<a href="/about/"><img src="/a.jpg" width="1" height="1" alt="About"></a>'],
    ['aria-label', '<a href="/about/" aria-label="About"><svg></svg></a>'],
    ['a drawing with a title', '<a href="/about/"><svg><title>About</title></svg></a>'],
    ['words inside other elements', '<a href="/about/"><span><b>About</b></span></a>'],
  ])('G4 takes a link named by %s', (_, html) => {
    expect(run(inMain(html))).toEqual([])
  })

  it('allows the Turnstile script where its widget is', () => {
    const files = edit('</main>', '<div class="cf-turnstile" data-sitekey="k"></div></main><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>')
    expect(run(files)).toEqual([])
  })

  /** A page that holds these parts, each with a script of the given size and perhaps a later file. */
  const withParts = (sizes: Record<string, number>, lazy: Record<string, string[]> = {}) => {
    const files = good()
    const p = parts()
    p.enhance = {} as typeof p.enhance
    let body = ''
    let scripts = ''
    for (const [name, bytes] of Object.entries(sizes)) {
      body += `<p data-enhance="${name}">x</p>`
      scripts += `<script type="module" src="/assets/${name}.js"></script>`
      files[`assets/${name}.js`] = randomBytes(bytes)
      ;(p.enhance as Record<string, object>)[name] = { src: `/assets/${name}.js`, files: [`/assets/${name}.js`], lazy: lazy[name] ?? [] }
    }
    files['index.html'] = String(files['index.html']).replace('<p data-enhance="x">x</p>', body).replace('<script type="module" src="/assets/x.js"></script>', scripts)
    return { files, p }
  }
  const scriptProblems = ({ files, p }: ReturnType<typeof withParts>) => run(files, p).join('\n')

  it.each([['contact-form', 2], ['newsletter-signup', 2], ['waitlist-form', 3], ['share-buttons', 2], ['image-lightbox', 1.5], ['shimmer-headline', 1], ['section-menu', 5], ['scene-slides', 1.5], ['labelled-picture', 1.25], ['sticky-split', 1], ['show-list', 1.25], ['cut-shelf', 1.25], ['slow-strip', 1], ['mine', 3]] as const)('G2 limits the script of %s to %s KB', (name, kb) => {
    expect(scriptProblems(withParts({ [name]: kb * 1024 - 100 }))).toBe('')
    expect(scriptProblems(withParts({ [name]: kb * 1024 + 100 }))).toContain(`the script of the part "${name}" is`)
  })

  it('G2 limits all plain scripts of a page together to 12 KB', () => {
    const sizes = { a: 2900, b: 2900, c: 2900, d: 2900, e: 1000 }
    expect(scriptProblems(withParts(sizes))).toContain('its plain scripts are')
  })

  it('G2 lets a part fetch more later, within a limit', () => {
    const site = withParts({ 'image-lightbox': 1000 }, { 'image-lightbox': ['/assets/later.js'] })
    expect(scriptProblems(site)).toContain('/assets/later.js, which a part fetches later, does not exist')
    site.files['assets/later.js'] = randomBytes(8 * 1024)
    expect(scriptProblems(site)).toBe('')
    site.files['assets/later.js'] = randomBytes(9 * 1024)
    expect(scriptProblems(site)).toContain('fetches later is')
    site.files['assets/later.js'] = 'x'
    site.files['index.html'] = String(site.files['index.html']).replace('<style>', '<link rel="prefetch" href="/assets/later.js"><style>')
    expect(scriptProblems(site)).toContain('it asks for /assets/later.js at once')
    const other = withParts({ mine: 100 }, { mine: ['/assets/later.js'] })
    other.files['assets/later.js'] = randomBytes(21 * 1024)
    expect(scriptProblems(other)).toContain('fetches later is')
  })

  it('G11 fails when a block is on a page without its style', () => {
    const sheets = [{ id: 'f', name: 'faq', css: '.gw-faq{margin:0}', classes: new Set(['gw-faq']) }]
    const check = (files: ReturnType<typeof good>) => {
      const dir = scratch('gates')
      folders.push(dir)
      writeFiles(dir, files)
      return checkDist(dir, { parts: parts(), sheets, siteUrl: URL_ }).problems.join('\n')
    }
    const used = edit('<h1>', '<div class="gw-faq">q</div><h1>')
    expect(check(used)).toContain('breaks G11: it holds the block "faq" without its style')
    used['index.html'] = String(used['index.html']).replace('p{margin:0}', 'p{margin:0}.gw-faq{margin:0}')
    expect(check(used)).toBe('')
  })

  it('G3 gives the full-screen pictures a limit of their own', () => {
    const files = edit('</section>', '<a data-lightbox="" href="/big-full.webp" data-full="/big-full.avif">Open</a></section>')
    files['big-full.webp'] = randomBytes(900 * 1024)
    files['big-full.avif'] = randomBytes(900 * 1024)
    expect(run(files)).toEqual([])
    files['big-full.avif'] = randomBytes(1300 * 1024)
    expect(run(files).join('\n')).toContain('is over 1.2 MB')
    files['big-full.avif'] = 'x'
    files['index.html'] = String(files['index.html']).replace('src="/a.jpg"', 'src="/a.jpg" srcset="/big-full.webp 2880w"')
    expect(run(files).join('\n')).toContain('which is only for full screen')
  })

  it('G2 limits island scripts', () => {
    const files = edit('<p data-enhance="x">x</p>', '<div data-island="big">x</div>')
    files['index.html'] = String(files['index.html']).replace('/assets/x.js', '/assets/big.js')
    files['assets/big.js'] = randomBytes(140 * 1024)
    const p = parts()
    p.island.big = { src: '/assets/big.js', files: ['/assets/big.js'] }
    expect(run(files, p).join('\n')).toContain('island scripts are')
  })
})

describe('a page of pictures', () => {
  const few = 'one two three four five six seven eight nine ten eleven twelve'
  const shown = (alts: string[]) => alts.map((alt, i) => `<img src="/p${i}.jpg" width="10" height="10" alt="${alt}">`).join('')
  const site = (alts: string[], text = few) => {
    const files = good()
    alts.forEach((_, i) => (files[`p${i}.jpg`] = 'x'))
    files['about/index.html'] = page('/about/', { body: shown(alts) }).replace(`<p>${words}</p>`, `<p>${text}</p>`)
    return run(files)
  }
  it('needs 10 words with 3 pictures that have an alt text', () => {
    expect(site(['A', 'B', 'C'])).toEqual([])
    expect(site(['A', 'B', 'C'], 'one two three').join()).toContain('breaks G1: the main part holds 4 words of text and needs at least 10.')
  })
  it('needs 40 words with fewer: two, or decoration', () => {
    for (const alts of [['A', 'B'], ['A', 'B', ''], ['', '', '']]) expect(site(alts).join(), alts.join('|')).toContain('needs at least 40.')
  })
})
