# @kaigilb/gilbwebsitecode-react-site-logo

## What this is

One link with an optional logo picture and an optional wordmark; the site's name is the link's name.

It needs no script in the visitor's browser: the built page is finished HTML and CSS.

## What this is not

Not a header or a menu.

## How to take it

Put the packed file in your site's `vendor/` folder, then:

```
npm install ./vendor/site-logo/kaigilb-gilbwebsitecode-react-site-logo-0.1.0.tgz
```

```tsx
import { SiteLogo } from "@kaigilb/gilbwebsitecode-react-site-logo";
```

Your build must handle a CSS import from a package (Vite does). The package holds TypeScript source. React 19.

## What you pass

| Prop | Meaning |
|---|---|
| `name` | required |
| `href?, external?` | default `/` |
| `logoSrc?, logoAlt?, logoWidth?, logoHeight?` | default 32 by 32, drawn 2rem tall |
| `picture?` | your own picture, instead of `logoSrc`; give it an empty alt |
| `wordmark?` | `always` (default), `when-no-logo`, `never` |
| `decorative?` | the picture only, hidden, with no link |
| `linkComponent?` | your router's link; it gets `to` |

All text you pass is drawn as text.

## Theme

The part reads these variables; without them it uses the fallback.

| Variable | Fallback |
|---|---|
| `--site-block-accent` | `#2563eb` |
| `--site-block-focus` | `var(--site-block-accent, #2563eb)` |
| `--site-block-print-fg` | `#1a1a1a` |

## Source

Ported from web-units/site-logo. Class names start with `gw-`.
