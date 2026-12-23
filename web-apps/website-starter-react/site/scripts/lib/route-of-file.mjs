/** content/about.md -> /about/, content/services/index.mdx -> /services/ */
export function routeOfFile(relativeFile) {
  const stem = relativeFile.replaceAll('\\', '/').replace(/\.mdx?$/, '')
  const path = stem.replace(/(^|\/)index$/, '')
  return path ? `/${path}/` : '/'
}
