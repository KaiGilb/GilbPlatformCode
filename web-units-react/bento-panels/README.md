# web bento-panels (React)

Four to seven panels of clearly different size and ground: one in the brand colour, one near black, tints and one outlined. No row has a hole.

## At a glance

- For: the breadth of an offer at a glance, with a clear first, second and third thing to look at.
- Which businesses: any with 4 to 7 things of unequal weight: services, features, a team by role, what is in a box.
- Pictures: none needed. `foot`: cut-out objects on transparent ground, at least 800 px wide. `fill`: a photograph at least 1200 px wide whose subject is in the upper half (the words cover the lower part).
- Words: label 1 to 2 words, title 2 to 6 words, one sentence of up to 18 words.
- Do not use it: for equal things (use a feature grid), for steps in an order, or for 1 to 3 or more than 7 items.

## Use

```tsx
import { BentoPanels } from "@kaigilb/gilbwebsitecode-react-bento-panels";

<BentoPanels title="Everything a good pot goes through" panels={[
  { label: "The clay", title: "Dug twenty minutes away", text: "We wash it ourselves.", image: "/pots.png" },
  { label: "Glazes", title: "Six colours", text: "Mixed here." },
  { label: "Firing", title: "Fridays", text: "The kiln cools all night." },
  { label: "Care", title: "Dishwasher safe", text: "Use it every day." },
]} />
```

The order is the weight: the first panel is the largest.

| Prop | Meaning |
|---|---|
| `panels` | `{ title, label?, text?, tone?, image?, imageAlt?, imageWidth?, imageHeight?, picture?, place?, to? }[]`. Keep titles distinct |
| `tone` | `brand`, `ink`, `tint`, `deep`, `soft`, `outline`; by default set by place |
| `place` | `foot` (default), `fill` |
| `to` | the whole panel becomes one link |
| `title?`, `eyebrow?`, `intro?` | the heading block |
| `linkComponent?` | the host's router link |
| `priority?` | the first panel's picture loads at once |
| `headingLevel?` | default 2 |
| `align?` | `start` (default), `center` (heading block) |

Other counts than 4 to 7 are drawn as even rows that fill themselves.

## Theme

`--site-block-accent`, `-on-accent`, `-bg`, `-fg`, `-muted`, `-radius-lg`, `-heading-font`, `-heading-weight`, `-print-fg`. Its own: `--gw-bento-ink`, `--gw-bento-gap`.
The brand panel's words are `--site-block-on-accent` on `--site-block-accent`: the site must give a pair that can be read.
`--gw-edge`, when a site sets it, is the side room of the section, the same as on every other scene.

No script.

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/bento-panels && npm pack --pack-destination <site>/vendor/bento-panels
cd <site> && npm install ./vendor/bento-panels/kaigilb-gilbwebsitecode-react-bento-panels-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
