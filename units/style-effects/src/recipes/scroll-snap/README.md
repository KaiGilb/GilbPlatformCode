# Scroll Snap

## What it does
Scrolling stops cleanly on each section or card, not between them. Good for galleries and step lists.

## Copy
- Copy `style.css` to `src/styles/effects/scroll-snap.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scroll-snap.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-scroll-snap` on a box with a height, and `se-scroll-snap__item` on each section. For a sideways row add `se-scroll-snap--x`.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/scroll-snap.css`, and remove the `se-scroll-snap` classes.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
