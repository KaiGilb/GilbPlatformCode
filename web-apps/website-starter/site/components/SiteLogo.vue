<script setup lang="ts">
// Renders the client logo if `brand.logo` is set in design-tokens.json (→ app.config),
// otherwise falls back to the site name as a text wordmark. One control point for both.
const { brand } = useAppConfig()
</script>

<template>
  <NuxtLink to="/" :aria-label="brand.siteName" class="flex items-center gap-2 font-semibold text-lg text-brand-primary">
    <!-- SVG logos: raw <img> — vector, served as-is (the documented exception to the @nuxt/image rule).
         Raster logos (.png/.jpg): <NuxtImg> for AVIF/WebP + lazy. -->
    <img
      v-if="brand.logo && /\.svg$/i.test(brand.logo)"
      :src="brand.logo"
      :alt="brand.logoAlt || brand.siteName"
      class="h-8 w-auto"
      width="32"
      height="32"
    >
    <NuxtImg
      v-else-if="brand.logo"
      :src="brand.logo"
      :alt="brand.logoAlt || brand.siteName"
      class="h-8 w-auto rounded"
      width="32"
      height="32"
      loading="eager"
      sizes="32px"
    />
    <!-- Always-rendered wordmark: img carries the picture, span carries the accessible name (a11y). -->
    <span>{{ brand.siteName }}</span>
  </NuxtLink>
</template>
