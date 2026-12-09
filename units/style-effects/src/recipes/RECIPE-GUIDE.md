# Recipe guide

The house rules for a recipe, its live preview and its optional `behavior.js`. The tests in `src/recipes.test.ts`, `src/previews.test.tsx`, `src/behaviors.test.ts` and `scripts/check-host-agnostic.mjs` enforce them; they read the folders, so you add files and no test file changes.

## Folder layout

```
src/recipes/<id>/README.md      required, at most 40 lines
src/recipes/<id>/style.css      required
src/recipes/<id>/behavior.js    only when the effect needs script
src/previews/<category>.tsx     one entry per style id, in your category's map
src/previews/previews-<category>.css   the scene classes of your category (se-pv-<category>-*)
```

`<id>` is the catalogue id (kebab-case). A folder with no catalogue entry fails; an entry of a category that has any preview but no recipe or no preview fails.

## README sections (copy the Visual Styles, e.g. `glassmorphism/README.md`)

In this order, each `##`:

1. `What it does`: what the person sees, and when to use it.
2. `Copy`: what to copy and where, e.g. copy `style.css` to `src/styles/effects/<id>.css` and import it once in `src/main.tsx`. With a `behavior.js`: also copy it to `src/styles/effects/<id>.js` and say where `attach()` is called (see below).
3. `Apply`: whole app (class on `<body>`) or one place (class on the block).
4. `Choices`: one line per choice, `--se-<id>-<choice>` and its default. Write `None.` when the entry has no choices. Required when the entry has choices.
5. `Take it back`: remove the import, delete the copied files, remove the class (and the `attach()` call).
6. `Reduced motion`: what stops or softens. The rule stays in the file.

End with the line about the style tokens (copy it from a Visual README).

## style.css

- Plain CSS. Every class you define starts with `se-<id>` (`.se-<id>`, `.se-<id>__part`, `.se-<id>--state`). Classes of the host app (`.card`, `.panel`, `[data-surface]`) may appear only inside `:where()`, `:not()`, `:is()` or `:has()`.
- No `@import`, no `@font-face`, no `url(` except an inline `url("data:image/svg+xml,...")`, no remote file of any kind.
- No font of your own: `font-family` may only be `inherit`, a generic family, a system font or a `var()`.
- No colour literal outside a `var()` fallback. Take colours from the app's tokens, each with a fallback:
  `--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` (text on an accent fill), `--accent-ink` (accent-coloured text on the paper, for links; optional), e.g. `var(--accent, #3b5bdb)`. Mix with `color-mix(in srgb, var(--accent, #3b5bdb) 30%, transparent)`.
- A choice is a custom property `--se-<id>-<choice>`, always read with a fallback equal to the choice default: `var(--se-<id>-<choice>, 16px)`. The catalogue entry's `choices` and the CSS must agree (a test checks the property is read with a fallback).
- When the entry's `motion` is not `"none"`, a `@media (prefers-reduced-motion: reduce)` rule is required (`animation: none; transition: none;`, or the quiet version of the effect).

## behavior.js (only when CSS cannot do it)

For a magnetic button, scroll progress, a typewriter and the like. A plain ES module:

```js
export function attach(root, options = {}) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) return () => {};           // honour it: do nothing, or show the still end state
  const onMove = (e) => { /* ... */ };
  root.addEventListener("pointermove", onMove);
  return () => root.removeEventListener("pointermove", onMove); // detach
}
```

- No dependencies and no `import` of any kind. No network (`fetch`, `XMLHttpRequest`, sockets, `sendBeacon`), no storage (`localStorage`, `sessionStorage`, `indexedDB`, cookies), no `eval`, no `new Function`. The host check fails the build otherwise.
- Exports `attach(root: Element, options?): () => void`. It returns a detach that removes every listener, observer, timer and frame it started.
- Reads `matchMedia("(prefers-reduced-motion: reduce)")` and honours it. Listen for the change too when the effect is long-lived.
- Touches only `root` and its descendants; sets only the recipe's own custom properties and classes.
- The README's `Copy` and `Apply` say where `attach()` is called (for example in a `useEffect` with the detach as its cleanup).
- After adding or removing a `behavior.js` run `npm run gen:behaviors`. It rewrites `src/recipes/behaviors.generated.ts`, which sets `hasBehavior` on the entry, so `promptFor` adds the line "Copy behavior.js too and call attach() as the README says." A test fails when the file is stale. Never edit it by hand; after a merge conflict in it, run the script again.

## The live preview

- One function per style id in your category file `src/previews/<category>.tsx`, collected in `export const previews: PreviewMap = { "<id>": fn, ... }`.
- Draw a small scene inside `Frame` (`import { Frame } from "./Frame"`), pass it `id` and the props through:
  `<Frame id="<id>" {...p}>...</Frame>`. Frame sets the 16:10 box and writes the choices as `--se-<id>-<choice>`.
- The scene uses the recipe's own CSS: `import "../recipes/<id>/style.css";` and the recipe's own classes (`se-<id>`). Scene-only classes (`se-pv-<category>-*`) go in your `previews-<category>.css`, not in `previews.css`. The shared scene classes in `previews.css` (`se-pv-scene`, `se-pv-stage`, `se-pv-title`, `se-pv-text`, `se-pv-button`, ...) may be used, never edited.
- Same words in every scene, so the eye compares styles, not text (see `Copy` in `visual.tsx`).
- Honour `reducedMotion`: Frame already adds `se-preview--still`, which switches CSS animation and transition off. A scene driven by script must also stop, and `attach()` must not run (or must show its still end state) when `reducedMotion` is true.
- A preview may import its recipe's `behavior.js` (`import { attach } from "../recipes/<id>/behavior.js"`) and call it in `useEffect`, returning the detach.
- No `<img>`, no `url(`, no text longer than a line or two. The root element carries `data-style-id`, which Frame sets.
- A preview never calls `document.startViewTransition` or touches `<html>`/`<body>`; it simulates inside its frame.
