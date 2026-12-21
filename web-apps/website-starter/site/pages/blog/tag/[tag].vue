<script setup lang="ts">
// Blog tag filter page — lists every published (non-draft) post carrying the route's tag.
// Mirrors pages/blog/index.vue (Tailwind idiom) for visual continuity.
// Tag match is case-insensitive. 404s when no posts carry the tag (avoids thin SEO pages).
const route = useRoute()
const { brand } = useAppConfig()
const tag = computed(() => String(route.params.tag || '').toLowerCase())

const { data: posts } = await useAsyncData(`blog-tag-${tag.value}`, async () => {
  const all = await queryCollection('blog').order('date', 'DESC').all()
  return all.filter((p) => {
    if (p.draft === true) return false
    if (!Array.isArray(p.tags)) return false
    return p.tags.map((t: string) => String(t).toLowerCase()).includes(tag.value)
  })
})

// 404 the route if no posts carry this tag (avoids empty/thin SEO pages).
if (!posts.value || posts.value.length === 0) {
  throw createError({ statusCode: 404, statusMessage: `No posts tagged "${tag.value}"`, fatal: true })
}

useSeoMeta({
  title: `Tagged “${tag.value}” | ${brand.siteName}`,
  // Tokenized body copy — siteName, not a client literal.
  description: `Posts tagged “${tag.value}” from ${brand.siteName}.`,
})
// Central OG/Twitter card meta (OGCARD_META_01) — branded default card for the active locale.
useSocialCard()
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-12">
    <p class="text-sm mb-6">
      <NuxtLink to="/blog" class="text-brand-primary hover:underline">&larr; All posts</NuxtLink>
    </p>
    <h1 class="text-3xl font-semibold mb-2">Posts tagged “{{ tag }}”</h1>
    <p v-if="posts" class="text-sm text-brand-muted mb-8">
      {{ posts.length }} post{{ posts.length === 1 ? '' : 's' }}.
    </p>

    <ul class="space-y-8">
      <li v-for="post in posts" :key="post.path" class="border-b border-brand-muted/15 pb-8">
        <NuxtLink :to="post.path" class="group">
          <p class="text-xs text-brand-muted">{{ new Date(post.date).toLocaleDateString() }}</p>
          <h2 class="text-xl font-medium text-brand-primary group-hover:underline">{{ post.title }}</h2>
          <p v-if="post.description" class="text-brand-muted mt-1">{{ post.description }}</p>
        </NuxtLink>
      </li>
    </ul>
  </div>
</template>
