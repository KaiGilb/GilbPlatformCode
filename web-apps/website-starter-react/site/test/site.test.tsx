import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import sharp from 'sharp'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { withSlash } from '../app/lib'
import { Island } from '../app/parts/Island'
import { OtherWays } from '../app/parts/OtherWays'
import { PHONE_MEDIA, Picture, scaleSizes } from '../app/parts/Picture'
import { checkPalette } from '../scripts/contrast-check.mjs'
import { finishPage } from '../scripts/finish.mjs'
import { fontFaces, fontsToPreload } from '../scripts/lib/fonts.mjs'
import { madeYours, hashFile } from '../scripts/gates/made-yours.mjs'
import { browserKeeper, eachPage, isHidden, middleRun, readArgs, startBrowser, summary } from '../scripts/lighthouse.mjs'
import { listPages } from '../scripts/lib/pages.mjs'
import { freePort } from '../scripts/lib/port.mjs'
import { buildPictures, widthsFor } from '../scripts/pictures/build.mjs'
import { onColor, tokensCss } from '../scripts/tokens.mjs'
import { scratch, SITE, writeFiles } from './helpers'
import { fixtureTokens as tokens } from './fixtures/tokens'

// The tests bring their own pictures, so they do not depend on what is in pictures/.
vi.mock('../app/generated/pictures.json', () => {
  const entry = (name: string, width: number, height: number) => {
    const file = (ext: string) => ({ url: `/_img/${name}-${width}.${ext}`, width, height })
    return { width, height, color: '#336699', alpha: false, avif: [file('avif')], webp: [file('webp')], fallback: file('jpg') }
  }
  return { default: { 'wide.jpg': entry('wide', 2000, 1000), 'tall.jpg': entry('tall', 800, 1000) } }
})

const folders: string[] = []
const folder = (name: string) => {
  const dir = scratch(name)
  folders.push(dir)
  return dir
}
afterAll(() => folders.forEach((f) => rmSync(f, { recursive: true, force: true })))

describe('links and pages', () => {
  it('adds the closing slash to addresses inside the site only', () => {
    expect(withSlash('/about')).toBe('/about/')
    expect(withSlash('/about#a')).toBe('/about/#a')
    expect(withSlash('/a?b=1')).toBe('/a/?b=1')
    for (const same of ['/', '/logo.svg', '#main', 'https://a.test/x', '//a.test', 'mailto:a@site.test']) expect(withSlash(same)).toBe(same)
  })
  it('makes one page per content file', () => {
    const dir = folder('pages')
    writeFiles(dir, { 'index.mdx': '', 'about.md': '', 'services/index.mdx': '', 'services/one.md': '', '_draft.md': '' })
    expect(listPages(dir).map((p) => p.route)).toEqual(['/about/', '/', '/services/', '/services/one/'])
    writeFiles(dir, { 'about/index.md': '' })
    expect(() => listPages(dir)).toThrow('Two files')
  })
})

describe('tokens', () => {
  it('writes theme, dark mode and part variables', () => {
    const css = tokensCss(tokens)
    expect(css).toContain('--color-brand-bg: var(--brand-bg)')
    expect(css).toContain('prefers-color-scheme: dark')
    expect(css).toContain('--site-block-accent: var(--brand-primary)')
    expect(() => tokensCss({ brand: { ...tokens.brand, color: { ...tokens.brand.color, bg: 'white' } } })).toThrow('color.bg')
  })
  it('fails a palette that cannot be read', () => {
    expect(checkPalette(tokens.brand.color).failures).toEqual([])
    expect(checkPalette({ ...tokens.brand.color, fg: '#eeeeee' }).failures.length).toBeGreaterThan(0)
  })
})

