# @kaigilb/gilbwebsitecode-react-site-footer

## What this is

A site's footer: brand and tagline, link lists, contact details, social links as words, and a bottom line with the copyright and legal links.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

No icons for social networks, and no newsletter form.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/site-footer/kaigilb-gilbwebsitecode-react-site-footer-0.1.0.tgz
```

```tsx
import { SiteFooter } from "@kaigilb/gilbwebsitecode-react-site-footer";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `brandName` | required |
| `tagline?, brand?` | `brand` replaces the name paragraph |
| `links?, navLabel?` | one list of `{ label, href, external? }`; its name is `Footer` by default |
| `columns?` | `{ heading, links }[]`, several lists under headings |
| `contact?, contactHeading?` | `{ address?: string[], phone?, email? }` |
| `social?, socialHeading?` | `{ label, href }[]`, plain links with their words |
| `legal?, legalLabel?` | links in the bottom line |
| `copyrightName?, year?` | `year` defaults to the year the page was built |
| `endLink?` | a link at the right of the bottom line |
| `linkComponent?` | your router's link; it gets `to` |
| `maxWidth?` | inner width, default `1400px` |
| `headingLevel?` | of the column headings, `2` (default) or `3` |

All text you pass is drawn as text.

Give `year` if the page must read the same whenever it is built. Words such as `Contact` and `Follow` are English by default: pass your own.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-bg` | `transparent` |
| `--site-block-muted` | `#6b7280` |
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-focus` | `var(--site-block-accent, #2563eb)` |
| `--site-block-accent` | `#2563eb` |
| `--site-block-heading-weight` | `600` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-motion` | `150ms` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/site-footer. Class names start with `gw-`.
