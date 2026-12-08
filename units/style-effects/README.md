# style-effects

A catalogue of 112 app styles, the code an app copies in for each, a live preview of each, and the prompt that tells an AI coder to build one into the person's app.

## What this is

- `STYLES` and `CATEGORIES`: the catalogue (data only). Each entry has a name, a short text, a category, a scope (`app`, `place` or `both`), an `instant` flag, 0 to 3 choices and what it does under reduced motion. `styleById`, `stylesIn` and `searchStyles` read it.
- Recipes, `src/recipes/<id>/`: a `README.md` (what to copy, where, how to take it back) and a `style.css`, plain CSS, class prefix `se-<id>`, choices as `--se-<id>-<choice>` custom properties. In this version only the 13 Visual Styles have recipes; the Basics go through `style-runtime` and the other categories follow in later versions.
- `loadPreviews(category)`: a small React scene per style, drawn with the recipe's own CSS, so the preview is what the app gets. Only `visual` has previews so far; the other categories give `{}`.
- `promptFor(entry, values, place, { repo, ref })`: the exact chat prompt. `validateChoices` checks the values and throws on a bad one.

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
const text = promptFor(entry, { blur: "24" }, null, { repo: "KaiGilb/GilbPlatformCode", ref: "main" });
```

An app takes a recipe by copying its folder's `style.css` (the recipe README says where). Recipes are reachable at `@kaigilb/gilbplatformcode-style-effects/recipes/<id>/style.css`.

## Host must supply

- React `^19.0.0` (peer), only for the previews.
- The style tokens `--accent`, `--paper`, `--ink`, `--surface`, `--lines` (and `--accent-ink` on accent fills), as `style-runtime` writes them. Every recipe has a fallback for each.
- A bundler that imports `.css` files, for the previews.
- The `repo` and `ref` for `promptFor`; the unit names no host.

## Do not

- Do not put a colour, a font, a remote `url(` or an `@import` in a recipe. The check allows `url("data:image/svg+xml,` only.
- Do not re-write theme logic in `dark-mode-switch`; it uses `ThemeToggle` from `style-runtime/react`.
- Do not change a `name` or `short` of an entry without Kai: they are the words he approved.

## Proof

```
node scripts/proof.mjs style-effects
```
