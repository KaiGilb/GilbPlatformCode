# Scanlines

## What it does
Thin dark lines run across a block, like an old screen. They sit on top and let clicks through. Good on a hero picture or a retro theme.

## Copy
- Copy `style.css` to `src/styles/effects/scanlines.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scanlines.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-scanlines` on the block. Whole app: put it on `<body>`.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-scanlines-strength`: how dark the lines are (default `20%`)
- `--se-scanlines-spacing`: distance between lines (default `4px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/scanlines.css`, and remove the class `se-scanlines`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
