# Paper Texture

## What it does
A surface looks like soft paper: a warm tone and a faint fibre pattern sit on top and let clicks through. Good for notes, journals and reading apps.

## Copy
- Copy `style.css` to `src/styles/effects/paper-texture.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/paper-texture.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-paper-texture` on the surface (a card, a page). Needs CSS style queries for the `plain` and `kraft` papers; without them every paper is cream.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-paper-texture-paper`: `cream`, `plain` (no tint) or `kraft` (default `cream`)
- `--se-paper-texture-grain`: how visible the fibres are (default `40%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/paper-texture.css`, and remove the class `se-paper-texture`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
