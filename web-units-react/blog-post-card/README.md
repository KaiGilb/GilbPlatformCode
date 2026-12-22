# @kaigilb/gilbwebsitecode-react-blog-post-card

## What this is

One post of a blog in a list: cover, date, title, excerpt, tags and reading time. The title is the one link and covers the whole card, so there is one tab stop.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not the list and not the post. It counts no reading time. Text in the card cannot be selected with the mouse, because the link lies over it.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/blog-post-card/kaigilb-gilbwebsitecode-react-blog-post-card-0.1.0.tgz
```

```tsx
import { BlogPostCard } from "@kaigilb/gilbwebsitecode-react-blog-post-card";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `title, to` | required |
| `excerpt?, date?` | `date` such as `2026-05-28` |
| `formatDate?` | default month/day/year in UTC (`5/28/2026`); pass your own for another language. It works only where React draws the page |
| `image?, imageAlt?, imageWidth?, imageHeight?, picture?` | the cover; `imageAlt` defaults to the title, `""` marks decoration |
| `tags?` | words |
| `readingTime?` | your words, for example `3 min read` |
| `headingLevel?` | `2`, `3` (default) or `4` |
| `layout?` | `card` (default), `row`, `featured` |
| `linkComponent?` | your router's link; it gets `to` |

All text you pass is drawn as text.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-muted` | `#4b5563` |
| `--site-block-radius-lg` | `0.5rem` |
| `--site-block-motion` | `150ms` |
| `--site-block-accent` | `#2563eb` |
| `--site-block-heading-weight` | `500` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-focus` | `var(--site-block-accent, #2563eb)` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/blog-post-card. Class names start with `gw-`.
