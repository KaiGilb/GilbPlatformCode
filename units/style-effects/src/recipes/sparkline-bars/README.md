# Sparkline Bars

## What it does
A small row of bars, or a line, that shows a trend next to a number. Use it in tables and stat cards.

## Copy
- Copy `style.css` to `src/styles/effects/sparkline-bars.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/sparkline-bars.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-sparkline-bars` on a `span` or `div` with one empty `<i>` per value, each with `style="--v:60"` (0 to 100). Give it `role="img"` and an `aria-label` that says the trend in words. For the line type, also give each `<i>` `--p`, the value before it (the first one: its own value).

## Choices
Set these custom properties on the same element, or on a parent; each has a default in the CSS.
- `--se-sparkline-bars-type`: `bars` or `line` (default `bars`). `line` needs style queries (Chrome, Edge, Safari 18 and later); other browsers keep the bars.
- `--se-sparkline-bars-mark`: colour of the marks (default `#3b5bdb`)
- `--se-sparkline-bars-height`: height of the chart (default `28px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/sparkline-bars.css`, and remove the class `se-sparkline-bars` and the `<i>` marks.

## Reduced motion
The bars do not grow in; they appear at full size.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
