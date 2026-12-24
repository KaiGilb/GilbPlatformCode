// What the site holds, worked out from the files in content/. Pure: no files are read here, so the
// pages (app/content.ts) and the build scripts (scripts/lib/load.mjs) share the same rules.
import { routeOfFile } from './route-of-file.mjs'

export const PER_PAGE = 12

const LETTERS = { å: 'aa', ä: 'ae', æ: 'ae', ö: 'oe', ø: 'oe', ß: 'ss', đ: 'd', ł: 'l', þ: 'th', ð: 'd' }

/** An address part in plain a to z: "Vårdag på øya" -> "vaardag-paa-oeya". */
export function slugify(text) {
  return String(text)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[åäæöøßđłþð]/g, (letter) => LETTERS[letter])
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const hash = (text) => {
  let h = 2166136261
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0').slice(0, 5)
}

const tagKey = (name) => String(name).normalize('NFC').trim().toLowerCase()

/** One address for each tag name. Names that would share an address get a short code of their own. */
export function tagSlugs(names) {
  const groups = new Map()
  for (const key of [...new Set(names.map(tagKey))].sort()) {
    const slug = slugify(key) || `tag-${hash(key)}`
    groups.set(slug, [...(groups.get(slug) ?? []), key])
  }
  const result = new Map()
  for (const [slug, keys] of groups) {
    // The name that is written like the address keeps it.
    const first = keys.find((k) => k === slug) ?? keys[0]
    for (const key of keys) result.set(key, key === first ? slug : `${slug}-${hash(key)}`)
  }
  return result
}

/** A date as written in frontmatter: 2026-12-01 or 2026-12-01T09:30:00+01:00. */
export function checkDate(value, file, name) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/.exec(typeof value === 'string' ? value : '')
  const day = match && new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]))
  if (!day || day.getUTCDate() !== +match[3] || day.getUTCMonth() !== +match[2] - 1) {
    const found = value === undefined ? 'it is missing' : `it is "${value}"`
    throw new Error(`${file}: "${name}" must be a date like 2026-12-01, but ${found}.`)
  }
  return value.replace(' ', 'T')
}

export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (whole, key) => values[key] ?? whole)

export const prefixOf = (lang, main) => (lang === main ? '/' : `/${lang}/`)

