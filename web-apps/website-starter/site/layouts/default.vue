<script setup lang="ts">
// Default layout: header + section menu + footer. Static — no eager hydration of interactive bits.
// The header menu is the shared section menu (packed in vendor/; source: web-units/section-menu in GilbPlatformCode); its content is
// data in app.config.ts (`sectionMenu`), its look the --section-menu-* variables in assets/css/main.css.
// It needs no eager hydration: before the page hydrates (and with JavaScript off) it is a <nav> of plain
// links inside a native <details>, whose <summary> button opens and closes the panel with no script and puts
// nothing in the address; hydration then enhances it (design decision, 2026-10-18).
import { SectionMenu } from '@kaigilb/gilbwebsitecode-section-menu'

const { locale, locales, setLocale } = useI18n()
const { brand, sectionMenu } = useAppConfig()
const route = useRoute()
const NuxtLink = resolveComponent('NuxtLink')
const availableLocales = computed(() => locales.value.filter((l: any) => l.code !== locale.value))
</script>

<template>
  <div class="min-h-screen flex flex-col bg-brand-bg text-brand-fg">
    <header class="border-b border-brand-muted/20">
      <div class="mx-auto max-w-6xl px-4 py-4 flex items-center justify-between gap-4">
        <div class="flex items-center gap-4">
          <SiteLogo />
          <SectionMenu :menu="sectionMenu" :current-path="route.path" :link-component="NuxtLink" />
        </div>
        <div class="flex items-center gap-3">
          <!-- App-install CTA: self-guards on brand.appStoreUrl (hidden in the empty starter). -->
          <AppStoreButton v-if="brand.appStoreUrl" variant="header" location="header" />
          <div v-if="locales.length > 1" class="flex gap-2 text-xs">
            <button
              v-for="l in availableLocales"
              :key="(l as any).code"
              class="underline hover:text-brand-primary"
              @click="setLocale((l as any).code)"
            >{{ (l as any).name }}</button>
          </div>
        </div>
      </div>
    </header>

    <main class="flex-1">
      <slot />
    </main>

    <footer class="border-t border-brand-muted/20 mt-16">
      <div class="mx-auto max-w-6xl px-4 py-8 text-sm text-brand-muted">
        <p>&copy; {{ new Date().getFullYear() }} {{ brand.siteName }}.</p>
      </div>
    </footer>
  </div>
</template>
