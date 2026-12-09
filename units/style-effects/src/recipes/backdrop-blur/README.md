# Backdrop Blur

## What it does
Blurs whatever is behind a bar or panel, so the text on top stays readable. Good for sticky headers and menus.

## Copy
- Copy `style.css` to `src/styles/effects/backdrop-blur.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/backdrop-blur.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-backdrop-blur` on the sticky header, menu or panel. It needs something behind it to blur.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-backdrop-blur-blur`: how much the background is blurred (default `12px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/backdrop-blur.css`, and remove the class `se-backdrop-blur`.

## Reduced motion
No motion. Where the browser cannot blur, the surface is almost solid so the text stays readable.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
