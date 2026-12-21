# CLAUDE.md — coding conventions for website-engine-a

Read `AGENTS.md` first for orientation. This file is the **how-to-write-code** contract
for every site built from this starter.

## Framework & style

- **Nuxt 3, `<script setup lang="ts">`, Composition API only.** No Options API.
- **TypeScript everywhere.** Type props with `defineProps<{…}>()`; no untyped `any` without a comment.
- **Static-first.** This is an SSG. Default to zero client JS. Only hydrate components that
  genuinely need interactivity — wrap them with lazy/delayed hydration (`<Lazy…>`,
  `nuxt-delay-hydration`). Shipping the full Vue runtime eagerly is the #1 Lighthouse killer here.
- **Content lives in `content/` as Markdown/MDC**, edited via Nuxt Studio. Do not hardcode page
  copy in `.vue` files — author it as content so the client can self-maintain it.

## Brand tokens — never hardcode

- All colors / spacing / type / radii come from `design-tokens.json` via the Tailwind preset.
- Use Tailwind utilities that map to tokens (`bg-brand-primary`, `text-brand-fg`) — **never**
  arbitrary values like `bg-[#0066cc]`. Hardcoding breaks brand portability (a core Product Value).

## Images

- Always `<NuxtImg>` / `<NuxtPicture>` — never raw `<img>`. Always set `width`/`height`,
  `loading="lazy"` (except LCP hero), modern formats (AVIF/WebP).

## Dependencies

- The stack table in `AGENTS.md` §2 is the **complete** allowed dependency set for the starter.
- **Any net-new npm package needs an explicit justification**: say so in your hand-back message to the person.
  This starter is deliberately tight — unused deps cost Lighthouse and bloat every site.

## SEO

- `@nuxtjs/seo` owns sitemap/robots/schema/OG/canonical. Don't hand-roll these.
- Every content type emits the right JSON-LD via a schema component. Per-page meta is editable.

## Security (tier-a, always on)

- Security headers live in `public/_headers` (CSP, HSTS, X-Frame-Options, etc.). Don't weaken them.
- Secrets only via env (`.env`, never committed). `.env.example` documents what's needed.
- Form handler validates Turnstile server-side before sending via Resend.

## Don't-do list

1. ❌ Don't hardcode brand values in components (use tokens).
2. ❌ Don't ship raw `<img>` (use `@nuxt/image`).
3. ❌ Don't add deps outside the stack table without justification.
4. ❌ Don't eagerly hydrate static content (kills the ≥95 Lighthouse Goal).
5. ❌ Don't host on Vercel "because the Nuxt docs show it" — this engine is Cloudflare Pages.
6. ❌ Don't put page copy in `.vue` files — author it as `content/` Markdown (client self-maintains).
7. ❌ Don't commit `.env`, `node_modules`, or `.output/`.
8. ❌ Don't change the build so that `npm run build` stops leaving a real `dist/` folder with `index.html` in it.
9. ❌ Don't skip the design guide: before you design or redesign a site, read `docs/design/DESIGN-GUIDE.md` in full (AGENTS.md section 8.5).
10. ❌ Don't hand back a site you have not looked at: build it and open the pictures `tools/kz-see` makes (AGENTS.md section 8.1).

## Finishing checklist (every increment)

- [ ] Code follows the conventions above.
- [ ] `npm run build` ends with exit 0 and `dist/index.html` exists.
- [ ] You opened the kz-see pictures of the built home page at desktop and phone width.
- [ ] Every fact on every page matches what the person gave you.
- [ ] No stray deps; no `.env` committed.
