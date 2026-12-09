# Scroll Edge Fade

## What it does
A scroll box fades out at the edge where more content hides. At the very top or end that edge is clear again.

## Copy
- Copy `style.css` to `src/styles/effects/scroll-edge-fade.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scroll-edge-fade.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-scroll-edge-fade` on a wrapper and `se-scroll-edge-fade__box` on the scrolling box inside it. The box needs a height (or width) and `overflow: auto`.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-scroll-edge-fade-size`: how wide the fade is (default `32px`)
- `--se-scroll-edge-fade-axis`: `vertical` or `horizontal` (default `vertical`). Needs CSS style queries; without them it is vertical.

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-scroll-edge-fade` classes.

## Reduced motion
No motion. Without scroll-driven animation (Firefox) both edges stay faded.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
