# AGENTS.md — READ THIS FIRST

> **You are an AI agent (or a human) who just opened this repo in a fresh session.**
> Read this file top to bottom before doing anything else. It tells you what this is,
> where you are, what's done, and what to do next. If you only read one file, read this one.

---

## 1. What this is

`website-engine-a` is a **Nuxt static-content website starter**: fast, SEO-strong marketing, blog,
portfolio and catalog sites whose owner can keep editing the content, at domain-only running cost.

**This is a template, not a finished site.** Start a new site by building on a copy of this folder:
replace the example content, brand and pictures with the person's own.

- **Kind of site:** static content (read-only marketing / blog / portfolio / catalog). A site that needs
  user accounts or a database is a different kind of project; do not bolt that on here.

## 2. The stack (LOCKED — do not substitute)

| Layer | Choice |
|---|---|
| Framework / SSG | **Nuxt 3** in static mode (`nuxt generate` / Nitro prerender) |
| Content | **@nuxt/content** (Markdown / MDC collections) |
| Visual CMS | **Nuxt Studio** (Git-backed click-to-edit on the Markdown source); **off until set up**, see below |
| Hosting | **Cloudflare Pages** (free tier, unlimited bandwidth) |
| Forms runtime | **Cloudflare Workers** → **Resend** (email) + **Cloudflare Turnstile** (anti-bot) |
| SEO | **@nuxtjs/seo** (sitemap, robots, schema.org, OG, canonical) |
| Images | **@nuxt/image** (`<NuxtImg>` / `<NuxtPicture>`, AVIF/WebP, lazy, width/height) |
| i18n | **@nuxtjs/i18n** (default dormant, switchable) |
| Analytics | **PostHog** (EU Cloud) |
| Styling | **Tailwind CSS** via a preset that reads `design-tokens.json` |
| Package manager | **npm** (`npm install`, `npm run build`); pnpm also works in a fresh checkout |
| Security | **Tier-a** baseline always on (`public/_headers` CSP/HSTS) |


**Nuxt Studio is off by default.** It adds about 28 MB (`dist/_studio-app`) to every build and warns until it has a GitHub login behind it, so `nuxt.config.ts` loads it only when `studioRepository` (top of that file) holds a real GitHub owner and repository instead of the `<github-org>` / `<client-repo>` placeholders. To turn it on: write the person's GitHub owner and repository name there, set the `STUDIO_*` variables from `.env.example` in the host's settings, and deploy with the hybrid `npx nuxt build` (the `/_studio` route runs as a Cloudflare Pages Function). `npm run build` stays the static build either way. Do not turn it on for a person who has not asked to edit on the live site.

**Lighthouse caveat:** Nuxt SSG ships the Vue runtime, so a content-only baseline sits ~87%.
The ≥95 Goal is **achievable but not automatic** — needs lazy hydration (`nuxt-delay-hydration` /
`<Lazy…>`) + `@nuxt/image` tuning. Validate empirically on the first real site.

## 3. Where things live (directory map)

```
website-engine-a/
├── AGENTS.md              ← you are here (read first)
├── CLAUDE.md              ← coding conventions + don't-do list (read before editing code)
├── content/               ← @nuxt/content source (pages/ + blog/) — Nuxt Studio edits these
├── content.config.ts      ← content collection schemas
├── components/            ← the site's own Vue components; reusable blocks are packed in vendor/ (installed from files, no registry)
├── layouts/               ← Nuxt layouts (default, post)
├── pages/                 ← route files (index, blog, services, [...slug])
├── assets/css/            ← Tailwind entry + base CSS
├── i18n/                  ← @nuxtjs/i18n locale dictionaries (en, nb)
├── public/                ← static assets + _headers (security) + _redirects (migration)
├── workers/               ← Cloudflare Worker form handler (Resend + Turnstile)
├── seo-references/        ← voice/tone/stats kit for writing blog posts and service pages
├── lighthouserc.cjs       ← Lighthouse-CI config (the ≥95 validation harness)
├── design-tokens.json     ← brand tokens (placeholder default; replace with the site's own brand, see docs/BRAND-SETUP.md)
├── tailwind.tokens.cjs    ← Tailwind preset that reads design-tokens.json
├── tailwind.config.ts     ← extends the preset
├── nuxt.config.ts         ← module wiring (content, seo, image, i18n, posthog)
├── wrangler.toml          ← Cloudflare Pages + Workers config
├── .env.example           ← required env vars (copy to .env, never commit .env)
└── package.json
```