describe('pictures', () => {
  it('never enlarges', () => {
    expect(widthsFor(2600)).toEqual([480, 640, 800, 1024, 1200, 1600, 2000])
    expect(widthsFor(1000)).toEqual([480, 640, 800, 1000])
    expect(widthsFor(300)).toEqual([300])
  })
  it('makes the files once, with hashed names', async () => {
    const root = folder('pictures')
    const source = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#336699' } }).png().toBuffer()
    writeFiles(root, { 'pictures/blue.png': source })
    expect((await buildPictures(root)).made).toBe(9)
    expect((await buildPictures(root)).made).toBe(0)
    const names = readdirSync(join(root, 'public/_img'))
    expect(names.every((n) => /^blue-\d+-[0-9a-f]{8}\.(avif|webp|jpg)$/.test(n))).toBe(true)
    rmSync(join(root, 'pictures/blue.png'))
    await buildPictures(root)
    expect(readdirSync(join(root, 'public/_img'))).toEqual([])
  })
  it('draws size, colour, formats and loading', () => {
    const late = renderToStaticMarkup(<Picture src="wide.jpg" alt="Hills" />)
    expect(late).toMatch(/type="image\/avif".*type="image\/webp"/)
    expect(late).toContain('width="2000" height="1000"')
    expect(late).toContain('--picture-ground:#')
    expect(late).not.toContain('background')
    expect(late).toContain('loading="lazy"')
    const first = renderToStaticMarkup(<Picture src="wide.jpg" alt="" priority />)
    expect(first).toContain('loading="eager"')
    expect(first).toMatch(/fetchpriority="high"/i)
  })
  it('names the file when the picture is unknown or has no alt', () => {
    expect(() => renderToStaticMarkup(<Picture src="none.jpg" alt="x" />)).toThrow('"none.jpg"')
    expect(() => renderToStaticMarkup(<Picture {...({ src: 'wide.jpg' } as { src: string; alt: string })} />)).toThrow('"wide.jpg" has no alt')
  })
})

describe('art direction', () => {
  it('cuts with CSS and asks for a larger file when the shape is taller', () => {
    const html = renderToStaticMarkup(<Picture src="wide.jpg" alt="x" ratio="1/1" focus="40% 50%" />)
    expect(html).toContain('class="pic-crop"')
    expect(html).toContain('--pic-ratio:1')
    expect(html).toContain('--pic-focus:40% 50%')
    expect(html).toContain('sizes="calc(100vw * 2)"')
    expect(renderToStaticMarkup(<Picture src="wide.jpg" alt="x" ratio={4} />)).toContain('sizes="100vw"')
    expect(scaleSizes('(min-width: 768px) min(50vw, 30rem), 100vw', 1.5)).toBe('(min-width: 768px) calc(min(50vw, 30rem) * 1.5), calc(100vw * 1.5)')
    expect(() => renderToStaticMarkup(<Picture src="wide.jpg" alt="x" ratio="wide" />)).toThrow('"wide.jpg"')
  })
  it('gives phones their own picture or shape', () => {
    const own = renderToStaticMarkup(<Picture src="wide.jpg" alt="x" phone={{ src: 'tall.jpg' }} />)
    expect(own).toContain(`media="${PHONE_MEDIA}" type="image/avif" srcSet="/_img/tall-800.avif 800w"`)
    expect(own).toContain('width="800" height="1000"')
    const shape = renderToStaticMarkup(<Picture src="wide.jpg" alt="x" ratio="3" phone={{ ratio: '4/5' }} />)
    expect(shape).toContain('class="pic-crop pic-crop-phone"')
    expect(shape).toContain('--pic-ratio-phone:0.8')
  })
  it('preloads each crop only where it is shown', () => {
    const picture = renderToStaticMarkup(<Picture priority src="wide.jpg" alt="x" phone={{ src: 'tall.jpg' }} />)
    const out = finishPage(`<html><head></head><body>${picture}</body></html>`, { readAsset: () => '', parts: { enhance: {}, island: {} } })
    expect(out).toContain(`media="${PHONE_MEDIA}" imagesrcset="/_img/tall-800.avif 800w"`)
    expect(out).toContain(`media="not all and ${PHONE_MEDIA}" imagesrcset="/_img/wide-2000.avif 2000w"`)
  })
})

