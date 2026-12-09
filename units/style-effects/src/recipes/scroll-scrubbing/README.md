# Scroll Scrubbing

## What it does
Scrolling plays a short sequence forward and back, like a video under the finger. Heavy: use it once, if at all.

## Copy
- Copy `style.css` to `src/styles/effects/scroll-scrubbing.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scroll-scrubbing.css";`.
- No other file is needed; no package to install.

## Apply
One place: `se-scroll-scrubbing` is a tall track (300vh), with one `se-scroll-scrubbing__stage` inside and the `se-scroll-scrubbing__frame` that plays in it.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/scroll-scrubbing.css`, and remove the `se-scroll-scrubbing` classes.

## Reduced motion
The frame stays at its start; nothing plays.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
