# web big-words (React)

A few words very large, in three looks: a paragraph that lights up, one real number, or one quote. No script.

## At a glance

- For: the one thing to remember: what you stand for, one number you can show, or what a customer said.
- Which businesses: any; strongest for consultants, clinics, architects, makers, restaurants.
- Pictures: none needed. `paragraph` may take one tiny one (about 2:1, at least 500 px wide) in the first lines.
- Words: `paragraph` 25 to 45 words; `number` up to 9 characters and a sentence of up to 20 words; `quote` up to 20 words.
- Do not use it: when the words say nothing (it shows most here), without a true source for a number, or with a made-up quote.

## Use

```tsx
import { BigWords } from "@kaigilb/gilbwebsitecode-react-big-words";

<BigWords label="About us" text="We throw every pot by hand in a small workshop behind the bakery, fire it with wood, and sell it to the people who will eat from it every day." />
<BigWords look="number" value="4 200" text="loaves left our oven last winter." source="Own till rolls, November to March." />
<BigWords look="quote" text="The bowl I reach for first." who="Ada Berg" role="Saturday customer" />
```

| Prop | Meaning |
|---|---|
| `look?` | `paragraph` (default), `number`, `quote` |
| `text?` | the paragraph, the sentence beside the number, or the quote (no quote marks: the part adds those of the page's language) |
| `label?`, `headingLevel?` | a short label (in the indent on a wide screen); a heading only when `headingLevel` is given |
| `image?`, `imageAlt?`, `imageWidth?`, `imageHeight?`, `picture?`, `priority?` | `paragraph`: the tiny picture |
| `value?`, `source?`, `sourceTo?` | `number` |
| `who?`, `role?` | `quote` |
| `lines?`, `phoneLines?` | `quote`: your own line breaks, one string a line; other lines for a phone |
| `ground?`, `ink?` | `page` (default), `ink`, `accent` or a CSS color; give `ink` with your own color |
| `linkComponent?` | your router's link for `sourceTo` |

## Light, sizes

Where the browser supports scroll-driven animation the words of a paragraph go from dim to full while it crosses the screen, on the `page` and `ink` grounds. The dim word is 4.5 to 1 or better when your text color is about 10 to 1 or better against the ground. On `accent` and your own color the words stay full unless you set `--gw-words-dim` (0 to 1: measure it). Still and full with reduced motion, in print and in older browsers.
A very long word makes paragraph and quote smaller, down to 22 to 28 px; a longer one breaks. Your `lines` are never broken by the browser down to that size.

## Theme

`--site-block-bg`, `-fg`, `-muted`, `-accent`, `-on-accent`, `-focus`, `-heading-font`, `-heading-weight`, `-print-fg`; `--gw-edge` (side margin), `--gw-corner` (0).
Display type: `--gw-display-em` (width of one letter in em; default 0.52; set it for your face, and a little high if unsure: 0.88 for a very wide heavy capital face, 0.47 for a plain grotesque, 0.44 for a light italic serif), `--gw-display-weight`, `-tracking`, `-leading`, `-case`.
Its own: `--gw-words-ground-ink`, `--gw-words-dim`.

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/big-words && npm pack --pack-destination <site>/vendor/big-words
cd <site> && npm install ./vendor/big-words/kaigilb-gilbwebsitecode-react-big-words-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
