# web poster-cover (React)

The first screen of a site as a poster: very large live type, in one of four looks. No script.

## At a glance

- For: the first screen of a home page. `split`: place and craft (cafe, farm, stay). `behind`: one thing you make or sell. `low`: a very good picture that needs one line. `claim`: a plain claim (consultant, coach, clinic).
- Pictures: one. `split` and `low`: at least 2000 px wide, calm where the words are, and a tall crop for phones. `behind`: a cut-out object, transparent, about 1200 px high, with `imageWidth` and `imageHeight`. `claim`: one near subject, at least 900 x 1400, or none.
- Words: `split` 2 to 4 short lines; `behind` one word or two short lines; `low` one line of up to 8 words; `claim` 3 to 8 words. Small text of at most 15 words and one action.
- Sizes itself to the letters, from 320 to 2560 px; a word is never split.
- Do not use it: on inner pages, with a weak picture (`split`, `low`), with a long headline, or twice on one page.

## Use

```tsx
import { PosterCover } from "@kaigilb/gilbwebsitecode-react-poster-cover";

<PosterCover lines={["Slow bread,", "early light"]} image="/oven.avif" phoneImage="/oven-tall.avif"
  text="Sourdough from a wood oven." ctaLabel="Order" />
<PosterCover look="behind" lines={["Stoneware"]} image="/jug.webp" imageWidth={490} imageHeight={670}
  stand={{ x: 66, height: 58, overlap: 0.3 }} ground="#0F5C4D" ink="#F2E9D8" />
```

| Prop | Meaning |
|---|---|
| `look?` | `split` (default), `behind`, `low`, `claim` |
| `lines` | the headline, one string per line; one heading |
| `phoneLines?` | other lines below 600 px. Without them one or two long lines of several words break in two there |
| `text?`, `ctaLabel?`, `ctaTo?` (`/contact/`), `linkComponent?` | small text and one button |
| `children?` | your own action, instead of the button |
| `image?`, `phoneImage?`, `imageAlt?` (`""`), `imageWidth?`, `imageHeight?`, `picture?` | the picture, or in `behind` the object |
| `focus?`, `phoneFocus?` | `object-position` of the picture |
| `priority?` | `true` (default): loads at once. Set `false` if the cover is not the first screen |
| `arrange?` | `split`: `step` (default) or `corners` |
| `corner?` | `low`: `left` (default) or `right` |
| `stand?` | `behind`: `{ x, height, overlap }`: middle in % of width (62), height in % of screen (56), share of the last line covered (0.25) |
| `align?` | `behind`: `center` (default) or `start` |
| `ground?`, `ink?` | `page`, `ink`, `accent` or any colour; the text colour |
| `headerSpace?` | room kept for your header, default `4.5rem` |
| `shade?` | the shade over a picture that carries words: `true` (default), `"light"` or `false` for a dark picture |
| `headingLevel?` | 1 (default), 2, 3 |

## Your header on top

The cover keeps `--gw-header-space` (or `headerSpace`) free at the top. Lay your header over it, give it the same height and the cover's ink:

```css
body { position: relative; }
.home .site-header { position: absolute; inset: 0 0 auto; z-index: 10; height: 4.5rem; background: none; }
/* split and low, on a picture */
.home .site-header { color: #ffffff; }
/* behind (default accent ground) */
.home .site-header { color: var(--site-block-on-accent); }
/* claim (page ground) */
.home .site-header { color: var(--site-block-fg); }
```

If you set `ink` or `ground`, use that ink for the header. Over a picture the cover draws a short dark fade behind the header.

## Type and colour

Faces come from `--site-block-heading-font` and `-heading-weight`. Set `--gw-display-em`, the average width of a letter of your face in em: this is what keeps lines inside the screen. Then check your own headline once.

| Face | `--gw-display-em` |
|---|---|
| a plain grotesque, weight 500 | 0.50 |
| a light italic serif | 0.43 |
| a wide heavy face in capitals | 0.97 |

Also: `--gw-display-weight`, `-tracking` (-0.03em), `-leading` (0.92), `-case` (none), `-style`, `-max` (the largest size), `--gw-edge`, `--gw-corner` (0), `--gw-poster-height` (the whole screen), `--gw-shade-color`, `--gw-shade` (46%), `--gw-shade-small` (62%), `--gw-header-shade` (64%).

With an italic face whose letters hang far to the left, raise `--gw-edge`.

## The shade and contrast

One shade lies over the whole picture, as wide as the cover, so it has no edge: at the top for the site's header (`--gw-header-shade`), an even veil where the large words stand (`--gw-shade`) and deeper where the small text stands (`--gw-shade-small`). In `low` the upper part of the picture gets only a light veil. At the default strengths white headline text stays at 3 to 1 or better, and small white text at 4.5 to 1 or better, even over plain white. `"light"`, a lower value or a light `ink` needs your own check.

## Movement and scripts

No script. CSS scroll-driven animation (`transform` and `opacity` only) where the browser has it and the visitor has not asked for less motion: the `split` picture sinks and dims, the `low` and `claim` pictures slide a little, the `behind` object rises faster than the word. The object also settles into place once when the page opens. The headline is there from the first paint.

With its own phone lines the heading holds the wide lines as real text; the phone lines are drawn by CSS from data, hidden from screen readers. So the words are said once, and on a phone they cannot be selected.

## How to take it

```sh
cd web-units-react/poster-cover && npm pack --pack-destination <site>/vendor/poster-cover
cd <site> && npm install ./vendor/poster-cover/kaigilb-gilbwebsitecode-react-poster-cover-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
