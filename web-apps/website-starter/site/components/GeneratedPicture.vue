<script setup lang="ts">
// Renders a picture listed in public/images/generated/manifest.json (made by
// tools/pictures/make-pictures.mjs). srcset 800/1600, intrinsic width/height (no layout
// shift), lazy unless `priority`. Same-origin files, so the strict CSP (img-src 'self') allows them.
// Raw <img> on purpose: the files are already optimised WebP at two widths.
import manifest from '../public/images/generated/manifest.json'

const props = defineProps<{ id: string, priority?: boolean, sizes?: string }>()
type Entry = { files: { file: string, width: number, height: number }[], width: number, height: number, alt: string }
const entry = computed(() => (manifest as { pictures: Record<string, Entry> }).pictures[props.id])
const base = '/images/generated/'
const srcset = computed(() => entry.value?.files.map((f) => `${base}${f.file} ${f.width}w`).join(', '))
const src = computed(() => entry.value ? base + [...entry.value.files].sort((a, b) => b.width - a.width)[0].file : '')
</script>

<template>
  <img
    v-if="entry"
    :src="src"
    :srcset="srcset"
    :sizes="sizes || '(min-width: 1024px) 1600px, 100vw'"
    :width="entry.width"
    :height="entry.height"
    :alt="entry.alt"
    :loading="priority ? 'eager' : 'lazy'"
    :fetchpriority="priority ? 'high' : undefined"
    decoding="async"
    class="h-auto w-full"
  >
</template>
