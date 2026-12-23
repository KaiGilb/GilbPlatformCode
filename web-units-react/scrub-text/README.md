# web scrub-text (React)

Lines of large text that brighten one after another as the page scrolls. React 19. No script.

## Use

```tsx
import { ScrubText } from "@kaigilb/gilbwebsitecode-react-scrub-text";

<ScrubText lines={["We start with your goals.", "Then we design every page to reach them."]} />
```

| Prop | Meaning |
|---|---|
| `lines` | the sentences, one paragraph each |
| `dim?` | opacity of a line not yet reached (default 0.49) |
| `lit?` | opacity of a line reached (default 1) |
| `fadeStart?`, `fadeEnd?` | where a line starts to brighten and where it is fully lit, as parts of the screen height from the top (0.85 and 0.55). `fadeStart` must be larger |

The curve is the same as the Vue unit's. In the last 30 % of a screen of page scroll every line that is still dim is lit, so the last lines of a page never stay dim.

## Readability

A line that is not yet reached stays at `dim` for as long as the visitor does not scroll, so it must be readable. The lines are large bold text, which needs at least 3 to 1. The default 0.49 gives 3.2 to 1 for `#1a1a1a` on white and 4.6 to 1 for `#edeff5` on `#0b0b0f`. **A lower value fails that rule** on the light sample. The ratio depends on your own text and background colours: check them, and raise `dim` if your text colour is paler than these. The still version is always full strength.

The Vue unit's default is 0.38 (2.4 to 1 on white). Pass `dim={0.38}` for its look.

## Which browsers move, and what the others show

The effect is CSS scroll-driven animation (`animation-timeline`). It runs in browsers that support it (tried in Chrome only). A browser without it, paper, a visitor who asks for reduced motion and a page with scripts off all get the finished, still state with every word readable. There is no script, so nothing waits for one.

It is also off in forced colours.

## Theme

`--site-block-fg` text, `--site-block-print-fg` text on paper.

## Changed

`lineOpacity` is no longer exported: the curve is CSS. Long words break.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-scrub-text`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-scrub-text
cd web-units-react/scrub-text && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-scrub-text
cd <site> && npm install ./vendor/gilbwebsitecode-react-scrub-text/kaigilb-gilbwebsitecode-react-scrub-text-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite does this with no extra setting, also when it draws pages at build time.

## Source

Ported from web-units/scrub-text.
