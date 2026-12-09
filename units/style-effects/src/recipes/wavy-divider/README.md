# Wavy Divider

## What it does
Two page bands meet along a wave, curve, zigzag or slant instead of a straight line. Use it between bands on a page.

## Copy
- Copy `style.css` to `src/styles/effects/wavy-divider.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/wavy-divider.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-wavy-divider` on the band whose bottom edge should be shaped. The band gets extra space at its bottom. Set `--se-wavy-divider-fill` to the background colour of the band below it (default: the app's `--paper`).

## Choices
Set these custom properties on the same element, or on a parent; each has a default in the CSS.
- `--se-wavy-divider-shape`: `wave`, `curve`, `zigzag` or `slant` (default `wave`). The other shapes need style queries (Chrome, Edge, Safari 18 and later); other browsers keep the wave.
- `--se-wavy-divider-height`: height of the edge (default `48px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/wavy-divider.css`, and remove the class `se-wavy-divider`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
