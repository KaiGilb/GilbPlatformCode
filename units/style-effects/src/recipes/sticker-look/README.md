# Sticker Look

## What it does
Badges and images get a thick white outline, a light shadow and a small tilt, like stuck-on stickers. Every second sticker leans the other way.

## Copy
- Copy `style.css` to `src/styles/effects/sticker-look.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/sticker-look.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-sticker-look` on each badge or label, side by side in the same parent.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-sticker-look-tilt`: how far it leans (default `3deg`)
- `--se-sticker-look-outline`: width of the white outline (default `5px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/sticker-look.css`, and remove the class `se-sticker-look`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