describe('fonts', () => {
  // Stands for a font file: every letter half an em wide.
  const open = () => ({ unitsPerEm: 1000, ascent: 900, descent: -200, lineGap: 0, glyphForCodePoint: () => ({ advanceWidth: 500 }) })
  const root = () => {
    const dir = folder('fonts')
    writeFiles(dir, { 'public/fonts/a.woff2': 'x', 'public/fonts/h.woff2': 'x' })
    return dir
  }
  const font = {
    sans: "'Body', system-ui, sans-serif",
    serif: 'Georgia, serif',
    heading: "'Head', serif",
    files: [
      { family: 'Body', src: '/fonts/a.woff2', weight: 400 },
      { family: 'Head', src: '/fonts/h.woff2', weight: 800, unicodeRange: 'U+0000-00FF' },
    ],
  }
  it('writes the faces, a stand-in of the same size and the heading variables', () => {
    const css = tokensCss({ brand: { ...tokens.brand, font } }, { root: root(), open })
    expect(css).toContain("src: url('/fonts/a.woff2') format('woff2')")
    expect(css).toContain('font-display: swap')
    expect(css).toContain("src: local('Arial')")
    expect(css).toContain("src: local('Times New Roman Bold')")
    expect(css).toMatch(/size-adjust: \d+(\.\d+)?%/)
    expect(css).toContain("--brand-font-body: 'Body', 'Body fallback', system-ui, sans-serif")
    expect(css).toContain("--site-block-heading-font: 'Head', 'Head fallback', serif")
    expect(css).toContain('--site-block-heading-weight: 800')
    expect(fontsToPreload({ font })).toEqual([{ family: 'Body', weight: 400 }, { family: 'Head', weight: 800 }])
  })
  it('works without the new keys, and names a missing file', () => {
    const css = tokensCss(tokens)
    expect(css).not.toContain('@font-face')
    expect(css).toContain(`--site-block-heading-font: ${tokens.brand.font.sans}`)
    expect(css).toContain('--site-block-heading-weight: 700')
    expect(() => fontFaces(font, { root: folder('nofonts'), open })).toThrow('/fonts/a.woff2')
  })
})

describe('contrast pairs of your own', () => {
  it('are checked with token names or hex values', () => {
    const palette = tokens.brand.color
    expect(checkPalette(palette, [{ name: 'band', fg: 'primaryFg', bg: 'brand-primary' }]).failures).toEqual([])
    expect(checkPalette(palette, [{ name: 'pale', fg: '#eeeeee', bg: 'bg' }]).failures.map((f) => f.name)).toEqual(['pale'])
    expect(checkPalette(palette, [{ name: 'big', fg: '#888888', bg: '#ffffff', large: true }]).failures).toEqual([])
    expect(() => checkPalette(palette, [{ name: 'typo', fg: 'primry', bg: 'bg' }])).toThrow('primry')
  })
})

