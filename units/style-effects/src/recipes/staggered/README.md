# Staggered Animation

## What it does
The children of a list or grid appear one after another, each a little later than the one before, rising and fading in.
Use it on a list of cards or rows when the page opens.

## Copy
- Copy `style.css` to `src/styles/effects/staggered.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/staggered.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-staggered` on the list or grid. Its direct children are animated (the first eight in order; later ones share the last delay).

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-staggered-delay`: wait between two items (default `60ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/staggered.css` and remove the class `se-staggered` (and any `se-staggered__` classes).

## Reduced motion
The animation stops. Every item shows at once, in place.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
