# Scroll-driven Animation

## What it does
An element turns and grows as it crosses the screen; its progress follows the scroll position. Plain CSS, no script.

## Copy
- Copy `style.css` to `src/styles/effects/scroll-driven-animation.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scroll-driven-animation.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-scroll-driven-animation` on the element.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/scroll-driven-animation.css`, and remove the `se-scroll-driven-animation` classes.

## Reduced motion
The element stays still.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
