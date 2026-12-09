# Glow Effect

## What it does
A soft halo of the accent colour around a button or card, a little stronger on hover and focus. Draws the eye to one thing; use it sparingly.

## Copy
- Copy `style.css` to `src/styles/effects/glow.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/glow.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-glow` on the button or card.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-glow-size`: how far the halo reaches (default `16px`)
- `--se-glow-strength`: how strong the halo is (default `45%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/glow.css`, and remove the class `se-glow`.

## Reduced motion
No motion except a short fade on hover; with reduced motion the change is instant.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
