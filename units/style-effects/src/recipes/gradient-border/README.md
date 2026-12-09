# Gradient Border

## What it does
A border that fades from the accent colour to a second tone around a card or button. Marks a featured item.

## Copy
- Copy `style.css` to `src/styles/effects/gradient-border.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/gradient-border.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-gradient-border` on the card or button. Its fill is the surface colour.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-gradient-border-width`: border thickness (default `2px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/gradient-border.css`, and remove the class `se-gradient-border`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
