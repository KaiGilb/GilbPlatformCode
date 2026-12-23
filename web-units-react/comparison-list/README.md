# @kaigilb/gilbwebsitecode-react-comparison-list

## What this is

What is typical against what you do, one row per topic; three columns from 768 px, one card per row under that.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a general table: two columns of answers only. An empty list draws nothing.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/comparison-list/kaigilb-gilbwebsitecode-react-comparison-list-0.1.0.tgz
```

```tsx
import { ComparisonList } from "@kaigilb/gilbwebsitecode-react-comparison-list";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `rows` | `{ topic, them, us }[]` |
| `themLabel, usLabel` | the columns' full names, also read to screen readers |
| `themShort?, usShort?` | short labels for phones |
| `headingLevel?` | of the topics, `2` to `6`, default `3` |
| `rowAttrs?` | attributes put on the header and every row |

All text you pass is drawn as text.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-muted` | `#4b5563` |
| `--site-block-accent` | `#2563eb` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-heading-weight` | `600` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/comparison-list. Class names start with `gw-`.
