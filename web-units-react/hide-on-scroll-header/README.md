# web hide-on-scroll-header (React)

A sticky site header that slides away while the visitor scrolls down, keeps its call to action in view, and comes back on any scroll up. React 19 draws it; CSS does the sticking; a small plain script follows the direction of scroll.

## What this is

`<HideOnScrollHeader />` draws a skip link and a `<header>` with your logo, your navigation and your call to action.

- By default the bar is part of the page (`position: sticky`), so nothing lies behind it until the page scrolls.
- With `overlay` it lies clear over the page's first section, which the host pads for it. This is how the Vue unit is laid out.
- It never hides while keyboard focus is inside it, or while a menu in it is open.
- A page opened in its middle shows a solid bar at once.

**Script in the visitor's browser: no React is needed.** About 1.2 KB gzipped (the check fails above 2 KB). Without the script the bar is a solid sticky header. With `overlay` and no script it is clear at the top and solid after, where the browser can tie an animation to the scroll, and solid everywhere else.

## What this is not

- Not the menu or the logo. You pass them.
- Not a promise that a link into the page lands below the bar with scripts off. The host sets `html { scroll-padding-top: 4rem }` for that. With the script it is set for you, unless the site set its own.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-hide-on-scroll-header`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-hide-on-scroll-header
cd web-units-react/hide-on-scroll-header && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-hide-on-scroll-header
cd <site> && npm install ./vendor/gilbwebsitecode-react-hide-on-scroll-header/kaigilb-gilbwebsitecode-react-hide-on-scroll-header-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite 8 does this with no extra setting, also when it draws pages at build time.

Then draw it:

```tsx
import { HideOnScrollHeader } from "@kaigilb/gilbwebsitecode-react-hide-on-scroll-header";

<HideOnScrollHeader logo={<a href="/">Name</a>} nav={<nav aria-label="Sections">...</nav>} ctaLabel="Contact us" ctaHref="/contact/" />
<main id="main">...</main>
```

and, on a built page without React:

```ts
import { enhanceHideOnScrollHeaders } from "@kaigilb/gilbwebsitecode-react-hide-on-scroll-header/enhance";

enhanceHideOnScrollHeaders();
```

## What you pass

| Prop | Meaning |
|---|---|
| `logo?`, `nav?` | what stands at the left and the right; they slide away |
| `cta?` | your own call to action; it never hides. Default a link from `ctaHref` (`#meeting`) and `ctaLabel` |
| `skipTarget?`, `skipLabel?` | where the skip link goes (`#main`) and its words |
| `thresholds?` | `hideAfterPx` (96), `deadZonePx` (8), `topPx` (48), `settleMs` (150), `inputWindowMs` (1000) |
| `overlay?` | lie over the first section instead of taking its own space |

## Theme

`--site-block-bg`, `--site-block-fg`, `--site-block-accent`, `--site-block-on-accent`, `--site-block-header-z` (default 40), `--site-block-header-lift` (the shadow under the button while the bar is away). Plain CSS in `src/hide-on-scroll-header.css`; every class starts with `gw-header`.

## Keyboard, paper and forced colours

- Focus inside the bar brings it back. Reduced motion stops the sliding. On paper the header is printed once, at the top. In forced-colour mode the bar and the button keep an edge.

## Source

Ported from web-units/hide-on-scroll-header. Changed: sticky by default (the old fixed layout is `overlay`); nothing that can take focus is made invisible to the keyboard.
