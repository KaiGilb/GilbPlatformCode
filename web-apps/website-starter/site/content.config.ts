// @nuxt/content v3 collection schemas.
// Content is the owner-editable source of truth (Nuxt Studio edits these Markdown files).
// Keep schemas tight — they drive both rendering and the Studio editing form fields.

import { defineContentConfig, defineCollection, z } from '@nuxt/content'

// Shared SEO fields available on every content type (per-page editable meta).
const seoFields = {
  title: z.string(),
  description: z.string().optional(),
  ogImage: z.string().optional(),
  noindex: z.boolean().optional(),
}

export default defineContentConfig({
  collections: {
    // Marketing / standalone pages: top-level content/*.md only (index.md → /, about.md → /about).
    // Non-recursive glob so blog/ and services/ subfolders are owned by their own collections.
    pages: defineCollection({
      type: 'page',
      source: '*.md',
      schema: z.object({
        ...seoFields,
        layout: z.string().optional(),
      }),
    }),

    // Blog posts.
    blog: defineCollection({
      type: 'page',
      source: 'blog/**/*.md',
      schema: z.object({
        ...seoFields,
        date: z.string(), // ISO date YYYY-MM-DD
        author: z.string().optional(),
        tags: z.array(z.string()).optional(),
        hero: z.string().optional(), // large header image (path under public/blog/) — rendered with fixed aspect-ratio for CLS
        image: z.string().optional(),
        draft: z.boolean().optional(),
      }),
    }),

    // Service offerings (commercial-intent landing pages — /service skill target).
    services: defineCollection({
      type: 'page',
      source: 'services/**/*.md',
      schema: z.object({
        ...seoFields,
        order: z.number().optional(),
        icon: z.string().optional(),
      }),
    }),
  },
})