describe('G7 made yours', () => {
  const own = () => {
    const root = folder('yours')
    writeFiles(root, {
      'design-tokens.json': JSON.stringify({ brand: { name: 'Mine', identity: { siteName: 'Mine' } } }),
      'public/logo.svg': '<svg>mine</svg>',
      'public/og-card.png': 'mine',
      'pictures/mine.jpg': 'mine',
      'content/index.mdx': 'my words',
    })
    return root
  }
  const starterFiles = { 'public/logo.svg': '<svg>starter</svg>', 'public/og-card.png': 'starter card', 'pictures/sample.jpg': 'starter picture', 'content/index.mdx': 'starter\ntext\n' }
  const starter = () => {
    const root = folder('starter')
    writeFiles(root, starterFiles)
    return { brandName: 'Starter', files: Object.fromEntries(Object.keys(starterFiles).map((f) => [f, hashFile(join(root, f))])) }
  }
  const real = 'https://www.site.test'

  it('passes a site with its own things', () => {
    expect(madeYours(own(), { siteUrl: real, starter: starter() })).toEqual({ problems: [], warnings: [] })
  })
  it.each(Object.entries(starterFiles))('fails when %s is still the starter\'s', (file, content) => {
    const root = own()
    writeFiles(root, { [file]: content.replaceAll('\n', '\r\n') })
    const { problems } = madeYours(root, { siteUrl: real, starter: starter() })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(`${file} breaks G7`)
  })
  it('finds a sample picture under another name', () => {
    const root = own()
    writeFiles(root, { 'pictures/renamed.jpg': 'starter picture' })
    expect(madeYours(root, { siteUrl: real, starter: starter() }).problems[0]).toContain('pictures/renamed.jpg')
  })
  it('fails the starter\'s brand name', () => {
    const root = own()
    writeFiles(root, { 'design-tokens.json': JSON.stringify({ brand: { name: 'x', identity: { siteName: 'Starter' } } }) })
    expect(madeYours(root, { siteUrl: real, starter: starter() }).problems[0]).toContain('brand name')
  })
  it('only warns while the address is the placeholder', () => {
    const root = own()
    writeFiles(root, { 'public/og-card.png': 'starter card' })
    const out = madeYours(root, { siteUrl: 'https://example.com', starter: starter() })
    expect(out.problems).toEqual([])
    expect(out.warnings).toHaveLength(1)
  })
})

describe('lighthouse table', () => {
  const run = (lcp: number) => ({
    categories: Object.fromEntries(['performance', 'accessibility', 'best-practices', 'seo'].map((id) => [id, { score: 0.96 }])),
    audits: {
      'largest-contentful-paint': { numericValue: lcp },
      'cumulative-layout-shift': { numericValue: 0.01 },
      'network-requests': { details: { items: [{ resourceType: 'Image', transferSize: 2048 }, { resourceType: 'Script', transferSize: 1024 }, { resourceType: 'Document', transferSize: 1024 }] } },
    },
  })
  it('takes the middle run by largest paint and adds up the weight', () => {
    const middle = middleRun([run(3000), run(1000), run(2000)])
    expect(summary(middle)).toEqual({ scores: [96, 96, 96, 96], lcp: 2, cls: 0.01, total: 4, pictures: 2, scripts: 1 })
  })
})

describe('the browser for lighthouse', () => {
  const chromePath = '/chrome'
  const toolPath = '/tool'
  /** A launch that starts only the browsers named, and notes what it was asked for. */
  const starting = (...paths: string[]) => vi.fn(async (options: { chromePath: string, chromeFlags: string[] }) => {
    if (!paths.includes(options.chromePath)) throw new Error('does not start')
    return { port: 1 }
  })
  const asked = (launch: ReturnType<typeof starting>) => launch.mock.calls.map(([options]) => options.chromePath)

  it('is Google Chrome when that starts, and the tool is not tried', async () => {
    const launch = starting(chromePath, toolPath)
    expect((await startBrowser({ chromePath, toolPath, launch }))?.name).toBe('Google Chrome')
    expect(asked(launch)).toEqual([chromePath])
  })
  it.each([['Chrome fails', chromePath, [chromePath, toolPath]], ['there is no Chrome', undefined, [toolPath]]])('is the tool\'s, in one process, when %s', async (_, chrome, tried) => {
    const launch = starting(toolPath)
    expect((await startBrowser({ chromePath: chrome, toolPath, launch }))?.name).toContain('one process')
    expect(asked(launch)).toEqual(tried)
    expect(launch.mock.lastCall?.[0].chromeFlags).toContain('--single-process')
  })
  it('is none when neither starts or is there', async () => {
    expect(await startBrowser({ chromePath, toolPath, launch: starting() })).toBeNull()
    expect(await startBrowser({ chromePath: undefined, toolPath: undefined, launch: starting() })).toBeNull()
  })
})

