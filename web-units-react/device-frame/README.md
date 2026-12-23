# @kaigilb/gilbwebsitecode-react-device-frame

## What this is

A browser window or a phone around a real screenshot; a link when `url` is given.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a mockup maker: it draws no content of its own.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/device-frame/kaigilb-gilbwebsitecode-react-device-frame-0.1.0.tgz
```

```tsx
import { DeviceFrame } from "@kaigilb/gilbwebsitecode-react-device-frame";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `image?, alt?` | the screenshot and what it shows |
| `picture?` | your own picture, instead of `image` |
| `device?` | `browser` (default) or `iphone` |
| `chrome?` | `island` (default) or `bezel` |
| `domain?` | text of the address pill |
| `imagePhone?` | a smaller picture under 640 px (browser only) |
| `url?` | opens in a new tab |
| `eager?` | load at once, for the first picture on a page |
| `imageWidth?, imageHeight?` | browser capture size |
| `phoneWidth?, phoneHeight?` | default 780 by 1688 |

All text you pass is drawn as text.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-motion` | `150ms` |
| `--site-block-bg` | `#ffffff` |
| `--site-block-device-lift` | `#ffffff` |
| `--site-block-fg` | `#1a1a1a` |
| `--site-block-muted` | `#4b5563` |
| `--site-block-device-body` | `#1c1c1e` |
| `--site-block-device-rim` | `rgb(255 255 255 / 0.14)` |
| `--site-block-device-edge` | `#0b0b0c` |
| `--site-block-device-shadow` | `rgb(0 0 0 / 0.55)` |
| `--site-block-device-button` | `#2a2a2c` |
| `--site-block-device-screen` | `#f6f1e8` |
| `--site-block-device-statusbar` | `#e8e6e2` |
| `--site-block-device-island` | `#000` |
| `--site-block-focus` | `var(--site-block-accent, #2563eb)` |
| `--site-block-accent` | `#2563eb` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/device-frame. Class names start with `gw-`.
