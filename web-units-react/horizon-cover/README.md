# web horizon-cover (React)

A full-screen scene of sky and land under a large two-tone headline, with one action on the horizon. A closing form ends a page in the same world at night.

## At a glance

- For: the first screen of a site, and (`variant="closing"`) its last.
- Which businesses: ones with a place or a calm mood (makers, food, stays, classes, advisers).
- Pictures: none needed. Or 2 to 4 cut-out layers, transparent above their outline, at least 1600 px wide and about 3 times as wide as high, the sky quiet in the top half.
- Words: a headline of 3 to 8 words over two parts, one sentence under it, one button or a form of one or two fields.
- Do not use it: on inner pages, for a shop that must show its goods first, or with a long form.

## Use

```tsx
import { HorizonCover } from "@kaigilb/gilbwebsitecode-react-horizon-cover";

<HorizonCover title="Bowls made slowly" titleSecond="for quick mornings." ctaLabel="Visit" />
<HorizonCover variant="closing" title="Come and see" titleSecond="the kiln open." ctaLabel="Plan a visit" />
```

| Prop | Meaning |
|---|---|
| `title`, `titleSecond?` | one heading in two tones |
| `eyebrow?`, `subtitle?` | short lines above and below |
| `ctaLabel?`, `ctaTo?` (`/contact/`), `linkComponent?` | one button on the horizon |
| `children?` | your own action, for example a form; takes the button's place and sits on a panel |
| `bare?` | `children` without the panel |
| `layers?` | `{ image?, picture?, imageWidth?, imageHeight?, height? }[]`, back to front. `height` is the least share of the screen (0.08 to 0.7) |
| `time?` | `dusk` (default), `dawn`, `day`. The closing scene is always night |
| `variant?` | `cover` (default), `closing` |
| `headingLevel?` | 1 for the cover, 2 for closing |
| `align?` | `center` (default), `start` |

## Theme

`--site-block-accent`, `-on-accent`, `-bg`, `-fg`, `-radius`, `-radius-lg`, `-heading-font`, `-heading-weight`, `-focus`.
Its own: `--gw-horizon-sky-top`, `-sky-mid`, `-sky-low`, `-glow`, `-ink`, `-land-1` to `-land-4`, `-height`.
The front drawn hill is `--site-block-bg`, so the next section grows out of the scene; on a site with another ground there, set `--gw-horizon-land-4`.
`--gw-edge`, when a site sets it, is the side room of the section, the same as on every other scene.

The skies are fixed colours with a little of the accent mixed in. They do not follow the site's light or dark setting.

## Pictures

A layer is as wide as the scene and keeps its own shape, so its outline is never cut at the top; on a phone it grows to `height` and is cut at both sides.
A tall picture on a wide screen can reach the words. A shade of the sky colour lies between the land and the words, but check your own pictures.
The back layer loads first (`fetchpriority="high"`); the closing scene's pictures wait.

## Movement and scripts

No script. The layers move by CSS scroll-driven animation, `translate` only, where the browser has it and the visitor has not asked for reduced motion. Elsewhere, on paper and with scripts off the scene stands still and complete.

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/horizon-cover && npm pack --pack-destination <site>/vendor/horizon-cover
cd <site> && npm install ./vendor/horizon-cover/kaigilb-gilbwebsitecode-react-horizon-cover-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
