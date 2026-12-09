# Stuck Header Shadow

## What it does
A sticky header shows a shadow only once content has scrolled under it. Before that it sits flat.

## Copy
- Copy `style.css` to `src/styles/effects/stuck-header-shadow.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/stuck-header-shadow.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-stuck-header-shadow` on the sticky header. It must sit inside the scrolling box (or the page) it is sticky in.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-stuck-header-shadow-shadow`: how far the shadow reaches (default `10px`)
- `--se-stuck-header-shadow-style`: `shadow`, `line` or `blur` (default `shadow`). Needs CSS style queries; without them it is a shadow.

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-stuck-header-shadow` classes.

## Reduced motion
No motion. The shadow follows the scroll; without scroll-driven animation (Firefox) it is always shown, softly.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
