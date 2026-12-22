# @kaigilb/gilbwebsitecode-react-image-gallery

## What this is

A set of pictures as a grid, one large with the rest around it, or columns of pictures at their own heights.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a lightbox: a picture does not open larger, and nothing moves.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/image-gallery/kaigilb-gilbwebsitecode-react-image-gallery-0.1.0.tgz
```

```tsx
import { ImageGallery } from "@kaigilb/gilbwebsitecode-react-image-gallery";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `images` | `{ src, alt, caption?, width?, height?, picture? }[]` |
| `heading?, headingLevel?` | `2` (default) or `3` |
| `layout?` | `grid` (default), `featured` (the first picture takes two columns and two rows), `masonry` (CSS columns) |

All text you pass is drawn as text.

`masonry` fills the first column from the top, then the next. Screen readers and the Tab key follow your order, which is down each column, not across. Give `width` and `height` so nothing jumps while pictures load. `featured` looks best with 5 pictures (or 5 plus a multiple of 4) on a wide screen; other numbers leave the last row part filled. With only a few pictures, `masonry` may leave its last column empty.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-heading-weight` | `600` |
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-radius` | `0.375rem` |
| `--site-block-muted` | `#4b5563` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/image-gallery. Class names start with `gw-`.
