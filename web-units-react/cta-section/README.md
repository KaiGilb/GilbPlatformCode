# @kaigilb/gilbwebsitecode-react-cta-section

## What this is

A full-width band with a heading, an optional line and a link to the next step.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a form and not a popup.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/cta-section/kaigilb-gilbwebsitecode-react-cta-section-0.1.0.tgz
```

```tsx
import { CtaSection } from "@kaigilb/gilbwebsitecode-react-cta-section";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `title, ctaLabel` | required |
| `subtitle?` |  |
| `ctaTo?` | default `/contact/` |
| `linkComponent?` | your router's link; it gets `to`. Default a plain `<a href>` |
| `secondaryLabel?, secondaryTo?` | a quiet second link, drawn only with both |
| `tone?` | `accent` (default), `quiet`, `picture` (under a shade; without a picture the band stays `accent`) |
| `image?, imageAlt?, imageWidth?, imageHeight?, picture?` | the background picture. `imageAlt` defaults to empty (decoration) |
| `headingLevel?` | `1`, `2` (default) or `3` |
| `align?` | `center` (default) or `start` |

All text you pass is drawn as text.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-accent` | `#2563eb` |
| `--site-block-heading-weight` | `700` |
| `--site-block-on-accent` | `#ffffff` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-on-accent-soft` | `var(--site-block-on-accent, #ffffff)` |
| `--site-block-radius` | `0.375rem` |
| `--site-block-motion` | `150ms` |
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-muted` | `#4b5563` |
| `--site-block-cover-shade-color` | `#000000` |
| `--site-block-cover-shade` | `0.6` |
| `--site-block-cover-fg` | `#ffffff` |
| `--site-block-cover-muted` | `#f3f4f6` |
| `--site-block-focus` | `var(--site-block-accent, #2563eb)` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/cta-section. Class names start with `gw-`.
