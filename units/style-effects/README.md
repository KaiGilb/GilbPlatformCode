# style-effects

A catalogue of 161 app styles in 11 categories, the code an app copies in for each, a live preview of each, and the prompt that tells an AI coder to build one into the person's app.

0.3.1: the live previews never call `document.startViewTransition`; a click on Page Transition, Theme Reveal or Shared Element Transition runs the same in-frame motion as the loop. The recipes themselves still use the real API.

## What this is

A catalogue of 161 app styles in 11 categories (6 Basics, 155 with a recipe), the plain CSS (and, in 43 of them, a small script) an app copies in for each, a live preview of each, and the prompt that tells an AI coder to build one in.

By category: Basics 6, Visual Styles 19, Lighting & Texture 14, Animation 22, Mouse Interactions 16, Scrolling 17, Typography 17, Layout 18, UX Patterns 22, Backgrounds & Patterns 5, Data Display 5. Of the 161, 85 are Kai's approved styles, 70 are researched additions (`added: true`) and 6 are the Basics.

- `STYLES` and `CATEGORIES`: the catalogue (data only). Each entry has a name, a short text, a category, a scope (`app`, `place` or `both`), an `instant` flag, 0 to 3 choices and what it does under reduced motion. `styleById`, `stylesIn` and `searchStyles` read it.
- Recipes, `src/recipes/<id>/`: a `README.md` (what to copy, where, how to take it back) and a `style.css`, plain CSS, class prefix `se-<id>`, choices as `--se-<id>-<choice>` custom properties. A recipe may also hold a `behavior.js` (plain ES module, `attach(root, options?)` returns a detach, honours reduced motion) for effects that need script. The Basics go through `style-runtime` and have no recipe; every other entry (155) has one, and 43 of those hold a `behavior.js`. The house rules are in `src/recipes/RECIPE-GUIDE.md`.
- `loadPreviews(category)`: a small React scene per style, drawn with the recipe's own CSS, so the preview is what the app gets. One file per category (`src/previews/<category>.tsx`, with its own `previews-<category>.css`), loaded lazily; every category except the Basics has a preview for every entry (155 previews); the Basics give `{}`.
- `promptFor(entry, values, place)`: the exact chat prompt. It points the AI at the app's own GilbPlatformCode library clone (the `file:` path of its `@kaigilb` units) and no longer prints a repository or ref; the old fourth argument is still accepted and ignored. `validateChoices` checks the values and throws on a bad one.

No network, no vault, no host names, no fonts. React is the only runtime peer.

## What this is not

- Not what the app loads at runtime. The app copies one recipe's CSS in; it does not import this package.
- Not the app's style record. Colours, fonts, buttons and windows live in `style-runtime`; this unit only describes them (the Basics) and points to it.
- Not a font or image host. Previews are drawn with CSS; the grain and halftone use inline SVG.

## How to take it

Package: `@kaigilb/gilbplatformcode-style-effects` (private). Use it in the gallery that shows the catalogue:

```ts
import { CATEGORIES, stylesIn, searchStyles, promptFor, loadPreviews } from "@kaigilb/gilbplatformcode-style-effects";

const previews = await loadPreviews("visual");
const Preview = previews["glassmorphism"];
const text = promptFor(entry, { blur: "24" }, null);
```

An app takes a recipe by copying its folder's `style.css` (the recipe README says where). Recipes are reachable at `@kaigilb/gilbplatformcode-style-effects/recipes/<id>/style.css`.

## Host must supply

- React `^19.0.0` (peer), only for the previews.
- The style tokens `--accent`, `--paper`, `--ink`, `--surface`, `--lines` (and `--on-accent` for text on accent fills; `--accent-ink` is accent-coloured text on the paper, optional), as `style-runtime` writes them. Every recipe has a fallback for each.
- A bundler that imports `.css` files, for the previews.
- A local clone of GilbPlatformCode, which the app already uses for its `file:` units; the prompt tells the AI to update it to its latest main first.

## Browser support

- Style queries (`@container style()`) drive the non-default select choices: Chrome, Edge and Safari 18+. Elsewhere the default choice shows.
- Scroll-driven animations, view transitions, anchor positioning, `corner-shape` and `field-sizing` all have `@supports` fallbacks, so a browser without them shows a plain, working version.

## Tokens

- `--on-accent` is text on an accent fill.
- `--accent-ink` is accent-coloured text on the paper (optional).

## Do not

- Do not put a colour, a font, a remote `url(` or an `@import` in a recipe. The check allows `url("data:image/svg+xml,` only.
- Do not re-write theme logic in `dark-mode-switch`; it uses `ThemeToggle` from `style-runtime/react`.
- Do not change a `name` or `short` of an entry without Kai: they are the words he approved.

## Where it came from

New code, in this repository (`KaiGilb/GilbPlatformCode`), commit `4774ffbb032bb1b2126f952e81ad336cf23eff49` (main when 0.2.0 landed); 0.3.0 adds the rest of the catalogue. Built for the App Style Studio's Effects group; the catalogue holds Kai's approved names and short texts.

## Proof

```
node scripts/proof.mjs style-effects
```
