# web sticky-split (React)

A heading and three to six short points that stay still while large pictures or framed screens scroll past; the point in view lights up and shows its text.

## At a glance

- For: how something works, step by step, with a picture for each step.
- Which businesses: any with 3 to 6 things worth showing: apps, services, workshops, rooms, products.
- Pictures: one per point. `screen`: landscape about 3:2, at least 1200 px wide. `phone`: 9:19, at least 780 px wide. `none`: upright 4:5, at least 1200 px wide. No words are laid on them.
- Words: heading up to 8 words, point titles 2 to 5 words, one sentence each.
- Do not use it: for fewer than 3 or more than 6 points, without pictures, or for things to compare side by side.

## Use

```tsx
import { StickySplit } from "@kaigilb/gilbwebsitecode-react-sticky-split";

<StickySplit title="From our shelf to your kitchen" points={[
  { title: "Pick a piece", body: "Each pot has its own page.", image: "/pick.jpg", imageAlt: "The shop's front page" },
]} />
```

A built page takes the script from `@kaigilb/gilbwebsitecode-react-sticky-split/enhance`:

```ts
import { enhanceStickySplit } from "@kaigilb/gilbwebsitecode-react-sticky-split/enhance";
document.querySelectorAll<HTMLElement>('[data-enhance="sticky-split"]').forEach((el) => enhanceStickySplit(el));
```

| Prop | Meaning |
|---|---|
| `title`, `eyebrow?`, `intro?` | the heading block |
| `points` | `{ title, body?, image?, imageAlt?, imageWidth?, imageHeight?, picture?, frame? }[]`. Keep titles distinct |
| `frame?` | `screen` (default), `phone`, `none` |
| `side?` | the side the words stand on: `start` (default), `end` |
| `ground?` | `page` (default), `ink`: a near black band |
| `priority?` | the first picture loads at once |
| `headingLevel?` | default 2; the points are one lower |
| `children?` | your own action under the points (shown in the heading column with the script) |

## Theme

`--site-block-accent`, `-bg`, `-fg`, `-muted`, `-radius-lg`, `-heading-font`, `-heading-weight`, `-focus`, `-print-fg`. Its own: `--gw-split-stage`, `--gw-split-ink`, `--gw-split-top`.
`--gw-edge`, when a site sets it, is the side room of the section, the same as on every other scene.

## Without the script, on a phone, and with reduced motion

Without the script each point stands beside its picture (on a wide screen its words stay while the picture passes). Below 64rem wide or 38rem high it is picture, then point, one after another, script or not.
With reduced motion every point's text is shown and nothing slides.
With the script the page lays out again once, so a part at the very top of a page would visibly change on load.
Each point's words are in the HTML twice (beside the picture, and in the still column). Only one of the two is shown and read by a screen reader.

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/sticky-split && npm pack --pack-destination <site>/vendor/sticky-split
cd <site> && npm install ./vendor/sticky-split/kaigilb-gilbwebsitecode-react-sticky-split-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
