# web show-list (React)

Four to eight large names on one side; one picture is held on the other and changes with the name nearest the middle of the screen, under the pointer or in keyboard focus.

## At a glance

- For: services, products, courses or a menu, instead of a row of small cards.
- Which businesses: any with 4 to 8 things to name: pottery, bakery, workshop, clinic, studio, farm.
- Pictures: one per name, the same kind of crop, near upright (about 4:5 to 1:1), at least 1200 px wide, the subject in the middle (on a phone they are cut to a wide band). No words are laid on them. Works with none.
- Words: names of 1 to 3 words; one line of about 12 words each; heading up to 4 words.
- Do not use it: for more than 8 names or fewer than 4, or for things to compare side by side.

## Use

```tsx
import { ShowList } from "@kaigilb/gilbwebsitecode-react-show-list";

<ShowList heading="What we make" items={[
  { name: "Bowls", text: "Six sizes that nest, each thrown by hand.", image: "/bowls.jpg", to: "/bowls/" },
]} />
```

A built page takes the script from `@kaigilb/gilbwebsitecode-react-show-list/enhance` (under 1 KB compressed):

```ts
import { enhanceShowList } from "@kaigilb/gilbwebsitecode-react-show-list/enhance";
document.querySelectorAll<HTMLElement>('[data-enhance="show-list"]').forEach((el) => enhanceShowList(el));
```

| Prop | Meaning |
|---|---|
| `items` | `{ name, text?, to?, image?, imageAlt?, imageWidth?, imageHeight?, picture?, focus? }[]`. More than 8 are not drawn |
| `heading?`, `headingLevel?` | default level 2; names are one lower |
| `side?` | side of the names: `start` (default) or `end` |
| `ground?`, `ink?` | `page` (default), `ink`, `accent` or a CSS color; give `ink` with your own color |
| `priority?` | the first picture loads at once |
| `linkComponent?` | your router's link, given `to` |

## Script, phone, contrast

Without the script, and in a screen lower than 30rem, every name stands with its text and picture. Below 48rem each name is followed by its text and picture, script or not.
With the script on a wider screen only the text of the name you are at is seen (all texts stay in the page for screen readers).
Resting names are dimmed by color on the `page` and `ink` grounds (66 % of your text color; 4.5 to 1 holds when your text color is strong, about 10 to 1 or better). On `accent` and on your own color nothing is dimmed, and the name you are at is underlined. `--gw-list-dim` (a percentage) sets the dimming yourself: measure it.
All names have one size, set by the longest. A very long name turns between words, or alone gets smaller; keep names short.
The picture fades in 0.3 s; with reduced motion it changes at once.

## Theme

`--site-block-bg`, `-fg`, `-muted`, `-accent`, `-on-accent`, `-focus`, `-heading-font`, `-heading-weight`, `-print-fg`; `--gw-edge` (side margin), `--gw-corner` (0).
Display type: `--gw-display-em` (width of one letter in em; default 0.52; set it for your face, and a little high if unsure: 0.88 for a very wide heavy capital face, 0.47 for a plain grotesque, 0.44 for a light italic serif), `--gw-display-weight`, `-tracking`, `-leading`, `-case`.
Its own: `--gw-list-ground-ink`, `--gw-list-stage` (width of the held picture, 40vw), `--gw-list-dim`.

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/show-list && npm pack --pack-destination <site>/vendor/show-list
cd <site> && npm install ./vendor/show-list/kaigilb-gilbwebsitecode-react-show-list-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
