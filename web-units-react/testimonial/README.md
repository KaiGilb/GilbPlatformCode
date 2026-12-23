# @kaigilb/gilbwebsitecode-react-testimonial

## What this is

A quoted statement by a named person, with an optional role and small picture. `Testimonials` is the list: up to three in a row, never one left alone on a row.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a slider or carousel, and it fetches no reviews.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/testimonial/kaigilb-gilbwebsitecode-react-testimonial-0.1.0.tgz
```

```tsx
import { Testimonial, Testimonials } from "@kaigilb/gilbwebsitecode-react-testimonial";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `quote, author` | required |
| `role?` | a line under the name |
| `avatar?` | the picture's address; its text alternative is the author's name; loaded lazily |
| `picture?` | your own picture, drawn instead of `avatar` |
| `layout?` | `quote` (default), `card` (a box), `side` (a large picture beside a large quote; without a picture it is drawn as `quote`) |
| `Testimonials: items` | a list of the props above |
| `heading?, headingLevel?` | heading of the list, `2` (default) or `3` |
| `columns?` | the most in a row: `1`, `2` or `3` (default). With `2` and an odd number they stand in one column |
| `layout?` | `card` (default) or `quote` |
| `align?` | heading alignment, `center` (default) or `start` |

All text you pass is drawn as text.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-muted` | `#4b5563` |
| `--site-block-radius-lg` | `0.5rem` |
| `--site-block-heading-weight` | `600` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/testimonial. Class names start with `gw-`.
