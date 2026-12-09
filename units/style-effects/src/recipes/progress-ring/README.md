# Progress Ring

## What it does
A ring that fills to a percentage, with the number in the middle. Use it for goals, uploads and scores.

## Copy
- Copy `style.css` to `src/styles/effects/progress-ring.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/progress-ring.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-progress-ring` on a block that holds this markup, with `--se-progress-ring-value` (0 to 100) set on the block:
`<svg class="se-progress-ring__svg" viewBox="0 0 100 100" aria-hidden="true"><circle class="se-progress-ring__track" cx="50" cy="50" r="42" pathLength="100"/><circle class="se-progress-ring__bar" cx="50" cy="50" r="42" pathLength="100"/></svg><span>72%</span>`.
Give the block `role="img"` and an `aria-label` with the value in words.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-progress-ring-thickness`: width of the ring (default `8px`)
- `--se-progress-ring-ring`: colour of the filled part (default `#3b5bdb`)
- `--se-progress-ring-cap`: `round` or `butt` (flat), the end of the filled part (default `round`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/progress-ring.css`, and remove the class and the SVG.

## Reduced motion
The ring does not fill in; it shows its value at once.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
