# Responsive Grid

## What it does
A grid that adds or drops columns as the space changes, with no fixed counts. Cards always fit.

## Copy
- Copy `style.css` to `src/styles/effects/responsive-grid.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/responsive-grid.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-responsive-grid` on the container. Every direct child becomes a card.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-responsive-grid-min`: the smallest a card may get (default `240px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/responsive-grid.css`, and remove the classes `se-responsive-grid` and `se-responsive-grid__*` from the markup.

## Reduced motion
No motion. Nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
