# Container Cards

## What it does
A card changes its layout by the width of its own box, not the screen: image beside text when there is room, stacked when there is not.

## Copy
- Copy `style.css` to `src/styles/effects/container-query-cards.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/container-query-cards.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-container-query-cards` on the box that holds the card (it measures itself). Inside it: `se-container-query-cards__card` with two children, `__media` and `__body`.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-container-query-cards-switch-at`: the box width where it stacks (default `400px`)
- `--se-container-query-cards-narrow`: `stack` (a tall image on top) or `compact` (a slim strip). Needs CSS style queries; without them it stacks.

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-container-query-cards` classes.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