/** An address inside the site, in the given language. */
export function inLanguage(to, lang, main) {
  if (lang === main || !to.startsWith('/') || to.startsWith('//') || to.startsWith(`/${lang}/`)) return to
  const last = to.split(/[?#]/)[0].split('/').pop()
  return last.includes('.') ? to : `/${lang}${to}`
}

/**
 * @param {{ files: any[], locales: string[], words: Record<string, any>, siteName: string, drafts?: boolean }} input
 *   files: { file: 'blog/hello.md', meta, ... } for each file in content/.
 */
export function buildSite({ files, locales, words, siteName, drafts = false }) {
  const [main] = locales
  if (!main) throw new Error('site.config.ts: locales needs at least one language code.')
  for (const lang of locales) {
    if (!/^[a-z]{2,3}(-[a-z]{2})?$/.test(lang)) throw new Error(`site.config.ts: "${lang}" is not a language code like en or nb.`)
    if (!words[lang]) throw new Error(`There are no words for the language "${lang}": words/${lang}.json is missing.`)
  }

  const pages = []
  const posts = Object.fromEntries(locales.map((lang) => [lang, []]))
  const slugs = new Map()
  // content/blog/index.md: the list's own title, description and opening words.
  const intros = {}
  for (const entry of files) {
    const parts = entry.file.split('/')
    const other = parts.length > 1 && parts[0] !== main && (locales.includes(parts[0]) || Object.hasOwn(words, parts[0]))
    if (other && !locales.includes(parts[0])) {
      throw new Error(`content/${entry.file}: "${parts[0]}" is not in locales (site.config.ts). Add it, or start the folder name with _.`)
    }
    const lang = other ? parts[0] : main
    const inner = other ? parts.slice(1).join('/') : entry.file
    const meta = entry.meta ?? {}
    const file = `content/${entry.file}`
    const base = prefixOf(lang, main)
    if (inner.startsWith('blog/')) {
      const match = /^blog\/([^/]+)\.mdx?$/.exec(inner)
      if (!match) throw new Error(`${file}: a post is a file content/blog/<name>.md, not in a folder.`)
      if (match[1] === 'index') {
        intros[lang] = { Content: entry.Content, meta }
        continue
      }
      if (!meta.title || !meta.description) throw new Error(`${file} needs a title and a description in its frontmatter.`)
      const date = checkDate(meta.date, file, 'date')
      const updated = meta.updated === undefined ? undefined : checkDate(meta.updated, file, 'updated')
      const slug = slugify(match[1])
      if (!slug || slug === 'page' || slug === 'tag') throw new Error(`${file}: a post cannot be called "${match[1]}".`)
      if (meta.draft && !drafts) continue
      const route = `${base}blog/${slug}/`
      if (slugs.has(route)) throw new Error(`Two files make the page ${route}: ${slugs.get(route)} and ${file}.`)
      slugs.set(route, file)
      const tags = [meta.tags ?? []].flat().map((t) => String(t).trim()).filter(Boolean)
      posts[lang].push({ ...entry, kind: 'post', lang, route, key: `/blog/${slug}/`, file, meta, date, updated, tagNames: tags })
    } else {
      const key = routeOfFile(inner)
      pages.push({ ...entry, kind: 'page', lang, route: `${base}${key.slice(1)}`, key, file, meta })
    }
  }

  for (const lang of locales) {
    const base = prefixOf(lang, main)
    if (lang !== main && !pages.some((p) => p.route === base)) throw new Error(`The language "${lang}" has no home page: content/${lang}/index.md is missing.`)
    const list = posts[lang].sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || a.route.localeCompare(b.route))
    const slugOf = tagSlugs(list.flatMap((p) => p.tagNames))
    const tags = new Map()
    for (const [i, post] of list.entries()) {
      post.tags = [...new Map(post.tagNames.map((name) => [slugOf.get(tagKey(name)), name])).keys()].map((slug) => {
        // Every post shows the spelling of the first one.
        if (!tags.has(slug)) tags.set(slug, { slug, name: post.tagNames.find((n) => slugOf.get(tagKey(n)) === slug), posts: [] })
        tags.get(slug).posts.push(post)
        return { slug, name: tags.get(slug).name }
      })
      post.newer = list[i - 1]
      post.older = list[i + 1]
    }
    pages.push(...list)
    if (!list.length) continue
    const text = words[lang].blog
    const count = Math.ceil(list.length / PER_PAGE)
    for (let n = 1; n <= count; n++) {
      const key = n === 1 ? '/blog/' : `/blog/page/${n}/`
      const more = n === 1 ? '' : `, ${fill(text.page, { n })}`
      pages.push({
        kind: 'list', lang, key, route: `${base}${key.slice(1)}`, pageNo: n, pageCount: count, posts: list.slice((n - 1) * PER_PAGE, n * PER_PAGE),
        intro: n === 1 ? intros[lang]?.Content : undefined,
        meta: {
          ...intros[lang]?.meta,
          title: `${intros[lang]?.meta.title ?? text.title}${more}`,
          description: `${intros[lang]?.meta.description ?? fill(text.description, { siteName })}${more}`,
        },
      })
    }
    for (const tag of tags.values()) {
      const key = `/blog/tag/${tag.slug}/`
      pages.push({
        kind: 'tag', lang, key, route: `${base}${key.slice(1)}`, tag, posts: tag.posts,
        meta: { title: fill(text.tagTitle, { tag: tag.name }), description: fill(text.tagDescription, { tag: tag.name }) },
      })
    }
  }

  const byRoute = new Map()
  for (const page of pages) {
    if (byRoute.has(page.route)) throw new Error(`Two files make the page ${page.route}: ${byRoute.get(page.route).file ?? 'the blog'} and ${page.file ?? 'the blog'}.`)
    byRoute.set(page.route, page)
  }
  // The same file path in two languages is the same page.
  for (const page of pages) {
    const same = page.meta.noindex ? [] : locales.flatMap((lang) => pages.filter((p) => p.lang === lang && p.key === page.key && !p.meta.noindex))
    page.alternates = same.length > 1 ? same.map((p) => ({ lang: p.lang, route: p.route })) : []
  }
  return { pages, byRoute, posts, locales, main }
}

/** Up to three other posts: those sharing most tags first, then the newest. `all` is newest first. */
export function readNext(post, all) {
  const tags = new Set(post.tags.map((tag) => tag.slug))
  const shared = (other) => other.tags.filter((tag) => tags.has(tag.slug)).length
  // Sorting keeps the newest first among equals.
  return all.filter((other) => other.route !== post.route).sort((a, b) => shared(b) - shared(a)).slice(0, 3)
}

/** How many posts the menu lists under the blog. */
const NEWEST = 4

/** The closing slash goes before a ?query or #place: "/about#team" is "/about/#team". */
const slashed = (to) => {
  const [, path, rest] = /^([^?#]*)(.*)$/s.exec(to)
  return path.endsWith('/') || path.slice(path.lastIndexOf('/') + 1).includes('.') || (!path && rest) ? to : `${path}/${rest}`
}

/**
 * The header menu's data, from the list in words/<code>.json and the pages in content/.
 * An item: { label, to, description?, pages?: [{ label, to, description? }], also?: [{ label, href, description?, newTab? }] }.
 * Pages in content/ under an item's address are listed under it without being written again.
 *
 * @param {{ items: any[], cta?: { label: string, to?: string, href?: string }, lang: string, main: string, pages: any[], hasPosts: boolean }} input
 */
export function buildMenu({ items, cta, lang, main, pages, hasPosts }) {
  const local = (to) => inLanguage(slashed(to), lang, main)
  const places = []
  const sections = []
  for (const item of items) {
    const key = slashed(item.to)
    // A blog with no posts has no page, so no link to it either.
    if (key === '/blog/' && !hasPosts) continue
    const written = (item.pages ?? []).map((page) => ({ label: page.label, description: page.description, to: local(page.to) }))
    const named = new Set([local(item.to), ...written.map((link) => link.to)])
    // Under the blog: the newest posts.
    const posts = key === '/blog/' ? pages.filter((p) => p.kind === 'post' && p.lang === lang && !p.meta.noindex && !named.has(p.route)).slice(0, NEWEST) : []
    const found = key === '/'
      ? []
      : posts.length ? posts.map((p) => ({ label: p.meta.title, description: p.meta.description, to: p.route })) : pages
          .filter((p) => p.kind === 'page' && p.lang === lang && p.key.startsWith(key) && !p.meta.noindex && !named.has(p.route))
          .sort((a, b) => (a.meta.order ?? 1000) - (b.meta.order ?? 1000) || String(a.meta.title).localeCompare(String(b.meta.title), lang))
          .map((p) => ({ label: p.meta.title, description: p.meta.description, to: p.route }))
    const links = [...written, ...found].map((link) => ({ id: link.to, ...link }))
    const also = (item.also ?? []).map((place) => {
      const id = `place-${places.length + 1}`
      places.push({ id, ...place })
      return id
    })
    sections.push({ id: local(item.to), label: item.label, description: item.description, to: local(item.to), links: links.length ? links : undefined, also: also.length ? also : undefined })
  }
  return {
    sections,
    places: places.length ? places : undefined,
    cta: cta?.label ? { label: cta.label, to: cta.to ? local(cta.to) : undefined, href: cta.href } : undefined,
  }
}

/** The address the menu marks "You are here" for: none when the page is in no section. */
export function menuPath(menu, path, home) {
  const inside = menu.sections.some((s) => [s.to, ...(s.links ?? []).map((l) => l.to)].some((to) => to === path || (to !== home && path.startsWith(to) && to !== '/')))
  return inside ? path : '/_/'
}
