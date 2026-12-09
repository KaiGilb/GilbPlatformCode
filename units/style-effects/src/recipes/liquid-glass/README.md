# Liquid Glass

## What it does
Clear, rounded glass with a bright rim and a curved glint, over a colourful area. Suits floating bars and small panels.

## Copy
- Copy `style.css` to `src/styles/effects/liquid-glass.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/liquid-glass.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-liquid-glass` on the bar or panel, over something with colour in it.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-liquid-glass-blur`: how much the background is blurred (default `6px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/liquid-glass.css`, and remove the class `se-liquid-glass`.

## Reduced motion
No motion. Where the browser cannot blur, the glass stays clear without the blur.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
