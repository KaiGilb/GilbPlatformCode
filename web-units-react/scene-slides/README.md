# web scene-slides (React)

For: a few big things to show one at a time, each with one picture and very few words.
Businesses: makers, studios, hospitality, product companies with strong photography.
Pictures: 2 to 6, one per scene, at least 1400 px wide, subject on the right (or a transparent cut-out with `fit: "contain"`), plain dark or light around it; the lower left must be quiet. On a phone the picture is above the words.
Words: a headline of two short lines (about 20 letters each), up to 140 letters of text, one link.
Not for: things a visitor must compare side by side, long text, or one single message (use a hero).

## Use

```tsx
import { SceneSlides } from "@kaigilb/gilbwebsitecode-react-scene-slides";

<SceneSlides priority label="From our workshop" scenes={[
  { title: ["Thrown by hand,", "glazed by eye."], text: "Clay from the hill behind us.", picture: <img src="/jug.webp" alt="A green jug" /> },
  { title: "Come and see", tone: "light", image: "/shop.webp", linkLabel: "Find us", linkTo: "/visit/" },
]} />
```

| Prop | Meaning |
|---|---|
| `scenes` | `{ title, text?, eyebrow?, linkLabel?, linkTo?, image?, imageAlt?, imageWidth?, imageHeight?, picture?, tone?, glow?, fit?, focus? }[]` |
| `title` | a string, or two strings drawn as two lines, the second in the accent |
| `tone?` | `"dark"` (default) or `"light"` |
| `fit?` | `"cover"` (default) or `"contain"` for a cut-out |
| `label?` | the row's name for screen readers, default "Highlights" |
| `headingLevel?` | 2 (default), 3 or 4 |
| `priority?` | the first picture loads at once |
| `linkComponent?`, `previousLabel?`, `nextLabel?` | as named |

## Without a script, and with it

The row is a native sideways scroller with snap points, and the dots are links. The arrows are hidden.
In a built page run the script once: `import { enhanceAllSceneSlides } from "@kaigilb/gilbwebsitecode-react-scene-slides/enhance"; enhanceAllSceneSlides();`
It shows the arrows, marks the dot, moves only the row (not the page) and adds Left, Right, Home and End. About 1 KB compressed. The React component calls it itself. Nothing moves by itself and the page's wheel is never captured. With reduced motion the row jumps.

## Theme

`--site-block-bg`, `-fg`, `-accent`, `-focus`, `-radius-lg`, `-heading-font`, `-heading-weight`. Own: `--gw-slides-height` (default 80 % of the screen), `--gw-slides-peek`, `--gw-slides-gap`, `--gw-slides-radius`, `--gw-slides-dark-ground`, `--gw-slides-dark-ink`, `--gw-slides-light-ground`.
`--gw-edge`, when a site sets it, is the side room of the section, the same as on every other scene.

## Text on pictures

From 44 rem wide the scene's ground is laid again over the picture under the words. Check your own picture: a very bright photo that reaches into the left half can still cost contrast.
Arrow keys follow left and right as drawn; right to left pages were not tried.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-scene-slides`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-scene-slides
cd web-units-react/scene-slides && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-scene-slides
cd <site> && npm install ./vendor/gilbwebsitecode-react-scene-slides/kaigilb-gilbwebsitecode-react-scene-slides-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both.
