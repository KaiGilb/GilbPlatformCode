<script setup lang="ts">
// Services index: lists service offerings (commercial-intent pages, /service skill target).
const { data: services } = await useAsyncData('services-index', () =>
  queryCollection('services').order('order', 'ASC').all(),
)

useSeoMeta({
  title: 'Services',
  description: 'What we offer.',
})
// Central OG/Twitter card meta (OGCARD_META_01) — branded default card for the active locale.
useSocialCard()
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-12">
    <h1 class="text-3xl font-semibold mb-8">Services</h1>
    <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      <NuxtLink
        v-for="service in services"
        :key="service.path"
        :to="service.path"
        class="block rounded-lg border border-brand-muted/20 p-6 hover:border-brand-primary transition-colors"
      >
        <h2 class="text-lg font-medium text-brand-primary">{{ service.title }}</h2>
        <p class="text-sm text-brand-muted mt-2">{{ service.description }}</p>
      </NuxtLink>
    </div>
  </div>
</template>
