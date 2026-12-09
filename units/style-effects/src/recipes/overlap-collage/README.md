# Overlap Collage

## What it does
Images and text blocks overlap with small tilts and layers. Pointing at one brings it to the front. Use it for portfolios and about pages.

## Copy
- Copy `style.css` to `src/styles/effects/overlap-collage.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/overlap-collage.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-overlap-collage` on the block; its direct children are the pieces (up to five).

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-overlap-collage-overlap`: how much each piece covers the one before (default `20%`)
- `--se-overlap-collage-tilt`: how far the pieces turn (default `3deg`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-overlap-collage` classes.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
