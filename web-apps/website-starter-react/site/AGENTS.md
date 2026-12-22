# Working on this site

A content website made with React, Vite, React Router and Tailwind. Every page is written as a
finished HTML file when the site is built. No server program makes pages, and a visitor gets no
script unless the page holds a part that needs one. Node 22.13 or newer.

**Before building or changing the look of any page, read and follow
[docs/design/DESIGN-GUIDE.md](docs/design/DESIGN-GUIDE.md).** Its plan comes before the code.

## Commands

| Command | What it does |
| --- | --- |
| `npm ci` | install |
| `npm run dev` | work on the site: port 5195, or the next free one (it prints the address) |
| `npm run build` | build into `dist/` and check it |
| `npm run preview` | serve `dist/` (port 5195 or `PORT`, else the next free one) |
| `npm test`, `npm run typecheck` | the checks of the starter |
| `npm run lighthouse` | every page as a phone, 3 runs (`-- --runs 1` for one). Needs Chrome and a build |
| `node tools/kz-see/kz-see.mjs ./dist --route /` | screenshots and checks (`tools/kz-see/README.md`, `npm ci` there once) |

## Make it yours, in this order

1. `design-tokens.json`: brand name, `siteName`, tagline, `siteUrl`, colors (`color`, `colorDark`), fonts.
2. `public/logo.svg` (or set `logo` to `""` for a text name and delete the file). It is also the tab icon.
3. `public/og-card.png`: the picture shown when a page is shared, 1200 by 630. Another name or
   type: change `shareCard` in `site.config.ts`.
4. `site.config.ts`: `menu`, `locale`, `shareCard` (its `alt` too), `contact`.
5. `content/`: your pages. `pictures/`: your photos.
6. `.env.example`: what to set in the host's settings.

### Removing the samples

Delete `pictures/sample-hills.jpg`, `content/about.md` and `content/services/`. Write your own
`content/index.mdx` and `content/contact/index.mdx`. Take removed pages out of `menu`.
Keep `content/404.md`, `content/contact/sent.md` and `failed.mdx` (change their words).

## Pages

A file in `content/` is a page: `content/news.md` is `/news/`, `content/shop/index.mdx` is `/shop/`.
A file or folder starting with `_` is left out. Every page starts with:

```
---
title: News
description: One or two sentences about this page.
---
```

Optional: `image` (a file name in `pictures/`, used when shared), `imageAlt`, `noindex: true`,
`order` (place in a `<PageList under="/shop/" />`). Exactly one `# Heading` per page; a page with
`<Hero>` has none, the Hero draws it. Links end with a slash: `[About](/about/)`.

## Composing a page from sections

`.md` is for text. `.mdx` can also use components. Put your own in `app/sections/`, any `.tsx`
file, each exported by name. They are then usable in every `.mdx` file without an import.
Layout and markup live in the section, the words in `content/`:

```tsx
// app/sections/Steps.tsx
export function Steps({ title, steps }: { title: string; steps: string[] }) {
  return (
    <section className="mx-auto max-w-6xl px-4 py-12">
      <h2 className="text-3xl">{title}</h2>
      <ol>{steps.map((s) => <li key={s}>{s}</li>)}</ol>
    </section>
  )
}
```

```
<Steps title="How it works" steps={['Call us', 'We visit', 'Done']} />
```

The starter styles only what Markdown itself makes (classes `prose-h2`, `prose-p`, ...). Your
sections get no styles from it except heading font and weight. Style them with Tailwind utilities
and brand colors (`bg-brand-bg`, `text-brand-fg`, `brand-primary`, `brand-muted`, `brand-accent`,
`brand-primaryFg`), or in `app/styles/site.css`. No fixed colors: dark mode would break.
Markdown written inside a section (with empty lines around it) gets the `prose-` classes; plain
HTML tags do not. So a plain `<a>` you write has no link color or underline: give it a class (`underline text-brand-primary`), or write the link in Markdown.

## Pictures

Put jpg, png or webp files in `pictures/`. The build makes the smaller sizes.

```
<Picture src="boat.jpg" alt="A blue boat" sizes="(min-width: 768px) 34rem, 100vw" />
```

- `alt` is required. `alt=""` only for decoration.
- `priority` on the one picture seen first (no other page picture may have it).
- `sizes` says how wide it is shown; give it for anything narrower than the screen.
- `ratio="16/9"` (or `2.4`) cuts it to a shape; `focus="50% 20%"` chooses what stays in view.
- `phone={{ src: 'boat-tall.jpg', ratio: '4/5', focus: 'center' }}` another picture or shape below
  the `md` width; each key is optional.
