<script setup lang="ts">
// Catch-all for standalone marketing/content pages from the `pages` collection
// (e.g. /about, /privacy). Blog + services have their own routes below this in priority.
const route = useRoute()
const { data: page } = await useAsyncData(`page-${route.path}`, () =>
  queryCollection('pages').path(route.path).first(),
)

if (!page.value) {
  throw createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true })
}

useSeoMeta({
  title: () => page.value?.title,
  description: () => page.value?.description,
})
// Central OG/Twitter card meta (OGCARD_META_01). Frontmatter `ogImage` wins; empty/legacy → the
// branded default card for the active locale.
useSocialCard(() => page.value?.ogImage)
definePageMeta({ layout: 'default' })
</script>

<template>
  <article class="mx-auto max-w-3xl px-4 py-12 prose prose-brand">
    <ContentRenderer v-if="page" :value="page" />
  </article>
</template>
