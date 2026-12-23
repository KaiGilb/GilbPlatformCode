import type { Config } from '@react-router/dev/config'
import { loadSite } from './scripts/lib/load.mjs'
import { locales } from './site.config'

// No server program: every page is written as a finished HTML file when the site is built.
export default {
  ssr: false,
  // Said out loud so the build does not warn about them.
  future: { v8_middleware: false, v8_splitRouteModules: false, v8_viteEnvironmentApi: false, v8_passThroughRequests: false, v8_trailingSlashAwareDataRequests: false },
  // Without the closing slash here: React Router only matches them so. The files are about/index.html.
  prerender: () => loadSite('.', { locales }).pages.map((p: { route: string }) => p.route.replace(/(.)\/$/, '$1')),
} satisfies Config
