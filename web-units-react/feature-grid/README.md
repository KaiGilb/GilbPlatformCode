# @kaigilb/gilbwebsitecode-react-feature-grid

## What this is

A grid of equal tiles, one per point an offering makes: a short title, a line or two, an optional icon and picture.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a table of comparisons, and the tiles are not links.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/feature-grid/kaigilb-gilbwebsitecode-react-feature-grid-0.1.0.tgz
```

```tsx
import { FeatureGrid } from "@kaigilb/gilbwebsitecode-react-feature-grid";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `features` | `{ title, description, icon?, image?, imageAlt?, imageWidth?, imageHeight?, picture? }[]`. `imageAlt` defaults to empty: the title says what the tile is |
| `heading?` |  |
| `headingLevel?` | `2` (default) or `3`. Titles are one lower; without a heading they take this level |
| `align?` | `center` (default) or `start` |
| `layout?` | `tiles` (default), `plain` (no boxes), `rows` (title left, text right) |
| `columns?` | `auto`: no tile is left alone on a row. Not used by `rows` |
| `priority?` | For the grid that opens a page: the first row's `image` pictures (three; one in `rows`) load at once, the first with high priority. With your own `picture` nodes, set the loading on them yourself |

All text you pass is drawn as text.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-heading-weight` | `600` |
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-muted` | `#4b5563` |
| `--site-block-radius-lg` | `0.5rem` |
| `--site-block-radius` | `0.375rem` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/feature-grid. Class names start with `gw-`.
