# Pixel UI

## What it does
Square pixel borders, stepped corners and a system monospace font. Good for games, kids' apps and playful tools.

## Copy
- Copy `style.css` to `src/styles/effects/pixel-ui.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/pixel-ui.css";`.
- No other file is needed; no package to install.

## Apply
Whole app or one place: put `se-pixel-ui` on a wrapper and `se-pixel-ui__item` on each card or button. Add `se-pixel-ui__item--accent` for a filled one.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-pixel-ui-font`: `blocky` or `thin` (default `blocky`)
- `--se-pixel-ui-pixel-size`: the size of one pixel step (default `3px`)
- `--se-pixel-ui-accent`: the colour of the filled item and the hard shadow (default `#2f9e44`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/pixel-ui.css`, and remove the class `se-pixel-ui` and `se-pixel-ui__item`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
