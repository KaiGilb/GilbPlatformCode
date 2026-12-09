# Shimmer

## What it does
A band of light that sweeps across a surface now and then. Shows that something is loading or special.

## Copy
- Copy `style.css` to `src/styles/effects/shimmer.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/shimmer.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-shimmer` on the block, for example a loading placeholder or a badge.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/shimmer.css`, and remove the class `se-shimmer`.

## Reduced motion
The sweep stops and the surface stays still.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
