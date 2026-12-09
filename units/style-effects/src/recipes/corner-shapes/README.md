# Corner Shapes

## What it does
Cards and buttons get squircle, bevelled, notched or scooped corners instead of plain round ones. Chrome draws the true shapes; other browsers keep round corners of the same size.

## Copy
- Copy `style.css` to `src/styles/effects/corner-shapes.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/corner-shapes.css";`.
- No other file is needed; no package to install.

## Apply
Whole app or one place: put `se-corner-shapes` on a wrapper (or `<body>`) and `se-corner-shapes__item` on each card and button that should take the shape.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-corner-shapes-shape`: `squircle`, `bevel`, `notch` or `scoop` (default `squircle`)
- `--se-corner-shapes-size`: corner size (default `16px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/corner-shapes.css`, and remove the class `se-corner-shapes` and `se-corner-shapes__item`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