## 4. Status

This starter builds as it stands: `npm install`, then `npm run build`, gives the whole example site as static files in `dist/`. Treat every example page, post, picture and brand value as a placeholder to replace with the person's own.


## 5. How to start, or pick up where another agent left off

1. Read this file (`AGENTS.md`).
2. Read `CLAUDE.md` before touching any code.
3. Building or redesigning a site: also read `docs/design/DESIGN-GUIDE.md` and section 8.5 before you design anything.
4. Do the work. Keep it tight — no dependency the stack table doesn't list.
5. **Before you hand back:** build (section 7), look at the pages (section 8.1), and compare every fact with what the person gave you (section 8.5).


## 6. Who does what

You build; the person owns the facts: their business, name, prices, hours, pictures and wishes. If a fact is missing, ask. Do not invent it, and do not add a language, a page or a service the person did not ask for.


## 7. Commands

```bash
npm install         # install deps (Node 22.13 or newer; npm only, no pnpm needed)
npm run build       # the static site with all its gates -> dist/ (same as npm run generate)
npm run dev         # local dev server (http://localhost:5195)
npm run preview     # serve the dist/ build locally
npm test            # the unit tests
npm run lighthouse  # run Lighthouse-CI against the built site (the ≥95 harness)
```

`npm run build` runs, in order: the media cap, the OG card generator and its 8-bit check, `nuxt generate`, and the image-size gate. It leaves a real `dist/` folder with `index.html` in it; serve that folder. Under pnpm the same scripts work: `pnpm install && pnpm build`.

## 8. Traps — read before building a site from this starter

Every item below was measured on 2026-12-20, not guessed (macOS, Node 25, npm 11 and pnpm 11.4.0).

### 8.1 See the page before you claim it works

`tools/kz-see/` is a self-contained CLI that screenshots and audits a built site. It needs no install in your project and changes nothing in the sandbox.

```bash
cd tools/kz-see && npm ci        # once
node tools/kz-see/kz-see.mjs ./dist --out ./.kz-see
```

Per route x size x scheme it returns full-page and above-the-fold PNGs, horizontal overflow **with the offending elements named**, console and page errors, failed requests, axe violations, and — with `--lighthouse` — Lighthouse scores for the desktop and mobile presets. `--click`, `--scroll` and `--type` drive interactive pages. See its README for all flags.

**You must open the PNGs and look at them.** Do not report a visual check as passed on the strength of the numbers alone. A page can score 0 overflow and still be wrong — this starter's own header once rendered a full desktop nav on a phone while axe reported 0 violations.

It serves only the directory you point it at, behind a path-traversal guard, and drives `chrome-headless-shell` with a throwaway profile. It never touches your real browser profile or sign-ins.

### 8.1b Pictures: ask first, then theirs, then generated

A site with no pictures scores about 5 of 10 for imagery with blind judges. Fix that in this order.

1. **Ask the person** what pictures they have (photos, logo) and what they want shown. Use their own photos first (put them in `public/uploads/`).
2. **Pictures are made with the site owner's own image-service account and key, which you ask them for; never with a key found on the machine or belonging to anyone else.** If the person has no image service, use their own photos, or build the site type-led. If they have one and want pictures (or they have none of their own), generate pictures of their own business and service, from the facts they gave: their place, their products, their work, their customers' world. Never a picture of a different business, and never our own plan or service.
3. **Never generate a picture that passes as a real named person** (no portrait of the owner). Never generate a picture of the product they sell; show the setting, materials, making and use. Generic unnamed people in a scene are fine (set `"person": true`, no name).
4. **Write the picture plan from the site's design plan** (palette, light, mood) so pictures and design match: put that in the plan's `style`. 3 to 6 pictures for a first version.
5. **Run it**: `node tools/pictures/make-pictures.mjs plan.json` (add `--dry-run` first to read the prompts; no network call). The plan is `{ "business", "style", "pictures": [ { "id", "shows", "aspect", "alt", "usedOn", "person"? } ] }`, at most 12 pictures. Add `"service"` (default and only one now: `wavespeed-gpt-image-2`). The key is the site owner's own image-service key in `PICTURES_API_KEY`, which you ask them for; without it the tool exits 4. Never print or commit a key. A picture the image service refuses is retried once, then skipped and reported.
6. **Place them** with `<GeneratedPicture id="hero" priority />` (hero only; the rest lazy). Files land in `public/images/generated/` as WebP at 1600 and 800 wide, listed in `manifest.json`.
7. **Run kz-see after placing them and look at the pictures in place** (section 8.1).
8. **Hand-back**: every generated picture is listed in the manifest as AI-made (`aiGenerated`, `replaceWithOwnPhoto`). Tell the person which pictures to swap for their own photos.