- With a `ratio`, do not also set a height in `className`.

## Fonts

`font.sans` (body), `font.serif` and the optional `font.heading` are CSS font lists. To host your
own, put the files in `public/fonts/` (keep their license file) and list them:

```json
"heading": "'My Display', sans-serif",
"files": [{ "family": "My Display", "src": "/fonts/my-display.woff2", "weight": 800 }]
```

`style` and `unicodeRange` are optional; a variable font has `"weight": "100 900"`. The build writes
the `@font-face` rules, a stand-in of the same size so text does not jump, and preloads the body
and heading files. `headingWeight` overrides the weight of headings (otherwise 700 or the file's).

## Parts and their options

Ready to use in `.mdx`. Full options: `node_modules/@kaigilb/<package>/README.md`.

| Part | Options |
| --- | --- |
| `Hero` | `title`, `subtitle`, `ctaLabel`, `ctaTo`, `picture={<Picture priority ... />}` |
| `Pricing` | `heading`, `plans=[{ name, price, period, features, ctaLabel, ctaTo, featured }]` |
| `ContactForm` | `labels` (every word), `turnstileSiteKey`; fields are set in `site.config.ts` |
| `PageList` | `under="/shop/"` |
| `OtherWays` | the email and phone of `site.config.ts`, nothing when both are empty |
| `Island` | `name`, `props`, `eager` |

## Alive parts: use the lowest level that works

1. **No script.** A link, a `<details>` for open and close, CSS for hover, a plain form. Most parts.
2. **A small plain script**, when a little behaviour is needed: give the element `data-enhance="name"`
   and write `app/enhance/name.ts`. It runs after the page is loaded. At most 5 KB compressed per page.
3. **React in the browser (island)**, only for real state (a calculator, a filter): default export
   in `app/islands/name.tsx`, then `<Island name="name" props={{ start: 3 }} />`. The page holds the
   finished HTML; React loads near the view (`eager`: at once). Props are plain data. At most 130 KB.

## The gates: what the build refuses, and the fix

| Gate | Refuses | Fix |
| --- | --- | --- |
| G1 finished page | no or two `h1`, missing title, description or share tags, under 40 words (5 on 404, sent, failed) | complete the frontmatter; one heading; write more |
| G2 scripts | a script without its part, a part without its script, inline or `on...` scripts, too large | add `app/enhance/name.ts` or `app/islands/name.tsx`; no `<script>` in content; make it smaller |
| G3 pictures | no width, height or alt; first picture lazy; two `priority`; over 400 KB; missing file | use `<Picture>`; set `priority` once |
| G4 links | a link or `#anchor` that leads nowhere, a page link without closing slash | correct the address or add the page |
| G5 found | two pages with the same title or description | give each its own |
| G6 instantly | a stylesheet or font from another site, meta refresh, HTML over 100 KB compressed | host fonts yourself; split the page |
| G7 made yours | the starter's logo, share picture, sample picture or text, or brand name still there | replace or remove them (above). Only a warning while the address is `https://example.com` |

The build also stops when a color pair cannot be read. Add your own pairs to `contrastPairs` in
`site.config.ts` (`{ name: 'yellow band', fg: '#17240f', bg: 'accent' }`, `large: true` for big text).

## Publishing and the contact form

Set `SITE_URL` (or `identity.siteUrl`) to your address. Publish `dist/`, for example on Cloudflare
Pages with `functions/` beside it.

The form's server part is `functions/api/contact.ts`. Set in the host's settings:
`RESEND_API_KEY`, `CONTACT_TO_EMAIL`, `CONTACT_FROM_EMAIL`, `TURNSTILE_SECRET_KEY`, and at build
time `TURNSTILE_SITE_KEY`. The bot check is closed by default: without `TURNSTILE_SECRET_KEY`
nothing is sent, unless you set `CONTACT_BOT_CHECK=off` (then only a hidden field stops programs).
With Turnstile on, a visitor with scripts off cannot send, because Turnstile is a script. So fill
in `contact.email` or `contact.phone`: the contact page, the failed page and the footer show them.

## Good to know about dev

A new file in `content/` is drawn in the browser until you restart `npm run dev`. Dev has no
`/api/contact`, so sending there shows the failed line.
