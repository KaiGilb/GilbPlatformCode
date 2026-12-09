# Layered Shadows

## What it does
Up to five soft shadows stacked from tight to wide, for a natural lift. More real than one big shadow.

## Copy
- Copy `style.css` to `src/styles/effects/layered-shadows.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/layered-shadows.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-layered-shadows` on `<body>`; every `.card`, `.panel` or `[data-surface]` lifts. One place: put it on the element.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-layered-shadows-layers`: how many shadows, 2 to 5 (default `3`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/layered-shadows.css`, and remove the class `se-layered-shadows`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
