// The list of pages, computed from the files in content/. One file is one page.
//   content/index.mdx            -> /
//   content/about.md             -> /about/
//   content/services/index.mdx   -> /services/
//   content/404.md               -> /404/   (written as 404.html)
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { routeOfFile } from './route-of-file.mjs'

export { routeOfFile }

export function listPages(contentDir) {
  const files = readdirSync(contentDir, { recursive: true })
    .map(String)
    .filter((f) => /\.mdx?$/.test(f) && !f.split(/[\\/]/).some((part) => part.startsWith('_')))
    .sort()
  const seen = new Map()
  for (const file of files) {
    const route = routeOfFile(file)
    if (seen.has(route)) {
      throw new Error(`Two files make the page ${route}: content/${seen.get(route)} and content/${file}.`)
    }
    seen.set(route, file)
  }
  return [...seen].map(([route, file]) => ({ route, file: join('content', file) }))
}
