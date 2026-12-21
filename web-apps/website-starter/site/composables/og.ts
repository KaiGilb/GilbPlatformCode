// Central Open Graph / Twitter social-card meta (OGCARD_META_01 / OGCARD_LOCALE_01).
//
// One place so every page emits a robust, mirror-matched card instead of hand-inlining
// `ogImage` per page (which silently drops twitter:image + the robustness meta). The composable:
//   - og:image (ABSOLUTE https://, resolved against the site origin)
//   - twitter:image mirrors the SAME absolute URL. @nuxtjs/seo absolutizes og:image but does
//     NOT emit/absolutize twitter:image — a relative twitter:image silently fails in scrapers,
//     so this composable owns and absolutizes BOTH.
//   - og:image:width / og:image:height / og:image:type  (inferred from the file extension:
//     1200x630 image/png for cards, 1600x893 image/jpeg for JPG heroes)
//   - og:image:alt / twitter:image:alt  (per-page override, else the branded default card's alt)
//   - twitter:card = summary_large_image
//   - og:locale:alternate  (each locale advertises the OTHER locales). @nuxtjs/seo already emits
//     og:locale from i18n, so this composable adds ONLY the alternates — never a second og:locale.
//
// Locale-aware default (OGCARD_LOCALE_01): a page with no per-page image — or a legacy
// '/og-default.png' / any '/og-card*.png' sentinel value in frontmatter — falls back to the
// BRANDED default card for the ACTIVE locale (public/og-card.png, public/og-card-<code>.png),
// built by scripts/og-gen/build-default-cards.ts from design-tokens.json. The old unbranded
// /og-default.png is retired as a shipping filename (Facebook rendered it blank); the fresh
// og-card*.png names make scrapers refetch instead of serving a cached blank.
import type { ComputedRef, MaybeRefOrGetter } from 'vue'

// ─── Locale → default card + og:locale map ────────────────────────────────────
// Mirrors nuxt.config `i18n.locales` (first entry = default locale, ships as og-card.png;
// each other locale ships as og-card-<code>.png). KEEP IN SYNC when adding/removing a locale,
// and regenerate the matching card with `npm run og:default-cards`. Only `locale.value` (a string)
// is read from useI18n — no dependency on the i18n `locales`/`defaultLocale` object shape.
interface OgLocale {
  code: string // i18n locale code (useI18n().locale.value)
  ogLocale: string // og:locale form, e.g. 'en_US'
  card: string // public/ path to the branded default card for this locale
}
const OG_LOCALES: readonly OgLocale[] = [
  { code: 'en', ogLocale: 'en_US', card: '/og-card.png' },
  { code: 'nb', ogLocale: 'nb_NO', card: '/og-card-nb.png' },
]
const DEFAULT_OG_LOCALE = OG_LOCALES[0]

// Values that mean "no per-page opinion" → resolve to the branded locale default card.
// Includes the retired unbranded placeholder + any og-card*.png so old/seeded frontmatter
// upgrades to the locale-correct card automatically.
const OG_SENTINEL_RE = /^\/og-(default|card(?:-[a-z-]+)?)\.png$/i
function isSentinel(v: string | undefined | null): boolean {
  return !v || OG_SENTINEL_RE.test(v)
}

function localeEntry(code: string | undefined): OgLocale {
  return OG_LOCALES.find((l) => l.code === code) ?? DEFAULT_OG_LOCALE
}

// Card dimensions inferred from the extension: JPG heroes are 1600x893; every PNG card
// (default cards + per-post /og/<slug>.png) is 1200x630. `type` is the literal union
// useSeoMeta's ogImageType expects (not a bare string).
function dimsFor(src: string): { width: number; height: number; type: 'image/png' | 'image/jpeg' } {
  if (/\.jpe?g(?:$|[?#])/i.test(src)) return { width: 1600, height: 893, type: 'image/jpeg' }
  return { width: 1200, height: 630, type: 'image/png' }
}

function toAbsolute(src: string, base: string): string {
  if (/^https?:\/\//i.test(src)) return src
  return `${(base || '').replace(/\/$/, '')}/${src.replace(/^\//, '')}`
}

/** The branded default card + alt for a locale. Alt is tokenized from design-tokens.json. */
function defaultCard(code: string, brand: { siteName?: string; tagline?: string; taglineByLocale?: Record<string, string> }) {
  const entry = localeEntry(code)
  const name = brand?.siteName ?? 'Website'
  const tagline = brand?.taglineByLocale?.[code] ?? brand?.tagline ?? ''
  const alt = tagline ? `${name} — ${tagline}` : name
  return { src: entry.card, alt }
}

/**
 * Emit the full OG/Twitter image meta set for a page and return the resolved ABSOLUTE image URL
 * (so callers such as Article schema can reuse the exact same URL).
 *
 * @param explicit    the page's own image (frontmatter/computed). Empty, '/og-default.png', or
 *                    any '/og-card*.png' sentinel → the branded default card for the active locale.
 * @param altOverride alt text for a per-page image (e.g. a blog post title). Omitted → the
 *                    default card's tokenized alt.
 */
export function useSocialCard(
  explicit?: MaybeRefOrGetter<string | undefined | null>,
  altOverride?: MaybeRefOrGetter<string | undefined | null>,
): ComputedRef<string> {
  const site = useSiteConfig()
  const { locale } = useI18n()
  const { brand } = useAppConfig()

  const dflt = computed(() => defaultCard(locale.value, brand))

  const resolvedRel = computed<string>(() => {
    const e = toValue(explicit)
    return isSentinel(e) ? dflt.value.src : (e as string)
  })
  const absolute = computed<string>(() => toAbsolute(resolvedRel.value, site.url))
  const alt = computed<string>(() => toValue(altOverride) || dflt.value.alt)

  useSeoMeta({
    ogImage: () => absolute.value,
    ogImageSecureUrl: () => absolute.value,
    ogImageWidth: () => dimsFor(resolvedRel.value).width,
    ogImageHeight: () => dimsFor(resolvedRel.value).height,
    ogImageType: () => dimsFor(resolvedRel.value).type,
    ogImageAlt: () => alt.value,
    twitterCard: 'summary_large_image',
    twitterImage: () => absolute.value,
    twitterImageAlt: () => alt.value,
    // Each locale advertises the OTHERS. og:locale itself is emitted by @nuxtjs/seo from i18n,
    // so we add ONLY the alternates here (a duplicated og:locale is an OGCARD_META_01 FAIL).
    ogLocaleAlternate: () => OG_LOCALES.filter((l) => l.code !== locale.value).map((l) => l.ogLocale),
  })

  return absolute
}