describe('the browsers of one lighthouse run', () => {
  /** A launch that starts only the browsers named; each gets a number of its own as its port. */
  const starting = (...paths: string[]) => {
    const kills: number[] = []
    let port = 0
    const launch = vi.fn(async (options: { chromePath: string }) => {
      if (!paths.includes(options.chromePath)) throw new Error('does not start')
      const mine = ++port
      return { port: mine, kill: () => { kills.push(mine) } }
    })
    return { launch, kills }
  }

  it('gives each page a fresh one, closes it, and tries a failing Chrome once', async () => {
    const { launch, kills } = starting('/tool')
    const keeper = browserKeeper({ chromePath: '/chrome', toolPath: '/tool', launch })
    await keeper.fresh()
    const used: number[] = []
    await eachPage(['/', '/a/', '/b/'], keeper, async () => { used.push(keeper.running!.chrome.port) })
    expect(used).toEqual([1, 2, 3])
    expect(kills).toEqual([1, 2, 3])
    expect(launch.mock.calls.map(([options]) => options.chromePath)).toEqual(['/chrome', '/tool', '/tool', '/tool'])
  })

  const folders: string[] = []
  afterAll(() => folders.forEach((f) => rmSync(f, { recursive: true, force: true })))

  /** Waits until the test is true, 20 s at most. */
  async function until(test: () => boolean) {
    for (let i = 0; i < 400 && !test(); i++) await new Promise((r) => setTimeout(r, 50))
    expect(test()).toBe(true)
  }
  const alive = (pid: number) => {
    try { process.kill(pid, 0); return true } catch { return false }
  }

  it.skipIf(process.platform === 'win32')('says in one line what to do when no browser starts', async () => {
    const root = scratch('lighthouse')
    folders.push(root)
    writeFiles(root, { 'chrome.sh': '#!/bin/sh\nexit 1\n' })
    chmodSync(join(root, 'chrome.sh'), 0o755)
    // No Chrome that starts, and no browser for tools/kz-see either.
    const env = { ...process.env, CHROME_PATH: join(root, 'chrome.sh'), PLAYWRIGHT_BROWSERS_PATH: root }
    const child = spawn(process.execPath, [join(SITE, 'scripts/lighthouse.mjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', (data) => { out += data })
    expect(await new Promise((resolve) => child.on('close', resolve))).toBe(1)
    expect(out).toBe('Lighthouse not run: no browser starts here. Run "npm ci" in tools/kz-see once, then "node tools/kz-see/kz-see.mjs ./dist": it says what is missing.\n')
  })

  // A stand-in Chrome (it only says where it listens) and a preview server that never answers.
  it.skipIf(process.platform === 'win32').each([['SIGINT', 130], ['SIGTERM', 143]] as const)('stopped by %s, leaves neither the browser nor the preview server', async (signal, code) => {
    const root = scratch('lighthouse')
    folders.push(root)
    writeFiles(root, {
      'chrome.mjs': `#!/usr/bin/env node
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
const server = createServer().listen(0, '127.0.0.1', () => {
  writeFileSync(${JSON.stringify(join(root, 'chrome.pid'))}, String(process.pid))
  process.stderr.write('DevTools listening on ws://127.0.0.1:' + server.address().port + '/x\\n')
})`,
      'scripts/preview.mjs': `import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
const server = createServer(() => writeFileSync('asked', String(process.pid))).listen(0, () => console.log('http://localhost:' + server.address().port))`,
      'dist/sitemap.xml': '<urlset><url><loc>https://x.test/</loc></url></urlset>',
    })
    chmodSync(join(root, 'chrome.mjs'), 0o755)
    const child = spawn(process.execPath, [join(SITE, 'scripts/lighthouse.mjs')], { cwd: root, env: { ...process.env, CHROME_PATH: join(root, 'chrome.mjs') }, stdio: 'ignore' })
    const ended = new Promise((resolve) => child.on('exit', resolve))
    const pids: number[] = []
    try {
      await until(() => existsSync(join(root, 'asked')) && readFileSync(join(root, 'asked'), 'utf8') !== '')
      pids.push(...['asked', 'chrome.pid'].map((f) => Number(readFileSync(join(root, f), 'utf8'))))
      child.kill(signal)
      expect(await ended).toBe(code)
      await until(() => !pids.some(alive))
    } finally {
      // only what this test started
      for (const pid of [child.pid!, ...pids]) if (alive(pid)) process.kill(pid, 'SIGKILL')
    }
  })
})

describe('the style of Markdown', () => {
  it('never matches a bare element under .content, so sections keep their own markup', () => {
    const css = readFileSync(join(SITE, 'app/styles/starter.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const selectors = [...css.matchAll(/([^{}]*\.content[^{}]*)\{/g)].map((m) => m[1]!.trim())
    expect(selectors.length).toBeGreaterThan(0)
    for (const selector of selectors) {
      for (const [, inside] of selector.matchAll(/:is\(([^)]*)\)/g)) {
        for (const part of inside!.split(',')) expect(part.trim()).toMatch(/^\./)
      }
      const rest = selector.replace(/:is\([^)]*\)|\[[^\]]*\]|:last-child/g, '')
      expect(rest.replace(/\.[\w-]+/g, '').replace(/[\s>+~,]/g, ''), selector).toBe('')
    }
  })
})

describe('islands', () => {
  it('refuses unknown names and props that are not plain data', () => {
    expect(() => renderToStaticMarkup(<Island name="none" />)).toThrow()
    expect(() => renderToStaticMarkup(<Island name="x" props={{ onPick: () => 1 }} />)).toThrow('not plain data')
  })
})

describe('another way to reach the owner', () => {
  it('is shown only when filled in', () => {
    expect(renderToStaticMarkup(<OtherWays email="" phone="" />)).toBe('')
    const both = renderToStaticMarkup(<OtherWays email="a@site.test" phone="+47 00 00 00 00" />)
    expect(both).toContain('href="mailto:a@site.test"')
    expect(both).toContain('href="tel:+4700000000"')
  })
})

describe('ports', () => {
  it('passes over a taken port, on either address', async () => {
    for (const host of ['127.0.0.1', '::1']) {
      const server = createServer()
      await new Promise<void>((resolve) => server.listen(0, host, resolve))
      const taken = (server.address() as { port: number }).port
      expect(await freePort(taken)).toBeGreaterThan(taken)
      server.close()
    }
  })
})

describe('the header\'s two colours', () => {
  const read = (file: string) => readFileSync(join(SITE, 'app/styles', file), 'utf8')
  it('are read by the header, and as ever when not set', () => {
    expect(read('starter.css')).toContain('background: var(--header-ground, var(--brand-bg)); color: var(--header-ink, var(--brand-fg));')
    expect(read('blocks/over-header.css')).toContain('background: var(--header-ground, none); border-bottom-color: transparent; color: var(--header-ink, var(--cover-ink, var(--brand-fg)));')
  })
  it('are followed by the menu button, its edge and the focus ring', () => {
    const css = read('blocks/header.css')
    expect(css).toContain('.site-header .gw-menu-trigger { color: inherit; background: var(--header-button-ground, transparent); border-color: color-mix(in srgb, currentColor 50%,')
    expect(css).toContain(':where(:focus-visible) { outline-color: var(--header-ink, var(--gw-menu-accent)); }')
    expect(css).toContain(':not(.gw-menu-panel *, .gw-lang-list *)')
    expect(read('blocks/over-header.css')).toContain('--header-button-ground: var(--header-ground, var(--gw-menu-surface));')
  })
})

describe('the page\'s edge', () => {
  const read = (file: string) => readFileSync(join(SITE, 'app/styles', file), 'utf8')
  it('is read by the header on every kind of page, on a phone too', () => {
    const css = read('starter.css')
    expect(css).toContain('.site-header-row { max-width: calc(72rem + (var(--gw-edge, -1px) + 1px) * 100000); padding-inline: var(--gw-edge, 1rem); }')
    expect(css).toContain('padding-inline: var(--gw-edge, 0.75rem);')
    const scenes = read('blocks/scene-header.css')
    for (const own of scenes.match(/\.site-header-row \{[^}]*\}/g)!) expect(own).toContain('padding-inline: var(--gw-edge,')
  })
  it('is read by every scene part that has a side room of its own', () => {
    for (const part of ['bento-panels', 'big-words', 'closing-window', 'color-bands', 'cut-shelf', 'held-thing', 'horizon-cover', 'labelled-picture', 'name-ending', 'picture-mosaic', 'picture-pairs', 'poster-cover', 'scene-slides', 'show-list', 'slow-strip', 'sticky-split']) {
      const dir = join(SITE, `node_modules/@kaigilb/gilbwebsitecode-react-${part}/src`)
      const sheets = readdirSync(dir).filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(dir, f), 'utf8'))
      expect(sheets.join(''), part).toContain('var(--gw-edge,')
    }
  })
})

