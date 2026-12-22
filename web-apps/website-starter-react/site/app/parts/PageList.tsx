// Cards for the pages under an address, taken from the files in content/.
import { pages } from '../content'
import { A } from './A'

export function PageList({ under }: { under: string }) {
  const items = pages
    .filter((p) => p.route.startsWith(under) && p.route !== under && !p.meta.noindex)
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
