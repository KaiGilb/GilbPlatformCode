// The gates: the built site in dist/ must pass these rules or the build fails.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { parse } from 'node-html-parser'
import { readSettings } from '../lib/env.mjs'
import { loadSite, readConfig } from '../lib/load.mjs'
import { addressOf, htmlFiles } from '../finish.mjs'
import { blockSheets, classesOnPage, sheetsFor } from '../lib/part-styles.mjs'
import { checkDrafts, checkFeeds, checkLanguages, draftNeedles } from './check-site.mjs'
import { madeYours } from './made-yours.mjs'
import { typeWarnings } from './check-type.mjs'

export const LIMITS = { words: 40, wordsPictures: 10, pictures: 3, wordsShort: 5, plainGzip: 12 * 1024, partGzip: 3 * 1024, laterGzip: 20 * 1024, islandGzip: 130 * 1024, imageBytes: 400 * 1024, fullBytes: 1200 * 1024, htmlGzip: 100 * 1024, cardBytes: 300 * 1024 }
/** Compressed bytes of a part's scripts on the page, and of those it fetches later. */
export const PART_LIMITS = {
  'contact-form': { page: 2 * 1024 },
  'newsletter-signup': { page: 2 * 1024 },
  'waitlist-form': { page: 3 * 1024 },
  'share-buttons': { page: 2 * 1024 },
  'image-lightbox': { page: 1.5 * 1024, later: 8.5 * 1024 },
  'shimmer-headline': { page: 1024 },
  'section-menu': { page: 5 * 1024 },
  'scene-slides': { page: 1.5 * 1024 },
  'labelled-picture': { page: 1.25 * 1024 },
  'sticky-split': { page: 1024 },
  'show-list': { page: 1.25 * 1024 },
  'cut-shelf': { page: 1.25 * 1024 },
  'slow-strip': { page: 1024 },
}
const SHORT_PAGES = /^(404\.html|([a-z]{2,3}(-[a-z]{2})?\/)?contact\/(sent|failed)\/index\.html)$/
const TURNSTILE = 'https://challenges.cloudflare.com/turnstile/v0/api.js'
const PARSE = { comment: false, blockTextElements: { script: true, style: true, noscript: true, pre: true } }
const isRemote = (address) => /^(https?:)?\/\//i.test(address)

const srcsetUrls = (value = '') => value.split(',').map((entry) => entry.trim().split(/\s+/)[0]).filter(Boolean)

function visibleText(element) {
  if (!element) return ''
  if (element.nodeType === 3) return element.text
  if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(element.tagName)) return ''
  if (element.getAttribute?.('hidden') !== undefined || element.getAttribute?.('aria-hidden') === 'true') return ''
  return element.childNodes.map(visibleText).join(' ')
}

/** What is wrong with a share picture of the site's own, or nothing. A 16-bit PNG shows blank when shared. */
function cardProblem(buffer, drawn) {
  const isPng = buffer.length > 25 && buffer.readUInt32BE(0) === 0x89504e47
  if (!isPng) return drawn ? 'is not a PNG' : undefined
  if (buffer[24] !== 8) return `has ${buffer[24]} bits for each colour instead of 8`
  if (!drawn) return undefined
  const [width, height] = [buffer.readUInt32BE(16), buffer.readUInt32BE(20)]
  if (width !== 1200 || height !== 630) return `is ${width} by ${height} instead of 1200 by 630`
  if (buffer.length > LIMITS.cardBytes) return 'is over 300 KB'
  return undefined
}

/** Whether a link says where it goes: text, a picture with alt text, or a label of its own. */
function hasName(element) {
  if (['aria-label', 'aria-labelledby', 'title'].some((a) => element.getAttribute(a)?.trim())) return true
  if (element.tagName === 'IMG') return Boolean(element.getAttribute('alt')?.trim())
  return element.childNodes.some((node) => {
    if (node.nodeType === 3) return node.text.trim() !== ''
    if (node.nodeType !== 1 || ['SCRIPT', 'STYLE', 'TEMPLATE'].includes(node.tagName)) return false
    return node.getAttribute('hidden') === undefined && node.getAttribute('aria-hidden') !== 'true' && hasName(node)
  })
}

const isIconLink = (element) => element.tagName === 'LINK' && /(^|\s)(apple-touch-)?icon(\s|$)/i.test(element.getAttribute('rel') ?? '')

function isInLink(element) {
  for (let up = element.parentNode; up; up = up.parentNode) if (up.tagName === 'A') return true
  return false
}

