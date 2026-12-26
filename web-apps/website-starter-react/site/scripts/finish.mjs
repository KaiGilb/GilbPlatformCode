// The finishing step, after the React Router build: build/client -> dist/.
// Puts each page's style inside the page, removes scripts the page does not need, adds the
// scripts of the parts it holds, and writes sitemap.xml, robots.txt, 404.html and _routes.json.
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse } from 'node-html-parser'
import { PLACEHOLDER_URL, readSettings, readTokens } from './lib/env.mjs'
import { feedXml, readHead } from './lib/feed.mjs'
import { fontsToPreload } from './lib/fonts.mjs'
import { generatedIcon, ICON } from './lib/icon.mjs'
import { blockSheets, classesOnPage, sheetsFor } from './lib/part-styles.mjs'

const TURNSTILE = 'https://challenges.cloudflare.com/turnstile/v0/api.js'
// The rule in app/styles/site-mark.css, as the build writes it.
const SITE_CSS = /\.site-css-starts\s*\{[^}]*\}/
// Comments are kept: React marks the borders between texts with them, and an island needs them.
const PARSE = { comment: true, blockTextElements: { script: true, style: true, noscript: false, pre: true } }

export function htmlFiles(dir) {
  return readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.html')).map((f) => f.replaceAll('\\', '/')).sort()
}

/** Parts from the browser build: name -> script address and every file it may load. */
export function readParts(browserDir) {
  const parts = { enhance: {}, island: {} }
  const manifestFile = join(browserDir, '.vite/manifest.json')
  if (!existsSync(manifestFile)) return parts
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  const stylesFile = join(browserDir, 'block-styles.json')
  const styles = existsSync(stylesFile) ? JSON.parse(readFileSync(stylesFile, 'utf8')) : {}
  const filesOf = (key, deep, seen = new Set()) => {
    const chunk = manifest[key]
    if (!chunk || seen.has(chunk.file)) return seen
    seen.add(chunk.file)
    for (const next of [...(chunk.imports ?? []), ...(deep ? (chunk.dynamicImports ?? []) : [])]) filesOf(next, deep, seen)
    return seen
  }
  const addresses = (set) => [...set].map((f) => `/${f}`)
  for (const [key, chunk] of Object.entries(manifest)) {
    const match = chunk.isEntry && /^(enhance|island)-(.+)$/.exec(chunk.name)
    if (!match) continue
    // An island always fetches React and its component. A plain part's later files are its own choice:
    // they are fetched only when used, so they are counted apart.
    const all = filesOf(key, true)
    const first = match[1] === 'island' ? all : filesOf(key, false)
    parts[match[1]][match[2]] = { src: `/${chunk.file}`, files: addresses(first), lazy: addresses([...all].filter((f) => !first.has(f))), styles: styles[chunk.name] ?? [] }
  }
  return parts
}

