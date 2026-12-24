# web labelled-picture (React)

For: explaining one thing by its parts.
Businesses: makers, food producers, bike or furniture shops, clinics showing a room, product companies.
Pictures: one, at least 1400 px wide, a transparent cut-out or a framed photo, subject large; the quiet area is where the names hang, beside each point.
Words: 3 to 6 points, a name of 1 to 3 words and up to 160 letters each.
Not for: more than 6 points, points closer than a sixth of the picture's width, or text that must all be seen at once.

## Use

```tsx
import { LabelledPicture } from "@kaigilb/gilbwebsitecode-react-labelled-picture";

<LabelledPicture heading="One loaf" image="/loaf.webp" imageAlt="A sourdough loaf, cut" points={[
  { name: "Crust", text: "Baked dark for flavour.", x: 30, y: 25 },
  { name: "Crumb", text: "Open and moist.", x: 55, y: 55 },
  { name: "Base", text: "Baked on stone.", x: 50, y: 85 },
]} />
```

| Prop | Meaning |
|---|---|
| `points` | 3 to 6 of `{ name, text, x, y }`; x and y in percent of the picture |
| `image?`, `imageAlt?`, `imageWidth?`, `imageHeight?`, `picture?` | the picture; give the size to stop the page jumping |
| `heading?`, `intro?`, `headingLevel?`, `align?` | the head; on wide screens it stands above the panel |
| `look?` | `"cutout"` (default) or `"framed"` |
| `priority?` | the picture loads at once |
| `previousLabel?`, `nextLabel?` | the panel's buttons |

## Without a script, and with it

Without a script every text is in a list and each point is a link to its text.
In a built page run the script once: `import { enhanceAllLabelledPictures } from "@kaigilb/gilbwebsitecode-react-labelled-picture/enhance"; enhanceAllLabelledPictures();`
It swaps the links for buttons (`aria-pressed`), shows one text at a time in a polite live region, adds previous and next, and arrow keys, Home and End on the points. Under 1 KB compressed. The React component calls it itself.

On a narrow picture the points show numbers only; the name is still the button's name.
A picture you pass as `picture` must fill the width at its own height, or the percentages will not match it.

## Theme

`--site-block-bg`, `-fg`, `-muted`, `-accent`, `-on-accent`, `-focus`, `-radius-lg`, `-heading-font`, `-heading-weight`. Own: `--gw-points-mark`, `--gw-points-mark-ink`, `--gw-points-panel`, `--gw-points-radius`, `--gw-points-shadow`.
`--gw-edge`, when a site sets it, is the side room of the section, the same as on every other scene.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-labelled-picture`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-labelled-picture
cd web-units-react/labelled-picture && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-labelled-picture
cd <site> && npm install ./vendor/gilbwebsitecode-react-labelled-picture/kaigilb-gilbwebsitecode-react-labelled-picture-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both.
