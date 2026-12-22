# web pricing (React)

An offering's plans side by side: each column has the plan's name, its price, an optional period, the list of what it includes and an optional button to choose it. One plan may be featured. React 19. It looks the same as the Vue unit `web-units/pricing`.

## What this is

`<Pricing heading plans />` draws a `<section>` with an optional centred `<h2>` and one bordered column per plan: the name as an `<h3>`, the price large with `/<period>` after it, the included items as a list with a check (hidden from screen readers), and the button when `ctaLabel` is given, linking to `ctaTo` (default `/contact/`). A `featured` plan has the accent border and a filled button; the others an outlined one. One column on a phone, two from 640 px, three from 1024 px.

**Script in the visitor's browser: none.** The component is a plain function with no state and no effect. A build that writes the page to HTML draws all of it, and React does not have to be sent.

Options, all off unless set (without them the part is drawn as in 0.1.0): a heading aligned to the start, the heading's level, one plan per row, columns that follow the number of plans, larger text, a note under each price and a visible label on the featured plan.

## What this is not

- Not a checkout or a price calculator: the button is a link.
- Not a feature list without prices.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-pricing`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-pricing
cd web-units-react/pricing && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-pricing
cd <site> && npm install ./vendor/gilbwebsitecode-react-pricing/kaigilb-gilbwebsitecode-react-pricing-0.2.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite 8 does this with no extra setting, also when it draws pages at build time.

Then:

```tsx
import { Pricing, type Plan } from "@kaigilb/gilbwebsitecode-react-pricing";

const plans: Plan[] = [
  { name: "Starter", price: "$0", period: "mo", features: ["1 site"], ctaLabel: "Choose" },
  { name: "Growth", price: "$29", period: "mo", features: ["Everything in Starter"], ctaLabel: "Choose", featured: true },
];

<Pricing heading="Pricing" plans={plans} />
```

## What you pass

| Prop | Meaning |
|---|---|
| `heading?` | the section's `<h2>` |
| `plans` | `{ name, price, period?, note?, features, ctaLabel?, ctaTo?, featured? }[]`; `price` is shown as written |
| `linkComponent?` | the component that links a route, given `to` and `className` (React Router's `Link`); default a plain `<a href>` |
| `align?` | the heading: `"center"` (default) or `"start"` |
| `headingLevel?` | `2` (default) or `3`. Plan names are one level lower. Without `heading`, plan names are at this level, so no level is skipped |
| `layout?` | `"grid"` (default) or `"rows"`: from 768 px one plan per line (name and price, what it includes, button); stacked on a phone |
| `columns?` | `"auto"`, for `grid`. Unset: one, two, then three columns, as before |
| `size?` | `"md"` (default) or `"lg"` |
| `featuredLabel?` | words shown on the top edge of a `featured` plan, in your language |

Each plan also takes `note?`, a short line under the price.

With `columns="auto"`:

| Plans | Columns |
|---|---|
| 1 | one, centred |
| 2 | one, then two centred from 640 px |
| 3 | one, then three from 768 px |
| 4 | one, two from 640 px, four from 1024 px |
| 5, 6, 8, 9 | one, then three in a row from 768 px, the last row centred |
| 7, 10 | one, then four in a row from 1024 px, the last row centred |

Wherever the plans stand in one column it is at most 28rem wide, centred, or at the start with `align="start"`.

Do not mark more than one plan `featured`. Do not list a plan the site does not sell.

## Theme

CSS variables on `:root`, with neutral fallbacks. Every website block in this library reads the same `--site-block-*` set.

- `--site-block-fg` text
- `--site-block-muted` secondary text and borders
- `--site-block-accent` the accent (buttons, checks, the featured border)
- `--site-block-on-accent` text on the accent
- `--site-block-radius` button corners (default `0.375rem`)
- `--site-block-radius-lg` column corners (default `0.5rem`)
- `--site-block-motion` the hover transition (default `150ms`)
- `--site-block-heading-font` the heading's and plan names' font (default: the page's). A rule of your own on those heading elements still wins over it
- `--site-block-heading-weight` their weight (default `600`)
- `--site-block-focus` the keyboard focus ring (default: the accent)
- `--site-block-print-fg` text and borders on paper (default `#1a1a1a`)

The columns change at screen widths (media queries), not at the width of the column the part sits in.

The styles are plain CSS in `src/pricing.css`, imported by the component. Every class starts with `gw-pricing`. No Tailwind is needed. The button's fade is off when the visitor asks for reduced motion.


## Keyboard, paper and forced colours

- Each button shows a 2 px ring when reached by keyboard.
- On paper all text is dark, buttons and boxes are outlined, and the featured plan has a heavier border.
- In forced-colour mode the part uses the system colours; borders, buttons and the featured mark stay visible.
- A word longer than its column breaks.

## Source

The Vue unit `web-units/pricing` (0.1.1) in this repository, rewritten for React with the same sizes, colours and breakpoints. Changed: the default button route ends with a slash, and two plans may have the same name. Without a heading, plan names are `<h2>` (the Vue unit uses `<h3>`).

Version 0.2.0 adds `align`, `headingLevel`, `layout`, `columns`, `size`, `featuredLabel`, the plan's `note`, and the heading variables.
