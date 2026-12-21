<script setup lang="ts">
// MDC callout component — registers the `::callout` block (and `:callout` inline) used in
// Markdown content so it renders without "failed to resolve component" warnings.
// Generic + token-driven: styling lives in assets/css/main.css under `.callout` (brand.accent).
// Authors write:  ::callout\nYour note here.\n::
defineProps<{
  /** Optional heading shown above the callout body. */
  title?: string
}>()
</script>

<template>
  <aside class="callout" role="note">
    <p v-if="title" class="font-semibold mb-1">{{ title }}</p>
    <slot />
  </aside>
</template>
