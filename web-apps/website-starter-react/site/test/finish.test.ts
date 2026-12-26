import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { absoluteUrls, emptyFolder, finish, finishPage, fontPreloads } from '../scripts/finish.mjs'
import { fixtureTokens } from './fixtures/tokens'
import { scratch, writeFiles } from './helpers'

const parts = { enhance: { x: { src: '/assets/parts/x.js', files: [] } }, island: {} }

describe('finishing step', () => {
  const html = `<!DOCTYPE html><html lang="en"><head><link rel="stylesheet" href="/assets/a.css"><link rel="modulepreload" href="/assets/r.js"><link rel="preload" as="image" href="/logo.svg"><script type="application/ld+json">{}</script></head>
<body><picture><source type="image/avif" srcSet="/_img/a-480.avif 480w" sizes="50vw"><img src="/_img/a.jpg" fetchPriority="high"></picture><p data-enhance="x">x</p><script>window.__reactRouterContext={}</script><script type="module" src="/assets/entry.js"></script></body></html>`
  const css = "@font-face{font-family:'Body';src:url(../fonts/b.woff2)}p{color:red}"
  const out = finishPage(html, { readAsset: () => css, parts, fonts: [{ family: 'Body', weight: 400 }] })

  it('puts the style in the page and resolves its addresses', () => {
    expect(out).toContain('<style>')
    expect(out).toContain('url(/fonts/b.woff2)')
    expect(out).not.toContain('rel="stylesheet"')
  })
  it('keeps only the data block and the needed part script', () => {
    expect(out.match(/<script/g)).toHaveLength(2)
    expect(out).toContain('<script type="module" fetchpriority="low" src="/assets/parts/x.js"></script>')
    expect(out).not.toMatch(/modulepreload|__reactRouter|logo\.svg/)
  })
  it('adds the Turnstile script only where its widget is', () => {
    const page = '<html><head></head><body><div class="cf-turnstile" data-sitekey="k"></div></body></html>'
    expect(finishPage(page, { readAsset: () => '', parts })).toContain('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>')
    expect(out).not.toContain('turnstile')
  })
  it('preloads the first picture and the font', () => {
    expect(out).toContain('imagesrcset="/_img/a-480.avif 480w" imagesizes="50vw"')
    expect(out).toContain('as="font" type="font/woff2" crossorigin href="/fonts/b.woff2"')
  })
  it('leaves absolute and data addresses alone', () => {
    const css2 = 'a{b:url(/x.png) url(data:x) url("https://a.test/y")}'
    expect(absoluteUrls(css2, '/assets/a.css')).toBe(css2)
    expect(fontPreloads('@font-face{font-family:Other;src:url(/o.woff2)}', [{ family: 'Body', weight: 400 }])).toEqual([])
  })
  it('preloads one face for body and one for headings, at the nearest weight', () => {
    const face = (family: string, weight: string, url: string, more = '') => `@font-face{font-family:'${family}';font-weight:${weight};src:url(${url})${more}}`
    const css3 = face('Body', '700', '/b7.woff2') + face('Body', '400', '/b4.woff2') + face('Body', '400', '/bi.woff2', ';font-style:italic') + face('Head', '600 900', '/h.woff2') + face('Other', '400', '/o.woff2')
    expect(fontPreloads(css3, [{ family: 'Body', weight: 400 }, { family: 'Head', weight: 800 }])).toEqual(['/b4.woff2', '/h.woff2'])
  })
  it('preloads an italic face only for a family with no upright one', () => {
    const face = (style: string, url: string) => `@font-face{font-family:Head;font-style:${style};src:url(${url})}`
    const want = [{ family: 'Head', weight: 400 }]
    expect(fontPreloads(face('italic', '/i.woff2'), want)).toEqual(['/i.woff2'])
    expect(fontPreloads(face('italic', '/i.woff2') + face('normal', '/u.woff2'), want)).toEqual(['/u.woff2'])
  })

  const folders: string[] = []
  afterAll(() => folders.forEach((f) => rmSync(f, { recursive: true, force: true })))

  function site() {
    const root = scratch('finish')
    folders.push(root)
    const plain = '<!DOCTYPE html><html><head></head><body></body></html>'
    writeFiles(root, {
      'design-tokens.json': JSON.stringify(fixtureTokens),
      'build/client/index.html': plain,
      'build/client/404/index.html': plain,
      'build/client/hidden/index.html': plain.replace('<head>', '<head><meta name="robots" content="noindex">'),
      'build/client/__spa-fallback.html': plain,
      'dist/old.txt': 'old',
    })
    return root
  }

  const noLogo = JSON.stringify({ brand: { ...fixtureTokens.brand, identity: { ...fixtureTokens.brand.identity, logo: '' } } })

  it('writes /icon.svg for a site with no logo, and none for one with a logo', () => {
    const logo = site()
    finish({ root: logo })
    expect(existsSync(join(logo, 'dist/icon.svg'))).toBe(false)
    const root = site()
    writeFiles(root, { 'design-tokens.json': noLogo })
    finish({ root })
    expect(readFileSync(join(root, 'dist/icon.svg'), 'utf8')).toContain('>T</text>')
    expect(existsSync(join(root, 'public/icon.svg'))).toBe(false)
  })

  it('keeps the owner\'s public/icon.svg', () => {
    const root = site()
    // The React Router build copies public/ to build/client.
    writeFiles(root, { 'design-tokens.json': noLogo, 'public/icon.svg': '<svg>mine</svg>', 'build/client/icon.svg': '<svg>mine</svg>' })
    finish({ root })
    expect(readFileSync(join(root, 'dist/icon.svg'), 'utf8')).toBe('<svg>mine</svg>')
    expect(readFileSync(join(root, 'public/icon.svg'), 'utf8')).toBe('<svg>mine</svg>')
  })

  it.each([
    ['', ['/api/*']],
    ['1', ['/*']],
  ])('writes the files around the pages (PREVIEW_LOCK_BUILD=%s)', (lock, include) => {
    const root = site()
    vi.stubEnv('PREVIEW_LOCK_BUILD', lock)
    vi.stubEnv('SITE_URL', 'https://www.site.test')
    finish({ root })
    vi.unstubAllEnvs()
    const read = (f: string) => readFileSync(join(root, 'dist', f), 'utf8')
    expect(JSON.parse(read('_routes.json'))).toEqual({ version: 1, include, exclude: [] })
    expect(read('sitemap.xml')).toContain('<loc>https://www.site.test/</loc>')
    expect(read('sitemap.xml')).not.toMatch(/hidden|404/)
    expect(read('robots.txt')).toContain('Sitemap: https://www.site.test/sitemap.xml')
    expect(read('404.html')).toContain('<body>')
    expect(() => read('__spa-fallback.html')).toThrow()
    expect(() => read('old.txt')).toThrow()
  })

  /** A chat's sandbox forbids making a folder named .claude: the tests that make one cannot run there. */
  function claudeForbidden() {
    const dir = scratch('claude')
    folders.push(dir)
    try {
      mkdirSync(join(dir, '.claude'))
      return false
    } catch (e) {
      if (['EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) return true
      throw e
    }
  }
  const noClaude = claudeForbidden()
  const why = noClaude ? ' (skipped: this sandbox forbids making a .claude folder)' : ''

  it.skipIf(noClaude)(`empties dist but for the .claude folders, at any depth${why}`, () => {
    const root = site()
    writeFiles(root, { 'dist/old.html': 'old', 'dist/assets/old.js': 'old' })
    for (const folder of ['dist/.claude/.cc-writes', 'dist/about/.claude']) mkdirSync(join(root, folder), { recursive: true })
    finish({ root })
    for (const gone of ['old.txt', 'old.html', 'assets']) expect(existsSync(join(root, 'dist', gone))).toBe(false)
    for (const kept of ['.claude/.cc-writes', 'about/.claude', 'index.html', '404.html']) expect(existsSync(join(root, 'dist', kept))).toBe(true)
  })

  it.skipIf(noClaude)(`stops at a file in .claude, which would be published${why}`, () => {
    const root = site()
    writeFiles(root, { 'dist/.claude/.cc-writes/note.txt': 'x' })
    expect(() => finish({ root })).toThrow('dist/.claude/.cc-writes/note.txt would be published with the site. Delete it, then build again.')
  })

  it.skipIf(noClaude || process.platform === 'win32')(`passes when .claude cannot be removed${why}`, () => {
    const root = site()
    const locked = join(root, 'dist/.claude')
    mkdirSync(join(locked, '.cc-writes'), { recursive: true })
    chmodSync(locked, 0o500)
    try {
      finish({ root })
      expect(existsSync(join(locked, '.cc-writes'))).toBe(true)
      expect(existsSync(join(root, 'dist/old.txt'))).toBe(false)
    } finally {
      chmodSync(locked, 0o700)
    }
  })

  it('removes a link to a folder and leaves that folder alone', () => {
    const root = site()
    writeFiles(root, { 'mine/keep.txt': 'x' })
    symlinkSync(join(root, 'mine'), join(root, 'dist/link'), 'junction')
    expect(emptyFolder(join(root, 'dist'))).toBe(false)
    expect(existsSync(join(root, 'dist/link'))).toBe(false)
    expect(existsSync(join(root, 'mine/keep.txt'))).toBe(true)
  })

  it('replaces a dist that is a link, and leaves the folder it points to alone', () => {
    const root = site()
    mkdirSync(join(root, 'mine'))
    renameSync(join(root, 'dist'), join(root, 'mine/dist'))
    symlinkSync(join(root, 'mine/dist'), join(root, 'dist'), 'junction')
    finish({ root })
    expect(lstatSync(join(root, 'dist')).isSymbolicLink()).toBe(false)
    expect(existsSync(join(root, 'mine/dist/old.txt'))).toBe(true)
  })
})
