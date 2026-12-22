# @kaigilb/gilbwebsitecode-react-faq

## What this is

Questions that open their answers in place, on the browser's own `details` and `summary`. It works with scripts off.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a search, and only one question at a time is not enforced.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/faq/kaigilb-gilbwebsitecode-react-faq-0.1.0.tgz
```

```tsx
import { Faq, faqPageData } from "@kaigilb/gilbwebsitecode-react-faq";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `items?` | `{ q, a }[]`, plain text |
| `groups?` | `{ heading, items }[]`, drawn after `items` |
| `heading?, headingLevel?` | `2` (default) or `3`; group headings are one lower |
| `openFirst?` | the first question is open |
| `align?` | heading alignment, `start` (default) or `center` |
| `icon?` | `plus-cross` (default) or `plus-minus`: what the plus turns into when open |
| `scrollMarginTop?` | a CSS length, so a question reached by Tab stops clear of a fixed header |

All text you pass is drawn as text.

The sign is two bars, 20 px wide, in both looks. The Vue unit draws its default sign as a small text `+`; this one is larger on purpose.

`faqPageData(itemsOrGroups)` returns the FAQPage structured data (schema.org) for your page's head. The part draws none. Write it with `JSON.stringify(data).replace(/</g, "\\u003c")` inside a `script type="application/ld+json"`, so a `<` in an answer cannot end the tag.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-heading-weight` | `600` |
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-muted` | `#4b5563` |
| `--site-block-focus` | `var(--site-block-accent, #2563eb)` |
| `--site-block-accent` | `#2563eb` |
| `--site-block-motion` | `150ms` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/faq. Class names start with `gw-`.