describe('the skip link', () => {
  it('is at least 44 px high, out of the flow', () => {
    const rule = /\.skip-link \{[^}]*\}/.exec(readFileSync(join(SITE, 'app/styles/starter.css'), 'utf8'))![0]
    expect(rule).toContain('position: absolute')
    expect(rule).toContain('min-height: 2.75rem')
  })
})

describe('the brand file and Lighthouse', () => {
  it('has a text color for the accent, chosen when the file names none', () => {
    expect(onColor('#f59e0b')).toBe('#000000')
    expect(onColor('#1f4a22')).toBe('#ffffff')
    // The tests' brand file names no accentFg.
    expect(tokens.brand.color).not.toHaveProperty('accentFg')
    expect(tokensCss(tokens)).toContain('--brand-accentFg: #000000;')
  })
  it('scales text up to 9xl', () => {
    const css = tokensCss(tokens)
    for (const size of ['6xl', '7xl', '8xl', '9xl']) expect(css).toContain(`--text-${size}:`)
  })
  it('takes addresses to measure and knows a page that hides from search', () => {
    expect(readArgs(['--runs', '1', '/contact/sent/'])).toEqual({ runs: 1, pages: ['/contact/sent/'] })
    expect(readArgs([])).toEqual({ runs: 3, pages: [] })
    expect(() => readArgs(['--fast'])).toThrow('not an option')
    expect(isHidden('<meta name="robots" content="noindex">')).toBe(true)
    expect(isHidden('<meta name="description" content="x">')).toBe(false)
  })
})