/** Rewrites url(...) in a stylesheet that moves into a page, so relative addresses still resolve. */
export function absoluteUrls(css, cssAddress) {
  return css.replace(/url\(\s*(["']?)(?!data:|https?:|\/|#)([^"')]+)\1\s*\)/g, (_, quote, address) => `url(${quote}${posix.join(posix.dirname(cssAddress), address)}${quote})`)
}

/**
 * The self-hosted font files to preload: one for body text and one for headings, at most.
 * `wanted` is a list of { family, weight }; only faces with the Latin letters count, and an italic one
 * only for a family that has no upright face.
 */
export function fontPreloads(css, wanted) {
  const faces = []
  for (const [, block] of css.matchAll(/@font-face\s*{([^}]*)}/g)) {
    const value = (name) => new RegExp(`(?:^|;|\\s)${name}\\s*:\\s*([^;]+)`).exec(block)?.[1].trim()
    const url = /url\(\s*["']?(\/[^"')]+\.woff2)["']?\s*\)/.exec(block)?.[1]
    const range = value('unicode-range')
    if (!url || (range && !/U\+0{1,4}(?![0-9a-f])/i.test(range))) continue
    const italic = /italic|oblique/.test(value('font-style') ?? '')
    const weights = (value('font-weight') ?? '400').replace('normal', '400').replace('bold', '700').split(/\s+/).map(Number)
    faces.push({ family: (value('font-family') ?? '').replace(/["']/g, '').toLowerCase(), url, italic, low: weights[0], high: weights.at(-1) })
  }
  const found = []
  for (const { family, weight } of wanted) {
    const distance = (face) => Math.max(face.low - weight, weight - face.high, 0)
    const best = faces.filter((face) => face.family === family.toLowerCase()).sort((a, b) => a.italic - b.italic || distance(a) - distance(b))[0]
    if (best && !found.includes(best.url)) found.push(best.url)
  }
  return found.slice(0, 2)
}

const attribute = (value) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

/** @param {string} html @param {{ readAsset: (href: string) => string, parts: any, sheets?: { id: string, name: string, css: string, classes: Set<string> }[], fonts?: { family: string, weight: number }[], formLang?: string }} options */
export function finishPage(html, { readAsset, parts, sheets = [], fonts = [], formLang }) {
  const root = parse(html, PARSE)
  const head = root.querySelector('head')
  const body = root.querySelector('body')
  if (!head || !body) throw new Error('A built page has no head or no body.')

  let css = ''
  for (const link of root.querySelectorAll('link')) {
    const rel = link.getAttribute('rel')
    const href = link.getAttribute('href') ?? ''
    if (rel === 'stylesheet' && href.startsWith('/') && !href.startsWith('//')) {
      css += absoluteUrls(readAsset(href), href)
      link.remove()
    } else if (rel === 'modulepreload' || (rel === 'preload' && ['script', 'image'].includes(link.getAttribute('as')))) {
      // Preloads of React's own build; the picture preload is written again below.
      link.remove()
    }
  }
  for (const script of root.querySelectorAll('script')) {
    if (script.getAttribute('type') !== 'application/ld+json') script.remove()
  }

  // A post opens its pictures only if it has one that opens: else it needs no script.
  for (const post of root.querySelectorAll('article[data-post]')) {
    if (post.querySelector('a[data-lightbox]')) post.setAttribute('data-enhance', 'image-lightbox')
    else post.removeAttribute('data-words')
  }

  // The styles of the blocks that are on this page, whole.
  const names = new Set()
  const scriptSheets = new Set()
  for (const [kind, attr] of [['enhance', 'data-enhance'], ['island', 'data-island']]) {
    for (const element of root.querySelectorAll(`[${attr}]`)) {
      names.add(element.getAttribute(attr))
      for (const id of parts[kind][element.getAttribute(attr)]?.styles ?? []) scriptSheets.add(id)
    }
  }
  // They go before the site's own rules (site.css), which so win over the parts'.
  const blocks = sheetsFor(sheets, { classes: classesOnPage(root), names, scriptSheets }).map((sheet) => sheet.css).join('')
  const mark = SITE_CSS.exec(css)
  css = mark ? css.slice(0, mark.index) + blocks + css.slice(mark.index + mark[0].length) : css + blocks

  let preload = ''
  const first = root.querySelector('img[fetchpriority=high]')
  // One preload for each crop, each only where that crop is shown.
  const sources = first?.parentNode?.querySelectorAll?.('source[type=image/avif]') ?? []
  const phone = sources.find((s) => s.getAttribute('media'))?.getAttribute('media')
  for (const source of sources) {
    const media = source.getAttribute('media') ?? (phone ? `not all and ${phone}` : undefined)
    preload += `<link rel="preload" as="image" type="image/avif" fetchpriority="high"${media ? ` media="${attribute(media)}"` : ''} imagesrcset="${attribute(source.getAttribute('srcset'))}" imagesizes="${attribute(source.getAttribute('sizes') ?? '100vw')}">`
  }
  for (const font of fontPreloads(css, fonts)) preload += `<link rel="preload" as="font" type="font/woff2" crossorigin href="${attribute(font)}">`
  if (preload) head.insertAdjacentHTML('beforeend', preload)
  if (css) head.insertAdjacentHTML('beforeend', `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`)

  // A form in another language says so, and the server answers with that language's page.
  if (formLang) {
    for (const form of root.querySelectorAll('form[data-enhance=contact-form]')) {
      // At the end: a first child would move the space above the form's first field.
      form.insertAdjacentHTML('beforeend', `<input type="hidden" name="lang" value="${attribute(formLang)}">`)
    }
  }

  const scripts = []
  for (const [kind, attr] of [['enhance', 'data-enhance'], ['island', 'data-island']]) {
    const names = new Set(root.querySelectorAll(`[${attr}]`).map((el) => el.getAttribute(attr)))
    for (const name of [...names].sort()) {
      // A part without a script is left for the gates to report.
      if (parts[kind][name]) scripts.push(`<script type="module" fetchpriority="low" src="${parts[kind][name].src}"></script>`)
    }
  }
  if (root.querySelector('.cf-turnstile[data-sitekey]')) scripts.push(`<script src="${TURNSTILE}" async defer></script>`)
  if (scripts.length) body.insertAdjacentHTML('beforeend', scripts.join(''))
  return root.toString()
}

export function isNoindex(html) {
  return /noindex/i.test(parse(html).querySelector('meta[name=robots]')?.getAttribute('content') ?? '')
}

export const addressOf = (file) => (file === 'index.html' ? '/' : `/${file.replace(/index\.html$/, '')}`)

/** The scripts of parts no page holds are not published. */
function dropUnusedScripts(out, parts, pages) {
  const used = new Set()
  for (const part of [...Object.values(parts.enhance), ...Object.values(parts.island)]) {
    if (!pages.some((html) => html.includes(`src="${part.src}"`))) continue
    for (const file of [part.src, ...part.files, ...(part.lazy ?? [])]) used.add(file)
  }
  const folder = join(out, 'assets/parts')
  if (!existsSync(folder)) return
  for (const name of readdirSync(folder)) if (!used.has(`/assets/parts/${name}`)) rmSync(join(folder, name))
}

/** One feed beside each blog list page that has posts. */
function writeFeeds(out, heads, siteUrl) {
  for (const [file, channel] of heads) {
    if (!/^([a-z-]+\/)?blog\/index\.html$/.test(file)) continue
    const folder = file.slice(0, -'index.html'.length)
    const items = [...heads]
      .filter(([name, head]) => name.startsWith(folder) && head.type === 'article' && !head.noindex)
      .map(([, head]) => ({ ...head, heading: head.title.replace(/ \| [^|]*$/, '') }))
      .sort((a, b) => Date.parse(b.published) - Date.parse(a.published) || a.canonical.localeCompare(b.canonical))
    if (!items.length) continue
    writeFileSync(join(out, folder, 'rss.xml'), feedXml({ channel, address: new URL(`/${folder}rss.xml`, siteUrl).href, items }))
  }
}

/**
 * Removes everything in a folder but the folders named .claude and the folders that lead to one; says
 * whether something was left. Claude Code puts an empty .claude folder where it runs a command, and its
 * sandbox lets no command remove it.
 */
export function emptyFolder(dir) {
  let left = false
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    // A link is no folder here, so it is removed and never followed.
    if (!entry.isDirectory()) rmSync(path, { force: true })
    else if (entry.name === '.claude' || emptyFolder(path)) left = true
    else rmdirSync(path)
  }
  return left
}

/** dist/ for a new build: empty, but for .claude folders, which may hold no file: it would be published. */
function clearOutput(out) {
  const found = lstatSync(out, { throwIfNoEntry: false })
  if (found && !found.isDirectory()) rmSync(out)
  else if (found && emptyFolder(out)) {
    const file = readdirSync(out, { recursive: true, withFileTypes: true }).find((entry) => !entry.isDirectory())
    if (file) {
      const name = relative(out, join(file.parentPath, file.name)).replaceAll('\\', '/')
      throw new Error(`dist/${name} would be published with the site. Delete it, then build again.`)
    }
  }
  mkdirSync(out, { recursive: true })
}

export function finish({ root = process.cwd() } = {}) {
  const settings = readSettings(root)
  const { brand } = readTokens(root)
  const from = join(root, 'build/client')
  const browser = join(root, 'build/browser')
  const out = join(root, 'dist')
  if (!existsSync(join(from, 'index.html'))) throw new Error('build/client has no index.html. Run the React Router build first.')

  clearOutput(out)
  cpSync(from, out, { recursive: true })
  for (const extra of ['__spa-fallback.html', '.vite']) rmSync(join(out, extra), { recursive: true, force: true })
  // For a site with no logo. A public/icon.svg of the owner's is already here, copied by the build.
  const icon = generatedIcon(root)
  if (icon) writeFileSync(join(out, ICON), icon)
  if (existsSync(join(browser, 'assets/parts'))) cpSync(join(browser, 'assets/parts'), join(out, 'assets/parts'), { recursive: true, filter: (f) => !f.endsWith('.css') })
  // React Router's own scripts: no page uses them.
  if (existsSync(join(out, 'assets'))) {
    for (const file of readdirSync(join(out, 'assets'))) if (/\.(js|css)$/.test(file)) rmSync(join(out, 'assets', file))
  }
  for (const file of readdirSync(out, { recursive: true }).map(String)) if (file.endsWith('.data')) rmSync(join(out, file))

  if (existsSync(join(out, '404/index.html'))) {
    renameSync(join(out, '404/index.html'), join(out, '404.html'))
    rmSync(join(out, '404'), { recursive: true })
  }

  const parts = readParts(browser)
  writeFileSync(join(root, 'build/parts.json'), JSON.stringify(parts, null, 2))
  const readAsset = (href) => readFileSync(join(from, href.split('?')[0]), 'utf8')
  const fonts = fontsToPreload(brand)
  const sheets = blockSheets(root)
  const indexable = []
  const heads = new Map()
  for (const file of htmlFiles(out)) {
    const html = readFileSync(join(out, file), 'utf8')
    const lang = /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1]
    // Pages of another language are under /<code>/.
    const page = finishPage(html, { readAsset, parts, sheets, fonts, formLang: lang && file.startsWith(`${lang}/`) ? lang : undefined })
    writeFileSync(join(out, file), page)
    heads.set(file, readHead(page))
    if (file !== '404.html' && !isNoindex(page)) indexable.push(addressOf(relative(out, join(out, file))))
  }

  dropUnusedScripts(out, parts, [...heads.keys()].map((file) => readFileSync(join(out, file), 'utf8')))

  const urls = indexable.map((a) => {
    const head = heads.get(`${a.slice(1)}index.html`)
    const changed = head?.modified ?? head?.published
    const links = (head?.alternates ?? []).map((l) => `<xhtml:link rel="alternate" hreflang="${attribute(l.lang)}" href="${attribute(l.href)}"/>`).join('')
    return `  <url><loc>${attribute(new URL(a, settings.siteUrl).href)}</loc>${changed ? `<lastmod>${attribute(changed)}</lastmod>` : ''}${links}</url>`
  }).join('\n')
  writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`)
  writeFeeds(out, heads, settings.siteUrl)
  writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${settings.siteUrl}/sitemap.xml\n`)
  // Cloudflare Pages: which requests run a function. On the public site, only the contact form.
  const routes = settings.previewLock ? { version: 1, include: ['/*'], exclude: [] } : { version: 1, include: ['/api/*'], exclude: [] }
  writeFileSync(join(out, '_routes.json'), `${JSON.stringify(routes, null, 2)}\n`)

  if (settings.siteUrl === PLACEHOLDER_URL) {
    console.warn(`Warning: the site address is still the placeholder ${PLACEHOLDER_URL}. Set SITE_URL or brand.identity.siteUrl before you publish.`)
  }
  return { indexable }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) finish()
