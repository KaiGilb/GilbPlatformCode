// The icon of a site with no logo: /icon.svg, the first letter of its name on the brand color. A file at
// a fixed address, so that search engines can fetch it. An owner's public/icon.svg is used instead.
// Nothing is written into public/: the build writes it to dist/, `npm run dev` answers with it.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readTokens } from './env.mjs'

export const ICON = '/icon.svg'

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/**
 * primaryFg on primary is a pair every build checks for contrast.
 * @param {string} siteName @param {{ primary: string, primaryFg: string }} color
 */
export function letterIcon(siteName, color) {
  const name = siteName.normalize('NFC').trim()
  const first = /[\p{L}\p{N}]/u.exec(name)?.[0] ?? Array.from(name)[0] ?? '?'
  const letter = Array.from(first.toUpperCase())[0].replace(/[&<>"']/g, (c) => entities[c])
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${color.primary}"/><text x="32" y="32" dy=".35em" text-anchor="middle" font-family="system-ui,sans-serif" font-size="40" font-weight="700" fill="${color.primaryFg}">${letter}</text></svg>\n`
}

/** The icon to make for this site: none when it has a logo or a public/icon.svg of its own. */
export function generatedIcon(root) {
  const { brand } = readTokens(root)
  if (brand.identity.logo || existsSync(join(root, 'public', ICON))) return undefined
  return letterIcon(brand.identity.siteName, brand.color)
}

/** `npm run dev` has no dist/: it answers /icon.svg itself. */
export function iconPlugin() {
  return {
    name: 'site-icon',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const icon = request.url?.split('?')[0] === ICON ? generatedIcon(server.config.root) : undefined
        if (!icon) return next()
        response.setHeader('content-type', 'image/svg+xml')
        response.setHeader('cache-control', 'no-cache')
        response.end(icon)
      })
    },
  }
}
