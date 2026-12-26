# Working on this site

A content website made with React, Vite, React Router and Tailwind. Every page is written as a finished HTML file when
the site is built. No server program makes pages, and a visitor gets no script unless the page holds a part that needs
one. Node 22.13 or newer.

**Before building or changing the look of any page, read and follow
[docs/design/DESIGN-GUIDE.md](docs/design/DESIGN-GUIDE.md).** Its plan comes before the code.

## Commands

| Command | What it does |
| --- | --- |
| `npm ci`, `npm run dev` | install; work on the site: port 5195 or the next free one |
| `npm run build`, `npm run typecheck` | build into `dist/` and check it; check your own sections. That is enough for a site's own pages and sections. `npm test` checks the starter itself: run it after any change in `scripts/`, `test/`, `functions/`, `workers/`, the starter's own files in `app/`, `package.json`, `vite.config.ts` or `vite.browser.config.ts` |
| `npm run preview` | serve `dist/` (port 5195 or `PORT`, else the next free one) |
| `npm run lighthouse` | every sitemap page as a phone (`-- --runs 1`, `-- /404.html` for others). Uses Google Chrome, or the browser of kz-see where Chrome does not start |
| `node tools/kz-see/kz-see.mjs ./dist --route /` | pictures, errors, accessibility, with `--lighthouse` the scores. Works inside a chat's sandbox too, so do not write a browser script of your own. Ends by itself within 2 minutes and names what is missing (`tools/kz-see/README.md`, `npm ci` there once) |

A new file in `content/` is drawn in the browser until you restart `npm run dev`. Dev has no `/api/contact`.

## Make it yours, in this order

1. `design-tokens.json`: brand name, `siteName`, tagline, `siteUrl`, colors (`color`, `colorDark`), fonts.
2. `public/logo.svg`, also the tab icon (or set `logo` to `""`, delete it: text name, a letter icon or your `public/icon.svg`).
3. `words/en.json`: the menu (below) and the fixed words. `site.config.ts`: `locales`, `contact`.
4. `content/`: your pages and posts; `pictures/`: your photos; `.env.example`: the host's settings.

**Removing the samples:** delete `pictures/sample-*.jpg`, `content/about.md`, `content/services/` and `content/blog/`. Write your own
`content/index.mdx` and `content/contact/index.mdx`. Take removed pages out of the menu in `words/`. Keep
`content/404.md`, `content/contact/sent.md` and `failed.mdx`; change their words and links.

## Pages

A file in `content/` is a page: `content/news.md` is `/news/`, `content/shop/index.mdx` is `/shop/`. A file or folder
starting with `_` is left out. `content/blog/` holds posts (below). Every page starts with:

```
---
title: News
description: One or two sentences about this page.
---
```

Optional: `image` (a file name in `pictures/`, used when shared), `imageAlt`, `noindex: true`, `order` (place in a
`<PageList under="/shop/" />`). Never use `noindex` to hide a preview: that is the preview lock (Publishing), and the
build refuses it on a front page. Exactly one `# Heading` per page; a page with `<Hero>` has none, the Hero draws it.
Links end with a slash: `[About](/about/)`.

## Composing a page from sections

`.md` is for text; `.mdx` can also use components. Your own go in `app/sections/*.tsx`, exported by name, usable in every
`.mdx` without an import. Markup lives in the section, words in `content/`:

```tsx
// app/sections/Steps.tsx
export function Steps({ title, steps }: { title: string; steps: string[] }) {
  const items = steps.map((s) => <li key={s}>{s}</li>)
  return <section className="mx-auto max-w-6xl px-4 py-12"><h2 className="text-3xl">{title}</h2><ol>{items}</ol></section>
}
```

Use it as `<Steps title="How it works" steps={['Call us', 'We visit', 'Done']} />`. A section may `import { Picture }
from '../parts/Picture'` (add `zoom` to open it full screen) and `import { A } from '../parts/A'` for links.

