# web name-ending (React)

The last screen of a page: contact facts, one action, and the business name as live text along the whole width. No script.

## At a glance

- For: the foot of a home page; it can be the footer. `form="picture"` for a calm ending with a picture and small type.
- Which businesses: all. The name form suits a short, proud name; the picture form suits studios, photographers, stays.
- Pictures: none for `name`. `picture`: one, at least 2000 px wide, calm in its lower half, and tall enough to be cut for a phone.
- Words: a name of 3 to 24 letters; up to three columns of two or three lines; one short line and one button.
- Do not use it: twice on a site's page, with a name longer than about 24 letters, or under another large footer.

## Use

```tsx
import { NameEnding } from "@kaigilb/gilbwebsitecode-react-name-ending";

<NameEnding as="footer" name="Kiln House" title="Bread is ready from seven." ctaLabel="Order"
  facts={[
    { label: "Come by", lines: ["14 Harbour Lane", "Old Town"] },
    { label: "Write", lines: [{ text: "hello@example.test", href: "mailto:hello@example.test" }] },
  ]}
  footer={<a href="/privacy/">Privacy</a>} />
```

| Prop | Meaning |
|---|---|
| `name` | the business name |
| `nameLines?` | how it breaks below 600 px. Default: more than eight letters in several words break in two |
| `form?` | `name` (default) or `picture` |
| `facts?` | up to three of `{ label?, lines: (string or { text, href })[] }` |
| `title?`, `ctaLabel?`, `ctaTo?` (`/contact/`), `linkComponent?`, `children?` | a short line and one action |
| `footer?` | your footer links, drawn quietly above the name |
| `as?` | `section` (default) or `footer` |
| `image?`, `imageAlt?` (`""`), `imageWidth?`, `imageHeight?`, `picture?`, `focus?` | for `form="picture"` |
| `ground?`, `ink?` | `page`, `ink`, `accent` (default for `name`) or any colour; the text colour |
| `headingLevel?` | of `title`, 2 by default |

## Layout

From 60rem of width the action stands first, on 40 % of the row, with the facts beside it. Below that the action has its own row above the facts.

## Type and fit

The name is SVG text. Its size comes from a count of its letters and `--gw-display-em` (average letter width of your headline face in em: about 0.50 for a plain grotesque, 0.43 for a light italic serif, 0.97 for a wide heavy face in capitals). The browser then draws it to exactly the width, so a wrong value squeezes or widens the letters a little; it never overflows. A name of three or four letters is held to a height and widened by up to a quarter.

Also: `--site-block-heading-font`, `-heading-weight`, `--gw-display-weight`, `-tracking`, `-case`, `-style`, `--gw-name-max`, `--gw-edge`, `--gw-corner`, `--gw-ending-height`, `--gw-shade` (62%, under the picture form's text), `--gw-shade-color`.

## Contrast

In the picture form the text stands on a shade that holds white small text at 4.5 to 1 or better even over plain white. On a flat ground the contrast is that of your two colours.

## Movement and scripts

No script. Where the browser can drive an animation from the scroll, and the visitor has not asked for less motion, the name rises into place while the field comes in.

## How to take it

```sh
cd web-units-react/name-ending && npm pack --pack-destination <site>/vendor/name-ending
cd <site> && npm install ./vendor/name-ending/kaigilb-gilbwebsitecode-react-name-ending-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
