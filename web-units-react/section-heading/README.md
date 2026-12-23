# web section-heading (React)

A section's opening: a pill label, a headline of one or two lines (the second starts muted and brightens as it scrolls into place) and a paragraph set to the right from 768 px. React 19. No script.

## Use

```tsx
import { SectionHeading } from "@kaigilb/gilbwebsitecode-react-section-heading";

<SectionHeading pill="Why us" line1="Why choose us." line2="Built around you." body="We start with your goals." />
```

| Prop | Meaning |
|---|---|
| `line1` | headline line 1 |
| `line2?` | line 2; empty gives one line |
| `pill?` | the label; empty draws none |
| `body?` | the paragraph; empty draws none |
| `headingLevel?` | 2 to 6, default 2 (the Vue unit's `level`) |
| `align?` | new: `"center"` or `"start"` for all of it. Unset: as the Vue unit |
| `blockAttrs?` | attributes put on the pill, the headline and the paragraph |

Line 2 is one piece of text whose colour changes, so it is read and copied once. (The Vue unit laid a second copy over it.) Both colours hold at least 4.5 to 1 with the fallbacks. Without a pill the headline has no space above it.

## Which browsers move, and what the others show

The effect is CSS scroll-driven animation (`animation-timeline`). It runs in browsers that support it (tried in Chrome only). A browser without it, paper, a visitor who asks for reduced motion and a page with scripts off all get the finished, still state with every word readable. There is no script, so nothing waits for one.

It is also off in forced colours.

## Theme

`--site-block-fg`, `--site-block-muted`, `--site-block-accent` (the dot), `--site-block-heading-font`, `--site-block-heading-weight` (default 650), `--site-block-print-fg`.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-section-heading`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-section-heading
cd web-units-react/section-heading && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-section-heading
cd <site> && npm install ./vendor/gilbwebsitecode-react-section-heading/kaigilb-gilbwebsitecode-react-section-heading-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite does this with no extra setting, also when it draws pages at build time.

## Source

Ported from web-units/section-heading.
