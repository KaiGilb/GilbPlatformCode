// The footer of every page: the SiteFooter part, filled from site.config.ts and words/<code>.json.
// A component exported as Footer from app/sections/ takes its place and gets the same props.
import { SiteFooter, type SiteFooterProps } from '@kaigilb/gilbwebsitecode-react-site-footer'
import type { ComponentType } from 'react'
import tokens from '../../design-tokens.json'
import { contact } from '../../site.config'
import { inLanguage, prefixOf } from '../../scripts/lib/model.mjs'
import { site } from '../content'
import { mainLang, useLang, useWords, type Words } from '../words'
import { PartLink } from './blocks'
import { useMenu } from './Header'
import { sections } from './sections'

const brand = tokens.brand.identity

type Link = { label: string; to?: string; href?: string }

function useFooter(): SiteFooterProps {
  const lang = useLang()
  // A words file without a `footer` entry gets the part's own words.
  const { footer: text = {} as Words['footer'], blog } = useWords()
  const menu = useMenu()
  const own = (list: Link[]) => list.map((link) => (link.href ? { label: link.label, href: link.href, external: true } : { label: link.label, href: inLanguage(link.to!, lang, mainLang) }))
  const links = text.links ? own(text.links) : menu.sections.map((section: { label: string; to: string }) => ({ label: section.label, href: section.to }))
  const feed = site.posts[lang]!.length > 0 ? [{ label: blog.feed, href: `${prefixOf(lang, mainLang)}blog/rss.xml`, external: true }] : []
  return {
    brandName: brand.siteName,
    tagline: text.tagline ?? (lang === mainLang ? brand.tagline : ''),
    links: [...links, ...feed],
    navLabel: text.navLabel,
    legal: own(text.legal ?? []),
    legalLabel: text.legalLabel,
    contact: { email: contact.email || undefined, phone: contact.phone || undefined },
    contactHeading: text.contact,
    maxWidth: '72rem',
    linkComponent: PartLink,
  }
}

export function Footer() {
  const Own = sections.Footer as ComponentType<SiteFooterProps> | undefined
  const props = useFooter()
  return Own ? <Own {...props} /> : <SiteFooter {...props} />
}
