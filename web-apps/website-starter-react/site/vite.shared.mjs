import { readSettings } from './scripts/lib/env.mjs'

/** Values written into the code when it is built. */
export function buildValues() {
  const settings = readSettings()
  return {
    __SITE_URL__: JSON.stringify(settings.siteUrl),
    __TURNSTILE_SITE_KEY__: JSON.stringify(settings.turnstileSiteKey),
  }
}
