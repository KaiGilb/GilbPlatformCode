# Subgrid Rows

## What it does
Titles, text and buttons line up across neighbouring cards, even when the text has different lengths.

## Copy
- Copy `style.css` to `src/styles/effects/subgrid-rows.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/subgrid-rows.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-subgrid-rows` on the grid; each child is a card with exactly three children: title, text, action. Without subgrid support the action is pushed to the bottom of each card.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-subgrid-rows-columns`: number of columns (default `3`)
- `--se-subgrid-rows-gap`: space between cards (default `16px`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-subgrid-rows` classes.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