describe('the display face\'s settings', () => {
  // A variable font as fontkit reads it: letters 500 wide, and at each step of the width axis 2 more.
  const open = () => ({
    unitsPerEm: 1000, ascent: 900, descent: -200, lineGap: 0, variationCoords: null as number[] | null,
    fvar: { axis: [{ axisTag: 'wdth', minValue: 50, maxValue: 150, defaultValue: 100 }, { axisTag: 'wght', minValue: 100, maxValue: 900, defaultValue: 100 }] },
    HVAR: {},
    hmtx: { metrics: { length: 1, get: () => ({ advance: 500 }) } },
    _cmapProcessor: { lookup: () => 7 },
    get _variationProcessor() {
      const [width = 100, weight = 100] = this.variationCoords ?? []
      return { getAdvanceAdjustment: () => (width - 100) * 2 + (weight - 100) / 10 }
    },
    glyphForCodePoint: () => ({ advanceWidth: 500 }),
  })
  const font = {
    sans: "'Body', sans-serif",
    serif: 'Georgia, serif',
    heading: "'Head', sans-serif",
    files: [{ family: 'Body', src: '/fonts/a.woff2', weight: 400 }, { family: 'Head', src: '/fonts/h.woff2', weight: '100 900' }],
  }
  const display = { weight: 850, letterSpacing: '-0.02em', lineHeight: 0.85, capitals: true, variation: '"wdth" 135', widthPerLetter: 0.88 }
  const css = (more: object) => {
    const root = folder('display')
    writeFiles(root, { 'public/fonts/a.woff2': 'x', 'public/fonts/h.woff2': 'x' })
    return tokensCss({ brand: { ...tokens.brand, font: { ...font, ...more } } }, { root, open })
  }
  const faces = (text: string, family: string) => [...text.matchAll(/@font-face {[^}]*}/g)].map((m) => m[0]).filter((f) => f.includes(`'${family}'`))
  const adjust = (text: string, family: string) => Number(/size-adjust: ([0-9.]+)%/.exec(faces(text, `${family} fallback`)[0]!)![1])

  it('reaches the parts as their variables, and h1 to h3', () => {
    const out = css({ display })
    for (const line of ['--gw-display-weight: 850;', '--gw-display-tracking: -0.02em;', '--gw-display-leading: 0.85;', '--gw-display-case: uppercase;', '--gw-display-em: 0.88;', '--site-block-heading-weight: 850;']) expect(out).toContain(line)
    expect(out).toContain('h1,\nh2,\nh3:not(.post h3) {\n  letter-spacing: -0.02em;\n  text-transform: uppercase;')
    expect(fontsToPreload({ font: { ...font, display } })[1]).toEqual({ family: 'Head', weight: 850 })
  })
  it('sets the variation on the display face only', () => {
    const out = css({ display })
    expect(faces(out, 'Head')[0]).toContain('font-variation-settings: "wdth" 135;')
    expect(faces(out, 'Head')[0]).toContain('font-stretch: 135%;')
    expect(faces(out, 'Body')[0]).not.toMatch(/variation|stretch/)
    expect(faces(out, 'Head fallback')[0]).not.toMatch(/variation|stretch/)
  })
  it('measures the stand-in as the headlines are set: that width and weight, bold, in capitals', () => {
    const normal = adjust(css({ display: { weight: 850 } }), 'Head')
    const wide = adjust(css({ display: { weight: 850, variation: '"wdth" 135' } }), 'Head')
    // 575 wide at weight 850, 645 with the width.
    expect(wide / normal).toBeCloseTo(645 / 575, 3)
    expect(adjust(css({ display: { weight: 850, capitals: true } }), 'Head')).toBeLessThan(normal)
    expect(faces(css({ display }), 'Head fallback')[0]).toContain("local('Arial Bold')")
    expect(adjust(css({ display }), 'Body')).toBe(adjust(css({}), 'Body'))
  })
  it('changes nothing for a site without them', () => {
    const out = css({})
    expect(out).not.toMatch(/--gw-display|font-variation-settings|font-stretch|\nh1,/)
    expect(out).toContain('--site-block-heading-weight: 700;')
  })
  it('names what is wrong', () => {
    expect(() => css({ display: { variation: 'wdth 135; }' } })).toThrow('variation')
    expect(() => css({ display: { weight: '850' } })).toThrow('display.weight')
    expect(() => css({ display: { letterSpacing: '1em; }' } })).toThrow('letterSpacing')
    expect(() => css({ display: { tracking: '0' } })).toThrow('no "tracking"')
  })
  it('is in the schema, key for key', () => {
    const schema = JSON.parse(readFileSync(join(SITE, 'design-tokens.schema.json'), 'utf8'))
    const found = schema.properties.brand.properties.font.properties.display
    expect(Object.keys(found.properties).sort()).toEqual(Object.keys(display).sort())
    expect(found.additionalProperties).toBe(false)
  })
})
