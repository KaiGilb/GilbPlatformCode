# web color-bands (React)

Full-width bands, each its own flat colour, with a large top line that stays while the next band slides over it. No script.

## At a glance

- For: a timetable, opening hours, prices, or a method in steps.
- Which businesses: courses, festivals, clubs, cafes, workshops, consultants with a method.
- Pictures: none needed.
- Words: a number or name and one second word per band (together up to about 20 letters); up to about six rows, or two to three columns of up to 25 words.
- Do not use it: for one short list, for more than five bands, or for long reading text.

## Use

```tsx
import { ColorBands } from "@kaigilb/gilbwebsitecode-react-color-bands";

<ColorBands bands={[
  { mark: "01", second: "Tuesday", rows: [{ time: "07:00", title: "Doors open", note: "Coffee and rolls" }] },
  { mark: "02", second: "Method", columns: [{ title: "Mix", text: "Flour, water, salt." }, { title: "Bake", text: "Wood fire." }] },
]} />
```

| Prop | Meaning |
|---|---|
| `bands` | `{ mark, second?, ground?, ink?, rows?: {time?, title, note?}[], columns?: {title, text?}[], children? }[]` |
| `ground` | `page`, `ink`, `accent`, `tint` or any colour. By default the bands take accent, tint, ink, page in turn. With your own colour, set `ink` too |
| `headingLevel?` | of the top lines, 2 by default; column titles are one lower |
| `stick?` | `true` by default |

## Theme

`--site-block-accent`, `-on-accent`, `-bg`, `-fg`, `-heading-font`, `-heading-weight`; `--gw-display-em` (average letter width of the headline face in em, so the top line fits), `-weight`, `-tracking`, `-case`, `-style`, `--gw-display-max` (8.5vw, 13vw on a phone); `--gw-edge`; `--gw-band-height` (64 % of the screen); `--gw-bands-top` (set it to the height of a site header that stays on screen).

## Things to know

- Each top line is sized from its own words, up to the largest size, so only a very long one is smaller. On a phone a long pair takes two lines; a single word is never split.
- No ancestor of the part may have `overflow: hidden`, `auto` or `scroll`, or the top line cannot stick (`overflow: clip` is fine).
- On a screen lower than 480 px (30rem), and in print, nothing sticks or overlaps.
- The part checks no colours: give each band a ground and ink that read at 4.5 to 1.

## Movement and scripts

No script and no animation; the sticking is CSS `position: sticky`.

## How to take it

```sh
cd web-units-react/color-bands && npm pack --pack-destination <site>/vendor/color-bands
cd <site> && npm install ./vendor/color-bands/kaigilb-gilbwebsitecode-react-color-bands-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
