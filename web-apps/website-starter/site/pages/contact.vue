<script setup lang="ts">
// Contact page. The form is the GilbWebsiteCode Library's contact form (GilbPlatformCode web-units/contact-form,
// a packed copy in vendor/). It is interactive, so its code loads in its own chunk, as the Lazy component it
// replaces did. The server half stays this site's: functions/api/contact.ts checks Turnstile and sends the mail.
const ContactForm = defineAsyncComponent(() => import('@kaigilb/gilbwebsitecode-contact-form').then((m) => m.ContactForm))
const config = useRuntimeConfig()
useSeoMeta({ title: 'Contact', description: 'Get in touch.' })
// Central OG/Twitter card meta (OGCARD_META_01) — branded default card for the active locale.
useSocialCard()

// Load the Turnstile script only on this page (facade-style — keeps other pages JS-light).
useHead({
  script: config.public.turnstileSiteKey
    ? [{ src: 'https://challenges.cloudflare.com/turnstile/v0/api.js', async: true, defer: true }]
    : [],
})
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-12">
    <h1 class="text-3xl font-semibold mb-2">Contact</h1>
    <p class="text-brand-muted mb-8">Send us a message and we'll get back to you.</p>
    <ContactForm :turnstile-site-key="config.public.turnstileSiteKey" />
  </div>
</template>
