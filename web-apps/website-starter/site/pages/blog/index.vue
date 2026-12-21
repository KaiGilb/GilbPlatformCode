<script setup lang="ts">
// Blog index: lists posts newest-first.
// Posts where `draft` is unset are treated as not-draft. A SQL `draft <> 1` predicate would
// exclude NULL (unset) rows, so we fetch all and filter in JS to keep unset-draft posts visible.
const { data: posts } = await useAsyncData('blog-index', async () => {
  const all = await queryCollection('blog').order('date', 'DESC').all()
  return all.filter((p) => p.draft !== true)
})

useSeoMeta({
  title: 'Blog',
  description: 'Articles, guides and updates.',
})
// Central OG/Twitter card meta (OGCARD_META_01) — the branded default card for the active
// locale (a Vue page, no frontmatter to carry a per-page image). Per-post pages set /og/<slug>.png.
useSocialCard()
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-12">
    <h1 class="text-3xl font-semibold mb-8">Blog</h1>
    <ul class="space-y-8">
      <li v-for="post in posts" :key="post.path" class="border-b border-brand-muted/15 pb-8">
        <NuxtLink :to="post.path" class="group block">
          <!-- Hero: explicit width/height + aspect-ratio + lazy load on the index (no CLS).
               Guarded for posts with no hero. -->
          <NuxtImg
            v-if="post.hero"
            :src="post.hero"
            :alt="post.title"
            class="mb-3 block w-full h-auto rounded-lg"
            :width="1360"
            :height="768"
            style="aspect-ratio: 1360 / 768; object-fit: cover;"
            loading="lazy"
          />
          <p class="text-xs text-brand-muted">{{ new Date(post.date).toLocaleDateString() }}</p>
          <h2 class="text-xl font-medium text-brand-primary group-hover:underline">{{ post.title }}</h2>
          <p v-if="post.description" class="text-brand-muted mt-1">{{ post.description }}</p>
        </NuxtLink>
      </li>
    </ul>
  </div>
</template>
