# Stacked Cards

## What it does
Cards stick near the top and pile over each other as you scroll. Cards further down are in front, a little larger.

## Copy
- Copy `style.css` to `src/styles/effects/stacked-cards.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/stacked-cards.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-stacked-cards` on the block that holds the cards; its direct children are the cards (up to six stack). The block must sit in the page or in a box that scrolls.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-stacked-cards-offset`: the gap each card keeps from the one before (default `16px`)
- `--se-stacked-cards-shrink`: how much smaller each card behind is (default `3%`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-stacked-cards` classes.

## Reduced motion
The cards do not stick: they stay a plain list.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
