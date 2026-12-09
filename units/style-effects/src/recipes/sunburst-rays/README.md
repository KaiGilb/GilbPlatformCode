# Sunburst Rays

## What it does
Light rays spread from one point behind a title or product and fade out. Use it for launches, prizes and focus.

## Copy
- Copy `style.css` to `src/styles/effects/sunburst-rays.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/sunburst-rays.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-sunburst-rays` on the block (a hero or a card). The rays start from its centre; its content sits above them.

## Choices
Set these custom properties on the same element, or on a parent; each has a default in the CSS.
- `--se-sunburst-rays-rays`: number of rays, 8 to 36 (default `16`)
- `--se-sunburst-rays-ray`: ray colour, shown soft (default `#f2b01e`)
- `--se-sunburst-rays-spin`: `off` or `slow` (default `off`). `slow` needs style queries (Chrome, Edge, Safari 18 and later); other browsers keep the rays still.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/sunburst-rays.css`, and remove the class `se-sunburst-rays`.

## Reduced motion
The rays never spin.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
