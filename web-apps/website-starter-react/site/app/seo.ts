// The head of every page comes from here.
import type { MetaDescriptor } from 'react-router'
import tokens from '../design-tokens.json'
import { locale, shareCard } from '../site.config'
import { withSlash } from './lib'
import { findPicture } from './parts/pictures'

export interface SeoInput {
  title: string
  description: string
  /** Address of the page inside the site, such as /about/. */
  path: string
  /** A picture name from pictures/, or a file in public/ that starts with /. */
  image?: string
  imageAlt?: string
  noindex?: boolean
  /** Replaces the default structured data. */
  jsonLd?: object | object[]
}

const brand = tokens.brand.identity
const absolute = (path: string) => new URL(path, __SITE_URL__).href

function shareImage(image: string | undefined, alt: string | undefined) {
  if (!image) return { ...shareCard, url: absolute(shareCard.path), alt: shareCard.alt }
  if (image.startsWith('/')) {
    const type = /\.png$/i.test(image) ? 'image/png' : 'image/jpeg'
    return { url: absolute(image), width: undefined, height: undefined, type, alt: alt ?? brand.siteName }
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

function structuredData(input: SeoInput, url: string): object[] {
  const home = absolute('/')
  if (input.path === '/') {
    return [
      { '@context': 'https://schema.org', '@type': 'Organization', name: brand.siteName, url: home, logo: absolute(brand.logo || shareCard.path) },
      { '@context': 'https://schema.org', '@type': 'WebSite', name: brand.siteName, url: home },
    ]
  }
  const segments = input.path.split('/').filter(Boolean)
  const crumbs = [
    { name: 'Home', item: home },
    ...segments.map((segment, i) => ({
      name: i === segments.length - 1 ? input.title : segment[0]!.toUpperCase() + segment.slice(1).replaceAll('-', ' '),
      item: absolute(`/${segments.slice(0, i + 1).join('/')}/`),
    })),
  ]
  return [
    { '@context': 'https://schema.org', '@type': 'WebPage', name: input.title, description: input.description, url },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, ...c })),
    },
  ]
}

export function seo(input: SeoInput): MetaDescriptor[] {
  const url = absolute(withSlash(input.path))
  const title = input.path === '/' ? input.title : `${input.title} | ${brand.siteName}`
  const image = shareImage(input.image, input.imageAlt)
  const data = input.jsonLd ? [input.jsonLd].flat() : structuredData(input, url)
  return [
    { title },
    { name: 'description', content: input.description },
    ...(input.noindex ? [{ name: 'robots', content: 'noindex' }] : []),
    { tagName: 'link', rel: 'canonical', href: url },
    { property: 'og:title', content: title },
    { property: 'og:description', content: input.description },
    { property: 'og:url', content: url },
    { property: 'og:type', content: 'website' },
    { property: 'og:site_name', content: brand.siteName },
    { property: 'og:locale', content: locale.og },
    { property: 'og:image', content: image.url },
    ...(image.width ? [{ property: 'og:image:width', content: String(image.width) }] : []),
    ...(image.height ? [{ property: 'og:image:height', content: String(image.height) }] : []),
    { property: 'og:image:type', content: image.type },
    { property: 'og:image:alt', content: image.alt },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:image', content: image.url },
    ...data.map((d) => ({ 'script:ld+json': d as Record<string, never> })),
  ]
}