### 8.1c The header menu: keep the section menu

Every site keeps the shared section menu (`SectionMenu` in `layouts/default.vue`) as its header menu, on desktop and on phones. Do not replace it with a row of links, and do not add a second row of links beside it. `npm run build` fails (MENU_GATE_01) naming each page that has lost it. The one exception is a site whose owner has asked for a different menu in their own words: then set `sectionMenu.ownerMenu` in `app.config.ts` to those words and the date. Never set it on your own judgement.

A lone boxed button beside the logo looks unfinished, so design the header around it:
- **Fill the menu** in `app.config.ts`: the site's real pages, one short description each, and the site's main action as `cta`. Remove the starter's sample entries.
- **Balance the header:** logo and menu on the left; on the right, from the `sm` breakpoint up, one main action (book, call, buy) or one useful fact such as today's opening hours or the date. One thing, not a list of pages.
- **Give it the site's own look** through the `--section-menu-*` variables in `assets/css/main.css`: the same line, corner and colours as the site's buttons, in light and dark. Do not edit the package.
- **Look at it** closed and open, at 1280 and 375, in light and dark (`kz-see --click`).

### 8.2 Photo sizes: `sizes` is not the HTML attribute

@nuxt/image reads `sizes` as `breakpoint:size` pairs. A standard value ("100vw", "(max-width: 768px) 100vw, 50vw") makes a 1 px image (2 px at density 2). Write `<NuxtImg src="/uploads/a.jpg" width="1200" height="800" sizes="sm:100vw md:50vw lg:800px" />`, or leave `sizes` off.
`plugins/image-sizes-guard.ts` drops a standard value with a warning, and `npm run build` fails (IMGSIZE_GATE_01) naming page and image if a local photo still comes out under 16 px.

### 8.0a Every site has a designed dark mode (`colorDark`)

Every site defines `brand.colorDark` in `design-tokens.json`: a **designed** dark palette from the same brand world, never an inversion of the light one (a warm or cool near-black ground, not `#000`; off-white text, not `#fff`; the primary lightened and `primaryFg` set so the button label reads on it). It uses the same 8 keys as `brand.color` and must clear `npm run tokens:validate` (the contrast gate checks both palettes). The colours switch with `prefers-color-scheme` through CSS variables, with no JavaScript. Without `colorDark` the site stays light in both schemes, and blind judges see two identical screenshots. Check it the way you check light: run `kz-see` with `--schemes light,dark` and open the dark PNGs. Use brand utilities (`bg-brand-bg`, `text-brand-fg`, `text-brand-primaryFg`), never `text-white`, `bg-white` or raw hex in a component, and never `hex + '33'` for a tint (use `rgb(var(--brand-muted) / 0.2)` or `bg-brand-muted/20`).

### 8.0 One language by default; how to add a second

The starter is English only, so the header shows no language switch (the layout renders it only when `i18n.locales` in `nuxt.config.ts` has more than one entry). The i18n machinery and the example Norwegian translation (`i18n/locales/nb.json`) are kept. To turn a second language on: uncomment the `nb` line in `i18n.locales` in `nuxt.config.ts` (or add your own locale file and entry), translate its strings, and rebuild. The switch then appears by itself. Do not add a language the person did not ask for.

### 8.1a Locked preview (first version)

The first version of a site goes to a **locked preview**, never to production in that step. Production (`main`) is a separate, later step.

