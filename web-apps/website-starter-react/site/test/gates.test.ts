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
    ['G2', 'plain scripts are', () => ({ ...good(), 'assets/x.js': randomBytes(9000) })],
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

  it('allows the Turnstile script where its widget is', () => {
    const files = edit('</main>', '<div class="cf-turnstile" data-sitekey="k"></div></main><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>')
    expect(run(files)).toEqual([])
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
