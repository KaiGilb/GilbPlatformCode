# web held-thing (React)

One screen stays still while pictures of one object cross-fade in one place and short texts change beside it.

## At a glance

- For: how a thing is made, a dish, a house, a method in steps, one view from morning to night.
- Which businesses: makers, kitchens, builders, studios.
- Pictures: 3 to 5 of the SAME object from the SAME camera: same size, same place in the frame. Cut-outs on a transparent ground (`fit="contain"`), or full frames from a fixed camera (`fit="cover"`), at least 1600 px high. No text lies on them.
- Words: 3 or 4 steps, a title of 2 to 4 words over two lines and at most 30 words of text each.
- Do not use it: if you cannot show the same object from the same camera (different objects cross-fading look like a fault), twice on a page, or for things the visitor wants to skim.

## Use

```tsx
import { HeldThing } from "@kaigilb/gilbwebsitecode-react-held-thing";

<HeldThing steps={[{ image: "/jug-1.webp", title: ["One pull", "of clay"], text: "Thrown in a single go." }, ...]} />
```

| Prop | Meaning |
|---|---|
| `steps` | `{ image?, picture?, imageAlt?, imageWidth?, imageHeight?, focus?, title?, phoneLines?, text? }[]`. A step with no title and no text keeps the words before it |
| `label?` | the section's name, "In steps" |
| `ground?`, `ink?` | the field |
| `fit?` | `contain` (default), `cover` |
| `side?` | the object's side, `end` (default) or `start` |
| `counter?` | the step counter, default true |
| `headingLevel?` | 2 |
| `priority?` | all pictures load at once, the first first |

## Theme

`--site-block-bg`, `-fg`, `-accent`, `-on-accent`, `-focus`, `-heading-font`, `-heading-weight`.
Display type: `--gw-display-weight` (400), `-tracking`, `-leading`, `-case`, `-em`.
`--gw-display-em` is the typeface's width per letter; set it a little high. Measured on lines of sample text: a wide heavy face in capitals (Anybody at width 135) about 0.97, a plain grotesque (Host Grotesk 500) about 0.5, a light italic serif (Playfair 300) under 0.44. The default is 0.52.
`ground` is `page` (default), `ink` (the site's two colours swapped), `accent` or any CSS colour; give `ink` with a colour of your own. `--gw-edge` is the side margin.
Its own: `--gw-held-title-size`, `--gw-held-length` (section height; default 150svh plus 50svh a step).

## Movement and scripts

No script. Where the browser drives animation from the scroll (`animation-timeline: view()`), the screen is held and only opacity and a small `translate` of the words change. Each picture change takes about a quarter of a step; halfway through, both views show faintly over each other.
Everywhere else, with reduced motion, on screens lower than 32rem and on paper, the steps stand under each other, each with its picture and words. Under 900 px wide the object takes the top of the screen and the words the bottom. With large text settings on a short phone, long texts can reach the counter.

## How to take it

Pack the unit from a clone of the repository at a commit, keep the packed file in the site's `vendor/` folder and install that file:

```sh
cd web-units-react/held-thing && npm pack --pack-destination <site>/vendor/held-thing
cd <site> && npm install ./vendor/held-thing/kaigilb-gilbwebsitecode-react-held-thing-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build must compile both (Vite does). React 19.
