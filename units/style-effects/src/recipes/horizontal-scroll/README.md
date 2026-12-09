# Horizontal Scroll

## What it does
A row of cards that scrolls sideways, with the next card peeking in so people see there is more.

## Copy
- Copy `style.css` to `src/styles/effects/horizontal-scroll.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/horizontal-scroll.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-horizontal-scroll` on the row (add `tabindex="0"` and a label so the keyboard can scroll it), and `se-horizontal-scroll__item` on each card.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/horizontal-scroll.css`, and remove the `se-horizontal-scroll` classes.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
