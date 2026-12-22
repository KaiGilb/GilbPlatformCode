import type { ReactNode } from 'react'
import tokens from '../../design-tokens.json'
import { contact } from '../../site.config'
import { fill, prefixOf } from '../../scripts/lib/model.mjs'
import { site } from '../content'
import { mainLang, useLang, useWords } from '../words'
import { Header } from './Header'

const brand = tokens.brand.identity

export function Layout({ children }: { children: ReactNode }) {
  const lang = useLang()
  const text = useWords()
  return (
    <div className="flex min-h-screen flex-col">
      <a className="skip-link" href="#main">{text.skip}</a>
      <Header />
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
