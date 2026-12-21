<script setup lang="ts">
// "Get the app" App Store CTA — the primary conversion action (SEO → installs) for app clients.
// URL is single-sourced from design-tokens.json → brand.identity.appStoreUrl (via useAppConfig).
// Render-guard: when appStoreUrl is empty/unset (the starter default), the button does NOT render,
// so the empty starter never shows a dead CTA. Set brand.appStoreUrl at fork time to enable it.
// Analytics-OPTIONAL: fires a PostHog `appstore_click` event IF window.posthog is present,
// and no-ops cleanly otherwise (PostHog is env-gated off without a key). Tracking never
// blocks or delays navigation: the <a> navigates normally regardless.
interface Props {
  /** Visible button text. */
  label?: string
  /** Visual treatment: 'header' (compact, for site chrome) or 'inline' (in-content). */
  variant?: 'header' | 'inline'
  /** Where on the page this CTA lives — sent with the analytics event for attribution. */
  location?: string
}

const props = withDefaults(defineProps<Props>(), {
  label: 'Get the app',
  variant: 'header',
  location: 'header',
})

const { brand } = useAppConfig()

// Minimal structural typing for the optional global — avoids `any` while staying decoupled
// from posthog-js (which this component must not depend on).
interface PostHogLike {
  capture?: (event: string, properties?: Record<string, unknown>) => void
}

function track(): void {
  if (typeof window === 'undefined') return
  const ph = (window as unknown as { posthog?: PostHogLike }).posthog
  ph?.capture?.('appstore_click', { location: props.location, label: props.label })
}
</script>

<template>
  <!-- Render-guard: no appStoreUrl → no CTA (the empty starter has no dead button). -->
  <a
    v-if="brand.appStoreUrl"
    :href="brand.appStoreUrl"
    target="_blank"
    rel="noopener"
    :class="['appstore-cta', `appstore-cta--${props.variant}`]"
    :aria-label="`Get ${brand.siteName} on the App Store`"
    @click="track"
  >
    <svg
      class="appstore-cta__glyph"
      viewBox="0 0 384 512"
      width="18"
      height="18"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zM256.6 93c30.3-35.9 27.6-68.5 26.7-80.3-26.8 1.6-57.8 18.3-75.5 38.9-19.5 22.1-31 49.4-28.5 80.3 29 2.2 55.5-12.7 77.3-38.9z"
      />
    </svg>
    <span>{{ props.label }}</span>
  </a>
</template>

<style scoped>
/* Warm-accent treatment so the install CTA reads as the primary action without clashing
   with the quiet primary-blue links. Colours come from the brand tokens (Tailwind preset,
   design-tokens.json → brand.color), applied here as utilities via @apply. */
.appstore-cta {
  @apply bg-brand-accent text-brand-fg;
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 44px; /* comfortable mobile tap target (a11y) */
  padding: 0.5rem 1.1rem;
  font-family: theme('fontFamily.sans');
  font-weight: 600;
  font-size: 1rem;
  line-height: 1.2;
  border-radius: theme('borderRadius.md');
  text-decoration: none;
  white-space: nowrap;
  transition: opacity theme('transitionDuration.fast') ease;
}
.appstore-cta:hover,
.appstore-cta:focus {
  opacity: 0.9;
  text-decoration: none;
}
.appstore-cta__glyph {
  flex-shrink: 0;
}

/* Inline variant: slightly larger, for in-content placement. */
.appstore-cta--inline {
  padding: 0.7rem 1.4rem;
  font-size: 1.05rem;
}
</style>
