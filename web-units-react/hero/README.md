# web hero (React)

The hero section that opens a web page: the headline in large type, an optional line under it, an optional picture beside it and an optional button to the page's one main next step. React 19. It looks the same as the Vue unit `web-units/hero`.

## What this is

`<Hero title subtitle ctaLabel ctaTo image imageAlt />` draws a `<section>` on a 5 % accent tint:

- the title as the page's `<h1>`, 2.25 rem, 3 rem from 640 px;
- the line under it, when given;
- the button, when `ctaLabel` is given, linking to `ctaTo` (default `/contact/`);
- the picture, when `image` or `picture` is given. From 1024 px the text and the picture sit side by side; without a picture the text is centred.

**Script in the visitor's browser: none.** The component is a plain function with no state and no effect. A build that writes the page to HTML draws all of it, and React does not have to be sent.

Options, all off unless set (without them the part is drawn as in 0.1.0): an eyebrow line, a quiet second link, your own content under the buttons, text alignment, two larger headline sizes, and two more layouts.

## What this is not

- Not the page's call-to-action band further down.
- Not the site's header or menu.
- Not a picture resizer. For a responsive picture, make it in the site and pass it as `picture`.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-hero`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-hero
cd web-units-react/hero && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-hero
cd <site> && npm install ./vendor/gilbwebsitecode-react-hero/kaigilb-gilbwebsitecode-react-hero-0.2.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite 8 does this with no extra setting, also when it draws pages at build time.

Then:

```tsx
import { Hero } from "@kaigilb/gilbwebsitecode-react-hero";

<Hero title="Leaks fixed today" subtitle="Same day, all of town." ctaLabel="Book a visit" ctaTo="/book/"
  image="/van.jpg" imageAlt="Our van" imageWidth={1200} imageHeight={800} />
```

## What you pass

| Prop | Meaning |
|---|---|
| `title` | the headline |
| `subtitle?` | the line under it |
| `ctaLabel?` | the button's words; no label, no button |
| `ctaTo?` | the button's route, default `/contact/` (with the slash, so a host that redirects `/contact` is not asked twice) |
| `linkComponent?` | the component that links a route, given `to` and `className` (React Router's `Link`); default a plain `<a href>` |
| `image?` | the picture's address; drawn as `<img loading="eager" fetchPriority="high">` |
| `imageAlt?` | the picture's text alternative. Unset: the title. `""` marks the picture as decoration, the usual choice for a `cover` background |
| `imageWidth?`, `imageHeight?` | the picture's size, so the browser keeps room for it while it loads. Give both |
| `picture?` | your own picture, for example a responsive `<picture>`, drawn instead of `image`. Its `img` gets the same width and rounding. Set its `alt`, size, `loading` and `fetchPriority` yourself |
| `eyebrow?` | a short line above the headline |
| `secondaryLabel?`, `secondaryTo?` | a quiet second link beside the button. Drawn only with both |
| `children?` | anything of your own, drawn under the buttons |
| `align?` | `"center"` or `"start"`. Unset: centred without a picture, at the start with one |
| `size?` | `"md"` (default), `"lg"` or `"xl"`. `lg` and `xl` grow with the screen with `clamp()`. At every size a word longer than the line breaks instead of running off the screen |
| `layout?` | `"split"` (default): text and picture side by side from 1024 px. `"stacked"`: the text, then the picture at full width. `"cover"`: the picture fills the section behind the text, under an even shade |

About `cover`:

- It needs `image` or `picture`. Without one it is drawn as `split`, so light text never lands on a light ground.
- The section is at least 70 % of the small viewport height (`70svh`) and grows with the text.
- With the default shade (0.6, black) the headline has at least 5.7 to 1 contrast and the other text 5.2 to 1, also over a pure white picture. A weaker shade or darker text colours can break this; check your own values.
- The picture is cropped to fill the section (`object-fit: cover`). `--gw-hero-focus` says which part stays in view.

React adds a preload line for an eager `image` to the built page's head.

## Theme

CSS variables on `:root`, with neutral fallbacks. Every website block in this library reads the same `--site-block-*` set.

- `--site-block-fg` text
- `--site-block-muted` secondary text
- `--site-block-accent` the accent (the button and the tint)
- `--site-block-on-accent` text on the accent
- `--site-block-radius` button corners (default `0.375rem`)
- `--site-block-radius-lg` picture corners (default `0.5rem`)
- `--site-block-motion` the hover transition (default `150ms`)
- `--site-block-heading-font` the headline's font (default: the page's). A rule of your own on `h1` still wins over it
- `--site-block-heading-weight` the headline's weight (default `700`)
- `--site-block-cover-shade` the cover shade's strength, 0 to 1 (default `0.6`)
- `--site-block-cover-shade-color` the shade's colour (default black)
- `--site-block-cover-fg` headline and links on a cover (default white)
- `--site-block-cover-muted` the other text on a cover (default `#f3f4f6`)
- `--gw-hero-focus` the part of the picture that stays in view when it is cropped, as `object-position` (default `center`, for example `right top`). For `cover` and `stacked`, also with your own `picture`. A `stacked` picture is only cropped if your CSS gives it a height
- `--site-block-focus` the keyboard focus ring (default: the accent; on a `cover` the ring uses the cover text colour)
- `--site-block-print-fg` text on paper (default `#1a1a1a`)

The layouts change at screen widths (media queries), not at the width of the column the part sits in.

The styles are plain CSS in `src/hero.css`, imported by the component. Every class starts with `gw-hero`. No Tailwind is needed. The button's fade is off when the visitor asks for reduced motion.


## Keyboard, paper and forced colours

- The button and the link show a 2 px ring when reached by keyboard.
- On paper all text is dark, the button is outlined, and a `cover` picture is printed under the text without its shade.
- In forced-colour mode the part uses the system colours, and a `cover` picture follows the text.

## Source

The Vue unit `web-units/hero` (0.1.1) in this repository, rewritten for React with the same sizes, colours and breakpoints. Changed: the default button route ends with a slash; `picture`, `imageWidth` and `imageHeight` are new; the Vue unit's `imageComponent` and `imageProps` are replaced by `picture`; the picture asks for high priority.

Version 0.2.0 also keeps an empty `imageAlt` empty, breaks long words at every size, and adds the focus, paper and forced-colour rules. It adds `eyebrow`, `secondaryLabel`, `secondaryTo`, `children`, `align`, `size`, `layout`, and the heading and cover variables.
