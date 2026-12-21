<script setup lang="ts">
// Post layout: narrower reading column for blog posts / long-form content.
// It keeps the shared section menu in its header like the default layout (AGENTS.md 8.1c, MENU_GATE_01).
import { SectionMenu } from '@kaigilb/gilbwebsitecode-section-menu'

const { sectionMenu } = useAppConfig()
const route = useRoute()
const NuxtLink = resolveComponent('NuxtLink')
</script>

<template>
  <div class="min-h-screen flex flex-col bg-brand-bg text-brand-fg">
    <header class="border-b border-brand-muted/20">
      <div class="mx-auto max-w-3xl px-4 py-4 flex items-center justify-between gap-4">
        <SectionMenu :menu="sectionMenu" :current-path="route.path" :link-component="NuxtLink" />
        <NuxtLink to="/blog" class="text-sm text-brand-primary hover:underline">&larr; All posts</NuxtLink>
      </div>
    </header>

    <main class="flex-1">
      <article class="mx-auto max-w-3xl px-4 py-10 prose prose-brand">
        <slot />
      </article>
    </main>

    <footer class="border-t border-brand-muted/20 mt-16">
      <div class="mx-auto max-w-3xl px-4 py-8 text-sm text-brand-muted">
        <NuxtLink to="/" class="hover:text-brand-primary">Home</NuxtLink>
      </div>
    </footer>
  </div>
</template>
