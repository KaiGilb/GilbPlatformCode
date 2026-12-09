# Masonry Layout

## What it does
Cards of different heights packed into columns with no gaps. Good for pictures and notes. It stacks to two columns on a phone.

## Copy
- Copy `style.css` to `src/styles/effects/masonry.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/masonry.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-masonry` on the container. Every direct child becomes a card; no other class is needed.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-masonry-columns`: number of columns (default `3`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/masonry.css`, and remove the classes `se-masonry` and `se-masonry__*` from the markup.

## Reduced motion
No motion. Nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
