# Brand setup — rebrand a fork in ≤ 1 hour

The starter's brand is **one file**: `design-tokens.json` (validated by `design-tokens.schema.json`).
Editing it rebrands the whole site — colors, fonts, type scale, radius, shadows, motion — plus the
site name, tagline, and logo. No `.vue` edits. (Acceptance: SiteDeliverySpeed ≤ 1 working hour.)

## Steps

1. **Identity** — set `brand.identity.siteName`, `tagline`, and `logoAlt`.
2. **Logo** — drop the client's `logo.svg` into `public/` and point `brand.identity.logo` at it
   (e.g. `/logo.svg`). Set it to `""` to fall back to a text wordmark.
3. **Colors** — set `brand.color.*` (hex). Keep AA contrast: `muted`/`fg` on `bg` ≥ 4.5:1 (the gate checks `colorDark` the same way).
   (`success`/`danger` are semantic state colors — usually leave as sensible defaults.)
   **Dark palette (required)** — also set `brand.colorDark` (same 8 keys): a designed dark palette from the
   same brand world, not an inversion. Near-black ground with a hue (not `#000`), off-white text (not `#fff`),
   the primary lightened, `primaryFg` dark enough to read on it. It applies under `prefers-color-scheme: dark`
   with no JavaScript. If you omit it, the site stays light in both schemes. Check it in kz-see's dark
   captures (`--schemes light,dark`) and open the PNGs.
4. **Fonts** — set `brand.font.sans` / `serif`. If using a web font, add the `<link>` in a layout
   or via `@nuxtjs/google-fonts` (add the module if needed).
5. **Type / radius / shadow / motion** — tune `brand.type` (baseSize, scaleRatio, lineHeight),
   `brand.radius`, `brand.shadow`, `brand.motion` to taste.
   Choose the colours, fonts and type scale by `docs/design/DESIGN-GUIDE.md` (step 5); these steps only say where the values go.
6. **Validate** — `npm run tokens:validate` (CI runs this too).
7. **Social share card** — see "Social share card (Open Graph)" below. **Required before the first
   production deploy.**
8. **Preview** — `npm run dev`, check the header logo, hero, buttons, cards, footer.
9. **Build** — `npm run build` and confirm `npm run lighthouse` still ≥ 95.

## Social share card (Open Graph)  — OGCARD_BRANDED_01 / OGCARD_8BIT_01 / OGCARD_LOCALE_01 / OGCARD_GATE_01

This is the image Facebook / X / LinkedIn / iMessage show when someone shares a link to the site.
A blank card is invisible in local dev and
only surfaces when a real person shares a real link — so it is a **pre-launch gate, not a "fix later".**

- **The starter ships a NEUTRAL default card** (grey, no text, no name), so a new site never shows the
  starter's own name when shared. With ImageMagick installed, editing `design-tokens.json` (siteName +
  tagline + colours) and running **`npm run og:default-cards`** gives an on-brand text card per locale;
  commit the PNGs (`public/og-card.png`, `public/og-card-<code>.png`). Without ImageMagick the neutral
  card stays and the build says so in one line. Per-locale taglines come from
  `brand.identity.taglineByLocale` (falls back to `tagline`).
- **⚠️ OGCARD_BRANDED_01 — replace the tokenized default with REAL branded imagery before the first
  production deploy.** The tokenized text-card is a safe starting point, *not* a finished production
  card. Compose a real 1200×630 card (brand art / wordmark / tagline), export it **8-bit sRGB**, and
  overwrite `public/og-card*.png`. Do **not** ship a site whose share card is just the tokenized
  placeholder. (The retired blank `og-default.png` name must never come back as a live image.)
- **8-bit only (OGCARD_8BIT_01).** Every PNG under `public/` must be 8-bit sRGB — 16-bit PNGs render
  **blank** in FB/LinkedIn/iMessage. The card generators force this; for a hand-added image use
  `magick in.png -depth 8 -colorspace sRGB out.png`.
- **The build gate (OGCARD_GATE_01) enforces it.** `npm run build` and CI run
  `npm run check:og-8bit`, which **fails the build** if any 16-bit PNG exists under `public/`.
- **Meta wiring is automatic.** The `useSocialCard()` composable (`composables/og.ts`) emits an
  absolute `og:image` + a mirrored absolute `twitter:image` + width/height/type/alt +
  `og:locale:alternate` on every page — do not hand-inline `ogImage` in a page's `useSeoMeta`.
- **Locales:** add a row to `LOCALES` in `scripts/og-gen/build-default-cards.ts` and to `OG_LOCALES`
  in `composables/og.ts` whenever you add/remove an i18n locale, then rerun `npm run og:default-cards`.

## What reads the tokens

| Consumer | How |
|---|---|
| Tailwind utilities (`bg-brand-primary`, `shadow-md`, …) | `tailwind.tokens.cjs` preset (generated from the JSON); colours are `rgb(var(--brand-*) / <alpha-value>)`, the variables written by `scripts/brand-vars.cjs` (`color` on `:root`, `colorDark` in a `prefers-color-scheme: dark` block) |
| Site identity (header/footer/logo, `<title>`, OG, schema) | `app.config.ts` → `useAppConfig().brand` + `nuxt.config.ts` |
| **Transactional email** (contact form) | `workers/brand-email.ts` reads the JSON directly (non-Tailwind path) |
| Building blocks (GilbPlatformCode web-units/, packed copies in `vendor/`) | the `--site-block-*` variables, mapped once from the brand tokens in `assets/css/main.css` — never hardcoded values |

This is the JSON-source-of-truth model: one file, two binding mechanisms (Tailwind preset +
direct JSON read).
