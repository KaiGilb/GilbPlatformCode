// Nuxt config — the website-engine-a starter.
// Static-content engine (`nuxt generate`). Stack is LOCKED — see AGENTS.md §2.
// Increment a wires the base. b/c/d/e layer security, forms, SEO, i18n/analytics/tuning.
import tokens from './design-tokens.json'

const identity = tokens.brand.identity

// One public site address for site.url and schemaOrg.identity.url (per-client override at fork
// time, or the preview address in a preview build).
const siteUrl = process.env.NUXT_PUBLIC_SITE_URL || 'https://example.com'

// Locked-preview build: the preview lock (functions/_middleware.ts) must run on EVERY
// path, but Nitro's generated _routes.json excludes every prerendered page from Functions. With
// PREVIEW_LOCK_BUILD=1 we switch Nitro's default route list off (nitropack presets/cloudflare/
// utils.mjs writeCFRoutes, `defaultRoutes === false`) and write include /* with nothing excluded.
// Unset (production): nothing here changes, so production pages cost no Function invocations.
// Nuxt Studio is OFF until the person's GitHub owner and repo are written here instead of the placeholders.
// To turn it on: replace both placeholders with the real GitHub owner and repository, set the Studio
// variables from .env.example, and use the hybrid build (`npx nuxt build`) when you deploy.
const studioRepository = {
  provider: 'github',
  owner: '<github-org>', // PLACEHOLDER: the GitHub user or organisation that holds the site's repository
  repo: '<client-repo>', // PLACEHOLDER: the repository's name
  branch: 'main',
}
const isReal = (v: string) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v) // a placeholder like <github-org> does not match
const studioOn = isReal(studioRepository.owner) && isReal(studioRepository.repo)

const previewLockBuild = process.env.PREVIEW_LOCK_BUILD === '1'

