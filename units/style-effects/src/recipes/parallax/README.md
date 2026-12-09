# Parallax Scrolling

## What it does
Background and foreground move at different speeds while scrolling, which adds depth to a hero. Uses CSS scroll timelines; browsers without them show it still.

## Copy
- Copy `style.css` to `src/styles/effects/parallax.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/parallax.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-parallax` on the hero, and `se-parallax__back` and `se-parallax__front` on its two layers (they fill the hero).

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/parallax.css`, and remove the `se-parallax` classes.

## Reduced motion
The layers stay still.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
