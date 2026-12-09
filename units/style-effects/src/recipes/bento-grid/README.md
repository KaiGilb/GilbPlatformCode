# Bento Grid

## What it does
Turns a container into a grid of tiles in mixed sizes, like a bento box. Every child becomes a tile.

## Copy
- Copy `style.css` to `src/styles/effects/bento-grid.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/bento-grid.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-bento-grid` on the container. Give a tile `se-bento-grid__wide` (2 columns), `se-bento-grid__tall` (2 rows), `se-bento-grid__big` (both) or `se-bento-grid__accent` (accent fill).

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-bento-grid-gap`: space between tiles (default `12px`)
- `--se-bento-grid-radius`: tile corner radius (default `16px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/bento-grid.css`, and remove the class `se-bento-grid`.

## Reduced motion
No motion. On screens under 720px it drops to 2 columns.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
