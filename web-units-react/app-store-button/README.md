# web app-store-button (React)

A "Get the app" link to an app store. It draws nothing without an address. **No script.** React 19 draws it. Ported from web-units/app-store-button.

```tsx
import { AppStoreButton } from "@kaigilb/gilbwebsitecode-react-app-store-button";

<AppStoreButton href="https://apps.example.test/app/id1" />
```

The default mark before the words is an Apple glyph, as in the Vue unit. It is Apple's trademark, and this is not an official store badge: pass `icon={null}` to draw none, pass your own, or use the store's artwork under the store's rules.

## What you pass

| Prop | Meaning |
|---|---|
| `href?` | the store address; empty or missing draws nothing |
| `label?` | the visible words, default "Get the app" |
| `ariaLabel?` | a longer name for screen readers; keep the visible words inside it |
| `variant?` | `header` (default) or `inline` |
| `location?` | where on the page the button is, default "header"; sent with `onClick` |
| `icon?` | the mark before the words; `null` draws none |
| `onClick?` | only where React runs: `{ href, label, location }`. It never delays the link |

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-app-store-button`. Pack the unit from a clone of this repository at a commit (`cd web-units-react/app-store-button && npm pack`), keep the packed file in the site's repository and install that file. The package ships TypeScript source and its own CSS file, so the site's build tool compiles both (Vite does).

## Theme

`--site-block-accent`, `--site-block-on-accent`, `--site-block-radius`, `--site-block-motion`, `--site-block-print-fg`. Check that the words reach 4.5 to 1 on the accent.

## Different from the Vue unit

- The link darkens a little on hover. The Vue unit faded it to 0.9, which took white words on the default accent under 4.5 to 1.
- New: the `icon` prop.
- The `click` event is `onClick`; on a page without React nothing is told, so measure clicks with the site's own script.
