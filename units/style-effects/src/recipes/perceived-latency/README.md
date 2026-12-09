# Perceived Latency

## What it does
Tricks that make waiting feel short: show the frame at once, keep a progress bar moving, fade the content in, and answer a press instantly.

## Copy
- Copy `style.css` to `src/styles/effects/perceived-latency.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/perceived-latency.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-perceived-latency` on the block that loads. Render its title and frame at once. Put `<div class="se-perceived-latency__progress" role="progressbar" aria-label="Loading">` on top while loading (add `hidden` when done). Put the real content in `<div class="se-perceived-latency__content">` and add it when it arrives; it fades in.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/perceived-latency.css`, and remove the classes `se-perceived-latency` and `se-perceived-latency__*` from the markup.

## Reduced motion
The bar stops running and shows a steady half-tone; the content appears with no fade.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
