<script setup lang="ts">
// Home page. Pulls the home content doc; renders a Hero + recent posts.
const { data: page } = await useAsyncData('home', () =>
  queryCollection('pages').path('/').first(),
)
// Latest 3 non-draft posts. Filter drafts in JS BEFORE slicing: a SQL `draft <> 1` predicate
// drops NULL (unset) rows, and limiting before filtering could yield <3 posts when a draft
// sits in the top rows. Fetch all → filter (unset = not draft) → take 3.
const { data: posts } = await useAsyncData('home-posts', async () => {
  const all = await queryCollection('blog').order('date', 'DESC').all()
  return all.filter((p) => p.draft !== true).slice(0, 3)
})
const { brand } = useAppConfig()

useSeoMeta({
  title: () => page.value?.title ?? 'Home',
  description: () => page.value?.description ?? '',
})
// OG/Twitter card (image + width/height/type/alt + absolute twitter mirror + locale alternate),
// central per OGCARD_META_01. Frontmatter `ogImage` wins; empty/legacy → branded locale default.
useSocialCard(() => page.value?.ogImage)
</script>

<template>
  <div>
    <SiteHero
      :title="page?.title ?? 'A fast site, built right.'"
      :subtitle="page?.description ?? brand.tagline"
      cta-label="Get in touch"
      cta-to="/contact"
    />

    <section class="mx-auto max-w-6xl px-4 py-16">
      <ContentRenderer v-if="page" :value="page" class="prose prose-brand" />
    </section>

    <section v-if="posts?.length" class="mx-auto max-w-6xl px-4 pb-16">
      <h2 class="text-2xl font-semibold mb-6">Latest from the blog</h2>
      <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        <NuxtLink
          v-for="post in posts"
          :key="post.path"
          :to="post.path"
          class="block rounded-lg border border-brand-muted/20 p-5 hover:border-brand-primary transition-colors"
        >
          <h3 class="font-medium text-brand-primary">{{ post.title }}</h3>
          <p class="text-sm text-brand-muted mt-2">{{ post.description }}</p>
        </NuxtLink>
      </div>
    </section>
  </div>
</template>
