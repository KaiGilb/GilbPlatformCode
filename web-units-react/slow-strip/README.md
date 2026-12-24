# web slow-strip (React)

An edge-to-edge strip of near detail pictures, or of large words, that moves slowly and without a join.

## At a glance

- For: a breath between two text parts: hands, material, tool, leaf, crumb.
- Which businesses: food, craft, farms, workshops.
- Pictures: 5 to 8 very near details, at least 1000 px wide, any shape (they are cut to unequal widths). Or 3 to 8 words. No text lies on pictures.
- Words: none with pictures; in word mode one or two words each.
- Do not use it: for logos or slogans, for anything the visitor must read in order, or twice on a page.

## Use

```tsx
import { SlowStrip } from "@kaigilb/gilbwebsitecode-react-slow-strip";

<SlowStrip items={[{ image: "/crumb.webp" }, { image: "/hands.webp" }, ...]} />
<SlowStrip ground="accent" items={[{ word: "Washed" }, { word: "Packed" }, { word: "Sent" }]} />
```

| Prop | Meaning |
|---|---|
| `items` | `{ image?, picture?, imageAlt?, imageWidth?, imageHeight?, focus?, word? }[]`. All `word` makes a strip of words |
| `label?` | the strip's name, "Details". Give two strips on one page two names |
| `ground?`, `ink?` | the field |
| `speed?` | px a second, 40; kept between 10 and 60 |
| `priority?` | the first four pictures load at once |
| `pauseLabel?`, `playLabel?` | the button's two names |

## Theme

`--site-block-bg`, `-fg`, `-accent`, `-on-accent`, `-focus`, `-heading-font`, `-heading-weight`.
Display type: `--gw-display-weight` (400), `-tracking`, `-leading`, `-case`, `-em`.
`--gw-display-em` is the typeface's width per letter; set it a little high. Measured on lines of sample text: a wide heavy face in capitals (Anybody at width 135) about 0.92, a plain grotesque (Host Grotesk 500) about 0.5, a light italic serif (Playfair 300) under 0.44. The default is 0.52.
`ground` is `page` (default), `ink` (the site's two colours swapped), `accent` or any CSS colour; give `ink` with a colour of your own. `--gw-edge` is the side margin.
Its own: `--gw-corner`, `--gw-strip-height` (36svh), `--gw-strip-gap` (6px), `--gw-strip-word-size`, `--gw-strip-mark` (the dot between words).

## Movement and scripts

The script (`data-enhance="slow-strip"`, or `enhanceAllSlowStrips()` from `./enhance`) starts the movement and shows the pause button (WCAG 2.2.2). The pointer over the strip and the keyboard's focus in it also hold it. The component calls it itself.
Without the script and with reduced motion the strip stands still, scrolls sideways and shows each item once. The row is written twice in the HTML; the copy is hidden from screen readers. A site's own `picture` node is therefore drawn twice, so it must not carry an `id`.

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/slow-strip && npm pack --pack-destination <site>/vendor/slow-strip
cd <site> && npm install ./vendor/slow-strip/kaigilb-gilbwebsitecode-react-slow-strip-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
