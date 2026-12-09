# Halftone

## What it does
A picture seen through a grid of dots, like print. Between the dots the page colour shows.

## Copy
- Copy `style.css` to `src/styles/effects/halftone.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/halftone.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-halftone` on the block that holds the picture (an `img`, or a coloured area).

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-halftone-dot`: size of one grid cell (default `8px`)
- `--se-halftone-density`: how large each hole is (default `38%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/halftone.css`, and remove the class `se-halftone`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
