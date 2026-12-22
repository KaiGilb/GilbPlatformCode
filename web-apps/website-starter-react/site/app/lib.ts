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
