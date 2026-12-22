// Cards for the pages under an address, taken from the files in content/.
import { inLanguage } from '../../scripts/lib/model.mjs'
import { type PlainPage, pages } from '../content'
import { mainLang, useLang } from '../words'
import { A } from './A'

export function PageList({ under }: { under: string }) {
  // In another language the same address is taken in that language: /shop/ is /nb/shop/.
  const start = inLanguage(under, useLang(), mainLang)
  const items = pages
    .filter((p): p is PlainPage => p.kind === 'page' && p.route.startsWith(start) && p.route !== start && !p.meta.noindex)
    .sort((a, b) => (a.meta.order ?? 99) - (b.meta.order ?? 99) || a.route.localeCompare(b.route))
  return (
    <ul className="page-list">
      {items.map((p) => (
        <li key={p.route}>
          <A href={p.route}>{p.meta.title}</A>
          <p>{p.meta.description}</p>
        </li>
      ))}
    </ul>
  )
}
