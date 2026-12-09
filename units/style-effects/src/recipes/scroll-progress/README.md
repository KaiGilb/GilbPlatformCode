# Scroll Progress

## What it does
A thin bar at the top fills as the person reads down the page. Uses a CSS scroll timeline; browsers without it show no bar.

## Copy
- Copy `style.css` to `src/styles/effects/scroll-progress.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scroll-progress.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: add `<div class="se-scroll-progress" aria-hidden="true"></div>` as the first child of `<body>` (or of the scrolling box).

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/scroll-progress.css`, and remove the `se-scroll-progress` classes.

## Reduced motion
The bar still shows the progress, with no easing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
