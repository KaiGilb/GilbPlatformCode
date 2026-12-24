// The header of every page: the logo, the other languages and the section menu. The menu is a
// native <details> until its script runs, so it works without one.
import { LanguageSwitcher } from '@kaigilb/gilbwebsitecode-react-language-switcher'
import { SectionMenu } from '@kaigilb/gilbwebsitecode-react-section-menu'
import { useLocation } from 'react-router'
import tokens from '../../design-tokens.json'
import { headerCta, menuButton } from '../../site.config'
import { buildMenu, fill, menuPath, prefixOf } from '../../scripts/lib/model.mjs'
import { findPage, site } from '../content'
import { withSlash } from '../lib'
import '../styles/blocks/header.css'
import { mainLang, useLang, useWords, words } from '../words'
import { A } from './A'

const brand = tokens.brand.identity

/** Plain links to this page in the other languages, else to their home page; a list for three or more. */
function Languages() {
  const { pathname } = useLocation()
  const lang = useLang()
  const text = useWords()
  const page = findPage(pathname)
  if (site.locales.length < 2) return null
  const address = (code: string) => page?.alternates.find((a) => a.lang === code)?.route ?? prefixOf(code, mainLang)
  if (site.locales.length > 2) {
    return (
      <LanguageSwitcher
        languages={site.locales.map((code) => ({ code, name: words[code]!.name }))}
        current={lang}
        hrefFor={address}
        buttonLabel={text.languages}
        listLabel={text.languages}
      />
    )
  }
  return (
    <nav aria-label={text.languages}>
      <ul className="lang-switch">
        {site.locales.filter((other) => other !== lang).map((other) => (
          <li key={other}>
            <a href={address(other)} hrefLang={other} lang={other}>{words[other]!.name}</a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** The menu's data for the page's language. */
export function useMenu() {
  const lang = useLang()
  const text = useWords()
  return buildMenu({ items: text.menu, cta: text.menuCta, lang, main: mainLang, pages: site.pages, hasPosts: site.posts[lang]!.length > 0 })
}

function Action() {
  const { pathname } = useLocation()
  const { cta } = useMenu()
  if (!headerCta || !cta || cta.to === withSlash(pathname)) return null
  return cta.to
    ? <A href={cta.to} className="button site-cta">{cta.label}</A>
    : <a href={cta.href} className="button site-cta">{cta.label}</a>
}

function Menu() {
  const { pathname } = useLocation()
  const lang = useLang()
  const { sectionMenu: labels } = useWords()
  const menu = useMenu()
  return (
    <SectionMenu
      menu={menu}
      triggerText={menuButton}
      currentPath={menuPath(menu, withSlash(pathname), prefixOf(lang, mainLang))}
      labels={{
        ...labels,
        trigger: (label: string) => fill(labels.trigger, { label }),
        inSection: (label: string) => fill(labels.inSection, { label }),
        previewHint: (label: string) => fill(labels.previewHint, { label }),
      }}
    />
  )
}

export function Header() {
  const lang = useLang()
  return (
    <header className="site-header">
      <div className="site-header-row mx-auto max-w-6xl px-4">
        <A href={prefixOf(lang, mainLang)} className="site-name">
          {brand.logo ? <img src={brand.logo} alt="" width={32} height={32} /> : null}
          <span>{brand.siteName}</span>
        </A>
        <div className="site-controls">
          <Languages />
          <Action />
          <Menu />
        </div>
      </div>
    </header>
  )
}
