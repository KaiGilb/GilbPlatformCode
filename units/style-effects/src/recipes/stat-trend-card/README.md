# Stat Trend Card

## What it does
A big number with a small up or down arrow and a percent, in green or red plus a symbol. Use it on dashboards.

## Copy
- Copy `style.css` to `src/styles/effects/stat-trend-card.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/stat-trend-card.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-stat-trend-card` on the card, with three children: `se-stat-trend-card__label`, `se-stat-trend-card__value` and `se-stat-trend-card__delta`. Add `se-stat-trend-card__delta--up` or `--down` to the delta, and write only the percent in it (the symbol comes from the style). Green and red may come from the app's `--positive` and `--negative` tokens.

## Choices
Set these custom properties on the same element, or on a parent; each has a default in the CSS. Both need style queries (Chrome, Edge, Safari 18 and later) for the non-default option; other browsers keep the default.
- `--se-stat-trend-card-tone`: `colour` (green and red) or `mono` (the text colour) (default `colour`)
- `--se-stat-trend-card-arrow`: `triangle` or `arrow` (default `triangle`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/stat-trend-card.css`, and remove the classes `se-stat-trend-card*`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
