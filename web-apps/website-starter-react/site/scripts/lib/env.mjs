// Build settings read from the environment (and from .env when present; the environment wins).
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const PLACEHOLDER_URL = 'https://example.com'

export function readTokens(root) {
  return JSON.parse(readFileSync(join(root, 'design-tokens.json'), 'utf8'))
}

export function readSettings(root = process.cwd()) {
  const envFile = join(root, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  const raw = process.env.SITE_URL || readTokens(root).brand.identity.siteUrl || PLACEHOLDER_URL
  const url = new URL(raw)
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`SITE_URL must be only an address like https://www.site.test, not "${raw}".`)
  }
  return {
    siteUrl: url.origin,
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '',
    previewLock: process.env.PREVIEW_LOCK_BUILD === '1',
  }
}
