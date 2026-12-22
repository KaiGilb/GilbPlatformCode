# @kaigilb/gilbwebsitecode-react-grain-overlay

## What this is

A faint film grain fixed over the whole page. It takes no clicks and screen readers do not see it.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not animated. Not drawn on paper or in forced colours.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/grain-overlay/kaigilb-gilbwebsitecode-react-grain-overlay-0.1.0.tgz
```

```tsx
import { GrainOverlay } from "@kaigilb/gilbwebsitecode-react-grain-overlay";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `zIndex?` | default 30 |

All text you pass is drawn as text.

## Theme

It has no theme variables.

## Source

Ported from web-units/grain-overlay. Class names start with `gw-`.
