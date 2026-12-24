# web cut-shelf (React)

A row of tall cards that scrolls sideways. The row starts at the page margin and the next card is always cut by the screen edge.

## At a glance

- For: products, dishes, news, events. Without pictures it is a menu or a price list in colour.
- Which businesses: shops, bakeries, cafés, farms, makers, venues.
- Pictures: 4 to 8, or none. Tall (about 3 by 4 works), at least 800 px wide, taken at the same distance against the same kind of background. No text lies on them.
- Words: a heading of 2 to 4 words; per card a name, one line of up to 8 words, a price or date.
- Do not use it: with fewer than 4 things (the row may not be cut), or when the visitor must compare all of them at once.

## Use

```tsx
import { CutShelf } from "@kaigilb/gilbwebsitecode-react-cut-shelf";

<CutShelf title="This week" items={[{ title: "Rye loaf", text: "Three days of sour.", meta: "89 kr", image: "/rye.webp", to: "/shop/rye/" }]} />
```

| Prop | Meaning |
|---|---|
| `title`, `phoneLines?` | a string or lines; other lines up to 899 px wide |
| `items` | `{ title, text?, meta?, image?, picture?, imageAlt?, imageWidth?, imageHeight?, focus?, to?, color?, ink? }[]`. A card without a picture is a colour card |
| `ground?`, `ink?` | the field |
| `headingLevel?` | 2; the names are one level lower |
| `priority?` | the first four pictures load at once |
| `linkComponent?` | the host's route link, given `to` |
| `previousLabel?`, `nextLabel?` | the buttons' names |

## Theme

`--site-block-bg`, `-fg`, `-accent`, `-on-accent`, `-focus`, `-heading-font`, `-heading-weight`.
Display type: `--gw-display-weight` (400), `-tracking`, `-leading`, `-case`, `-em`.
`--gw-display-em` is the typeface's width per letter; set it a little high. Measured on lines of sample text: a wide heavy face in capitals (Anybody at width 135) about 0.92, a plain grotesque (Host Grotesk 500) about 0.5, a light italic serif (Playfair 300) under 0.44. The default is 0.52.
`ground` is `page` (default), `ink` (the site's two colours swapped), `accent` or any CSS colour; give `ink` with a colour of your own. `--gw-edge` is the side margin.
Its own: `--gw-corner`, `--gw-shelf-card` (card width, 27vw; 38vw up to 1023 px, 79vw up to 599 px), `--gw-shelf-height` (58svh), `--gw-shelf-gap`, `--gw-shelf-title-size`.
Colour cards take four fields in turn, mixed from the site's accent and text colours. Check that your own two colours give 4.5 to 1 in the mixes, and give `color` and `ink` together when you set your own.

## Movement and scripts

The row is a native sideways scroller with snap, so swipe, wheel and arrow keys work with no script. Nothing moves by itself.
The script (`data-enhance="cut-shelf"`, or `enhanceAllCutShelves()` from `./enhance`) shows the two buttons when the row is wider than the screen and moves one card at a time. The component calls it itself.
A linked card's picture grows 4 % under a mouse; not with reduced motion.

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/cut-shelf && npm pack --pack-destination <site>/vendor/cut-shelf
cd <site> && npm install ./vendor/cut-shelf/kaigilb-gilbwebsitecode-react-cut-shelf-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
