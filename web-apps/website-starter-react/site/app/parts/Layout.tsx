import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import tokens from '../../design-tokens.json'
import { contact } from '../../site.config'
import { fill, inLanguage, prefixOf } from '../../scripts/lib/model.mjs'
import { findPage, site } from '../content'
import { withSlash } from '../lib'
import { mainLang, useLang, useWords, words } from '../words'
import { A } from './A'

const brand = tokens.brand.identity

function MenuLinks() {
  const { pathname } = useLocation()
  const lang = useLang()
  const { menu } = useWords()
  const here = pathname.replace(/\/*$/, '/')
  const home = prefixOf(lang, mainLang)
  // A blog with no posts has no page, so no link to it either.
  const items = menu.filter((item) => withSlash(item.to) !== '/blog/' || site.posts[lang]!.length > 0)
  return (
    <ul>
      {items.map((item) => {
        const to = withSlash(inLanguage(item.to, lang, mainLang))
        const current = to === here ? 'page' : to !== home && here.startsWith(to) ? 'true' : undefined
        return (
          <li key={item.to}>
            <A href={to} aria-current={current}>{item.label}</A>
          </li>
        )
      })}
    </ul>
  )
}

/** Plain links to this page in the other languages, else to their home page. */
function Languages() {
  const { pathname } = useLocation()
  const lang = useLang()
  const { languages } = useWords()
  const page = findPage(pathname)
  if (site.locales.length < 2) return null
  return (
    <nav aria-label={languages}>
      <ul className="lang-switch">
        {site.locales.filter((other) => other !== lang).map((other) => {
          const to = page?.alternates.find((a) => a.lang === other)?.route ?? prefixOf(other, mainLang)
          return (
            <li key={other}>
              <a href={to} hrefLang={other} lang={other}>{words[other]!.name}</a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  const lang = useLang()
  const text = useWords()
  return (
    <div className="flex min-h-screen flex-col">
      <a className="skip-link" href="#main">{text.skip}</a>
      <header className="border-b border-brand-muted/20">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4">
          <A href={prefixOf(lang, mainLang)} className="flex min-h-11 items-center gap-2 font-semibold no-underline">
            {brand.logo ? <img src={brand.logo} alt="" width={32} height={32} /> : null}
            <span>{brand.siteName}</span>
          </A>
          <div className="flex items-center gap-4">
            <nav className="menu-wide hidden md:block" aria-label={text.menuLabel}>
              <MenuLinks />
            </nav>
            <Languages />
            <details className="menu-narrow md:hidden">
              <summary>{text.menuButton}</summary>
              <nav aria-label={text.menuLabel}>
                <MenuLinks />
              </nav>
            </details>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1">{children}</main>
      <footer className="mt-16 border-t border-brand-muted/20">
        <div className="mx-auto max-w-6xl px-4 py-8 text-sm text-brand-muted">
          {contact.email || contact.phone ? (
            <ul>
              {contact.email ? (
                <li><a className="inline-flex min-h-11 items-center" href={`mailto:${contact.email}`}>{contact.email}</a></li>
              ) : null}
              {contact.phone ? (
                <li><a className="inline-flex min-h-11 items-center" href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}>{contact.phone}</a></li>
              ) : null}
            </ul>
          ) : null}
          {site.posts[lang]!.length > 0 ? (
            <p><a className="inline-flex min-h-11 items-center underline" href={`${prefixOf(lang, mainLang)}blog/rss.xml`}>{text.blog.feed}</a></p>
          ) : null}
          <p>{fill(text.copyright, { year: new Date().getFullYear(), siteName: brand.siteName })}</p>
        </div>
      </footer>
    </div>
  )
}
