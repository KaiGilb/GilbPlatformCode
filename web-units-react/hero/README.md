# web hero (React)

The hero section that opens a web page: the headline in large type, an optional line under it, an optional picture beside it and an optional button to the page's one main next step. React 19. It looks the same as the Vue unit `web-units/hero`.

## What this is

`<Hero title subtitle ctaLabel ctaTo image imageAlt />` draws a `<section>` on a 5 % accent tint:

- the title as the page's `<h1>`, 2.25 rem, 3 rem from 640 px;
- the line under it, when given;
- the button, when `ctaLabel` is given, linking to `ctaTo` (default `/contact/`);
- the picture, when `image` or `picture` is given. From 1024 px the text and the picture sit side by side; without a picture the text is centred.

**Script in the visitor's browser: none.** The component is a plain function with no state and no effect. A build that writes the page to HTML draws all of it, and React does not have to be sent.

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
cd <site> && npm install ./vendor/gilbwebsitecode-react-hero/kaigilb-gilbwebsitecode-react-hero-0.1.0.tgz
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
| `imageAlt?` | the picture's text alternative, default the title |
| `imageWidth?`, `imageHeight?` | the picture's size, so the browser keeps room for it while it loads. Give both |
| `picture?` | your own picture, for example a responsive `<picture>`, drawn instead of `image`. Its `img` gets the same width and rounding. Set its `alt`, size, `loading` and `fetchPriority` yourself |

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

The styles are plain CSS in `src/hero.css`, imported by the component. Every class starts with `gw-hero`. No Tailwind is needed. The button's fade is off when the visitor asks for reduced motion.

## Source

The Vue unit `web-units/hero` (0.1.1) in this repository, rewritten for React with the same sizes, colours and breakpoints. Changed: the default button route ends with a slash; `picture`, `imageWidth` and `imageHeight` are new; the Vue unit's `imageComponent` and `imageProps` are replaced by `picture`; the picture asks for high priority.
