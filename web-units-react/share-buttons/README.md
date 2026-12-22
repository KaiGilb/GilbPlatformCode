# web share-buttons (React)

A row of share links (X, Facebook, WhatsApp, Reddit, email), a copy-link button and the device's own share sheet. The links are plain anchors and work with scripts off. The two buttons need a script, so **they are not in the page until the script adds them**. React 19 draws it. Ported from web-units/share-buttons.

## Three ways it runs

1. **Scripts off:** the links. No button shows.
2. **Built page:** the site's script calls `enhanceAllShareButtons()` from `./enhance`. About 1.3 KB gzipped (`npm run check:size` fails above 2 KB). No React is needed.
3. **Web app where React runs:** the component calls the same script itself.

```tsx
import { ShareButtons } from "@kaigilb/gilbwebsitecode-react-share-buttons";

<ShareButtons url="https://example.test/blog/a-post/" title="A post" />
```

```ts
import { enhanceAllShareButtons } from "@kaigilb/gilbwebsitecode-react-share-buttons/enhance";

enhanceAllShareButtons();
```

The page's address and title are props; they are never read from the browser while the row is drawn.

## What you pass

| Prop | Meaning |
|---|---|
| `url`, `title` | the absolute address and the page title |
| `heading?` | default "Share"; empty draws none |
| `shareOn?`, `newTabText?` | the parts of each link's name |
| `copyLabel?`, `copiedText?`, `copyFailedText?`, `copyFallbackLabel?` | the copy button's words |
| `shareSheetLabel?` | default "More ways to share"; empty draws no share-sheet button |
| `targets?` | `{ id, label, href, icon, newTab? }[]`; `href` is a template with `{url}`, `{title}`, `{text}` |
| `resetMs?` | how long "copied" stays, default 2000 |
| `align?` | `start` (default) or `center` |
| `onCopy?` | only where React runs |

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-share-buttons`. Pack the unit from a clone of this repository at a commit (`cd web-units-react/share-buttons && npm pack`), keep the packed file in the site's repository and install that file. The package ships TypeScript source and its own CSS file, so the site's build tool compiles both (Vite does).

## Theme

`--site-block-muted`, `--site-block-accent`, `--site-block-motion`, `--site-block-fg`, `--site-block-bg`.

## Different from the Vue unit

- The copy button is added by the script, so it does not show with scripts off.
- New: the share-sheet button, where the browser has `navigator.share`.
- Round buttons are 44 px (were 40), and their border is darker (80 %) to reach 3 to 1.
- The `copy` event is `onCopy`.

## Do not

- Do not add a share address you have not read: it sends the page's address and title there when clicked.
