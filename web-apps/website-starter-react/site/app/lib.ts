/** Adds the closing slash to an address inside the site. The host answers /about with a redirect to /about/. */
export function withSlash(href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  const [, path = '', rest = ''] = /^([^?#]*)(.*)$/.exec(href) ?? []
  const last = path.slice(path.lastIndexOf('/') + 1)
  return path.endsWith('/') || last.includes('.') ? href : `${path}/${rest}`
}
