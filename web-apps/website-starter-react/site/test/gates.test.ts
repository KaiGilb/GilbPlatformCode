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
