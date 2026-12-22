# @kaigilb/gilbwebsitecode-react-titled-section

## What this is

A band with an optional ornament, a heading, a short rule, then your own content.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a layout system.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/titled-section/kaigilb-gilbwebsitecode-react-titled-section-0.1.0.tgz
```

```tsx
import { TitledSection } from "@kaigilb/gilbwebsitecode-react-titled-section";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `title` | required |
| `children?` | your content |
| `headingLevel?` | `h1`, `h2` (default) or `h3` |
| `tone?` | `bg` (default) or `alt` |
| `padding?` | `lg` (default) or `sm` |
| `align?` | `center` (default) or `start` |
| `rule?` | default on |
| `ornamentSrc?, ornamentWidth?, ornamentHeight?` | a small decorative picture above the heading |
| `maxWidth?` | default `1140px` |
| `id?` | of the section |

All text you pass is drawn as text.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-bg` | `transparent` |
| `--site-block-surface-alt` | `#e5e5e5` |
| `--site-block-section-title-size` | `39px` |
| `--site-block-display-font` | `var(--site-block-heading-font, inherit)` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-section-title-weight` | `var(--site-block-heading-weight, 400)` |
| `--site-block-heading-weight` | `400` |
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-accent` | `#2563eb` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/titled-section. Class names start with `gw-`.
