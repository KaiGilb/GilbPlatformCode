# web shimmer-headline (React)

A headline that one highlight band sweeps across once, the first time it is seen. Plain text before and after. React 19.

## Script

CSS can tie an effect to the scroll position, but it cannot play one 3.2 s pass, once, when a heading is first seen. So there is a small plain script (`./enhance`, about 0.5 KB compressed, no React). A built page needs:

```ts
import { enhanceShimmerHeadlines } from "@kaigilb/gilbwebsitecode-react-shimmer-headline/enhance";
enhanceShimmerHeadlines();
```

In a React web app the component does this itself. Without the script the heading is ordinary text.

## Use

```tsx
<ShimmerHeadline tag="h2">Build things you can keep.</ShimmerHeadline>
```

| Prop | Meaning |
|---|---|
| `tag?` | the element; default an `h` of `headingLevel` |
| `headingLevel?` | new: 1 to 6, default 2 |
| `onDark?` | on a dark section: the band sweeps over the page colour |
| `className?` and other attributes | passed on |

The pass starts 220 ms after the heading is 8 % inside the screen and ends after 3.2 s. Only the paint of the letters changes (`background-position`), so nothing moves. It does not run with reduced motion, on paper or in forced colours.

## Theme

`--site-block-fg` (ground of the band), `--site-block-bg` (on dark), `--site-block-shimmer` (highlight, falls back to `--site-block-accent`), `--site-block-heading-font`, `--site-block-heading-weight`, `--site-block-print-fg`. The heading's own size and colour come from your CSS; set `--site-block-fg` to the same colour.

## Do not

- Not on body text, not on more than one heading per screen.
- Do not give the heading a `background` of its own.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-shimmer-headline`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-shimmer-headline
cd web-units-react/shimmer-headline && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-shimmer-headline
cd <site> && npm install ./vendor/gilbwebsitecode-react-shimmer-headline/kaigilb-gilbwebsitecode-react-shimmer-headline-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite does this with no extra setting, also when it draws pages at build time.

## Source

Ported from web-units/shimmer-headline.
