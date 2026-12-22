# web mega-menu (React)

A full width sheet of grouped links that opens from the top, with a clear band below it that closes it. React 19 draws it. It looks the same as the Vue unit `web-units/mega-menu`.

## What this is

`<MegaMenu panelId="site-menu" groups={groups} />` draws a native popover. The host draws the button:

```tsx
<button type="button" popoverTarget="site-menu">Menu</button>
```

**It works with JavaScript off**: the button opens it, and Close, Escape and the band below close it. A popover was chosen over `<details>` or a link to an id because the browser then gives Escape, closing by a press outside and the return of focus for free, the address does not change, and the sheet lies above everything else. A browser without popover support shows the links as a plain part of the page.

With the script (under 1 KB gzipped, the check fails above 2 KB; no React needed): focus goes to the first link, Tab stays in the sheet, a link or the sheet's empty space closes it, and the page behind does not scroll.

## What this is not

- Not the header or the button. An open sheet covers the header.
- Not a hover menu. `onPointerEnter` and `onPointerLeave` let a host build that where React runs.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-mega-menu`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-mega-menu
cd web-units-react/mega-menu && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-mega-menu
cd <site> && npm install ./vendor/gilbwebsitecode-react-mega-menu/kaigilb-gilbwebsitecode-react-mega-menu-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite 8 does this with no extra setting, also when it draws pages at build time.

Then draw it:

```tsx
import { MegaMenu } from "@kaigilb/gilbwebsitecode-react-mega-menu";

<MegaMenu panelId="site-menu" groups={[{ heading: "Product", items: [{ label: "Pricing", href: "/pricing/" }] }]} />
```

and, on a built page without React:

```ts
import { enhanceMegaMenus } from "@kaigilb/gilbwebsitecode-react-mega-menu/enhance";

enhanceMegaMenus();
```

## What you pass

| Prop | Meaning |
|---|---|
| `groups` | `{ heading, items, columns?, cta?, span?, tone? }`, or `{ stack: [groups], span? }` for one cell with several groups. An item without `href` is plain text |
| `panelId?` | the id your button names. Give one |
| `open?` | for a web app that holds the state itself. Server HTML is always closed |
| `onClose?` | the visitor closed it, with `esc`, `outside`, `link` or `button`. Only where React runs |
| `label?`, `navLabel?`, `closeLabel?` | the words |
| `linkComponent?` | the host's route link, given `to`; an `external` item stays a plain link |
| `sheetHeight?`, `maxWidth?` | default `80dvh` and `80rem` |
| `footer?` | drawn above Close |
| `onPointerEnter?`, `onPointerLeave?` | the pointer entered or left the sheet |

Without React, listen for `gw-mega-close` (`{ reason }`).

## Theme

`--site-block-bg`, `--site-block-bg-fade`, `--site-block-fg`, `--site-block-muted`, `--site-block-accent`, `--site-block-on-accent`, `--site-block-cta`, `--site-block-cta-hover`, `--site-block-on-cta`, `--site-block-cta-radius`, `--site-block-radius`, `--site-block-shadow`, `--site-block-sheet-wash`, `--site-block-motion`, `--site-block-motion-enter`, `--site-block-motion-rise`, `--site-block-heading-font`, `--site-block-heading-weight`. Plain CSS in `src/mega-menu.css`; every class starts with `gw-mega`.

## Keyboard, paper and forced colours

- Reduced motion stops the fade and the rows' rise. The menu is not printed.

## Source

Ported from web-units/mega-menu. Changed: a native popover, so it opens and closes without script; `footer` replaces the slot; `zIndex` is gone because a popover lies on top.
