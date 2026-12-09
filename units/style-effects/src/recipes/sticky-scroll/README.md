# Sticky Scroll

## What it does
One block stays on screen while the text beside it scrolls past. Good for a picture with a long story.

## Copy
- Copy `style.css` to `src/styles/effects/sticky-scroll.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/sticky-scroll.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-sticky-scroll` on the wrapper, `se-sticky-scroll__pin` on the block that stays, `se-sticky-scroll__story` on the text column.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/sticky-scroll.css`, and remove the `se-sticky-scroll` classes.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
