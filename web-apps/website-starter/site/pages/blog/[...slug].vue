<script setup lang="ts">
// Single blog post. Uses the `post` layout (narrow reading column) — KEEP this layout choice.
const route = useRoute()
const { brand } = useAppConfig()

const { data: post } = await useAsyncData(`post-${route.path}`, () =>
  queryCollection('blog').path(route.path).first(),
)

if (!post.value) {
  throw createError({ statusCode: 404, statusMessage: 'Post not found', fatal: true })
}

// Per-post OG image. Frontmatter `image`/`ogImage` override wins; a legacy `/og-default.png`
// (or any `/og-card*.png` sentinel) is treated as "no opinion" → the generated /og/<slug>.png card
// (real 8-bit card where ImageMagick is present at build, else a copy of the branded default per
// scripts/og-gen/). Returns undefined only for a path with no slug, letting useSocialCard fall
// back to the branded locale default.
const perPostOg = computed<string | undefined>(() => {
  const explicit = post.value?.image ?? post.value?.ogImage
  if (explicit && !/^\/og-(default|card(?:-[a-z-]+)?)\.png$/i.test(explicit)) return explicit
  const slug = route.path.replace(/^\/blog\/+/, '').replace(/\/+$/, '')
  return slug ? `/og/${slug}.png` : undefined
})

// Author resolves from the post, else the brand siteName (tokenized — never a literal).
const authorName = computed<string>(() => post.value?.author ?? brand.siteName)

// Central OG/Twitter image meta (image + width/height/type/alt + absolute twitter mirror +
// locale alternate) per OGCARD_META_01; returns the resolved ABSOLUTE URL, reused verbatim by
// the Article schema below.
const ogImageAbs = useSocialCard(perPostOg, () => post.value?.title)

useSeoMeta({
  title: () => post.value?.title,
  description: () => post.value?.description,
  ogType: 'article',
  articlePublishedTime: () => post.value?.date,
  articleAuthor: () => [authorName.value],
})

// Article JSON-LD for rich results (auto-imported from nuxt-schema-org / @nuxtjs/seo).
useSchemaOrg([
  defineArticle({
    headline: () => post.value?.title ?? '',
    description: () => post.value?.description ?? '',
    datePublished: () => post.value?.date ?? '',
    image: () => ogImageAbs.value,
    author: {
      '@type': 'Person',
      name: authorName.value,
    },
  }),
])

definePageMeta({ layout: 'post' })
</script>

<template>
  <div v-if="post">
    <!-- Hero: explicit width/height + aspect-ratio + eager load on the post page (LCP, no CLS).
         Guarded for posts with no hero. -->
    <NuxtImg
      v-if="post.hero"
      :src="post.hero"
      :alt="post.title"
      class="!my-0 w-full h-auto rounded-lg"
      :width="1360"
      :height="768"
      style="aspect-ratio: 1360 / 768; object-fit: cover;"
      loading="eager"
      fetchpriority="high"
    />
    <h1 class="!mb-2">{{ post.title }}</h1>
    <p class="text-sm text-brand-muted !mt-0">
      {{ new Date(post.date).toLocaleDateString() }}<span v-if="post.author"> · {{ post.author }}</span>
    </p>
    <ContentRenderer :value="post" />

    <!-- Rendered tag list, each linking to /blog/tag/<tag>. -->
    <ul
      v-if="Array.isArray(post.tags) && post.tags.length"
      class="not-prose flex flex-wrap gap-2 mt-8 list-none pl-0 text-sm"
      aria-label="Tags"
    >
      <li v-for="t in post.tags" :key="t" class="inline-flex">
        <NuxtLink
          :to="`/blog/tag/${String(t).toLowerCase()}`"
          class="inline-block rounded-full border border-brand-muted/40 px-3 py-1 text-brand-primary no-underline hover:bg-brand-muted/10"
        >#{{ t }}</NuxtLink>
      </li>
    </ul>

    <!-- Page-level "All posts" back-link at the article bottom. The post layout already
         renders a top back-link in its header, so this complements rather than duplicates it. -->
    <p class="not-prose mt-10 text-sm">
      <NuxtLink to="/blog" class="text-brand-primary hover:underline">&larr; All posts</NuxtLink>
    </p>
  </div>
</template>