The starter styles only what Markdown itself makes (classes `prose-h2`, `prose-p`, ...). Your sections get no styles from it except heading
font and weight. Style them with Tailwind utilities and brand colors (`bg-brand-bg`, `text-brand-fg`, `brand-primary`, `brand-muted`; on an
accent fill `bg-brand-accent text-brand-accentFg`), or in `app/styles/site.css`, which wins over the starter's and the parts' rules with the
same selector. No fixed colors: dark mode would break. A color of your own, such as a photo's ground (`tools/pictures/ground-color.mjs`),
goes in `color.fields` of `design-tokens.json`: `"night": { "color": "#102030", "text": "#fff" }` is `var(--brand-field-night)` and
`-night-text` (contrast checked; `"oak": "#d8c3a5"` for a color alone; `colorDark.fields` for night values). Markdown inside a section (with
empty lines around it) gets the `prose-` classes; plain HTML tags do not. A plain `<a>` with no class still shows as a link.

## Pictures

Put jpg, png or webp files in `pictures/`; the build makes the smaller sizes.

```
<Picture src="boat.jpg" alt="A blue boat" sizes="(min-width: 768px) 34rem, 100vw" />
```

- `alt` is required (`""` only for decoration). `priority` on the one picture seen first.
- `sizes` says how wide it is shown; give it for anything narrower than the screen.
- `ratio="16/9"` (or `2.4`) cuts it to a shape, `focus="50% 20%"` chooses what stays in view; with a
  `ratio`, set no height in `className`.
- `phone={{ src: 'boat-tall.jpg', ratio: '4/5', focus: 'center' }}` another picture or shape below
  the `md` width; each key is optional.

## Fonts
`font.sans` (body), `font.serif` and `font.heading` (optional) are CSS font lists. To host your own, put the files in
`public/fonts/` with their license and list them:

```json
"heading": "'My Display', sans-serif",
"files": [{ "family": "My Display", "src": "/fonts/my-display.woff2", "weight": 800 }]
```

