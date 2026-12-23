// G7 "made yours": a site meant to be published (its address is not the placeholder) must not still
// carry the starter's own logo, share picture, sample pictures, sample texts or name.
// With the placeholder address the same findings are warnings.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { PLACEHOLDER_URL, readTokens } from '../lib/env.mjs'

export const readStarter = () => JSON.parse(readFileSync(new URL('./starter-hashes.json', import.meta.url), 'utf8'))

/** A text file gives the same hash with Windows line ends. */
export function hashFile(path) {
  let data = readFileSync(path)
  if (/\.(mdx?|svg)$/i.test(path)) data = data.toString('utf8').replace(/\r\n/g, '\n')
  return createHash('sha256').update(data).digest('hex')
}

export function madeYours(root, { siteUrl, starter = readStarter() }) {
  const findings = []
  const starters = new Map(Object.entries(starter.files).map(([file, hash]) => [hash, file]))
  for (const folder of ['public', 'pictures', 'content']) {
    if (!existsSync(join(root, folder))) continue
    for (const name of readdirSync(join(root, folder), { recursive: true }).map(String).sort()) {
      const file = `${folder}/${name.replaceAll('\\', '/')}`
      if (file.startsWith('public/_img/') || !statSync(join(root, file)).isFile()) continue
      const found = starters.get(hashFile(join(root, file)))
      if (found) findings.push(`${file} breaks G7: it is still the starter's own ${found}.`)
    }
  }
  const { brand } = readTokens(root)
  if ([brand.name, brand.identity.siteName].includes(starter.brandName)) {
    findings.push(`design-tokens.json breaks G7: the brand name is still "${starter.brandName}".`)
  }
  return siteUrl === PLACEHOLDER_URL ? { problems: [], warnings: findings } : { problems: findings, warnings: [] }
}
