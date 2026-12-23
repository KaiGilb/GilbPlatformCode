// The RSS 2.0 feed of each language's blog, made from the built pages, so it lists exactly the
// published posts.
import { parse } from 'node-html-parser'

export const escapeXml = (value) =>
  String(value)
    // Characters XML does not allow at all.
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

/** What a built page says about itself. */
export function readHead(html) {
  const head = parse(html).querySelector('head')
  const meta = (selector) => head?.querySelector(selector)?.getAttribute('content')
  return {
    lang: parse(html).querySelector('html')?.getAttribute('lang') ?? '',
    canonical: head?.querySelector('link[rel=canonical]')?.getAttribute('href') ?? '',
    description: meta('meta[name=description]') ?? '',
    title: meta('meta[property="og:title"]') ?? '',
    noindex: /noindex/i.test(meta('meta[name=robots]') ?? ''),
    type: meta('meta[property="og:type"]') ?? '',
    published: meta('meta[property="article:published_time"]'),
    modified: meta('meta[property="article:modified_time"]'),
    author: meta('meta[name=author]'),
    tags: head?.querySelectorAll('meta[property="article:tag"]').map((m) => m.getAttribute('content')) ?? [],
    alternates: head?.querySelectorAll('link[rel=alternate][hreflang]').map((l) => ({ lang: l.getAttribute('hreflang'), href: l.getAttribute('href') })) ?? [],
  }
}

export function feedXml({ channel, address, items }) {
  const item = (post) => `    <item>
      <title>${escapeXml(post.heading)}</title>
      <link>${escapeXml(post.canonical)}</link>
      <guid isPermaLink="true">${escapeXml(post.canonical)}</guid>
      <pubDate>${new Date(post.published).toUTCString()}</pubDate>
      <dc:creator>${escapeXml(post.author ?? '')}</dc:creator>
${post.tags.map((tag) => `      <category>${escapeXml(tag)}</category>\n`).join('')}      <description>${escapeXml(post.description)}</description>
    </item>`
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>${escapeXml(channel.title)}</title>
    <link>${escapeXml(channel.canonical)}</link>
    <atom:link href="${escapeXml(address)}" rel="self" type="application/rss+xml"/>
    <description>${escapeXml(channel.description)}</description>
    <language>${escapeXml(channel.lang)}</language>
${items.map(item).join('\n')}
  </channel>
</rss>
`
}