`style`, `unicodeRange` optional; a variable font has `"weight": "100 900"`. The build writes the `@font-face` rules, a stand-in of the same
size so text does not jump, and preloads the body and heading files. Each file delays a page that opens with a photo by about 0.07 s on a
phone: host two if you can. `headingWeight` overrides the weight of headings (otherwise 700 or the file's). For the display face,
`font.display` may set `weight`, `letterSpacing`, `lineHeight`, `capitals`, `variation` (such as `'"wdth" 135'`) and `widthPerLetter` (0.2
to 1.5 em, which the scenes fit headlines with). Spacing and capitals reach `h1` to `h3`, not `h3` in a blog post.

## Parts

All are installed. Full options: `node_modules/@kaigilb/gilbwebsitecode-react-<name>/README.md` (the name in small letters with hyphens).
Those marked "code" are imported in your own `.tsx`; the rest work in `.mdx` by name. Script is what a page with the part adds, compressed.

| Part | For | Script |
| --- | --- | --- |
| `Hero` | headline, line, picture and buttons at the top of a page | none |
| `SectionHeading`, `TitledSection` | pill, headline and text; a band with a heading and your own content | none |
| `FeatureGrid`, `Pricing`, `PlanPicker`, `Faq` | tiles; plans side by side; plans as radio buttons in a form; questions that open | none |
| `ComparisonList`, `ScoreScaleCard` | typical against ours, row by row; big figures on a scale | none |
| `Testimonial(s)`, `CtaSection`, `AppStoreButton`, `BlogPostCard` | quotes by named people; one next step; store link (needs `href`); a post | none |
| `ImageGallery`, `ImageLightbox` (built in) | pictures in a grid; full-screen pictures | 1.3 KB, 8 KB on opening |
| `DeviceFrame`, `DoubleBezel`, `GrainOverlay` | browser or phone around a screenshot; a mount for a picture; film grain | none |
| `ParallaxLayer`, `Reveal`, `ScrubText`, `StickyCardDeck` | on scroll: drift, fade in (`scroll-frame`), brighten, stack | none |
| `ShimmerHeadline` | a headline with a passing highlight | 0.5 KB |
| `ContactForm`, `NewsletterSignup` (`actionUrl`), `WaitlistForm` (your `/api/waitlist`), `ShareButtons` | the forms; share and copy links | 0.9, 0.8, 2.3, 1.3 KB |
| `SiteFooter`, `SectionMenu`, `LanguageSwitcher` (all built in) | footer; header menu; language choice from three languages | 2 KB menu, 0.6 KB |
| `SiteLogo`, `MegaMenu`, `HideOnScrollHeader` (code) | logo link; large menu; header that hides on scroll | 0, 0.8, 1.2 KB |

Large scenes, full width; in your own `.tsx` import them from `../parts/scenes`. Which belong together:
[docs/design/ART-DIRECTIONS.md](docs/design/ART-DIRECTIONS.md).

| Part | For | Script |
| --- | --- | --- |
| `PosterCover` | the first screen as a poster, under the header; draws the `h1` | none |
| `HorizonCover` | a cover or closing scene over a land in layers | none |
| `SceneSlides` | large scenes side by side, swiped | 1 KB |
| `PictureMosaic` | one large tile and smaller ones | none |
| `PicturePairs` | pictures large and small, rooms, or numbered plates | none |
| `LabelledPicture` | one picture with numbered points | 0.8 KB |
| `HeldThing` | the screen holds while views of one thing change | none |
| `StickySplit` | steps beside a picture that stays | 0.6 KB |
| `BentoPanels` | facts in panels of unlike size | none |
| `ShowList` | names very large, each with its picture | 0.7 KB |
| `BigWords` | a paragraph, one number or one quote, very large | none |
| `CutShelf` | goods in a sideways row | 0.8 KB |
| `ColorBands` | full-width color bands: hours, timetable, method | none |
| `ClosingWindow` | a picture that opens to the full screen | none |
| `SlowStrip` | pictures or words drifting by | 0.6 KB |
| `NameEnding` | contact facts and the name across the foot | none |

`PosterCover`: `look` (`split`, `behind`, `low`, `claim`), `lines`, `image`, `text`, `ctaLabel`, `ground`, `ink`, `shade` (`"light"` or
`false` on dark pictures); `behind` wants a cut-out object; a second one on a page takes `headingLevel={2} priority={false}`. `PicturePairs`
`look`: `pair`, `rooms`, `plate`. `BigWords` `look`: `paragraph` (`text`), `number` (`value`, `source`), `quote` (`text`, `who`).
`ColorBands`: `bands=[{ mark, second, ground, rows, columns }]`. `HeldThing`: `steps=[{ image, title, text }]`. To end every page with the
name instead of the footer, in `app/sections/Footer.tsx`: `export { NameEndingFooter as Footer } from '../parts/scenes'`, or a
`Footer(props)` that draws `<NameEndingFooter {...props} title="..." ctaLabel="..." facts={[{ label, lines }]} />`.

Options most used: `Hero` takes `title`, `subtitle`, `eyebrow`, `ctaLabel`, `ctaTo`, `secondaryLabel`, `secondaryTo`, `picture={<Picture
priority ... />}`, `layout` (`split`, `stacked`, `cover`), `size`. `Pricing` takes `plans=[{ name, price, period, note, features, ctaLabel,
ctaTo, featured }]`. `ContactForm` fields are set in `site.config.ts`. The starter adds `PageList under="/shop/"`, `OtherWays` (the email
and phone of `site.config.ts`) and `Island`. Picture props take a file in `pictures/`. A `cover` Hero is cropped hard on a phone: give its
`Picture` `sizes="(max-width: 767px) 250vw, 100vw"`, or a tall `phone={{ src }}`.

## Header menu

`menu` in `words/<code>.json` is a list of `{ "label", "to" }`. That is enough: pages in `content/` under a section (`/services/x/`) are
listed under it by themselves, in `order`, and Blog shows the newest posts (and is left out with no posts). An item may also have
`description`, `pages` (`[{ label, to, description }]`) and `also` (places elsewhere: `[{ label, href, description, newTab }]`). `menuCta`
(`{ label, to }`) is the button in the menu, and on wide screens beside it in the header (`headerCta = false` in `site.config.ts` turns that
one off). A `to` such as `/#menu` leads to `id="menu"` on that page (per language; a missing id stops the build) and is never the current
page. The menu button shows your section; `menuButton = 'menu'` in `site.config.ts` shows the word `sectionMenu.menu`.
The section menu stays on every page and width; you may change its words, colors, corner and place in the header. Set `--header-ink` and
`--header-ground` for a header of other colors. The page's edge, for header, scenes and ending, is `--gw-edge`: set it in `site.css` on `:root`.

The footer is `SiteFooter`, filled with the menu's links, the feed and `contact` in `site.config.ts`; `footer` in the
words file may set `tagline`, `links` and `legal`. For your own, export `Footer` from a file in `app/sections/`: it gets
the same props. A full-width `<section>` ending a page sits on the footer.

## Blog

A post is a file `content/blog/<name>.md` or `.mdx`:

```
---
title: Our new workshop
description: One or two sentences, shown in the list and the feed.
date: 2026-12-01
updated: 2026-12-09        # optional
tags: [news, workshop]     # optional, as is author
image: workshop.jpg        # optional, a file in pictures/; shown on the post and when shared
imageAlt: The new workshop
draft: true                # optional: seen in `npm run dev` only
---
```

Write no `#` heading in a post: the title is the heading. The build makes `/blog/` (newest first, 12 to a page), each
post, `/blog/tag/<tag>/` and the feed `/blog/rss.xml`. With no posts there are none of these and no menu link to them.
A missing or wrong date stops the build. `content/blog/index.md` is optional: the list's `title`, `description` and
opening words. Pictures in a post (`boat.jpg` is a file in `pictures/`; the words in quotation marks are the caption):

```
![A blue boat](boat.jpg "Morning")       <!-- in the text; #wide or #full makes it larger -->
![A red boat](red.jpg#wide)

![Bow](bow.jpg)                          <!-- lines that follow each other stand side by side -->
![Stern](stern.jpg)
```

In `.mdx` also `<Picture size="wide" caption="..." />`, `<Row>` around pictures, `<Pullquote by="Kim">`. Every picture
in a post opens full screen, the cover and galleries too, unless linked or `alt=""`. Leave one out with `#no-zoom` or
`zoom={false}`; on other pages turn one on with `#zoom` or `zoom`. In `site.config.ts`: `lightbox = false` turns it
off; `blog` sets the author box, share and newsletter.

## Share cards
The build draws one (1200 by 630) for the site and each page without an `image`, from your colors, hosted heading font, logo, name and
title. Your own: `image:` on a page, or `shareCard.path` in `site.config.ts` for the site (a file in `public/`, 8-bit). No share pictures at
all: `off: true` there (a page's `image:` is then not shared either; the tab icon stays).

## Languages

`locales` in `site.config.ts`: the first is the main one, at `/`. To add Norwegian:
1. `export const locales = ['en', 'nb']`
2. Put pages in `content/nb/`, same file paths as the main language: that pairs them as
   translations (`content/about.md` and `content/nb/about.md`). `content/nb/index.mdx` is needed.
   Posts are in `content/nb/blog/`.
3. Menu and words: `words/nb.json` (menu addresses without `/nb`); another language: copy `en.json`.

In your own text write the full address (`/nb/contact/`). The header links to the same page in the other language, or
its home page. Also add `content/nb/contact/sent.md` and `failed.mdx`.

## Alive parts: use the lowest level that works

1. **No script.** A link, `<details>`, CSS for hover, a plain form. Most parts.
2. **A small plain script**: give the element `data-enhance="name"` and write `app/enhance/name.ts`. It
   runs after the page is loaded. At most 3 KB compressed for yours (the starter's have their own
   limits), 12 KB for a page; what it fetches later with `import()` may be 20 KB.
3. **React in the browser (island)**, only for real state (a calculator, a filter): default export in
   `app/islands/name.tsx`, `<Island name="name" props={{ start: 3 }} />`. The page holds the finished
   HTML; React loads near the view (`eager`: at once). Props are plain data. At most 130 KB.

## The gates: what the build refuses, and the fix

| Gate | Refuses | Fix |
| --- | --- | --- |
| G1 finished page | no or two `h1`, missing title, description or share tags, under 40 words (10 with 3 pictures that have an `alt` text; 5 on 404, sent, failed, post lists), a share card of the wrong size or 16-bit | complete the frontmatter; one heading; write more |
| G2 scripts | a script without its part, a part without its script, inline or `on...` scripts, too large | add `app/enhance/name.ts` or `app/islands/name.tsx`; no `<script>` in content; make it smaller |
| G3 pictures | no width, height or alt; first picture lazy; two `priority`; over 400 KB (full screen 1.2 MB); missing file | use `<Picture>`; set `priority` once |
| G4 links | a link or `#anchor` that leads nowhere, a page link without closing slash, a link inside a link or with no words or name | correct the address, add the page or words |
| G5 found | two pages with the same title or description, `noindex` on a front page | give each its own; remove `noindex` |
| G6 instantly | a stylesheet or font from another site, meta refresh, HTML over 100 KB compressed | host fonts yourself; split the page |
| G7 made yours | the starter's logo, sample picture or text, or brand name still there | replace or remove them (above). Only a warning while the address is `https://example.com` |
| G8 to G10 | `hreflang` not both ways; a feed that is wrong; text of or a link to a draft | same file path in both languages; rebuild, never edit `dist/`; take the draft text out |
| G11 styles | a block on a page without its style (pages get only the styles of their blocks) | keep a block's classes in its own markup; rebuild |

The build also stops when a color pair cannot be read. Add your own pairs to `contrastPairs` in `site.config.ts` (`{
name: 'yellow band', fg: '#17240f', bg: 'accent' }`, `large: true` for big text). It warns about CSS in `app/` with
letter spacing under -0.04em, or a text stroke without `paint-order: stroke fill`.

## Publishing

Follow [docs/PUBLISH.md](docs/PUBLISH.md) and [docs/OWN-DOMAIN.md](docs/OWN-DOMAIN.md). Set `SITE_URL` (or `identity.siteUrl`) to your
address. The site goes online locked: `PREVIEW_LOCK_BUILD=1` in the build command and the secret `PREVIEW_PASSWORD` (12 characters or
more); check with `node scripts/check-preview-lock.mjs <address>`. Open it only when the owner says so: take out the first, delete the
second, deploy again, test the form once more. Connect a domain after that; tell the owner first if a website or email uses it.

The contact form's server part is `functions/api/contact.ts`. Set in the host's settings: `RESEND_API_KEY`,
`CONTACT_TO_EMAIL`, `CONTACT_FROM_EMAIL`, `TURNSTILE_SECRET_KEY`, and at build time `TURNSTILE_SITE_KEY`. The bot check
is closed by default: without `TURNSTILE_SECRET_KEY` nothing is sent, unless you set `CONTACT_BOT_CHECK=off` (then only
a hidden field stops programs). With Turnstile on, a visitor with scripts off cannot send, so fill in `contact.email`
or `contact.phone`: the contact page, the failed page and the footer show them.

## Generated pictures

Only if the person wants them; their own photos come first. `node tools/pictures/make-pictures.mjs plan.json`
(`--dry-run` first: no network, no cost) uses the person's own `PICTURES_API_KEY`, never a key found on the machine.
Plan: `{ "business", "style", "pictures": [ { "id", "shows", "aspect", "alt" } ] }`, at most 12. It saves
`pictures/<id>.webp`, lists them as AI-made in `pictures/pictures-made.json`, overwrites none of the person's files.
Say which are generated. A run cut short is run again: it fetches what was ordered. To order a picture anew, delete its
file. To cut one object off a flat ground: `node tools/pictures/cut-out.mjs <file in pictures/> [--shadow keep|drop]`
writes `<name>-cut.webp`. Look at it on the new color; glass fails (`tools/pictures/README.md`).
