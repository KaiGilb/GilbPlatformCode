# Claymorphism

## What it does
Round, puffy surfaces with an inner glow and a soft coloured shadow, as if made of clay. Buttons become pills.

## Copy
- Copy `style.css` to `src/styles/effects/claymorphism.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/claymorphism.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-claymorphism` on `<body>`; every `.card`, `.panel`, `[data-surface]` and button gets the look. One place: put it on the element.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-claymorphism-radius`: corner roundness (default `28px`)
- `--se-claymorphism-puff`: how puffy the surface is (default `8px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/claymorphism.css`, and remove the class `se-claymorphism`.

## Reduced motion
The small lift on hover and the transitions stop (`transition: none`, no transform). Keep the `prefers-reduced-motion` rule in the file.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
