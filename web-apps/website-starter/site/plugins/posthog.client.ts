// PostHog analytics (EU Cloud) — client-only plugin.
// No-ops when NUXT_PUBLIC_POSTHOG_KEY is unset, so the starter runs clean without analytics.
// Loaded client-side only; does not affect the prerendered static HTML / Lighthouse.
//
// Uses PostHog's `defaults` config version ('2026-01-30') — the recommended modern
// pattern that auto-configures sensible behaviour including SPA pageview capture on
// history changes, so we do NOT add a manual router.afterEach (it would double-count).
//
// window.posthog is assigned after init so plain `window.posthog?.capture(...)` callers
// work (e.g. components/AppStoreButton.vue's appstore_click event). $posthog is ALSO
// provided for `useNuxtApp().$posthog` access. Both patterns valid.
import posthog from 'posthog-js'

export default defineNuxtPlugin(() => {
  const config = useRuntimeConfig()
  const key = config.public.posthogKey
  if (!key) return // analytics disabled until a key is provided

  const ph = posthog.init(key, {
    api_host: config.public.posthogHost,
    defaults: '2026-01-30',
    person_profiles: 'identified_only',
    persistence: 'localStorage+cookie',
  })

  // Make PostHog reachable via window for non-injected callers (AppStoreButton, etc.).
  if (import.meta.client) {
    ;(window as unknown as { posthog?: typeof posthog }).posthog = posthog
  }

  return { provide: { posthog: ph ?? posthog } }
})
