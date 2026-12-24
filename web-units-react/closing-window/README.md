# web closing-window (React)

A full-screen picture with a few words that closes to a smaller frame while scrolling, and the next caption appears on the free sides.

## At a glance

- For: the turn from a mood into a place or a fact.
- Which businesses: architects, hotels, venues, farms, restaurants.
- Pictures: one, landscape, at least 2400 px wide, the subject in the middle third (the frame and the phone cut the sides away). A shade, half black at the height of the words and lighter above and below, lies over the whole picture until the words leave.
- Words: 5 to 10 over the picture on two or three lines; a caption of 1 to 3 words; a text of at most 30 words and one link.
- Do not use it: twice on a page, with a picture whose subject is at an edge, or as the carrier of something the visitor must read at once.

## Use

```tsx
import { ClosingWindow } from "@kaigilb/gilbwebsitecode-react-closing-window";

<ClosingWindow title={["Washed this morning,", "on your table tonight"]} image="/shed.webp" caption="The shed" text="Picked and sent the same day." linkLabel="Visit" linkTo="/visit/" />
```

| Prop | Meaning |
|---|---|
| `title`, `phoneLines?` | the words over the picture; other lines up to 899 px wide |
| `image?`, `picture?`, `imageAlt?`, `imageWidth?`, `imageHeight?`, `focus?` | the picture |
| `caption?` | string or lines, one side |
| `text?`, `linkLabel?`, `linkTo?`, `linkComponent?` | the other side |
| `ground?`, `ink?` | the field around the small picture |
| `headingLevel?` | 2; the caption is one lower |
| `priority?` | the picture loads at once |

## Theme

`--site-block-bg`, `-fg`, `-accent`, `-on-accent`, `-focus`, `-heading-font`, `-heading-weight`.
Display type: `--gw-display-weight` (400), `-tracking`, `-leading`, `-case`, `-em`.
`--gw-display-em` is the typeface's width per letter; set it a little high. Measured on lines of sample text: a wide heavy face in capitals (Anybody at width 135) about 0.97, a plain grotesque (Host Grotesk 500) about 0.5, a light italic serif (Playfair 300) under 0.44. The default is 0.52.
`ground` is `page` (default), `ink` (the site's two colours swapped), `accent` or any CSS colour; give `ink` with a colour of your own. `--gw-edge` is the side margin.
Its own: `--gw-corner`, `--gw-window-words` (white), `--gw-window-shade` (the shade at its deepest, half black), `--gw-window-title-size`.
The words stay over the picture whatever the ground is. White on the default shade over a pure white picture keeps 3 to 1 or more.

## Movement and scripts

No script. The picture is closed with `clip-path` and is never scaled, so it stays sharp. The words leave in the first third, the caption arrives in the last third. A link that gets the keyboard's focus is shown at once.
With reduced motion, in forced colours, on screens lower than 32rem, without scroll-driven animation and on paper, the words stand above the small picture and the caption below it.

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/closing-window && npm pack --pack-destination <site>/vendor/closing-window
cd <site> && npm install ./vendor/closing-window/kaigilb-gilbwebsitecode-react-closing-window-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
