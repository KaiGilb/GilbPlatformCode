# Scroll Reveal

## What it does
Blocks fade and slide in as they come into view. Uses CSS scroll timelines; browsers without them show the blocks at once.

## Copy
- Copy `style.css` to `src/styles/effects/scroll-reveal.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scroll-reveal.css";`.
- No other file is needed; no package to install.

## Apply
Whole app or one place: put `se-scroll-reveal` on each block.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/scroll-reveal.css`, and remove the `se-scroll-reveal` classes.

## Reduced motion
Blocks are shown at once, with no animation.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
