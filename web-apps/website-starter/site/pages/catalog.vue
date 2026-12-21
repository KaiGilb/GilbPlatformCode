<script setup lang="ts">
// Building-blocks gallery: renders every block the starter takes from the GilbWebsiteCode Library
// (GilbPlatformCode web-units/, each a packed copy in vendor/) with sample data. It doubles as the check that
// all of them render in the starter, and as a visual reference. To find a block for a site, look in
// web-units/ of the GilbPlatformCode library, not on this page. DELETE this page on a real site
// (it is a starter dev aid). Excluded from search engines via noindex.
import { Hero } from '@kaigilb/gilbwebsitecode-hero'
import { FeatureGrid } from '@kaigilb/gilbwebsitecode-feature-grid'
import { Testimonial } from '@kaigilb/gilbwebsitecode-testimonial'
import { Pricing } from '@kaigilb/gilbwebsitecode-pricing'
import { Faq } from '@kaigilb/gilbwebsitecode-faq'
import { CtaSection } from '@kaigilb/gilbwebsitecode-cta-section'
import { BlogPostCard } from '@kaigilb/gilbwebsitecode-blog-post-card'
import { ImageGallery } from '@kaigilb/gilbwebsitecode-image-gallery'

// The two interactive blocks load their code in their own chunks, as the Lazy components they replace did.
const NewsletterSignup = defineAsyncComponent(() => import('@kaigilb/gilbwebsitecode-newsletter-signup').then((m) => m.NewsletterSignup))
const ContactForm = defineAsyncComponent(() => import('@kaigilb/gilbwebsitecode-contact-form').then((m) => m.ContactForm))

// The blocks take the host's route link and image component; Nuxt Image gets the starter's formats.
const NuxtLink = resolveComponent('NuxtLink')
const NuxtImg = resolveComponent('NuxtImg')
const imageProps = { format: 'avif,webp' }
const config = useRuntimeConfig()
const BLOCK_COUNT = 10

definePageMeta({ layout: 'default' })
useSeoMeta({ title: 'Module Catalog (starter gallery)', robots: 'noindex, nofollow' })

const features = [
  { title: 'Fast', description: 'Static Nuxt SSG, ≥95 Lighthouse.', icon: '⚡' },
  { title: 'SEO-strong', description: 'Sitemap, schema, OG out of the box.', icon: '🔎' },
  { title: 'Self-maintained', description: 'Edit content via Nuxt Studio.', icon: '✏️' },
]
const plans = [
  { name: 'Starter', price: '$0', period: 'mo', features: ['1 site', 'Domain-only cost'], ctaLabel: 'Choose' },
  { name: 'Growth', price: '$29', period: 'mo', features: ['Everything in Starter', 'Priority support'], ctaLabel: 'Choose', featured: true },
  { name: 'Scale', price: '$99', period: 'mo', features: ['Everything in Growth', 'SLA'], ctaLabel: 'Choose' },
]
const faq = [
  { q: 'Who maintains the content?', a: 'You do — via Nuxt Studio click-to-edit.' },
  { q: 'What does it cost to run?', a: 'Domain-only on Cloudflare free tiers.' },
]
const gallery = [
  { src: '/logo.svg', alt: 'Sample 1' }, { src: '/logo.svg', alt: 'Sample 2' },
  { src: '/logo.svg', alt: 'Sample 3' }, { src: '/logo.svg', alt: 'Sample 4' },
]
</script>

<template>
  <div>
    <div class="mx-auto max-w-6xl px-4 pt-10">
      <h1 class="text-3xl font-semibold text-brand-fg">Module Catalog</h1>
      <p class="text-brand-muted mt-2">{{ BLOCK_COUNT }} components · all token-driven · delete this page on a client fork.</p>
    </div>

    <Hero title="Hero component" subtitle="Headline, subtitle and CTA." cta-label="Call to action" :link-component="NuxtLink" :image-component="NuxtImg" :image-props="imageProps" />
    <FeatureGrid heading="FeatureGrid" :features="features" />
    <Testimonial quote="This engine ships clean, fast sites." author="Sample Client" role="Founder" :image-component="NuxtImg" />
    <Pricing heading="Pricing" :plans="plans" :link-component="NuxtLink" />
    <Faq heading="FAQ" :items="faq" />
    <CtaSection title="CTASection" subtitle="A full-width call to action." cta-label="Get started" :link-component="NuxtLink" />
    <section class="mx-auto max-w-6xl px-4 py-16">
      <h2 class="text-2xl font-semibold mb-6 text-brand-fg">BlogPostCard</h2>
      <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        <BlogPostCard title="A sample post" excerpt="Short excerpt here." date="2026-05-28" to="/blog/hello-world" :link-component="NuxtLink" :image-component="NuxtImg" :image-props="imageProps" />
      </div>
    </section>
    <ImageGallery heading="ImageGallery" :images="gallery" :image-component="NuxtImg" :image-props="imageProps" />
    <NewsletterSignup heading="NewsletterSignup" subtitle="Join the list." />
    <section class="mx-auto max-w-3xl px-4 py-16">
      <h2 class="text-2xl font-semibold mb-6 text-brand-fg">ContactForm</h2>
      <ContactForm :turnstile-site-key="config.public.turnstileSiteKey" />
    </section>
  </div>
</template>
