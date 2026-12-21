<script setup lang="ts">
// Single service offering page.
const route = useRoute()
const { data: service } = await useAsyncData(`service-${route.path}`, () =>
  queryCollection('services').path(route.path).first(),
)

if (!service.value) {
  throw createError({ statusCode: 404, statusMessage: 'Service not found', fatal: true })
}

useSeoMeta({
  title: () => service.value?.title,
  description: () => service.value?.description,
})
// Central OG/Twitter card meta (OGCARD_META_01). Frontmatter `ogImage` wins; empty/legacy → the
// branded default card for the active locale.
useSocialCard(() => service.value?.ogImage)
definePageMeta({ layout: 'default' })
</script>

<template>
  <article class="mx-auto max-w-3xl px-4 py-12 prose prose-brand">
    <ContentRenderer v-if="service" :value="service" />
    <div class="not-prose mt-10">
      <NuxtLink
        to="/contact"
        class="inline-block rounded-md bg-brand-primary px-5 py-3 text-brand-primaryFg font-medium hover:opacity-90"
      >Enquire about this service</NuxtLink>
    </div>
  </article>
</template>
