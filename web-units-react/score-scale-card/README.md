# @kaigilb/gilbwebsitecode-react-score-scale-card

## What this is

Cards with a big figure, and on a scored card a bar that marks what is typical and where you are.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a chart library, and it computes no score.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/score-scale-card/kaigilb-gilbwebsitecode-react-score-scale-card-0.1.0.tgz
```

```tsx
import { ScoreScaleCard, statGrid, scaleSentence, pct } from "@kaigilb/gilbwebsitecode-react-score-scale-card";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `items` | `{ value, title?, what?, label?, scale?: { min, max, typical, typicalAt, ours, oursAt } }[]` |
| `headingLevel?` | of the titles, default `3` |
| `cardAttrs?` | attributes on every card |
| `rangeText?` | opening words of the screen-reader sentence, English by default. It works only where React draws the page |

All text you pass is drawn as text.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-radius-lg` | `1.5rem` |
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-accent` | `#2563eb` |
| `--site-block-muted` | `#4b5563` |
| `--site-block-heading-font` | `inherit` |
| `--site-block-heading-weight` | `600` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/score-scale-card. Class names start with `gw-`.
