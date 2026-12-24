# web picture-mosaic (React)

For: showing the breadth of what you do in one view, with one thing that leads.
Businesses: bakeries, potteries, farms, studios, hotels, schools, clubs.
Pictures: 1 to 7; the lead at least 1600 px wide, others 900; subjects in the upper two thirds, because words lie over the lower part (bottom left is the quiet area).
Words: a title of 1 to 4 words and up to 90 letters per tile; up to 140 on the lead.
Not for: a catalogue, more than 7 items, items of equal weight (use a grid), or pictures that must not be cropped.

## Use

```tsx
import { PictureMosaic } from "@kaigilb/gilbwebsitecode-react-picture-mosaic";

<PictureMosaic heading="What we bake" tiles={[
  { title: "Morning bread", body: "Out at seven.", image: "/loaves.webp", to: "/bread/" },
  { image: "/oven.webp", imageAlt: "The oven" },
  { title: "Order a cake", body: "Three days ahead.", tint: "accent" },
]} />
```

| Prop | Meaning |
|---|---|
| `tiles` | 3 to 7 of `{ lead?, title?, body?, image?, imageAlt?, imageWidth?, imageHeight?, picture?, focus?, tint?, to? }`; more are not drawn |
| `lead` | the large tile; default the first; it is drawn first |
| `tint?` | a text tile's ground: `"soft"` (default), `"accent"`, `"ink"` |
| `to?` | the whole tile is a link, named by its title |
| `heading?`, `intro?`, `headingLevel?`, `align?` | the section's head |
| `leadSide?` | `"start"` (default) or `"end"` |
| `priority?` | the lead picture loads at once |

No script. Wide: twelve columns with one plan for each count from 3 to 7, no holes. Narrow: the lead, then two across; a last tile with no partner takes the row. Fewer than 3 tiles are drawn but the plan is not made for them.

## Theme

`--site-block-bg`, `-fg`, `-muted`, `-accent`, `-on-accent`, `-focus`, `-radius-lg`, `-heading-font`, `-heading-weight`. Own: `--gw-mosaic-row`, `--gw-mosaic-gap`, `--gw-mosaic-radius`, `--gw-mosaic-soft`, `--gw-mosaic-accent-ground`, `--gw-mosaic-ink-ground`, `--gw-mosaic-shade`, `--gw-mosaic-shade-mid`, `--gw-mosaic-on-picture`.
`--gw-edge`, when a site sets it, is the side room of the section, the same as on every other scene.

The default shade keeps white words at 4.5 to 1 even over a white picture. Check your own values if you change the shade.
The link tile and its hover use `:has`; in a browser without it the link covers only less of the tile.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-picture-mosaic`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-picture-mosaic
cd web-units-react/picture-mosaic && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-picture-mosaic
cd <site> && npm install ./vendor/gilbwebsitecode-react-picture-mosaic/kaigilb-gilbwebsitecode-react-picture-mosaic-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both.
