// Nitro route — /blog/rss.xml
// Build-time RSS 2.0 feed listing every non-draft post in the `blog` collection,
// sorted newest-first. Prerendered by nitro.prerender so the file lives in dist/blog/rss.xml.
//
// TOKENIZATION: every site constant (URL, name, description, language) is read from the
// resolved site config (the `site` block in nuxt.config.ts, overridable per client via
// NUXT_PUBLIC_SITE_*). `getSiteConfig(event)` is auto-imported by nuxt-site-config (bundled
// with @nuxtjs/seo) — the same source sitemap.xml and canonical URLs use. No literals here:
// the starter's `site.url` is the per-client override point, so it MUST NOT be hardcoded.
import { queryCollection } from '#imports'

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

interface BlogPostRecord {
  path: string
  title: string
  description?: string
  date: string
  author?: string
  draft?: boolean
}

export default defineEventHandler(async (event) => {
  // Tokenized site constants — resolved from `site` block (NUXT_PUBLIC_SITE_* aware).
  const site = getSiteConfig(event)
  const siteUrl = (site.url ?? '').replace(/\/+$/, '')
  const siteName = site.name ?? ''
  const siteDescription = site.description ?? ''
  // RSS <language> wants an HTTP-style tag (en-us). Derive from the site locale; default en.
  const siteLang = (site.defaultLocale ?? 'en').toLowerCase().replace('_', '-')

  // NB: SQL `<> 1` excludes NULL — filter in JS so posts without `draft:` stay published
  // (NULL-safe draft filter, same fix as C3.1a).
  const allPosts = (await queryCollection(event, 'blog')
    .order('date', 'DESC')
    .all()) as unknown as BlogPostRecord[]
  const posts = allPosts.filter((p) => p.draft !== true)

  const items = posts
    .map((post) => {
      const url = `${siteUrl}${post.path}`
      const pubDate = new Date(post.date).toUTCString()
      const author = post.author ?? siteName
      return `    <item>
      <title>${xmlEscape(post.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <pubDate>${pubDate}</pubDate>
      <dc:creator>${xmlEscape(author)}</dc:creator>
      <description>${xmlEscape(post.description ?? '')}</description>
    </item>`
    })
    .join('\n')

  const lastBuild = posts.length > 0
    ? new Date(posts[0]!.date).toUTCString()
    : new Date().toUTCString()

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
     xmlns:atom="http://www.w3.org/2005/Atom"
     xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>${xmlEscape(siteName)} — Blog</title>
    <link>${siteUrl}/blog</link>
    <atom:link href="${siteUrl}/blog/rss.xml" rel="self" type="application/rss+xml" />
    <description>${xmlEscape(siteDescription)}</description>
    <language>${siteLang}</language>
    <lastBuildDate>${lastBuild}</lastBuildDate>
${items}
  </channel>
</rss>
`

  setResponseHeader(event, 'content-type', 'application/xml; charset=utf-8')
  return xml
})
