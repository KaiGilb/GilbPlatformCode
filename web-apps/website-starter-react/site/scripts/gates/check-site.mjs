// G8 to G10: languages, the blog's feed and drafts. Part of the gates (check-dist.mjs).
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SaxesParser } from 'saxes'
import { addressOf } from '../finish.mjs'
import { readHead } from '../lib/feed.mjs'

/** G8: every page a hreflang names exists and names this page back. */
export function checkLanguages(dist, files, siteUrl) {
  const problems = []
  const heads = new Map(files.map((file) => [new URL(addressOf(file), siteUrl).href, { file, head: readHead(readFileSync(join(dist, file), 'utf8')) }]))
  for (const [address, { file, head }] of heads) {
    if (!head.alternates.length) continue
    const fail = (sentence) => problems.push(`${addressOf(file)} breaks G8: ${sentence}`)
    const named = head.alternates.filter((a) => a.lang !== 'x-default')
    if (!named.some((a) => a.lang === head.lang && a.href === address)) fail('its hreflang does not name the page itself.')
    if (!head.alternates.some((a) => a.lang === 'x-default')) fail('it has hreflang but no x-default.')
    for (const link of head.alternates) {
      const target = heads.get(link.href)
      if (!target) fail(`its hreflang ${link.lang} names ${link.href}, which is not a page.`)
      else if (link.lang !== 'x-default' && !target.head.alternates.some((a) => a.lang === head.lang && a.href === address)) {
        fail(`its hreflang ${link.lang} names ${link.href}, which does not name it back.`)
      }
    }
  }
  return problems
}

/** The items of a feed. Throws when the text is not well formed XML or not RSS 2.0. */
export function readFeed(xml) {
  const parser = new SaxesParser()
  const stack = []
  const items = []
  let text = ''
  let failure
  parser.on('error', (error) => (failure ??= error))
  parser.on('opentag', (tag) => {
    if (!stack.length && (tag.name !== 'rss' || tag.attributes.version !== '2.0')) failure ??= new Error('it is not RSS 2.0')
    stack.push(tag.name)
    text = ''
    if (tag.name === 'item') items.push({})
  })
  parser.on('text', (part) => (text += part))
  parser.on('closetag', () => {
    const name = stack.pop()
    if (stack.at(-1) === 'item') items.at(-1)[name] = text
    text = ''
  })
  parser.write(xml).close()
  if (failure) throw failure
  return items
}

/** G9: each feed is valid and lists exactly the published posts of its blog. */
export function checkFeeds(dist, files, siteUrl, published) {
  const problems = []
  const articles = new Map(files.flatMap((file) => {
    const head = readHead(readFileSync(join(dist, file), 'utf8'))
    return head.type === 'article' && !head.noindex ? [[addressOf(file), head]] : []
  }))
  const folders = new Set([...articles.keys()].map((page) => page.replace(/[^/]+\/$/, '')))
  for (const file of readdirSync(dist, { recursive: true }).map((f) => String(f).replaceAll('\\', '/'))) {
    if (/(^|\/)blog\/rss\.xml$/.test(file)) folders.add(`/${file.slice(0, -'rss.xml'.length)}`)
  }
  for (const folder of folders) {
    const name = `${folder}rss.xml`
    const fail = (sentence) => problems.push(`${name} breaks G9: ${sentence}`)
    if (!existsSync(join(dist, name))) {
      fail('it is missing.')
      continue
    }
    let items
    try {
      items = readFeed(readFileSync(join(dist, name), 'utf8'))
    } catch (error) {
      fail(`it is not a valid feed (${error.message.split('\n')[0]}).`)
      continue
    }
    const listed = new Set()
    for (const item of items) {
      const link = item.link ?? ''
      const path = link.startsWith(`${siteUrl}/`) ? decodeURI(new URL(link).pathname) : ''
      listed.add(path)
      if (!path) fail(`the address "${link}" is not a full address of this site.`)
      else if (!articles.has(path) || (published && !published.includes(path))) fail(`it lists ${link}, which is not a published post.`)
      if (!item.title || !item.description || !item.pubDate) fail(`the post ${link} has no title, description or date.`)
    }
    for (const page of articles.keys()) {
      if (page.replace(/[^/]+\/$/, '') === folder && !listed.has(page)) fail(`it does not list the post ${page}.`)
    }
  }
  return problems
}

const plain = (text) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

/**
 * Sentences only a draft has: its title, description and lines of text that no published file holds.
 * @param {{ meta: any, body: string }} draft @param {string} publishedText
 */
export function draftNeedles(draft, publishedText) {
  const known = plain(publishedText)
  const lines = draft.body.split('\n').flatMap((line) => line.split(/[*_`~#<>{}[\]()|!]+/)).map((s) => plain(s.replace(/^\s*([-+]|\d+\.)\s/, '')).trim())
  const needles = [...lines.filter((s) => s.length >= 25), ...[draft.meta.title, draft.meta.description].map((s) => plain(String(s ?? '')).trim()).filter((s) => s.length >= 8)]
  return [...new Set(needles)].filter((needle) => !known.includes(needle))
}

/** G10: nothing of a draft is in dist. drafts: { file, route, needles }. */
export function checkDrafts(dist, drafts) {
  const problems = []
  if (!drafts.length) return problems
  for (const file of readdirSync(dist, { recursive: true }).map((f) => String(f).replaceAll('\\', '/'))) {
    if (!/\.(html|xml|js|json|txt)$/.test(file)) continue
    const raw = readFileSync(join(dist, file), 'utf8')
    const texts = [plain(raw), plain(raw.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, ' '))]
    for (const draft of drafts) {
      const found = draft.needles.find((needle) => texts.some((text) => text.includes(needle)))
      if (found) problems.push(`/${file} breaks G10: it holds text of the draft ${draft.file}: "${found.slice(0, 60)}".`)
      else if (raw.includes(`${draft.route}"`) || raw.includes(`${draft.route}<`)) problems.push(`/${file} breaks G10: it links to the draft ${draft.file}.`)
    }
  }
  return problems
}
