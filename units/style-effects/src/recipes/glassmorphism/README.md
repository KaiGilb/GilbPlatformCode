# Glassmorphism

## What it does
Cards of frosted glass that blur the colour behind them. The body gets a soft colour backdrop so the glass has something to blur.

## Copy
- Copy `style.css` to `src/styles/effects/glassmorphism.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/glassmorphism.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-glassmorphism` on `<body>`; every `.card`, `.panel` or `[data-surface]` turns to glass. One place: put it on that element, over a colourful area.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-glassmorphism-blur`: blur behind the glass (default `16px`)
- `--se-glassmorphism-tint`: how much surface colour the glass holds (default `35%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/glassmorphism.css`, and remove the class `se-glassmorphism`.

## Reduced motion
No motion. Without `backdrop-filter` support the glass becomes a nearly solid surface.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
