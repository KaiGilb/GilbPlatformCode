# Hover Reveal

## What it does
Extra text or buttons appear when the pointer is over an item or the keyboard is inside it. On touch screens they are always shown.

## Copy
- Copy `style.css` to `src/styles/effects/hover-reveal.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/hover-reveal.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-hover-reveal` on each item and `se-hover-reveal__more` on the part that appears.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/hover-reveal.css`, and remove the `se-hover-reveal` classes.

## Reduced motion
The extra content appears at once, with no slide or fade.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