export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',

  // Local dev-server port. nuxt.config owns the port; the `dev` script stays bare (`nuxt dev`, no --port flag).
  devServer: { port: 5195 },

  // SSG: prerender every route at build time (Cloudflare Pages serves the static output).
  ssr: true,
  nitro: {
    preset: 'cloudflare-pages',
    ...(previewLockBuild
      ? { cloudflare: { pages: { defaultRoutes: false, routes: { version: 1, include: ['/*'], exclude: [] } } } }
      : {}),
    prerender: {
      crawlLinks: true,
      // Seed /blog + /blog/rss.xml: neither is reachable by crawlLinks from / unless linked,
      // so they must be seeded or they 404 in the static output. Post pages (and tag pages,
      // via the tag links rendered on each post) are reached via crawlLinks from /blog.
      routes: ['/', '/blog', '/blog/rss.xml'],
    },
  },

  modules: [
    '@nuxt/content',
    '@nuxt/image',
    '@nuxtjs/tailwindcss',
    '@nuxtjs/seo',
    '@nuxtjs/i18n',
    'nuxt-delay-hydration',
    // Nuxt Studio (self-hosted click-to-edit CMS) is loaded only when `studioRepository` (top of this file) holds real
    // values (see `studioOn`): it adds about 28 MB (dist/_studio-app) to every build and warns until it is set up.
    // Editing on the live site needs the hybrid `nuxt build` (not generate): the /_studio auth/edit route runs
    // as a CF Pages Function, public pages still prerender. `npm run build` stays the static build.
    ...(studioOn ? ['nuxt-studio'] : []),
  ],

  // --- Nuxt Studio: its settings exist only when the module is loaded ---
  // Auth (one-time per site) = a GitHub OAuth App; env-var NAMES in .env.example (values go in the host's settings).
  ...(studioOn ? { studio: { repository: studioRepository } } : {}),

  // --- @nuxt/content (v3) ---
  content: {
    build: {
      markdown: {
        toc: { depth: 3, searchDepth: 3 },
      },
    },
  },

  // --- @nuxt/image: AVIF/WebP, lazy, responsive (Lighthouse LCP/CLS) ---
  image: {
    format: ['avif', 'webp'],
    quality: 80,
    // Cloudflare image resizing can be enabled per client; default static provider for the starter.
  },

  // --- @nuxtjs/seo: sitemap / robots / schema.org / OG / canonical ---
  // The `site` block feeds every sub-module (sitemap URL, robots host, canonical, OG defaults).
  site: {
    url: siteUrl, // per-client override at fork time (or NUXT_PUBLIC_SITE_URL)
    name: identity.siteName,
    description: identity.tagline,
    defaultLocale: 'en',
    // Default OG image — the branded, 8-bit, tokenized default card (OGCARD_BRANDED_01). Every
    // page's central useSocialCard() composable falls back to the ACTIVE-LOCALE card (og-card.png /
    // og-card-<code>.png); this site.image is the @nuxtjs/seo backstop for anything that doesn't.
    // Regenerate from design-tokens.json via `npm run og:default-cards`. The old blank 16-bit
    // /og-default.png is RETIRED — a fork replaces this with real brand imagery pre-launch.
    image: '/og-card.png',
  },

  // sitemap.xml generated at build from prerendered routes.
  sitemap: {
    autoLastmod: true,
  },

  // robots.txt — allow all by default; sitemap reference auto-injected. Lock down per client.
  robots: {
    allow: ['/'],
  },

  // Global schema.org identity (Organization + WebSite). Per-page types added in pages.
  schemaOrg: {
    identity: {
      type: 'Organization',
      name: identity.siteName,
      url: siteUrl,
    },
  },

  // OG images: satori-rendered defaults. Per-page override via defineOgImageComponent.
  // Disable the chromium/playwright renderer (Satori-only). Two reasons:
  //   1. OG cards are pre-generated statically by `npm run og:gen` — no runtime chromium is needed.
  //   2. Under the hybrid `nuxt build` (cf:build) the CF Pages worker bundle traces og-image's
  //      chromium path into `playwright-core` (a direct devDependency here for the hydration test),
  //      which fails the worker bundle with ENOTDIR on og-image's mock proxy. Forcing chromium:false
  //      for prerender+runtime drops that reference so the hybrid worker builds clean.
  ogImage: {
    enabled: true,
    compatibility: {
      prerender: { chromium: false },
      runtime: { chromium: false },
    },
  },

  // --- @nuxtjs/i18n: single-locale by default (English). The machinery stays; the header language
  // switcher renders only when more than one locale is listed. To turn on Norwegian, uncomment the nb
  // line below (i18n/locales/nb.json is the example translation); see AGENTS.md "Add a second language". ---
  i18n: {
    locales: [
      { code: 'en', language: 'en-US', name: 'English', file: 'en.json' },
      // { code: 'nb', language: 'nb-NO', name: 'Norsk', file: 'nb.json' },
    ],
    defaultLocale: 'en',
    strategy: 'prefix_except_default',
    langDir: 'locales',
    detectBrowserLanguage: false, // dormant by default; flip on per client
  },

  // --- Lazy/delayed hydration: critical for the ≥95 Lighthouse Goal on static content ---
  delayHydration: {
    mode: 'mount',
    debug: false,
  },

  // --- Runtime config: PostHog; keys come from env ---
  runtimeConfig: {
    public: {
      posthogKey: '', // NUXT_PUBLIC_POSTHOG_KEY
      posthogHost: 'https://eu.i.posthog.com', // NUXT_PUBLIC_POSTHOG_HOST
      turnstileSiteKey: '', // NUXT_PUBLIC_TURNSTILE_SITE_KEY
    },
  },

  css: ['~/assets/css/main.css'],

  // The header's section menu and the site's building blocks ship as .vue + .ts source (GilbPlatformCode
  // web-units/, each a packed copy in vendor/), so Nuxt compiles them for both the server and the client.
  build: {
    transpile: [
      '@kaigilb/gilbwebsitecode-section-menu',
      '@kaigilb/gilbwebsitecode-hero',
      '@kaigilb/gilbwebsitecode-feature-grid',
      '@kaigilb/gilbwebsitecode-testimonial',
      '@kaigilb/gilbwebsitecode-pricing',
      '@kaigilb/gilbwebsitecode-faq',
      '@kaigilb/gilbwebsitecode-cta-section',
      '@kaigilb/gilbwebsitecode-blog-post-card',
      '@kaigilb/gilbwebsitecode-image-gallery',
      '@kaigilb/gilbwebsitecode-newsletter-signup',
      '@kaigilb/gilbwebsitecode-contact-form',
    ],
  },

  devtools: { enabled: true },
})
