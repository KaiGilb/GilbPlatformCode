<script setup lang="ts">
// Base hero. Part of the minimal starter set; see pages/catalog.vue for the packed building blocks.
// Brand values come from tokens (never hardcoded). Static — no hydration needed.
defineProps<{
  title: string
  subtitle?: string
  ctaLabel?: string
  ctaTo?: string
}>()
</script>

<template>
  <section class="bg-brand-primary/5">
    <div class="mx-auto max-w-6xl px-4 py-20 text-center">
      <h1 class="text-4xl sm:text-5xl font-bold tracking-tight text-brand-fg">{{ title }}</h1>
      <p v-if="subtitle" class="mt-5 text-lg text-brand-muted max-w-2xl mx-auto">{{ subtitle }}</p>
      <NuxtLink
        v-if="ctaLabel && ctaTo"
        :to="ctaTo"
        class="mt-8 inline-block rounded-md bg-brand-primary px-6 py-3 text-brand-primaryFg font-medium hover:opacity-90 transition-opacity"
      >{{ ctaLabel }}</NuxtLink>
    </div>
  </section>
</template>
