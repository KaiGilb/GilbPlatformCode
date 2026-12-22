# @kaigilb/gilbwebsitecode-react-double-bezel

## What this is

A two-shell mount for a picture, a screenshot or a `DeviceFrame`.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a card: it adds no padding around text.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/double-bezel/kaigilb-gilbwebsitecode-react-double-bezel-0.1.0.tgz
```

```tsx
import { DoubleBezel } from "@kaigilb/gilbwebsitecode-react-double-bezel";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `children?` | what is mounted |
| `tint?` | a CSS colour over the outer shell |
| `tintAlpha?` | 0 to 1, default 0.16 |
| `onDark?` | a dark mount, for a dark band in a light page and for a dark page |

All text you pass is drawn as text.

With `onDark` the mount is dark in light and dark themes, and text you put straight in it is light. Content that sets its own colours keeps them. In a current browser the two faces take the hue of the text colour, held dark; an older one uses the fallback greys. The Vue unit gives a light mount in a dark theme.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-bg` | `#ffffff` |
| `--site-block-device-lift` | `white` |
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-shadow-lg` | `0 16px 40px -8px rgb(0 0 0 / 0.12)` |
| `--site-block-bezel-highlight` | `rgb(255 255 255 / 0.55)` |
| `--site-block-bezel-shell-dark` | `#3a3a3a` |
| `--site-block-bezel-line-dark` | `rgb(255 255 255 / 0.16)` |
| `--site-block-bezel-core-dark` | `#2c2c2c` |
| `--site-block-bezel-text-dark` | `#ffffff` |
| `--site-block-bezel-highlight-dark` | `rgb(255 255 255 / 0.14)` |
| `--site-block-bezel-edge-dark` | `rgb(255 255 255 / 0.1)` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/double-bezel. Class names start with `gw-`.
