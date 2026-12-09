# Duotone

## What it does
A picture in two colours only: its darks take the dark colour, its lights the light colour.
Keep the light colour lighter than the dark one in every channel (red, green and blue), or the picture loses its lights.

## Copy
- Copy `style.css` to `src/styles/effects/duotone.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/duotone.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-duotone` on the block that holds one picture (an `img`, or a drawn scene).

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-duotone-shadow`: the dark colour (default `#2b2f77`)
- `--se-duotone-highlight`: the light colour (default `#f4c7a1`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/duotone.css`, and remove the class `se-duotone`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
