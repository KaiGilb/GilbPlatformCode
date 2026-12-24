// The head of every page comes from here.
import type { MetaDescriptor } from 'react-router'
import tokens from '../design-tokens.json'
import { shareCard } from '../site.config'
import { prefixOf } from '../scripts/lib/model.mjs'
import { type Alternate, site } from './content'
import cards from './generated/cards.json'
import { withSlash } from './lib'
import { findPicture } from './parts/pictures'
import { mainLang, words } from './words'

export interface SeoInput {
  title: string
  description: string
  /** Address of the page inside the site, such as /about/. */
  path: string
  /** The address the share card was drawn for, when it is not `path` (the 404 page). */
  route?: string
  /** The page's language. The main one when left out. */
  lang?: string
  /** This page in each language that has it, itself included. */
  alternates?: Alternate[]
  /** A picture name from pictures/, or a file in public/ that starts with /. */
  image?: string
  imageAlt?: string
  noindex?: boolean
  /** A post: its dates, author and tags. */
  article?: { published: string; modified: string; author?: string; tags: string[] }
  /** The trail after the home page. Made from the address when left out. */
  crumbs?: { name: string; path: string }[]
  /** A post's neighbours: the older and the newer one. */
  prev?: string
  next?: string
  /** Replaces the default structured data. */
  jsonLd?: object | object[]
}

interface Card {
  url: string
  width: number
  height: number
  type: string
  alt: string
}

const brand = tokens.brand.identity
const absolute = (path: string) => new URL(path, __SITE_URL__).href
// site is null when share pictures are off (shareCard.off).
const drawn = cards as unknown as { site: Card | null; routes: Record<string, Card> }

/** The page's share picture: none when the site has turned them off. */
function shareImage(input: SeoInput): { url: string; width?: number; height?: number; type: string; alt: string } | undefined {
  if (shareCard.off) return undefined
  const { image, imageAlt: alt } = input
  if (!image) {
    const card = drawn.routes[input.route ?? input.path] ?? drawn.site!
    return { ...card, url: absolute(card.url), alt: card.alt }
  }
  if (image.startsWith('/')) {
    const type = /\.png$/i.test(image) ? 'image/png' : 'image/jpeg'
    return { url: absolute(image), type, alt: alt ?? brand.siteName }
  }
  const picture = findPicture(image)
  return {
    url: absolute(picture.fallback.url),
    width: picture.fallback.width,
    height: picture.fallback.height,
    type: 'image/jpeg',
    alt: alt ?? brand.siteName,
  }
}

function structuredData(input: SeoInput, url: string, lang: string, image?: string): object[] {
  const home = absolute(prefixOf(lang, mainLang))
  const inLanguage = lang
  if (input.path === prefixOf(lang, mainLang)) {
    return [
      { '@context': 'https://schema.org', '@type': 'Organization', name: brand.siteName, url: absolute('/'), logo: brand.logo || drawn.site ? absolute(brand.logo || drawn.site!.url) : undefined },
      { '@context': 'https://schema.org', '@type': 'WebSite', name: brand.siteName, url: home, inLanguage },
    ]
  }
  const segments = input.path.split('/').filter(Boolean).slice(lang === mainLang ? 0 : 1)
  const trail =
    input.crumbs?.map((c) => ({ name: c.name, item: absolute(c.path) })) ??
    segments.map((segment, i) => ({
      name: i === segments.length - 1 ? input.title : segment[0]!.toUpperCase() + segment.slice(1).replaceAll('-', ' '),
      item: absolute(`${prefixOf(lang, mainLang)}${segments.slice(0, i + 1).join('/')}/`),
    }))
  const page = input.article
    ? {
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: input.title,
        description: input.description,
        datePublished: input.article.published,
        dateModified: input.article.modified,
        author: input.article.author ? { '@type': 'Person', name: input.article.author } : { '@type': 'Organization', name: brand.siteName },
        publisher: { '@type': 'Organization', name: brand.siteName },
        image,
        url,
        mainEntityOfPage: url,
        inLanguage,
      }
    : { '@context': 'https://schema.org', '@type': 'WebPage', name: input.title, description: input.description, url, inLanguage }
  return [
    page,
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [{ name: words[lang]!.home, item: home }, ...trail].map((c, i) => ({ '@type': 'ListItem', position: i + 1, ...c })),
    },
  ]
}

export function seo(input: SeoInput): MetaDescriptor[] {
  const lang = input.lang ?? mainLang
  const url = absolute(withSlash(input.path))
  const title = input.path === prefixOf(lang, mainLang) ? input.title : `${input.title} | ${brand.siteName}`
  const image = shareImage(input)
  const data = input.jsonLd ? [input.jsonLd].flat() : structuredData(input, url, lang, image?.url)
  const alternates = input.noindex ? [] : (input.alternates ?? [])
  const unmarked = alternates.find((a) => a.lang === mainLang) ?? alternates[0]
  return [
    { title },
    { name: 'description', content: input.description },
    ...(input.noindex ? [{ name: 'robots', content: 'noindex' }] : []),
    { tagName: 'link', rel: 'canonical', href: url },
    ...(input.prev ? [{ tagName: 'link', rel: 'prev', href: absolute(input.prev) }] : []),
    ...(input.next ? [{ tagName: 'link', rel: 'next', href: absolute(input.next) }] : []),
    ...alternates.map((a) => ({ tagName: 'link', rel: 'alternate', hrefLang: a.lang, href: absolute(a.route) })),
    ...(unmarked ? [{ tagName: 'link', rel: 'alternate', hrefLang: 'x-default', href: absolute(unmarked.route) }] : []),
    ...(site.posts[lang]?.length
      ? [{ tagName: 'link', rel: 'alternate', type: 'application/rss+xml', title: `${brand.siteName}: ${words[lang]!.blog.title}`, href: `${prefixOf(lang, mainLang)}blog/rss.xml` }]
      : []),
    { property: 'og:title', content: title },
    { property: 'og:description', content: input.description },
    { property: 'og:url', content: url },
    { property: 'og:type', content: input.article ? 'article' : 'website' },
    { property: 'og:site_name', content: brand.siteName },
    { property: 'og:locale', content: words[lang]!.ogLocale },
    ...alternates.filter((a) => a.lang !== lang).map((a) => ({ property: 'og:locale:alternate', content: words[a.lang]!.ogLocale })),
    ...(image
      ? [
          { property: 'og:image', content: image.url },
          ...(image.width ? [{ property: 'og:image:width', content: String(image.width) }] : []),
          ...(image.height ? [{ property: 'og:image:height', content: String(image.height) }] : []),
          { property: 'og:image:type', content: image.type },
          { property: 'og:image:alt', content: image.alt },
        ]
      : []),
    ...(input.article
      ? [
          { property: 'article:published_time', content: input.article.published },
          { property: 'article:modified_time', content: input.article.modified },
          { name: 'author', content: input.article.author ?? brand.siteName },
          ...input.article.tags.map((tag) => ({ property: 'article:tag', content: tag })),
        ]
      : []),
    { name: 'twitter:card', content: image ? 'summary_large_image' : 'summary' },
    ...(image ? [{ name: 'twitter:image', content: image.url }] : []),
    ...data.map((d) => ({ 'script:ld+json': d as Record<string, never> })),
  ]
}
