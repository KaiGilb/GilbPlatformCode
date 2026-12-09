# Line Draw

## What it does
Icons, underlines and ticks draw on as if written with a pen. Good for success ticks and hero line art.

## Copy
- Copy `style.css` to `src/styles/effects/svg-line-draw.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/svg-line-draw.css";`.
- No other file is needed; no package to install.

## Apply
One place: `<svg class="se-svg-line-draw" viewBox="..."><path class="se-svg-line-draw__stroke" pathLength="1" d="..." /></svg>`. Every stroke needs `pathLength="1"`.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-svg-line-draw-duration`: how long a stroke takes (default `900ms`)
- `--se-svg-line-draw-trigger`: `load` or `scroll` (default `load`; `scroll` needs `animation-timeline` and CSS style queries, otherwise it draws on load)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/svg-line-draw.css`, and remove the class `se-svg-line-draw` and `se-svg-line-draw__stroke`.

## Reduced motion
The strokes are drawn at once.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
