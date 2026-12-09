# Fading Grid

## What it does
A fine grid sits behind a block and fades out toward the edges. Use it behind a hero on tech and product pages.

## Copy
- Copy `style.css` to `src/styles/effects/masked-grid-fade.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/masked-grid-fade.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-masked-grid-fade` on the block (a hero or a section). Its content sits above the grid.

## Choices
Set these custom properties on the same element, or on a parent; each has a default in the CSS.
- `--se-masked-grid-fade-cell`: size of one grid cell (default `32px`)
- `--se-masked-grid-fade-fade`: `radial` (fades toward all edges) or `bottom` (fades toward the bottom). Default `radial`. `bottom` needs style queries (Chrome, Edge, Safari 18 and later); other browsers keep `radial`.
- `--se-masked-grid-fade-line`: line colour, shown soft (default `#8a8f98`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/masked-grid-fade.css`, and remove the class `se-masked-grid-fade`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
