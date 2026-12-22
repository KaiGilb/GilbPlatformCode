import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import tokens from '../../design-tokens.json'
import { contact, menu } from '../../site.config'
import { withSlash } from '../lib'
import { A } from './A'

const brand = tokens.brand.identity

function MenuLinks() {
  const { pathname } = useLocation()
  const here = pathname.replace(/\/*$/, '/')
  return (
    <ul>
      {menu.map((item) => {
        const to = withSlash(item.to)
        const current = to === here ? 'page' : to !== '/' && here.startsWith(to) ? 'true' : undefined
        return (
          <li key={item.to}>
            <A href={to} aria-current={current}>{item.label}</A>
          </li>
        )
      })}
    </ul>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="border-b border-brand-muted/20">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4">
          <A href="/" className="flex min-h-11 items-center gap-2 font-semibold no-underline">
            {brand.logo ? <img src={brand.logo} alt="" width={32} height={32} /> : null}
            <span>{brand.siteName}</span>
          </A>
          <nav className="menu-wide hidden md:block" aria-label="Main">
            <MenuLinks />
          </nav>
          <details className="menu-narrow md:hidden">
            <summary>Menu</summary>
            <nav aria-label="Main">
              <MenuLinks />
            </nav>
          </details>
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
          <p>&copy; {new Date().getFullYear()} {brand.siteName}.</p>
        </div>
      </footer>
    </div>
  )
}