/**
 * shareCards: false when site.config.ts turns share pictures off.
 * @param {string} dist @param {{ parts?: any, sheets?: any[], siteUrl: string, published?: string[], drafts?: { file: string, route: string, needles: string[] }[], shareCards?: boolean }} options
 */
export function checkDist(dist, { parts = { enhance: {}, island: {} }, sheets = [], siteUrl, published, drafts = [], shareCards = true }) {
  const problems = []
  // Pages kept out of search on purpose, or by mistake: the build names them.
  const hidden = []
  const sizes = []
  const files = htmlFiles(dist)
  const docs = new Map(files.map((file) => [file, parse(readFileSync(join(dist, file), 'utf8'), PARSE)]))
  const gzipFile = (address) => gzipSync(readFileSync(join(dist, address))).length

  /** The file in dist an internal address stands for, or undefined. */
  const fileFor = (address) => {
    const path = decodeURIComponent(address.split(/[?#]/)[0])
    const relative = path.replace(/^\//, '')
    const candidate = path.endsWith('/') ? `${relative}index.html` : relative
    const full = join(dist, candidate)
    return existsSync(full) && statSync(full).isFile() ? candidate : undefined
  }

  const indexable = []
  const titles = new Map()
  const descriptions = new Map()

  for (const [file, doc] of docs) {
    const page = addressOf(file)
    const fail = (rule, sentence) => problems.push(`${page} breaks ${rule}: ${sentence}`)
    const content = (selector, name = 'content') => doc.querySelector(selector)?.getAttribute(name)?.trim() ?? ''
    const main = doc.querySelector('main')

    // G1: a finished page.
    const h1 = doc.querySelectorAll('h1')
    if (h1.length !== 1) fail('G1', `it has ${h1.length} h1 headings instead of one.`)
    else if (!h1[0].text.trim()) fail('G1', 'its h1 heading is empty.')
    const title = doc.querySelector('head title')?.text.trim() ?? ''
    const description = content('meta[name=description]')
    if (!title) fail('G1', 'it has no title.')
    if (!description) fail('G1', 'it has no description.')
    if (!content('link[rel=canonical]', 'href')) fail('G1', 'it has no canonical link.')
    for (const property of ['og:title', 'og:description', ...(shareCards ? ['og:image'] : []), 'og:url']) {
      if (!content(`meta[property="${property}"]`)) fail('G1', `it has no ${property} tag.`)
    }
    if (!doc.querySelector('html')?.getAttribute('lang')) fail('G1', 'the html element has no lang.')
    const lang = doc.querySelector('html')?.getAttribute('lang') ?? ''
    const card = content('meta[property="og:image"]')
    const cardFile = card.startsWith(`${siteUrl}/`) && fileFor(card.slice(siteUrl.length))
    if (cardFile) {
      const wrong = cardProblem(readFileSync(join(dist, cardFile)), cardFile.startsWith('_og/'))
      if (wrong) fail('G1', `its share picture ${card} ${wrong}.`)
    }
    const words = visibleText(main).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
    // A list of posts is as long as there are posts. A page of pictures says much with them: those
    // with an alt text count (alt="" is decoration).
    const shown = new Set((main?.querySelectorAll('img') ?? []).filter((img) => img.getAttribute('alt')?.trim()).map((img) => img.getAttribute('src')))
    const need = SHORT_PAGES.test(file) || main?.querySelector('[data-list]') ? LIMITS.wordsShort : shown.size >= LIMITS.pictures ? LIMITS.wordsPictures : LIMITS.words
    if (words < need) fail('G1', `the main part holds ${words} words of text and needs at least ${need}.`)

    const weigh = (set) => [...set].reduce((sum, f) => sum + (fileFor(f) ? gzipFile(f) : 0), 0)

    // G2: only the scripts the page's parts need.
    const needed = new Map()
    const later = new Set()
    const partFiles = { enhance: new Set(), island: new Set() }
    for (const [kind, attr] of [['enhance', 'data-enhance'], ['island', 'data-island']]) {
      for (const element of doc.querySelectorAll(`[${attr}]`)) {
        const name = element.getAttribute(attr)
        const part = parts[kind][name]
        if (!part) {
          fail('G2', `the part "${name}" has no script (app/${kind === 'enhance' ? 'enhance' : 'islands'}/${name} is missing).`)
          continue
        }
        needed.set(part.src, name)
        for (const f of part.files) partFiles[kind].add(f)
        if (kind !== 'enhance') continue
        const limits = PART_LIMITS[name] ?? {}
        const onPage = weigh(part.files)
        if (onPage > (limits.page ?? LIMITS.partGzip)) fail('G2', `the script of the part "${name}" is ${kb(onPage)} compressed and may be at most ${kb(limits.page ?? LIMITS.partGzip)}.`)
        for (const f of part.lazy ?? []) later.add(f)
        const onDemand = weigh(part.lazy ?? [])
        if (onDemand > (limits.later ?? LIMITS.laterGzip)) fail('G2', `what the part "${name}" fetches later is ${kb(onDemand)} compressed and may be at most ${kb(limits.later ?? LIMITS.laterGzip)}.`)
      }
    }
    if (doc.querySelector('.cf-turnstile[data-sitekey]')) needed.set(TURNSTILE, 'turnstile')
    const present = new Set()
    for (const script of doc.querySelectorAll('script')) {
      if (script.getAttribute('type') === 'application/ld+json') continue
      const src = script.getAttribute('src')
      if (!src) fail('G2', 'it holds a script written inside the page.')
      else if (!needed.has(src)) fail('G2', `the script ${src} belongs to no part on this page.`)
      else present.add(src)
    }
    for (const [src, name] of needed) if (!present.has(src)) fail('G2', `the part "${name}" is on the page but its script is not.`)
    for (const element of doc.querySelectorAll('*')) {
      if (Object.keys(element.attributes).some((a) => /^on[a-z]+$/i.test(a))) fail('G2', 'an element has a script in an on... attribute.')
    }
    if (doc.querySelector('link[rel=modulepreload]')) fail('G2', 'it preloads a script.')
    if (/__reactRouter/.test(doc.toString())) fail('G2', "it holds React Router's runtime.")
    for (const f of later) {
      if (!fileFor(f)) fail('G2', `the file ${f}, which a part fetches later, does not exist.`)
      for (const element of doc.querySelectorAll('script[src], link[href]')) {
        if (element.getAttribute('src') === f || element.getAttribute('href') === f) fail('G2', `it asks for ${f} at once; a part fetches it later.`)
      }
    }
    const plain = weigh(partFiles.enhance)
    const island = weigh(partFiles.island)
    if (plain > LIMITS.plainGzip) fail('G2', `its plain scripts are ${kb(plain)} compressed and may be at most ${kb(LIMITS.plainGzip)}.`)
    if (island > LIMITS.islandGzip) fail('G2', `its island scripts are ${kb(island)} compressed and may be at most ${kb(LIMITS.islandGzip)}.`)

    // G11: every block on the page has its style.
    const style = doc.querySelectorAll('style').map((s) => s.text).join('')
    const names = new Set(doc.querySelectorAll('[data-enhance], [data-island]').map((e) => e.getAttribute('data-enhance') ?? e.getAttribute('data-island')))
    for (const sheet of sheetsFor(sheets, { classes: classesOnPage(doc), names })) {
      if (!style.includes(sheet.css)) fail('G11', `it holds the block "${sheet.name}" without its style.`)
    }

    // G3: pictures.
    const images = doc.querySelectorAll('img')
    for (const img of images) {
      const src = img.getAttribute('src') ?? ''
      const label = src || '(no src)'
      if (!img.getAttribute('width') || !img.getAttribute('height')) fail('G3', `the picture ${label} has no width and height.`)
      if (img.getAttribute('alt') === undefined) fail('G3', `the picture ${label} has no alt text.`)
      if (src.startsWith('/') && !isRemote(src) && fileFor(src) && statSync(join(dist, fileFor(src))).size > LIMITS.imageBytes) {
        fail('G3', `the picture ${src} is over 400 KB.`)
      }
    }
    for (const element of doc.querySelectorAll('img, source')) {
      for (const address of [element.getAttribute('src'), ...srcsetUrls(element.getAttribute('srcset'))]) {
        if (address && !isRemote(address) && !address.startsWith('data:') && !fileFor(posix.resolve(page, address))) {
          fail('G3', `the picture file ${address} does not exist.`)
        }
      }
    }
    const firstImage = main?.querySelector('img')
    const firstSection = main?.querySelector('section')
    if (firstImage && firstSection?.querySelector('img') === firstImage && firstImage.getAttribute('loading') === 'lazy') {
      fail('G3', 'the first picture, in the first section, is loaded late (lazy).')
    }
    const priority = doc.querySelectorAll('img[fetchpriority=high]').length
    if (priority > 1) fail('G3', `${priority} pictures are marked first; at most one may be.`)

    // The viewer's own large files: a limit of their own, and never loaded by the page.
    const loaded = new Set(doc.querySelectorAll('img, source').flatMap((e) => [e.getAttribute('src'), ...srcsetUrls(e.getAttribute('srcset'))]))
    for (const link of doc.querySelectorAll('a[data-lightbox]')) {
      for (const address of [link.getAttribute('href'), link.getAttribute('data-full')]) {
        if (!address || isRemote(address)) continue
        const target = fileFor(address)
        if (!target) {
          fail('G3', `the full-screen picture ${address} does not exist.`)
          continue
        }
        if (/-full\.(avif|webp)$/.test(address)) {
          if (statSync(join(dist, target)).size > LIMITS.fullBytes) fail('G3', `the full-screen picture ${address} is over 1.2 MB.`)
          if (loaded.has(address)) fail('G3', `the page loads ${address}, which is only for full screen.`)
        } else if (statSync(join(dist, target)).size > LIMITS.imageBytes) fail('G3', `the picture ${address} is over 400 KB.`)
      }
    }

    // G4: links.
    // The site's own icon, also when written with the site's full address.
    for (const link of doc.querySelectorAll('link').filter(isIconLink)) {
      const href = link.getAttribute('href') ?? ''
      const own = href.startsWith(`${siteUrl}/`) ? href.slice(siteUrl.length) : href
      if (isRemote(own) || /^[a-z][a-z0-9+.-]*:/i.test(own)) continue
      if (!own || !fileFor(posix.resolve(page, own.split(/[?#]/)[0]))) fail('G4', `the icon ${href} is not in dist/. Put the file in public/, or correct logo in design-tokens.json.`)
    }
    for (const element of doc.querySelectorAll('[href], [src], link[imagesrcset]')) {
      if (isIconLink(element)) continue
      const addresses = [element.getAttribute('href'), element.getAttribute('src'), ...srcsetUrls(element.getAttribute('imagesrcset'))]
      for (const address of addresses) {
        if (!address || isRemote(address) || /^[a-z][a-z0-9+.-]*:/i.test(address)) continue
        const [beforeHash, hash] = address.split('#')
        const path = beforeHash ? posix.resolve(page, beforeHash.split('?')[0]) + (/\/($|\?)/.test(beforeHash) && beforeHash !== '/' ? '/' : '') : page
        if (path.startsWith('/api/')) continue
        const target = beforeHash ? fileFor(path) : file
        const isPageLink = element.tagName === 'A' && !/\.[a-z0-9]+$/i.test(path)
        if (isPageLink && !path.endsWith('/')) fail('G4', `the link ${address} does not end with a slash.`)
        if (!target && !(isPageLink && !path.endsWith('/') && fileFor(`${path}/`))) fail('G4', `the link ${address} leads nowhere.`)
        if (hash && target && docs.has(target)) {
          const id = decodeURIComponent(hash)
          const where = element.closest('.gw-menu') ? ` It is a menu link: see "menu" in words/${lang}.json.` : ''
          if (!docs.get(target).querySelector(`[id="${id}"]`)) fail('G4', `the link ${address} points at #${id}, which is not on that page.${where}`)
        }
      }
    }
    for (const link of doc.querySelectorAll('a')) {
      const href = link.getAttribute('href')
      const which = href === undefined ? 'without an address' : `to ${href.slice(0, 80)}`
      if (isInLink(link)) fail('G4', `the link ${which} stands inside another link. A browser splits them: keep one.`)
      if (href !== undefined && !hasName(link)) fail('G4', `the link ${which} has no text and no name. Write words in it, give its picture an alt text, or add aria-label.`)
    }
    const share = content('meta[property="og:image"]')
    if (share.startsWith(`${siteUrl}/`) && !fileFor(share.slice(siteUrl.length))) fail('G4', `the share picture ${share} does not exist.`)

    // G5: found by search engines.
    const noindex = /noindex/i.test(content('meta[name=robots]'))
    // The front page of each language: /, /nb/ ...
    if (noindex && (file === 'index.html' || file === `${lang}/index.html`)) {
      fail('G5', 'the front page has noindex, so the site cannot be found by search. Take `noindex: true` out of its file in content/. A preview needs no noindex: the preview lock (PREVIEW_LOCK_BUILD=1, docs/PUBLISH.md part H) already locks it and hides it from search.')
    } else if (noindex && !SHORT_PAGES.test(file)) hidden.push(page)
    if (file !== '404.html' && !noindex) {
      indexable.push(new URL(page, siteUrl).href)
      for (const [seen, value, what] of [[titles, title, 'title'], [descriptions, description, 'description']]) {
        // Two languages may share a title: they are told apart by hreflang.
        const key = value && `${lang}\n${value}`
        if (key && seen.has(key)) fail('G5', `it has the same ${what} as ${seen.get(key)}.`)
        seen.set(key, page)
      }
    }

    // G6: instantly.
    for (const link of doc.querySelectorAll('link')) {
      const rel = link.getAttribute('rel') ?? ''
      const href = link.getAttribute('href') ?? ''
      if (rel === 'stylesheet') fail('G6', `it waits for the stylesheet ${href}.`)
      if (link.getAttribute('as') === 'font' && isRemote(href)) fail('G6', `it loads the font ${href} from another site.`)
    }
    for (const style of doc.querySelectorAll('style')) {
      if (/@import\s/.test(style.text)) fail('G6', 'its style imports another stylesheet.')
      if (/url\(\s*["']?(https?:)?\/\//i.test(style.text)) fail('G6', 'its style loads a font or file from another site.')
    }
    if (doc.querySelector('meta[http-equiv=refresh]')) fail('G6', 'it redirects with a meta refresh.')
    const htmlSize = gzipSync(readFileSync(join(dist, file))).length
    if (htmlSize > LIMITS.htmlGzip) fail('G6', `its HTML is ${kb(htmlSize)} compressed and may be at most ${kb(LIMITS.htmlGzip)}.`)
    sizes.push({ page, html: htmlSize, script: plain + island, later: weigh(later), style: gzipSync(style).length })
  }

  // G5: sitemap and robots.
  const sitemapFile = join(dist, 'sitemap.xml')
  const listed = existsSync(sitemapFile) ? [...readFileSync(sitemapFile, 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]) : []
  if (!existsSync(sitemapFile)) problems.push('/sitemap.xml breaks G5: it is missing.')
  for (const url of indexable) if (!listed.includes(url)) problems.push(`/sitemap.xml breaks G5: it does not list ${url}.`)
  for (const url of listed) if (!indexable.includes(url)) problems.push(`/sitemap.xml breaks G5: it lists ${url}, which is not a page to be found.`)
  const robotsFile = join(dist, 'robots.txt')
  if (!existsSync(robotsFile) || !readFileSync(robotsFile, 'utf8').includes(`Sitemap: ${siteUrl}/sitemap.xml`)) {
    problems.push('/robots.txt breaks G5: it does not point to the sitemap.')
  }

  problems.push(...checkLanguages(dist, files, siteUrl), ...checkFeeds(dist, files, siteUrl, published), ...checkDrafts(dist, drafts))

  return { problems: [...new Set(problems)], sizes, hidden }
}

function kb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function table(sizes) {
  const width = Math.max(4, ...sizes.map((s) => s.page.length))
  const row = (page, ...cells) => `${page.padEnd(width)}${cells.map((c) => `  ${c.padStart(13)}`).join('')}`
  return [row('Page', 'HTML (gzip)', 'CSS (gzip)', 'Script (gzip)', 'On demand'), ...sizes.map((s) => row(s.page, kb(s.html), kb(s.style), kb(s.script), kb(s.later)))].join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd()
  const partsFile = join(root, 'build/parts.json')
  const parts = existsSync(partsFile) ? JSON.parse(readFileSync(partsFile, 'utf8')) : undefined
  const { siteUrl } = readSettings(root)
  const { locales, shareCard } = await readConfig(root)
  const all = loadSite(root, { locales, drafts: true }).pages.filter((p) => p.file)
  const isDraft = (p) => p.kind === 'post' && Boolean(p.meta.draft)
  const publishedText = all.filter((p) => !isDraft(p)).map((p) => `${JSON.stringify(p.meta)}\n${p.body}`).join('\n')
  const { problems, sizes, hidden } = checkDist(join(root, 'dist'), {
    parts,
    sheets: blockSheets(root),
    siteUrl,
    shareCards: !shareCard.off,
    published: all.filter((p) => p.kind === 'post' && !isDraft(p)).map((p) => p.route),
    drafts: all.filter(isDraft).map((p) => ({ file: p.file, route: p.route, needles: draftNeedles(p, publishedText) })),
  })
  const own = madeYours(root, { siteUrl })
  problems.push(...own.problems)
  console.log(table(sizes))
  if (hidden.length) console.log(`\nHidden from search (noindex): ${hidden.join(', ')}`)
  if (own.warnings.length) {
    console.warn(`\nStill the starter's own (an error once SITE_URL is your address):\n${own.warnings.join('\n')}`)
  }
  const type = typeWarnings(root)
  if (type.length) console.warn(`\nWarnings about the type (the build goes on):\n${type.join('\n')}`)
  if (problems.length) {
    console.error(`\nThe gates failed (${problems.length}):\n${problems.join('\n')}`)
    process.exit(1)
  }
  console.log(`\nGates G1 to G11 passed for ${sizes.length} pages.`)
}
