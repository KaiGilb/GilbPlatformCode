/** Adds the closing slash to an address inside the site. The host answers /about with a redirect to /about/. */
export function withSlash(href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  const [, path = '', rest = ''] = /^([^?#]*)(.*)$/.exec(href) ?? []
  const last = path.slice(path.lastIndexOf('/') + 1)
  return path.endsWith('/') || last.includes('.') ? href : `${path}/${rest}`
}

/** A date as the page's language writes it. */
export function formatDate(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date.slice(0, 10)}T00:00:00Z`))
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/**
 * The tab icon of a site with no logo: the first letter of its name on the brand color, as a data:
 * address (the content security policy allows it for pictures). primaryFg on primary is a pair every
 * build checks for contrast.
 */
export function letterIcon(siteName: string, color: { primary: string; primaryFg: string }): string {
  const name = siteName.normalize('NFC').trim()
  const first = /[\p{L}\p{N}]/u.exec(name)?.[0] ?? Array.from(name)[0] ?? '?'
  const letter = Array.from(first.toUpperCase())[0]!.replace(/[&<>"']/g, (c) => entities[c]!)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${color.primary}"/><text x="32" y="32" dy=".35em" text-anchor="middle" font-family="system-ui,sans-serif" font-size="40" font-weight="700" fill="${color.primaryFg}">${letter}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
