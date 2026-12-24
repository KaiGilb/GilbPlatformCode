# web picture-pairs (React)

Large pictures of clearly unequal size, edge to edge, in three looks: a pair, staggered rooms, or numbered plates. No script.

## At a glance

- For: showing a place, its rooms or its work with pictures of very different sizes.
- Which businesses: pottery, bakery, guesthouse, photographer, architect, restaurant, farm.
- Pictures: `pair` 2 (or more, in twos): one wide or upright scene at least 1600 px wide and one near detail, same light. `rooms` 3 to 6, at least 1200 px wide, crops from upright to wide. `plate` any number, at least 1600 px wide for one alone. No words are laid on them.
- Words: heading up to 4 words; `pair` caption up to 25 words; `rooms` a name of 1 to 3 words and 2 or 3 facts; `plate` up to 8 words.
- Do not use it: with pictures of one size that must be compared (products in a shop), or with weak pictures: at this size every fault shows.

## Use

```tsx
import { PicturePairs } from "@kaigilb/gilbwebsitecode-react-picture-pairs";

<PicturePairs priority pictures={[
  { image: "/workshop.jpg", imageAlt: "The wheel by the north window" },
  { image: "/glaze.jpg", imageAlt: "A glazed rim", caption: "Ash glaze, fired over two days." },
]} />
<PicturePairs look="rooms" heading="Where we bake" pictures={[{ image: "/oven.jpg", name: "The oven room", facts: ["Wood fired", "From four"] }]} />
<PicturePairs look="plate" pictures={[{ image: "/bowl.jpg", caption: "Bowl, spring" }]} />
```

| Prop | Meaning |
|---|---|
| `pictures` | `{ image?, imageAlt?, imageWidth?, imageHeight?, picture?, focus?, name?, facts?, caption?, to? }[]`. A link needs a name, a caption or an `imageAlt` |
| `look?` | `pair` (default), `rooms` (draws at most 6), `plate` |
| `heading?`, `headingLevel?` | default level 2; names are one lower |
| `side?` | `pair`: side of the large picture, `start` (default) or `end`; later pairs take turns |
| `gap?` | `pair`: `apart` (default) or `touch` |
| `step?` | `pair`: the small one hangs lower (default true) |
| `single?` | `plate`: a picture on its own is `alone`, `wide` or takes turns (`auto`) |
| `startAt?` | `plate`: first number |
| `ground?`, `ink?` | `page` (default), `ink`, `accent` or a CSS color; give `ink` with your own color |
| `priority?` | the first picture loads at once |
| `linkComponent?` | your router's link, given `to` |

Every count draws: an odd last picture of a `pair` takes the whole width; `plate` puts left-over pictures alone before the rows of three; in `rooms` the last picture of each column takes up what is left. With 1 or 2 pictures use `pair` or `plate` rather than `rooms`.
In `rooms` the order is read down the first column, then down the second.

## Phone, movement

Below 40rem the large picture is 90 % wide against one side and the small one 58 % against the other; rooms are one column; plates are 92, 81 and 73 % wide, to the left and right in turn.
Where the browser supports scroll-driven animation the `pair` pictures slide a few percent inside their frames and `rooms` pictures settle from 1.08. Off with reduced motion and in print. (The pictures are scaled up a little to make room for the slide, so keep faces away from the very edge.)

## Theme

`--site-block-bg`, `-fg`, `-muted`, `-accent`, `-on-accent`, `-focus`, `-heading-font`, `-heading-weight`, `-print-fg`; `--gw-edge` (side margin), `--gw-corner` (0).
Display type: `--gw-display-em` (width of one letter in em; default 0.52; set it for your face, and a little high if unsure: 0.88 for a very wide heavy capital face, 0.47 for a plain grotesque, 0.44 for a light italic serif), `--gw-display-weight`, `-tracking`, `-leading`, `-case`.
Its own: `--gw-pairs-ground-ink` (the dark ground).

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/picture-pairs && npm pack --pack-destination <site>/vendor/picture-pairs
cd <site> && npm install ./vendor/picture-pairs/kaigilb-gilbwebsitecode-react-picture-pairs-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