- **One-time setup.** Set the secret `PREVIEW_PASSWORD` on the Cloudflare Pages project's **Preview** environment only, never Production. Dashboard: the project → Settings → Variables and Secrets → **Preview** → add `PREVIEW_PASSWORD` as a secret. Do NOT use `wrangler pages secret put PREVIEW_PASSWORD --project-name <project>`: in wrangler 3.114 its only option is `--project-name`, it cannot target Preview, and it would set the Production secret. Production has no `PREVIEW_PASSWORD`, so it stays open and unchanged.
- **Deploy.** Build with the lock on every path, check the route file, deploy to the `preview` branch, then test (next point):
  ```bash
  PREVIEW_LOCK_BUILD=1 NUXT_PUBLIC_SITE_URL=https://preview.<project>.pages.dev npm run build
  node -e 'const r=JSON.parse(require("node:fs").readFileSync("dist/_routes.json","utf8")); if(!(r.include.length===1&&r.include[0]==="/*"&&r.exclude.length===0)){console.error("lock would not run on static pages");process.exit(1)}'
  npx wrangler pages deploy dist --project-name <project> --branch=preview
  ```
  If the route check fails, or the test below does not say 0 of 4 let in, the person must not get the link.
- **What the person gets.** The link `https://preview.<project>.pages.dev` and the password, sent separately. Any username works.
- **Test it.** `node scripts/check-preview-lock.mjs https://preview.<project>.pages.dev` must say `let in without password: 0/4 (0%)`. To look at the locked pages: `KZ_SEE_AUTH=x:<password> node tools/kz-see/kz-see.mjs https://preview.<project>.pages.dev` (or the flag `--auth x:<password>`), then open the PNGs.
- **Lighthouse SEO** is read from a local `dist/` build (`kz-see ./dist --lighthouse`). On the preview it scores about 69 on purpose, because the preview says `noindex`.
- **The password never goes in the repo, a commit, a log or a report.** Pass it by env var or flag at run time only.


### 8.3 npm, pnpm, and a read-only home folder

`npm install` and `npm run build` need only Node (22.13 or newer) and npm. This copy ships a `package-lock.json`, so `npm ci` gives the same versions every time. Some AI sandboxes refuse pnpm's hard links out of the project folder, which is why npm is the default here.

`~/.npm` is not always writable in a sandbox. If npm fails on its cache, use a project-local one:

```bash
npm_config_cache=./.npm-cache npm ci
```

`npm ci` accepts this lock file as it is (no `overrides` are needed). If you update dependencies and a stale Nuxt 3 tree makes `npm ci` reject an optional peer range on `@bomb.sh/tab`, add an `overrides` entry for it in `package.json` (`cac` ^7.0.0, `commander` ^11.1.0) and regenerate the lock.

### 8.4 Build output, and what never gets committed

`npm run build` writes a real `dist/` (Nitro `cloudflare-pages` preset) with `index.html` in it; there is no `.output/` here. A tool that serves `dist/` (or `build/`) and refuses links therefore finds a real folder. Do not change `nitro.preset` or `nitro.output` without checking that `dist/index.html` is still a real file in a real folder after the build.

`.nuxt`, `.output` and `dist` are all gitignored — keep it that way. `.gitignore` also blocks `*.pem`, `*.key`, `*.p12`, `.dev.vars`, `.npmrc` and `*credential*`; do not weaken those.

### 8.5 Design authority

Before you design or redesign a site, read `docs/design/DESIGN-GUIDE.md` in full and follow its steps in order. It is this starter's own design guide. In blind tests (2026-12-21) first versions built with it scored 8.2 and 8.1 of 10 on two new businesses, against 7.6 and 7.6 for the previous method, and level with respected live sites in the same session. On three earlier businesses it scored 6.9 to 7.8, so it helps but does not guarantee a stunning site.

- **Pictures:** where section 8.1b (ask first, then theirs, then generated) and the guide's step 6 differ, 8.1b decides where pictures come from. The guide decides how they are used.
- **Truth, before you hand back:** compare every claim, number, name, price, time and picture on every page with what the person gave you. Watch for "most" turned into "all", invented house rules, and another firm's name or sign in a photo. The person's own photos show their own business: do not doubt them.
- The guide is the design authority in this repo. Do not replace it with a design skill or style guide from elsewhere.

---
*This file is read by every site built from this starter — keep it accurate.*
